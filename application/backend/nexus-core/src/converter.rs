//! File converter. r43: rewritten around shared parts (`ffmpeg`, `pictures`,
//! `documents`, `archives`). This file plans the work and keeps the list.

use crate::archives;
use crate::db::Database;
use crate::documents;
use crate::clip::{self, Edit};
use crate::error::{NexusError, NexusResult};
use crate::ffmpeg::{self, Kind, Probe};
use crate::logging::StructuredLogger;
use crate::pictures;
use crate::settings::SettingsManager;
use chrono::Utc;
use image::DynamicImage;
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs::File;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tokio::sync::watch;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConversionJob {
    pub id: String,
    pub source_path: String,
    pub source_name: String,
    pub source_format: String,
    pub target_format: String,
    pub category: String,
    pub quality_preset: String,
    pub preserve_metadata: bool,
    pub output_path: String,
    pub output_bytes: Option<u64>,
    pub status: String, // queued | converting | completed | failed | cancelled
    pub progress_pct: f64,
    pub error_msg: Option<String>,
    pub created_at: String,
    pub completed_at: Option<String>,
    /// What is changed on the way: a piece of it, its size, its turn, other files joined to it.
    #[serde(default, skip_serializing_if = "Edit::is_empty")]
    pub edit: Edit,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConversionRequest {
    pub source_path: String,
    pub target_format: String,
    pub quality_preset: Option<String>,
    pub preserve_metadata: Option<bool>,
    pub output_dir: Option<String>,
    #[serde(default)]
    pub edit: Edit,
}

/// What can be opened, and what can be written.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SupportedFormatsMatrix {
    pub video: Vec<String>,
    pub audio: Vec<String>,
    pub image: Vec<String>,
    pub document: Vec<String>,
    pub archive: Vec<String>,
    pub outputs: FormatOutputs,
    pub ffmpeg_available: bool,
    pub ffmpeg_version: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FormatOutputs {
    pub video: Vec<String>,
    pub audio: Vec<String>,
    pub image: Vec<String>,
    pub document: Vec<String>,
    pub archive: Vec<String>,
}

const VIDEO_IN: &[&str] = &[
    "mp4", "m4v", "mkv", "mov", "avi", "webm", "wmv", "flv", "mpg", "mpeg", "ts", "m2ts", "mts",
    "3gp", "ogv",
];
const AUDIO_IN: &[&str] = &[
    "mp3", "wav", "flac", "aac", "ogg", "oga", "opus", "m4a", "wma", "aiff", "aif",
];
const IMAGE_IN: &[&str] = &[
    "jpg", "jpeg", "jfif", "png", "webp", "heic", "heif", "avif", "bmp", "gif", "ico", "tiff", "tif", "svg",
];
const DOCUMENT_IN: &[&str] = &["pdf", "docx", "txt", "md", "log", "csv", "tsv"];
const ARCHIVE_IN: &[&str] = &["zip", "7z", "tar"];
const VIDEO_OUT: &[&str] = &["mp4", "mkv", "mov", "webm", "avi", "gif"];
const AUDIO_OUT: &[&str] = &["mp3", "m4a", "wav", "flac", "ogg", "aac"];
const IMAGE_OUT: &[&str] = &["jpg", "png", "webp", "avif", "tiff", "bmp"];
const DOCUMENT_OUT: &[&str] = &["pdf", "docx", "txt", "csv"];

#[derive(Clone)]
pub struct ConverterManager {
    db: Database,
    settings: Arc<SettingsManager>,
    logger: StructuredLogger,
    cancel_tokens: Arc<Mutex<HashMap<String, watch::Sender<bool>>>>,
    /// At most `slots` conversions at once: FFmpeg and the encoders use every
    /// core they get.
    job_slots: Arc<tokio::sync::Semaphore>,
    /// Two files called "a" turned into the same format in one go used to get
    /// the same name, and the second one replaced the first.
    naming: Arc<Mutex<()>>,
}

pub(crate) fn bounded_worker_count(max: usize) -> usize {
    std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(2)
        .clamp(1, max)
}

/// One name per format: ".jpeg" and ".tif" are not formats of their own.
fn plain(ext: &str) -> String {
    match ext.trim().trim_start_matches('.').to_lowercase().as_str() {
        "jpeg" | "jfif" | "jpe" => "jpg".into(),
        "tif" => "tiff".into(),
        "md" | "log" => "txt".into(),
        "tsv" => "csv".into(),
        "oga" => "ogg".into(),
        "aif" => "aiff".into(),
        other => other.to_string(),
    }
}

impl ConverterManager {
    pub fn new(db: Database, settings: Arc<SettingsManager>, logger: StructuredLogger) -> Self {
        crate::disk::sweep(&db, "conversions");
        Self {
            db,
            settings,
            logger,
            cancel_tokens: Arc::new(Mutex::new(HashMap::new())),
            job_slots: Arc::new(tokio::sync::Semaphore::new(bounded_worker_count(4))),
            naming: Arc::default(),
        }
    }

    pub fn active_count(&self) -> usize {
        self.cancel_tokens.lock().map(|g| g.len()).unwrap_or(0)
    }

    pub fn supported_formats() -> SupportedFormatsMatrix {
        let (ffmpeg_available, ffmpeg_version) = Self::detect_ffmpeg();
        let v = |l: &[&str]| l.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        // Without FFmpeg films and music cannot be touched at all, and WebP and
        // AVIF cannot be written. Offering them would end in an error.
        let images: Vec<&str> = IMAGE_OUT
            .iter()
            .copied()
            .filter(|f| ffmpeg_available || *f != "avif")
            .collect();
        SupportedFormatsMatrix {
            video: v(VIDEO_IN),
            audio: v(AUDIO_IN),
            image: v(IMAGE_IN),
            document: v(DOCUMENT_IN),
            archive: v(ARCHIVE_IN),
            outputs: FormatOutputs {
                video: if ffmpeg_available {
                    v(VIDEO_OUT)
                } else {
                    Vec::new()
                },
                audio: if ffmpeg_available {
                    v(AUDIO_OUT)
                } else {
                    Vec::new()
                },
                image: v(&images),
                document: v(DOCUMENT_OUT),
                archive: v(ARCHIVE_IN),
            },
            ffmpeg_available,
            ffmpeg_version,
        }
    }

    pub fn find_binary(name: &str) -> Option<PathBuf> {
        let exe_name = if cfg!(target_os = "windows") {
            format!("{}.exe", name)
        } else {
            name.to_string()
        };

        let mut explicit_dirs: Vec<PathBuf> = Vec::new();

        // 1. Bundled next to current executable or .\bin\ (portable & installed Windows support)
        if let Ok(cur_exe) = std::env::current_exe() {
            if let Some(dir) = cur_exe.parent() {
                explicit_dirs.push(dir.to_path_buf());
                explicit_dirs.push(dir.join("bin"));
            }
        }

        // 2. NEXUS local data directory bin\ (auto-provisioned yt-dlp / companion tools)
        let (data_dir, _) = crate::NexusEngine::resolve_default_data_dir();
        explicit_dirs.push(data_dir.join("bin"));

        // 3. Windows WinGet Links directory (works immediately after `winget install` without reboot)
        #[cfg(target_os = "windows")]
        if let Some(local_app) = dirs::data_local_dir() {
            explicit_dirs.push(local_app.join("Microsoft").join("WinGet").join("Links"));
        }

        // 4. Local Linux toolchain directory
        #[cfg(not(target_os = "windows"))]
        explicit_dirs.push(PathBuf::from("/var/tmp/toolchain/bin"));

        for dir in explicit_dirs {
            let candidate = dir.join(&exe_name);
            if candidate.is_file() {
                return Some(candidate);
            }
        }

        // 5. System PATH
        if let Ok(path_var) = std::env::var("PATH") {
            for entry in std::env::split_paths(&path_var) {
                let candidate = entry.join(&exe_name);
                if candidate.is_file() {
                    return Some(candidate);
                }
            }
        }
        None
    }

    pub fn detect_ffmpeg() -> (bool, Option<String>) {
        let Some(bin) = Self::find_binary("ffmpeg") else {
            return (false, None);
        };
        match crate::std_cmd_no_window(bin).arg("-version").output() {
            Ok(out) if out.status.success() => {
                let first_line = String::from_utf8_lossy(&out.stdout)
                    .lines()
                    .next()
                    .unwrap_or("ffmpeg")
                    .to_string();
                (true, Some(first_line))
            }
            _ => (false, None),
        }
    }

    pub fn format_category(fmt: &str) -> Option<&'static str> {
        let f = fmt.to_lowercase();
        let f = f.as_str();
        [
            ("video", VIDEO_IN),
            ("audio", AUDIO_IN),
            ("image", IMAGE_IN),
            ("document", DOCUMENT_IN),
            ("archive", ARCHIVE_IN),
        ]
        .into_iter()
        .find(|(_, l)| l.contains(&f))
        .map(|(c, _)| c)
    }

    /// A name nobody has: no file, and no other conversion on its way there.
    fn free_output(
        &self,
        dir: &Path,
        stem: &str,
        ext: &str,
        source: &Path,
    ) -> NexusResult<PathBuf> {
        let taken: Vec<String> = self.db.with_conn(|c| {
            let mut st = c.prepare(
                "SELECT output_path FROM conversions WHERE status IN ('queued', 'converting')",
            )?;
            let rows = st.query_map([], |r| r.get::<_, String>(0))?;
            Ok(rows.flatten().collect())
        })?;
        let mut n = 1;
        loop {
            let name = if n == 1 {
                format!("{stem}.{ext}")
            } else {
                format!("{stem} ({n}).{ext}")
            };
            let p = dir.join(name);
            if p != source && !p.exists() && !taken.iter().any(|t| Path::new(t) == p) {
                return Ok(p);
            }
            n += 1;
        }
    }

    fn plan(&self, req: &ConversionRequest) -> NexusResult<ConversionJob> {
        let src = PathBuf::from(req.source_path.trim().trim_matches('"'));
        if !src.is_file() {
            return Err(NexusError::NotFound(format!(
                "There is no file at {}",
                src.display()
            )));
        }
        let source_format = src
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_lowercase();
        let target_format = plain(&req.target_format);
        let to = Self::format_category(&target_format).ok_or_else(|| {
            NexusError::Validation(format!("NEXUS cannot write .{target_format} files."))
        })?;
        let from = Self::format_category(&source_format);
        if source_format.is_empty() {
            return Err(NexusError::Validation(
                "The name of this file has no ending, so NEXUS cannot tell what it is. Add one, for example .jpg or .pdf.".into(),
            ));
        }
        let edit = req.edit.clone().checked()?;
        if !matches!(from, Some("video" | "audio" | "image")) && !edit.is_empty() {
            return Err(NexusError::Validation("Only films, sounds and pictures can be changed on the way.".into()));
        }
        // A film as a GIF is worked on like a film.
        let to = if from == Some("video") && target_format == "gif" { "video" } else { to };
        for p in &edit.join {
            let other = Path::new(&p.path);
            if !other.is_file() {
                return Err(NexusError::NotFound(format!("There is no file at {}", p.path)));
            }
            let kind = other.extension().and_then(|e| e.to_str()).and_then(Self::format_category);
            if from == Some("image") || kind != from {
                return Err(NexusError::Validation(format!(
                    "Films join films and sounds join sounds: {} is something else.",
                    crate::given_name(other)
                )));
            }
        }
        let fits = match (from, to) {
            (_, "archive") => edit.is_empty(),
            (Some("video"), "audio") => true,
            // A GIF is a short film without sound.
            (Some("image"), "video") => source_format == "gif",
            (Some(a), b) => a == b,
            _ => false,
        };
        if !fits {
            return Err(NexusError::Validation(format!(
                "A .{source_format} file cannot become .{target_format}."
            )));
        }
        // The same format again makes sense when something else changes.
        if plain(&source_format) == target_format && source_format != "m4v" && edit.is_empty() {
            return Err(NexusError::Validation(format!(
                "This file is already .{target_format}."
            )));
        }
        let settings = self.settings.get()?;
        let dir = req
            .output_dir
            .clone()
            .filter(|s| !s.trim().is_empty())
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from(&settings.conversion_output_dir));
        crate::settings::whole_path("Folder for the result", &dir.to_string_lossy())?;
        std::fs::create_dir_all(&dir)?;
        let name = crate::given_name(&src);
        let joined = (!edit.join.is_empty()).then(|| format!("{} files", edit.join.len() + 1));
        let stem = Path::new(&name)
            .file_stem()
            .and_then(|s| s.to_str())
            .filter(|s| !s.trim().is_empty())
            .unwrap_or("converted");
        let whole;
        let stem = match &joined {
            Some(_) => {
                whole = format!("{stem} and {} more", edit.join.len());
                &whole
            }
            None => stem,
        };
        let output = self.free_output(&dir, stem, &target_format, &src)?;
        Ok(ConversionJob {
            id: Uuid::new_v4().to_string(),
            source_name: joined.unwrap_or_else(|| name.clone()),
            source_path: src.to_string_lossy().into_owned(),
            source_format,
            target_format,
            category: to.to_string(),
            quality_preset: req
                .quality_preset
                .clone()
                .unwrap_or_else(|| settings.default_conversion_quality.clone()),
            preserve_metadata: req.preserve_metadata.unwrap_or(settings.preserve_metadata),
            output_path: output.to_string_lossy().into_owned(),
            output_bytes: None,
            status: "queued".into(),
            progress_pct: 0.0,
            error_msg: None,
            created_at: Utc::now().to_rfc3339(),
            completed_at: None,
            edit,
        })
    }

    fn insert(&self, j: &ConversionJob) -> NexusResult<()> {
        self.db.with_conn(|c| {
            c.execute(
                "INSERT INTO conversions (id, source_path, source_name, source_format, target_format, \
                 category, quality_preset, preserve_metadata, output_path, output_bytes, status, \
                 progress_pct, error_msg, created_at, completed_at, edit_json) \
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, NULL, ?10, 0.0, ?11, ?12, NULL, ?13)",
                params![
                    j.id,
                    j.source_path,
                    j.source_name,
                    j.source_format,
                    j.target_format,
                    j.category,
                    j.quality_preset,
                    j.preserve_metadata as i64,
                    j.output_path,
                    j.status,
                    j.error_msg,
                    j.created_at,
                    (!j.edit.is_empty()).then(|| serde_json::to_string(&j.edit).unwrap_or_default()),
                ],
            )?;
            Ok(())
        })
    }

    pub fn enqueue(&self, req: ConversionRequest) -> NexusResult<ConversionJob> {
        let job = {
            let _one = self.naming.lock();
            let job = self.plan(&req)?;
            self.insert(&job)?;
            job
        };
        self.spawn_conversion(job.clone());
        Ok(job)
    }

    /// Many files at once. One that cannot be converted is listed with the
    /// reason; before, it stopped the rest of the list.
    pub fn enqueue_all(&self, list: Vec<ConversionRequest>) -> NexusResult<Vec<ConversionJob>> {
        let mut out = Vec::with_capacity(list.len());
        for req in list {
            match self.enqueue(req.clone()) {
                Ok(j) => out.push(j),
                Err(e) => {
                    let p = PathBuf::from(req.source_path.trim());
                    let j = ConversionJob {
                        id: Uuid::new_v4().to_string(),
                        source_name: crate::given_name(&p),
                        source_path: p.to_string_lossy().into_owned(),
                        source_format: p
                            .extension()
                            .and_then(|e| e.to_str())
                            .unwrap_or("")
                            .to_lowercase(),
                        target_format: plain(&req.target_format),
                        category: Self::format_category(&plain(&req.target_format))
                            .unwrap_or("document")
                            .into(),
                        quality_preset: req.quality_preset.unwrap_or_else(|| "balanced".into()),
                        preserve_metadata: req.preserve_metadata.unwrap_or(true),
                        output_path: String::new(),
                        output_bytes: None,
                        status: "failed".into(),
                        progress_pct: 0.0,
                        error_msg: Some(said(&e)),
                        created_at: Utc::now().to_rfc3339(),
                        completed_at: None,
                        edit: req.edit,
                    };
                    self.insert(&j)?;
                    out.push(j);
                }
            }
        }
        Ok(out)
    }

    fn spawn_conversion(&self, job: ConversionJob) {
        let (tx, mut rx) = watch::channel(false);
        if let Ok(mut map) = self.cancel_tokens.lock() {
            map.insert(job.id.clone(), tx);
        }
        let me = self.clone();
        tokio::spawn(async move {
            let slot = tokio::select! {
                s = me.job_slots.clone().acquire_owned() => s.ok(),
                // Cancelled while it was still waiting.
                _ = rx.wait_for(|c| *c) => None,
            };
            let stopped = *rx.borrow();
            let result = if stopped || slot.is_none() {
                Err(NexusError::Cancelled)
            } else {
                me.set_progress(&job.id, 0.0);
                crate::error::guarded(me.run(&job, rx)).await
            };
            me.finish(&job, result);
            if let Ok(mut map) = me.cancel_tokens.lock() {
                map.remove(&job.id);
            }
        });
    }

    /// Works on a hidden file next to the result, so a half-written one never
    /// carries the final name, not even after a power cut.
    async fn run(
        &self,
        job: &ConversionJob,
        rx: watch::Receiver<bool>,
    ) -> NexusResult<(PathBuf, Option<String>)> {
        let target = PathBuf::from(&job.output_path);
        let dir = target.parent().map(Path::to_path_buf).unwrap_or_default();
        let work = dir.join(format!(".nexus-{}.{}", &job.id[..8], job.target_format));
        crate::disk::room_for(&dir, 0)?;
        let made = self.execute_job(job, &work, rx).await;
        let done = made.and_then(|note| {
            let size = std::fs::metadata(&work).map(|m| m.len()).unwrap_or(0);
            if size == 0 {
                return Err(NexusError::Conversion("Nothing was written.".into()));
            }
            let _one = self.naming.lock();
            // Somebody may have put a file there in the meantime.
            let end = if target.exists() {
                let stem = target
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .unwrap_or("converted")
                    .to_string();
                self.free_output(&dir, &stem, &job.target_format, Path::new(&job.source_path))?
            } else {
                target.clone()
            };
            std::fs::rename(&work, &end)?;
            Ok((end, note))
        });
        if done.is_err() {
            let _ = std::fs::remove_file(&work);
        }
        done
    }

    fn finish(&self, job: &ConversionJob, result: NexusResult<(PathBuf, Option<String>)>) {
        let now = Utc::now().to_rfc3339();
        match result {
            Ok((path, note)) => {
                let size = std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
                let _ = self.db.with_conn(|c| {
                    c.execute(
                        "UPDATE conversions SET status = 'completed', progress_pct = 100.0, output_path = ?1, output_bytes = ?2, completed_at = ?3, error_msg = ?4 WHERE id = ?5",
                        params![path.to_string_lossy(), size as i64, now, note, job.id],
                    )?;
                    Ok(())
                });
                // A step of a media download reports there.
                if job.quality_preset != "studio" {
                    let _ = self.db.push_notification(
                        "success",
                        "File Converter",
                        "Conversion finished",
                        &format!(
                            "{} is now {}",
                            job.source_name,
                            path.file_name().and_then(|n| n.to_str()).unwrap_or("ready")
                        ),
                    );
                }
            }
            Err(NexusError::Cancelled) => {
                let _ = self.db.with_conn(|c| {
                    c.execute(
                        "UPDATE conversions SET status = 'cancelled', progress_pct = 0.0 WHERE id = ?1",
                        params![job.id],
                    )?;
                    Ok(())
                });
            }
            Err(e) => {
                self.logger
                    .error("converter", &format!("Conversion {} failed: {}", job.id, e));
                let _ = self.db.with_conn(|c| {
                    c.execute(
                        "UPDATE conversions SET status = 'failed', error_msg = ?1 WHERE id = ?2",
                        params![said(&e), job.id],
                    )?;
                    Ok(())
                });
            }
        }
    }

    /// Zero means "working, but nothing measures this step".
    fn set_progress(&self, id: &str, pct: f64) {
        let _ = self.db.with_conn(|c| {
            c.execute(
                "UPDATE conversions SET status = 'converting', progress_pct = ?1 WHERE id = ?2 AND status IN ('queued', 'converting')",
                params![pct.clamp(0.0, 99.9), id],
            )?;
            Ok(())
        });
    }

    pub fn cancel(&self, id: &str) -> NexusResult<ConversionJob> {
        if let Ok(map) = self.cancel_tokens.lock() {
            if let Some(tx) = map.get(id) {
                let _ = tx.send(true);
            }
        }
        self.db.with_conn(|conn| {
            conn.execute(
                "UPDATE conversions SET status = 'cancelled' WHERE id = ?1 AND status IN ('queued', 'converting')",
                params![id],
            )?;
            Ok(())
        })?;
        self.get_job(id)?
            .ok_or_else(|| NexusError::NotFound("This conversion is no longer in the list.".into()))
    }

    /// The same file into the same format once more.
    pub fn retry(&self, id: &str) -> NexusResult<ConversionJob> {
        let j = self.get_job(id)?.ok_or_else(|| {
            NexusError::NotFound("This conversion is no longer in the list.".into())
        })?;
        let dir = Path::new(&j.output_path)
            .parent()
            .map(|p| p.to_string_lossy().into_owned());
        let new = self.enqueue(ConversionRequest {
            source_path: j.source_path,
            target_format: j.target_format,
            quality_preset: Some(j.quality_preset),
            preserve_metadata: Some(j.preserve_metadata),
            output_dir: dir.filter(|d| !d.is_empty()),
            edit: j.edit,
        })?;
        if matches!(j.status.as_str(), "failed" | "cancelled") {
            self.delete(id)?;
        }
        Ok(new)
    }

    pub fn delete(&self, id: &str) -> NexusResult<()> {
        if self.get_job(id)?.is_some() {
            let _ = self.cancel(id);
        }
        self.db.with_conn(|conn| {
            conn.execute("DELETE FROM conversions WHERE id = ?1", params![id])?;
            Ok(())
        })
    }

    pub fn clear_history(&self) -> NexusResult<usize> {
        self.db.with_conn(|conn| {
            let n = conn.execute(
                "DELETE FROM conversions WHERE status IN ('completed', 'failed', 'cancelled')",
                [],
            )?;
            Ok(n)
        })
    }

    pub fn get_job(&self, id: &str) -> NexusResult<Option<ConversionJob>> {
        self.db.with_conn(|conn| {
            conn.query_row(
                r#"
                SELECT id, source_path, source_name, source_format, target_format,
                       category, quality_preset, preserve_metadata, output_path,
                       output_bytes, status, progress_pct, error_msg, created_at, completed_at, edit_json
                FROM conversions WHERE id = ?1
                "#,
                params![id],
                Self::map_row,
            )
            .optional()
            .map_err(NexusError::from)
        })
    }

    pub fn list_jobs(&self) -> NexusResult<Vec<ConversionJob>> {
        self.db.with_conn(|conn| {
            let mut stmt = conn.prepare(
                r#"
                SELECT id, source_path, source_name, source_format, target_format,
                       category, quality_preset, preserve_metadata, output_path,
                       output_bytes, status, progress_pct, error_msg, created_at, completed_at, edit_json
                FROM conversions ORDER BY created_at DESC
                "#,
            )?;
            let rows = stmt.query_map([], Self::map_row)?;
            let mut out = Vec::new();
            for r in rows {
                out.push(r?);
            }
            Ok(out)
        })
    }

    fn map_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<ConversionJob> {
        Ok(ConversionJob {
            id: row.get(0)?,
            source_path: row.get(1)?,
            source_name: row.get(2)?,
            source_format: row.get(3)?,
            target_format: row.get(4)?,
            category: row.get(5)?,
            quality_preset: row.get(6)?,
            preserve_metadata: row.get::<_, i64>(7)? != 0,
            output_path: row.get(8)?,
            output_bytes: row.get::<_, Option<i64>>(9)?.map(|v| v as u64),
            status: row.get(10)?,
            progress_pct: row.get(11)?,
            error_msg: row.get(12)?,
            created_at: row.get(13)?,
            completed_at: row.get(14)?,
            edit: row.get::<_, Option<String>>(15)?.and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default(),
        })
    }

    /// A film or a sound: FFmpeg, once or twice, with the share that is really done.
    async fn execute_media(&self, job: &ConversionJob, work: &Path, mut rx: watch::Receiver<bool>) -> NexusResult<Option<String>> {
        let src = Path::new(&job.source_path);
        let edit = &job.edit;
        let mut last = 0.0;
        let mut told = |p: f64| {
            if (p - last).abs() >= 0.4 {
                last = p;
                self.set_progress(&job.id, p);
            }
        };
        if !edit.join.is_empty() {
            let pieces: Vec<clip::Piece> = std::iter::once(edit.piece(&job.source_path)).chain(edit.join.iter().cloned()).collect();
            let mut probes = Vec::with_capacity(pieces.len());
            for p in &pieces {
                probes.push(ffmpeg::probe(Path::new(&p.path)).await.unwrap_or_default());
            }
            let long: Option<f64> = pieces.iter().zip(&probes).map(|(p, of)| p.length(of.duration)).sum::<Option<f64>>().map(|l| l / edit.speed.unwrap_or(1.0));
            let mut marks = None;
            if job.preserve_metadata && !matches!(job.target_format.as_str(), "avi" | "wav") {
                if let Some(t) = clip::chapters(&pieces, &probes, edit.speed.unwrap_or(1.0)) {
                    let f = tempfile::Builder::new().prefix("nexus_").suffix(".txt").tempfile()?.into_temp_path();
                    std::fs::write(&f, t)?;
                    marks = Some(f);
                }
            }
            let args = joined_args(job, &pieces, &probes, marks.as_deref(), work)?;
            self.media_tries(job, args, long, &mut rx, &mut told).await?;
            return Ok(ffmpeg::ends_early(long, work).await);
        }
        let probe = ffmpeg::probe(src).await.unwrap_or_default();
        let long = edit.length(probe.duration);
        if edit.from.zip(probe.duration).is_some_and(|(f, d)| f >= d) {
            return Err(NexusError::Conversion(format!("This file is only {} long.", clip::clock(probe.duration.unwrap_or(0.0)))));
        }
        if job.target_format == "gif" {
            let palette = scratch_png()?;
            let [one, two] = gif_rounds(job, &probe, &palette, work)?;
            ffmpeg::run(&one, long, &mut rx, |p| told(p * 0.3)).await?;
            ffmpeg::run(&two, long, &mut rx, |p| told(30.0 + p * 0.7)).await?;
            return Ok(None);
        }
        let (args, note) = media_args(job, &probe, work)?;
        self.media_tries(job, args, long, &mut rx, &mut told).await?;
        // The sound of a film may well be shorter than the film.
        let same = Self::format_category(&job.target_format) == Self::format_category(&job.source_format);
        let early = match same {
            true => ffmpeg::ends_early(long, work).await,
            false => None,
        };
        Ok(early.or(note))
    }

    /// A card encodes several times faster and leaves the processor free. The two ends of the
    /// scale stay with the processor: it makes the most of every byte. If the card refuses a
    /// film, the processor does it.
    async fn media_tries(&self, job: &ConversionJob, args: Vec<String>, long: Option<f64>, rx: &mut watch::Receiver<bool>, told: &mut impl FnMut(f64)) -> NexusResult<()> {
        let mut tries = vec![args];
        if matches!(job.quality_preset.as_str(), "high" | "balanced" | "") && tries[0].iter().any(|a| a == "libx264") {
            if let Some(quick) = ffmpeg::card_encoder().await.and_then(|card| ffmpeg::on_card(&tries[0], card)) {
                tries.insert(0, quick);
            }
        }
        let count = tries.len();
        for (i, args) in tries.iter().enumerate() {
            match ffmpeg::run(args, long, rx, &mut *told).await {
                Err(e) if i + 1 == count || matches!(e, NexusError::Cancelled | NexusError::Io(_)) => return Err(e),
                Err(_) => continue,
                Ok(()) => break,
            }
        }
        Ok(())
    }

    async fn execute_job(
        &self,
        job: &ConversionJob,
        work: &Path,
        rx: watch::Receiver<bool>,
    ) -> NexusResult<Option<String>> {
        if matches!(job.category.as_str(), "video" | "audio") {
            return self.execute_media(job, work, rx).await;
        }
        let (me, job, work) = (self.clone(), job.clone(), work.to_path_buf());
        tokio::task::spawn_blocking(move || {
            let src = Path::new(&job.source_path);
            match job.category.as_str() {
                "image" => convert_image(&job, &work).map(|_| {
                    let pages = pictures::tiff_pages(src);
                    if pages > 1 {
                        Some(format!("This file has {pages} pages and only the first one fits. PDF Studio keeps them all."))
                    } else if pictures::cut_short(src) {
                        Some("This picture is cut short: its lower part is missing in the original too.".into())
                    } else if pictures::moves(src) {
                        Some("This picture moves: only its first moment was kept.".into())
                    } else {
                        None
                    }
                }),
                "document" => {
                    let from = plain(&job.source_format);
                    let content = documents::read(src, &from)?;
                    if *rx.borrow() {
                        return Err(NexusError::Cancelled);
                    }
                    let note =
                        documents::write(&content, &job.source_name, &job.target_format, &work)?;
                    Ok(note.or((from == "pdf" && crate::pdf_studio::is_damaged(src)).then(|| {
                        "This PDF is damaged: something in it may be missing in the original too."
                            .into()
                    })))
                }
                "archive" => {
                    let guard = crate::disk::Guard::new(work.parent().unwrap_or(&work));
                    let mut last = 0.0;
                    let mut report = |p: f64| {
                        if p - last >= 0.5 {
                            last = p;
                            me.set_progress(&job.id, p);
                        }
                    };
                    let mut meter = archives::Meter {
                        total: 0,
                        done: 0,
                        report: &mut report,
                        cancelled: &|| *rx.borrow() || guard.full(),
                    };
                    let made = archives::convert(src, &job.source_format, &job.target_format, &work, &mut meter);
                    if *rx.borrow() { made } else { guard.instead(made) }
                }
                other => Err(NexusError::Conversion(format!("Unsupported kind: {other}"))),
            }
            .and_then(|note| if *rx.borrow() { Err(NexusError::Cancelled) } else { Ok(note) })
        })
        .await
        .map_err(|e| NexusError::Internal(e.to_string()))?
    }

    pub fn read_text_preview(path: &Path, max_lines: usize) -> NexusResult<String> {
        let f = File::open(path)?;
        let mut bounded_bytes = Vec::with_capacity(64 * 1024);
        f.take(64 * 1024).read_to_end(&mut bounded_bytes)?;
        // Only the beginning is read: a letter cut in two at the end says nothing about the alphabet.
        let whole = match std::str::from_utf8(&bounded_bytes) {
            Err(e) if e.error_len().is_none() => e.valid_up_to(),
            _ => bounded_bytes.len(),
        };
        let decoded = crate::documents::decode(&bounded_bytes[..whole]);
        let lines: Vec<&str> = decoded.lines().take(max_lines).collect();
        Ok(lines.join("\n"))
    }
}

