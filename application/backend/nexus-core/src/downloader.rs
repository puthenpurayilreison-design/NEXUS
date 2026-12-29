//! Download Manager: the queue, pause and resume, speed limit, schedule and the SHA-256
//! of each file. A file over several connections is in `many.rs`. What breaks because of the
//! line waits and goes on by itself; only what cannot come right is told as a failure.

use crate::db::Database;
use crate::error::{NexusError, NexusResult};
use crate::logging::StructuredLogger;
use crate::many;
use crate::settings::SettingsManager;
use chrono::{DateTime, Utc};
use futures_util::StreamExt;
use reqwest::header::{ACCEPT_RANGES, CONTENT_DISPOSITION, CONTENT_LENGTH, RANGE};
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::io::AsyncWriteExt;
use tokio::sync::watch;
use url::Url;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DownloadItem {
    pub id: String,
    pub url: String,
    pub filename: String,
    pub destination_dir: String,
    pub final_path: String,
    pub category: String,
    pub total_bytes: Option<u64>,
    pub downloaded_bytes: u64,
    pub status: String, // queued | scheduled | downloading | paused | completed | failed | cancelled
    pub speed_bps: u64,
    pub eta_secs: Option<u64>,
    pub resumable: bool,
    pub sha256: Option<String>,
    pub error_msg: Option<String>,
    pub scheduled_at: Option<String>,
    pub created_at: String,
    pub completed_at: Option<String>,
    /// `scheduled` because the line broke: it goes on by itself at `scheduled_at`, or as soon as the line is back.
    #[serde(default)]
    pub waiting: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SpeedSample {
    pub timestamp_ms: i64,
    pub speed_bps: u64,
    pub active_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DownloadOverview {
    pub items: Vec<DownloadItem>,
    pub aggregate_speed_bps: u64,
    pub active_count: usize,
    pub queued_count: usize,
    pub completed_count: usize,
    pub speed_history: Vec<SpeedSample>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct EnqueueDownloadRequest {
    pub url: String,
    pub filename: Option<String>,
    pub category: Option<String>,
    pub destination_dir: Option<String>,
    pub scheduled_at: Option<String>,
    /// A folder of its own inside the usual one, for the files of one page.
    #[serde(default)]
    pub folder: Option<String>,
    /// The page the link was on: some sites want to know, as they do from a browser.
    #[serde(default)]
    pub referer: Option<String>,
    /// The tool this file is only a step for.
    #[serde(default)]
    pub owner: Option<String>,
}

/// `1.4 GB` instead of `1503238553 bytes` in messages meant for people.
pub(crate) fn human_bytes(n: u64) -> String {
    const UNITS: [&str; 5] = ["B", "KB", "MB", "GB", "TB"];
    let (mut v, mut u) = (n as f64, 0);
    while v >= 1024.0 && u < UNITS.len() - 1 {
        v /= 1024.0;
        u += 1;
    }
    if u == 0 || v >= 100.0 {
        format!("{:.0} {}", v, UNITS[u])
    } else {
        format!("{:.1} {}", v, UNITS[u])
    }
}

/// A slow transfer is fine; one that stopped is not.
const STALL_TIMEOUT: Duration = Duration::from_secs(60);
const ANSWER_TIMEOUT: Duration = Duration::from_secs(60);
const NO_LINE: &str = "There is no internet right now.";
/// Seconds until it is tried again, when the line is there but this server does not answer: two hours in all.
const WAITS: [i64; 14] = [3, 8, 20, 45, 90, 180, 300, 600, 600, 900, 900, 1200, 1200, 1800];

/// Does this go away by itself? The line and a busy server do. A page instead of the file, a link that is gone or a full disk do not.
fn may_pass(e: &NexusError) -> bool {
    let NexusError::Network(m) = e else { return false };
    if let Some(code) = m.split("HTTP ").nth(1).and_then(|c| c.get(..3)?.parse::<u16>().ok()) {
        return code >= 500 || matches!(code, 408 | 425 | 429);
    }
    !["web page instead", "certificate", "private or loopback", "too many redirects", "has changed", "builder"].iter().any(|w| m.contains(w))
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum ControlSignal {
    Run,
    Pause,
    Cancel,
}

#[derive(Clone)]
pub struct DownloadManager {
    db: Database,
    settings: Arc<SettingsManager>,
    logger: StructuredLogger,
    client: reqwest::Client,
    controls: Arc<Mutex<HashMap<String, watch::Sender<ControlSignal>>>>,
    active_count: Arc<AtomicUsize>,
    global_speed_bps: Arc<AtomicU64>,
    speed_history: Arc<Mutex<VecDeque<SpeedSample>>>,
    scheduler_running: Arc<AtomicBool>,
    /// The line was there at the last look.
    line_there: Arc<AtomicBool>,
    /// In tests: 1 there is a line, 2 there is none.
    #[cfg(test)]
    pretend: Arc<AtomicUsize>,
}

/// r17 Phase-8/26 SSRF guard (threat regression): a remote server must never
/// silently redirect the downloader into private, loopback, link-local or
/// otherwise non-routable address space. The user may still explicitly
/// download from their own LAN — only redirect hops are guarded, reusing the
/// same host standard as untrusted email content (`tempmail::security`).
fn redirect_target_allowed(url: &reqwest::Url) -> bool {
    !crate::tempmail::security::is_private_or_loopback_host(url.host_str().unwrap_or(""))
}

/// The server says that it is a page, and not one to save as a file.
fn is_page(resp: &reqwest::Response) -> bool {
    let of = |h| {
        resp.headers()
            .get(h)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
    };
    of(reqwest::header::CONTENT_TYPE)
        .to_ascii_lowercase()
        .starts_with("text/html")
        && !of(CONTENT_DISPOSITION)
            .to_ascii_lowercase()
            .starts_with("attachment")
}

fn ssrf_guarded_redirects(attempt: reqwest::redirect::Attempt) -> reqwest::redirect::Action {
    if attempt.previous().len() >= 10 {
        attempt.error("too many redirects")
    } else if redirect_target_allowed(attempt.url()) {
        attempt.follow()
    } else {
        attempt.error("refusing to follow redirect into a private or loopback address")
    }
}

impl DownloadManager {
    pub fn new(db: Database, settings: Arc<SettingsManager>, logger: StructuredLogger) -> Self {
        let client = crate::http()
            .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
            .connect_timeout(Duration::from_secs(15))
            .redirect(reqwest::redirect::Policy::custom(ssrf_guarded_redirects))
            .build()
            .expect("reqwest client");

        let mgr = Self {
            db,
            settings,
            logger,
            client,
            controls: Arc::new(Mutex::new(HashMap::new())),
            active_count: Arc::new(AtomicUsize::new(0)),
            global_speed_bps: Arc::new(AtomicU64::new(0)),
            speed_history: Arc::new(Mutex::new(VecDeque::with_capacity(60))),
            scheduler_running: Arc::new(AtomicBool::new(false)),
            line_there: Arc::new(AtomicBool::new(true)),
            #[cfg(test)]
            pretend: Arc::new(AtomicUsize::new(1)),
        };

        // What was under way when NEXUS closed goes on from where it was.
        let _ = mgr.recover_interrupted();
        mgr.start_background_scheduler();
        mgr
    }

    pub fn active_count(&self) -> usize {
        self.active_count.load(Ordering::SeqCst)
    }

    /// When the next one begins that somebody planned for later.
    pub fn next_planned(&self) -> Option<DateTime<Utc>> {
        let all: Vec<String> = self
            .db
            .with_conn(|c| {
                let mut s = c.prepare("SELECT scheduled_at FROM downloads WHERE status = 'scheduled' AND scheduled_at IS NOT NULL")?;
                let rows = s.query_map([], |r| r.get(0))?.flatten().collect();
                Ok(rows)
            })
            .unwrap_or_default();
        all.iter().filter_map(|s| DateTime::parse_from_rfc3339(s).ok()).map(|d| d.with_timezone(&Utc)).min()
    }

    pub fn is_paused(&self, id: &str) -> bool {
        self.get_item(id).ok().flatten().is_some_and(|d| d.status == "paused")
    }

    fn recover_interrupted(&self) -> NexusResult<()> {
        self.db.with_conn(|conn| {
            conn.execute(
                // A step of another tool waits: nobody is there any more to take its file.
                "UPDATE downloads SET status = CASE WHEN owner IS NULL THEN 'queued' ELSE 'paused' END, speed_bps = 0, eta_secs = NULL, tries = 0 WHERE status = 'downloading'",
                [],
            )?;
            Ok(())
        })
    }

    pub fn start_background_scheduler(&self) {
        if self
            .scheduler_running
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_err()
        {
            return;
        }
        let mgr = self.clone();
        // Spawn only if inside a Tokio runtime
        match tokio::runtime::Handle::try_current() {
            Ok(handle) => {
                handle.spawn(async move {
                    let mut interval = tokio::time::interval(Duration::from_millis(800));
                    loop {
                        interval.tick().await;
                        mgr.tick_scheduler().await;
                    }
                });
            }
            _ => {
                self.scheduler_running.store(false, Ordering::SeqCst);
            }
        }
    }

    async fn tick_scheduler(&self) {
        // The line is back: what waited for it goes on now, not at its next turn.
        let off = self.no_line();
        if off {
            self.line_there.store(false, Ordering::SeqCst);
            // It broke before the system noticed: from now on they wait for the line, and say so.
            let _ = self.db.with_conn(|c| Ok(c.execute("UPDATE downloads SET error_msg = ?1 WHERE status = 'scheduled' AND tries > 0 AND error_msg IS NOT ?1", [NO_LINE])?));
        } else if !self.line_there.swap(true, Ordering::SeqCst) {
            let _ = self.db.with_conn(|c| Ok(c.execute("UPDATE downloads SET scheduled_at = ?1 WHERE status = 'scheduled' AND tries > 0", [Utc::now().to_rfc3339()])?));
        }

        // 1. Promote scheduled downloads whose scheduled_at <= now to 'queued'
        let now = Utc::now();
        let scheduled_ids: Vec<(String, String, bool)> = self
            .db
            .with_conn(|conn| {
                let mut stmt = conn.prepare(
                    "SELECT id, scheduled_at, tries > 0 FROM downloads WHERE status = 'scheduled' AND scheduled_at IS NOT NULL",
                )?;
                let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?;
                let mut v = Vec::new();
                for r in rows {
                    v.push(r?);
                }
                Ok(v)
            })
            .unwrap_or_default();

        for (id, sched_str, waits) in scheduled_ids {
            if let Ok(dt) = DateTime::parse_from_rfc3339(&sched_str) {
                // Without a line it is tried once in a minute all the same: the system can be wrong.
                let patience = chrono::Duration::seconds(if waits && off { 60 } else { 0 });
                if dt.with_timezone(&Utc) + patience <= now {
                    let _ = self.db.with_conn(|conn| {
                        conn.execute(
                            "UPDATE downloads SET status = 'queued' WHERE id = ?1",
                            params![id],
                        )?;
                        Ok(())
                    });
                }
            }
        }

        // 2. Check available concurrency slots and launch queued downloads
        let max_slots = self
            .settings
            .get()
            .map(|s| s.max_simultaneous_downloads)
            .unwrap_or(3);
        let current_active = self.active_count.load(Ordering::SeqCst);

        if current_active < max_slots {
            let slots = max_slots - current_active;
            let next_ids: Vec<String> = self
                .db
                .with_conn(|conn| {
                    let mut stmt = conn.prepare(
                        "SELECT id FROM downloads WHERE status = 'queued' ORDER BY created_at ASC LIMIT ?1",
                    )?;
                    let rows = stmt.query_map(params![slots as i64], |r| r.get(0))?;
                    let mut out = Vec::new();
                    for r in rows {
                        out.push(r?);
                    }
                    Ok(out)
                })
                .unwrap_or_default();

            for id in next_ids {
                self.spawn_worker(id);
            }
        }

        // 3. Record aggregate speed sample
        let total_speed: u64 = self
            .db
            .with_conn(|conn| {
                let s: i64 = conn.query_row(
                    "SELECT COALESCE(SUM(speed_bps), 0) FROM downloads WHERE status = 'downloading'",
                    [],
                    |r| r.get(0),
                )?;
                Ok(s.max(0) as u64)
            })
            .unwrap_or(0);

        self.global_speed_bps.store(total_speed, Ordering::SeqCst);
        let sample = SpeedSample {
            timestamp_ms: Utc::now().timestamp_millis(),
            speed_bps: total_speed,
            active_count: self.active_count.load(Ordering::SeqCst),
        };
        if let Ok(mut hist) = self.speed_history.lock() {
            if hist.len() >= 60 {
                hist.pop_front();
            }
            hist.push_back(sample);
        }
    }

    pub fn classify_category(filename: &str) -> String {
        let ext = Path::new(filename)
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_lowercase();
        match ext.as_str() {
            "mp4" | "mkv" | "mov" | "avi" | "webm" | "m4v" | "wmv" | "flv" | "mpg" | "mpeg" | "ts" | "m2ts" | "3gp" | "ogv" => "Video",
            "mp3" | "wav" | "flac" | "aac" | "ogg" | "m4a" | "opus" | "wma" | "aiff" | "aif" | "mid" | "midi" => "Audio",
            "jpg" | "jpeg" | "png" | "webp" | "avif" | "bmp" | "tif" | "tiff" | "svg" | "gif" | "heic" | "heif" | "jxl" | "ico" | "psd" => "Images",
            "pdf" | "txt" | "csv" | "docx" | "doc" | "xlsx" | "xls" | "pptx" | "ppt" | "ppsx" | "md" | "rtf" | "odt" | "ods" | "odp" | "epub" | "mobi" | "azw3" | "ics" | "srt" | "vtt" => "Documents",
            "zip" | "7z" | "tar" | "gz" | "tgz" | "xz" | "bz2" | "zst" | "rar" | "cab" | "iso" | "img" => "Archives",
            "exe" | "msi" | "msix" | "dmg" | "pkg" | "deb" | "rpm" | "appimage" | "apk" | "jar" => "Software",
            _ => "Other",
        }
        .to_string()
    }

    fn sanitize_filename(raw: &str) -> String {
        // Room is left for " (2)" and ".part".
        crate::names::safe(raw, 180)
            .unwrap_or_else(|| format!("download_{}.bin", &Uuid::new_v4().to_string()[..8]))
    }

    /// Without an extension, or with one of a page, a web page is a good answer.
    fn may_be_a_page(name: &str) -> bool {
        match name.rsplit_once('.') {
            Some((_, ext)) => {
                ext.is_empty()
                    || ext.len() > 5
                    || !ext.chars().all(|c| c.is_ascii_alphanumeric())
                    || matches!(
                        ext.to_ascii_lowercase().as_str(),
                        "html"
                            | "htm"
                            | "xhtml"
                            | "mhtml"
                            | "php"
                            | "asp"
                            | "aspx"
                            | "jsp"
                            | "bin"
                            | "txt"
                            | "md"
                            | "xml"
                    )
            }
            None => true,
        }
    }

    fn infer_filename_from_url(parsed: &Url) -> String {
        parsed
            .path_segments()
            .and_then(|mut segs| segs.next_back())
            .filter(|s| !s.is_empty())
            // `My%20File.zip` is the address, `My File.zip` is the name.
            .map(crate::media_jobs::percent_decode)
            .map(|s| Self::sanitize_filename(&s))
            .unwrap_or_else(|| format!("download_{}.bin", &Uuid::new_v4().to_string()[..8]))
    }

    /// File name announced by the server: `filename*=UTF-8''...` first, because
    /// it is the one that carries accents, then the plain `filename=`.
    fn filename_from_header(cd: &str) -> Option<String> {
        let mut plain = None;
        for part in cd.split(';') {
            let Some((k, v)) = part.split_once('=') else {
                continue;
            };
            let v = v.trim().trim_matches('"');
            match k.trim().to_ascii_lowercase().as_str() {
                "filename*" => {
                    let encoded = v.rsplit("''").next().unwrap_or(v);
                    let name = crate::media_jobs::percent_decode(encoded);
                    if !name.trim().is_empty() {
                        return Some(name);
                    }
                }
                "filename" if !v.is_empty() => plain = Some(v.to_string()),
                _ => {}
            }
        }
        plain
    }

    /// First free name in `dir`. A name is taken by a file, by a partial file,
    /// or by another download that has not written anything yet: two queued
    /// downloads called `video.mp4` used to share one partial file and damage
    /// each other.
    fn free_path(&self, dir: &Path, filename: &str, own_id: Option<&str>) -> PathBuf {
        let taken = |p: &Path| {
            let text = p.to_string_lossy().into_owned();
            p.exists()
                || Path::new(&format!("{text}.part")).exists()
                || self
                    .db
                    .with_conn(|c| {
                        Ok(c.query_row(
                            "SELECT COUNT(*) FROM downloads WHERE final_path = ?1 AND id != ?2 \
                             AND status IN ('queued', 'scheduled', 'downloading', 'paused')",
                            params![text, own_id.unwrap_or("")],
                            |r| r.get::<_, i64>(0),
                        )?)
                    })
                    .unwrap_or(0)
                    > 0
        };
        let first = dir.join(filename);
        if !taken(&first) {
            return first;
        }
        let as_path = Path::new(filename);
        let stem = as_path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("file");
        let ext = as_path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| format!(".{e}"))
            .unwrap_or_default();
        (2..10_000)
            .map(|n| dir.join(format!("{stem} ({n}){ext}")))
            .find(|p| !taken(p))
            .unwrap_or_else(|| dir.join(format!("{stem} {}{ext}", Uuid::new_v4())))
    }

    pub fn enqueue(&self, req: EnqueueDownloadRequest) -> NexusResult<DownloadItem> {
        self.start_background_scheduler();
        let parsed = Url::parse(req.url.trim()).map_err(|_| {
            NexusError::Validation("Please enter a valid HTTP or HTTPS URL.".into())
        })?;
        if parsed.scheme() != "http" && parsed.scheme() != "https" {
            return Err(NexusError::Validation(
                "Only http:// and https:// download URLs are supported.".into(),
            ));
        }

        let filename = req
            .filename
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .map(Self::sanitize_filename)
            .unwrap_or_else(|| Self::infer_filename_from_url(&parsed));

        let category = req
            .category
            .filter(|c| !c.trim().is_empty())
            .unwrap_or_else(|| Self::classify_category(&filename));

        let app_settings = self.settings.get()?;
        let explicit_dest = req
            .destination_dir
            .as_ref()
            .map(|d| !d.trim().is_empty())
            .unwrap_or(false)
            || req.folder.is_some();
        let mut dest_dir = req
            .destination_dir
            .filter(|d| !d.trim().is_empty())
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from(&app_settings.download_dir));
        if let Some(own) = req.folder.as_deref().and_then(|f| crate::names::safe(f, 80)) {
            dest_dir = dest_dir.join(own);
        }

        // r34: an explicit destination_dir (e.g. the NEXUS media folder passed
        // by Media Downloader) is an authoritative instruction — never append
        // the category subfolder on top of it, or "View in Folder" would land
        // in <media-dir>/Images instead of <media-dir> itself.
        if app_settings.auto_organize_folders && !explicit_dest {
            let already_suffixed = dest_dir
                .file_name()
                .and_then(|s| s.to_str())
                .map(|s| s.eq_ignore_ascii_case(&category))
                .unwrap_or(false);
            if !already_suffixed {
                dest_dir = dest_dir.join(&category);
            }
        }
        std::fs::create_dir_all(&dest_dir)?;

        let final_path = self.free_path(&dest_dir, &filename, None);
        let actual_filename = final_path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or(&filename)
            .to_string();

        let status = if let Some(ref sched) = req.scheduled_at {
            let dt = DateTime::parse_from_rfc3339(sched).map_err(|_| {
                NexusError::Validation("Scheduled time must be valid ISO-8601 / RFC3339.".into())
            })?;
            if dt.with_timezone(&Utc) > Utc::now() {
                "scheduled"
            } else {
                "queued"
            }
        } else {
            "queued"
        };

        let item = DownloadItem {
            id: Uuid::new_v4().to_string(),
            url: parsed.to_string(),
            filename: actual_filename,
            destination_dir: dest_dir.to_string_lossy().into_owned(),
            final_path: final_path.to_string_lossy().into_owned(),
            category,
            total_bytes: None,
            downloaded_bytes: 0,
            status: status.to_string(),
            speed_bps: 0,
            eta_secs: None,
            resumable: false,
            sha256: None,
            error_msg: None,
            scheduled_at: req.scheduled_at,
            created_at: Utc::now().to_rfc3339(),
            completed_at: None,
            waiting: false,
        };
        let referer = req.referer.filter(|r| r.starts_with("http"));

        self.db.with_conn(|conn| {
            conn.execute(
                r#"
                INSERT INTO downloads (
                    id, url, filename, destination_dir, final_path, category,
                    total_bytes, downloaded_bytes, status, speed_bps, eta_secs,
                    resumable, sha256, error_msg, scheduled_at, created_at, completed_at, referer, owner
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, NULL, 0, ?7, 0, NULL, 0, NULL, NULL, ?8, ?9, NULL, ?10, ?11)
                "#,
                params![
                    item.id,
                    item.url,
                    item.filename,
                    item.destination_dir,
                    item.final_path,
                    item.category,
                    item.status,
                    item.scheduled_at,
                    item.created_at,
                    referer,
                    req.owner,
                ],
            )?;
            Ok(())
        })?;

        if item.status == "queued" {
            let max_slots = app_settings.max_simultaneous_downloads;
            if self.active_count.load(Ordering::SeqCst) < max_slots {
                self.spawn_worker(item.id.clone());
            }
        }

        Ok(item)
    }

    fn spawn_worker(&self, id: String) {
        if let Ok(mut controls) = self.controls.lock() {
            if controls.contains_key(&id) {
                return;
            }
            let (tx, rx) = watch::channel(ControlSignal::Run);
            controls.insert(id.clone(), tx);
            self.active_count.fetch_add(1, Ordering::SeqCst);

            let _ = self.db.with_conn(|conn| {
                conn.execute(
                    "UPDATE downloads SET status = 'downloading', error_msg = NULL WHERE id = ?1",
                    params![id],
                )?;
                Ok(())
            });

            let mgr = self.clone();
            tokio::spawn(async move {
                // Also after a mistake of ours the place in the queue is given back.
                let res = crate::error::guarded(mgr.run_download_task(&id, rx)).await;
                if let Ok(mut c) = mgr.controls.lock() {
                    c.remove(&id);
                }
                mgr.active_count.fetch_sub(1, Ordering::SeqCst);

                if let Err(err) = res {
                    match err {
                        NexusError::Cancelled => {}
                        other if mgr.goes_on_later(&id, &other) => {
                            mgr.logger.info("downloader", &format!("Download {id} waits: {other}"));
                        }
                        other => {
                            mgr.logger
                                .error("downloader", &format!("Download {} failed: {}", id, other));
                            let tell = || {
                                mgr.db.with_conn(|conn| {
                                    conn.execute(
                                        "UPDATE downloads SET status = 'failed', speed_bps = 0, eta_secs = NULL, error_msg = ?1 WHERE id = ?2 AND status NOT IN ('paused', 'cancelled')",
                                        params![other.said(), id],
                                    )?;
                                    Ok(())
                                })
                            };
                            // On a full disk not even this can be written: the half file makes
                            // room, or the row would say "downloading" for ever.
                            if tell().is_err() {
                                if let Ok(path) = mgr.db.with_conn(|conn| {
                                    Ok(conn.query_row(
                                        "SELECT final_path FROM downloads WHERE id = ?1",
                                        params![id],
                                        |r| r.get::<_, String>(0),
                                    )?)
                                }) {
                                    let part = PathBuf::from(format!("{path}.part"));
                                    let _ = std::fs::remove_file(many::map_path(&part));
                                    let _ = std::fs::remove_file(&part);
                                }
                                let _ = tell();
                            }
                        }
                    }
                }
            });
        }
    }

    /// The system says that nothing leads out of this computer.
    fn no_line(&self) -> bool {
        #[cfg(test)]
        return self.pretend.load(Ordering::SeqCst) == 2;
        #[cfg(not(test))]
        return crate::online::state().line == crate::online::Line::No;
    }

    /// How much of it is on the disk.
    fn arrived(final_path: &str) -> Option<u64> {
        let part = PathBuf::from(format!("{final_path}.part"));
        // Over several connections the file has its full length from the start.
        if many::map_path(&part).exists() {
            return many::Map::read(&part).map(|m| m.done());
        }
        std::fs::metadata(part).ok().map(|m| m.len())
    }

    /// The line broke, or the server is busy: it waits a little and goes on by itself. False when somebody has to know.
    fn goes_on_later(&self, id: &str, why: &NexusError) -> bool {
        let Ok(Some(item)) = self.get_item(id) else { return false };
        let Ok((tries, before)) = self.db.with_conn(|c| Ok(c.query_row("SELECT tries, last_bytes FROM downloads WHERE id = ?1", [id], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?)))?)) else { return false };
        let set = |wait: i64, said: Option<String>, tries: i64, here: u64| {
            let at = (Utc::now() + chrono::Duration::seconds(wait)).to_rfc3339();
            self.db
                .with_conn(|c| Ok(c.execute("UPDATE downloads SET status = 'scheduled', scheduled_at = ?1, error_msg = ?2, tries = ?3, last_bytes = ?4, downloaded_bytes = ?4, speed_bps = 0, eta_secs = NULL WHERE id = ?5 AND status = 'downloading'", params![at, said, tries, here as i64, id])?))
                .is_ok_and(|n| n > 0)
        };
        let part = PathBuf::from(format!("{}.part", item.final_path));
        // Another file lies there now: what is here belongs to the old one. From the beginning, but not for ever.
        if matches!(why, NexusError::Network(m) if m.contains("has changed")) && tries < 3 {
            let _ = std::fs::remove_file(many::map_path(&part));
            let _ = std::fs::remove_file(&part);
            return set(0, Some("The file on the server has changed. It starts again.".into()), tries + 1, 0);
        }
        if !may_pass(why) {
            return false;
        }
        let here = Self::arrived(&item.final_path).unwrap_or(0);
        // It got further since the last time: then the count begins anew.
        let tries = if here as i64 > before + 256 * 1024 { 0 } else { tries };
        if self.no_line() {
            self.line_there.store(false, Ordering::SeqCst);
            return set(5, Some(NO_LINE.into()), tries.max(1), here);
        }
        match WAITS.get(tries as usize) {
            Some(wait) => {
                let mut said = why.said().replace(" Resume continues from here.", "");
                if !said.ends_with(['.', '!', '?']) {
                    said.push('.');
                }
                set(*wait, Some(said), tries + 1, here)
            }
            None => false,
        }
    }

    /// Goes before all others that wait for their turn.
    pub fn first(&self, id: &str) -> NexusResult<DownloadItem> {
        self.db.with_conn(|c| {
            let first: Option<String> = c.query_row("SELECT MIN(created_at) FROM downloads WHERE status = 'queued'", [], |r| r.get(0))?;
            if let Some(t) = first.and_then(|t| DateTime::parse_from_rfc3339(&t).ok()) {
                c.execute("UPDATE downloads SET created_at = ?1 WHERE id = ?2 AND status = 'queued'", params![(t.with_timezone(&Utc) - chrono::Duration::milliseconds(1)).to_rfc3339(), id])?;
            }
            Ok(())
        })?;
        self.get_item(id)?.ok_or_else(|| NexusError::NotFound("This download is no longer in the list.".into()))
    }

    async fn run_download_task(
        &self,
        id: &str,
        mut rx: watch::Receiver<ControlSignal>,
    ) -> NexusResult<()> {
        let item = self
            .get_item(id)?
            .ok_or_else(|| NexusError::NotFound("This download is no longer in the list.".into()))?;

        // As a browser does it: the whole address on the same site, elsewhere only the name of the site.
        let referer = self.db.with_conn(|c| Ok(c.query_row("SELECT referer FROM downloads WHERE id = ?1", [id], |r| r.get::<_, Option<String>>(0))?))?.and_then(|r| {
            let (from, to) = (Url::parse(&r).ok()?, Url::parse(&item.url).ok()?);
            Some(if from.origin() == to.origin() { from.to_string() } else { format!("{}/", from.origin().ascii_serialization()) })
        });

        let mut final_path = PathBuf::from(&item.final_path);
        if let Some(p) = final_path.parent() {
            tokio::fs::create_dir_all(p).await?;
        }
        let mut part_path = PathBuf::from(format!("{}.part", item.final_path));

        let mut existing_offset = match tokio::fs::metadata(&part_path).await {
            Ok(m) => m.len(),
            Err(_) => 0,
        };

        // It was begun over several connections: go on the same way.
        if existing_offset > 0 {
            if let Some(map) = many::Map::read(&part_path) {
                return self
                    .run_many(id, &item.url, map, None, &part_path, &final_path, rx)
                    .await;
            }
            // A partial file that is already as long as the whole one, without its
            // notes: nobody can say what is missing.
            if item.total_bytes.is_some_and(|t| t <= existing_offset)
                && many::map_path(&part_path).exists()
            {
                let _ = tokio::fs::remove_file(&part_path).await;
                existing_offset = 0;
            }
        }
        let _ = tokio::fs::remove_file(many::map_path(&part_path)).await;

        let mut attempt = 0;
        let (resp, status_code) = loop {
            attempt += 1;
            let mut req_builder = self.client.get(&item.url);
            if let Some(r) = &referer {
                req_builder = req_builder.header(reqwest::header::REFERER, r);
            }
            if existing_offset > 0 {
                req_builder = req_builder.header(RANGE, format!("bytes={}-", existing_offset));
            }
            // Pause and Cancel also work while the server has not answered yet.
            let resp = tokio::select! {
                _ = rx.changed() => {
                    if *rx.borrow() == ControlSignal::Cancel {
                        let _ = tokio::fs::remove_file(&part_path).await;
                    }
                    return Err(NexusError::Cancelled);
                }
                r = tokio::time::timeout(ANSWER_TIMEOUT, req_builder.send()) => match r {
                    Ok(r) => r?,
                    Err(_) => return Err(NexusError::Network(format!(
                        "The server did not answer within {} seconds.",
                        ANSWER_TIMEOUT.as_secs()
                    ))),
                }
            };
            let code = resp.status();
            if code == reqwest::StatusCode::RANGE_NOT_SATISFIABLE
                && existing_offset > 0
                && attempt == 1
            {
                // The partial file does not match the remote one any more (or is
                // already complete): start over instead of failing for ever.
                let _ = tokio::fs::remove_file(&part_path).await;
                existing_offset = 0;
                continue;
            }
            // The file on the server is not the one that was begun (another length), or the
            // answer starts somewhere else: joined, the two halves would make a broken file.
            if code == reqwest::StatusCode::PARTIAL_CONTENT
                && existing_offset > 0
                && attempt < 3
                && !continues(&resp, existing_offset, item.total_bytes)
            {
                let _ = tokio::fs::remove_file(&part_path).await;
                existing_offset = 0;
                continue;
            }
            break (resp, code);
        };
        if !status_code.is_success() {
            return Err(NexusError::Network(format!(
                "Server returned HTTP {}",
                status_code
            )));
        }

        // A page that says "sign in first" is not the archive that was asked for.
        if is_page(&resp) && !Self::may_be_a_page(&item.filename) {
            return Err(NexusError::Network(
                "The site sent a web page instead of the file. Open the link in the browser: it may want you to sign in, or the link has expired.".into(),
            ));
        }

        // Check if server honored our byte range request
        let is_partial = status_code == reqwest::StatusCode::PARTIAL_CONTENT;
        let accepts_ranges = resp
            .headers()
            .get(ACCEPT_RANGES)
            .and_then(|v| v.to_str().ok())
            .map(|v| v.contains("bytes"))
            .unwrap_or(false)
            || is_partial;

        if existing_offset > 0 && !is_partial {
            // Server ignored Range and sent full body from 0; restart .part safely
            existing_offset = 0;
        }

        // The name that the server announces is the real one, as in every browser: the address
        // often ends with "download" or a number. A name written by hand stays. The file on disk
        // takes it too: only the list used to change, and showed a name that was not in the folder.
        let from_address =
            Url::parse(&item.url).is_ok_and(|u| Self::infer_filename_from_url(&u) == item.filename);
        if (item.filename.starts_with("download_") || from_address) && existing_offset == 0 {
            let announced = resp
                .headers()
                .get(CONTENT_DISPOSITION)
                .map(|v| String::from_utf8_lossy(v.as_bytes()).into_owned())
                .and_then(|cd| Self::filename_from_header(&cd))
                .map(|n| Self::sanitize_filename(&n));
            if let Some(name) = announced {
                let dir = final_path.parent().unwrap_or(Path::new(".")).to_path_buf();
                final_path = self.free_path(&dir, &name, Some(id));
                part_path = PathBuf::from(format!("{}.part", final_path.to_string_lossy()));
                let shown = final_path
                    .file_name()
                    .map(|n| n.to_string_lossy().into_owned())
                    .unwrap_or(name);
                self.db.with_conn(|conn| {
                    conn.execute(
                        "UPDATE downloads SET filename = ?1, final_path = ?2 WHERE id = ?3",
                        params![shown, final_path.to_string_lossy(), id],
                    )?;
                    Ok(())
                })?;
            }
        }

        let content_len = resp
            .headers()
            .get(CONTENT_LENGTH)
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.parse::<u64>().ok())
            .or_else(|| resp.content_length());

        let total_bytes = content_len.map(|cl| cl + existing_offset);

        self.db.with_conn(|conn| {
            conn.execute(
                "UPDATE downloads SET total_bytes = ?1, downloaded_bytes = ?2, resumable = ?3 WHERE id = ?4",
                params![
                    total_bytes.map(|v| v as i64),
                    existing_offset as i64,
                    if accepts_ranges { 1 } else { 0 },
                    id
                ],
            )?;
            Ok(())
        })?;

        let folder = final_path.parent().unwrap_or(Path::new(".")).to_path_buf();
        crate::disk::room_for(&folder, content_len.unwrap_or(0))?;

        if let Some(total) =
            total_bytes.filter(|t| existing_offset == 0 && accepts_ranges && *t >= many::WORTH_IT)
        {
            let map = many::Map::new(total, many::version_of(&resp));
            return self
                .run_many(id, &item.url, map, Some(resp), &part_path, &final_path, rx)
                .await;
        }

        let mut file = if existing_offset > 0 {
            tokio::fs::OpenOptions::new()
                .create(true)
                .append(true)
                .open(&part_path)
                .await?
        } else {
            tokio::fs::File::create(&part_path).await?
        };

        let mut downloaded = existing_offset;
        let mut stream = resp.bytes_stream();
        let mut last_db_update = Instant::now();
        let mut window_bytes = 0u64;
        let mut window_start = Instant::now();
        // Reading the settings means asking the database: once a second, not for
        // every few kilobytes that arrive.
        let mut limit_kbps = self.speed_limit();
        let mut limit_read = Instant::now();

        loop {
            tokio::select! {
                _ = rx.changed() => {
                    let sig = *rx.borrow();
                    if sig == ControlSignal::Pause {
                        file.flush().await?;
                        self.db.with_conn(|conn| {
                            conn.execute(
                                "UPDATE downloads SET status = 'paused', downloaded_bytes = ?1, speed_bps = 0, eta_secs = NULL WHERE id = ?2",
                                params![downloaded as i64, id],
                            )?;
                            Ok(())
                        })?;
                        return Err(NexusError::Cancelled);
                    } else if sig == ControlSignal::Cancel {
                        drop(file);
                        let _ = tokio::fs::remove_file(&part_path).await;
                        self.db.with_conn(|conn| {
                            conn.execute(
                                "UPDATE downloads SET status = 'cancelled', downloaded_bytes = 0, speed_bps = 0, eta_secs = NULL WHERE id = ?1",
                                params![id],
                            )?;
                            Ok(())
                        })?;
                        return Err(NexusError::Cancelled);
                    }
                }
                next = tokio::time::timeout(STALL_TIMEOUT, stream.next()) => {
                    let Ok(chunk_opt) = next else {
                        // Without this a dead connection stayed "downloading" at
                        // 0 B/s until somebody noticed.
                        file.flush().await?;
                        return Err(NexusError::Network(format!(
                            "No data arrived for {} seconds. Resume continues from here.",
                            STALL_TIMEOUT.as_secs()
                        )));
                    };
                    match chunk_opt {
                        Some(Ok(chunk)) => {
                            file.write_all(&chunk).await?;
                            let len = chunk.len() as u64;
                            downloaded += len;
                            window_bytes += len;

                            // Enforce token-bucket speed limit if configured
                            if limit_read.elapsed() > Duration::from_secs(1) {
                                limit_kbps = self.speed_limit();
                                limit_read = Instant::now();
                            }
                            if limit_kbps > 0 {
                                let max_bps = limit_kbps * 1024;
                                let elapsed_secs = window_start.elapsed().as_secs_f64().max(0.001);
                                let expected_secs = (window_bytes as f64) / (max_bps as f64);
                                if expected_secs > elapsed_secs {
                                    let sleep_dur = Duration::from_secs_f64((expected_secs - elapsed_secs).min(1.0));
                                    tokio::time::sleep(sleep_dur).await;
                                }
                            }

                            if downloaded == len || last_db_update.elapsed() >= Duration::from_millis(120) {
                                let dt = window_start.elapsed().as_secs_f64().max(0.05);
                                let speed_bps = (window_bytes as f64 / dt) as u64;
                                let eta_secs = match (total_bytes, speed_bps > 0) {
                                    (Some(tot), true) if tot > downloaded => Some((tot - downloaded) / speed_bps),
                                    _ => None,
                                };
                                let _ = self.db.with_conn(|conn| {
                                    conn.execute(
                                        "UPDATE downloads SET downloaded_bytes = ?1, speed_bps = ?2, eta_secs = ?3 WHERE id = ?4",
                                        params![
                                            downloaded as i64,
                                            speed_bps as i64,
                                            eta_secs.map(|e| e as i64),
                                            id
                                        ],
                                    )?;
                                    Ok(())
                                });
                                // A server that does not say the size, or somebody else who writes too.
                                crate::disk::room_for(&folder, 0)?;
                                last_db_update = Instant::now();
                                if window_start.elapsed() >= Duration::from_secs(2) {
                                    window_bytes = 0;
                                    window_start = Instant::now();
                                }
                            }
                        }
                        Some(Err(e)) => {
                            file.flush().await?;
                            return Err(NexusError::Network(format!("Transfer interrupted: {}", crate::error::net(&e))));
                        }
                        None => break,
                    }
                }
            }
        }

        file.flush().await?;
        drop(file);

        self.finish(id, &part_path, &final_path, downloaded).await
    }

    fn speed_limit(&self) -> u64 {
        self.settings.get().map(|s| s.speed_limit_kbps).unwrap_or(0)
    }

    /// The same download over several connections.
    #[allow(clippy::too_many_arguments)]
    async fn run_many(
        &self,
        id: &str,
        url: &str,
        map: many::Map,
        first: Option<reqwest::Response>,
        part: &Path,
        dest: &Path,
        rx: watch::Receiver<ControlSignal>,
    ) -> NexusResult<()> {
        let total = map.total();
        let folder = dest.parent().unwrap_or(Path::new(".")).to_path_buf();
        // Set when somebody else fills the disk while this is running.
        let tight = Arc::new(AtomicBool::new(false));
        let brake = Arc::new(many::Brake::default());
        brake
            .bytes_per_sec
            .store(self.speed_limit() * 1024, Ordering::Relaxed);
        let mut limit_read = Instant::now();
        let mut written = Instant::now()
            .checked_sub(Duration::from_secs(1))
            .unwrap_or_else(Instant::now);
        let mut window: VecDeque<(Instant, u64)> = VecDeque::new();
        let tell = |got: u64| {
            if limit_read.elapsed() > Duration::from_secs(1) {
                limit_read = Instant::now();
                if crate::disk::room_for(&folder, 0).is_err() {
                    tight.store(true, Ordering::SeqCst);
                }
                brake
                    .bytes_per_sec
                    .store(self.speed_limit() * 1024, Ordering::Relaxed);
            }
            if written.elapsed() < Duration::from_millis(250) && got < total {
                return;
            }
            written = Instant::now();
            // The speed of the last three seconds: steady, and honest when it changes.
            window.push_back((written, got));
            while window.len() > 2 && window[1].0.elapsed() > Duration::from_secs(3) {
                window.pop_front();
            }
            let (since, from) = window[0];
            let speed =
                (got.saturating_sub(from) as f64 / since.elapsed().as_secs_f64().max(0.2)) as u64;
            let eta = (speed > 0).then(|| ((total - got) / speed) as i64);
            let _ = self.db.with_conn(|c| {
                c.execute("UPDATE downloads SET total_bytes = ?1, downloaded_bytes = ?2, speed_bps = ?3, eta_secs = ?4, resumable = 1 WHERE id = ?5", params![total as i64, got as i64, speed as i64, eta, id])?;
                Ok(())
            });
        };
        let (asked, no_room) = (rx.clone(), tight.clone());
        let end = many::fetch(
            self.client.clone(),
            url,
            part,
            map,
            first,
            brake.clone(),
            move || *asked.borrow() != ControlSignal::Run || no_room.load(Ordering::SeqCst),
            tell,
        )
        .await?;
        if matches!(end, many::End::Complete) {
            return self.finish(id, part, dest, total).await;
        }
        if tight.load(Ordering::SeqCst) && *rx.borrow() == ControlSignal::Run {
            crate::disk::room_for(dest.parent().unwrap_or(Path::new(".")), 0)?;
            return Err(NexusError::Io(
                "The disk became full while this was arriving. Free some space, then resume."
                    .into(),
            ));
        }
        if *rx.borrow() == ControlSignal::Cancel {
            let _ = tokio::fs::remove_file(part).await;
            let _ = tokio::fs::remove_file(many::map_path(part)).await;
            self.db.with_conn(|c| {
                c.execute("UPDATE downloads SET status = 'cancelled', downloaded_bytes = 0, speed_bps = 0, eta_secs = NULL WHERE id = ?1", params![id])?;
                Ok(())
            })?;
        } else {
            let here = many::Map::read(part).map(|m| m.done()).unwrap_or(0);
            self.db.with_conn(|c| {
                c.execute("UPDATE downloads SET status = 'paused', downloaded_bytes = ?1, speed_bps = 0, eta_secs = NULL WHERE id = ?2", params![here as i64, id])?;
                Ok(())
            })?;
        }
        Err(NexusError::Cancelled)
    }

    /// The whole file is here: its fingerprint, its real name, the news.
    async fn finish(
        &self,
        id: &str,
        part_path: &Path,
        final_path: &Path,
        downloaded: u64,
    ) -> NexusResult<()> {
        // Compute SHA-256 of completed file on blocking pool
        let part_clone = part_path.to_path_buf();
        let sha256_hex = tokio::task::spawn_blocking(move || -> NexusResult<String> {
            let mut f = std::fs::File::open(&part_clone)?;
            let mut hasher = Sha256::new();
            let mut buf = vec![0u8; 1024 * 1024];
            loop {
                let n = std::io::Read::read(&mut f, &mut buf)?;
                if n == 0 {
                    break;
                }
                hasher.update(&buf[..n]);
            }
            Ok(hex::encode(hasher.finalize()))
        })
        .await
        .map_err(|e| NexusError::Internal(e.to_string()))??;

        // Somebody may have put a file with this name there in the meantime: theirs stays.
        let final_path = &if final_path.exists() {
            let dir = final_path.parent().unwrap_or(Path::new(".")).to_path_buf();
            let name = final_path
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_else(|| "file".into());
            let free = self.free_path(&dir, &name, Some(id));
            let shown = free
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or(name);
            self.db.with_conn(|c| {
                c.execute(
                    "UPDATE downloads SET filename = ?1, final_path = ?2 WHERE id = ?3",
                    params![shown, free.to_string_lossy(), id],
                )?;
                Ok(())
            })?;
            free
        } else {
            final_path.to_path_buf()
        };
        tokio::fs::rename(&part_path, &final_path).await?;
        let now = Utc::now().to_rfc3339();

        let kept = self.db.with_conn(|conn| {
            Ok(conn.execute(
                r#"
                UPDATE downloads
                SET status = 'completed',
                    downloaded_bytes = ?1,
                    total_bytes = ?1,
                    speed_bps = 0,
                    eta_secs = 0,
                    sha256 = ?2,
                    completed_at = ?3
                WHERE id = ?4 AND status NOT IN ('cancelled', 'failed')
                "#,
                params![downloaded as i64, sha256_hex, now, id],
            )?)
        })?;
        if kept == 0 {
            // Cancelled while it was being finished: this file is ours, and nobody wants it.
            let _ = tokio::fs::remove_file(&final_path).await;
            return Err(NexusError::Cancelled);
        }

        let _ = self.db.push_notification(
            "success",
            "Download Manager",
            "Download Completed",
            &format!(
                "{} is ready ({}).",
                final_path
                    .file_name()
                    .map(|n| n.to_string_lossy())
                    .unwrap_or_default(),
                human_bytes(downloaded)
            ),
        );
        self.logger.info(
            "downloader",
            &format!(
                "Completed download {} ({} bytes).",
                final_path.display(),
                downloaded
            ),
        );
        Ok(())
    }

    pub fn pause(&self, id: &str) -> NexusResult<DownloadItem> {
        if let Ok(controls) = self.controls.lock() {
            if let Some(tx) = controls.get(id) {
                let _ = tx.send(ControlSignal::Pause);
            }
        }
        let disk_part_len = self.get_item(id)?.and_then(|it| Self::arrived(&it.final_path));

        self.db.with_conn(|conn| {
            if let Some(bytes_on_disk) = disk_part_len {
                conn.execute(
                    "UPDATE downloads SET status = 'paused', downloaded_bytes = MAX(downloaded_bytes, ?1), speed_bps = 0, eta_secs = NULL WHERE id = ?2 AND status IN ('downloading', 'queued', 'scheduled')",
                    params![bytes_on_disk as i64, id],
                )?;
            } else {
                conn.execute(
                    "UPDATE downloads SET status = 'paused', speed_bps = 0, eta_secs = NULL WHERE id = ?1 AND status IN ('downloading', 'queued', 'scheduled')",
                    params![id],
                )?;
            }
            Ok(())
        })?;
        self.get_item(id)?
            .ok_or_else(|| NexusError::NotFound("This download is no longer in the list.".into()))
    }

    pub fn resume(&self, id: &str) -> NexusResult<DownloadItem> {
        self.start_background_scheduler();
        // 'cancelled' was missing: a stopped download only started again when a
        // slot happened to be free at that moment.
        let queued = self.db.with_conn(|conn| {
            Ok(conn.execute(
                "UPDATE downloads SET status = 'queued', error_msg = NULL, scheduled_at = NULL, tries = 0 WHERE id = ?1 AND status IN ('paused', 'failed', 'scheduled', 'cancelled')",
                params![id],
            )?)
        })?;
        let max_slots = self
            .settings
            .get()
            .map(|s| s.max_simultaneous_downloads)
            .unwrap_or(3);
        if queued > 0 && self.active_count.load(Ordering::SeqCst) < max_slots {
            self.spawn_worker(id.to_string());
        }
        self.get_item(id)?
            .ok_or_else(|| NexusError::NotFound("This download is no longer in the list.".into()))
    }

    pub fn cancel(&self, id: &str) -> NexusResult<DownloadItem> {
        if let Ok(controls) = self.controls.lock() {
            if let Some(tx) = controls.get(id) {
                let _ = tx.send(ControlSignal::Cancel);
            }
        }
        // Guarded transition (mirrors the pause() pattern): only in-flight items can be
        // cancelled. Never corrupt a completed/failed item's status — the last-writer-wins
        // race with the worker's finalize (sha256 → rename → completed) would otherwise
        // flip a completed download to 'cancelled'.
        let cancelled_now = self.db.with_conn(|conn| {
            Ok(conn.execute(
                "UPDATE downloads SET status = 'cancelled', downloaded_bytes = 0, speed_bps = 0, eta_secs = NULL WHERE id = ?1 AND status IN ('queued', 'scheduled', 'downloading', 'paused')",
                params![id],
            )?)
        })?;
        if cancelled_now > 0 {
            if let Some(item) = self.get_item(id)? {
                let _ = std::fs::remove_file(format!("{}.part", item.final_path));
                let _ = std::fs::remove_file(format!("{}.part.map", item.final_path));
                // A finished file is taken away by the worker itself (`finish`): from here a file
                // under that name could belong to somebody else.
            }
        }
        self.get_item(id)?
            .ok_or_else(|| NexusError::NotFound("This download is no longer in the list.".into()))
    }

    /// Forgets a download. The caller moves the finished file to the recycle bin.
    pub fn delete(&self, id: &str) -> NexusResult<()> {
        let _ = self.cancel(id);
        if let Some(item) = self.get_item(id)? {
            let _ = std::fs::remove_file(format!("{}.part", item.final_path));
            let _ = std::fs::remove_file(format!("{}.part.map", item.final_path));
        }
        self.db.with_conn(|conn| {
            conn.execute("DELETE FROM downloads WHERE id = ?1", params![id])?;
            Ok(())
        })
    }

    /// Forgets an intermediate file NEXUS made for itself, file included.
    pub(crate) fn discard(&self, id: &str) -> NexusResult<()> {
        if let Some(item) = self.get_item(id)? {
            if item.status == "completed" {
                let _ = std::fs::remove_file(&item.final_path);
            }
        }
        self.delete(id)
    }

    pub fn clear_completed(&self) -> NexusResult<usize> {
        self.db.with_conn(|conn| {
            let count = conn.execute(
                "DELETE FROM downloads WHERE status IN ('completed', 'cancelled')",
                [],
            )?;
            Ok(count)
        })
    }

    pub fn get_item(&self, id: &str) -> NexusResult<Option<DownloadItem>> {
        self.db.with_conn(|conn| {
            conn.query_row(
                r#"
                SELECT id, url, filename, destination_dir, final_path, category,
                       total_bytes, downloaded_bytes, status, speed_bps, eta_secs,
                       resumable, sha256, error_msg, scheduled_at, created_at, completed_at, status = 'scheduled' AND tries > 0
                FROM downloads WHERE id = ?1
                "#,
                params![id],
                Self::map_row,
            )
            .optional()
            .map_err(NexusError::from)
        })
    }

    fn map_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<DownloadItem> {
        Ok(DownloadItem {
            id: row.get(0)?,
            url: row.get(1)?,
            filename: row.get(2)?,
            destination_dir: row.get(3)?,
            final_path: row.get(4)?,
            category: row.get(5)?,
            total_bytes: row.get::<_, Option<i64>>(6)?.map(|v| v as u64),
            downloaded_bytes: row.get::<_, i64>(7)? as u64,
            status: row.get(8)?,
            speed_bps: row.get::<_, i64>(9)? as u64,
            eta_secs: row.get::<_, Option<i64>>(10)?.map(|v| v as u64),
            resumable: row.get::<_, i64>(11)? != 0,
            sha256: row.get(12)?,
            error_msg: row.get(13)?,
            scheduled_at: row.get(14)?,
            created_at: row.get(15)?,
            completed_at: row.get(16)?,
            waiting: row.get(17)?,
        })
    }

    pub fn overview(&self) -> NexusResult<DownloadOverview> {
        self.start_background_scheduler();
        let items = self.db.with_conn(|conn| {
            let mut stmt = conn.prepare(
                r#"
                SELECT id, url, filename, destination_dir, final_path, category,
                       total_bytes, downloaded_bytes, status, speed_bps, eta_secs,
                       resumable, sha256, error_msg, scheduled_at, created_at, completed_at, status = 'scheduled' AND tries > 0
                FROM downloads ORDER BY created_at DESC
                "#,
            )?;
            let rows = stmt.query_map([], Self::map_row)?;
            let mut out = Vec::new();
            for r in rows {
                out.push(r?);
            }
            Ok(out)
        })?;

        let mut aggregate_speed_bps = 0u64;
        let mut active_count = 0usize;
        let mut queued_count = 0usize;
        let mut completed_count = 0usize;

        for item in &items {
            match item.status.as_str() {
                "downloading" => {
                    active_count += 1;
                    aggregate_speed_bps += item.speed_bps;
                }
                "queued" | "scheduled" => queued_count += 1,
                "completed" => completed_count += 1,
                _ => {}
            }
        }

        let speed_history = self
            .speed_history
            .lock()
            .map(|h| h.iter().cloned().collect())
            .unwrap_or_default();

        Ok(DownloadOverview {
            items,
            aggregate_speed_bps,
            active_count,
            queued_count,
            completed_count,
            speed_history,
        })
    }
}

