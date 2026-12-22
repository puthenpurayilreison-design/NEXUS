//! TEMP NUMBER — free public-SMS aggregator manager.
//!
//! Product contract (Reison Vision r15):
//! - 100% free: no rentals, no purchases, no API keys, no accounts. Every
//!   integrated source is a free public service; NEXUS refuses to integrate
//!   paid tiers and refuses to fake availability.
//! - All inboxes are PUBLIC and SHARED. This is stated in the UI. Nothing here
//!   is suitable for banking/sensitive accounts and the module must not be
//!   used to circumvent identity checks or anti-abuse systems.
//! - Polite polling: adaptive intervals with exponential backoff per number,
//!   per-source min request gap, jitter. No aggressive scraping.
//! - OTP intelligence reuses the Temp Mail engine (`tempmail::otp`) — the same
//!   anti-false-positive logic (dates, prices, order IDs, phone-like runs).
//!   Original message text is never altered.
//! - Links are shown with destination transparency and are never auto-opened.
//! - Architecture: independent adapters (`sources::PublicSmsSource`) behind a
//!   per-source health record; a failing source is skipped and the other one
//!   serves the number when it knows it (fallback), with honest errors when
//!   nothing works.

use crate::db::Database;
use crate::error::{NexusError, NexusResult};
use crate::logging::StructuredLogger;
use crate::tempmail::keyring::CredentialVault;
use crate::tempmail::otp::analyze_message_intelligence;
use crate::tempnumber::models::*;
use crate::tempnumber::sources::{
    PublicSmsSource, ReceivesmsCoSource, SmstomeSource, SourceErrorKind, SourceFailure,
    content_hash, normalize_e164, rel_time_to_rfc3339,
};
use chrono::Utc;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::sync::broadcast;

pub mod models;
pub mod sources;
#[cfg(test)]
mod tests;

pub use models::{
    FavoriteNumber, HistoryEntry, PublicSmsMessage, SourceCountry, SourceNumber, SourceStatus,
    TempNumberStateSnapshot,
};

/// Base poll interval for favourites (adaptive: exponential backoff on
/// failures, reset on success). Kept polite for the free public services.
pub const SMS_POLL_INTERVAL_SECS: u64 = 75;
const MIN_PER_NUMBER_POLL_SECS: i64 = 45;
const MIN_SOURCE_REQUEST_GAP_MS: i64 = 2500;
const BACKOFF_MAX_SECS: i64 = 1800;
const COUNTRIES_CACHE_TTL_SECS: i64 = 1800;
const INBOX_CACHE_TTL_SECS: i64 = 45;
/// r17: while a source/country restriction is active (e.g. SMSToMe UK
/// account-gate), background polling skips it without wasting requests for
/// this window; the next attempt after it doubles as the recovery re-check.
const RESTRICTION_RECHECK_SECS: i64 = 1800;

/// Overridable base URLs (tests point these at a local mock server).
#[derive(Debug, Clone)]
pub struct TempNumberEndpoints {
    pub smstome_base: String,
    pub receivesms_base: String,
}

impl Default for TempNumberEndpoints {
    fn default() -> Self {
        Self {
            smstome_base: "https://smstome.com".into(),
            receivesms_base: "https://www.receivesms.co".into(),
        }
    }
}

struct PollState {
    last_attempt: HashMap<String, i64>,        // e164 -> unix secs
    backoff_secs: HashMap<String, i64>,        // e164 -> current backoff
    last_source_request: HashMap<String, i64>, // source_id -> unix millis
}

pub struct TempNumberManager {
    db: Database,
    logger: StructuredLogger,
    http: reqwest::Client,
    endpoints: TempNumberEndpoints,
    sources: Vec<Box<dyn PublicSmsSource>>,
    ws_tx: broadcast::Sender<Value>,
    poll_started: Arc<Mutex<bool>>,
    poll_state: Arc<Mutex<PollState>>,
    data_dir: PathBuf,
}

impl Clone for TempNumberManager {
    fn clone(&self) -> Self {
        Self {
            db: self.db.clone(),
            logger: self.logger.clone(),
            http: self.http.clone(),
            endpoints: self.endpoints.clone(),
            sources: self
                .sources
                .iter()
                .map(|s| match s.meta().id {
                    "smstome" => Box::new(SmstomeSource) as Box<dyn PublicSmsSource>,
                    "receivesms_co" => Box::new(ReceivesmsCoSource) as Box<dyn PublicSmsSource>,
                    _ => unreachable!("registered source id"),
                })
                .collect(),
            ws_tx: self.ws_tx.clone(),
            poll_started: self.poll_started.clone(),
            poll_state: self.poll_state.clone(),
            data_dir: self.data_dir.clone(),
        }
    }
}

impl TempNumberManager {
    pub fn new(
        db: Database,
        logger: StructuredLogger,
        data_dir: &std::path::Path,
    ) -> NexusResult<Self> {
        Self::with_endpoints(db, logger, data_dir, TempNumberEndpoints::default())
    }

    pub fn with_endpoints(
        db: Database,
        logger: StructuredLogger,
        data_dir: &std::path::Path,
        endpoints: TempNumberEndpoints,
    ) -> NexusResult<Self> {
        let (ws_tx, _) = broadcast::channel(64);
        let mgr = Self {
            db,
            logger,
            http: crate::http()
                .timeout(Duration::from_secs(30))
                .user_agent(concat!(
                    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 ",
                    "(KHTML, like Gecko) Chrome/120.0 Safari/537.36"
                ))
                .build()
                .unwrap_or_default(),
            endpoints,
            // Multi-Provider Aggregation Engine (r17): every integration is an
            // independent adapter implementing PublicSmsSource with a uniform
            // interface (countries / numbers / messages) + per-source politeness,
            // caching, failure isolation and honest restriction state.
            // Candidate providers WITHOUT a permitted free-public-integration
            // path are deliberately excluded — see the module documentation in
            // sources.rs (temp-number.com ToS anti-scraping; SMSToMe temp-EMAIL
            // robots-disallowed; sms24.me content-signal conditions;
            // receive-smss.com 403; quackr SPA; freesmscode robots Disallow: /).
            sources: vec![Box::new(SmstomeSource), Box::new(ReceivesmsCoSource)],
            ws_tx,
            poll_started: Arc::new(Mutex::new(false)),
            poll_state: Arc::new(Mutex::new(PollState {
                last_attempt: HashMap::new(),
                backoff_secs: HashMap::new(),
                last_source_request: HashMap::new(),
            })),
            data_dir: data_dir.to_path_buf(),
        };
        mgr.migrate_legacy_rental_tables()?;
        mgr.ensure_tables()?;
        mgr.purge_legacy_rental_credentials()?;
        mgr.seed_source_rows()?;
        Ok(mgr)
    }

    /// Final-r15 cleanup: the old commercial-rental system's tables are removed
    /// on first run. Rental data has no meaning in the free aggregator.
    fn migrate_legacy_rental_tables(&self) -> NexusResult<()> {
        self.db.with_conn(|conn| {
            let old_numbers: bool = conn
                .query_row(
                    "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='tempnumber_numbers' AND sql LIKE '%provider_number_id%'",
                    [],
                    |r| r.get::<_, i64>(0),
                )
                .unwrap_or(0)
                > 0;
            let old_messages: bool = conn
                .query_row(
                    "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='tempnumber_messages' AND sql LIKE '%provider_message_sid%'",
                    [],
                    |r| r.get::<_, i64>(0),
                )
                .unwrap_or(0)
                > 0;
            if old_numbers {
                conn.execute("DROP TABLE tempnumber_numbers", [])?;
            }
            if old_messages {
                conn.execute("DROP TABLE tempnumber_messages", [])?;
            }
            Ok(())
        })
    }

    /// Removes credential-vault entries used exclusively by the removed
    /// commercial providers (same pattern as the Private Mailbox legacy purge).
    fn purge_legacy_rental_credentials(&self) -> NexusResult<()> {
        let vault = CredentialVault::new(&self.data_dir)?;
        for key in [
            "tempnumber:twilio:account_sid",
            "tempnumber:twilio:auth_token",
            "tempnumber:telnyx:api_key",
        ] {
            let _ = vault.delete_secret(key);
        }
        Ok(())
    }

