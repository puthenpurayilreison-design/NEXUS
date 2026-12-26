//! The engine as one object (`NexusEngine`): it starts every part and answers every
//! command of the page in `dispatch`. Search `"command" =>` to find one.

#![deny(warnings)]

pub mod activity;
pub mod ai;
pub mod analyzer;
mod archives;
pub mod cleaner;
pub mod clip;
pub mod clipboard;
pub mod compressor;
pub mod converter;
pub mod copies;
pub mod count;
pub mod db;
pub mod disk;
mod documents;
pub mod downloader;
pub mod error;
mod ffmpeg;
mod fit;
mod gallery;
pub mod given;
pub mod gpu_counter;
pub mod home;
pub mod hotkey;
pub mod inspect;
mod humanizer;
pub mod live;
pub mod live_record;
pub mod logging;
mod many;
pub mod media;
pub mod media_engine;
pub mod media_extras;
pub mod media_jobs;
pub mod media_runner;
pub mod names;
pub mod netspeed;
mod ocr_layer;
mod pages;
pub mod study;
mod omnibrain_chemistry;
mod omnibrain_network;
pub mod order;
pub mod online;
pub mod omnibrain_policy;
pub mod omnibrain_router;
pub mod omnibrain_tools;
pub mod omnibrain_verifier;
pub(crate) mod oneshot;
mod pdf_lock;
pub mod pdf_studio;
mod pdf_write;
pub mod nearby;
pub mod phone;
mod photo;
mod pictures;
pub mod player;
pub mod play;
pub mod power;
pub mod programs;
pub mod qr;
pub mod readings;
mod science;
pub mod screens;
pub mod security;
pub mod services;
pub mod settings;
mod smooth;
mod sponsorblock;
pub mod tempmail;
pub mod tempnumber;
mod transfers;
mod unpack;
pub mod vault;
pub mod vitals;
pub mod weather;

use ai::{AiManager, AiRuntimeConfig, AiStreamChatRequest};
use analyzer::PcAnalyzer;
use cleaner::{CleanerExecuteRequest, CleanerManager, CleanerScanRequest};
use compressor::{
    CompressFileRequest, CompressZipBundleRequest, CompressorManager, ImagesToPdfRequest,
};
use converter::{ConversionRequest, ConverterManager};
use db::Database;
use downloader::{DownloadManager, EnqueueDownloadRequest};
use error::{NexusError, NexusResult};
use logging::StructuredLogger;
use media::{MediaDownloadRequest, MediaDownloaderManager};
use pdf_studio::{
    PdfBundleImagesRequest, PdfCompressDirectRequest, PdfMergeSplitRequest, PdfStudioManager,
    PdfWatermarkCleanRequest,
};
use qr::{QrGenerateRequest, QrStudioManager};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use settings::SettingsManager;
use std::ffi::OsStr;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tempmail::{
    TempMailEngine,
    models::{CreateMailboxRequest, DeleteMailboxRequest, DownloadAttachmentRequest},
};
use tempnumber::TempNumberManager;
use vault::{PasswordGenOptions, VaultItemInput, VaultManager};

/// As people say it: Cargo knows only three numbers.
pub const VERSION: &str = concat!("1.0.0.", env!("CARGO_PKG_VERSION_PATCH"));

/// The name somebody gave a file. Copies in the Staging folder carry a prefix
/// that keeps equal names apart. It used to reach the results, so a converted
/// photo was called "187f3c…_0001_Foto al mare.png".
pub(crate) fn given_name(path: &Path) -> String {
    let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("file");
    let staged = path
        .parent()
        .and_then(|p| p.file_name())
        .is_some_and(|d| d == "Staging");
    let hex = |s: &str, n: usize| s.len() == n && s.bytes().all(|b| b.is_ascii_hexdigit());
    let mut parts = name.splitn(3, '_');
    match (parts.next(), parts.next(), parts.next()) {
        (Some(a), Some(b), Some(rest)) if staged && hex(a, 16) && hex(b, 4) && !rest.is_empty() => {
            rest.into()
        }
        (Some(a), Some(b), _) if staged && hex(a, 8) && !b.is_empty() => name[9..].into(),
        _ => name.into(),
    }
}

/// "Name.ext", then "Name (2).ext": a result never replaces an older one.
pub(crate) fn free_path(dir: &Path, stem: &str, ext: &str) -> PathBuf {
    let mut n = 1;
    loop {
        let p = dir.join(if n == 1 {
            format!("{stem}.{ext}")
        } else {
            format!("{stem} ({n}).{ext}")
        });
        if !p.exists() {
            return p;
        }
        n += 1;
    }
}