/// Does this partial answer go on exactly where the partial file ends, in the same file?
fn continues(resp: &reqwest::Response, offset: u64, total: Option<u64>) -> bool {
    let Some(range) = resp
        .headers()
        .get(reqwest::header::CONTENT_RANGE)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.trim().strip_prefix("bytes "))
    else {
        return true; // not said: as before
    };
    let (span, whole) = range.split_once('/').unwrap_or((range, "*"));
    let starts = span
        .split('-')
        .next()
        .and_then(|s| s.trim().parse::<u64>().ok());
    let whole = whole.trim().parse::<u64>().ok();
    starts.is_none_or(|s| s == offset)
        && !matches!((whole, total), (Some(now), Some(before)) if before > 0 && now != before)
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{
        Router,
        body::Body,
        extract::State,
        http::{HeaderMap, StatusCode},
        response::Response,
        routing::get,
    };
    use tempfile::tempdir;

    fn manager(dir: &Path) -> DownloadManager {
        let db = Database::open(&dir.join("t.db")).unwrap();
        let settings = Arc::new(SettingsManager::new(db.clone(), dir.to_path_buf()));
        DownloadManager::new(db, settings, StructuredLogger::new())
    }

    /// A file of 60 bytes, `B` over and over: not the one that was begun, which had 50.
    async fn changed_file() -> String {
        async fn answer(h: HeaderMap) -> Response {
            let from: usize = h
                .get("range")
                .and_then(|v| v.to_str().ok())
                .and_then(|v| v.strip_prefix("bytes="))
                .and_then(|v| v.trim_end_matches('-').parse().ok())
                .unwrap_or(0);
            let r = Response::builder().header("content-length", 60 - from);
            let r = if from > 0 {
                r.status(StatusCode::PARTIAL_CONTENT)
                    .header("content-range", format!("bytes {from}-59/60"))
            } else {
                r.status(StatusCode::OK)
            };
            r.body(Body::from(vec![b'B'; 60 - from])).unwrap()
        }
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/f.bin", l.local_addr().unwrap());
        tokio::spawn(async move {
            axum::serve(l, Router::new().route("/f.bin", get(answer)))
                .await
                .unwrap()
        });
        url
    }

    #[tokio::test]
    async fn a_file_that_changed_is_not_joined_to_the_old_half() {
        let dir = tempdir().unwrap();
        let m = manager(dir.path());
        let path = dir.path().join("f.bin");
        let url = changed_file().await;
        std::fs::write(dir.path().join("f.bin.part"), [b'A'; 20]).unwrap();
        m.db.with_conn(|c| {
            c.execute(
                "INSERT INTO downloads (id, url, filename, destination_dir, final_path, category, total_bytes, downloaded_bytes, status, speed_bps, resumable, created_at) \
                 VALUES ('a', ?1, 'f.bin', '', ?2, 'Other', 50, 20, 'paused', 0, 1, '2026-01-01T00:00:00Z')",
                params![url, path.to_string_lossy()],
            )?;
            Ok(())
        })
        .unwrap();
        let (_tx, rx) = watch::channel(ControlSignal::Run);
        m.run_download_task("a", rx).await.unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), vec![b'B'; 60]);
    }

    #[tokio::test]
    async fn a_file_that_appeared_in_the_meantime_is_kept() {
        let dir = tempdir().unwrap();
        let m = manager(dir.path());
        let path = dir.path().join("f.bin");
        let url = changed_file().await;
        m.db.with_conn(|c| {
            c.execute(
                "INSERT INTO downloads (id, url, filename, destination_dir, final_path, category, downloaded_bytes, status, speed_bps, resumable, created_at) \
                 VALUES ('a', ?1, 'f.bin', '', ?2, 'Other', 0, 'downloading', 0, 0, '2026-01-01T00:00:00Z')",
                params![url, path.to_string_lossy()],
            )?;
            Ok(())
        })
        .unwrap();
        std::fs::write(&path, "mine").unwrap();
        let (_tx, rx) = watch::channel(ControlSignal::Run);
        m.run_download_task("a", rx).await.unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "mine");
        let now = m.get_item("a").unwrap().unwrap();
        assert_eq!(
            (now.filename.as_str(), now.status.as_str()),
            ("f (2).bin", "completed")
        );
        assert_eq!(
            std::fs::read(dir.path().join("f (2).bin")).unwrap().len(),
            60
        );
        m.cancel("a").unwrap();
        assert!(path.exists() && dir.path().join("f (2).bin").exists());
    }

    #[test]
    fn names_come_out_readable() {
        let n = |u: &str| DownloadManager::infer_filename_from_url(&Url::parse(u).unwrap());
        assert_eq!(
            n("https://a.b/x/My%20File%20%28v2%29.zip?t=1"),
            "My File (v2).zip"
        );
        assert_eq!(n("https://a.b/perch%C3%A9.pdf"), "perché.pdf");
        let h = DownloadManager::filename_from_header;
        assert_eq!(
            h("attachment; filename=\"fallback.pdf\"; filename*=UTF-8''r%C3%A9sum%C3%A9.pdf")
                .as_deref(),
            Some("résumé.pdf")
        );
        assert_eq!(
            h("attachment; filename=report.csv").as_deref(),
            Some("report.csv")
        );
        assert_eq!(h("inline"), None);
        assert_eq!(human_bytes(1_503_238_553), "1.4 GB");
        assert_eq!(human_bytes(900), "900 B");
    }

    #[test]
    fn two_waiting_downloads_never_share_a_file() {
        // Outside a runtime nothing starts, so both stay in the queue: exactly
        // the situation in which the old check saw no file and gave the same
        // path twice.
        let dir = tempdir().unwrap();
        let m = manager(dir.path());
        let out = dir.path().join("out");
        std::fs::create_dir_all(&out).unwrap();
        let path = |m: &DownloadManager| {
            let p = m.free_path(&out, "video.mp4", None);
            m.db.with_conn(|c| {
                c.execute(
                    "INSERT INTO downloads (id, url, filename, destination_dir, final_path, category, downloaded_bytes, status, speed_bps, resumable, created_at) \
                     VALUES (?1, 'http://x/v', 'video.mp4', '', ?2, 'Video', 0, 'queued', 0, 0, '2026-01-01T00:00:00Z')",
                    params![Uuid::new_v4().to_string(), p.to_string_lossy()],
                )?;
                Ok(())
            })
            .unwrap();
            p
        };
        let (a, b) = (path(&m), path(&m));
        assert_eq!(a, out.join("video.mp4"));
        assert_eq!(b, out.join("video (2).mp4"));
        std::fs::write(out.join("video (3).mp4.part"), b"x").unwrap();
        assert_eq!(
            m.free_path(&out, "video.mp4", None),
            out.join("video (4).mp4")
        );
    }

    #[tokio::test]
    async fn the_announced_name_is_used_on_disk_and_a_stale_partial_restarts() {
        let app = Router::new()
            .route(
                "/",
                get(|| async {
                    Response::builder()
                        .header(
                            "Content-Disposition",
                            "attachment; filename*=UTF-8''dati%20finali.csv",
                        )
                        .body(Body::from("a,b"))
                        .unwrap()
                }),
            )
            .route(
                "/get",
                get(|| async {
                    Response::builder()
                        .header("Content-Disposition", "attachment; filename=\"CON.txt\"")
                        .body(Body::from("x"))
                        .unwrap()
                }),
            )
            .route(
                "/album.zip",
                get(|| async { axum::response::Html("Sign in first") }),
            )
            .route(
                "/album.html",
                get(|| async { axum::response::Html("An album") }),
            )
            .route(
                "/done.bin",
                get(|h: HeaderMap| async move {
                    if h.contains_key("range") {
                        return Response::builder()
                            .status(StatusCode::RANGE_NOT_SATISFIABLE)
                            .body(Body::empty())
                            .unwrap();
                    }
                    Response::new(Body::from("fresh"))
                }),
            );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });

        let dir = tempdir().unwrap();
        let m = manager(dir.path());
        let out = dir.path().join("out");
        std::fs::create_dir_all(&out).unwrap();
        let start = |url: String, name: Option<&str>| {
            m.enqueue(EnqueueDownloadRequest {
                url,
                filename: name.map(String::from),
                category: None,
                destination_dir: Some(out.to_string_lossy().into_owned()),
                scheduled_at: None,
                ..Default::default()
            })
            .unwrap()
            .id
        };
        let wait = |id: String| {
            let m = m.clone();
            async move {
                for _ in 0..100 {
                    let it = m.get_item(&id).unwrap().unwrap();
                    if matches!(it.status.as_str(), "completed" | "failed") {
                        return it;
                    }
                    tokio::time::sleep(Duration::from_millis(50)).await;
                }
                panic!("the download did not finish");
            }
        };
        let named = wait(start(format!("{base}/"), None)).await;
        assert_eq!(named.status, "completed", "{:?}", named.error_msg);
        assert_eq!(named.filename, "dati finali.csv");
        assert!(Path::new(&named.final_path).is_file());
        assert!(named.final_path.ends_with("dati finali.csv"));

        // An address that ends with a word of its own ("get"): the server knows the name better.
        let told = wait(start(format!("{base}/get"), None)).await;
        assert_eq!(
            told.filename, "_CON.txt",
            "and it can be a file on Windows too"
        );
        // A name written by hand stays.
        let mine = wait(start(format!("{base}/get"), Some("mine.txt"))).await;
        assert_eq!(mine.filename, "mine.txt");
        // "Sign in first" is not the archive that was asked for, a page asked for is a page.
        let page = wait(start(format!("{base}/album.zip"), None)).await;
        assert_eq!(page.status, "failed");
        assert!(
            page.error_msg
                .as_deref()
                .is_some_and(|m| m.starts_with("The site sent a web page")),
            "{:?}",
            page.error_msg
        );
        assert!(!Path::new(&page.final_path).exists());
        assert_eq!(
            wait(start(format!("{base}/album.html"), None)).await.status,
            "completed"
        );

        // A download that was closed right after its last byte.
        let id = start(format!("{base}/done.bin"), Some("done.bin"));
        let first = wait(id.clone()).await;
        std::fs::rename(&first.final_path, format!("{}.part", first.final_path)).unwrap();
        m.db.with_conn(|c| {
            c.execute(
                "UPDATE downloads SET status = 'paused' WHERE id = ?1",
                params![id],
            )?;
            Ok(())
        })
        .unwrap();
        m.resume(&id).unwrap();
        let again = wait(id).await;
        assert_eq!(again.status, "completed", "{:?}", again.error_msg);
        assert_eq!(std::fs::read_to_string(&again.final_path).unwrap(), "fresh");
    }

    async fn range_handler(State(payload): State<Arc<Vec<u8>>>, headers: HeaderMap) -> Response {
        // Drip bytes slowly enough to test real pause and byte-range resume!
        let total = payload.len();
        let mut start = 0usize;
        let mut status = StatusCode::OK;

        if let Some(range_val) = headers.get("range").and_then(|v| v.to_str().ok()) {
            if let Some(rest) = range_val.strip_prefix("bytes=") {
                if let Some(s_str) = rest.split('-').next() {
                    if let Ok(s) = s_str.parse::<usize>() {
                        if s < total {
                            start = s;
                            status = StatusCode::PARTIAL_CONTENT;
                        }
                    }
                }
            }
        }

        let slice = payload[start..].to_vec();
        let len = slice.len();
        let stream = async_stream_chunks(slice);

        Response::builder()
            .status(status)
            .header("Accept-Ranges", "bytes")
            .header("Content-Length", len.to_string())
            .body(Body::from_stream(stream))
            .unwrap()
    }

    fn async_stream_chunks(
        data: Vec<u8>,
    ) -> impl futures_util::Stream<Item = Result<Vec<u8>, std::io::Error>> {
        futures_util::stream::unfold((data, 0usize), |(buf, pos)| async move {
            if pos >= buf.len() {
                return None;
            }
            tokio::time::sleep(Duration::from_millis(25)).await;
            let end = (pos + 16_384).min(buf.len());
            Some((Ok(buf[pos..end].to_vec()), (buf, end)))
        })
    }

    #[tokio::test]
    async fn download_pause_resume_and_sha256_integrity() {
        let payload: Vec<u8> = (0..256_000).map(|i| ((i * 31 + 7) % 251) as u8).collect();
        let expected_sha = hex::encode(Sha256::digest(&payload));

        let app = Router::new()
            .route("/testfile.bin", get(range_handler))
            .with_state(Arc::new(payload.clone()));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            axum::serve(listener, app).await.unwrap();
        });

        let dir = tempdir().unwrap();
        let db = Database::open(&dir.path().join("dl.db")).unwrap();
        let settings = Arc::new(SettingsManager::new(db.clone(), dir.path().to_path_buf()));
        let mgr = DownloadManager::new(db, settings, StructuredLogger::new());

        let item = mgr
            .enqueue(EnqueueDownloadRequest {
                url: format!("http://{}/testfile.bin", addr),
                filename: Some("archive.bin".into()),
                category: None,
                destination_dir: Some(dir.path().to_string_lossy().into_owned()),
                scheduled_at: None,
                ..Default::default()
            })
            .unwrap();

        for _ in 0..30 {
            tokio::time::sleep(Duration::from_millis(40)).await;
            if mgr.get_item(&item.id).unwrap().unwrap().downloaded_bytes > 0 {
                break;
            }
        }
        let paused = mgr.pause(&item.id).unwrap();
        assert_eq!(paused.status, "paused");
        assert!(paused.downloaded_bytes > 0 && paused.downloaded_bytes < 256_000);

        tokio::time::sleep(Duration::from_millis(80)).await;
        mgr.resume(&item.id).unwrap();

        // Wait until completed
        for _ in 0..50 {
            tokio::time::sleep(Duration::from_millis(100)).await;
            let cur = mgr.get_item(&item.id).unwrap().unwrap();
            if cur.status == "completed" {
                assert_eq!(cur.sha256.as_deref(), Some(expected_sha.as_str()));
                let disk_bytes = std::fs::read(&cur.final_path).unwrap();
                assert_eq!(disk_bytes.len(), payload.len());
                assert_eq!(disk_bytes, payload);
                return;
            }
        }
        panic!("Download did not complete in time");
    }

    /// NEX-5 race regression: cancel() on an already-completed download must NOT
    /// corrupt its status (guarded UPDATE) and must not touch the delivered file.
    fn wanted(addr: &std::net::SocketAddr, dir: &Path) -> EnqueueDownloadRequest {
        EnqueueDownloadRequest {
            url: format!("http://{addr}/big.bin"),
            filename: Some("big.bin".into()),
            category: None,
            destination_dir: Some(dir.to_string_lossy().into_owned()),
            scheduled_at: None,
            ..Default::default()
        }
    }

    /// A server that gives each connection 3 MB/s, like many do, and counts them.
    async fn slow_server(
        data: Arc<Vec<u8>>,
        most: usize,
    ) -> (std::net::SocketAddr, Arc<AtomicUsize>) {
        let open = Arc::new(AtomicUsize::new(0));
        let peak = Arc::new(AtomicUsize::new(0));
        let (o, p) = (open.clone(), peak.clone());
        let app = Router::new().route(
            "/big.bin",
            get(move |headers: HeaderMap| {
                let (data, open, peak) = (data.clone(), o.clone(), p.clone());
                async move {
                    struct Left(Arc<AtomicUsize>);
                    impl Drop for Left {
                        fn drop(&mut self) {
                            self.0.fetch_sub(1, Ordering::SeqCst);
                        }
                    }
                    let now = open.fetch_add(1, Ordering::SeqCst) + 1;
                    let left = Left(open);
                    if now > most {
                        return Response::builder().status(503).body(Body::empty()).unwrap();
                    }
                    peak.fetch_max(now, Ordering::SeqCst);
                    let from = headers
                        .get("range")
                        .and_then(|v| v.to_str().ok())
                        .and_then(|v| {
                            v.trim_start_matches("bytes=")
                                .split('-')
                                .next()?
                                .parse::<usize>()
                                .ok()
                        });
                    let total = data.len();
                    let start = from.unwrap_or(0);
                    let body = futures_util::stream::unfold(
                        (data, start, left),
                        |(d, at, l)| async move {
                            if at >= d.len() {
                                return None;
                            }
                            tokio::time::sleep(Duration::from_millis(20)).await;
                            let end = (at + 60_000).min(d.len());
                            let part = axum::body::Bytes::copy_from_slice(&d[at..end]);
                            Some((Ok::<_, std::io::Error>(part), (d, end, l)))
                        },
                    );
                    let mut b = Response::builder()
                        .status(if from.is_some() { 206 } else { 200 })
                        .header("accept-ranges", "bytes")
                        .header("etag", "\"v1\"")
                        .header("content-length", total - start);
                    if from.is_some() {
                        b = b.header(
                            "content-range",
                            format!("bytes {}-{}/{}", start, total - 1, total),
                        );
                    }
                    b.body(Body::from_stream(body)).unwrap()
                }
            }),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        (addr, peak)
    }

    async fn until(
        m: &DownloadManager,
        id: &str,
        want: impl Fn(&DownloadItem) -> bool,
    ) -> DownloadItem {
        for _ in 0..1200 {
            let i = m.get_item(id).unwrap().unwrap();
            if want(&i) {
                return i;
            }
            assert_ne!(i.status, "failed", "{:?}", i.error_msg);
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
        panic!("took too long: {:?}", m.get_item(id));
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn several_connections_are_faster_and_the_file_is_the_same() {
        let mut x = 88172645463325252u64;
        let data: Arc<Vec<u8>> = Arc::new(
            (0..30_000_000)
                .map(|_| {
                    x ^= x << 13;
                    x ^= x >> 7;
                    x ^= x << 17;
                    x as u8
                })
                .collect(),
        );
        let hash = hex::encode(Sha256::digest(data.as_slice()));
        let dir = tempdir().unwrap();
        // One connection is measured first: on Windows a 20 ms pause lasts longer, so a
        // time worked out on paper would be wrong there.
        let mut alone = 0.0;
        for (most, at_least) in [(1, 0.0), (100, 2.6), (3, 1.5)] {
            let (addr, peak) = slow_server(data.clone(), most).await;
            let m = manager(dir.path());
            let begun = Instant::now();
            let id = m.enqueue(wanted(&addr, dir.path())).unwrap().id;
            let done = until(&m, &id, |i| i.status == "completed").await;
            let secs = begun.elapsed().as_secs_f64();
            if most == 1 {
                alone = secs;
            }
            println!(
                "at most {most} connections: {secs:.1} s, alone {alone:.1} s, used {}",
                peak.load(Ordering::SeqCst)
            );
            assert_eq!(done.sha256.as_deref(), Some(hash.as_str()));
            assert!(alone / secs > at_least, "{secs}");
            assert!(!many::map_path(&PathBuf::from(format!("{}.part", done.final_path))).exists());
        }
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn pause_resume_and_cancel_over_several_connections() {
        let data: Arc<Vec<u8>> = Arc::new(
            (0..24_000_000u32)
                .map(|i| (i.wrapping_mul(2654435761) >> 21) as u8)
                .collect(),
        );
        let hash = hex::encode(Sha256::digest(data.as_slice()));
        let dir = tempdir().unwrap();
        let (addr, _) = slow_server(data.clone(), 100).await;
        let m = manager(dir.path());
        let id = m.enqueue(wanted(&addr, dir.path())).unwrap().id;
        let mut before = 0;
        for _ in 0..3 {
            until(&m, &id, |i| {
                i.status == "downloading" && i.downloaded_bytes > before + 2_000_000
            })
            .await;
            m.pause(&id).unwrap();
            tokio::time::sleep(Duration::from_millis(500)).await;
            let p = m.get_item(&id).unwrap().unwrap();
            assert_eq!(p.status, "paused");
            assert!(
                p.downloaded_bytes > before && p.downloaded_bytes < data.len() as u64,
                "{}",
                p.downloaded_bytes
            );
            before = p.downloaded_bytes;
            m.resume(&id).unwrap();
        }
        let done = until(&m, &id, |i| i.status == "completed").await;
        assert_eq!(done.sha256.as_deref(), Some(hash.as_str()));
        let id = m.enqueue(wanted(&addr, dir.path())).unwrap().id;
        let i = until(&m, &id, |i| i.downloaded_bytes > 1_000_000).await;
        m.cancel(&id).unwrap();
        tokio::time::sleep(Duration::from_millis(500)).await;
        let part = PathBuf::from(format!("{}.part", i.final_path));
        assert!(
            !part.exists() && !many::map_path(&part).exists() && !Path::new(&i.final_path).exists()
        );
    }

    #[tokio::test]
    async fn cancel_completed_download_keeps_status_and_file() {
        let payload: Vec<u8> = (0..96_000).map(|i| ((i * 13 + 5) % 251) as u8).collect();

        let app = Router::new()
            .route("/cancel-done.bin", get(range_handler))
            .with_state(Arc::new(payload.clone()));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            axum::serve(listener, app).await.unwrap();
        });

        let dir = tempdir().unwrap();
        let db = Database::open(&dir.path().join("dl2.db")).unwrap();
        let settings = Arc::new(SettingsManager::new(db.clone(), dir.path().to_path_buf()));
        let mgr = DownloadManager::new(db, settings, StructuredLogger::new());

        let item = mgr
            .enqueue(EnqueueDownloadRequest {
                url: format!("http://{}/cancel-done.bin", addr),
                filename: Some("done.bin".into()),
                category: None,
                destination_dir: Some(dir.path().to_string_lossy().into_owned()),
                scheduled_at: None,
                ..Default::default()
            })
            .unwrap();

        let mut completed = None;
        for _ in 0..80 {
            tokio::time::sleep(Duration::from_millis(50)).await;
            let cur = mgr.get_item(&item.id).unwrap().unwrap();
            if cur.status == "completed" {
                completed = Some(cur);
                break;
            }
        }
        let completed = completed.expect("download did not complete in time");
        assert!(std::fs::metadata(&completed.final_path).is_ok());

        let after = mgr.cancel(&item.id).unwrap();
        assert_eq!(
            after.status, "completed",
            "cancel must not overwrite completed"
        );
        assert!(
            std::fs::metadata(&completed.final_path).is_ok(),
            "cancel must not delete a completed file"
        );
    }

    /// NEX-5 race regression: cancel() on an in-flight download transitions to
    /// 'cancelled', removes the .part file, and the worker's guarded completion
    /// write can never resurrect the cancelled item (no orphan complete file).
    #[tokio::test]
    async fn cancel_inflight_download_is_terminal() {
        let payload: Vec<u8> = (0..512_000).map(|i| ((i * 7 + 11) % 251) as u8).collect();

        let app = Router::new()
            .route("/cancel-live.bin", get(range_handler))
            .with_state(Arc::new(payload.clone()));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            axum::serve(listener, app).await.unwrap();
        });

        let dir = tempdir().unwrap();
        let db = Database::open(&dir.path().join("dl3.db")).unwrap();
        let settings = Arc::new(SettingsManager::new(db.clone(), dir.path().to_path_buf()));
        let mgr = DownloadManager::new(db, settings, StructuredLogger::new());

        let item = mgr
            .enqueue(EnqueueDownloadRequest {
                url: format!("http://{}/cancel-live.bin", addr),
                filename: Some("live.bin".into()),
                category: None,
                destination_dir: Some(dir.path().to_string_lossy().into_owned()),
                scheduled_at: None,
                ..Default::default()
            })
            .unwrap();

        // Wait until bytes are flowing, then cancel mid-transfer.
        for _ in 0..40 {
            tokio::time::sleep(Duration::from_millis(40)).await;
            if mgr.get_item(&item.id).unwrap().unwrap().downloaded_bytes > 0 {
                break;
            }
        }
        let cancelled = mgr.cancel(&item.id).unwrap();
        assert_eq!(cancelled.status, "cancelled");

        // Give any in-flight finalize (sha256 → rename → guarded completion write)
        // time to land: status must STAY cancelled and no complete file may remain.
        tokio::time::sleep(Duration::from_millis(700)).await;
        let after = mgr.get_item(&item.id).unwrap().unwrap();
        assert_eq!(
            after.status, "cancelled",
            "completion write must not resurrect a cancelled item"
        );
        assert!(
            !std::fs::metadata(format!("{}.part", after.final_path)).is_ok(),
            ".part file must be removed after cancel"
        );
        assert!(
            !std::fs::metadata(&after.final_path).is_ok(),
            "a cancelled download must not keep a complete file"
        );
    }

    /// r17 Phase-8/26 threat regression: a public-looking download must never
    /// be silently redirected into private/link-local space (cloud metadata,
    /// LAN routers, localhost services).
    #[test]
    fn what_passes_by_itself() {
        let net = |m: &str| may_pass(&NexusError::Network(m.into()));
        for m in ["No connection to a.b.", "No answer from a.b: it took too long.", "The connection with a.b broke.", "Server returned HTTP 503 Service Unavailable", "Server returned HTTP 429 Too Many Requests", "No data arrived for 60 seconds. Resume continues from here.", "Transfer interrupted: the server hung up. Resume continues from here."] { assert!(net(m), "{m}"); }
        for m in ["Server returned HTTP 404 Not Found", "Server returned HTTP 403 Forbidden", "The site sent a web page instead of the file. Open the link in the browser", "No connection to a.b: its certificate cannot be trusted.", "refusing to follow redirect into a private or loopback address"] { assert!(!net(m), "{m}"); }
        assert!(!may_pass(&NexusError::Io("The disk is full.".into())));
        for (n, k) in [("a.HEIC", "Images"), ("b.opus", "Audio"), ("c.epub", "Documents"), ("d.iso", "Archives"), ("e.msix", "Software"), ("f.wmv", "Video"), ("g.xyz", "Other")] { assert_eq!(DownloadManager::classify_category(n), k); }
    }

    /// A server that hangs up after 120 KB of 300, as often as it is told to, and then is nice.
    async fn moody(times: usize) -> (String, Arc<AtomicUsize>, Vec<u8>) {
        let (data, asked) = ((0..300_000u32).map(|i| (i * 7 % 251) as u8).collect::<Vec<u8>>(), Arc::new(AtomicUsize::new(0)));
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/film.mkv", l.local_addr().unwrap());
        let (d, a) = (data.clone(), asked.clone());
        tokio::spawn(async move {
            loop {
                let Ok((mut s, _)) = l.accept().await else { return };
                let (d, n) = (d.clone(), a.fetch_add(1, Ordering::SeqCst));
                tokio::spawn(async move {
                    let mut head = vec![0u8; 4096];
                    let got = tokio::io::AsyncReadExt::read(&mut s, &mut head).await.unwrap_or(0);
                    let text = String::from_utf8_lossy(&head[..got]).to_lowercase();
                    let from: usize = text.split("range: bytes=").nth(1).and_then(|r| r.split('-').next()?.parse().ok()).unwrap_or(0);
                    let to = if n < times { (from + 120_000).min(d.len() - 1) } else { d.len() };
                    let say = format!("HTTP/1.1 {}\r\ncontent-length: {}\r\naccept-ranges: bytes\r\ncontent-range: bytes {from}-{}/{}\r\nconnection: close\r\n\r\n", if from > 0 { "206 Partial Content" } else { "200 OK" }, d.len() - from, d.len() - 1, d.len());
                    let _ = s.write_all(say.as_bytes()).await;
                    let _ = s.write_all(&d[from..to]).await;
                    let _ = s.shutdown().await;
                });
            }
        });
        (url, asked, data)
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_line_that_breaks_costs_nothing() {
        let dir = tempdir().unwrap();
        let m = manager(dir.path());
        let (url, asked, data) = moody(1).await;
        let ask = |folder: Option<&str>| EnqueueDownloadRequest { url: url.clone(), destination_dir: Some(dir.path().to_string_lossy().into_owned()), folder: folder.map(str::to_string), ..Default::default() };
        let it = m.enqueue(ask(Some("Una pagina: con nome?"))).unwrap();
        let folder = Path::new(&it.final_path).parent().and_then(Path::file_name).map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        assert!(folder.starts_with("Una pagina") && !folder.contains([':', '?']), "{}", it.final_path);
        let w = until(&m, &it.id, |i| i.waiting).await;
        assert_eq!((w.status.as_str(), w.downloaded_bytes), ("scheduled", 120_000), "{w:?}");
        assert_eq!(w.error_msg.as_deref(), Some("Transfer interrupted: the connection broke."));
        assert!(w.scheduled_at.is_some());
        // The system notices only now that the whole line is gone: then this is what it waits for.
        m.pretend.store(2, Ordering::SeqCst);
        until(&m, &it.id, |i| i.error_msg.as_deref() == Some(NO_LINE)).await;
        m.pretend.store(1, Ordering::SeqCst);
        // The line is back: by itself, from where it was.
        let done = until(&m, &it.id, |i| i.status == "completed").await;
        assert_eq!(std::fs::read(&done.final_path).unwrap(), data);
        assert_eq!((asked.load(Ordering::SeqCst), done.waiting, done.error_msg), (2, false, None));
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn without_a_line_it_waits_for_the_line() {
        let dir = tempdir().unwrap();
        let m = manager(dir.path());
        m.pretend.store(2, Ordering::SeqCst);
        // Nobody listens there for now.
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let at = l.local_addr().unwrap();
        drop(l);
        let it = m.enqueue(EnqueueDownloadRequest { url: format!("http://{at}/a.zip"), destination_dir: Some(dir.path().to_string_lossy().into_owned()), ..Default::default() }).unwrap();
        let w = until(&m, &it.id, |i| i.waiting).await;
        assert_eq!(w.error_msg.as_deref(), Some("There is no internet right now."));
        tokio::time::sleep(Duration::from_millis(6500)).await;
        assert!(m.get_item(&it.id).unwrap().unwrap().waiting, "it does not try again and again");
        let app = Router::new().route("/a.zip", get(|| async { "da capo" }));
        let l = tokio::net::TcpListener::bind(at).await.unwrap();
        tokio::spawn(async move { axum::serve(l, app).await.unwrap() });
        m.pretend.store(1, Ordering::SeqCst);
        let done = until(&m, &it.id, |i| i.status == "completed").await;
        assert_eq!(std::fs::read_to_string(done.final_path).unwrap(), "da capo");
        // Somebody who waited long enough is told: the link is gone, or it has been hours.
        m.db.with_conn(|c| Ok(c.execute("UPDATE downloads SET status = 'downloading', tries = 14, last_bytes = 0 WHERE id = ?1", [&it.id])?)).unwrap();
        assert!(!m.goes_on_later(&it.id, &NexusError::Network("No connection to a.b.".into())));
        // Closed in the middle: what is one's own goes on, a step of another tool does not.
        m.db.with_conn(|c| Ok(c.execute("INSERT INTO downloads (id, url, filename, destination_dir, final_path, category, status, created_at, owner) VALUES ('m', 'http://a.b/v', 'v', '', '', 'Video', 'downloading', '2026-01-01T00:00:00Z', 'media')", [])?)).unwrap();
        m.scheduler_running.store(true, Ordering::SeqCst);
        m.recover_interrupted().unwrap();
        assert_eq!(m.get_item("m").unwrap().unwrap().status, "paused");
    }

    #[tokio::test]
    async fn redirect_into_private_address_is_refused() {
        async fn meta_redirect() -> Response {
            Response::builder()
                .status(StatusCode::FOUND)
                .header("location", "http://169.254.169.254/latest/meta-data/")
                .body(Body::empty())
                .unwrap()
        }

        let app = Router::new().route("/r", get(meta_redirect));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            axum::serve(listener, app).await.unwrap();
        });

        let dir = tempdir().unwrap();
        let db = Database::open(&dir.path().join("dl.db")).unwrap();
        let settings = Arc::new(SettingsManager::new(db.clone(), dir.path().to_path_buf()));
        let mgr = DownloadManager::new(db, settings, StructuredLogger::new());

        let item = mgr
            .enqueue(EnqueueDownloadRequest {
                url: format!("http://{}/r", addr),
                filename: Some("probe.bin".into()),
                category: None,
                destination_dir: Some(dir.path().to_string_lossy().into_owned()),
                scheduled_at: None,
                ..Default::default()
            })
            .unwrap();

        let mut failed = false;
        for _ in 0..50 {
            tokio::time::sleep(Duration::from_millis(100)).await;
            let cur = mgr.get_item(&item.id).unwrap().unwrap();
            if cur.status == "failed" {
                let msg = cur.error_msg.unwrap_or_default();
                assert!(
                    msg.contains("private or loopback"),
                    "expected SSRF guard message, got: {msg}"
                );
                failed = true;
                break;
            }
            assert_ne!(cur.status, "completed", "redirect probe must not succeed");
        }
        assert!(failed, "download should fail via the SSRF redirect guard");
    }
}
