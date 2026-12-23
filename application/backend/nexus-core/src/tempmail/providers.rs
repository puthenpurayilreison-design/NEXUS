//! Multi-Provider Temporary Email Abstraction, Circuit Breakers, Rate Limiters,
//! and Verified 2026 Provider Adapters (`Mail.tm`, `DropMail.me`, `Guerrilla Mail`,
//! `Mail.gw`, and Opt-In `Maildrop.cc`).

use crate::error::{NexusError, NexusResult};
use crate::tempmail::blocklist;
use crate::tempmail::keyring::{CredentialVault, MailboxSecret};
use crate::tempmail::mime::{
    ParsedAttachment, decode_rfc2047, parse_single_mailbox, sanitize_attachment_filename,
};
use crate::tempmail::models::{DomainOption, ProviderCapabilities, ProviderHealthSnapshot};
use base64::Engine;
use chrono::{DateTime, Duration as ChronoDuration, Utc};
use futures_util::StreamExt;
use rand::RngExt;
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use url::Url;

const MAX_ATTACHMENT_DOWNLOAD_BYTES: usize = 25 * 1024 * 1024; // 25 MiB safety cap

#[derive(Debug, Clone)]
pub struct ProvisionedMailbox {
    pub address: String,
    pub local_part: String,
    pub domain: String,
    pub provider_id: String,
    pub provider_name: String,
    pub remote_account_id: String,
    pub retention_label: String,
    pub expires_at: Option<String>,
    pub capabilities: ProviderCapabilities,
    pub secret: MailboxSecret,
}

#[derive(Debug, Clone)]
pub struct RemoteMessageListing {
    pub remote_id: String,
    pub from_name: String,
    pub from_address: String,
    pub to_address: String,
    pub subject: String,
    pub intro: String,
    pub received_at: String,
    pub size_bytes: u64,
    pub is_seen: bool,
}

#[derive(Debug, Clone)]
pub struct RemoteFullMessage {
    pub remote_id: String,
    pub from_name: String,
    pub from_address: String,
    pub to_address: String,
    pub subject: String,
    pub received_at: String,
    pub size_bytes: u64,
    pub raw_headers: String,
    pub text_body: String,
    pub html_body: String,
    pub remote_attachments: Vec<RemoteAttachmentDescriptor>,
    pub inline_attachments: Vec<ParsedAttachment>,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct RemoteAttachmentDescriptor {
    pub id: String,
    pub filename: String,
    pub mime_type: String,
    pub size_bytes: u64,
    pub download_url: Option<String>,
    pub inline_base64: Option<String>,
    pub is_dangerous_executable: bool,
}

pub fn generate_csprng_username(len: usize) -> String {
    const FIRST: &[u8] = b"abcdefghjkmnpqrstuvwxyz";
    const REST: &[u8] = b"abcdefghjkmnpqrstuvwxyz23456789";
    let mut rng = crate::os_rng();
    let target_len = len.clamp(8, 24);
    let mut out = String::with_capacity(target_len);
    out.push(FIRST[rng.random_range(0..FIRST.len())] as char);
    for _ in 1..target_len {
        out.push(REST[rng.random_range(0..REST.len())] as char);
    }
    out
}

pub fn generate_csprng_password() -> String {
    const CHARSET: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*";
    let mut rng = crate::os_rng();
    (0..24)
        .map(|_| CHARSET[rng.random_range(0..CHARSET.len())] as char)
        .collect()
}

pub fn validate_custom_username(raw: &str) -> NexusResult<String> {
    let clean = raw.trim().to_ascii_lowercase();
    if clean.len() < 3 || clean.len() > 40 {
        return Err(NexusError::Validation(
            "Custom username must be between 3 and 40 characters.".into(),
        ));
    }
    if clean.starts_with(['.', '-', '_'])
        || clean.ends_with(['.', '-', '_'])
        || clean.contains("..")
    {
        return Err(NexusError::Validation(
            "Custom username cannot start/end with punctuation or contain '..'.".into(),
        ));
    }
    if !clean
        .chars()
        .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, '.' | '-' | '_'))
    {
        return Err(NexusError::Validation(
            "Custom username may only contain a-z, 0-9, '.', '-', and '_'.".into(),
        ));
    }
    Ok(clean)
}

#[derive(Debug, Clone)]
struct CircuitTracker {
    consecutive_failures: u32,
    open_until: Option<Instant>,
    last_latency_ms: Option<u64>,
    last_error: Option<String>,
    last_request_at: Option<Instant>,
    min_interval: Duration,
    cached_domains: Vec<DomainOption>,
    domains_fetched_at: Option<Instant>,
}

impl CircuitTracker {
    fn new(min_interval_ms: u64) -> Self {
        Self {
            consecutive_failures: 0,
            open_until: None,
            last_latency_ms: None,
            last_error: None,
            last_request_at: None,
            min_interval: Duration::from_millis(min_interval_ms),
            cached_domains: Vec::new(),
            domains_fetched_at: None,
        }
    }

    fn circuit_state_label(&self) -> (&'static str, u64) {
        if let Some(until) = self.open_until {
            let now = Instant::now();
            if until > now {
                return ("open", (until - now).as_secs());
            }
            return ("half_open", 0);
        }
        ("closed", 0)
    }

    fn is_available_for_auto(&self) -> bool {
        let (state, _) = self.circuit_state_label();
        state != "open"
    }

    fn record_success(&mut self, latency_ms: u64) {
        self.consecutive_failures = 0;
        self.open_until = None;
        self.last_latency_ms = Some(latency_ms);
        self.last_error = None;
    }

    fn record_failure(&mut self, err_msg: String, retry_after_secs: Option<u64>) {
        self.consecutive_failures = self.consecutive_failures.saturating_add(1);
        self.last_error = Some(err_msg);
        if let Some(ra) = retry_after_secs {
            self.open_until = Some(Instant::now() + Duration::from_secs(ra.clamp(5, 300)));
        } else if self.consecutive_failures >= 2 {
            let backoff = match self.consecutive_failures {
                2 => 30,
                3 => 75,
                _ => 180,
            };
            self.open_until = Some(Instant::now() + Duration::from_secs(backoff));
        }
    }
}

/// r17 correction C — evidence-driven provider health for auto-selection.
/// Priority criteria (product directive): 1. current mailbox-creation success,
/// 2. actual inbox accessibility, 3. recent successful message retrieval,
/// 4. freshness of the provider data, 5. recent positive delivery observations.
/// Evidence decays over time: a provider is never preferred merely because it
/// previously worked (staleness guard).
#[derive(Debug, Clone, Default)]
pub struct ProviderEvidence {
    pub last_create_ok: Option<DateTime<Utc>>,
    pub last_create_fail: Option<DateTime<Utc>>,
    pub last_sync_ok: Option<DateTime<Utc>>,
    pub last_sync_fail: Option<DateTime<Utc>>,
    pub last_retrieval_ok: Option<DateTime<Utc>>,
    pub last_delivery_observed: Option<DateTime<Utc>>,
}

impl ProviderEvidence {
    const FRESH_MINS: i64 = 30;
    const RECENT_HOURS: i64 = 6;
    const STALE_HOURS: i64 = 24;

    fn age_mins(t: Option<DateTime<Utc>>, now: DateTime<Utc>) -> Option<i64> {
        t.map(|t| (now - t).num_minutes().max(0))
    }

    /// Additive health score from the five directive criteria, with decay
    /// windows (fresh ≤30 min, recent ≤6 h, stale ≤24 h) and a penalty for
    /// very recent failures. Only live evidence is honoured.
    fn health_score(&self, now: DateTime<Utc>) -> i32 {
        let mut score = 0i32;
        match Self::age_mins(self.last_create_ok, now) {
            Some(m) if m <= Self::FRESH_MINS => score += 3,
            Some(m) if m <= Self::RECENT_HOURS * 60 => score += 2,
            Some(m) if m <= Self::STALE_HOURS * 60 => score += 1,
            _ => {}
        }
        match Self::age_mins(self.last_sync_ok, now) {
            Some(m) if m <= Self::FRESH_MINS => score += 3,
            Some(m) if m <= Self::RECENT_HOURS * 60 => score += 2,
            Some(m) if m <= Self::STALE_HOURS * 60 => score += 1,
            _ => {}
        }
        match Self::age_mins(self.last_retrieval_ok, now) {
            Some(m) if m <= Self::FRESH_MINS => score += 2,
            Some(m) if m <= Self::RECENT_HOURS * 60 => score += 1,
            _ => {}
        }
        match Self::age_mins(self.last_delivery_observed, now) {
            Some(m) if m <= Self::RECENT_HOURS * 60 => score += 1,
            _ => {}
        }
        if matches!(Self::age_mins(self.last_create_fail, now), Some(m) if m <= Self::FRESH_MINS) {
            score -= 2;
        }
        if matches!(Self::age_mins(self.last_sync_fail, now), Some(m) if m <= Self::FRESH_MINS) {
            score -= 2;
        }
        score
    }
}

#[derive(Clone)]
pub struct ProviderEndpoints {
    pub mail_tm_api: String,
    pub mail_tm_mercure: String,
    pub mail_gw_api: String,
    pub mail_gw_mercure: String,
    pub dropmail_base: String,
    pub guerrilla_ajax: String,
    pub maildrop_graphql: String,
    pub temp_mail_io_api: String,
    pub tempmail_plus_api: String,
    pub tempmail_lol_api: String,
}

impl Default for ProviderEndpoints {
    fn default() -> Self {
        Self {
            mail_tm_api: "https://api.mail.tm".into(),
            mail_tm_mercure: "https://mercure.mail.tm/.well-known/mercure".into(),
            mail_gw_api: "https://api.mail.gw".into(),
            mail_gw_mercure: "https://mercure.mail.gw/.well-known/mercure".into(),
            dropmail_base: "https://dropmail.me".into(),
            guerrilla_ajax: "https://api.guerrillamail.com/ajax.php".into(),
            maildrop_graphql: "https://api.maildrop.cc/graphql".into(),
            temp_mail_io_api: "https://api.internal.temp-mail.io".into(),
            tempmail_plus_api: "https://tempmail.plus".into(),
            tempmail_lol_api: "https://api.tempmail.lol".into(),
        }
    }
}

#[derive(Clone)]
pub struct ProviderRegistry {
    http: reqwest::Client,
    pub(crate) keyring: CredentialVault,
    pub endpoints: ProviderEndpoints,
    circuits: Arc<Mutex<HashMap<String, CircuitTracker>>>,
    dropmail_token_cache: Arc<Mutex<Option<(String, Instant)>>>,
    evidence: Arc<Mutex<HashMap<String, ProviderEvidence>>>,
}

impl ProviderRegistry {
    pub fn new(http: reqwest::Client, keyring: CredentialVault) -> Self {
        Self::with_endpoints(http, keyring, ProviderEndpoints::default())
    }

