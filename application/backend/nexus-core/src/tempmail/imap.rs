//! Native Async IMAP4rev1 + Implicit TLS / Explicit STARTTLS + RFC 2177 IDLE Engine.
//!
//! Built on `tokio` + `tokio-rustls` + `webpki-roots` with strict X.509 certificate
//! and hostname verification, literal `{N}` byte-accurate RFC822 fetching,
//! recipient-header alias matching, DNS MX inspection, and truthful catch-all verification.

use crate::error::{NexusError, NexusResult};
use crate::tempmail::mime::{parse_raw_mime, ParsedMimeEmail};
use rustls::{ClientConfig, OwnedTrustAnchor, RootCertStore, ServerName};
use serde::Deserialize;
use std::pin::Pin;
use std::sync::Arc;
use std::task::{Context, Poll};
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio::sync::watch;
use tokio::time::timeout;
use tokio_rustls::TlsConnector;

const IMAP_CONNECT_TIMEOUT: Duration = Duration::from_secs(12);
const IMAP_CMD_TIMEOUT: Duration = Duration::from_secs(20);
const IMAP_MAX_LITERAL_BYTES: usize = 25 * 1024 * 1024; // 25 MiB safety cap per message

#[derive(Debug, Clone)]
pub struct ImapConnectionParams {
    pub host: String,
    pub port: u16,
    /// `"tls"` (implicit TLS, usually 993) or `"starttls"` (explicit upgrade, usually 143)
    pub security_mode: String,
    pub account_email: String,
    pub password: String,
}

#[derive(Debug, Clone)]
pub struct ImapDiagnosticResult {
    pub connected_and_authenticated: bool,
    pub supports_idle: bool,
    pub inbox_exists_count: u32,
    pub detail: String,
}

#[derive(Debug, Clone)]
pub struct RawImapMessage {
    pub uid: u32,
    pub is_seen: bool,
    pub internal_date: Option<String>,
    pub raw_rfc822: Vec<u8>,
    pub parsed: ParsedMimeEmail,
}

#[derive(Debug, Clone)]
pub struct MxLookupResult {
    pub has_mx: bool,
    pub mx_hosts: Vec<String>,
    pub summary: String,
}

trait AsyncReadWrite: AsyncRead + AsyncWrite + Unpin + Send {}
impl<T: AsyncRead + AsyncWrite + Unpin + Send> AsyncReadWrite for T {}

struct BoxedImapStream(Box<dyn AsyncReadWrite>);

impl AsyncRead for BoxedImapStream {
    fn poll_read(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &mut tokio::io::ReadBuf<'_>,
    ) -> Poll<std::io::Result<()>> {
        Pin::new(&mut *self.0).poll_read(cx, buf)
    }
}

impl AsyncWrite for BoxedImapStream {
    fn poll_write(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &[u8],
    ) -> Poll<std::io::Result<usize>> {
        Pin::new(&mut *self.0).poll_write(cx, buf)
    }
    fn poll_flush(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        Pin::new(&mut *self.0).poll_flush(cx)
    }
    fn poll_shutdown(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        Pin::new(&mut *self.0).poll_shutdown(cx)
    }
}

pub fn build_webpki_tls_config() -> Arc<ClientConfig> {
    let mut roots = RootCertStore::empty();
    roots.add_trust_anchors(webpki_roots::TLS_SERVER_ROOTS.iter().map(|ta| {
        OwnedTrustAnchor::from_subject_spki_name_constraints(
            ta.subject,
            ta.spki,
            ta.name_constraints,
        )
    }));
    let cfg = ClientConfig::builder()
        .with_safe_defaults()
        .with_root_certificates(roots)
        .with_no_client_auth();
    Arc::new(cfg)
}

pub struct ImapSession {
    stream: BoxedImapStream,
    read_buf: Vec<u8>,
    tag_seq: u32,
    pub capabilities: Vec<String>,
}