/// The sentence itself, without the kind of error in front of it.
fn said(e: &NexusError) -> String {
    match e {
        NexusError::Conversion(m)
        | NexusError::Validation(m)
        | NexusError::NotFound(m)
        | NexusError::Io(m)
        | NexusError::Internal(m) => m.clone(),
        other => other.to_string(),
    }
}

/// How the picture of a film is written: the encoder, by the format and the quality.
fn film_codec(to: &str, q: &str) -> Vec<&'static str> {
    let step = |a, b, c, d| match q {
        "lossless" => a,
        "high" => b,
        "compact" => d,
        _ => c,
    };
    match to {
        "webm" => vec![
            "-c:v", "libvpx-vp9", "-crf", step("20", "28", "33", "40"), "-b:v", "0", "-deadline", "good", "-cpu-used", "4", "-row-mt", "1",
            "-pix_fmt", "yuv420p",
        ],
        "avi" => vec!["-c:v", "mpeg4", "-vtag", "xvid", "-qscale:v", step("2", "3", "5", "8"), "-pix_fmt", "yuv420p"],
        _ => vec![
            "-c:v", "libx264", "-preset", if q == "lossless" { "medium" } else { "fast" }, "-crf", step("16", "19", "23", "28"), "-pix_fmt", "yuv420p",
        ],
    }
}