/// Create a `std::process::Command` configured with `CREATE_NO_WINDOW` on Windows
/// so background probes/transcodes never flash black console windows.
pub fn std_cmd_no_window<S: AsRef<OsStr>>(program: S) -> std::process::Command {
    #[allow(unused_mut)]
    let mut cmd = std::process::Command::new(program);
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

/// Create a `tokio::process::Command` configured with `CREATE_NO_WINDOW` on Windows.
pub fn tokio_cmd_no_window<S: AsRef<OsStr>>(program: S) -> tokio::process::Command {
    #[allow(unused_mut)]
    let mut cmd = tokio::process::Command::new(program);
    #[cfg(target_os = "windows")]
    {
        #[allow(unused_imports)]
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

/// File types whose default program only shows or plays them.
fn opens_without_running_code(p: &Path) -> bool {
    const FINE: [&str; 39] = [
        "mp4", "mkv", "webm", "mov", "avi", "m4v", "mp3", "m4a", "wav", "flac", "ogg", "opus",
        "aac", "jpg", "jpeg", "png", "webp", "gif", "bmp", "tif", "tiff", "heic", "heif", "avif", "svg", "pdf", "txt",
        "csv", "md", "docx", "xlsx", "pptx", "odt", "ods", "zip", "7z", "tar", "gz", "srt",
    ];
    p.extension()
        .and_then(|e| e.to_str())
        .map(|e| FINE.contains(&e.to_ascii_lowercase().as_str()))
        .unwrap_or(false)
}

/// Work for the disk or the processor, away from the threads that answer.
async fn apart<T: Send + 'static>(f: impl FnOnce() -> NexusResult<T> + Send + 'static) -> NexusResult<T> {
    tokio::task::spawn_blocking(f).await.map_err(|e| NexusError::Internal(e.to_string()))?
}

fn required_id(args: &Value) -> NexusResult<&str> {
    args.get("id")
        .and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| NexusError::Validation("Missing id.".into()))
}

/// Something nobody else may read, wiped from memory after use. `None` when it was not given.
fn secret_arg(args: &Value, key: &str) -> Option<zeroize::Zeroizing<String>> {
    args[key].as_str().filter(|s| !s.is_empty()).map(|s| zeroize::Zeroizing::new(s.to_string()))
}

fn sync_os_autostart(enabled: bool, start_minimized: bool, portable_mode: bool) {
    if portable_mode || std::env::var("NEXUS_HEADLESS").ok().as_deref() == Some("1") {
        return;
    }
    let Ok(exe_path) = std::env::current_exe() else {
        return;
    };

    #[cfg(target_os = "windows")]
    {
        let run_key = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";
        if enabled {
            let clean_exe = exe_path
                .to_string_lossy()
                .trim_start_matches(r"\\?\")
                .to_string();
            let launch_cmd = if start_minimized {
                format!("\"{}\" --minimized", clean_exe)
            } else {
                format!("\"{}\"", clean_exe)
            };
            let _ = std_cmd_no_window("reg")
                .args([
                    "add",
                    run_key,
                    "/v",
                    "NEXUS",
                    "/t",
                    "REG_SZ",
                    "/d",
                    &launch_cmd,
                    "/f",
                ])
                .output();
        } else {
            let _ = std_cmd_no_window("reg")
                .args(["delete", run_key, "/v", "NEXUS", "/f"])
                .output();
        }
    }

    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    {
        if let Some(cfg) = dirs::config_dir() {
            let autostart_dir = cfg.join("autostart");
            let desktop_file = autostart_dir.join("nexus-toolbox.desktop");
            if enabled {
                let _ = std::fs::create_dir_all(&autostart_dir);
                let arg_suffix = if start_minimized { " --minimized" } else { "" };
                let content = format!(
                    "[Desktop Entry]\nType=Application\nName=NEXUS\nExec=\"{}\"{}\nHidden=false\nNoDisplay=false\nX-GNOME-Autostart-enabled=true\n",
                    exe_path.display(),
                    arg_suffix
                );
                let _ = std::fs::write(&desktop_file, content);
            } else if desktop_file.exists() {
                let _ = std::fs::remove_file(&desktop_file);
            }
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RecentFileEntry {
    pub name: String,
    pub path: String,
    pub source_module: String, // Download Manager | File Converter | Media Downloader
    pub size_bytes: Option<u64>,
    pub completed_at: String,
    pub exists: bool,
    /// r43: small picture for the shelf, when the library has one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cover_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GlobalSearchHit {
    pub id: String,
    pub title: String,
    pub subtitle: String,
    pub module: String, // home | media | downloads | converter | qr | vault | analyzer | settings
    pub kind: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target_id: Option<String>,
}

#[derive(Clone)]
pub struct NexusEngine {
    pub data_dir: PathBuf,
    pub portable_mode: bool,
    pub db: Database,
    pub logger: StructuredLogger,
    pub settings: Arc<SettingsManager>,
    pub vault: VaultManager,
    pub downloader: DownloadManager,
    pub converter: ConverterManager,
    pub compressor: CompressorManager,
    pub pdf_studio: PdfStudioManager,
    pub media: MediaDownloaderManager,
    pub live: live::LiveManager,
    pub recorder: live_record::Recorder,
    pub study: study::Study,
    pub qr: QrStudioManager,
    pub qr_many: qr::many::Many,
    /// Phones paired to use NEXUS over the Wi-Fi (`phone.rs`).
    pub phone: Arc<phone::PhoneAccess>,
    /// Files handed to a device on the same Wi-Fi, and taken from it (`nearby.rs`).
    pub nearby: nearby::Nearby,
    pub analyzer: PcAnalyzer,
    pub cleaner: CleanerManager,
    pub order: order::OrderManager,
    photo: photo::PhotoDesk,
    netspeed: netspeed::NetSpeed,
    pub ai: AiManager,
    humanizer: humanizer::Humanizer,
    pub tempmail: TempMailEngine,
    transfers: transfers::jobs::Jobs,
    /// Your own AI services for NEXUS AI (`services.rs`).
    pub services: services::Services,
    pub security: security::Security,
    pub desk: inspect::desk::Desk,
    pub tempnumber: TempNumberManager,
    /// Countdowns (`count.rs`).
    pub counts: count::Counts,
    pub home: home::HomePages,
    pub weather: weather::Weather,
    /// A link the browser handed over, until a window shows it.
    offered_link: Arc<std::sync::Mutex<Option<(String, std::time::Instant)>>>,
    /// What the page hears at once: files given from outside, the end of everything, a game (`type: "around"`).
    pub around: tokio::sync::broadcast::Sender<Value>,
    pub power: power::Power,
    pub given: given::Given,
    pub play: play::Play,
    pub copies: copies::Copies,
}

fn need<'a>(args: &'a Value, name: &str) -> NexusResult<&'a str> {
    args[name]
        .as_str()
        .filter(|s| !s.is_empty())
        .ok_or_else(|| NexusError::Validation(format!("Missing: {name}")))
}

impl NexusEngine {
    /// The model chosen in NEXUS AI first, then your other chosen AIs as backups; local otherwise.
    fn ai_targets(&self, cfg: &ai::AiRuntimeConfig) -> NexusResult<Vec<humanizer::Target>> {
        let manual = cfg.routing_mode == "manual";
        let mut targets = Vec::new();
        if let Some((pid, model)) = cfg
            .selected_model
            .strip_prefix("api:")
            .and_then(|r| r.split_once(':'))
            .filter(|_| manual)
        {
            let mut picks = vec![(pid.to_string(), model.to_string())];
            for m in self.services.chat_models().unwrap_or_default() {
                if let (Some(p), Some(md)) = (m["provider"].as_str(), m["model"].as_str()) {
                    if !(p == pid && md == model) {
                        picks.push((p.to_string(), md.to_string()));
                    }
                }
            }
            for (p, md) in picks {
                let (prov, key) = self.services.chat_target(&p)?;
                targets.push(humanizer::Target::Api {
                    base: prov.base_url,
                    key,
                    model: md,
                    name: prov.name,
                });
            }
        }
        if targets.is_empty() {
            targets.push(humanizer::Target::Local);
        }
        Ok(targets)
    }
    /// Keeps a link for the next window that asks. Nothing is opened, read or
    /// downloaded: any web site can send one, so the person decides.
    pub fn offer_link(&self, raw: &str) -> NexusResult<String> {
        let url = url::Url::parse(raw.trim())
            .map_err(|_| NexusError::Validation("That is not a web address.".into()))?;
        if !matches!(url.scheme(), "http" | "https") || url.as_str().len() > 4096 {
            return Err(NexusError::Validation("That is not a web address.".into()));
        }
        let text = url.to_string();
        if let Ok(mut slot) = self.offered_link.lock() {
            *slot = Some((text.clone(), std::time::Instant::now()));
        }
        Ok(text)
    }

    fn take_offered_link(&self) -> Option<String> {
        let (link, at) = self.offered_link.lock().ok()?.take()?;
        (at.elapsed() < std::time::Duration::from_secs(60)).then_some(link)
    }

    pub fn resolve_default_data_dir() -> (PathBuf, bool) {
        if let Ok(env_dir) = std::env::var("NEXUS_DATA_DIR") {
            if !env_dir.trim().is_empty() {
                return (PathBuf::from(env_dir), false);
            }
        }

        if let Ok(exe) = std::env::current_exe() {
            if let Some(exe_dir) = exe.parent() {
                let exe_name = exe
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .unwrap_or("")
                    .to_lowercase();
                let env_portable = std::env::var("NEXUS_PORTABLE").ok().as_deref() == Some("1");
                if env_portable
                    || exe_dir.join("portable.marker").exists()
                    || exe_name.contains("portable")
                {
                    return (exe_dir.join("NEXUS-Data"), true);
                }
            }
        }

        let dir = dirs::data_local_dir()
            .unwrap_or_else(|| PathBuf::from("."))
            .join("NEXUS");
        (dir, false)
    }

    pub fn init_default() -> NexusResult<Self> {
        let (dir, portable) = Self::resolve_default_data_dir();
        Self::init_at(&dir, portable)
    }

    fn purge_stale_staging_files(staging_dir: &Path, max_age: std::time::Duration) {
        let Ok(entries) = std::fs::read_dir(staging_dir) else {
            return;
        };
        let now = std::time::SystemTime::now();
        for ent in entries.flatten() {
            let Ok(meta) = ent.metadata() else {
                continue;
            };
            if !meta.is_file() {
                continue;
            }
            if let Ok(modified) = meta.modified() {
                if let Ok(age) = now.duration_since(modified) {
                    if age > max_age {
                        let _ = std::fs::remove_file(ent.path());
                    }
                }
            }
        }
    }

    /// Ensures an RPC-supplied local path resolves inside permitted NEXUS workspace roots
    /// and strictly blocks direct access to internal SQLite database files.
    /// r34: open a DIRECTORY itself in the OS file manager. On Windows the
    /// argument is built with CommandExt::raw_arg: the MSVCRT re-quoting of
    /// `.arg()` wrapped the WHOLE `/select,<path with spaces>` argument in
    /// quotes, Explorer could not resolve the target and fell back to opening
    /// Documents. Directory-open semantics + raw_arg remove both failure modes.
    fn open_directory_in_file_manager(&self, dir: &Path) -> NexusResult<()> {
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            let arg = crate::media::windows_explorer_dir_arg(&dir.to_string_lossy());
            std::process::Command::new("explorer.exe")
                .raw_arg(arg)
                .spawn()
                .map_err(|e| NexusError::Internal(format!("Failed to open Explorer: {}", e)))?;
            Ok(())
        }
        #[cfg(target_os = "macos")]
        {
            std::process::Command::new("open")
                .arg(dir)
                .spawn()
                .map_err(|e| NexusError::Internal(format!("Failed to open Finder: {}", e)))?;
            Ok(())
        }
        #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
        {
            std::process::Command::new("xdg-open")
                .arg(dir)
                .spawn()
                .map_err(|e| NexusError::Internal(format!("Failed to open file manager: {}", e)))?;
            Ok(())
        }
    }

    /// Moves a finished file to the recycle bin, only inside the folders NEXUS
    /// works in, whatever the database row says. `false`: it was already gone.
    async fn recycle(&self, path: &str) -> NexusResult<bool> {
        if !Path::new(path).is_file() {
            return Ok(false);
        }
        self.recycle_any(path).await
    }
    /// A file, or the folder that came out of an archive.
    async fn recycle_any(&self, path: &str) -> NexusResult<bool> {
        let safe = self.validate_permitted_path(Path::new(path))?;
        let (data_dir, logger) = (self.data_dir.clone(), self.logger.clone());
        tokio::task::spawn_blocking(move || cleaner::recycle_file(&safe, &data_dir, &logger))
            .await
            .map_err(|e| NexusError::Internal(e.to_string()))??;
        Ok(true)
    }

    pub fn validate_permitted_path(&self, raw_path: &Path) -> NexusResult<PathBuf> {
        let canon = std::fs::canonicalize(raw_path).map_err(|_| {
            NexusError::NotFound(format!("Path does not exist: {}", raw_path.display()))
        })?;
        let fname = canon
            .file_name()
            .map(|s| s.to_string_lossy().to_lowercase())
            .unwrap_or_default();
        if fname.starts_with("nexus.db")
            || fname.starts_with("tempmail_master")
            || fname.starts_with("tempmail.keyring")
            || fname.starts_with("vault.nexus")
        {
            return Err(NexusError::Validation(
                "Access to internal NEXUS database and keyring files is forbidden.".into(),
            ));
        }

        let mut allowed_roots = vec![self.data_dir.clone()];
        if let Ok(s) = self.settings.get() {
            allowed_roots.push(PathBuf::from(&s.download_dir));
            // r33: media downloads (default C:\Nexus-Videos on Windows) must be
            // revealable via open_in_file_explorer / file operations.
            allowed_roots.push(s.effective_media_dir());
            allowed_roots.push(PathBuf::from(s.conversion_output_dir));
            allowed_roots.push(PathBuf::from(s.backup_dir));
        }
        let permitted = allowed_roots.iter().any(|root| {
            std::fs::canonicalize(root)
                .map(|c_root| canon.starts_with(&c_root))
                .unwrap_or(false)
        });
        if !permitted && !self.given.knows(&canon) {
            return Err(NexusError::Validation(
                "Path is outside permitted NEXUS workspace directories.".into(),
            ));
        }
        Ok(canon)
    }

    /// The files a page hands over to be sent: `path`, or `items` with the place each has in its folder. The page puts picked
    /// files into Staging; any other must be what a finished download left, not just a file inside the NEXUS folders.
    fn given_files(&self, args: &Value) -> NexusResult<Vec<security::Item>> {
        let staged = std::fs::canonicalize(self.data_dir.join("Staging")).ok();
        let one = |raw: &str, name: &str| -> NexusResult<security::Item> {
            let path = self.validate_permitted_path(Path::new(raw))?;
            if staged.as_deref() != path.parent() {
                let known: bool = self.db.with_conn(|c| Ok(c.query_row(
                    "SELECT EXISTS(SELECT 1 FROM downloads WHERE final_path=?1 AND status='completed' UNION ALL SELECT 1 FROM media_history WHERE output_path=?1 AND status='completed')",
                    [raw], |r| r.get(0))?))?;
                if !known && !self.nearby.knows(&path) && !self.given.knows(&path) {
                    return Err(NexusError::Validation("Choose a file or select a finished download.".into()));
                }
            }
            let name = if name.trim().is_empty() { given_name(&path) } else { name.to_string() };
            Ok(security::Item { staged_path: path.to_string_lossy().into_owned(), relative_path: name })
        };
        if let Some(list) = args["items"].as_array() {
            if list.len() > 20_000 {
                return Err(NexusError::Validation("These are more than 20,000 files. Pack them into one archive first.".into()));
            }
            return list.iter().map(|i| one(i["path"].as_str().unwrap_or(""), i["name"].as_str().unwrap_or(""))).collect();
        }
        Ok(vec![one(args["path"].as_str().ok_or_else(|| NexusError::Validation("Choose a file.".into()))?, "")?])
    }

    /// The countdown made from a document follows its expiry date.
    fn document_date(&self, d: vault::documents::Document) -> NexusResult<Value> {
        if let Some(c) = &d.count_id {
            if !self.counts.follow_document(c, d.facts.expires.as_deref())?
                || d.facts.expires.is_none()
            {
                return Ok(serde_json::to_value(self.vault.tie_document(&d.id, None)?)?);
            }
        }
        Ok(serde_json::to_value(d)?)
    }

    pub fn init_at(data_dir: &Path, portable_mode: bool) -> NexusResult<Self> {
        match Self::start_at(data_dir, portable_mode) {
            // A tool met the damage while it was starting: the second time the database is
            // repaired before anyone reads it.
            Err(e) if db::repair::says_damaged(&e) => {
                db::repair::ask(&data_dir.join("nexus.db"));
                Self::start_at(data_dir, portable_mode)
            }
            other => other,
        }
    }

    /// The daily copy of the database, away from everything that is on the screen.
    fn keep_a_copy(&self) {
        let Ok(handle) = tokio::runtime::Handle::try_current() else {
            return;
        };
        let (path, db, logger) = (
            self.data_dir.join("nexus.db"),
            self.db.clone(),
            self.logger.clone(),
        );
        handle.spawn(async move {
            let mut told = false;
            tokio::time::sleep(std::time::Duration::from_secs(20)).await;
            loop {
                let p = path.clone();
                match tokio::task::spawn_blocking(move || db::repair::keep_copy(&p)).await {
                    Ok(Ok(true)) => logger.info("core", "The daily copy of the database is made"),
                    Ok(Err(e)) => {
                        logger.error("core", &format!("No copy of the database: {e}"));
                        if db::repair::says_damaged(&e) && !told {
                            told = true;
                            let _ = db.push_notification(
                                "warning",
                                "core",
                                "Close NEXUS and open it again",
                                "The file where NEXUS keeps its lists is damaged. At the next start it repairs itself; the damaged file is kept.",
                            );
                        }
                    }
                    _ => {}
                }
                tokio::time::sleep(std::time::Duration::from_secs(3 * 3600)).await;
            }
        });
    }

    fn start_at(data_dir: &Path, portable_mode: bool) -> NexusResult<Self> {
        std::fs::create_dir_all(data_dir)?;
        let staging_dir = data_dir.join("Staging");
        std::fs::create_dir_all(&staging_dir)?;
        Self::purge_stale_staging_files(&staging_dir, std::time::Duration::from_secs(24 * 3600));

        // Before anything is open: a copy that was asked for takes the place of what is here.
        let put_back = copies::at_the_start(data_dir);
        let db_path = data_dir.join("nexus.db");
        let db = Database::open(&db_path)?;
        match put_back {
            Some(Ok(said)) => { let _ = db.push_notification("success", "settings", "Your copy is back", &said); }
            Some(Err(said)) => { let _ = db.push_notification("error", "settings", "The copy was not put back", &said); }
            None => {}
        }
        let logger = StructuredLogger::new();
        let settings = Arc::new(SettingsManager::new(db.clone(), data_dir.to_path_buf()));
        let cur_settings = settings.get()?;
        let _ = std::fs::create_dir_all(&cur_settings.download_dir);
        let _ = std::fs::create_dir_all(&cur_settings.conversion_output_dir);
        let _ = std::fs::create_dir_all(&cur_settings.backup_dir);

        let vault = VaultManager::new(
            db.clone(),
            logger.clone(),
            cur_settings.vault_auto_lock_minutes,
        );
        let downloader = DownloadManager::new(db.clone(), settings.clone(), logger.clone());
        let converter = ConverterManager::new(db.clone(), settings.clone(), logger.clone());
        let compressor = CompressorManager::new(
            db.clone(),
            settings.clone(),
            logger.clone(),
            data_dir.to_path_buf(),
        );
        let pdf_studio = PdfStudioManager::new(
            db.clone(),
            settings.clone(),
            logger.clone(),
            data_dir.to_path_buf(),
        );
        let media = MediaDownloaderManager::new(
            db.clone(),
            settings.clone(),
            downloader.clone(),
            converter.clone(),
            logger.clone(),
        )
        .with_covers_dir(data_dir.join("Covers"));
        media.purge_old_partials();
        if !cfg!(test) && tokio::runtime::Handle::try_current().is_ok() {
            media.warm_up();
        }
        let qr = QrStudioManager::new(db.clone());
        let phone = Arc::new(phone::PhoneAccess::new(data_dir));
        let nearby = nearby::Nearby::new(data_dir);
        let analyzer = PcAnalyzer::with_storage(db.clone(), data_dir.to_path_buf());
        let cleaner = CleanerManager::new(db.clone(), logger.clone(), data_dir.to_path_buf());
        let order = order::OrderManager::new(db.clone());
        let netspeed = netspeed::NetSpeed::new(db.clone())?;
        let ai = AiManager::new(
            db.clone(),
            settings.clone(),
            logger.clone(),
            data_dir.to_path_buf(),
        );
        let live = live::LiveManager::new(db.clone(), data_dir)?;
        let recorder = live_record::Recorder::new(db.clone(), settings.clone(), logger.clone(), live.clone())?;
        let study = study::Study::new(db.clone())?;
        let tempmail = TempMailEngine::new(db.clone(), logger.clone(), data_dir)?;
        // The alias section (addy.io) was removed: its key, if any, does not stay behind.
        if tempmail.keyring.has_secret("addy_api_key") {
            let _ = tempmail.keyring.delete_secret("addy_api_key");
        }
        let transfers =
            transfers::jobs::Jobs::new(db.clone(), tempmail.keyring.clone(), settings.clone(), data_dir)?;
        let services = services::Services::new(db.clone(), tempmail.keyring.clone())?;
        let security = security::Security::new(settings.clone(), data_dir.to_path_buf());
        let desk = inspect::desk::Desk::new(security.clone(), data_dir);
        ai.set_services(services.clone());
        let counts = count::Counts::new(db.clone(), tempmail.keyring.clone(), data_dir)?;
        let home = home::HomePages::new(db.clone(), data_dir)?;
        let tempnumber = TempNumberManager::new(db.clone(), logger.clone(), data_dir)?;
        tempnumber.spawn_public_sms_poller();

        // Pre-warm official yt-dlp engine asynchronously on first run if not already present
        if !cfg!(test)
            && std::env::var("NEXUS_SKIP_AUTO_YTDLP").is_err()
            && ConverterManager::find_binary("yt-dlp").is_none()
        {
            if let Ok(handle) = tokio::runtime::Handle::try_current() {
                let bg_media = media.clone();
                handle.spawn(async move {
                    let _ = bg_media.ensure_ytdlp_engine().await;
                });
            }
        }

        logger.info(
            "core",
            &format!(
                "NEXUS Engine v{} initialized (portable_mode={})",
                VERSION,
                portable_mode
            ),
        );

        let (around, _) = tokio::sync::broadcast::channel(32);
        let copies = copies::Copies::new(db.clone(), settings.clone(), tempmail.keyring.clone(), logger.clone(), data_dir);
        let engine = Self {
            power: power::Power::new(around.clone()),
            given: given::Given::new(around.clone()),
            play: play::Play::new(around.clone()),
            around,
            copies,
            recorder,
            study,
            data_dir: data_dir.to_path_buf(),
            portable_mode,
            db,
            logger,
            settings,
            vault,
            downloader,
            converter,
            compressor,
            pdf_studio,
            media,
            live,
            qr,
            qr_many: qr::many::Many::default(),
            nearby,
            phone,
            analyzer,
            cleaner,
            order,
            photo: photo::PhotoDesk::default(),
            netspeed,
            ai,
            humanizer: Default::default(),
            tempmail,
            transfers,
            services,
            security,
            desk,
            tempnumber,
            counts,
            home,
            weather: weather::Weather::new(),
            offered_link: Arc::default(),
        };
        if !cfg!(test) {
            engine.keep_a_copy();
            engine.look_around();
        }
        Ok(engine)
    }

    /// Something of NEXUS is at work now.
    pub fn is_working(&self) -> bool {
        self.downloader.active_count() > 0
            || self.media.active_count() > 0
            || self.converter.active_count() > 0
            || self.compressor.active_count() > 0
            || self.cleaner.is_busy()
            || self.ai.active_count() > 0
            || self.is_sending()
            || self.recorder.is_busy()
            || !self.study.making().is_empty()
            || !self.nearby.moving().is_empty()
            || self.copies.is_busy()
            || self.desk.is_busy()
    }

    /// Something is at work, in the queue, waiting for the line, or planned for the next day and a half: not finished.
    fn is_unfinished(&self) -> bool {
        let soon = chrono::Utc::now() + chrono::Duration::hours(36);
        self.is_working()
            || self.activity().is_ok_and(|l| l.iter().any(|i| i.status != "paused"))
            || self.recorder.list().is_ok_and(|l| l.iter().any(|r| r.state == live_record::State::Planned && r.starts_at < soon))
            || self.downloader.next_planned().is_some_and(|at| at < soon)
    }

    /// Once a second: the computer stays awake while something works, goes off when everything is finished and somebody asked for
    /// it, and NEXUS steps back while a game fills the screen.
    fn look_around(&self) {
        let Ok(handle) = tokio::runtime::Handle::try_current() else { return };
        let me = self.clone();
        handle.spawn(async move {
            let mut turn = 0u64;
            loop {
                tokio::time::sleep(std::time::Duration::from_secs(1)).await;
                turn += 1;
                let e = me.clone();
                let _ = tokio::task::spawn_blocking(move || e.one_look(turn)).await;
            }
        });
    }

    fn one_look(&self, turn: u64) {
        let Ok(s) = self.settings.get() else { return };
        let working = self.is_working();
        power::stay_awake(s.keep_awake && working);
        if let Err(e) = self.power.tick(working || (self.power.is_asked() && self.is_unfinished())) {
            self.logger.error("power", &e.said());
            let _ = self.db.push_notification("error", "core", "The computer stayed on", &e.said());
            let _ = self.around.send(json!({ "type": "around", "event": "power_failed", "said": e.said() }));
        }
        if turn % 3 == 0 {
            match self.play.tick(s.play_aside) {
                play::Turn::Began if s.play_downloads_wait => self.hold_downloads(),
                play::Turn::Over => self.let_downloads_go(),
                play::Turn::Same if turn == 3 => self.let_downloads_go(), // left waiting by a NEXUS that was closed in a game
                _ => {}
            }
        }
        // Not in the first minutes, not in a game, not while something else needs the disk.
        if turn % 300 == 0 && self.play.game().is_none() && !self.is_working() {
            match self.copies.when_due() {
                Ok(_) => {}
                Err(e) => self.logger.error("copies", &e.said()),
            }
        }
    }

    const HELD: &str = "downloads_held_by_a_game";
    fn hold_downloads(&self) {
        let ids: Vec<String> = self.downloader.overview().map(|o| o.items.into_iter().filter(|d| d.status == "downloading" || d.status == "queued").map(|d| d.id).collect()).unwrap_or_default();
        let held: Vec<&String> = ids.iter().filter(|id| self.downloader.pause(id).is_ok()).collect();
        if held.is_empty() {
            return;
        }
        let list = json!(held).to_string();
        let _ = self.db.with_conn(|c| Ok(c.execute("INSERT OR REPLACE INTO settings (key, value_json, updated_at) VALUES (?1, ?2, ?3)", [Self::HELD, &list, &chrono::Utc::now().to_rfc3339()])?));
        let _ = self.around.send(json!({ "type": "around", "event": "downloads_wait", "n": held.len(), "game": self.play.game() }));
    }
    fn let_downloads_go(&self) {
        let list: Option<String> = self.db.with_conn(|c| Ok(c.query_row("SELECT value_json FROM settings WHERE key = ?1", [Self::HELD], |r| r.get(0)).ok())).ok().flatten();
        let Some(list) = list else { return };
        let _ = self.db.with_conn(|c| Ok(c.execute("DELETE FROM settings WHERE key = ?1", [Self::HELD])?));
        let ids: Vec<String> = serde_json::from_str(&list).unwrap_or_default();
        // Only those that still wait: one that was stopped or started by hand meanwhile is left alone.
        let n = ids.iter().filter(|id| self.downloader.is_paused(id)).filter(|id| self.downloader.resume(id).is_ok()).count();
        if n > 0 {
            let _ = self.around.send(json!({ "type": "around", "event": "downloads_go", "n": n }));
        }
    }

    /// Stops helper programs before the process ends.
    pub async fn shutdown(&self) {
        power::stay_awake(false);
        // A film is put together before the lights go out; what does not make it is rescued at the next start.
        self.recorder.stop_all();
        self.media.shutdown().await;
        for _ in 0..80 {
            if !self.recorder.is_busy() {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(100)).await;
        }
        self.desk.clear();
    }

    pub fn recent_files(&self, limit: usize) -> NexusResult<Vec<RecentFileEntry>> {
        let mut files = Vec::new();
        let dl_ov = self.downloader.overview()?;
        for d in dl_ov
            .items
            .iter()
            .filter(|i| i.status == "completed")
            .take(limit)
        {
            let p = Path::new(&d.final_path);
            files.push(RecentFileEntry {
                name: d.filename.clone(),
                path: d.final_path.clone(),
                source_module: "Download Manager".into(),
                size_bytes: d.total_bytes.or(Some(d.downloaded_bytes)),
                completed_at: d
                    .completed_at
                    .clone()
                    .unwrap_or_else(|| d.created_at.clone()),
                exists: p.exists(),
                cover_path: None,
            });
        }

        let convs = self.converter.list_jobs()?;
        for c in convs.iter().filter(|j| j.status == "completed").take(limit) {
            let p = Path::new(&c.output_path);
            let name = p
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or(&c.source_name)
                .to_string();
            files.push(RecentFileEntry {
                name,
                path: c.output_path.clone(),
                source_module: "File Converter".into(),
                size_bytes: c.output_bytes,
                completed_at: c
                    .completed_at
                    .clone()
                    .unwrap_or_else(|| c.created_at.clone()),
                exists: p.exists(),
                cover_path: None,
            });
        }

        if let Ok(media_hist) = self.media.history(limit * 4) {
            for m in media_hist
                .iter()
                .filter(|h| h.status == "completed")
                .take(limit)
            {
                if let Some(ref out_p) = m.output_path {
                    let p = Path::new(out_p);
                    if p.is_file() && !files.iter().any(|existing| existing.path == *out_p) {
                        let name = p
                            .file_name()
                            .and_then(|n| n.to_str())
                            .unwrap_or(&m.title)
                            .to_string();
                        let size_bytes = std::fs::metadata(p).ok().map(|md| md.len());
                        files.push(RecentFileEntry {
                            name,
                            path: out_p.clone(),
                            source_module: format!("Media Downloader ({})", m.platform),
                            size_bytes,
                            completed_at: m
                                .completed_at
                                .clone()
                                .unwrap_or_else(|| m.created_at.clone()),
                            exists: true,
                            cover_path: m.cover_path.clone(),
                        });
                    }
                }
            }
        }

        if let Ok(comp_jobs) = self.compressor.list_jobs() {
            for j in comp_jobs
                .iter()
                .filter(|j| j.status == "completed")
                .take(limit)
            {
                let p = Path::new(&j.output_path);
                if p.is_file() {
                    let name = p
                        .file_name()
                        .and_then(|n| n.to_str())
                        .unwrap_or(&j.source_name)
                        .to_string();
                    files.push(RecentFileEntry {
                        name,
                        path: j.output_path.clone(),
                        source_module: "Universal Compressor".into(),
                        size_bytes: j.compressed_bytes,
                        completed_at: j
                            .completed_at
                            .clone()
                            .unwrap_or_else(|| j.created_at.clone()),
                        exists: true,
                        cover_path: None,
                    });
                }
            }
        }

        if let Ok(pdf_hist) = self.compressor.list_pdf_history() {
            for m in pdf_hist.iter().take(limit) {
                let p = Path::new(&m.output_path);
                if p.is_file() {
                    files.push(RecentFileEntry {
                        name: m.filename.clone(),
                        path: m.output_path.clone(),
                        source_module: "PDF Studio (Images to PDF)".into(),
                        size_bytes: Some(m.output_pdf_bytes),
                        completed_at: m.created_at.clone(),
                        exists: true,
                        cover_path: None,
                    });
                }
            }
        }

        if let Ok(studio_hist) = self.pdf_studio.list_history() {
            for s in studio_hist.iter().take(limit) {
                let p = Path::new(&s.output_path);
                if p.is_file() && !files.iter().any(|existing| existing.path == s.output_path) {
                    files.push(RecentFileEntry {
                        name: s.filename.clone(),
                        path: s.output_path.clone(),
                        source_module: "PDF Studio Suite".into(),
                        size_bytes: Some(s.output_bytes),
                        completed_at: s.created_at.clone(),
                        exists: true,
                        cover_path: None,
                    });
                }
            }
        }

        files.sort_by(|a, b| b.completed_at.cmp(&a.completed_at));
        files.truncate(limit);
        Ok(files)
    }

    pub fn global_search(&self, query: &str) -> NexusResult<Vec<GlobalSearchHit>> {
        let q = query.trim().to_lowercase();
        if q.is_empty() {
            return Ok(Vec::new());
        }
        let mut hits = Vec::new();

        // 1. Built-in modules & actions
        let modules = [
            (
                "home",
                "Home Dashboard",
                "System telemetry, download speed & quick widgets",
            ),
            (
                "ai",
                "NEXUS AI (Qwen 3.5 / Ollama)",
                "Local Qwen 3.5 assistant, streaming reasoning, vision & code studio",
            ),
            (
                "media",
                "Universal Media Downloader",
                "YouTube, TikTok, Instagram, Facebook, X, Vimeo, SoundCloud and other sites",
            ),
            (
                "transfers",
                "NEXUS Transfers",
                "Send a file with a link that expires",
            ),
            (
                "live",
                "NEXUS Live",
                "Your own M3U and Xtream playlists, TV guide and favourites",
            ),
            (
                "downloads",
                "Advanced Download Manager",
                "Multi-thread queue, HTTP Range pause/resume, speed limits",
            ),
            (
                "converter",
                "Universal File Converter",
                "Video, Audio, Image, Document & Archive conversion suite",
            ),
            (
                "compressor",
                "Universal Compressor (Everything Compression)",
                "Compress PDFs, JPG/PNG/WebP images, MP4/MOV/WebM videos & ZIP folders",
            ),
            (
                "images-pdf",
                "PDF Studio Suite",
                "Compress PDFs, Images to PDF, Merge & Split, PDF to Images, Watermark & Metadata Cleaner",
            ),
            (
                "qr",
                "QR Studio",
                "Generate, style, validate & scan QR codes (PNG, SVG, PDF)",
            ),
            (
                "vault",
                "Private Vault (PC Vault)",
                "Argon2id + XChaCha20-Poly1305 encrypted passwords, logins, notes & identity documents",
            ),
            (
                "count",
                "NX COUNT",
                "Countdowns to birthdays, films, trips, anniversaries and your own dates",
            ),
            (
                "tempmail",
                "Temp Mail (Disposable & Catch-All Inbox)",
                "Multi-provider temporary email, smart OTP & link extraction, Private Custom-Domain IMAP",
            ),
            (
                "tempnumber",
                "Temp Number",
                "Public numbers that receive SMS codes",
            ),
            (
                "analyzer",
                "PC Analyzer",
                "Live CPU, GPU, RAM, Drives, Network, Startup & Storage diagnostics",
            ),
            (
                "cleaner",
                "Smart System Cleaner & Storage X-Ray",
                "Evidence-based GREEN/YELLOW/RED safe cleanup, SHA-256 duplicates, Storage X-Ray & Trash recovery",
            ),
            (
                "settings",
                "Settings & Personalization",
                "NEXUS Signature, Glassmorphism & Gold Sovereign themes, motion, limits & backups",
            ),
        ];
        for (id, title, sub) in modules {
            if title.to_lowercase().contains(&q) || sub.to_lowercase().contains(&q) {
                hits.push(GlobalSearchHit {
                    id: format!("nav:{}", id),
                    title: title.into(),
                    subtitle: sub.into(),
                    module: id.into(),
                    kind: "Navigation".into(),
                    target_id: None,
                });
            }
        }

        // 2. Downloads
        if let Ok(mbxs) = self.tempmail.list_mailboxes() {
            for mbx in mbxs {
                if mbx.address.to_lowercase().contains(&q)
                    || mbx.provider_name.to_lowercase().contains(&q)
                {
                    hits.push(GlobalSearchHit {
                        id: format!("tempmail:{}", mbx.id),
                        title: mbx.address,
                        subtitle: format!(
                            "Temp Mail ({}) — {} message(s)",
                            mbx.provider_name, mbx.message_count
                        ),
                        module: "tempmail".into(),
                        kind: "Mailbox".into(),
                        target_id: Some(mbx.id),
                    });
                }
            }
        }

        if let Ok(ov) = self.downloader.overview() {
            for d in ov.items {
                if d.filename.to_lowercase().contains(&q) || d.url.to_lowercase().contains(&q) {
                    hits.push(GlobalSearchHit {
                        id: d.id,
                        title: d.filename,
                        subtitle: format!("Download ({}) — {}", d.status, d.category),
                        module: "downloads".into(),
                        kind: "Download".into(),
                        target_id: None,
                    });
                }
            }
        }

        // 2b. Media Downloader History
        if let Ok(mhist) = self.media.list_history() {
            for m in mhist {
                if m.title.to_lowercase().contains(&q)
                    || m.platform.to_lowercase().contains(&q)
                    || m.source_url.to_lowercase().contains(&q)
                {
                    hits.push(GlobalSearchHit {
                        id: m.id,
                        title: m.title,
                        subtitle: format!("{} ({}) — {}", m.platform, m.quality, m.status),
                        module: "media".into(),
                        kind: "Media".into(),
                        target_id: None,
                    });
                }
            }
        }

        // 3. Conversions
        if let Ok(jobs) = self.converter.list_jobs() {
            for j in jobs {
                if j.source_name.to_lowercase().contains(&q)
                    || j.target_format.to_lowercase().contains(&q)
                {
                    hits.push(GlobalSearchHit {
                        id: j.id,
                        title: format!("{} → .{}", j.source_name, j.target_format.to_uppercase()),
                        subtitle: format!("Conversion ({})", j.status),
                        module: "converter".into(),
                        kind: "Conversion".into(),
                        target_id: None,
                    });
                }
            }
        }

        // 4. QR History
        if let Ok(qrs) = self.qr.list_history(false, None, None) {
            for item in qrs {
                if item.label.to_lowercase().contains(&q)
                    || item.payload.to_lowercase().contains(&q)
                {
                    hits.push(GlobalSearchHit {
                        id: item.id,
                        title: item.label,
                        subtitle: format!("QR Code ({})", item.qr_type.to_uppercase()),
                        module: "qr".into(),
                        kind: "QR Code".into(),
                        target_id: None,
                    });
                }
            }
        }

        // 5. Vault items (ONLY if Vault is currently unlocked — never exposes anything when locked!)
        if let Ok(items) = self.vault.list_items(Some(&q), None, None, false) {
            for v in items {
                hits.push(GlobalSearchHit {
                    id: v.id,
                    title: v.data.title,
                    subtitle: format!("Vault • {} ({})", v.category, v.folder),
                    module: "vault".into(),
                    kind: "Vault Record".into(),
                    target_id: None,
                });
            }
        }

        // Documents of the vault, only while it is open.
        if let Ok((docs, _)) = self.vault.list_documents() {
            for d in docs {
                if d.facts.name.to_lowercase().contains(&q)
                    || d.facts.category.to_lowercase().contains(&q)
                    || d.facts.holder.to_lowercase().contains(&q)
                {
                    hits.push(GlobalSearchHit {
                        id: d.id.clone(),
                        title: d.facts.name,
                        subtitle: d.facts.category,
                        module: "vault".into(),
                        kind: "Document".into(),
                        target_id: Some(d.id),
                    });
                }
            }
        }

        // Countdowns
        if let Ok(counts) = self.counts.list() {
            for c in counts {
                if c.plan.title.to_lowercase().contains(&q)
                    || c.plan.place.to_lowercase().contains(&q)
                {
                    hits.push(GlobalSearchHit {
                        id: c.id.clone(),
                        title: c.plan.title,
                        subtitle: c.target_date,
                        module: "count".into(),
                        kind: "Countdown".into(),
                        target_id: Some(c.id),
                    });
                }
            }
        }

        // 6. AI Conversations
        if let Ok(convs) = self.ai.list_conversations() {
            for c in convs {
                if c.title.to_lowercase().contains(&q) || c.preview.to_lowercase().contains(&q) {
                    let cid = c.id;
                    hits.push(GlobalSearchHit {
                        id: format!("ai_conv:{}", cid),
                        title: c.title,
                        subtitle: format!(
                            "AI Conversation ({} msg{}) • {}",
                            c.message_count,
                            if c.message_count == 1 { "" } else { "s" },
                            if c.model.is_empty() {
                                "Qwen 3.5"
                            } else {
                                &c.model
                            }
                        ),
                        module: "ai".into(),
                        kind: "ai_conversation".into(),
                        target_id: Some(cid),
                    });
                }
            }
        }

        hits.truncate(25);
        Ok(hits)
    }

    pub async fn dispatch(&self, cmd: &str, args: Value) -> NexusResult<Value> {
        match cmd {
            "app_info" => {
                let formats = ConverterManager::supported_formats();
                Ok(json!({
                    "name": "NEXUS",
                    "tagline": "Ultimate PC Toolbox",
                    "version": VERSION,
                    "portable_mode": self.portable_mode,
                    "data_dir": self.data_dir.to_string_lossy(),
                    "os": std::env::consts::OS,
                    "arch": std::env::consts::ARCH,
                    "ffmpeg_available": formats.ffmpeg_available,
                    "ffmpeg_version": formats.ffmpeg_version,
                    "security": {
                        "kdf": "Argon2id (64 MiB, t=3, p=4)",
                        "cipher": "XChaCha20-Poly1305 (256-bit AEAD)"
                    }
                }))
            }

            "dashboard_overview" => {
                let sys = self.analyzer.snapshot_overview()?;
                let dl = self.downloader.overview()?;
                let vault = self.vault.status()?;
                let recent = self.recent_files(8)?;
                let settings = self.settings.get()?;
                Ok(json!({
                    "system": sys,
                    "downloads": {
                        "active_count": dl.active_count,
                        "queued_count": dl.queued_count,
                        "completed_count": dl.completed_count,
                        "aggregate_speed_bps": dl.aggregate_speed_bps,
                        "speed_history": dl.speed_history,
                    },
                    "vault": vault,
                    "recent_files": recent,
                    "widgets": settings.dashboard_widgets,
                }))
            }

            // A password on its way to another program (see clipboard.rs).
            "clipboard_copy_secret" => {
                let text = args
                    .get("text")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("Missing text.".into()))?;
                let secs = args
                    .get("clear_after_secs")
                    .and_then(|v| v.as_u64())
                    .unwrap_or(25)
                    .clamp(5, 600);
                let native = clipboard::copy_secret(text);
                if native {
                    // Here and not in the window: it may be closed by then.
                    tokio::spawn(async move {
                        tokio::time::sleep(std::time::Duration::from_secs(secs)).await;
                        clipboard::clear_secret();
                    });
                }
                Ok(json!({ "native": native }))
            }
            "clipboard_clear_secret" => Ok(json!({ "cleared": clipboard::clear_secret() })),

            // What is running, and how the jobs the client was following ended.
            "activity" => {
                let watch: Vec<String> = args
                    .get("watch")
                    .and_then(|v| serde_json::from_value(v.clone()).ok())
                    .unwrap_or_default();
                Ok(json!({
                    "items": self.activity()?,
                    "settled": self.settled(&watch)?,
                    "link": self.take_offered_link(),
                    "power": self.power.note(),
                }))
            }

            "global_search" => {
                let q = args.get("query").and_then(|v| v.as_str()).unwrap_or("");
                Ok(serde_json::to_value(self.global_search(q)?)?)
            }

            // Notifications & Logs
            "notifications_list" => Ok(serde_json::to_value(self.db.list_notifications(50)?)?),
            "notifications_mark_read" => {
                self.db.mark_notifications_read()?;
                Ok(json!({ "ok": true }))
            }
            "notifications_clear" => {
                self.db.clear_notifications()?;
                Ok(json!({ "ok": true }))
            }
            "logs_recent" => Ok(serde_json::to_value(self.logger.recent(100))?),

            // The computer around NEXUS (power.rs, given.rs, clipboard.rs, play.rs, copies.rs)
            "power_state" => Ok(json!({ "can": power::can(), "power": self.power.state(), "working": self.is_unfinished() })),
            "power_after" => self.power.after(serde_json::from_value(args["then"].clone()).map_err(|_| NexusError::Validation("Sleep, hibernate or off?".into()))?),
            "power_now" => self.power.now(),
            "given_take" => Ok(json!({ "things": self.given.take() })),
            "given_inside" => {
                let (g, path) = (self.given.clone(), need(&args, "path")?.to_string());
                Ok(apart(move || g.inside(&path)).await?)
            }
            "given_copy" => {
                // Given from outside, or finished by another tool: a file that the page may have, whatever its size.
                let (real, dir) = (self.validate_permitted_path(Path::new(need(&args, "path")?))?, self.data_dir.join("Staging"));
                Ok(apart(move || given::copy(&real, &dir)).await?)
            }
            // What somebody copied elsewhere. `null`: this system does not tell.
            "clipboard_look" => {
                let since = args["since"].as_u64().unwrap_or(0) as u32;
                Ok(serde_json::to_value(if self.settings.get()?.clipboard_offers || args["asked"] == true { clipboard::look(since) } else { None })?)
            }
            "clipboard_files" => {
                self.given.add(clipboard::files());
                Ok(json!({ "things": self.given.take() }))
            }
            "clipboard_picture" => {
                let to = clipboard::save_picture(&self.data_dir.join("Staging"))?;
                Ok(json!({ "path": to.to_string_lossy(), "name": given_name(&to), "size": std::fs::metadata(&to)?.len() }))
            }
            "screens" => {
                let window = self.play.window();
                Ok(json!({ "screens": apart(move || Ok(screens::all(window))).await? }))
            }
            "open_system_page" => screens::open_page(need(&args, "page")?).map(|()| json!({ "ok": true })),
            "play_now" => Ok(json!({ "full": self.play.now() })),
            "page_memory" => {
                self.copies.remember_page(&args["memory"])?;
                Ok(json!({ "ok": true }))
            }
            "page_memory_back" => Ok(json!({ "memory": self.copies.page_back()? })),
            c if c.starts_with("copies_") => {
                let (copies, c, args) = (self.copies.clone(), cmd.to_string(), args.clone());
                Ok(apart(move || copies.rpc(&c, &args)).await?)
            }

            // Settings
            "settings_get" => Ok(serde_json::to_value(self.settings.get()?)?),
            // Only from the computer: the program refuses these when they come from a phone.
            "nearby_open" => {
                let items = if args["items"].as_array().is_some_and(|l| l.is_empty()) { vec![] } else { self.given_files(&args)? };
                let folder = names::safe(args["folder"].as_str().unwrap_or(""), 60).unwrap_or_else(|| "From nearby".into());
                let dir = PathBuf::from(self.settings.get()?.download_dir).join(folder);
                self.nearby.open(items, args["name"].as_str().unwrap_or(""), args["text"].as_str().unwrap_or("").to_string(), dir)?;
                Ok(self.nearby.state(0))
            }
            "nearby_state" => Ok(self.nearby.state(args["host"].as_u64().unwrap_or(0) as usize)),
            "nearby_close" => {
                self.nearby.close();
                Ok(self.nearby.state(0))
            }
            "phone_status" => Ok(self.phone.status(self.settings.get()?.phone_access)),
            "phone_new_code" => {
                self.phone.new_code();
                Ok(self.phone.status(self.settings.get()?.phone_access))
            }
            "phone_forget" => {
                self.phone
                    .forget(args.get("id").and_then(|v| v.as_str()).unwrap_or(""));
                Ok(self.phone.status(self.settings.get()?.phone_access))
            }
            // `settings_change` takes only what changes, `settings_save` the whole list.
            "settings_save" | "settings_change" => {
                let saved = if cmd == "settings_change" {
                    self.settings.change(&args)?
                } else {
                    self.settings.save(&serde_json::from_value(args)?)?
                };
                self.vault
                    .set_auto_lock_minutes(saved.vault_auto_lock_minutes);
                sync_os_autostart(
                    saved.launch_on_startup,
                    saved.start_minimized,
                    self.portable_mode,
                );
                Ok(serde_json::to_value(saved)?)
            }
            "settings_reset" => {
                let reset = self.settings.reset()?;
                self.vault
                    .set_auto_lock_minutes(reset.vault_auto_lock_minutes);
                sync_os_autostart(
                    reset.launch_on_startup,
                    reset.start_minimized,
                    self.portable_mode,
                );
                Ok(serde_json::to_value(reset)?)
            }

            // Download Manager
            "downloads_overview" => Ok(serde_json::to_value(self.downloader.overview()?)?),
            "downloads_enqueue" => {
                let req: EnqueueDownloadRequest = serde_json::from_value(args)?;
                Ok(serde_json::to_value(self.downloader.enqueue(req)?)?)
            }
            "downloads_pause" => {
                let id = args
                    .get("id")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("Missing download id".into()))?;
                Ok(serde_json::to_value(self.downloader.pause(id)?)?)
            }
            "downloads_resume" => {
                let id = args
                    .get("id")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("Missing download id".into()))?;
                Ok(serde_json::to_value(self.downloader.resume(id)?)?)
            }
            "downloads_cancel" => {
                let id = args
                    .get("id")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("Missing download id".into()))?;
                Ok(serde_json::to_value(self.downloader.cancel(id)?)?)
            }
            "downloads_delete" => {
                let id = args
                    .get("id")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("Missing download id".into()))?;
                let del_file = args
                    .get("delete_file")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false);
                let finished = self
                    .downloader
                    .get_item(id)?
                    .filter(|i| del_file && i.status == "completed")
                    .map(|i| i.final_path);
                // The file first: if it cannot be moved, its row stays too.
                let file_deleted = match finished {
                    Some(path) => self.recycle(&path).await?,
                    None => false,
                };
                self.downloader.delete(id)?;
                Ok(json!({ "ok": true, "file_deleted": file_deleted }))
            }
            "downloads_first" => Ok(serde_json::to_value(self.downloader.first(need(&args, "id")?)?)?),
            // Every file one page leads to: read once, politely, when it is asked for.
            "downloads_page" => self.desk.files_of(need(&args, "url")?).await,
            "network_state" => Ok(serde_json::to_value(online::state())?),
            "downloads_clear_completed" => {
                let count = self.downloader.clear_completed()?;
                Ok(json!({ "removed": count }))
            }

            // Universal Media Downloader
            "media_inspect" => {
                let u = args
                    .get("url")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("URL is required.".into()))?;
                let meta = self.media.inspect_url(u).await?;
                Ok(serde_json::to_value(meta)?)
            }
            "media_download" => {
                let req: MediaDownloadRequest = serde_json::from_value(args)?;
                let entries = self.media.start_download(req).await?;
                Ok(serde_json::to_value(entries)?)
            }
            "media_batch_download" => {
                let urls: Vec<String> = args
                    .get("urls")
                    .and_then(|v| serde_json::from_value(v.clone()).ok())
                    .unwrap_or_default();
                let extract_audio = args
                    .get("extract_audio")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false);
                if urls.iter().all(|u| u.trim().is_empty()) {
                    return Err(NexusError::Validation("Provide at least one URL.".into()));
                }
                let text = |k: &str| args.get(k).and_then(|v| v.as_str()).map(String::from);
                let (queued, errors) = self.media.enqueue_links(
                    &urls,
                    extract_audio,
                    text("audio_format"),
                    text("format_id"),
                )?;
                let errors: Vec<Value> = errors
                    .into_iter()
                    .map(|(url, error)| json!({ "url": url, "error": error }))
                    .collect();
                Ok(json!({ "queued": queued, "errors": errors }))
            }
            "media_engine_status" => Ok(self.media.engine_status()),

            // NEXUS LIVE (r31 Part B)
            "live_playlists_list" => self.live.list_playlists(),
            "live_playlist_import_m3u" => {
                let name = args.get("name").and_then(|v| v.as_str()).unwrap_or("");
                let url = args.get("url").and_then(|v| v.as_str());
                let file_path = args.get("file_path").and_then(|v| v.as_str());
                Ok(self.live.import_m3u(name, url, file_path).await?)
            }
            "live_playlist_import_xtream" => {
                let req: live::XtreamImportRequest = serde_json::from_value(args)?;
                Ok(self.live.import_xtream(&req).await?)
            }
            "live_playlist_update" => Ok(self.live.update_playlist(&args)?),
            "live_playlist_set_enabled" => {
                let id = args
                    .get("id")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("Playlist id is required.".into()))?;
                let enabled = args
                    .get("enabled")
                    .and_then(|v| v.as_bool())
                    .ok_or_else(|| NexusError::Validation("enabled is required.".into()))?;
                Ok(self.live.set_playlist_enabled(id, enabled)?)
            }
            "live_playlist_refresh" => {
                let id = args
                    .get("id")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("Playlist id is required.".into()))?;
                Ok(self.live.refresh_playlist(id).await?)
            }
            "live_playlist_remove" => {
                let id = args
                    .get("id")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("Playlist id is required.".into()))?;
                let confirm = args
                    .get("confirm")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false);
                Ok(self.live.remove_playlist(id, confirm)?)
            }
            "live_refresh_due" => Ok(self.live.refresh_due().await?),
            "live_channels" => Ok(self.live.list_channels(&args)?),
            "live_channel_favorite" => {
                let id = args
                    .get("id")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("Channel id is required.".into()))?;
                let favorite = args
                    .get("favorite")
                    .and_then(|v| v.as_bool())
                    .ok_or_else(|| NexusError::Validation("favorite is required.".into()))?;
                Ok(self.live.set_favorite(id, favorite)?)
            }
            "live_channel_played" => {
                let id = args
                    .get("id")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("Channel id is required.".into()))?;
                Ok(self.live.record_play(id)?)
            }
            "live_channel_resolve" => {
                let id = args
                    .get("id")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("Channel id is required.".into()))?;
                Ok(self.live.resolve_channel_url(id)?)
            }
            "live_channel_check" => {
                let id = args
                    .get("id")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("Channel id is required.".into()))?;
                Ok(self.live.check_channel(id).await?)
            }
            "live_record_start" => {
                let ask: live_record::Ask = serde_json::from_value(args).map_err(|_| NexusError::Validation("Choose a channel to record.".into()))?;
                Ok(serde_json::to_value(self.recorder.start(ask)?)?)
            }
            "live_record_stop" => {
                self.recorder.stop(required_id(&args)?, args["keep"].as_bool().unwrap_or(true))?;
                Ok(serde_json::json!({ "ok": true }))
            }
            "live_record_list" => Ok(serde_json::to_value(self.recorder.list()?)?),
            "live_film_delete" => {
                let id = required_id(&args)?;
                let path = self.recorder.list()?.into_iter().find(|r| r.id == id).and_then(|r| r.path);
                let deleted = match path {
                    Some(p) => self.recycle(&p).await?,
                    None => false,
                };
                Ok(serde_json::json!({ "file_deleted": deleted }))
            }
            "live_record_forget" => {
                self.recorder.forget(required_id(&args)?)?;
                Ok(serde_json::json!({ "ok": true }))
            }
            "live_channel_diag" => {
                let id = args
                    .get("id")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("Channel id is required.".into()))?;
                Ok(self.live.diag_channel(id).await?)
            }
            "live_playlist_health_report" => {
                let id = args
                    .get("id")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("Playlist id is required.".into()))?;
                Ok(self.live.playlist_health_report(id)?)
            }
            "live_groups" => {
                let pid = args.get("playlist_id").and_then(|v| v.as_str());
                Ok(self.live.list_groups(pid)?)
            }
            "live_facets" => {
                let pid = args.get("playlist_id").and_then(|v| v.as_str());
                Ok(self.live.list_facets(pid)?)
            }
            "live_group_set_hidden" => {
                let pid = args
                    .get("playlist_id")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("playlist_id is required.".into()))?;
                let group = args
                    .get("group")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("group is required.".into()))?;
                let hidden = args
                    .get("hidden")
                    .and_then(|v| v.as_bool())
                    .ok_or_else(|| NexusError::Validation("hidden is required.".into()))?;
                Ok(self.live.set_group_hidden(pid, group, hidden)?)
            }
            "live_epg_import" => {
                let pid = args
                    .get("playlist_id")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("playlist_id is required.".into()))?;
                let url = args.get("url").and_then(|v| v.as_str());
                let file_path = args.get("file_path").and_then(|v| v.as_str());
                Ok(self.live.import_epg(pid, url, file_path).await?)
            }
            "live_epg_now" => {
                let pid = args
                    .get("playlist_id")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("playlist_id is required.".into()))?;
                let ids = args
                    .get("channel_ids")
                    .and_then(|v| serde_json::from_value::<Vec<String>>(v.clone()).ok());
                Ok(self.live.epg_now(pid, ids)?)
            }
            "live_reset_all" => {
                let confirm = args
                    .get("confirm")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false);
                if !confirm {
                    return Err(NexusError::Validation("confirm=true is required.".into()));
                }
                Ok(self.live.reset_all()?)
            }
            "media_install_engine" => {
                let component = args
                    .get("component")
                    .and_then(|v| v.as_str())
                    .unwrap_or("yt-dlp");
                let force = args.get("force").and_then(|v| v.as_bool()).unwrap_or(false);
                let path = self.media.install_component(component, force).await?;
                Ok(json!({
                    "installed": true,
                    "component": component,
                    "path": path.to_string_lossy(),
                }))
            }
            "media_activity" => self.media.activity(),
            "media_history" => {
                let limit = args
                    .get("limit")
                    .and_then(|v| v.as_u64())
                    .unwrap_or(300)
                    .clamp(1, 2000) as usize;
                Ok(serde_json::to_value(self.media.history(limit)?)?)
            }
            "media_cancel" => {
                if args.get("all").and_then(|v| v.as_bool()) == Some(true) {
                    return Ok(json!({ "cancelled": self.media.cancel_all()? }));
                }
                self.media.cancel(required_id(&args)?)?;
                Ok(json!({ "cancelled": 1 }))
            }
            "media_retry" => Ok(serde_json::to_value(
                self.media.retry(required_id(&args)?)?,
            )?),
            "media_remove" => {
                let delete_file = args
                    .get("delete_file")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false);
                let id = required_id(&args)?;
                let path = self
                    .media
                    .get_entry(id)?
                    .filter(|e| delete_file && e.status == "completed")
                    .and_then(|e| e.output_path);
                let file_deleted = match path {
                    Some(p) => self.recycle(&p).await?,
                    None => false,
                };
                self.media.remove(id)?;
                Ok(json!({ "removed": true, "file_deleted": file_deleted }))
            }
            "media_clear_history" => {
                let n = self.media.clear_history()?;
                Ok(json!({ "removed": n }))
            }

            // Universal File Converter
            "converter_formats" => Ok(serde_json::to_value(ConverterManager::supported_formats())?),
            "converter_list" => Ok(serde_json::to_value(self.converter.list_jobs()?)?),
            "converter_enqueue" => {
                let req: ConversionRequest = serde_json::from_value(args)?;
                Ok(serde_json::to_value(self.converter.enqueue(req)?)?)
            }
            "converter_batch_enqueue" => {
                let requests: Vec<ConversionRequest> = serde_json::from_value(
                    args.get("jobs").cloned().unwrap_or(Value::Array(vec![])),
                )?;
                if requests.is_empty() {
                    return Err(NexusError::Validation(
                        "Add at least one file to convert.".into(),
                    ));
                }
                Ok(serde_json::to_value(self.converter.enqueue_all(requests)?)?)
            }
            // A film or a sound before anything is done to it: its length, a strip of it, one moment of it.
            "clip_look" => {
                let path = args["path"].as_str().unwrap_or("").trim().trim_matches('"');
                let pieces = args["pieces"].as_u64().unwrap_or(12) as usize;
                Ok(serde_json::to_value(clip::look(Path::new(path), pieces).await?)?)
            }
            "clip_still" => {
                let path = args["path"].as_str().unwrap_or("").trim().trim_matches('"');
                let (at, height) = (args["at"].as_f64().unwrap_or(0.0).max(0.0), args["height"].as_u64().unwrap_or(360) as u32);
                Ok(serde_json::json!({ "picture": clip::still(Path::new(path), at, height).await? }))
            }
            "converter_retry" => Ok(serde_json::to_value(
                self.converter.retry(required_id(&args)?)?,
            )?),
            "converter_cancel" => {
                let id = args
                    .get("id")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("Missing job id".into()))?;
                Ok(serde_json::to_value(self.converter.cancel(id)?)?)
            }
            "converter_delete" => {
                let id = required_id(&args)?;
                let file = args
                    .get("delete_file")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false);
                let path = self
                    .converter
                    .get_job(id)?
                    .filter(|j| file && j.status == "completed")
                    .map(|j| j.output_path);
                let file_deleted = match path {
                    Some(p) => self.recycle(&p).await?,
                    None => false,
                };
                self.converter.delete(id)?;
                Ok(json!({ "ok": true, "file_deleted": file_deleted }))
            }
            "converter_clear_history" => {
                let n = self.converter.clear_history()?;
                Ok(json!({ "removed": n }))
            }
            "converter_stage_base64_file" => {
                use base64::{Engine, engine::general_purpose::STANDARD as B64};
                let filename = args
                    .get("filename")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("Missing filename".into()))?;
                let data_b64 = args
                    .get("data_b64")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("Missing file data".into()))?;
                let clean_b64 = data_b64
                    .split_once(";base64,")
                    .map(|(_, b)| b)
                    .unwrap_or(data_b64);
                let bytes = B64
                    .decode(clean_b64.trim())
                    .map_err(|e| NexusError::Validation(format!("Invalid base64: {}", e)))?;
                // `%` too: in the name of a file ffmpeg reads it as a number to count with.
                let safe_name = names::safe(filename, 150)
                    .unwrap_or_else(|| "file".into())
                    .replace('%', "_");
                let staged_dir = self.data_dir.join("Staging");
                std::fs::create_dir_all(&staged_dir)?;
                let target = staged_dir.join(format!(
                    "{}_{}",
                    &uuid::Uuid::new_v4().to_string()[..8],
                    safe_name
                ));
                std::fs::write(&target, &bytes)?;
                Ok(json!({
                    "staged_path": target.to_string_lossy(),
                    "size_bytes": bytes.len(),
                    "filename": safe_name
                }))
            }
            "file_preview_text" => {
                let p = args
                    .get("path")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("Missing path".into()))?;
                let safe_path = self.validate_permitted_path(Path::new(p))?;
                let txt = ConverterManager::read_text_preview(&safe_path, 120)?;
                Ok(json!({ "content": txt }))
            }

            // Universal Compression ("Everything Compression")
            "compressor_list" => Ok(serde_json::to_value(self.compressor.list_jobs()?)?),
            "compressor_batch_enqueue" => {
                let requests: Vec<CompressFileRequest> = serde_json::from_value(
                    args.get("jobs").cloned().unwrap_or(Value::Array(vec![])),
                )?;
                if requests.is_empty() {
                    return Err(NexusError::Validation(
                        "Add at least one file to compress.".into(),
                    ));
                }
                Ok(serde_json::to_value(
                    self.compressor.enqueue_all(requests)?,
                )?)
            }
            "compressor_cancel" => {
                self.compressor.cancel(required_id(&args)?)?;
                Ok(json!({ "ok": true }))
            }
            "compressor_retry" => Ok(serde_json::to_value(
                self.compressor.retry(required_id(&args)?)?,
            )?),
            "compressor_zip_bundle" => {
                let req: CompressZipBundleRequest = serde_json::from_value(args)?;
                Ok(serde_json::to_value(
                    self.compressor.enqueue_zip_bundle(req)?,
                )?)
            }
            "unpack_look" => {
                let path = self.validate_permitted_path(Path::new(need(&args, "path")?))?;
                let (name, word) = (args["name"].as_str().unwrap_or("").to_string(), zeroize::Zeroizing::new(args["password"].as_str().unwrap_or("").to_string()));
                Ok(serde_json::to_value(apart(move || unpack::look(&path, &name, &word)).await?)?)
            }
            "unpack_start" => {
                let mut req: compressor::UnpackRequest = serde_json::from_value(args)?;
                req.path = self.validate_permitted_path(Path::new(&req.path))?.to_string_lossy().into_owned();
                Ok(serde_json::to_value(self.compressor.enqueue_unpack(req)?)?)
            }
            "compressor_delete" => {
                let id = required_id(&args)?;
                let file = args
                    .get("delete_file")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false);
                let path = self
                    .compressor
                    .get_job(id)?
                    // A folder only when it is what came out of an archive.
                    .filter(|j| file && j.status == "completed")
                    .map(|j| (j.folder, j.output_path));
                let file_deleted = match path {
                    Some((true, p)) => self.recycle_any(&p).await?,
                    Some((false, p)) => self.recycle(&p).await?,
                    None => false,
                };
                self.compressor.delete_job(id)?;
                Ok(json!({ "ok": true, "file_deleted": file_deleted }))
            }
            "compressor_clear_history" => {
                let removed = self.compressor.clear_history()?;
                Ok(json!({ "removed": removed }))
            }

            // PDF Studio Suite (Compress, Images-to-PDF, Merge & Split, PDF-to-Images, Watermark & Metadata Cleaner)
            "pdf_images_merge" => {
                let req: ImagesToPdfRequest = serde_json::from_value(args)?;
                let res = self.compressor.images_to_pdf(req).await?;
                Ok(serde_json::to_value(res)?)
            }
            "pdf_images_history" => Ok(serde_json::to_value(self.compressor.list_pdf_history()?)?),
            "pdf_inspect" => {
                let p = args
                    .get("staged_path")
                    .or_else(|| args.get("path"))
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("Missing PDF staged_path".into()))?;
                let disp = args
                    .get("display_name")
                    .and_then(|v| v.as_str())
                    .map(String::from);
                let res = self.pdf_studio.inspect_pdf(p, disp).await?;
                Ok(serde_json::to_value(res)?)
            }
            "pdf_compress_direct" => {
                let req: PdfCompressDirectRequest = serde_json::from_value(args)?;
                let res = self.pdf_studio.compress_pdf_direct(req).await?;
                Ok(serde_json::to_value(res)?)
            }
            "pdf_merge_split" => {
                let req: PdfMergeSplitRequest = serde_json::from_value(args)?;
                let res = self.pdf_studio.merge_or_split_pdfs(req).await?;
                Ok(serde_json::to_value(res)?)
            }
            "pdf_bundle_images" => {
                let req: PdfBundleImagesRequest = serde_json::from_value(args)?;
                let res = self.pdf_studio.bundle_exported_images(req).await?;
                Ok(serde_json::to_value(res)?)
            }
            "pdf_watermark_clean" => {
                let req: PdfWatermarkCleanRequest = serde_json::from_value(args)?;
                let res = self.pdf_studio.watermark_and_clean(req).await?;
                Ok(serde_json::to_value(res)?)
            }
            c if c.starts_with("myai_") => self.services.handle(c, &args).await,
            c if c.starts_with("security_") => self.security.handle(c, &args).await,
            c if c.starts_with("inspect_") => self.desk.handle(c, &args).await,
            "pdf_ocr_layer" => {
                let req: crate::ocr_layer::OcrLayerRequest = serde_json::from_value(args)?;
                Ok(serde_json::to_value(
                    self.pdf_studio.searchable(req).await?,
                )?)
            }
            "pdf_fields" | "pdf_write" | "pdf_lock" | "pdf_unlock" | "pdf_open_locked" | "pdf_signs" | "pdf_sign_keep" | "pdf_sign_drop" => self.pdf_studio.desk(cmd, args).await,
            "pdf_studio_history" => Ok(serde_json::to_value(self.pdf_studio.list_history()?)?),
            "pdf_studio_clear_history" => {
                let removed = self.pdf_studio.clear_history()?;
                Ok(json!({ "removed": removed }))
            }

            // QR Studio
            "qr_generate" => {
                let req: QrGenerateRequest = serde_json::from_value(args)?;
                Ok(serde_json::to_value(self.qr.generate(req)?)?)
            }
            "qr_export" => {
                let format = args
                    .get("format")
                    .and_then(|v| v.as_str())
                    .unwrap_or("png")
                    .to_lowercase();
                let req: QrGenerateRequest = serde_json::from_value(
                    args.get("request")
                        .cloned()
                        .ok_or_else(|| NexusError::Validation("Missing QR request".into()))?,
                )?;
                let out_path = if let Some(p) = args
                    .get("output_path")
                    .and_then(|v| v.as_str())
                    .filter(|s| !s.trim().is_empty())
                {
                    PathBuf::from(p)
                } else {
                    let s = self.settings.get()?;
                    let dir = PathBuf::from(&s.download_dir).join("QR-Exports");
                    std::fs::create_dir_all(&dir)?;
                    free_path(&dir, &QrStudioManager::file_stem(&req)?, &format)
                };
                let (saved, verification) = self.qr.export_to_file(req, &format, &out_path)?;
                Ok(json!({
                    "output_path": saved,
                    "format": format,
                    "verification": verification,
                }))
            }
            "qr_many_count" => Ok(json!({ "lines": qr::many::count_up(args["pattern"].as_str().unwrap_or(""))? })),
            "qr_many_table" => {
                let path = self.validate_permitted_path(Path::new(need(&args, "path")?))?;
                Ok(json!({ "rows": tokio::task::spawn_blocking(move || qr::many::table(&path)).await.map_err(|e| NexusError::Internal(e.to_string()))?? }))
            }
            "qr_many_preview" => {
                let (qr, look, items) = (self.qr.clone(), args["look"].clone(), args["items"].as_array().cloned().unwrap_or_default());
                Ok(json!(tokio::task::spawn_blocking(move || qr::many::preview(&qr, &look, &items)).await.map_err(|e| NexusError::Internal(e.to_string()))?))
            }
            "qr_many_start" => {
                let ask: qr::many::Ask = serde_json::from_value(args).map_err(|_| NexusError::Validation("Choose what the codes hold.".into()))?;
                let dir = PathBuf::from(self.settings.get()?.download_dir).join("QR-Exports");
                self.qr_many.start(self.qr.clone(), ask, dir)?;
                Ok(self.qr_many.state())
            }
            "qr_many_state" => Ok(self.qr_many.state()),
            "qr_many_stop" => {
                self.qr_many.stop();
                Ok(self.qr_many.state())
            }
            "qr_scan_base64" => {
                use base64::{Engine, engine::general_purpose::STANDARD as B64};
                let data = args
                    .get("image_b64")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("Missing image_b64".into()))?;
                let raw = data.split_once(";base64,").map(|(_, b)| b).unwrap_or(data);
                let bytes = B64
                    .decode(raw.trim())
                    .map_err(|e| NexusError::Validation(format!("Invalid base64 image: {}", e)))?;
                Ok(serde_json::to_value(QrStudioManager::scan_image_bytes(
                    &bytes,
                )?)?)
            }
            "qr_evaluate_safety" => {
                let payload = args.get("payload").and_then(|v| v.as_str()).unwrap_or("");
                Ok(serde_json::to_value(QrStudioManager::evaluate_safety(
                    payload,
                ))?)
            }
            "qr_history" => {
                let fav = args
                    .get("favorites_only")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false);
                let search = args.get("search").and_then(|v| v.as_str());
                let qr_type = args.get("qr_type").and_then(|v| v.as_str());
                Ok(serde_json::to_value(
                    self.qr.list_history(fav, search, qr_type)?,
                )?)
            }
            "qr_toggle_favorite" => {
                let id = args
                    .get("id")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("Missing id".into()))?;
                Ok(json!({ "favorite": self.qr.toggle_favorite(id)? }))
            }
            "qr_rename_history" => {
                let id = args
                    .get("id")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("Missing id".into()))?;
                let label = args
                    .get("label")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("Missing label".into()))?;
                self.qr.rename_history(id, label)?;
                Ok(json!({ "ok": true }))
            }
            "qr_delete_history" => {
                let id = args
                    .get("id")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("Missing id".into()))?;
                self.qr.delete_history(id)?;
                Ok(json!({ "ok": true }))
            }

            // Private Vault
            "vault_status" => Ok(serde_json::to_value(self.vault.status()?)?),
            "vault_initialize" => {
                let pw = args
                    .get("master_password")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("Master password is required.".into()))?;
                Ok(serde_json::to_value(self.vault.initialize(pw)?)?)
            }
            "vault_unlock" => {
                let pw = args
                    .get("master_password")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("Master password is required.".into()))?;
                Ok(serde_json::to_value(self.vault.unlock(pw)?)?)
            }
            "vault_initialize_method" => {
                let method = args.get("method").and_then(|v| v.as_str()).ok_or_else(|| {
                    NexusError::Validation("Authentication method is required.".into())
                })?;
                let email = args.get("email").and_then(|v| v.as_str());
                let password = args.get("password").and_then(|v| v.as_str());
                let pin = args.get("pin").and_then(|v| v.as_str());
                let access_key = args.get("access_key").and_then(|v| v.as_str());
                Ok(serde_json::to_value(self.vault.initialize_with_method(
                    method, email, password, pin, access_key,
                )?)?)
            }
            "vault_unlock_credentials" => {
                let email = args.get("email").and_then(|v| v.as_str());
                let password = args.get("password").and_then(|v| v.as_str());
                let pin = args.get("pin").and_then(|v| v.as_str());
                let access_key = args.get("access_key").and_then(|v| v.as_str());
                Ok(serde_json::to_value(self.vault.unlock_with_credentials(
                    email, password, pin, access_key,
                )?)?)
            }
            "vault_change_auth_method" => {
                let method = args
                    .get("new_method")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| {
                        NexusError::Validation("New authentication method is required.".into())
                    })?;
                let cur_email = args.get("current_email").and_then(|v| v.as_str());
                let cur_password = args.get("current_password").and_then(|v| v.as_str());
                let cur_pin = args.get("current_pin").and_then(|v| v.as_str());
                let cur_access_key = args.get("current_access_key").and_then(|v| v.as_str());
                let new_email = args.get("new_email").and_then(|v| v.as_str());
                let new_password = args.get("new_password").and_then(|v| v.as_str());
                let new_pin = args.get("new_pin").and_then(|v| v.as_str());
                let new_access_key = args.get("new_access_key").and_then(|v| v.as_str());
                Ok(serde_json::to_value(self.vault.change_auth_method(
                    cur_email,
                    cur_password,
                    cur_pin,
                    cur_access_key,
                    method,
                    new_email,
                    new_password,
                    new_pin,
                    new_access_key,
                )?)?)
            }
            "vault_lock" => Ok(serde_json::to_value(self.vault.lock()?)?),
            "vault_change_password" => {
                let current_pw = args
                    .get("current_password")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| {
                        NexusError::Validation("Current master password is required.".into())
                    })?;
                let new_pw = args
                    .get("new_master_password")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| {
                        NexusError::Validation("New master password is required.".into())
                    })?;
                Ok(serde_json::to_value(
                    self.vault.change_master_password(current_pw, new_pw)?,
                )?)
            }
            "vault_recover" => {
                let rec = args
                    .get("recovery_key")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("Recovery key is required.".into()))?;
                let new_pw = args
                    .get("new_master_password")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| {
                        NexusError::Validation("New master password is required.".into())
                    })?;
                Ok(serde_json::to_value(
                    self.vault.recover_with_key(rec, new_pw)?,
                )?)
            }
            "vault_add_category" => {
                let name = args
                    .get("name")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("Category name is required.".into()))?;
                Ok(serde_json::to_value(self.vault.add_custom_category(name)?)?)
            }
            "vault_list_items" => {
                let search = args.get("search").and_then(|v| v.as_str());
                let category = args.get("category").and_then(|v| v.as_str());
                let folder = args.get("folder").and_then(|v| v.as_str());
                let fav = args
                    .get("favorites_only")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false);
                Ok(serde_json::to_value(
                    self.vault.list_items(search, category, folder, fav)?,
                )?)
            }
            "vault_upsert_item" => {
                let input: VaultItemInput = serde_json::from_value(args)?;
                Ok(serde_json::to_value(self.vault.upsert_item(input)?)?)
            }
            "vault_delete_item" => {
                let id = args
                    .get("id")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("Missing item id".into()))?;
                self.vault.delete_item(id)?;
                Ok(json!({ "ok": true }))
            }
            "vault_codes" => {
                let v = self.vault.clone();
                Ok(serde_json::to_value(tokio::task::spawn_blocking(move || v.codes()).await.map_err(|e| NexusError::Internal(e.to_string()))??)?)
            }
            "vault_code_read" => {
                let text = zeroize::Zeroizing::new(args["text"].as_str().unwrap_or("").to_owned());
                let data = args["data_b64"].as_str().unwrap_or("");
                if data.len() > 40 << 20 {
                    return Err(NexusError::Validation("This picture is larger than 30 MB.".into()));
                }
                let picture = (!data.is_empty()).then(|| base64::Engine::decode(&base64::engine::general_purpose::STANDARD, data)).transpose().map_err(|_| NexusError::Validation("This picture did not arrive whole.".into()))?;
                Ok(serde_json::to_value(tokio::task::spawn_blocking(move || crate::vault::codes::read(&text, picture.as_deref())).await.map_err(|e| NexusError::Internal(e.to_string()))??)?)
            }
            "vault_leaks_start" => Ok(serde_json::to_value(self.vault.leaks_start()?)?),
            "vault_leaks_status" => Ok(serde_json::to_value(self.vault.leaks_now())?),
            "vault_leaks_stop" => Ok(serde_json::to_value(self.vault.leaks_stop())?),
            "vault_generate_password" => {
                let opts: PasswordGenOptions = serde_json::from_value(args)?;
                Ok(serde_json::to_value(VaultManager::generate_password(
                    &opts,
                )?)?)
            }
            "vault_export_backup" => {
                let pw = args
                    .get("backup_password")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| {
                        NexusError::Validation("Backup passphrase is required.".into())
                    })?;
                let out_path = if let Some(p) = args
                    .get("output_path")
                    .and_then(|v| v.as_str())
                    .filter(|s| !s.trim().is_empty())
                {
                    settings::whole_path("The copy", p)?;
                    PathBuf::from(p)
                } else {
                    let s = self.settings.get()?;
                    let dir = PathBuf::from(&s.backup_dir);
                    std::fs::create_dir_all(&dir)?;
                    dir.join(format!(
                        "nexus_vault_backup_{}.nxvault",
                        chrono::Local::now().format("%Y%m%d_%H%M%S")
                    ))
                };
                let (path_str, left_out) = self.vault.export_encrypted_backup(pw, &out_path)?;
                Ok(json!({ "backup_path": path_str, "left_out": left_out }))
            }
            "vault_restore_backup" => {
                let pw = args
                    .get("backup_password")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| {
                        NexusError::Validation("Backup passphrase is required.".into())
                    })?;
                let bp = args
                    .get("backup_path")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| {
                        NexusError::Validation("Backup file path is required.".into())
                    })?;
                let result = self.vault.restore_encrypted_backup(pw, Path::new(bp));
                // The copy made for reading is not needed any more, also when
                // the password was wrong: the next try brings the file again.
                if Path::new(bp).starts_with(self.data_dir.join("Staging")) {
                    let _ = std::fs::remove_file(bp);
                }
                let (restored, kept) = result?;
                Ok(json!({ "restored_count": restored, "kept_count": kept }))
            }
            // Private Vault › DOCUMENTS. Pictures travel in memory, never through a file.
            "vault_documents_list" => {
                let (mut documents, damaged) = self.vault.list_documents()?;
                // A countdown deleted in NX COUNT is not there any more here either.
                for d in &mut documents {
                    if d.count_id
                        .as_deref()
                        .is_some_and(|c| !matches!(self.counts.get(c), Ok(Some(_))))
                    {
                        d.count_id = None;
                    }
                }
                Ok(json!({ "documents": documents, "damaged": damaged }))
            }
            "vault_document_save" => {
                let facts = serde_json::from_value(args.get("facts").cloned().unwrap_or_default())?;
                let d = self.vault.save_document(args["id"].as_str(), facts)?;
                self.document_date(d)
            }
            "vault_document_add_page" => {
                let id = need(&args, "id")?;
                let data = args["data_b64"].as_str().unwrap_or("");
                if data.len() > 44 * 1024 * 1024 {
                    return Err(NexusError::Validation(
                        "This picture is larger than 30 MB.".into(),
                    ));
                }
                let bytes = zeroize::Zeroizing::new(
                    base64::Engine::decode(&base64::engine::general_purpose::STANDARD, data)
                        .map_err(|_| {
                            NexusError::Validation("This picture did not arrive whole.".into())
                        })?,
                );
                let (v, id) = (self.vault.clone(), id.to_owned());
                let side = args["side"].as_str().unwrap_or("").to_owned();
                let old = args["instead_of"].as_str().map(str::to_owned);
                let d = tokio::task::spawn_blocking(move || {
                    v.add_document_page(&id, bytes, &side, old.as_deref())
                })
                .await
                .map_err(|e| NexusError::Internal(e.to_string()))??;
                Ok(serde_json::to_value(d)?)
            }
            "vault_document_arrange" => {
                let order: Vec<(String, String)> =
                    serde_json::from_value(args.get("pages").cloned().unwrap_or_default())?;
                Ok(serde_json::to_value(
                    self.vault
                        .arrange_document_pages(need(&args, "id")?, &order)?,
                )?)
            }
            "vault_document_page" => {
                let (mime, bytes) = self.vault.document_page(
                    need(&args, "id")?,
                    need(&args, "page")?,
                    args["small"].as_bool().unwrap_or(false),
                )?;
                Ok(
                    json!({ "mime": mime, "data_b64": base64::Engine::encode(&base64::engine::general_purpose::STANDARD, &*bytes) }),
                )
            }
            "vault_document_delete" => {
                if let Some(c) = self.vault.delete_document(need(&args, "id")?)? {
                    self.counts.follow_document(&c, None)?;
                }
                Ok(json!({ "ok": true }))
            }
            "vault_document_export" => {
                let dir = match args["dir"].as_str().filter(|d| !d.trim().is_empty()) {
                    Some(d) => {
                        settings::whole_path("The folder", d)?;
                        PathBuf::from(d)
                    }
                    None => {
                        PathBuf::from(self.settings.get()?.download_dir).join("NEXUS Documents")
                    }
                };
                let files =
                    self.vault
                        .export_document(need(&args, "id")?, args["page"].as_str(), &dir)?;
                Ok(json!({ "files": files, "dir": dir }))
            }
            // Only what the user confirmed goes to NX COUNT: a name written by hand and the date.
            "vault_document_count" => {
                let id = need(&args, "id")?;
                let d = self
                    .vault
                    .list_documents()?
                    .0
                    .into_iter()
                    .find(|d| d.id == id)
                    .ok_or_else(|| {
                        NexusError::NotFound("This document is not there any more.".into())
                    })?;
                if args["remove"].as_bool().unwrap_or(false) {
                    if let Some(c) = &d.count_id {
                        self.counts.follow_document(c, None)?;
                    }
                    return Ok(serde_json::to_value(self.vault.tie_document(id, None)?)?);
                }
                let Some(date) = d.facts.expires.clone() else {
                    return Err(NexusError::Validation(
                        "This document has no expiry date.".into(),
                    ));
                };
                let plan = count::Plan {
                    title: args["title"].as_str().unwrap_or("").to_owned(),
                    category: "personal".into(),
                    date,
                    look: "slate".into(),
                    reminders: vec![0, 7 * 1440, 30 * 1440, 90 * 1440],
                    from_vault: true,
                    ..count::Plan::default()
                };
                let there = d
                    .count_id
                    .as_deref()
                    .filter(|c| matches!(self.counts.get(c), Ok(Some(_))));
                let c = self.counts.save(there, plan)?;
                Ok(serde_json::to_value(
                    self.vault.tie_document(id, Some(c.id))?,
                )?)
            }
            "vault_touch" => Ok(serde_json::to_value(self.vault.touch()?)?),
            "vault_new_recovery_key" => {
                let pw = args
                    .get("master_password")
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                Ok(serde_json::to_value(self.vault.new_recovery_key(pw)?)?)
            }
            "vault_import_items" => {
                let items: Vec<VaultItemInput> =
                    serde_json::from_value(args.get("items").cloned().unwrap_or_default())?;
                let (added, same) = self.vault.import_items(items)?;
                Ok(json!({ "added": added, "already_there": same }))
            }

            // Home
            "home_get" => self.home.get(&self.counts),
            "home_save" => Ok(serde_json::to_value(
                self.home.save(serde_json::from_value(args)?)?,
            )?),
            "home_picture" => {
                let from = self.validate_permitted_path(Path::new(need(&args, "path")?))?;
                let (h, at) = (self.home.clone(), from.clone());
                let kept = tokio::task::spawn_blocking(move || h.take_picture(&at))
                    .await
                    .map_err(|e| NexusError::Internal(e.to_string()))?;
                if from.starts_with(self.data_dir.join("Staging")) {
                    let _ = std::fs::remove_file(from);
                }
                kept
            }

            "weather_find" => {
                let language = args["language"].as_str().unwrap_or("en");
                Ok(json!({ "places": self.weather.find(need(&args, "name")?, language).await? }))
            }
            "weather_at" => {
                let point = |k: &str| args[k].as_f64().unwrap_or(f64::NAN);
                self.weather.at(point("lat"), point("lon")).await
            }

            // NX COUNT
            "count_list" => Ok(json!({
                "counts": self.counts.list()?,
                "prefs": self.counts.prefs()?,
                "dir": self.data_dir.join("Counts"),
                "movies": self.counts.movies.has_key(),
                "now_ms": chrono::Utc::now().timestamp_millis(),
            })),
            "count_save" => {
                let plan = serde_json::from_value(args.get("plan").cloned().unwrap_or_default())?;
                Ok(serde_json::to_value(
                    self.counts.save(args["id"].as_str(), plan)?,
                )?)
            }
            "count_delete" => {
                self.counts.delete(need(&args, "id")?)?;
                Ok(json!({ "ok": true }))
            }
            "count_duplicate" => Ok(serde_json::to_value(
                self.counts.duplicate(need(&args, "id")?)?,
            )?),
            "count_pin" => {
                self.counts
                    .pin(need(&args, "id")?, args["on"].as_bool().unwrap_or(true))?;
                Ok(json!({ "ok": true }))
            }
            "count_order" => {
                self.counts.order(&serde_json::from_value::<Vec<String>>(
                    args.get("ids").cloned().unwrap_or_default(),
                )?)?;
                Ok(json!({ "ok": true }))
            }
            "count_prefs" => Ok(serde_json::to_value(
                self.counts.set_prefs(serde_json::from_value(args)?)?,
            )?),
            "count_tick" => self.counts.tick(),
            // Dates from elsewhere: a calendar, contacts, a table. Only read; `count_add_many` keeps the ones that were chosen.
            "count_dates" => {
                const MOST: u64 = 24 * 1024 * 1024;
                let counts = self.counts.clone();
                if let Some(u) = args["url"].as_str() {
                    let u = u.trim().replacen("webcals://", "https://", 1).replacen("webcal://", "https://", 1);
                    let b = inspect::extract::web::Visitor::default().file(&u, MOST as usize).await.map_err(|e| match e {
                        inspect::look::Stop::Failed(m) => NexusError::Validation(m),
                        inspect::look::Stop::Cancelled => NexusError::Cancelled,
                    })?;
                    return Ok(serde_json::to_value(counts.read_dates(&b, None)?)?);
                }
                if let Some(t) = args["text"].as_str() {
                    return Ok(serde_json::to_value(counts.read_dates(t.as_bytes(), None)?)?);
                }
                let from = self.validate_permitted_path(Path::new(need(&args, "path")?))?;
                let r = tokio::task::spawn_blocking(move || {
                    if std::fs::metadata(&from)?.len() > MOST {
                        return Err(NexusError::Validation("This file is larger than 24 MB.".into()));
                    }
                    let ext = from.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
                    let sheet = ["csv", "tsv", "xlsx", "xlsm", "xls", "ods"].contains(&ext.as_str());
                    let rows = if sheet { Some(qr::many::table(&from).map_err(|_| NexusError::Validation("This table could not be read.".into()))?) } else { None };
                    counts.read_dates(&if sheet { vec![] } else { std::fs::read(&from)? }, rows)
                })
                .await
                .map_err(|e| NexusError::Internal(e.to_string()))??;
                Ok(serde_json::to_value(r)?)
            }
            "count_add_many" => self.counts.add_many(serde_json::from_value(args.get("plans").cloned().unwrap_or_default())?),
            "count_delete_many" => Ok(json!({ "deleted": self.counts.delete_many(&serde_json::from_value::<Vec<String>>(args.get("ids").cloned().unwrap_or_default())?)? })),
            // A calendar file, for the phone or for Google and Outlook.
            "count_calendar" => {
                let ids: Option<Vec<String>> = serde_json::from_value(args.get("ids").cloned().unwrap_or_default())?;
                self.counts.write_calendar(ids.as_deref(), &PathBuf::from(self.settings.get()?.download_dir).join("Calendars"))
            }
            "count_picture" => {
                let from = self.validate_permitted_path(Path::new(need(&args, "path")?))?;
                let c = self.counts.clone();
                let at = from.clone();
                let name = tokio::task::spawn_blocking(move || c.take_picture(&at))
                    .await
                    .map_err(|e| NexusError::Internal(e.to_string()))?;
                if from.starts_with(self.data_dir.join("Staging")) {
                    let _ = std::fs::remove_file(from);
                }
                Ok(json!({ "name": name? }))
            }
            "count_movie_key" => {
                match args["key"].as_str().filter(|k| !k.trim().is_empty()) {
                    Some(k) => self.counts.movies.set_key(k).await?,
                    None => self.counts.movies.forget_key()?,
                }
                Ok(json!({ "movies": self.counts.movies.has_key() }))
            }
            "count_movie_search" | "count_movies_coming" => {
                let m = &self.counts.movies;
                let language = args["language"].as_str().unwrap_or("");
                let mut v = if cmd == "count_movies_coming" {
                    m.coming(language).await?
                } else {
                    m.search(args["query"].as_str().unwrap_or(""), language)
                        .await?
                };
                for f in v["films"].as_array_mut().into_iter().flatten() {
                    f["small"] = json!(f["poster_path"].as_str().and_then(|p| m.small(p)));
                }
                Ok(v)
            }
            // The film with its pictures. A picture that does not come is not a reason to stop.
            "count_movie" => {
                let m = &self.counts.movies;
                let id = args["id"]
                    .as_u64()
                    .ok_or_else(|| NexusError::Validation("Choose a film.".into()))?;
                let mut f = m.film(id, args["language"].as_str().unwrap_or("")).await?;
                let (p, b) = (
                    f["poster_path"].as_str().map(str::to_owned),
                    f["backdrop_path"].as_str().map(str::to_owned),
                );
                let get = |x: Option<String>, wide: bool| async move {
                    match x {
                        Some(x) => m.picture(&x, wide).await.ok(),
                        None => None,
                    }
                };
                let (poster, backdrop) = tokio::join!(get(p, false), get(b, true));
                f["poster"] = json!(poster);
                f["backdrop"] = json!(backdrop);
                Ok(f)
            }

            // PC Analyzer
            "analyzer_snapshot" => {
                // Asking drivers and waiting for a fair difference takes time: not on this thread.
                let a = self.analyzer.clone();
                let snap = tokio::task::spawn_blocking(move || a.snapshot())
                    .await
                    .map_err(|e| NexusError::Internal(e.to_string()))??;
                Ok(serde_json::to_value(snap)?)
            }
            "netspeed_start" | "netspeed_now" | "netspeed_stop" | "netspeed_runs" | "netspeed_forget" => self.netspeed.rpc(cmd, &args),
            "program_look" | "program_close" | "program_end" => {
                let c = cmd.to_string();
                tokio::task::spawn_blocking(move || programs::rpc(&c, &args)).await.map_err(|e| NexusError::Internal(e.to_string()))?
            }
            "analyzer_vitals" => {
                let a = self.analyzer.clone();
                Ok(serde_json::to_value(tokio::task::spawn_blocking(move || a.vitals()).await.map_err(|e| NexusError::Internal(e.to_string()))?)?)
            }
            "analyzer_startup_apps" => Ok(serde_json::to_value(PcAnalyzer::list_startup_apps()?)?),
            // Programs for everyone can be switched off there only.
            "analyzer_open_task_manager" => {
                #[cfg(target_os = "windows")]
                {
                    std_cmd_no_window("cmd")
                        .args(["/C", "start", "", "taskmgr.exe", "/0", "/startup"])
                        .spawn()?;
                    Ok(json!({ "opened": true }))
                }
                #[cfg(not(target_os = "windows"))]
                Err(NexusError::Validation("This works on Windows only.".into()))
            }
            "analyzer_toggle_startup" => {
                let id = args
                    .get("id")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("Missing startup entry id".into()))?;
                let enabled = args
                    .get("enabled")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(true);
                let confirmed = args
                    .get("confirmed")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false);
                PcAnalyzer::set_startup_app_enabled(id, enabled, confirmed)?;
                Ok(json!({ "ok": true }))
            }
            "photo_open" => {
                let (p, path, dir) = (self.photo.clone(), PathBuf::from(need(&args, "staged_path")?), self.data_dir.join("Staging"));
                self.validate_permitted_path(&path)?;
                tokio::task::spawn_blocking(move || p.open(&path, &dir)).await.map_err(|e| NexusError::Internal(e.to_string()))?
            }
            "photo_plain" => {
                let (path, dir) = (PathBuf::from(need(&args, "staged_path")?), self.data_dir.join("Staging"));
                self.validate_permitted_path(&path)?;
                apart(move || photo::plain(&path, &dir)).await
            }
            "photo_save" => {
                let order: photo::Order = serde_json::from_value(args)?;
                for i in &order.items {
                    self.validate_permitted_path(Path::new(&i.path))?;
                }
                let dir = if order.pass { self.data_dir.join("Staging") } else { self.security.pictures_dir()? };
                Ok(serde_json::to_value(self.photo.save(order, dir)?)?)
            }
            "photo_job" => Ok(serde_json::to_value(self.photo.now())?),
            "photo_stop" => {
                self.photo.stop();
                Ok(json!(true))
            }
            "order_open" => {
                let dir = order::allowed(args["path"].as_str().unwrap_or(""))?;
                self.open_directory_in_file_manager(&dir)?;
                Ok(json!({ "opened": true }))
            }
            "order_look" | "order_apply" | "order_undo" | "order_rounds" | "order_rules" | "order_progress" | "order_stop" => {
                let (o, cmd) = (self.order.clone(), cmd.to_owned());
                tokio::task::spawn_blocking(move || o.desk(&cmd, &args)).await.map_err(|e| NexusError::Internal(e.to_string()))?
            }
            "cleaner_scan" => {
                let req: CleanerScanRequest = if args.is_null() {
                    CleanerScanRequest {
                        custom_roots: Vec::new(),
                        include_system_temp_and_caches: true,
                        include_downloads_review: true,
                        include_duplicates: true,
                        min_large_file_mb: None,
                    }
                } else {
                    serde_json::from_value(args)?
                };
                let report = self.cleaner.run_scan(req).await?;
                Ok(serde_json::to_value(report)?)
            }
            "cleaner_scan_progress" => Ok(serde_json::to_value(self.cleaner.scan_progress())?),
            "cleaner_cancel_scan" => Ok(self.cleaner.cancel_scan()),
            "cleaner_latest_report" => Ok(serde_json::to_value(self.cleaner.latest_report())?),
            "cleaner_calculate_selection" => {
                let paths: Vec<String> = args
                    .get("paths")
                    .and_then(|v| serde_json::from_value(v.clone()).ok())
                    .unwrap_or_default();
                let cleaner = self.cleaner.clone();
                let calc = tokio::task::spawn_blocking(move || cleaner.calculate_selection(&paths))
                    .await
                    .map_err(|e| {
                        NexusError::Internal(format!("Selection worker panicked: {}", e))
                    })?;
                Ok(serde_json::to_value(calc)?)
            }
            "cleaner_execute_trash" => {
                let req: CleanerExecuteRequest = serde_json::from_value(args)?;
                let res = self.cleaner.execute_trash_cleanup_async(req).await?;
                Ok(serde_json::to_value(res)?)
            }
            "cleaner_execute_progress" => {
                Ok(serde_json::to_value(self.cleaner.execute_progress())?)
            }
            "cleaner_cancel_execute" => Ok(self.cleaner.cancel_execute()),
            "cleaner_history" => {
                let limit = args
                    .get("limit")
                    .and_then(|v| v.as_u64())
                    .unwrap_or(100)
                    .min(500) as usize;
                Ok(serde_json::to_value(self.cleaner.list_history(limit)?)?)
            }
            "cleaner_restore" => {
                let id = args
                    .get("id")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("Missing history item id.".into()))?;
                let restored = self.cleaner.restore_item(id)?;
                Ok(serde_json::to_value(restored)?)
            }
            "cleaner_batches" => {
                let cleaner = self.cleaner.clone();
                let list = tokio::task::spawn_blocking(move || cleaner.list_batches(30))
                    .await
                    .map_err(|e| NexusError::Internal(e.to_string()))??;
                Ok(serde_json::to_value(list)?)
            }
            "cleaner_places" => Ok(CleanerManager::places()
                .into_iter()
                .map(|(name, path)| json!({ "name": name, "path": path }))
                .collect()),
            "cleaner_show" => {
                let path = args.get("path").and_then(|v| v.as_str()).unwrap_or("");
                if !self.cleaner.knows(path) {
                    return Err(NexusError::Validation(
                        "Scan again first: this file is not in the last list.".into(),
                    ));
                }
                let p = Path::new(path);
                let dir = if p.is_dir() { Some(p) } else { p.parent() };
                let dir = dir.filter(|d| d.is_dir()).ok_or_else(|| {
                    NexusError::NotFound("The folder is not there any more.".into())
                })?;
                self.open_directory_in_file_manager(dir)?;
                Ok(json!({ "opened": true }))
            }
            "cleaner_restore_batch" => {
                let id = args
                    .get("batch_id")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();
                let cleaner = self.cleaner.clone();
                let (back, left) = tokio::task::spawn_blocking(move || cleaner.restore_batch(&id))
                    .await
                    .map_err(|e| NexusError::Internal(e.to_string()))??;
                Ok(json!({ "restored": back, "left": left }))
            }
            "cleaner_bin" => {
                let cleaner = self.cleaner.clone();
                let size = tokio::task::spawn_blocking(move || cleaner.bin_size())
                    .await
                    .map_err(|e| NexusError::Internal(e.to_string()))?;
                Ok(size.map_or(
                    Value::Null,
                    |(items, bytes)| json!({ "items": items, "bytes": bytes }),
                ))
            }
            "cleaner_empty_bin" => {
                let sure = args
                    .get("confirmed_by_user")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false);
                let cleaner = self.cleaner.clone();
                let freed = tokio::task::spawn_blocking(move || cleaner.empty_bin(sure))
                    .await
                    .map_err(|e| NexusError::Internal(e.to_string()))??;
                Ok(json!({ "freed_bytes": freed }))
            }

            "analyzer_benchmark_phase" => Ok(json!({ "phase": self.analyzer.benchmark_phase() })),
            "analyzer_run_benchmark" => {
                let mode = args
                    .get("suite_mode")
                    .and_then(|v| v.as_str())
                    .unwrap_or("full");
                let gpu_res: Option<analyzer::GpuBenchmarkResult> = args
                    .get("gpu_result")
                    .filter(|v| !v.is_null())
                    .cloned()
                    .map(serde_json::from_value)
                    .transpose()?;
                let rec = self.analyzer.run_benchmark(mode, gpu_res).await?;
                Ok(serde_json::to_value(rec)?)
            }
            "analyzer_list_benchmarks" => {
                Ok(serde_json::to_value(self.analyzer.list_benchmarks()?)?)
            }
            "analyzer_delete_benchmark" => {
                let id = args
                    .get("id")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("Missing benchmark id".into()))?;
                self.analyzer.delete_benchmark(id)?;
                Ok(json!({ "ok": true }))
            }
            "analyzer_diagnostics" => {
                let a = self.analyzer.clone();
                Ok(serde_json::to_value(tokio::task::spawn_blocking(move || a.diagnose_system()).await.map_err(|e| NexusError::Internal(e.to_string()))??)?)
            }
            "analyzer_export_dna_report" => {
                let fmt = args
                    .get("format")
                    .and_then(|v| v.as_str())
                    .unwrap_or("html");
                let s = self.settings.get()?;
                let out_dir = PathBuf::from(&s.download_dir).join("System-Reports");
                let res = self.analyzer.export_dna_report(fmt, &out_dir)?;
                if args.get("show").and_then(|v| v.as_bool()).unwrap_or(false) {
                    // The page opens in the browser, the data file in its folder.
                    let path = Path::new(&res.output_path);
                    self.open_directory_in_file_manager(if fmt == "json" {
                        &out_dir
                    } else {
                        path
                    })?;
                }
                Ok(serde_json::to_value(res)?)
            }
            "open_in_file_explorer" => {
                let target_str = args
                    .get("path")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("Missing path".into()))?;
                let canonical = self.validate_permitted_path(Path::new(target_str))?;
                // r34: ALWAYS open the containing directory itself (never
                // /select): the requested behavior is to land inside the folder
                // (e.g. C:\Nexus-Videos). Missing path => explicit error, never
                // a silent fallback to Documents/Downloads.
                let dir_to_open = if canonical.is_dir() {
                    canonical.clone()
                } else {
                    canonical
                        .parent()
                        .filter(|p| !p.as_os_str().is_empty())
                        .unwrap_or(&canonical)
                        .to_path_buf()
                };
                self.open_directory_in_file_manager(&dir_to_open)?;
                Ok(json!({ "opened": true }))
            }

            // r43: play or read a finished file with the program the person has
            // chosen for it. Nothing that could run code is ever started.
            "open_file" => {
                let target = args
                    .get("path")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("Missing path".into()))?;
                let canonical = self.validate_permitted_path(Path::new(target))?;
                if !canonical.is_file() {
                    return Err(NexusError::NotFound("This file is no longer there.".into()));
                }
                if !opens_without_running_code(&canonical) {
                    return Err(NexusError::Validation(
                        "NEXUS opens media, documents and archives. This kind of file can only be shown in its folder.".into(),
                    ));
                }
                if !player::open(&canonical) {
                    self.open_directory_in_file_manager(&canonical)?;
                }
                Ok(json!({ "opened": true }))
            }

            // r34: open THE authoritative NEXUS media directory itself — the
            // same effective_media_dir() used by Media Downloader. Explicit
            // errors; no fallback folder.
            "open_media_folder" => {
                let dir = self.settings.get()?.effective_media_dir();
                std::fs::create_dir_all(&dir).map_err(|e| {
                    NexusError::Internal(format!(
                        "Media directory {} cannot be created: {}",
                        dir.display(),
                        e
                    ))
                })?;
                let canon = std::fs::canonicalize(&dir).map_err(|e| {
                    NexusError::Internal(format!(
                        "Media directory {} cannot be resolved: {}",
                        dir.display(),
                        e
                    ))
                })?;
                self.open_directory_in_file_manager(&canon)?;
                Ok(json!({
                    "opened": true,
                    "folder": canon.to_string_lossy()
                }))
            }

            "open_external_url" => {
                let raw_url = args
                    .get("url")
                    .and_then(|v| v.as_str())
                    .map(str::trim)
                    .unwrap_or("");
                if !(raw_url.starts_with("https://") || raw_url.starts_with("http://")) {
                    return Err(NexusError::Validation(
                        "Only http:// and https:// URLs may be opened externally.".into(),
                    ));
                }
                #[cfg(target_os = "windows")]
                {
                    let _ = std_cmd_no_window("rundll32.exe")
                        .args(["url.dll,FileProtocolHandler", raw_url])
                        .spawn();
                }
                #[cfg(target_os = "macos")]
                {
                    let _ = std::process::Command::new("open").arg(raw_url).spawn();
                }
                #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
                {
                    let _ = std::process::Command::new("xdg-open").arg(raw_url).spawn();
                }
                Ok(json!({ "opened": true }))
            }

            // NEXUS AI (Local Qwen 3.5 / Ollama Engine)
            "ai_status" => {
                let endpoint = args
                    .get("endpoint_url")
                    .and_then(|v| v.as_str())
                    .filter(|s| !s.trim().is_empty());
                Ok(serde_json::to_value(
                    self.ai.status_and_models(endpoint).await?,
                )?)
            }
            "ai_get_config" => Ok(serde_json::to_value(self.ai.get_config()?)?),
            "ai_save_config" => {
                let next: AiRuntimeConfig = serde_json::from_value(args)?;
                Ok(serde_json::to_value(self.ai.save_config(&next)?)?)
            }
            "ai_inspect_model" => {
                let model = args
                    .get("model")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("Missing model name.".into()))?;
                Ok(self.ai.inspect_model(model).await?)
            }
            "ai_load_model" => {
                let model = args.get("model").and_then(|v| v.as_str());
                let keep_alive = args.get("keep_alive").and_then(|v| v.as_str());
                Ok(self.ai.load_model(model, keep_alive).await?)
            }
            "ai_unload_model" => {
                let model = args.get("model").and_then(|v| v.as_str());
                Ok(self.ai.unload_model(model).await?)
            }
            "ai_cancel_stream" => {
                let sid = args
                    .get("stream_id")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("Missing stream_id.".into()))?;
                let cancelled = self.ai.cancel_stream(sid);
                Ok(json!({ "ok": true, "cancelled": cancelled }))
            }
            "ai_tools_list" => Ok(self.ai.list_tools()),
            "ai_tool_execute" => {
                let prompt = args.get("prompt").and_then(|v| v.as_str()).unwrap_or("");
                let atts: Vec<ai::AiAttachment> = args
                    .get("attachments")
                    .cloned()
                    .and_then(|v| serde_json::from_value(v).ok())
                    .unwrap_or_default();
                Ok(self.ai.execute_tool_prompt(prompt, &atts).await)
            }
            "ai_memory_list" => {
                let approved_only = args
                    .get("approved_only")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false);
                Ok(self.ai.memory_list(approved_only)?)
            }
            "ai_memory_upsert" => Ok(self.ai.memory_upsert(&args)?),
            "ai_memory_delete" => {
                let id = args
                    .get("id")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("Missing memory id.".into()))?;
                Ok(self.ai.memory_delete(id)?)
            }
            "ai_memory_clear" => Ok(self.ai.memory_clear()?),
            "ai_telemetry_summary" => Ok(self.ai.telemetry_summary()?),
            "ai_list_conversations" => Ok(serde_json::to_value(self.ai.list_conversations()?)?),
            "ai_get_conversation" => {
                let id = args
                    .get("id")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("Missing conversation id.".into()))?;
                Ok(serde_json::to_value(self.ai.get_conversation(id)?)?)
            }
            "ai_create_conversation" => {
                let title = args.get("title").and_then(|v| v.as_str());
                let model = args.get("model").and_then(|v| v.as_str());
                let sys = args.get("system_prompt").and_then(|v| v.as_str());
                Ok(serde_json::to_value(
                    self.ai.create_conversation(title, model, sys)?,
                )?)
            }
            "ai_rename_conversation" => {
                let id = args
                    .get("id")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("Missing conversation id.".into()))?;
                let title = args
                    .get("title")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("Missing title.".into()))?;
                let pinned = args.get("pinned").and_then(|v| v.as_bool());
                Ok(serde_json::to_value(
                    self.ai.rename_conversation(id, title, pinned)?,
                )?)
            }
            "ai_delete_conversation" => {
                let id = args
                    .get("id")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("Missing conversation id.".into()))?;
                self.ai.delete_conversation(id)?;
                Ok(json!({ "ok": true }))
            }
            "ai_delete_message" => {
                let cid = args
                    .get("conversation_id")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("Missing conversation_id.".into()))?;
                let mid = args
                    .get("message_id")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("Missing message_id.".into()))?;
                Ok(serde_json::to_value(self.ai.delete_message(cid, mid)?)?)
            }
            "ai_prepare_attachment" => {
                let sp = args
                    .get("staged_path")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("Missing staged_path.".into()))?;
                let safe_staged = self.validate_permitted_path(Path::new(sp))?;
                let orig = args
                    .get("filename")
                    .and_then(|v| v.as_str())
                    .unwrap_or("attachment");
                Ok(serde_json::to_value(
                    self.ai.prepare_staged_attachment(&safe_staged, orig)?,
                )?)
            }
            "ai_search" => Ok(self.ai.search(args["q"].as_str().unwrap_or(""))?),
            "ai_save" => {
                let conv = self.ai.get_conversation(required_id(&args)?)?;
                let format = args["format"].as_str().unwrap_or("docx").to_string();
                let dir = PathBuf::from(self.settings.get()?.download_dir).join("NEXUS Chats");
                tokio::task::spawn_blocking(move || ai::save_conversation(&conv, &format, &dir))
                    .await
                    .map_err(|_| NexusError::Internal("The conversation was not saved.".into()))?
            }
            "ai_save_code_snippet" => {
                let code = args
                    .get("code")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("Missing code content.".into()))?;
                let lang = args.get("language").and_then(|v| v.as_str());
                let fname = args.get("filename").and_then(|v| v.as_str());
                Ok(self.ai.save_code_snippet(code, lang, fname)?)
            }
            "ai_chat_sync" => {
                let req: AiStreamChatRequest = serde_json::from_value(args)?;
                let mut rx = self.ai.start_chat_stream(req).await?;
                let mut conv_id = String::new();
                let mut last_err: Option<String> = None;
                while let Some(line) = rx.recv().await {
                    if let Ok(ev) = serde_json::from_str::<Value>(line.trim()) {
                        if let Some(cid) = ev.get("conversation_id").and_then(|v| v.as_str()) {
                            conv_id = cid.to_string();
                        }
                        if ev.get("type").and_then(|v| v.as_str()) == Some("error") {
                            last_err = ev.get("message").and_then(|v| v.as_str()).map(String::from);
                        }
                    }
                }
                if let Some(err_msg) = last_err {
                    return Err(NexusError::Network(err_msg));
                }
                Ok(serde_json::to_value(self.ai.get_conversation(&conv_id)?)?)
            }

            // -----------------------------------------------------------------
            // TEMP MAIL (Disposable Multi-Provider & Private Catch-All IMAP)
            // -----------------------------------------------------------------
            "ai_style" => {
                let cfg = self.ai.get_config()?;
                let prompt = args["prompt"].as_str().unwrap_or("").trim().to_string();
                if prompt.is_empty() {
                    return Err(NexusError::Validation(
                        "Describe the style you want.".into(),
                    ));
                }
                let fonts: Vec<String> = args["fonts"]
                    .as_array()
                    .map(|a| {
                        a.iter()
                            .filter_map(|f| f.as_str().map(String::from))
                            .take(80)
                            .collect()
                    })
                    .unwrap_or_default();
                let text = args["text"]
                    .as_str()
                    .unwrap_or("")
                    .chars()
                    .take(200)
                    .collect::<String>();
                let system = oneshot::style_system(&fonts);
                let user = format!(
                    "Style: {}\nTitle text: {}",
                    prompt.chars().take(400).collect::<String>(),
                    text
                );
                let mut first_err = None;
                for target in self.ai_targets(&cfg)? {
                    match oneshot::ask(&cfg, &target, &system, &user, 0.7).await {
                        Ok(v) => return Ok(v),
                        Err(NexusError::Validation(m))
                            if m.contains("out of service")
                                || m.contains("did not answer")
                                || m.contains(" answered ") =>
                        {
                            first_err.get_or_insert(NexusError::Validation(m));
                        }
                        Err(e) => return Err(e),
                    }
                }
                Err(first_err
                    .unwrap_or_else(|| NexusError::Validation("No model answered.".into())))
            }
            _ if cmd.starts_with("study_") => {
                let cfg = self.ai.get_config()?;
                let targets = self.ai_targets(&cfg).unwrap_or_else(|_| vec![humanizer::Target::Local]);
                let dir = PathBuf::from(self.settings.get()?.download_dir).join("NEXUS Study");
                self.study.handle(cmd, &args, cfg, targets, dir).await
            }
            "humanize" => {
                let cfg = self.ai.get_config()?;
                let targets = self.ai_targets(&cfg)?;
                let mut first_err = None;
                for target in targets {
                    let req = serde_json::from_value(args.clone())
                        .map_err(|_| NexusError::Validation("Invalid editorial request.".into()))?;
                    match self.humanizer.run(cfg.clone(), target, req).await {
                        Err(NexusError::Validation(m))
                            if m.contains("out of service")
                                || m.contains("did not answer")
                                || m.contains(" answered ") =>
                        {
                            first_err.get_or_insert(NexusError::Validation(m));
                        }
                        r => return r,
                    }
                }
                Err(first_err
                    .unwrap_or_else(|| NexusError::Validation("No model answered.".into())))
            }
            "humanize_progress" | "humanize_cancel" => {
                let id = uuid::Uuid::parse_str(required_id(&args)?)
                    .map_err(|_| NexusError::Validation("Invalid edit ID.".into()))?;
                Ok(if cmd == "humanize_cancel" {
                    json!(self.humanizer.cancel(id))
                } else {
                    self.humanizer.progress(id)
                })
            }
            "media_sponsor_get" | "media_sponsor_set" => {
                let ffmpeg = ConverterManager::find_binary("ffmpeg").is_some();
                let choice = if cmd == "media_sponsor_set" {
                    let choice: sponsorblock::Choice =
                        serde_json::from_value(args).map_err(|_| {
                            NexusError::Validation("Invalid SponsorBlock choice.".into())
                        })?;
                    choice.save(&self.db, ffmpeg)?;
                    choice
                } else {
                    sponsorblock::Choice::get(&self.db)?
                };
                Ok(json!({"choice":choice,"ffmpeg":ffmpeg}))
            }
            "transfers_send" => {
                let opt = |k: &str, fallback: &str| match args.get(k) {
                    None | Some(Value::Null) => Ok(fallback.to_string()),
                    Some(v) => v.as_str().map(str::to_string).ok_or_else(|| NexusError::Validation("Invalid transfer option.".into())),
                };
                let ask = transfers::jobs::Ask { items: self.given_files(&args)?, name: opt("name", "")?, service: opt("service", "auto")?, expiry: opt("expiry", "24h")? };
                Ok(json!({"id": self.transfers.send(ask, secret_arg(&args, "password")).await?}))
            }
            "transfers_again" => Ok(json!({"id": self.transfers.again(required_id(&args)?, secret_arg(&args, "password")).await?})),
            "transfers_cancel" => {
                self.transfers.cancel(required_id(&args)?)?;
                Ok(Value::Null)
            }
            "transfers_list" => Ok(json!(self.transfers.list()?)),
            "transfers_delete" => self.transfers.delete(required_id(&args)?).await,
            "transfers_qr" => self.transfers.qr(required_id(&args)?),
            "transfers_set_key" => {
                self.transfers
                    .set_key(args["key"].as_str().unwrap_or(""))
                    .await
            }
            "transfers_forget_key" => self.transfers.forget_key(),
            "transfers_status" => {
                self.transfers
                    .status(args["probe"].as_bool().unwrap_or(true))
                    .await
            }
            "tempmail_get_state" => {
                let refresh = args
                    .get("refresh_providers")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false);
                Ok(serde_json::to_value(
                    self.tempmail.get_state(refresh).await?,
                )?)
            }
            // ── TEMP NUMBER (free public-SMS aggregator — no rentals, no keys) ──
            "tempnumber_get_state" => Ok(serde_json::to_value(self.tempnumber.get_state()?)?),
            "tempnumber_auto_pick" => {
                let not: Vec<String> =
                    serde_json::from_value(args["not"].clone()).unwrap_or_default();
                self.tempnumber.pick_number(&not).await
            }
            "tempnumber_countries" => {
                let source_id = args.get("source_id").and_then(|v| v.as_str());
                let refresh = args
                    .get("refresh")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false);
                Ok(serde_json::to_value(
                    self.tempnumber.countries(source_id, refresh).await?,
                )?)
            }
            "tempnumber_numbers" => {
                let source_id = args
                    .get("source_id")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("Missing source_id.".into()))?;
                let country_code = args
                    .get("country_code")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("Missing country_code.".into()))?;
                let page = args.get("page").and_then(|v| v.as_u64()).unwrap_or(1) as u32;
                Ok(serde_json::to_value(
                    self.tempnumber
                        .browse_numbers(source_id, country_code, page)
                        .await?,
                )?)
            }
            "tempnumber_messages" => {
                let e164 = args
                    .get("e164")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("Missing e164.".into()))?;
                let source_id = args.get("source_id").and_then(|v| v.as_str());
                let refresh = args
                    .get("refresh")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false);
                self.tempnumber
                    .fetch_messages(e164, source_id, refresh)
                    .await
            }
            "tempnumber_toggle_favorite" => {
                let e164 = args
                    .get("e164")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("Missing e164.".into()))?;
                let country_code = args.get("country_code").and_then(|v| v.as_str());
                let country_name = args.get("country_name").and_then(|v| v.as_str());
                self.tempnumber
                    .toggle_favorite(e164, country_code, country_name)
                    .await
            }
            "tempnumber_clear_history" => self.tempnumber.clear_history(),
            "tempnumber_search_messages" => {
                let query = args
                    .get("query")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("Missing query.".into()))?;
                Ok(serde_json::to_value(
                    self.tempnumber.search_messages(query)?,
                )?)
            }
            "tempnumber_delete_cached_messages" => {
                let e164 = args
                    .get("e164")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("Missing e164.".into()))?;
                self.tempnumber.delete_cached_messages(e164)
            }
            "tempnumber_set_source_enabled" => {
                let source_id = args
                    .get("source_id")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("Missing source_id.".into()))?;
                let enabled = args
                    .get("enabled")
                    .and_then(|v| v.as_bool())
                    .ok_or_else(|| NexusError::Validation("Missing enabled.".into()))?;
                self.tempnumber.set_source_enabled(source_id, enabled)
            }
            // One message among those for everybody else: whose code it is, and for how long.
            "tempnumber_wait_start" => self.tempnumber.wait_start(need(&args, "e164")?, args["word"].as_str().unwrap_or("")),
            "tempnumber_wait_state" => Ok(self.tempnumber.wait_state()),
            "tempnumber_wait_stop" => Ok(self.tempnumber.wait_stop()),
            "tempmail_refresh_providers" => Ok(self.tempmail.refresh_providers().await?),
            // The address was copied: from now on somebody waits for what arrives there.
            "tempmail_watch" => {
                self.tempmail.watch.sit(&self.tempmail.get_mailbox_by_id(need(&args, "mailbox_id")?)?.id);
                Ok(json!({ "watching": self.tempmail.watch.count() }))
            }
            "tempmail_set_provider_api_key" => {
                let provider_id = args
                    .get("provider_id")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("Missing provider_id.".into()))?
                    .to_string();
                let api_key = args
                    .get("api_key")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("Missing api_key.".into()))?
                    .to_string();
                Ok(self.tempmail.set_provider_api_key(&provider_id, &api_key)?)
            }
            "tempmail_refresh_blocklist" => {
                let force = args.get("force").and_then(|v| v.as_bool()).unwrap_or(false);
                Ok(self.tempmail.refresh_blocklist_radar(force).await?)
            }
            "tempmail_create_mailbox" => {
                let req: CreateMailboxRequest = serde_json::from_value(args)?;
                Ok(serde_json::to_value(
                    self.tempmail.create_mailbox(req).await?,
                )?)
            }
            "tempmail_switch_mailbox" => {
                let mailbox_id = args
                    .get("mailbox_id")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("Missing mailbox_id.".into()))?;
                let (mailbox, messages) = self.tempmail.switch_mailbox(mailbox_id).await?;
                Ok(json!({ "mailbox": mailbox, "messages": messages }))
            }
            "tempmail_sync_mailbox" => {
                let mailbox_id = args
                    .get("mailbox_id")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("Missing mailbox_id.".into()))?;
                Ok(serde_json::to_value(
                    self.tempmail.sync_mailbox(mailbox_id).await?,
                )?)
            }
            "tempmail_keepalive_mailbox" => {
                let mailbox_id = args
                    .get("mailbox_id")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("Missing mailbox_id.".into()))?;
                Ok(self.tempmail.keepalive_mailbox(mailbox_id).await?)
            }
            "tempmail_get_message" => {
                let message_id = args
                    .get("message_id")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("Missing message_id.".into()))?;
                Ok(serde_json::to_value(
                    self.tempmail.get_message_detail(message_id).await?,
                )?)
            }
            "tempmail_delete_message" => {
                let message_id = args
                    .get("message_id")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| NexusError::Validation("Missing message_id.".into()))?;
                Ok(self.tempmail.delete_message(message_id).await?)
            }
            "tempmail_delete_mailbox" => {
                let req: DeleteMailboxRequest = serde_json::from_value(args)?;
                Ok(serde_json::to_value(
                    self.tempmail.delete_mailbox(req).await?,
                )?)
            }
            "tempmail_download_attachment" => {
                let req: DownloadAttachmentRequest = serde_json::from_value(args)?;
                Ok(serde_json::to_value(
                    self.tempmail.download_attachment(req).await?,
                )?)
            }

            other => Err(NexusError::Validation(format!(
                "Unknown NEXUS RPC command: {}",
                other
            ))),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// On a Linux without a list of certificates the engine must start all the same.
    #[test]
    fn a_computer_without_certificates_still_gets_its_clients() {
        let _ = http();
        let client = client_that_trusts(false)
            .user_agent("NEXUS")
            .connect_timeout(std::time::Duration::from_secs(1))
            .build();
        assert!(client.is_ok(), "{:?}", client.err());
    }

    #[test]
    fn the_staging_prefix_never_reaches_a_name() {
        let g = |p: &str| given_name(Path::new(p));
        assert_eq!(
            g("/d/Staging/187f3cab01020304_0001_Foto al mare.png"),
            "Foto al mare.png"
        );
        assert_eq!(g("/d/Staging/a1b2c3d4_a_b.txt"), "a_b.txt");
        assert_eq!(g("/d/Staging/note_di_classe.txt"), "note_di_classe.txt");
        // Somebody's own file may look the same: it keeps its name.
        assert_eq!(g("/home/x/deadbeef_note.txt"), "deadbeef_note.txt");
    }
    use tempfile::tempdir;

    #[test]
    fn only_harmless_files_can_be_opened() {
        for ok in ["a.mp4", "b.PDF", "c.zip", "d e.m4a"] {
            assert!(opens_without_running_code(Path::new(ok)), "{ok}");
        }
        for no in [
            "a.exe",
            "b.bat",
            "c.ps1",
            "d.lnk",
            "e.html",
            "f.js",
            "g",
            "h.mp4.exe",
            "i.msi",
        ] {
            assert!(!opens_without_running_code(Path::new(no)), "{no}");
        }
    }

    #[tokio::test]
    async fn test_rpc_file_sandboxing_and_global_search_ai_deeplink() {
        let dir = tempdir().unwrap();
        let data_dir = dir.path().join("nexus-data");
        let outside_file = dir.path().join("outside_secret.txt");
        std::fs::write(&outside_file, "TOP_SECRET_HOST_FILE").unwrap();

        let engine = NexusEngine::init_at(&data_dir, true).unwrap();

        // 1. Arbitrary external file read via file_preview_text MUST be blocked
        let res_outside = engine
            .dispatch(
                "file_preview_text",
                json!({ "path": outside_file.to_string_lossy() }),
            )
            .await;
        assert!(
            res_outside.is_err(),
            "External file preview must be rejected"
        );

        // 2. Internal nexus.db read via file_preview_text MUST be blocked
        let db_path = data_dir.join("nexus.db");
        let res_db = engine
            .dispatch(
                "file_preview_text",
                json!({ "path": db_path.to_string_lossy() }),
            )
            .await;
        assert!(res_db.is_err(), "nexus.db preview must be rejected");

        // 3. External file via ai_prepare_attachment MUST be blocked
        let res_att = engine
            .dispatch(
                "ai_prepare_attachment",
                json!({
                    "staged_path": outside_file.to_string_lossy(),
                    "filename": "outside_secret.txt"
                }),
            )
            .await;
        assert!(
            res_att.is_err(),
            "External attachment path must be rejected"
        );

        // 4. Legitimate file inside Staging/ previews cleanly (even with binary bytes > 64KB)
        let valid_staged = data_dir.join("Staging").join("preview_ok.txt");
        std::fs::write(&valid_staged, "Hello NEXUS Sandbox\nLine 2").unwrap();
        let ok_prev = engine
            .dispatch(
                "file_preview_text",
                json!({ "path": valid_staged.to_string_lossy() }),
            )
            .await
            .unwrap();
        assert!(
            ok_prev["content"]
                .as_str()
                .unwrap()
                .contains("Hello NEXUS Sandbox")
        );

        // 5. Global search emits kind == "ai_conversation" AND target_id for AI deep-linking
        let created = engine
            .dispatch(
                "ai_create_conversation",
                json!({ "title": "Quantum Kernel Notes", "model": "qwen3.5:9b" }),
            )
            .await
            .unwrap();
        let conv_id = created["id"].as_str().unwrap().to_string();
        let hits = engine.global_search("Quantum Kernel").unwrap();
        let ai_hit = hits
            .iter()
            .find(|h| h.module == "ai")
            .expect("AI conversation search hit");
        assert_eq!(ai_hit.kind, "ai_conversation");
        assert_eq!(ai_hit.target_id.as_deref(), Some(conv_id.as_str()));

        // 6. Invalid settings_save must fail validation BEFORE creating directories or mutating runtime state
        let unwanted_dir = dir.path().join("should_never_be_created");
        let mut bad_settings = engine.settings.get().unwrap();
        bad_settings.theme_id = "invalid_unregistered_theme".to_string();
        bad_settings.download_dir = unwanted_dir.to_string_lossy().into_owned();
        let bad_save = engine
            .dispatch(
                "settings_save",
                serde_json::to_value(&bad_settings).unwrap(),
            )
            .await;
        assert!(bad_save.is_err());
        assert!(
            !unwanted_dir.exists(),
            "Rejected settings_save must not create directories before validation"
        );
    }
}

