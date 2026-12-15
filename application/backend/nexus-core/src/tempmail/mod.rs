//! NEXUS — TEMP MAIL Core Engine (`REISON VISION`).
//!
//! Coordinates:
//! - Multi-provider disposable mailbox creation (`OsRng` CSPRNG) & automatic failover
//! - Strict existing-mailbox identity preservation & credential-sealed session recovery
//! - Real-time Mercure SSE (`Mail.tm` / `Mail.gw`) & RFC 2177 IMAP `IDLE` push listeners
//! - Untrusted MIME parsing, HTML5 AST sanitization, remote image & 1x1 tracker blocking
//! - Contextual OTP & confirmation/magic-link extraction
//! - Private Custom-Domain Catch-All IMAP (`TLS` / `STARTTLS`) + genuine catch-all probe

pub mod blocklist;
pub mod imap;
pub mod keyring;
pub mod mime;
pub mod models;
pub mod otp;
pub mod providers;
pub mod security;

use crate::db::Database;
use crate::error::{NexusError, NexusResult};
use crate::logging::StructuredLogger;
use crate::tempmail::imap::{
    lookup_domain_mx_records, message_matches_alias, verify_imap_connection, ImapConnectionParams,
    ImapSession,
};
use crate::tempmail::keyring::CredentialVault;
use crate::tempmail::models::*;
use crate::tempmail::otp::analyze_message_intelligence;
use crate::tempmail::providers::{
    generate_csprng_username, validate_custom_username, ProviderEndpoints, ProviderRegistry,
    RemoteAttachmentDescriptor, RemoteFullMessage,
};
use crate::tempmail::security::sanitize_email_html;
use chrono::Utc;
use futures_util::StreamExt;
use rusqlite::{params, OptionalExtension};
use rustls::ClientConfig;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::{broadcast, watch, Mutex as AsyncMutex};
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
struct StoredAttachmentRecord {
    pub id: String,
    pub filename: String,
    pub mime_type: String,
    pub size_bytes: u64,
    pub is_dangerous_executable: bool,
    pub local_path: Option<String>,
    pub remote_descriptor: Option<RemoteAttachmentDescriptor>,
}

struct ActiveRealtimeHandle {
    mailbox_id: String,
    mode: String,
    cancel_tx: watch::Sender<bool>,
}

#[derive(Clone)]
pub struct TempMailEngine {
    db: Database,
    logger: StructuredLogger,
    pub keyring: CredentialVault,
    pub registry: ProviderRegistry,
    http: reqwest::Client,
    attachments_root: PathBuf,
    data_dir: PathBuf,
    ws_tx: broadcast::Sender<Value>,
    sync_locks: Arc<Mutex<HashMap<String, Arc<AsyncMutex<()>>>>>,
    realtime_worker: Arc<Mutex<Option<ActiveRealtimeHandle>>>,
    custom_imap_tls: Option<Arc<ClientConfig>>,
}

impl TempMailEngine {
    pub fn new(db: Database, logger: StructuredLogger, data_dir: &Path) -> NexusResult<Self> {
        Self::with_custom_config(db, logger, data_dir, ProviderEndpoints::default(), None)
    }

    pub fn with_custom_config(
        db: Database,
        logger: StructuredLogger,
        data_dir: &Path,
        endpoints: ProviderEndpoints,
        custom_imap_tls: Option<Arc<ClientConfig>>,
    ) -> NexusResult<Self> {
        let http = reqwest::Client::builder()
            .user_agent("NEXUS-Desktop-Suite/1.0")
            .connect_timeout(Duration::from_secs(10))
            .build()
            .map_err(|e| NexusError::Internal(format!("TempMail HTTP init error: {}", e)))?;

        let keyring = CredentialVault::new(data_dir)?;
        let registry = ProviderRegistry::with_endpoints(http.clone(), keyring.clone(), endpoints);
        let attachments_root = data_dir.join("TempMailAttachments");
        std::fs::create_dir_all(&attachments_root)?;
        // Load any previously-refreshed runtime Blocklist Radar snapshot (merged over
        // the embedded binary snapshot — see tempmail::blocklist)
        blocklist::load_runtime_file(data_dir);
        let (ws_tx, _) = broadcast::channel(64);

        let engine = Self {
            db,
            logger,
            keyring,
            registry,
            http,
            attachments_root,
            data_dir: data_dir.to_path_buf(),
            ws_tx,
            sync_locks: Arc::new(Mutex::new(HashMap::new())),
            realtime_worker: Arc::new(Mutex::new(None)),
            custom_imap_tls,
        };
        // Official-lifetime keep-alive: DropMail sessions stay alive forever while
        // periodically accessed; the keeper refreshes the active mailbox every 5 min.
        engine.spawn_retention_keeper();
        Ok(engine)
    }

    pub fn subscribe_events(&self) -> broadcast::Receiver<Value> {
        self.ws_tx.subscribe()
    }

    /// Interval for the DropMail session keep-alive (official mechanism: "session's
    /// expiresAt is bumped each time the session is accessed … can stay alive
    /// forever — as long as it is periodically checked"). 5 minutes is ~120x more
    /// polite than the provider's own 10-second polling example.
    pub const RETENTION_KEEPALIVE_INTERVAL_SECS: u64 = 300;

    fn spawn_retention_keeper(&self) {
        let engine = self.clone();
        tokio::spawn(async move {
            loop {
                tokio::time::sleep(Duration::from_secs(
                    Self::RETENTION_KEEPALIVE_INTERVAL_SECS,
                ))
                .await;
                let active = engine
                    .list_mailboxes()
                    .ok()
                    .and_then(|v| v.into_iter().find(|m| m.is_active));
                if let Some(active) = active {
                    // Only DropMail's documented session semantics genuinely extend
                    // server-side lifetime on access; other providers get nothing
                    // artificial (their mailboxes are long-lived or expire regardless).
                    if active.provider_id == "dropmail" {
                        match engine.keepalive_mailbox(&active.id).await {
                            Ok(v) => engine.emit_ws_event("retention_keepalive", v),
                            Err(e) => engine.emit_ws_event(
                                "retention_keepalive",
                                json!({
                                    "mailbox_id": active.id,
                                    "provider": active.provider_id,
                                    "extends_server_state": false,
                                    "ok": false,
                                    "error": e.to_string(),
                                }),
                            ),
                        }
                    }
                }
            }
        });
    }

    /// Performs the provider's official lifetime-extension access (DropMail:
    /// reading the session bumps `expiresAt` server-side) and reports the result
    /// honestly — never fabricates an extension that the provider does not grant.
    pub async fn keepalive_mailbox(&self, mailbox_id: &str) -> NexusResult<Value> {
        let mbx = self.get_mailbox_by_id(mailbox_id)?;
        let provider = mbx.provider_id.clone();
        let address = mbx.address.clone();

        match provider.as_str() {
            "dropmail" => {
                let res = self.sync_mailbox(mailbox_id).await;
                let (ok, status, error) = match res {
                    Ok(r) => (true, r.mailbox.status.clone(), None),
                    Err(e) => (false, mbx.status.clone(), Some(e.to_string())),
                };
                Ok(json!({
                    "mailbox_id": mailbox_id,
                    "address": address,
                    "provider": provider,
                    "session_accessed": true,
                    "extends_server_state": ok,
                    "ok": ok,
                    "mailbox_status": status,
                    "error": error,
                    "note": "Official DropMail mechanism: every session access extends expiresAt. While NEXUS runs, the auto keep-alive repeats this every 5 minutes.",
                }))
            }
            "private_imap" => Ok(json!({
                "mailbox_id": mailbox_id,
                "address": address,
                "provider": provider,
                "session_accessed": false,
                "extends_server_state": false,
                "ok": true,
                "mailbox_status": mbx.status,
                "note": "Private IMAP keeps a continuous IDLE connection — nothing to extend; mail lives on your own server.",
            })),
            other => Ok(json!({
                "mailbox_id": mailbox_id,
                "address": address,
                "provider": other,
                "session_accessed": false,
                "extends_server_state": false,
                "ok": true,
                "mailbox_status": mbx.status,
                "note": "This provider does not document an official lifetime-extension mechanism; the mailbox is long-lived by design or expires on the provider's own schedule.",
            })),
        }
    }

    fn emit_ws_event(&self, event_name: &str, payload: Value) {
        let _ = self.ws_tx.send(json!({
            "type": "tempmail_event",
            "event": event_name,
            "payload": payload,
            "ts": Utc::now().to_rfc3339(),
        }));
    }

    fn lock_for_mailbox(&self, mailbox_id: &str) -> Arc<AsyncMutex<()>> {
        let mut guard = self.sync_locks.lock().unwrap();
        guard
            .entry(mailbox_id.to_string())
            .or_insert_with(|| Arc::new(AsyncMutex::new(())))
            .clone()
    }

    pub async fn get_state(&self, refresh_catalog: bool) -> NexusResult<TempMailStateSnapshot> {
        if refresh_catalog || self.registry.all_cached_domains().is_empty() {
            let _ = self.registry.refresh_catalog(refresh_catalog).await;
        }
        let imap_cfg = self.get_private_imap_config()?;
        let mailboxes = self.list_mailboxes()?;
        let active_mailbox = mailboxes.iter().find(|m| m.is_active).cloned();
        let messages = if let Some(ref mbx) = active_mailbox {
            self.ensure_realtime_listener(mbx);
            self.list_messages_for_mailbox(&mbx.id)?
        } else {
            self.stop_realtime_listener();
            Vec::new()
        };

        let mut domains = self.registry.all_cached_domains();
        if imap_cfg.enabled
            && !imap_cfg.custom_domain.is_empty()
            && imap_cfg.connection_status == "verified"
        {
            domains.insert(
                0,
                DomainOption {
                    id: format!("private_imap:{}", imap_cfg.custom_domain),
                    domain: imap_cfg.custom_domain.clone(),
                    provider_id: "private_imap".into(),
                    provider_name: "Private Domain IMAP".into(),
                    supports_custom_username: true,
                    is_private_domain: true,
                    is_public_inbox: false,
                    radar_listed: blocklist::is_disposable_domain(&imap_cfg.custom_domain),
                    expires_at: None,
                },
            );
        }

        Ok(TempMailStateSnapshot {
            active_mailbox,
            mailboxes,
            messages,
            providers: self.registry.snapshots(),
            domains,
            private_imap: imap_cfg,
            secret_storage_backend: self.keyring.backend_label().to_string(),
        })
    }

    pub async fn refresh_providers(&self) -> NexusResult<Value> {
        let mut domains = self.registry.refresh_catalog(true).await;
        let imap_cfg = self.get_private_imap_config()?;
        if imap_cfg.enabled
            && !imap_cfg.custom_domain.is_empty()
            && imap_cfg.connection_status == "verified"
        {
            domains.insert(
                0,
                DomainOption {
                    id: format!("private_imap:{}", imap_cfg.custom_domain),
                    domain: imap_cfg.custom_domain.clone(),
                    provider_id: "private_imap".into(),
                    provider_name: "Private Domain IMAP".into(),
                    supports_custom_username: true,
                    is_private_domain: true,
                    is_public_inbox: false,
                    radar_listed: blocklist::is_disposable_domain(&imap_cfg.custom_domain),
                    expires_at: None,
                },
            );
        }
        Ok(json!({
            "providers": self.registry.snapshots(),
            "domains": domains,
        }))
    }

    /// Stores or clears a provider API key (currently TempMail.lol free-account key)
    /// inside the sealed OS keyring — never in SQLite plaintext.
    pub fn set_provider_api_key(&self, provider_id: &str, api_key: &str) -> NexusResult<Value> {
        let secret_key = match provider_id {
            "tempmail_lol" => "provider_api_key:tempmail_lol",
            other => {
                return Err(NexusError::Validation(format!(
                    "Provider '{}' does not use a user-supplied API key.",
                    other
                )))
            }
        };
        let trimmed = api_key.trim();
        if trimmed.is_empty() {
            self.keyring.delete_secret(secret_key)?;
            self.logger.info(
                "tempmail",
                "Cleared stored TempMail.lol API key from the sealed keyring",
            );
            return Ok(json!({
                "provider_id": provider_id,
                "stored": false,
                "backend": self.keyring.backend_label(),
            }));
        }
        if !trimmed.starts_with("tempmail.") || trimmed.len() < 16 {
            return Err(NexusError::Validation(
                "That does not look like a TempMail.lol API key (expected a token shaped like `tempmail.20260101.…`). Create a free key at https://tempmail.lol/account.".into(),
            ));
        }
        self.keyring.put_secret(secret_key, trimmed)?;
        self.logger.info(
            "tempmail",
            "Stored TempMail.lol API key in the sealed OS keyring",
        );
        Ok(json!({
            "provider_id": provider_id,
            "stored": true,
            "backend": self.keyring.backend_label(),
        }))
    }

    /// Refreshes the runtime Blocklist Radar snapshot from the canonical upstream
    /// list when the cached copy is older than 7 days. Failures are advisory-only:
    /// the embedded snapshot keeps working offline.
    pub async fn refresh_blocklist_radar(&self, force: bool) -> NexusResult<Value> {
        let age = blocklist::runtime_file_age_secs(&self.data_dir);
        if !force {
            if let Some(a) = age {
                if a < blocklist::RUNTIME_REFRESH_INTERVAL_SECS {
                    return Ok(json!({
                        "refreshed": false,
                        "reason": "fresh",
                        "age_secs": a,
                        "source": "runtime_file",
                    }));
                }
            }
        }
        let http = reqwest::Client::builder()
            .user_agent("NEXUS-Desktop-Suite/1.0")
            .connect_timeout(Duration::from_secs(8))
            .timeout(Duration::from_secs(15))
            .build()
            .map_err(|e| NexusError::Internal(format!("Radar HTTP init error: {}", e)))?;
        let resp = http
            .get(blocklist::UPSTREAM_URL)
            .send()
            .await
            .map_err(|e| NexusError::Network(format!("Blocklist Radar fetch failed: {}", e)))?;
        if !resp.status().is_success() {
            return Err(NexusError::Network(format!(
                "Blocklist Radar fetch returned HTTP {}",
                resp.status()
            )));
        }
        let body = resp.text().await?;
        let entries: Vec<String> = body.lines().map(|l| l.to_string()).collect();
        if entries.len() < 1000 {
            return Err(NexusError::Network(
                "Blocklist Radar upstream returned a suspiciously small list — refusing to overwrite".into(),
            ));
        }
        blocklist::store_runtime_file(&self.data_dir, &entries)?;
        blocklist::set_runtime_entries(entries);
        self.logger.info(
            "tempmail",
            "Refreshed disposable-domain Blocklist Radar from upstream",
        );
        Ok(json!({
            "refreshed": true,
            "source": "upstream",
            "age_secs": 0,
        }))
    }