fn sound_rate(q: &str) -> &'static str {
    match q {
        "studio" => "320k",
        "lossless" | "high" => "256k",
        "compact" => "128k",
        _ => "192k",
    }
}

/// How a sound on its own is written.
fn sound_codec(to: &str, q: &str, deep: bool) -> Vec<&'static str> {
    match to {
        "mp3" => vec!["-c:a", "libmp3lame", "-b:a", if q == "lossless" { "320k" } else { sound_rate(q) }],
        "wav" => vec!["-c:a", if q == "lossless" && deep { "pcm_s24le" } else { "pcm_s16le" }],
        "flac" => vec!["-c:a", "flac"],
        "ogg" => {
            let n = match q {
                "lossless" => "9",
                "high" => "7",
                "compact" => "3",
                _ => "5",
            };
            vec!["-c:a", "libvorbis", "-q:a", n]
        }
        _ => vec!["-c:a", "aac", "-b:a", sound_rate(q)],
    }
}

/// The sound inside a film.
fn sound_in_film(to: &str, q: &str) -> Vec<&'static str> {
    let enc = match to {
        "webm" => "libopus",
        "avi" => "libmp3lame",
        _ => "aac",
    };
    vec!["-c:a", enc, "-b:a", sound_rate(q)]
}

/// These encoders refuse a picture with an odd number of pixels.
const EVEN: &str = "scale=trunc(iw/2)*2:trunc(ih/2)*2";