impl ImapSession {
    pub async fn connect_and_login(
        params: &ImapConnectionParams,
        custom_tls: Option<Arc<ClientConfig>>,
    ) -> NexusResult<Self> {
        let host_trimmed = params.host.trim();
        if host_trimmed.is_empty() {
            return Err(NexusError::Validation("IMAP host is required.".into()));
        }
        let server_name = ServerName::try_from(host_trimmed).map_err(|_| {
            NexusError::Validation(format!("Invalid IMAP hostname '{}'", host_trimmed))
        })?;
        let tls_cfg = custom_tls.unwrap_or_else(build_webpki_tls_config);
        let connector = TlsConnector::from(tls_cfg);

        let addr = format!("{}:{}", host_trimmed, params.port);
        let mode = params.security_mode.trim().to_ascii_lowercase();
        if mode == "starttls" {
            return Self::connect_starttls_direct(&addr, server_name, connector, params).await;
        }

        let tcp = timeout(IMAP_CONNECT_TIMEOUT, TcpStream::connect(&addr))
            .await
            .map_err(|_| {
                NexusError::Network(format!("Timed out connecting to IMAP server {}", addr))
            })?
            .map_err(|e| NexusError::Network(format!("TCP connection to {} failed: {}", addr, e)))?;
        let _ = tcp.set_nodelay(true);

        let tls_stream = timeout(IMAP_CONNECT_TIMEOUT, connector.connect(server_name, tcp))
            .await
            .map_err(|_| {
                NexusError::Network(format!("TLS handshake timed out with {}", host_trimmed))
            })?
            .map_err(|e| {
                NexusError::Network(format!(
                    "TLS certificate/handshake verification failed for {}: {}",
                    host_trimmed, e
                ))
            })?;

        let mut session = Self {
            stream: BoxedImapStream(Box::new(tls_stream)),
            read_buf: Vec::with_capacity(8192),
            tag_seq: 0,
            capabilities: Vec::new(),
        };
        let greeting = session.read_line_crlf().await?;
        if !greeting.starts_with("* OK") && !greeting.starts_with("* PREAUTH") {
            return Err(NexusError::Network(format!(
                "Unexpected IMAPS greeting: {}",
                sanitize_server_line(&greeting)
            )));
        }

        session.refresh_capabilities().await?;
        session.authenticate(&params.account_email, &params.password).await?;
        let _ = session.refresh_capabilities().await;
        Ok(session)
    }

    async fn connect_starttls_direct(
        addr: &str,
        server_name: ServerName,
        connector: TlsConnector,
        params: &ImapConnectionParams,
    ) -> NexusResult<Self> {
        let mut tcp = timeout(IMAP_CONNECT_TIMEOUT, TcpStream::connect(addr))
            .await
            .map_err(|_| NexusError::Network(format!("Timed out connecting to {}", addr)))?
            .map_err(|e| NexusError::Network(format!("TCP connection failed: {}", e)))?;
        let _ = tcp.set_nodelay(true);

        let mut pre_buf = Vec::with_capacity(1024);
        let greeting = read_line_from_raw(&mut tcp, &mut pre_buf).await?;
        if !greeting.starts_with("* OK") {
            return Err(NexusError::Network(format!(
                "Unexpected IMAP greeting: {}",
                sanitize_server_line(&greeting)
            )));
        }

        timeout(IMAP_CMD_TIMEOUT, tcp.write_all(b"A000 STARTTLS\r\n"))
            .await
            .map_err(|_| NexusError::Network("STARTTLS write timed out".into()))?
            .map_err(|e| NexusError::Network(format!("STARTTLS write error: {}", e)))?;
        timeout(IMAP_CMD_TIMEOUT, tcp.flush())
            .await
            .map_err(|_| NexusError::Network("STARTTLS flush timed out".into()))?
            .map_err(|e| NexusError::Network(format!("STARTTLS flush error: {}", e)))?;

        loop {
            let line = read_line_from_raw(&mut tcp, &mut pre_buf).await?;
            if line.starts_with("A000 ") {
                if !line.starts_with("A000 OK") {
                    return Err(NexusError::Network(format!(
                        "Server rejected STARTTLS (credentials NOT sent): {}",
                        sanitize_server_line(&line)
                    )));
                }
                break;
            }
        }

        if !pre_buf.is_empty() {
            return Err(NexusError::Network(
                "Security abort: unexpected pre-TLS bytes buffered after STARTTLS response".into(),
            ));
        }

        let tls_stream = timeout(IMAP_CONNECT_TIMEOUT, connector.connect(server_name, tcp))
            .await
            .map_err(|_| NexusError::Network("STARTTLS TLS handshake timed out".into()))?
            .map_err(|e| {
                NexusError::Network(format!(
                    "STARTTLS certificate/handshake verification failed: {}",
                    e
                ))
            })?;

        let mut sess = Self {
            stream: BoxedImapStream(Box::new(tls_stream)),
            read_buf: Vec::with_capacity(8192),
            tag_seq: 1,
            capabilities: Vec::new(),
        };
        sess.refresh_capabilities().await?;
        sess.authenticate(&params.account_email, &params.password).await?;
        let _ = sess.refresh_capabilities().await;
        Ok(sess)
    }