    pub async fn create_mailbox(
        &self,
        req: CreateMailboxRequest,
    ) -> NexusResult<CreateMailboxResponse> {
        let imap_cfg = self.get_private_imap_config()?;
        let req_dom_clean = req
            .domain
            .as_deref()
            .map(|d| d.trim().trim_start_matches('@').to_ascii_lowercase())
            .filter(|d| !d.is_empty());

        let wants_private_imap = req.provider_id.as_deref() == Some("private_imap")
            || (req_dom_clean.is_some()
                && imap_cfg.enabled
                && !imap_cfg.custom_domain.is_empty()
                && req_dom_clean.as_deref() == Some(imap_cfg.custom_domain.as_str()));

        if wants_private_imap {
            let mbx = self
                .create_private_domain_alias(req.custom_username.as_deref(), &imap_cfg)
                .await?;
            self.ensure_realtime_listener(&mbx);
            self.emit_ws_event("mailbox_created", json!({ "mailbox_id": mbx.id }));
            return Ok(CreateMailboxResponse {
                mailbox: mbx,
                used_fallback: false,
                fallback_notice: None,
            });
        }

        if self.registry.all_cached_domains().is_empty() {
            let _ = self.registry.refresh_catalog(false).await;
        }

        let (prov, used_fallback, fallback_notice) = self
            .registry
            .create_disposable_mailbox(
                req.provider_id.as_deref(),
                req_dom_clean.as_deref(),
                req.custom_username.as_deref(),
                req.allow_public_inbox,
            )
            .await?;

        let mailbox_id = Uuid::new_v4().to_string();
        let now = Utc::now().to_rfc3339();

        // Seal credentials BEFORE exposing mailbox in database or UI
        self.keyring.put_mailbox_secret(&mailbox_id, &prov.secret)?;

        self.db.with_conn(|conn| {
            conn.execute("UPDATE tempmail_mailboxes SET is_active = 0", [])?;
            conn.execute(
                r#"
                INSERT INTO tempmail_mailboxes (
                    id, address, local_part, domain, provider_id, provider_name,
                    remote_account_id, retention_label, expires_at, status, status_reason,
                    is_active, is_private_domain, message_count, unread_count,
                    created_at, last_activity_at
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'active', NULL, 1, 0, 0, 0, ?10, ?10)
                "#,
                params![
                    mailbox_id,
                    prov.address,
                    prov.local_part,
                    prov.domain,
                    prov.provider_id,
                    prov.provider_name,
                    prov.remote_account_id,
                    prov.retention_label,
                    prov.expires_at,
                    now,
                ],
            )?;
            Ok(())
        })?;

        self.logger.info(
            "tempmail",
            &format!(
                "Provisioned verified mailbox {} via {}",
                prov.address, prov.provider_name
            ),
        );

        let record = self.get_mailbox_by_id(&mailbox_id)?;
        self.ensure_realtime_listener(&record);
        self.emit_ws_event("mailbox_created", json!({ "mailbox_id": record.id }));

        Ok(CreateMailboxResponse {
            mailbox: record,
            used_fallback,
            fallback_notice,
        })
    }

    async fn create_private_domain_alias(
        &self,
        custom_username: Option<&str>,
        imap_cfg: &PrivateImapConfigPublic,
    ) -> NexusResult<MailboxRecord> {
        if !imap_cfg.enabled || imap_cfg.custom_domain.is_empty() {
            return Err(NexusError::Validation(
                "Configure and enable Private Domain IMAP before generating custom-domain aliases."
                    .into(),
            ));
        }
        if !imap_cfg.has_saved_password {
            return Err(NexusError::Auth(
                "No IMAP App Password is saved in the OS Credential Vault.".into(),
            ));
        }
        if imap_cfg.connection_status != "verified" {
            return Err(NexusError::Validation(
                "Verify IMAP connection & authentication before creating custom-domain aliases."
                    .into(),
            ));
        }

        let local_part = match custom_username {
            Some(u) if !u.trim().is_empty() => validate_custom_username(u)?,
            _ => format!("nx-{}", generate_csprng_username(9)),
        };
        let address = format!("{}@{}", local_part, imap_cfg.custom_domain);

        // Prevent duplicate active alias collisions
        let existing_id: Option<String> = self.db.with_conn(|conn| {
            conn.query_row(
                "SELECT id FROM tempmail_mailboxes WHERE lower(address) = lower(?1) LIMIT 1",
                params![address],
                |r| r.get(0),
            )
            .optional()
            .map_err(Into::into)
        })?;
        if let Some(eid) = existing_id {
            return self.switch_mailbox(&eid).await.map(|(m, _)| m);
        }

        let mailbox_id = Uuid::new_v4().to_string();
        let now = Utc::now().to_rfc3339();
        let retention = if imap_cfg.catch_all_status == "verified" {
            "Verified Catch-All Custom Domain".to_string()
        } else {
            "Custom Domain Alias (Catch-all delivery unverified)".to_string()
        };

        self.db.with_conn(|conn| {
            conn.execute("UPDATE tempmail_mailboxes SET is_active = 0", [])?;
            conn.execute(
                r#"
                INSERT INTO tempmail_mailboxes (
                    id, address, local_part, domain, provider_id, provider_name,
                    remote_account_id, retention_label, expires_at, status, status_reason,
                    is_active, is_private_domain, message_count, unread_count,
                    created_at, last_activity_at
                ) VALUES (?1, ?2, ?3, ?4, 'private_imap', 'Private Domain IMAP', ?5, ?6, NULL, 'active', NULL, 1, 1, 0, 0, ?7, ?7)
                "#,
                params![
                    mailbox_id,
                    address,
                    local_part,
                    imap_cfg.custom_domain,
                    imap_cfg.account_email,
                    retention,
                    now,
                ],
            )?;
            Ok(())
        })?;

        self.get_mailbox_by_id(&mailbox_id)
    }

    pub async fn switch_mailbox(
        &self,
        mailbox_id: &str,
    ) -> NexusResult<(MailboxRecord, Vec<InboxMessageSummary>)> {
        let _ = self.get_mailbox_by_id(mailbox_id)?;
        let now = Utc::now().to_rfc3339();
        self.db.with_conn(|conn| {
            conn.execute("UPDATE tempmail_mailboxes SET is_active = 0", [])?;
            conn.execute(
                "UPDATE tempmail_mailboxes SET is_active = 1, last_activity_at = ?2 WHERE id = ?1",
                params![mailbox_id, now],
            )?;
            Ok(())
        })?;
        let mbx = self.get_mailbox_by_id(mailbox_id)?;
        self.ensure_realtime_listener(&mbx);
        let msgs = self.list_messages_for_mailbox(mailbox_id)?;
        Ok((mbx, msgs))
    }

    pub async fn sync_mailbox(&self, mailbox_id: &str) -> NexusResult<SyncMailboxResponse> {
        let mtx = self.lock_for_mailbox(mailbox_id);
        let _guard = mtx.lock().await;

        let mbx = self.get_mailbox_by_id(mailbox_id)?;
        let known_remote_ids = self.known_remote_ids_for_mailbox(mailbox_id)?;

        if mbx.provider_id == "private_imap" {
            return self.sync_private_imap_alias(&mbx, &known_remote_ids).await;
        }

        let mut secret = self
            .keyring
            .get_mailbox_secret(mailbox_id)?
            .unwrap_or_default();
        let remote_account_id = self.get_remote_account_id(mailbox_id)?;

        match self
            .registry
            .sync_existing_mailbox(
                &mbx.provider_id,
                &mbx.address,
                &mbx.local_part,
                &remote_account_id,
                &mut secret,
                &known_remote_ids,
            )
            .await
        {
            Ok((_listings, new_full, secret_updated)) => {
                if secret_updated {
                    let _ = self.keyring.put_mailbox_secret(mailbox_id, &secret);
                }
                let inserted = self.ingest_new_messages(&mbx, new_full)?;
                self.update_mailbox_status(mailbox_id, "active", None)?;
                let updated_mbx = self.get_mailbox_by_id(mailbox_id)?;
                let all_msgs = self.list_messages_for_mailbox(mailbox_id)?;

                if !inserted.is_empty() {
                    self.notify_incoming_messages(&updated_mbx, &inserted);
                }

                Ok(SyncMailboxResponse {
                    mailbox: updated_mbx,
                    messages: all_msgs,
                    new_messages: inserted,
                    synced_at: Utc::now().to_rfc3339(),
                })
            }
            Err(err) => {
                // Preserve existing mailbox identity — NEVER replace its provider!
                let next_status = match &err {
                    NexusError::Auth(_) => "expired",
                    _ => "degraded",
                };
                let reason = err.to_string();
                let _ = self.update_mailbox_status(mailbox_id, next_status, Some(&reason));
                Err(err)
            }
        }
    }

    async fn sync_private_imap_alias(
        &self,
        mbx: &MailboxRecord,
        known_remote_ids: &HashSet<String>,
    ) -> NexusResult<SyncMailboxResponse> {
        let params = self.load_imap_connection_params()?;
        let mut sess = match ImapSession::connect_and_login(&params, self.custom_imap_tls.clone()).await {
            Ok(s) => s,
            Err(e) => {
                let reason = e.to_string();
                let _ = self.update_mailbox_status(&mbx.id, "degraded", Some(&reason));
                return Err(e);
            }
        };

        let raw_msgs = sess.fetch_recent_messages(60).await?;
        sess.logout().await;

        let mut new_full = Vec::new();
        for rm in raw_msgs {
            let rid = format!("uid:{}", rm.uid);
            if known_remote_ids.contains(&rid) {
                continue;
            }
            if !message_matches_alias(&rm.parsed, &mbx.address) {
                continue;
            }
            let received_at = rm
                .parsed
                .date_raw
                .clone()
                .or(rm.internal_date.clone())
                .unwrap_or_else(|| Utc::now().to_rfc3339());
            new_full.push(RemoteFullMessage {
                remote_id: rid,
                from_name: rm.parsed.from_name,
                from_address: rm.parsed.from_address,
                to_address: mbx.address.clone(),
                subject: if rm.parsed.subject.is_empty() {
                    "(No Subject)".into()
                } else {
                    rm.parsed.subject
                },
                received_at,
                size_bytes: rm.raw_rfc822.len() as u64,
                raw_headers: rm.parsed.raw_headers,
                text_body: rm.parsed.text_body,
                html_body: rm.parsed.html_body,
                remote_attachments: Vec::new(),
                inline_attachments: rm.parsed.attachments,
            });
        }

        // If a message arrived for a random `@custom_domain` alias distinct from `account_email`,
        // we also have real empirical proof that catch-all routing is active!
        if !new_full.is_empty() && !mbx.address.eq_ignore_ascii_case(&params.account_email) {
            let now = Utc::now().to_rfc3339();
            let _ = self.db.with_conn(|conn| {
                conn.execute(
                    "UPDATE tempmail_imap_config SET catch_all_status = 'verified', catch_all_verified_at = COALESCE(catch_all_verified_at, ?1) WHERE id = 1",
                    params![now],
                )?;
                Ok(())
            });
        }

        let inserted = self.ingest_new_messages(mbx, new_full)?;
        self.update_mailbox_status(&mbx.id, "active", None)?;
        let updated_mbx = self.get_mailbox_by_id(&mbx.id)?;
        let all_msgs = self.list_messages_for_mailbox(&mbx.id)?;

        if !inserted.is_empty() {
            self.notify_incoming_messages(&updated_mbx, &inserted);
        }

        Ok(SyncMailboxResponse {
            mailbox: updated_mbx,
            messages: all_msgs,
            new_messages: inserted,
            synced_at: Utc::now().to_rfc3339(),
        })
    }

    fn ingest_new_messages(
        &self,
        mbx: &MailboxRecord,
        new_full: Vec<RemoteFullMessage>,
    ) -> NexusResult<Vec<InboxMessageSummary>> {
        if new_full.is_empty() {
            return Ok(Vec::new());
        }

        let mut inserted_summaries = Vec::new();
        for full in new_full {
            let msg_uuid = Uuid::new_v4().to_string();
            let sanitized = sanitize_email_html(&full.html_body);
            let effective_text = if !full.text_body.trim().is_empty() {
                full.text_body.trim().to_string()
            } else {
                sanitized.derived_plain_text.clone()
            };

            let intel = analyze_message_intelligence(
                &full.subject,
                &effective_text,
                &sanitized.anchor_pairs,
            );

            let preview: String = effective_text
                .split_whitespace()
                .collect::<Vec<_>>()
                .join(" ")
                .chars()
                .take(150)
                .collect();

            // Persist any inline MIME attachments safely in isolated non-executable attachment folder
            let mut stored_atts: Vec<StoredAttachmentRecord> = Vec::new();
            let msg_att_dir = self.attachments_root.join(&mbx.id).join(&msg_uuid);

            for inline_att in full.inline_attachments {
                std::fs::create_dir_all(&msg_att_dir)?;
                let target_path = msg_att_dir.join(format!("{}_{}", inline_att.id, inline_att.filename));
                write_isolated_attachment(&target_path, &inline_att.data)?;
                stored_atts.push(StoredAttachmentRecord {
                    id: inline_att.id,
                    filename: inline_att.filename,
                    mime_type: inline_att.mime_type,
                    size_bytes: inline_att.data.len() as u64,
                    is_dangerous_executable: inline_att.is_dangerous_executable,
                    local_path: Some(target_path.to_string_lossy().to_string()),
                    remote_descriptor: None,
                });
            }

            for rem_att in full.remote_attachments {
                stored_atts.push(StoredAttachmentRecord {
                    id: rem_att.id.clone(),
                    filename: rem_att.filename.clone(),
                    mime_type: rem_att.mime_type.clone(),
                    size_bytes: rem_att.size_bytes,
                    is_dangerous_executable: rem_att.is_dangerous_executable,
                    local_path: None,
                    remote_descriptor: Some(rem_att),
                });
            }

            let otp_json = serde_json::to_string(&intel.otp_candidates)?;
            let links_json = serde_json::to_string(&json!({
                "verification": intel.verification_links,
                "all": intel.all_links,
            }))?;
            let atts_json = serde_json::to_string(&stored_atts)?;
            let sec_json = serde_json::to_string(&sanitized.report)?;

            let inserted_rows = self.db.with_conn(|conn| {
                conn.execute(
                    r#"
                    INSERT OR IGNORE INTO tempmail_messages (
                        id, mailbox_id, remote_id, from_name, from_address, to_address,
                        subject, preview, text_body, sanitized_html_blocked,
                        sanitized_html_images_allowed, raw_headers, otp_json, links_json,
                        attachments_json, security_json, size_bytes, is_read, received_at
                    ) VALUES (
                        ?1, ?2, ?3, ?4, ?5, ?6,
                        ?7, ?8, ?9, ?10,
                        ?11, ?12, ?13, ?14,
                        ?15, ?16, ?17, 0, ?18
                    )
                    "#,
                    params![
                        msg_uuid,
                        mbx.id,
                        full.remote_id,
                        full.from_name,
                        full.from_address,
                        full.to_address,
                        full.subject,
                        preview,
                        effective_text,
                        sanitized.html_blocked,
                        sanitized.html_images_allowed,
                        full.raw_headers,
                        otp_json,
                        links_json,
                        atts_json,
                        sec_json,
                        full.size_bytes as i64,
                        full.received_at,
                    ],
                )
                .map_err(Into::into)
            })?;

            if inserted_rows > 0 {
                inserted_summaries.push(InboxMessageSummary {
                    id: msg_uuid,
                    mailbox_id: mbx.id.clone(),
                    remote_id: full.remote_id,
                    from_name: full.from_name,
                    from_address: full.from_address,
                    to_address: full.to_address,
                    subject: full.subject,
                    preview,
                    received_at: full.received_at,
                    size_bytes: full.size_bytes,
                    is_read: false,
                    has_attachments: !stored_atts.is_empty(),
                    attachment_count: stored_atts.len(),
                    top_otp: intel.otp_candidates.first().cloned(),
                    has_verification_link: !intel.verification_links.is_empty(),
                    blocked_trackers_count: sanitized.report.blocked_trackers_count,
                });
            }
        }

        self.recompute_mailbox_counts(&mbx.id)?;
        Ok(inserted_summaries)
    }

    fn notify_incoming_messages(&self, mbx: &MailboxRecord, inserted: &[InboxMessageSummary]) {
        for msg in inserted {
            let sender = if !msg.from_name.is_empty() {
                &msg.from_name
            } else if !msg.from_address.is_empty() {
                &msg.from_address
            } else {
                "Sender"
            };
            let title = if let Some(ref otp) = msg.top_otp {
                format!("OTP {} • {}", otp.code, sender)
            } else {
                format!("New Mail • {}", sender)
            };
            let body = format!("[{}] {}", mbx.address, msg.subject);
            let _ = self.db.push_notification("info", &title, &body, "tempmail");
        }
        self.emit_ws_event(
            "new_messages",
            json!({
                "mailbox_id": mbx.id,
                "address": mbx.address,
                "count": inserted.len(),
                "messages": inserted,
            }),
        );
    }

