//! Disposable-Domain Blocklist Radar
//!
//! Embeds a snapshot of the widely-replicated open-source disposable email domain
//! blocklist (11,098 entries, snapshot of `disposable-email-domains/disposable-email-domains`
//! as of 2026-12) so NEXUS can *truthfully* tell — per provider domain — whether
//! GitHub/Genspark/Discord-style platforms that subscribe to these lists are likely
//! to reject signups from it.
//!
//! Design rules:
//! - The radar is **advisory only**: it never blocks mailbox creation, it informs
//!   ordering (Auto mode prefers unlisted domains) and honest UI chips.
//! - Matching is case-insensitive and subdomain-aware (`sub.mailinator.com` matches
//!   the listed parent `mailinator.com`).
//! - An optional runtime-updated copy (`tempmail_blocklist.txt`, refreshed weekly by
//!   the orchestrator) is merged over the embedded snapshot so the radar stays fresh
//!   without shipping a new binary.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::{OnceLock, RwLock};

/// Embedded snapshot (162 KB, ~11.1k domains). Lines are `#`-commented or bare domains.
const EMBEDDED_BLOCKLIST: &str = include_str!("data/disposable_blocklist.conf");

/// Runtime-refreshed copy lives in the app data directory.
pub const RUNTIME_FILENAME: &str = "tempmail_blocklist.txt";
/// Refresh cadence for the runtime snapshot.
pub const RUNTIME_REFRESH_INTERVAL_SECS: u64 = 7 * 24 * 3600;

/// Canonical upstream source for the runtime refresh.
pub const UPSTREAM_URL: &str =
    "https://raw.githubusercontent.com/disposable-email-domains/disposable-email-domains/main/disposable_email_blocklist.conf";

fn embedded_set() -> &'static HashSet<String> {
    static SET: OnceLock<HashSet<String>> = OnceLock::new();
    SET.get_or_init(|| {
        EMBEDDED_BLOCKLIST
            .lines()
            .map(|l| l.trim())
            .filter(|l| !l.is_empty() && !l.starts_with('#'))
            .map(|l| l.to_ascii_lowercase())
            .collect()
    })
}

fn runtime_set() -> &'static RwLock<HashSet<String>> {
    static SET: OnceLock<RwLock<HashSet<String>>> = OnceLock::new();
    SET.get_or_init(|| RwLock::new(HashSet::new()))
}

/// Replaces the runtime-refreshed entries (merged over the embedded snapshot).
pub fn set_runtime_entries(entries: Vec<String>) {
    let cleaned: HashSet<String> = entries
        .into_iter()
        .map(|l| l.trim().to_ascii_lowercase())
        .filter(|l| !l.is_empty() && !l.starts_with('#'))
        .collect();
    if let Ok(mut guard) = runtime_set().write() {
        *guard = cleaned;
    }
}

/// Loads the runtime blocklist file (if present) into the active radar set.
pub fn load_runtime_file(data_dir: &Path) -> bool {
    let path = data_dir.join(RUNTIME_FILENAME);
    match std::fs::read_to_string(&path) {
        Ok(contents) => {
            let entries: Vec<String> = contents.lines().map(|l| l.to_string()).collect();
            if entries.is_empty() {
                return false;
            }
            set_runtime_entries(entries);
            true
        }
        Err(_) => false,
    }
}

/// Persists freshly-fetched upstream entries into the app data directory.
pub fn store_runtime_file(data_dir: &Path, entries: &[String]) -> NexusStdResult {
    let path = data_dir.join(RUNTIME_FILENAME);
    std::fs::write(&path, entries.join("\n"))?;
    Ok(())
}

/// Returns the mtime (seconds since UNIX epoch) of the runtime blocklist file, if any.
pub fn runtime_file_age_secs(data_dir: &Path) -> Option<u64> {
    let path = data_dir.join(RUNTIME_FILENAME);
    let meta = std::fs::metadata(&path).ok()?;
    let mtime = meta.modified().ok()?;
    let age = std::time::SystemTime::now()
        .duration_since(mtime)
        .ok()?
        .as_secs();
    Some(age)
}

