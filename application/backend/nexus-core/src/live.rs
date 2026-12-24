//! NEXUS LIVE — r31 Part B.
//!
//! Personal IPTV media center backend: import playlists (M3U/M3U8 files or
//! remote URLs, Xtream Codes portals), build a catalog with logos/groups/
//! country/language metadata, favorites, play history, hidden groups, EPG
//! (XMLTV) and a real Health Engine over HTTP probes.
//!
//! Security rules enforced here (never in the UI layer):
//! - Xtream passwords are stored ONLY through `CredentialVault` (OS keyring /
//!   sealed keyring). The DB keeps the username + a URL *template* with
//!   `{LIVE_U}` / `{LIVE_P}` placeholders; real URLs are resolved transiently.
//! - Every remote fetch is SSRF-guarded: scheme allow-list, DNS resolution,
//!   all resolved IPs must be public, redirect policy re-validates every hop,
//!   response size + redirect count + timeouts are bounded.
//! - URLs are redacted before they ever reach logs or stored reports.

use std::collections::HashMap;
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

use chrono::Utc;
use serde::Deserialize;
use serde_json::{Value, json};

use crate::db::Database;
use crate::error::{NexusError, NexusResult};
use crate::tempmail::keyring::CredentialVault;
use crate::tempmail::security::is_private_or_loopback_host;

/// Largest playlist/EPG body accepted from the network (25 MB).
const MAX_REMOTE_BODY_BYTES: u64 = 25 * 1024 * 1024;
/// Largest playlist/EPG body accepted from local files (50 MB).
const MAX_FILE_BODY_BYTES: u64 = 50 * 1024 * 1024;
/// A guide packed with gzip, once it is open.
const MAX_UNPACKED_BYTES: u64 = 200 * 1024 * 1024;
const MAX_REDIRECTS: usize = 5;
const FETCH_TIMEOUT_SECS: u64 = 30;
const HEALTH_PROBE_TIMEOUT_SECS: u64 = 12;
/// Number of dropped-line reasons kept in an import report.
const REPORT_REASONS_MAX: usize = 20;

// ---------------------------------------------------------------------------
// URL redaction
// ---------------------------------------------------------------------------

const SECRET_QUERY_KEYS: [&str; 10] = [
    "password", "pass", "pwd", "token", "auth", "apikey", "api_key", "key", "session", "user",
];

/// Redact credentials from a URL before it is logged or persisted into a
/// report. Strips the userinfo component (`user:pass@host`) and any query
/// parameter whose name looks like a secret.
pub fn redact_url_for_log(raw: &str) -> String {
    let trimmed = raw.trim();
    let Ok(parsed) = url::Url::parse(trimmed) else {
        return "[unparseable url]".to_string();
    };
    let mut cleaned = parsed.clone();
    if !parsed.username().is_empty() {
        let _ = cleaned.set_username("REDACTED");
    }
    if parsed.password().is_some() {
        let _ = cleaned.set_password(Some("REDACTED"));
    }
    // Redact secret-looking query pairs (rebuild manually to keep order).
    let pairs: Vec<(String, String)> = parsed
        .query_pairs()
        .into_iter()
        .map(|(k, v)| (k.into_owned(), v.into_owned()))
        .collect();
    if pairs
        .iter()
        .any(|(k, _)| SECRET_QUERY_KEYS.iter().any(|s| k.eq_ignore_ascii_case(s)))
    {
        let redacted: Vec<String> = pairs
            .iter()
            .map(|(k, v)| {
                if SECRET_QUERY_KEYS.iter().any(|s| k.eq_ignore_ascii_case(s)) {
                    format!("{}=REDACTED", k)
                } else {
                    format!("{}={}", k, v)
                }
            })
            .collect();
        cleaned.set_query(Some(&redacted.join("&")));
    }
    cleaned.to_string()
}

// ---------------------------------------------------------------------------
// SSRF guard
// ---------------------------------------------------------------------------

/// Validate an absolute http(s) URL and make sure every IP it resolves to is
/// public. Returns the URL string normalized.
pub fn validate_public_http_url(raw: &str) -> Result<String, NexusError> {
    let parsed = url::Url::parse(raw.trim())
        .map_err(|_| NexusError::Validation("Not a valid URL.".into()))?;
    match parsed.scheme() {
        "http" | "https" => {}
        _ => {
            return Err(NexusError::Validation(
                "Only http(s) URLs are allowed.".into(),
            ));
        }
    }
    let host = parsed
        .host_str()
        .filter(|h| !h.trim().is_empty())
        .ok_or_else(|| NexusError::Validation("URL has no host.".into()))?;
    // Only a program built for tests has one more address that counts as public: a stand-in for a provider.
    #[cfg(debug_assertions)]
    if std::env::var("NEXUS_LIVE_TEST").is_ok_and(|t| t == format!("{host}:{}", parsed.port_or_known_default().unwrap_or(80))) {
        return Ok(parsed.to_string());
    }
    if is_private_or_loopback_host(host) {
        return Err(NexusError::Validation(
            "Blocked: this address points to a private/loopback network.".into(),
        ));
    }
    // Resolve every address; DNS rebinding is re-checked per redirect hop by
    // the redirect policy below.
    let host_port = format!("{}:{}", host, parsed.port_or_known_default().unwrap_or(80));
    let addrs: Vec<std::net::SocketAddr> = std::net::ToSocketAddrs::to_socket_addrs(&host_port)
        .map_err(|e| NexusError::Network(format!("DNS resolution failed: {}", e)))?
        .collect();
    if addrs.is_empty() {
        return Err(NexusError::Validation(
            "Host did not resolve to any address.".into(),
        ));
    }
    for a in &addrs {
        if is_private_or_loopback_host(&a.ip().to_string()) {
            return Err(NexusError::Validation(
                "Blocked: host resolves to a private/loopback address.".into(),
            ));
        }
    }
    Ok(parsed.to_string())
}

fn redirect_policy() -> reqwest::redirect::Policy {
    reqwest::redirect::Policy::custom(|attempt| {
        if attempt.previous().len() >= MAX_REDIRECTS {
            return attempt.error("too many redirects");
        }
        // Scheme check + textual host check per hop (full DNS re-resolution is
        // performed by the pre-request guard for the initial URL; per-hop we
        // block obvious private hosts and non-http schemes).
        if !matches!(attempt.url().scheme(), "http" | "https") {
            return attempt.error("redirected to a non-http scheme");
        }
        if let Some(h) = attempt.url().host_str() {
            if is_private_or_loopback_host(h) {
                return attempt.error("redirected to a private/loopback host");
            }
        }
        attempt.follow()
    })
}

// ---------------------------------------------------------------------------
// Managed HTTP fetch
// ---------------------------------------------------------------------------

async fn fetch_bytes_limited(
    http: &reqwest::Client,
    raw_url: &str,
    max_bytes: u64,
) -> Result<Vec<u8>, NexusError> {
    let url = validate_public_http_url(raw_url)?;
    let resp = http
        .get(&url)
        .timeout(Duration::from_secs(FETCH_TIMEOUT_SECS))
        .send()
        .await
        .map_err(|e| NexusError::Network(format!("Fetch failed: {}", crate::error::net(&e))))?;
    if !resp.status().is_success() {
        return Err(NexusError::Network(format!(
            "Server answered HTTP {}.",
            resp.status().as_u16()
        )));
    }
    let mut out: Vec<u8> = Vec::new();
    let mut stream = resp;
    while let Some(chunk) = stream
        .chunk()
        .await
        .map_err(|e| NexusError::Network(format!("Read failed: {}", crate::error::net(&e))))?
    {
        if (out.len() as u64) + chunk.len() as u64 > max_bytes {
            return Err(NexusError::Validation(format!(
                "Response exceeds the {} MB limit.",
                max_bytes / (1024 * 1024)
            )));
        }
        out.extend_from_slice(&chunk);
    }
    Ok(out)
}

/// Lists and guides as they are in the wild: packed with gzip or not, UTF-8, UTF-16, or the
/// alphabet of old Windows, where "Città" is no valid UTF-8.
pub fn decode_playlist_bytes(bytes: &[u8]) -> String {
    use std::io::Read;
    if bytes.starts_with(&[0x1F, 0x8B]) {
        let mut open = Vec::new();
        // What is unpacked before an error is still a good part of the guide.
        let _ = flate2::read::MultiGzDecoder::new(bytes)
            .take(MAX_UNPACKED_BYTES)
            .read_to_end(&mut open);
        return crate::documents::decode(&open);
    }
    crate::documents::decode(bytes)
}

// ---------------------------------------------------------------------------
// M3U parser
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Default, PartialEq)]
pub struct M3uEntry {
    pub name: String,
    pub url: String,
    pub tvg_id: Option<String>,
    pub tvg_name: Option<String>,
    pub logo_url: Option<String>,
    pub group: Option<String>,
    pub country: Option<String>,
    pub language: Option<String>,
}

fn parse_extinf_attr_value(line: &str, key: &str) -> Option<String> {
    // attribute="value" or attribute='value' — tolerant of spaces and case.
    let lower = line.to_ascii_lowercase();
    let pat = format!("{}=", key.to_ascii_lowercase());
    let start = lower.find(&pat)? + pat.len();
    let quote = line[start..]
        .chars()
        .next()
        .filter(|c| matches!(c, '"' | '\''))?;
    let rest = &line[start + 1..];
    let end = rest.find(quote)?;
    Some(rest[..end].trim().to_string())
}

/// Where the name of the channel begins: after the first comma that is not inside a value.
/// `group-title="News, Italy"` has one of its own. Where the quotes do not close, the last
/// comma is the best guess.
fn name_comma(line: &str) -> Option<usize> {
    let mut inside: Option<char> = None;
    let mut before = ' ';
    for (i, c) in line.char_indices() {
        match (inside, c) {
            (Some(q), _) if c == q => inside = None,
            (None, '"' | '\'') if before == '=' => inside = Some(c),
            (None, ',') => return Some(i),
            _ => {}
        }
        before = c;
    }
    line.rfind(',')
}

/// Parse a text M3U/M3U8 into entries. Malformed lines are skipped and
/// reported with their line number and reason. `report` receives
/// (line_no, reason) pairs for every discarded entry.
pub fn parse_m3u_text(text: &str) -> (Vec<M3uEntry>, Vec<(usize, String)>) {
    let mut entries: Vec<M3uEntry> = Vec::new();
    let mut report: Vec<(usize, String)> = Vec::new();
    let mut pending: Option<M3uEntry> = None;
    // #EXTGRP may appear either right after #EXTINF or before it; remember the
    // last value and apply it to EXTINF entries lacking group-title.
    let mut last_group: Option<String> = None;
    for (idx, raw_line) in text.lines().enumerate() {
        let line_no = idx + 1;
        let line = raw_line.trim().trim_end_matches('\r').trim();
        if line.is_empty() {
            continue;
        }
        if line
            .get(..8)
            .is_some_and(|s| s.eq_ignore_ascii_case("#EXTINF:"))
        {
            let comma = match name_comma(line) {
                Some(c) => c,
                None => {
                    report.push((line_no, "#EXTINF without comma/name".into()));
                    pending = None;
                    continue;
                }
            };
            let name = line[comma + 1..].trim().to_string();
            if name.is_empty() {
                report.push((line_no, "Empty channel name".into()));
                pending = None;
                continue;
            }
            let entry = M3uEntry {
                name,
                url: String::new(),
                tvg_id: parse_extinf_attr_value(line, "tvg-id"),
                tvg_name: parse_extinf_attr_value(line, "tvg-name"),
                logo_url: parse_extinf_attr_value(line, "tvg-logo"),
                group: parse_extinf_attr_value(line, "group-title").or_else(|| last_group.clone()),
                country: parse_extinf_attr_value(line, "tvg-country"),
                language: parse_extinf_attr_value(line, "tvg-language"),
            };
            pending = Some(entry);
            continue;
        }
        if line.starts_with("#EXTGRP:") {
            let g = line["#EXTGRP:".len()..].trim();
            if !g.is_empty() {
                if let Some(p) = pending.as_mut() {
                    if p.group.is_none() {
                        p.group = Some(g.to_string());
                    }
                }
                last_group = Some(g.to_string());
            }
            continue;
        }
        if line.starts_with('#') {
            // Other directives (#EXTVLCOPT, #KODIPROP, comments...) are ignored.
            continue;
        }
        // URL line — must follow a valid #EXTINF and be http(s).
        match pending.take() {
            Some(mut entry) => {
                let lower_scheme = line.to_ascii_lowercase();
                if lower_scheme.starts_with("http://") || lower_scheme.starts_with("https://") {
                    entry.url = line.to_string();
                    if entry.name.is_empty() {
                        entry.name = "Unnamed channel".into();
                    }
                    entries.push(entry);
                    last_group = None;
                } else {
                    report.push((
                        line_no,
                        format!(
                            "Skipped: unsupported stream scheme ({})",
                            lower_scheme.split(':').next().unwrap_or("?")
                        ),
                    ));
                }
            }
            None => {
                report.push((line_no, "URL without a preceding #EXTINF".into()));
            }
        }
    }
    (entries, report)
}

