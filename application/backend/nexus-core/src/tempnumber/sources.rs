//! TEMP NUMBER — free public SMS sources (adapters).
//!
//! Integrated sources (researched & verified live, December 2026):
//!
//! 1. SMSToMe (https://smstome.com)
//!    - Countries: public JSON endpoint `GET /api/countries` (no auth).
//!    - Country listing: `GET /country/{slug}?page=N` (server-rendered links
//!      `/{slug}/phone/{digits}/sms/{id}`).
//!    - Inbox: `GET /{slug}/phone/{digits}/sms/{id}` — server-rendered table
//!      (From / Received-relative / full Message body; sender masked by site).
//!    - robots.txt: `Allow: /` (private areas only excluded). Terms contain no
//!      automation prohibition; the inbox pages state they work "from any
//!      browser". Messages auto-delete after 2-3 days; numbers rotate ~monthly.
//!
//! 2. ReceiveSMS.co (https://www.receivesms.co)
//!    - Countries: `GET /available-countries/` → anchors
//!      `/{adj}-phone-numbers/{cc}/`.
//!    - Listing: `GET {listing_path}` → anchors `/{cc}-phone-number/{id}/`
//!      with formatted number + "last activity".
//!    - Inbox: `GET /{cc}-phone-number/{id}/` — server-rendered
//!      `article.entry-card` blocks (`.from-link`, `.muted` relative time,
//!      `.sms` full body, E.164 in `data-code`).
//!    - robots.txt: `Disallow:` (empty = allow all).
//!
//! Deliberately NOT integrated (honest exclusions, re-verified r17):
//! - temp-number.com: its own FAQ states that "Scraping, crawling or other
//!   automated access to the website itself is prohibited by our Terms of
//!   Service", and its official REST API/MCP is a PAID product for
//!   account-owned private numbers. llms.txt/robots welcome AI crawlers for
//!   citation, which does NOT authorize automated inbox polling. No
//!   explicitly-authorized method exists for its free public numbers.
//! - SMSToMe temporary EMAIL (premiummail.online / highmail.site /
//!   expressmail.online / ccmail.online): robots.txt explicitly Disallows
//!   every functional endpoint (/temp-email/create, /temp-email/
//!   generate-random, /temp-email/messages, /temp-email/domains) and no
//!   official email API is published (api subdomain dead; /developers 404).
//!   SMSToMe's SMS side IS integrated above — the two are separate services.
//! - sms24.me: Cloudflare Content-Signals condition of access (search=yes,
//!   ai-train=no, use=reference) + 403 bot-checks + ad-gated inboxes; no
//!   explicitly-authorized automated inbox-access method exists.
//! - receive-smss.com: serves HTTP 403 bot-checks to automated clients —
//!   a restriction NEXUS refuses to circumvent.
//! - quackr.io free tier: loads messages via client-side SPA only and its own
//!   docs call the free tier "a poor fit for automation" — respected.
//! - freesmscode.com: robots.txt final group is `Disallow: /`.
//! - temp-number.org: JSON API is "contact us to request access" (business).
//! - otp-api.shelex.dev aggregator: unreachable (DNS dead) at research time.
//!
//! Both integrated sources are read exactly like a browser reads them: no
//! login, no captcha, no rate-limit circumvention; NEXUS polls politely with
//! adaptive backoff (see manager) and never spams the services.

use crate::error::NexusError;
use crate::tempnumber::models::{SourceCountry, SourceNumber};
use chrono::{Duration as ChronoDuration, Utc};
use regex::Regex;
use scraper::{Html, Selector};
use std::future::Future;
use std::pin::Pin;
use std::sync::OnceLock;

pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

/// Machine-readable failure taxonomy for public SMS sources (r17 directive:
/// account restrictions / emptiness / rate limits / network failures must be
/// distinguishable — never collapsed into one opaque "unavailable").
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SourceErrorKind {
    /// The source demands an account for this content. NEXUS never integrates
    /// account-gated access: the country is marked restricted until the source
    /// restores anonymous access (auto-restored on first successful read).
    AccountGate,
    /// Source answered 429 / explicit rate-limit signal.
    RateLimit,
    /// Transport- or HTTP-level failure.
    Network,
    /// Page/JSON shape changed or unusable (contract drift).
    Parse,
}