    pub fn supports_idle(&self) -> bool {
        self.capabilities
            .iter()
            .any(|c| c.eq_ignore_ascii_case("IDLE"))
    }

    async fn refresh_capabilities(&mut self) -> NexusResult<()> {
        let (untagged, status, _) = self.run_command("CAPABILITY").await?;
        if status == "OK" {
            for line in untagged {
                if let Some(rest) = line.strip_prefix("* CAPABILITY ") {
                    self.capabilities = rest
                        .split_whitespace()
                        .map(|s| s.trim().to_ascii_uppercase())
                        .collect();
                }
            }
        }
        Ok(())
    }

    async fn authenticate(&mut self, username: &str, password: &str) -> NexusResult<()> {
        self.tag_seq += 1;
        let tag = format!("A{:04}", self.tag_seq);

        // Use safe IMAP quoted strings if ASCII printable without CR/LF, otherwise synchronizing literals
        if is_imap_quoted_safe(username) && is_imap_quoted_safe(password) {
            let cmd_line = format!(
                "{} LOGIN \"{}\" \"{}\"\r\n",
                tag,
                escape_imap_quoted(username),
                escape_imap_quoted(password)
            );
            self.write_raw(cmd_line.as_bytes()).await?;
        } else {
            let u_bytes = username.as_bytes();
            let p_bytes = password.as_bytes();
            let step1 = format!("{} LOGIN {{{}}}\r\n", tag, u_bytes.len());
            self.write_raw(step1.as_bytes()).await?;
            self.expect_continuation().await?;
            let mut step2 = Vec::with_capacity(u_bytes.len() + 16);
            step2.extend_from_slice(u_bytes);
            step2.extend_from_slice(format!(" {{{}}}\r\n", p_bytes.len()).as_bytes());
            self.write_raw(&step2).await?;
            self.expect_continuation().await?;
            let mut step3 = Vec::with_capacity(p_bytes.len() + 2);
            step3.extend_from_slice(p_bytes);
            step3.extend_from_slice(b"\r\n");
            self.write_raw(&step3).await?;
        }

        let (untagged, status, msg) = self.read_until_tagged(&tag).await?;
        for line in &untagged {
            if let Some(rest) = line.strip_prefix("* CAPABILITY ") {
                self.capabilities = rest
                    .split_whitespace()
                    .map(|s| s.trim().to_ascii_uppercase())
                    .collect();
            }
        }
        if status != "OK" {
            return Err(NexusError::Auth(format!(
                "IMAP authentication failed: {}",
                sanitize_server_line(&msg)
            )));
        }
        Ok(())
    }

    pub async fn select_inbox(&mut self) -> NexusResult<u32> {
        let (untagged, status, msg) = self.run_command("SELECT INBOX").await?;
        if status != "OK" {
            return Err(NexusError::Network(format!(
                "Failed to SELECT INBOX: {}",
                sanitize_server_line(&msg)
            )));
        }
        let mut exists = 0u32;
        for line in untagged {
            let parts: Vec<&str> = line.split_whitespace().collect();
            if parts.len() >= 3 && parts[0] == "*" && parts[2].eq_ignore_ascii_case("EXISTS") {
                if let Ok(n) = parts[1].parse::<u32>() {
                    exists = n;
                }
            }
        }
        Ok(exists)
    }