// ---------------------------------------------------------------------------
// XMLTV (EPG) parser — minimal, resilient
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Default, PartialEq)]
pub struct EpgEntry {
    pub tvg_id: String,
    pub start_utc: String,
    pub stop_utc: Option<String>,
    pub title: String,
    pub description: Option<String>,
}

/// Parse XMLTV `20060115083000 +0100` style timestamps to RFC3339 UTC.
fn parse_xmltv_time(raw: &str) -> Option<String> {
    let mut parts = raw.trim().split_whitespace();
    let digits = parts.next()?;
    if digits.len() < 12 {
        return None;
    }
    let y: i32 = digits.get(0..4)?.parse().ok()?;
    let mo: u32 = digits.get(4..6)?.parse().ok()?;
    let d: u32 = digits.get(6..8)?.parse().ok()?;
    let h: u32 = digits.get(8..10)?.parse().ok()?;
    let mi: u32 = digits.get(10..12)?.parse().ok()?;
    let s: u32 = if digits.len() >= 14 {
        digits.get(12..14)?.parse().ok()?
    } else {
        0
    };
    let offset_secs: i32 = if let Some(off) = parts.next() {
        if off.is_empty() {
            return None;
        }
        let (sign, rest) = if let Some(r) = off.strip_prefix('-') {
            (-1i32, r)
        } else if let Some(r) = off.strip_prefix('+') {
            (1i32, r)
        } else {
            (1i32, off)
        };
        // XMLTV uses "+0100" (no colon); tolerate "+01:00" as well.
        let (oh_str, om_str) = match rest.split_once(':') {
            Some((h, m)) => (h, Some(m)),
            None if rest.len() >= 4 => (rest.get(0..2)?, rest.get(2..4)),
            None => (rest, None),
        };
        let oh: i32 = oh_str.parse().ok().filter(|h| (0..=15).contains(h))?;
        let om: i32 = om_str
            .and_then(|v| v.parse().ok())
            .filter(|m| (0..60).contains(m))
            .unwrap_or(0);
        sign * (oh * 3600 + om * 60)
    } else {
        0
    };
    let naive = chrono::NaiveDate::from_ymd_opt(y, mo, d)?.and_hms_opt(h, mi, s)?;
    use chrono::TimeZone;
    let utc = chrono::Utc.from_local_datetime(&naive).single()?
        - chrono::Duration::seconds(offset_secs as i64);
    Some(utc.to_rfc3339())
}

/// Parse an XMLTV document. Malformed/duplicated entries are skipped.
pub fn parse_xmltv_text(text: &str) -> (Vec<EpgEntry>, usize) {
    use quick_xml::events::Event;
    use std::io::BufReader;
    let mut reader = quick_xml::Reader::from_reader(BufReader::new(text.as_bytes()));
    reader.config_mut().trim_text(true);
    let mut entries: Vec<EpgEntry> = Vec::new();
    let mut dropped = 0usize;
    let mut cur: Option<(String, String, Option<String>)> = None; // (tvg_id, start, stop)
    let mut in_title = false;
    let mut in_desc = false;
    let mut title = String::new();
    let mut desc = String::new();
    let mut buf = Vec::new();
    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => {
                let name = e.name().as_ref().to_ascii_lowercase();
                match name.as_str() {
                    "programme" => {
                        let mut tvg = String::new();
                        let mut start = String::new();
                        let mut stop = String::new();
                        for a in e.attributes().flatten() {
                            let k = a.key.as_ref().to_ascii_lowercase();
                            match k.as_str() {
                                "channel" => tvg = a.value.clone().into_owned(),
                                "start" => start = a.value.clone().into_owned(),
                                "stop" => stop = a.value.clone().into_owned(),
                                _ => {}
                            }
                        }
                        cur = Some((tvg, start, if stop.is_empty() { None } else { Some(stop) }));
                        title.clear();
                        desc.clear();
                    }
                    "title" => in_title = true,
                    "desc" => in_desc = true,
                    _ => {}
                }
            }
            ev @ (Ok(Event::Text(_)) | Ok(Event::GeneralRef(_))) => {
                let txt = match ev {
                    Ok(Event::Text(t)) => t.xml10_content().into_owned(),
                    Ok(Event::GeneralRef(r)) => crate::documents::xml_entity(&r),
                    _ => String::new(),
                };
                if in_title {
                    title.push_str(&txt);
                } else if in_desc {
                    desc.push_str(&txt);
                }
            }
            Ok(Event::End(e)) => {
                let name = e.name().as_ref().to_ascii_lowercase();
                match name.as_str() {
                    "title" => in_title = false,
                    "desc" => in_desc = false,
                    "programme" => {
                        if let Some((tvg, start, stop)) = cur.take() {
                            let title_trim = title.trim().to_string();
                            if tvg.is_empty() || title_trim.is_empty() {
                                dropped += 1;
                            } else if let Some(start_utc) = parse_xmltv_time(&start) {
                                entries.push(EpgEntry {
                                    tvg_id: tvg,
                                    start_utc,
                                    stop_utc: stop.and_then(|s| parse_xmltv_time(&s)),
                                    title: title_trim,
                                    description: if desc.trim().is_empty() {
                                        None
                                    } else {
                                        Some(desc.trim().to_string())
                                    },
                                });
                            } else {
                                dropped += 1;
                            }
                        }
                    }
                    _ => {}
                }
            }
            Ok(Event::Eof) => break,
            Ok(_) => {}
            Err(_) => {
                dropped += 1;
                // Try to resync: quick-xml consumed the buffer; abort parsing
                // rather than looping forever on broken XML.
                break;
            }
        }
        buf.clear();
    }
    (entries, dropped)
}

// ---------------------------------------------------------------------------
// Health states
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HealthState {
    Untested,
    Reachable,
    Unavailable,
    TemporaryError,
    Unsupported,
}

impl HealthState {
    pub fn as_str(self) -> &'static str {
        match self {
            HealthState::Untested => "untested",
            HealthState::Reachable => "reachable",
            HealthState::Unavailable => "unavailable",
            HealthState::TemporaryError => "temporary_error",
            HealthState::Unsupported => "unsupported",
        }
    }
    pub fn from_str(s: &str) -> Self {
        match s {
            "reachable" => HealthState::Reachable,
            "unavailable" => HealthState::Unavailable,
            "temporary_error" => HealthState::TemporaryError,
            "unsupported" => HealthState::Unsupported,
            _ => HealthState::Untested,
        }
    }
}