    pub fn with_endpoints(
        http: reqwest::Client,
        keyring: CredentialVault,
        endpoints: ProviderEndpoints,
    ) -> Self {
        let mut map = HashMap::new();
        map.insert("mail_tm".into(), CircuitTracker::new(175));
        map.insert("dropmail".into(), CircuitTracker::new(240));
        map.insert("guerrilla".into(), CircuitTracker::new(320));
        map.insert("mail_gw".into(), CircuitTracker::new(180));
        map.insert("maildrop".into(), CircuitTracker::new(240));
        map.insert("temp_mail_io".into(), CircuitTracker::new(220));
        map.insert("tempmail_plus".into(), CircuitTracker::new(240));
        map.insert("tempmail_lol".into(), CircuitTracker::new(420));
        Self {
            http,
            keyring,
            endpoints,
            circuits: Arc::new(Mutex::new(map)),
            dropmail_token_cache: Arc::new(Mutex::new(None)),
            evidence: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    fn with_evidence(&self, pid: &str, f: impl FnOnce(&mut ProviderEvidence)) {
        let mut map = self.evidence.lock().unwrap_or_else(|p| p.into_inner());
        f(map.entry(pid.to_string()).or_default());
    }

    /// Merge DB-derived history into the live evidence map. Never downgrades a
    /// fresher in-session signal (per-field: only newer timestamps win).
    pub fn seed_provider_evidence(&self, seed: HashMap<String, ProviderEvidence>) {
        let mut map = self.evidence.lock().unwrap_or_else(|p| p.into_inner());
        for (pid, ev) in seed {
            let slot = map.entry(pid).or_default();
            fn newer(slot: &mut Option<DateTime<Utc>>, t: Option<DateTime<Utc>>) {
                if let Some(t) = t {
                    if slot.map(|cur| t > cur).unwrap_or(true) {
                        *slot = Some(t);
                    }
                }
            }
            newer(&mut slot.last_create_ok, ev.last_create_ok);
            newer(&mut slot.last_create_fail, ev.last_create_fail);
            newer(&mut slot.last_sync_ok, ev.last_sync_ok);
            newer(&mut slot.last_sync_fail, ev.last_sync_fail);
            newer(&mut slot.last_retrieval_ok, ev.last_retrieval_ok);
            newer(&mut slot.last_delivery_observed, ev.last_delivery_observed);
        }
    }

    /// Auto-selection tier (lower sorts first): 0 = healthy right now
    /// (fresh creation + inbox access evidence), 1 = partial fresh evidence,
    /// 2 = weak/recent evidence, 3 = unproven or stale (>24 h decay).
    /// r17 correction C.
    pub fn evidence_tier(&self, pid: &str) -> u8 {
        let now = Utc::now();
        let map = self.evidence.lock().unwrap_or_else(|p| p.into_inner());
        match map.get(pid) {
            Some(ev) => match ev.health_score(now) {
                s if s >= 6 => 0,
                s if s >= 3 => 1,
                s if s >= 1 => 2,
                _ => 3,
            },
            None => 3,
        }
    }

    pub fn capabilities_for(provider_id: &str) -> ProviderCapabilities {
        match provider_id {
            "mail_tm" => ProviderCapabilities {
                supports_custom_username: true,
                supports_domain_selection: true,
                supports_attachments: true,
                supports_remote_delete_message: true,
                supports_remote_delete_mailbox: true,
                supports_realtime_push: true,
                supports_session_recovery: true,
                is_public_inbox: false,
                retention_summary: "7-day message retention • Private JWT inbox".into(),
                attribution_label: Some("Powered by Mail.tm".into()),
                attribution_url: Some("https://mail.tm".into()),
                retention_details: "Official FAQ: the mailbox stays valid until you delete it yourself (nothing to extend); incoming messages are stored for 7 days only.".into(),
                retention_source_url: Some("https://mail.tm/en/faq".into()),
                supports_official_extension: false,
                extension_note: Some("No extension needed: the mailbox is long-lived by design; messages rotate on a 7-day window.".into()),
            },
            "dropmail" => ProviderCapabilities {
                supports_custom_username: false,
                supports_domain_selection: true,
                supports_attachments: true,
                supports_remote_delete_message: false,
                supports_remote_delete_mailbox: true,
                supports_realtime_push: false,
                supports_session_recovery: true,
                is_public_inbox: false,
                retention_summary: "Session inbox • lifetime extends on every access • address recoverable via restoreKey".into(),
                attribution_label: Some("DropMail.me API".into()),
                attribution_url: Some("https://dropmail.me".into()),
                retention_details: "Official API docs: the session lives 10 minutes by default and expiresAt is bumped on EVERY access ('can stay alive forever — as long as it is periodically checked'). Mails die with the session; the ADDRESS is restorable via restoreKey. Rotating domains (e.g. pickmail.org) stop permanently at Domain.expiresAt; permanent domains (10mail.org, dropmail.me, …) never expire.".into(),
                retention_source_url: Some("https://dropmail.me/api/".into()),
                supports_official_extension: true,
                extension_note: Some("NEXUS keep-alive syncs the session every 5 minutes while the app runs — the officially documented way to keep the session and its mails alive indefinitely.".into()),
            },
            "guerrilla" => ProviderCapabilities {
                supports_custom_username: true,
                supports_domain_selection: false,
                supports_attachments: false,
                supports_remote_delete_message: true,
                supports_remote_delete_mailbox: true,
                supports_realtime_push: false,
                supports_session_recovery: true,
                is_public_inbox: false,
                retention_summary: "60-minute message retention • Reclaimable session address".into(),
                attribution_label: Some("Guerrilla Mail API".into()),
                attribution_url: Some("https://www.guerrillamail.com".into()),
                retention_details: "Official site: received messages are deleted after about 60 minutes; the sid_token session is short-lived and the address can be re-claimed via set_email_user / forget_me.".into(),
                retention_source_url: Some("https://www.guerrillamail.com/".into()),
                supports_official_extension: false,
                extension_note: None,
            },
            "mail_gw" => ProviderCapabilities {
                supports_custom_username: true,
                supports_domain_selection: true,
                supports_attachments: true,
                supports_remote_delete_message: true,
                supports_remote_delete_mailbox: true,
                supports_realtime_push: true,
                supports_session_recovery: true,
                is_public_inbox: false,
                retention_summary: "Private JWT inbox • API-compatible with Mail.tm".into(),
                attribution_label: Some("Mail.gw API".into()),
                attribution_url: Some("https://mail.gw".into()),
                retention_details: "Mail.gw is an API-compatible deployment of the Mail.tm platform: the mailbox is long-lived until deleted, with messages kept on a rolling window (per Mail.tm docs, ~7 days).".into(),
                retention_source_url: Some("https://mail.gw/".into()),
                supports_official_extension: false,
                extension_note: Some("No extension needed: the mailbox is long-lived by design; messages rotate on the retention window.".into()),
            },
            "maildrop" => ProviderCapabilities {
                supports_custom_username: true,
                supports_domain_selection: false,
                supports_attachments: false,
                supports_remote_delete_message: true,
                supports_remote_delete_mailbox: false,
                supports_realtime_push: false,
                supports_session_recovery: true,
                is_public_inbox: true,
                retention_summary: "24h idle expiry (max 10 msgs) • Public tokenless inbox • Attachments stripped".into(),
                attribution_label: Some("Maildrop.cc".into()),
                attribution_url: Some("https://maildrop.cc".into()),
                retention_details: "Official docs: mailboxes expire after 24 hours of inactivity with a maximum of 10 stored messages; the inbox is public and tokenless, and upstream strips attachments.".into(),
                retention_source_url: Some("https://maildrop.cc/documentation".into()),
                supports_official_extension: false,
                extension_note: None,
            },
            "temp_mail_io" => ProviderCapabilities {
                supports_custom_username: false,
                supports_domain_selection: true,
                supports_attachments: true,
                supports_remote_delete_message: false,
                supports_remote_delete_mailbox: true,
                supports_realtime_push: false,
                supports_session_recovery: true,
                is_public_inbox: false,
                retention_summary: "Rotating fresh-domain pool • inbox token sealed in OS keyring".into(),
                attribution_label: Some("Powered by Temp-Mail.io".into()),
                attribution_url: Some("https://temp-mail.io".into()),
                retention_details: "The provider does not publish a documented message-retention window; addresses live in a freshly rotating domain pool and access requires the sealed inbox token. Forwarding (optional upstream feature) can be scheduled up to 90 days, implying long-lived addresses.".into(),
                retention_source_url: Some("https://temp-mail.io/en/faq".into()),
                supports_official_extension: false,
                extension_note: None,
            },
            "tempmail_plus" => ProviderCapabilities {
                supports_custom_username: true,
                supports_domain_selection: true,
                supports_attachments: true,
                supports_remote_delete_message: false,
                supports_remote_delete_mailbox: false,
                supports_realtime_push: false,
                supports_session_recovery: true,
                is_public_inbox: true,
                retention_summary: "Stateless public inbox • anyone who knows the address can read it • unlimited alias lifespan".into(),
                attribution_label: Some("TempMail.plus".into()),
                attribution_url: Some("https://tempmail.plus".into()),
                retention_details: "The service is stateless: any address on its domains can be read at any time by anyone who knows it, with no account or token. The provider does not publish a documented message-retention window.".into(),
                retention_source_url: Some("https://tempmail.plus/en/".into()),
                supports_official_extension: false,
                extension_note: None,
            },
            "tempmail_lol" => ProviderCapabilities {
                supports_custom_username: true,
                supports_domain_selection: false,
                supports_attachments: false,
                supports_remote_delete_message: false,
                supports_remote_delete_mailbox: false,
                supports_realtime_push: false,
                supports_session_recovery: true,
                is_public_inbox: false,
                retention_summary: "1-hour inbox lifespan (free tier, 30-min idle expiry) • requires a free-account API key".into(),
                attribution_label: Some("TempMail.lol API (free account key)".into()),
                attribution_url: Some("https://tempmail.lol".into()),
                retention_details: "Official pricing docs: free-tier inboxes expire after one hour with a 30-minute idle expiry; Plus/Ultra subscriptions extend this to 10/30 hours.".into(),
                retention_source_url: Some("https://tempmail.lol/en/pricing".into()),
                supports_official_extension: false,
                extension_note: Some("Official extension path is the paid Plus/Ultra subscription; NEXUS does not auto-subscribe on your behalf.".into()),
            },
            _ => ProviderCapabilities {
                supports_custom_username: false,
                supports_domain_selection: false,
                supports_attachments: false,
                supports_remote_delete_message: false,
                supports_remote_delete_mailbox: false,
                supports_realtime_push: false,
                supports_session_recovery: false,
                is_public_inbox: false,
                retention_summary: "Standard temporary inbox".into(),
                attribution_label: None,
                attribution_url: None,
                retention_details: String::new(),
                retention_source_url: None,
                supports_official_extension: false,
                extension_note: None,
            },
        }
    }

    pub fn display_name_for(provider_id: &str) -> &'static str {
        match provider_id {
            "mail_tm" => "Mail.tm",
            "dropmail" => "DropMail",
            "guerrilla" => "Guerrilla Mail",
            "mail_gw" => "Mail.gw",
            "maildrop" => "Maildrop (Public)",
            "temp_mail_io" => "Temp-Mail.io (Fresh Pool)",
            "tempmail_plus" => "TempMail.plus (Public)",
            "tempmail_lol" => "TempMail.lol (API Key)",
            _ => "Unknown Provider",
        }
    }

    pub fn tier_for(provider_id: &str) -> &'static str {
        match provider_id {
            "mail_tm" => "primary",
            "temp_mail_io" => "fresh_pool_1",
            "dropmail" => "fallback_1",
            "guerrilla" => "fallback_2",
            "mail_gw" => "fallback_3",
            "maildrop" => "opt_in_public",
            "tempmail_plus" => "opt_in_public_2",
            "tempmail_lol" => "api_key_optional",
            _ => "secondary",
        }
    }

    /// Documented-longevity rank used as the secondary Auto-mode ordering criterion
    /// (within the same Blocklist-Radar group). Higher = longer/more durable
    /// documented lifetime. Sourced from each provider's own documentation.
    pub fn documented_retention_rank(provider_id: &str) -> u8 {
        match provider_id {
            // Official API: "session's expiresAt is bumped each time the session is
            // accessed … can stay alive forever — as long as it is periodically
            // checked"; the address is restorable via restoreKey; permanent domains
            // exist alongside rotating ones.
            "dropmail" => 5,
            // Official FAQ: mailbox valid until deleted by the user (messages rotate
            // on a 7-day window).
            "mail_tm" | "mail_gw" => 4,
            // Fresh rotating pool with documented long-lived addresses; message
            // retention not officially documented.
            "temp_mail_io" => 3,
            // Stateless public alias with unlimited lifespan but public readability.
            "tempmail_plus" => 2,
            // Short-lived message retention.
            "guerrilla" | "maildrop" => 1,
            _ => 0,
        }
    }