    pub async fn get_message_detail(&self, message_id: &str) -> NexusResult<MessageDetail> {
        let (detail, was_unread, remote_id, mailbox_id) = self.db.with_conn(|conn| {
            let row = conn
                .query_row(
                    r#"
                    SELECT id, mailbox_id, remote_id, from_name, from_address, to_address,
                           subject, preview, text_body, sanitized_html_blocked,
                           sanitized_html_images_allowed, raw_headers, otp_json, links_json,
                           attachments_json, security_json, size_bytes, is_read, received_at
                    FROM tempmail_messages
                    WHERE id = ?1
                    "#,
                    params![message_id],
                    |r| {
                        Ok((
                            r.get::<_, String>(0)?,
                            r.get::<_, String>(1)?,
                            r.get::<_, String>(2)?,
                            r.get::<_, String>(3)?,
                            r.get::<_, String>(4)?,
                            r.get::<_, String>(5)?,
                            r.get::<_, String>(6)?,
                            r.get::<_, String>(7)?,
                            r.get::<_, String>(8)?,
                            r.get::<_, String>(9)?,
                            r.get::<_, String>(10)?,
                            r.get::<_, String>(11)?,
                            r.get::<_, String>(12)?,
                            r.get::<_, String>(13)?,
                            r.get::<_, String>(14)?,
                            r.get::<_, String>(15)?,
                            r.get::<_, i64>(16)? as u64,
                            r.get::<_, i64>(17)? != 0,
                            r.get::<_, String>(18)?,
                        ))
                    },
                )
                .optional()?
                .ok_or_else(|| NexusError::NotFound("Message not found.".into()))?;

            let otp_candidates: Vec<OtpCandidate> =
                serde_json::from_str(&row.12).unwrap_or_default();
            let links_val: Value = serde_json::from_str(&row.13).unwrap_or_else(|_| json!({}));
            let verification_links: Vec<ExtractedLink> = links_val
                .get("verification")
                .and_then(|v| serde_json::from_value(v.clone()).ok())
                .unwrap_or_default();
            let all_links: Vec<ExtractedLink> = links_val
                .get("all")
                .and_then(|v| serde_json::from_value(v.clone()).ok())
                .unwrap_or_default();
            let stored_atts: Vec<StoredAttachmentRecord> =
                serde_json::from_str(&row.14).unwrap_or_default();
            let security_report: EmailSecurityReport =
                serde_json::from_str(&row.15).unwrap_or_default();

            let attachments: Vec<AttachmentMeta> = stored_atts
                .iter()
                .map(|a| AttachmentMeta {
                    id: a.id.clone(),
                    filename: a.filename.clone(),
                    mime_type: a.mime_type.clone(),
                    size_bytes: a.size_bytes,
                    is_dangerous_executable: a.is_dangerous_executable,
                    cached_locally: a
                        .local_path
                        .as_deref()
                        .map(|p| Path::new(p).exists())
                        .unwrap_or(false),
                })
                .collect();

            let summary = InboxMessageSummary {
                id: row.0,
                mailbox_id: row.1.clone(),
                remote_id: row.2.clone(),
                from_name: row.3,
                from_address: row.4,
                to_address: row.5,
                subject: row.6,
                preview: row.7,
                received_at: row.18,
                size_bytes: row.16,
                is_read: true,
                has_attachments: !attachments.is_empty(),
                attachment_count: attachments.len(),
                top_otp: otp_candidates.first().cloned(),
                has_verification_link: !verification_links.is_empty(),
                blocked_trackers_count: security_report.blocked_trackers_count,
            };

            let detail = MessageDetail {
                summary,
                text_body: row.8,
                sanitized_html_blocked: row.9,
                sanitized_html_images_allowed: row.10,
                raw_headers: row.11,
                otp_candidates,
                verification_links,
                all_links,
                attachments,
                security_report,
            };

            Ok((detail, !row.17, row.2, row.1))
        })?;

        if was_unread {
            self.db.with_conn(|conn| {
                conn.execute(
                    "UPDATE tempmail_messages SET is_read = 1 WHERE id = ?1",
                    params![message_id],
                )?;
                Ok(())
            })?;
            self.recompute_mailbox_counts(&mailbox_id)?;

            // Best-effort remote \Seen flag on Private IMAP
            if let Ok(mbx) = self.get_mailbox_by_id(&mailbox_id) {
                if mbx.provider_id == "private_imap" {
                    if let Some(uid_str) = remote_id.strip_prefix("uid:") {
                        if let Ok(uid) = uid_str.parse::<u32>() {
                            if let Ok(params) = self.load_imap_connection_params() {
                                let tls = self.custom_imap_tls.clone();
                                tokio::spawn(async move {
                                    if let Ok(mut sess) =
                                        ImapSession::connect_and_login(&params, tls).await
                                    {
                                        let _ = sess.mark_uid_seen(uid).await;
                                        sess.logout().await;
                                    }
                                });
                            }
                        }
                    }
                }
            }
        }

        Ok(detail)
    }

    pub async fn delete_message(&self, message_id: &str) -> NexusResult<Value> {
        let (mailbox_id, remote_id) = self.db.with_conn(|conn| {
            conn.query_row(
                "SELECT mailbox_id, remote_id FROM tempmail_messages WHERE id = ?1",
                params![message_id],
                |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
            )
            .optional()?
            .ok_or_else(|| NexusError::NotFound("Message not found.".into()))
        })?;

        let mbx = self.get_mailbox_by_id(&mailbox_id)?;
        let mut remote_deleted = false;

        if mbx.provider_id == "private_imap" {
            if let Some(uid_str) = remote_id.strip_prefix("uid:") {
                if let Ok(uid) = uid_str.parse::<u32>() {
                    if let Ok(params) = self.load_imap_connection_params() {
                        if let Ok(mut sess) =
                            ImapSession::connect_and_login(&params, self.custom_imap_tls.clone())
                                .await
                        {
                            remote_deleted = sess.delete_uid(uid).await.is_ok();
                            sess.logout().await;
                        }
                    }
                }
            }
        } else if mbx.capabilities.supports_remote_delete_message {
            let mut secret = self
                .keyring
                .get_mailbox_secret(&mailbox_id)?
                .unwrap_or_default();
            if let Ok(ok) = self
                .registry
                .delete_remote_message(&mbx.provider_id, &mbx.address, &remote_id, &mut secret)
                .await
            {
                remote_deleted = ok;
                let _ = self.keyring.put_mailbox_secret(&mailbox_id, &secret);
            }
        }

        let att_dir = self.attachments_root.join(&mailbox_id).join(message_id);
        let _ = std::fs::remove_dir_all(&att_dir);

        self.db.with_conn(|conn| {
            conn.execute(
                "DELETE FROM tempmail_messages WHERE id = ?1",
                params![message_id],
            )?;
            Ok(())
        })?;
        self.recompute_mailbox_counts(&mailbox_id)?;

        Ok(json!({
            "deleted": true,
            "remote_deleted": remote_deleted,
            "mailbox": self.get_mailbox_by_id(&mailbox_id)?,
        }))
    }

    pub async fn delete_mailbox(
        &self,
        req: DeleteMailboxRequest,
    ) -> NexusResult<DeleteMailboxResponse> {
        let mbx = self.get_mailbox_by_id(&req.mailbox_id)?;
        let remote_account_id = self.get_remote_account_id(&req.mailbox_id)?;

        let mut remote_deleted = false;
        let mut remote_note =
            "Removed from local NEXUS session history (remote inbox left untouched).".to_string();

        if req.delete_remote {
            if mbx.provider_id == "private_imap" {
                remote_note = "Removed alias from NEXUS (your custom-domain IMAP account itself was kept intact).".to_string();
            } else {
                let mut secret = self
                    .keyring
                    .get_mailbox_secret(&req.mailbox_id)?
                    .unwrap_or_default();
                match self
                    .registry
                    .delete_remote_mailbox(
                        &mbx.provider_id,
                        &mbx.address,
                        &remote_account_id,
                        &mut secret,
                    )
                    .await
                {
                    Ok((ok, note)) => {
                        remote_deleted = ok;
                        remote_note = note;
                    }
                    Err(e) => {
                        remote_note = format!(
                            "Removed locally; remote deletion returned an error ({}).",
                            e
                        );
                    }
                }
            }
        }

        // Stop realtime worker if it belonged to this mailbox
        {
            let mut guard = self.realtime_worker.lock().unwrap();
            if guard
                .as_ref()
                .map(|w| w.mailbox_id == req.mailbox_id)
                .unwrap_or(false)
            {
                if let Some(w) = guard.take() {
                    let _ = w.cancel_tx.send(true);
                }
            }
        }

        let _ = self.keyring.delete_mailbox_secret(&req.mailbox_id);
        let _ = std::fs::remove_dir_all(self.attachments_root.join(&req.mailbox_id));

        let next_active_id: Option<String> = self.db.with_conn(|conn| {
            conn.execute(
                "DELETE FROM tempmail_messages WHERE mailbox_id = ?1",
                params![req.mailbox_id],
            )?;
            conn.execute(
                "DELETE FROM tempmail_mailboxes WHERE id = ?1",
                params![req.mailbox_id],
            )?;
            let next_id: Option<String> = conn
                .query_row(
                    "SELECT id FROM tempmail_mailboxes ORDER BY last_activity_at DESC LIMIT 1",
                    [],
                    |r| r.get(0),
                )
                .optional()?;
            if let Some(ref nid) = next_id {
                conn.execute(
                    "UPDATE tempmail_mailboxes SET is_active = CASE WHEN id = ?1 THEN 1 ELSE 0 END",
                    params![nid],
                )?;
            }
            Ok(next_id)
        })?;

        if let Some(ref nid) = next_active_id {
            if let Ok(next_mbx) = self.get_mailbox_by_id(nid) {
                self.ensure_realtime_listener(&next_mbx);
            }
        }

        Ok(DeleteMailboxResponse {
            removed_locally: true,
            remote_deleted,
            remote_note,
            next_active_mailbox_id: next_active_id,
        })
    }

