//! The SQLite database: opening it, its tables, and the log of notifications.

use crate::error::NexusResult;
use chrono::Utc;
use rusqlite::{Connection, functions::FunctionFlags, params};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use uuid::Uuid;

pub mod repair;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppNotification {
    pub id: String,
    pub level: String,
    pub title: String,
    pub message: String,
    pub module: String,
    pub read: bool,
    pub created_at: String,
}

#[derive(Clone)]
pub struct Database {
    conn: Arc<Mutex<Connection>>,
    db_path: PathBuf,
}

impl Database {
    /// Where it lies: what belongs to it is kept beside it.
    pub(crate) fn folder(&self) -> &Path {
        self.db_path.parent().unwrap_or(Path::new("."))
    }

    /// Opens the database; a damaged one is repaired first (see `repair.rs`).
    pub fn open(db_path: &Path) -> NexusResult<Self> {
        if !repair::is_asked(db_path) {
            match Self::open_file(db_path) {
                Err(e) if repair::says_damaged(&e) => {}
                other => return other,
            }
        }
        let done = repair::repair(db_path)?;
        let db = Self::open_file(db_path)?;
        let _ = db.push_notification("warning", "core", "NEXUS repaired itself", &done.said());
        Ok(db)
    }

    fn open_file(db_path: &Path) -> NexusResult<Self> {
        if let Some(parent) = db_path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let conn = Connection::open(db_path)?;
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.pragma_update(None, "synchronous", "NORMAL")?;
        conn.pragma_update(None, "foreign_keys", "ON")?;
        // What is deleted is written over: an old password of the vault, or a page of it, does not stay in the empty places.
        conn.pragma_update(None, "secure_delete", "ON")?;
        conn.busy_timeout(std::time::Duration::from_millis(5000))?;
        // `has_text(where, what)`: what a search box means. LIKE takes % and _ for wildcards and
        // knows upper and lower case only in English: "città" did not find "CITTÀ".
        conn.create_scalar_function(
            "has_text",
            2,
            FunctionFlags::SQLITE_UTF8 | FunctionFlags::SQLITE_DETERMINISTIC,
            |c| {
                let what = c.get_raw(1).as_str()?.to_lowercase();
                Ok(match c.get_raw(0).as_str_or_null()? {
                    Some(text) => text.to_lowercase().contains(&what),
                    None => false,
                })
            },
        )?;

        let db = Self {
            conn: Arc::new(Mutex::new(conn)),
            db_path: db_path.to_path_buf(),
        };
        db.migrate()?;
        Ok(db)
    }

    #[cfg(test)]
    pub fn path(&self) -> &Path {
        &self.db_path
    }

    pub fn with_conn<F, T>(&self, f: F) -> NexusResult<T>
    where
        F: FnOnce(&Connection) -> NexusResult<T>,
    {
        let guard = self.conn.lock().unwrap_or_else(|p| p.into_inner());
        self.noticed(f(&guard))
    }

    /// Damage met while working is repaired at the next start, when nobody holds the file.
    fn noticed<T>(&self, answer: NexusResult<T>) -> NexusResult<T> {
        if let Err(e) = &answer {
            if repair::says_damaged(e) {
                repair::ask(&self.db_path);
            }
        }
        answer
    }

    pub fn with_conn_mut<F, T>(&self, f: F) -> NexusResult<T>
    where
        F: FnOnce(&mut Connection) -> NexusResult<T>,
    {
        let mut guard = self.conn.lock().unwrap_or_else(|p| p.into_inner());
        self.noticed(f(&mut guard))
    }