    /// r18: evidence-driven auto domain selection for the Best Choice path.
    /// Ranks a provider's discovered domains by REAL local metadata only:
    /// 1. Blocklist Radar-clean first (deliverability evidence, advisory),
    /// 2. permanent domains (no documented expiry) before rotating ones,
    /// 3. longer documented expiry before shorter.
    /// Never invents anything: works exclusively on what the provider returned.
    fn best_evidence_domain<'a>(&self, domains: &'a [DomainOption]) -> Option<&'a DomainOption> {
        domains.iter().min_by_key(|d| {
            // Later expiry must rank BETTER: invert the timestamp so that
            // min_by_key prefers the longest-lived domain. Permanent
            // (no documented expiry) always ranks best with 0.
            let expiry_rank = match &d.expires_at {
                None => 0u64,
                Some(ts) => u64::MAX.saturating_sub(
                    chrono::DateTime::parse_from_rfc3339(ts)
                        .map(|dt| dt.timestamp().max(0) as u64)
                        .unwrap_or(0),
                ),
            };
            (d.radar_listed as u8, expiry_rank)
        })
    }

    async fn pace_provider(&self, provider_id: &str) {
        let wait_dur = {
            let mut guard = self.circuits.lock().unwrap_or_else(|p| p.into_inner());
            let entry = guard
                .entry(provider_id.to_string())
                .or_insert_with(|| CircuitTracker::new(200));
            let now = Instant::now();
            let wait = if let Some(last) = entry.last_request_at {
                let elapsed = now.saturating_duration_since(last);
                if elapsed < entry.min_interval {
                    entry.min_interval - elapsed
                } else {
                    Duration::ZERO
                }
            } else {
                Duration::ZERO
            };
            entry.last_request_at = Some(now + wait);
            wait
        };
        if !wait_dur.is_zero() {
            tokio::time::sleep(wait_dur).await;
        }
    }

    fn record_ok(&self, provider_id: &str, latency_ms: u64) {
        if let Ok(mut guard) = self.circuits.lock() {
            if let Some(t) = guard.get_mut(provider_id) {
                t.record_success(latency_ms);
            }
        }
    }

    fn record_err(&self, provider_id: &str, err: &str, retry_after: Option<u64>) {
        if let Ok(mut guard) = self.circuits.lock() {
            if let Some(t) = guard.get_mut(provider_id) {
                t.record_failure(err.to_string(), retry_after);
            }
        }
    }

    pub fn snapshots(&self) -> Vec<ProviderHealthSnapshot> {
        let order = [
            "mail_tm",
            "temp_mail_io",
            "dropmail",
            "guerrilla",
            "mail_gw",
            "maildrop",
            "tempmail_plus",
            "tempmail_lol",
        ];
        let guard = self.circuits.lock().unwrap_or_else(|p| p.into_inner());
        let mut out = Vec::with_capacity(order.len());
        for pid in order {
            if let Some(t) = guard.get(pid) {
                let (cstate, cooldown) = t.circuit_state_label();
                let radar_flags: Vec<bool> =
                    t.cached_domains.iter().map(|d| d.radar_listed).collect();
                let clean = radar_flags.iter().filter(|f| !**f).count();
                let listed = radar_flags.len() - clean;
                out.push(ProviderHealthSnapshot {
                    provider_id: pid.to_string(),
                    display_name: Self::display_name_for(pid).to_string(),
                    tier: Self::tier_for(pid).to_string(),
                    circuit_state: cstate.to_string(),
                    healthy: cstate == "closed" && t.last_error.is_none(),
                    latency_ms: t.last_latency_ms,
                    consecutive_failures: t.consecutive_failures,
                    cooldown_remaining_secs: cooldown,
                    last_error: t.last_error.clone(),
                    domains: t.cached_domains.clone(),
                    capabilities: Self::capabilities_for(pid),
                    radar_status: blocklist::aggregate_radar_status(&radar_flags).to_string(),
                    radar_clean_domains: clean,
                    radar_listed_domains: listed,
                });
            }
        }
        out
    }

    /// Refreshes domain catalogs & health metrics concurrently across providers.
    pub async fn refresh_catalog(&self, force: bool) -> Vec<DomainOption> {
        let providers = [
            "mail_tm",
            "temp_mail_io",
            "dropmail",
            "guerrilla",
            "mail_gw",
            "maildrop",
            "tempmail_plus",
            "tempmail_lol",
        ];
        let mut futs = Vec::new();
        for pid in providers {
            let need_fetch = {
                let guard = self.circuits.lock().unwrap_or_else(|p| p.into_inner());
                if let Some(t) = guard.get(pid) {
                    if force {
                        true
                    } else if !t.is_available_for_auto() {
                        // Respect open circuit breaker cooldown during background/non-forced refreshes
                        false
                    } else {
                        let is_fresh = t
                            .domains_fetched_at
                            .map(|ts| ts.elapsed() < Duration::from_secs(300))
                            .unwrap_or(false)
                            && !t.cached_domains.is_empty();
                        !is_fresh
                    }
                } else {
                    true
                }
            };
            if need_fetch {
                let reg = self.clone();
                let pid_owned = pid.to_string();
                futs.push(tokio::spawn(async move {
                    let _ = reg.discover_provider_domains(&pid_owned).await;
                }));
            }
        }
        for f in futs {
            let _ = f.await;
        }
        self.all_cached_domains()
    }

    pub fn all_cached_domains(&self) -> Vec<DomainOption> {
        let order = [
            "mail_tm",
            "temp_mail_io",
            "dropmail",
            "guerrilla",
            "mail_gw",
            "maildrop",
            "tempmail_plus",
            "tempmail_lol",
        ];
        let guard = self.circuits.lock().unwrap_or_else(|p| p.into_inner());
        let mut out = Vec::new();
        for pid in order {
            if let Some(t) = guard.get(pid) {
                out.extend(t.cached_domains.iter().cloned());
            }
        }
        out
    }

    pub async fn discover_provider_domains(
        &self,
        provider_id: &str,
    ) -> NexusResult<Vec<DomainOption>> {
        let started = Instant::now();
        let res = match provider_id {
            "mail_tm" => {
                self.hydra_domains("mail_tm", &self.endpoints.mail_tm_api)
                    .await
            }
            "mail_gw" => {
                self.hydra_domains("mail_gw", &self.endpoints.mail_gw_api)
                    .await
            }
            "dropmail" => self.dropmail_domains().await,
            "guerrilla" => self.guerrilla_probe_domains().await,
            "maildrop" => self.maildrop_probe_domains().await,
            "temp_mail_io" => self.tempmail_io_probe_domains().await,
            "tempmail_plus" => self.tempmail_plus_probe_domains().await,
            "tempmail_lol" => self.tempmail_lol_probe_domains().await,
            _ => Err(NexusError::Validation(format!(
                "Unknown provider '{}'",
                provider_id
            ))),
        };
        let elapsed_ms = started.elapsed().as_millis() as u64;
        match res {
            Ok(domains) => {
                self.record_ok(provider_id, elapsed_ms);
                // Annotate each domain with the Blocklist Radar advisory flag
                let mut annotated = domains.clone();
                for d in annotated.iter_mut() {
                    d.radar_listed = blocklist::is_disposable_domain(&d.domain);
                }
                if let Ok(mut guard) = self.circuits.lock() {
                    if let Some(t) = guard.get_mut(provider_id) {
                        t.cached_domains = annotated.clone();
                        t.domains_fetched_at = Some(Instant::now());
                    }
                }
                Ok(annotated)
            }
            Err(e) => {
                // Force circuit trip on TLS/handshake failure for secondary providers so Auto creation stays instant
                let retry_hint = if provider_id == "mail_gw" {
                    Some(120)
                } else {
                    None
                };
                self.record_err(provider_id, &e.said(), retry_hint);
                Err(e)
            }
        }
    }

    /// Creates a brand-new disposable mailbox with automatic provider failover when
    /// `requested_provider` is `None` or `"auto"`.
    pub async fn create_disposable_mailbox(
        &self,
        requested_provider: Option<&str>,
        requested_domain: Option<&str>,
        custom_username: Option<&str>,
        allow_public_inbox: bool,
    ) -> NexusResult<(ProvisionedMailbox, bool, Option<String>)> {
        let clean_username = match custom_username {
            Some(u) if !u.trim().is_empty() => Some(validate_custom_username(u)?),
            _ => None,
        };

        // Determine explicit provider if a specific domain was picked
        let resolved_provider_from_domain = if let Some(dom) = requested_domain {
            let d_clean = dom.trim().trim_start_matches('@').to_ascii_lowercase();
            self.all_cached_domains()
                .into_iter()
                .find(|opt| opt.domain.eq_ignore_ascii_case(&d_clean))
                .map(|opt| opt.provider_id)
        } else {
            None
        };

        let explicit_provider = requested_provider
            .map(|s| s.trim().to_ascii_lowercase())
            .filter(|s| !s.is_empty() && s != "auto")
            .or(resolved_provider_from_domain);

        if let Some(pid) = explicit_provider {
            if pid == "maildrop" && !allow_public_inbox && requested_provider != Some("maildrop") {
                return Err(NexusError::Validation(
                    "Maildrop uses public tokenless inboxes — select Maildrop explicitly to acknowledge public visibility.".into(),
                ));
            }
            if clean_username.is_some() && !Self::capabilities_for(&pid).supports_custom_username {
                return Err(NexusError::Validation(format!(
                    "{} assigns cryptographic usernames server-side and does not support custom usernames. Choose Mail.tm, Guerrilla Mail, or Private Domain IMAP for a custom username.",
                    Self::display_name_for(&pid)
                )));
            }
            if pid == "tempmail_plus"
                && !allow_public_inbox
                && requested_provider != Some("tempmail_plus")
            {
                return Err(NexusError::Validation(
                    "TempMail.plus uses stateless public inboxes — select TempMail.plus explicitly to acknowledge public visibility.".into(),
                ));
            }
            let created = self
                .create_on_single_provider(&pid, requested_domain, clean_username.as_deref())
                .await?;
            return Ok((created, false, None));
        }

        // Automatic creation order: prefer private authenticated providers,
        // then Blocklist-Radar-clean domains, then the fresh rotating pools.
        // tempmail_lol is only attempted when the user stored a free-account API key.
        let lol_key_present = self.tempmail_lol_api_key().is_some();
        let mut candidates: Vec<&str> = if clean_username.is_some() {
            // Only try providers that genuinely honor custom usernames!
            vec!["mail_tm", "guerrilla", "mail_gw"]
        } else {
            vec![
                "mail_tm",
                "temp_mail_io",
                "dropmail",
                "guerrilla",
                "mail_gw",
            ]
        };
        if lol_key_present {
            candidates.insert(1, "tempmail_lol");
        }
        // Blocklist Radar deliverability pass: providers with unlisted domains are
        // promoted ahead of fully-listed providers (unknown/unprobed providers stay
        // in between); within the same radar group, longer documented retention wins.
        // r17 correction C — dynamic evidence-first auto ranking:
        // tier 0 = healthy right now (fresh creation + inbox access + retrieval),
        // tier 3 = unproven or stale (>24 h decay). A provider is NOT preferred
        // merely because it previously worked; within a tier, Blocklist Radar
        // deliverability and documented retention remain the secondary ordering.
        candidates.sort_by_key(|pid| {
            (
                self.evidence_tier(pid),
                self.radar_deliverability_group(pid),
                std::cmp::Reverse(Self::documented_retention_rank(pid)),
            )
        });
        if allow_public_inbox {
            candidates.push("tempmail_plus");
            candidates.push("maildrop");
        }

        let mut errors = Vec::new();
        for (idx, pid) in candidates.iter().enumerate() {
            let circuit_ok = {
                let guard = self.circuits.lock().unwrap_or_else(|p| p.into_inner());
                guard
                    .get(*pid)
                    .map(|t| t.is_available_for_auto())
                    .unwrap_or(true)
            };
            if !circuit_ok && idx > 0 {
                continue;
            }

            match self
                .create_on_single_provider(pid, None, clean_username.as_deref())
                .await
            {
                Ok(mbx) => {
                    let used_fallback = idx > 0;
                    let notice = if used_fallback {
                        Some(format!(
                            "Primary provider unavailable ({}) — automatically provisioned verified inbox via {}.",
                            errors.first().cloned().unwrap_or_else(|| "degraded".into()),
                            Self::display_name_for(pid)
                        ))
                    } else {
                        None
                    };
                    return Ok((mbx, used_fallback, notice));
                }
                Err(e) => {
                    errors.push(format!("{}: {}", Self::display_name_for(pid), e.said()));
                }
            }
        }

        Err(NexusError::Network(format!(
            "All temporary email providers failed to provision a verified mailbox ({})",
            errors.join("; ")
        )))
    }

    async fn create_on_single_provider(
        &self,
        provider_id: &str,
        domain: Option<&str>,
        custom_username: Option<&str>,
    ) -> NexusResult<ProvisionedMailbox> {
        let started = Instant::now();
        let res = match provider_id {
            "mail_tm" => {
                self.hydra_create_mailbox(
                    "mail_tm",
                    &self.endpoints.mail_tm_api,
                    domain,
                    custom_username,
                )
                .await
            }
            "mail_gw" => {
                self.hydra_create_mailbox(
                    "mail_gw",
                    &self.endpoints.mail_gw_api,
                    domain,
                    custom_username,
                )
                .await
            }
            "dropmail" => self.dropmail_create_mailbox(domain).await,
            "guerrilla" => self.guerrilla_create_mailbox(custom_username).await,
            "maildrop" => self.maildrop_create_mailbox(custom_username).await,
            "temp_mail_io" => self.tempmail_io_create_mailbox(domain).await,
            "tempmail_plus" => {
                self.tempmail_plus_create_mailbox(custom_username, domain)
                    .await
            }
            "tempmail_lol" => self.tempmail_lol_create_mailbox(custom_username).await,
            other => Err(NexusError::Validation(format!(
                "Unsupported disposable provider '{}'",
                other
            ))),
        };
        let elapsed_ms = started.elapsed().as_millis() as u64;
        match res {
            Ok(mbx) => {
                self.record_ok(provider_id, elapsed_ms);
                // r17 correction C: creation success is top-priority auto-selection evidence.
                self.with_evidence(provider_id, |ev| ev.last_create_ok = Some(Utc::now()));
                Ok(mbx)
            }
            Err(e) => {
                // Do not trip provider circuit breaker on user validation conflicts (e.g. username taken)
                if !matches!(e, NexusError::Validation(_)) {
                    self.record_err(provider_id, &e.said(), None);
                    self.with_evidence(provider_id, |ev| ev.last_create_fail = Some(Utc::now()));
                }
                Err(e)
            }
        }
    }

    /// Fetches messages ONLY from the mailbox's original owning provider — never
    /// pretends another provider owns an existing address.
    pub async fn sync_existing_mailbox(
        &self,
        provider_id: &str,
        address: &str,
        local_part: &str,
        remote_account_id: &str,
        secret: &mut MailboxSecret,
        known_remote_ids: &HashSet<String>,
    ) -> NexusResult<(Vec<RemoteMessageListing>, Vec<RemoteFullMessage>, bool)> {
        let started = Instant::now();
        let res = match provider_id {
            "mail_tm" => {
                self.hydra_sync_messages(
                    "mail_tm",
                    &self.endpoints.mail_tm_api,
                    address,
                    secret,
                    known_remote_ids,
                )
                .await
            }
            "mail_gw" => {
                self.hydra_sync_messages(
                    "mail_gw",
                    &self.endpoints.mail_gw_api,
                    address,
                    secret,
                    known_remote_ids,
                )
                .await
            }
            "dropmail" => {
                self.dropmail_sync_messages(address, secret, known_remote_ids)
                    .await
            }
            "guerrilla" => {
                self.guerrilla_sync_messages(local_part, secret, known_remote_ids)
                    .await
            }
            "maildrop" => {
                let _ = remote_account_id;
                self.maildrop_sync_messages(local_part, known_remote_ids)
                    .await
            }
            "temp_mail_io" => {
                let _ = remote_account_id;
                self.tempmail_io_sync_messages(address, secret, known_remote_ids)
                    .await
            }
            "tempmail_plus" => {
                let _ = remote_account_id;
                let _ = local_part;
                self.tempmail_plus_sync_messages(address, known_remote_ids)
                    .await
            }
            "tempmail_lol" => {
                let _ = remote_account_id;
                let _ = local_part;
                self.tempmail_lol_sync_messages(secret, known_remote_ids)
                    .await
            }
            other => Err(NexusError::Validation(format!(
                "Unsupported provider '{}'",
                other
            ))),
        };
        let elapsed_ms = started.elapsed().as_millis() as u64;
        match res {
            Ok((listings, fulls, flag)) => {
                self.record_ok(provider_id, elapsed_ms);
                // r17 correction C: inbox accessibility + retrieval + delivery evidence.
                self.with_evidence(provider_id, |ev| {
                    ev.last_sync_ok = Some(Utc::now());
                    let now = Utc::now();
                    if !listings.is_empty() || !fulls.is_empty() {
                        ev.last_retrieval_ok = Some(now);
                        let newest = listings
                            .iter()
                            .filter_map(|m| {
                                DateTime::parse_from_rfc3339(&m.received_at)
                                    .ok()
                                    .map(|d| d.with_timezone(&Utc))
                            })
                            .max()
                            .unwrap_or(now);
                        if ev
                            .last_delivery_observed
                            .map(|cur| newest > cur)
                            .unwrap_or(true)
                        {
                            ev.last_delivery_observed = Some(newest);
                        }
                    }
                });
                Ok((listings, fulls, flag))
            }
            Err(e) => {
                self.record_err(provider_id, &e.said(), None);
                self.with_evidence(provider_id, |ev| ev.last_sync_fail = Some(Utc::now()));
                Err(e)
            }
        }
    }

    pub async fn delete_remote_message(
        &self,
        provider_id: &str,
        address: &str,
        remote_msg_id: &str,
        secret: &mut MailboxSecret,
    ) -> NexusResult<bool> {
        match provider_id {
            "mail_tm" => {
                self.hydra_delete_message(
                    "mail_tm",
                    &self.endpoints.mail_tm_api,
                    address,
                    remote_msg_id,
                    secret,
                )
                .await
            }
            "mail_gw" => {
                self.hydra_delete_message(
                    "mail_gw",
                    &self.endpoints.mail_gw_api,
                    address,
                    remote_msg_id,
                    secret,
                )
                .await
            }
            "guerrilla" => self.guerrilla_delete_message(remote_msg_id, secret).await,
            "maildrop" => {
                let local = address.split('@').next().unwrap_or(address);
                self.maildrop_delete_message(local, remote_msg_id).await
            }
            "tempmail_plus" => {
                // tempmail.plus exposes an undocumented per-message removal; keep truthful refusal
                let _ = (address, remote_msg_id, secret);
                Ok(false)
            }
            _ => Ok(false),
        }
    }

    pub async fn delete_remote_mailbox(
        &self,
        provider_id: &str,
        address: &str,
        remote_account_id: &str,
        secret: &mut MailboxSecret,
    ) -> NexusResult<(bool, String)> {
        match provider_id {
            "mail_tm" => {
                self.hydra_delete_account(
                    "mail_tm",
                    &self.endpoints.mail_tm_api,
                    address,
                    remote_account_id,
                    secret,
                )
                .await
            }
            "mail_gw" => {
                self.hydra_delete_account(
                    "mail_gw",
                    &self.endpoints.mail_gw_api,
                    address,
                    remote_account_id,
                    secret,
                )
                .await
            }
            "dropmail" => self.dropmail_delete_address(secret).await,
            "guerrilla" => self.guerrilla_forget_address(address, secret).await,
            "maildrop" => Ok((
                false,
                "Maildrop uses stateless public inboxes that expire automatically after 24h of inactivity.".into(),
            )),
            "temp_mail_io" => self.tempmail_io_delete_mailbox(address, secret).await,
            "tempmail_plus" => Ok((
                false,
                "TempMail.plus uses stateless public inboxes — nothing to delete upstream; delete the mailbox record locally.".into(),
            )),
            "tempmail_lol" => Ok((
                false,
                "TempMail.lol inboxes expire automatically after their 1-hour (free tier) lifespan.".into(),
            )),
            _ => Ok((false, "Remote mailbox deletion is not supported by this provider.".into())),
        }
    }

    pub async fn download_remote_attachment(
        &self,
        provider_id: &str,
        address: &str,
        desc: &RemoteAttachmentDescriptor,
        secret: &mut MailboxSecret,
    ) -> NexusResult<Vec<u8>> {
        if let Some(b64) = &desc.inline_base64 {
            let cleaned: Vec<u8> = b64.bytes().filter(|b| !b.is_ascii_whitespace()).collect();
            if cleaned.len() > (MAX_ATTACHMENT_DOWNLOAD_BYTES * 4 / 3) + 64 {
                return Err(NexusError::Validation(
                    "Attachment exceeds 25 MiB safety limit.".into(),
                ));
            }
            let decoded = base64::engine::general_purpose::STANDARD
                .decode(&cleaned)
                .or_else(|_| base64::engine::general_purpose::STANDARD_NO_PAD.decode(&cleaned))
                .map_err(|e| {
                    NexusError::Validation(format!("Invalid attachment encoding: {}", e))
                })?;
            if decoded.len() > MAX_ATTACHMENT_DOWNLOAD_BYTES {
                return Err(NexusError::Validation(
                    "Attachment exceeds 25 MiB safety limit.".into(),
                ));
            }
            return Ok(decoded);
        }
        let Some(dl_url) = &desc.download_url else {
            return Err(NexusError::NotFound(
                "Attachment has no downloadable source URL.".into(),
            ));
        };

        self.pace_provider(provider_id).await;
        match provider_id {
            "mail_tm" | "mail_gw" => {
                let api_base = if provider_id == "mail_tm" {
                    &self.endpoints.mail_tm_api
                } else {
                    &self.endpoints.mail_gw_api
                };
                let full_url = resolve_pinned_provider_url(api_base, dl_url)?;
                let resp = self
                    .http
                    .get(&full_url)
                    .bearer_auth(&secret.auth_token)
                    .timeout(Duration::from_secs(20))
                    .send()
                    .await
                    .map_err(|e| {
                        NexusError::Network(format!(
                            "Attachment download failed: {}",
                            crate::error::net(&e)
                        ))
                    })?;
                if resp.status() == reqwest::StatusCode::UNAUTHORIZED {
                    self.hydra_refresh_jwt(provider_id, api_base, address, secret)
                        .await?;
                    let retry = self
                        .http
                        .get(&full_url)
                        .bearer_auth(&secret.auth_token)
                        .timeout(Duration::from_secs(20))
                        .send()
                        .await
                        .map_err(|e| {
                            NexusError::Network(format!(
                                "Attachment retry failed: {}",
                                crate::error::net(&e)
                            ))
                        })?;
                    if !retry.status().is_success() {
                        return Err(NexusError::Network(format!(
                            "Attachment download returned HTTP {}",
                            retry.status()
                        )));
                    }
                    return read_bounded_response_bytes(retry).await;
                }
                if !resp.status().is_success() {
                    return Err(NexusError::Network(format!(
                        "Attachment download returned HTTP {}",
                        resp.status()
                    )));
                }
                read_bounded_response_bytes(resp).await
            }
            "dropmail" => {
                let full_url = resolve_pinned_provider_url(&self.endpoints.dropmail_base, dl_url)?;
                let resp = self
                    .http
                    .get(&full_url)
                    .timeout(Duration::from_secs(20))
                    .send()
                    .await
                    .map_err(|e| {
                        NexusError::Network(format!(
                            "DropMail download failed: {}",
                            crate::error::net(&e)
                        ))
                    })?;
                if !resp.status().is_success() {
                    return Err(NexusError::Network(format!(
                        "DropMail attachment returned HTTP {}",
                        resp.status()
                    )));
                }
                read_bounded_response_bytes(resp).await
            }
            _ => Err(NexusError::Validation(
                "Attachment download is not supported on this provider.".into(),
            )),
        }
    }

    pub fn mercure_url_for(&self, provider_id: &str, remote_account_id: &str) -> Option<String> {
        if remote_account_id.is_empty() {
            return None;
        }
        match provider_id {
            "mail_tm" => Some(format!(
                "{}?topic=/accounts/{}",
                self.endpoints.mail_tm_mercure, remote_account_id
            )),
            "mail_gw" => Some(format!(
                "{}?topic=/accounts/{}",
                self.endpoints.mail_gw_mercure, remote_account_id
            )),
            _ => None,
        }
    }

    // =========================================================================
    // 1. HYDRA ADAPTER (`Mail.tm` & `Mail.gw`)
    // =========================================================================

    async fn hydra_domains(
        &self,
        provider_id: &str,
        base_url: &str,
    ) -> NexusResult<Vec<DomainOption>> {
        self.pace_provider(provider_id).await;
        let url = format!("{}/domains", base_url.trim_end_matches('/'));
        let resp = self
            .http
            .get(&url)
            .header("Accept", "application/ld+json, application/json")
            .timeout(Duration::from_secs(8))
            .send()
            .await
            .map_err(|e| {
                NexusError::Network(format!(
                    "{} unreachable: {}",
                    provider_id,
                    crate::error::net(&e)
                ))
            })?;

        if resp.status() == reqwest::StatusCode::TOO_MANY_REQUESTS {
            let ra = parse_retry_after(&resp);
            self.record_err(provider_id, "Rate limited (HTTP 429)", ra);
            return Err(NexusError::Network("Rate limit reached (HTTP 429)".into()));
        }
        if !resp.status().is_success() {
            return Err(NexusError::Network(format!(
                "{} /domains returned HTTP {}",
                provider_id,
                resp.status()
            )));
        }

        let body: Value = resp.json().await?;
        let members = body
            .get("hydra:member")
            .and_then(|v| v.as_array())
            .or_else(|| body.as_array())
            .cloned()
            .unwrap_or_default();

        let mut domains = Vec::new();
        for item in members {
            let is_active = item
                .get("isActive")
                .and_then(|v| v.as_bool())
                .unwrap_or(true);
            let is_private = item
                .get("isPrivate")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            let Some(dom) = item.get("domain").and_then(|v| v.as_str()) else {
                continue;
            };
            if !is_active || is_private {
                continue;
            }
            let id = item
                .get("id")
                .and_then(|v| v.as_str())
                .unwrap_or(dom)
                .to_string();
            domains.push(DomainOption {
                id,
                domain: dom.to_ascii_lowercase(),
                provider_id: provider_id.to_string(),
                provider_name: Self::display_name_for(provider_id).to_string(),
                supports_custom_username: true,
                is_private_domain: false,
                is_public_inbox: false,
                radar_listed: false, // annotated centrally by discover_provider_domains
                expires_at: None,
            });
        }
        if domains.is_empty() {
            return Err(NexusError::Network(format!(
                "{} returned 0 active domains",
                provider_id
            )));
        }
        Ok(domains)
    }

    async fn hydra_create_mailbox(
        &self,
        provider_id: &str,
        base_url: &str,
        requested_domain: Option<&str>,
        custom_username: Option<&str>,
    ) -> NexusResult<ProvisionedMailbox> {
        let domains = self.discover_provider_domains(provider_id).await?;
        let chosen_domain = if let Some(req_dom) = requested_domain {
            let clean = req_dom.trim().trim_start_matches('@').to_ascii_lowercase();
            domains
                .iter()
                .find(|d| d.domain == clean)
                .map(|d| d.domain.clone())
                .ok_or_else(|| {
                    NexusError::Validation(format!(
                        "Domain '@{}' is not currently active on {}.",
                        clean,
                        Self::display_name_for(provider_id)
                    ))
                })?
        } else {
            // r18 Best Choice: evidence-based domain pick (radar-clean first,
            // then permanent before rotating), never a blind first entry.
            self.best_evidence_domain(&domains)
                .map(|d| d.domain.clone())
                .ok_or_else(|| NexusError::Network("Provider returned no domains".into()))?
        };

        let local_part = match custom_username {
            Some(u) => u.to_string(),
            None => generate_csprng_username(11),
        };
        let address = format!("{}@{}", local_part, chosen_domain);
        let password = generate_csprng_password();

        self.pace_provider(provider_id).await;
        let create_url = format!("{}/accounts", base_url.trim_end_matches('/'));
        let create_resp = self
            .http
            .post(&create_url)
            .header("Content-Type", "application/json")
            .header("Accept", "application/json")
            .json(&json!({
                "address": address,
                "password": password,
            }))
            .timeout(Duration::from_secs(12))
            .send()
            .await
            .map_err(|e| {
                NexusError::Network(format!(
                    "Account creation failed: {}",
                    crate::error::net(&e)
                ))
            })?;

        if create_resp.status() == reqwest::StatusCode::UNPROCESSABLE_ENTITY {
            return Err(NexusError::Validation(format!(
                "The address '{}' is already taken or reserved on {}. Try another username.",
                address,
                Self::display_name_for(provider_id)
            )));
        }
        if create_resp.status() == reqwest::StatusCode::TOO_MANY_REQUESTS {
            let ra = parse_retry_after(&create_resp);
            self.record_err(provider_id, "Rate limited creating account", ra);
            return Err(NexusError::Network(format!(
                "{} rate limit reached — please wait a few seconds.",
                Self::display_name_for(provider_id)
            )));
        }
        if !create_resp.status().is_success() {
            return Err(NexusError::Network(format!(
                "{} /accounts returned HTTP {}",
                provider_id,
                create_resp.status()
            )));
        }

        let acc_json: Value = create_resp.json().await?;
        let remote_account_id = acc_json
            .get("id")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let verified_address = acc_json
            .get("address")
            .and_then(|v| v.as_str())
            .unwrap_or(&address)
            .to_ascii_lowercase();
        if remote_account_id.is_empty() {
            return Err(NexusError::Network(
                "Provider did not return a valid account ID.".into(),
            ));
        }

        // Acquire JWT token to confirm full authentication before reporting mailbox ready!
        let mut secret = MailboxSecret {
            password,
            auth_token: String::new(),
            session_id: String::new(),
            restore_key: String::new(),
            remote_address_id: remote_account_id.clone(),
        };
        self.hydra_refresh_jwt(provider_id, base_url, &verified_address, &mut secret)
            .await?;

        let (v_local, v_dom) = verified_address
            .split_once('@')
            .unwrap_or((&local_part, &chosen_domain));

        Ok(ProvisionedMailbox {
            address: verified_address.clone(),
            local_part: v_local.to_string(),
            domain: v_dom.to_string(),
            provider_id: provider_id.to_string(),
            provider_name: Self::display_name_for(provider_id).to_string(),
            remote_account_id,
            retention_label: if provider_id == "mail_tm" {
                "7-day message retention".into()
            } else {
                "10-minute inbox".into()
            },
            expires_at: if provider_id == "mail_gw" {
                Some((Utc::now() + ChronoDuration::minutes(10)).to_rfc3339())
            } else {
                None
            },
            capabilities: Self::capabilities_for(provider_id),
            secret,
        })
    }

    async fn hydra_refresh_jwt(
        &self,
        provider_id: &str,
        base_url: &str,
        address: &str,
        secret: &mut MailboxSecret,
    ) -> NexusResult<()> {
        if secret.password.is_empty() {
            return Err(NexusError::Auth(
                "Saved mailbox credentials are no longer available.".into(),
            ));
        }
        self.pace_provider(provider_id).await;
        let token_url = format!("{}/token", base_url.trim_end_matches('/'));
        let resp = self
            .http
            .post(&token_url)
            .header("Content-Type", "application/json")
            .header("Accept", "application/json")
            .json(&json!({
                "address": address,
                "password": secret.password,
            }))
            .timeout(Duration::from_secs(10))
            .send()
            .await
            .map_err(|e| {
                NexusError::Network(format!("Token request failed: {}", crate::error::net(&e)))
            })?;

        if resp.status() == reqwest::StatusCode::UNAUTHORIZED {
            return Err(NexusError::Auth(
                "Remote mailbox account expired or was deleted on provider.".into(),
            ));
        }
        if !resp.status().is_success() {
            return Err(NexusError::Network(format!(
                "{} /token returned HTTP {}",
                provider_id,
                resp.status()
            )));
        }
        let tok_json: Value = resp.json().await?;
        let token = tok_json
            .get("token")
            .and_then(|v| v.as_str())
            .ok_or_else(|| NexusError::Network("Missing JWT token in /token response".into()))?;
        secret.auth_token = token.to_string();
        Ok(())
    }

    async fn hydra_sync_messages(
        &self,
        provider_id: &str,
        base_url: &str,
        address: &str,
        secret: &mut MailboxSecret,
        known_remote_ids: &HashSet<String>,
    ) -> NexusResult<(Vec<RemoteMessageListing>, Vec<RemoteFullMessage>, bool)> {
        let mut secret_updated = false;
        if secret.auth_token.is_empty() {
            self.hydra_refresh_jwt(provider_id, base_url, address, secret)
                .await?;
            secret_updated = true;
        }

        self.pace_provider(provider_id).await;
        let list_url = format!("{}/messages?page=1", base_url.trim_end_matches('/'));
        let mut resp = self
            .http
            .get(&list_url)
            .header("Accept", "application/ld+json, application/json")
            .bearer_auth(&secret.auth_token)
            .timeout(Duration::from_secs(12))
            .send()
            .await
            .map_err(|e| {
                NexusError::Network(format!("Inbox sync failed: {}", crate::error::net(&e)))
            })?;

        if resp.status() == reqwest::StatusCode::UNAUTHORIZED {
            self.hydra_refresh_jwt(provider_id, base_url, address, secret)
                .await?;
            secret_updated = true;
            self.pace_provider(provider_id).await;
            resp = self
                .http
                .get(&list_url)
                .header("Accept", "application/ld+json, application/json")
                .bearer_auth(&secret.auth_token)
                .timeout(Duration::from_secs(12))
                .send()
                .await
                .map_err(|e| {
                    NexusError::Network(format!("Inbox retry failed: {}", crate::error::net(&e)))
                })?;
        }

        if resp.status() == reqwest::StatusCode::TOO_MANY_REQUESTS {
            let ra = parse_retry_after(&resp);
            self.record_err(provider_id, "Rate limited (HTTP 429)", ra);
            return Err(NexusError::Network("Provider rate limit reached".into()));
        }
        if !resp.status().is_success() {
            return Err(NexusError::Network(format!(
                "{} /messages returned HTTP {}",
                provider_id,
                resp.status()
            )));
        }

        let body: Value = resp.json().await?;
        let members = body
            .get("hydra:member")
            .and_then(|v| v.as_array())
            .or_else(|| body.as_array())
            .cloned()
            .unwrap_or_default();

        let mut listings = Vec::with_capacity(members.len());
        let mut new_full = Vec::new();

        for item in members {
            let Some(rid) = item.get("id").and_then(|v| v.as_str()) else {
                continue;
            };
            let from_obj = item.get("from");
            let from_addr = from_obj
                .and_then(|f| f.get("address"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let from_name = decode_rfc2047(
                from_obj
                    .and_then(|f| f.get("name"))
                    .and_then(|v| v.as_str())
                    .unwrap_or(""),
            )
            .trim()
            .to_string();
            let raw_subj =
                decode_rfc2047(item.get("subject").and_then(|v| v.as_str()).unwrap_or(""));
            let subject = if raw_subj.trim().is_empty() {
                "(No Subject)".to_string()
            } else {
                raw_subj.trim().to_string()
            };
            let intro = item
                .get("intro")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let received_at = item
                .get("createdAt")
                .and_then(|v| v.as_str())
                .unwrap_or_else(|| "")
                .to_string();
            let size_bytes = item.get("size").and_then(|v| v.as_u64()).unwrap_or(0);
            let is_seen = item.get("seen").and_then(|v| v.as_bool()).unwrap_or(false);

            listings.push(RemoteMessageListing {
                remote_id: rid.to_string(),
                from_name: from_name.clone(),
                from_address: from_addr.clone(),
                to_address: address.to_string(),
                subject: subject.clone(),
                intro,
                received_at: if received_at.is_empty() {
                    Utc::now().to_rfc3339()
                } else {
                    received_at.clone()
                },
                size_bytes,
                is_seen,
            });

            if !known_remote_ids.contains(rid) {
                if let Ok(full) = self
                    .hydra_fetch_single_message(provider_id, base_url, address, rid, secret)
                    .await
                {
                    new_full.push(full);
                }
            }
        }

        Ok((listings, new_full, secret_updated))
    }

    async fn hydra_fetch_single_message(
        &self,
        provider_id: &str,
        base_url: &str,
        address: &str,
        remote_id: &str,
        secret: &MailboxSecret,
    ) -> NexusResult<RemoteFullMessage> {
        self.pace_provider(provider_id).await;
        let msg_url = format!("{}/messages/{}", base_url.trim_end_matches('/'), remote_id);
        let resp = self
            .http
            .get(&msg_url)
            .header("Accept", "application/json")
            .bearer_auth(&secret.auth_token)
            .timeout(Duration::from_secs(12))
            .send()
            .await
            .map_err(|e| {
                NexusError::Network(format!("Message fetch failed: {}", crate::error::net(&e)))
            })?;

        if !resp.status().is_success() {
            return Err(NexusError::Network(format!(
                "Message fetch returned HTTP {}",
                resp.status()
            )));
        }

        let item: Value = resp.json().await?;
        let from_obj = item.get("from");
        let from_addr = from_obj
            .and_then(|f| f.get("address"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let from_name = decode_rfc2047(
            from_obj
                .and_then(|f| f.get("name"))
                .and_then(|v| v.as_str())
                .unwrap_or(""),
        )
        .trim()
        .to_string();
        let to_addr = item
            .get("to")
            .and_then(|v| v.as_array())
            .and_then(|arr| arr.first())
            .and_then(|t| t.get("address"))
            .and_then(|v| v.as_str())
            .unwrap_or(address)
            .to_string();
        let raw_subj = decode_rfc2047(item.get("subject").and_then(|v| v.as_str()).unwrap_or(""));
        let subject = if raw_subj.trim().is_empty() {
            "(No Subject)".to_string()
        } else {
            raw_subj.trim().to_string()
        };
        let received_at = item
            .get("createdAt")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .unwrap_or_else(|| Utc::now().to_rfc3339());
        let size_bytes = item.get("size").and_then(|v| v.as_u64()).unwrap_or(0);
        let text_body = item
            .get("text")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let html_body = match item.get("html") {
            Some(Value::Array(arr)) => arr
                .iter()
                .filter_map(|v| v.as_str())
                .collect::<Vec<_>>()
                .join("\n"),
            Some(Value::String(s)) => s.clone(),
            _ => String::new(),
        };

        let mut remote_attachments = Vec::new();
        if let Some(atts) = item.get("attachments").and_then(|v| v.as_array()) {
            for (idx, att) in atts.iter().enumerate() {
                let raw_name = att
                    .get("filename")
                    .and_then(|v| v.as_str())
                    .unwrap_or("attachment.bin");
                let (safe_name, is_dangerous) = sanitize_attachment_filename(raw_name);
                let att_id = att
                    .get("id")
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string())
                    .unwrap_or_else(|| format!("att-{}", idx + 1));
                let mime = att
                    .get("contentType")
                    .and_then(|v| v.as_str())
                    .unwrap_or("application/octet-stream")
                    .to_string();
                let sz = att.get("size").and_then(|v| v.as_u64()).unwrap_or(0);
                let dl = att
                    .get("downloadUrl")
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string());
                remote_attachments.push(RemoteAttachmentDescriptor {
                    id: att_id,
                    filename: safe_name,
                    mime_type: mime,
                    size_bytes: sz,
                    download_url: dl,
                    inline_base64: None,
                    is_dangerous_executable: is_dangerous,
                });
            }
        }

        let raw_headers = format!(
            "From: {} <{}>\r\nTo: {}\r\nSubject: {}\r\nDate: {}",
            from_name, from_addr, to_addr, subject, received_at
        );

        Ok(RemoteFullMessage {
            remote_id: remote_id.to_string(),
            from_name,
            from_address: from_addr,
            to_address: to_addr,
            subject,
            received_at,
            size_bytes,
            raw_headers,
            text_body,
            html_body,
            remote_attachments,
            inline_attachments: Vec::new(),
        })
    }

    async fn hydra_delete_message(
        &self,
        provider_id: &str,
        base_url: &str,
        address: &str,
        remote_msg_id: &str,
        secret: &mut MailboxSecret,
    ) -> NexusResult<bool> {
        if secret.auth_token.is_empty() {
            self.hydra_refresh_jwt(provider_id, base_url, address, secret)
                .await?;
        }
        self.pace_provider(provider_id).await;
        let url = format!(
            "{}/messages/{}",
            base_url.trim_end_matches('/'),
            remote_msg_id
        );
        let mut resp = self
            .http
            .delete(&url)
            .bearer_auth(&secret.auth_token)
            .timeout(Duration::from_secs(10))
            .send()
            .await
            .map_err(|e| {
                NexusError::Network(format!("Delete message failed: {}", crate::error::net(&e)))
            })?;
        if resp.status() == reqwest::StatusCode::UNAUTHORIZED {
            self.hydra_refresh_jwt(provider_id, base_url, address, secret)
                .await?;
            self.pace_provider(provider_id).await;
            resp = self
                .http
                .delete(&url)
                .bearer_auth(&secret.auth_token)
                .timeout(Duration::from_secs(10))
                .send()
                .await
                .map_err(|e| {
                    NexusError::Network(format!(
                        "Delete message retry failed: {}",
                        crate::error::net(&e)
                    ))
                })?;
        }
        Ok(resp.status().is_success() || resp.status() == reqwest::StatusCode::NOT_FOUND)
    }

    async fn hydra_delete_account(
        &self,
        provider_id: &str,
        base_url: &str,
        address: &str,
        remote_account_id: &str,
        secret: &mut MailboxSecret,
    ) -> NexusResult<(bool, String)> {
        if remote_account_id.is_empty() {
            return Ok((false, "No remote account ID recorded.".into()));
        }
        if secret.auth_token.is_empty() {
            let _ = self
                .hydra_refresh_jwt(provider_id, base_url, address, secret)
                .await;
        }
        self.pace_provider(provider_id).await;
        let url = format!(
            "{}/accounts/{}",
            base_url.trim_end_matches('/'),
            remote_account_id
        );
        let mut resp = self
            .http
            .delete(&url)
            .bearer_auth(&secret.auth_token)
            .timeout(Duration::from_secs(10))
            .send()
            .await
            .map_err(|e| {
                NexusError::Network(format!(
                    "Remote account delete failed: {}",
                    crate::error::net(&e)
                ))
            })?;
        if resp.status() == reqwest::StatusCode::UNAUTHORIZED {
            if self
                .hydra_refresh_jwt(provider_id, base_url, address, secret)
                .await
                .is_ok()
            {
                self.pace_provider(provider_id).await;
                if let Ok(retry) = self
                    .http
                    .delete(&url)
                    .bearer_auth(&secret.auth_token)
                    .timeout(Duration::from_secs(10))
                    .send()
                    .await
                {
                    resp = retry;
                }
            }
        }
        if resp.status().is_success() || resp.status() == reqwest::StatusCode::NOT_FOUND {
            Ok((
                true,
                format!(
                    "Remote account {} permanently deleted from {}.",
                    address,
                    Self::display_name_for(provider_id)
                ),
            ))
        } else {
            Ok((
                false,
                format!("Remote provider returned HTTP {} on delete.", resp.status()),
            ))
        }
    }

    // =========================================================================
    // 2. DROPMAIL.ME ADAPTER (2026 `af_` Token + GraphQL + `restoreKey`)
    // =========================================================================

    async fn dropmail_get_af_token(&self, force_new: bool) -> NexusResult<String> {
        if !force_new {
            if let Ok(guard) = self.dropmail_token_cache.lock() {
                if let Some((tok, ts)) = guard.as_ref() {
                    if ts.elapsed() < Duration::from_secs(18 * 3600) {
                        return Ok(tok.clone());
                    }
                }
            }
            if let Ok(Some(saved)) = self.keyring.get_secret("dropmail:af_token") {
                if let Some((tok, epoch_str)) = saved.split_once('|') {
                    if let Ok(epoch) = epoch_str.parse::<i64>() {
                        let age = Utc::now().timestamp() - epoch;
                        if (0..64_800).contains(&age) && tok.starts_with("af_") {
                            if let Ok(mut guard) = self.dropmail_token_cache.lock() {
                                *guard = Some((tok.to_string(), Instant::now()));
                            }
                            return Ok(tok.to_string());
                        }
                    }
                }
            }
        }

        self.pace_provider("dropmail").await;
        let url = format!(
            "{}/api/token/generate",
            self.endpoints.dropmail_base.trim_end_matches('/')
        );
        let resp = self
            .http
            .post(&url)
            .header("Content-Type", "application/json")
            .json(&json!({ "type": "af", "lifetime": "1d" }))
            .timeout(Duration::from_secs(10))
            .send()
            .await
            .map_err(|e| {
                NexusError::Network(format!(
                    "DropMail token endpoint failed: {}",
                    crate::error::net(&e)
                ))
            })?;

        if !resp.status().is_success() {
            return Err(NexusError::Network(format!(
                "DropMail token endpoint returned HTTP {}",
                resp.status()
            )));
        }
        let data: Value = resp.json().await?;
        if data.get("captcha_required").and_then(|v| v.as_bool()) == Some(true) {
            return Err(NexusError::Network(
                "DropMail requested interactive verification on this IP.".into(),
            ));
        }
        let tok = data
            .get("token")
            .and_then(|v| v.as_str())
            .ok_or_else(|| NexusError::Network("DropMail did not return an API token".into()))?
            .to_string();

        let _ = self.keyring.put_secret(
            "dropmail:af_token",
            &format!("{}|{}", tok, Utc::now().timestamp()),
        );
        if let Ok(mut guard) = self.dropmail_token_cache.lock() {
            *guard = Some((tok.clone(), Instant::now()));
        }
        Ok(tok)
    }

    async fn dropmail_graphql(&self, query: &str, variables: Value) -> NexusResult<Value> {
        let tok = self.dropmail_get_af_token(false).await?;
        self.pace_provider("dropmail").await;
        let gql_url = format!(
            "{}/api/graphql/{}",
            self.endpoints.dropmail_base.trim_end_matches('/'),
            tok
        );
        let resp = self
            .http
            .post(&gql_url)
            .header("Content-Type", "application/json")
            .json(&json!({ "query": query, "variables": variables }))
            .timeout(Duration::from_secs(12))
            .send()
            .await
            .map_err(|e| {
                NexusError::Network(format!(
                    "DropMail GraphQL failed: {}",
                    crate::error::net(&e)
                ))
            })?;

        if resp.status() == reqwest::StatusCode::UNAUTHORIZED
            || resp.status() == reqwest::StatusCode::FORBIDDEN
        {
            let fresh_tok = self.dropmail_get_af_token(true).await?;
            let retry_url = format!(
                "{}/api/graphql/{}",
                self.endpoints.dropmail_base.trim_end_matches('/'),
                fresh_tok
            );
            let retry = self
                .http
                .post(&retry_url)
                .header("Content-Type", "application/json")
                .json(&json!({ "query": query, "variables": variables }))
                .timeout(Duration::from_secs(12))
                .send()
                .await
                .map_err(|e| {
                    NexusError::Network(format!("DropMail retry failed: {}", crate::error::net(&e)))
                })?;
            if !retry.status().is_success() {
                return Err(NexusError::Network(format!(
                    "DropMail GraphQL returned HTTP {}",
                    retry.status()
                )));
            }
            return Ok(retry.json().await?);
        }

        if !resp.status().is_success() {
            return Err(NexusError::Network(format!(
                "DropMail GraphQL returned HTTP {}",
                resp.status()
            )));
        }
        Ok(resp.json().await?)
    }

    async fn dropmail_domains(&self) -> NexusResult<Vec<DomainOption>> {
        let payload = self
            .dropmail_graphql(
                "query { domains { id name availableVia expiresAt } }",
                json!({}),
            )
            .await?;
        let arr = payload
            .pointer("/data/domains")
            .and_then(|v| v.as_array())
            .ok_or_else(|| NexusError::Network("Missing domains in DropMail response".into()))?;

        let mut out = Vec::new();
        for d in arr {
            let via_api = d
                .get("availableVia")
                .and_then(|v| v.as_array())
                .map(|list| list.iter().any(|x| x.as_str() == Some("API")))
                .unwrap_or(true);
            if !via_api {
                continue;
            }
            let Some(name) = d.get("name").and_then(|v| v.as_str()) else {
                continue;
            };
            let id = d
                .get("id")
                .and_then(|v| v.as_str())
                .unwrap_or(name)
                .to_string();
            // Official Domain.expiresAt: rotating domains carry a real registry
            // expiry; permanent domains return null (never expire).
            let expires_at = d
                .get("expiresAt")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
            out.push(DomainOption {
                id,
                domain: name.to_ascii_lowercase(),
                provider_id: "dropmail".into(),
                provider_name: "DropMail".into(),
                supports_custom_username: false,
                is_private_domain: false,
                is_public_inbox: false,
                radar_listed: false, // annotated centrally by discover_provider_domains
                expires_at,
            });
        }
        if out.is_empty() {
            return Err(NexusError::Network(
                "DropMail returned 0 API domains".into(),
            ));
        }
        Ok(out)
    }

    async fn dropmail_create_mailbox(
        &self,
        requested_domain: Option<&str>,
    ) -> NexusResult<ProvisionedMailbox> {
        let domains = self.discover_provider_domains("dropmail").await?;
        let domain_id = if let Some(req_dom) = requested_domain {
            let clean = req_dom.trim().trim_start_matches('@').to_ascii_lowercase();
            Some(
                domains
                    .iter()
                    .find(|d| d.domain == clean)
                    .map(|d| d.id.clone())
                    .ok_or_else(|| {
                        NexusError::Validation(format!(
                            "Domain '@{}' is not available on DropMail.",
                            clean
                        ))
                    })?,
            )
        } else {
            // r18 Best Choice: explicit evidence-based domain pick instead of
            // letting the server choose blindly (radar-clean + longest-lived).
            self.best_evidence_domain(&domains).map(|d| d.id.clone())
        };

        let mut input = json!({ "withAddress": true });
        if let Some(did) = domain_id {
            input["domainId"] = Value::String(did);
        }

        let payload = self
            .dropmail_graphql(
                "mutation($input: IntroduceSessionInput!) { introduceSession(input: $input) { id expiresAt addresses { id address restoreKey } } }",
                json!({ "input": input }),
            )
            .await?;

        if let Some(errs) = payload.get("errors").and_then(|v| v.as_array()) {
            if let Some(first) = errs
                .first()
                .and_then(|e| e.get("message"))
                .and_then(|m| m.as_str())
            {
                return Err(NexusError::Network(format!("DropMail error: {}", first)));
            }
        }

        let sess = payload
            .pointer("/data/introduceSession")
            .ok_or_else(|| NexusError::Network("Missing introduceSession data".into()))?;
        let session_id = sess
            .get("id")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let expires_at = sess
            .get("expiresAt")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let addr_obj = sess
            .get("addresses")
            .and_then(|v| v.as_array())
            .and_then(|a| a.first())
            .ok_or_else(|| {
                NexusError::Network("DropMail returned session with no address".into())
            })?;

        let address = addr_obj
            .get("address")
            .and_then(|v| v.as_str())
            .ok_or_else(|| NexusError::Network("Missing DropMail address".into()))?
            .to_ascii_lowercase();
        let addr_id = addr_obj
            .get("id")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let restore_key = addr_obj
            .get("restoreKey")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();

        let (local, dom) = address
            .split_once('@')
            .ok_or_else(|| NexusError::Network("Malformed DropMail address".into()))?;

        Ok(ProvisionedMailbox {
            address: address.clone(),
            local_part: local.to_string(),
            domain: dom.to_string(),
            provider_id: "dropmail".into(),
            provider_name: "DropMail".into(),
            remote_account_id: addr_id.clone(),
            retention_label: "Auto-recoverable session inbox (restore key sealed)".into(),
            expires_at,
            capabilities: Self::capabilities_for("dropmail"),
            secret: MailboxSecret {
                password: String::new(),
                auth_token: String::new(),
                session_id,
                restore_key,
                remote_address_id: addr_id,
            },
        })
    }

    async fn dropmail_restore_session(
        &self,
        address: &str,
        secret: &mut MailboxSecret,
    ) -> NexusResult<()> {
        if secret.restore_key.is_empty() {
            return Err(NexusError::Auth(
                "DropMail session expired and no restore key is available.".into(),
            ));
        }
        let new_sess = self
            .dropmail_graphql(
                "mutation { introduceSession(input: { withAddress: false }) { id } }",
                json!({}),
            )
            .await?;
        let new_sid = new_sess
            .pointer("/data/introduceSession/id")
            .and_then(|v| v.as_str())
            .ok_or_else(|| NexusError::Network("Failed to open recovery DropMail session".into()))?
            .to_string();

        let restored = self
            .dropmail_graphql(
                "mutation($input: RestoreAddressInput!) { restoreAddress(input: $input) { id address restoreKey } }",
                json!({
                    "input": {
                        "sessionId": new_sid,
                        "mailAddress": address,
                        "restoreKey": secret.restore_key,
                    }
                }),
            )
            .await?;

        let addr_node = restored.pointer("/data/restoreAddress").ok_or_else(|| {
            NexusError::Auth("DropMail could not restore expired address.".into())
        })?;
        if addr_node.is_null() {
            return Err(NexusError::Auth(
                "DropMail rejected restoreKey for this address.".into(),
            ));
        }
        secret.session_id = new_sid;
        if let Some(aid) = addr_node.get("id").and_then(|v| v.as_str()) {
            secret.remote_address_id = aid.to_string();
        }
        if let Some(rk) = addr_node.get("restoreKey").and_then(|v| v.as_str()) {
            if !rk.is_empty() {
                secret.restore_key = rk.to_string();
            }
        }
        Ok(())
    }

    async fn dropmail_sync_messages(
        &self,
        address: &str,
        secret: &mut MailboxSecret,
        known_remote_ids: &HashSet<String>,
    ) -> NexusResult<(Vec<RemoteMessageListing>, Vec<RemoteFullMessage>, bool)> {
        let mut secret_updated = false;
        if secret.session_id.is_empty() {
            self.dropmail_restore_session(address, secret).await?;
            secret_updated = true;
        }

        let query = r#"
            query($id: ID!) {
              session(id: $id) {
                id
                mails {
                  id
                  rawSize
                  fromAddr
                  toAddr
                  headerFrom
                  headerSubject
                  text
                  html
                  receivedAt
                  attachments {
                    id
                    name
                    mime
                    rawSize
                    downloadUrl
                    raw
                  }
                }
              }
            }
        "#;

        let mut payload = self
            .dropmail_graphql(query, json!({ "id": secret.session_id }))
            .await?;
        if payload
            .pointer("/data/session")
            .map(|v| v.is_null())
            .unwrap_or(true)
        {
            // Session expired! Seamlessly restore exact address via cryptographic restoreKey!
            self.dropmail_restore_session(address, secret).await?;
            secret_updated = true;
            payload = self
                .dropmail_graphql(query, json!({ "id": secret.session_id }))
                .await?;
        }

        let mails = payload
            .pointer("/data/session/mails")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default();

        let mut listings = Vec::with_capacity(mails.len());
        let mut new_full = Vec::new();

        for m in mails {
            let Some(rid) = m.get("id").and_then(|v| v.as_str()) else {
                continue;
            };
            let to_addr = m
                .get("toAddr")
                .and_then(|v| v.as_str())
                .unwrap_or(address)
                .to_string();
            if !to_addr.eq_ignore_ascii_case(address) {
                continue;
            }
            let header_from = m.get("headerFrom").and_then(|v| v.as_str()).unwrap_or("");
            let (parsed_name, parsed_addr) = parse_single_mailbox(header_from);
            let from_addr = if !parsed_addr.is_empty() {
                parsed_addr
            } else {
                m.get("fromAddr")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string()
            };
            let raw_subj = decode_rfc2047(
                m.get("headerSubject")
                    .and_then(|v| v.as_str())
                    .unwrap_or(""),
            );
            let subject = if raw_subj.trim().is_empty() {
                "(No Subject)".to_string()
            } else {
                raw_subj.trim().to_string()
            };
            let text_body = m
                .get("text")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let html_body = m
                .get("html")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let received_at = m
                .get("receivedAt")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string())
                .unwrap_or_else(|| Utc::now().to_rfc3339());
            let size_bytes = m.get("rawSize").and_then(|v| v.as_u64()).unwrap_or(0);

            let intro: String = text_body
                .split_whitespace()
                .collect::<Vec<_>>()
                .join(" ")
                .chars()
                .take(140)
                .collect();

            listings.push(RemoteMessageListing {
                remote_id: rid.to_string(),
                from_name: parsed_name.clone(),
                from_address: from_addr.clone(),
                to_address: to_addr.clone(),
                subject: subject.clone(),
                intro,
                received_at: received_at.clone(),
                size_bytes,
                is_seen: false,
            });

            if !known_remote_ids.contains(rid) {
                let mut remote_attachments = Vec::new();
                if let Some(atts) = m.get("attachments").and_then(|v| v.as_array()) {
                    for (idx, a) in atts.iter().enumerate() {
                        let raw_name = a
                            .get("name")
                            .and_then(|v| v.as_str())
                            .unwrap_or("attachment.bin");
                        let (safe_name, is_dangerous) = sanitize_attachment_filename(raw_name);
                        remote_attachments.push(RemoteAttachmentDescriptor {
                            id: a
                                .get("id")
                                .and_then(|v| v.as_str())
                                .map(|s| s.to_string())
                                .unwrap_or_else(|| format!("att-{}", idx + 1)),
                            filename: safe_name,
                            mime_type: a
                                .get("mime")
                                .and_then(|v| v.as_str())
                                .unwrap_or("application/octet-stream")
                                .to_string(),
                            size_bytes: a.get("rawSize").and_then(|v| v.as_u64()).unwrap_or(0),
                            download_url: a
                                .get("downloadUrl")
                                .and_then(|v| v.as_str())
                                .map(|s| s.to_string()),
                            inline_base64: a
                                .get("raw")
                                .and_then(|v| v.as_str())
                                .map(|s| s.to_string()),
                            is_dangerous_executable: is_dangerous,
                        });
                    }
                }
                let raw_headers = format!(
                    "From: {}\r\nTo: {}\r\nSubject: {}\r\nDate: {}",
                    header_from, to_addr, subject, received_at
                );
                new_full.push(RemoteFullMessage {
                    remote_id: rid.to_string(),
                    from_name: parsed_name,
                    from_address: from_addr,
                    to_address: to_addr,
                    subject,
                    received_at,
                    size_bytes,
                    raw_headers,
                    text_body,
                    html_body,
                    remote_attachments,
                    inline_attachments: Vec::new(),
                });
            }
        }

        Ok((listings, new_full, secret_updated))
    }

    async fn dropmail_delete_address(&self, secret: &MailboxSecret) -> NexusResult<(bool, String)> {
        if secret.remote_address_id.is_empty() {
            return Ok((false, "No DropMail address ID recorded.".into()));
        }
        let payload = self
            .dropmail_graphql(
                "mutation($input: DeleteAddressInput!) { deleteAddress(input: $input) }",
                json!({ "input": { "addressId": secret.remote_address_id } }),
            )
            .await?;
        let ok = payload
            .pointer("/data/deleteAddress")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        Ok((
            ok,
            if ok {
                "DropMail address permanently deleted remotely.".into()
            } else {
                "DropMail session had already expired remotely.".into()
            },
        ))
    }

    // =========================================================================
    // 3. GUERRILLA MAIL ADAPTER
    // =========================================================================

    async fn guerrilla_probe_domains(&self) -> NexusResult<Vec<DomainOption>> {
        self.pace_provider("guerrilla").await;
        let resp = self
            .http
            .get(&self.endpoints.guerrilla_ajax)
            .query(&[
                ("f", "get_email_address"),
                ("ip", "127.0.0.1"),
                ("agent", "NEXUS_Desktop"),
            ])
            .timeout(Duration::from_secs(8))
            .send()
            .await
            .map_err(|e| {
                NexusError::Network(format!(
                    "Guerrilla Mail unreachable: {}",
                    crate::error::net(&e)
                ))
            })?;

        if !resp.status().is_success() {
            return Err(NexusError::Network(format!(
                "Guerrilla Mail returned HTTP {}",
                resp.status()
            )));
        }
        let data: Value = resp.json().await?;
        let email = data
            .get("email_addr")
            .and_then(|v| v.as_str())
            .ok_or_else(|| NexusError::Network("Missing email_addr from Guerrilla Mail".into()))?;
        let domain = email
            .split_once('@')
            .map(|(_, d)| d.to_ascii_lowercase())
            .unwrap_or_else(|| "sharklasers.com".into());

        // Immediately release probe session politely
        if let Some(sid) = data.get("sid_token").and_then(|v| v.as_str()) {
            let _ = self
                .http
                .get(&self.endpoints.guerrilla_ajax)
                .query(&[
                    ("f", "forget_me"),
                    ("email_addr", email),
                    ("sid_token", sid),
                ])
                .timeout(Duration::from_secs(4))
                .send()
                .await;
        }

        Ok(vec![DomainOption {
            id: format!("guerrilla:{}", domain),
            domain,
            provider_id: "guerrilla".into(),
            provider_name: "Guerrilla Mail".into(),
            supports_custom_username: true,
            is_private_domain: false,
            is_public_inbox: false,
            radar_listed: false, // annotated centrally by discover_provider_domains
            expires_at: None,
        }])
    }

    async fn guerrilla_create_mailbox(
        &self,
        custom_username: Option<&str>,
    ) -> NexusResult<ProvisionedMailbox> {
        self.pace_provider("guerrilla").await;
        let init_resp = self
            .http
            .get(&self.endpoints.guerrilla_ajax)
            .query(&[
                ("f", "get_email_address"),
                ("ip", "127.0.0.1"),
                ("agent", "NEXUS_Desktop"),
            ])
            .timeout(Duration::from_secs(10))
            .send()
            .await
            .map_err(|e| {
                NexusError::Network(format!("Guerrilla init failed: {}", crate::error::net(&e)))
            })?;

        if !init_resp.status().is_success() {
            return Err(NexusError::Network(format!(
                "Guerrilla Mail returned HTTP {}",
                init_resp.status()
            )));
        }
        let init_json: Value = init_resp.json().await?;
        let mut sid_token = init_json
            .get("sid_token")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();

        let target_user = match custom_username {
            Some(u) => u.to_string(),
            None => generate_csprng_username(11),
        };

        self.pace_provider("guerrilla").await;
        let set_resp = self
            .http
            .get(&self.endpoints.guerrilla_ajax)
            .query(&[
                ("f", "set_email_user"),
                ("email_user", target_user.as_str()),
                ("lang", "en"),
                ("sid_token", sid_token.as_str()),
            ])
            .timeout(Duration::from_secs(10))
            .send()
            .await
            .map_err(|e| {
                NexusError::Network(format!(
                    "Guerrilla set_email_user failed: {}",
                    crate::error::net(&e)
                ))
            })?;

        if !set_resp.status().is_success() {
            return Err(NexusError::Network(format!(
                "Guerrilla set_email_user returned HTTP {}",
                set_resp.status()
            )));
        }

        let set_json: Value = set_resp.json().await?;
        if let Some(new_sid) = set_json.get("sid_token").and_then(|v| v.as_str()) {
            if !new_sid.is_empty() {
                sid_token = new_sid.to_string();
            }
        }
        let verified_address = set_json
            .get("email_addr")
            .and_then(|v| v.as_str())
            .ok_or_else(|| NexusError::Network("Guerrilla did not confirm email_addr".into()))?
            .to_ascii_lowercase();
        let (local, dom) = verified_address
            .split_once('@')
            .ok_or_else(|| NexusError::Network("Malformed Guerrilla email_addr".into()))?;

        Ok(ProvisionedMailbox {
            address: verified_address.clone(),
            local_part: local.to_string(),
            domain: dom.to_string(),
            provider_id: "guerrilla".into(),
            provider_name: "Guerrilla Mail".into(),
            remote_account_id: local.to_string(),
            retention_label: "60-minute message retention".into(),
            expires_at: None,
            capabilities: Self::capabilities_for("guerrilla"),
            secret: MailboxSecret {
                password: String::new(),
                auth_token: sid_token,
                session_id: String::new(),
                restore_key: String::new(),
                remote_address_id: verified_address,
            },
        })
    }

    async fn guerrilla_sync_messages(
        &self,
        local_part: &str,
        secret: &mut MailboxSecret,
        known_remote_ids: &HashSet<String>,
    ) -> NexusResult<(Vec<RemoteMessageListing>, Vec<RemoteFullMessage>, bool)> {
        let mut secret_updated = false;
        // Ensure session is bound to the exact local_part
        self.pace_provider("guerrilla").await;
        let bind_resp = self
            .http
            .get(&self.endpoints.guerrilla_ajax)
            .query(&[
                ("f", "set_email_user"),
                ("email_user", local_part),
                ("lang", "en"),
                ("sid_token", secret.auth_token.as_str()),
            ])
            .timeout(Duration::from_secs(10))
            .send()
            .await
            .map_err(|e| {
                NexusError::Network(format!(
                    "Guerrilla session bind failed: {}",
                    crate::error::net(&e)
                ))
            })?;
        if !bind_resp.status().is_success() {
            return Err(NexusError::Network(format!(
                "Guerrilla returned HTTP {}",
                bind_resp.status()
            )));
        }
        let bind_json: Value = bind_resp.json().await?;
        if let Some(new_sid) = bind_json.get("sid_token").and_then(|v| v.as_str()) {
            if !new_sid.is_empty() && new_sid != secret.auth_token {
                secret.auth_token = new_sid.to_string();
                secret_updated = true;
            }
        }
        let bound_addr = bind_json
            .get("email_addr")
            .and_then(|v| v.as_str())
            .unwrap_or(&secret.remote_address_id)
            .to_string();

        self.pace_provider("guerrilla").await;
        let list_resp = self
            .http
            .get(&self.endpoints.guerrilla_ajax)
            .query(&[
                ("f", "get_email_list"),
                ("offset", "0"),
                ("sid_token", secret.auth_token.as_str()),
            ])
            .timeout(Duration::from_secs(10))
            .send()
            .await
            .map_err(|e| {
                NexusError::Network(format!("Guerrilla list failed: {}", crate::error::net(&e)))
            })?;
        let list_json: Value = list_resp.json().await?;
        let arr = list_json
            .get("list")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default();

        let mut listings = Vec::new();
        let mut new_full = Vec::new();

        for item in arr {
            let rid = match item.get("mail_id") {
                Some(Value::String(s)) => s.clone(),
                Some(Value::Number(n)) => n.to_string(),
                _ => continue,
            };
            let mail_from_raw = item.get("mail_from").and_then(|v| v.as_str()).unwrap_or("");
            // Skip Guerrilla's built-in welcome promo message (`no-reply@guerrillamail.com` id `1`)
            if rid == "1" && mail_from_raw.contains("guerrillamail.com") {
                continue;
            }
            let (parsed_from_name, parsed_from_addr) = parse_single_mailbox(mail_from_raw);
            let mail_from = if !parsed_from_addr.is_empty() {
                parsed_from_addr
            } else {
                mail_from_raw.trim().to_string()
            };
            let raw_subj = decode_rfc2047(
                item.get("mail_subject")
                    .and_then(|v| v.as_str())
                    .unwrap_or(""),
            );
            let subject = if raw_subj.trim().is_empty() {
                "(No Subject)".to_string()
            } else {
                raw_subj.trim().to_string()
            };
            let excerpt = item
                .get("mail_excerpt")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let ts_epoch = item
                .get("mail_timestamp")
                .and_then(|v| {
                    v.as_str()
                        .and_then(|s| s.parse::<i64>().ok())
                        .or_else(|| v.as_i64())
                })
                .unwrap_or_else(|| Utc::now().timestamp());
            let received_at = chrono::DateTime::from_timestamp(ts_epoch, 0)
                .map(|dt| dt.to_rfc3339())
                .unwrap_or_else(|| Utc::now().to_rfc3339());

            listings.push(RemoteMessageListing {
                remote_id: rid.clone(),
                from_name: parsed_from_name.clone(),
                from_address: mail_from.clone(),
                to_address: bound_addr.clone(),
                subject: subject.clone(),
                intro: excerpt,
                received_at: received_at.clone(),
                size_bytes: 0,
                is_seen: item.get("mail_read").and_then(|v| v.as_str()) == Some("1"),
            });

            if !known_remote_ids.contains(&rid) {
                self.pace_provider("guerrilla").await;
                if let Ok(fresp) = self
                    .http
                    .get(&self.endpoints.guerrilla_ajax)
                    .query(&[
                        ("f", "fetch_email"),
                        ("email_id", rid.as_str()),
                        ("sid_token", secret.auth_token.as_str()),
                    ])
                    .timeout(Duration::from_secs(10))
                    .send()
                    .await
                {
                    if let Ok(fjson) = fresp.json::<Value>().await {
                        let body_html = fjson
                            .get("mail_body")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string();
                        new_full.push(RemoteFullMessage {
                            remote_id: rid,
                            from_name: parsed_from_name,
                            from_address: mail_from.clone(),
                            to_address: bound_addr.clone(),
                            subject: subject.clone(),
                            received_at: received_at.clone(),
                            size_bytes: body_html.len() as u64,
                            raw_headers: format!(
                                "From: {}\r\nTo: {}\r\nSubject: {}\r\nDate: {}",
                                mail_from_raw, bound_addr, subject, received_at
                            ),
                            text_body: String::new(),
                            html_body: body_html,
                            remote_attachments: Vec::new(),
                            inline_attachments: Vec::new(),
                        });
                    }
                }
            }
        }

        Ok((listings, new_full, secret_updated))
    }

    async fn guerrilla_delete_message(
        &self,
        remote_msg_id: &str,
        secret: &MailboxSecret,
    ) -> NexusResult<bool> {
        self.pace_provider("guerrilla").await;
        let resp = self
            .http
            .get(&self.endpoints.guerrilla_ajax)
            .query(&[
                ("f", "del_email"),
                ("email_ids[]", remote_msg_id),
                ("sid_token", secret.auth_token.as_str()),
            ])
            .timeout(Duration::from_secs(8))
            .send()
            .await
            .map_err(|e| {
                NexusError::Network(format!(
                    "Guerrilla delete failed: {}",
                    crate::error::net(&e)
                ))
            })?;
        Ok(resp.status().is_success())
    }

    async fn guerrilla_forget_address(
        &self,
        address: &str,
        secret: &MailboxSecret,
    ) -> NexusResult<(bool, String)> {
        self.pace_provider("guerrilla").await;
        let resp = self
            .http
            .get(&self.endpoints.guerrilla_ajax)
            .query(&[
                ("f", "forget_me"),
                ("email_addr", address),
                ("sid_token", secret.auth_token.as_str()),
            ])
            .timeout(Duration::from_secs(8))
            .send()
            .await
            .map_err(|e| {
                NexusError::Network(format!(
                    "Guerrilla forget_me failed: {}",
                    crate::error::net(&e)
                ))
            })?;
        Ok((
            resp.status().is_success(),
            "Guerrilla Mail session released remotely.".into(),
        ))
    }

    // =========================================================================
    // 4. MAILDROP.CC ADAPTER (Opt-In Public Tokenless Fallback)
    // =========================================================================

    async fn maildrop_probe_domains(&self) -> NexusResult<Vec<DomainOption>> {
        self.pace_provider("maildrop").await;
        let resp = self
            .http
            .post(&self.endpoints.maildrop_graphql)
            .header("Content-Type", "application/json")
            .json(&json!({ "query": "query { status }" }))
            .timeout(Duration::from_secs(8))
            .send()
            .await
            .map_err(|e| {
                NexusError::Network(format!("Maildrop unreachable: {}", crate::error::net(&e)))
            })?;

        if !resp.status().is_success() {
            return Err(NexusError::Network(format!(
                "Maildrop returned HTTP {}",
                resp.status()
            )));
        }
        Ok(vec![DomainOption {
            id: "maildrop:maildrop.cc".into(),
            domain: "maildrop.cc".into(),
            provider_id: "maildrop".into(),
            provider_name: "Maildrop (Public)".into(),
            supports_custom_username: true,
            is_private_domain: false,
            is_public_inbox: true,
            radar_listed: false, // annotated centrally by discover_provider_domains
            expires_at: None,
        }])
    }

    async fn maildrop_create_mailbox(
        &self,
        custom_username: Option<&str>,
    ) -> NexusResult<ProvisionedMailbox> {
        let _ = self.discover_provider_domains("maildrop").await?;
        let local = match custom_username {
            Some(u) => u.to_string(),
            // Use higher entropy (15 chars) for tokenless public Maildrop inboxes
            None => generate_csprng_username(15),
        };
        let address = format!("{}@maildrop.cc", local);
        Ok(ProvisionedMailbox {
            address,
            local_part: local.clone(),
            domain: "maildrop.cc".into(),
            provider_id: "maildrop".into(),
            provider_name: "Maildrop (Public)".into(),
            remote_account_id: local,
            retention_label: "24h idle expiry • Public inbox (no password)".into(),
            expires_at: None,
            capabilities: Self::capabilities_for("maildrop"),
            secret: MailboxSecret::default(),
        })
    }

    async fn maildrop_sync_messages(
        &self,
        local_part: &str,
        known_remote_ids: &HashSet<String>,
    ) -> NexusResult<(Vec<RemoteMessageListing>, Vec<RemoteFullMessage>, bool)> {
        self.pace_provider("maildrop").await;
        let resp = self
            .http
            .post(&self.endpoints.maildrop_graphql)
            .header("Content-Type", "application/json")
            .json(&json!({
                "query": "query($m: String!) { inbox(mailbox: $m) { id headerfrom subject date } }",
                "variables": { "m": local_part }
            }))
            .timeout(Duration::from_secs(10))
            .send()
            .await
            .map_err(|e| {
                NexusError::Network(format!("Maildrop sync failed: {}", crate::error::net(&e)))
            })?;

        if !resp.status().is_success() {
            return Err(NexusError::Network(format!(
                "Maildrop returned HTTP {}",
                resp.status()
            )));
        }
        let body: Value = resp.json().await?;
        let items = body
            .pointer("/data/inbox")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default();

        let address = format!("{}@maildrop.cc", local_part);
        let mut listings = Vec::with_capacity(items.len());
        let mut new_full = Vec::new();

        for it in items {
            let Some(rid) = it.get("id").and_then(|v| v.as_str()) else {
                continue;
            };
            let hfrom = it.get("headerfrom").and_then(|v| v.as_str()).unwrap_or("");
            let (fname, faddr) = parse_single_mailbox(hfrom);
            let subj = it
                .get("subject")
                .and_then(|v| v.as_str())
                .unwrap_or("(No Subject)")
                .to_string();
            let dt = it
                .get("date")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string())
                .unwrap_or_else(|| Utc::now().to_rfc3339());

            listings.push(RemoteMessageListing {
                remote_id: rid.to_string(),
                from_name: fname.clone(),
                from_address: faddr.clone(),
                to_address: address.clone(),
                subject: subj.clone(),
                intro: String::new(),
                received_at: dt.clone(),
                size_bytes: 0,
                is_seen: false,
            });

            if !known_remote_ids.contains(rid) {
                self.pace_provider("maildrop").await;
                if let Ok(mresp) = self
                    .http
                    .post(&self.endpoints.maildrop_graphql)
                    .header("Content-Type", "application/json")
                    .json(&json!({
                        "query": "query($m: String!, $id: String!) { message(mailbox: $m, id: $id) { id headerfrom subject date data html } }",
                        "variables": { "m": local_part, "id": rid }
                    }))
                    .timeout(Duration::from_secs(10))
                    .send()
                    .await
                {
                    if let Ok(mjson) = mresp.json::<Value>().await {
                        if let Some(mobj) = mjson.pointer("/data/message") {
                            let raw_eml = mobj
                                .get("data")
                                .and_then(|v| v.as_str())
                                .unwrap_or("");
                            let html = mobj
                                .get("html")
                                .and_then(|v| v.as_str())
                                .unwrap_or("")
                                .to_string();
                            let parsed_mime = crate::tempmail::mime::parse_raw_mime(raw_eml.as_bytes());
                            new_full.push(RemoteFullMessage {
                                remote_id: rid.to_string(),
                                from_name: fname,
                                from_address: faddr,
                                to_address: address.clone(),
                                subject: subj,
                                received_at: dt,
                                size_bytes: raw_eml.len() as u64,
                                raw_headers: parsed_mime.raw_headers,
                                text_body: parsed_mime.text_body,
                                html_body: if !html.is_empty() {
                                    html
                                } else {
                                    parsed_mime.html_body
                                },
                                remote_attachments: Vec::new(),
                                inline_attachments: Vec::new(),
                            });
                        }
                    }
                }
            }
        }

        Ok((listings, new_full, false))
    }

    async fn maildrop_delete_message(
        &self,
        local_part: &str,
        remote_msg_id: &str,
    ) -> NexusResult<bool> {
        self.pace_provider("maildrop").await;
        let resp = self
            .http
            .post(&self.endpoints.maildrop_graphql)
            .header("Content-Type", "application/json")
            .json(&json!({
                "query": "mutation($m: String!, $id: String!) { delete(mailbox: $m, id: $id) }",
                "variables": { "m": local_part, "id": remote_msg_id }
            }))
            .timeout(Duration::from_secs(8))
            .send()
            .await
            .map_err(|e| {
                NexusError::Network(format!("Maildrop delete failed: {}", crate::error::net(&e)))
            })?;
        let body: Value = resp.json().await?;
        Ok(body
            .pointer("/data/delete")
            .and_then(|v| v.as_bool())
            .unwrap_or(false))
    }

    // =====================================================================
    // Temp-Mail.io (api.internal.temp-mail.io v3) — fresh rotating domains
    // =====================================================================

    /// Reads the optionally-stored TempMail.lol free-account API key from the sealed keyring.
    pub fn tempmail_lol_api_key(&self) -> Option<String> {
        self.keyring
            .get_secret("provider_api_key:tempmail_lol")
            .ok()
            .flatten()
            .map(|z| z.to_string())
            .filter(|s| !s.trim().is_empty())
    }

    /// Blocklist Radar deliverability helper: true when any cached domain is unlisted.
    pub fn provider_has_clean_domain(&self, provider_id: &str) -> bool {
        self.radar_deliverability_group(provider_id) == 0
    }

    /// Radar group used for Auto-mode ordering:
    /// 0 = has at least one unlisted (radar-clean) domain,
    /// 1 = unknown (no domains cached yet — never demoted below listed-only),
    /// 2 = every cached domain is on public blocklists.
    pub fn radar_deliverability_group(&self, provider_id: &str) -> u8 {
        let guard = self.circuits.lock().unwrap_or_else(|p| p.into_inner());
        match guard.get(provider_id) {
            Some(t) if !t.cached_domains.is_empty() => {
                if t.cached_domains.iter().any(|d| !d.radar_listed) {
                    0
                } else {
                    2
                }
            }
            _ => 1,
        }
    }

    async fn tempmail_io_probe_domains(&self) -> NexusResult<Vec<DomainOption>> {
        self.pace_provider("temp_mail_io").await;
        let resp = self
            .http
            .get(format!(
                "{}/api/v3/domains",
                self.endpoints.temp_mail_io_api
            ))
            .timeout(Duration::from_secs(8))
            .send()
            .await
            .map_err(|e| {
                NexusError::Network(format!(
                    "Temp-Mail.io unreachable: {}",
                    crate::error::net(&e)
                ))
            })?;
        if !resp.status().is_success() {
            return Err(NexusError::Network(format!(
                "Temp-Mail.io returned HTTP {}",
                resp.status()
            )));
        }
        let data: Value = resp.json().await?;
        let mut out = Vec::new();
        if let Some(items) = data.get("domains").and_then(|v| v.as_array()) {
            for it in items {
                let name = it
                    .get("name")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim()
                    .to_ascii_lowercase();
                if name.is_empty() || !name.contains('.') {
                    continue;
                }
                // Only advertise genuinely public domains; premium types require subscriptions
                let dtype = it
                    .get("type")
                    .and_then(|v| v.as_str())
                    .unwrap_or("public")
                    .to_ascii_lowercase();
                if dtype != "public" {
                    continue;
                }
                out.push(DomainOption {
                    id: format!("temp_mail_io:{}", name),
                    domain: name,
                    provider_id: "temp_mail_io".into(),
                    provider_name: "Temp-Mail.io (Fresh Pool)".into(),
                    supports_custom_username: false,
                    is_private_domain: false,
                    is_public_inbox: false,
                    radar_listed: false, // annotated centrally by discover_provider_domains
                    expires_at: None,
                });
            }
        }
        if out.is_empty() {
            return Err(NexusError::Network(
                "Temp-Mail.io returned no public domains".into(),
            ));
        }
        Ok(out)
    }

    async fn tempmail_io_create_mailbox(
        &self,
        domain: Option<&str>,
    ) -> NexusResult<ProvisionedMailbox> {
        self.pace_provider("temp_mail_io").await;
        let mut payload = json!({ "min_name_length": 10, "max_name_length": 14 });
        if let Some(d) = domain {
            payload["domain"] = json!(d.trim().trim_start_matches('@').to_ascii_lowercase());
        }
        let resp = self
            .http
            .post(format!(
                "{}/api/v3/email/new",
                self.endpoints.temp_mail_io_api
            ))
            .header("Content-Type", "application/json")
            .json(&payload)
            .timeout(Duration::from_secs(14))
            .send()
            .await
            .map_err(|e| {
                NexusError::Network(format!(
                    "Temp-Mail.io create failed: {}",
                    crate::error::net(&e)
                ))
            })?;
        if !resp.status().is_success() {
            return Err(NexusError::Network(format!(
                "Temp-Mail.io create returned HTTP {}",
                resp.status()
            )));
        }
        let data: Value = resp.json().await.map_err(|e| {
            NexusError::Network(format!("Temp-Mail.io malformed create JSON: {}", e))
        })?;
        let address = data
            .get("email")
            .and_then(|v| v.as_str())
            .ok_or_else(|| NexusError::Network("Temp-Mail.io did not return an email".into()))?
            .trim()
            .to_ascii_lowercase();
        let token = data
            .get("token")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let (local, dom) = address
            .split_once('@')
            .ok_or_else(|| NexusError::Network("Malformed Temp-Mail.io address".into()))?;

        Ok(ProvisionedMailbox {
            address: address.clone(),
            local_part: local.to_string(),
            domain: dom.to_string(),
            provider_id: "temp_mail_io".into(),
            provider_name: "Temp-Mail.io (Fresh Pool)".into(),
            remote_account_id: address.clone(),
            retention_label: "Rotating fresh-domain pool • token-sealed inbox".into(),
            expires_at: None,
            capabilities: Self::capabilities_for("temp_mail_io"),
            secret: MailboxSecret {
                password: String::new(),
                auth_token: token,
                session_id: String::new(),
                restore_key: String::new(),
                remote_address_id: local.to_string(),
            },
        })
    }

    async fn tempmail_io_sync_messages(
        &self,
        address: &str,
        _secret: &mut MailboxSecret,
        known_remote_ids: &HashSet<String>,
    ) -> NexusResult<(Vec<RemoteMessageListing>, Vec<RemoteFullMessage>, bool)> {
        self.pace_provider("temp_mail_io").await;
        let resp = self
            .http
            .get(format!(
                "{}/api/v3/email/{}/messages",
                self.endpoints.temp_mail_io_api, address
            ))
            .timeout(Duration::from_secs(12))
            .send()
            .await
            .map_err(|e| {
                NexusError::Network(format!(
                    "Temp-Mail.io sync failed: {}",
                    crate::error::net(&e)
                ))
            })?;
        if !resp.status().is_success() {
            return Err(NexusError::Network(format!(
                "Temp-Mail.io sync returned HTTP {}",
                resp.status()
            )));
        }
        let data: Value = resp.json().await?;
        let items = data.as_array().cloned().unwrap_or_default();

        let mut listings = Vec::with_capacity(items.len());
        let mut new_full = Vec::new();

        for it in items {
            let Some(rid) = it.get("id").and_then(|v| v.as_str()).map(|s| s.to_string()) else {
                continue;
            };
            let raw_from = it.get("from").and_then(|v| v.as_str()).unwrap_or("");
            let (fname, faddr) = parse_single_mailbox(raw_from);
            let subj = decode_rfc2047(it.get("subject").and_then(|v| v.as_str()).unwrap_or(""));
            let to_addr = it
                .get("to")
                .and_then(|v| v.as_str())
                .unwrap_or(address)
                .to_string();
            let created = it
                .get("created_at")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            let received_at = if created.is_empty() {
                Utc::now().to_rfc3339()
            } else {
                created
            };
            let text = it
                .get("body_text")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let html = it
                .get("body_html")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let size_bytes = (text.len() + html.len()) as u64;
            let intro: String = text.chars().take(140).collect();
            let is_new = !known_remote_ids.contains(&rid);

            listings.push(RemoteMessageListing {
                remote_id: rid.clone(),
                from_name: fname.clone(),
                from_address: faddr.clone(),
                to_address: to_addr.clone(),
                subject: subj.clone(),
                intro,
                received_at: received_at.clone(),
                size_bytes,
                is_seen: !is_new,
            });

            if is_new {
                let mut remote_attachments = Vec::new();
                if let Some(atts) = it.get("attachments").and_then(|v| v.as_array()) {
                    for a in atts {
                        let raw_name = a
                            .get("filename")
                            .and_then(|v| v.as_str())
                            .or_else(|| a.get("name").and_then(|v| v.as_str()))
                            .unwrap_or("attachment.bin");
                        let (clean_name, is_dangerous) = sanitize_attachment_filename(raw_name);
                        let aid = a
                            .get("id")
                            .and_then(|v| v.as_str())
                            .map(|s| s.to_string())
                            .unwrap_or_else(|| rid.clone());
                        let size = a.get("size").and_then(|v| v.as_u64()).unwrap_or_else(|| {
                            a.get("bytes").and_then(|v| v.as_u64()).unwrap_or(0)
                        });
                        let mime = a
                            .get("mime")
                            .and_then(|v| v.as_str())
                            .or_else(|| a.get("mime_type").and_then(|v| v.as_str()))
                            .unwrap_or("application/octet-stream")
                            .to_string();
                        remote_attachments.push(RemoteAttachmentDescriptor {
                            id: aid,
                            filename: clean_name,
                            mime_type: mime,
                            size_bytes: size,
                            download_url: None,
                            inline_base64: None,
                            is_dangerous_executable: is_dangerous,
                        });
                    }
                }
                new_full.push(RemoteFullMessage {
                    remote_id: rid,
                    from_name: fname,
                    from_address: faddr,
                    to_address: to_addr,
                    subject: subj,
                    received_at,
                    size_bytes,
                    raw_headers: String::new(),
                    text_body: text,
                    html_body: html,
                    remote_attachments,
                    inline_attachments: Vec::new(),
                });
            }
        }

        Ok((listings, new_full, false))
    }

    async fn tempmail_io_delete_mailbox(
        &self,
        address: &str,
        secret: &mut MailboxSecret,
    ) -> NexusResult<(bool, String)> {
        self.pace_provider("temp_mail_io").await;
        let resp = self
            .http
            .delete(format!(
                "{}/api/v3/email/{}",
                self.endpoints.temp_mail_io_api, address
            ))
            .header("Content-Type", "application/json")
            .json(&json!({ "token": secret.auth_token }))
            .timeout(Duration::from_secs(10))
            .send()
            .await
            .map_err(|e| {
                NexusError::Network(format!(
                    "Temp-Mail.io delete failed: {}",
                    crate::error::net(&e)
                ))
            })?;
        let status = resp.status();
        if status.is_success() {
            Ok((true, "Remote Temp-Mail.io inbox deleted upstream.".into()))
        } else if status.as_u16() == 404 {
            Ok((
                true,
                "Remote Temp-Mail.io inbox already expired upstream.".into(),
            ))
        } else {
            Ok((
                false,
                format!("Temp-Mail.io delete returned HTTP {}", status),
            ))
        }
    }

    // =====================================================================
    // TempMail.plus (tempmail.plus /api/mails) — stateless public inboxes
    // =====================================================================

    const TEMPMAIL_PLUS_DOMAINS: [&'static str; 5] = [
        "mailto.plus",
        "fexpost.com",
        "fexbox.org",
        "fexbox.ws",
        "fexmall.com",
    ];

    async fn tempmail_plus_probe_domains(&self) -> NexusResult<Vec<DomainOption>> {
        self.pace_provider("tempmail_plus").await;
        // The listing endpoint is the provider's liveness probe — a stateless
        // service has nothing else to discover.
        let resp = self
            .http
            .get(format!("{}/api/mails/", self.endpoints.tempmail_plus_api))
            .query(&[
                ("email", "nexus-radar-probe@mailto.plus"),
                ("first_id", "0"),
            ])
            .timeout(Duration::from_secs(8))
            .send()
            .await
            .map_err(|e| {
                NexusError::Network(format!(
                    "TempMail.plus unreachable: {}",
                    crate::error::net(&e)
                ))
            })?;
        if !resp.status().is_success() {
            return Err(NexusError::Network(format!(
                "TempMail.plus returned HTTP {}",
                resp.status()
            )));
        }
        let data: Value = resp.json().await?;
        if data.get("result").and_then(|v| v.as_bool()) != Some(true) {
            return Err(NexusError::Network(
                "TempMail.plus listing endpoint returned an unexpected envelope".into(),
            ));
        }

        Ok(Self::TEMPMAIL_PLUS_DOMAINS
            .iter()
            .map(|d| DomainOption {
                id: format!("tempmail_plus:{}", d),
                domain: d.to_string(),
                provider_id: "tempmail_plus".into(),
                provider_name: "TempMail.plus (Public)".into(),
                supports_custom_username: true,
                is_private_domain: false,
                is_public_inbox: true,
                radar_listed: false, // annotated centrally by discover_provider_domains
                expires_at: None,
            })
            .collect())
    }

    async fn tempmail_plus_create_mailbox(
        &self,
        custom_username: Option<&str>,
        domain: Option<&str>,
    ) -> NexusResult<ProvisionedMailbox> {
        let dom = match domain {
            Some(d) => {
                let d = d.trim().trim_start_matches('@').to_ascii_lowercase();
                if !Self::TEMPMAIL_PLUS_DOMAINS.contains(&d.as_str()) {
                    return Err(NexusError::Validation(format!(
                        "'{}' is not a TempMail.plus domain. Allowed: {}.",
                        d,
                        Self::TEMPMAIL_PLUS_DOMAINS.join(", ")
                    )));
                }
                d
            }
            None => "mailto.plus".to_string(),
        };
        let local = match custom_username {
            Some(u) => u.to_string(),
            // Higher entropy for tokenless public inboxes (same policy as Maildrop)
            None => generate_csprng_username(14),
        };
        let address = format!("{}@{}", local, dom);
        let _ = self.discover_provider_domains("tempmail_plus").await.ok();

        Ok(ProvisionedMailbox {
            address: address.clone(),
            local_part: local.clone(),
            domain: dom,
            provider_id: "tempmail_plus".into(),
            provider_name: "TempMail.plus (Public)".into(),
            remote_account_id: address,
            retention_label: "Stateless public inbox • unlimited alias lifespan".into(),
            expires_at: None,
            capabilities: Self::capabilities_for("tempmail_plus"),
            secret: MailboxSecret::default(),
        })
    }

    async fn tempmail_plus_sync_messages(
        &self,
        address: &str,
        known_remote_ids: &HashSet<String>,
    ) -> NexusResult<(Vec<RemoteMessageListing>, Vec<RemoteFullMessage>, bool)> {
        self.pace_provider("tempmail_plus").await;
        let resp = self
            .http
            .get(format!("{}/api/mails/", self.endpoints.tempmail_plus_api))
            .query(&[("email", address), ("first_id", "0")])
            .timeout(Duration::from_secs(12))
            .send()
            .await
            .map_err(|e| {
                NexusError::Network(format!(
                    "TempMail.plus sync failed: {}",
                    crate::error::net(&e)
                ))
            })?;
        if !resp.status().is_success() {
            return Err(NexusError::Network(format!(
                "TempMail.plus sync returned HTTP {}",
                resp.status()
            )));
        }
        let data: Value = resp.json().await?;
        let items = data
            .get("mail_list")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default();

        let mut listings = Vec::with_capacity(items.len());
        let mut new_full = Vec::new();

        for it in items {
            let rid = match it.get("mail_id") {
                Some(Value::String(s)) => s.clone(),
                Some(other) => match other.as_i64() {
                    Some(n) => n.to_string(),
                    None => continue,
                },
                None => continue,
            };
            let raw_from = it.get("from").and_then(|v| v.as_str()).unwrap_or("");
            let (fname, faddr) = parse_single_mailbox(raw_from);
            let subj = decode_rfc2047(it.get("subject").and_then(|v| v.as_str()).unwrap_or(""));
            let created = it
                .get("time")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            let received_at = if created.is_empty() {
                Utc::now().to_rfc3339()
            } else {
                created
            };
            let is_new = !known_remote_ids.contains(&rid);

            listings.push(RemoteMessageListing {
                remote_id: rid.clone(),
                from_name: fname.clone(),
                from_address: faddr.clone(),
                to_address: address.to_string(),
                subject: subj.clone(),
                intro: String::new(),
                received_at: received_at.clone(),
                size_bytes: 0,
                is_seen: !is_new,
            });

            if is_new {
                // Fetch full body defensively (field names vary across provider versions)
                let mut text = String::new();
                let mut html = String::new();
                let mut size_bytes = 0u64;
                self.pace_provider("tempmail_plus").await;
                if let Ok(dresp) = self
                    .http
                    .get(format!(
                        "{}/api/mails/{}",
                        self.endpoints.tempmail_plus_api, rid
                    ))
                    .query(&[("email", address)])
                    .timeout(Duration::from_secs(10))
                    .send()
                    .await
                {
                    if dresp.status().is_success() {
                        if let Ok(detail) = dresp.json::<Value>().await {
                            text = detail
                                .get("body_text")
                                .or_else(|| detail.get("body"))
                                .or_else(|| detail.get("text"))
                                .and_then(|v| v.as_str())
                                .unwrap_or("")
                                .to_string();
                            html = detail
                                .get("body_html")
                                .or_else(|| detail.get("html"))
                                .and_then(|v| v.as_str())
                                .unwrap_or("")
                                .to_string();
                            size_bytes = (text.len() + html.len()) as u64;
                        }
                    }
                }
                new_full.push(RemoteFullMessage {
                    remote_id: rid,
                    from_name: fname,
                    from_address: faddr,
                    to_address: address.to_string(),
                    subject: subj,
                    received_at,
                    size_bytes,
                    raw_headers: String::new(),
                    text_body: text,
                    html_body: html,
                    remote_attachments: Vec::new(),
                    inline_attachments: Vec::new(),
                });
            }
        }

        Ok((listings, new_full, false))
    }

    // =====================================================================
    // TempMail.lol (api.tempmail.lol v2) — free-account API key required
    // =====================================================================

    async fn tempmail_lol_probe_domains(&self) -> NexusResult<Vec<DomainOption>> {
        // TempMail.lol assigns domains at inbox-creation time and exposes no public
        // catalog endpoint; an empty catalog keeps the provider visible & healthy
        // while the truthful "API key required" capability label explains setup.
        let _ = self.tempmail_lol_api_key();
        Ok(Vec::new())
    }

    async fn tempmail_lol_create_mailbox(
        &self,
        custom_username: Option<&str>,
    ) -> NexusResult<ProvisionedMailbox> {
        let key = self.tempmail_lol_api_key().ok_or_else(|| {
            NexusError::Validation(
                "TempMail.lol requires a free-account API key (as of Nov 2026). Create one at https://tempmail.lol/account and store it in the Providers tab.".into(),
            )
        })?;
        self.pace_provider("tempmail_lol").await;
        let mut payload = json!({ "community": false });
        if let Some(u) = custom_username {
            payload["prefix"] = json!(u);
        }
        let resp = self
            .http
            .post(format!(
                "{}/v2/inbox/create",
                self.endpoints.tempmail_lol_api
            ))
            .header("Authorization", format!("Bearer {}", key))
            .header("Content-Type", "application/json")
            .json(&payload)
            .timeout(Duration::from_secs(14))
            .send()
            .await
            .map_err(|e| {
                NexusError::Network(format!(
                    "TempMail.lol create failed: {}",
                    crate::error::net(&e)
                ))
            })?;
        if !resp.status().is_success() {
            let code = resp.status().as_u16();
            let detail: String = resp
                .text()
                .await
                .unwrap_or_default()
                .chars()
                .take(180)
                .collect();
            return Err(NexusError::Network(format!(
                "TempMail.lol returned HTTP {} — {}",
                code, detail
            )));
        }
        let data: Value = resp.json().await.map_err(|e| {
            NexusError::Network(format!("TempMail.lol malformed create JSON: {}", e))
        })?;
        let address = data
            .get("address")
            .and_then(|v| v.as_str())
            .ok_or_else(|| NexusError::Network("TempMail.lol did not return an address".into()))?
            .trim()
            .to_ascii_lowercase();
        let token = data
            .get("token")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let (local, dom) = address
            .split_once('@')
            .ok_or_else(|| NexusError::Network("Malformed TempMail.lol address".into()))?;

        Ok(ProvisionedMailbox {
            address: address.clone(),
            local_part: local.to_string(),
            domain: dom.to_string(),
            provider_id: "tempmail_lol".into(),
            provider_name: "TempMail.lol (API Key)".into(),
            remote_account_id: address.clone(),
            retention_label: "1-hour inbox lifespan (free tier) • token sealed in keyring".into(),
            expires_at: Some((Utc::now() + ChronoDuration::hours(1)).to_rfc3339()),
            capabilities: Self::capabilities_for("tempmail_lol"),
            secret: MailboxSecret {
                password: String::new(),
                auth_token: token,
                session_id: String::new(),
                restore_key: String::new(),
                remote_address_id: local.to_string(),
            },
        })
    }

    async fn tempmail_lol_sync_messages(
        &self,
        secret: &mut MailboxSecret,
        known_remote_ids: &HashSet<String>,
    ) -> NexusResult<(Vec<RemoteMessageListing>, Vec<RemoteFullMessage>, bool)> {
        let token = secret.auth_token.clone();
        if token.is_empty() {
            return Err(NexusError::Validation(
                "TempMail.lol inbox token missing from the sealed keyring — recreate the inbox."
                    .into(),
            ));
        }
        self.pace_provider("tempmail_lol").await;
        let resp = self
            .http
            .get(format!(
                "{}/v2/inbox/{}",
                self.endpoints.tempmail_lol_api, token
            ))
            .timeout(Duration::from_secs(12))
            .send()
            .await
            .map_err(|e| {
                NexusError::Network(format!(
                    "TempMail.lol sync failed: {}",
                    crate::error::net(&e)
                ))
            })?;
        if !resp.status().is_success() {
            return Err(NexusError::Network(format!(
                "TempMail.lol sync returned HTTP {}",
                resp.status()
            )));
        }
        let data: Value = resp.json().await?;
        let items = if let Some(arr) = data.as_array() {
            arr.clone()
        } else if let Some(arr) = data.get("email").and_then(|v| v.as_array()) {
            arr.clone()
        } else {
            Vec::new()
        };

        let mut listings = Vec::with_capacity(items.len());
        let mut new_full = Vec::new();

        for it in items {
            // v2 email objects have no upstream id — derive a stable deterministic key
            let sender = it
                .get("from")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let to_addr = it
                .get("to")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let subject = decode_rfc2047(it.get("subject").and_then(|v| v.as_str()).unwrap_or(""));
            let date_ms = it.get("date").and_then(|v| v.as_i64()).unwrap_or(0);
            let rid = format!("{}|{}|{}", sender, date_ms, subject);
            let received_at = chrono::DateTime::from_timestamp_millis(date_ms)
                .map(|dt| dt.to_rfc3339())
                .unwrap_or_else(|| Utc::now().to_rfc3339());
            let (fname, faddr) = parse_single_mailbox(&sender);
            let text = it
                .get("body")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let html = it
                .get("html")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let size_bytes = (text.len() + html.len()) as u64;
            let intro: String = text.chars().take(140).collect();
            let is_new = !known_remote_ids.contains(&rid);

            listings.push(RemoteMessageListing {
                remote_id: rid.clone(),
                from_name: fname.clone(),
                from_address: faddr.clone(),
                to_address: to_addr.clone(),
                subject: subject.clone(),
                intro,
                received_at: received_at.clone(),
                size_bytes,
                is_seen: !is_new,
            });

            if is_new {
                new_full.push(RemoteFullMessage {
                    remote_id: rid,
                    from_name: fname,
                    from_address: faddr,
                    to_address: to_addr,
                    subject,
                    received_at,
                    size_bytes,
                    raw_headers: String::new(),
                    text_body: text,
                    html_body: html,
                    remote_attachments: Vec::new(),
                    inline_attachments: Vec::new(),
                });
            }
        }

        Ok((listings, new_full, false))
    }
}