impl SourceErrorKind {
    pub fn kind_str(&self) -> &'static str {
        match self {
            SourceErrorKind::AccountGate => "account_gate",
            SourceErrorKind::RateLimit => "rate_limit",
            SourceErrorKind::Network => "network",
            SourceErrorKind::Parse => "parse",
        }
    }
}

/// Structured failure returned by every source adapter.
#[derive(Debug, Clone)]
pub struct SourceFailure {
    pub kind: SourceErrorKind,
    pub message: String,
}

impl SourceFailure {
    pub fn account_gate(msg: impl Into<String>) -> Self {
        Self {
            kind: SourceErrorKind::AccountGate,
            message: msg.into(),
        }
    }
    pub fn rate_limit(msg: impl Into<String>) -> Self {
        Self {
            kind: SourceErrorKind::RateLimit,
            message: msg.into(),
        }
    }
    pub fn network(msg: impl Into<String>) -> Self {
        Self {
            kind: SourceErrorKind::Network,
            message: msg.into(),
        }
    }
    pub fn parse(msg: impl Into<String>) -> Self {
        Self {
            kind: SourceErrorKind::Parse,
            message: msg.into(),
        }
    }
}

impl std::fmt::Display for SourceFailure {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}: {}", self.kind.kind_str(), self.message)
    }
}

impl From<SourceFailure> for NexusError {
    fn from(f: SourceFailure) -> Self {
        NexusError::Network(f.to_string())
    }
}

/// Static metadata for one integrated source.
#[derive(Debug, Clone)]
pub struct SourceMeta {
    pub id: &'static str,
    pub display_name: &'static str,
    pub homepage: &'static str,
    pub terms_url: &'static str,
    pub access_mode: &'static str,
    pub notes: &'static str,
}

/// One number's inbox as a source returned it.
#[derive(Debug, Clone)]
pub struct SourceInbox {
    /// The number the source page itself declares (E.164), when present.
    pub e164: Option<String>,
    pub messages: Vec<SourceSms>,
}

/// One raw message exactly as the public site shows it.
#[derive(Debug, Clone)]
pub struct SourceSms {
    pub sender: String,
    pub body: String,
    /// Raw relative timestamp string as published ("12 minutes ago").
    pub received_rel: Option<String>,
}

/// Uniform adapter interface: adding a provider means implementing exactly
/// these three operations on top of its permitted public access method.
pub trait PublicSmsSource: Send + Sync {
    fn meta(&self) -> &'static SourceMeta;
    fn list_countries<'a>(
        &'a self,
        http: &'a reqwest::Client,
        base: &'a str,
    ) -> BoxFuture<'a, Result<Vec<SourceCountry>, SourceFailure>>;
    fn list_numbers<'a>(
        &'a self,
        http: &'a reqwest::Client,
        base: &'a str,
        country: &'a SourceCountry,
        page: u32,
    ) -> BoxFuture<'a, Result<Vec<SourceNumber>, SourceFailure>>;
    fn fetch_messages<'a>(
        &'a self,
        http: &'a reqwest::Client,
        base: &'a str,
        ref_path: &'a str,
    ) -> BoxFuture<'a, Result<SourceInbox, SourceFailure>>;
}

fn browser_ua() -> &'static str {
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36"
}

/// The path of a link on the site itself, written in full or not. Links to other sites stay as they
/// are and match nothing.
fn own_path<'a>(href: &'a str, base: &str) -> &'a str {
    match href.strip_prefix(base) {
        Some(rest) if rest.starts_with('/') => rest,
        _ => href,
    }
}

fn wants_account(page: &str) -> bool {
    page.contains("require a free account to access")
        || page.contains("require an account to view")
        || page.contains("Sign in or create an account to view")
}