    pub async fn fetch_recent_messages(&mut self, max_count: usize) -> NexusResult<Vec<RawImapMessage>> {
        let _ = self.select_inbox().await?;
        let (untagged, status, _) = self.run_command("UID SEARCH ALL").await?;
        if status != "OK" {
            return Ok(Vec::new());
        }

        let mut uids: Vec<u32> = Vec::new();
        for line in untagged {
            if let Some(rest) = line.strip_prefix("* SEARCH") {
                for tok in rest.split_whitespace() {
                    if let Ok(uid) = tok.parse::<u32>() {
                        uids.push(uid);
                    }
                }
            }
        }
        if uids.is_empty() {
            return Ok(Vec::new());
        }
        uids.sort_unstable();
        let start_idx = uids.len().saturating_sub(max_count);
        let target_uids = &uids[start_idx..];

        let mut out = Vec::with_capacity(target_uids.len());
        for &uid in target_uids.iter().rev() {
            if let Ok(Some(msg)) = self.fetch_single_uid(uid).await {
                out.push(msg);
            }
        }
        Ok(out)
    }

    pub async fn fetch_single_uid(&mut self, uid: u32) -> NexusResult<Option<RawImapMessage>> {
        self.tag_seq += 1;
        let tag = format!("A{:04}", self.tag_seq);
        let cmd = format!(
            "{} UID FETCH {} (UID FLAGS INTERNALDATE BODY.PEEK[])\r\n",
            tag, uid
        );
        self.write_raw(cmd.as_bytes()).await?;

        let mut raw_rfc822: Option<Vec<u8>> = None;
        let mut is_seen = false;
        let mut internal_date: Option<String> = None;

        loop {
            let line = self.read_line_crlf().await?;
            if let Some(rest) = line.strip_prefix(&format!("{} ", tag)) {
                let status = rest.split_whitespace().next().unwrap_or("BAD");
                if status != "OK" {
                    return Ok(None);
                }
                break;
            }
            if line.starts_with("* ") && line.to_ascii_uppercase().contains("FETCH") {
                let upper = line.to_ascii_uppercase();
                if upper.contains("\\SEEN") {
                    is_seen = true;
                }
                if let Some(dt) = extract_quoted_after(&line, "INTERNALDATE") {
                    internal_date = Some(dt);
                }
                if let Some(lit_len) = parse_imap_literal_len(&line) {
                    if lit_len > IMAP_MAX_LITERAL_BYTES {
                        return Err(NexusError::Validation(
                            "IMAP message exceeds 25 MiB safety limit.".into(),
                        ));
                    }
                    let bytes = self.read_exact_bytes(lit_len).await?;
                    // Consume trailing closing `)` line of FETCH item
                    let tail = self.read_line_crlf().await?;
                    if tail.to_ascii_uppercase().contains("\\SEEN") {
                        is_seen = true;
                    }
                    raw_rfc822 = Some(bytes);
                }
            }
        }

        let Some(raw_bytes) = raw_rfc822 else {
            return Ok(None);
        };
        let parsed = parse_raw_mime(&raw_bytes);
        Ok(Some(RawImapMessage {
            uid,
            is_seen,
            internal_date,
            raw_rfc822: raw_bytes,
            parsed,
        }))
    }

    pub async fn mark_uid_seen(&mut self, uid: u32) -> NexusResult<()> {
        let _ = self.select_inbox().await?;
        let (_, status, _) = self
            .run_command(&format!("UID STORE {} +FLAGS.SILENT (\\Seen)", uid))
            .await?;
        if status != "OK" {
            return Err(NexusError::Network("Failed to mark IMAP message read".into()));
        }
        Ok(())
    }

    pub async fn delete_uid(&mut self, uid: u32) -> NexusResult<()> {
        let _ = self.select_inbox().await?;
        let (_, status, msg) = self
            .run_command(&format!("UID STORE {} +FLAGS.SILENT (\\Deleted)", uid))
            .await?;
        if status != "OK" {
            return Err(NexusError::Network(format!(
                "Failed to flag IMAP message deleted: {}",
                sanitize_server_line(&msg)
            )));
        }
        let _ = self.run_command("EXPUNGE").await;
        Ok(())
    }