/// Map an HTTP probe result to a health state.
pub fn classify_probe(status: Option<u16>, detail: &str) -> (HealthState, String) {
    match status {
        Some(200) | Some(206) => (HealthState::Reachable, String::new()),
        Some(401) | Some(403) => (
            HealthState::Unavailable,
            "Rejected by server (401/403)".into(),
        ),
        Some(404) | Some(410) => (HealthState::Unavailable, "Stream not found (404)".into()),
        Some(451) => (
            HealthState::Unavailable,
            "Blocked for legal/geo reasons (451)".into(),
        ),
        Some(c) if (500..600).contains(&c) => {
            (HealthState::TemporaryError, format!("Server error ({})", c))
        }
        Some(c) => (
            HealthState::TemporaryError,
            format!("Unexpected HTTP status ({})", c),
        ),
        None => {
            let d = detail.to_ascii_lowercase();
            if d.contains("unsupported")
                || d.contains("not supported")
                || d.contains("not playable")
                || d.starts_with("rtp")
                || d.starts_with("rtmp")
            {
                (HealthState::Unsupported, detail.to_string())
            } else if d.contains("timed out") || d.contains("timeout") {
                (HealthState::TemporaryError, "Connection timed out".into())
            } else {
                (HealthState::Unavailable, detail.to_string())
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Manager
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
pub struct XtreamImportRequest {
    pub name: String,
    pub host: String,
    pub username: String,
    pub password: String,
    #[serde(default)]
    pub epg_url: Option<String>,
}

#[derive(Clone)]
pub struct LiveManager {
    db: Database,
    keyring: CredentialVault,
    http: reqwest::Client,
    proxy_http: reqwest::Client,
    logo_cache: Arc<std::sync::Mutex<LogoCacheState>>,
}

impl LiveManager {
    pub fn new(db: Database, data_dir: &Path) -> NexusResult<Self> {
        let http = crate::http()
            .user_agent("NEXUS-Desktop-Suite/1.0")
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(FETCH_TIMEOUT_SECS))
            .redirect(redirect_policy())
            .build()
            .map_err(|e| NexusError::Internal(format!("Live HTTP init error: {}", e)))?;
        let proxy_http = crate::http()
            .user_agent("NEXUS-Desktop-Suite/1.0")
            .connect_timeout(Duration::from_secs(10))
            // No total request timeout: proxied media must stream indefinitely.
            // Stalled streams are reaped when the player aborts its request and
            // the response stream is dropped; manifests/logos carry explicit
            // per-request timeouts.
            .redirect(redirect_policy())
            .build()
            .map_err(|e| NexusError::Internal(format!("Live proxy HTTP init error: {}", e)))?;
        Ok(Self {
            keyring: CredentialVault::new(data_dir)?,
            http,
            proxy_http,
            logo_cache: Arc::new(std::sync::Mutex::new(LogoCacheState::new())),
            db,
        })
    }

    fn now() -> String {
        Utc::now().to_rfc3339()
    }

    fn secret_key(playlist_id: &str) -> String {
        format!("live_xtream:{}", playlist_id)
    }

    // -- playlists ----------------------------------------------------------

    pub fn list_playlists(&self) -> NexusResult<Value> {
        let rows = self.db.with_conn(|conn| {
            let mut stmt = conn.prepare(
                "SELECT id, name, kind, source_url, file_path, host, username, epg_url,
                        refresh_interval_mins, enabled, channel_count, last_refresh_at,
                        last_refresh_report, created_at, updated_at
                 FROM live_playlists ORDER BY created_at ASC",
            )?;
            let list = stmt
                .query_map([], |r| {
                    Ok(json!({
                        "id": r.get::<_, String>(0)?,
                        "name": r.get::<_, String>(1)?,
                        "kind": r.get::<_, String>(2)?,
                        "source_url": r.get::<_, Option<String>>(3)?,
                        "file_path": r.get::<_, Option<String>>(4)?,
                        "host": r.get::<_, Option<String>>(5)?,
                        "username": r.get::<_, Option<String>>(6)?,
                        "epg_url": r.get::<_, Option<String>>(7)?,
                        "refresh_interval_mins": r.get::<_, i64>(8)?,
                        "enabled": r.get::<_, i64>(9)? != 0,
                        "channel_count": r.get::<_, i64>(10)?,
                        "last_refresh_at": r.get::<_, Option<String>>(11)?,
                        "last_refresh_report": r
                            .get::<_, Option<String>>(12)?
                            .and_then(|s| serde_json::from_str::<Value>(&s).ok()),
                        "created_at": r.get::<_, String>(13)?,
                        "updated_at": r.get::<_, String>(14)?,
                    }))
                })?
                .collect::<Result<Vec<Value>, rusqlite::Error>>()?;
            Ok(list)
        })?;
        Ok(json!({ "playlists": rows }))
    }

    /// Import an M3U playlist from a remote URL or a local file (exactly one).
    pub async fn import_m3u(
        &self,
        name: &str,
        url: Option<&str>,
        file_path: Option<&str>,
    ) -> NexusResult<Value> {
        let name = normalize_playlist_name(name)?;
        let (bytes, origin_url, origin_file) = match (url, file_path) {
            (Some(u), None) => {
                let b = fetch_bytes_limited(&self.http, u, MAX_REMOTE_BODY_BYTES).await?;
                (b, Some(redact_url_for_log(u)), None)
            }
            (None, Some(p)) => {
                let path = Path::new(p);
                if !path.is_file() {
                    return Err(NexusError::Validation("File not found.".into()));
                }
                let meta = std::fs::metadata(path)?;
                if meta.len() > MAX_FILE_BODY_BYTES {
                    return Err(NexusError::Validation(
                        "File exceeds the 50 MB limit.".into(),
                    ));
                }
                (std::fs::read(path)?, None, Some(p.to_string()))
            }
            _ => {
                return Err(NexusError::Validation(
                    "Provide exactly one of url or file_path.".into(),
                ));
            }
        };
        let text = decode_playlist_bytes(&bytes);
        let (entries, report) = parse_m3u_text(&text);
        if entries.is_empty() {
            return Err(NexusError::Validation(format!(
                "No usable http(s) channels found in the playlist. {} lines were skipped.",
                report.len()
            )));
        }
        self.insert_playlist_channels(
            &name,
            "m3u",
            origin_url,
            origin_file,
            None,
            None,
            None,
            None,
            &entries,
            &report,
        )
    }

    /// Import an Xtream Codes portal: validates credentials against
    /// player_api.php, then syncs live streams. Password goes straight into
    /// the CredentialVault — never into the database.
    pub async fn import_xtream(&self, req: &XtreamImportRequest) -> NexusResult<Value> {
        let name = normalize_playlist_name(&req.name)?;
        let username = req.username.trim();
        let password = req.password.trim();
        if username.is_empty() || password.is_empty() {
            return Err(NexusError::Validation(
                "Username and password are required.".into(),
            ));
        }
        let host = normalize_xtream_host(&req.host)?;
        let base = format!("{}/player_api.php", host.trim_end_matches('/'));
        let api = format!(
            "{}?username={}&password={}",
            base,
            urlencode(username),
            urlencode(password)
        );
        let body = fetch_bytes_limited(&self.http, &api, 8 * 1024 * 1024).await?;
        let parsed: Value = serde_json::from_slice(&body)
            .map_err(|_| NexusError::Validation("Portal did not return valid JSON.".into()))?;
        let auth_ok = parsed
            .get("user_info")
            .and_then(|u| u.get("auth"))
            .and_then(|a| a.as_i64())
            .map(|v| v == 1)
            .unwrap_or(false);
        if !auth_ok {
            return Err(NexusError::Validation(
                "Portal rejected the credentials (auth=0).".into(),
            ));
        }
        let streams_url = format!(
            "{}/get_live_streams.php?username={}&password={}",
            host.trim_end_matches('/'),
            urlencode(username),
            urlencode(password)
        );
        let streams_body =
            fetch_bytes_limited(&self.http, &streams_url, MAX_REMOTE_BODY_BYTES).await?;
        let streams: Value = serde_json::from_slice(&streams_body).unwrap_or(Value::Null);
        let empty = Vec::new();
        let items = streams.as_array().unwrap_or(&empty);
        let mut entries: Vec<M3uEntry> = Vec::new();
        for it in items {
            let Some(id) = it.get("stream_id").and_then(|v| v.as_i64()) else {
                continue;
            };
            let Some(ch_name) = it.get("name").and_then(|v| v.as_str()) else {
                continue;
            };
            let template = format!(
                "{}/live/{username}/{{LIVE_P}}/{id}.m3u8",
                host.trim_end_matches('/')
            );
            entries.push(M3uEntry {
                name: ch_name.to_string(),
                url: template,
                tvg_id: it
                    .get("epg_channel_id")
                    .and_then(|v| v.as_str())
                    .map(str::to_string),
                tvg_name: None,
                logo_url: it
                    .get("stream_icon")
                    .and_then(|v| v.as_str())
                    .map(str::to_string),
                group: it
                    .get("group_title")
                    .and_then(|v| v.as_str())
                    .map(str::to_string),
                country: None,
                language: None,
            });
        }
        if entries.is_empty() {
            return Err(NexusError::Validation(
                "Portal authenticated but returned no live streams.".into(),
            ));
        }
        let result = self.insert_playlist_channels(
            &name,
            "xtream",
            None,
            None,
            Some(&host),
            Some(username),
            None,
            req.epg_url.as_deref(),
            &entries,
            &[],
        )?;
        // Store the password in the OS keyring (or sealed fallback).
        let playlist_id = result
            .get("playlist")
            .and_then(|p| p.get("id"))
            .and_then(|i| i.as_str())
            .ok_or_else(|| NexusError::Internal("Playlist id missing after import".into()))?
            .to_string();
        self.keyring
            .put_secret(&Self::secret_key(&playlist_id), password)?;
        Ok(result)
    }

    #[allow(clippy::too_many_arguments)]
    fn insert_playlist_channels(
        &self,
        name: &str,
        kind: &str,
        source_url: Option<String>,
        file_path: Option<String>,
        host: Option<&str>,
        username: Option<&str>,
        _existing_id: Option<&str>,
        epg_url: Option<&str>,
        entries: &[M3uEntry],
        report: &[(usize, String)],
    ) -> NexusResult<Value> {
        let id = format!("live-{}", short_uuid());
        let now = Self::now();
        let epg_redacted = epg_url.map(redact_url_for_log);
        let import_report = json!({
            "total_lines": entries.len() + report.len(),
            "imported": entries.len(),
            "skipped": report.len(),
            "reasons": report
                .iter()
                .take(REPORT_REASONS_MAX)
                .map(|(l, r)| json!({ "line": l, "reason": r }))
                .collect::<Vec<_>>(),
        });
        let report_json = serde_json::to_string(&import_report)?;
        let now_utc = Self::now();
        self.db.with_conn(|conn| {
            conn.execute(
                "INSERT INTO live_playlists (id, name, kind, source_url, file_path, host, username,
                        epg_url, refresh_interval_mins, enabled, channel_count, last_refresh_at,
                        last_refresh_report, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 0, 1, ?9, ?10, ?11, ?12, ?12)",
                rusqlite::params![
                    id,
                    name,
                    kind,
                    source_url,
                    file_path,
                    host,
                    username,
                    epg_redacted,
                    entries.len() as i64,
                    now_utc,
                    report_json,
                    now
                ],
            )?;
            let mut stmt = conn.prepare(
                "INSERT OR IGNORE INTO live_channels (id, playlist_id, name, tvg_id, tvg_name,
                        logo_url, group_name, country, language, url_template, url_scheme,
                        state, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 'untested', ?12)",
            )?;
            for e in entries {
                let scheme = e.url.split("://").next().unwrap_or("http").to_string();
                let scheme = if scheme.len() > 5 {
                    "http".into()
                } else {
                    scheme
                };
                stmt.execute(rusqlite::params![
                    format!("lch-{}", short_uuid()),
                    id,
                    e.name,
                    e.tvg_id,
                    e.tvg_name,
                    e.logo_url,
                    e.group,
                    e.country,
                    e.language,
                    e.url,
                    scheme,
                    now
                ])?;
            }
            Ok(())
        })?;
        Ok(json!({
            "playlist": {
                "id": id,
                "name": name,
                "kind": kind,
                "channel_count": entries.len(),
            },
            "report": import_report,
        }))
    }

    pub fn update_playlist(&self, args: &Value) -> NexusResult<Value> {
        let id = args
            .get("id")
            .and_then(|v| v.as_str())
            .ok_or_else(|| NexusError::Validation("Playlist id is required.".into()))?;
        let name = args.get("name").and_then(|v| v.as_str()).map(str::trim);
        let epg_url = args.get("epg_url").and_then(|v| v.as_str()).map(str::trim);
        let refresh = args.get("refresh_interval_mins").and_then(|v| v.as_i64());
        if let Some(n) = name {
            if n.is_empty() {
                return Err(NexusError::Validation("Name cannot be empty.".into()));
            }
        }
        let epg_redacted = epg_url.map(redact_url_for_log);
        let n = self.db.with_conn(|conn| {
            conn.execute(
                "UPDATE live_playlists SET
                    name = COALESCE(?2, name),
                    epg_url = COALESCE(?3, epg_url),
                    refresh_interval_mins = COALESCE(?4, refresh_interval_mins),
                    updated_at = ?5
                 WHERE id = ?1",
                rusqlite::params![id, name, epg_redacted, refresh, Self::now()],
            )
            .map_err(NexusError::from)
        })?;
        if n == 0 {
            return Err(NexusError::Validation("Playlist not found.".into()));
        }
        Ok(json!({ "updated": true }))
    }

    pub fn set_playlist_enabled(&self, id: &str, enabled: bool) -> NexusResult<Value> {
        let n = self.db.with_conn(|conn| {
            conn.execute(
                "UPDATE live_playlists SET enabled = ?2, updated_at = ?3 WHERE id = ?1",
                rusqlite::params![id, enabled as i64, Self::now()],
            )
            .map_err(NexusError::from)
        })?;
        if n == 0 {
            return Err(NexusError::Validation("Playlist not found.".into()));
        }
        Ok(json!({ "enabled": enabled }))
    }

    /// Delete a playlist and ALL its data: channels, hidden groups, EPG,
    /// play history, keyring secret, row.
    pub fn remove_playlist(&self, id: &str, confirm: bool) -> NexusResult<Value> {
        if !confirm {
            return Err(NexusError::Validation(
                "confirm=true is required to delete a playlist.".into(),
            ));
        }
        let removed = self.db.with_conn(|conn| {
            let channels = conn.execute("DELETE FROM live_channels WHERE playlist_id=?1", [id])?;
            let epg = conn.execute("DELETE FROM live_epg_entries WHERE playlist_id=?1", [id])?;
            let hist = conn.execute("DELETE FROM live_play_history WHERE playlist_id=?1", [id])?;
            conn.execute("DELETE FROM live_hidden_groups WHERE playlist_id=?1", [id])?;
            let rows = conn.execute("DELETE FROM live_playlists WHERE id=?1", [id])?;
            Ok((rows, channels, epg, hist))
        })?;
        // Secret removal is best-effort (the row is authoritative).
        let _ = self.keyring.delete_secret(&Self::secret_key(id));
        if removed.0 == 0 {
            return Err(NexusError::Validation("Playlist not found.".into()));
        }
        Ok(json!({
            "removed": true,
            "channels": removed.1,
            "epg_entries": removed.2,
            "history": removed.3,
        }))
    }

    /// Re-fetch + re-sync an existing playlist (manual refresh).
    pub async fn refresh_playlist(&self, id: &str) -> NexusResult<Value> {
        let (kind, source_url, file_path, host, username, enabled) = self.db.with_conn(|conn| {
            conn.query_row(
                "SELECT kind, source_url, file_path, host, username, enabled
                 FROM live_playlists WHERE id=?1",
                [id],
                |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, Option<String>>(1)?,
                        r.get::<_, Option<String>>(2)?,
                        r.get::<_, Option<String>>(3)?,
                        r.get::<_, Option<String>>(4)?,
                        r.get::<_, i64>(5)? != 0,
                    ))
                },
            )
            .map_err(|_| NexusError::Validation("Playlist not found.".into()))
        })?;
        if !enabled {
            return Err(NexusError::Validation(
                "Playlist is disabled; enable it before refreshing.".into(),
            ));
        }
        let (entries, report): (Vec<M3uEntry>, Vec<(usize, String)>) = match kind.as_str() {
            "m3u" => {
                let bytes = if let Some(u) = &source_url {
                    fetch_bytes_limited(&self.http, u, MAX_REMOTE_BODY_BYTES).await?
                } else if let Some(p) = &file_path {
                    let path = Path::new(p);
                    if !path.is_file() {
                        return Err(NexusError::Validation(
                            "The imported file no longer exists on disk; re-import it.".into(),
                        ));
                    }
                    std::fs::read(path)?
                } else {
                    return Err(NexusError::Internal("M3U playlist has no source.".into()));
                };
                let text = decode_playlist_bytes(&bytes);
                parse_m3u_text(&text)
            }
            "xtream" => {
                let (host_s, username_s) = (
                    host.clone().unwrap_or_default(),
                    username.clone().unwrap_or_default(),
                );
                let password = self
                    .keyring
                    .get_secret(&Self::secret_key(id))?
                    .unwrap_or_default();
                if password.is_empty() {
                    return Err(NexusError::Validation(
                        "Portal password missing from the vault; re-import the playlist.".into(),
                    ));
                }
                let api = format!(
                    "{}/player_api.php?username={}&password={}",
                    host_s.trim_end_matches('/'),
                    urlencode(&username_s),
                    urlencode(&password)
                );
                let body = fetch_bytes_limited(&self.http, &api, 8 * 1024 * 1024).await?;
                let parsed: Value = serde_json::from_slice(&body).map_err(|_| {
                    NexusError::Validation("Portal did not return valid JSON.".into())
                })?;
                let auth_ok = parsed
                    .get("user_info")
                    .and_then(|u| u.get("auth"))
                    .and_then(|a| a.as_i64())
                    .map(|v| v == 1)
                    .unwrap_or(false);
                if !auth_ok {
                    return Err(NexusError::Validation(
                        "Portal rejected the stored credentials. Re-import the playlist.".into(),
                    ));
                }
                let streams_url = format!(
                    "{}/get_live_streams.php?username={}&password={}",
                    host_s.trim_end_matches('/'),
                    urlencode(&username_s),
                    urlencode(&password)
                );
                let sb =
                    fetch_bytes_limited(&self.http, &streams_url, MAX_REMOTE_BODY_BYTES).await?;
                let streams: Value = serde_json::from_slice(&sb).unwrap_or(Value::Null);
                let empty = Vec::new();
                let mut out = Vec::new();
                for it in streams.as_array().unwrap_or(&empty) {
                    let (Some(sid), Some(ch_name)) = (
                        it.get("stream_id").and_then(|v| v.as_i64()),
                        it.get("name").and_then(|v| v.as_str()),
                    ) else {
                        continue;
                    };
                    out.push(M3uEntry {
                        name: ch_name.to_string(),
                        url: format!(
                            "{}/live/{}/{}/{}.m3u8",
                            host_s.trim_end_matches('/'),
                            username_s,
                            "{LIVE_P}",
                            sid
                        ),
                        tvg_id: it
                            .get("epg_channel_id")
                            .and_then(|v| v.as_str())
                            .map(str::to_string),
                        tvg_name: None,
                        logo_url: it
                            .get("stream_icon")
                            .and_then(|v| v.as_str())
                            .map(str::to_string),
                        group: it
                            .get("group_title")
                            .and_then(|v| v.as_str())
                            .map(str::to_string),
                        country: None,
                        language: None,
                    });
                }
                (out, Vec::new())
            }
            other => {
                return Err(NexusError::Internal(format!(
                    "Unknown playlist kind '{}'.",
                    other
                )));
            }
        };
        // Re-sync channels: upsert by (playlist_id, url_template); keep
        // favorite/play stats/state of surviving channels; drop vanished ones.
        let now = Self::now();
        let import_report = json!({
            "imported": entries.len(),
            "skipped": report.len(),
            "reasons": report
                .iter()
                .take(REPORT_REASONS_MAX)
                .map(|(l, r)| json!({ "line": l, "reason": r }))
                .collect::<Vec<_>>(),
            "refreshed_at": now,
        });
        let report_json = serde_json::to_string(&import_report)?;
        self.db.with_conn(|conn| {
            conn.execute(
                "UPDATE live_playlists SET last_refresh_at=?2, last_refresh_report=?3, updated_at=?2 WHERE id=?1",
                rusqlite::params![id, now, report_json],
            )?;
            for e in &entries {
                let scheme = e.url.split("://").next().unwrap_or("http").to_string();
                conn.execute(
                    "INSERT INTO live_channels (id, playlist_id, name, tvg_id, tvg_name, logo_url,
                            group_name, country, language, url_template, url_scheme, state, created_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 'untested', ?12)
                     ON CONFLICT(playlist_id, url_template) DO UPDATE SET
                        name=excluded.name, tvg_id=excluded.tvg_id, tvg_name=excluded.tvg_name,
                        logo_url=excluded.logo_url, group_name=excluded.group_name,
                        country=excluded.country, language=excluded.language",
                    rusqlite::params![
                        format!("lch-{}", short_uuid()),
                        id,
                        e.name,
                        e.tvg_id,
                        e.tvg_name,
                        e.logo_url,
                        e.group,
                        e.country,
                        e.language,
                        e.url,
                        scheme,
                        now
                    ],
                )?;
            }
            Ok(())
        })?;
        // Drop channels that disappeared from the source (transparent: their
        // favorites/history are removed with them, never auto-marked offline).
        self.prune_vanished_channels(id, &entries)?;
        let count = self.db.with_conn(|conn| {
            conn.query_row(
                "SELECT COUNT(*) FROM live_channels WHERE playlist_id=?1",
                [id],
                |r| r.get::<_, i64>(0),
            )
            .map_err(NexusError::from)
        })?;
        self.db.with_conn(|conn| {
            conn.execute(
                "UPDATE live_playlists SET channel_count=?2 WHERE id=?1",
                rusqlite::params![id, count],
            )?;
            Ok(())
        })?;
        Ok(json!({ "refreshed": true, "channel_count": count, "report": import_report }))
    }

    fn prune_vanished_channels(&self, playlist_id: &str, entries: &[M3uEntry]) -> NexusResult<()> {
        let keep: Vec<String> = entries.iter().map(|e| e.url.clone()).collect();
        self.db.with_conn(|conn| {
            let existing: Vec<String> = {
                let mut stmt =
                    conn.prepare("SELECT url_template FROM live_channels WHERE playlist_id=?1")?;
                let rows = stmt
                    .query_map([playlist_id], |r| r.get::<_, String>(0))?
                    .collect::<Result<Vec<String>, rusqlite::Error>>()?;
                rows
            };
            let mut removed = 0usize;
            for url in existing {
                if !keep.contains(&url) {
                    removed += conn.execute(
                        "DELETE FROM live_channels WHERE playlist_id=?1 AND url_template=?2",
                        rusqlite::params![playlist_id, url],
                    )?;
                }
            }
            let _ = removed;
            Ok(())
        })?;
        Ok(())
    }

    /// Refresh every enabled playlist whose auto-refresh interval has elapsed.
    /// The frontend calls this on a timer (no server-side cron in the host).
    pub async fn refresh_due(&self) -> NexusResult<Value> {
        let intervals: HashMap<String, i64> = self.db.with_conn(|conn| {
            let mut stmt = conn
                .prepare("SELECT id, refresh_interval_mins, last_refresh_at FROM live_playlists")?;
            let rows = stmt
                .query_map([], |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, i64>(1)?,
                        r.get::<_, Option<String>>(2)?,
                    ))
                })?
                .collect::<Result<Vec<(String, i64, Option<String>)>, rusqlite::Error>>()?;
            let mut map = HashMap::new();
            for (id, mins, last) in rows {
                if mins > 0 {
                    let due = match last {
                        None => true,
                        Some(ts) => chrono::DateTime::parse_from_rfc3339(&ts)
                            .map(|t| t < Utc::now() - chrono::Duration::minutes(mins))
                            .unwrap_or(true),
                    };
                    if due {
                        map.insert(id, mins);
                    }
                }
            }
            Ok(map)
        })?;
        let mut refreshed = Vec::new();
        let mut errors = Vec::new();
        for id in intervals.keys() {
            match self.refresh_playlist(id).await {
                Ok(_) => refreshed.push(id.clone()),
                Err(e) => errors.push(json!({ "playlist_id": id, "error": e.to_string() })),
            }
        }
        Ok(json!({ "refreshed": refreshed.len(), "errors": errors }))
    }

    // -- channels -----------------------------------------------------------

    #[allow(clippy::too_many_arguments)]
    pub fn list_channels(&self, args: &Value) -> NexusResult<Value> {
        let playlist_id = args.get("playlist_id").and_then(|v| v.as_str());
        let view = args.get("view").and_then(|v| v.as_str()).unwrap_or("all");
        let search = args
            .get("search")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let country = args.get("country").and_then(|v| v.as_str());
        let language = args.get("language").and_then(|v| v.as_str());
        let group = args.get("group").and_then(|v| v.as_str());
        let sort = args
            .get("sort")
            .and_then(|v| v.as_str())
            .unwrap_or("name_asc");
        let limit = args
            .get("limit")
            .and_then(|v| v.as_i64())
            .unwrap_or(500)
            .clamp(1, 2000) as usize;
        let offset = args
            .get("offset")
            .and_then(|v| v.as_i64())
            .unwrap_or(0)
            .max(0) as usize;

        // The words of the request travel as parameters, never inside the question.
        let mut wants: Vec<String> = Vec::new();
        let mut which = String::from(
            "FROM live_channels c
             JOIN live_playlists p ON p.id = c.playlist_id AND p.enabled = 1
             WHERE 1=1",
        );
        // Hidden groups are excluded unless the request targets that group
        // explicitly (so the UI can still show what it hides).
        if group.is_none() {
            which.push_str(
                " AND NOT EXISTS (SELECT 1 FROM live_hidden_groups h
                    WHERE h.playlist_id = c.playlist_id AND h.group_name = c.group_name)",
            );
        }
        match view {
            "favorites" => which.push_str(" AND c.favorite = 1"),
            "recent" => which.push_str(" AND c.last_played_at IS NOT NULL"),
            _ => {}
        }
        if let Some(s) = search {
            wants.push(s.into());
            which.push_str(" AND (has_text(c.name, ?1) OR has_text(c.tvg_name, ?1))");
        }
        for (column, value) in [
            ("playlist_id", playlist_id),
            ("country", country),
            ("language", language),
            ("group_name", group),
        ] {
            if let Some(v) = value {
                wants.push(v.into());
                which.push_str(&format!(" AND c.{column} = ?{}", wants.len()));
            }
        }
        let order = match sort {
            "name_desc" => "c.name DESC",
            "group_asc" => "IFNULL(c.group_name,'') ASC, c.name ASC",
            "recent" => "c.last_played_at DESC",
            "play_count" => "c.play_count DESC",
            _ => "c.name COLLATE NOCASE ASC",
        };
        let sql = format!(
            "SELECT c.id, c.playlist_id, c.name, c.tvg_id, c.tvg_name, c.logo_url, c.group_name,
                    c.country, c.language, c.state, c.state_detail, c.last_checked_at, c.favorite,
                    c.play_count, c.last_played_at, p.name
             {which} ORDER BY {order} LIMIT {limit} OFFSET {offset}"
        );
        let (total, channels) = self.db.with_conn(|conn| {
            let wants = || rusqlite::params_from_iter(wants.iter());
            let total: i64 =
                conn.query_row(&format!("SELECT COUNT(*) {which}"), wants(), |r| r.get(0))?;
            let mut stmt = conn.prepare(&sql)?;
            let rows = stmt
                .query_map(wants(), |r| {
                    Ok(json!({
                        "id": r.get::<_, String>(0)?,
                        "playlist_id": r.get::<_, String>(1)?,
                        "name": r.get::<_, String>(2)?,
                        "tvg_id": r.get::<_, Option<String>>(3)?,
                        "tvg_name": r.get::<_, Option<String>>(4)?,
                        "logo_url": r.get::<_, Option<String>>(5)?,
                        "group": r.get::<_, Option<String>>(6)?,
                        "country": r.get::<_, Option<String>>(7)?,
                        "language": r.get::<_, Option<String>>(8)?,
                        "state": r.get::<_, String>(9)?,
                        "state_detail": r.get::<_, Option<String>>(10)?,
                        "last_checked_at": r.get::<_, Option<String>>(11)?,
                        "favorite": r.get::<_, i64>(12)? != 0,
                        "play_count": r.get::<_, i64>(13)?,
                        "last_played_at": r.get::<_, Option<String>>(14)?,
                        "playlist_name": r.get::<_, String>(15)?,
                    }))
                })?
                .collect::<Result<Vec<Value>, rusqlite::Error>>()?;
            Ok((total, rows))
        })?;
        Ok(json!({ "total": total, "channels": channels }))
    }

    pub fn set_favorite(&self, channel_id: &str, favorite: bool) -> NexusResult<Value> {
        let n = self.db.with_conn(|conn| {
            conn.execute(
                "UPDATE live_channels SET favorite=?2 WHERE id=?1",
                rusqlite::params![channel_id, favorite as i64],
            )
            .map_err(NexusError::from)
        })?;
        if n == 0 {
            return Err(NexusError::Validation("Channel not found.".into()));
        }
        Ok(json!({ "favorite": favorite }))
    }

    /// Record a play: bumps counters on the channel and appends to history.
    pub fn record_play(&self, channel_id: &str) -> NexusResult<Value> {
        let now = Self::now();
        let (playlist_id, name) = self.db.with_conn(|conn| {
            conn.execute(
                "UPDATE live_channels SET play_count=play_count+1, last_played_at=?2 WHERE id=?1",
                rusqlite::params![channel_id, now],
            )?;
            conn.query_row(
                "SELECT c.playlist_id, c.name FROM live_channels c WHERE c.id=?1",
                [channel_id],
                |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
            )
            .map_err(|_| NexusError::Validation("Channel not found.".into()))
        })?;
        let hist_id = format!("lh-{}", short_uuid());
        self.db.with_conn(|conn| {
            conn.execute(
                "INSERT INTO live_play_history (id, channel_id, playlist_id, played_at)
                 VALUES (?1, ?2, ?3, ?4)",
                rusqlite::params![hist_id, channel_id, playlist_id, now],
            )?;
            // Keep history bounded (last 500 plays).
            conn.execute(
                "DELETE FROM live_play_history WHERE id IN (
                    SELECT id FROM live_play_history ORDER BY played_at DESC LIMIT -1 OFFSET 500)",
                [],
            )?;
            Ok(())
        })?;
        Ok(json!({ "recorded": true, "channel": name, "at": now }))
    }

    /// Resolve the playable URL of a channel. For Xtream playlists the
    /// password placeholder is substituted from the CredentialVault here —
    /// the resolved URL is returned once to the player and NEVER logged.
    pub fn resolve_channel_url(&self, channel_id: &str) -> NexusResult<Value> {
        let (playlist_id, kind, url_template): (String, String, String) =
            self.db.with_conn(|conn| {
                conn.query_row(
                    "SELECT c.playlist_id, p.kind, c.url_template
                 FROM live_channels c JOIN live_playlists p ON p.id=c.playlist_id
                 WHERE c.id=?1",
                    [channel_id],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                )
                .map_err(|_| NexusError::Validation("Channel not found.".into()))
            })?;
        let mut url = url_template.clone();
        if kind == "xtream" && (url.contains("{LIVE_U}") || url.contains("{LIVE_P}")) {
            let password = self
                .keyring
                .get_secret(&Self::secret_key(&playlist_id))?
                .unwrap_or_default();
            if password.is_empty() {
                return Err(NexusError::Validation(
                    "Portal password missing from the vault; re-import the playlist.".into(),
                ));
            }
            url = url.replace("{LIVE_P}", &password);
            let username = self.db.with_conn(|conn| {
                conn.query_row(
                    "SELECT IFNULL(username,'') FROM live_playlists WHERE id=?1",
                    [playlist_id.as_str()],
                    |r| r.get::<_, String>(0),
                )
                .map_err(NexusError::from)
            })?;
            url = url.replace("{LIVE_U}", &username);
        }
        let scheme = url.split("://").next().unwrap_or("").to_ascii_lowercase();
        if !matches!(scheme.as_str(), "http" | "https") {
            return Err(NexusError::Validation(format!(
                "This stream uses '{}' which the in-app player cannot play.",
                if scheme.is_empty() {
                    "unknown"
                } else {
                    scheme.as_str()
                }
            )));
        }
        Ok(json!({ "url": url, "scheme": scheme }))
    }

    pub fn channel_name(&self, id: &str) -> NexusResult<String> {
        self.db.with_conn(|c| c.query_row("SELECT name FROM live_channels WHERE id = ?1", [id], |r| r.get(0)).map_err(|_| NexusError::Validation("Channel not found.".into())))
    }

    /// Health probe for ONE channel: ranged GET, bounded timeout.
    pub async fn check_channel(&self, channel_id: &str) -> NexusResult<Value> {
        let resolved = self.resolve_channel_url(channel_id)?;
        let url = resolved
            .get("url")
            .and_then(|v| v.as_str())
            .ok_or_else(|| NexusError::Internal("resolve returned no url".into()))?
            .to_string();
        let scheme = resolved
            .get("scheme")
            .and_then(|v| v.as_str())
            .unwrap_or("http")
            .to_string();
        let (state, detail) = if scheme != "http" && scheme != "https" {
            (
                HealthState::Unsupported,
                format!("Scheme '{}' not playable in-app", scheme),
            )
        } else {
            match validate_public_http_url(&url) {
                Err(_) => (
                    // A private host inside the user's own playlist is still a
                    // real stream they own; mark it unsupported for the probe.
                    HealthState::Unsupported,
                    "Private/loopback address — not probed".into(),
                ),
                Ok(safe_url) => {
                    let attempt = self
                        .http
                        .get(&safe_url)
                        .header("Range", "bytes=0-1")
                        .timeout(Duration::from_secs(HEALTH_PROBE_TIMEOUT_SECS))
                        .send()
                        .await;
                    match attempt {
                        Ok(resp) => {
                            let code = resp.status().as_u16();
                            let (s, d) = classify_probe(Some(code), "");
                            (s, d)
                        }
                        Err(e) => {
                            let (s, d) = classify_probe(None, &e.to_string());
                            (s, d)
                        }
                    }
                }
            }
        };
        let now = Self::now();
        self.db.with_conn(|conn| {
            conn.execute(
                "UPDATE live_channels SET state=?2, state_detail=?3, last_checked_at=?4 WHERE id=?1",
                rusqlite::params![channel_id, state.as_str(), detail, now],
            )?;
            Ok(())
        })?;
        Ok(
            json!({ "id": channel_id, "state": state.as_str(), "detail": detail, "checked_at": now }),
        )
    }

    /// Health report for one playlist (per-state counts, no auto-removal).
    pub fn playlist_health_report(&self, playlist_id: &str) -> NexusResult<Value> {
        self.db.with_conn(|conn| {
            let mut stmt = conn.prepare(
                "SELECT state, COUNT(*) FROM live_channels WHERE playlist_id=?1 GROUP BY state",
            )?;
            let rows = stmt
                .query_map([playlist_id], |r| {
                    Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))
                })?
                .collect::<Result<Vec<(String, i64)>, rusqlite::Error>>()?;
            let mut counts = json!({
                "untested": 0, "reachable": 0, "unavailable": 0,
                "temporary_error": 0, "unsupported": 0
            });
            let mut total = 0i64;
            for (s, c) in rows {
                total += c;
                if let Some(slot) = counts.get_mut(s.as_str()) {
                    if let Some(cur) = slot.as_i64() {
                        *slot = json!(cur + c);
                    }
                }
            }
            Ok(json!({ "playlist_id": playlist_id, "total": total, "states": counts }))
        })
    }

    // -- groups / facets ------------------------------------------------------

    pub fn list_groups(&self, playlist_id: Option<&str>) -> NexusResult<Value> {
        let rows = self.db.with_conn(|conn| {
            let mut stmt = conn.prepare(
                "SELECT c.playlist_id, c.group_name, COUNT(*) as n,
                        EXISTS(SELECT 1 FROM live_hidden_groups h
                               WHERE h.playlist_id=c.playlist_id AND h.group_name=c.group_name) as hidden
                 FROM live_channels c JOIN live_playlists p ON p.id=c.playlist_id AND p.enabled=1
                 WHERE ?1 IS NULL OR c.playlist_id = ?1
                 GROUP BY c.playlist_id, c.group_name ORDER BY n DESC",
            )?;
            let rows = stmt
                .query_map([playlist_id], |r| {
                    Ok(json!({
                        "playlist_id": r.get::<_, String>(0)?,
                        "group": r.get::<_, String>(1)?,
                        "count": r.get::<_, i64>(2)?,
                        "hidden": r.get::<_, i64>(3)? != 0,
                    }))
                })?
                .collect::<Result<Vec<Value>, rusqlite::Error>>()?;
            Ok(rows)
        })?;
        Ok(json!({ "groups": rows }))
    }

    pub fn list_facets(&self, playlist_id: Option<&str>) -> NexusResult<Value> {
        let (countries, languages) = self.db.with_conn(|conn| {
            let fetch = |col: &str| -> NexusResult<Vec<Value>> {
                let mut stmt = conn.prepare(&format!(
                    "SELECT {col}, COUNT(*) as n FROM live_channels c
                     JOIN live_playlists p ON p.id=c.playlist_id AND p.enabled=1
                     WHERE IFNULL(c.{col},'') != '' AND (?1 IS NULL OR c.playlist_id = ?1)
                     GROUP BY {col} ORDER BY n DESC"
                ))?;
                let rows = stmt
                    .query_map([playlist_id], |r| {
                        Ok(json!({
                            "value": r.get::<_, String>(0)?,
                            "count": r.get::<_, i64>(1)?,
                        }))
                    })?
                    .collect::<Result<Vec<Value>, rusqlite::Error>>()?;
                Ok(rows)
            };
            Ok((fetch("country")?, fetch("language")?))
        })?;
        Ok(json!({ "countries": countries, "languages": languages }))
    }

    pub fn set_group_hidden(
        &self,
        playlist_id: &str,
        group: &str,
        hidden: bool,
    ) -> NexusResult<Value> {
        let n = self.db.with_conn(|conn| {
            if hidden {
                conn.execute(
                    "INSERT OR IGNORE INTO live_hidden_groups (playlist_id, group_name) VALUES (?1, ?2)",
                    rusqlite::params![playlist_id, group],
                )?;
            } else {
                conn.execute(
                    "DELETE FROM live_hidden_groups WHERE playlist_id=?1 AND group_name=?2",
                    rusqlite::params![playlist_id, group],
                )?;
            }
            Ok(1i64)
        })?;
        Ok(json!({ "playlist_id": playlist_id, "group": group, "hidden": hidden, "applied": n }))
    }

    // -- EPG -----------------------------------------------------------------

    pub async fn import_epg(
        &self,
        playlist_id: &str,
        url: Option<&str>,
        file_path: Option<&str>,
    ) -> NexusResult<Value> {
        let bytes = match (url, file_path) {
            (Some(u), None) => fetch_bytes_limited(&self.http, u, MAX_REMOTE_BODY_BYTES).await?,
            (None, Some(p)) => {
                let path = Path::new(p);
                if !path.is_file() {
                    return Err(NexusError::Validation("EPG file not found.".into()));
                }
                let meta = std::fs::metadata(path)?;
                if meta.len() > MAX_FILE_BODY_BYTES {
                    return Err(NexusError::Validation(
                        "EPG file exceeds the 50 MB limit.".into(),
                    ));
                }
                std::fs::read(path)?
            }
            _ => {
                return Err(NexusError::Validation(
                    "Provide exactly one of url or file_path.".into(),
                ));
            }
        };
        let text = decode_playlist_bytes(&bytes);
        let (entries, dropped) = parse_xmltv_text(&text);
        if entries.is_empty() {
            return Err(NexusError::Validation(
                "No valid <programme> entries found in the XMLTV document.".into(),
            ));
        }
        let now = Self::now();
        let inserted = self.db.with_conn(|conn| {
            conn.execute("DELETE FROM live_epg_entries WHERE playlist_id=?1", [playlist_id])?;
            let mut stmt = conn.prepare(
                "INSERT OR IGNORE INTO live_epg_entries (id, playlist_id, tvg_id, start_utc, stop_utc, title, description)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            )?;
            let mut n = 0i64;
            for e in &entries {
                n += stmt.execute(rusqlite::params![
                    format!("epg-{}", short_uuid()),
                    playlist_id,
                    e.tvg_id,
                    e.start_utc,
                    e.stop_utc,
                    e.title,
                    e.description
                ])? as i64;
            }
            Ok(n)
        })?;
        // Remember the source (redacted) for transparency.
        if let Some(u) = url {
            self.db.with_conn(|conn| {
                conn.execute(
                    "UPDATE live_playlists SET epg_url=?2, updated_at=?3 WHERE id=?1",
                    rusqlite::params![playlist_id, redact_url_for_log(u), now],
                )?;
                Ok(())
            })?;
        }
        Ok(json!({
            "playlist_id": playlist_id,
            "imported": inserted,
            "dropped": dropped,
            "total": entries.len(),
        }))
    }

    /// Now/Next for the given channels (or all channels with a tvg-id in the
    /// playlist) mapped via tvg-id against the stored XMLTV grid.
    pub fn epg_now(
        &self,
        playlist_id: &str,
        channel_ids: Option<Vec<String>>,
    ) -> NexusResult<Value> {
        let now = Utc::now().to_rfc3339();
        let now_s = now.as_str();
        let channels: Vec<(String, String, Option<String>)> = self.db.with_conn(|conn| {
            let only = channel_ids
                .as_ref()
                .filter(|ids| !ids.is_empty())
                .map(|ids| json!(ids).to_string());
            let mut stmt = conn.prepare(
                "SELECT id, name, tvg_id FROM live_channels
                 WHERE playlist_id = ?1 AND tvg_id IS NOT NULL
                   AND (?2 IS NULL OR id IN (SELECT value FROM json_each(?2)))",
            )?;
            let rows = stmt
                .query_map(rusqlite::params![playlist_id, only], |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, Option<String>>(2)?,
                    ))
                })?
                .collect::<Result<Vec<(String, String, Option<String>)>, rusqlite::Error>>()?;
            Ok(rows)
        })?;
        let mut out = Vec::new();
        for (ch_id, ch_name, tvg) in channels {
            let Some(tvg) = tvg else { continue };
            let (now_e, next_e) = self.db.with_conn(|conn| {
                let current = conn
                    .query_row(
                        "SELECT start_utc, stop_utc, title, description FROM live_epg_entries
                         WHERE playlist_id=?1 AND tvg_id=?2 AND start_utc <= ?3
                               AND (stop_utc IS NULL OR stop_utc > ?3)
                         ORDER BY start_utc DESC LIMIT 1",
                        rusqlite::params![playlist_id, tvg, now_s],
                        |r| {
                            Ok(json!({
                                "start": r.get::<_, String>(0)?,
                                "stop": r.get::<_, Option<String>>(1)?,
                                "title": r.get::<_, String>(2)?,
                                "description": r.get::<_, Option<String>>(3)?,
                            }))
                        },
                    )
                    .ok();
                let next = conn
                    .query_row(
                        "SELECT start_utc, stop_utc, title, description FROM live_epg_entries
                         WHERE playlist_id=?1 AND tvg_id=?2 AND start_utc > ?3
                         ORDER BY start_utc ASC LIMIT 1",
                        rusqlite::params![playlist_id, tvg, now_s],
                        |r| {
                            Ok(json!({
                                "start": r.get::<_, String>(0)?,
                                "stop": r.get::<_, Option<String>>(1)?,
                                "title": r.get::<_, String>(2)?,
                                "description": r.get::<_, Option<String>>(3)?,
                            }))
                        },
                    )
                    .ok();
                Ok((current, next))
            })?;
            out.push(json!({
                "channel_id": ch_id,
                "channel_name": ch_name,
                "tvg_id": tvg,
                "now": now_e,
                "next": next_e,
            }));
        }
        Ok(json!({ "now": now, "entries": out }))
    }

    /// Remove ALL NEXUS LIVE data (playlists, channels, EPG, history, secrets).
    pub fn reset_all(&self) -> NexusResult<Value> {
        let xtream_ids: Vec<String> = self.db.with_conn(|conn| {
            let mut stmt = conn.prepare("SELECT id FROM live_playlists WHERE kind='xtream'")?;
            let rows = stmt
                .query_map([], |r| r.get::<_, String>(0))?
                .collect::<Result<Vec<String>, rusqlite::Error>>()?;
            Ok(rows)
        })?;
        let counts = self.db.with_conn(|conn| {
            let channels = conn.execute("DELETE FROM live_channels", [])?;
            let epg = conn.execute("DELETE FROM live_epg_entries", [])?;
            let hist = conn.execute("DELETE FROM live_play_history", [])?;
            conn.execute("DELETE FROM live_hidden_groups", [])?;
            let playlists = conn.execute("DELETE FROM live_playlists", [])?;
            Ok((playlists, channels, epg, hist))
        })?;
        for id in xtream_ids {
            let _ = self.keyring.delete_secret(&Self::secret_key(&id));
        }
        Ok(json!({
            "removed_playlists": counts.0,
            "removed_channels": counts.1,
            "removed_epg": counts.2,
            "removed_history": counts.3,
        }))
    }
}

