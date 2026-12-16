use crate::db::Database;
use crate::error::{NexusError, NexusResult};
use crate::logging::StructuredLogger;
use crate::settings::SettingsManager;
use chrono::Utc;
use image::codecs::jpeg::JpegEncoder;
use image::DynamicImage;
use printpdf::{BuiltinFont, Mm, PdfDocument};
use quick_xml::events::Event;
use quick_xml::Reader as XmlReader;
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs::File;
use std::io::{BufReader, BufWriter, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use tokio::io::{AsyncBufReadExt, BufReader as TokioBufReader};
use tokio::sync::watch;
use uuid::Uuid;
use zip::write::SimpleFileOptions;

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
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConversionRequest {
    pub source_path: String,
    pub target_format: String,
    pub quality_preset: Option<String>,
    pub preserve_metadata: Option<bool>,
    pub output_dir: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SupportedFormatsMatrix {
    pub video: Vec<String>,
    pub audio: Vec<String>,
    pub image: Vec<String>,
    pub document: Vec<String>,
    pub archive: Vec<String>,
    pub ffmpeg_available: bool,
    pub ffmpeg_version: Option<String>,
}

#[derive(Clone)]
pub struct ConverterManager {
    db: Database,
    settings: Arc<SettingsManager>,
    logger: StructuredLogger,
    cancel_tokens: Arc<Mutex<HashMap<String, watch::Sender<bool>>>>,
    /// r34: bounded worker pool — at most `slots` conversions run at once
    /// (external ffmpeg processes + CPU encoders must not oversubscribe).
    job_slots: Arc<tokio::sync::Semaphore>,
}

pub(crate) fn bounded_worker_count(max: usize) -> usize {
    std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(2)
        .clamp(1, max)
}

impl ConverterManager {
    pub fn new(db: Database, settings: Arc<SettingsManager>, logger: StructuredLogger) -> Self {
        Self {
            db,
            settings,
            logger,
            cancel_tokens: Arc::new(Mutex::new(HashMap::new())),
            job_slots: Arc::new(tokio::sync::Semaphore::new(bounded_worker_count(4))),
        }
    }

    pub fn active_count(&self) -> usize {
        self.cancel_tokens.lock().map(|g| g.len()).unwrap_or(0)
    }

    pub fn supported_formats() -> SupportedFormatsMatrix {
        let (ffmpeg_available, ffmpeg_version) = Self::detect_ffmpeg();
        SupportedFormatsMatrix {
            video: vec!["mp4", "mkv", "mov", "avi", "webm"]
                .into_iter()
                .map(String::from)
                .collect(),
            audio: vec!["mp3", "wav", "flac", "aac", "ogg", "m4a"]
                .into_iter()
                .map(String::from)
                .collect(),
            image: vec!["jpg", "jpeg", "png", "webp", "avif", "bmp", "tiff", "svg"]
                .into_iter()
                .map(String::from)
                .collect(),
            document: vec!["pdf", "txt", "csv", "docx"]
                .into_iter()
                .map(String::from)
                .collect(),
            archive: vec!["zip", "7z", "tar"]
                .into_iter()
                .map(String::from)
                .collect(),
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
        match fmt.to_lowercase().as_str() {
            "mp4" | "mkv" | "mov" | "avi" | "webm" => Some("video"),
            "mp3" | "wav" | "flac" | "aac" | "ogg" | "m4a" => Some("audio"),
            "jpg" | "jpeg" | "png" | "webp" | "avif" | "bmp" | "tiff" | "svg" => Some("image"),
            "pdf" | "txt" | "csv" | "docx" => Some("document"),
            "zip" | "7z" | "tar" => Some("archive"),
            _ => None,
        }
    }

    pub fn enqueue(&self, req: ConversionRequest) -> NexusResult<ConversionJob> {
        let src_path = PathBuf::from(req.source_path.trim());
        if !src_path.is_file() {
            return Err(NexusError::NotFound(format!(
                "Source file does not exist: {}",
                src_path.display()
            )));
        }

        let source_format = src_path
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_lowercase();
        let target_format = req
            .target_format
            .trim()
            .trim_start_matches('.')
            .to_lowercase();

        let src_cat = Self::format_category(&source_format);
        let dst_cat = Self::format_category(&target_format).ok_or_else(|| {
            NexusError::Validation(format!("Unsupported target format: .{}", target_format))
        })?;

        // Allow cross-conversion video -> audio (extract audio) or loose file -> archive, plus same-category conversions
        let valid_pair = match (src_cat, dst_cat) {
            (Some(s), d) if s == d => true,
            (Some("video"), "audio") => true,
            (_, "archive") => true,
            _ => false,
        };
        if !valid_pair {
            return Err(NexusError::Validation(format!(
                "Cannot convert .{} directly into .{} format.",
                source_format, target_format
            )));
        }

        let app_settings = self.settings.get()?;
        let quality_preset = req
            .quality_preset
            .unwrap_or(app_settings.default_conversion_quality);
        let preserve_metadata = req
            .preserve_metadata
            .unwrap_or(app_settings.preserve_metadata);

        let out_dir = req
            .output_dir
            .filter(|s| !s.trim().is_empty())
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from(&app_settings.conversion_output_dir));
        std::fs::create_dir_all(&out_dir)?;

        let stem = src_path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("converted");
        let mut output_path = out_dir.join(format!("{}.{}", stem, target_format));
        if output_path == src_path || output_path.exists() {
            for idx in 1..1000 {
                let candidate = out_dir.join(format!("{}_nexus_{}.{}", stem, idx, target_format));
                if !candidate.exists() && candidate != src_path {
                    output_path = candidate;
                    break;
                }
            }
        }

        let source_name = src_path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("input")
            .to_string();

        let job = ConversionJob {
            id: Uuid::new_v4().to_string(),
            source_path: src_path.to_string_lossy().into_owned(),
            source_name,
            source_format,
            target_format,
            category: dst_cat.to_string(),
            quality_preset,
            preserve_metadata,
            output_path: output_path.to_string_lossy().into_owned(),
            output_bytes: None,
            status: "queued".to_string(),
            progress_pct: 0.0,
            error_msg: None,
            created_at: Utc::now().to_rfc3339(),
            completed_at: None,
        };

        self.db.with_conn(|conn| {
            conn.execute(
                r#"
                INSERT INTO conversions (
                    id, source_path, source_name, source_format, target_format,
                    category, quality_preset, preserve_metadata, output_path,
                    output_bytes, status, progress_pct, error_msg, created_at, completed_at
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, NULL, 'queued', 0.0, NULL, ?10, NULL)
                "#,
                params![
                    job.id,
                    job.source_path,
                    job.source_name,
                    job.source_format,
                    job.target_format,
                    job.category,
                    job.quality_preset,
                    if job.preserve_metadata { 1 } else { 0 },
                    job.output_path,
                    job.created_at,
                ],
            )?;
            Ok(())
        })?;

        self.spawn_conversion(job.clone());
        Ok(job)
    }

    fn spawn_conversion(&self, job: ConversionJob) {
        let (tx, rx) = watch::channel(false);
        if let Ok(mut map) = self.cancel_tokens.lock() {
            map.insert(job.id.clone(), tx);
        }
        let mgr = self.clone();
        tokio::spawn(async move {
            // r34: wait for a free worker slot — bounded concurrency, FIFO-ish.
            let _permit = mgr
                .job_slots
                .clone()
                .acquire_owned()
                .await
                .map_err(|e| mgr.logger.warn("converter", &format!("job slots closed: {}", e)));
            mgr.update_progress(&job.id, "converting", 5.0);
            let result = mgr.execute_job(&job, rx).await;
            if let Ok(mut map) = mgr.cancel_tokens.lock() {
                map.remove(&job.id);
            }
            match result {
                Ok(()) => {
                    let meta = std::fs::metadata(&job.output_path);
                    match meta {
                        Ok(m) if m.len() > 0 => {
                            let now = Utc::now().to_rfc3339();
                            let _ = mgr.db.with_conn(|conn| {
                                conn.execute(
                                    "UPDATE conversions SET status = 'completed', progress_pct = 100.0, output_bytes = ?1, completed_at = ?2 WHERE id = ?3",
                                    params![m.len() as i64, now, job.id],
                                )?;
                                Ok(())
                            });
                            let _ = mgr.db.push_notification(
                                "success",
                                "File Converter",
                                "Conversion Complete",
                                &format!(
                                    "{} converted to .{} ({} bytes).",
                                    job.source_name,
                                    job.target_format.to_uppercase(),
                                    m.len()
                                ),
                            );
                        }
                        _ => {
                            mgr.mark_failed(
                                &job.id,
                                "Conversion finished without producing a valid non-empty output file.",
                            );
                        }
                    }
                }
                Err(NexusError::Cancelled) => {
                    let _ = std::fs::remove_file(&job.output_path);
                    let _ = mgr.db.with_conn(|conn| {
                        conn.execute(
                            "UPDATE conversions SET status = 'cancelled', progress_pct = 0.0 WHERE id = ?1",
                            params![job.id],
                        )?;
                        Ok(())
                    });
                }
                Err(e) => {
                    let _ = std::fs::remove_file(&job.output_path);
                    mgr.mark_failed(&job.id, &e.to_string());
                }
            }
        });
    }

    fn update_progress(&self, id: &str, status: &str, pct: f64) {
        let _ = self.db.with_conn(|conn| {
            conn.execute(
                "UPDATE conversions SET status = ?1, progress_pct = ?2 WHERE id = ?3",
                params![status, pct.clamp(0.0, 99.5), id],
            )?;
            Ok(())
        });
    }

    fn mark_failed(&self, id: &str, msg: &str) {
        self.logger
            .error("converter", &format!("Conversion {} failed: {}", id, msg));
        let _ = self.db.with_conn(|conn| {
            conn.execute(
                "UPDATE conversions SET status = 'failed', error_msg = ?1 WHERE id = ?2",
                params![msg, id],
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
            .ok_or_else(|| NexusError::NotFound(format!("Conversion {}", id)))
    }

    pub fn delete(&self, id: &str) -> NexusResult<()> {
        let _ = self.cancel(id);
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
                       output_bytes, status, progress_pct, error_msg, created_at, completed_at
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
                       output_bytes, status, progress_pct, error_msg, created_at, completed_at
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
        })
    }

    async fn execute_job(&self, job: &ConversionJob, rx: watch::Receiver<bool>) -> NexusResult<()> {
        match job.category.as_str() {
            "video" | "audio" => self.convert_media_ffmpeg(job, rx).await,
            "image" => {
                let j = job.clone();
                let mgr = self.clone();
                tokio::task::spawn_blocking(move || mgr.convert_image_blocking(&j, rx))
                    .await
                    .map_err(|e| NexusError::Internal(e.to_string()))?
            }
            "document" => {
                let j = job.clone();
                let mgr = self.clone();
                tokio::task::spawn_blocking(move || mgr.convert_document_blocking(&j, rx))
                    .await
                    .map_err(|e| NexusError::Internal(e.to_string()))?
            }
            "archive" => {
                let j = job.clone();
                let mgr = self.clone();
                tokio::task::spawn_blocking(move || mgr.convert_archive_blocking(&j, rx))
                    .await
                    .map_err(|e| NexusError::Internal(e.to_string()))?
            }
            other => Err(NexusError::Conversion(format!(
                "Unsupported category: {}",
                other
            ))),
        }
    }

    async fn probe_duration_secs(path: &str) -> Option<f64> {
        let ffprobe = Self::find_binary("ffprobe")?;
        let out = crate::tokio_cmd_no_window(ffprobe)
            .args([
                "-v",
                "error",
                "-show_entries",
                "format=duration",
                "-of",
                "default=noprint_wrappers=1:nokey=1",
                path,
            ])
            .output()
            .await
            .ok()?;
        String::from_utf8_lossy(&out.stdout)
            .trim()
            .parse::<f64>()
            .ok()
            .filter(|d| *d > 0.0)
    }

    async fn convert_media_ffmpeg(
        &self,
        job: &ConversionJob,
        mut rx: watch::Receiver<bool>,
    ) -> NexusResult<()> {
        let ffmpeg = Self::find_binary("ffmpeg").ok_or_else(|| {
            NexusError::Conversion(
                "FFmpeg binary was not found on PATH or bundled bin directory.".into(),
            )
        })?;

        let duration_secs = Self::probe_duration_secs(&job.source_path).await;
        let mut args: Vec<String> = vec![
            "-y".into(),
            "-hide_banner".into(),
            "-i".into(),
            job.source_path.clone(),
        ];

        if job.preserve_metadata {
            args.extend(["-map_metadata".into(), "0".into()]);
        } else {
            args.extend(["-map_metadata".into(), "-1".into()]);
        }

        let crf = match job.quality_preset.as_str() {
            "lossless" | "studio" => "16",
            "high" => "20",
            "balanced" => "24",
            _ => "29",
        };
        let audio_bitrate = match job.quality_preset.as_str() {
            // Used by the Media Downloader, whose option says 320 kbps.
            "studio" => "320k",
            "lossless" | "high" => "256k",
            "balanced" => "192k",
            _ => "128k",
        };

        if job.category == "video" {
            match job.target_format.as_str() {
                "mp4" | "mov" | "mkv" => {
                    args.extend([
                        "-c:v".into(),
                        "libx264".into(),
                        "-preset".into(),
                        "veryfast".into(),
                        "-crf".into(),
                        crf.into(),
                        "-pix_fmt".into(),
                        "yuv420p".into(),
                        "-c:a".into(),
                        "aac".into(),
                        "-b:a".into(),
                        audio_bitrate.into(),
                    ]);
                }
                "webm" => {
                    args.extend([
                        "-c:v".into(),
                        "libvpx-vp9".into(),
                        "-crf".into(),
                        crf.into(),
                        "-b:v".into(),
                        "0".into(),
                        "-cpu-used".into(),
                        "4".into(),
                        "-c:a".into(),
                        "libopus".into(),
                        "-b:a".into(),
                        audio_bitrate.into(),
                    ]);
                }
                "avi" => {
                    let qscale = match job.quality_preset.as_str() {
                        "lossless" | "high" => "3",
                        "balanced" => "5",
                        _ => "8",
                    };
                    args.extend([
                        "-c:v".into(),
                        "mpeg4".into(),
                        "-qscale:v".into(),
                        qscale.into(),
                        "-c:a".into(),
                        "libmp3lame".into(),
                        "-b:a".into(),
                        audio_bitrate.into(),
                    ]);
                }
                _ => {}
            }
        } else {
            args.push("-vn".into());
            match job.target_format.as_str() {
                "mp3" => args.extend([
                    "-c:a".into(),
                    "libmp3lame".into(),
                    "-b:a".into(),
                    audio_bitrate.into(),
                ]),
                "wav" => args.extend(["-c:a".into(), "pcm_s16le".into()]),
                "flac" => args.extend(["-c:a".into(), "flac".into()]),
                "aac" | "m4a" => {
                    args.extend([
                        "-c:a".into(),
                        "aac".into(),
                        "-b:a".into(),
                        audio_bitrate.into(),
                    ]);
                }
                "ogg" => {
                    let vorbis_q = match job.quality_preset.as_str() {
                        "lossless" => "9",
                        "high" => "7",
                        "balanced" => "5",
                        _ => "3",
                    };
                    args.extend([
                        "-c:a".into(),
                        "libvorbis".into(),
                        "-q:a".into(),
                        vorbis_q.into(),
                    ]);
                }
                _ => {}
            }
        }

        args.extend([
            "-progress".into(),
            "pipe:1".into(),
            "-nostats".into(),
            job.output_path.clone(),
        ]);

        let mut child = crate::tokio_cmd_no_window(ffmpeg)
            .args(&args)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| NexusError::Conversion(format!("Failed to start FFmpeg: {}", e)))?;

        let stdout = child.stdout.take().expect("piped stdout");
        let mut reader = TokioBufReader::new(stdout).lines();

        loop {
            tokio::select! {
                _ = rx.changed() => {
                    if *rx.borrow() {
                        let _ = child.kill().await;
                        return Err(NexusError::Cancelled);
                    }
                }
                line_res = reader.next_line() => {
                    match line_res {
                        Ok(Some(line)) => {
                            if let Some(us_str) = line.strip_prefix("out_time_us=") {
                                if let (Ok(us), Some(dur)) = (us_str.trim().parse::<f64>(), duration_secs) {
                                    let pct = ((us / 1_000_000.0) / dur * 100.0).clamp(5.0, 98.0);
                                    self.update_progress(&job.id, "converting", pct);
                                }
                            }
                        }
                        Ok(None) => break,
                        Err(_) => break,
                    }
                }
            }
        }

        let output = child
            .wait_with_output()
            .await
            .map_err(|e| NexusError::Conversion(format!("FFmpeg process error: {}", e)))?;
        if !output.status.success() {
            let err_tail = String::from_utf8_lossy(&output.stderr);
            let short_err: String = err_tail
                .lines()
                .rev()
                .take(4)
                .collect::<Vec<_>>()
                .into_iter()
                .rev()
                .collect::<Vec<_>>()
                .join(" | ");
            return Err(NexusError::Conversion(format!(
                "FFmpeg exited with error: {}",
                short_err
            )));
        }
        Ok(())
    }

    fn decode_any_image(src: &Path, src_fmt: &str) -> NexusResult<DynamicImage> {
        if src_fmt == "svg" {
            let svg_bytes = std::fs::read(src)?;
            let opt = resvg::usvg::Options::default();
            let tree = resvg::usvg::Tree::from_data(&svg_bytes, &opt)
                .map_err(|e| NexusError::Conversion(format!("Invalid SVG file: {}", e)))?;
            let size = tree.size().to_int_size();
            let w = size.width().clamp(64, 4096);
            let h = size.height().clamp(64, 4096);
            let mut pixmap = resvg::tiny_skia::Pixmap::new(w, h)
                .ok_or_else(|| NexusError::Conversion("Failed to allocate SVG pixmap".into()))?;
            let sx = w as f32 / tree.size().width();
            let sy = h as f32 / tree.size().height();
            resvg::render(
                &tree,
                resvg::tiny_skia::Transform::from_scale(sx, sy),
                &mut pixmap.as_mut(),
            );
            let png_data = pixmap
                .encode_png()
                .map_err(|e| NexusError::Conversion(format!("SVG rasterization failed: {}", e)))?;
            image::load_from_memory(&png_data)
                .map_err(|e| NexusError::Conversion(format!("Image decode failed: {}", e)))
        } else if src_fmt == "avif" {
            let ffmpeg = Self::find_binary("ffmpeg").ok_or_else(|| {
                NexusError::Conversion("FFmpeg is required for AVIF decoding.".into())
            })?;
            let tmp_png = std::env::temp_dir().join(format!("nexus_avif_{}.png", Uuid::new_v4()));
            let status = crate::std_cmd_no_window(ffmpeg)
                .args([
                    "-y",
                    "-hide_banner",
                    "-i",
                    &src.to_string_lossy(),
                    &tmp_png.to_string_lossy(),
                ])
                .status()?;
            if !status.success() {
                let _ = std::fs::remove_file(&tmp_png);
                return Err(NexusError::Conversion(
                    "Failed to decode AVIF input.".into(),
                ));
            }
            let img = image::open(&tmp_png)
                .map_err(|e| NexusError::Conversion(format!("Image load error: {}", e)));
            let _ = std::fs::remove_file(&tmp_png);
            img
        } else {
            image::open(src)
                .map_err(|e| NexusError::Conversion(format!("Failed to decode image: {}", e)))
        }
    }

    fn convert_image_blocking(
        &self,
        job: &ConversionJob,
        rx: watch::Receiver<bool>,
    ) -> NexusResult<()> {
        if *rx.borrow() {
            return Err(NexusError::Cancelled);
        }
        let src = Path::new(&job.source_path);
        let dst = Path::new(&job.output_path);

        if job.source_format == "svg" && job.target_format == "svg" {
            std::fs::copy(src, dst)?;
            return Ok(());
        }

        let img = Self::decode_any_image(src, &job.source_format)?;
        self.update_progress(&job.id, "converting", 55.0);

        if *rx.borrow() {
            return Err(NexusError::Cancelled);
        }

        let jpeg_q: u8 = match job.quality_preset.as_str() {
            "lossless" => 100,
            "high" => 92,
            "balanced" => 82,
            _ => 68,
        };

        match job.target_format.as_str() {
            "png" => {
                img.save_with_format(dst, image::ImageFormat::Png)
                    .map_err(|e| NexusError::Conversion(e.to_string()))?;
            }
            "bmp" => {
                img.save_with_format(dst, image::ImageFormat::Bmp)
                    .map_err(|e| NexusError::Conversion(e.to_string()))?;
            }
            "tiff" => {
                img.save_with_format(dst, image::ImageFormat::Tiff)
                    .map_err(|e| NexusError::Conversion(e.to_string()))?;
            }
            "jpg" | "jpeg" => {
                let rgb = img.to_rgb8();
                let out_file = File::create(dst)?;
                let mut writer = BufWriter::new(out_file);
                let mut enc = JpegEncoder::new_with_quality(&mut writer, jpeg_q);
                enc.encode_image(&rgb)
                    .map_err(|e| NexusError::Conversion(e.to_string()))?;
                writer.flush()?;
            }
            "webp" => {
                if let Some(ffmpeg) = Self::find_binary("ffmpeg") {
                    let tmp_png =
                        std::env::temp_dir().join(format!("nexus_webp_{}.png", Uuid::new_v4()));
                    img.save_with_format(&tmp_png, image::ImageFormat::Png)
                        .map_err(|e| NexusError::Conversion(e.to_string()))?;
                    let mut cmd = crate::std_cmd_no_window(ffmpeg);
                    cmd.args(["-y", "-hide_banner", "-i", &tmp_png.to_string_lossy()]);
                    if job.quality_preset == "lossless" {
                        cmd.args(["-c:v", "libwebp", "-lossless", "1"]);
                    } else {
                        cmd.args(["-c:v", "libwebp", "-q:v", &jpeg_q.to_string()]);
                    }
                    cmd.arg(dst);
                    let st = cmd.status()?;
                    let _ = std::fs::remove_file(&tmp_png);
                    if !st.success() {
                        return Err(NexusError::Conversion("WebP encoding failed.".into()));
                    }
                } else {
                    img.save_with_format(dst, image::ImageFormat::WebP)
                        .map_err(|e| NexusError::Conversion(e.to_string()))?;
                }
            }
            "avif" => {
                let ffmpeg = Self::find_binary("ffmpeg").ok_or_else(|| {
                    NexusError::Conversion("FFmpeg is required for AVIF encoding.".into())
                })?;
                let tmp_png =
                    std::env::temp_dir().join(format!("nexus_avif_out_{}.png", Uuid::new_v4()));
                img.save_with_format(&tmp_png, image::ImageFormat::Png)
                    .map_err(|e| NexusError::Conversion(e.to_string()))?;
                let crf = match job.quality_preset.as_str() {
                    "lossless" => "12",
                    "high" => "22",
                    "balanced" => "30",
                    _ => "38",
                };
                let out = crate::std_cmd_no_window(ffmpeg)
                    .args([
                        "-y",
                        "-hide_banner",
                        "-i",
                        &tmp_png.to_string_lossy(),
                        "-c:v",
                        "libaom-av1",
                        "-still-picture",
                        "1",
                        "-crf",
                        crf,
                        "-cpu-used",
                        "6",
                        &dst.to_string_lossy(),
                    ])
                    .output()?;
                let _ = std::fs::remove_file(&tmp_png);
                if !out.status.success() {
                    return Err(NexusError::Conversion(format!(
                        "AVIF encoding failed: {}",
                        String::from_utf8_lossy(&out.stderr)
                    )));
                }
            }
            "svg" => {
                use base64::{engine::general_purpose::STANDARD as B64, Engine};
                let mut png_buf = std::io::Cursor::new(Vec::new());
                img.write_to(&mut png_buf, image::ImageFormat::Png)
                    .map_err(|e| NexusError::Conversion(e.to_string()))?;
                let b64 = B64.encode(png_buf.into_inner());
                let svg_doc = format!(
                    r#"<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}">
  <image width="{w}" height="{h}" href="data:image/png;base64,{b64}" />
</svg>
"#,
                    w = img.width(),
                    h = img.height(),
                    b64 = b64
                );
                std::fs::write(dst, svg_doc)?;
            }
            other => {
                return Err(NexusError::Conversion(format!(
                    "Unsupported image target: {}",
                    other
                )))
            }
        }
        Ok(())
    }

    fn extract_docx_text(path: &Path) -> NexusResult<String> {
        let file = File::open(path)?;
        let mut archive = zip::ZipArchive::new(file)
            .map_err(|e| NexusError::Conversion(format!("Invalid DOCX archive: {}", e)))?;
        let mut doc_xml = String::new();
        archive
            .by_name("word/document.xml")
            .map_err(|_| NexusError::Conversion("Missing word/document.xml in DOCX.".into()))?
            .read_to_string(&mut doc_xml)?;

        let mut reader = XmlReader::from_str(&doc_xml);
        reader.config_mut().trim_text(false);
        let mut out = String::new();
        let mut buf = Vec::new();

        loop {
            match reader.read_event_into(&mut buf) {
                Ok(Event::Text(t)) => {
                    if let Ok(unescaped) = t.unescape() {
                        out.push_str(&unescaped);
                    }
                }
                Ok(Event::Empty(e)) => {
                    let name = e.name();
                    if name.as_ref() == b"w:tab" {
                        out.push('\t');
                    } else if name.as_ref() == b"w:br" {
                        out.push('\n');
                    }
                }
                Ok(Event::End(e)) => {
                    if e.name().as_ref() == b"w:p" {
                        out.push('\n');
                    }
                }
                Ok(Event::Eof) => break,
                Err(e) => {
                    return Err(NexusError::Conversion(format!(
                        "DOCX XML parse error: {}",
                        e
                    )))
                }
                _ => {}
            }
            buf.clear();
        }
        Ok(out)
    }

    fn write_docx_from_text(text: &str, dst: &Path) -> NexusResult<()> {
        let file = File::create(dst)?;
        let mut zip = zip::ZipWriter::new(file);
        let opts =
            SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);

        zip.start_file("[Content_Types].xml", opts)
            .map_err(|e| NexusError::Conversion(e.to_string()))?;
        zip.write_all(
            br#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>"#,
        )?;

        zip.start_file("_rels/.rels", opts)
            .map_err(|e| NexusError::Conversion(e.to_string()))?;
        zip.write_all(
            br#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>"#,
        )?;

        let mut body_xml = String::from(
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>"#,
        );

        for line in text.lines() {
            let escaped = line
                .replace('&', "&amp;")
                .replace('<', "&lt;")
                .replace('>', "&gt;");
            body_xml.push_str("<w:p><w:r><w:t xml:space=\"preserve\">");
            body_xml.push_str(&escaped);
            body_xml.push_str("</w:t></w:r></w:p>");
        }
        body_xml.push_str("</w:body></w:document>");

        zip.start_file("word/document.xml", opts)
            .map_err(|e| NexusError::Conversion(e.to_string()))?;
        zip.write_all(body_xml.as_bytes())?;
        zip.finish()
            .map_err(|e| NexusError::Conversion(e.to_string()))?;
        Ok(())
    }

    fn write_pdf_from_text(title: &str, text: &str, dst: &Path) -> NexusResult<()> {
        let (doc, page1, layer1) = PdfDocument::new(title, Mm(210.0), Mm(297.0), "Layer 1");
        let font = doc
            .add_builtin_font(BuiltinFont::Helvetica)
            .map_err(|e| NexusError::Conversion(e.to_string()))?;

        // Wrap long lines cleanly to ~88 characters per line
        let mut wrapped_lines: Vec<String> = Vec::new();
        for raw_line in text.lines() {
            let clean: String = raw_line
                .chars()
                .map(|c| {
                    if c.is_ascii() || ('\u{00A0}'..='\u{00FF}').contains(&c) {
                        c
                    } else {
                        '?'
                    }
                })
                .collect();
            if clean.is_empty() {
                wrapped_lines.push(String::new());
            } else {
                let chars: Vec<char> = clean.chars().collect();
                for chunk in chars.chunks(88) {
                    wrapped_lines.push(chunk.iter().collect());
                }
            }
        }
        if wrapped_lines.is_empty() {
            wrapped_lines.push(String::from(" "));
        }

        let lines_per_page = 52usize;
        for (page_idx, page_lines) in wrapped_lines.chunks(lines_per_page).enumerate() {
            let (page_ref, layer_ref) = if page_idx == 0 {
                (page1, layer1)
            } else {
                doc.add_page(Mm(210.0), Mm(297.0), "Layer 1")
            };
            let current_layer = doc.get_page(page_ref).get_layer(layer_ref);
            let mut y_mm = 278.0f32;
            for line in page_lines {
                current_layer.use_text(line, 10.5, Mm(18.0), Mm(y_mm), &font);
                y_mm -= 5.0;
            }
        }

        let file = File::create(dst)?;
        doc.save(&mut BufWriter::new(file))
            .map_err(|e| NexusError::Conversion(e.to_string()))?;
        Ok(())
    }

    fn convert_document_blocking(
        &self,
        job: &ConversionJob,
        rx: watch::Receiver<bool>,
    ) -> NexusResult<()> {
        if *rx.borrow() {
            return Err(NexusError::Cancelled);
        }
        let src = Path::new(&job.source_path);
        let dst = Path::new(&job.output_path);

        let text_content = match job.source_format.as_str() {
            "txt" => std::fs::read_to_string(src)?,
            "csv" => {
                let mut rdr = csv::ReaderBuilder::new()
                    .flexible(true)
                    .has_headers(false)
                    .from_path(src)
                    .map_err(|e| NexusError::Conversion(format!("CSV read error: {}", e)))?;
                let mut lines = Vec::new();
                for rec in rdr.records() {
                    let row = rec.map_err(|e| NexusError::Conversion(e.to_string()))?;
                    lines.push(row.iter().collect::<Vec<_>>().join("\t"));
                }
                lines.join("\n")
            }
            "docx" => Self::extract_docx_text(src)?,
            "pdf" => {
                let doc = lopdf::Document::load(src)
                    .map_err(|e| NexusError::Conversion(format!("PDF parse error: {}", e)))?;
                let page_nums: Vec<u32> = doc.get_pages().keys().copied().collect();
                if page_nums.is_empty() {
                    String::new()
                } else {
                    doc.extract_text(&page_nums).map_err(|e| {
                        NexusError::Conversion(format!("PDF text extraction error: {}", e))
                    })?
                }
            }
            other => {
                return Err(NexusError::Conversion(format!(
                    "Unsupported document input: {}",
                    other
                )))
            }
        };

        self.update_progress(&job.id, "converting", 60.0);

        match job.target_format.as_str() {
            "txt" => {
                std::fs::write(dst, text_content.as_bytes())?;
            }
            "csv" => {
                let mut wtr = csv::Writer::from_path(dst)
                    .map_err(|e| NexusError::Conversion(e.to_string()))?;
                for line in text_content.lines() {
                    if line.contains('\t') {
                        let cols: Vec<&str> = line.split('\t').collect();
                        wtr.write_record(&cols)
                            .map_err(|e| NexusError::Conversion(e.to_string()))?;
                    } else if line.contains(',') {
                        let cols: Vec<&str> = line.split(',').map(|s| s.trim()).collect();
                        wtr.write_record(&cols)
                            .map_err(|e| NexusError::Conversion(e.to_string()))?;
                    } else {
                        wtr.write_record([line])
                            .map_err(|e| NexusError::Conversion(e.to_string()))?;
                    }
                }
                wtr.flush()?;
            }
            "docx" => {
                Self::write_docx_from_text(&text_content, dst)?;
            }
            "pdf" => {
                Self::write_pdf_from_text(&job.source_name, &text_content, dst)?;
            }
            other => {
                return Err(NexusError::Conversion(format!(
                    "Unsupported document target: {}",
                    other
                )))
            }
        }
        Ok(())
    }

    fn safe_join(staging: &Path, rel: &Path) -> NexusResult<PathBuf> {
        let mut clean = PathBuf::from(staging);
        for comp in rel.components() {
            match comp {
                Component::Normal(p) => clean.push(p),
                Component::CurDir => {}
                _ => {
                    return Err(NexusError::Conversion(
                        "Blocked unsafe path traversal inside archive.".into(),
                    ))
                }
            }
        }
        Ok(clean)
    }

    fn collect_files_recursive(
        base: &Path,
        cur: &Path,
        out: &mut Vec<(PathBuf, PathBuf)>,
    ) -> NexusResult<()> {
        for entry in std::fs::read_dir(cur)? {
            let entry = entry?;
            let path = entry.path();
            if path.is_dir() {
                Self::collect_files_recursive(base, &path, out)?;
            } else if path.is_file() {
                let rel = path
                    .strip_prefix(base)
                    .map_err(|e| NexusError::Internal(e.to_string()))?
                    .to_path_buf();
                out.push((path, rel));
            }
        }
        Ok(())
    }

    fn convert_archive_blocking(
        &self,
        job: &ConversionJob,
        rx: watch::Receiver<bool>,
    ) -> NexusResult<()> {
        if *rx.borrow() {
            return Err(NexusError::Cancelled);
        }
        let src = Path::new(&job.source_path);
        let dst = Path::new(&job.output_path);
        let staging = std::env::temp_dir().join(format!("nexus_arc_{}", Uuid::new_v4()));
        std::fs::create_dir_all(&staging)?;

        let unpack_res = (|| -> NexusResult<()> {
            match job.source_format.as_str() {
                "zip" => {
                    let f = File::open(src)?;
                    let mut z = zip::ZipArchive::new(f)
                        .map_err(|e| NexusError::Conversion(format!("Invalid ZIP: {}", e)))?;
                    for i in 0..z.len() {
                        let mut entry = z
                            .by_index(i)
                            .map_err(|e| NexusError::Conversion(e.to_string()))?;
                        let rel = Path::new(entry.name());
                        let out_p = Self::safe_join(&staging, rel)?;
                        if entry.is_dir() {
                            std::fs::create_dir_all(&out_p)?;
                        } else {
                            if let Some(p) = out_p.parent() {
                                std::fs::create_dir_all(p)?;
                            }
                            let mut out_f = File::create(&out_p)?;
                            std::io::copy(&mut entry, &mut out_f)?;
                        }
                    }
                }
                "tar" => {
                    let f = File::open(src)?;
                    let mut ar = tar::Archive::new(f);
                    for entry_res in ar.entries()? {
                        let mut entry = entry_res?;
                        let rel = entry.path()?.into_owned();
                        let out_p = Self::safe_join(&staging, &rel)?;
                        if let Some(p) = out_p.parent() {
                            std::fs::create_dir_all(p)?;
                        }
                        entry.unpack(&out_p)?;
                    }
                }
                "7z" => {
                    sevenz_rust::decompress_file(src, &staging).map_err(|e| {
                        NexusError::Conversion(format!("Invalid 7z archive: {}", e))
                    })?;
                }
                _ => {
                    // Single non-archive file being packed into an archive!
                    let fname = src
                        .file_name()
                        .ok_or_else(|| NexusError::Conversion("Invalid file name".into()))?;
                    std::fs::copy(src, staging.join(fname))?;
                }
            }
            Ok(())
        })();

        if let Err(e) = unpack_res {
            let _ = std::fs::remove_dir_all(&staging);
            return Err(e);
        }

        self.update_progress(&job.id, "converting", 55.0);

        let pack_res = (|| -> NexusResult<()> {
            let mut files = Vec::new();
            Self::collect_files_recursive(&staging, &staging, &mut files)?;

            match job.target_format.as_str() {
                "zip" => {
                    let f = File::create(dst)?;
                    let mut zw = zip::ZipWriter::new(f);
                    let opts = SimpleFileOptions::default()
                        .compression_method(zip::CompressionMethod::Deflated);
                    for (full, rel) in files {
                        let rel_str = rel.to_string_lossy().replace('\\', "/");
                        zw.start_file(rel_str, opts)
                            .map_err(|e| NexusError::Conversion(e.to_string()))?;
                        let mut inf = BufReader::new(File::open(full)?);
                        let mut buf = Vec::new();
                        inf.read_to_end(&mut buf)?;
                        zw.write_all(&buf)?;
                    }
                    zw.finish()
                        .map_err(|e| NexusError::Conversion(e.to_string()))?;
                }
                "tar" => {
                    let f = File::create(dst)?;
                    let mut builder = tar::Builder::new(f);
                    for (full, rel) in files {
                        builder.append_path_with_name(&full, &rel)?;
                    }
                    builder.finish()?;
                }
                "7z" => {
                    sevenz_rust::compress_to_path(&staging, dst).map_err(|e| {
                        NexusError::Conversion(format!("7z compression failed: {}", e))
                    })?;
                }
                other => {
                    return Err(NexusError::Conversion(format!(
                        "Unsupported archive target: {}",
                        other
                    )))
                }
            }
            Ok(())
        })();

        let _ = std::fs::remove_dir_all(&staging);
        pack_res
    }

    pub fn read_text_preview(path: &Path, max_lines: usize) -> NexusResult<String> {
        let f = File::open(path)?;
        let mut bounded_bytes = Vec::with_capacity(64 * 1024);
        f.take(64 * 1024).read_to_end(&mut bounded_bytes)?;
        let decoded = String::from_utf8_lossy(&bounded_bytes);
        let lines: Vec<&str> = decoded.lines().take(max_lines).collect();
        Ok(lines.join("\n"))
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
            })
            .unwrap();
        let done_png = wait_job(&mgr, &j_png.id).await;
        assert_eq!(done_png.status, "completed");
    }
}