fn parse_retry_after(resp: &reqwest::Response) -> Option<u64> {
    resp.headers()
        .get(reqwest::header::RETRY_AFTER)
        .and_then(|h| h.to_str().ok())
        .and_then(|s| s.trim().parse::<u64>().ok())
}

pub fn resolve_pinned_provider_url(
    base_endpoint: &str,
    raw_download_url: &str,
) -> NexusResult<String> {
    let base = Url::parse(base_endpoint)
        .map_err(|e| NexusError::Internal(format!("Invalid provider base URL: {}", e)))?;
    let resolved =
        if raw_download_url.starts_with("http://") || raw_download_url.starts_with("https://") {
            Url::parse(raw_download_url)
                .map_err(|_| NexusError::Validation("Malformed attachment download URL.".into()))?
        } else {
            base.join(raw_download_url)
                .map_err(|_| NexusError::Validation("Malformed relative attachment path.".into()))?
        };

    if resolved.scheme() != base.scheme()
        || resolved.host_str() != base.host_str()
        || resolved.port_or_known_default() != base.port_or_known_default()
    {
        return Err(NexusError::Validation(format!(
            "Security block: refused cross-origin attachment download to '{}'",
            resolved.host_str().unwrap_or("unknown")
        )));
    }
    Ok(resolved.to_string())
}