// ---------------------------------------------------------------------------
// r35: same-origin HLS/logo proxy + channel diagnostics
// ---------------------------------------------------------------------------
//
// Root cause fixed here: the WebView is a secure context whose CSP pins
// connect-src to 'self', so hls.js could never fetch provider URLs directly
// (that was the universal manifestLoadError). The backend now exposes
// same-origin proxy endpoints: it fetches upstream server-side with the same
// SSRF guard used everywhere else and rewrites playlist URIs so every child
// request (variant playlists, segments, keys, init sections) loops back
// through the proxy. Xtream credentials stay server-side: the root URL can
// be resolved by channel id alone and is never echoed to logs or the UI.

/// Hard cap for proxied manifest bodies.
const PROXY_MANIFEST_MAX_BYTES: usize = 2 * 1024 * 1024;
/// Bytes sniffed to decide whether an upstream body is an HLS manifest.
const PROXY_SNIFF_BYTES: usize = 512;
/// Hard cap for proxied logo bodies.
const PROXY_LOGO_MAX_BYTES: usize = 8 * 1024 * 1024;
/// How long a failed logo fetch stays cached (anti retry-storm).
const LOGO_NEGATIVE_TTL_SECS: u64 = 300;
/// Bounded logo cache: entry count + total bytes.
const LOGO_CACHE_MAX_ENTRIES: usize = 300;
const LOGO_CACHE_MAX_BYTES: usize = 48 * 1024 * 1024;