    pub async fn logout(&mut self) {
        let _ = self.run_command("LOGOUT").await;
    }

    /// Waits in RFC 2177 `IDLE` until new mail arrives (`EXISTS` / `RECENT`),
    /// the 24-minute renew window elapses, or `cancel_rx` triggers.
    /// Returns `Ok(true)` if the server notified of mailbox activity.
    pub async fn idle_once(
        &mut self,
        cancel_rx: &mut watch::Receiver<bool>,
        idle_max_duration: Duration,
    ) -> NexusResult<bool> {
        let _ = self.select_inbox().await?;
        self.tag_seq += 1;
        let tag = format!("A{:04}", self.tag_seq);
        let cmd = format!("{} IDLE\r\n", tag);
        self.write_raw(cmd.as_bytes()).await?;
        self.expect_continuation().await?;

        let mut activity_detected = false;
        let sleep_timer = tokio::time::sleep(idle_max_duration);
        tokio::pin!(sleep_timer);

        loop {
            tokio::select! {
                _ = &mut sleep_timer => {
                    break;
                }
                changed = cancel_rx.changed() => {
                    if changed.is_err() || *cancel_rx.borrow() {
                        break;
                    }
                }
                line_res = self.read_line_unbounded() => {
                    let line = line_res?;
                    let upper = line.to_ascii_uppercase();
                    if upper.contains("EXISTS") || upper.contains("RECENT") || upper.contains("FETCH") {
                        activity_detected = true;
                        break;
                    }
                    if upper.starts_with("* BYE") {
                        return Err(NexusError::Network("IMAP server closed IDLE session".into()));
                    }
                }
            }
        }

        // Exit IDLE cleanly per RFC 2177
        let _ = self.write_raw(b"DONE\r\n").await;
        let _ = timeout(Duration::from_secs(6), self.read_until_tagged(&tag)).await;
        Ok(activity_detected)
    }

    async fn run_command(&mut self, cmd: &str) -> NexusResult<(Vec<String>, String, String)> {
        self.tag_seq += 1;
        let tag = format!("A{:04}", self.tag_seq);
        let full = format!("{} {}\r\n", tag, cmd);
        self.write_raw(full.as_bytes()).await?;
        self.read_until_tagged(&tag).await
    }

    async fn read_until_tagged(
        &mut self,
        tag: &str,
    ) -> NexusResult<(Vec<String>, String, String)> {
        let mut untagged = Vec::new();
        let prefix = format!("{} ", tag);
        loop {
            let line = self.read_line_crlf().await?;
            if let Some(rest) = line.strip_prefix(&prefix) {
                let mut parts = rest.splitn(2, ' ');
                let status = parts.next().unwrap_or("BAD").to_ascii_uppercase();
                let msg = parts.next().unwrap_or("").to_string();
                return Ok((untagged, status, msg));
            }
            // Drain any unexpected literal attached to untagged responses
            if let Some(lit_len) = parse_imap_literal_len(&line) {
                if lit_len <= IMAP_MAX_LITERAL_BYTES {
                    let _ = self.read_exact_bytes(lit_len).await?;
                }
            }
            untagged.push(line);
        }
    }

    async fn expect_continuation(&mut self) -> NexusResult<()> {
        let line = self.read_line_crlf().await?;
        if line.starts_with('+') {
            Ok(())
        } else {
            Err(NexusError::Network(format!(
                "Expected IMAP '+' continuation, got: {}",
                sanitize_server_line(&line)
            )))
        }
    }

    async fn write_raw(&mut self, bytes: &[u8]) -> NexusResult<()> {
        timeout(IMAP_CMD_TIMEOUT, self.stream.write_all(bytes))
            .await
            .map_err(|_| NexusError::Network("IMAP write timed out".into()))?
            .map_err(|e| NexusError::Network(format!("IMAP write error: {}", e)))?;
        timeout(IMAP_CMD_TIMEOUT, self.stream.flush())
            .await
            .map_err(|_| NexusError::Network("IMAP flush timed out".into()))?
            .map_err(|e| NexusError::Network(format!("IMAP flush error: {}", e)))?;
        Ok(())
    }