async fn read_bounded_response_bytes(resp: reqwest::Response) -> NexusResult<Vec<u8>> {
    if let Some(cl) = resp.content_length() {
        if cl as usize > MAX_ATTACHMENT_DOWNLOAD_BYTES {
            return Err(NexusError::Validation(
                "Attachment exceeds 25 MiB safety limit.".into(),
            ));
        }
    }
    let mut out = Vec::new();
    let mut stream = resp.bytes_stream();
    while let Some(chunk_res) = stream.next().await {
        let chunk = chunk_res.map_err(|e| {
            NexusError::Network(format!(
                "Attachment stream error: {}",
                crate::error::net(&e)
            ))
        })?;
        if out.len() + chunk.len() > MAX_ATTACHMENT_DOWNLOAD_BYTES {
            return Err(NexusError::Validation(
                "Attachment exceeds 25 MiB safety limit.".into(),
            ));
        }
        out.extend_from_slice(&chunk);
    }
    Ok(out)
}

#[cfg(test)]
mod best_domain_tests {
    use super::*;
    use crate::tempmail::models::DomainOption;

    fn dom(name: &str, radar: bool, expires: Option<&str>) -> DomainOption {
        DomainOption {
            id: format!("dom_{name}"),
            domain: name.to_string(),
            provider_id: "dropmail".into(),
            provider_name: "DropMail".into(),
            supports_custom_username: false,
            is_private_domain: false,
            is_public_inbox: false,
            radar_listed: radar,
            expires_at: expires.map(|s| s.to_string()),
        }
    }