/// What the proxy obtained upstream.
pub enum LiveProxyPayload {
    /// HLS playlist with every URI rewritten to loop through the proxy.
    Manifest { body: String },
    /// Anything else (segments, direct TS streams, MP4, garbage): raw stream.
    Direct {
        resp: reqwest::Response,
        peeked: Vec<u8>,
    },
}

pub struct ProxyFetchResult {
    pub payload: LiveProxyPayload,
    pub content_type: String,
}

struct LogoEntry {
    ct: String,
    bytes: Vec<u8>,
}

struct LogoCacheState {
    map: HashMap<String, LogoEntry>,
    order: std::collections::VecDeque<String>,
    bytes_total: usize,
    negatives: HashMap<String, std::time::Instant>,
}

impl LogoCacheState {
    fn new() -> Self {
        Self {
            map: HashMap::new(),
            order: std::collections::VecDeque::new(),
            bytes_total: 0,
            negatives: HashMap::new(),
        }
    }

    fn get(&self, key: &str) -> Option<&LogoEntry> {
        self.map.get(key)
    }

    fn negative_recent(&self, key: &str) -> bool {
        self.negatives
            .get(key)
            .map(|t| t.elapsed() < Duration::from_secs(LOGO_NEGATIVE_TTL_SECS))
            .unwrap_or(false)
    }