pub fn runtime_file_path(data_dir: &Path) -> PathBuf {
    data_dir.join(RUNTIME_FILENAME)
}

/// True when the given e-mail domain appears on the disposable-domain blocklist.
/// Case-insensitive and parent-suffix aware (`a.b.listed.com` matches `listed.com`).
pub fn is_disposable_domain(domain: &str) -> bool {
    let d = domain
        .trim()
        .trim_start_matches('@')
        .trim_end_matches('.')
        .to_ascii_lowercase();
    if d.is_empty() {
        return false;
    }

    let embedded = embedded_set();
    let runtime = runtime_set();

    let mut rest: &str = d.as_str();
    loop {
        if embedded.contains(rest) || runtime.read().map(|g| g.contains(rest)).unwrap_or(false) {
            return true;
        }
        match rest.find('.') {
            Some(idx) => rest = &rest[idx + 1..],
            None => break,
        }
    }
    false
}

/// Truthful advisory label: `"clean"` | `"listed"`.
pub fn radar_label_for(listed: bool) -> &'static str {
    if listed {
        "listed"
    } else {
        "clean"
    }
}

/// Aggregate advisory status for a set of radar flags:
/// `"clean"` (none listed), `"partial"` (mixed), `"listed"` (all listed),
/// `"unknown"` (no domains known yet).
pub fn aggregate_radar_status(flags: &[bool]) -> &'static str {
    if flags.is_empty() {
        return "unknown";
    }
    let listed = flags.iter().filter(|f| **f).count();
    if listed == 0 {
        "clean"
    } else if listed == flags.len() {
        "listed"
    } else {
        "partial"
    }
}

type NexusStdResult = Result<(), std::io::Error>;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_embedded_blocklist_truthful_classification() {
        // Widely-listed disposable provider domains MUST be flagged listed
        for listed in [
            "mailinator.com",
            "euploading.com",     // Mail.tm rotation domain (user's Genspark failure)
            "mail.tm",
            "guerrillamailblock.com",
            "10mail.org",         // DropMail
            "dropmail.me",
            "maildrop.cc",
            "mailto.plus",
            "tanpony.com",        // Temp-Mail.io rotation domain
        ] {
            assert!(
                is_disposable_domain(listed),
                "{listed} must be flagged as blocklisted"
            );
        }

        // Legitimate mailbox providers must NEVER be flagged
        for clean in [
            "gmail.com",
            "outlook.com",
            "proton.me",
            "fastmail.com",
            "nexus-radar-probe-a7x9.example",
        ] {
            assert!(
                !is_disposable_domain(clean),
                "{clean} must NOT be flagged as blocklisted"
            );
        }
    }

    #[test]
    fn test_case_insensitive_and_subdomain_suffix_matching() {
        assert!(is_disposable_domain("MAILINATOR.COM"));
        assert!(is_disposable_domain("  Mailinator.COM  "));
        assert!(is_disposable_domain("@mailinator.com"));
        assert!(is_disposable_domain("sub.mailinator.com"));
        assert!(is_disposable_domain("deep.sub.10mail.org"));
        // A domain merely *containing* a listed word without a listed parent stays clean
        assert!(!is_disposable_domain("mailinator.com.example.org"));
        assert!(!is_disposable_domain(""));
    }

    #[test]
    fn test_runtime_entries_merge_and_aggregate_status() {
        set_runtime_entries(vec!["nexus-runtime-listed.test".into(), "# comment".into()]);
        assert!(is_disposable_domain("nexus-runtime-listed.test"));
        assert!(is_disposable_domain("sub.nexus-runtime-listed.test"));
        set_runtime_entries(Vec::new());

        assert_eq!(aggregate_radar_status(&[]), "unknown");
        assert_eq!(aggregate_radar_status(&[false, false]), "clean");
        assert_eq!(aggregate_radar_status(&[true, false]), "partial");
        assert_eq!(aggregate_radar_status(&[true, true]), "listed");
        assert_eq!(radar_label_for(true), "listed");
        assert_eq!(radar_label_for(false), "clean");
    }
}