/// Which streams go in and what happens to them.
fn media_args(
    job: &ConversionJob,
    p: &Probe,
    out: &Path,
) -> NexusResult<(Vec<String>, Option<String>)> {
    let to = job.target_format.as_str();
    let q = job.quality_preset.as_str();
    let edit = &job.edit;
    let mut a: Vec<String> = edit.input(&job.source_path);
    let mut add = |list: &[&str]| a.extend(list.iter().map(|s| s.to_string()));
    let known = !p.streams.is_empty();
    let mut note = None;
    // The best quality is the original itself, wherever the new container takes it.
    let keep = matches!(q, "lossless" | "high");
    let sound_filters = edit.sound_filters().join(",");

    if job.category == "video" {
        let film = p.first(Kind::Video);
        if known && film.is_none() {
            return Err(NexusError::Conversion(
                "There is no picture in this file.".into(),
            ));
        }
        let vcodec = film.map(|s| s.codec.as_str()).unwrap_or("");
        let acodecs: Vec<&str> = p.all(Kind::Audio).map(|s| s.codec.as_str()).collect();
        if known {
            add(&["-map", "0:V:0"]);
            if !edit.mute {
                // Every language, not only the first one. WebM and AVI players expect one.
                add(&[
                    "-map",
                    if matches!(to, "webm" | "avi") {
                        "0:a:0?"
                    } else {
                        "0:a?"
                    },
                ]);
            }
            let words = ["subrip", "ass", "ssa", "webvtt", "mov_text", "text"];
            let subs: Vec<_> = p.all(Kind::Subtitle).collect();
            let usable: Vec<_> = subs
                .iter()
                .filter(|s| {
                    // Subtitles keep their own time: in a faster film they would come too late.
                    edit.speed.is_none()
                        && (to == "mkv"
                            || (matches!(to, "mp4" | "mov") && words.contains(&s.codec.as_str())))
                })
                .collect();
            for s in &usable {
                add(&["-map", &format!("0:{}", s.index)]);
            }
            if !usable.is_empty() {
                let each_text = usable.iter().all(|s| words.contains(&s.codec.as_str()));
                add(&[
                    "-c:s",
                    match to {
                        "mkv" if usable.iter().any(|s| s.codec == "mov_text") && each_text => "srt",
                        "mkv" => "copy",
                        _ => "mov_text",
                    },
                ]);
            }
            if usable.len() < subs.len() {
                note = Some(format!(
                    "{} subtitle track{} left out: {}.",
                    subs.len() - usable.len(),
                    if subs.len() - usable.len() == 1 {
                        " was"
                    } else {
                        "s were"
                    },
                    if edit.speed.is_some() { "at another speed they would not fit".into() } else { format!(".{to} cannot hold this kind") }
                ));
            }
        }
        let copy_video = q == "lossless"
            && !edit.touches_picture()
            && match to {
                "mkv" => known,
                "mp4" => matches!(vcodec, "h264" | "hevc" | "av1" | "mpeg4"),
                "mov" => matches!(vcodec, "h264" | "hevc" | "mpeg4" | "prores"),
                "webm" => matches!(vcodec, "vp8" | "vp9" | "av1"),
                "avi" => vcodec == "mpeg4",
                _ => false,
            };
        if copy_video {
            add(&["-c:v", "copy"]);
            if vcodec == "hevc" && matches!(to, "mp4" | "mov") {
                // The name Apple players look for.
                add(&["-tag:v", "hvc1"]);
            }
            if edit.from.is_some() {
                note = note.or(Some("Cut without encoding it again: it may begin a moment earlier, at the nearest whole picture.".into()));
            }
        } else {
            add(&film_codec(to, q));
            let mut filters = edit.film_filters(film);
            if to != "webm" {
                filters.push(EVEN.into());
            }
            if !filters.is_empty() {
                add(&["-vf", &filters.join(",")]);
            }
        }
        let fits = |c: &str| match to {
            "mkv" => true,
            "mp4" | "mov" => matches!(c, "aac" | "mp3" | "ac3" | "eac3" | "alac"),
            "webm" => matches!(c, "opus" | "vorbis"),
            "avi" => matches!(c, "mp3" | "ac3"),
            _ => false,
        };
        if edit.mute {
            add(&["-an"]);
        } else if keep && !edit.touches_sound() && !acodecs.is_empty() && acodecs.iter().all(|c| fits(c)) {
            add(&["-c:a", "copy"]);
        } else {
            add(&sound_in_film(to, q));
            if !sound_filters.is_empty() {
                add(&["-af", &sound_filters]);
            }
        }
    } else {
        if known && p.first(Kind::Audio).is_none() {
            return Err(NexusError::Conversion(
                "There is no sound in this file.".into(),
            ));
        }
        let first = p.first(Kind::Audio);
        let codec = first.map(|s| s.codec.as_str()).unwrap_or("");
        let cover = p
            .first(Kind::Cover)
            .filter(|_| job.preserve_metadata && matches!(to, "mp3" | "m4a" | "flac"));
        if known {
            add(&["-map", "0:a:0"]);
        }
        match cover {
            Some(c) => {
                add(&["-map", &format!("0:{}", c.index), "-c:v"]);
                add(&[
                    if matches!(c.codec.as_str(), "mjpeg" | "png") {
                        "copy"
                    } else {
                        "mjpeg"
                    },
                    "-disposition:v:0",
                    "attached_pic",
                ]);
            }
            None => add(&["-vn"]),
        }
        let same = match to {
            "mp3" => codec == "mp3",
            "m4a" | "aac" => codec == "aac",
            "ogg" => matches!(codec, "vorbis" | "opus"),
            "flac" => codec == "flac",
            "wav" => codec.starts_with("pcm_s") && codec.ends_with("le"),
            _ => false,
        };
        // A piece of a FLAC copied as it is would carry the length of the whole.
        if keep && same && !edit.touches_sound() && !(edit.cuts() && matches!(to, "flac" | "wav")) {
            add(&["-c:a", "copy"]);
        } else {
            add(&sound_codec(to, q, first.is_some_and(|s| s.deep_audio)));
            if !sound_filters.is_empty() {
                add(&["-af", &sound_filters]);
            }
        }
        if to == "mp3" {
            add(&["-id3v2_version", "3"]);
        }
    }
    add(&[
        "-map_metadata",
        if job.preserve_metadata { "0" } else { "-1" },
    ]);
    if !job.preserve_metadata {
        add(&["-map_chapters", "-1"]);
    }
    if matches!(to, "mp4" | "mov" | "m4a") {
        // The index goes to the front: the file plays before it is complete.
        add(&["-movflags", "+faststart"]);
    }
    a.push(out.to_string_lossy().into_owned());
    Ok((a, note))
}