    pub async fn download_attachment(
        &self,
        req: DownloadAttachmentRequest,
    ) -> NexusResult<DownloadAttachmentResponse> {
        let (mailbox_id, mut stored_atts) = self.db.with_conn(|conn| {
            let (mbx_id, atts_json): (String, String) = conn
                .query_row(
                    "SELECT mailbox_id, attachments_json FROM tempmail_messages WHERE id = ?1",
                    params![req.message_id],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()?
                .ok_or_else(|| NexusError::NotFound("Message not found.".into()))?;
            let list: Vec<StoredAttachmentRecord> =
                serde_json::from_str(&atts_json).unwrap_or_default();
            Ok((mbx_id, list))
        })?;

        let idx = stored_atts
            .iter()
            .position(|a| a.id == req.attachment_id)
            .ok_or_else(|| NexusError::NotFound("Attachment not found.".into()))?;

        if let Some(ref existing_path) = stored_atts[idx].local_path {
            let p = Path::new(existing_path);
            if p.exists() {
                let sz = std::fs::metadata(p).map(|m| m.len()).unwrap_or(stored_atts[idx].size_bytes);
                return Ok(DownloadAttachmentResponse {
                    saved_path: existing_path.clone(),
                    filename: stored_atts[idx].filename.clone(),
                    size_bytes: sz,
                    is_dangerous_executable: stored_atts[idx].is_dangerous_executable,
                });
            }
        }

        let mbx = self.get_mailbox_by_id(&mailbox_id)?;
        let desc = stored_atts[idx]
            .remote_descriptor
            .clone()
            .ok_or_else(|| NexusError::NotFound("Attachment source descriptor missing.".into()))?;

        let mut secret = self
            .keyring
            .get_mailbox_secret(&mailbox_id)?
            .unwrap_or_default();
        let bytes = self
            .registry
            .download_remote_attachment(&mbx.provider_id, &mbx.address, &desc, &mut secret)
            .await?;
        let _ = self.keyring.put_mailbox_secret(&mailbox_id, &secret);

        let dir = self.attachments_root.join(&mailbox_id).join(&req.message_id);
        std::fs::create_dir_all(&dir)?;
        let target = dir.join(format!("{}_{}", stored_atts[idx].id, stored_atts[idx].filename));
        write_isolated_attachment(&target, &bytes)?;

        let saved_path_str = target.to_string_lossy().to_string();
        stored_atts[idx].local_path = Some(saved_path_str.clone());
        stored_atts[idx].size_bytes = bytes.len() as u64;
        let updated_json = serde_json::to_string(&stored_atts)?;

        self.db.with_conn(|conn| {
            conn.execute(
                "UPDATE tempmail_messages SET attachments_json = ?2 WHERE id = ?1",
                params![req.message_id, updated_json],
            )?;
            Ok(())
        })?;

        Ok(DownloadAttachmentResponse {
            saved_path: saved_path_str,
            filename: stored_atts[idx].filename.clone(),
            size_bytes: bytes.len() as u64,
            is_dangerous_executable: stored_atts[idx].is_dangerous_executable,
        })
    }

    // =========================================================================
    // PRIVATE MAILBOX / CUSTOM DOMAIN IMAP CONFIGURATION & CATCH-ALL VERIFIER
    // =========================================================================

    pub fn get_private_imap_config(&self) -> NexusResult<PrivateImapConfigPublic> {
        let has_saved_password = self.keyring.has_secret("private_imap:password");
        let secret_backend = self.keyring.backend_label().to_string();

        self.db.with_conn(|conn| {
            let row = conn
                .query_row(
                    r#"
                    SELECT enabled, imap_host, imap_port, security_mode, account_email,
                           custom_domain, connection_status, connection_detail, supports_idle,
                           mx_status, mx_hosts_json, catch_all_status, catch_all_probe_address,
                           catch_all_verified_at, last_checked_at
                    FROM tempmail_imap_config
                    WHERE id = 1
                    "#,
                    [],
                    |r| {
                        let mx_json: String = r.get(10)?;
                        let mx_hosts: Vec<String> =
                            serde_json::from_str(&mx_json).unwrap_or_default();
                        Ok(PrivateImapConfigPublic {
                            enabled: r.get::<_, i64>(0)? != 0,
                            imap_host: r.get(1)?,
                            imap_port: r.get::<_, i64>(2)? as u16,
                            security_mode: r.get(3)?,
                            account_email: r.get(4)?,
                            custom_domain: r.get(5)?,
                            has_saved_password,
                            secret_backend: secret_backend.clone(),
                            connection_status: r.get(6)?,
                            connection_detail: r.get(7)?,
                            supports_idle: r.get::<_, i64>(8)? != 0,
                            mx_status: r.get(9)?,
                            mx_hosts,
                            catch_all_status: r.get(11)?,
                            catch_all_probe_address: r.get(12)?,
                            catch_all_verified_at: r.get(13)?,
                            last_checked_at: r.get(14)?,
                        })
                    },
                )
                .optional()?;

            Ok(row.unwrap_or(PrivateImapConfigPublic {
                enabled: false,
                imap_host: String::new(),
                imap_port: 993,
                security_mode: "tls".into(),
                account_email: String::new(),
                custom_domain: String::new(),
                has_saved_password,
                secret_backend,
                connection_status: "unconfigured".into(),
                connection_detail: "Configure IMAP server & custom domain to generate private catch-all aliases.".into(),
                supports_idle: false,
                mx_status: "unchecked".into(),
                mx_hosts: Vec::new(),
                catch_all_status: "unverified".into(),
                catch_all_probe_address: String::new(),
                catch_all_verified_at: None,
                last_checked_at: None,
            }))
        })
    }

    pub async fn save_and_verify_private_imap(
        &self,
        req: SavePrivateImapRequest,
    ) -> NexusResult<PrivateImapConfigPublic> {
        let host = req.imap_host.trim().to_ascii_lowercase();
        let security_mode = req.security_mode.trim().to_ascii_lowercase();
        if !matches!(security_mode.as_str(), "tls" | "starttls") {
            return Err(NexusError::Validation(
                "Security mode must be 'tls' (IMAPS 993) or 'starttls' (IMAP 143).".into(),
            ));
        }
        let account_email = req.account_email.trim().to_string();
        let custom_domain = req
            .custom_domain
            .trim()
            .trim_start_matches('@')
            .to_ascii_lowercase();

        if req.clear_saved_password {
            self.keyring.delete_imap_password()?;
        } else if let Some(ref pw) = req.app_password {
            if !pw.is_empty() {
                self.keyring.put_imap_password(pw)?;
            }
        }

        // Preserve existing probe address if domain didn't change, otherwise generate a fresh CSPRNG probe address
        let prev = self.get_private_imap_config()?;
        let domain_changed = prev.custom_domain != custom_domain;
        let probe_address = if custom_domain.is_empty() {
            String::new()
        } else if !domain_changed && !prev.catch_all_probe_address.is_empty() {
            prev.catch_all_probe_address.clone()
        } else {
            format!(
                "nexus-verify-{}@{}",
                generate_csprng_username(8),
                custom_domain
            )
        };

        let mut conn_status = "unconfigured".to_string();
        let mut conn_detail = "Saved configuration.".to_string();
        let mut supports_idle = false;
        let mut mx_status = "unchecked".to_string();
        let mut mx_hosts: Vec<String> = Vec::new();
        let mut catch_all_status = if domain_changed {
            "unverified".to_string()
        } else {
            prev.catch_all_status.clone()
        };
        let mut catch_all_verified_at = if domain_changed {
            None
        } else {
            prev.catch_all_verified_at.clone()
        };

        if !custom_domain.is_empty() {
            let mx = lookup_domain_mx_records(&self.http, &custom_domain).await;
            mx_status = if mx.has_mx {
                "valid".into()
            } else {
                "missing_or_unreachable".into()
            };
            mx_hosts = mx.mx_hosts;
        }

        if !host.is_empty() && !account_email.is_empty() {
            if let Some(saved_pw) = self.keyring.get_imap_password()? {
                let params = ImapConnectionParams {
                    host: host.clone(),
                    port: req.imap_port,
                    security_mode: security_mode.clone(),
                    account_email: account_email.clone(),
                    password: (*saved_pw).clone(),
                };
                match verify_imap_connection(&params, self.custom_imap_tls.clone()).await {
                    Ok(diag) => {
                        conn_status = "verified".into();
                        conn_detail = diag.detail;
                        supports_idle = diag.supports_idle;
                        if catch_all_status == "unverified" {
                            catch_all_status = "unverified_ready".into();
                        }
                    }
                    Err(e) => {
                        conn_status = match e {
                            NexusError::Auth(_) => "auth_failed".into(),
                            _ => "connection_failed".into(),
                        };
                        conn_detail = e.to_string();
                        catch_all_status = "unverified".into();
                        catch_all_verified_at = None;
                    }
                }
            } else {
                conn_status = "missing_password".into();
                conn_detail = "Enter an IMAP App Password to authenticate.".into();
            }
        }

        let now = Utc::now().to_rfc3339();
        let mx_json = serde_json::to_string(&mx_hosts)?;

        self.db.with_conn(|conn| {
            conn.execute(
                r#"
                INSERT INTO tempmail_imap_config (
                    id, enabled, imap_host, imap_port, security_mode, account_email,
                    custom_domain, connection_status, connection_detail, supports_idle,
                    mx_status, mx_hosts_json, catch_all_status, catch_all_probe_address,
                    catch_all_verified_at, last_checked_at, updated_at
                ) VALUES (
                    1, ?1, ?2, ?3, ?4, ?5,
                    ?6, ?7, ?8, ?9,
                    ?10, ?11, ?12, ?13,
                    ?14, ?15, ?15
                )
                ON CONFLICT(id) DO UPDATE SET
                    enabled = excluded.enabled,
                    imap_host = excluded.imap_host,
                    imap_port = excluded.imap_port,
                    security_mode = excluded.security_mode,
                    account_email = excluded.account_email,
                    custom_domain = excluded.custom_domain,
                    connection_status = excluded.connection_status,
                    connection_detail = excluded.connection_detail,
                    supports_idle = excluded.supports_idle,
                    mx_status = excluded.mx_status,
                    mx_hosts_json = excluded.mx_hosts_json,
                    catch_all_status = excluded.catch_all_status,
                    catch_all_probe_address = excluded.catch_all_probe_address,
                    catch_all_verified_at = excluded.catch_all_verified_at,
                    last_checked_at = excluded.last_checked_at,
                    updated_at = excluded.updated_at
                "#,
                params![
                    if req.enabled { 1 } else { 0 },
                    host,
                    req.imap_port as i64,
                    security_mode,
                    account_email,
                    custom_domain,
                    conn_status,
                    conn_detail,
                    if supports_idle { 1 } else { 0 },
                    mx_status,
                    mx_json,
                    catch_all_status,
                    probe_address,
                    catch_all_verified_at,
                    now,
                ],
            )?;
            Ok(())
        })?;

        self.get_private_imap_config()
    }

    /// Checks the IMAP inbox for empirical proof of catch-all routing:
    /// an email addressed to `catch_all_probe_address` (or any random `@custom_domain`
    /// alias distinct from `account_email`). Never claims catch-all works without real proof!
    pub async fn verify_private_catch_all_delivery(&self) -> NexusResult<Value> {
        let cfg = self.get_private_imap_config()?;
        if cfg.custom_domain.is_empty() {
            return Err(NexusError::Validation("Configure custom domain first.".into()));
        }
        let params = self.load_imap_connection_params()?;
        let mut sess =
            ImapSession::connect_and_login(&params, self.custom_imap_tls.clone()).await?;
        let recent = sess.fetch_recent_messages(50).await?;
        sess.logout().await;

        let domain_suffix = format!("@{}", cfg.custom_domain.to_ascii_lowercase());
        let mut matched_recipient: Option<String> = None;

        for m in &recent {
            if !cfg.catch_all_probe_address.is_empty()
                && message_matches_alias(&m.parsed, &cfg.catch_all_probe_address)
            {
                matched_recipient = Some(cfg.catch_all_probe_address.clone());
                break;
            }
            for addr in &m.parsed.to_addresses {
                let lower = addr.to_ascii_lowercase();
                if lower.ends_with(&domain_suffix)
                    && !lower.eq_ignore_ascii_case(&cfg.account_email)
                {
                    matched_recipient = Some(lower);
                    break;
                }
            }
            if matched_recipient.is_some() {
                break;
            }
        }

        let now = Utc::now().to_rfc3339();
        if let Some(ref verified_alias) = matched_recipient {
            self.db.with_conn(|conn| {
                conn.execute(
                    r#"
                    UPDATE tempmail_imap_config
                    SET catch_all_status = 'verified',
                        catch_all_verified_at = ?1,
                        last_checked_at = ?1
                    WHERE id = 1
                    "#,
                    params![now],
                )?;
                conn.execute(
                    r#"
                    UPDATE tempmail_mailboxes
                    SET retention_label = 'Verified Catch-All Custom Domain'
                    WHERE provider_id = 'private_imap' AND lower(domain) = lower(?1)
                    "#,
                    params![cfg.custom_domain],
                )?;
                Ok(())
            })?;
            return Ok(json!({
                "verified": true,
                "matched_alias": verified_alias,
                "message": format!("Catch-all delivery empirically verified via message to '{}'!", verified_alias),
                "config": self.get_private_imap_config()?,
            }));
        }

        self.db.with_conn(|conn| {
            conn.execute(
                "UPDATE tempmail_imap_config SET last_checked_at = ?1 WHERE id = 1",
                params![now],
            )?;
            Ok(())
        })?;

        Ok(json!({
            "verified": false,
            "probe_address": cfg.catch_all_probe_address,
            "message": format!(
                "IMAP login succeeded, but no test email to '{}' (or another wildcard @{} alias) was found in INBOX yet. Send a test email to '{}' from an external account, then click Verify Catch-All Delivery again.",
                cfg.catch_all_probe_address, cfg.custom_domain, cfg.catch_all_probe_address
            ),
            "config": self.get_private_imap_config()?,
        }))
    }

    fn load_imap_connection_params(&self) -> NexusResult<ImapConnectionParams> {
        let cfg = self.get_private_imap_config()?;
        if cfg.imap_host.is_empty() || cfg.account_email.is_empty() {
            return Err(NexusError::Validation(
                "Private IMAP host and account email are not configured.".into(),
            ));
        }
        let pw = self.keyring.get_imap_password()?.ok_or_else(|| {
            NexusError::Auth("IMAP App Password not found in OS Credential Vault.".into())
        })?;
        Ok(ImapConnectionParams {
            host: cfg.imap_host,
            port: cfg.imap_port,
            security_mode: cfg.security_mode,
            account_email: cfg.account_email,
            password: (*pw).clone(),
        })
    }

    // =========================================================================
    // REAL-TIME PUSH WORKERS (`Mercure SSE` + `IMAP IDLE`) WITH CLEAN CANCEL
    // =========================================================================

    fn stop_realtime_listener(&self) {
        let mut guard = self.realtime_worker.lock().unwrap();
        if let Some(handle) = guard.take() {
            let _ = handle.cancel_tx.send(true);
        }
    }

    fn ensure_realtime_listener(&self, mbx: &MailboxRecord) {
        let desired_mode = match mbx.provider_id.as_str() {
            "mail_tm" | "mail_gw" => "mercure_sse",
            "private_imap" => "imap_idle",
            _ => "adaptive_poll",
        };

        if desired_mode == "adaptive_poll" {
            self.stop_realtime_listener();
            return;
        }

        {
            let mut guard = self.realtime_worker.lock().unwrap();
            if let Some(ref existing) = *guard {
                if existing.mailbox_id == mbx.id && existing.mode == desired_mode {
                    return;
                }
            }
            if let Some(old) = guard.take() {
                let _ = old.cancel_tx.send(true);
            }

            let (cancel_tx, cancel_rx) = watch::channel(false);
            *guard = Some(ActiveRealtimeHandle {
                mailbox_id: mbx.id.clone(),
                mode: desired_mode.to_string(),
                cancel_tx,
            });

            let engine = self.clone();
            let mbx_clone = mbx.clone();
            if desired_mode == "mercure_sse" {
                tokio::spawn(async move {
                    engine.run_mercure_sse_worker(mbx_clone, cancel_rx).await;
                });
            } else if desired_mode == "imap_idle" {
                tokio::spawn(async move {
                    engine.run_imap_idle_worker(mbx_clone, cancel_rx).await;
                });
            }
        }
    }

    async fn run_mercure_sse_worker(
        &self,
        mbx: MailboxRecord,
        mut cancel_rx: watch::Receiver<bool>,
    ) {
        let Ok(remote_account_id) = self.get_remote_account_id(&mbx.id) else {
            return;
        };
        let Some(sse_url) = self
            .registry
            .mercure_url_for(&mbx.provider_id, &remote_account_id)
        else {
            return;
        };

        let mut backoff_secs = 4u64;
        while !*cancel_rx.borrow() {
            let secret = self
                .keyring
                .get_mailbox_secret(&mbx.id)
                .ok()
                .flatten()
                .unwrap_or_default();
            if secret.auth_token.is_empty() {
                break;
            }

            let req_fut = self
                .http
                .get(&sse_url)
                .header("Accept", "text/event-stream")
                .bearer_auth(&secret.auth_token)
                .send();

            let resp = tokio::select! {
                _ = cancel_rx.changed() => break,
                r = req_fut => r,
            };

            match resp {
                Ok(r) if r.status().is_success() => {
                    backoff_secs = 4;
                    let mut stream = r.bytes_stream();
                    let mut buf = String::new();
                    loop {
                        tokio::select! {
                            changed = cancel_rx.changed() => {
                                if changed.is_err() || *cancel_rx.borrow() {
                                    return;
                                }
                            }
                            chunk_opt = stream.next() => {
                                match chunk_opt {
                                    Some(Ok(bytes)) => {
                                        buf.push_str(&String::from_utf8_lossy(&bytes));
                                        while let Some(pos) = buf.find('\n') {
                                            let line: String = buf.drain(..=pos).collect();
                                            let trimmed = line.trim();
                                            if let Some(data_str) = trimmed.strip_prefix("data:") {
                                                let d = data_str.trim();
                                                if d.contains("\"@type\":\"Message\"") || d.contains("\"used\":") {
                                                    let _ = self.sync_mailbox(&mbx.id).await;
                                                }
                                            }
                                        }
                                        if buf.len() > 65_536 {
                                            buf.clear();
                                        }
                                    }
                                    _ => break,
                                }
                            }
                        }
                    }
                }
                Ok(r)
                    if r.status() == reqwest::StatusCode::UNAUTHORIZED
                        || r.status() == reqwest::StatusCode::FORBIDDEN =>
                {
                    // Refresh Mail.tm JWT via sync_mailbox so expired 1h Mercure tokens self-heal
                    let _ = self.sync_mailbox(&mbx.id).await;
                }
                _ => {}
            }

            tokio::select! {
                _ = cancel_rx.changed() => break,
                _ = tokio::time::sleep(Duration::from_secs(backoff_secs)) => {}
            }
            backoff_secs = (backoff_secs * 2).min(60);
        }
    }

    async fn run_imap_idle_worker(
        &self,
        mbx: MailboxRecord,
        mut cancel_rx: watch::Receiver<bool>,
    ) {
        let mut backoff_secs = 5u64;
        while !*cancel_rx.borrow() {
            let Ok(params) = self.load_imap_connection_params() else {
                break;
            };
            let conn_fut = ImapSession::connect_and_login(&params, self.custom_imap_tls.clone());
            let sess_res = tokio::select! {
                _ = cancel_rx.changed() => break,
                r = conn_fut => r,
            };

            match sess_res {
                Ok(mut sess) => {
                    if !sess.supports_idle() {
                        sess.logout().await;
                        // Server doesn't support IDLE — fall back to UI adaptive polling cleanly
                        break;
                    }
                    backoff_secs = 5;
                    loop {
                        if *cancel_rx.borrow() {
                            sess.logout().await;
                            return;
                        }
                        match sess
                            .idle_once(&mut cancel_rx, Duration::from_secs(24 * 60))
                            .await
                        {
                            Ok(true) => {
                                let _ = self.sync_mailbox(&mbx.id).await;
                            }
                            Ok(false) => {
                                if *cancel_rx.borrow() {
                                    sess.logout().await;
                                    return;
                                }
                            }
                            Err(_) => break,
                        }
                    }
                }
                Err(_) => {}
            }

            tokio::select! {
                _ = cancel_rx.changed() => break,
                _ = tokio::time::sleep(Duration::from_secs(backoff_secs)) => {}
            }
            backoff_secs = (backoff_secs * 2).min(60);
        }
    }

    // =========================================================================
    // SQLITE HELPERS
    // =========================================================================

    fn realtime_mode_label(&self, provider_id: &str) -> String {
        match provider_id {
            "mail_tm" | "mail_gw" => "mercure_sse".into(),
            "private_imap" => {
                if self
                    .get_private_imap_config()
                    .map(|c| c.supports_idle)
                    .unwrap_or(false)
                {
                    "imap_idle".into()
                } else {
                    "adaptive_poll".into()
                }
            }
            _ => "adaptive_poll".into(),
        }
    }

    pub fn list_mailboxes(&self) -> NexusResult<Vec<MailboxRecord>> {
        let rows = self.db.with_conn(|conn| {
            let mut stmt = conn.prepare(
                r#"
                SELECT id, address, local_part, domain, provider_id, provider_name,
                       retention_label, expires_at, status, status_reason,
                       is_active, is_private_domain, message_count, unread_count,
                       created_at, last_activity_at
                FROM tempmail_mailboxes
                ORDER BY is_active DESC, last_activity_at DESC
                "#,
            )?;
            let mapped = stmt.query_map([], |r| {
                let pid: String = r.get(4)?;
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    pid,
                    r.get::<_, String>(5)?,
                    r.get::<_, String>(6)?,
                    r.get::<_, Option<String>>(7)?,
                    r.get::<_, String>(8)?,
                    r.get::<_, Option<String>>(9)?,
                    r.get::<_, i64>(10)? != 0,
                    r.get::<_, i64>(11)? != 0,
                    r.get::<_, i64>(12)? as usize,
                    r.get::<_, i64>(13)? as usize,
                    r.get::<_, String>(14)?,
                    r.get::<_, String>(15)?,
                ))
            })?;
            let mut vec = Vec::new();
            for item in mapped {
                vec.push(item?);
            }
            Ok(vec)
        })?;