    fn ensure_tables(&self) -> NexusResult<()> {
        self.db.with_conn(|conn| {
            conn.execute(
                r#"CREATE TABLE IF NOT EXISTS tempnumber_sources (
                    id TEXT PRIMARY KEY,
                    display_name TEXT NOT NULL,
                    homepage TEXT NOT NULL,
                    terms_url TEXT NOT NULL,
                    access_mode TEXT NOT NULL,
                    notes TEXT NOT NULL,
                    enabled INTEGER NOT NULL DEFAULT 1,
                    health TEXT NOT NULL DEFAULT 'unknown',
                    last_check TEXT,
                    last_success TEXT,
                    last_error TEXT,
                    last_latency_ms INTEGER
                )"#,
                [],
            )?;
            // r17: latency column for existing installs (idempotent migration).
            {
                let has_latency: i64 = conn
                    .query_row(
                        "SELECT COUNT(*) FROM pragma_table_info('tempnumber_sources') WHERE name='last_latency_ms'",
                        [],
                        |r| r.get(0),
                    )
                    .unwrap_or(0);
                if has_latency == 0 {
                    let _ = conn.execute(
                        "ALTER TABLE tempnumber_sources ADD COLUMN last_latency_ms INTEGER",
                        [],
                    );
                }
            }
            conn.execute(
                r#"CREATE TABLE IF NOT EXISTS tempnumber_countries (
                    source_id TEXT NOT NULL,
                    code TEXT NOT NULL,
                    name TEXT NOT NULL,
                    dial_code TEXT NOT NULL DEFAULT '',
                    flag TEXT NOT NULL DEFAULT '',
                    numbers_count INTEGER NOT NULL DEFAULT 0,
                    listing_path TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    PRIMARY KEY (source_id, code)
                )"#,
                [],
            )?;
            conn.execute(
                r#"CREATE TABLE IF NOT EXISTS tempnumber_numbers (
                    source_id TEXT NOT NULL,
                    e164 TEXT NOT NULL,
                    country_code TEXT NOT NULL,
                    display TEXT NOT NULL,
                    ref_path TEXT NOT NULL,
                    last_activity TEXT,
                    checked_at TEXT NOT NULL,
                    PRIMARY KEY (source_id, e164)
                )"#,
                [],
            )?;
            conn.execute(
                r#"CREATE TABLE IF NOT EXISTS tempnumber_messages (
                    id TEXT PRIMARY KEY,
                    source_id TEXT NOT NULL,
                    e164 TEXT NOT NULL,
                    sender TEXT NOT NULL,
                    body TEXT NOT NULL,
                    received_rel TEXT,
                    received_at_approx TEXT,
                    fetched_at TEXT NOT NULL,
                    content_hash TEXT NOT NULL,
                    UNIQUE (source_id, e164, content_hash)
                )"#,
                [],
            )?;
            conn.execute(
                r#"CREATE INDEX IF NOT EXISTS idx_tempnumber_messages_number_date
                    ON tempnumber_messages(e164, received_at_approx DESC)"#,
                [],
            )?;
            conn.execute(
                r#"CREATE TABLE IF NOT EXISTS tempnumber_favorites (
                    e164 TEXT PRIMARY KEY,
                    country_code TEXT NOT NULL DEFAULT '',
                    country_name TEXT NOT NULL DEFAULT '',
                    label TEXT NOT NULL DEFAULT '',
                    added_at TEXT NOT NULL
                )"#,
                [],
            )?;
            conn.execute(
                r#"CREATE TABLE IF NOT EXISTS tempnumber_history (
                    e164 TEXT PRIMARY KEY,
                    country_code TEXT NOT NULL DEFAULT '',
                    country_name TEXT NOT NULL DEFAULT '',
                    last_viewed TEXT NOT NULL,
                    view_count INTEGER NOT NULL DEFAULT 1
                )"#,
                [],
            )?;
            conn.execute(
                r#"CREATE TABLE IF NOT EXISTS tempnumber_source_restrictions (
                    source_id TEXT NOT NULL,
                    country_code TEXT NOT NULL,
                    kind TEXT NOT NULL,
                    message TEXT NOT NULL DEFAULT '',
                    detected_at TEXT NOT NULL,
                    last_checked_at TEXT NOT NULL,
                    PRIMARY KEY (source_id, country_code)
                )"#,
                [],
            )?;
            Ok(())
        })
    }

    // ── Restriction state (r17: account-gate etc., honest availability) ─────

    fn record_source_restriction(&self, source_id: &str, cc: &str, f: &SourceFailure) {
        let now = Utc::now().to_rfc3339();
        let _ = self.db.with_conn(|conn| {
            conn.execute(
                r#"INSERT INTO tempnumber_source_restrictions
                       (source_id, country_code, kind, message, detected_at, last_checked_at)
                       VALUES (?1, ?2, ?3, ?4, ?5, ?5)
                       ON CONFLICT(source_id, country_code) DO UPDATE SET
                         kind=excluded.kind, message=excluded.message,
                         last_checked_at=excluded.last_checked_at"#,
                rusqlite::params![source_id, cc, f.kind.kind_str(), f.message, now],
            )?;
            Ok(())
        });
        self.logger.warn(
            "tempnumber",
            &format!(
                "source restriction active: {source_id}/{cc} [{}] — {}",
                f.kind.kind_str(),
                f.message
            ),
        );
    }

    fn clear_source_restriction(&self, source_id: &str, cc: &str) {
        let removed = self
            .db
            .with_conn(|conn| {
                Ok(conn
                    .execute(
                        "DELETE FROM tempnumber_source_restrictions WHERE source_id=?1 AND country_code=?2",
                        rusqlite::params![source_id, cc],
                    )?
                    > 0)
            })
            .unwrap_or(false);
        if removed {
            self.logger.info(
                "tempnumber",
                &format!(
                    "source restriction cleared: {source_id}/{cc} — anonymous access restored"
                ),
            );
        }
    }

    /// Returns (kind, message, detected_at, last_checked_at) when restricted.
    fn load_restriction(
        &self,
        source_id: &str,
        cc: &str,
    ) -> Option<(String, String, String, String)> {
        self.db
            .with_conn(|conn| {
                Ok(conn
                    .query_row(
                        "SELECT kind, message, detected_at, last_checked_at \
                         FROM tempnumber_source_restrictions WHERE source_id=?1 AND country_code=?2",
                        rusqlite::params![source_id, cc],
                        |r| {
                            Ok((
                                r.get::<_, String>(0)?,
                                r.get::<_, String>(1)?,
                                r.get::<_, String>(2)?,
                                r.get::<_, String>(3)?,
                            ))
                        },
                    )
                    .ok())
            })
            .unwrap_or(None)
    }

    fn load_all_restrictions(&self) -> Vec<SourceRestrictionInfo> {
        self.db
            .with_conn(|conn| {
                let mut stmt = conn.prepare(
                    "SELECT source_id, country_code, kind, message, detected_at, last_checked_at \
                     FROM tempnumber_source_restrictions ORDER BY detected_at ASC",
                )?;
                let mapped = stmt.query_map([], |r| {
                    Ok(SourceRestrictionInfo {
                        source_id: r.get(0)?,
                        country_code: r.get(1)?,
                        kind: r.get(2)?,
                        message: r.get(3)?,
                        detected_at: r.get(4)?,
                        last_checked_at: r.get(5)?,
                    })
                })?;
                let mut vec = Vec::new();
                for item in mapped {
                    vec.push(item?);
                }
                Ok(vec)
            })
            .unwrap_or_default()
    }

    fn seed_source_rows(&self) -> NexusResult<()> {
        for src in &self.sources {
            let m = src.meta();
            self.db.with_conn(|conn| {
                conn.execute(
                    r#"INSERT INTO tempnumber_sources (id, display_name, homepage, terms_url, access_mode, notes, enabled, health)
                       VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1, 'unknown')
                       ON CONFLICT(id) DO NOTHING"#,
                    rusqlite::params![
                        m.id,
                        m.display_name,
                        m.homepage,
                        m.terms_url,
                        m.access_mode,
                        m.notes,
                    ],
                )?;
                Ok(())
            })?;
        }
        Ok(())
    }

    pub fn subscribe_events(&self) -> broadcast::Receiver<Value> {
        self.ws_tx.subscribe()
    }

    fn emit(&self, event_name: &str, payload: Value) {
        let _ = self.ws_tx.send(json!({
            "type": "tempnumber_event",
            "event": event_name,
            "payload": payload,
            "ts": Utc::now().to_rfc3339(),
        }));
    }

    fn source_enabled(&self, source_id: &str) -> bool {
        self.db
            .with_conn(|conn| {
                Ok(conn
                    .query_row(
                        "SELECT enabled FROM tempnumber_sources WHERE id = ?1",
                        [source_id],
                        |r| r.get::<_, i64>(0),
                    )
                    .unwrap_or(0)
                    != 0)
            })
            .unwrap_or(false)
    }

    /// r17: records the real measured round-trip latency (never invented) so
    /// the Auto engine and the Providers tab can rank responsiveness honestly.
    fn record_source_ok_latency(&self, source_id: &str, latency_ms: Option<u64>) {
        let now = Utc::now().to_rfc3339();
        let _ = self.db.with_conn(|conn| {
            conn.execute(
                "UPDATE tempnumber_sources SET health='healthy', last_check=?2, last_success=?2, last_error=NULL, \
                 last_latency_ms=COALESCE(?3, last_latency_ms) WHERE id=?1",
                rusqlite::params![source_id, now, latency_ms.map(|v| v as i64)],
            )?;
            Ok(())
        });
    }

    fn record_source_fail(&self, source_id: &str, err: &str) {
        let now = Utc::now().to_rfc3339();
        let _ = self.db.with_conn(|conn| {
            conn.execute(
                "UPDATE tempnumber_sources SET health='unreachable', last_check=?2, last_error=?3 WHERE id=?1",
                rusqlite::params![source_id, now, err],
            )?;
            Ok(())
        });
    }

    /// Politeness gate: enforce a minimum gap between requests to the same
    /// source across all callers. Returns when it is OK to proceed (sleeps
    /// briefly — bounded by MIN_SOURCE_REQUEST_GAP_MS).
    async fn respect_source_gap(&self, source_id: &str) {
        loop {
            let wait_ms = {
                let mut st = self.poll_state.lock().unwrap_or_else(|p| p.into_inner());
                let now_ms = Utc::now().timestamp_millis();
                let last = st.last_source_request.get(source_id).copied().unwrap_or(0);
                let wait = MIN_SOURCE_REQUEST_GAP_MS - (now_ms - last);
                if wait <= 0 {
                    st.last_source_request.insert(source_id.to_string(), now_ms);
                    return;
                }
                wait
            };
            tokio::time::sleep(Duration::from_millis(
                wait_ms.clamp(1, MIN_SOURCE_REQUEST_GAP_MS) as u64,
            ))
            .await;
        }
    }

    fn find_source(&self, source_id: &str) -> Option<&Box<dyn PublicSmsSource>> {
        self.sources.iter().find(|s| s.meta().id == source_id)
    }

    fn all_sources(&self) -> &Vec<Box<dyn PublicSmsSource>> {
        &self.sources
    }

    // ── State ────────────────────────────────────────────────────────────────

    pub fn get_state(&self) -> NexusResult<TempNumberStateSnapshot> {
        let mut sources = Vec::new();
        for src in self.all_sources() {
            let m = src.meta();
            let (enabled, health, last_check, last_success, last_error, last_latency_ms) = self
                .db
                .with_conn(|conn| {
                    Ok(conn
                        .query_row(
                            "SELECT enabled, health, last_check, last_success, last_error, last_latency_ms FROM tempnumber_sources WHERE id=?1",
                            [m.id],
                            |r| {
                                Ok((
                                    r.get::<_, i64>(0)? != 0,
                                    r.get::<_, String>(1)?,
                                    r.get::<_, Option<String>>(2)?,
                                    r.get::<_, Option<String>>(3)?,
                                    r.get::<_, Option<String>>(4)?,
                                    r.get::<_, Option<i64>>(5)?,
                                ))
                            },
                        )
                        .unwrap_or((true, "unknown".into(), None, None, None, None)))
                })?;
            let countries_cached: i64 = self.db.with_conn(|conn| {
                Ok(conn
                    .query_row(
                        "SELECT COUNT(*) FROM tempnumber_countries WHERE source_id=?1",
                        [m.id],
                        |r| r.get::<_, i64>(0),
                    )
                    .unwrap_or(0))
            })?;
            let numbers_cached: i64 = self.db.with_conn(|conn| {
                Ok(conn
                    .query_row(
                        "SELECT COUNT(*) FROM tempnumber_numbers WHERE source_id=?1",
                        [m.id],
                        |r| r.get::<_, i64>(0),
                    )
                    .unwrap_or(0))
            })?;
            sources.push(SourceStatus {
                source_id: m.id.to_string(),
                display_name: m.display_name.to_string(),
                homepage: m.homepage.to_string(),
                terms_url: m.terms_url.to_string(),
                access_mode: m.access_mode.to_string(),
                notes: m.notes.to_string(),
                enabled,
                health,
                last_check,
                last_success,
                last_error,
                last_latency_ms,
                countries_cached,
                numbers_cached,
            });
        }
        let favorites = self.list_favorites()?;
        let history = self.list_history()?;
        let cached_messages: i64 = self.db.with_conn(|conn| {
            Ok(conn
                .query_row("SELECT COUNT(*) FROM tempnumber_messages", [], |r| {
                    r.get::<_, i64>(0)
                })
                .unwrap_or(0))
        })?;
        Ok(TempNumberStateSnapshot {
            sources,
            favorites,
            history,
            cached_messages,
            polling_interval_secs: SMS_POLL_INTERVAL_SECS,
            restrictions: self.load_all_restrictions(),
            public_inbox_notice: "All inboxes in this module are PUBLIC and SHARED: anyone who \
                knows the number can read its messages. Never use them for banking, sensitive \
                accounts or anything you need to recover. This module is for legitimate, \
                low-stakes use only — never to circumvent identity checks or anti-abuse systems."
                .to_string(),
        })
    }

    // ── Auto-pick (dynamic selection engine, r16) ────────────────────────────

    /// Choose the best currently-known public number using ONLY real,
    /// locally-observed evidence (cached rows, message retrievals, OTP
    /// detections, favourites/history, live source health). No network call is
    /// made here: Auto ranks what NEXUS has actually verified this session and
    /// refuses honestly when no evidence exists. Being accessible does NOT
    /// mean a third-party service will accept the number.
    pub fn auto_pick(&self) -> NexusResult<Value> {
        #[derive(Default)]
        struct Cand {
            source_id: String,
            e164: String,
            country_code: String,
            country_name: String,
            checked_at: Option<String>,
            last_activity_rfc3339: Option<String>,
            msg_count: i64,
            last_fetch_at: Option<String>,
            otp_count: i64,
            last_otp_at: Option<String>,
            favorite: bool,
            view_count: i64,
            health: String,
            source_enabled: bool,
            recent_source_error: bool,
            last_latency_ms: Option<i64>,
        }

        let mut cands = self.db.with_conn(|conn| {
            let mut out: Vec<Cand> = Vec::new();
            let mut stmt = conn.prepare(
                // r17: account-gated / restricted source-country pairs are never
                // candidates — Auto must not surface numbers NEXUS cannot read.
                r#"SELECT n.source_id, n.e164, n.country_code, n.checked_at, n.last_activity,
                          COALESCE(s.health,'unknown'), COALESCE(s.enabled,1),
                          COALESCE(c.name,''), s.last_error, s.last_latency_ms
                   FROM tempnumber_numbers n
                   LEFT JOIN tempnumber_sources s ON s.id = n.source_id
                   LEFT JOIN tempnumber_countries c ON c.source_id = n.source_id AND c.code = n.country_code
                   LEFT JOIN tempnumber_source_restrictions r ON r.source_id = n.source_id AND r.country_code = n.country_code
                   WHERE r.source_id IS NULL"#,
            )?;
            let mapped = stmt.query_map([], |r| {
                Ok(Cand {
                    source_id: r.get(0)?,
                    e164: r.get(1)?,
                    country_code: r.get(2)?,
                    checked_at: r.get(3)?,
                    last_activity_rfc3339: r.get::<_, Option<String>>(4)?,
                    health: r.get(5)?,
                    source_enabled: r.get::<_, i64>(6)? != 0,
                    country_name: r.get(7)?,
                    recent_source_error: r.get::<_, Option<String>>(8)?.is_some(),
                    last_latency_ms: r.get::<_, Option<i64>>(9)?,
                    ..Cand::default()
                })
            })?;
            for c in mapped {
                out.push(c?);
            }

            // Message-count evidence per number (counts only; OTP evidence is
            // judged separately by the real intelligence engine below).
            let mut mstmt = conn.prepare(
                "SELECT e164, COUNT(*), MAX(fetched_at) FROM tempnumber_messages GROUP BY e164",
            )?;
            let mapped = mstmt.query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, i64>(1)?,
                    r.get::<_, Option<String>>(2)?,
                ))
            })?;
            let mut stats: std::collections::HashMap<String, (i64, Option<String>)> =
                std::collections::HashMap::new();
            for row in mapped {
                let (e164, cnt, last_fetch) = row?;
                stats.insert(e164, (cnt, last_fetch));
            }
            for c in out.iter_mut() {
                if let Some((cnt, lf)) = stats.get(&c.e164) {
                    c.msg_count = *cnt;
                    c.last_fetch_at = lf.clone();
                }
            }

            // Favourites / history evidence.
            let mut fstmt = conn.prepare("SELECT e164 FROM tempnumber_favorites")?;
            let favs: std::collections::HashSet<String> = fstmt
                .query_map([], |r| r.get::<_, String>(0))?
                .filter_map(|r| r.ok())
                .collect();
            let mut hstmt = conn.prepare("SELECT e164, view_count FROM tempnumber_history")?;
            let hist: std::collections::HashMap<String, i64> = hstmt
                .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))?
                .filter_map(|r| r.ok())
                .collect();
            for c in out.iter_mut() {
                c.favorite = favs.contains(&c.e164);
                c.view_count = *hist.get(&c.e164).unwrap_or(&0);
            }
            Ok(out)
        })?;

        // OTP evidence is judged by the SAME intelligence engine used for
        // Temp Mail OTP detection — no substring guessing.
        let otp_stats: std::collections::HashMap<String, (i64, Option<String>)> =
            self.db.with_conn(|conn| {
                let mut stmt =
                    conn.prepare("SELECT e164, sender, body, fetched_at FROM tempnumber_messages")?;
                let mapped = stmt.query_map([], |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, String>(3)?,
                    ))
                })?;
                let mut acc: std::collections::HashMap<String, (i64, i64, Option<String>)> =
                    std::collections::HashMap::new();
                for row in mapped {
                    let (e164, sender, body, fetched) = row?;
                    let intel = analyze_message_intelligence(&sender, &body, &[]);
                    let e = acc.entry(e164).or_insert((0, 0, None));
                    e.1 += 1;
                    if !intel.otp_candidates.is_empty() {
                        e.0 += 1;
                        let is_newer = match e.2.as_ref() {
                            Some(prev) => {
                                match (
                                    chrono::DateTime::parse_from_rfc3339(prev),
                                    chrono::DateTime::parse_from_rfc3339(&fetched),
                                ) {
                                    (Ok(a), Ok(b)) => b > a,
                                    _ => true,
                                }
                            }
                            None => true,
                        };
                        if is_newer {
                            e.2 = Some(fetched);
                        }
                    }
                }
                Ok(acc
                    .into_iter()
                    .map(|(k, (otp, _msgs, last))| (k, (otp, last)))
                    .collect())
            })?;
        for c in cands.iter_mut() {
            if let Some((otp, last)) = otp_stats.get(&c.e164) {
                c.otp_count = *otp;
                c.last_otp_at = last.clone();
            }
        }

        if cands.is_empty() {
            return Err(NexusError::Internal(
                "No evidence yet: Auto ranks numbers NEXUS has actually observed. \
                 Open any country in the Explorer once, then Auto will pick from \
                 real observations."
                    .into(),
            ));
        }

        let now = Utc::now();
        let age_secs = |ts: &Option<String>| -> Option<i64> {
            ts.as_ref()
                .and_then(|s| chrono::DateTime::parse_from_rfc3339(s).ok())
                .map(|t| (now - t.with_timezone(&chrono::Utc)).num_seconds().max(0))
        };

        // Signal weights (documented; every point grounded in local evidence):
        //  - source health (live, from the last source probe)
        //  - inbox-verified recency (a real successful retrieval of this inbox)
        //  - OTP evidence recency (an OTP-like message actually received)
        //  - data freshness (how recently the listing was checked)
        //  - source-listed activity recency
        //  - user preference (favourite) and consultation history
        //  - recent source failures (explicit penalty)
        let mut best: Option<(&Cand, i64, Vec<Value>)> = None;
        let mut considered = 0usize;

        for c in &cands {
            if !c.source_enabled || c.health == "unreachable" {
                continue; // never pick a disabled / known-dead source
            }
            considered += 1;
            let mut score: i64 = 0;
            let mut signals: Vec<Value> = Vec::new();
            let mut push = |pts: i64, sig: &str, detail: String, verified: bool| {
                score += pts;
                signals.push(json!({
                    "signal": sig, "points": pts, "detail": detail, "verified": verified
                }));
            };

            match c.health.as_str() {
                "healthy" => push(
                    25,
                    "source_healthy",
                    format!("{} is healthy", c.source_id),
                    true,
                ),
                "unknown" => push(
                    8,
                    "source_unprobed",
                    "source not checked yet — neutral".into(),
                    false,
                ),
                "degraded" => push(
                    2,
                    "source_degraded",
                    "source recently degraded".into(),
                    true,
                ),
                _ => {}
            }

            // r17 responsiveness: real measured round-trip latency of the last
            // successful source operation (never invented; recorded only when
            // the source actually answered).
            if c.health == "healthy" {
                if let Some(ms) = c.last_latency_ms {
                    // 0 ms is a real (sub-millisecond local) measurement — the
                    // fastest possible; it is included, never skipped.
                    if ms < 1500 {
                        push(
                            6,
                            "source_responsive",
                            format!("fast source round-trip ({} ms)", ms),
                            true,
                        );
                    } else if ms < 4000 {
                        push(
                            3,
                            "source_responsive",
                            format!("acceptable source round-trip ({} ms)", ms),
                            true,
                        );
                    }
                }
            }

            if let Some(age) = age_secs(&c.last_fetch_at) {
                if age < 600 {
                    push(
                        20,
                        "inbox_verified",
                        format!("inbox retrieved {}s ago", age),
                        true,
                    );
                } else if age < 3600 {
                    push(
                        14,
                        "inbox_verified",
                        format!("inbox retrieved {}m ago", age / 60),
                        true,
                    );
                } else if age < 21_600 {
                    push(
                        8,
                        "inbox_verified",
                        format!("inbox retrieved {}h ago", age / 3600),
                        true,
                    );
                } else if c.msg_count > 0 {
                    push(
                        4,
                        "inbox_cached",
                        "older cached inbox — verify on open".into(),
                        true,
                    );
                }
            }

            if let Some(age) = age_secs(&c.last_otp_at) {
                if age < 7200 {
                    push(
                        18,
                        "otp_evidence",
                        format!("OTP-like message {}m ago", age / 60),
                        true,
                    );
                } else if age < 86_400 {
                    push(
                        10,
                        "otp_evidence",
                        format!("OTP-like message {}h ago", age / 3600),
                        true,
                    );
                } else if c.otp_count > 0 {
                    push(
                        4,
                        "otp_evidence",
                        "older OTP-like message in cache".into(),
                        true,
                    );
                }
            }

            if c.msg_count > 5 {
                push(
                    6,
                    "active_inbox",
                    format!("{} cached messages", c.msg_count),
                    true,
                );
            } else if c.msg_count > 0 {
                push(
                    3,
                    "active_inbox",
                    format!("{} cached message(s)", c.msg_count),
                    true,
                );
            }

            if let Some(age) = age_secs(&c.checked_at) {
                if age < 1800 {
                    push(
                        12,
                        "fresh_listing",
                        format!("listing checked {}m ago", age / 60),
                        true,
                    );
                } else if age < 7200 {
                    push(
                        8,
                        "fresh_listing",
                        format!("listing checked {}h ago", age / 3600),
                        true,
                    );
                } else if age < 86_400 {
                    push(
                        4,
                        "fresh_listing",
                        "listing checked within 24h".into(),
                        true,
                    );
                }
            }

            if let Some(age) = age_secs(&c.last_activity_rfc3339) {
                if age < 3600 {
                    push(
                        10,
                        "recent_activity",
                        format!("source shows activity {}m ago", age / 60),
                        true,
                    );
                } else if age < 86_400 {
                    push(
                        6,
                        "recent_activity",
                        "source shows activity within 24h".into(),
                        true,
                    );
                } else {
                    push(
                        2,
                        "recent_activity",
                        "source-listed activity is older".into(),
                        true,
                    );
                }
            }

            if c.favorite {
                push(8, "favourite", "one of your favourites".into(), true);
            }
            if c.view_count > 0 {
                push(
                    4,
                    "consulted_before",
                    format!("consulted {}× before", c.view_count),
                    true,
                );
            }
            if c.recent_source_error {
                push(
                    -10,
                    "recent_source_error",
                    "source error recorded recently".into(),
                    true,
                );
            }

            match &best {
                Some((_, s, _)) if *s >= score => {}
                _ => best = Some((c, score, signals)),
            }
        }

        let (c, score, mut signals) = best.ok_or_else(|| {
            NexusError::Internal(
                "No eligible number: every known source is disabled or unreachable. \
                     Re-enable a source in Providers or browse the Explorer once it recovers."
                    .into(),
            )
        })?;
        signals.sort_by_key(|s| -(s["points"].as_i64().unwrap_or(0)));
        // r17: top 5 (was 4) so the explicit responsiveness criterion remains
        // visible alongside the stronger evidence signals.
        signals.truncate(5);

        let has_verified = signals.iter().any(|s| s["signal"] == "inbox_verified");
        let has_otp = signals.iter().any(|s| s["signal"] == "otp_evidence");
        let headline = if has_verified && has_otp {
            "Recently verified inbox with OTP evidence — the strongest observation NEXUS has"
                .to_string()
        } else if has_verified {
            "Recently verified inbox — strongest observation NEXUS has".to_string()
        } else if has_otp {
            "Recent OTP evidence observed on this number".to_string()
        } else {
            "Best currently accessible option from your observed data".to_string()
        };

        Ok(json!({
            "picked": {
                "e164": c.e164,
                "source_id": c.source_id,
                "country_code": c.country_code,
                "country_name": if c.country_name.is_empty() { c.country_code.clone() } else { c.country_name.clone() },
            },
            "score": score,
            "headline": headline,
            "signals": signals,
            "considered": considered,
            "disclaimer": "Accessibility is NOT acceptance: no guarantee any third-party \
                           service will accept this number. Ranking uses only locally \
                           observed evidence; nothing is simulated.",
            "generated_at": now.to_rfc3339(),
        }))
    }

    // ── Countries ────────────────────────────────────────────────────────────

    /// Countries for one source (or all enabled sources when source_id is
    /// None). Cached 30 min; `refresh` bypasses the TTL politely (single call).
    pub async fn countries(
        &self,
        source_id: Option<&str>,
        refresh: bool,
    ) -> NexusResult<Vec<SourceCountry>> {
        let selected: Vec<&Box<dyn PublicSmsSource>> = self
            .all_sources()
            .iter()
            .filter(|s| source_id.is_none() || source_id == Some(s.meta().id))
            .filter(|s| self.source_enabled(s.meta().id))
            .collect();
        let mut out = Vec::new();
        for src in selected {
            let id = src.meta().id;
            let now = Utc::now().timestamp();
            let cache_fresh: i64 = self
                .db
                .with_conn(|conn| {
                    Ok(conn
                        .query_row(
                            "SELECT MAX(strftime('%s', updated_at)) FROM tempnumber_countries WHERE source_id=?1",
                            [id],
                            |r| r.get::<_, Option<i64>>(0),
                        )
                        .unwrap_or(None)
                        .unwrap_or(0))
                })?;
            let fresh = !refresh && (now - cache_fresh) < COUNTRIES_CACHE_TTL_SECS;
            if fresh {
                let mut rows = self.load_cached_countries(id)?;
                out.append(&mut rows);
                continue;
            }
            self.respect_source_gap(id).await;
            let started = Instant::now();
            match src.list_countries(&self.http, &self.source_base(id)).await {
                Ok(list) => {
                    self.store_countries(id, &list)?;
                    self.record_source_ok_latency(id, Some(started.elapsed().as_millis() as u64));
                    out.extend(list);
                }
                Err(e) => {
                    self.record_source_fail(id, &e.to_string());
                    self.logger.warn(
                        "tempnumber",
                        &format!("countries fetch failed for {id}: {e}"),
                    );
                    let mut rows = self.load_cached_countries(id)?;
                    out.append(&mut rows);
                }
            }
        }
        // r17: honest restriction overlay — an account-gated country advertises
        // ZERO anonymously-accessible numbers until the source restores access.
        for row in out.iter_mut() {
            if let Some((kind, _, _, _)) = self.load_restriction(&row.source_id, &row.code) {
                row.numbers_count = 0;
                row.restriction = Some(kind);
            }
        }
        Ok(out)
    }

    fn source_base(&self, source_id: &str) -> String {
        match source_id {
            "smstome" => self.endpoints.smstome_base.clone(),
            "receivesms_co" => self.endpoints.receivesms_base.clone(),
            other => format!("https://{other}"),
        }
    }

    fn load_cached_countries(&self, source_id: &str) -> NexusResult<Vec<SourceCountry>> {
        self.db.with_conn(|conn| {
            let mut stmt = conn.prepare(
                "SELECT code, name, dial_code, flag, numbers_count, listing_path FROM tempnumber_countries WHERE source_id=?1 ORDER BY numbers_count DESC, name ASC",
            )?;
            let mapped = stmt.query_map([source_id], |r| {
                Ok(SourceCountry {
                    source_id: source_id.to_string(),
                    code: r.get(0)?,
                    name: r.get(1)?,
                    dial_code: r.get(2)?,
                    flag: r.get(3)?,
                    numbers_count: r.get(4)?,
                    listing_path: r.get(5)?,
                    restriction: None,
                })
            })?;
            let mut vec = Vec::new();
            for item in mapped {
                vec.push(item?);
            }
            Ok(vec)
        })
    }

    fn store_countries(&self, source_id: &str, list: &[SourceCountry]) -> NexusResult<()> {
        let now = Utc::now().to_rfc3339();
        self.db.with_conn(|conn| {
            for c in list {
                conn.execute(
                    r#"INSERT INTO tempnumber_countries (source_id, code, name, dial_code, flag, numbers_count, listing_path, updated_at)
                       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
                       ON CONFLICT(source_id, code) DO UPDATE SET
                         name=excluded.name, dial_code=excluded.dial_code, flag=excluded.flag,
                         numbers_count=excluded.numbers_count, listing_path=excluded.listing_path,
                         updated_at=excluded.updated_at"#,
                    rusqlite::params![
                        source_id,
                        c.code,
                        c.name,
                        c.dial_code,
                        c.flag,
                        c.numbers_count,
                        c.listing_path,
                        now,
                    ],
                )?;
            }
            Ok(())
        })
    }

    // ── Numbers (country explorer) ───────────────────────────────────────────

    /// Live listing of public numbers for a country on a source. Results are
    /// cached in tempnumber_numbers so favorites/messages can resolve refs
    /// offline and fallback can cross sources.
    pub async fn browse_numbers(
        &self,
        source_id: &str,
        country_code: &str,
        page: u32,
    ) -> NexusResult<Vec<SourceNumber>> {
        let src = self
            .find_source(source_id)
            .ok_or_else(|| NexusError::Validation(format!("Unknown source '{source_id}'.")))?;
        if !self.source_enabled(source_id) {
            return Err(NexusError::Validation(
                "This source is currently disabled in NEXUS.".into(),
            ));
        }
        let cc = country_code.trim().to_ascii_uppercase();
        // listing path from cache; fetch countries if unknown to us
        let listing_path: Option<String> = self.db.with_conn(|conn| {
            Ok(conn
                .query_row(
                    "SELECT listing_path FROM tempnumber_countries WHERE source_id=?1 AND code=?2",
                    rusqlite::params![source_id, cc],
                    |r| r.get::<_, String>(0),
                )
                .ok())
        })?;
        let listing_path = match listing_path {
            Some(p) => p,
            None => {
                let list = self.countries(Some(source_id), false).await?;
                list.iter()
                    .find(|c| c.code == cc)
                    .map(|c| c.listing_path.clone())
                    .ok_or_else(|| {
                        NexusError::NotFound(format!(
                            "Country {cc} is not published by this source."
                        ))
                    })?
            }
        };
        let country = SourceCountry {
            source_id: source_id.to_string(),
            code: cc.clone(),
            name: String::new(),
            dial_code: String::new(),
            flag: String::new(),
            numbers_count: 0,
            listing_path,
            restriction: None,
        };
        self.respect_source_gap(source_id).await;
        let started = Instant::now();
        match src
            .list_numbers(&self.http, &self.source_base(source_id), &country, page)
            .await
        {
            Ok(numbers) => {
                self.record_source_ok_latency(
                    source_id,
                    Some(started.elapsed().as_millis() as u64),
                );
                // r17: a successful anonymous read auto-restores availability.
                self.clear_source_restriction(source_id, &cc);
                self.store_numbers(source_id, &numbers)?;
                Ok(numbers)
            }
            Err(f) => {
                // r17: an account gate is NOT a source outage — the source
                // answered correctly, only this country is restricted. Record
                // the restriction without degrading whole-source health.
                if f.kind == SourceErrorKind::AccountGate {
                    self.record_source_restriction(source_id, &cc, &f);
                } else {
                    self.record_source_fail(source_id, &f.to_string());
                }
                Err(f.into())
            }
        }
    }

    fn store_numbers(&self, source_id: &str, numbers: &[SourceNumber]) -> NexusResult<()> {
        let now = Utc::now().to_rfc3339();
        self.db.with_conn(|conn| {
            for n in numbers {
                conn.execute(
                    r#"INSERT INTO tempnumber_numbers (source_id, e164, country_code, display, ref_path, last_activity, checked_at)
                       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
                       ON CONFLICT(source_id, e164) DO UPDATE SET
                         display=excluded.display, ref_path=excluded.ref_path,
                         last_activity=excluded.last_activity, checked_at=excluded.checked_at"#,
                    rusqlite::params![
                        source_id,
                        n.e164,
                        n.country_code,
                        n.display,
                        n.ref_path,
                        n.last_activity,
                        now,
                    ],
                )?;
            }
            Ok(())
        })
    }

    // ── Messages ─────────────────────────────────────────────────────────────

    /// Fetches the public inbox for one number. Resolution order:
    /// explicit source_id → cached refs (most recently checked first) →
    /// honest error. On source failure the next source that knows the number
    /// is tried (fallback); per-source failures are recorded and reported.
    pub async fn fetch_messages(
        &self,
        e164_raw: &str,
        source_id: Option<&str>,
        refresh: bool,
    ) -> NexusResult<Value> {
        let e164 = normalize_e164(e164_raw).ok_or_else(|| {
            NexusError::Validation("Number must be a valid international number.".into())
        })?;

        let mut ordered_refs: Vec<(String, String)> = self.db.with_conn(|conn| {
            let mut stmt = conn.prepare(
                "SELECT source_id, ref_path, checked_at FROM tempnumber_numbers WHERE e164=?1 ORDER BY checked_at DESC",
            )?;
            let mapped = stmt.query_map([&e164], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
            })?;
            let mut vec = Vec::new();
            for item in mapped {
                vec.push(item?);
            }
            Ok(vec)
        })?;
        if let Some(explicit) = source_id {
            ordered_refs.retain(|(sid, _)| sid == explicit);
        }

        if ordered_refs.is_empty() {
            // Number never seen via any source: try refreshing the source the
            // user asked for (or all enabled) country listings is too broad —
            // be honest instead.
            return Err(NexusError::NotFound(
                "This number is not known to any enabled public source yet. Browse it in the \
                 Country Explorer first (NEXUS only reads numbers the sources actually publish \
                 — nothing is invented)."
                    .into(),
            ));
        }

        let now_ts = Utc::now().timestamp();
        let last_fetch: i64 = self.db.with_conn(|conn| {
            Ok(conn
                .query_row(
                    "SELECT MAX(strftime('%s', fetched_at)) FROM tempnumber_messages WHERE e164=?1",
                    [&e164],
                    |r| r.get::<_, Option<i64>>(0),
                )
                .unwrap_or(None)
                .unwrap_or(0))
        })?;
        let cache_fresh = !refresh && (now_ts - last_fetch) < INBOX_CACHE_TTL_SECS;

        let mut per_source_errors: Vec<Value> = Vec::new();

        for (sid, ref_path) in &ordered_refs {
            if !self.source_enabled(sid) {
                per_source_errors.push(json!({"source": sid, "error": "source disabled"}));
                continue;
            }
            let Some(src) = self.find_source(sid) else {
                continue;
            };
            if cache_fresh {
                let cached = self.load_cached_messages(&e164)?;
                if !cached.is_empty() {
                    return Ok(self.messages_response(&e164, sid.clone(), cached, true, None));
                }
            }
            self.respect_source_gap(sid).await;
            let started = Instant::now();
            match src
                .fetch_messages(&self.http, &self.source_base(sid), ref_path)
                .await
            {
                Ok(inbox) => {
                    self.record_source_ok_latency(sid, Some(started.elapsed().as_millis() as u64));
                    // r17: successful anonymous inbox read auto-restores the
                    // source/country restriction if one was active.
                    let (known_cc, _) = self.resolve_country_for(&e164, None, None);
                    if !known_cc.is_empty() {
                        self.clear_source_restriction(sid, &known_cc);
                    }
                    if let Some(site_e164) = &inbox.e164 {
                        if site_e164 != &e164 {
                            self.logger.warn(
                                "tempnumber",
                                &format!(
                                    "source {sid} page for {e164} shows {site_e164} — keeping {e164}"
                                ),
                            );
                        }
                    }
                    let (new_count, _) = self.store_messages(sid, &e164, &inbox.messages)?;
                    let messages = self.load_cached_messages(&e164)?;
                    self.bump_history(&e164);
                    let notice = if new_count > 0 {
                        Some(format!("{new_count} new message(s) ingested from {sid}."))
                    } else {
                        None
                    };
                    return Ok(self.messages_response(&e164, sid.clone(), messages, false, notice));
                }
                Err(f) => {
                    // r17: account gate ≠ source outage (see browse_numbers).
                    if f.kind != SourceErrorKind::AccountGate {
                        self.record_source_fail(sid, &f.to_string());
                    }
                    per_source_errors.push(
                        json!({"source": sid, "error": f.to_string(), "kind": f.kind.kind_str()}),
                    );
                    if f.kind == SourceErrorKind::AccountGate {
                        let (known_cc, _) = self.resolve_country_for(&e164, None, None);
                        if !known_cc.is_empty() {
                            self.record_source_restriction(sid, &known_cc, &f);
                        }
                    }
                    self.logger.warn(
                        "tempnumber",
                        &format!("inbox fetch failed on {sid} for {e164}: {f}"),
                    );
                    // fall through to next source that knows this number
                }
            }
        }

        if cache_fresh || !refresh {
            let cached = self.load_cached_messages(&e164)?;
            if !cached.is_empty() {
                return Ok(self.messages_response(
                    &e164,
                    "cache".into(),
                    cached,
                    true,
                    Some(
                        "Live sources failed; serving the locally cached copy (public data)."
                            .into(),
                    ),
                ));
            }
        }
        Err(NexusError::Network(format!(
            "All known sources failed for {e164}: {}",
            per_source_errors
                .iter()
                .filter_map(|v| v.get("error").and_then(|e| e.as_str()))
                .collect::<Vec<_>>()
                .join(" | ")
        )))
    }

    fn messages_response(
        &self,
        e164: &str,
        source_used: String,
        messages: Vec<PublicSmsMessage>,
        from_cache: bool,
        notice: Option<String>,
    ) -> Value {
        let fav = self.is_favorite(e164).unwrap_or(false);
        json!({
            "e164": e164,
            "source_used": source_used,
            "from_cache": from_cache,
            "notice": notice,
            "favorited": fav,
            "messages": messages,
        })
    }

    fn store_messages(
        &self,
        source_id: &str,
        e164: &str,
        incoming: &[crate::tempnumber::sources::SourceSms],
    ) -> NexusResult<(usize, usize)> {
        let now = Utc::now().to_rfc3339();
        let mut inserted = 0usize;
        let mut updated = 0usize;
        let mut total = 0usize;
        for sms in incoming {
            total += 1;
            let hash = content_hash(&sms.sender, &sms.body);
            let approx = sms.received_rel.as_deref().and_then(rel_time_to_rfc3339);
            let exists: i64 = self.db.with_conn(|conn| {
                Ok(conn
                    .query_row(
                        "SELECT COUNT(*) FROM tempnumber_messages WHERE source_id=?1 AND e164=?2 AND content_hash=?3",
                        rusqlite::params![source_id, e164, hash],
                        |r| r.get::<_, i64>(0),
                    )
                    .unwrap_or(0))
            })?;
            if exists == 0 {
                self.db.with_conn(|conn| {
                    conn.execute(
                        r#"INSERT INTO tempnumber_messages (id, source_id, e164, sender, body, received_rel, received_at_approx, fetched_at, content_hash)
                           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)"#,
                        rusqlite::params![
                            uuid::Uuid::new_v4().to_string(),
                            source_id,
                            e164,
                            sms.sender,
                            sms.body,
                            sms.received_rel,
                            approx,
                            now,
                            hash,
                        ],
                    )?;
                    Ok(())
                })?;
                inserted += 1;
            } else {
                // Same message seen again: refresh the relative-time window and
                // last-seen, keep everything else untouched.
                self.db.with_conn(|conn| {
                    conn.execute(
                        r#"UPDATE tempnumber_messages SET received_rel=?4, received_at_approx=?5, fetched_at=?6
                           WHERE source_id=?1 AND e164=?2 AND content_hash=?3"#,
                        rusqlite::params![source_id, e164, hash, sms.received_rel, approx, now],
                    )?;
                    Ok(())
                })?;
                updated += 1;
            }
        }
        Ok((inserted, total - updated))
    }

    fn load_cached_messages(&self, e164: &str) -> NexusResult<Vec<PublicSmsMessage>> {
        self.db.with_conn(|conn| {
            let mut stmt = conn.prepare(
                r#"SELECT id, source_id, sender, body, received_rel, received_at_approx, fetched_at
                   FROM tempnumber_messages WHERE e164=?1
                   ORDER BY COALESCE(received_at_approx, fetched_at) DESC
                   LIMIT 300"#,
            )?;
            let mapped = stmt.query_map([e164], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, Option<String>>(4)?,
                    r.get::<_, Option<String>>(5)?,
                    r.get::<_, String>(6)?,
                ))
            })?;
            let mut out = Vec::new();
            for row in mapped {
                let (id, sid, sender, body, rel, approx, fetched) = row?;
                let intel = analyze_message_intelligence(&sender, &body, &[]);
                out.push(PublicSmsMessage {
                    id,
                    source_id: sid,
                    e164: e164.to_string(),
                    sender,
                    body,
                    received_rel: rel,
                    received_at_approx: approx,
                    fetched_at: fetched,
                    otp_candidates: intel
                        .otp_candidates
                        .iter()
                        .map(|c| OtpCandidateDto {
                            code: c.code.clone(),
                            confidence: c.confidence.clone(),
                            score: c.score as i64,
                            source: c.source.clone(),
                            label: c.label.clone(),
                            context_snippet: c.context_snippet.clone(),
                        })
                        .collect(),
                    links: intel
                        .all_links
                        .iter()
                        .map(|l| VerificationLinkDto {
                            url: l.url.clone(),
                            destination_domain: l.destination_domain.clone(),
                            anchor_text: l.anchor_text.clone(),
                            is_verification: l.is_verification,
                            scheme: l.scheme.clone(),
                            warning: l.warning.clone(),
                        })
                        .collect(),
                });
            }
            Ok(out)
        })
    }

    // ── Favorites & history ──────────────────────────────────────────────────

    pub async fn toggle_favorite(
        &self,
        e164_raw: &str,
        country_code: Option<&str>,
        country_name: Option<&str>,
    ) -> NexusResult<Value> {
        let e164 = normalize_e164(e164_raw)
            .ok_or_else(|| NexusError::Validation("Invalid international number.".into()))?;
        let fav = self.is_favorite(&e164)?;
        if fav {
            self.db.with_conn(|conn| {
                conn.execute("DELETE FROM tempnumber_favorites WHERE e164=?1", [&e164])?;
                Ok(())
            })?;
            self.emit(
                "favorite_changed",
                json!({"e164": e164, "favorited": false}),
            );
            Ok(json!({"e164": e164, "favorited": false}))
        } else {
            let (cc, cname) = self.resolve_country_for(&e164, country_code, country_name);
            let now = Utc::now().to_rfc3339();
            self.db.with_conn(|conn| {
                conn.execute(
                    r#"INSERT INTO tempnumber_favorites (e164, country_code, country_name, label, added_at)
                       VALUES (?1, ?2, ?3, '', ?4)
                       ON CONFLICT(e164) DO NOTHING"#,
                    rusqlite::params![e164, cc, cname, now],
                )?;
                Ok(())
            })?;
            // make sure the poller can resolve this number's ref later
            self.ensure_ref_known(&e164).await;
            self.emit("favorite_changed", json!({"e164": e164, "favorited": true}));
            Ok(json!({"e164": e164, "favorited": true}))
        }
    }

    /// If no source ref is cached for the number yet, ask each enabled source
    /// (via its countries + a couple of likely country listings) is too broad;
    /// instead we look the number up in the cached listings of every source.
    /// If still unknown, the favorite is kept but polling will honestly skip
    /// it until the user browses its country once.
    async fn ensure_ref_known(&self, e164: &str) {
        let known: i64 = self
            .db
            .with_conn(|conn| {
                Ok(conn
                    .query_row(
                        "SELECT COUNT(*) FROM tempnumber_numbers WHERE e164=?1",
                        [e164],
                        |r| r.get::<_, i64>(0),
                    )
                    .unwrap_or(0))
            })
            .unwrap_or(0);
        if known == 0 {
            self.logger.warn(
                "tempnumber",
                &format!(
                    "Favorite {e164} has no known source page yet — background polling for it starts after its country is browsed once."
                ),
            );
        }
    }

    fn resolve_country_for(
        &self,
        e164: &str,
        country_code: Option<&str>,
        country_name: Option<&str>,
    ) -> (String, String) {
        if let (Some(cc), Some(cn)) = (country_code, country_name) {
            return (cc.to_ascii_uppercase(), cn.to_string());
        }
        // derive from cache (listing rows know their country)
        let from_cache: Option<(String, String)> = self.db.with_conn(|conn| {
            Ok(conn
                .query_row(
                    "SELECT country_code, COALESCE((SELECT name FROM tempnumber_countries c WHERE c.source_id=n.source_id AND c.code=n.country_code), country_code) FROM tempnumber_numbers n WHERE n.e164=?1 LIMIT 1",
                    [e164],
                    |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
                )
                .ok())
        })
        .unwrap_or(None);
        from_cache.unwrap_or_else(|| (String::new(), String::new()))
    }

    fn bump_history(&self, e164: &str) {
        let (cc, cname) = self.resolve_country_for(e164, None, None);
        let now = Utc::now().to_rfc3339();
        let _ = self.db.with_conn(|conn| {
            conn.execute(
                r#"INSERT INTO tempnumber_history (e164, country_code, country_name, last_viewed, view_count)
                   VALUES (?1, ?2, ?3, ?4, 1)
                   ON CONFLICT(e164) DO UPDATE SET last_viewed=excluded.last_viewed, view_count=view_count+1,
                     country_code=CASE WHEN ?2 != '' THEN ?2 ELSE country_code END,
                     country_name=CASE WHEN ?3 != '' THEN ?3 ELSE country_name END"#,
                rusqlite::params![e164, cc, cname, now],
            )?;
            Ok(())
        });
    }

    fn is_favorite(&self, e164: &str) -> NexusResult<bool> {
        self.db.with_conn(|conn| {
            Ok(conn
                .query_row(
                    "SELECT COUNT(*) FROM tempnumber_favorites WHERE e164=?1",
                    [e164],
                    |r| r.get::<_, i64>(0),
                )
                .unwrap_or(0)
                > 0)
        })
    }

    pub fn list_favorites(&self) -> NexusResult<Vec<FavoriteNumber>> {
        self.db.with_conn(|conn| {
            let mut stmt = conn.prepare(
                "SELECT e164, country_code, country_name, label, added_at FROM tempnumber_favorites ORDER BY added_at DESC",
            )?;
            let mapped = stmt.query_map([], |r| {
                Ok(FavoriteNumber {
                    e164: r.get(0)?,
                    country_code: r.get(1)?,
                    country_name: r.get(2)?,
                    label: r.get(3)?,
                    added_at: r.get(4)?,
                })
            })?;
            let mut vec = Vec::new();
            for item in mapped {
                vec.push(item?);
            }
            Ok(vec)
        })
    }

    pub fn list_history(&self) -> NexusResult<Vec<HistoryEntry>> {
        self.db.with_conn(|conn| {
            let mut stmt = conn.prepare(
                "SELECT e164, country_code, country_name, last_viewed, view_count FROM tempnumber_history ORDER BY last_viewed DESC LIMIT 100",
            )?;
            let mapped = stmt.query_map([], |r| {
                Ok(HistoryEntry {
                    e164: r.get(0)?,
                    country_code: r.get(1)?,
                    country_name: r.get(2)?,
                    last_viewed: r.get(3)?,
                    view_count: r.get(4)?,
                })
            })?;
            let mut vec = Vec::new();
            for item in mapped {
                vec.push(item?);
            }
            Ok(vec)
        })
    }

    pub fn clear_history(&self) -> NexusResult<Value> {
        self.db.with_conn(|conn| {
            conn.execute("DELETE FROM tempnumber_history", [])?;
            Ok(())
        })?;
        Ok(json!({"cleared": true}))
    }

    /// Privacy erasure: delete all locally cached messages of one number.
    pub fn delete_cached_messages(&self, e164_raw: &str) -> NexusResult<Value> {
        let e164 = normalize_e164(e164_raw)
            .ok_or_else(|| NexusError::Validation("Invalid international number.".into()))?;
        let before: i64 = self.db.with_conn(|conn| {
            Ok(conn
                .query_row(
                    "SELECT COUNT(*) FROM tempnumber_messages WHERE e164=?1",
                    [&e164],
                    |r| r.get::<_, i64>(0),
                )
                .unwrap_or(0))
        })?;
        self.db.with_conn(|conn| {
            conn.execute("DELETE FROM tempnumber_messages WHERE e164=?1", [&e164])?;
            Ok(())
        })?;
        Ok(json!({"e164": e164, "deleted_messages": before}))
    }

    pub fn search_messages(&self, query: &str) -> NexusResult<Vec<PublicSmsMessage>> {
        let q = query.trim();
        if q.is_empty() {
            return Ok(Vec::new());
        }
        if q.len() > 120 {
            return Err(NexusError::Validation("Query too long.".into()));
        }
        self.db.with_conn(|conn| {
            let mut stmt = conn.prepare(
                r#"SELECT id, source_id, e164, sender, body, received_rel, received_at_approx, fetched_at
                   FROM tempnumber_messages
                   WHERE sender LIKE ?1 OR body LIKE ?1
                   ORDER BY COALESCE(received_at_approx, fetched_at) DESC
                   LIMIT 200"#,
            )?;
            let pattern = format!("%{}%", q.replace('%', "").replace('_', ""));
            let mapped = stmt.query_map([pattern], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, String>(4)?,
                    r.get::<_, Option<String>>(5)?,
                    r.get::<_, Option<String>>(6)?,
                    r.get::<_, String>(7)?,
                ))
            })?;
            let mut out = Vec::new();
            for row in mapped {
                let (id, sid, e164, sender, body, rel, approx, fetched) = row?;
                let intel = analyze_message_intelligence(&sender, &body, &[]);
                out.push(PublicSmsMessage {
                    id,
                    source_id: sid,
                    e164,
                    sender,
                    body,
                    received_rel: rel,
                    received_at_approx: approx,
                    fetched_at: fetched,
                    otp_candidates: intel
                        .otp_candidates
                        .iter()
                        .map(|c| OtpCandidateDto {
                            code: c.code.clone(),
                            confidence: c.confidence.clone(),
                            score: c.score as i64,
                            source: c.source.clone(),
                            label: c.label.clone(),
                            context_snippet: c.context_snippet.clone(),
                        })
                        .collect(),
                    links: intel
                        .all_links
                        .iter()
                        .map(|l| VerificationLinkDto {
                            url: l.url.clone(),
                            destination_domain: l.destination_domain.clone(),
                            anchor_text: l.anchor_text.clone(),
                            is_verification: l.is_verification,
                            scheme: l.scheme.clone(),
                            warning: l.warning.clone(),
                        })
                        .collect(),
                });
            }
            Ok(out)
        })
    }

    pub fn set_source_enabled(&self, source_id: &str, enabled: bool) -> NexusResult<Value> {
        if self.find_source(source_id).is_none() {
            return Err(NexusError::Validation(format!(
                "Unknown source '{source_id}'."
            )));
        }
        self.db.with_conn(|conn| {
            conn.execute(
                "UPDATE tempnumber_sources SET enabled=?2 WHERE id=?1",
                rusqlite::params![source_id, enabled as i64],
            )?;
            Ok(())
        })?;
        self.emit(
            "source_enabled_changed",
            json!({"source_id": source_id, "enabled": enabled}),
        );
        Ok(json!({"source_id": source_id, "enabled": enabled}))
    }

    // ── Background poller (polite, adaptive) ─────────────────────────────────

    pub fn spawn_public_sms_poller(&self) {
        {
            let mut started = self.poll_started.lock().unwrap_or_else(|p| p.into_inner());
            if *started {
                return;
            }
            *started = true;
        }
        let mgr = self.clone();
        tokio::spawn(async move {
            let mut ticker = tokio::time::interval(Duration::from_secs(SMS_POLL_INTERVAL_SECS));
            ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
            ticker.tick().await; // first tick immediate — skip it
            loop {
                ticker.tick().await;
                if let Err(e) = mgr.poll_favorites_once().await {
                    mgr.logger
                        .warn("tempnumber", &format!("favorites poll cycle failed: {e}"));
                }
            }
        });
    }

    async fn poll_favorites_once(&self) -> NexusResult<()> {
        let favorites = self.list_favorites()?;
        for fav in favorites {
            let now = Utc::now().timestamp();
            let (due, backoff) = {
                let st = self.poll_state.lock().unwrap_or_else(|p| p.into_inner());
                let last = st.last_attempt.get(&fav.e164).copied().unwrap_or(0);
                let bo = st.backoff_secs.get(&fav.e164).copied().unwrap_or(0);
                let due = now - last >= MIN_PER_NUMBER_POLL_SECS + bo;
                (due, bo)
            };
            if !due {
                continue;
            }
            {
                let mut st = self.poll_state.lock().unwrap_or_else(|p| p.into_inner());
                st.last_attempt.insert(fav.e164.clone(), now);
            }
            let refs: Vec<(String, String)> = self.db.with_conn(|conn| {
                let mut stmt = conn
                    .prepare("SELECT source_id, ref_path FROM tempnumber_numbers WHERE e164=?1")?;
                let mapped = stmt.query_map([&fav.e164], |r| {
                    Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
                })?;
                let mut vec = Vec::new();
                for item in mapped {
                    vec.push(item?);
                }
                Ok(vec)
            })?;
            let before: i64 = self.db.with_conn(|conn| {
                Ok(conn
                    .query_row(
                        "SELECT COUNT(*) FROM tempnumber_messages WHERE e164=?1",
                        [&fav.e164],
                        |r| r.get::<_, i64>(0),
                    )
                    .unwrap_or(0))
            })?;
            let mut any_attempted = false;
            let (fav_cc, _) = self.resolve_country_for(&fav.e164, None, None);
            for (sid, ref_path) in &refs {
                if !self.source_enabled(sid) {
                    continue;
                }
                // r17: while a fresh restriction is active for this source/country,
                // background polling skips it (no wasted requests); after the
                // re-check window the attempt doubles as the recovery probe.
                if !fav_cc.is_empty() {
                    if let Some((_, _, _, last_checked)) = self.load_restriction(sid, &fav_cc) {
                        if let Ok(dt) = chrono::DateTime::parse_from_rfc3339(&last_checked) {
                            if (Utc::now().timestamp() - dt.timestamp()) < RESTRICTION_RECHECK_SECS
                            {
                                continue;
                            }
                        }
                    }
                }
                let Some(src) = self.find_source(sid) else {
                    continue;
                };
                self.respect_source_gap(sid).await;
                any_attempted = true;
                let started = Instant::now();
                match src
                    .fetch_messages(&self.http, &self.source_base(sid), ref_path)
                    .await
                {
                    Ok(inbox) => {
                        self.record_source_ok_latency(
                            sid,
                            Some(started.elapsed().as_millis() as u64),
                        );
                        if !fav_cc.is_empty() {
                            self.clear_source_restriction(sid, &fav_cc);
                        }
                        self.store_messages(sid, &fav.e164, &inbox.messages)?;
                        {
                            let mut st = self.poll_state.lock().unwrap_or_else(|p| p.into_inner());
                            st.backoff_secs.insert(fav.e164.clone(), 0);
                        }
                        break;
                    }
                    Err(f) => {
                        // r17: account gate ≠ source outage (see browse_numbers).
                        if f.kind == SourceErrorKind::AccountGate {
                            if !fav_cc.is_empty() {
                                self.record_source_restriction(sid, &fav_cc, &f);
                            }
                        } else {
                            self.record_source_fail(sid, &f.to_string());
                        }
                    }
                }
            }
            if !any_attempted {
                // refs unknown — nothing to poll; leave a note in the logs only
                continue;
            }
            let after: i64 = self.db.with_conn(|conn| {
                Ok(conn
                    .query_row(
                        "SELECT COUNT(*) FROM tempnumber_messages WHERE e164=?1",
                        [&fav.e164],
                        |r| r.get::<_, i64>(0),
                    )
                    .unwrap_or(0))
            })?;
            if after > before {
                let latest = self.load_cached_messages(&fav.e164)?;
                let top_otp = latest
                    .first()
                    .and_then(|m| m.otp_candidates.first().map(|c| c.code.clone()));
                self.emit(
                    "new_public_sms",
                    json!({
                        "e164": fav.e164,
                        "count": after - before,
                        "latest": latest.first().map(|m| json!({
                            "sender": m.sender,
                            "body": m.body,
                            "received_rel": m.received_rel,
                            "top_otp": top_otp,
                        })),
                    }),
                );
            } else {
                // no new messages; grow backoff so we stay polite to the free service
                let mut st = self.poll_state.lock().unwrap_or_else(|p| p.into_inner());
                let nb = (backoff * 2).max(60).min(BACKOFF_MAX_SECS);
                st.backoff_secs.insert(fav.e164.clone(), nb);
            }
        }
        Ok(())
    }
}