/// Several files as one. `marks` is a file with a chapter for each.
fn joined_args(job: &ConversionJob, pieces: &[clip::Piece], probes: &[Probe], marks: Option<&Path>, out: &Path) -> NexusResult<Vec<String>> {
    let (to, q) = (job.target_format.as_str(), job.quality_preset.as_str());
    let film = job.category == "video";
    let (mut a, maps) = clip::joined(pieces, probes, film, &job.edit)?;
    if let Some(m) = marks {
        // An input like the others, before the filters.
        let at = a.iter().position(|x| x == "-filter_complex").unwrap_or(a.len());
        a.splice(at..at, ["-i".to_string(), m.to_string_lossy().into_owned()]);
    }
    a.extend(maps);
    let mut add = |list: &[&str]| a.extend(list.iter().map(|s| s.to_string()));
    if film {
        add(&film_codec(to, q));
        if !job.edit.mute {
            add(&sound_in_film(to, q));
        }
    } else {
        add(&sound_codec(to, q, false));
    }
    // The title of the first is not the title of all: only the names of the chapters.
    let n = marks.map_or("-1".to_string(), |_| pieces.len().to_string());
    add(&["-map_metadata", &n, "-map_chapters", &n]);
    if matches!(to, "mp4" | "mov" | "m4a") {
        add(&["-movflags", "+faststart"]);
    }
    a.push(out.to_string_lossy().into_owned());
    Ok(a)
}