    fn insert(&mut self, key: String, entry: LogoEntry) {
        while !self.order.is_empty()
            && (self.bytes_total + entry.bytes.len() > LOGO_CACHE_MAX_BYTES
                || self.map.len() >= LOGO_CACHE_MAX_ENTRIES)
        {
            if let Some(old) = self.order.pop_front() {
                if let Some(removed) = self.map.remove(&old) {
                    self.bytes_total = self.bytes_total.saturating_sub(removed.bytes.len());
                }
                self.negatives.remove(&old);
            }
        }
        if self.bytes_total + entry.bytes.len() <= LOGO_CACHE_MAX_BYTES {
            self.bytes_total += entry.bytes.len();
            self.order.push_back(key.clone());
            self.map.insert(key, entry);
        }
    }

    fn mark_negative(&mut self, key: String) {
        if self.negatives.len() >= 600 {
            self.negatives.clear();
        }
        self.negatives.insert(key, std::time::Instant::now());
    }
}

impl LiveManager {
    // ---- r35 proxy fetch -------------------------------------------------

    async fn proxy_fetch_response(
        &self,
        safe_url: &str,
        range: Option<&str>,
        timeout: Option<Duration>,
    ) -> NexusResult<reqwest::Response> {
        let mut req = self.proxy_http.get(safe_url).header("Accept", "*/*");
        if let Some(r) = range {
            req = req.header("Range", r);
        }
        if let Some(t) = timeout {
            req = req.timeout(t);
        }
        req.send().await.map_err(sanitize_transport_error)
    }

    /// Fetch + classify one proxied URL that has already passed validation.
    async fn proxy_fetch_validated(&self, safe_url: &str) -> NexusResult<ProxyFetchResult> {
        let mut resp = self.proxy_fetch_response(safe_url, None, None).await?;
        let ct = resp
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .split(';')
            .next()
            .unwrap_or("")
            .trim()
            .to_ascii_lowercase();

        // Sniff the first bytes: manifests must be detected server-side so the
        // player never guesses (and direct streams are never mis-parsed).
        let mut peeked: Vec<u8> = Vec::with_capacity(PROXY_SNIFF_BYTES);
        while peeked.len() < PROXY_SNIFF_BYTES {
            match resp.chunk().await {
                Ok(Some(chunk)) => peeked.extend_from_slice(&chunk),
                Ok(None) => break,
                Err(_) => {
                    return Err(NexusError::Network(
                        "Upstream connection dropped before any media data.".into(),
                    ));
                }
            }
        }

        if looks_like_manifest(&peeked, &ct) {
            let mut body = peeked.clone();
            while body.len() < PROXY_MANIFEST_MAX_BYTES {
                match resp.chunk().await {
                    Ok(Some(chunk)) => body.extend_from_slice(&chunk),
                    Ok(None) | Err(_) => break,
                }
            }
            let base = url::Url::parse(safe_url)
                .map_err(|_| NexusError::Internal("Proxy base URL parse failed.".into()))?;
            let rewritten = rewrite_m3u8(&String::from_utf8_lossy(&body), &base);
            Ok(ProxyFetchResult {
                payload: LiveProxyPayload::Manifest { body: rewritten },
                content_type: "application/vnd.apple.mpegurl".into(),
            })
        } else {
            let ct_out = if ct.is_empty() {
                "application/octet-stream".into()
            } else {
                ct
            };
            Ok(ProxyFetchResult {
                payload: LiveProxyPayload::Direct { resp, peeked },
                content_type: ct_out,
            })
        }
    }

    /// Proxy an arbitrary playlist-owned URL. Re-validated here on every call
    /// (including URLs produced by manifest rewriting).
    pub async fn proxy_fetch(&self, raw_url: &str) -> NexusResult<ProxyFetchResult> {
        let safe = validate_public_http_url(raw_url)?;
        self.proxy_fetch_validated(&safe).await
    }

    /// Proxy a channel root stream. Credentials stay server-side: the URL is
    /// resolved from the DB + vault and never echoed to the client or logs.
    pub async fn proxy_fetch_channel(&self, channel_id: &str) -> NexusResult<ProxyFetchResult> {
        let resolved = self.resolve_channel_url(channel_id)?;
        let url = resolved
            .get("url")
            .and_then(|v| v.as_str())
            .ok_or_else(|| NexusError::Internal("resolve returned no url".into()))?
            .to_string();
        let safe = validate_public_http_url(&url).map_err(|_| {
            NexusError::Validation(
                "This channel points to a private or non-public network and cannot be played."
                    .into(),
            )
        })?;
        self.proxy_fetch_validated(&safe).await
    }

    // ---- r35 logo proxy ----------------------------------------------------

    /// Fetch a channel logo with bounded size/time, image-only enforcement
    /// and a bounded positive+negative cache. Failures are cached briefly so
    /// a dead image host is never hammered on every catalog re-render.
    pub async fn logo_fetch(&self, raw_url: &str) -> NexusResult<(String, Vec<u8>, bool)> {
        let safe = validate_public_http_url(raw_url)?;
        {
            let cache = self.logo_cache.lock().unwrap_or_else(|p| p.into_inner());
            if let Some(entry) = cache.get(&safe) {
                return Ok((entry.ct.clone(), entry.bytes.clone(), true));
            }
            if cache.negative_recent(&safe) {
                return Err(NexusError::Validation(
                    "Logo unavailable (recent failure cached).".into(),
                ));
            }
        }

        let mut resp = self
            .proxy_http
            .get(&safe)
            .header("Accept", "image/*,*/*")
            .timeout(Duration::from_secs(10))
            .send()
            .await
            .map_err(sanitize_transport_error)?;

        let status = resp.status();
        if !status.is_success() {
            self.logo_cache
                .lock()
                .unwrap_or_else(|p| p.into_inner())
                .mark_negative(safe.clone());
            return Err(NexusError::Validation(format!(
                "Logo fetch returned HTTP {}.",
                status.as_u16()
            )));
        }

        let ct = resp
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .split(';')
            .next()
            .unwrap_or("")
            .trim()
            .to_ascii_lowercase();

        let mut bytes: Vec<u8> = Vec::new();
        while bytes.len() < PROXY_LOGO_MAX_BYTES {
            match resp.chunk().await {
                Ok(Some(chunk)) => bytes.extend_from_slice(&chunk),
                Ok(None) => break,
                Err(_) => break,
            }
        }
        if bytes.is_empty() || bytes.len() >= PROXY_LOGO_MAX_BYTES {
            self.logo_cache
                .lock()
                .unwrap_or_else(|p| p.into_inner())
                .mark_negative(safe.clone());
            return Err(NexusError::Validation(
                "Logo response is empty or exceeds the size cap.".into(),
            ));
        }

        let ct_final = if ct.starts_with("image/") {
            ct
        } else {
            match sniff_image_magic(&bytes) {
                Some(sniffed) => sniffed,
                None => {
                    self.logo_cache
                        .lock()
                        .unwrap_or_else(|p| p.into_inner())
                        .mark_negative(safe.clone());
                    return Err(NexusError::Validation(
                        "Upstream did not return an image.".into(),
                    ));
                }
            }
        };

        self.logo_cache
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .insert(
                safe,
                LogoEntry {
                    ct: ct_final.clone(),
                    bytes: bytes.clone(),
                },
            );
        Ok((ct_final, bytes, false))
    }

    // ---- r35 diagnostics ---------------------------------------------------