async fn get_text(http: &reqwest::Client, url: &str) -> Result<String, SourceFailure> {
    let resp = http
        .get(url)
        .header("User-Agent", browser_ua())
        .header("Accept", "text/html,application/json;q=0.9,*/*;q=0.8")
        .send()
        .await
        .map_err(|e| {
            SourceFailure::network(format!("request failed: {}", crate::error::net(&e)))
        })?;
    let status = resp.status();
    if !status.is_success() {
        if status.as_u16() == 429 {
            return Err(SourceFailure::rate_limit(format!(
                "source answered HTTP {status} (rate limited — backing off honestly)"
            )));
        }
        return Err(SourceFailure::network(format!(
            "source answered HTTP {status}"
        )));
    }
    resp.text().await.map_err(|e| {
        SourceFailure::network(format!("source body unreadable: {}", crate::error::net(&e)))
    })
}

/// Normalises a site-displayed number ("+44 7264 019290", "447264019290",
/// "+44-7264-019290") into strict E.164 ("+447264019290").
pub fn normalize_e164(raw: &str) -> Option<String> {
    let cleaned: String = raw
        .chars()
        .filter(|c| c.is_ascii_digit() || *c == '+')
        .collect();
    let digits = cleaned.trim_start_matches('+');
    if digits.len() < 8 || digits.len() > 15 || !digits.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    Some(format!("+{digits}"))
}

/// Converts a site relative timestamp ("5 minutes ago", "just now",
/// "2 months ago") into an approximate RFC3339 instant. Approximate by
/// nature — public sites expose no absolute timestamps (months ≈ 30 days,
/// years ≈ 365 days).
pub fn rel_time_to_rfc3339(rel: &str) -> Option<String> {
    let rel = rel.trim();
    let now = Utc::now();
    let lower = rel.to_ascii_lowercase();
    if lower.contains("just now") || lower.contains("a few seconds") {
        return Some(now.to_rfc3339());
    }
    static REL_RE: OnceLock<Regex> = OnceLock::new();
    let re = REL_RE.get_or_init(|| {
        Regex::new(r"(?i)(\d+)\s*(second|minute|hour|day|week|month|year)s?\s*(?:ago)?")
            .expect("valid rel-time regex")
    });
    let caps = re.captures(rel)?;
    let n: i64 = caps.get(1)?.as_str().parse().ok()?;
    let unit = caps.get(2)?.as_str().to_ascii_lowercase();
    let secs = match unit.as_str() {
        "second" => n,
        "minute" => n * 60,
        "hour" => n * 3600,
        "day" => n * 86400,
        "week" => n * 604_800,
        "month" => n * 2_592_000,
        "year" => n * 31_536_000,
        _ => return None,
    };
    Some((now - ChronoDuration::seconds(secs)).to_rfc3339())
}

fn cell_text(el: &scraper::ElementRef<'_>) -> String {
    let raw = el.text().collect::<Vec<&str>>().join(" ");
    raw.split_whitespace().collect::<Vec<&str>>().join(" ")
}

// ─────────────────────────────────────────────────────────────────────────────
// Source 1: SMSToMe
// ─────────────────────────────────────────────────────────────────────────────

pub struct SmstomeSource;

static SMSTOME_META: SourceMeta = SourceMeta {
    id: "smstome",
    display_name: "SMSToMe — Free Temporary Phone Numbers",
    homepage: "https://smstome.com",
    terms_url: "https://smstome.com/terms",
    access_mode: "public_json_api + public_html_pages",
    notes: "Free shared public numbers (no account, no payments). Countries via public JSON \
            endpoint; inboxes read from the server-rendered public pages exactly like a browser. \
            Senders are partially masked by the site; messages auto-delete after 2-3 days; \
            numbers rotate roughly monthly. robots.txt permits access to all content pages.",
};

