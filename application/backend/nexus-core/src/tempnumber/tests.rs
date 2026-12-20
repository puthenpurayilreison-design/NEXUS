//! Temp Number (free public-SMS aggregator) tests — mock sources, no real
//! network. A local Axum mock implements the exact public contracts of
//! SMSToMe (JSON countries + SSR listing/inbox tables) and ReceiveSMS.co
//! (SSR country list, listing anchors, entry-card inbox pages), so the full
//! NEXUS path (countries → numbers → inbox → dedup → OTP → favorites →
//! fallback → privacy erasure) is verified deterministically.
//!
//! Live-source verification happens in the E2E suite (mock vs live strictly
//! separated per project rules).

use crate::tempnumber::TempNumberManager;
use crate::{NexusEngine, NexusResult};
use axum::response::IntoResponse;
use serde_json::json;
use std::net::SocketAddr;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};

/// r17: when true, the mock SMSToMe serves the real account-gate page for the
/// United Kingdom (default), reproducing the live behaviour the Explorer bug
/// was built around. Tests serialize on GATE_LOCK because the flag is global.
static GB_GATE: AtomicBool = AtomicBool::new(true);
static GATE_LOCK: Mutex<()> = Mutex::new(());
/// r17 Phase-5: when true, the mock ReceiveSMS.co answers 404 for number id
/// 24755 (a number used ONLY by the vanish/cache-fallback test).
static RSMS_VANISHED: AtomicBool = AtomicBool::new(false);
/// r17 Phase-5: when true, the mock SMSToMe answers 429 for the isolated
/// digits 447700900999 (rate-limit taxonomy test only).
static RATE_LIMITED: AtomicBool = AtomicBool::new(false);

async fn start_mock_sources() -> SocketAddr {
    let app = axum::Router::new()
        // Wildcard dispatch reproduces the real URL families (params appear
        // mid-segment on both sites, which matchit cannot express directly).
        .route(
            "/smstome/api/countries",
            axum::routing::get(smstome_countries),
        )
        .route("/smstome/{*rest}", axum::routing::get(smstome_dispatch))
        .route(
            "/receivesms/available-countries/",
            axum::routing::get(rsms_countries),
        )
        .route("/receivesms/{*rest}", axum::routing::get(rsms_dispatch))
        .fallback(|| async { axum::http::StatusCode::NOT_FOUND });
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });
    addr
}

async fn smstome_dispatch(
    axum::extract::Path(rest): axum::extract::Path<String>,
) -> axum::response::Response {
    // rest examples: "country/sweden?page=2", "sweden/phone/46…/sms/18…"
    let path = rest.split('?').next().unwrap_or("");
    if let Some(slug) = path.strip_prefix("country/") {
        return smstome_country(axum::extract::Path(slug.to_string()))
            .await
            .into_response();
    }
    if path.contains("/phone/") {
        let parts: Vec<&str> = path.split('/').collect();
        let digits = parts.get(2).copied().unwrap_or("0").to_string();
        // r17 Phase-5: isolated rate-limit injection (429 → rate_limit kind).
        if digits == "447700900999" && RATE_LIMITED.load(Ordering::SeqCst) {
            return (
                axum::http::StatusCode::TOO_MANY_REQUESTS,
                "too many requests",
            )
                .into_response();
        }
        // Simulated outage: this number's page is down on smstome → HTTP 500,
        // exercising the honest fallback path to the second source.
        if digits == "447264019290" {
            return axum::http::StatusCode::INTERNAL_SERVER_ERROR.into_response();
        }
        let id = parts.get(4).copied().unwrap_or("0").to_string();
        let slug = parts.first().copied().unwrap_or("x").to_string();
        return smstome_inbox(axum::extract::Path((slug, digits, id)))
            .await
            .into_response();
    }
    axum::response::Html(html_wrap("<p>not found</p>")).into_response()
}

async fn rsms_dispatch(
    axum::extract::Path(rest): axum::extract::Path<String>,
) -> axum::response::Response {
    let path = rest;
    if path.contains("-phone-numbers/") {
        // "{adj}-phone-numbers/{cc}/"
        let parts: Vec<&str> = path.trim_end_matches('/').split('-').collect();
        let cc = parts.last().copied().unwrap_or("x").to_string();
        let adj = parts.first().copied().unwrap_or("x").to_string();
        rsms_listing(axum::extract::Path((adj, cc)))
            .await
            .into_response()
    } else if path.contains("-phone-number/") {
        // "{cc}-phone-number/{id}/"
        let parts: Vec<&str> = path.trim_end_matches('/').split('-').collect();
        let cc = parts.first().copied().unwrap_or("x").to_string();
        let id = parts.last().copied().unwrap_or("0").to_string();
        rsms_inbox(axum::extract::Path((cc, id))).await
    } else {
        axum::response::Html(html_wrap("<p>not found</p>")).into_response()
    }
}

fn html_wrap(body: &str) -> String {
    format!("<!DOCTYPE html><html><body>{body}</body></html>")
}

async fn smstome_countries() -> axum::Json<serde_json::Value> {
    axum::Json(json!({
        "data": [
            { "id": 1, "name": "Sweden", "emoji": "\u{1F1F8}\u{1F1EE}", "dial_code": "+46", "code": "SE", "numbers_count": 1571 },
            { "id": 2, "name": "United Kingdom", "emoji": "\u{1F1EC}\u{1F1E7}", "dial_code": "+44", "code": "GB", "numbers_count": 3446 }
        ]
    }))
}

async fn smstome_country(
    axum::extract::Path(slug): axum::extract::Path<String>,
) -> axum::response::Html<String> {
    // r17: the real SMSToMe serves this account-gate page for restricted
    // countries (observed live for GB/US). Toggle with GB_GATE to simulate
    // both the restricted state and the anonymous-access recovery.
    if slug.contains("united-kingdom") && GB_GATE.load(Ordering::SeqCst) {
        return axum::response::Html(html_wrap(
            "<p>These numbers require a free account to access. \
             Please <a href=\"/sign-up\">sign up</a> first.</p>",
        ));
    }
    let digits = if slug.contains("sweden") {
        "46791460232"
    } else {
        "447194958757"
    };
    axum::response::Html(html_wrap(&format!(
        r#"<a href="/{slug}/phone/{digits}/sms/18879">+{digits}</a>
           <a href="/{slug}/phone/{digits}9/sms/18880">+{digits}9</a>"#
    )))
}

