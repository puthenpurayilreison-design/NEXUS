//! TEMP NUMBER — free public-SMS aggregator DTOs.
//!
//! This module consults ONLY free public SMS-reception services that publish
//! their inboxes openly (public JSON API endpoints and/or server-rendered
//! public pages whose robots.txt permits access and whose terms do not
//! prohibit automated reading). Every inbox is PUBLIC and SHARED — the UI must
//! never present these numbers as private, and nothing here involves payment,
//! accounts, rentals or API keys.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize)]
pub struct SourceStatus {
    pub source_id: String,
    pub display_name: String,
    pub homepage: String,
    pub terms_url: String,
    /// How NEXUS reads the source: "public_json_api" (a documented/public
    /// JSON endpoint) or "public_html_pages" (server-rendered public pages,
    /// robots.txt-permitted, parsed like any browser would).
    pub access_mode: String,
    pub notes: String,
    pub enabled: bool,
    /// "healthy" | "degraded" | "unreachable" | "unknown"
    pub health: String,
    pub last_check: Option<String>,
    pub last_success: Option<String>,
    pub last_error: Option<String>,
    /// r17: real measured round-trip latency of the last successful operation.
    pub last_latency_ms: Option<i64>,
    pub countries_cached: i64,
    pub numbers_cached: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SourceCountry {
    pub source_id: String,
    /// ISO 3166-1 alpha-2 (uppercase) when the source publishes it.
    pub code: String,
    pub name: String,
    pub dial_code: String,
    pub flag: String,
    pub numbers_count: i64,
    /// Source-specific path used to browse this country's numbers.
    pub listing_path: String,
    /// r17: restriction kind currently active on this country for this source
    /// (e.g. "account_gate") — while set, numbers_count honestly reads 0 and
    /// the Explorer explains the real reason instead of failing mysteriously.
    #[serde(default)]
    pub restriction: Option<String>,
}

/// One active per-source country restriction (r17 honest-availability state).
#[derive(Debug, Clone, Serialize)]
pub struct SourceRestrictionInfo {
    pub source_id: String,
    pub country_code: String,
    /// SourceErrorKind::kind_str() ("account_gate" | "rate_limit" | ...).
    pub kind: String,
    pub message: String,
    pub detected_at: String,
    pub last_checked_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SourceNumber {
    pub source_id: String,
    /// Normalised international form ("+447264019290").
    pub e164: String,
    pub country_code: String,
    /// The number exactly as the source displays it ("+44 7264 019290").
    pub display: String,
    /// Source-specific path to the number's public inbox page.
    pub ref_path: String,
    /// Raw "last activity" string as the site shows it ("2 hours ago").
    pub last_activity: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PublicSmsMessage {
    pub id: String,
    pub source_id: String,
    pub e164: String,
    /// Sender exactly as the public site shows it (sites mask senders).
    pub sender: String,
    /// Original body — never altered, never filtered by NEXUS.
    pub body: String,
    /// Raw relative timestamp string as published by the source
    /// ("12 minutes ago"). Public sites do not expose absolute timestamps.
    pub received_rel: Option<String>,
    /// Approximate RFC3339 timestamp derived from the relative string at
    /// fetch time. Approximate by nature — the UI must say so.
    pub received_at_approx: Option<String>,
    pub fetched_at: String,
    /// Contextual OTP candidates from the shared Temp Mail intelligence engine.
    pub otp_candidates: Vec<OtpCandidateDto>,
    /// All links classified by the engine (transparency surface, copy-only).
    pub links: Vec<VerificationLinkDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OtpCandidateDto {
    pub code: String,
    pub confidence: String,
    pub score: i64,
    pub source: String,
    pub label: String,
    pub context_snippet: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VerificationLinkDto {
    pub url: String,
    pub destination_domain: String,
    pub anchor_text: String,
    pub is_verification: bool,
    pub scheme: String,
    pub warning: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct FavoriteNumber {
    pub e164: String,
    pub country_code: String,
    pub country_name: String,
    pub label: String,
    pub added_at: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct HistoryEntry {
    pub e164: String,
    pub country_code: String,
    pub country_name: String,
    pub last_viewed: String,
    pub view_count: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct TempNumberStateSnapshot {
    pub sources: Vec<SourceStatus>,
    pub favorites: Vec<FavoriteNumber>,
    pub history: Vec<HistoryEntry>,
    pub cached_messages: i64,
    pub polling_interval_secs: u64,
    pub public_inbox_notice: String,
    /// r17: active per-source country restrictions (honest availability).
    pub restrictions: Vec<SourceRestrictionInfo>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct BrowseNumbersRequest {
    pub source_id: String,
    pub country_code: String,
    #[serde(default)]
    pub page: u32,
}

#[derive(Debug, Clone, Deserialize)]
pub struct FetchMessagesRequest {
    pub e164: String,
    #[serde(default)]
    pub source_id: Option<String>,
    /// true = bypass the cache (rate-limited honestly, never silently).
    #[serde(default)]
    pub refresh: bool,
}