    /// Independent, bounded diagnostics for ONE channel. Distinguishes URL
    /// resolution, upstream reachability, manifest validity, variant
    /// reachability, segment accessibility and logo metadata availability.
    /// NO resolved URL is echoed back (it may embed portal credentials).
    pub async fn diag_channel(&self, channel_id: &str) -> NexusResult<Value> {
        let mut steps: Vec<Value> = Vec::new();

        let resolved = match self.resolve_channel_url(channel_id) {
            Ok(v) => v,
            Err(e) => {
                steps.push(json!({ "name": "url_resolved", "ok": false, "detail": e.to_string() }));
                return Ok(json!({
                    "channel_id": channel_id, "steps": steps,
                    "stream_type": "none", "summary": "unresolved",
                    "logo_url_available": false
                }));
            }
        };
        steps.push(json!({
            "name": "url_resolved", "ok": true,
            "detail": "Stream URL resolved server-side (details withheld)."
        }));

        let url = resolved
            .get("url")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let safe = match validate_public_http_url(&url) {
            Ok(s) => s,
            Err(e) => {
                // Distinguish policy blocks (SSRF guard) from plain DNS/network
                // failures: ".invalid" hosts are unreachable, not blocked.
                let msg = e.to_string();
                let is_policy_block = msg.contains("private/loopback")
                    || msg.contains("non-public")
                    || msg.contains("private network");
                steps.push(json!({
                    "name": "host_allowed", "ok": false,
                    "detail": if is_policy_block {
                        "Private/loopback or non-public host — blocked by SSRF guard.".to_string()
                    } else {
                        format!("Host validation failed (DNS or address): {msg}")
                    }
                }));
                return Ok(json!({
                    "channel_id": channel_id, "steps": steps,
                    "stream_type": "none",
                    "summary": if is_policy_block { "blocked" } else { "unreachable" },
                    "logo_url_available": false
                }));
            }
        };
        steps.push(json!({
            "name": "host_allowed", "ok": true, "detail": "Public host, http(s) only."
        }));

        let logo_available = self
            .db
            .with_conn(|conn| {
                match conn.query_row(
                    "SELECT IFNULL(logo_url,'') FROM live_channels WHERE id=?1",
                    [channel_id],
                    |r| r.get::<_, String>(0),
                ) {
                    Ok(v) => Ok(!v.trim().is_empty()),
                    Err(rusqlite::Error::QueryReturnedNoRows) => Ok(false),
                    Err(e) => Err(NexusError::from(e)),
                }
            })
            .unwrap_or(false);

        let mut resp = match self
            .proxy_fetch_response(&safe, None, Some(Duration::from_secs(8)))
            .await
        {
            Ok(r) => r,
            Err(e) => {
                steps.push(
                    json!({ "name": "manifest_reachable", "ok": false, "detail": e.to_string() }),
                );
                return Ok(json!({
                    "channel_id": channel_id, "steps": steps,
                    "stream_type": "none", "summary": "unreachable",
                    "logo_url_available": logo_available
                }));
            }
        };

        let code = resp.status();
        if !code.is_success() {
            let hint = if matches!(code.as_u16(), 401 | 403) {
                "credentials or authorization may be expired"
            } else {
                "upstream refused the request"
            };
            steps.push(json!({
                "name": "manifest_reachable", "ok": false,
                "detail": format!("HTTP {} — {}", code.as_u16(), hint)
            }));
            return Ok(json!({
                "channel_id": channel_id, "steps": steps,
                "stream_type": "none", "summary": "http-error",
                "logo_url_available": logo_available
            }));
        }
        steps.push(json!({
            "name": "manifest_reachable", "ok": true,
            "detail": format!("HTTP {}", code.as_u16())
        }));

        let ct = resp
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .split(';')
            .next()
            .unwrap_or("")
            .trim()
            .to_ascii_lowercase();

        let mut body: Vec<u8> = Vec::new();
        while body.len() < PROXY_MANIFEST_MAX_BYTES {
            match resp.chunk().await {
                Ok(Some(chunk)) => body.extend_from_slice(&chunk),
                Ok(None) | Err(_) => break,
            }
        }
        let looks = looks_like_manifest(&body[..body.len().min(PROXY_SNIFF_BYTES)], &ct);
        if !looks {
            steps.push(json!({
                "name": "manifest_valid", "ok": false,
                "detail": "Body is not an HLS playlist (no #EXTM3U) — direct stream."
            }));
            return Ok(json!({
                "channel_id": channel_id, "steps": steps,
                "stream_type": "direct", "summary": "direct-stream",
                "logo_url_available": logo_available
            }));
        }
        steps.push(json!({
            "name": "manifest_valid", "ok": true, "detail": "Playlist contains #EXTM3U."
        }));

        let base = url::Url::parse(&safe)
            .map_err(|_| NexusError::Internal("Diag base URL parse failed.".into()))?;
        let text = String::from_utf8_lossy(&body).to_string();

        let segment_uri: Option<String> = if text.contains("#EXT-X-STREAM-INF") {
            match first_stream_uri(&text, &base) {
                Some(variant) => {
                    let mut vresp = match self
                        .proxy_fetch_response(&variant, None, Some(Duration::from_secs(8)))
                        .await
                    {
                        Ok(r) => r,
                        Err(e) => {
                            steps.push(json!({
                                "name": "variant_reachable", "ok": false, "detail": e.to_string()
                            }));
                            return Ok(json!({
                                "channel_id": channel_id, "steps": steps,
                                "stream_type": "hls", "summary": "variant-failing",
                                "logo_url_available": logo_available
                            }));
                        }
                    };
                    let vcode = vresp.status();
                    if !vcode.is_success() {
                        steps.push(json!({
                            "name": "variant_reachable", "ok": false,
                            "detail": format!("HTTP {}", vcode.as_u16())
                        }));
                        return Ok(json!({
                            "channel_id": channel_id, "steps": steps,
                            "stream_type": "hls", "summary": "variant-failing",
                            "logo_url_available": logo_available
                        }));
                    }
                    let mut vbody: Vec<u8> = Vec::new();
                    while vbody.len() < PROXY_MANIFEST_MAX_BYTES {
                        match vresp.chunk().await {
                            Ok(Some(chunk)) => vbody.extend_from_slice(&chunk),
                            Ok(None) | Err(_) => break,
                        }
                    }
                    if !looks_like_manifest(&vbody[..vbody.len().min(PROXY_SNIFF_BYTES)], "") {
                        steps.push(json!({
                            "name": "manifest_valid", "ok": false,
                            "detail": "Variant playlist is not valid HLS."
                        }));
                        return Ok(json!({
                            "channel_id": channel_id, "steps": steps,
                            "stream_type": "hls", "summary": "invalid-variant",
                            "logo_url_available": logo_available
                        }));
                    }
                    steps.push(json!({
                        "name": "variant_reachable", "ok": true,
                        "detail": "Master variant playlist OK."
                    }));
                    let vbase = url::Url::parse(&variant)
                        .map_err(|_| NexusError::Internal("Variant base parse failed.".into()))?;
                    let vtext = String::from_utf8_lossy(&vbody).to_string();
                    first_stream_uri(&vtext, &vbase)
                }
                None => {
                    steps.push(json!({
                        "name": "manifest_valid", "ok": false,
                        "detail": "Master playlist has no variant URI."
                    }));
                    return Ok(json!({
                        "channel_id": channel_id, "steps": steps,
                        "stream_type": "hls", "summary": "invalid-master",
                        "logo_url_available": logo_available
                    }));
                }
            }
        } else {
            first_stream_uri(&text, &base)
        };

        match segment_uri {
            None => {
                steps.push(json!({
                    "name": "segments_accessible", "ok": false,
                    "detail": "No media segment found in playlist."
                }));
                Ok(json!({
                    "channel_id": channel_id, "steps": steps,
                    "stream_type": "hls", "summary": "no-segments",
                    "logo_url_available": logo_available
                }))
            }
            Some(seg) => match validate_public_http_url(&seg) {
                Err(_) => {
                    steps.push(json!({
                        "name": "segments_accessible", "ok": false,
                        "detail": "Segment host failed SSRF validation."
                    }));
                    Ok(json!({
                        "channel_id": channel_id, "steps": steps,
                        "stream_type": "hls", "summary": "segments-failing",
                        "logo_url_available": logo_available
                    }))
                }
                Ok(seg_safe) => {
                    match self
                        .proxy_fetch_response(
                            &seg_safe,
                            Some("bytes=0-1"),
                            Some(Duration::from_secs(6)),
                        )
                        .await
                    {
                        Err(e) => {
                            steps.push(json!({
                                "name": "segments_accessible", "ok": false, "detail": e.to_string()
                            }));
                            Ok(json!({
                                "channel_id": channel_id, "steps": steps,
                                "stream_type": "hls", "summary": "segments-failing",
                                "logo_url_available": logo_available
                            }))
                        }
                        Ok(sresp) => {
                            let scode = sresp.status();
                            let ok = scode.is_success() || scode.as_u16() == 206;
                            steps.push(json!({
                                "name": "segments_accessible", "ok": ok,
                                "detail": format!("HTTP {}", scode.as_u16())
                            }));
                            Ok(json!({
                                "channel_id": channel_id, "steps": steps,
                                "stream_type": "hls",
                                "summary": if ok { "playable-candidate" } else { "segments-failing" },
                                "logo_url_available": logo_available
                            }))
                        }
                    }
                }
            },
        }
    }
}

// ---- r35 free helpers ------------------------------------------------------

/// Map reqwest transport errors to honest, URL-free messages. reqwest's
/// Display can embed the full URL and resolved Xtream URLs embed credentials,
/// so errors never carry the URL.
fn sanitize_transport_error(e: reqwest::Error) -> NexusError {
    let msg = if e.is_timeout() {
        "Upstream timeout."
    } else if e.is_connect() {
        "Upstream connection failed."
    } else if e.is_redirect() {
        "Too many upstream redirects."
    } else {
        "Upstream request failed."
    };
    NexusError::Network(msg.into())
}

/// Decide whether a sniffed body is an HLS manifest. `#EXTM3U` wins; a
/// manifest-y content type with a text-ish first line is accepted too so the
/// player can classify genuine parsing errors instead of load errors.
pub fn looks_like_manifest(peeked: &[u8], content_type: &str) -> bool {
    let s = String::from_utf8_lossy(peeked);
    let t = s.trim_start_matches('\u{feff}').trim_start();
    let ct = content_type.to_ascii_lowercase();
    t.starts_with("#EXTM3U") || (ct.contains("mpegurl") && t.starts_with('#'))
}

/// Best-effort image sniffing for servers that lie about (or omit) the
/// content type. Nothing is ever assigned to the wrong channel: the cache is
/// keyed strictly by the channel's own logo URL.
fn sniff_image_magic(bytes: &[u8]) -> Option<String> {
    if bytes.len() < 4 {
        return None;
    }
    if bytes.starts_with(&[0x89, b'P', b'N', b'G']) {
        return Some("image/png".into());
    }
    if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        return Some("image/jpeg".into());
    }
    if bytes.starts_with(b"GIF8") {
        return Some("image/gif".into());
    }
    if bytes.len() >= 12 && bytes.starts_with(b"RIFF") && &bytes[8..12] == b"WEBP" {
        return Some("image/webp".into());
    }
    if bytes.starts_with(b"BM") {
        return Some("image/bmp".into());
    }
    let head = String::from_utf8_lossy(&bytes[..bytes.len().min(256)]);
    let t = head.trim_start();
    if t.starts_with("<svg") || (t.starts_with("<?xml") && t.contains("<svg")) {
        return Some("image/svg+xml".into());
    }
    None
}

/// Wrap an absolute upstream URL into the same-origin proxy endpoint.
pub fn proxy_wrap_url(abs: &str) -> String {
    format!("/api/live/hls?url={}", urlencode(abs))
}

/// Rewrite an M3U8 (master or media playlist) so every URI — plain-line
/// variant/segment URIs and `URI="..."` attributes (keys, init sections,
/// alternate audio, I-frames) — resolves through the proxy.
pub fn rewrite_m3u8(body: &str, base: &url::Url) -> String {
    let mut out = String::with_capacity(body.len() + 512);
    for line in body.split_inclusive('\n') {
        let raw = line.trim_end_matches(['\n', '\r']);
        let t = raw.trim();
        if t.is_empty() {
            out.push('\n');
            continue;
        }
        if t.starts_with('#') {
            out.push_str(&rewrite_attr_uris(t, base));
            out.push('\n');
        } else {
            match base.join(t) {
                Ok(abs) => {
                    out.push_str(&proxy_wrap_url(abs.as_str()));
                    out.push('\n');
                }
                Err(_) => {
                    out.push_str(t);
                    out.push('\n');
                }
            }
        }
    }
    out
}

fn rewrite_attr_uris(line: &str, base: &url::Url) -> String {
    let mut out = String::with_capacity(line.len() + 64);
    let mut rest = line;
    while let Some(pos) = rest.find("URI=\"") {
        let after = &rest[pos + 5..];
        match after.find('"') {
            Some(end) => {
                out.push_str(&rest[..pos + 5]);
                match base.join(after[..end].trim()) {
                    Ok(abs) => out.push_str(&proxy_wrap_url(abs.as_str())),
                    Err(_) => out.push_str(&after[..end]),
                }
                out.push('"');
                rest = &after[end + 1..];
            }
            None => {
                out.push_str(rest);
                rest = "";
                break;
            }
        }
    }
    out.push_str(rest);
    out
}

/// First plain (non-comment) URI of a playlist — the first variant of a
/// master playlist, or the first segment of a media playlist.
pub fn first_stream_uri(body: &str, base: &url::Url) -> Option<String> {
    for line in body.lines() {
        let t = line.trim();
        if t.is_empty() || t.starts_with('#') {
            continue;
        }
        return base.join(t).ok().map(|u| u.to_string());
    }
    None
}
// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

fn normalize_playlist_name(name: &str) -> NexusResult<String> {
    let n = name.trim();
    if n.is_empty() {
        return Err(NexusError::Validation("Playlist name is required.".into()));
    }
    if n.len() > 120 {
        return Err(NexusError::Validation(
            "Playlist name is too long (max 120 chars).".into(),
        ));
    }
    Ok(n.to_string())
}

fn normalize_xtream_host(raw: &str) -> NexusResult<String> {
    let trimmed = raw.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return Err(NexusError::Validation("Portal host is required.".into()));
    }
    let with_scheme = if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        trimmed.to_string()
    } else {
        format!("http://{}", trimmed)
    };
    // Validate reachability rules (public host) without fetching yet.
    validate_public_http_url(&with_scheme)?;
    Ok(with_scheme)
}

fn urlencode(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char)
            }
            _ => out.push_str(&format!("%{:02X}", b)),
        }
    }
    out
}

fn short_uuid() -> String {
    // 12 hex chars from the OS RNG via uuid v4 when available, else timestamp.
    let u = uuid::Uuid::new_v4();
    u.simple().to_string()[..12].to_string()
}

// ---------------------------------------------------------------------------
// r31 unit tests (pure parsing/redaction/classification — no DB, no network)
// ---------------------------------------------------------------------------

#[cfg(test)]
mod r31_live_tests {
    use super::*;

    #[test]
    fn m3u_parses_attrs_and_crlf() {
        let text = "#EXTM3U\r\n#EXTINF:-1 tvg-id=\"rai1.it\" tvg-name=\"Rai 1\" tvg-logo=\"http://l/1.png\" group-title=\"General\",Rai 1 HD\r\nhttp://stream/rai1.m3u8\r\n#EXTINF:-1 tvg-country=\"IT\" tvg-language=\"ita\" group-title=\"News\",TG1\r\nhttps://stream/tg1?token=abc&type=live\r\n";
        let (entries, report) = parse_m3u_text(text);
        assert!(report.is_empty(), "report: {:?}", report);
        assert_eq!(entries.len(), 2);
        assert_eq!(entries[0].tvg_id.as_deref(), Some("rai1.it"));
        assert_eq!(entries[0].group.as_deref(), Some("General"));
        assert_eq!(entries[0].logo_url.as_deref(), Some("http://l/1.png"));
        assert!(entries[1].url.contains('?'), "query string must survive");
        assert_eq!(entries[1].country.as_deref(), Some("IT"));
    }

