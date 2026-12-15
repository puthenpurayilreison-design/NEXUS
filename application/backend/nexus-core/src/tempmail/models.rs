use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProviderCapabilities {
    pub supports_custom_username: bool,
    pub supports_domain_selection: bool,
    pub supports_attachments: bool,
    pub supports_remote_delete_message: bool,
    pub supports_remote_delete_mailbox: bool,
    pub supports_realtime_push: bool,
    pub supports_session_recovery: bool,
    pub is_public_inbox: bool,
    pub retention_summary: String,
    pub attribution_label: Option<String>,
    pub attribution_url: Option<String>,
    /// Documented retention & lifetime facts (sourced from the provider's own
    /// docs/API — never invented). Empty string when the provider publishes nothing.
    #[serde(default)]
    pub retention_details: String,
    /// Provider documentation URL the retention facts come from.
    #[serde(default)]
    pub retention_source_url: Option<String>,
    /// True ONLY when the provider officially documents a way to extend lifetime
    /// (e.g. DropMail: every session access bumps `expiresAt`).
    #[serde(default)]
    pub supports_official_extension: bool,
    /// How the official extension works (kept honest — no invented mechanisms).
    #[serde(default)]
    pub extension_note: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DomainOption {
    pub id: String,
    pub domain: String,
    pub provider_id: String,
    pub provider_name: String,
    pub supports_custom_username: bool,
    pub is_private_domain: bool,
    pub is_public_inbox: bool,
    /// Blocklist Radar: true when this domain appears on widely-replicated
    /// public disposable-domain blocklists (advisory only — never blocks creation).
    #[serde(default)]
    pub radar_listed: bool,
    /// Provider-documented domain expiry (DropMail rotating domains publish
    /// `Domain.expiresAt`; `None` = permanent / not documented). Advisory only.
    #[serde(default)]
    pub expires_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProviderHealthSnapshot {
    pub provider_id: String,
    pub display_name: String,
    pub tier: String,
    pub circuit_state: String,
    pub healthy: bool,
    pub latency_ms: Option<u64>,
    pub consecutive_failures: u32,
    pub cooldown_remaining_secs: u64,
    pub last_error: Option<String>,
    pub domains: Vec<DomainOption>,
    pub capabilities: ProviderCapabilities,
    /// Blocklist Radar aggregate: `"clean"` | `"partial"` | `"listed"` | `"unknown"`.
    #[serde(default)]
    pub radar_status: String,
    /// How many of the provider's active domains are blocklist-clean.
    #[serde(default)]
    pub radar_clean_domains: usize,
    /// How many of the provider's active domains are on public blocklists.
    #[serde(default)]
    pub radar_listed_domains: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MailboxRecord {
    pub id: String,
    pub address: String,
    pub local_part: String,
    pub domain: String,
    pub provider_id: String,
    pub provider_name: String,
    pub created_at: String,
    pub last_activity_at: String,
    pub expires_at: Option<String>,
    pub retention_label: String,
    pub message_count: usize,
    pub unread_count: usize,
    pub status: String,
    pub status_reason: Option<String>,
    pub realtime_mode: String,
    pub capabilities: ProviderCapabilities,
    pub is_active: bool,
    pub is_private_domain: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct OtpCandidate {
    pub code: String,
    pub confidence: String,
    pub score: i32,
    pub source: String,
    pub label: String,
    pub context_snippet: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ExtractedLink {
    pub url: String,
    pub destination_domain: String,
    pub anchor_text: String,
    pub is_verification: bool,
    pub scheme: String,
    pub is_unencrypted_http: bool,
    pub warning: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AttachmentMeta {
    pub id: String,
    pub filename: String,
    pub mime_type: String,
    pub size_bytes: u64,
    pub is_dangerous_executable: bool,
    pub cached_locally: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct EmailSecurityReport {
    pub had_html: bool,
    pub stripped_scripts_count: usize,
    pub stripped_event_handlers_count: usize,
    pub stripped_forms_and_frames_count: usize,
    pub blocked_dangerous_urls_count: usize,
    pub blocked_remote_images_count: usize,
    pub blocked_trackers_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InboxMessageSummary {
    pub id: String,
    pub mailbox_id: String,
    pub remote_id: String,
    pub from_name: String,
    pub from_address: String,
    pub to_address: String,
    pub subject: String,
    pub preview: String,
    pub received_at: String,
    pub size_bytes: u64,
    pub is_read: bool,
    pub has_attachments: bool,
    pub attachment_count: usize,
    pub top_otp: Option<OtpCandidate>,
    pub has_verification_link: bool,
    pub blocked_trackers_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MessageDetail {
    pub summary: InboxMessageSummary,
    pub text_body: String,
    pub sanitized_html_blocked: String,
    pub sanitized_html_images_allowed: String,
    pub raw_headers: String,
    pub otp_candidates: Vec<OtpCandidate>,
    pub verification_links: Vec<ExtractedLink>,
    pub all_links: Vec<ExtractedLink>,
    pub attachments: Vec<AttachmentMeta>,
    pub security_report: EmailSecurityReport,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PrivateImapConfigPublic {
    pub enabled: bool,
    pub imap_host: String,
    pub imap_port: u16,
    pub security_mode: String,
    pub account_email: String,
    pub custom_domain: String,
    pub has_saved_password: bool,
    pub secret_backend: String,
    pub connection_status: String,
    pub connection_detail: String,
    pub supports_idle: bool,
    pub mx_status: String,
    pub mx_hosts: Vec<String>,
    pub catch_all_status: String,
    pub catch_all_probe_address: String,
    pub catch_all_verified_at: Option<String>,
    pub last_checked_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TempMailStateSnapshot {
    pub active_mailbox: Option<MailboxRecord>,
    pub mailboxes: Vec<MailboxRecord>,
    pub messages: Vec<InboxMessageSummary>,
    pub providers: Vec<ProviderHealthSnapshot>,
    pub domains: Vec<DomainOption>,
    pub private_imap: PrivateImapConfigPublic,
    pub secret_storage_backend: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CreateMailboxRequest {
    #[serde(default)]
    pub provider_id: Option<String>,
    #[serde(default)]
    pub domain: Option<String>,
    #[serde(default)]
    pub custom_username: Option<String>,
    #[serde(default)]
    pub allow_public_inbox: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreateMailboxResponse {
    pub mailbox: MailboxRecord,
    pub used_fallback: bool,
    pub fallback_notice: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct SyncMailboxRequest {
    pub mailbox_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SyncMailboxResponse {
    pub mailbox: MailboxRecord,
    pub messages: Vec<InboxMessageSummary>,
    pub new_messages: Vec<InboxMessageSummary>,
    pub synced_at: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct DeleteMailboxRequest {
    pub mailbox_id: String,
    #[serde(default)]
    pub delete_remote: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeleteMailboxResponse {
    pub removed_locally: bool,
    pub remote_deleted: bool,
    pub remote_note: String,
    pub next_active_mailbox_id: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct SavePrivateImapRequest {
    pub enabled: bool,
    pub imap_host: String,
    pub imap_port: u16,
    pub security_mode: String,
    pub account_email: String,
    pub custom_domain: String,
    #[serde(default)]
    pub app_password: Option<String>,
    #[serde(default)]
    pub clear_saved_password: bool,
}

#[derive(Debug, Clone, Deserialize)]
pub struct DownloadAttachmentRequest {
    pub message_id: String,
    pub attachment_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DownloadAttachmentResponse {
    pub saved_path: String,
    pub filename: String,
    pub size_bytes: u64,
    pub is_dangerous_executable: bool,
}