impl PublicSmsSource for SmstomeSource {
    fn meta(&self) -> &'static SourceMeta {
        &SMSTOME_META
    }

    fn list_countries<'a>(
        &'a self,
        http: &'a reqwest::Client,
        base: &'a str,
    ) -> BoxFuture<'a, Result<Vec<SourceCountry>, SourceFailure>> {
        Box::pin(async move {
            let url = format!("{base}/api/countries");
            let body = get_text(http, &url).await?;
            let parsed: serde_json::Value = serde_json::from_str(&body)
                .map_err(|e| SourceFailure::parse(format!("its list of countries cannot be read: {e}")))?;
            let rows = parsed
                .get("data")
                .and_then(|v| v.as_array())
                .ok_or_else(|| SourceFailure::parse("its list of countries cannot be read"))?;
            let mut out = Vec::new();
            for row in rows {
                let code = row
                    .get("code")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_ascii_uppercase();
                let name = row
                    .get("name")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim()
                    .to_string();
                if code.len() != 2 || name.is_empty() {
                    continue;
                }
                let slug = name.to_ascii_lowercase().replace(' ', "-");
                out.push(SourceCountry {
                    source_id: "smstome".into(),
                    code,
                    name,
                    dial_code: row
                        .get("dial_code")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string(),
                    flag: row
                        .get("emoji")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string(),
                    numbers_count: row
                        .get("numbers_count")
                        .and_then(|v| v.as_i64())
                        .unwrap_or(0),
                    listing_path: format!("/country/{slug}"),
                    restriction: None,
                });
            }
            if out.is_empty() {
                return Err(SourceFailure::parse(
                    "its list of countries is empty",
                ));
            }
            Ok(out)
        })
    }

    fn list_numbers<'a>(
        &'a self,
        http: &'a reqwest::Client,
        base: &'a str,
        country: &'a SourceCountry,
        page: u32,
    ) -> BoxFuture<'a, Result<Vec<SourceNumber>, SourceFailure>> {
        Box::pin(async move {
            let path = if page > 1 {
                format!("{}?page={page}", country.listing_path)
            } else {
                country.listing_path.clone()
            };
            let url = format!("{base}{path}");
            let body = get_text(http, &url).await?;
            // Honest gate detection: SMSToMe started account-gating some
            // countries (e.g. GB, US). NEXUS never integrates account-gated
            // access — report it transparently instead of an empty list.
            if wants_account(&body) {
                return Err(SourceFailure::account_gate(format!(
                    "{}: the source now requires a free account for this country — \
                     NEXUS only integrates anonymous public access; try another \
                     country on this source or switch source in the Explorer",
                    country.name
                )));
            }
            let doc = Html::parse_document(&body);
            static PHONE_RE: OnceLock<Regex> = OnceLock::new();
            let re = PHONE_RE.get_or_init(|| {
                Regex::new(r"^/[a-z0-9-]+/phone/(\d+)/sms/\d+/?$").expect("valid phone href regex")
            });
            let selector = Selector::parse("a[href*='/phone/']")
                .map_err(|_| SourceFailure::parse("bad selector"))?;
            let mut out = Vec::new();
            let mut seen = std::collections::HashSet::new();
            for el in doc.select(&selector) {
                let href = own_path(el.value().attr("href").unwrap_or(""), base);
                if let Some(caps) = re.captures(href) {
                    let digits = caps.get(1).map(|m| m.as_str()).unwrap_or("");
                    if let Some(e164) = normalize_e164(digits) {
                        if seen.insert(e164.clone()) {
                            out.push(SourceNumber {
                                source_id: "smstome".into(),
                                e164: e164.clone(),
                                country_code: country.code.clone(),
                                display: e164.clone(),
                                ref_path: href.to_string(),
                                last_activity: None,
                            });
                        }
                    }
                }
            }
            Ok(out)
        })
    }

    fn fetch_messages<'a>(
        &'a self,
        http: &'a reqwest::Client,
        base: &'a str,
        ref_path: &'a str,
    ) -> BoxFuture<'a, Result<SourceInbox, SourceFailure>> {
        Box::pin(async move {
            static PHONE_RE: OnceLock<Regex> = OnceLock::new();
            let re = PHONE_RE
                .get_or_init(|| Regex::new(r"/phone/(\d+)/").expect("valid ref digits regex"));
            let e164 = re
                .captures(ref_path)
                .and_then(|c| c.get(1))
                .and_then(|m| normalize_e164(m.as_str()));
            let url = format!("{base}{ref_path}");
            let body = get_text(http, &url).await?;
            if wants_account(&body) {
                return Err(SourceFailure::account_gate(
                    "The site now wants an account for this number. Choose another one.",
                ));
            }
            let doc = Html::parse_document(&body);
            let row_sel =
                Selector::parse("table tr").map_err(|_| SourceFailure::parse("bad selector"))?;
            let cell_sel =
                Selector::parse("td, th").map_err(|_| SourceFailure::parse("bad selector"))?;
            let mut messages = Vec::new();
            for row in doc.select(&row_sel) {
                let cells: Vec<String> = row.select(&cell_sel).map(|c| cell_text(&c)).collect();
                // Skip header rows / malformed rows honestly.
                if cells.len() < 3 || cells[0].eq_ignore_ascii_case("from") {
                    continue;
                }
                let sender = cells[0].clone();
                let received_rel = if cells[1].is_empty() {
                    None
                } else {
                    Some(cells[1].clone())
                };
                let sms_body = cells[2..].join(" ");
                if sender.is_empty() && sms_body.is_empty() {
                    continue;
                }
                messages.push(SourceSms {
                    sender,
                    body: sms_body,
                    received_rel,
                });
            }
            Ok(SourceInbox { e164, messages })
        })
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// Source 2: ReceiveSMS.co
// ─────────────────────────────────────────────────────────────────────────────