    #[test]
    fn names_and_letters_of_real_lists_come_out_right() {
        let text = "\u{feff}#EXTM3U\r\n\
            #EXTINF:-1 tvg-id=\"rai1.it\" group-title=\"News, Italy\" tvg-logo=\"http://a.b/x,y.png\",Rai 1, HD\r\n\
            http://a.b/1\r\n\
            #extinf:-1 group-title='Sport, live',L'altro canale\r\nhttp://a.b/2\r\n\
            #EXTINF:-1 group-title=\"open, Broken name\r\nhttp://a.b/3\r\n";
        let (e, report) = parse_m3u_text(&decode_playlist_bytes(text.as_bytes()));
        assert!(report.is_empty(), "{report:?}");
        let got: Vec<_> = e
            .iter()
            .map(|x| (x.name.as_str(), x.group.as_deref()))
            .collect();
        assert_eq!(
            got,
            [
                ("Rai 1, HD", Some("News, Italy")),
                ("L'altro canale", Some("Sport, live")),
                ("Broken name", None)
            ]
        );
        assert_eq!(e[0].logo_url.as_deref(), Some("http://a.b/x,y.png"));
        // Old Windows letters, and a list packed with gzip.
        assert_eq!(decode_playlist_bytes(b"Citt\xe0 perch\xe9"), "Città perché");
        let mut z = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
        std::io::Write::write_all(&mut z, "Città".as_bytes()).unwrap();
        assert_eq!(decode_playlist_bytes(&z.finish().unwrap()), "Città");
    }

    #[test]
    fn an_absurd_time_zone_in_a_guide_is_left_out() {
        assert_eq!(parse_xmltv_time("20260101120000 +99999999"), None);
        assert_eq!(parse_xmltv_time("20260101120000 +2000000000:00"), None);
        assert_eq!(
            parse_xmltv_time("20260101120000 +0130").unwrap(),
            "2026-01-01T10:30:00+00:00"
        );
    }

    #[test]
    fn m3u_skips_malformed_and_non_http() {
        let text = "#EXTINF:-1,No URL after me\nhttp://orphan-but-no-extinf/x.m3u8\n#EXTINF:-1\n\nrtmp://server/live\n#EXTGRP:Sports\n#EXTINF:-1,With EXTGRP fallback\nhttp://ok/y.m3u8\n";
        let (entries, report) = parse_m3u_text(text);
        // The bare "#EXTINF:-1" (no comma/name) is reported and dropped; the
        // rtmp line that follows has no pending EXTINF so it is reported too.
        // The orphan URL legitimately completes the preceding EXTINF.
        assert_eq!(entries.len(), 2, "{:?}", entries);
        assert_eq!(entries[0].name, "No URL after me");
        assert_eq!(
            entries[1].group.as_deref(),
            Some("Sports"),
            "EXTGRP fallback must apply"
        );
        assert_eq!(
            report.len(),
            2,
            "malformed EXTINF + non-http URL must be reported: {:?}",
            report
        );
        assert!(report.iter().any(|(_, r)| r.contains("without comma")));
        // The rtmp URL arrives with no pending EXTINF -> reported as orphan URL.
        assert!(
            report
                .iter()
                .any(|(_, r)| r.contains("without a preceding #EXTINF")),
            "{:?}",
            report
        );
    }

    #[test]
    fn decode_handles_utf16_bom() {
        let mut bytes: Vec<u8> = vec![0xFF, 0xFE];
        for ch in "Rai Uno éàü".encode_utf16() {
            bytes.extend_from_slice(&ch.to_le_bytes());
        }
        assert_eq!(decode_playlist_bytes(&bytes), "Rai Uno éàü");
    }

    #[test]
    fn redact_strips_userinfo_and_secret_params() {
        let out = redact_url_for_log(
            "http://user:hunter2@portal.example.com/live/u/pw/1.m3u8?password=abc&keep=1",
        );
        assert!(!out.contains("hunter2"), "{}", out);
        assert!(!out.contains("abc"), "{}", out);
        assert!(out.contains("REDACTED"));
        assert!(out.contains("keep=1"), "{}", out);
        let plain = redact_url_for_log("https://cdn.example.com/v/file.m3u8");
        assert!(plain.contains("cdn.example.com/v/file.m3u8"), "{}", plain);
    }

    #[test]
    fn ssrf_blocks_private_and_bad_scheme() {
        assert!(validate_public_http_url("http://127.0.0.1/x").is_err());
        assert!(validate_public_http_url("http://localhost/x").is_err());
        assert!(validate_public_http_url("http://192.168.1.10/x").is_err());
        assert!(validate_public_http_url("http://10.0.0.5/x").is_err());
        assert!(validate_public_http_url("file:///etc/passwd").is_err());
        assert!(validate_public_http_url("ftp://example.com/x").is_err());
        assert!(validate_public_http_url("not a url").is_err());
        // Public DNS name must pass the textual guard (network not contacted).
        assert!(
            validate_public_http_url("https://example.com/x").is_ok()
                || std::net::ToSocketAddrs::to_socket_addrs(&("example.com", 443)).is_err()
        );
    }

    #[test]
    fn xmltv_parses_programme_with_offset() {
        let xml = r#"<?xml version="1.0"?><tv><programme channel="rai1.it" start="20261207210000 +0100" stop="20261207220000 +0100"><title>News</title><desc>Evening news</desc></programme><programme channel="" start="20261207210000"><title>Bad</title></programme></tv>"#;
        let (entries, dropped) = parse_xmltv_text(xml);
        assert_eq!(dropped, 1);
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].tvg_id, "rai1.it");
        assert_eq!(entries[0].title, "News");
        assert!(
            entries[0].start_utc.starts_with("2026-12-07T20:00:00"),
            "{}",
            entries[0].start_utc
        );
        assert_eq!(
            entries[0].stop_utc.as_deref(),
            Some("2026-12-07T21:00:00+00:00")
        );
    }

    #[test]
    fn probe_classification() {
        assert_eq!(classify_probe(Some(200), "").0, HealthState::Reachable);
        assert_eq!(classify_probe(Some(206), "").0, HealthState::Reachable);
        assert_eq!(classify_probe(Some(401), "").0, HealthState::Unavailable);
        assert_eq!(classify_probe(Some(503), "").0, HealthState::TemporaryError);
        assert_eq!(
            classify_probe(None, "connection timed out").0,
            HealthState::TemporaryError
        );
        assert_eq!(
            classify_probe(None, "scheme not supported").0,
            HealthState::Unsupported
        );
    }

    #[test]
    fn extinf_attr_tolerant_parsing() {
        assert_eq!(
            parse_extinf_attr_value(r#"tvg-logo="http://a/b.png" group-title="X""#, "tvg-logo"),
            Some("http://a/b.png".into())
        );
        assert_eq!(
            parse_extinf_attr_value(r#"tvg-id="a.it""#, "tvg-name"),
            None
        );
    }
}

#[cfg(test)]
mod r35_live_tests {
    use super::*;

    fn base() -> url::Url {
        url::Url::parse("https://cdn.example.com/live/master.m3u8").unwrap()
    }

    #[test]
    fn rewrite_master_playlist_wraps_variant_uris() {
        let body =
            "#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-STREAM-INF:BANDWIDTH=2000000\n720p/index.m3u8\n";
        let out = rewrite_m3u8(body, &base());
        assert!(out.contains("#EXT-X-STREAM-INF:BANDWIDTH=2000000\n"));
        let expect = proxy_wrap_url("https://cdn.example.com/live/720p/index.m3u8");
        assert!(out.contains(&expect), "got: {out}");
        assert!(!out.contains("720p/index.m3u8\n"));
    }

    #[test]
    fn rewrite_media_playlist_rewrites_key_map_and_segments() {
        let body = concat!(
            "#EXTM3U\n",
            "#EXT-X-VERSION:4\n",
            "#EXT-X-KEY:METHOD=AES-128,URI=\"keys/k1.key\",IV=0x1234\n",
            "#EXT-X-MAP:URI=\"init.mp4\"\n",
            "#EXTINF:6.0,\n",
            "seg-1.ts?token=abc\n"
        );
        let out = rewrite_m3u8(body, &base());
        assert!(out.contains(&proxy_wrap_url("https://cdn.example.com/live/keys/k1.key")));
        assert!(out.contains(&proxy_wrap_url("https://cdn.example.com/live/init.mp4")));
        assert!(out.contains(&proxy_wrap_url(
            "https://cdn.example.com/live/seg-1.ts?token=abc"
        )));
        assert!(out.contains("IV=0x1234"));
    }

    #[test]
    fn rewrite_preserves_comments_and_blank_lines() {
        let body = "#EXTM3U\n\n# a comment\n#EXTINF:4.0,\nseg.ts\n";
        let out = rewrite_m3u8(body, &base());
        assert!(out.contains("# a comment\n"));
        assert!(out.contains("#EXTINF:4.0,\n"));
        assert!(out.contains("\n\n"));
        assert!(out.contains(&proxy_wrap_url("https://cdn.example.com/live/seg.ts")));
    }

    #[test]
    fn proxy_wrap_url_encodes_query_safely() {
        let wrapped = proxy_wrap_url("https://x.example/s.m3u8?a=1&b=2");
        assert!(wrapped.starts_with("/api/live/hls?url=https%3A%2F%2F"));
        assert!(wrapped.ends_with("%3Fa%3D1%26b%3D2"));
        assert!(!wrapped.contains("&b=2"));
    }

    #[test]
    fn looks_like_manifest_rules() {
        assert!(looks_like_manifest(
            b"#EXTM3U\n#EXT-X-VERSION:3",
            "application/octet-stream"
        ));
        assert!(looks_like_manifest(b"#EXTM3U", ""));
        assert!(!looks_like_manifest(
            b"<html><body>404</body>",
            "application/vnd.apple.mpegurl"
        ));
        assert!(looks_like_manifest(
            b"#EXT-X-VERSION:3",
            "application/x-mpegURL"
        ));
        assert!(!looks_like_manifest(b"", ""));
    }

    #[test]
    fn first_stream_uri_picks_first_plain_line() {
        let body = "#EXTM3U\n# comment\n\nfirst.ts\n#EXTINF:1,\nsecond.ts\n";
        assert_eq!(
            first_stream_uri(body, &base()).as_deref(),
            Some("https://cdn.example.com/live/first.ts")
        );
        assert_eq!(first_stream_uri("#EXTM3U\n", &base()), None);
    }

    #[test]
    fn sniff_image_magic_detects_common_formats() {
        assert_eq!(
            sniff_image_magic(&[0x89, b'P', b'N', b'G', 0, 0]),
            Some("image/png".into())
        );
        assert_eq!(
            sniff_image_magic(&[0xFF, 0xD8, 0xFF, 0xE0]),
            Some("image/jpeg".into())
        );
        assert_eq!(sniff_image_magic(b"GIF89a"), Some("image/gif".into()));
        let webp = b"RIFFxxxxWEBP".to_vec();
        assert_eq!(sniff_image_magic(&webp), Some("image/webp".into()));
        assert_eq!(
            sniff_image_magic(b"<svg xmlns=\"http\">"),
            Some("image/svg+xml".into())
        );
        assert_eq!(sniff_image_magic(b"\x00garbage"), None);
        assert_eq!(sniff_image_magic(&[0x00]), None);
    }

    /// Words of a playlist and of the search box go to the database as they are: an apostrophe, a
    /// percent sign, a zero, or capital letters with an accent.
    #[test]
    fn channels_are_found_by_what_is_written() {
        let dir = tempfile::tempdir().unwrap();
        let db = Database::open(&dir.path().join("nexus.db")).unwrap();
        db.with_conn(|c| {
            c.execute("INSERT INTO live_playlists (id, name, kind, created_at, updated_at) VALUES ('p', 'Casa', 'm3u_url', '', '')", [])?;
            for (i, (name, group)) in [("CITTÀ ALTA TV", "L'Italia"), ("Sconti 100% TV", "L'Italia"), ("Rai 1000", "Rai_ORDER BY")].iter().enumerate() {
                c.execute(
                    "INSERT INTO live_channels (id, playlist_id, name, tvg_id, group_name, country, url_template, created_at) VALUES (?1, 'p', ?2, ?1, ?3, 'IT', 'http://x/' || ?1, '')",
                    rusqlite::params![format!("c{i}"), name, group],
                )?;
            }
            Ok(())
        })
        .unwrap();
        let live = LiveManager::new(db, dir.path()).unwrap();
        let found = |args: Value| -> (i64, usize) {
            let r = live.list_channels(&args).unwrap();
            (
                r["total"].as_i64().unwrap(),
                r["channels"].as_array().unwrap().len(),
            )
        };
        assert_eq!(found(json!({})), (3, 3));
        assert_eq!(found(json!({ "search": "città" })), (1, 1));
        assert_eq!(found(json!({ "search": "100%" })), (1, 1));
        assert_eq!(found(json!({ "search": "_" })), (0, 0));
        assert_eq!(
            found(json!({ "group": "L'Italia", "country": "IT", "playlist_id": "p" })),
            (2, 2)
        );
        assert_eq!(
            found(json!({ "group": "Rai_ORDER BY", "limit": 1 })),
            (1, 1)
        );
        assert_eq!(found(json!({ "search": "x' OR '1'='1" })), (0, 0));
        assert_eq!(found(json!({ "search": "a\u{0}b" })), (0, 0));
        assert_eq!(
            live.list_groups(Some("p")).unwrap()["groups"]
                .as_array()
                .unwrap()
                .len(),
            2
        );
        assert!(
            live.list_groups(Some("a\u{0}'b")).unwrap()["groups"]
                .as_array()
                .unwrap()
                .is_empty()
        );
        assert_eq!(live.list_facets(None).unwrap()["countries"][0]["count"], 3);
        assert!(
            live.epg_now("p", Some(vec!["c0".into(), "'".into()]))
                .is_ok()
        );
    }
}
