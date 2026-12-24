//! Settings: the saved choices of the user, with their limits checked.

use crate::db::Database;
use crate::error::{NexusError, NexusResult};
use chrono::Utc;
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

pub const REGISTERED_THEMES: &[&str] = &["nexus", "glassmorphism", "gold", "classic"];
pub const REGISTERED_APPEARANCES: &[&str] = &["dark", "light"];

fn default_true() -> bool {
    true
}
fn never() -> String {
    "never".into()
}
fn five() -> usize {
    5
}

fn default_share_base() -> String {
    "https://puthenpurayilreison-design.github.io/NEXUS/".into()
}

fn default_theme_id() -> String {
    "glassmorphism".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DashboardWidgetConfig {
    pub id: String,
    pub title: String,
    pub visible: bool,
    pub order: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppSettings {
    #[serde(default = "default_theme_id")]
    pub theme_id: String,
    pub theme: String,
    pub accent_color: String,
    pub animation_intensity: String,
    pub reduced_motion: bool,
    /// Messages and running work in the pill at the top of the window.
    #[serde(default = "default_true")]
    pub dynamic_island: bool,
    /// NEXUS can be used from a paired phone on the same Wi-Fi (`phone.rs`).
    #[serde(default)]
    pub phone_access: bool,
    pub sidebar_collapsed: bool,
    /// r31 Part A: open/closed state of the sidebar "Altro" section.
    #[serde(default)]
    pub sidebar_altro_open: bool,
    /// Your own sidebar: order, names, subtitles and sections (empty = as NEXUS ships it).
    #[serde(default)]
    pub sidebar_layout: serde_json::Value,

    #[serde(default = "default_share_base")]
    pub transfers_share_base: String,
    pub download_dir: String,
    /// r33: dedicated root folder for media (video/audio) downloads.
    /// Empty => platform default: Windows `C:\Nexus-Videos`, otherwise `<download_dir>/Media`.
    #[serde(default)]
    pub media_dir: String,
    pub max_simultaneous_downloads: usize,
    pub speed_limit_kbps: u64,
    pub auto_organize_folders: bool,

    pub default_conversion_quality: String,
    pub preserve_metadata: bool,
    pub conversion_output_dir: String,

    pub vault_auto_lock_minutes: u64,
    pub clipboard_auto_clear_secs: u64,
    pub redact_previews: bool,

    pub backup_dir: String,
    pub auto_backup_enabled: bool,

    pub notifications_enabled: bool,
    /// A code that arrives by mail or message is copied by itself.
    #[serde(default)]
    pub code_copy: bool,
    /// And told by the system, too, when NEXUS is not in front.
    #[serde(default)]
    pub code_system: bool,
    pub launch_on_startup: bool,
    pub start_minimized: bool,
    #[serde(default)]
    pub minimize_to_tray: bool,

    /// The keys that open NEXUS from any program, "Ctrl+Alt+N"; empty when there are none (`hotkey.rs`).
    #[serde(default)]
    pub hotkey: String,
    /// NEXUS in the "Send to" menu of the files in Windows.
    #[serde(default = "default_true")]
    pub send_to: bool,
    /// When the window comes back, what was copied meanwhile is offered: a link, files, a picture.
    #[serde(default = "default_true")]
    pub clipboard_offers: bool,
    /// The computer does not fall asleep while something is not finished.
    #[serde(default = "default_true")]
    pub keep_awake: bool,
    /// While a game fills the screen what NEXUS does works only in the time that is left over.
    #[serde(default = "default_true")]
    pub play_aside: bool,
    /// And the downloads wait until it is over.
    #[serde(default)]
    pub play_downloads_wait: bool,
    /// A copy of everything NEXUS knows, by itself: never | day | week | month (`copies.rs`).
    #[serde(default = "never")]
    pub copy_every: String,
    /// How many of those copies stay.
    #[serde(default = "five")]
    pub copy_keep: usize,
    pub update_channel: String,
    pub auto_check_updates: bool,

    pub dashboard_widgets: Vec<DashboardWidgetConfig>,
}

impl AppSettings {
    pub fn default_for_base_dir(base_dir: &Path) -> Self {
        let dl_dir = dirs::download_dir()
            .unwrap_or_else(|| base_dir.join("Downloads"))
            .join("NEXUS");
        let conv_dir = base_dir.join("Converted");
        let backup_dir = base_dir.join("Backups");

        Self {
            theme_id: default_theme_id(),
            theme: "dark".to_string(),
            accent_color: "#38BDF8".to_string(),
            animation_intensity: "fluid".to_string(),
            reduced_motion: false,
            dynamic_island: true,
            phone_access: false,
            sidebar_collapsed: false,
            sidebar_altro_open: false,
            sidebar_layout: serde_json::Value::Null,

            transfers_share_base: default_share_base(),
            download_dir: dl_dir.to_string_lossy().into_owned(),
            media_dir: String::new(),
            max_simultaneous_downloads: 3,
            speed_limit_kbps: 0,
            auto_organize_folders: true,

            default_conversion_quality: "high".to_string(),
            preserve_metadata: true,
            conversion_output_dir: conv_dir.to_string_lossy().into_owned(),

            vault_auto_lock_minutes: 15,
            clipboard_auto_clear_secs: 20,
            redact_previews: true,

            backup_dir: backup_dir.to_string_lossy().into_owned(),
            auto_backup_enabled: false,

            notifications_enabled: true,
            code_copy: false,
            code_system: false,
            launch_on_startup: false,
            start_minimized: false,
            minimize_to_tray: false,
            hotkey: String::new(),
            send_to: true,
            clipboard_offers: true,
            keep_awake: true,
            play_aside: true,
            play_downloads_wait: false,
            copy_every: never(),
            copy_keep: five(),
            update_channel: "stable".to_string(),
            auto_check_updates: false,

            dashboard_widgets: vec![
                DashboardWidgetConfig {
                    id: "telemetry".into(),
                    title: "Live System Telemetry".into(),
                    visible: true,
                    order: 0,
                },
                DashboardWidgetConfig {
                    id: "downloads".into(),
                    title: "Download Transfer Overview".into(),
                    visible: true,
                    order: 1,
                },
                DashboardWidgetConfig {
                    id: "vault".into(),
                    title: "Private Vault Security Status".into(),
                    visible: true,
                    order: 2,
                },
                DashboardWidgetConfig {
                    id: "quick_launch".into(),
                    title: "Module Quick Launch".into(),
                    visible: true,
                    order: 3,
                },
                DashboardWidgetConfig {
                    id: "recent_files".into(),
                    title: "Recent Processed Files".into(),
                    visible: true,
                    order: 4,
                },
            ],
        }
    }

    /// Normalizes loaded preferences from storage so unknown or corrupted theme/appearance
    /// identifiers fall back deterministically to safe registered defaults without startup failure.
    pub fn sanitize_with_fallback(&mut self) -> bool {
        let mut changed = false;
        let normalized_theme_id = self.theme_id.trim().to_ascii_lowercase();
        if normalized_theme_id != self.theme_id {
            self.theme_id = normalized_theme_id;
            changed = true;
        }
        let normalized_mode = self.theme.trim().to_ascii_lowercase();
        if normalized_mode != self.theme {
            self.theme = normalized_mode;
            changed = true;
        }

        // Migrate legacy payloads where a theme name was written into `theme`.
        if REGISTERED_THEMES.contains(&self.theme.as_str()) {
            self.theme_id = self.theme.clone();
            self.theme = "dark".to_string();
            changed = true;
        }

        if !REGISTERED_THEMES.contains(&self.theme_id.as_str()) {
            self.theme_id = default_theme_id();
            changed = true;
        }
        if !REGISTERED_APPEARANCES.contains(&self.theme.as_str()) {
            self.theme = "dark".to_string();
            changed = true;
        }
        if !matches!(
            self.animation_intensity.as_str(),
            "fluid" | "subtle" | "none"
        ) {
            self.animation_intensity = "fluid".to_string();
            changed = true;
        }
        if crate::hotkey::tidy(&self.hotkey).as_ref() != Some(&self.hotkey) {
            self.hotkey = crate::hotkey::tidy(&self.hotkey).unwrap_or_default();
            changed = true;
        }
        if !crate::copies::EVERY.iter().any(|e| e.0 == self.copy_every) {
            self.copy_every = never();
            changed = true;
        }
        changed
    }

    /// r33: the folder media downloads land in. Custom `media_dir` wins; empty
    /// means platform default: Windows `C:\Nexus-Videos`, otherwise `<download_dir>/Media`.
    pub fn effective_media_dir(&self) -> PathBuf {
        let custom = self.media_dir.trim();
        if !custom.is_empty() {
            return PathBuf::from(custom);
        }
        #[cfg(target_os = "windows")]
        {
            return PathBuf::from("C:\\Nexus-Videos");
        }
        #[cfg(not(target_os = "windows"))]
        {
            PathBuf::from(&self.download_dir).join("Media")
        }
    }

    pub fn validate(&self) -> NexusResult<()> {
        if self.sidebar_layout.to_string().len() > 32_000 {
            return Err(NexusError::Validation(
                "The sidebar layout is too large.".into(),
            ));
        }
        if !REGISTERED_THEMES.contains(&self.theme_id.as_str()) {
            return Err(NexusError::Validation(
                "Theme ID must be 'nexus', 'glassmorphism', 'gold' or 'classic'.".into(),
            ));
        }
        if !REGISTERED_APPEARANCES.contains(&self.theme.as_str()) {
            return Err(NexusError::Validation(
                "Theme appearance mode must be 'dark' or 'light'.".into(),
            ));
        }
        if !matches!(
            self.animation_intensity.as_str(),
            "fluid" | "subtle" | "none"
        ) {
            return Err(NexusError::Validation(
                "Animation intensity must be 'fluid', 'subtle', or 'none'.".into(),
            ));
        }
        if !self.accent_color.starts_with('#')
            || self.accent_color.len() != 7
            || !self.accent_color[1..]
                .chars()
                .all(|c| c.is_ascii_hexdigit())
        {
            return Err(NexusError::Validation(
                "Accent color must be a valid 7-character hex string (#RRGGBB).".into(),
            ));
        }
        if self.max_simultaneous_downloads == 0 || self.max_simultaneous_downloads > 16 {
            return Err(NexusError::Validation(
                "Max simultaneous downloads must be between 1 and 16.".into(),
            ));
        }
        if self.vault_auto_lock_minutes == 0 || self.vault_auto_lock_minutes > 1440 {
            return Err(NexusError::Validation(
                "Vault auto-lock timeout must be between 1 and 1440 minutes.".into(),
            ));
        }
        if self.clipboard_auto_clear_secs < 5 || self.clipboard_auto_clear_secs > 300 {
            return Err(NexusError::Validation(
                "Clipboard auto-clear timeout must be between 5 and 300 seconds.".into(),
            ));
        }
        if crate::hotkey::tidy(&self.hotkey).is_none() {
            return Err(NexusError::Validation(
                "These keys belong to the program in front. Use two of Ctrl, Alt, Shift and Windows with another key.".into(),
            ));
        }
        if !crate::copies::EVERY.iter().any(|e| e.0 == self.copy_every) || !(1..=60).contains(&self.copy_keep) {
            return Err(NexusError::Validation("Keep between 1 and 60 copies.".into()));
        }
        if !matches!(
            self.default_conversion_quality.as_str(),
            "lossless" | "high" | "balanced" | "compact"
        ) {
            return Err(NexusError::Validation(
                "Invalid default conversion quality.".into(),
            ));
        }
        for (label, raw_dir) in [
            ("Download directory", self.download_dir.as_str()),
            (
                "Conversion output directory",
                self.conversion_output_dir.as_str(),
            ),
            ("Backup directory", self.backup_dir.as_str()),
        ] {
            let trimmed = raw_dir.trim();
            if trimmed.is_empty() {
                return Err(NexusError::Validation(format!(
                    "{} must not be empty.",
                    label
                )));
            }
            let p = Path::new(trimmed);
            let is_win_drive_root = trimmed.len() <= 3
                && trimmed.as_bytes().get(1) == Some(&b':')
                && (trimmed.len() == 2 || matches!(trimmed.as_bytes().get(2), Some(b'\\' | b'/')));
            if p.parent().is_none() || trimmed == "/" || trimmed == "\\" || is_win_drive_root {
                return Err(NexusError::Validation(format!(
                    "{} cannot point to a bare filesystem root.",
                    label
                )));
            }
        }
        Ok(())
    }
}

/// `Musica` alone would be made next to the program, wherever that is, and nobody would find it.
pub(crate) fn whole_path(label: &str, raw: &str) -> NexusResult<()> {
    if Path::new(raw.trim()).is_absolute() {
        return Ok(());
    }
    Err(NexusError::Validation(format!(
        "{label}: write the whole path, for example {}.",
        if cfg!(windows) {
            "D:\\Downloads"
        } else {
            "/home/me/Downloads"
        }
    )))
}

fn settings_places(s: &AppSettings) -> NexusResult<()> {
    whole_path("Download folder", &s.download_dir)?;
    whole_path("Folder for conversions", &s.conversion_output_dir)?;
    whole_path("Folder for copies", &s.backup_dir)?;
    if !s.media_dir.trim().is_empty() {
        whole_path("Media folder", &s.media_dir)?;
    }
    Ok(())
}

pub struct SettingsManager {
    db: Database,
    base_dir: PathBuf,
}

impl SettingsManager {
    pub fn new(db: Database, base_dir: PathBuf) -> Self {
        let mgr = Self { db, base_dir };
        mgr.migrate_legacy_factory_theme_once();
        mgr
    }

    fn migrate_legacy_factory_theme_once(&self) {
        let already_migrated: bool = self
            .db
            .with_conn(|conn| {
                let mut stmt = conn.prepare(
                    "SELECT value_json FROM settings WHERE key = 'migration_glassmorphism_r9'",
                )?;
                let v = stmt
                    .query_row([], |row| row.get::<_, String>(0))
                    .optional()?;
                Ok(v.is_some())
            })
            .unwrap_or(true);
        if already_migrated {
            return;
        }
        if let Ok(Some(json_str)) = self.db.with_conn(|conn| {
            let mut stmt =
                conn.prepare("SELECT value_json FROM settings WHERE key = 'app_settings'")?;
            let val = stmt
                .query_row([], |row| row.get::<_, String>(0))
                .optional()?;
            Ok(val)
        }) {
            if let Ok(mut cur) = serde_json::from_str::<AppSettings>(&json_str) {
                if cur.theme_id == "nexus" && cur.accent_color.eq_ignore_ascii_case("#38BDF8") {
                    cur.theme_id = "glassmorphism".to_string();
                    let _ = self.save(&cur);
                }
            }
        }
        let now = Utc::now().to_rfc3339();
        let _ = self.db.with_conn(|conn| {
            conn.execute(
                "INSERT OR IGNORE INTO settings (key, value_json, updated_at) VALUES ('migration_glassmorphism_r9', '1', ?1)",
                params![now],
            )?;
            Ok(())
        });
    }

    pub fn get(&self) -> NexusResult<AppSettings> {
        let json_opt: Option<String> = self.db.with_conn(|conn| {
            let mut stmt =
                conn.prepare("SELECT value_json FROM settings WHERE key = 'app_settings'")?;
            let val = stmt
                .query_row([], |row| row.get::<_, String>(0))
                .optional()?;
            Ok(val)
        })?;

        match json_opt {
            Some(json_str) => {
                let defaults = AppSettings::default_for_base_dir(&self.base_dir);
                let Ok(mut raw_val) = serde_json::from_str::<serde_json::Value>(&json_str) else {
                    let _ = self.save(&defaults);
                    return Ok(defaults);
                };
                if let Some(obj) = raw_val.as_object_mut() {
                    if !obj.contains_key("theme") {
                        if let Some(mode_val) = obj.get("appearance_mode").cloned() {
                            obj.insert("theme".to_string(), mode_val);
                        }
                    }
                }
                match serde_json::from_value::<AppSettings>(raw_val.clone()) {
                    Ok(mut parsed) => {
                        let mut needs_heal = parsed.sanitize_with_fallback();
                        if parsed.validate().is_err() {
                            if !parsed.accent_color.starts_with('#')
                                || parsed.accent_color.len() != 7
                                || !parsed.accent_color[1..]
                                    .chars()
                                    .all(|c| c.is_ascii_hexdigit())
                            {
                                parsed.accent_color = defaults.accent_color.clone();
                            }
                            if parsed.validate().is_err() {
                                parsed = defaults;
                            }
                            needs_heal = true;
                        }
                        if needs_heal {
                            let _ = self.save(&parsed);
                        }
                        Ok(parsed)
                    }
                    Err(_) => {
                        // Partial recovery: overlay individually valid fields onto defaults
                        let mut base_val =
                            serde_json::to_value(&defaults).unwrap_or(serde_json::Value::Null);
                        if let (Some(dst), Some(src)) =
                            (base_val.as_object_mut(), raw_val.as_object())
                        {
                            for (k, v) in src {
                                if dst.contains_key(k) {
                                    let mut probe = dst.clone();
                                    probe.insert(k.clone(), v.clone());
                                    if serde_json::from_value::<AppSettings>(
                                        serde_json::Value::Object(probe),
                                    )
                                    .is_ok()
                                    {
                                        dst.insert(k.clone(), v.clone());
                                    }
                                }
                            }
                        }
                        let mut recovered = serde_json::from_value::<AppSettings>(base_val)
                            .unwrap_or(defaults.clone());
                        recovered.sanitize_with_fallback();
                        if recovered.validate().is_err() {
                            recovered = defaults;
                        }
                        let _ = self.save(&recovered);
                        Ok(recovered)
                    }
                }
            }
            None => {
                let defaults = AppSettings::default_for_base_dir(&self.base_dir);
                self.save(&defaults)?;
                Ok(defaults)
            }
        }
    }

    pub fn save(&self, settings: &AppSettings) -> NexusResult<AppSettings> {
        settings.validate()?;
        settings_places(&settings)?;
        std::fs::create_dir_all(&settings.download_dir).ok();
        std::fs::create_dir_all(settings.effective_media_dir()).ok();
        std::fs::create_dir_all(&settings.conversion_output_dir).ok();
        std::fs::create_dir_all(&settings.backup_dir).ok();

        let serialized = serde_json::to_string(settings)?;
        let now = Utc::now().to_rfc3339();
        self.db.with_conn(|conn| {
            conn.execute(
                r#"
                INSERT INTO settings (key, value_json, updated_at)
                VALUES ('app_settings', ?1, ?2)
                ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
                "#,
                params![serialized, now],
            )?;
            Ok(())
        })?;
        Ok(settings.clone())
    }

    /// Changes only what is named. A phone and the computer can both have NEXUS open: whoever sent
    /// the whole list put back, without knowing, what the other had just changed.
    pub fn change(&self, patch: &serde_json::Value) -> NexusResult<AppSettings> {
        static ONE: std::sync::Mutex<()> = std::sync::Mutex::new(());
        let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
        let mut now = serde_json::to_value(self.get()?)?;
        let (Some(all), Some(some)) = (now.as_object_mut(), patch.as_object()) else {
            return Err(NexusError::Validation("There is nothing to change.".into()));
        };
        for (k, v) in some {
            if !all.contains_key(k) {
                return Err(NexusError::Validation(format!(
                    "There is no setting called {k}."
                )));
            }
            all.insert(k.clone(), v.clone());
        }
        self.save(&serde_json::from_value(now)?)
    }

    pub fn reset(&self) -> NexusResult<AppSettings> {
        let defaults = AppSettings::default_for_base_dir(&self.base_dir);
        self.save(&defaults)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn two_windows_do_not_undo_each_other() {
        let d = tempfile::tempdir().unwrap();
        let m = SettingsManager::new(
            crate::db::Database::open(&d.path().join("a.db")).unwrap(),
            d.path().to_path_buf(),
        );
        m.get().unwrap();
        let ask = |v: serde_json::Value| m.change(&v);
        ask(serde_json::json!({"theme": "light"})).unwrap();
        let both = ask(serde_json::json!({"sidebar_collapsed": true})).unwrap();
        assert!(both.theme == "light" && both.sidebar_collapsed);
        // Many at once, each its own: none is lost.
        std::thread::scope(|s| {
            for (k, v) in [
                ("max_simultaneous_downloads", 5),
                ("speed_limit_kbps", 700),
                ("vault_auto_lock_minutes", 7),
            ] {
                let m = &m;
                s.spawn(move || {
                    for _ in 0..20 {
                        m.change(&serde_json::json!({ k: v })).unwrap();
                    }
                });
            }
        });
        let all = serde_json::to_value(m.get().unwrap()).unwrap();
        assert_eq!(
            (
                &all["max_simultaneous_downloads"],
                &all["speed_limit_kbps"],
                &all["vault_auto_lock_minutes"]
            ),
            (&5.into(), &700.into(), &7.into())
        );
        // A name that does not exist, or a value that does not fit, changes nothing.
        assert!(ask(serde_json::json!({"thme": "dark"})).is_err());
        assert!(ask(serde_json::json!({"sidebar_collapsed": "maybe"})).is_err());
        assert_eq!(m.get().unwrap().theme, "light");
    }

    #[test]
    fn settings_persist_and_validate() {
        let dir = tempdir().unwrap();
        let db = Database::open(&dir.path().join("test.db")).unwrap();
        let mgr = SettingsManager::new(db, dir.path().to_path_buf());

        let mut s = mgr.get().unwrap();
        assert_eq!(s.theme, "dark");
        s.theme = "light".into();
        s.accent_color = "#8B5CF6".into();
        s.max_simultaneous_downloads = 5;
        mgr.save(&s).unwrap();

        let reloaded = mgr.get().unwrap();
        assert_eq!(reloaded.theme, "light");
        assert_eq!(reloaded.accent_color, "#8B5CF6");
        assert_eq!(reloaded.max_simultaneous_downloads, 5);

        let mut bad = reloaded.clone();
        bad.max_simultaneous_downloads = 0;
        assert!(mgr.save(&bad).is_err());

        let mut bad_hex = reloaded.clone();
        bad_hex.accent_color = "#GGGGGG".into();
        assert!(mgr.save(&bad_hex).is_err());

        let mut zero_channel_hex = reloaded;
        zero_channel_hex.accent_color = "#0066FF".into();
        mgr.save(&zero_channel_hex).unwrap();
    }

    #[test]
    fn theme_and_appearance_dimensions_persist_independently() {
        let dir = tempdir().unwrap();
        let db = Database::open(&dir.path().join("theme_dim.db")).unwrap();
        let mgr = SettingsManager::new(db, dir.path().to_path_buf());

        let mut s = mgr.get().unwrap();
        assert_eq!(s.theme_id, "glassmorphism");
        assert_eq!(s.theme, "dark");

        for &tid in REGISTERED_THEMES {
            for &mode in REGISTERED_APPEARANCES {
                s.theme_id = tid.to_string();
                s.theme = mode.to_string();
                mgr.save(&s).unwrap();
                let loaded = mgr.get().unwrap();
                assert_eq!(loaded.theme_id, tid);
                assert_eq!(loaded.theme, mode);
            }
        }

        // Changing theme_id must not mutate appearance mode
        s.theme_id = "glassmorphism".into();
        s.theme = "light".into();
        mgr.save(&s).unwrap();
        let mut switched_theme = mgr.get().unwrap();
        switched_theme.theme_id = "gold".into();
        mgr.save(&switched_theme).unwrap();
        let verify_gold_light = mgr.get().unwrap();
        assert_eq!(verify_gold_light.theme_id, "gold");
        assert_eq!(verify_gold_light.theme, "light");
    }

    #[test]
    fn legacy_and_corrupted_theme_records_migrate_and_fallback_safely() {
        let dir = tempdir().unwrap();
        let db = Database::open(&dir.path().join("legacy_theme.db")).unwrap();

        // 1. Legacy pre-Glassmorphism record lacking `theme_id`
        let mut legacy = AppSettings::default_for_base_dir(dir.path());
        legacy.theme = "light".into();
        legacy.accent_color = "#10B981".into();
        let mut raw_obj = serde_json::to_value(&legacy).unwrap();
        raw_obj.as_object_mut().unwrap().remove("theme_id");
        db.with_conn(|conn| {
            conn.execute(
                "INSERT INTO settings (key, value_json, updated_at) VALUES ('app_settings', ?1, '2026-01-01T00:00:00Z')",
                params![serde_json::to_string(&raw_obj).unwrap()],
            )?;
            Ok(())
        })
        .unwrap();

        let mgr = SettingsManager::new(db.clone(), dir.path().to_path_buf());
        let migrated = mgr.get().unwrap();
        assert_eq!(migrated.theme_id, "glassmorphism");
        assert_eq!(migrated.theme, "light");
        assert_eq!(migrated.accent_color, "#10B981");

        // 2. Corrupted/unknown stored values fall back safely on load without panic
        let mut corrupt_obj = serde_json::to_value(&migrated).unwrap();
        corrupt_obj["theme_id"] = serde_json::Value::String("nonexistent_theme".into());
        corrupt_obj["theme"] = serde_json::Value::String("sepia_invalid".into());
        db.with_conn(|conn| {
            conn.execute(
                "UPDATE settings SET value_json = ?1 WHERE key = 'app_settings'",
                params![serde_json::to_string(&corrupt_obj).unwrap()],
            )?;
            Ok(())
        })
        .unwrap();

        let fallback = mgr.get().unwrap();
        assert_eq!(fallback.theme_id, "glassmorphism");
        assert_eq!(fallback.theme, "dark");

        // 3. Explicit save still rejects invalid theme_id or invalid appearance mode
        let mut invalid_theme = fallback.clone();
        invalid_theme.theme_id = "neon_cyber".into();
        assert!(mgr.save(&invalid_theme).is_err());

        let mut invalid_mode = fallback;
        invalid_mode.theme = "solarized".into();
        assert!(mgr.save(&invalid_mode).is_err());
    }

    #[test]
    fn apple_classic_is_a_theme() {
        assert!(REGISTERED_THEMES.contains(&"classic"));
    }

    #[test]
    fn malformed_json_and_root_paths_handled_safely() {
        let dir = tempdir().unwrap();
        let db = Database::open(&dir.path().join("corrupt_json.db")).unwrap();

        // 1. Truncated/malformed JSON in SQLite must recover cleanly to defaults without startup error
        db.with_conn(|conn| {
            conn.execute(
                "INSERT INTO settings (key, value_json, updated_at) VALUES ('app_settings', '{corrupted_json!!!', '2026-01-01T00:00:00Z')",
                [],
            )?;
            Ok(())
        })
        .unwrap();

        let mgr = SettingsManager::new(db.clone(), dir.path().to_path_buf());
        let healed = mgr.get().expect("malformed settings JSON must recover");
        assert_eq!(healed.theme_id, "glassmorphism");
        assert_eq!(healed.theme, "dark");

        // 2. Partial/wrong-typed JSON recovers valid fields onto safe defaults
        db.with_conn(|conn| {
            conn.execute(
                r##"UPDATE settings SET value_json = '{"theme_id":"glassmorphism","theme":99999,"accent_color":"#10B981"}' WHERE key = 'app_settings'"##,
                [],
            )?;
            Ok(())
        })
        .unwrap();
        let partial = mgr.get().expect("wrong-typed field must recover");
        assert_eq!(partial.theme_id, "glassmorphism");
        assert_eq!(partial.theme, "dark");
        assert_eq!(partial.accent_color, "#10B981");

        // 3. Bare filesystem root or empty directory paths must be rejected by validate()
        let mut bad_root = partial.clone();
        bad_root.download_dir = "/".into();
        assert!(mgr.save(&bad_root).is_err());

        let mut bad_win_root = partial.clone();
        bad_win_root.backup_dir = "C:\\".into();
        assert!(mgr.save(&bad_win_root).is_err());

        let mut bad_empty = partial;
        bad_empty.conversion_output_dir = "   ".into();
        assert!(mgr.save(&bad_empty).is_err());
    }
}