    async fn read_line_crlf(&mut self) -> NexusResult<String> {
        timeout(IMAP_CMD_TIMEOUT, self.read_line_unbounded())
            .await
            .map_err(|_| NexusError::Network("IMAP read timed out".into()))?
    }

    async fn read_line_unbounded(&mut self) -> NexusResult<String> {
        loop {
            if let Some(nl_pos) = self.read_buf.iter().position(|&b| b == b'\n') {
                let mut line_bytes: Vec<u8> = self.read_buf.drain(..=nl_pos).collect();
                while matches!(line_bytes.last(), Some(b'\n') | Some(b'\r')) {
                    line_bytes.pop();
                }
                return Ok(String::from_utf8_lossy(&line_bytes).into_owned());
            }
            if self.read_buf.len() > 256 * 1024 {
                return Err(NexusError::Network("IMAP response line exceeded 256 KiB".into()));
            }
            let mut chunk = [0u8; 4096];
            let n = self
                .stream
                .read(&mut chunk)
                .await
                .map_err(|e| NexusError::Network(format!("IMAP socket read error: {}", e)))?;
            if n == 0 {
                return Err(NexusError::Network("IMAP connection closed by server".into()));
            }
            self.read_buf.extend_from_slice(&chunk[..n]);
        }
    }

    async fn read_exact_bytes(&mut self, len: usize) -> NexusResult<Vec<u8>> {
        while self.read_buf.len() < len {
            let mut chunk = [0u8; 16_384];
            let n = timeout(IMAP_CMD_TIMEOUT, self.stream.read(&mut chunk))
                .await
                .map_err(|_| NexusError::Network("Timed out reading IMAP message body".into()))?
                .map_err(|e| NexusError::Network(format!("IMAP literal read error: {}", e)))?;
            if n == 0 {
                return Err(NexusError::Network(
                    "Unexpected EOF reading IMAP literal".into(),
                ));
            }
            self.read_buf.extend_from_slice(&chunk[..n]);
        }
        let out: Vec<u8> = self.read_buf.drain(..len).collect();
        Ok(out)
    }
}

async fn read_line_from_raw(stream: &mut TcpStream, buf: &mut Vec<u8>) -> NexusResult<String> {
    timeout(IMAP_CMD_TIMEOUT, async {
        loop {
            if let Some(nl_pos) = buf.iter().position(|&b| b == b'\n') {
                let mut line_bytes: Vec<u8> = buf.drain(..=nl_pos).collect();
                while matches!(line_bytes.last(), Some(b'\n') | Some(b'\r')) {
                    line_bytes.pop();
                }
                return Ok(String::from_utf8_lossy(&line_bytes).into_owned());
            }
            let mut chunk = [0u8; 1024];
            let n = stream
                .read(&mut chunk)
                .await
                .map_err(|e| NexusError::Network(format!("IMAP TCP read error: {}", e)))?;
            if n == 0 {
                return Err(NexusError::Network("IMAP TCP closed during handshake".into()));
            }
            buf.extend_from_slice(&chunk[..n]);
        }
    })
    .await
    .map_err(|_| NexusError::Network("IMAP handshake read timed out".into()))?
}

pub async fn verify_imap_connection(
    params: &ImapConnectionParams,
    custom_tls: Option<Arc<ClientConfig>>,
) -> NexusResult<ImapDiagnosticResult> {
    let mut sess = ImapSession::connect_and_login(params, custom_tls).await?;
    let supports_idle = sess.supports_idle();
    let count = sess.select_inbox().await?;
    sess.logout().await;

    let idle_str = if supports_idle {
        "RFC 2177 IDLE real-time push supported"
    } else {
        "Polling mode (IDLE not advertised)"
    };
    Ok(ImapDiagnosticResult {
        connected_and_authenticated: true,
        supports_idle,
        inbox_exists_count: count,
        detail: format!(
            "Authenticated over verified {} • INBOX ({} messages) • {}",
            params.security_mode.to_ascii_uppercase(),
            count,
            idle_str
        ),
    })
}

/// Checks whether a parsed MIME email matches a specific `alias@custom_domain` recipient.
pub fn message_matches_alias(parsed: &ParsedMimeEmail, target_alias: &str) -> bool {
    let target = target_alias.trim().to_ascii_lowercase();
    parsed
        .to_addresses
        .iter()
        .any(|addr| addr.trim().eq_ignore_ascii_case(&target))
}