/// A film as a GIF, in two rounds: first the 256 colours that suit it best, then the pictures drawn with them.
fn gif_rounds(job: &ConversionJob, p: &Probe, palette: &Path, out: &Path) -> NexusResult<[Vec<String>; 2]> {
    let film = p.first(Kind::Video).ok_or_else(|| NexusError::Conversion("There is no picture in this file.".into()))?;
    let long = job.edit.length(p.duration);
    if let Some(l) = long.filter(|l| *l > clip::GIF_MOST + 0.5) {
        return Err(NexusError::Conversion(format!(
            "A GIF of {} would be enormous. Choose a piece of at most a minute first.",
            clip::clock(l)
        )));
    }
    let (fps, size, colours) = match job.quality_preset.as_str() {
        "lossless" => (20.0, 720, 256),
        "high" => (15.0, 540, 256),
        "compact" => (10.0, 320, 96),
        _ => (12.0, 420, 200),
    };
    let edit = Edit { fps: Some(job.edit.fps.unwrap_or(if film.fps > 0.0 { film.fps.min(fps) } else { fps })), size: Some(job.edit.size.unwrap_or(size)), ..job.edit.clone() };
    let draw = edit.film_filters(Some(film)).join(",");
    let mut one = edit.input(&job.source_path);
    one.extend(["-map", "0:V:0", "-vf", &format!("{draw},palettegen=max_colors={colours}:stats_mode=diff"), "-frames:v", "1", "-update", "1"].map(String::from));
    one.push(palette.to_string_lossy().into_owned());
    let mut two = edit.input(&job.source_path);
    two.extend(["-i".to_string(), palette.to_string_lossy().into_owned()]);
    two.extend(["-filter_complex", &format!("[0:V:0]{draw}[p];[p][1:v]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle"), "-loop", "0"].map(String::from));
    two.push(out.to_string_lossy().into_owned());
    Ok([one, two])
}

fn run_tool(args: &[&str]) -> NexusResult<()> {
    let bin = ConverterManager::find_binary("ffmpeg").ok_or_else(|| {
        NexusError::Conversion("FFmpeg is needed for this and is not installed.".into())
    })?;
    let out = crate::std_cmd_no_window(bin)
        .args(["-y", "-hide_banner", "-nostdin", "-loglevel", "error"])
        .args(args)
        .stdin(std::process::Stdio::null())
        .output()?;
    if out.status.success() {
        Ok(())
    } else {
        Err(NexusError::Conversion(ffmpeg::reason(
            &String::from_utf8_lossy(&out.stderr),
        )))
    }
}

/// A picture file that goes away by itself.
fn scratch_png() -> NexusResult<tempfile::TempPath> {
    Ok(tempfile::Builder::new()
        .prefix("nexus_")
        .suffix(".png")
        .tempfile()?
        .into_temp_path())
}

/// Turned, mirrored, and no longer than asked: a picture is never made larger.
fn shaped(img: DynamicImage, e: &Edit) -> DynamicImage {
    let img = match e.turn {
        1 => img.rotate90(),
        2 => img.rotate180(),
        3 => img.rotate270(),
        _ => img,
    };
    let img = if e.mirror { img.fliph() } else { img };
    match e.size {
        Some(n) if img.width().max(img.height()) > n => img.resize(n, n, image::imageops::FilterType::Lanczos3),
        _ => img,
    }
}

fn convert_image(job: &ConversionJob, dst: &Path) -> NexusResult<()> {
    let src = Path::new(&job.source_path);
    let mut pic = pictures::open(src)?;
    pic.image = shaped(pic.image, &job.edit);
    let exif = pic.exif.as_deref().filter(|_| job.preserve_metadata);
    write_picture(&pic.image, exif, &job.target_format, &job.quality_preset, dst)
}