pub struct ReceivesmsCoSource;

static RSMS_META: SourceMeta = SourceMeta {
    id: "receivesms_co",
    display_name: "ReceiveSMS.co — Free Public Numbers",
    homepage: "https://www.receivesms.co",
    terms_url: "https://www.receivesms.co/contact",
    access_mode: "public_html_pages",
    notes: "Free shared public numbers across 21 countries (no account, no payments). Inboxes \
            are server-rendered public pages read exactly like a browser; senders shown as the \
            site publishes them (often app names). robots.txt allows all crawlers.",
};

impl PublicSmsSource for ReceivesmsCoSource {
    fn meta(&self) -> &'static SourceMeta {
        &RSMS_META
    }

    fn list_countries<'a>(
        &'a self,
        http: &'a reqwest::Client,
        base: &'a str,
    ) -> BoxFuture<'a, Result<Vec<SourceCountry>, SourceFailure>> {
        Box::pin(async move {
            let url = format!("{base}/available-countries/");
            let body = get_text(http, &url).await?;
            let doc = Html::parse_document(&body);
            let sel = Selector::parse("a[href*='-phone-numbers/']")
                .map_err(|_| SourceFailure::parse("bad selector"))?;
            let mut out = Vec::new();
            let mut seen = std::collections::HashSet::new();
            for el in doc.select(&sel) {
                let href = own_path(el.value().attr("href").unwrap_or(""), base);
                // href like /british-phone-numbers/gb/
                static CC_RE: OnceLock<Regex> = OnceLock::new();
                let re = CC_RE.get_or_init(|| {
                    Regex::new(r"^/([a-z-]+)-phone-numbers/([a-z]{2})/$")
                        .expect("valid country href regex")
                });
                if let Some(caps) = re.captures(href) {
                    let code = caps
                        .get(2)
                        .map(|m| m.as_str().to_ascii_uppercase())
                        .unwrap_or_default();
                    let name = cell_text(&el);
                    if code.len() == 2 && !name.is_empty() && seen.insert(code.clone()) {
                        out.push(SourceCountry {
                            source_id: "receivesms_co".into(),
                            code: code.clone(),
                            name,
                            dial_code: String::new(), // resolved from numbers, honest empty
                            flag: String::new(),      // no emoji published; UI shows code chip
                            numbers_count: 0,
                            listing_path: href.to_string(),
                            restriction: None,
                        });
                    }
                }
            }
            if out.is_empty() {
                return Err(SourceFailure::parse(
                    "available-countries page contained zero usable links",
                ));
            }
            Ok(out)
        })
    }

    fn list_numbers<'a>(
        &'a self,
        http: &'a reqwest::Client,
        base: &'a str,
        country: &'a SourceCountry,
        page: u32,
    ) -> BoxFuture<'a, Result<Vec<SourceNumber>, SourceFailure>> {
        Box::pin(async move {
            let path = if page > 1 {
                format!("{}/{}/", country.listing_path.trim_end_matches('/'), page)
            } else {
                country.listing_path.clone()
            };
            let url = format!("{base}{path}");
            let body = get_text(http, &url).await?;
            let doc = Html::parse_document(&body);
            let sel = Selector::parse("a[href*='-phone-number/']")
                .map_err(|_| SourceFailure::parse("bad selector"))?;
            static NUM_RE: OnceLock<Regex> = OnceLock::new();
            let num_re =
                NUM_RE.get_or_init(|| Regex::new(r"\+[\d\s\-]{5,}").expect("valid number regex"));
            static REL_STRIP_RE: OnceLock<Regex> = OnceLock::new();
            let rel_strip_re = REL_STRIP_RE.get_or_init(|| {
                Regex::new(r"(?i)(just now|\d+\s+(?:seconds?|minutes?|hours?|days?|weeks?|months?|years?)\s*ago)")
                    .expect("valid rel strip regex")
            });
            let mut out = Vec::new();
            let mut seen = std::collections::HashSet::new();
            for el in doc.select(&sel) {
                let href = own_path(el.value().attr("href").unwrap_or(""), base);
                let text = cell_text(&el);
                // Strip the relative-time phrase BEFORE the number match so
                // "1 day ago" can never bleed into the digits.
                let mut last_activity = None;
                let mut work = text;
                if let Some(m) = rel_strip_re.find(&work) {
                    last_activity = Some(m.as_str().to_string());
                    work = rel_strip_re.replace_all(&work, " ").into_owned();
                }
                let Some(num_match) = num_re.find(&work) else {
                    continue;
                };
                let display = num_match.as_str().trim().to_string();
                if let Some(e164) = normalize_e164(&display) {
                    if seen.insert(e164.clone()) {
                        out.push(SourceNumber {
                            source_id: "receivesms_co".into(),
                            e164: e164.clone(),
                            country_code: country.code.clone(),
                            display,
                            ref_path: href.to_string(),
                            last_activity,
                        });
                    }
                }
            }
            Ok(out)
        })
    }

    fn fetch_messages<'a>(
        &'a self,
        http: &'a reqwest::Client,
        base: &'a str,
        ref_path: &'a str,
    ) -> BoxFuture<'a, Result<SourceInbox, SourceFailure>> {
        Box::pin(async move {
            let url = format!("{base}{ref_path}");
            let body = get_text(http, &url).await?;
            let doc = Html::parse_document(&body);
            // The inbox page declares the number itself in a data-code attribute.
            let code_sel =
                Selector::parse("[data-code]").map_err(|_| SourceFailure::parse("bad selector"))?;
            let e164 = doc
                .select(&code_sel)
                .next()
                .and_then(|el| el.value().attr("data-code"))
                .and_then(normalize_e164);
            let card_sel = Selector::parse("article.entry-card")
                .map_err(|_| SourceFailure::parse("bad selector"))?;
            let from_sel =
                Selector::parse("a.from-link").map_err(|_| SourceFailure::parse("bad selector"))?;
            let rel_sel =
                Selector::parse(".muted").map_err(|_| SourceFailure::parse("bad selector"))?;
            let sms_sel =
                Selector::parse(".sms").map_err(|_| SourceFailure::parse("bad selector"))?;
            let mut messages = Vec::new();
            for card in doc.select(&card_sel) {
                let sender = card
                    .select(&from_sel)
                    .next()
                    .map(|s| cell_text(&s))
                    .unwrap_or_default();
                let received_rel = card
                    .select(&rel_sel)
                    .next()
                    .map(|s| cell_text(&s))
                    .filter(|s| !s.is_empty());
                let body_text = card
                    .select(&sms_sel)
                    .next()
                    .map(|s| cell_text(&s))
                    .unwrap_or_default();
                if sender.is_empty() && body_text.is_empty() {
                    continue;
                }
                messages.push(SourceSms {
                    sender,
                    body: body_text,
                    received_rel,
                });
            }
            Ok(SourceInbox { e164, messages })
        })
    }
}

/// Stable dedup hash for a message within a source: SHA-256(sender \x00 body).
/// The relative timestamp is deliberately excluded — it changes on every page
/// refresh while sender+body stay stable.
pub fn content_hash(sender: &str, body: &str) -> String {
    use sha2::{Digest, Sha256};
    let mut hasher = Sha256::new();
    hasher.update(sender.as_bytes());
    hasher.update([0u8]);
    hasher.update(body.as_bytes());
    hex::encode(hasher.finalize())
}