/// The operating system's random numbers, for keys, salts, nonces and passwords.
pub(crate) fn os_rng() -> rand::rand_core::UnwrapErr<rand::rngs::SysRng> {
    rand::rand_core::UnwrapErr(rand::rngs::SysRng)
}

/// Every HTTP client of NEXUS starts here: TLS is rustls with ring, set up once.
pub fn http() -> reqwest::ClientBuilder {
    static TLS: std::sync::Once = std::sync::Once::new();
    TLS.call_once(|| {
        // ring, not aws-lc-rs: it cross-compiles to Windows with plain mingw. rustls marks it
        // deprecated only because it lacks post-quantum key exchange; TLS 1.3 is still used.
        #[allow(deprecated)]
        let _ = rustls::crypto::ring::default_provider().install_default();
    });
    // A Linux without its list of certificates (a bare container, a file nobody may read) cannot
    // make a client at all, and NEXUS did not start. With an empty list it starts and works: only
    // the secure addresses say that they cannot be trusted.
    static TRUSTS: std::sync::LazyLock<bool> =
        std::sync::LazyLock::new(|| reqwest::Client::builder().build().is_ok());
    client_that_trusts(*TRUSTS)
}

fn client_that_trusts(the_system: bool) -> reqwest::ClientBuilder {
    if the_system {
        reqwest::Client::builder()
    } else {
        reqwest::Client::builder().tls_certs_only([])
    }
}

/// A client with the default settings.
pub fn http_client() -> reqwest::Client {
    http().build().expect("HTTP client")
}