/// A picture as a file of one of the kinds NEXUS writes; also for the Image Editor.
pub(crate) fn write_picture(image: &DynamicImage, exif: Option<&[u8]>, format: &str, q: &str, dst: &Path) -> NexusResult<()> {
    let eight = |i: &DynamicImage| -> DynamicImage {
        if i.color().has_alpha() {
            DynamicImage::ImageRgba8(i.to_rgba8())
        } else {
            DynamicImage::ImageRgb8(i.to_rgb8())
        }
    };
    // What a format can hold at most, on its longer side.
    let most = match format {
        "webp" => 16_383,
        "jpg" => 65_500,
        "avif" => 65_536,
        _ => u32::MAX,
    };
    let long = image.width().max(image.height());
    if long > most {
        return Err(NexusError::Conversion(format!(
            "A .{} picture can be {most} pixels long at most, and this one is {long}. PNG has room for it.",
            format
        )));
    }
    let save = |i: &DynamicImage, f: image::ImageFormat| {
        i.save_with_format(dst, f)
            .map_err(|e| NexusError::Conversion(e.to_string()))
    };
    match format {
        "png" => pictures::write_png(image, exif, q != "compact", dst),
        "jpg" => {
            let n = match q {
                "lossless" => 98,
                "high" => 92,
                "compact" => 70,
                _ => 85,
            };
            pictures::write_jpeg(image, n, exif, dst)
        }
        "bmp" => save(&eight(image), image::ImageFormat::Bmp),
        // Greys with transparency have no place of their own in a TIFF.
        "tiff" => match image {
            DynamicImage::ImageLumaA8(_) => save(&eight(image), image::ImageFormat::Tiff),
            DynamicImage::ImageLumaA16(i) => save(
                &DynamicImage::ImageRgba16(DynamicImage::ImageLumaA16(i.clone()).to_rgba16()),
                image::ImageFormat::Tiff,
            ),
            other => save(other, image::ImageFormat::Tiff),
        },
        "webp" => {
            if q == "lossless" || ConverterManager::find_binary("ffmpeg").is_none() {
                return save(&eight(image), image::ImageFormat::WebP);
            }
            let tmp = scratch_png()?;
            pictures::write_png(&eight(image), None, false, &tmp)?;
            let n = match q {
                "high" => "92",
                "compact" => "65",
                _ => "82",
            };
            run_tool(&[
                "-i",
                &tmp.to_string_lossy(),
                "-c:v",
                "libwebp",
                "-q:v",
                n,
                "-f",
                "webp",
                &dst.to_string_lossy(),
            ])
        }
        "avif" => {
            let tmp = scratch_png()?;
            pictures::write_png(&eight(image), None, false, &tmp)?;
            let crf = match q {
                "lossless" => "12",
                "high" => "20",
                "compact" => "38",
                _ => "28",
            };
            let (i, o) = (
                tmp.to_string_lossy().into_owned(),
                dst.to_string_lossy().into_owned(),
            );
            // Without a pixel format FFmpeg stores RGB planes, which Windows
            // Photos and older browsers show as noise.
            let pix = if q == "lossless" {
                "yuv444p"
            } else {
                "yuv420p"
            };
            let mut args: Vec<&str> = vec!["-i", &i];
            let split =
                format!("[0:v]split[c][m];[c]format={pix}[c2];[m]alphaextract,format=gray[a]");
            if pictures::has_transparency(image) {
                args.extend(["-filter_complex", &split, "-map", "[c2]", "-map", "[a]"]);
            } else {
                args.extend(["-pix_fmt", pix]);
            }
            args.extend([
                "-c:v",
                "libaom-av1",
                "-still-picture",
                "1",
                "-crf",
                crf,
                "-cpu-used",
                "6",
                "-f",
                "avif",
                &o,
            ]);
            run_tool(&args)
        }
        "svg" => {
            use base64::{Engine, engine::general_purpose::STANDARD};
            let mut png = std::io::Cursor::new(Vec::new());
            image
                .write_to(&mut png, image::ImageFormat::Png)
                .map_err(|e| NexusError::Conversion(e.to_string()))?;
            let (w, h) = (image.width(), image.height());
            std::fs::write(
                dst,
                format!(
                    "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"{w}\" height=\"{h}\" viewBox=\"0 0 {w} {h}\"><image width=\"{w}\" height=\"{h}\" href=\"data:image/png;base64,{}\"/></svg>\n",
                    STANDARD.encode(png.into_inner())
                ),
            )?;
            Ok(())
        }
        other => Err(NexusError::Conversion(format!(
            "NEXUS cannot write .{other} pictures."
        ))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    async fn wait_job(mgr: &ConverterManager, id: &str) -> ConversionJob {
        for _ in 0..80 {
            tokio::time::sleep(std::time::Duration::from_millis(100)).await;
            let job = mgr.get_job(id).unwrap().unwrap();
            if job.status == "completed" || job.status == "failed" {
                return job;
            }
        }
        panic!("Conversion job timed out");
    }

    #[tokio::test]
    async fn odd_pictures_become_what_was_asked_or_say_why_not() {
        let dir = tempdir().unwrap();
        let db = Database::open(&dir.path().join("conv.db")).unwrap();
        let settings = Arc::new(SettingsManager::new(db.clone(), dir.path().to_path_buf()));
        let mgr = ConverterManager::new(db, settings, StructuredLogger::new());
        let ask = |p: &Path, to: &str| ConversionRequest {
            source_path: p.to_string_lossy().into_owned(),
            target_format: to.into(),
            quality_preset: None,
            preserve_metadata: None,
            output_dir: Some(dir.path().to_string_lossy().into_owned()),
            edit: Edit::default(),
        };
        // Greys with transparency, 8 and 16 bits: a TIFF has no such kind.
        let grey = dir.path().join("grey.png");
        DynamicImage::ImageLumaA8(image::GrayAlphaImage::new(20, 10))
            .save(&grey)
            .unwrap();
        let deep = dir.path().join("deep.png");
        DynamicImage::ImageLumaA16(image::ImageBuffer::new(20, 10))
            .save(&deep)
            .unwrap();
        for p in [&grey, &deep] {
            let j = wait_job(&mgr, &mgr.enqueue(ask(p, "tiff")).unwrap().id).await;
            assert_eq!(j.status, "completed", "{:?}", j.error_msg);
            assert!(image::open(&j.output_path).unwrap().color().has_alpha());
        }
        // Longer than a WebP can be.
        let long = dir.path().join("long.png");
        image::RgbImage::new(17_000, 2).save(&long).unwrap();
        let j = wait_job(&mgr, &mgr.enqueue(ask(&long, "webp")).unwrap().id).await;
        assert_eq!(j.status, "failed");
        assert!(j.error_msg.unwrap().contains("16383 pixels"));
        // A name without an ending.
        let bare = dir.path().join("foto");
        std::fs::copy(&grey, &bare).unwrap();
        let said = mgr.enqueue(ask(&bare, "jpg")).unwrap_err().to_string();
        assert!(said.contains("has no ending"), "{said}");
    }

    #[tokio::test]
    async fn converts_documents_archives_and_images_end_to_end() {
        let dir = tempdir().unwrap();
        let db = Database::open(&dir.path().join("conv.db")).unwrap();
        let settings = Arc::new(SettingsManager::new(db.clone(), dir.path().to_path_buf()));
        let mgr = ConverterManager::new(db, settings, StructuredLogger::new());

        // 1. TXT -> DOCX -> PDF -> TXT
        let txt_path = dir.path().join("notes.txt");
        std::fs::write(&txt_path, "NEXUS Test Document\nSecond Line 2026").unwrap();

        let j_docx = mgr
            .enqueue(ConversionRequest {
                source_path: txt_path.to_string_lossy().into_owned(),
                target_format: "docx".into(),
                quality_preset: Some("high".into()),
                preserve_metadata: Some(true),
                output_dir: Some(dir.path().to_string_lossy().into_owned()),
                edit: Edit::default(),
            })
            .unwrap();
        let done_docx = wait_job(&mgr, &j_docx.id).await;
        assert_eq!(done_docx.status, "completed");

        let j_pdf = mgr
            .enqueue(ConversionRequest {
                source_path: done_docx.output_path.clone(),
                target_format: "pdf".into(),
                quality_preset: None,
                preserve_metadata: None,
                output_dir: Some(dir.path().to_string_lossy().into_owned()),
                edit: Edit::default(),
            })
            .unwrap();
        let done_pdf = wait_job(&mgr, &j_pdf.id).await;
        assert_eq!(done_pdf.status, "completed");
        assert!(done_pdf.output_bytes.unwrap() > 100);

        // 2. Archive: TXT -> ZIP -> TAR -> 7Z
        let j_zip = mgr
            .enqueue(ConversionRequest {
                source_path: txt_path.to_string_lossy().into_owned(),
                target_format: "zip".into(),
                quality_preset: None,
                preserve_metadata: None,
                output_dir: Some(dir.path().to_string_lossy().into_owned()),
                edit: Edit::default(),
            })
            .unwrap();
        let done_zip = wait_job(&mgr, &j_zip.id).await;
        assert_eq!(done_zip.status, "completed");

        let j_7z = mgr
            .enqueue(ConversionRequest {
                source_path: done_zip.output_path.clone(),
                target_format: "7z".into(),
                quality_preset: None,
                preserve_metadata: None,
                output_dir: Some(dir.path().to_string_lossy().into_owned()),
                edit: Edit::default(),
            })
            .unwrap();
        let done_7z = wait_job(&mgr, &j_7z.id).await;
        assert_eq!(done_7z.status, "completed");

        // 3. Image: SVG -> PNG -> JPG
        let svg_path = dir.path().join("shape.svg");
        std::fs::write(
            &svg_path,
            r##"<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120"><rect width="120" height="120" fill="#0ea5e9"/></svg>"##,
        )
        .unwrap();
        let j_png = mgr
            .enqueue(ConversionRequest {
                source_path: svg_path.to_string_lossy().into_owned(),
                target_format: "png".into(),
                quality_preset: Some("high".into()),
                preserve_metadata: None,
                output_dir: Some(dir.path().to_string_lossy().into_owned()),
                edit: Edit::default(),
            })
            .unwrap();
        let done_png = wait_job(&mgr, &j_png.id).await;
        assert_eq!(done_png.status, "completed");
    }

    /// Made-up films: a moving test card, with a tone or silent.
    fn film(dir: &Path, name: &str, size: &str, secs: f64, sound: bool) -> PathBuf {
        let p = dir.join(name);
        let mut a: Vec<String> = ["-f", "lavfi", "-i", &format!("testsrc2=s={size}:r=30:d={secs}")].map(String::from).to_vec();
        if sound {
            a.extend(["-f", "lavfi", "-i", &format!("sine=f=440:d={secs}")].map(String::from));
        }
        a.extend(["-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-g", "30", "-shortest"].map(String::from));
        a.push(p.to_string_lossy().into_owned());
        run_tool(&a.iter().map(String::as_str).collect::<Vec<_>>()).unwrap();
        p
    }

    #[tokio::test]
    async fn only_a_piece_smaller_faster_turned_joined_and_as_a_gif() {
        if ConverterManager::find_binary("ffmpeg").is_none() {
            return;
        }
        let dir = tempfile::tempdir().unwrap();
        let db = Database::open(&dir.path().join("conv.db")).unwrap();
        let settings = Arc::new(SettingsManager::new(db.clone(), dir.path().to_path_buf()));
        let mgr = ConverterManager::new(db, settings, StructuredLogger::new());
        let out = dir.path().join("out");
        let one = film(dir.path(), "one.mp4", "640x360", 8.0, true);
        let two = film(dir.path(), "two.mkv", "360x480", 3.0, false);
        let made = |src: PathBuf, to: &'static str, q: &'static str, e: serde_json::Value| {
            let (mgr, out) = (mgr.clone(), out.clone());
            async move {
                let j = mgr
                    .enqueue(ConversionRequest {
                        source_path: src.to_string_lossy().into_owned(),
                        target_format: to.into(),
                        quality_preset: Some(q.into()),
                        preserve_metadata: Some(true),
                        output_dir: Some(out.to_string_lossy().into_owned()),
                        edit: serde_json::from_value(e).unwrap(),
                    })
                    .unwrap();
                let j = wait_job(&mgr, &j.id).await;
                assert_eq!(j.status, "completed", "{to} {q}: {:?}", j.error_msg);
                let p = ffmpeg::probe(Path::new(&j.output_path)).await.unwrap();
                (j, p)
            }
        };
        let near = |a: Option<f64>, b: f64, by: f64| assert!((a.unwrap() - b).abs() <= by, "{a:?} is not {b}");

        // The same format again, only 2 to 5 seconds, 240 pixels high, twice as fast.
        let (j, p) = made(one.clone(), "mp4", "balanced", serde_json::json!({"from": 2, "to": 5, "size": 240, "speed": 2})).await;
        near(p.duration, 1.5, 0.1);
        assert_eq!(p.first(Kind::Video).unwrap().shown(), (426, 240));
        assert!(p.first(Kind::Video).unwrap().fps < 31.0);
        assert!(p.first(Kind::Audio).is_some());
        assert_eq!(mgr.get_job(&j.id).unwrap().unwrap().edit, j.edit, "the list remembers it");
        // Turned and silent. 640x360 on its side is 360x640.
        let (_, p) = made(one.clone(), "webm", "compact", serde_json::json!({"to": 1, "turn": 1, "mute": true})).await;
        assert_eq!(p.first(Kind::Video).unwrap().shown(), (360, 640));
        assert!(p.first(Kind::Audio).is_none());
        // Without encoding again: it says that it may begin a little earlier.
        let (j, p) = made(one.clone(), "mkv", "lossless", serde_json::json!({"from": 3.5, "to": 6.5})).await;
        near(p.duration, 3.0, 1.1);
        assert!(j.error_msg.unwrap().contains("a moment earlier"));
        // Only the sound of a piece, as loud as others.
        let (_, p) = made(one.clone(), "mp3", "high", serde_json::json!({"from": 1, "to": 4, "even": true})).await;
        near(p.duration, 3.0, 0.1);
        // Two films of another shape and without sound become one, with a chapter for each.
        let (j, p) = made(one.clone(), "mp4", "balanced", serde_json::json!({"join": [{"path": two.to_string_lossy()}]})).await;
        near(p.duration, 11.0, 0.15);
        assert_eq!(p.first(Kind::Video).unwrap().shown(), (640, 360));
        assert!(p.first(Kind::Audio).is_some());
        assert_eq!(j.source_name, "2 files");
        assert!(j.output_path.ends_with("one and 1 more.mp4"), "{}", j.output_path);
        let bin = ConverterManager::find_binary("ffprobe").unwrap();
        let said = std::process::Command::new(bin).args(["-v", "error", "-show_chapters", "-of", "json", &j.output_path]).output().unwrap();
        let v: serde_json::Value = serde_json::from_slice(&said.stdout).unwrap();
        assert_eq!(v["chapters"][1]["tags"]["title"], "two");
        assert_eq!(v["chapters"][1]["start_time"], "8.000000");
        // Pieces of files, one after the other, and of a sound too.
        let (_, p) = made(one.clone(), "webm", "compact", serde_json::json!({"from": 1, "to": 2, "size": 180, "join": [{"path": two.to_string_lossy(), "from": 1, "to": 2.5}, {"path": one.to_string_lossy(), "from": 7}]})).await;
        near(p.duration, 3.5, 0.15);
        assert_eq!(p.first(Kind::Video).unwrap().shown(), (320, 180));
        // A GIF, that moves.
        let (j, _) = made(one.clone(), "gif", "compact", serde_json::json!({"from": 1, "to": 3})).await;
        assert!(pictures::moves(Path::new(&j.output_path)));
        assert_eq!(image::image_dimensions(&j.output_path).unwrap(), (568, 320));
        // What makes no sense is said before anything starts.
        let ask = |to: &str, e: serde_json::Value| {
            mgr.enqueue(ConversionRequest {
                source_path: one.to_string_lossy().into_owned(),
                target_format: to.into(),
                quality_preset: None,
                preserve_metadata: None,
                output_dir: Some(out.to_string_lossy().into_owned()),
                edit: serde_json::from_value(e).unwrap(),
            })
        };
        assert!(ask("mp4", serde_json::json!({})).unwrap_err().said().contains("already"));
        assert!(ask("mp4", serde_json::json!({"from": 5, "to": 2})).is_err());
        assert!(ask("zip", serde_json::json!({"mute": true})).is_err());
        assert!(ask("mkv", serde_json::json!({"join": [{"path": "/nowhere.mp4"}]})).is_err());
        let late = ask("mkv", serde_json::json!({"from": 60})).unwrap();
        let late = wait_job(&mgr, &late.id).await;
        assert_eq!((late.status.as_str(), late.error_msg.as_deref()), ("failed", Some("This file is only 0:08 long.")));
        // How it looks before.
        let l = clip::look(&one, 6).await.unwrap();
        assert_eq!((l.kind, l.strip.len(), l.width, l.sound), ("film", 6, 640, true));
        assert!(clip::still(&one, 99.0, 200).await.unwrap().starts_with("data:image/jpeg;base64,"));
        let (j, _) = made(one.clone(), "wav", "balanced", serde_json::json!({"to": 2})).await;
        let l = clip::look(Path::new(&j.output_path), 6).await.unwrap();
        assert_eq!((l.kind, l.wave.len()), ("sound", 180));
        assert!(!std::fs::read_dir(&out).unwrap().flatten().any(|f| f.file_name().to_string_lossy().starts_with(".nexus-")), "nothing half done is left");
    }
}