async fn smstome_inbox(
    axum::extract::Path((slug, _digits, id)): axum::extract::Path<(String, String, String)>,
) -> axum::response::Html<String> {
    let _ = (&slug, &id);
    // r17 Phase-5: Unicode + long-message fidelity branch (isolated slug).
    if slug.contains("finland") {
        let long_body = "Testo lungo di verifica continuo ".repeat(28);
        return axum::response::Html(html_wrap(&format!(
            r#"<table>
                 <tr><th>From</th><th>Received</th><th>Message</th></tr>
                 <tr><td>NBX***</td><td>3 minutes ago</td><td>Din verifieringskod är: 🎫📋 ÅÄÖ 5527 lur 7 前方可领取 您的验证码 44-88</td></tr>
                 <tr><td>LNK***</td><td>9 minutes ago</td><td>{long_body}</td></tr>
               </table>"#
        )));
    }
    axum::response::Html(html_wrap(&format!(
        r#"<table>
             <tr><th>From</th><th>Received</th><th>Message</th></tr>
             <tr><td>foodXXX</td><td>5 minutes ago</td><td>Din foodora verifieringskod är: 1249</td></tr>
             <tr><td>TINXXX</td><td>7 minutes ago</td><td>Il tuo codice Tinder è 222506 @tinder.com #222506 https://gotinder.example/verify</td></tr>
             <tr><td>ORDXXX</td><td>2 hours ago</td><td>Order #71825 shipped on 03/12/2026. Call +39 051 1234567. Track: https://example.com/t/71825</td></tr>
           </table>"#
    )))
}

async fn rsms_countries() -> axum::response::Html<String> {
    axum::response::Html(html_wrap(
        r#"<a href="/us-phone-numbers/us/">United States</a>
           <a href="/british-phone-numbers/gb/">United Kingdom</a>
           <a href="/swedish-phone-numbers/se/">Sweden</a>"#,
    ))
}

async fn rsms_listing(
    axum::extract::Path((adj, cc)): axum::extract::Path<(String, String)>,
) -> axum::response::Html<String> {
    let _ = adj;
    axum::response::Html(html_wrap(&format!(
        r#"<a href="/{cc}-phone-number/24817/">
             <span>GB</span> +44 7264 019290 <span>1 day ago</span>
           </a>
           <a href="/{cc}-phone-number/24755/">
             <span>GB</span> +44 7332 135701 <span>5 minutes ago</span>
           </a>"#
    )))
}

async fn rsms_inbox(
    axum::extract::Path((cc, id)): axum::extract::Path<(String, String)>,
) -> axum::response::Response {
    // r17 Phase-5: isolated vanish injection — number 24755 disappears (404).
    // NOTE: dispatch splits on '-', so id arrives as "number/24755".
    if id.ends_with("24755") && RSMS_VANISHED.load(Ordering::SeqCst) {
        return axum::http::StatusCode::NOT_FOUND.into_response();
    }
    let _ = cc;
    axum::response::Html(html_wrap(
        r#"<strong class="copyable" data-code="+447264019290">+44 7264 019290</strong>
           <article class="entry-card">
             <div class="entry-head"><div class="entry-left"><strong class="from-label">From</strong>
               <a href="/receive-sms-from-amazon/" class="from-link">AMAZON</a></div>
               <div class="entry-right"><span class="muted">12 minutes ago</span></div></div>
             <div class="entry-body"><div class="sms">881773 ist Ihr Amazon Sicherheitscode.</div></div>
           </article>
           <article class="entry-card">
             <div class="entry-head"><div class="entry-left"><strong class="from-label">From</strong>
               <a href="/receive-sms-from-google/" class="from-link">Google</a></div>
               <div class="entry-right"><span class="muted">34 minutes ago</span></div></div>
             <div class="entry-body"><div class="sms">If someone requests this code, it is a scam. Use code 821601 only in Google Voice app. g.co/voice/help</div></div>
           </article>"#,
    ))
    .into_response()
}