        Ok(rows
            .into_iter()
            .map(|r| {
                let rt = self.realtime_mode_label(&r.4);
                let caps = ProviderRegistry::capabilities_for(&r.4);
                MailboxRecord {
                    id: r.0,
                    address: r.1,
                    local_part: r.2,
                    domain: r.3,
                    provider_id: r.4,
                    provider_name: r.5,
                    retention_label: r.6,
                    expires_at: r.7,
                    status: r.8,
                    status_reason: r.9,
                    is_active: r.10,
                    is_private_domain: r.11,
                    message_count: r.12,
                    unread_count: r.13,
                    created_at: r.14,
                    last_activity_at: r.15,
                    realtime_mode: rt,
                    capabilities: caps,
                }
            })
            .collect())
    }

    pub fn get_mailbox_by_id(&self, mailbox_id: &str) -> NexusResult<MailboxRecord> {
        self.list_mailboxes()?
            .into_iter()
            .find(|m| m.id == mailbox_id)
            .ok_or_else(|| NexusError::NotFound("Mailbox not found.".into()))
    }

    fn get_remote_account_id(&self, mailbox_id: &str) -> NexusResult<String> {
        self.db.with_conn(|conn| {
            conn.query_row(
                "SELECT remote_account_id FROM tempmail_mailboxes WHERE id = ?1",
                params![mailbox_id],
                |r| r.get(0),
            )
            .optional()?
            .ok_or_else(|| NexusError::NotFound("Mailbox not found.".into()))
        })
    }

    fn known_remote_ids_for_mailbox(&self, mailbox_id: &str) -> NexusResult<HashSet<String>> {
        self.db.with_conn(|conn| {
            let mut stmt =
                conn.prepare("SELECT remote_id FROM tempmail_messages WHERE mailbox_id = ?1")?;
            let rows = stmt.query_map(params![mailbox_id], |r| r.get::<_, String>(0))?;
            let mut set = HashSet::new();
            for r in rows {
                set.insert(r?);
            }
            Ok(set)
        })
    }

    pub fn list_messages_for_mailbox(
        &self,
        mailbox_id: &str,
    ) -> NexusResult<Vec<InboxMessageSummary>> {
        self.db.with_conn(|conn| {
            let mut stmt = conn.prepare(
                r#"
                SELECT id, mailbox_id, remote_id, from_name, from_address, to_address,
                       subject, preview, otp_json, links_json, attachments_json,
                       security_json, size_bytes, is_read, received_at
                FROM tempmail_messages
                WHERE mailbox_id = ?1
                ORDER BY received_at DESC, rowid DESC
                "#,
            )?;
            let rows = stmt.query_map(params![mailbox_id], |r| {
                let otp_json: String = r.get(8)?;
                let links_json: String = r.get(9)?;
                let atts_json: String = r.get(10)?;
                let sec_json: String = r.get(11)?;

                let otps: Vec<OtpCandidate> =
                    serde_json::from_str(&otp_json).unwrap_or_default();
                let links_val: Value =
                    serde_json::from_str(&links_json).unwrap_or_else(|_| json!({}));
                let vlinks_len = links_val
                    .get("verification")
                    .and_then(|v| v.as_array())
                    .map(|a| a.len())
                    .unwrap_or(0);
                let atts: Vec<StoredAttachmentRecord> =
                    serde_json::from_str(&atts_json).unwrap_or_default();
                let sec: EmailSecurityReport =
                    serde_json::from_str(&sec_json).unwrap_or_default();

                Ok(InboxMessageSummary {
                    id: r.get(0)?,
                    mailbox_id: r.get(1)?,
                    remote_id: r.get(2)?,
                    from_name: r.get(3)?,
                    from_address: r.get(4)?,
                    to_address: r.get(5)?,
                    subject: r.get(6)?,
                    preview: r.get(7)?,
                    received_at: r.get(14)?,
                    size_bytes: r.get::<_, i64>(12)? as u64,
                    is_read: r.get::<_, i64>(13)? != 0,
                    has_attachments: !atts.is_empty(),
                    attachment_count: atts.len(),
                    top_otp: otps.first().cloned(),
                    has_verification_link: vlinks_len > 0,
                    blocked_trackers_count: sec.blocked_trackers_count,
                })
            })?;
            let mut out = Vec::new();
            for row in rows {
                out.push(row?);
            }
            Ok(out)
        })
    }

    fn recompute_mailbox_counts(&self, mailbox_id: &str) -> NexusResult<()> {
        let now = Utc::now().to_rfc3339();
        self.db.with_conn(|conn| {
            let (total, unread): (i64, i64) = conn.query_row(
                r#"
                SELECT COUNT(*), COALESCE(SUM(CASE WHEN is_read = 0 THEN 1 ELSE 0 END), 0)
                FROM tempmail_messages
                WHERE mailbox_id = ?1
                "#,
                params![mailbox_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )?;
            conn.execute(
                r#"
                UPDATE tempmail_mailboxes
                SET message_count = ?2, unread_count = ?3, last_activity_at = ?4
                WHERE id = ?1
                "#,
                params![mailbox_id, total, unread, now],
            )?;
            Ok(())
        })
    }

    fn update_mailbox_status(
        &self,
        mailbox_id: &str,
        status: &str,
        reason: Option<&str>,
    ) -> NexusResult<()> {
        self.db.with_conn(|conn| {
            conn.execute(
                "UPDATE tempmail_mailboxes SET status = ?2, status_reason = ?3 WHERE id = ?1",
                params![mailbox_id, status, reason],
            )?;
            Ok(())
        })
    }
}

