# r17 tests.rs edits: GB gate simulation + restriction lifecycle tests

t = open('tests.rs', encoding='utf-8').read()

def rep(s, old, new, tag):
    assert s.count(old) >= 1, f"NOT FOUND [{tag}]: {old[:90]!r}"
    print(f"  tests.rs [{tag}] ok ({s.count(old)}x)")
    return s.replace(old, new)

# 1. imports + statics
t = rep(t, """use crate::tempnumber::TempNumberManager;
use crate::{NexusEngine, NexusResult};
use axum::response::IntoResponse;
use serde_json::json;
use std::net::SocketAddr;""",
"""use crate::tempnumber::TempNumberManager;
use crate::{NexusEngine, NexusResult};
use axum::response::IntoResponse;
use serde_json::json;
use std::net::SocketAddr;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

/// r17: when true, the mock SMSToMe serves the real account-gate page for the
/// United Kingdom (default), reproducing the live behaviour the Explorer bug
/// was built around. Tests serialize on GATE_LOCK because the flag is global.
static GB_GATE: AtomicBool = AtomicBool::new(true);
static GATE_LOCK: Mutex<()> = Mutex::new(());""", "statics")

# 2. mock gate branch in smstome_country
t = rep(t, """async fn smstome_country(
    axum::extract::Path(slug): axum::extract::Path<String>,
) -> axum::response::Html<String> {
    let digits = if slug.contains("sweden") { "46791460232" } else { "447194958757" };""",
"""async fn smstome_country(
    axum::extract::Path(slug): axum::extract::Path<String>,
) -> axum::response::Html<String> {
    // r17: the real SMSToMe serves this account-gate page for restricted
    // countries (observed live for GB/US). Toggle with GB_GATE to simulate
    // both the restricted state and the anonymous-access recovery.
    if slug.contains("united-kingdom") && GB_GATE.load(Ordering::SeqCst) {
        return axum::response::Html(html_wrap(
            "<p>These numbers require a free account to access. \\
             Please <a href=\\"/sign-up\\">sign up</a> first.</p>",
        ));
    }
    let digits = if slug.contains("sweden") { "46791460232" } else { "447194958757" };""", "mock gate")

open('tests.rs', 'w', encoding='utf-8').write(t)
print("mock edits OK")