    fn picker() -> ProviderRegistry {
        // Registry construction is not needed for the pure ranking helper;
        // build via the standard constructor used across tests.
        ProviderRegistry::new(
            crate::http_client(),
            CredentialVault::new(&std::env::temp_dir().join("nexus_r18_domtest")).expect("vault"),
        )
    }

    #[test]
    fn test_best_evidence_domain_radar_and_permanence_ordering() {
        let reg = picker();
        // radar-listed permanent vs radar-clean short-lived: clean wins.
        let domains = vec![
            dom("listed.org", true, None),
            dom("clean-short.org", false, Some("2027-03-10T00:00:00Z")),
        ];
        assert_eq!(
            reg.best_evidence_domain(&domains).unwrap().domain,
            "clean-short.org"
        );

        // both clean: permanent (no expiry) beats rotating long-lived.
        let domains = vec![
            dom("rotating-long.org", false, Some("2027-03-10T00:00:00Z")),
            dom("permanent.org", false, None),
        ];
        assert_eq!(
            reg.best_evidence_domain(&domains).unwrap().domain,
            "permanent.org"
        );

        // both clean+rotating: longer expiry wins (earliest loses).
        let domains = vec![
            dom("soon.org", false, Some("2026-12-31T00:00:00Z")),
            dom("later.org", false, Some("2027-12-31T00:00:00Z")),
        ];
        assert_eq!(
            reg.best_evidence_domain(&domains).unwrap().domain,
            "later.org"
        );

        // realistic Best Choice set incl. pickmail.org-style rotating domain:
        // radar-clean rotating beats a radar-listed permanent domain.
        let domains = vec![
            dom("blocked.example", true, None),
            dom("pickmail.org", false, Some("2027-03-10T00:00:00Z")),
            dom("10mail.org", false, None),
        ];
        assert_eq!(
            reg.best_evidence_domain(&domains).unwrap().domain,
            "10mail.org"
        );
        assert_eq!(
            reg.best_evidence_domain(&domains).unwrap().domain != "blocked.example",
            true
        );
    }
}