    /// All that was written goes into the file itself, now, and the journal beside it is emptied. When something else is
    /// reading, it happens later by itself.
    pub fn settle(&self) {
        let _ = self.with_conn(|c| Ok(c.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(()))?));
    }

    fn migrate(&self) -> NexusResult<()> {
        self.with_conn(|conn| {
            conn.execute_batch(crate::vault::documents::TABLES)?;
            conn.execute_batch(crate::vault::files::TABLES)?;
            conn.execute_batch(
                r#"
                CREATE TABLE IF NOT EXISTS settings (
                    key TEXT PRIMARY KEY,
                    value_json TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS transfers (
                    id TEXT PRIMARY KEY, name TEXT NOT NULL, size INTEGER NOT NULL,
                    service TEXT NOT NULL, created_at TEXT NOT NULL, status TEXT NOT NULL,
                    sha256 TEXT, direct TEXT, share TEXT, expires TEXT, error TEXT
                );

                CREATE TABLE IF NOT EXISTS downloads (
                    id TEXT PRIMARY KEY,
                    url TEXT NOT NULL,
                    filename TEXT NOT NULL,
                    destination_dir TEXT NOT NULL,
                    final_path TEXT NOT NULL,
                    category TEXT NOT NULL,
                    total_bytes INTEGER,
                    downloaded_bytes INTEGER NOT NULL DEFAULT 0,
                    status TEXT NOT NULL,
                    speed_bps INTEGER NOT NULL DEFAULT 0,
                    eta_secs INTEGER,
                    resumable INTEGER NOT NULL DEFAULT 0,
                    sha256 TEXT,
                    error_msg TEXT,
                    scheduled_at TEXT,
                    created_at TEXT NOT NULL,
                    completed_at TEXT
                );

                CREATE TABLE IF NOT EXISTS media_history (
                    id TEXT PRIMARY KEY,
                    platform TEXT NOT NULL,
                    source_url TEXT NOT NULL,
                    title TEXT NOT NULL,
                    author TEXT,
                    thumbnail_url TEXT,
                    quality TEXT NOT NULL,
                    audio_only INTEGER NOT NULL DEFAULT 0,
                    output_path TEXT,
                    status TEXT NOT NULL,
                    error_msg TEXT,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS conversions (
                    id TEXT PRIMARY KEY,
                    source_path TEXT NOT NULL,
                    source_name TEXT NOT NULL,
                    source_format TEXT NOT NULL,
                    target_format TEXT NOT NULL,
                    category TEXT NOT NULL,
                    quality_preset TEXT NOT NULL,
                    preserve_metadata INTEGER NOT NULL DEFAULT 1,
                    output_path TEXT NOT NULL,
                    output_bytes INTEGER,
                    status TEXT NOT NULL,
                    progress_pct REAL NOT NULL DEFAULT 0.0,
                    error_msg TEXT,
                    created_at TEXT NOT NULL,
                    completed_at TEXT
                );

                CREATE TABLE IF NOT EXISTS qr_history (
                    id TEXT PRIMARY KEY,
                    qr_type TEXT NOT NULL,
                    payload TEXT NOT NULL,
                    label TEXT NOT NULL,
                    fg_color TEXT NOT NULL,
                    bg_color TEXT NOT NULL,
                    style TEXT NOT NULL,
                    has_logo INTEGER NOT NULL DEFAULT 0,
                    favorite INTEGER NOT NULL DEFAULT 0,
                    safety_status TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS vault_meta (
                    id INTEGER PRIMARY KEY CHECK (id = 1),
                    salt_master_b64 TEXT NOT NULL,
                    wrapped_dek_master_b64 TEXT NOT NULL,
                    nonce_master_b64 TEXT NOT NULL,
                    salt_recovery_b64 TEXT NOT NULL,
                    wrapped_dek_recovery_b64 TEXT NOT NULL,
                    nonce_recovery_b64 TEXT NOT NULL,
                    argon2_m_cost INTEGER NOT NULL,
                    argon2_t_cost INTEGER NOT NULL,
                    argon2_p_cost INTEGER NOT NULL,
                    custom_categories_json TEXT NOT NULL DEFAULT '[]',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS vault_items (
                    id TEXT PRIMARY KEY,
                    category TEXT NOT NULL,
                    folder TEXT NOT NULL DEFAULT 'General',
                    favorite INTEGER NOT NULL DEFAULT 0,
                    tags_json TEXT NOT NULL DEFAULT '[]',
                    ciphertext_b64 TEXT NOT NULL,
                    nonce_b64 TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS notifications (
                    id TEXT PRIMARY KEY,
                    level TEXT NOT NULL,
                    title TEXT NOT NULL,
                    message TEXT NOT NULL,
                    module TEXT NOT NULL,
                    read INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS compression_jobs (
                    id TEXT PRIMARY KEY,
                    source_name TEXT NOT NULL,
                    category TEXT NOT NULL,
                    preset TEXT NOT NULL,
                    original_bytes INTEGER NOT NULL,
                    compressed_bytes INTEGER,
                    saved_bytes INTEGER,
                    reduction_pct REAL,
                    output_path TEXT NOT NULL,
                    status TEXT NOT NULL,
                    duration_ms INTEGER,
                    sha256 TEXT,
                    error_msg TEXT,
                    created_at TEXT NOT NULL,
                    completed_at TEXT
                );

                CREATE TABLE IF NOT EXISTS pdf_merge_history (
                    id TEXT PRIMARY KEY,
                    filename TEXT NOT NULL,
                    output_path TEXT NOT NULL,
                    page_count INTEGER NOT NULL,
                    total_input_bytes INTEGER NOT NULL,
                    output_pdf_bytes INTEGER NOT NULL,
                    saved_bytes INTEGER NOT NULL,
                    reduction_pct REAL NOT NULL,
                    page_size TEXT NOT NULL,
                    orientation TEXT NOT NULL,
                    margin_pt REAL NOT NULL,
                    compressed INTEGER NOT NULL DEFAULT 1,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS pdf_studio_history (
                    id TEXT PRIMARY KEY,
                    tool TEXT NOT NULL,
                    filename TEXT NOT NULL,
                    output_path TEXT NOT NULL,
                    input_bytes INTEGER NOT NULL,
                    output_bytes INTEGER NOT NULL,
                    page_count INTEGER NOT NULL DEFAULT 0,
                    summary TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS ai_conversations (
                    id TEXT PRIMARY KEY,
                    title TEXT NOT NULL,
                    model TEXT NOT NULL DEFAULT '',
                    system_prompt TEXT NOT NULL DEFAULT '',
                    summary_text TEXT NOT NULL DEFAULT '',
                    pinned INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS ai_messages (
                    id TEXT PRIMARY KEY,
                    conversation_id TEXT NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
                    seq INTEGER NOT NULL,
                    role TEXT NOT NULL,
                    content TEXT NOT NULL,
                    thinking TEXT NOT NULL DEFAULT '',
                    model TEXT NOT NULL DEFAULT '',
                    attachments_json TEXT NOT NULL DEFAULT '[]',
                    stats_json TEXT,
                    metadata_json TEXT NOT NULL DEFAULT '{}',
                    status TEXT NOT NULL DEFAULT 'completed',
                    error_msg TEXT,
                    created_at TEXT NOT NULL
                );

                CREATE INDEX IF NOT EXISTS idx_ai_messages_conv_seq
                    ON ai_messages(conversation_id, seq);

                CREATE TABLE IF NOT EXISTS ai_memories (
                    id TEXT PRIMARY KEY,
                    scope TEXT NOT NULL DEFAULT 'global',
                    category TEXT NOT NULL DEFAULT 'preference',
                    key TEXT NOT NULL,
                    content TEXT NOT NULL,
                    approved INTEGER NOT NULL DEFAULT 1,
                    pinned INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE INDEX IF NOT EXISTS idx_ai_memories_scope
                    ON ai_memories(scope, approved);

                CREATE TABLE IF NOT EXISTS ai_routing_telemetry (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    created_at TEXT NOT NULL,
                    task_category TEXT NOT NULL,
                    execution_mode TEXT NOT NULL,
                    provider_id TEXT NOT NULL,
                    model_name TEXT NOT NULL,
                    escalated INTEGER NOT NULL DEFAULT 0,
                    success INTEGER NOT NULL DEFAULT 1,
                    verified INTEGER NOT NULL DEFAULT 0,
                    ttft_ms REAL NOT NULL DEFAULT 0.0,
                    latency_ms REAL NOT NULL DEFAULT 0.0,
                    prompt_tokens INTEGER NOT NULL DEFAULT 0,
                    completion_tokens INTEGER NOT NULL DEFAULT 0,
                    estimated_cost_usd REAL NOT NULL DEFAULT 0.0,
                    error_code TEXT
                );

                CREATE INDEX IF NOT EXISTS idx_ai_routing_telemetry_created
                    ON ai_routing_telemetry(created_at DESC);

                CREATE TABLE IF NOT EXISTS analyzer_benchmarks (
                    id TEXT PRIMARY KEY,
                    suite_mode TEXT NOT NULL,
                    hostname TEXT NOT NULL,
                    cpu_model TEXT NOT NULL,
                    payload_json TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );

                CREATE INDEX IF NOT EXISTS idx_analyzer_benchmarks_created
                    ON analyzer_benchmarks(created_at DESC);

                CREATE TABLE IF NOT EXISTS cleaner_batches (
                    id TEXT PRIMARY KEY,
                    item_count INTEGER NOT NULL,
                    moved_count INTEGER NOT NULL,
                    skipped_count INTEGER NOT NULL,
                    reclaimed_bytes INTEGER NOT NULL,
                    trash_backend TEXT NOT NULL,
                    status TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS cleaner_history (
                    id TEXT PRIMARY KEY,
                    batch_id TEXT NOT NULL,
                    item_name TEXT NOT NULL,
                    original_path TEXT NOT NULL,
                    trash_path TEXT NOT NULL,
                    trash_info_path TEXT,
                    is_dir INTEGER NOT NULL DEFAULT 0,
                    size_bytes INTEGER NOT NULL,
                    risk_tier TEXT NOT NULL,
                    category TEXT NOT NULL,
                    rule_id TEXT NOT NULL,
                    sha256_prefix TEXT,
                    status TEXT NOT NULL,
                    error_msg TEXT,
                    created_at TEXT NOT NULL,
                    restored_at TEXT
                );

                CREATE INDEX IF NOT EXISTS idx_cleaner_history_created
                    ON cleaner_history(created_at DESC);

                CREATE TABLE IF NOT EXISTS tempmail_mailboxes (
                    id TEXT PRIMARY KEY,
                    address TEXT NOT NULL,
                    local_part TEXT NOT NULL,
                    domain TEXT NOT NULL,
                    provider_id TEXT NOT NULL,
                    provider_name TEXT NOT NULL,
                    remote_account_id TEXT NOT NULL DEFAULT '',
                    retention_label TEXT NOT NULL DEFAULT '',
                    expires_at TEXT,
                    status TEXT NOT NULL DEFAULT 'active',
                    status_reason TEXT,
                    is_active INTEGER NOT NULL DEFAULT 0,
                    is_private_domain INTEGER NOT NULL DEFAULT 0,
                    message_count INTEGER NOT NULL DEFAULT 0,
                    unread_count INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL,
                    last_activity_at TEXT NOT NULL
                );

                CREATE INDEX IF NOT EXISTS idx_tempmail_mailboxes_activity
                    ON tempmail_mailboxes(last_activity_at DESC);

                CREATE TABLE IF NOT EXISTS tempmail_messages (
                    id TEXT PRIMARY KEY,
                    mailbox_id TEXT NOT NULL REFERENCES tempmail_mailboxes(id) ON DELETE CASCADE,
                    remote_id TEXT NOT NULL,
                    from_name TEXT NOT NULL DEFAULT '',
                    from_address TEXT NOT NULL DEFAULT '',
                    to_address TEXT NOT NULL DEFAULT '',
                    subject TEXT NOT NULL DEFAULT '',
                    preview TEXT NOT NULL DEFAULT '',
                    text_body TEXT NOT NULL DEFAULT '',
                    sanitized_html_blocked TEXT NOT NULL DEFAULT '',
                    sanitized_html_images_allowed TEXT NOT NULL DEFAULT '',
                    raw_headers TEXT NOT NULL DEFAULT '',
                    otp_json TEXT NOT NULL DEFAULT '[]',
                    links_json TEXT NOT NULL DEFAULT '[]',
                    attachments_json TEXT NOT NULL DEFAULT '[]',
                    security_json TEXT NOT NULL DEFAULT '{}',
                    size_bytes INTEGER NOT NULL DEFAULT 0,
                    is_read INTEGER NOT NULL DEFAULT 0,
                    received_at TEXT NOT NULL,
                    UNIQUE(mailbox_id, remote_id)
                );

                CREATE INDEX IF NOT EXISTS idx_tempmail_messages_mailbox_date
                    ON tempmail_messages(mailbox_id, received_at DESC);

                DROP TABLE IF EXISTS tempmail_imap_config;

                UPDATE ai_messages
                SET status = 'interrupted',
                    error_msg = COALESCE(error_msg, 'Generation interrupted before completion.')
                WHERE status = 'generating';

                UPDATE conversions
                SET status = 'failed',
                    error_msg = COALESCE(error_msg, 'Conversion interrupted when application closed.')
                WHERE status IN ('queued', 'converting');

                UPDATE compression_jobs
                SET status = 'failed',
                    error_msg = COALESCE(error_msg, 'Compression interrupted when application closed.')
                WHERE status IN ('queued', 'compressing');

                UPDATE media_history
                SET status = 'failed',
                    error_msg = COALESCE(error_msg, 'Download interrupted when application closed.')
                WHERE status IN ('queued', 'downloading');

                -- r31 NEXUS LIVE (Part B): additive tables only.
                CREATE TABLE IF NOT EXISTS live_playlists (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    kind TEXT NOT NULL,
                    source_url TEXT,
                    file_path TEXT,
                    host TEXT,
                    username TEXT,
                    epg_url TEXT,
                    refresh_interval_mins INTEGER NOT NULL DEFAULT 0,
                    enabled INTEGER NOT NULL DEFAULT 1,
                    channel_count INTEGER NOT NULL DEFAULT 0,
                    last_refresh_at TEXT,
                    last_refresh_report TEXT,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS live_channels (
                    id TEXT PRIMARY KEY,
                    playlist_id TEXT NOT NULL,
                    name TEXT NOT NULL,
                    tvg_id TEXT,
                    tvg_name TEXT,
                    logo_url TEXT,
                    group_name TEXT,
                    country TEXT,
                    language TEXT,
                    url_template TEXT NOT NULL,
                    url_scheme TEXT,
                    state TEXT NOT NULL DEFAULT 'untested',
                    state_detail TEXT,
                    last_checked_at TEXT,
                    favorite INTEGER NOT NULL DEFAULT 0,
                    play_count INTEGER NOT NULL DEFAULT 0,
                    last_played_at TEXT,
                    created_at TEXT NOT NULL,
                    UNIQUE(playlist_id, url_template)
                );
                CREATE TABLE IF NOT EXISTS live_hidden_groups (
                    playlist_id TEXT NOT NULL,
                    group_name TEXT NOT NULL,
                    PRIMARY KEY (playlist_id, group_name)
                );
                CREATE TABLE IF NOT EXISTS live_epg_entries (
                    id TEXT PRIMARY KEY,
                    playlist_id TEXT NOT NULL,
                    tvg_id TEXT NOT NULL,
                    start_utc TEXT NOT NULL,
                    stop_utc TEXT,
                    title TEXT NOT NULL,
                    description TEXT
                );
                CREATE TABLE IF NOT EXISTS live_play_history (
                    id TEXT PRIMARY KEY,
                    channel_id TEXT NOT NULL,
                    playlist_id TEXT NOT NULL,
                    played_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_live_channels_playlist
                    ON live_channels(playlist_id, name);
                CREATE INDEX IF NOT EXISTS idx_live_channels_group
                    ON live_channels(playlist_id, group_name);
                CREATE INDEX IF NOT EXISTS idx_live_channels_tvg
                    ON live_channels(tvg_id);
                CREATE INDEX IF NOT EXISTS idx_live_epg_lookup
                    ON live_epg_entries(playlist_id, tvg_id, start_utc);
                CREATE INDEX IF NOT EXISTS idx_live_play_history_time
                    ON live_play_history(played_at DESC);
                "#,
            )?;
            // Idempotent column migrations for existing pre-OmniBrain user databases
            let _ = conn.execute(
                "ALTER TABLE ai_conversations ADD COLUMN summary_text TEXT NOT NULL DEFAULT ''",
                [],
            );
            let _ = conn.execute(
                "ALTER TABLE ai_messages ADD COLUMN metadata_json TEXT NOT NULL DEFAULT '{}'",
                [],
            );
            let _ = conn.execute(
                "ALTER TABLE cleaner_batches ADD COLUMN operation_id TEXT",
                [],
            );
            let _ = conn.execute(
                "ALTER TABLE cleaner_batches ADD COLUMN failed_count INTEGER NOT NULL DEFAULT 0",
                [],
            );
            let _ = conn.execute(
                "ALTER TABLE cleaner_batches ADD COLUMN verified_count INTEGER NOT NULL DEFAULT 0",
                [],
            );
            let _ = conn.execute(
                "ALTER TABLE cleaner_batches ADD COLUMN finished_at TEXT",
                [],
            );
            let _ = conn.execute(
                "ALTER TABLE cleaner_batches ADD COLUMN duration_ms INTEGER NOT NULL DEFAULT 0",
                [],
            );
            let _ = conn.execute(
                "ALTER TABLE cleaner_history ADD COLUMN item_state TEXT NOT NULL DEFAULT 'Verified'",
                [],
            );
            let _ = conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_cleaner_batches_op ON cleaner_batches(operation_id)",
                [],
            );
            // r43: media library. Additive, nullable; older rows simply lack them.
            for column in [
                "size_bytes INTEGER",
                "completed_at TEXT",
                "format_id TEXT",
                "audio_format TEXT",
                "cover_path TEXT",
                "stream_info TEXT",
                "sponsor_summary TEXT",
                "duration_secs INTEGER",
                "extras_json TEXT",
                "extras_said TEXT",
            ] {
                let _ = conn.execute(
                    &format!("ALTER TABLE media_history ADD COLUMN {column}"),
                    [],
                );
            }
            // r43: measured progress of a compression and what it works on, so it
            // can run again; NULL on older rows.
            for column in ["progress_pct REAL", "work_json TEXT"] {
                let _ = conn.execute(&format!("ALTER TABLE compression_jobs ADD COLUMN {column}"), []);
            }
            // A download that waits for the line, the page it was found on, and whose step it is, since 1.0.0.73.
            for column in ["tries INTEGER NOT NULL DEFAULT 0", "last_bytes INTEGER NOT NULL DEFAULT 0", "referer TEXT", "owner TEXT"] {
                let _ = conn.execute(&format!("ALTER TABLE downloads ADD COLUMN {column}"), []);
            }
            // Several files in one parcel, a password, and what it was made of: to send it again. Since 1.0.0.73.
            for column in ["files INTEGER NOT NULL DEFAULT 1", "locked INTEGER NOT NULL DEFAULT 0", "work TEXT"] {
                let _ = conn.execute(&format!("ALTER TABLE transfers ADD COLUMN {column}"), []);
            }
            // What is changed on the way (clip.rs), since 1.0.0.73.
            let _ = conn.execute("ALTER TABLE conversions ADD COLUMN edit_json TEXT", []);
            // NEX-6: Vault multi-method authentication (email+password / pin+password /
            // access-key). Idempotent nullable columns; legacy rows keep 'password'.
            let _ = conn.execute(
                "ALTER TABLE vault_meta ADD COLUMN auth_method TEXT NOT NULL DEFAULT 'password'",
                [],
            );
            let _ = conn.execute(
                "ALTER TABLE vault_meta ADD COLUMN profile_email TEXT",
                [],
            );
            let _ = conn.execute(
                "ALTER TABLE vault_meta ADD COLUMN salt_pinpw_b64 TEXT",
                [],
            );
            let _ = conn.execute(
                "ALTER TABLE vault_meta ADD COLUMN wrapped_dek_pinpw_b64 TEXT",
                [],
            );
            let _ = conn.execute(
                "ALTER TABLE vault_meta ADD COLUMN nonce_pinpw_b64 TEXT",
                [],
            );
            let _ = conn.execute(
                "ALTER TABLE vault_meta ADD COLUMN salt_access_b64 TEXT",
                [],
            );
            let _ = conn.execute(
                "ALTER TABLE vault_meta ADD COLUMN wrapped_dek_access_b64 TEXT",
                [],
            );
            let _ = conn.execute(
                "ALTER TABLE vault_meta ADD COLUMN nonce_access_b64 TEXT",
                [],
            );
            Ok(())
        })
    }

    pub fn push_notification(
        &self,
        level: &str,
        module: &str,
        title: &str,
        message: &str,
    ) -> NexusResult<AppNotification> {
        let notif = AppNotification {
            id: Uuid::new_v4().to_string(),
            level: level.to_string(),
            title: title.to_string(),
            message: message.to_string(),
            module: module.to_string(),
            read: false,
            created_at: Utc::now().to_rfc3339(),
        };
        self.with_conn(|conn| {
            conn.execute(
                "INSERT INTO notifications (id, level, title, message, module, read, created_at) VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6)",
                params![notif.id, notif.level, notif.title, notif.message, notif.module, notif.created_at],
            )?;
            // Keep most recent 200 notifications
            conn.execute(
                "DELETE FROM notifications WHERE id NOT IN (SELECT id FROM notifications ORDER BY created_at DESC LIMIT 200)",
                [],
            )?;
            Ok(())
        })?;
        Ok(notif)
    }

    pub fn list_notifications(&self, limit: usize) -> NexusResult<Vec<AppNotification>> {
        self.with_conn(|conn| {
            let mut stmt = conn.prepare(
                "SELECT id, level, title, message, module, read, created_at FROM notifications ORDER BY created_at DESC LIMIT ?1",
            )?;
            let rows = stmt.query_map(params![limit as i64], |row| {
                Ok(AppNotification {
                    id: row.get(0)?,
                    level: row.get(1)?,
                    title: row.get(2)?,
                    message: row.get(3)?,
                    module: row.get(4)?,
                    read: row.get::<_, i64>(5)? != 0,
                    created_at: row.get(6)?,
                })
            })?;
            let mut items = Vec::new();
            for r in rows {
                items.push(r?);
            }
            Ok(items)
        })
    }

    pub fn mark_notifications_read(&self) -> NexusResult<()> {
        self.with_conn(|conn| {
            conn.execute("UPDATE notifications SET read = 1 WHERE read = 0", [])?;
            Ok(())
        })
    }

    pub fn clear_notifications(&self) -> NexusResult<()> {
        self.with_conn(|conn| {
            conn.execute("DELETE FROM notifications", [])?;
            Ok(())
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_search_means_what_is_written() {
        let dir = tempfile::tempdir().unwrap();
        let db = Database::open(&dir.path().join("nexus.db")).unwrap();
        let has = |text: Option<&str>, what: &str| -> bool {
            db.with_conn(|c| {
                Ok(c.query_row("SELECT has_text(?1, ?2)", params![text, what], |r| r.get(0))?)
            })
            .unwrap()
        };
        assert!(has(Some("CITTÀ ALTA"), "città"));
        assert!(has(Some("Sconto 100%"), "100%"));
        assert!(
            !has(Some("1000 canali"), "100%"),
            "% is a letter like the others"
        );
        assert!(!has(Some("Rai Uno"), "_"));
        assert!(has(Some("L'Aquila"), "l'a"));
        assert!(!has(None, "a"));
    }
}