fn write_isolated_attachment(path: &Path, bytes: &[u8]) -> NexusResult<()> {
    #[cfg(unix)]
    {
        use std::io::Write;
        use std::os::unix::fs::OpenOptionsExt;
        // Write with 0600 (read/write only, NEVER executable bit!)
        let mut f = std::fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .mode(0o600)
            .open(path)?;
        f.write_all(bytes)?;
        f.sync_all()?;
    }
    #[cfg(not(unix))]
    {
        std::fs::write(path, bytes)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tempmail::mime::{decode_rfc2047, parse_raw_mime, sanitize_attachment_filename};
    use crate::tempmail::otp::analyze_message_intelligence;
    use crate::tempmail::security::sanitize_email_html;

    #[test]
    fn test_otp_detection_contextual_accuracy_and_false_positive_rejection() {
        // 1. Standard 6-digit OTP with copyright year 2026, order #, price, and street address
        let subject = "Your GitHub verification code";
        let body = r#"
            Hello developer,
            Order #948201 receipt ($1299.00 USD) was processed on 2026-12-07.
            Your verification code is:
            482910
            This code expires in 10 minutes.
            1600 Amphitheatre Pkwy, Mountain View, CA 94043
            © 2026 Example Corp. All rights reserved.
        "#;
        let out = analyze_message_intelligence(subject, body, &[]);
        assert!(!out.otp_candidates.is_empty(), "Must detect OTP 482910");
        assert_eq!(out.otp_candidates[0].code, "482910");
        assert_eq!(out.otp_candidates[0].confidence, "high");
        // Ensure order #, ZIP, street #, and year 2026 were NOT chosen
        for c in &out.otp_candidates {
            assert_ne!(c.code, "2026");
            assert_ne!(c.code, "948201");
            assert_ne!(c.code, "94043");
            assert_ne!(c.code, "1600");
        }

        // 2. Spaced 6-digit OTP (`831 409`) and confirmation link vs unsubscribe link
        let anchors = vec![
            (
                "https://auth.service.example/verify?token=abc999".to_string(),
                "Confirm Email Address".to_string(),
            ),
            (
                "https://marketing.service.example/unsubscribe?id=555555".to_string(),
                "Unsubscribe from emails".to_string(),
            ),
            (
                "javascript:alert(document.cookie)".to_string(),
                "Malicious Click".to_string(),
            ),
        ];
        let out2 = analyze_message_intelligence(
            "Confirm your account",
            "Enter one-time code 831 409 or click the button below.",
            &anchors,
        );
        assert_eq!(out2.otp_candidates[0].code, "831409");
        assert_eq!(out2.verification_links.len(), 1);
        assert_eq!(
            out2.verification_links[0].destination_domain,
            "auth.service.example"
        );
        assert!(
            out2.all_links.iter().all(|l| l.scheme == "https"),
            "javascript: URL must be rejected"
        );
    }

    #[test]
    fn test_html_sanitizer_strips_xss_trackers_forms_and_dangerous_urls() {
        let hostile_html = r##"
            <html>
              <head><base href="https://evil.example/"><style>body{background:url(https://evil.example/leak)}</style></head>
              <body onload="stealSecrets()">
                <script>fetch('http://127.0.0.1:4173/api/rpc', {method:'POST'})</script>
                <iframe src="https://evil.example/frame"></iframe>
                <svg onload="alert(1)"><circle r="10"/></svg>
                <form action="https://evil.example/phish"><input name="pw"/></form>
                <p style="color: #112233; background-image: url(https://evil.example/css);">
                  Welcome! Your security code is <strong>739204</strong>.
                </p>
                <a href="javascript:alert(1)" onclick="evil()">Bad Link</a>
                <a href="data:text/html,<script>alert(1)</script>">Data Link</a>
                <a href="https://app.legit.io/activate?t=123">Activate Account</a>
                <img src="https://tracker.evil.example/open?uid=99" width="1" height="1" />
                <img src="https://cdn.legit.io/banner.png" width="480" alt="Welcome Banner" onerror="alert(2)" />
              </body>
            </html>
        "##;

        let res = sanitize_email_html(hostile_html);
        assert!(!res.html_blocked.contains("<script"));
        assert!(!res.html_blocked.contains("<iframe"));
        assert!(!res.html_blocked.contains("<svg"));
        assert!(!res.html_blocked.contains("<form"));
        assert!(!res.html_blocked.contains("<style"));
        assert!(!res.html_blocked.contains("<base"));
        assert!(!res.html_blocked.contains("onload"));
        assert!(!res.html_blocked.contains("onclick"));
        assert!(!res.html_blocked.contains("onerror"));
        assert!(!res.html_blocked.contains("javascript:"));
        assert!(!res.html_blocked.contains("data:text/html"));
        assert!(!res.html_blocked.contains("url("));

        // Remote banner image MUST be blocked in default view, and 1x1 tracker stripped in BOTH views!
        assert!(!res.html_blocked.contains("https://cdn.legit.io/banner.png"));
        assert!(res.html_blocked.contains("nexus-blocked-img"));
        assert!(res
            .html_images_allowed
            .contains("https://cdn.legit.io/banner.png"));
        assert!(!res
            .html_images_allowed
            .contains("https://tracker.evil.example/open"));

        assert_eq!(res.report.stripped_scripts_count, 1);
        assert!(res.report.stripped_event_handlers_count >= 3);
        assert!(res.report.stripped_forms_and_frames_count >= 3);
        assert!(res.report.blocked_dangerous_urls_count >= 2);
        assert_eq!(res.report.blocked_trackers_count, 1);
        assert_eq!(res.report.blocked_remote_images_count, 2);
    }

    #[test]
    fn test_untrusted_mime_parser_multipart_rfc2047_and_path_traversal() {
        let raw_eml = concat!(
            "From: =?UTF-8?B?R2l0SHViIFNlY3VyaXR5?= <noreply@github.com>\r\n",
            "Delivered-To: nx-alias99@customdomain.dev\r\n",
            "To: User <other@customdomain.dev>\r\n",
            "Subject: =?UTF-8?Q?[GitHub]_Verification_code:_610492?=\r\n",
            "MIME-Version: 1.0\r\n",
            "Content-Type: multipart/mixed; boundary=\"BOUND123\"\r\n",
            "\r\n",
            "--BOUND123\r\n",
            "Content-Type: text/plain; charset=\"utf-8\"\r\n",
            "Content-Transfer-Encoding: quoted-printable\r\n",
            "\r\n",
            "Your code is =36=31=30=34=39=32.\r\n",
            "--BOUND123\r\n",
            "Content-Type: application/octet-stream\r\n",
            "Content-Disposition: attachment; filename=\"../../Evil\\Payload.exe\"\r\n",
            "Content-Transfer-Encoding: base64\r\n",
            "\r\n",
            "SGVsbG8gV29ybGQ=\r\n",
            "--BOUND123--\r\n"
        );

        let parsed = parse_raw_mime(raw_eml.as_bytes());
        assert_eq!(parsed.from_name, "GitHub Security");
        assert_eq!(parsed.from_address, "noreply@github.com");
        assert_eq!(parsed.subject, "[GitHub] Verification code: 610492");
        assert!(parsed.text_body.contains("610492"));
        assert!(parsed
            .to_addresses
            .iter()
            .any(|a| a == "nx-alias99@customdomain.dev"));
        assert_eq!(parsed.attachments.len(), 1);
        assert_eq!(parsed.attachments[0].filename, "Payload.exe");
        assert!(!parsed.attachments[0].filename.contains(".."));
        assert!(parsed.attachments[0].is_dangerous_executable);
        assert_eq!(parsed.attachments[0].data, b"Hello World");

        let (clean_trav, _) = sanitize_attachment_filename("..\\..\\Windows\\System32\\cmd.exe");
        assert_eq!(clean_trav, "cmd.exe");
        assert_eq!(decode_rfc2047("=?UTF-8?Q?Caf=C3=A9?="), "Café");
    }

    #[tokio::test]
    async fn test_provider_failover_existing_identity_preservation_and_keyring_isolation() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};

        let restored_calls = Arc::new(Mutex::new(0u32));
        let restored_clone = restored_calls.clone();

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();

        tokio::spawn(async move {
            while let Ok((mut sock, _)) = listener.accept().await {
                let rc = restored_clone.clone();
                tokio::spawn(async move {
                    let mut buf = Vec::with_capacity(4096);
                    let mut chunk = [0u8; 2048];
                    let hdr_end = loop {
                        let Ok(n) = sock.read(&mut chunk).await else {
                            return;
                        };
                        if n == 0 {
                            return;
                        }
                        buf.extend_from_slice(&chunk[..n]);
                        if let Some(p) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                            break p;
                        }
                    };
                    let hdr_str = String::from_utf8_lossy(&buf[..hdr_end]).into_owned();
                    let first_line = hdr_str.lines().next().unwrap_or("");
                    let path = first_line.split_whitespace().nth(1).unwrap_or("/");
                    let content_len: usize = hdr_str
                        .lines()
                        .find_map(|l| {
                            let (k, v) = l.split_once(':')?;
                            if k.trim().eq_ignore_ascii_case("content-length") {
                                v.trim().parse().ok()
                            } else {
                                None
                            }
                        })
                        .unwrap_or(0);
                    let body_start = hdr_end + 4;
                    while buf.len() < body_start + content_len {
                        let Ok(n) = sock.read(&mut chunk).await else {
                            break;
                        };
                        if n == 0 {
                            break;
                        }
                        buf.extend_from_slice(&chunk[..n]);
                    }
                    let req_body =
                        String::from_utf8_lossy(&buf[body_start..buf.len().min(body_start + content_len)])
                            .into_owned();

                    let (status_line, resp_json) = if path.starts_with("/fail") {
                        ("HTTP/1.1 503 Service Unavailable", json!({ "error": "down" }))
                    } else if path == "/api/token/generate" {
                        ("HTTP/1.1 200 OK", json!({ "token": "af_testtoken12345" }))
                    } else if path.starts_with("/api/graphql/") {
                        let parsed: Value =
                            serde_json::from_str(&req_body).unwrap_or_else(|_| json!({}));
                        let q = parsed.get("query").and_then(|v| v.as_str()).unwrap_or("");
                        let body_val = if q.contains("domains") {
                            json!({
                                "data": {
                                    "domains": [
                                        { "id": "dom1", "name": "10mail.org", "availableVia": ["API"] }
                                    ]
                                }
                            })
                        } else if q.contains("introduceSession") {
                            let with_addr = parsed
                                .pointer("/variables/input/withAddress")
                                .and_then(|v| v.as_bool())
                                .unwrap_or(false);
                            if with_addr {
                                json!({
                                    "data": {
                                        "introduceSession": {
                                            "id": "sess_initial",
                                            "expiresAt": "2026-12-08T00:00:00Z",
                                            "addresses": [{
                                                "id": "addr_1",
                                                "address": "nxtest777@10mail.org",
                                                "restoreKey": "rk_secret_999"
                                            }]
                                        }
                                    }
                                })
                            } else {
                                json!({ "data": { "introduceSession": { "id": "sess_recovered" } } })
                            }
                        } else if q.contains("restoreAddress") {
                            *rc.lock().unwrap() += 1;
                            json!({
                                "data": {
                                    "restoreAddress": {
                                        "id": "addr_1",
                                        "address": "nxtest777@10mail.org",
                                        "restoreKey": "rk_secret_999"
                                    }
                                }
                            })
                        } else if q.contains("session(") {
                            let sid = parsed
                                .pointer("/variables/id")
                                .and_then(|v| v.as_str())
                                .unwrap_or("");
                            if sid == "expired_sid" {
                                json!({ "data": { "session": null } })
                            } else {
                                json!({
                                    "data": {
                                        "session": {
                                            "id": sid,
                                            "mails": [{
                                                "id": "m_101",
                                                "rawSize": 512,
                                                "fromAddr": "verify@acme.example",
                                                "toAddr": "nxtest777@10mail.org",
                                                "headerFrom": "Acme Security <verify@acme.example>",
                                                "headerSubject": "Your Acme security code is 529184",
                                                "text": "Enter verification code 529184 to sign in.",
                                                "html": "<p>Enter verification code <b>529184</b> to sign in.</p><script>evil()</script>",
                                                "receivedAt": "2026-12-07T12:00:00Z",
                                                "attachments": []
                                            }]
                                        }
                                    }
                                })
                            }
                        } else {
                            json!({ "data": { "deleteAddress": true } })
                        };
                        ("HTTP/1.1 200 OK", body_val)
                    } else {
                        ("HTTP/1.1 404 Not Found", json!({}))
                    };

                    let payload_bytes = serde_json::to_vec(&resp_json).unwrap();
                    let header = format!(
                        "{}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        status_line,
                        payload_bytes.len()
                    );
                    let _ = sock.write_all(header.as_bytes()).await;
                    let _ = sock.write_all(&payload_bytes).await;
                    let _ = sock.shutdown().await;
                });
            }
        });

        let tmp_dir =
            std::env::temp_dir().join(format!("nexus_tempmail_test_{}", Uuid::new_v4()));
        std::fs::create_dir_all(&tmp_dir).unwrap();
        let db = Database::open(&tmp_dir.join("nexus.db")).unwrap();
        let logger = StructuredLogger::new();

        let endpoints = ProviderEndpoints {
            mail_tm_api: format!("http://{}/fail", addr),
            mail_tm_mercure: format!("http://{}/fail", addr),
            mail_gw_api: format!("http://{}/fail", addr),
            mail_gw_mercure: format!("http://{}/fail", addr),
            dropmail_base: format!("http://{}", addr),
            guerrilla_ajax: format!("http://{}/fail/ajax.php", addr),
            maildrop_graphql: format!("http://{}/fail/graphql", addr),
            temp_mail_io_api: format!("http://{}/fail", addr),
            tempmail_plus_api: format!("http://{}/fail", addr),
            tempmail_lol_api: format!("http://{}/fail", addr),
        };

        let engine =
            TempMailEngine::with_custom_config(db.clone(), logger, &tmp_dir, endpoints, None)
                .unwrap();

        // 1. Primary (`mail_tm`) fails with HTTP 503 -> Engine automatically fails over to `dropmail`!
        let created = engine
            .create_mailbox(CreateMailboxRequest {
                provider_id: None,
                domain: None,
                custom_username: None,
                allow_public_inbox: false,
            })
            .await
            .unwrap();
        assert!(created.used_fallback);
        assert_eq!(created.mailbox.provider_id, "dropmail");
        assert_eq!(created.mailbox.address, "nxtest777@10mail.org");

        // 2. Verify NO secrets exist in SQLite raw bytes or serialized MailboxRecord JSON
        let serialized_mbx = serde_json::to_string(&created.mailbox).unwrap();
        assert!(!serialized_mbx.contains("rk_secret_999"));
        let raw_db_bytes = std::fs::read(tmp_dir.join("nexus.db")).unwrap();
        let raw_db_lossy = String::from_utf8_lossy(&raw_db_bytes);
        assert!(!raw_db_lossy.contains("rk_secret_999"));

        // 3. Simulate session expiry (`expired_sid`) -> sync_mailbox must preserve address & auto-restore via restoreKey!
        let mut sec = engine
            .keyring
            .get_mailbox_secret(&created.mailbox.id)
            .unwrap()
            .unwrap();
        sec.session_id = "expired_sid".into();
        engine
            .keyring
            .put_mailbox_secret(&created.mailbox.id, &sec)
            .unwrap();

        let synced = engine.sync_mailbox(&created.mailbox.id).await.unwrap();
        assert_eq!(*restored_calls.lock().unwrap(), 1);
        assert_eq!(synced.mailbox.address, "nxtest777@10mail.org");
        assert_eq!(synced.new_messages.len(), 1);
        assert_eq!(
            synced.new_messages[0].top_otp.as_ref().unwrap().code,
            "529184"
        );

        let detail = engine
            .get_message_detail(&synced.new_messages[0].id)
            .await
            .unwrap();
        assert!(!detail.sanitized_html_blocked.contains("<script"));
        assert_eq!(detail.security_report.stripped_scripts_count, 1);

        let _ = std::fs::remove_dir_all(&tmp_dir);
    }

    #[tokio::test]
    async fn test_private_imap_tls_certificate_validation_alias_filtering_and_catchall_honesty() {
        use base64::Engine;
        use rustls::{Certificate, PrivateKey, RootCertStore, ServerConfig};
        use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
        use tokio_rustls::TlsAcceptor;

        const TEST_CA_B64: &str = "MIIBfzCCASSgAwIBAgIUXgoZRkBV2EEgvUyXzLyIPRhFeaYwCgYIKoZIzj0EAwIwHTEbMBkGA1UEAwwSTkVYVVMgVGVzdCBSb290IENBMB4XDTI0MDEwMTAwMDAwMFoXDTM2MDEwMTAwMDAwMFowHTEbMBkGA1UEAwwSTkVYVVMgVGVzdCBSb290IENBMFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE5ibqS5gZfXp4pskW70BNmwpS3vkl0jxu5fu3CFPI+3YsyN7Fb4PTnim6PdCq/+3w+eBUsa+0U/uo2TyrGes6MKNCMEAwDwYDVR0TAQH/BAUwAwEB/zAOBgNVHQ8BAf8EBAMCAQYwHQYDVR0OBBYEFBmLodYmS6UYIaPgI7o/ncnye7gpMAoGCCqGSM49BAMCA0kAMEYCIQDrfUsDO/VCh5i9R6T2c62vtwK0ltqab50/oSYxxoFGHgIhAMYlgRa18wGx3kfqEqdpo9et+7cVzreZl2N4m1ksvbGU";
        const TEST_CERT_B64: &str = "MIIBxTCCAWygAwIBAgIUZLLwc939NZecL95vz4x8cekwC30wCgYIKoZIzj0EAwIwHTEbMBkGA1UEAwwSTkVYVVMgVGVzdCBSb290IENBMB4XDTI0MDEwMTAwMDAwMFoXDTM2MDEwMTAwMDAwMFowFDESMBAGA1UEAwwJbG9jYWxob3N0MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEjcMfqPuISCZP79wRt4OBTlGvdLz+aq/BEkZCVnEYgPJc69hxGOL5Mu2RDugGL2KKdc+4OjfmsnYVF5jl+kkx+6OBkjCBjzAMBgNVHRMBAf8EAjAAMA4GA1UdDwEB/wQEAwIFoDATBgNVHSUEDDAKBggrBgEFBQcDATAaBgNVHREEEzARgglsb2NhbGhvc3SHBH8AAAEwHQYDVR0OBBYEFLsj5FL4Ues+7HV7w80BuZo/8sFeMB8GA1UdIwQYMBaAFBmLodYmS6UYIaPgI7o/ncnye7gpMAoGCCqGSM49BAMCA0cAMEQCIGM4cuneJf0eeuVRVh3jSQBrf6eojVjnz5m6iw9Sf0p+AiAkg/i1n6tBtWZCkL44kvToO0KjT33DoatwFVT1ZQf+kg==";
        const TEST_KEY_B64: &str = "MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQgtE7J8b3EQl6o9kIfmHPqKFUkHGzyNgtBgbU5ug6W73KhRANCAASNwx+o+4hIJk/v3BG3g4FOUa90vP5qr8ESRkJWcRiA8lzr2HEY4vky7ZEO6AYvYop1z7g6N+aydhUXmOX6STH7";

        let ca_der = base64::engine::general_purpose::STANDARD
            .decode(TEST_CA_B64)
            .unwrap();
        let cert_der = base64::engine::general_purpose::STANDARD
            .decode(TEST_CERT_B64)
            .unwrap();
        let key_der = base64::engine::general_purpose::STANDARD
            .decode(TEST_KEY_B64)
            .unwrap();

        let server_cfg = ServerConfig::builder()
            .with_safe_defaults()
            .with_no_client_auth()
            .with_single_cert(vec![Certificate(cert_der.clone())], PrivateKey(key_der))
            .unwrap();
        let acceptor = TlsAcceptor::from(Arc::new(server_cfg));

        let inbox_messages: Arc<Mutex<Vec<(u32, String)>>> = Arc::new(Mutex::new(vec![
            (
                10,
                concat!(
                    "From: Shop <orders@shop.example>\r\n",
                    "Delivered-To: other-alias@mybrand.dev\r\n",
                    "Subject: Unrelated alias mail\r\n\r\n",
                    "Hello other alias!\r\n"
                )
                .to_string(),
            ),
            (
                11,
                concat!(
                    "From: Auth <security@saas.example>\r\n",
                    "Delivered-To: nx-target@mybrand.dev\r\n",
                    "Subject: Your login code is 904182\r\n\r\n",
                    "Use verification code 904182 to complete login.\r\n"
                )
                .to_string(),
            ),
        ]));

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let msgs_ref = inbox_messages.clone();

        tokio::spawn(async move {
            while let Ok((tcp, _)) = listener.accept().await {
                let acc = acceptor.clone();
                let msgs = msgs_ref.clone();
                tokio::spawn(async move {
                    let Ok(tls) = acc.accept(tcp).await else {
                        return;
                    };
                    let (rd, mut wr) = tokio::io::split(tls);
                    let mut reader = BufReader::new(rd);
                    let _ = wr.write_all(b"* OK NEXUS Test IMAPS Ready\r\n").await;
                    let mut line = String::new();
                    loop {
                        line.clear();
                        let Ok(n) = reader.read_line(&mut line).await else {
                            break;
                        };
                        if n == 0 {
                            break;
                        }
                        let trimmed = line.trim();
                        let mut parts = trimmed.splitn(2, ' ');
                        let tag = parts.next().unwrap_or("A0").to_string();
                        let rest = parts.next().unwrap_or("").to_string();
                        let upper = rest.to_ascii_uppercase();

                        if upper == "CAPABILITY" {
                            let _ = wr
                                .write_all(
                                    format!(
                                        "* CAPABILITY IMAP4rev1 IDLE UIDPLUS\r\n{} OK CAPABILITY completed\r\n",
                                        tag
                                    )
                                    .as_bytes(),
                                )
                                .await;
                        } else if upper.starts_with("LOGIN ") {
                            if rest.contains("SuperSecretAppPass!99") {
                                let _ = wr
                                    .write_all(format!("{} OK LOGIN completed\r\n", tag).as_bytes())
                                    .await;
                            } else {
                                let _ = wr
                                    .write_all(
                                        format!("{} NO [AUTHENTICATIONFAILED] Bad credentials\r\n", tag)
                                            .as_bytes(),
                                    )
                                    .await;
                            }
                        } else if upper == "SELECT INBOX" {
                            let cnt = msgs.lock().unwrap().len();
                            let _ = wr
                                .write_all(
                                    format!(
                                        "* {} EXISTS\r\n{} OK [READ-WRITE] SELECT completed\r\n",
                                        cnt, tag
                                    )
                                    .as_bytes(),
                                )
                                .await;
                        } else if upper == "UID SEARCH ALL" {
                            let uids: Vec<String> = msgs
                                .lock()
                                .unwrap()
                                .iter()
                                .map(|(u, _)| u.to_string())
                                .collect();
                            let _ = wr
                                .write_all(
                                    format!(
                                        "* SEARCH {}\r\n{} OK SEARCH completed\r\n",
                                        uids.join(" "),
                                        tag
                                    )
                                    .as_bytes(),
                                )
                                .await;
                        } else if upper.starts_with("UID FETCH ") {
                            let uid_tok = rest.split_whitespace().nth(2).unwrap_or("0");
                            let uid_num: u32 = uid_tok.parse().unwrap_or(0);
                            let found = msgs
                                .lock()
                                .unwrap()
                                .iter()
                                .find(|(u, _)| *u == uid_num)
                                .cloned();
                            if let Some((u, raw)) = found {
                                let hdr = format!(
                                    "* {} FETCH (UID {} FLAGS () INTERNALDATE \"07-Dec-2026 12:00:00 +0000\" BODY[] {{{}}}\r\n",
                                    u,
                                    u,
                                    raw.len()
                                );
                                let _ = wr.write_all(hdr.as_bytes()).await;
                                let _ = wr.write_all(raw.as_bytes()).await;
                                let _ = wr.write_all(b")\r\n").await;
                            }
                            let _ = wr
                                .write_all(format!("{} OK FETCH completed\r\n", tag).as_bytes())
                                .await;
                        } else if upper == "IDLE" {
                            let _ = wr.write_all(b"+ idling\r\n").await;
                            line.clear();
                            let _ = reader.read_line(&mut line).await; // DONE
                            let _ = wr
                                .write_all(format!("{} OK IDLE terminated\r\n", tag).as_bytes())
                                .await;
                        } else if upper == "LOGOUT" {
                            let _ = wr
                                .write_all(
                                    format!("* BYE Logging out\r\n{} OK LOGOUT\r\n", tag)
                                        .as_bytes(),
                                )
                                .await;
                            break;
                        } else {
                            let _ = wr
                                .write_all(format!("{} OK completed\r\n", tag).as_bytes())
                                .await;
                        }
                    }
                });
            }
        });

        // 1. Default WebPKI verifier MUST reject our untrusted self-signed cert!
        let bad_params = ImapConnectionParams {
            host: "127.0.0.1".into(),
            port,
            security_mode: "tls".into(),
            account_email: "catchall@mybrand.dev".into(),
            password: "SuperSecretAppPass!99".into(),
        };
        assert!(
            verify_imap_connection(&bad_params, None).await.is_err(),
            "Strict WebPKI verifier must reject untrusted self-signed cert"
        );

        // 2. With pinned test CA, verify IMAP auth, secret isolation, and alias-only filtering!
        let mut roots = RootCertStore::empty();
        roots.add(&Certificate(ca_der)).unwrap();
        let trusted_tls = Arc::new(
            ClientConfig::builder()
                .with_safe_defaults()
                .with_root_certificates(roots)
                .with_no_client_auth(),
        );

        let tmp_dir =
            std::env::temp_dir().join(format!("nexus_imap_test_{}", Uuid::new_v4()));
        std::fs::create_dir_all(&tmp_dir).unwrap();
        let db = Database::open(&tmp_dir.join("nexus.db")).unwrap();
        let logger = StructuredLogger::new();
        let engine = TempMailEngine::with_custom_config(
            db,
            logger,
            &tmp_dir,
            ProviderEndpoints::default(),
            Some(trusted_tls),
        )
        .unwrap();

        let cfg = engine
            .save_and_verify_private_imap(SavePrivateImapRequest {
                enabled: true,
                imap_host: "127.0.0.1".into(),
                imap_port: port,
                security_mode: "tls".into(),
                account_email: "catchall@mybrand.dev".into(),
                custom_domain: "mybrand.dev".into(),
                app_password: Some("SuperSecretAppPass!99".into()),
                clear_saved_password: false,
            })
            .await
            .unwrap();

        assert_eq!(cfg.connection_status, "verified");
        assert!(cfg.supports_idle);
        // Must NOT falsely mark catch-all verified before probe/wildcard check!
        assert_eq!(cfg.catch_all_status, "unverified_ready");

        // Ensure password never appears in serialized config or SQLite DB!
        let cfg_json = serde_json::to_string(&cfg).unwrap();
        assert!(!cfg_json.contains("SuperSecretAppPass!99"));
        let db_bytes = std::fs::read(tmp_dir.join("nexus.db")).unwrap();
        assert!(!String::from_utf8_lossy(&db_bytes).contains("SuperSecretAppPass!99"));

        // Create alias `nx-target@mybrand.dev` and sync — must ONLY receive UID 11 (NOT UID 10 for `other-alias@mybrand.dev`!)
        let alias_resp = engine
            .create_mailbox(CreateMailboxRequest {
                provider_id: Some("private_imap".into()),
                domain: Some("mybrand.dev".into()),
                custom_username: Some("nx-target".into()),
                allow_public_inbox: false,
            })
            .await
            .unwrap();
        assert_eq!(alias_resp.mailbox.address, "nx-target@mybrand.dev");

        let synced = engine.sync_mailbox(&alias_resp.mailbox.id).await.unwrap();
        assert_eq!(synced.messages.len(), 1);
        assert_eq!(synced.messages[0].subject, "Your login code is 904182");
        assert_eq!(
            synced.messages[0].top_otp.as_ref().unwrap().code,
            "904182"
        );

        // Because wildcard alias `nx-target@mybrand.dev` (!= `catchall@mybrand.dev`) received mail, catch_all_status is now empirically verified!
        let updated_cfg = engine.get_private_imap_config().unwrap();
        assert_eq!(updated_cfg.catch_all_status, "verified");

        let _ = std::fs::remove_dir_all(&tmp_dir);
    }

    #[tokio::test]
    async fn test_starttls_refusal_never_transmits_cleartext_credentials() {
        use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

        let saw_password_on_wire = Arc::new(Mutex::new(false));
        let saw_ref = saw_password_on_wire.clone();

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();

        tokio::spawn(async move {
            if let Ok((tcp, _)) = listener.accept().await {
                let (rd, mut wr) = tokio::io::split(tcp);
                let mut reader = BufReader::new(rd);
                let _ = wr.write_all(b"* OK Plain IMAP Server\r\n").await;
                let mut line = String::new();
                while let Ok(n) = reader.read_line(&mut line).await {
                    if n == 0 {
                        break;
                    }
                    if line.contains("NeverLeakThisSecret!77") {
                        *saw_ref.lock().unwrap() = true;
                    }
                    if line.to_ascii_uppercase().contains("STARTTLS") {
                        let _ = wr
                            .write_all(b"A000 NO STARTTLS disabled by downgrade attacker\r\n")
                            .await;
                    }
                    line.clear();
                }
            }
        });

        let params = ImapConnectionParams {
            host: "127.0.0.1".into(),
            port,
            security_mode: "starttls".into(),
            account_email: "admin@mybrand.dev".into(),
            password: "NeverLeakThisSecret!77".into(),
        };
        let res = verify_imap_connection(&params, None).await;
        assert!(res.is_err(), "STARTTLS refusal must abort connection");
        assert!(
            !*saw_password_on_wire.lock().unwrap(),
            "Cleartext password must NEVER be sent when STARTTLS is refused"
        );
    }

    #[test]
    fn test_filename_utf8_truncation_extension_and_windows_device_names() {
        // Multi-byte UTF-8 filename exceeding 140 bytes with dangerous `.exe` extension:
        // must never panic on char boundary AND must preserve `.exe` + flag `is_dangerous`.
        let long_utf8 = format!("{}.exe", "é".repeat(100)); // 200+ bytes
        let (safe, dangerous) = sanitize_attachment_filename(&long_utf8);
        assert!(safe.len() <= 140, "Sanitized filename exceeded 140 bytes: {}", safe.len());
        assert!(safe.ends_with(".exe"), "Extension was truncated off: {}", safe);
        assert!(dangerous, "Dangerous extension must remain flagged after truncation");

        // Windows reserved device stems must be neutralized
        let (con_name, con_dang) = sanitize_attachment_filename("CON.exe");
        assert_eq!(con_name, "_CON.exe");
        assert!(con_dang);
        let (lpt_name, _) = sanitize_attachment_filename("lpt1.txt");
        assert_eq!(lpt_name, "_lpt1.txt");
    }

    #[test]
    fn test_loopback_and_private_ssrf_image_blocking_and_url_userinfo_warning() {
        let html = r#"<html><body>
            <img src="http://127.0.0.1:4173/api/health" width="200" height="100" />
            <img src="http://169.254.169.254/latest/meta-data/" width="200" height="100" />
            <img src="https://cdn.trusted.example/banner.png" width="300" height="100" />
            <a href="https://github.com@evil-login.example/verify">Verify GitHub</a>
        </body></html>"#;

        let sanitized = sanitize_email_html(html);
        // Even when remote images are explicitly opted-in, loopback & link-local beacons stay blocked
        assert!(!sanitized.html_blocked.contains("127.0.0.1"));
        assert!(!sanitized.html_images_allowed.contains("127.0.0.1"));
        assert!(!sanitized.html_images_allowed.contains("169.254.169.254"));
        assert!(sanitized.html_images_allowed.contains("https://cdn.trusted.example/banner.png"));
        assert!(sanitized.report.blocked_dangerous_urls_count >= 2);

        let intel = analyze_message_intelligence("Verify GitHub", "", &sanitized.anchor_pairs);
        let phishing = intel
            .all_links
            .iter()
            .find(|l| l.destination_domain == "evil-login.example")
            .expect("Expected deceptive userinfo URL to resolve to destination domain");
        assert!(
            phishing.warning.as_deref().unwrap_or("").contains("userinfo"),
            "Expected deceptive @ userinfo warning on URL: {:?}",
            phishing.warning
        );
    }

    #[tokio::test]
    async fn test_attachment_origin_pinning_and_domain_catalog_ttl_cache() {
        use crate::tempmail::providers::resolve_pinned_provider_url;
        use tokio::io::{AsyncReadExt, AsyncWriteExt};

        // Relative path on Mail.tm resolves safely
        let ok_rel = resolve_pinned_provider_url(
            "https://api.mail.tm",
            "/messages/msg-1/attachment/ATT0001",
        )
        .expect("Same-origin relative attachment URL should succeed");
        assert_eq!(ok_rel, "https://api.mail.tm/messages/msg-1/attachment/ATT0001");

        // Cross-origin or downgrade URL must be rejected before sending Bearer token
        assert!(
            resolve_pinned_provider_url("https://api.mail.tm", "https://attacker.example/steal")
                .is_err()
        );
        assert!(
            resolve_pinned_provider_url("https://api.mail.tm", "http://api.mail.tm/downgrade")
                .is_err()
        );
        assert!(
            resolve_pinned_provider_url("https://api.mail.tm", "http://127.0.0.1:4173/api/file")
                .is_err()
        );

        // Verify 5-minute domain catalog TTL cache does not re-hit upstream on non-forced refresh
        let hits = Arc::new(Mutex::new(0usize));
        let hits_clone = hits.clone();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            while let Ok((mut sock, _)) = listener.accept().await {
                let h = hits_clone.clone();
                tokio::spawn(async move {
                    let mut buf = [0u8; 2048];
                    let _ = sock.read(&mut buf).await;
                    *h.lock().unwrap() += 1;
                    let body = serde_json::to_vec(&serde_json::json!({
                        "hydra:member": [{ "domain": "cached-tm.test", "isActive": true }]
                    }))
                    .unwrap();
                    let hdr = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        body.len()
                    );
                    let _ = sock.write_all(hdr.as_bytes()).await;
                    let _ = sock.write_all(&body).await;
                    let _ = sock.shutdown().await;
                });
            }
        });

        let dead_listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let dead_port = dead_listener.local_addr().unwrap().port();
        drop(dead_listener);
        let dead_url = format!("http://127.0.0.1:{}", dead_port);

        let base = format!("http://{}", addr);
        let dir = tempfile::tempdir().unwrap();
        let vault = CredentialVault::new(dir.path()).unwrap();
        let registry = ProviderRegistry::with_endpoints(
            reqwest::Client::new(),
            vault,
            ProviderEndpoints {
                mail_tm_api: base.clone(),
                mail_tm_mercure: format!("{}/.well-known/mercure", base),
                mail_gw_api: dead_url.clone(),
                mail_gw_mercure: format!("{}/.well-known/mercure", dead_url),
                dropmail_base: dead_url.clone(),
                guerrilla_ajax: format!("{}/ajax.php", dead_url),
                maildrop_graphql: format!("{}/graphql", dead_url),
                temp_mail_io_api: dead_url.clone(),
                tempmail_plus_api: dead_url.clone(),
                tempmail_lol_api: dead_url.clone(),
            },
        );

        let d1 = registry.refresh_catalog(false).await;
        assert!(d1.iter().any(|d| d.domain == "cached-tm.test"));
        assert_eq!(*hits.lock().unwrap(), 1);

        // Second non-forced call within 5-minute TTL must serve from memory with 0 new HTTP hits!
        let d2 = registry.refresh_catalog(false).await;
        assert!(d2.iter().any(|d| d.domain == "cached-tm.test"));
        assert_eq!(
            *hits.lock().unwrap(),
            1,
            "Cached domain catalog must not re-fetch within 5m TTL when force=false"
        );

        // Explicit force=true bypasses cache and re-fetches immediately
        let _ = registry.refresh_catalog(true).await;
        assert_eq!(*hits.lock().unwrap(), 2);
    }

    /// Tiny path-prefix-routed HTTP stub shared by the fresh-pool adapter tests.
    async fn spawn_routed_stub(
        routes: Vec<(&'static str, &'static str, serde_json::Value)>,
    ) -> String {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let routes: Vec<(String, String, serde_json::Value)> = routes
            .into_iter()
            .map(|(m, p, v)| (m.to_string(), p.to_string(), v))
            .collect();
        let routes = std::sync::Arc::new(routes);
        tokio::spawn(async move {
            loop {
                let Ok((mut sock, _)) = listener.accept().await else {
                    break;
                };
                let routes = routes.clone();
                tokio::spawn(async move {
                    let mut buf = vec![0u8; 65_536];
                    let n = sock.read(&mut buf).await.unwrap_or(0);
                    let req = String::from_utf8_lossy(&buf[..n]).to_string();
                    let first = req.lines().next().unwrap_or("").to_string();
                    let mut parts = first.split_whitespace();
                    let method = parts.next().unwrap_or("").to_string();
                    let full_path = parts.next().unwrap_or("").to_string();
                    let path = full_path.split('?').next().unwrap_or("").to_string();
                    let hit = routes
                        .iter()
                        .find(|(m, p, _)| *m == method && path.starts_with(p.as_str()))
                        .map(|(_, _, v)| v.clone());
                    let body = serde_json::to_vec(&hit.unwrap_or_else(|| {
                        serde_json::json!({ "error": "unrouted", "path": path })
                    }))
                    .unwrap_or_default();
                    let hdr = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        body.len()
                    );
                    let _ = sock.write_all(hdr.as_bytes()).await;
                    let _ = sock.write_all(&body).await;
                    let _ = sock.shutdown().await;
                });
            }
        });
        format!("http://{}", addr)
    }

    #[tokio::test]
    async fn test_blocklist_radar_auto_ordering_prefers_clean_domain_pool() {
        let dir = tempfile::tempdir().unwrap();
        let vault = CredentialVault::new(dir.path()).unwrap();
        let base = spawn_routed_stub(vec![
            (
                "GET",
                "/domains",
                serde_json::json!({ "hydra:member": [{ "domain": "mailinator.com", "isActive": true }] }),
            ),
            (
                "GET",
                "/api/v3/domains",
                serde_json::json!({ "domains": [
                    { "name": "radar-clean-pool.io", "type": "public" },
                    { "name": "mailinator.com", "type": "public" }
                ]}),
            ),
            (
                "POST",
                "/api/v3/email/new",
                serde_json::json!({ "email": "radarwin1234@radar-clean-pool.io", "token": "tok-radar" }),
            ),
        ])
        .await;

        let registry = ProviderRegistry::with_endpoints(
            reqwest::Client::new(),
            vault,
            ProviderEndpoints {
                mail_tm_api: base.clone(),
                mail_tm_mercure: format!("{}/.well-known/mercure", base),
                mail_gw_api: "http://127.0.0.1:1".into(),
                mail_gw_mercure: "http://127.0.0.1:1".into(),
                dropmail_base: "http://127.0.0.1:1".into(),
                guerrilla_ajax: format!("{}/ajax.php", base),
                maildrop_graphql: "http://127.0.0.1:1".into(),
                temp_mail_io_api: base.clone(),
                tempmail_plus_api: "http://127.0.0.1:1".into(),
                tempmail_lol_api: "http://127.0.0.1:1".into(),
            },
        );

        let _ = registry.refresh_catalog(true).await;
        let domains = registry.all_cached_domains();
        let tm_listed = domains
            .iter()
            .find(|d| d.provider_id == "mail_tm")
            .expect("mail_tm domain cached");
        assert!(
            tm_listed.radar_listed,
            "mailinator.com must be flagged listed"
        );
        let io_clean = domains
            .iter()
            .find(|d| d.domain == "radar-clean-pool.io")
            .expect("temp_mail_io domain cached");
        assert!(
            !io_clean.radar_listed,
            "fresh unlisted pool domain must be flagged clean"
        );
        assert!(registry.provider_has_clean_domain("temp_mail_io"));
        assert!(!registry.provider_has_clean_domain("mail_tm"));

        // Auto creation MUST now prefer the clean fresh pool over the listed primary
        let (mbx, used_fallback, notice) = registry
            .create_disposable_mailbox(None, None, None, false)
            .await
            .unwrap();
        assert_eq!(mbx.provider_id, "temp_mail_io");
        assert!(mbx.address.ends_with("@radar-clean-pool.io"));
        assert!(!used_fallback, "radar-clean pool sorts to the head of auto candidates");
        assert!(notice.is_none());

        let snaps = registry.snapshots();
        let io_snap = snaps.iter().find(|s| s.provider_id == "temp_mail_io").unwrap();
        assert_eq!(io_snap.radar_status, "partial");
        assert_eq!(io_snap.radar_clean_domains, 1);
        assert_eq!(io_snap.radar_listed_domains, 1);
        let tm_snap = snaps.iter().find(|s| s.provider_id == "mail_tm").unwrap();
        assert_eq!(tm_snap.radar_status, "listed");
    }

    #[tokio::test]
    async fn test_tempmail_io_fresh_pool_adapter_create_sync_delete_roundtrip() {
        let dir = tempfile::tempdir().unwrap();
        let vault = CredentialVault::new(dir.path()).unwrap();
        let base = spawn_routed_stub(vec![
            (
                "GET",
                "/api/v3/domains",
                serde_json::json!({ "domains": [{ "name": "freshpool-mock.io", "type": "public" }] }),
            ),
            (
                "POST",
                "/api/v3/email/new",
                serde_json::json!({ "email": "ioadapter77@freshpool-mock.io", "token": "tok-io-1" }),
            ),
            (
                "GET",
                "/api/v3/email/ioadapter77@freshpool-mock.io/messages",
                serde_json::json!([
                    {
                        "id": "io-msg-1",
                        "from": "Acme Security <no-reply@acme.example>",
                        "to": "ioadapter77@freshpool-mock.io",
                        "subject": "Your verification code",
                        "body_text": "Your verification code is 448271.",
                        "body_html": "<p>Your verification code is <b>448271</b>.</p>",
                        "created_at": "2026-12-09T18:20:00Z",
                        "attachments": [
                            { "id": "att-1", "filename": "report.pdf", "size": 2048, "mime": "application/pdf" },
                            { "id": "att-2", "filename": "evil?1.exe", "size": 4096 }
                        ]
                    }
                ]),
            ),
            ("DELETE", "/api/v3/email/", serde_json::json!({})),
        ])
        .await;

        let registry = ProviderRegistry::with_endpoints(
            reqwest::Client::new(),
            vault,
            ProviderEndpoints {
                temp_mail_io_api: base.clone(),
                ..ProviderEndpoints::default()
            },
        );

        let (mbx, used_fallback, _) = registry
            .create_disposable_mailbox(Some("temp_mail_io"), None, None, false)
            .await
            .unwrap();
        assert!(!used_fallback);
        assert_eq!(mbx.address, "ioadapter77@freshpool-mock.io");
        assert_eq!(mbx.secret.auth_token, "tok-io-1");
        assert!(!mbx.capabilities.is_public_inbox);

        let (listings, full, secret_updated) = registry
            .sync_existing_mailbox(
                "temp_mail_io",
                &mbx.address,
                &mbx.local_part,
                &mbx.remote_account_id,
                &mut mbx.secret.clone(),
                &HashSet::new(),
            )
            .await
            .unwrap();
        assert!(!secret_updated);
        assert_eq!(listings.len(), 1);
        assert_eq!(listings[0].from_address, "no-reply@acme.example");
        assert_eq!(listings[0].subject, "Your verification code");
        assert_eq!(full.len(), 1);
        assert!(full[0].text_body.contains("448271"));
        assert!(full[0].html_body.contains("<b>448271</b>"));
        assert_eq!(full[0].remote_attachments.len(), 2);
        assert!(!full[0].remote_attachments[0].is_dangerous_executable);
        assert!(full[0].remote_attachments[1].is_dangerous_executable);

        let (deleted, note) = registry
            .delete_remote_mailbox("temp_mail_io", &mbx.address, "", &mut mbx.secret.clone())
            .await
            .unwrap();
        assert!(deleted);
        assert!(note.contains("deleted upstream"));
    }

    #[tokio::test]
    async fn test_tempmail_plus_public_inbox_gate_and_listing_parse() {
        let dir = tempfile::tempdir().unwrap();
        let vault = CredentialVault::new(dir.path()).unwrap();
        let base = spawn_routed_stub(vec![
            // More specific route first: first-match-wins prefix router
            (
                "GET",
                "/api/mails/9901",
                serde_json::json!({
                    "mail_id": "9901",
                    "body": "Plus plain-text body 631904",
                    "html": "<p>Plus html body 631904</p>"
                }),
            ),
            (
                "GET",
                "/api/mails/",
                serde_json::json!({
                    "result": true,
                    "count": 1,
                    "first_id": 0,
                    "mail_list": [
                        {
                            "mail_id": "9901",
                            "from": "Ops Team <ops@vendor.io>",
                            "to": "nexusprobe14@mailto.plus",
                            "subject": "Plus listing probe 631904",
                            "time": "2026-12-09T10:00:00Z"
                        }
                    ]
                }),
            ),
        ])
        .await;

        let registry = ProviderRegistry::with_endpoints(
            reqwest::Client::new(),
            vault,
            ProviderEndpoints {
                tempmail_plus_api: base.clone(),
                ..ProviderEndpoints::default()
            },
        );

        let _ = registry.refresh_catalog(true).await;

        // Public-inbox opt-in gate must refuse silent public provisioning when a
        // public domain is picked implicitly (provider not selected explicitly)
        let gate = registry
            .create_disposable_mailbox(None, Some("mailto.plus"), None, false)
            .await;
        assert!(gate.is_err(), "tempmail_plus must require public opt-in");
        assert!(gate.unwrap_err().to_string().contains("public"));

        let (mbx, _, _) = registry
            .create_disposable_mailbox(Some("tempmail_plus"), None, None, true)
            .await
            .unwrap();
        assert_eq!(mbx.domain, "mailto.plus");
        assert!(mbx.capabilities.is_public_inbox);

        let (listings, full, _) = registry
            .sync_existing_mailbox(
                "tempmail_plus",
                &mbx.address,
                &mbx.local_part,
                &mbx.remote_account_id,
                &mut mbx.secret.clone(),
                &HashSet::new(),
            )
            .await
            .unwrap();
        assert_eq!(listings.len(), 1);
        assert_eq!(listings[0].remote_id, "9901");
        assert_eq!(listings[0].from_address, "ops@vendor.io");
        assert_eq!(full.len(), 1);
        assert!(full[0].text_body.contains("631904"));
        assert!(full[0].html_body.contains("631904"));

        // Statelessness: remote mailbox deletion stays truthfully unsupported
        let (deleted, note) = registry
            .delete_remote_mailbox("tempmail_plus", &mbx.address, "", &mut mbx.secret.clone())
            .await
            .unwrap();
        assert!(!deleted);
        assert!(note.contains("stateless"));
    }

    #[tokio::test]
    async fn test_keepalive_official_extension_and_radar_groups() {
        // 1. Documented retention ranks & radar groups (pure logic)
        assert!(providers::ProviderRegistry::documented_retention_rank("dropmail") > providers::ProviderRegistry::documented_retention_rank("mail_tm"));
        assert!(providers::ProviderRegistry::documented_retention_rank("mail_tm") > providers::ProviderRegistry::documented_retention_rank("temp_mail_io"));
        assert_eq!(providers::ProviderRegistry::documented_retention_rank("private_imap"), 6);

        let dir = tempfile::tempdir().unwrap();
        let vault = CredentialVault::new(dir.path()).unwrap();
        let registry = ProviderRegistry::with_endpoints(
            reqwest::Client::new(),
            vault,
            ProviderEndpoints::default(),
        );
        // Unknown provider (no domains cached) must sit in the neutral middle group
        assert_eq!(registry.radar_deliverability_group("mail_tm"), 1);
        assert!(!registry.provider_has_clean_domain("mail_tm"));

        // 2. DropMail official keep-alive: session access extends server-side state
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let created_counter = Arc::new(Mutex::new(0u32));
        let created_clone = created_counter.clone();
        tokio::spawn(async move {
            loop {
                let Ok((mut sock, _)) = listener.accept().await else {
                    break;
                };
                let created_clone = created_clone.clone();
                tokio::spawn(async move {
                    let mut buf = vec![0u8; 65_536];
                    let n = sock.read(&mut buf).await.unwrap_or(0);
                    let req = String::from_utf8_lossy(&buf[..n]).to_string();
                    let is_token = req.contains("/api/token/generate");
                    let body_start = req
                        .find("\r\n\r\n")
                        .map(|i| i + 4)
                        .unwrap_or(req.len());
                    let body = &req[body_start..];
                    let parsed: Value = serde_json::from_str(body).unwrap_or(Value::Null);
                    let q = parsed
                        .get("query")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string();

                    let resp_json = if is_token {
                        json!({ "token": "af_keepalive_test_token" })
                    } else if q.contains("domains") {
                        json!({
                            "data": { "domains": [
                                { "id": "dom_1", "name": "10mail.org", "availableVia": ["API"], "expiresAt": null },
                                { "id": "dom_2", "name": "dropmail.me", "availableVia": ["API"], "expiresAt": null },
                                { "id": "dom_3", "name": "pickmail.org", "availableVia": ["API"], "expiresAt": "2027-03-10T00:00:00Z" }
                            ]}
                        })
                    } else if q.contains("introduceSession") {
                        *created_clone.lock().unwrap() += 1;
                        json!({
                            "data": {
                                "introduceSession": {
                                    "id": "sess_keepalive_1",
                                    "expiresAt": "2026-12-10T13:20:00Z",
                                    "restoreKey": "rk_keepalive_1",
                                    "addresses": [{ "id": "addr_1", "address": "nxkeepalive7@10mail.org", "restoreKey": "rk_keepalive_1" }]
                                }
                            }
                        })
                    } else if q.contains("session(") {
                        json!({
                            "data": {
                                "session": {
                                    "id": "sess_keepalive_1",
                                    "mails": []
                                }
                            }
                        })
                    } else {
                        json!({ "data": { "deleteAddress": true } })
                    };
                    let payload_bytes = serde_json::to_vec(&resp_json).unwrap();
                    let header = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        payload_bytes.len()
                    );
                    let _ = sock.write_all(header.as_bytes()).await;
                    let _ = sock.write_all(&payload_bytes).await;
                    let _ = sock.shutdown().await;
                });
            }
        });

        let tmp_dir =
            std::env::temp_dir().join(format!("nexus_tempmail_test_{}", Uuid::new_v4()));
        std::fs::create_dir_all(&tmp_dir).unwrap();
        let db = Database::open(&tmp_dir.join("nexus.db")).unwrap();
        let endpoints = ProviderEndpoints {
            dropmail_base: format!("http://{}", addr),
            ..ProviderEndpoints::default()
        };
        let engine = TempMailEngine::with_custom_config(
            db.clone(),
            StructuredLogger::new(),
            &tmp_dir,
            endpoints,
            None,
        )
        .unwrap();

        let created = engine
            .create_mailbox(CreateMailboxRequest {
                provider_id: Some("dropmail".to_string()),
                domain: None,
                custom_username: None,
                allow_public_inbox: false,
            })
            .await
            .unwrap();

        let keep = engine
            .keepalive_mailbox(&created.mailbox.id)
            .await
            .unwrap();
        assert_eq!(keep["provider"], "dropmail");
        assert_eq!(keep["session_accessed"], true);
        assert_eq!(keep["extends_server_state"], true);
        assert_eq!(keep["ok"], true);
        let note = keep["note"].as_str().unwrap();
        assert!(
            note.contains("Official DropMail mechanism"),
            "note must disclose the official mechanism: {note}"
        );
        // Mailbox must still exist and be active after keep-alive (never replaced!)
        let after = engine.get_mailbox_by_id(&created.mailbox.id).unwrap();
        assert_eq!(after.address, created.mailbox.address);
        assert_eq!(after.status, "active");

        // 3. Honest no-op for providers without documented extension mechanisms
        engine
            .db
            .with_conn(|conn| {
                conn.execute(
                    "INSERT INTO tempmail_mailboxes (id, address, local_part, domain, provider_id, provider_name, remote_account_id, retention_label, expires_at, status, status_reason, is_active, is_private_domain, message_count, unread_count, created_at, last_activity_at) VALUES ('mbx-guerr-1', 'ka1@sharklasers.com', 'ka1', 'sharklasers.com', 'guerrilla', 'Guerrilla Mail', 'ka1', '60-minute message retention', NULL, 'active', NULL, 0, 0, 0, 0, '2026-12-10T12:00:00Z', '2026-12-10T12:00:00Z')",
                    [],
                )?;
                Ok(())
            })
            .expect("with_conn failed");
        let honest = engine.keepalive_mailbox("mbx-guerr-1").await.unwrap();
        assert_eq!(honest["extends_server_state"], false);
        assert_eq!(honest["session_accessed"], false);
        let honest_note = honest["note"].as_str().unwrap();
        assert!(
            honest_note.contains("does not document"),
            "must never claim an invented extension"
        );

        let _ = std::fs::remove_dir_all(&tmp_dir);
    }

    #[tokio::test]
    async fn test_tempmail_lol_truthful_api_key_gate_and_v2_roundtrip() {
        let dir = tempfile::tempdir().unwrap();
        let vault = CredentialVault::new(dir.path()).unwrap();
        let base = spawn_routed_stub(vec![
            (
                "POST",
                "/v2/inbox/create",
                serde_json::json!({ "address": "loldirect@mock-lol.io", "token": "tok-lol-1" }),
            ),
            (
                "GET",
                "/v2/inbox/tok-lol-1",
                serde_json::json!([
                    {
                        "from": "Auth <auth@vendor.io>",
                        "to": "loldirect@mock-lol.io",
                        "subject": "Lol probe 774153",
                        "body": "Your code is 774153.",
                        "html": "<p>Your code is 774153.</p>",
                        "date": 1765300800000i64
                    }
                ]),
            ),
        ])
        .await;

        let registry = ProviderRegistry::with_endpoints(
            reqwest::Client::new(),
            vault,
            ProviderEndpoints {
                tempmail_lol_api: base.clone(),
                ..ProviderEndpoints::default()
            },
        );

        // Without a stored key: truthful validation error (never a fake success)
        let gated = registry
            .create_disposable_mailbox(Some("tempmail_lol"), None, None, false)
            .await;
        assert!(gated.is_err());
        assert!(gated
            .unwrap_err()
            .to_string()
            .contains("API key"));

        // Store the free-account key in the sealed keyring and retry
        registry
            .keyring
            .put_secret("provider_api_key:tempmail_lol", "tempmail.20260101.nexusprobekey")
            .unwrap();
        let (mbx, _, _) = registry
            .create_disposable_mailbox(Some("tempmail_lol"), None, None, false)
            .await
            .unwrap();
        assert_eq!(mbx.address, "loldirect@mock-lol.io");
        assert_eq!(mbx.secret.auth_token, "tok-lol-1");
        assert!(mbx.expires_at.is_some());

        let (listings, full, _) = registry
            .sync_existing_mailbox(
                "tempmail_lol",
                &mbx.address,
                &mbx.local_part,
                &mbx.remote_account_id,
                &mut mbx.secret.clone(),
                &HashSet::new(),
            )
            .await
            .unwrap();
        assert_eq!(listings.len(), 1);
        assert_eq!(listings[0].from_address, "auth@vendor.io");
        assert_eq!(full.len(), 1);
        assert!(full[0].text_body.contains("774153"));

        registry
            .keyring
            .delete_secret("provider_api_key:tempmail_lol")
            .unwrap();
    }
}