#[derive(Deserialize)]
struct DohAnswer {
    #[serde(rename = "type")]
    record_type: u16,
    data: String,
}

#[derive(Deserialize)]
struct DohResponse {
    #[serde(rename = "Status")]
    status: u32,
    #[serde(rename = "Answer", default)]
    answer: Vec<DohAnswer>,
}

/// Queries DNS MX records for `custom_domain` via DNS-over-HTTPS JSON so NEXUS can
/// distinguish domains with valid mail routing from unconfigured domains.
pub async fn lookup_domain_mx_records(
    http: &reqwest::Client,
    custom_domain: &str,
) -> MxLookupResult {
    let domain = custom_domain
        .trim()
        .trim_start_matches('@')
        .to_ascii_lowercase();
    if domain.is_empty() || !domain.contains('.') {
        return MxLookupResult {
            has_mx: false,
            mx_hosts: Vec::new(),
            summary: "Invalid domain format".into(),
        };
    }

    let endpoints = [
        format!("https://cloudflare-dns.com/dns-query?name={}&type=MX", domain),
        format!("https://dns.google/resolve?name={}&type=MX", domain),
    ];

    for url in endpoints {
        let resp = http
            .get(&url)
            .header("Accept", "application/dns-json")
            .timeout(Duration::from_secs(6))
            .send()
            .await;
        if let Ok(r) = resp {
            if let Ok(doh) = r.json::<DohResponse>().await {
                if doh.status == 0 {
                    let mut hosts: Vec<String> = doh
                        .answer
                        .into_iter()
                        .filter(|a| a.record_type == 15)
                        .map(|a| {
                            a.data
                                .split_whitespace()
                                .last()
                                .unwrap_or(&a.data)
                                .trim_end_matches('.')
                                .to_ascii_lowercase()
                        })
                        .filter(|h| !h.is_empty() && h != ".")
                        .collect();
                    hosts.sort();
                    hosts.dedup();
                    if !hosts.is_empty() {
                        return MxLookupResult {
                            has_mx: true,
                            summary: format!("MX active ({})", hosts.join(", ")),
                            mx_hosts: hosts,
                        };
                    } else {
                        return MxLookupResult {
                            has_mx: false,
                            mx_hosts: Vec::new(),
                            summary: format!("No MX records published for {}", domain),
                        };
                    }
                } else if doh.status == 3 {
                    return MxLookupResult {
                        has_mx: false,
                        mx_hosts: Vec::new(),
                        summary: format!("Domain {} does not exist (NXDOMAIN)", domain),
                    };
                }
            }
        }
    }

    MxLookupResult {
        has_mx: false,
        mx_hosts: Vec::new(),
        summary: "MX lookup unreachable from current network".into(),
    }
}

fn is_imap_quoted_safe(s: &str) -> bool {
    !s.is_empty()
        && s.bytes()
            .all(|b| (0x20..=0x7E).contains(&b) && b != b'\r' && b != b'\n')
}

fn escape_imap_quoted(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        if c == '\\' || c == '"' {
            out.push('\\');
        }
        out.push(c);
    }
    out
}

fn parse_imap_literal_len(line: &str) -> Option<usize> {
    let trimmed = line.trim_end();
    if !trimmed.ends_with('}') {
        return None;
    }
    let open = trimmed.rfind('{')?;
    let inside = trimmed[open + 1..trimmed.len() - 1].trim_end_matches('+');
    inside.parse::<usize>().ok()
}

fn extract_quoted_after(line: &str, keyword: &str) -> Option<String> {
    let upper = line.to_ascii_uppercase();
    let idx = upper.find(&keyword.to_ascii_uppercase())?;
    let after = &line[idx + keyword.len()..];
    let q1 = after.find('"')?;
    let rest = &after[q1 + 1..];
    let q2 = rest.find('"')?;
    Some(rest[..q2].to_string())
}

fn sanitize_server_line(s: &str) -> String {
    s.chars()
        .filter(|c| !c.is_control())
        .take(180)
        .collect()
}