fn make_manager(addr: SocketAddr) -> NexusResult<TempNumberManager> {
    let dir = std::env::temp_dir().join(format!("nexus-tempnumber-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let db = crate::db::Database::open(&dir.join("nexus.db")).expect("db");
    let logger = crate::logging::StructuredLogger::new();
    let endpoints = crate::tempnumber::TempNumberEndpoints {
        smstome_base: format!("http://{addr}/smstome"),
        receivesms_base: format!("http://{addr}/receivesms"),
    };
    TempNumberManager::with_endpoints(db, logger, &dir, endpoints)
}

// ── parsers & helpers ────────────────────────────────────────────────────────

#[test]
fn test_normalize_e164_variants() {
    assert_eq!(
        crate::tempnumber::sources::normalize_e164("+44 7264 019290").as_deref(),
        Some("+447264019290")
    );
    assert_eq!(
        crate::tempnumber::sources::normalize_e164("447264019290").as_deref(),
        Some("+447264019290")
    );
    assert_eq!(
        crate::tempnumber::sources::normalize_e164("+44-7264-019290").as_deref(),
        Some("+447264019290")
    );
    assert_eq!(crate::tempnumber::sources::normalize_e164("123"), None);
    assert_eq!(crate::tempnumber::sources::normalize_e164(""), None);
}

#[test]
fn test_rel_time_parser() {
    use crate::tempnumber::sources::rel_time_to_rfc3339;
    let now = chrono::Utc::now();
    let five_min = rel_time_to_rfc3339("5 minutes ago").unwrap();
    let parsed = chrono::DateTime::parse_from_rfc3339(&five_min).unwrap();
    let delta = now.signed_duration_since(parsed.with_timezone(&chrono::Utc));
    assert!(
        delta.num_minutes() >= 4 && delta.num_minutes() <= 6,
        "delta={delta}"
    );

    let just = rel_time_to_rfc3339("just now").unwrap();
    let jp = chrono::DateTime::parse_from_rfc3339(&just).unwrap();
    assert!((now - jp.with_timezone(&chrono::Utc)).num_seconds() < 5);

    assert!(rel_time_to_rfc3339("2 hours ago").is_some());
    assert!(rel_time_to_rfc3339("1 day ago").is_some());
    assert!(rel_time_to_rfc3339("2 months ago").is_some());
    assert!(rel_time_to_rfc3339("unparseable garbage").is_none());
}

#[test]
fn test_content_hash_stable_excluding_rel_time() {
    use crate::tempnumber::sources::content_hash;
    assert_eq!(content_hash("A", "hello"), content_hash("A", "hello"));
    assert_ne!(content_hash("A", "hello"), content_hash("B", "hello"));
    assert_ne!(content_hash("A", "hello"), content_hash("A", "hello "));
}

// ── full flows ───────────────────────────────────────────────────────────────

#[tokio::test]
async fn test_smstome_countries_listing_and_inbox_with_otp() -> NexusResult<()> {
    let addr = start_mock_sources().await;
    let mgr = make_manager(addr)?;

    // Countries (live from mock JSON)
    let countries = mgr.countries(Some("smstome"), false).await?;
    assert_eq!(countries.len(), 2);
    let se = countries.iter().find(|c| c.code == "SE").unwrap();
    assert_eq!(se.dial_code, "+46");
    assert_eq!(se.listing_path, "/country/sweden");
    assert_eq!(se.flag, "\u{1F1F8}\u{1F1EE}");

    // Numbers (live from mock SSR listing)
    let numbers = mgr.browse_numbers("smstome", "SE", 1).await?;
    assert_eq!(numbers.len(), 2);
    assert!(numbers.iter().all(|n| n.e164.starts_with("+46")));
    assert!(numbers.iter().all(|n| n.ref_path.contains("/phone/")));

    // Inbox (live from mock SSR table) — OTP extracted, false positives rejected
    let target = &numbers[0];
    let res = mgr
        .fetch_messages(&target.e164, Some("smstome"), true)
        .await?;
    assert_eq!(res["source_used"], "smstome");
    assert_eq!(res["from_cache"], false);
    let msgs = res["messages"].as_array().unwrap();
    assert_eq!(msgs.len(), 3);

    let otp_msg = msgs
        .iter()
        .find(|m| m["body"].as_str().unwrap().contains("foodora"))
        .unwrap();
    assert!(
        otp_msg["otp_candidates"]
            .as_array()
            .unwrap()
            .iter()
            .any(|c| c["code"] == "1249"),
        "OTP 1249 must be extracted"
    );

    // Original text preserved (Unicode intact)
    assert!(
        otp_msg["body"]
            .as_str()
            .unwrap()
            .contains("Din foodora verifieringskod är: 1249")
    );

    // Link transparency: verification-style + plain links both surfaced
    let tinder_msg = msgs
        .iter()
        .find(|m| m["body"].as_str().unwrap().contains("Tinder"))
        .unwrap();
    assert!(
        tinder_msg["links"]
            .as_array()
            .unwrap()
            .iter()
            .any(|l| l["url"].as_str().unwrap().contains("gotinder.example"))
    );

    // False-positive probe: order number / date / phone-like digits must NOT be OTPs
    let noise = msgs
        .iter()
        .find(|m| m["body"].as_str().unwrap().contains("Order #"))
        .unwrap();
    assert!(
        noise["otp_candidates"].as_array().unwrap().is_empty(),
        "got {:?}",
        noise["otp_candidates"]
    );

    // Relative timestamps converted to approximate absolute times
    assert!(otp_msg["received_at_approx"].as_str().is_some());

    // Dedup: refetch (rel times changed in the mock? same) must not duplicate
    let before = msgs.len();
    mgr.fetch_messages(&target.e164, Some("smstome"), true)
        .await?;
    let res2 = mgr
        .fetch_messages(&target.e164, Some("smstome"), true)
        .await?;
    assert_eq!(res2["messages"].as_array().unwrap().len(), before);
    Ok(())
}

#[tokio::test]
async fn test_receivesms_co_full_flow() -> NexusResult<()> {
    let addr = start_mock_sources().await;
    let mgr = make_manager(addr)?;

    let countries = mgr.countries(Some("receivesms_co"), false).await?;
    assert_eq!(countries.len(), 3);
    let gb = countries.iter().find(|c| c.code == "GB").unwrap();
    assert_eq!(gb.name, "United Kingdom");
    assert_eq!(gb.listing_path, "/british-phone-numbers/gb/");

    let numbers = mgr.browse_numbers("receivesms_co", "GB", 1).await?;
    assert_eq!(numbers.len(), 2);
    assert_eq!(numbers[0].e164, "+447264019290");
    assert_eq!(numbers[0].display, "+44 7264 019290");
    assert!(numbers[0].last_activity.is_some());

    let res = mgr
        .fetch_messages("+447264019290", Some("receivesms_co"), true)
        .await?;
    assert_eq!(res["source_used"], "receivesms_co");
    let msgs = res["messages"].as_array().unwrap();
    assert_eq!(msgs.len(), 2);
    assert!(msgs.iter().any(|m| {
        m["otp_candidates"]
            .as_array()
            .unwrap()
            .iter()
            .any(|c| c["code"] == "881773")
    }));
    Ok(())
}

#[tokio::test]
async fn test_favorites_history_and_persistence_across_restart() -> NexusResult<()> {
    let addr = start_mock_sources().await;
    let dir = std::env::temp_dir().join(format!("nexus-tempnumber-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let db = crate::db::Database::open(&dir.join("nexus.db")).expect("db");
    let logger = crate::logging::StructuredLogger::new();
    let endpoints = crate::tempnumber::TempNumberEndpoints {
        smstome_base: format!("http://{addr}/smstome"),
        receivesms_base: format!("http://{addr}/receivesms"),
    };
    {
        let mgr =
            TempNumberManager::with_endpoints(db.clone(), logger.clone(), &dir, endpoints.clone())?;
        mgr.countries(Some("smstome"), false).await?;
        mgr.browse_numbers("smstome", "SE", 1).await?;
        mgr.fetch_messages("+46791460232", Some("smstome"), true)
            .await?;
        let fav = mgr
            .toggle_favorite("+46791460232", Some("SE"), Some("Sweden"))
            .await?;
        assert_eq!(fav["favorited"], true);
        let state = mgr.get_state()?;
        assert_eq!(state.favorites.len(), 1);
        assert_eq!(state.history.len(), 1);
        assert!(state.history[0].view_count >= 1);
    }
    // "Restart": fresh manager over the same data dir
    let mgr2 = TempNumberManager::with_endpoints(db.clone(), logger, &dir, endpoints)?;
    let state = mgr2.get_state()?;
    assert_eq!(state.favorites.len(), 1);
    assert_eq!(state.favorites[0].e164, "+46791460232");
    assert_eq!(state.favorites[0].country_code, "SE");
    assert_eq!(state.history.len(), 1);
    // messages persisted too
    let res = mgr2
        .fetch_messages("+46791460232", Some("smstome"), false)
        .await?;
    assert_eq!(res["messages"].as_array().unwrap().len(), 3);
    // unfavorite
    let unfav = mgr2.toggle_favorite("+46791460232", None, None).await?;
    assert_eq!(unfav["favorited"], false);
    Ok(())
}

#[tokio::test]
async fn test_fallback_to_second_source_on_primary_failure() -> NexusResult<()> {
    let addr = start_mock_sources().await;
    let mgr = make_manager(addr)?;
    // Seed refs for the same e164 on BOTH sources
    mgr.countries(Some("smstome"), false).await?;
    mgr.browse_numbers("smstome", "SE", 1).await?;
    mgr.countries(Some("receivesms_co"), false).await?;
    mgr.browse_numbers("receivesms_co", "GB", 1).await?;
    // Same E164 known to BOTH sources; smstome's ref is the most recently
    // checked (primary) and the mock answers HTTP 500 for it — the manager
    // must fall back to receivesms_co and serve the real inbox.
    // r17 fix: the "primary" ref must ALWAYS be the most recently checked —
    // the old hardcoded timestamp silently broke when the real clock passed it
    // (ordering by checked_at DESC then picked rsms first and the fallback
    // path was never exercised). Derive it from the current clock instead.
    let primary_checked_at = (chrono::Utc::now() + chrono::Duration::hours(1)).to_rfc3339();
    mgr.db.with_conn(|conn| {
        conn.execute(
            r#"INSERT OR REPLACE INTO tempnumber_numbers (source_id, e164, country_code, display, ref_path, last_activity, checked_at)
               VALUES ('smstome', '+447264019290', 'GB', '+447264019290', '/gb/phone/447264019290/sms/1', NULL, ?1)"#,
            rusqlite::params![primary_checked_at],
        )?;
        Ok(())
    })?;
    let res = mgr.fetch_messages("+447264019290", None, true).await?;
    assert_eq!(
        res["source_used"], "receivesms_co",
        "fallback must serve the inbox"
    );
    assert_eq!(res["messages"].as_array().unwrap().len(), 2);
    // health must reflect the outage honestly
    let state = mgr.get_state()?;
    let smstome = state
        .sources
        .iter()
        .find(|s| s.source_id == "smstome")
        .unwrap();
    assert_eq!(smstome.health, "unreachable");
    let rsms = state
        .sources
        .iter()
        .find(|s| s.source_id == "receivesms_co")
        .unwrap();
    assert_eq!(rsms.health, "healthy");
    Ok(())
}

#[tokio::test]
async fn test_unknown_number_rejected_honestly_and_privacy_erasure() -> NexusResult<()> {
    let addr = start_mock_sources().await;
    let mgr = make_manager(addr)?;
    // Never browsed: honest refusal (no invented inbox)
    let res = mgr.fetch_messages("+12025550111", None, true).await;
    assert!(res.is_err());

    // Seed + ingest, then privacy-erase
    mgr.countries(Some("smstome"), false).await?;
    mgr.browse_numbers("smstome", "SE", 1).await?;
    mgr.fetch_messages("+46791460232", Some("smstome"), true)
        .await?;
    let erased = mgr.delete_cached_messages("+46791460232")?;
    assert_eq!(erased["deleted_messages"].as_i64().unwrap(), 3);
    let cached_after = mgr
        .fetch_messages("+46791460232", Some("smstome"), false)
        .await;
    // cache is empty now and refresh=false + empty cache → falls through to
    // live fetch (45s TTL only guards *fresh* caches, not empty ones)
    assert!(cached_after.is_ok());
    Ok(())
}

#[tokio::test]
async fn test_message_search_and_history_clear() -> NexusResult<()> {
    let addr = start_mock_sources().await;
    let mgr = make_manager(addr)?;
    mgr.countries(Some("smstome"), false).await?;
    mgr.browse_numbers("smstome", "SE", 1).await?;
    mgr.fetch_messages("+46791460232", Some("smstome"), true)
        .await?;

    let hits = mgr.search_messages("foodora")?;
    assert_eq!(hits.len(), 1);
    assert!(hits[0].body.contains("foodora"));
    let otp_hits = mgr.search_messages("222506")?;
    assert_eq!(otp_hits.len(), 1);
    let none = mgr.search_messages("zzz-not-there")?;
    assert!(none.is_empty());

    mgr.clear_history()?;
    assert!(mgr.get_state()?.history.is_empty());
    Ok(())
}

#[tokio::test]
async fn test_source_enable_disable_and_honest_errors() -> NexusResult<()> {
    let addr = start_mock_sources().await;
    let mgr = make_manager(addr)?;
    mgr.countries(Some("smstome"), false).await?;
    mgr.browse_numbers("smstome", "SE", 1).await?;
    mgr.set_source_enabled("smstome", false)?;
    // browsing a disabled source fails honestly
    let res = mgr.browse_numbers("smstome", "SE", 1).await;
    assert!(res.is_err());
    // unknown source fails honestly
    let res2 = mgr.browse_numbers("made_up_source", "SE", 1).await;
    assert!(res2.is_err());
    // unknown country on a real source fails honestly (not invented)
    mgr.set_source_enabled("smstome", true)?;
    let res3 = mgr.browse_numbers("smstome", "ZZ", 1).await;
    assert!(res3.is_err());
    Ok(())
}

#[tokio::test]
async fn test_legacy_rental_tables_and_credentials_purged() -> NexusResult<()> {
    let addr = start_mock_sources().await;
    let dir = std::env::temp_dir().join(format!("nexus-tempnumber-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    // Simulate the r14 rental leftovers: old-schema tables + vault keys
    let db = crate::db::Database::open(&dir.join("nexus.db")).expect("db");
    db.with_conn(|conn| {
        conn.execute(
            r#"CREATE TABLE tempnumber_numbers (
                id TEXT PRIMARY KEY, provider_id TEXT NOT NULL, provider_number_id TEXT NOT NULL,
                e164 TEXT NOT NULL UNIQUE, country_code TEXT, number_type TEXT, status TEXT,
                monthly_cost REAL, monthly_currency TEXT, supports_sms INTEGER, supports_voice INTEGER,
                acquired_at TEXT, released_at TEXT, last_synced_at TEXT)"#,
            [],
        )?;
        conn.execute(
            r#"CREATE TABLE tempnumber_messages (
                id TEXT PRIMARY KEY, number_id TEXT NOT NULL, provider_id TEXT NOT NULL,
                provider_message_sid TEXT NOT NULL, from_addr TEXT, to_e164 TEXT, body TEXT,
                received_at TEXT, segments INTEGER, is_read INTEGER, otp_json TEXT, links_json TEXT)"#,
            [],
        )?;
        conn.execute(
            "INSERT INTO tempnumber_numbers (id, provider_id, provider_number_id, e164, country_code, number_type, status, supports_sms, supports_voice, acquired_at) VALUES ('x','twilio','PN1','+12025550111','US','local','active',1,0,'now')",
            [],
        )?;
        Ok(())
    })?;
    let vault = crate::tempmail::keyring::CredentialVault::new(&dir)?;
    vault.put_secret("tempnumber:twilio:auth_token", "legacy-secret-token")?;
    vault.put_secret("tempnumber:telnyx:api_key", "KEYlegacy")?;
    assert!(vault.has_secret("tempnumber:twilio:auth_token"));

    // Constructing the new manager performs the purge
    let endpoints = crate::tempnumber::TempNumberEndpoints {
        smstome_base: format!("http://{addr}/smstome"),
        receivesms_base: format!("http://{addr}/receivesms"),
    };
    let _mgr = TempNumberManager::with_endpoints(
        db.clone(),
        crate::logging::StructuredLogger::new(),
        &dir,
        endpoints,
    )?;

    // Old-schema tables must be gone (replaced by the new aggregator schema)
    let old_numbers_gone: i64 = db.with_conn(|conn| {
        Ok(conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='tempnumber_numbers' AND sql LIKE '%provider_number_id%'",
                [],
                |r| r.get::<_, i64>(0),
            )
            .unwrap_or(1))
    })?;
    let old_messages_gone: i64 = db.with_conn(|conn| {
        Ok(conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='tempnumber_messages' AND sql LIKE '%provider_message_sid%'",
                [],
                |r| r.get::<_, i64>(0),
            )
            .unwrap_or(1))
    })?;
    assert_eq!(
        old_numbers_gone, 0,
        "legacy rental numbers table must be dropped"
    );
    assert_eq!(
        old_messages_gone, 0,
        "legacy rental messages table must be dropped"
    );

    // Legacy vault keys must be erased
    assert!(!vault.has_secret("tempnumber:twilio:auth_token"));
    assert!(!vault.has_secret("tempnumber:telnyx:api_key"));
    Ok(())
}

#[tokio::test]
async fn test_engine_dispatch_wiring_and_public_notice() -> NexusResult<()> {
    let dir =
        std::env::temp_dir().join(format!("nexus-tempnumber-engine-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let engine = NexusEngine::init_at(&dir, true)?;
    let state = engine.dispatch("tempnumber_get_state", json!({})).await?;
    let sources = state["sources"].as_array().unwrap();
    assert_eq!(sources.len(), 2);
    let ids: Vec<&str> = sources
        .iter()
        .map(|s| s["source_id"].as_str().unwrap())
        .collect();
    assert!(ids.contains(&"smstome") && ids.contains(&"receivesms_co"));
    // Access modes must be honest: no key_required, no rental fields anywhere
    let text = state.to_string();
    assert!(!text.contains("monthly_rental"));
    assert!(!text.contains("key_required"));
    assert!(!text.contains("webhook_required"));
    // The public-inbox notice must be present (privacy by design)
    assert!(
        state["public_inbox_notice"]
            .as_str()
            .unwrap()
            .contains("PUBLIC")
    );
    // Unknown-number fetch through dispatch fails honestly
    let bad = engine
        .dispatch("tempnumber_messages", json!({ "e164": "+12025559999" }))
        .await;
    assert!(bad.is_err());
    Ok(())
}

// ── Auto-pick engine (r16) ───────────────────────────────────────────────────

#[tokio::test]
async fn test_auto_pick_ranks_by_real_evidence_and_refuses_without_evidence() -> NexusResult<()> {
    let addr = start_mock_sources().await;
    let mgr = make_manager(addr)?;

    // Honest refusal while the cache is empty: Auto ranks only what NEXUS
    // actually observed — it never invents availability.
    let err = mgr.auto_pick().unwrap_err().to_string();
    assert!(err.to_lowercase().contains("no evidence"), "got: {err}");

    // Gather REAL evidence: browse a listing + read one inbox (OTP messages).
    mgr.countries(Some("smstome"), false).await?;
    let numbers = mgr.browse_numbers("smstome", "SE", 1).await?;
    assert!(numbers.len() >= 2, "mock SE listing yields 2 numbers");
    let verified = &numbers[0];
    mgr.fetch_messages(&verified.e164, Some("smstome"), true)
        .await?;

    // Favourite the OTHER number: user preference alone must not beat a
    // verified inbox with OTP evidence.
    mgr.toggle_favorite(&numbers[1].e164, Some("SE"), Some("Sweden"))
        .await?;

    let decision = mgr.auto_pick()?;
    assert_eq!(decision["picked"]["e164"], verified.e164.as_str());
    assert_eq!(decision["picked"]["source_id"], "smstome");
    assert_eq!(decision["considered"], 2);
    let sig = decision["signals"].as_array().unwrap();
    assert!(
        sig.iter().any(|s| s["signal"] == "inbox_verified"),
        "signals: {sig:?}"
    );
    assert!(
        sig.iter().any(|s| s["signal"] == "otp_evidence"),
        "signals: {sig:?}"
    );
    assert!(decision["headline"].as_str().unwrap().contains("verified"));
    assert!(
        decision["disclaimer"]
            .as_str()
            .unwrap()
            .contains("NOT acceptance")
    );
    // Every signal must be marked as verified evidence (none estimated-only here)
    assert!(sig.iter().all(|s| s["verified"] == true));
    Ok(())
}

#[tokio::test]
async fn test_auto_pick_skips_disabled_and_unreachable_sources() -> NexusResult<()> {
    let addr = start_mock_sources().await;
    let mgr = make_manager(addr)?;
    mgr.countries(Some("smstome"), false).await?;
    mgr.browse_numbers("smstome", "SE", 1).await?;

    // Disabled only source → honest refusal, never an invented pick
    mgr.set_source_enabled("smstome", false)?;
    let err = mgr.auto_pick().unwrap_err().to_string();
    assert!(err.to_lowercase().contains("no eligible"), "got: {err}");

    // Re-enabled but unreachable (as after a failed probe) → still refused
    mgr.set_source_enabled("smstome", true)?;
    mgr.db.with_conn(|conn| {
        conn.execute(
            "UPDATE tempnumber_sources SET health='unreachable' WHERE id='smstome'",
            [],
        )?;
        Ok(())
    })?;
    let err2 = mgr.auto_pick().unwrap_err().to_string();
    assert!(err2.to_lowercase().contains("no eligible"), "got: {err2}");

    // Source recovers (health back to healthy) → Auto picks from real evidence
    mgr.db.with_conn(|conn| {
        conn.execute(
            "UPDATE tempnumber_sources SET health='healthy' WHERE id='smstome'",
            [],
        )?;
        Ok(())
    })?;
    let decision = mgr.auto_pick()?;
    let picked = decision["picked"]["e164"].as_str().unwrap();
    assert!(picked.starts_with("+46"), "picked: {picked}");
    assert_eq!(decision["picked"]["country_code"], "SE");
    Ok(())
}

// ── r17: SMSToMe UK account-gate — restriction lifecycle (adapter-level) ─────

#[tokio::test]
async fn test_smstome_uk_account_gate_correction_and_auto_exclusion() -> NexusResult<()> {
    let _guard = GATE_LOCK.lock().unwrap_or_else(|p| p.into_inner());
    GB_GATE.store(true, Ordering::SeqCst);
    let addr = start_mock_sources().await;
    let mgr = make_manager(addr)?;

    // Advertised state before first gate detection: GB shows the source's own count
    let countries = mgr.countries(Some("smstome"), false).await?;
    let gb = countries.iter().find(|c| c.code == "GB").unwrap();
    assert_eq!(
        gb.numbers_count, 3446,
        "advertised count before gate detection"
    );
    assert!(
        gb.restriction.is_none(),
        "no restriction before any detection"
    );

    // SE evidence for contrast
    mgr.browse_numbers("smstome", "SE", 1).await?;
    let se_numbers = mgr.browse_numbers("smstome", "SE", 1).await?;
    let se_e164 = se_numbers[0].e164.clone();
    mgr.fetch_messages(&se_e164, Some("smstome"), true).await?;

    // Selection of UK honestly fails with the account-gate classification
    let err = mgr
        .browse_numbers("smstome", "GB", 1)
        .await
        .unwrap_err()
        .to_string();
    assert!(
        err.contains("account_gate") && err.contains("requires a free account"),
        "real reason surfaced, got: {err}"
    );

    // Country listing is corrected: UK advertises ZERO anonymously-accessible
    // numbers while gated; other countries are untouched.
    let countries2 = mgr.countries(Some("smstome"), false).await?;
    let gb2 = countries2.iter().find(|c| c.code == "GB").unwrap();
    assert_eq!(gb2.numbers_count, 0, "gated country count corrected to 0");
    assert_eq!(gb2.restriction.as_deref(), Some("account_gate"));
    let se2 = countries2.iter().find(|c| c.code == "SE").unwrap();
    assert!(se2.restriction.is_none());
    assert_eq!(se2.numbers_count, 1571);

    // Cache UK numbers while anonymous access "worked" (pre-gate era evidence)
    GB_GATE.store(false, Ordering::SeqCst);
    let gb_numbers = mgr.browse_numbers("smstome", "GB", 1).await?;
    let gb_e164 = gb_numbers[0].e164.clone();
    mgr.fetch_messages(&gb_e164, Some("smstome"), true).await?;
    // Re-gate: restriction is recorded again on the failed attempt
    GB_GATE.store(true, Ordering::SeqCst);
    assert!(mgr.browse_numbers("smstome", "GB", 1).await.is_err());

    // Auto-pick must NOT surface UK numbers while restricted — even though they
    // carry the same cached evidence as the Swedish ones.
    let decision = mgr.auto_pick()?;
    let picked_cc = decision["picked"]["country_code"].as_str().unwrap();
    let picked_e164 = decision["picked"]["e164"].as_str().unwrap();
    assert_eq!(picked_cc, "SE", "gated GB must be excluded from Auto");
    assert_eq!(picked_e164, &se_e164);
    Ok(())
}

#[tokio::test]
async fn test_smstome_uk_gate_auto_restore_when_anonymous_access_returns() -> NexusResult<()> {
    let _guard = GATE_LOCK.lock().unwrap_or_else(|p| p.into_inner());
    GB_GATE.store(true, Ordering::SeqCst);
    let addr = start_mock_sources().await;
    let mgr = make_manager(addr)?;

    let _ = mgr.countries(Some("smstome"), false).await?;
    assert!(mgr.browse_numbers("smstome", "GB", 1).await.is_err());
    let gated = mgr.countries(Some("smstome"), false).await?;
    let gb_gated = gated.iter().find(|c| c.code == "GB").unwrap();
    assert_eq!(gb_gated.numbers_count, 0);
    assert_eq!(gb_gated.restriction.as_deref(), Some("account_gate"));

    // The source restores anonymous access → the first successful read
    // auto-restores the country: count back to the advertised value, no
    // restriction, and UK numbers become eligible for Auto again.
    GB_GATE.store(false, Ordering::SeqCst);
    let gb_numbers = mgr.browse_numbers("smstome", "GB", 1).await?;
    assert!(!gb_numbers.is_empty());
    let gb_e164 = gb_numbers[0].e164.clone();
    mgr.fetch_messages(&gb_e164, Some("smstome"), true).await?;

    let restored = mgr.countries(Some("smstome"), false).await?;
    let gb_restored = restored.iter().find(|c| c.code == "GB").unwrap();
    assert_eq!(gb_restored.numbers_count, 3446, "advertised count restored");
    assert!(
        gb_restored.restriction.is_none(),
        "restriction auto-cleared"
    );

    let decision = mgr.auto_pick()?;
    assert_eq!(
        decision["picked"]["country_code"], "GB",
        "UK eligible again after recovery"
    );
    Ok(())
}

// ── r17 Phase 5: deep functional verification (disappearance, Unicode, races,
//    rate-limit taxonomy) — all fault injections on isolated ids/flags. ──────

#[tokio::test]
async fn test_number_disappears_from_source_cache_fallback_is_honest() -> NexusResult<()> {
    let addr = start_mock_sources().await;
    let mgr = make_manager(addr)?;

    // Real discovery flow: browse the listing, then pick the listed number.
    let numbers = mgr.browse_numbers("receivesms_co", "GB", 1).await?;
    let target = numbers
        .iter()
        .find(|n| n.e164 == "+447332135701")
        .expect("listed number 24755 present")
        .e164
        .clone();

    // Live verify the number first (real inbox access, real retrieval).
    let res = mgr
        .fetch_messages(&target, Some("receivesms_co"), true)
        .await?;
    assert_eq!(res["source_used"], "receivesms_co");
    assert_eq!(res["from_cache"], false);
    let live_len = res["messages"].as_array().unwrap().len();
    assert!(live_len > 0);

    // The number disappears upstream (404 on its ref page).
    RSMS_VANISHED.store(true, Ordering::SeqCst);

    // Explicit refresh: cache must NOT mask the outage — honest error.
    let err = mgr
        .fetch_messages(&target, Some("receivesms_co"), true)
        .await
        .unwrap_err()
        .to_string();
    assert!(
        err.contains("404") && err.contains("All known sources failed"),
        "refresh must surface the real outage, got: {err}"
    );

    // Normal poll (no refresh): the locally cached copy is served with an
    // explicit fallback notice — never invented, clearly labelled.
    let res2 = mgr
        .fetch_messages(&target, Some("receivesms_co"), false)
        .await?;
    assert_eq!(res2["from_cache"], true);
    assert_eq!(res2["source_used"], "cache");
    let notice = res2["notice"].as_str().unwrap_or("");
    assert!(
        notice.contains("Live sources failed") && notice.contains("locally cached"),
        "fallback notice must be explicit, got: {notice}"
    );
    assert_eq!(res2["messages"].as_array().unwrap().len(), live_len);

    RSMS_VANISHED.store(false, Ordering::SeqCst);
    Ok(())
}

#[tokio::test]
async fn test_unicode_and_long_sms_bodies_preserved_and_searchable() -> NexusResult<()> {
    let addr = start_mock_sources().await;
    let mgr = make_manager(addr)?;

    // Register a number whose (isolated) inbox page serves Unicode + a long body.
    mgr.db.with_conn(|conn| {
        conn.execute(
            r#"INSERT INTO tempnumber_numbers (source_id, e164, country_code, display, ref_path, last_activity, checked_at)
               VALUES ('smstome', '+447194958758', 'FI', '+447194958758', '/finland/phone/447194958758/sms/7', NULL, ?1)"#,
            rusqlite::params![chrono::Utc::now().to_rfc3339()],
        )?;
        Ok(())
    })?;

    let res = mgr
        .fetch_messages("+447194958758", Some("smstome"), true)
        .await?;
    let msgs = res["messages"].as_array().unwrap();
    assert_eq!(msgs.len(), 2, "unicode + long messages both ingested");

    // Unicode fidelity: emoji, CJK, accented and multilingual OTP context kept byte-exact.
    let unicode = msgs
        .iter()
        .find(|m| m["body"].as_str().unwrap().contains('🎫'))
        .expect("unicode message present");
    let u_body = unicode["body"].as_str().unwrap();
    assert!(u_body.contains("🎫📋") && u_body.contains("ÅÄÖ") && u_body.contains("方可领取"));
    assert!(u_body.contains("verifieringskod"));
    assert!(u_body.contains("您的验证码"));
    let cands = unicode["otp_candidates"].as_array().unwrap();
    assert!(
        cands.iter().any(|c| c["code"] == "5527"),
        "contextual OTP detection works across multilingual noise: {:?}",
        cands.iter().map(|c| c["code"].clone()).collect::<Vec<_>>()
    );
    // Honesty: no 3-digit false positive, no date/phone false positives.
    assert!(cands.iter().all(|c| c["code"] != "552"));

    // Long body: byte-exact preservation, no truncation, NOT an OTP false positive.
    // cell_text collapses the visible text (trailing space is insignificant).
    let long_expected = "Testo lungo di verifica continuo "
        .repeat(28)
        .trim_end()
        .to_string();
    let long_msg = msgs
        .iter()
        .find(|m| m["body"].as_str().unwrap().starts_with("Testo lungo"))
        .expect("long message present");
    assert_eq!(long_msg["body"].as_str().unwrap(), long_expected);
    assert!(long_msg["otp_candidates"].as_array().unwrap().is_empty());

    // Approximate timestamps present; message search reaches Unicode content.
    assert!(unicode["received_at_approx"].as_str().is_some());
    let hits = mgr.search_messages("您的验证码")?;
    assert_eq!(hits.len(), 1, "unicode search hit");
    Ok(())
}

#[tokio::test]
async fn test_concurrent_inbox_fetches_dedupe_correctly() -> NexusResult<()> {
    let addr = start_mock_sources().await;
    let mgr = make_manager(addr)?;
    mgr.countries(Some("smstome"), false).await?;
    let numbers = mgr.browse_numbers("smstome", "SE", 1).await?;
    let se_e164 = numbers[0].e164.clone();

    // Six concurrent fetches of the same inbox (mixed refresh) — no duplicates,
    // no lost messages, no poisoned state.
    let mut handles = Vec::new();
    for i in 0..6 {
        let mgr2 = mgr.clone();
        let e = se_e164.clone();
        handles.push(tokio::spawn(async move {
            mgr2.fetch_messages(&e, Some("smstome"), i % 2 == 0).await
        }));
    }
    for h in handles {
        h.await.expect("join").expect("fetch ok");
    }

    let res = mgr.fetch_messages(&se_e164, Some("smstome"), false).await?;
    let msgs = res["messages"].as_array().unwrap();
    assert_eq!(msgs.len(), 3, "dedup keeps exactly the 3 real messages");
    let senders: std::collections::HashSet<&str> =
        msgs.iter().map(|m| m["sender"].as_str().unwrap()).collect();
    assert_eq!(senders.len(), 3, "no cross-message contamination");
    Ok(())
}

#[tokio::test]
async fn test_rate_limit_is_classified_as_rate_limit_not_account_gate() -> NexusResult<()> {
    let addr = start_mock_sources().await;
    let mgr = make_manager(addr)?;

    // Register the isolated number directly (source publishes it in reality).
    mgr.db.with_conn(|conn| {
        conn.execute(
            r#"INSERT INTO tempnumber_numbers (source_id, e164, country_code, display, ref_path, last_activity, checked_at)
               VALUES ('smstome', '+447700900999', 'SE', '+447700900999', '/sweden/phone/447700900999/sms/9', NULL, ?1)"#,
            rusqlite::params![chrono::Utc::now().to_rfc3339()],
        )?;
        Ok(())
    })?;

    RATE_LIMITED.store(true, Ordering::SeqCst);
    let err = mgr
        .fetch_messages("+447700900999", Some("smstome"), true)
        .await
        .unwrap_err()
        .to_string();
    assert!(
        err.contains("rate_limit") && err.contains("429"),
        "429 must classify as rate_limit, got: {err}"
    );
    assert!(
        !err.contains("account_gate"),
        "rate limit must NOT be misclassified as account gate"
    );

    // A rate limit is a temporary condition: NO country restriction is recorded.
    let restricted = mgr.db.with_conn(|conn| {
        Ok(conn
            .query_row(
                "SELECT COUNT(*) FROM tempnumber_source_restrictions WHERE source_id='smstome' AND country_code='SE'",
                [],
                |r| r.get::<_, i64>(0),
            )
            .unwrap_or(0))
    })?;
    assert_eq!(restricted, 0, "rate limit must not restrict the country");
    RATE_LIMITED.store(false, Ordering::SeqCst);

    // Recovery: the source answers normally again, no lingering state.
    let res = mgr
        .fetch_messages("+447700900999", Some("smstome"), true)
        .await?;
    assert_eq!(res["source_used"], "smstome");
    Ok(())
}

#[tokio::test]
async fn test_measured_source_latency_recorded_and_used_by_auto() -> NexusResult<()> {
    let addr = start_mock_sources().await;
    let mgr = make_manager(addr)?;

    // A real successful operation must record the real measured latency.
    mgr.countries(Some("smstome"), false).await?;
    let lat: Option<i64> = mgr.db.with_conn(|conn| {
        Ok(conn
            .query_row(
                "SELECT last_latency_ms FROM tempnumber_sources WHERE id='smstome'",
                [],
                |r| r.get::<_, Option<i64>>(0),
            )
            .unwrap_or(None))
    })?;
    assert!(lat.is_some(), "latency recorded on success");
    assert!(*lat.as_ref().unwrap() >= 0, "never negative");
    let state = mgr.get_state()?;
    let smstome = state
        .sources
        .iter()
        .find(|s| s.source_id == "smstome")
        .unwrap();
    assert_eq!(
        smstome.last_latency_ms, lat,
        "state exposes measured latency"
    );

    // Auto surfaces the responsiveness signal with real evidence.
    let numbers = mgr.browse_numbers("smstome", "SE", 1).await?;
    let target = numbers[0].e164.clone();
    mgr.fetch_messages(&target, Some("smstome"), true).await?;
    let decision = mgr.auto_pick()?;
    // signals are top-level in the decision payload (r16 contract)
    let signals = decision["signals"].as_array().unwrap();
    let responsive = signals
        .iter()
        .find(|s| s["signal"] == "source_responsive")
        .expect("responsiveness signal present with real latency evidence");
    assert_eq!(responsive["verified"], true);
    assert!(
        responsive["detail"]
            .as_str()
            .unwrap()
            .contains("round-trip (")
    );
    Ok(())
}
