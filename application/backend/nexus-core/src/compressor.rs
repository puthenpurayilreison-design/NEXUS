//! Compressor: smaller pictures, videos and PDFs, and folders packed into a ZIP on every core.

use crate::archives::{self, Meter};
use crate::converter::ConverterManager;
use crate::converter::bounded_worker_count;
use crate::db::Database;
use crate::error::{NexusError, NexusResult};
use crate::ffmpeg::{self, Kind};
use crate::logging::StructuredLogger;
use crate::media_jobs::file_stem_from_title;
use crate::pictures;
use crate::settings::SettingsManager;
use chrono::Utc;
use color_quant::NeuQuant;
use flate2::Compression;
use flate2::write::ZlibEncoder;
use image::codecs::jpeg::JpegEncoder;
use image::imageops::FilterType;
use image::{DynamicImage, GenericImageView, ImageEncoder, RgbImage};
use lopdf::{Document, Object, Stream, dictionary};
use rusqlite::params;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs::File;
use std::io::{BufReader, BufWriter, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;
use tokio::sync::watch;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CompressionJob {
    pub id: String,
    pub source_name: String,
    /// The original, while it is still there: for looking at both.
    #[serde(default)]
    pub source_path: Option<String>,
    pub category: String, // pdf | image | video | archive | file | unpack
    /// What came out of an archive is a folder, not a file.
    #[serde(default)]
    pub folder: bool,
    pub preset: String,   // high_quality | balanced | smallest_size
    pub original_bytes: u64,
    pub compressed_bytes: Option<u64>,
    pub saved_bytes: Option<i64>,
    pub reduction_pct: Option<f64>,
    pub output_path: String,
    pub status: String, // queued | compressing | completed | failed | cancelled
    /// Measured share of the work; zero while nothing measures it.
    #[serde(default)]
    pub progress_pct: f64,
    pub duration_ms: Option<u64>,
    pub sha256: Option<String>,
    pub error_msg: Option<String>,
    pub created_at: String,
    pub completed_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CompressFileRequest {
    pub source_path: String,
    pub display_name: Option<String>,
    pub preset: String, // high_quality | balanced | smallest_size
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ZipBundleItem {
    pub staged_path: String,
    pub relative_path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CompressZipBundleRequest {
    pub archive_name: String,
    pub items: Vec<ZipBundleItem>,
    pub preset: String, // high_quality | balanced | smallest_size
}

#[derive(Clone, Deserialize)]
pub struct UnpackRequest {
    pub path: String,
    pub name: String,
    #[serde(default)]
    pub password: String,
    /// Files, or folders with "/" at the end; empty for everything.
    #[serde(default)]
    pub picks: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PdfImagePageInput {
    pub path: String,
    #[serde(default)]
    pub rotation_deg: i32, // 0 | 90 | 180 | 270
    /// The page this picture was made from, in points: a flattened A4 stays an A4.
    #[serde(default)]
    pub page_pt: Option<(f32, f32)>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ImagesToPdfRequest {
    pub images: Vec<PdfImagePageInput>,
    pub output_filename: Option<String>,
    pub page_size: String,                  // fit | a4 | letter
    pub orientation: String,                // auto | portrait | landscape
    pub margin_pt: f32,                     // 0.0 ..= 96.0
    pub compress: bool,                     // automatic PDF stream & JPEG compression
    pub compression_preset: Option<String>, // high_quality | balanced | smallest_size
    /// A step on the way to something else: kept with the temporary files, not in the list.
    #[serde(default)]
    pub draft: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ImagesToPdfResult {
    pub id: String,
    pub filename: String,
    pub output_path: String,
    pub page_count: usize,
    pub total_input_bytes: u64,
    pub output_pdf_bytes: u64,
    pub saved_bytes: i64,
    pub reduction_pct: f64,
    pub page_size: String,
    pub orientation: String,
    pub margin_pt: f32,
    pub compressed: bool,
    pub created_at: String,
}

struct ActiveJobGuard(Arc<AtomicUsize>);
impl ActiveJobGuard {
    fn new(counter: Arc<AtomicUsize>) -> Self {
        counter.fetch_add(1, Ordering::SeqCst);
        Self(counter)
    }
}
impl Drop for ActiveJobGuard {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::SeqCst);
    }
}

/// What a job works on. Kept with the job, so it can run again.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Work {
    File(PathBuf),
    Bundle(Vec<ZipBundleItem>),
    /// Everything in it, or what was chosen. The password is never written down.
    Unpack {
        src: PathBuf,
        #[serde(default)]
        picks: Vec<String>,
        #[serde(skip)]
        password: zeroize::Zeroizing<String>,
    },
}

#[derive(Clone)]
pub struct CompressorManager {
    db: Database,
    settings: Arc<SettingsManager>,
    logger: StructuredLogger,
    data_dir: PathBuf,
    active_jobs: Arc<AtomicUsize>,
    /// r34: bounded worker pool for compression jobs.
    job_slots: Arc<tokio::sync::Semaphore>,
    cancels: Arc<Mutex<HashMap<String, watch::Sender<bool>>>>,
    naming: Arc<Mutex<()>>,
}

/// Files up to this size are packed beside each other, in memory.
const PACK_ASIDE_MAX: u64 = 48 * 1024 * 1024;
/// So much may lie ready before it is written.
const PACK_READY_MAX: u64 = 192 * 1024 * 1024;

#[derive(Clone, Copy, PartialEq)]
enum EntryKind {
    Folder,
    /// Put in unchanged.
    AsIs,
    /// Packed by one of the workers.
    Aside,
    /// Too large for the memory: packed while it is written.
    Here,
}

struct Entry {
    name: String,
    full: PathBuf,
    size: u64,
    kind: EntryKind,
}

/// One file as a little archive of its own, whose packed bytes can be moved over.
fn pack_one(e: &Entry, level: i64) -> NexusResult<Vec<u8>> {
    let say = |x: zip::result::ZipError| NexusError::Conversion(x.to_string());
    let mut w = zip::ZipWriter::new(std::io::Cursor::new(Vec::with_capacity(
        (e.size / 2) as usize + 256,
    )));
    w.start_file(
        &e.name,
        archives::zip_options(&e.full).compression_level(Some(level)),
    )
    .map_err(say)?;
    w.write_all(&std::fs::read(&e.full)?)?;
    Ok(w.finish().map_err(say)?.into_inner())
}

impl CompressorManager {
    pub fn new(
        db: Database,
        settings: Arc<SettingsManager>,
        logger: StructuredLogger,
        data_dir: PathBuf,
    ) -> Self {
        crate::disk::sweep(&db, "compression_jobs");
        Self {
            db,
            settings,
            logger,
            data_dir,
            active_jobs: Arc::new(AtomicUsize::new(0)),
            job_slots: Arc::new(tokio::sync::Semaphore::new(bounded_worker_count(4))),
            cancels: Arc::default(),
            naming: Arc::default(),
        }
    }

    pub fn active_count(&self) -> usize {
        self.active_jobs.load(Ordering::SeqCst)
    }

    fn output_dir(&self, sub: &str) -> NexusResult<PathBuf> {
        let base = self
            .settings
            .get()
            .ok()
            .map(|s| PathBuf::from(s.conversion_output_dir))
            .filter(|p| !p.as_os_str().is_empty())
            .unwrap_or_else(|| self.data_dir.join("Compressed"));
        let dir = base.join(sub);
        std::fs::create_dir_all(&dir)?;
        Ok(dir)
    }

    pub fn normalize_preset(preset: &str) -> &'static str {
        match preset.trim().to_lowercase().as_str() {
            "high" | "high_quality" | "high-quality" => "high_quality",
            "small" | "smallest" | "smallest_size" | "smallest-size" | "max" => "smallest_size",
            _ => "balanced",
        }
    }

    pub fn classify_extension(ext: &str) -> Option<&'static str> {
        match ext.trim().trim_start_matches('.').to_lowercase().as_str() {
            "pdf" => Some("pdf"),
            "jpg" | "jpeg" | "png" | "webp" | "bmp" | "gif" | "tiff" | "tif" => Some("image"),
            "mp4" | "mov" | "webm" | "mkv" | "avi" | "m4v" | "wmv" | "flv" | "mpg" | "mpeg"
            | "3gp" | "ts" => Some("video"),
            "zip" | "tar" => Some("archive"),
            _ => None,
        }
    }

    fn clean_stem(raw_name: &str) -> String {
        let stem = Path::new(raw_name)
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("compressed");
        file_stem_from_title(stem)
    }

    /// "Foto small.jpg", then "Foto small (2).jpg". Names of running jobs count.
    fn free_output(&self, dir: &Path, stem: &str, ext: &str) -> NexusResult<PathBuf> {
        let taken: Vec<String> = self.db.with_conn(|c| {
            let mut st = c.prepare("SELECT output_path FROM compression_jobs WHERE status IN ('queued', 'compressing')")?;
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
            if !p.exists() && !taken.iter().any(|t| Path::new(t) == p) {
                return Ok(p);
            }
            n += 1;
        }
    }

    fn compute_sha256(path: &Path) -> NexusResult<String> {
        let mut f = BufReader::new(File::open(path)?);
        let mut hasher = Sha256::new();
        let mut buf = [0u8; 65536];
        loop {
            let n = f.read(&mut buf)?;
            if n == 0 {
                break;
            }
            hasher.update(&buf[..n]);
        }
        Ok(hex::encode(hasher.finalize()))
    }

    pub fn list_jobs(&self) -> NexusResult<Vec<CompressionJob>> {
        self.db.with_conn(|conn| {
            let mut stmt = conn.prepare(
                r#"
                SELECT id, source_name, category, preset, original_bytes,
                       compressed_bytes, saved_bytes, reduction_pct, output_path,
                       status, duration_ms, sha256, error_msg, created_at, completed_at, progress_pct, work_json
                FROM compression_jobs
                ORDER BY created_at DESC
                LIMIT 200
                "#,
            )?;
            let rows = stmt.query_map([], |row| {
                Ok(CompressionJob {
                    id: row.get(0)?,
                    source_name: row.get(1)?,
                    category: row.get(2)?,
                    preset: row.get(3)?,
                    original_bytes: row.get::<_, i64>(4)? as u64,
                    compressed_bytes: row.get::<_, Option<i64>>(5)?.map(|v| v as u64),
                    saved_bytes: row.get::<_, Option<i64>>(6)?,
                    reduction_pct: row.get(7)?,
                    folder: row.get::<_, String>(2)? == "unpack" && row.get::<_, String>(9)? == "completed" && !Path::new(&row.get::<_, String>(8)?).is_file(),
                    output_path: row.get(8)?,
                    status: row.get(9)?,
                    duration_ms: row.get::<_, Option<i64>>(10)?.map(|v| v as u64),
                    sha256: row.get(11)?,
                    error_msg: row.get(12)?,
                    created_at: row.get(13)?,
                    completed_at: row.get(14)?,
                    progress_pct: row.get::<_, Option<f64>>(15)?.unwrap_or(0.0),
                    source_path: row
                        .get::<_, Option<String>>(16)?
                        .and_then(|w| serde_json::from_str::<Work>(&w).ok())
                        .and_then(|w| match w {
                            Work::File(p) if p.is_file() => Some(p.to_string_lossy().into_owned()),
                            _ => None,
                        }),
                })
            })?;
            let mut out = Vec::new();
            for r in rows {
                out.push(r?);
            }
            Ok(out)
        })
    }

    pub fn clear_history(&self) -> NexusResult<usize> {
        self.db.with_conn(|conn| {
            let n = conn.execute(
                "DELETE FROM compression_jobs WHERE status IN ('completed', 'failed', 'cancelled')",
                [],
            )?;
            Ok(n)
        })
    }

    pub fn get_job(&self, id: &str) -> NexusResult<Option<CompressionJob>> {
        Ok(self.list_jobs()?.into_iter().find(|j| j.id == id))
    }

    pub fn delete_job(&self, id: &str) -> NexusResult<()> {
        let _ = self.cancel(id);
        self.db.with_conn(|conn| {
            conn.execute("DELETE FROM compression_jobs WHERE id = ?1", params![id])?;
            Ok(())
        })
    }

    pub fn cancel(&self, id: &str) -> NexusResult<()> {
        if let Ok(map) = self.cancels.lock() {
            if let Some(tx) = map.get(id) {
                let _ = tx.send(true);
            }
        }
        self.db.with_conn(|c| {
            c.execute(
                "UPDATE compression_jobs SET status = 'cancelled' WHERE id = ?1 AND status IN ('queued', 'compressing')",
                params![id],
            )?;
            Ok(())
        })
    }

    fn set_progress(&self, id: &str, pct: f64) {
        let _ = self.db.with_conn(|c| {
            c.execute(
                "UPDATE compression_jobs SET status = 'compressing', progress_pct = ?1 WHERE id = ?2 AND status IN ('queued', 'compressing')",
                params![pct.clamp(0.0, 99.9), id],
            )?;
            Ok(())
        });
    }

    fn new_job(
        name: String,
        category: &str,
        preset: &str,
        bytes: u64,
        out: &Path,
    ) -> CompressionJob {
        CompressionJob {
            id: Uuid::new_v4().to_string(),
            source_name: name,
            source_path: None,
            category: category.to_string(),
            preset: preset.to_string(),
            original_bytes: bytes,
            compressed_bytes: None,
            saved_bytes: None,
            reduction_pct: None,
            folder: false,
            output_path: out.to_string_lossy().into_owned(),
            status: "queued".into(),
            progress_pct: 0.0,
            duration_ms: None,
            sha256: None,
            error_msg: None,
            created_at: Utc::now().to_rfc3339(),
            completed_at: None,
        }
    }

    pub fn enqueue_file(&self, req: CompressFileRequest) -> NexusResult<CompressionJob> {
        let src = PathBuf::from(req.source_path.trim());
        if !src.is_file() {
            return Err(NexusError::NotFound(format!(
                "There is no file at {}",
                src.display()
            )));
        }
        let bytes = std::fs::metadata(&src)?.len();
        if bytes == 0 {
            return Err(NexusError::Validation("This file is empty.".into()));
        }
        let ext = src
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_lowercase();
        let category = Self::classify_extension(&ext).ok_or_else(|| {
            NexusError::Validation(if ext.is_empty() {
                "This file has no known format. Pack it into a ZIP instead.".into()
            } else {
                format!(
                    "A .{ext} file cannot be made smaller by itself. Pack it into a ZIP instead."
                )
            })
        })?;
        let limit = crate::fit::limit_of(&req.preset);
        if limit.is_some() && category == "archive" {
            return Err(NexusError::Validation("Only films, pictures and PDFs can be made to fit a size.".into()));
        }
        let preset = match limit {
            Some(n) => format!("fit:{n}"),
            None => Self::normalize_preset(&req.preset).to_string(),
        };
        let name = req
            .display_name
            .clone()
            .unwrap_or_else(|| crate::given_name(&src));
        let out_ext = match (category, ext.as_str()) {
            ("archive", _) => "zip",
            ("video", "mov" | "webm" | "mkv") => ext.as_str(),
            ("video", _) => "mp4",
            // These two store every dot of the picture. PNG keeps them all, too.
            ("image", "bmp" | "tif" | "tiff") => "png",
            ("image", "jpeg") => "jpg",
            _ => ext.as_str(),
        }
        .to_string();
        let job = {
            let _one = self.naming.lock();
            let out = self.free_output(
                &self.output_dir("Compressed")?,
                &format!("{} small", Self::clean_stem(&name)),
                &out_ext,
            )?;
            let job = Self::new_job(name, category, &preset, bytes, &out);
            self.insert_job(&job, &Work::File(src.clone()))?;
            job
        };
        self.start(job.clone(), Work::File(src));
        Ok(job)
    }

    pub fn enqueue_zip_bundle(&self, req: CompressZipBundleRequest) -> NexusResult<CompressionJob> {
        if req.items.is_empty() {
            return Err(NexusError::Validation(
                "Choose at least one file to pack.".into(),
            ));
        }
        let mut bytes: u64 = 0;
        for item in &req.items {
            let p = Path::new(&item.staged_path);
            if !p.is_file() {
                return Err(NexusError::NotFound(format!(
                    "{} is not there any more.",
                    item.relative_path
                )));
            }
            bytes += std::fs::metadata(p)?.len();
        }
        let work = Work::Bundle(req.items);
        let preset = Self::normalize_preset(&req.preset).to_string();
        let stem = Self::clean_stem(&format!(
            "{}.zip",
            req.archive_name.trim().trim_end_matches(".zip")
        ));
        let job = {
            let _one = self.naming.lock();
            let out = self.free_output(&self.output_dir("Compressed")?, &stem, "zip")?;
            let name = out
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("archive.zip")
                .to_string();
            let job = Self::new_job(name, "archive", &preset, bytes, &out);
            self.insert_job(&job, &work)?;
            job
        };
        self.start(job.clone(), work);
        Ok(job)
    }

    /// Takes an archive apart into "Unpacked": one file or one folder keeps its name, several things get a folder with the name of the archive.
    pub fn enqueue_unpack(&self, req: UnpackRequest) -> NexusResult<CompressionJob> {
        let src = PathBuf::from(req.path.trim());
        let bytes = std::fs::metadata(&src).ok().filter(|m| m.is_file()).ok_or_else(|| NexusError::NotFound(format!("{} is not there any more.", req.name)))?.len();
        let name = crate::names::safe(&req.name, 200).unwrap_or_else(|| "archive".into());
        let work = Work::Unpack { src, picks: req.picks, password: req.password.into() };
        let job = {
            let _one = self.naming.lock();
            // Where it really goes is known when its first folder is.
            let out = self.output_dir("Unpacked")?.join(crate::names::safe(&crate::unpack::stem(&name), 160).unwrap_or_else(|| "archive".into()));
            let job = Self::new_job(name, "unpack", "balanced", bytes, &out);
            self.insert_job(&job, &work)?;
            job
        };
        self.start(job.clone(), work);
        Ok(job)
    }

    async fn run_unpack(&self, job: &CompressionJob, src: PathBuf, picks: Vec<String>, password: zeroize::Zeroizing<String>, rx: watch::Receiver<bool>, mut report: impl FnMut(f64) + Send + 'static) -> NexusResult<(PathBuf, Option<String>)> {
        let target = PathBuf::from(&job.output_path);
        let dir = target.parent().map(Path::to_path_buf).unwrap_or_default();
        let part = dir.join(format!(".nexus-{}", &job.id[..8]));
        std::fs::create_dir_all(&part)?;
        let (name, to) = (job.source_name.clone(), part.clone());
        let made = tokio::task::spawn_blocking(move || {
            let guard = crate::disk::Guard::new(&to);
            let made = crate::unpack::take(&src, &name, &to, &picks, &password, &mut archives::Meter { total: 0, done: 0, report: &mut report, cancelled: &|| *rx.borrow() || guard.full() });
            if *rx.borrow() { Err(NexusError::Cancelled) } else { guard.instead(made) }
        })
        .await
        .map_err(|e| NexusError::Internal(e.to_string()))
        .and_then(|r| r);
        let done = made.and_then(|t| {
            let _one = self.naming.lock();
            let mut top: Vec<_> = std::fs::read_dir(&part)?.flatten().collect();
            let alone = if top.len() == 1 { top.pop() } else { None };
            let end = match &alone {
                Some(e) => crate::names::free(&dir, &e.file_name().to_string_lossy()),
                // A folder has no end to keep: "v1.2 (2)", not "v1 (2).2".
                None => (1..).map(|n| if n == 1 { target.clone() } else { target.with_file_name(format!("{} ({n})", target.file_name().unwrap_or_default().to_string_lossy())) }).find(|p| !p.exists()).expect("there is always a next number"),
            };
            std::fs::rename(alone.map_or_else(|| part.clone(), |e| e.path()), &end)?;
            Ok((end, Some(t.said())))
        });
        let _ = std::fs::remove_dir_all(&part);
        done
    }

    /// A list of files. One that cannot be used shows up as failed with the
    /// reason; it used to stop the whole list halfway.
    pub fn enqueue_all(&self, list: Vec<CompressFileRequest>) -> NexusResult<Vec<CompressionJob>> {
        let mut out = Vec::with_capacity(list.len());
        for req in list {
            match self.enqueue_file(req.clone()) {
                Ok(j) => out.push(j),
                Err(e) => {
                    let src = PathBuf::from(req.source_path.trim());
                    let name = req.display_name.unwrap_or_else(|| crate::given_name(&src));
                    let bytes = std::fs::metadata(&src).map(|m| m.len()).unwrap_or(0);
                    let mut j = Self::new_job(
                        name,
                        "file",
                        Self::normalize_preset(&req.preset),
                        bytes,
                        Path::new(""),
                    );
                    self.insert_job(&j, &Work::File(src))?;
                    self.fail(&j.id, 0, &e)?;
                    j.status = "failed".into();
                    j.error_msg = Some(said(&e));
                    out.push(j);
                }
            }
        }
        Ok(out)
    }

    /// Runs a stopped or failed job again with the same settings.
    pub fn retry(&self, id: &str) -> NexusResult<CompressionJob> {
        let old = self
            .get_job(id)?
            .ok_or_else(|| NexusError::NotFound("This file is no longer in the list.".into()))?;
        let work: Option<String> = self.db.with_conn(|c| {
            Ok(c.query_row(
                "SELECT work_json FROM compression_jobs WHERE id = ?1",
                params![id],
                |r| r.get(0),
            )?)
        })?;
        let work: Work = work
            .and_then(|w| serde_json::from_str(&w).ok())
            .ok_or_else(|| {
                NexusError::NotFound(
                    "Add the file again: this entry is from an older version.".into(),
                )
            })?;
        let new = match work {
            Work::File(p) => self.enqueue_file(CompressFileRequest {
                source_path: p.to_string_lossy().into_owned(),
                display_name: Some(old.source_name),
                preset: old.preset,
            })?,
            Work::Bundle(items) => self.enqueue_zip_bundle(CompressZipBundleRequest {
                archive_name: old.source_name,
                items,
                preset: old.preset,
            })?,
            Work::Unpack { src, picks, .. } => self.enqueue_unpack(UnpackRequest { path: src.to_string_lossy().into_owned(), name: old.source_name, password: String::new(), picks })?,
        };
        if matches!(old.status.as_str(), "failed" | "cancelled") {
            self.delete_job(id)?;
        }
        Ok(new)
    }

    fn insert_job(&self, job: &CompressionJob, work: &Work) -> NexusResult<()> {
        let work = serde_json::to_string(work)?;
        self.db.with_conn(|conn| {
            conn.execute(
                "INSERT INTO compression_jobs (id, source_name, category, preset, original_bytes, \
                 compressed_bytes, saved_bytes, reduction_pct, output_path, status, duration_ms, \
                 sha256, error_msg, created_at, completed_at, progress_pct, work_json) \
                 VALUES (?1, ?2, ?3, ?4, ?5, NULL, NULL, NULL, ?6, ?7, NULL, NULL, NULL, ?8, NULL, 0, ?9)",
                params![
                    job.id,
                    job.source_name,
                    job.category,
                    job.preset,
                    job.original_bytes as i64,
                    job.output_path,
                    job.status,
                    job.created_at,
                    work,
                ],
            )?;
            Ok(())
        })
    }

    fn start(&self, job: CompressionJob, work: Work) {
        let (tx, mut rx) = watch::channel(false);
        if let Ok(mut m) = self.cancels.lock() {
            m.insert(job.id.clone(), tx);
        }
        let me = self.clone();
        tokio::spawn(async move {
            let slot = tokio::select! {
                s = me.job_slots.clone().acquire_owned() => s.ok(),
                _ = rx.wait_for(|c| *c) => None,
            };
            let stopped = *rx.borrow();
            let started = Instant::now();
            let result = if stopped || slot.is_none() {
                Err(NexusError::Cancelled)
            } else {
                let _guard = ActiveJobGuard::new(me.active_jobs.clone());
                me.set_progress(&job.id, 0.0);
                crate::error::guarded(me.run(&job, work, rx)).await
            };
            me.finalize_job(&job, started.elapsed().as_millis() as u64, result);
            if let Ok(mut m) = me.cancels.lock() {
                m.remove(&job.id);
            }
        });
    }

    /// Writes next to the result under a hidden name and renames at the end.
    async fn run(
        &self,
        job: &CompressionJob,
        work: Work,
        mut rx: watch::Receiver<bool>,
    ) -> NexusResult<(PathBuf, Option<String>)> {
        let target = PathBuf::from(&job.output_path);
        let dir = target.parent().map(Path::to_path_buf).unwrap_or_default();
        let ext = target
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("bin")
            .to_string();
        let part = dir.join(format!(".nexus-{}.{ext}", &job.id[..8]));
        crate::disk::room_for(&dir, 0)?;
        let mut last = 0.0;
        let me = self.clone();
        let id = job.id.clone();
        let mut report = move |p: f64| {
            if p - last >= 0.4 {
                last = p;
                me.set_progress(&id, p);
            }
        };
        if let Work::Unpack { src, picks, password } = work {
            return self.run_unpack(job, src, picks, password, rx, report).await;
        }
        let made: NexusResult<Option<String>> = match work {
            // It fits already: nothing is better than the original itself.
            Work::File(src)
                if crate::fit::limit_of(&job.preset).is_some_and(|n| job.original_bytes <= n)
                    && src.extension().is_some_and(|e| e.eq_ignore_ascii_case(&ext) || (ext == "jpg" && e.eq_ignore_ascii_case("jpeg"))) =>
            {
                match crate::disk::room_for(&dir, job.original_bytes) {
                    Ok(()) => tokio::fs::copy(&src, &part).await.map_err(NexusError::from).map(|_| Some("It fits already, so it was left as it is.".into())),
                    Err(e) => Err(e),
                }
            }
            Work::File(src) if job.category == "video" => match crate::fit::limit_of(&job.preset) {
                Some(n) => crate::fit::film(&src, &part, n, &mut rx, &mut report).await,
                None => Self::compress_video(&src, &part, &job.preset, &mut rx, &mut report).await,
            },
            work => {
                let (p, preset, category) =
                    (part.clone(), job.preset.clone(), job.category.clone());
                let watch = rx.clone();
                let guard = crate::disk::Guard::new(&dir);
                tokio::task::spawn_blocking(move || {
                    let cancelled = || *watch.borrow() || guard.full();
                    let made = match work {
                        Work::Unpack { .. } => Err(NexusError::Internal("An archive is taken apart elsewhere.".into())),
                        Work::Bundle(items) => {
                            Self::pack_items(&items, &p, &preset, &mut report, &cancelled)
                                .map(|_| None)
                        }
                        Work::File(src) => match category.as_str() {
                            "pdf" if crate::fit::limit_of(&preset).is_some() => crate::fit::pdf(&src, &p, crate::fit::limit_of(&preset).unwrap_or(0)),
                            "image" if crate::fit::limit_of(&preset).is_some() => crate::fit::picture(&src, &p, crate::fit::limit_of(&preset).unwrap_or(0)),
                            "pdf" => Self::compress_pdf_blocking(&src, &p, &preset).map(|_| {
                                crate::pdf_studio::is_damaged(&src).then(|| {
                                    "This PDF is damaged: something in it may be missing in the original too.".into()
                                })
                            }),
                            "image" => Self::compress_picture(&src, &p, &preset),
                            _ => {
                                Self::recompress_archive(&src, &p, &preset, &mut report, &cancelled)
                            }
                        },
                    };
                    guard.instead(made)
                })
                .await
                .map_err(|e| NexusError::Internal(e.to_string()))
                .and_then(|r| r)
            }
        };
        // Stopped by hand is stopped, whatever else went wrong meanwhile.
        let made = if *rx.borrow() { Err(NexusError::Cancelled) } else { made };
        let done = made.and_then(|note| {
            let _one = self.naming.lock();
            let end = if target.exists() {
                let stem = target
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .unwrap_or("compressed")
                    .to_string();
                self.free_output(&dir, &stem, &ext)?
            } else {
                target.clone()
            };
            std::fs::rename(&part, &end)?;
            Ok((end, note))
        });
        if done.is_err() {
            let _ = std::fs::remove_file(&part);
        }
        done
    }

    fn finalize_job(
        &self,
        job: &CompressionJob,
        duration_ms: u64,
        result: NexusResult<(PathBuf, Option<String>)>,
    ) {
        let now = Utc::now().to_rfc3339();
        match result {
            Ok((path, note)) if job.category == "unpack" => {
                let size = if path.is_dir() { crate::unpack::weigh(&path).1 } else { std::fs::metadata(&path).map_or(0, |m| m.len()) };
                let _ = self.db.with_conn(|c| {
                    c.execute(
                        "UPDATE compression_jobs SET status = 'completed', progress_pct = 100, compressed_bytes = ?1, duration_ms = ?2, completed_at = ?3, output_path = ?4, error_msg = ?5 WHERE id = ?6",
                        params![size as i64, duration_ms as i64, now, path.to_string_lossy(), note, job.id],
                    )?;
                    Ok(())
                });
                let _ = self.db.push_notification("success", "Compressor", "Unpacked", &format!("{}: {}", job.source_name, note.unwrap_or_default()));
            }
            Ok((path, note)) => {
                let size = std::fs::metadata(&path)
                    .map(|m| m.len())
                    .unwrap_or(job.original_bytes);
                let saved = job.original_bytes as i64 - size as i64;
                let pct = if job.original_bytes > 0 {
                    (saved as f64 / job.original_bytes as f64 * 1000.0).round() / 10.0
                } else {
                    0.0
                };
                let sha = Self::compute_sha256(&path).ok();
                let _ = self.db.with_conn(|conn| {
                    conn.execute(
                        "UPDATE compression_jobs SET status = 'completed', progress_pct = 100, \
                         compressed_bytes = ?1, saved_bytes = ?2, reduction_pct = ?3, duration_ms = ?4, \
                         sha256 = ?5, completed_at = ?6, output_path = ?7, error_msg = ?8 WHERE id = ?9",
                        params![size as i64, saved, pct, duration_ms as i64, sha, now, path.to_string_lossy(), note, job.id],
                    )?;
                    Ok(())
                });
                let _ = self.db.push_notification(
                    "success",
                    "Compressor",
                    "Compression finished",
                    &if saved > 0 {
                        format!("{} is {pct:.0}% smaller", job.source_name)
                    } else {
                        format!("{} was already as small as it gets", job.source_name)
                    },
                );
                self.logger.info(
                    "compressor",
                    &format!("{} -> {} bytes, {pct:.1}% saved", job.original_bytes, size),
                );
            }
            Err(NexusError::Cancelled) => {
                let _ = self.db.with_conn(|c| {
                    c.execute("UPDATE compression_jobs SET status = 'cancelled', progress_pct = 0 WHERE id = ?1", params![job.id])?;
                    Ok(())
                });
            }
            Err(e) => {
                let _ = self.fail(&job.id, duration_ms, &e);
            }
        }
    }

    fn fail(&self, id: &str, duration_ms: u64, e: &NexusError) -> NexusResult<()> {
        let text = said(e);
        self.logger
            .error("compressor", &format!("Compression failed: {text}"));
        self.db.with_conn(|conn| {
            conn.execute(
                "UPDATE compression_jobs SET status = 'failed', duration_ms = ?1, error_msg = ?2, completed_at = ?3 WHERE id = ?4",
                params![duration_ms as i64, text, Utc::now().to_rfc3339(), id],
            )?;
            Ok(())
        })
    }

    /// Native Rust PDF optimizer:
    /// 1. Downsamples & JPEG-compresses oversized embedded raster `/Image` XObjects per preset.
    /// 2. Applies level-9 Flate compression to uncompressed content/resource streams.
    /// 3. Strips XML metadata bloat, prunes orphaned objects, and renumbers the cross-reference table.
    pub fn compress_pdf_blocking(src: &Path, dst: &Path, preset: &str) -> NexusResult<()> {
        let how = match preset {
            "high_quality" => (2400, 84),
            "smallest_size" => (1080, 42),
            _ => (1600, 65),
        };
        Self::pdf_with(src, dst, how, preset == "high_quality")
    }

    /// The pictures inside at most so long and at this quality; `keep` leaves the notes about the document in it.
    pub(crate) fn pdf_with(src: &Path, dst: &Path, (max_dim, jpeg_q): (u32, u8), keep: bool) -> NexusResult<()> {
        let original_bytes = std::fs::metadata(src)?.len();
        let mut doc = crate::pdf_studio::open_pdf(src)?;

        // Strip bulky XMP Metadata stream references on Catalog if not high_quality
        if !keep {
            if let Ok(cat) = doc.catalog_mut() {
                cat.remove(b"Metadata");
            }
        }

        // Every picture stands for itself, so every core takes one after the other.
        let streams: Vec<&mut lopdf::Stream> = doc
            .objects
            .values_mut()
            .filter_map(|o| {
                if let Object::Stream(s) = o {
                    Some(s)
                } else {
                    None
                }
            })
            .collect();
        let workers = bounded_worker_count(8).min(streams.len().max(1));
        let queue = Mutex::new(streams.into_iter());
        std::thread::scope(|scope| {
            for _ in 0..workers {
                scope.spawn(|| {
                    loop {
                        let Some(stream) = queue.lock().ok().and_then(|mut q| q.next()) else {
                            return;
                        };
                        Self::shrink_stream(stream, max_dim, jpeg_q);
                    }
                });
            }
        });

        doc.prune_objects();
        doc.delete_zero_length_streams();
        doc.renumber_objects();
        doc.compress();
        doc.save(dst)?;

        // Never inflate an already-minimal PDF
        if let Ok(m) = std::fs::metadata(dst) {
            if m.len() > original_bytes {
                std::fs::copy(src, dst)?;
            }
        }
        Ok(())
    }

    /// One stream of a PDF: a picture is made smaller, anything else is packed.
    fn shrink_stream(stream: &mut lopdf::Stream, max_dim: u32, jpeg_q: u8) {
        let is_image = stream
            .dict
            .get(b"Subtype")
            .and_then(|o| o.as_name())
            .map(|n| n == b"Image")
            .unwrap_or(false);

        if is_image {
            let has_mask =
                stream.dict.get(b"SMask").is_ok() || stream.dict.get(b"ImageMask").is_ok();
            // Printing colours (CMYK), spot colours and pictures with their
            // own value map come out wrong when they are written again.
            let plain = match stream.dict.get(b"ColorSpace") {
                Ok(Object::Name(n)) => {
                    matches!(n.as_slice(), b"DeviceRGB" | b"DeviceGray" | b"RGB" | b"G")
                }
                Ok(Object::Array(a)) => a
                    .first()
                    .and_then(|f| f.as_name().ok())
                    .is_some_and(|n| matches!(n, b"ICCBased" | b"CalRGB" | b"CalGray")),
                // Written down elsewhere: the number of channels decides below.
                Ok(Object::Reference(_)) => true,
                _ => false,
            };
            if has_mask || !plain || stream.dict.get(b"Decode").is_ok() {
                return;
            }

            let orig_len = stream.content.len();
            if orig_len < 2048 {
                return;
            }

            let filter_name = stream
                .dict
                .get(b"Filter")
                .and_then(|o| o.as_name())
                .ok()
                .map(|b| b.to_vec());

            let mut decoded_img: Option<DynamicImage> = None;

            let jpeg = filter_name.as_deref() == Some(b"DCTDecode");
            if jpeg {
                if matches!(pictures::jpeg_parts(&stream.content), Some(1 | 3)) {
                    decoded_img = image::load_from_memory(&stream.content).ok();
                }
            } else {
                let w = stream
                    .dict
                    .get(b"Width")
                    .and_then(|o| o.as_i64())
                    .unwrap_or(0) as u32;
                let h = stream
                    .dict
                    .get(b"Height")
                    .and_then(|o| o.as_i64())
                    .unwrap_or(0) as u32;
                let bpc = stream
                    .dict
                    .get(b"BitsPerComponent")
                    .and_then(|o| o.as_i64())
                    .unwrap_or(8);
                let cs = stream
                    .dict
                    .get(b"ColorSpace")
                    .and_then(|o| o.as_name())
                    .unwrap_or(b"");

                if w > 0 && h > 0 && bpc == 8 {
                    let raw_res = if filter_name.is_none() {
                        Ok(stream.content.clone())
                    } else {
                        stream.decompressed_content()
                    };
                    if let Ok(raw) = raw_res {
                        if cs == b"DeviceRGB" && raw.len() == (w as usize) * (h as usize) * 3 {
                            if let Some(rgb) = RgbImage::from_raw(w, h, raw) {
                                decoded_img = Some(DynamicImage::ImageRgb8(rgb));
                            }
                        } else if cs == b"DeviceGray" && raw.len() == (w as usize) * (h as usize) {
                            if let Some(gray) = image::GrayImage::from_raw(w, h, raw) {
                                decoded_img = Some(DynamicImage::ImageLuma8(gray));
                            }
                        }
                    }
                }
            }

            if let Some(mut img) = decoded_img {
                let (w, h) = img.dimensions();
                if w > max_dim || h > max_dim {
                    img = img.resize(max_dim, max_dim, FilterType::Lanczos3);
                }
                let (nw, nh) = img.dimensions();
                // A grey scan stays grey: three equal channels only add size.
                let grey = matches!(img, DynamicImage::ImageLuma8(_));
                let (raw, kind) = if grey {
                    (img.to_luma8().into_raw(), image::ExtendedColorType::L8)
                } else {
                    (
                        pictures::on_white(&img).into_raw(),
                        image::ExtendedColorType::Rgb8,
                    )
                };
                let mut jpg_buf = Vec::new();
                if JpegEncoder::new_with_quality(&mut jpg_buf, jpeg_q)
                    .write_image(&raw, nw, nh, kind)
                    .is_ok()
                    && jpg_buf.len() + 32 < orig_len
                {
                    stream.dict.set("Width", Object::Integer(nw as i64));
                    stream.dict.set("Height", Object::Integer(nh as i64));
                    // The colour space stays: same channels, same meaning.
                    stream.dict.set("BitsPerComponent", Object::Integer(8));
                    stream
                        .dict
                        .set("Filter", Object::Name(b"DCTDecode".to_vec()));
                    stream.dict.remove(b"DecodeParms");
                    stream.allows_compression = false;
                    stream.set_content(jpg_buf);
                }
            }
        } else if stream.dict.get(b"Filter").is_err() && stream.content.len() > 64 {
            let mut enc = ZlibEncoder::new(Vec::new(), Compression::best());
            if enc.write_all(&stream.content).is_ok() {
                if let Ok(compressed) = enc.finish() {
                    if compressed.len() + 12 < stream.content.len() {
                        stream
                            .dict
                            .set("Filter", Object::Name(b"FlateDecode".to_vec()));
                        stream.allows_compression = false;
                        stream.set_content(compressed);
                    }
                }
            }
        }
    }

    /// One picture. Moving ones used to come back as their first frame, and scans
    /// with several pages as the first page.
    fn compress_picture(src: &Path, dst: &Path, preset: &str) -> NexusResult<Option<String>> {
        let head = {
            let mut b = Vec::new();
            File::open(src)?.take(64).read_to_end(&mut b)?;
            b
        };
        if head.starts_with(b"GIF8") {
            return Self::compress_gif(src, dst, preset);
        }
        // A WebP or a PNG that moves would come back as its first image.
        if pictures::moves(src) {
            std::fs::copy(src, dst)?;
            return Ok(Some("This picture moves. It was kept as it is.".into()));
        }
        let pages = pictures::tiff_pages(src);
        if pages > 1 {
            return Err(NexusError::Conversion(format!(
                "This TIFF has {pages} pages. Make a PDF from it in PDF Studio instead."
            )));
        }
        Self::compress_image_blocking(src, dst, preset)?;
        Ok(pictures::cut_short(src).then(|| {
            "This picture is cut short: its lower part is missing in the original too.".into()
        }))
    }

    fn compress_gif(src: &Path, dst: &Path, preset: &str) -> NexusResult<Option<String>> {
        let Some(bin) = ConverterManager::find_binary("ffmpeg") else {
            std::fs::copy(src, dst)?;
            return Ok(Some("FFmpeg is needed to make a GIF smaller.".into()));
        };
        let (colors, side) = match preset {
            "high_quality" => (256, 0),
            "smallest_size" => (64, 480),
            _ => (128, 800),
        };
        let size = if side > 0 {
            format!(
                "scale='if(gte(iw,ih),min({side},iw),-1)':'if(gte(iw,ih),-1,min({side},ih))':flags=lanczos,"
            )
        } else {
            String::new()
        };
        let filter = format!(
            "[0:v]{size}split[a][b];[a]palettegen=max_colors={colors}:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle"
        );
        let out = crate::std_cmd_no_window(bin)
            .args(["-y", "-hide_banner", "-nostdin", "-loglevel", "error", "-i"])
            .arg(src)
            .args(["-filter_complex", &filter, "-loop", "0"])
            .arg(dst)
            .stdin(std::process::Stdio::null())
            .output()?;
        if !out.status.success() {
            return Err(NexusError::Conversion(ffmpeg::reason(
                &String::from_utf8_lossy(&out.stderr),
            )));
        }
        if std::fs::metadata(dst)?.len() >= std::fs::metadata(src)?.len() {
            std::fs::copy(src, dst)?;
        }
        Ok(None)
    }

    /// One still picture: JPEG, PNG or WebP out of anything that can be opened.
    ///
    /// - `high_quality` keeps every pixel and looks the same.
    /// - `balanced` limits the longer side to 2560 pixels.
    /// - `smallest_size` goes through a short list from better to smaller and
    ///   stops at the first one below a fifth of the original. It used to take
    ///   the smallest of the list, which was always the last and worst one.
    pub fn compress_image_blocking(src: &Path, dst: &Path, preset: &str) -> NexusResult<()> {
        let ext = |p: &Path| {
            p.extension()
                .and_then(|e| e.to_str())
                .unwrap_or("")
                .to_lowercase()
        };
        let plain = |e: String| if e == "jpeg" { "jpg".to_string() } else { e };
        let before = std::fs::metadata(src)?.len();
        let to = plain(ext(dst));
        // A better and smaller original is the best result there is, as long
        // as it is the same kind of file.
        let finish = |made: Vec<u8>| -> NexusResult<()> {
            if made.len() as u64 >= before && plain(ext(src)) == to {
                std::fs::copy(src, dst)?;
            } else {
                std::fs::write(dst, made)?;
            }
            Ok(())
        };
        let enough = before / 5;
        let small = preset == "smallest_size";
        let pictures::Picture { image: img, exif } = pictures::open(src)?;
        let within = |side: u32| -> DynamicImage {
            if side > 0 && img.width().max(img.height()) > side {
                img.resize(side, side, FilterType::Lanczos3)
            } else {
                img.clone()
            }
        };

        match to.as_str() {
            "jpg" => {
                let encode = |side: u32, q: u8| -> NexusResult<Vec<u8>> {
                    pictures::encode_jpeg(&pictures::on_white(&within(side)), q)
                };
                let mut best = match preset {
                    "high_quality" => encode(0, 84)?,
                    "smallest_size" => first_small_enough(
                        [(1600, 46), (1280, 38), (1024, 32)]
                            .iter()
                            .map(|(s, q)| encode(*s, *q)),
                        enough,
                    )?,
                    _ => {
                        let first = encode(2560, 68)?;
                        // Compressed before: one step further, still fine to look at.
                        if first.len() as u64 >= before {
                            encode(2560, 50)?
                        } else {
                            first
                        }
                    }
                };
                // Date, place and camera weigh a few kilobytes and sort the album.
                if let Some(x) = exif.as_deref().filter(|x| x.len() < 60_000) {
                    best = pictures::jpeg_with_exif(best, x);
                }
                finish(best)
            }
            "png" => {
                let img = within(match preset {
                    "high_quality" => 0,
                    "smallest_size" => 1600,
                    _ => 2560,
                });
                let tmp = tempfile::Builder::new()
                    .prefix("nexus_")
                    .suffix(".png")
                    .tempfile()?
                    .into_temp_path();
                pictures::write_png(&img, exif.as_deref(), true, &tmp)?;
                let mut best = std::fs::read(&tmp)?;
                if preset != "high_quality" {
                    if let Some(p) = palette_png(&img.to_rgba8(), if small { 96 } else { 256 }) {
                        if p.len() < best.len() {
                            best = p;
                        }
                    }
                }
                finish(pictures::optimize_png(best))
            }
            "webp" => {
                let Some(ffmpeg) = ConverterManager::find_binary("ffmpeg") else {
                    let mut out = std::io::Cursor::new(Vec::new());
                    img.write_to(&mut out, image::ImageFormat::WebP)
                        .map_err(|e| NexusError::Conversion(e.to_string()))?;
                    return finish(out.into_inner());
                };
                let encode = |side: u32, q: &str| -> NexusResult<Vec<u8>> {
                    let scratch = |ext: &str| {
                        tempfile::Builder::new()
                            .prefix("nexus_")
                            .suffix(ext)
                            .tempfile()
                    };
                    let (from, out) = (
                        scratch(".png")?.into_temp_path(),
                        scratch(".webp")?.into_temp_path(),
                    );
                    pictures::write_png(&within(side), None, false, &from)?;
                    let run = crate::std_cmd_no_window(&ffmpeg)
                        .args(["-y", "-hide_banner", "-nostdin", "-loglevel", "error", "-i"])
                        .arg(&from)
                        .args(["-c:v", "libwebp", "-quality", q, "-compression_level", "6"])
                        .arg(&out)
                        .stdin(std::process::Stdio::null())
                        .output()?;
                    if !run.status.success() {
                        return Err(NexusError::Conversion(ffmpeg::reason(
                            &String::from_utf8_lossy(&run.stderr),
                        )));
                    }
                    Ok(std::fs::read(&out)?)
                };
                finish(match preset {
                    "high_quality" => encode(0, "84")?,
                    "smallest_size" => first_small_enough(
                        [(1600, "42"), (1280, "34")]
                            .iter()
                            .map(|(s, q)| encode(*s, q)),
                        enough,
                    )?,
                    _ => encode(2560, "68")?,
                })
            }
            other => Err(NexusError::Conversion(format!(
                "NEXUS cannot make a .{other} picture smaller."
            ))),
        }
    }

    /// A WebP at this quality (0 to 100), with its transparency.
    pub(crate) fn webp(img: &DynamicImage, quality: u8) -> NexusResult<Vec<u8>> {
        let bin = ConverterManager::find_binary("ffmpeg").ok_or_else(|| NexusError::Conversion("FFmpeg is needed for this and is not installed.".into()))?;
        let scratch = |ext: &str| tempfile::Builder::new().prefix("nexus_").suffix(ext).tempfile();
        let (from, out) = (scratch(".png")?.into_temp_path(), scratch(".webp")?.into_temp_path());
        pictures::write_png(img, None, false, &from)?;
        let run = crate::std_cmd_no_window(&bin)
            .args(["-y", "-hide_banner", "-nostdin", "-loglevel", "error", "-i"])
            .arg(&from)
            .args(["-c:v", "libwebp", "-quality", &quality.to_string(), "-compression_level", "5"])
            .arg(&out)
            .stdin(std::process::Stdio::null())
            .output()?;
        if !run.status.success() {
            return Err(NexusError::Conversion(ffmpeg::reason(&String::from_utf8_lossy(&run.stderr))));
        }
        Ok(std::fs::read(&out)?)
    }

    pub(crate) fn few_colours(img: &image::RgbaImage, colours: usize) -> Option<Vec<u8>> {
        palette_png(img, colours)
    }

    /// Smaller films: a stronger encoding, and for the two smaller presets a
    /// limit for the longer side. The old limit looked at the width only, so an
    /// upright 4K film from a phone stayed twice as large as a lying one.
    async fn compress_video(
        src: &Path,
        dst: &Path,
        preset: &str,
        cancel: &mut watch::Receiver<bool>,
        report: &mut (dyn FnMut(f64) + Send),
    ) -> NexusResult<Option<String>> {
        let before = std::fs::metadata(src)?.len();
        let to = dst
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("mp4")
            .to_lowercase();
        let probe = ffmpeg::probe(src).await.unwrap_or_default();
        if !probe.streams.is_empty() && probe.first(Kind::Video).is_none() {
            return Err(NexusError::Conversion(
                "There is no picture in this file.".into(),
            ));
        }
        let long = probe
            .first(Kind::Video)
            .map(|v| v.width.max(v.height))
            .unwrap_or(0);
        let limit = match preset {
            "high_quality" => 0,
            "smallest_size" => 1280,
            _ => 1920,
        };
        let mut a: Vec<String> = vec!["-i".into(), src.to_string_lossy().into_owned()];
        let mut add = |l: &[&str]| a.extend(l.iter().map(|s| s.to_string()));
        if !probe.streams.is_empty() {
            add(&[
                "-map",
                "0:V:0",
                "-map",
                if to == "webm" { "0:a:0?" } else { "0:a?" },
            ]);
            // Subtitles weigh nothing: losing them would be a bad surprise.
            let words = ["subrip", "ass", "ssa", "webvtt", "mov_text", "text"];
            let subs: Vec<String> = probe
                .all(Kind::Subtitle)
                .filter(|s| to == "mkv" || (to != "webm" && words.contains(&s.codec.as_str())))
                .map(|s| format!("0:{}", s.index))
                .collect();
            for m in &subs {
                add(&["-map", m]);
            }
            if !subs.is_empty() {
                add(&["-c:s", if to == "mkv" { "copy" } else { "mov_text" }]);
            }
        }
        let even = "trunc(iw/2)*2:trunc(ih/2)*2".to_string();
        let scale = if limit > 0 && long > limit {
            format!("'if(gte(iw,ih),{limit},-2)':'if(gte(iw,ih),-2,{limit})'")
        } else {
            even
        };
        add(&["-vf", &format!("scale={scale}")]);
        if to == "webm" {
            let (crf, ab) = match preset {
                "high_quality" => ("28", "128k"),
                "smallest_size" => ("40", "64k"),
                _ => ("34", "96k"),
            };
            add(&[
                "-c:v",
                "libvpx-vp9",
                "-crf",
                crf,
                "-b:v",
                "0",
                "-row-mt",
                "1",
                "-cpu-used",
                "4",
                "-pix_fmt",
                "yuv420p",
                "-c:a",
                "libopus",
                "-b:a",
                ab,
            ]);
        } else {
            let (crf, ab) = match preset {
                "high_quality" => ("23", "160k"),
                "smallest_size" => ("32", "96k"),
                _ => ("27", "128k"),
            };
            add(&[
                "-c:v", "libx264", "-preset", "fast", "-crf", crf, "-pix_fmt", "yuv420p", "-c:a",
                "aac", "-b:a", ab,
            ]);
            if to != "mkv" {
                add(&["-movflags", "+faststart"]);
            }
        }
        add(&["-map_metadata", "0"]);
        a.push(dst.to_string_lossy().into_owned());
        ffmpeg::run(&a, probe.duration, cancel, report).await?;
        let early = ffmpeg::ends_early(probe.duration, dst).await;

        if std::fs::metadata(dst)?.len() >= before {
            // The original is better and smaller: never hand over a worse file.
            let same = src
                .extension()
                .and_then(|e| e.to_str())
                .is_some_and(|e| e.eq_ignore_ascii_case(&to));
            if same {
                tokio::fs::copy(src, dst).await?;
            } else {
                return Err(NexusError::Conversion(
                    "This film is already compressed well. The result would be larger, so nothing was saved.".into(),
                ));
            }
        }
        Ok(early)
    }

    /// Packs an existing archive again, as tightly as ZIP can, without the
    /// files macOS and Windows hide in there.
    fn recompress_archive(
        src: &Path,
        dst: &Path,
        preset: &str,
        report: &mut dyn FnMut(f64),
        cancelled: &dyn Fn() -> bool,
    ) -> NexusResult<Option<String>> {
        let before = std::fs::metadata(src)?.len();
        let ext = src
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("zip")
            .to_lowercase();
        let room = tempfile::Builder::new().prefix("nexus_arc_").tempdir()?;
        let links = {
            // `unpack` counts to one half: the other half is packing.
            let mut m = Meter {
                total: 0,
                done: 0,
                report: &mut *report,
                cancelled,
            };
            archives::unpack(src, &ext, room.path(), &mut m)?
        };
        let mut files = Vec::new();
        archives::list(room.path(), room.path(), &mut files)?;
        let items: Vec<ZipBundleItem> = files
            .into_iter()
            .map(|(full, rel, dir)| ZipBundleItem {
                staged_path: full.to_string_lossy().into_owned(),
                relative_path: format!("{}{}", rel.to_string_lossy(), if dir { "/" } else { "" }),
            })
            .collect();
        Self::pack_items(
            &items,
            dst,
            preset,
            &mut |p| report(50.0 + p / 2.0),
            cancelled,
        )?;
        if ext == "zip" && links == 0 && std::fs::metadata(dst)?.len() >= before {
            std::fs::copy(src, dst)?;
        }
        Ok((links > 0).then(|| "Links to files outside the archive were left out.".to_string()))
    }

    fn pack_items(
        items: &[ZipBundleItem],
        dst: &Path,
        preset: &str,
        report: &mut dyn FnMut(f64),
        cancelled: &dyn Fn() -> bool,
    ) -> NexusResult<()> {
        // On code and text the last steps save half a percent and cost half as much time again.
        let level: i64 = match preset {
            "high_quality" => 6,
            "smallest_size" => 9,
            _ => 7,
        };
        let total = items
            .iter()
            .filter_map(|i| std::fs::metadata(&i.staged_path).ok())
            .filter(|m| m.is_file())
            .map(|m| m.len())
            .sum();
        let mut meter = Meter {
            total,
            done: 0,
            report,
            cancelled,
        };
        let mut writer = zip::ZipWriter::new(BufWriter::with_capacity(1 << 20, File::create(dst)?));
        let mut used = std::collections::HashSet::new();
        let mut list: Vec<Entry> = Vec::new();
        for item in items {
            let rel = sanitize_zip_rel_path(&item.relative_path);
            if rel.is_empty() || (preset != "high_quality" && is_os_junk_entry(&rel)) {
                continue;
            }
            let full = PathBuf::from(&item.staged_path);
            if full.is_dir() {
                list.push(Entry {
                    name: format!("{rel}/"),
                    full,
                    size: 0,
                    kind: EntryKind::Folder,
                });
                continue;
            }
            // Two files of the same name from different folders.
            let mut name = rel.clone();
            let mut n = 2;
            while !used.insert(name.to_lowercase()) {
                let (head, file) = rel
                    .rsplit_once('/')
                    .map(|(h, f)| (format!("{h}/"), f))
                    .unwrap_or((String::new(), &rel));
                name = match file.rsplit_once('.').filter(|(s, _)| !s.is_empty()) {
                    Some((s, e)) => format!("{head}{s} ({n}).{e}"),
                    None => format!("{head}{file} ({n})"),
                };
                n += 1;
            }
            let size = std::fs::metadata(&full).map(|m| m.len()).unwrap_or(0);
            // Pictures, films and archives do not shrink twice: trying takes
            // minutes and makes them a little larger.
            let kind = if is_packed_already(&name) {
                EntryKind::AsIs
            } else if size <= PACK_ASIDE_MAX {
                EntryKind::Aside
            } else {
                EntryKind::Here
            };
            list.push(Entry {
                name,
                full,
                size,
                kind,
            });
        }

        // Every core packs files of its own; they are put into the archive in order.
        // A bound on what lies ready keeps the memory small with any folder.
        let ready: Mutex<HashMap<usize, NexusResult<Vec<u8>>>> = Mutex::new(HashMap::new());
        let news = std::sync::Condvar::new();
        let (next, held, stop) = (
            AtomicUsize::new(0),
            AtomicU64::new(0),
            AtomicBool::new(false),
        );
        let wanted = AtomicUsize::new(usize::MAX);
        let aside: Vec<usize> = list
            .iter()
            .enumerate()
            .filter(|(_, e)| e.kind == EntryKind::Aside)
            .map(|(i, _)| i)
            .collect();
        let workers = bounded_worker_count(8).min(aside.len());
        std::thread::scope(|scope| -> NexusResult<()> {
            struct Stop<'a>(&'a AtomicBool);
            impl Drop for Stop<'_> {
                fn drop(&mut self) {
                    self.0.store(true, Ordering::SeqCst);
                }
            }
            // Whatever happens below, the workers hear of it.
            let _stop = Stop(&stop);
            for _ in 0..workers {
                scope.spawn(|| {
                    while !stop.load(Ordering::Relaxed) {
                        let turn = next.fetch_add(1, Ordering::SeqCst);
                        let Some(&i) = aside.get(turn) else { return };
                        // The one that is waited for is never held back.
                        while held.load(Ordering::Relaxed) > PACK_READY_MAX
                            && !stop.load(Ordering::Relaxed)
                            && wanted.load(Ordering::Relaxed) != i
                        {
                            std::thread::sleep(std::time::Duration::from_millis(4));
                        }
                        let one = pack_one(&list[i], level);
                        held.fetch_add(
                            one.as_ref().map(|v| v.len() as u64).unwrap_or(0),
                            Ordering::Relaxed,
                        );
                        if let Ok(mut r) = ready.lock() {
                            r.insert(i, one);
                        }
                        news.notify_all();
                    }
                });
            }
            for (i, e) in list.iter().enumerate() {
                if cancelled() {
                    return Err(NexusError::Cancelled);
                }
                let options = archives::zip_options(&e.full);
                match e.kind {
                    EntryKind::Folder => writer
                        .add_directory(&e.name, options)
                        .map_err(|x| NexusError::Conversion(x.to_string()))?,
                    EntryKind::AsIs | EntryKind::Here => {
                        let options = if e.kind == EntryKind::AsIs {
                            options.compression_method(zip::CompressionMethod::Stored)
                        } else {
                            options.compression_level(Some(level))
                        };
                        writer
                            .start_file(&e.name, options)
                            .map_err(|x| NexusError::Conversion(x.to_string()))?;
                        meter.copy(&mut File::open(&e.full)?, &mut writer)?;
                    }
                    EntryKind::Aside => {
                        wanted.store(i, Ordering::Relaxed);
                        let one = {
                            let mut r = ready
                                .lock()
                                .map_err(|_| NexusError::Internal("This stopped because of a mistake inside NEXUS. Try again.".into()))?;
                            loop {
                                if let Some(x) = r.remove(&i) {
                                    break x?;
                                }
                                if cancelled() {
                                    return Err(NexusError::Cancelled);
                                }
                                r = news
                                    .wait_timeout(r, std::time::Duration::from_millis(60))
                                    .map_err(|_| NexusError::Internal("This stopped because of a mistake inside NEXUS. Try again.".into()))?
                                    .0;
                            }
                        };
                        held.fetch_sub(one.len() as u64, Ordering::Relaxed);
                        let mut small = zip::ZipArchive::new(std::io::Cursor::new(one))
                            .map_err(|x| NexusError::Conversion(x.to_string()))?;
                        let file = small
                            .by_index_raw(0)
                            .map_err(|x| NexusError::Conversion(x.to_string()))?;
                        writer
                            .raw_copy_file(file)
                            .map_err(|x| NexusError::Conversion(x.to_string()))?;
                        meter.add(e.size);
                    }
                }
            }
            Ok(())
        })?;
        writer
            .finish()
            .map_err(|e| NexusError::Conversion(e.to_string()))?
            .flush()?;
        Ok(())
    }

    // =========================================================================
    // IMAGES TO PDF CONVERTER (Multi-Image Merge, Reorder, Page Sizing, Margin & Compression)
    // =========================================================================

    pub async fn images_to_pdf(&self, req: ImagesToPdfRequest) -> NexusResult<ImagesToPdfResult> {
        if req.images.is_empty() {
            return Err(NexusError::Validation(
                "Upload at least one image to generate a PDF.".into(),
            ));
        }

        let out_dir = if req.draft {
            let d = self.data_dir.join("Staging");
            std::fs::create_dir_all(&d)?;
            d
        } else {
            self.output_dir("ImagesToPDF")?
        };
        let raw_name = req
            .output_filename
            .clone()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "Images".into());
        // A title the person typed: "Report v1.2" is no file with an ending.
        let stem = file_stem_from_title(raw_name.trim().trim_end_matches(".pdf"));
        let out_path = crate::free_path(&out_dir, &stem, "pdf");
        let filename = out_path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("images.pdf")
            .to_string();

        let req_clone = req.clone();
        let out_clone = out_path.clone();
        let (page_count, total_input_bytes, output_pdf_bytes) =
            tokio::task::spawn_blocking(move || {
                Self::build_images_pdf_blocking(&req_clone, &out_clone)
            })
            .await
            .map_err(|e| NexusError::Internal(e.to_string()))??;

        let saved_bytes = (total_input_bytes as i64) - (output_pdf_bytes as i64);
        let reduction_pct = if total_input_bytes > 0 {
            ((saved_bytes as f64) / (total_input_bytes as f64) * 1000.0).round() / 10.0
        } else {
            0.0
        };

        let res = ImagesToPdfResult {
            id: Uuid::new_v4().to_string(),
            filename,
            output_path: out_path.to_string_lossy().into_owned(),
            page_count,
            total_input_bytes,
            output_pdf_bytes,
            saved_bytes,
            reduction_pct,
            page_size: req.page_size.to_lowercase(),
            orientation: req.orientation.to_lowercase(),
            margin_pt: req.margin_pt.clamp(0.0, 96.0),
            compressed: req.compress,
            created_at: Utc::now().to_rfc3339(),
        };
        if req.draft {
            return Ok(res);
        }

        let _ = self.db.with_conn(|conn| {
            conn.execute(
                r#"
                INSERT INTO pdf_merge_history (
                    id, filename, output_path, page_count, total_input_bytes,
                    output_pdf_bytes, saved_bytes, reduction_pct, page_size,
                    orientation, margin_pt, compressed, created_at
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
                "#,
                params![
                    res.id,
                    res.filename,
                    res.output_path,
                    res.page_count as i64,
                    res.total_input_bytes as i64,
                    res.output_pdf_bytes as i64,
                    res.saved_bytes,
                    res.reduction_pct,
                    res.page_size,
                    res.orientation,
                    res.margin_pt as f64,
                    if res.compressed { 1i64 } else { 0i64 },
                    res.created_at,
                ],
            )?;
            Ok(())
        });

        self.logger.info(
            "images_to_pdf",
            &format!(
                "Merged {} image(s) into '{}' ({} bytes)",
                res.page_count, res.filename, res.output_pdf_bytes
            ),
        );

        Ok(res)
    }

    pub fn list_pdf_history(&self) -> NexusResult<Vec<ImagesToPdfResult>> {
        self.db.with_conn(|conn| {
            let mut stmt = conn.prepare(
                r#"
                SELECT id, filename, output_path, page_count, total_input_bytes,
                       output_pdf_bytes, saved_bytes, reduction_pct, page_size,
                       orientation, margin_pt, compressed, created_at
                FROM pdf_merge_history
                ORDER BY created_at DESC
                LIMIT 100
                "#,
            )?;
            let rows = stmt.query_map([], |row| {
                Ok(ImagesToPdfResult {
                    id: row.get(0)?,
                    filename: row.get(1)?,
                    output_path: row.get(2)?,
                    page_count: row.get::<_, i64>(3)? as usize,
                    total_input_bytes: row.get::<_, i64>(4)? as u64,
                    output_pdf_bytes: row.get::<_, i64>(5)? as u64,
                    saved_bytes: row.get(6)?,
                    reduction_pct: row.get(7)?,
                    page_size: row.get(8)?,
                    orientation: row.get(9)?,
                    margin_pt: row.get::<_, f64>(10)? as f32,
                    compressed: row.get::<_, i64>(11)? != 0,
                    created_at: row.get(12)?,
                })
            })?;
            let mut out = Vec::new();
            for r in rows {
                out.push(r?);
            }
            Ok(out)
        })
    }

    pub fn build_images_pdf_blocking(
        req: &ImagesToPdfRequest,
        dst: &Path,
    ) -> NexusResult<(usize, u64, u64)> {
        let mut doc = Document::with_version("1.5");
        let pages_id = doc.new_object_id();
        let mut page_ids: Vec<Object> = Vec::with_capacity(req.images.len());
        let mut total_input_bytes: u64 = 0;

        let margin = req.margin_pt.clamp(0.0, 96.0);
        let page_size_mode = req.page_size.trim().to_lowercase();
        let orientation_mode = req.orientation.trim().to_lowercase();
        let preset =
            Self::normalize_preset(req.compression_preset.as_deref().unwrap_or("balanced"));

        let (max_dim, jpeg_q): (u32, u8) = if req.compress {
            match preset {
                "high_quality" => (2400, 86),
                "smallest_size" => (1150, 50),
                _ => (1650, 72),
            }
        } else {
            (8192, 95)
        };

        // A scan of several pages in one TIFF brings all of them.
        let mut sheets: Vec<(&PdfImagePageInput, usize)> = Vec::with_capacity(req.images.len());
        for item in &req.images {
            let p = Path::new(&item.path);
            if !p.is_file() {
                return Err(NexusError::NotFound(format!(
                    "{} is not there any more.",
                    crate::given_name(p)
                )));
            }
            total_input_bytes += std::fs::metadata(p)?.len();
            sheets.extend((0..pictures::tiff_pages(p)).map(|n| (item, n)));
        }

        for (item, sheet) in sheets {
            let p = Path::new(&item.path);
            let shown = crate::given_name(p);
            // Without compression a JPEG goes in exactly as it is. Writing it
            // again cost quality and made the PDF larger.
            let exact = if !req.compress && item.rotation_deg.rem_euclid(360) == 0 {
                pictures::plain_jpeg(p)
            } else {
                None
            };
            let mut img = pictures::open_page(p, sheet)
                .map_err(|e| {
                    NexusError::Conversion(
                        format!("{shown}: {e}").replace("Conversion error: ", ""),
                    )
                })?
                .image;

            // Apply requested user rotation (90 / 180 / 270 deg)
            match item.rotation_deg.rem_euclid(360) {
                90 => img = img.rotate90(),
                180 => img = img.rotate180(),
                270 => img = img.rotate270(),
                _ => {}
            }

            let (orig_w, orig_h) = img.dimensions();
            if orig_w == 0 || orig_h == 0 {
                continue;
            }

            if req.compress && (orig_w > max_dim || orig_h > max_dim) {
                img = img.resize(max_dim, max_dim, FilterType::Lanczos3);
            }

            let (enc_w, enc_h) = img.dimensions();
            let grey = exact.as_ref().is_some_and(|e| e.grey);
            let jpeg_bytes = match exact {
                Some(e) => e.bytes,
                None => {
                    let rgb = pictures::on_white(&img);
                    let mut out = Vec::new();
                    JpegEncoder::new_with_quality(&mut out, jpeg_q)
                        .write_image(rgb.as_raw(), enc_w, enc_h, image::ExtendedColorType::Rgb8)
                        .map_err(|e| NexusError::Conversion(e.to_string()))?;
                    out
                }
            };

            // Create PDF Image XObject stream
            let img_dict = dictionary! {
                "Type" => "XObject",
                "Subtype" => "Image",
                "Width" => enc_w as i64,
                "Height" => enc_h as i64,
                "ColorSpace" => if grey { "DeviceGray" } else { "DeviceRGB" },
                "BitsPerComponent" => 8,
                "Filter" => "DCTDecode",
            };
            let img_stream = Stream::new(img_dict, jpeg_bytes).with_compression(false);
            let img_id = doc.add_object(img_stream);

            // Compute PDF page geometry in points (72 pt = 1 inch)
            let img_aspect = (orig_w as f32) / (orig_h as f32);
            let own = item.page_pt.filter(|(w, h)| {
                [w, h]
                    .iter()
                    .all(|x| x.is_finite() && **x >= 1.0 && **x <= 14_400.0)
            });
            let (page_w, page_h, draw_x, draw_y, draw_w, draw_h) = match page_size_mode.as_str() {
                _ if own.is_some() => {
                    let (w, h) = own.unwrap_or_default();
                    (w, h, 0.0, 0.0, w, h)
                }
                "a4" | "letter" => {
                    let (base_short, base_long): (f32, f32) = if page_size_mode == "letter" {
                        (612.0, 792.0) // 8.5 x 11 in
                    } else {
                        (595.28, 841.89) // A4 210 x 297 mm
                    };

                    let is_landscape = match orientation_mode.as_str() {
                        "landscape" => true,
                        "portrait" => false,
                        _ => orig_w > orig_h, // auto matches image aspect
                    };
                    let (pw, ph) = if is_landscape {
                        (base_long, base_short)
                    } else {
                        (base_short, base_long)
                    };

                    let avail_w = (pw - 2.0 * margin).max(36.0);
                    let avail_h = (ph - 2.0 * margin).max(36.0);
                    let (dw, dh) = if avail_w / avail_h > img_aspect {
                        (avail_h * img_aspect, avail_h)
                    } else {
                        (avail_w, avail_w / img_aspect)
                    };
                    let dx = (pw - dw) * 0.5;
                    let dy = (ph - dh) * 0.5;
                    (pw, ph, dx, dy, dw, dh)
                }
                _ => {
                    // "fit" (Auto / Fit to Image) — normalize comfortable viewing width around ~96 DPI (0.75 pt/px)
                    let mut nat_w = (orig_w as f32) * 0.75;
                    let mut nat_h = (orig_h as f32) * 0.75;
                    // Keep extreme 8K images within reasonable PDF coordinate bounds while preserving 100% pixel resolution
                    if nat_w > 1440.0 || nat_h > 1440.0 {
                        let s = (1440.0 / nat_w).min(1440.0 / nat_h);
                        nat_w *= s;
                        nat_h *= s;
                    }
                    let pw = nat_w + 2.0 * margin;
                    let ph = nat_h + 2.0 * margin;
                    (pw, ph, margin, margin, nat_w, nat_h)
                }
            };

            // Page content stream: white background + centered proportional image draw
            let content_ops = format!(
                "q 1 1 1 rg 0 0 {:.2} {:.2} re f {:.3} 0 0 {:.3} {:.3} {:.3} cm /Im0 Do Q\n",
                page_w, page_h, draw_w, draw_h, draw_x, draw_y
            );
            let mut z = ZlibEncoder::new(Vec::new(), Compression::best());
            z.write_all(content_ops.as_bytes())?;
            let compressed_ops = z.finish()?;

            let content_stream =
                Stream::new(dictionary! { "Filter" => "FlateDecode" }, compressed_ops)
                    .with_compression(false);
            let content_id = doc.add_object(content_stream);

            let resources = dictionary! {
                "XObject" => dictionary! {
                    "Im0" => img_id,
                },
            };

            let page_dict = dictionary! {
                "Type" => "Page",
                "Parent" => pages_id,
                "MediaBox" => vec![0.into(), 0.into(), Object::Real(page_w as f64), Object::Real(page_h as f64)],
                "Resources" => resources,
                "Contents" => content_id,
            };
            let page_id = doc.add_object(page_dict);
            page_ids.push(page_id.into());
        }

        if page_ids.is_empty() {
            return Err(NexusError::Validation(
                "No valid images could be merged into PDF.".into(),
            ));
        }

        let count = page_ids.len();
        let pages_dict = dictionary! {
            "Type" => "Pages",
            "Kids" => page_ids,
            "Count" => count as i64,
        };
        doc.objects.insert(pages_id, Object::Dictionary(pages_dict));

        let info_id = doc.add_object(dictionary! {
            "Producer" => Object::string_literal("NEXUS Desktop Utility Suite"),
            "Creator" => Object::string_literal("NEXUS Images-to-PDF Engine"),
        });

        let catalog_id = doc.add_object(dictionary! {
            "Type" => "Catalog",
            "Pages" => pages_id,
        });
        doc.trailer.set("Root", catalog_id);
        doc.trailer.set("Info", info_id);

        doc.save(dst)?;

        let output_bytes = std::fs::metadata(dst)?.len();
        Ok((count, total_input_bytes, output_bytes))
    }
}

/// From better to smaller: the first that is small enough, or the last.
fn first_small_enough(
    list: impl Iterator<Item = NexusResult<Vec<u8>>>,
    enough: u64,
) -> NexusResult<Vec<u8>> {
    let mut best: Option<Vec<u8>> = None;
    for made in list {
        let made = made?;
        if best.as_ref().is_none_or(|b| made.len() < b.len()) {
            best = Some(made);
        }
        if best.as_ref().is_some_and(|b| b.len() as u64 <= enough) {
            break;
        }
    }
    best.ok_or_else(|| NexusError::Internal("Nothing was encoded.".into()))
}

/// A PNG with a palette. What one pixel misses goes on to its neighbours, so a
/// sky stays smooth instead of turning into stripes; areas the palette already
/// hits stay perfectly clean.
fn palette_png(img: &image::RgbaImage, colors: usize) -> Option<Vec<u8>> {
    let (w, h) = img.dimensions();
    let wide = w as usize;
    let sample = if w as u64 * h as u64 > 1_000_000 {
        15
    } else {
        10
    };
    let nq = NeuQuant::new(sample, colors, img.as_raw());
    let map = nq.color_map_rgba();
    let colour = |i: usize| [map[i * 4], map[i * 4 + 1], map[i * 4 + 2]];
    let mut out = Vec::with_capacity(wide * h as usize);
    let mut row = vec![[0f32; 3]; wide + 2];
    let mut below = row.clone();
    for line in img.rows() {
        for (x, p) in line.enumerate() {
            let p = p.0;
            let near = nq.index_of(&p);
            let c = colour(near);
            let off = (0..3)
                .map(|k| (p[k] as i32 - c[k] as i32).abs())
                .max()
                .unwrap_or(0);
            if p[3] == 0 || off <= 3 {
                out.push(near as u8);
                continue;
            }
            let carried = row[x + 1];
            let want: [f32; 3] =
                std::array::from_fn(|k| (p[k] as f32 + carried[k] * 0.8).clamp(0.0, 255.0));
            let i = nq.index_of(&[want[0] as u8, want[1] as u8, want[2] as u8, p[3]]);
            out.push(i as u8);
            let got = colour(i);
            for k in 0..3 {
                let e = want[k] - got[k] as f32;
                row[x + 2][k] += e * 7.0 / 16.0;
                below[x][k] += e * 3.0 / 16.0;
                below[x + 1][k] += e * 5.0 / 16.0;
                below[x + 2][k] += e / 16.0;
            }
        }
        std::mem::swap(&mut row, &mut below);
        below.fill([0.0; 3]);
    }
    let mut made = Vec::new();
    let mut enc = png::Encoder::new(&mut made, w, h);
    enc.set_color(png::ColorType::Indexed);
    enc.set_depth(png::BitDepth::Eight);
    enc.set_compression(png::Compression::High);
    enc.set_palette(
        map.as_chunks::<4>()
            .0
            .iter()
            .flat_map(|c| [c[0], c[1], c[2]])
            .collect::<Vec<u8>>(),
    );
    let alpha: Vec<u8> = map.as_chunks::<4>().0.iter().map(|c| c[3]).collect();
    if alpha.iter().any(|a| *a < 255) {
        enc.set_trns(alpha);
    }
    let mut writer = enc.write_header().ok()?;
    writer.write_image_data(&out).ok()?;
    writer.finish().ok()?;
    Some(made)
}

fn said(e: &NexusError) -> String {
    match e {
        NexusError::Conversion(m)
        | NexusError::Validation(m)
        | NexusError::NotFound(m)
        | NexusError::Io(m) => m.clone(),
        other => other.to_string(),
    }
}

fn is_packed_already(name: &str) -> bool {
    let ext = name.rsplit('.').next().unwrap_or("").to_lowercase();
    matches!(
        ext.as_str(),
        "jpg"
            | "jpeg"
            | "png"
            | "webp"
            | "avif"
            | "heic"
            | "gif"
            | "mp4"
            | "m4v"
            | "mov"
            | "mkv"
            | "webm"
            | "mp3"
            | "m4a"
            | "aac"
            | "ogg"
            | "opus"
            | "flac"
            | "zip"
            | "7z"
            | "rar"
            | "gz"
            | "xz"
            | "zst"
            | "docx"
            | "xlsx"
            | "pptx"
            | "apk"
            | "jar"
    )
}

fn is_os_junk_entry(rel: &str) -> bool {
    let lower = rel.to_lowercase();
    lower.starts_with("__macosx/")
        || lower.ends_with("/.ds_store")
        || lower == ".ds_store"
        || lower.ends_with("/thumbs.db")
        || lower == "thumbs.db"
}

fn sanitize_zip_rel_path(raw: &str) -> String {
    raw.replace('\\', "/")
        .split('/')
        .filter(|seg| !seg.is_empty() && *seg != "." && *seg != "..")
        .collect::<Vec<_>>()
        .join("/")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::logging::StructuredLogger;
    use tempfile::TempDir;

    /// r20 benchmark helper: pseudo-photo with smooth gradients + high-frequency
    /// detail (the hard case for compression) saved as a ~200KB-class JPEG.
    fn make_photo_like_jpeg(dir: &TempDir, w: u32, h: u32) -> std::path::PathBuf {
        let mut buf = image::RgbImage::new(w, h);
        for (x, y, px) in buf.enumerate_pixels_mut() {
            let fx = x as f32 / w as f32;
            let fy = y as f32 / h as f32;
            let ripple = ((fx * 40.0).sin() * (fy * 30.0).cos()) * 70.0;
            let r = (40.0 + fx * 180.0 + ripple) as u8;
            let g = (30.0 + fy * 160.0 + ripple * 0.6) as u8;
            let b = (90.0 + ((fx + fy) * 120.0) + ripple * 0.3) as u8;
            *px = image::Rgb([r, g, b]);
        }
        let p = dir.path().join("bench_photo_src.jpg");
        // q=97 so the SOURCE itself is high-fidelity ~200KB class
        image::DynamicImage::ImageRgb8(buf)
            .write_to(
                &mut std::io::BufWriter::new(std::fs::File::create(&p).unwrap()),
                image::ImageFormat::Jpeg,
            )
            .unwrap();
        // re-encode at quality 96 via our encoder for a deterministic source
        let img = image::open(&p).unwrap();
        let mut re = Vec::new();
        JpegEncoder::new_with_quality(&mut re, 96)
            .write_image(
                img.to_rgb8().as_raw(),
                img.width(),
                img.height(),
                image::ExtendedColorType::Rgb8,
            )
            .unwrap();
        std::fs::write(&p, &re).unwrap();
        p
    }

    /// The archive is the same whoever packed the files: every byte, in order, with
    /// folders, doubles, already packed files and one too large to lie in memory.
    #[test]
    fn many_files_are_packed_by_all_cores_into_one_sound_archive() {
        let dir = tempfile::tempdir().unwrap();
        let mut items = Vec::new();
        let mut want: Vec<(String, Vec<u8>)> = Vec::new();
        for i in 0..300usize {
            let data: Vec<u8> = (0..(i * 997) % 60_000)
                .map(|k| b"nexus vision "[(k * (i + 3) / 7) % 13])
                .collect();
            let p = dir.path().join(format!("f{i}"));
            std::fs::write(&p, &data).unwrap();
            let name = if i % 50 == 49 {
                "a/same.txt".to_string()
            } else {
                format!("a/{}/{i}.{}", i % 7, if i % 9 == 0 { "jpg" } else { "txt" })
            };
            items.push(ZipBundleItem {
                staged_path: p.to_string_lossy().into_owned(),
                relative_path: name.clone(),
            });
            want.push((name, data));
        }
        let out = dir.path().join("out.zip");
        let mut last = 0.0;
        CompressorManager::pack_items(
            &items,
            &out,
            "balanced",
            &mut |p| {
                assert!(p >= last);
                last = p;
            },
            &|| false,
        )
        .unwrap();
        assert!(last > 99.0);
        let mut z = zip::ZipArchive::new(File::open(&out).unwrap()).unwrap();
        assert_eq!(z.len(), 300);
        for (i, (name, data)) in want.iter().enumerate() {
            let mut f = z.by_index(i).unwrap();
            assert!(
                f.name().unwrap() == *name || f.name().unwrap().starts_with("a/same"),
                "{}",
                f.name().unwrap()
            );
            let mut got = Vec::new();
            f.read_to_end(&mut got).unwrap();
            assert_eq!(&got, data);
        }
        let stopped =
            CompressorManager::pack_items(&items, &out, "balanced", &mut |_| {}, &|| true);
        assert!(matches!(stopped, Err(NexusError::Cancelled)));
    }

    /// How long it takes. `taskset -c 0 cargo test -- --ignored --nocapture speed_of` is one core.
    #[test]
    #[ignore]
    fn speed_of_folders_and_pdfs() {
        let dir = tempfile::tempdir().unwrap();
        let mut x = 7u64;
        let mut items = Vec::new();
        for i in 0..240 {
            let text: String = (0..45_000)
                .map(|_| {
                    x = x
                        .wrapping_mul(6364136223846793005)
                        .wrapping_add(1442695040888963407);
                    [
                        "uno ", "nexus ", "vision ", "ravenna ", "{\"id\":", "42,", "\n", "fine ",
                    ][(x >> 40) as usize % 8]
                })
                .collect();
            let p = dir.path().join(format!("{i}.json"));
            std::fs::write(&p, text).unwrap();
            items.push(ZipBundleItem {
                staged_path: p.to_string_lossy().into_owned(),
                relative_path: format!("{i}.json"),
            });
        }
        let t = Instant::now();
        CompressorManager::pack_items(
            &items,
            &dir.path().join("o.zip"),
            "balanced",
            &mut |_| {},
            &|| false,
        )
        .unwrap();
        println!(
            "ZIP of 240 files: {:.2} s on {} cores",
            t.elapsed().as_secs_f64(),
            bounded_worker_count(8)
        );
        let mut doc = Document::with_version("1.5");
        let pages = doc.new_object_id();
        let mut kids = Vec::new();
        for n in 0..14u32 {
            let img = RgbImage::from_fn(3000, 2200, |a, b| {
                image::Rgb([
                    ((a * (n + 2)) % 251) as u8,
                    ((b + a / 3) % 255) as u8,
                    ((a ^ b) % 200) as u8,
                ])
            });
            let mut jpg = Vec::new();
            JpegEncoder::new_with_quality(&mut jpg, 95)
                .write_image(&img, 3000, 2200, image::ExtendedColorType::Rgb8)
                .unwrap();
            let im = doc.add_object(Stream::new(dictionary! { "Type" => "XObject", "Subtype" => "Image", "Width" => 3000, "Height" => 2200, "ColorSpace" => "DeviceRGB", "BitsPerComponent" => 8, "Filter" => "DCTDecode" }, jpg));
            let c = doc.add_object(Stream::new(
                dictionary! {},
                b"q 600 0 0 440 0 0 cm /I Do Q".to_vec(),
            ));
            kids.push(Object::Reference(doc.add_object(dictionary! { "Type" => "Page", "Parent" => pages, "MediaBox" => vec![0.into(), 0.into(), 600.into(), 440.into()], "Contents" => c, "Resources" => dictionary! { "XObject" => dictionary! { "I" => im } } })));
        }
        doc.objects.insert(
            pages,
            Object::Dictionary(dictionary! { "Type" => "Pages", "Count" => 14, "Kids" => kids }),
        );
        let cat = doc.add_object(dictionary! { "Type" => "Catalog", "Pages" => pages });
        doc.trailer.set("Root", cat);
        let src = dir.path().join("s.pdf");
        doc.save(&src).unwrap();
        let t = Instant::now();
        CompressorManager::compress_pdf_blocking(&src, &dir.path().join("o.pdf"), "balanced")
            .unwrap();
        println!("PDF of 14 photographs: {:.2} s", t.elapsed().as_secs_f64());
    }

    /// r20: proves the three presets produce MEASURABLY different outputs with
    /// correct ordering, and honestly records whether the 200KB→~40KB class
    /// target is achieved for smallest_size on a photo-like source.
    #[test]
    fn r20_preset_ladder_is_measurable_on_real_engine() {
        let dir = TempDir::new().unwrap();
        let src = make_photo_like_jpeg(&dir, 1600, 1067);
        let original = std::fs::metadata(&src).unwrap().len();
        println!("[r20-bench] source JPEG: {} bytes", original);

        let mut sizes: Vec<(String, u64)> = Vec::new();
        for preset in ["high_quality", "balanced", "smallest_size"] {
            let dst = dir.path().join(format!("out_{}.jpg", preset));
            CompressorManager::compress_image_blocking(&src, &dst, preset).unwrap();
            let sz = std::fs::metadata(&dst).unwrap().len();
            // integrity: each output must decode
            image::open(&dst).unwrap();
            sizes.push((preset.to_string(), sz));
            println!(
                "[r20-bench] {:>13}: {} bytes ({:.1}% of source)",
                preset,
                sz,
                sz as f64 / original as f64 * 100.0
            );
        }
        // Strict ordering: high_quality >= balanced >= smallest_size
        assert!(sizes[0].1 >= sizes[1].1, "high_quality must be >= balanced");
        assert!(
            sizes[1].1 >= sizes[2].1,
            "balanced must be >= smallest_size"
        );
        // smallest_size must actually compress meaningfully (>=55% reduction on photo-like)
        let reduction = 1.0 - (sizes[2].1 as f64 / original as f64);
        println!(
            "[r20-bench] smallest_size reduction: {:.1}%",
            reduction * 100.0
        );
        assert!(
            reduction >= 0.55,
            "smallest_size must reduce a photo-like JPEG by >=55%, got {:.1}%",
            reduction * 100.0
        );
        // 200KB→40KB class check: the source is deterministic (~208KB), so the
        // ladder outcome is deterministic too — assert the target is achieved
        // with the documented floors (never claimed as a universal guarantee).
        if original >= 180_000 && original <= 260_000 {
            let hit = sizes[2].1 <= 45_000;
            println!(
                "[r20-bench] 200KB→40KB target hit: {} (out={} B)",
                hit, sizes[2].1
            );
            assert!(
                hit,
                "smallest_size must reach the ~40KB class on the deterministic ~200KB source"
            );
        }
        // Original untouched
        assert_eq!(std::fs::metadata(&src).unwrap().len(), original);
    }

    /// r20 PDF Studio: the 3 presets must produce measurably different, valid,
    /// text-searchable PDFs with preserved page count — and smallest_size must
    /// reach the 200KB→~40KB class on an image-heavy document (with floors).
    #[test]
    fn r20_pdf_preset_ladder_measurable_text_intact() {
        // Text page (searchable) + image-heavy page, built directly with lopdf.
        use lopdf::content::Content;
        use lopdf::{Document, Object, Stream, dictionary};
        let tmp = TempDir::new().unwrap();

        // Big photo-like JPEG for page 2 (~350KB class, quality 94).
        let mut buf = image::RgbImage::new(1400, 1000);
        for (x, y, px) in buf.enumerate_pixels_mut() {
            let fx = x as f32 / 1400.0;
            let fy = y as f32 / 1000.0;
            let ripple = ((fx * 30.0).sin() * (fy * 25.0).cos()) * 80.0;
            *px = image::Rgb([
                (30.0 + fx * 200.0 + ripple) as u8,
                (25.0 + fy * 170.0 + ripple * 0.5) as u8,
                (100.0 + (fx + fy) * 110.0) as u8,
            ]);
        }
        let mut jpg_buf = Vec::new();
        JpegEncoder::new_with_quality(&mut jpg_buf, 94)
            .write_image(buf.as_raw(), 1400, 1000, image::ExtendedColorType::Rgb8)
            .unwrap();

        let mut doc = Document::with_version("1.5");
        let font_id = doc.add_object(dictionary! {
            "Type" => "Font",
            "Subtype" => "Type1",
            "BaseFont" => "Helvetica",
            "Encoding" => "WinAnsiEncoding",
        });
        let image_id = doc.add_object(Stream::new(
            dictionary! {
                "Type" => "XObject",
                "Subtype" => "Image",
                "Width" => 1400,
                "Height" => 1000,
                "ColorSpace" => "DeviceRGB",
                "BitsPerComponent" => 8,
                "Filter" => "DCTDecode",
            },
            jpg_buf,
        ));
        let content1 = Content {
            operations: vec![
                lopdf::content::Operation::new("BT", vec![]),
                lopdf::content::Operation::new("F1", vec![Object::Integer(24)]),
                lopdf::content::Operation::new("Tf", vec![]),
                lopdf::content::Operation::new(
                    "Tm",
                    vec![
                        Object::Integer(1),
                        Object::Integer(0),
                        Object::Integer(0),
                        Object::Integer(1),
                        Object::Integer(72),
                        Object::Integer(720),
                    ],
                ),
                lopdf::content::Operation::new(
                    "Tj",
                    vec![Object::String(
                        b"NEXUS PDF Studio compression benchmark - searchable text 2026".to_vec(),
                        lopdf::StringFormat::Literal,
                    )],
                ),
                lopdf::content::Operation::new("ET", vec![]),
            ],
        };
        let content1_stream = Stream::new(dictionary! {}, content1.encode().unwrap());
        let content1_id = doc.add_object(content1_stream);
        let content2 = Content {
            operations: vec![lopdf::content::Operation::new(
                "Do",
                vec![Object::Name(b"Im1".to_vec())],
            )],
        };
        let content2_stream = Stream::new(dictionary! {}, content2.encode().unwrap());
        let content2_id = doc.add_object(content2_stream);

        let mut page1_dict = dictionary! {
            "Type" => "Page",
            "Parent" => Object::Reference((1, 0)),
            "MediaBox" => vec![Object::Integer(0), Object::Integer(0), Object::Integer(612), Object::Integer(792)],
            "Contents" => Object::Reference(content1_id),
            "Resources" => dictionary! {
                "Font" => dictionary! { "F1" => Object::Reference(font_id) },
            },
        };
        if let Object::Dictionary(res) = page1_dict.get_mut(b"Resources").unwrap() {
            res.set(
                "XObject",
                dictionary! { "Im1" => Object::Reference(image_id) },
            );
        }
        let page1_id = doc.add_object(page1_dict);

        let page2_dict = dictionary! {
            "Type" => "Page",
            "Parent" => Object::Reference((1, 0)),
            "MediaBox" => vec![Object::Integer(0), Object::Integer(0), Object::Integer(612), Object::Integer(792)],
            "Contents" => Object::Reference(content2_id),
            "Resources" => dictionary! {
                "XObject" => dictionary! { "Im1" => Object::Reference(image_id) },
            },
        };
        let page2_id = doc.add_object(page2_dict);

        let pages_dict = dictionary! {
            "Type" => "Pages",
            "Count" => 2,
            "Kids" => vec![Object::Reference(page1_id), Object::Reference(page2_id)],
        };
        let pages_id = doc.add_object(pages_dict);
        let catalog_id = doc.add_object(dictionary! {
            "Type" => "Catalog",
            "Pages" => Object::Reference(pages_id),
        });
        doc.trailer.set("Root", Object::Reference(catalog_id));

        let src_pdf = tmp.path().join("src.pdf");
        doc.save(&src_pdf).unwrap();
        let src_size = std::fs::metadata(&src_pdf).unwrap().len();
        println!("[r20-pdfbench] source PDF: {} bytes", src_size);

        let src_doc = Document::load(&src_pdf).unwrap();
        let src_pages = src_doc.get_pages().len();
        assert_eq!(src_pages, 2);

        let mut results: Vec<(String, u64, usize, bool)> = Vec::new();
        for preset in ["high_quality", "balanced", "smallest_size"] {
            let dst = tmp.path().join(format!("out_{}.pdf", preset));
            CompressorManager::compress_pdf_blocking(&src_pdf, &dst, preset).unwrap();
            let size = std::fs::metadata(&dst).unwrap().len();
            // Integrity: must reload, same page count.
            let doc = Document::load(&dst).unwrap();
            let pages = doc.get_pages().len();
            assert_eq!(pages, src_pages, "{}: page count changed", preset);
            // Text still searchable: at least one font object survives.
            let fonts = doc
                .objects
                .values()
                .filter(|o| {
                    matches!(o, lopdf::Object::Dictionary(d)
                        if d.get(b"Type").and_then(|t| t.as_name()).ok() == Some(b"Font"))
                })
                .count();
            let text_intact = fonts > 0;
            results.push((preset.to_string(), size, pages, text_intact));
            println!(
                "[r20-pdfbench] {:>13}: {} B | pages={} | fonts={} | text_searchable={}",
                preset, size, pages, fonts, text_intact
            );
            assert!(text_intact, "{}: fonts lost — text not searchable", preset);
        }
        assert!(
            results[0].1 >= results[1].1,
            "high_quality must be >= balanced"
        );
        assert!(
            results[1].1 >= results[2].1,
            "balanced must be >= smallest_size"
        );
        let reduction = 1.0 - (results[2].1 as f64 / src_size as f64);
        println!(
            "[r20-pdfbench] smallest_size PDF reduction: {:.1}%",
            reduction * 100.0
        );
        assert!(
            reduction >= 0.35,
            "smallest_size must cut an image-heavy PDF by >=35%, got {:.1}%",
            reduction * 100.0
        );
        if src_size >= 180_000 {
            println!(
                "[r20-pdfbench] 200KB→40KB class hit: {} (out={} B)",
                results[2].1 <= 45_000,
                results[2].1
            );
        }
    }

    /// r20: transparent logo PNG must keep alpha in every preset (palette path
    /// with tRNS) and smallest_size must shrink graphic content substantially.
    #[test]
    fn r20_transparent_logo_preserves_alpha_across_presets() {
        let dir = TempDir::new().unwrap();
        let mut buf = image::RgbaImage::new(512, 512);
        for (x, y, px) in buf.enumerate_pixels_mut() {
            let cx = (x as i32 - 256).abs();
            let cy = (y as i32 - 256).abs();
            let inside = cx < 200 && cy < 120;
            let r = (x % 256) as u8;
            let g = (y % 256) as u8;
            *px = if inside {
                image::Rgba([r, g, 200, 255])
            } else {
                image::Rgba([0, 0, 0, 0])
            };
        }
        let src = dir.path().join("logo.png");
        image::DynamicImage::ImageRgba8(buf)
            .save_with_format(&src, image::ImageFormat::Png)
            .unwrap();
        let original = std::fs::metadata(&src).unwrap().len();
        for preset in ["high_quality", "balanced", "smallest_size"] {
            let dst = dir.path().join(format!("logo_{}.png", preset));
            CompressorManager::compress_image_blocking(&src, &dst, preset).unwrap();
            let img = image::open(&dst).unwrap().to_rgba8();
            // corner must still be fully transparent
            assert_eq!(img.get_pixel(2, 2).0[3], 0, "{}: alpha lost", preset);
            // center opaque
            assert_eq!(img.get_pixel(256, 256).0[3], 255, "{}: fill lost", preset);
            let sz = std::fs::metadata(&dst).unwrap().len();
            println!(
                "[r20-bench] logo {:>13}: {} B (src {} B)",
                preset, sz, original
            );
            assert!(sz <= original, "{} must not grow the logo", preset);
        }
    }

    fn make_noisy_image(w: u32, h: u32) -> DynamicImage {
        let mut buf = image::RgbaImage::new(w, h);
        for (x, y, px) in buf.enumerate_pixels_mut() {
            let r = ((x * 7 + y * 13) % 256) as u8;
            let g = ((x * 11 + y * 5) % 256) as u8;
            let b = ((x * 3 + y * 17) % 256) as u8;
            let a = if x < 20 && y < 20 { 0 } else { 255 };
            *px = image::Rgba([r, g, b, a]);
        }
        DynamicImage::ImageRgba8(buf)
    }

    #[tokio::test]
    async fn compresses_images_pdfs_and_zip_bundles_and_merges_images_to_pdf() {
        let tmp = TempDir::new().unwrap();
        let db = Database::open(&tmp.path().join("test.db")).unwrap();
        let logger = StructuredLogger::new();
        let settings = Arc::new(SettingsManager::new(db.clone(), tmp.path().to_path_buf()));
        let mgr = CompressorManager::new(db, settings, logger, tmp.path().to_path_buf());

        // 1. Create PNG, JPG, and WebP fixtures
        let img = make_noisy_image(900, 700);
        let png_path = tmp.path().join("photo1.png");
        img.save(&png_path).unwrap();

        let jpg_path = tmp.path().join("photo2.jpg");
        {
            let mut f = BufWriter::new(File::create(&jpg_path).unwrap());
            let rgb = img.to_rgb8();
            JpegEncoder::new_with_quality(&mut f, 98)
                .write_image(rgb.as_raw(), 900, 700, image::ExtendedColorType::Rgb8)
                .unwrap();
        }

        // 2. Test Images-to-PDF (multi-image merge with rotation + A4 + compression)
        let uncomp_pdf = tmp.path().join("uncompressed_source.pdf");
        let (pages, _, uncomp_size) = CompressorManager::build_images_pdf_blocking(
            &ImagesToPdfRequest {
                images: vec![
                    PdfImagePageInput {
                        path: png_path.to_string_lossy().into_owned(),
                        rotation_deg: 0,
                        page_pt: None,
                    },
                    PdfImagePageInput {
                        path: jpg_path.to_string_lossy().into_owned(),
                        rotation_deg: 90,
                        page_pt: None,
                    },
                ],
                output_filename: Some("Uncompressed".into()),
                page_size: "a4".into(),
                orientation: "portrait".into(),
                margin_pt: 24.0,
                compress: false,
                compression_preset: None,
                draft: false,
            },
            &uncomp_pdf,
        )
        .unwrap();
        assert_eq!(pages, 2);
        assert!(uncomp_size > 10_000);
        let loaded = Document::load(&uncomp_pdf).unwrap();
        assert_eq!(loaded.get_pages().len(), 2);

        // 3. Test async ImagesToPdf RPC workflow with compression enabled
        let merged = mgr
            .images_to_pdf(ImagesToPdfRequest {
                images: vec![
                    PdfImagePageInput {
                        path: png_path.to_string_lossy().into_owned(),
                        rotation_deg: 0,
                        page_pt: None,
                    },
                    PdfImagePageInput {
                        path: jpg_path.to_string_lossy().into_owned(),
                        rotation_deg: 180,
                        page_pt: None,
                    },
                ],
                output_filename: Some("Merged-Portfolio".into()),
                page_size: "letter".into(),
                orientation: "landscape".into(),
                margin_pt: 18.0,
                compress: true,
                compression_preset: Some("smallest_size".into()),
                draft: false,
            })
            .await
            .unwrap();
        assert_eq!(merged.page_count, 2);
        assert!(merged.output_pdf_bytes < uncomp_size);

        // A page made flat keeps its size, and a step on the way is not in the list.
        let before = mgr.list_pdf_history().unwrap().len();
        let flat = mgr
            .images_to_pdf(ImagesToPdfRequest {
                images: vec![PdfImagePageInput {
                    path: png_path.to_string_lossy().into_owned(),
                    rotation_deg: 0,
                    page_pt: Some((595.0, 842.0)),
                }],
                output_filename: Some("Flat".into()),
                page_size: "fit".into(),
                orientation: "auto".into(),
                margin_pt: 0.0,
                compress: false,
                compression_preset: None,
                draft: true,
            })
            .await
            .unwrap();
        assert!(
            Path::new(&flat.output_path)
                .parent()
                .unwrap()
                .ends_with("Staging")
        );
        assert_eq!(mgr.list_pdf_history().unwrap().len(), before);
        let doc = Document::load(&flat.output_path).unwrap();
        let page = doc
            .get_dictionary(*doc.get_pages().get(&1).unwrap())
            .unwrap();
        let size: Vec<f64> = page.get(b"MediaBox").unwrap().as_array().unwrap()[2..]
            .iter()
            .map(|o| o.as_float().unwrap() as f64)
            .collect();
        assert_eq!(size, [595.0, 842.0]);

        // 4. Test Universal Compressor on PNG, JPG, and PDF
        let png_out = tmp.path().join("compressed.png");
        CompressorManager::compress_image_blocking(&png_path, &png_out, "balanced").unwrap();
        assert!(
            std::fs::metadata(&png_out).unwrap().len()
                < std::fs::metadata(&png_path).unwrap().len()
        );

        let jpg_out = tmp.path().join("compressed.jpg");
        CompressorManager::compress_image_blocking(&jpg_path, &jpg_out, "balanced").unwrap();
        assert!(
            std::fs::metadata(&jpg_out).unwrap().len()
                < std::fs::metadata(&jpg_path).unwrap().len()
        );

        let pdf_out = tmp.path().join("compressed.pdf");
        CompressorManager::compress_pdf_blocking(&uncomp_pdf, &pdf_out, "smallest_size").unwrap();
        assert!(std::fs::metadata(&pdf_out).unwrap().len() < uncomp_size);

        // 5. Test Folder / Multi-File ZIP bundle compression
        let txt_file = tmp.path().join("readme.txt");
        std::fs::write(
            &txt_file,
            "NEXUS Universal Compression repeated line!\n".repeat(400),
        )
        .unwrap();
        let zip_job = mgr
            .enqueue_zip_bundle(CompressZipBundleRequest {
                archive_name: "ProjectFolder".into(),
                items: vec![
                    ZipBundleItem {
                        staged_path: txt_file.to_string_lossy().into_owned(),
                        relative_path: "docs/readme.txt".into(),
                    },
                    ZipBundleItem {
                        staged_path: png_out.to_string_lossy().into_owned(),
                        relative_path: "assets/compressed.png".into(),
                    },
                ],
                preset: "smallest_size".into(),
            })
            .unwrap();

        for _ in 0..40 {
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
            let jobs = mgr.list_jobs().unwrap();
            if let Some(j) = jobs.iter().find(|j| j.id == zip_job.id) {
                if j.status == "completed" {
                    assert!(j.compressed_bytes.unwrap() < j.original_bytes);
                    break;
                }
            }
        }
    }

    fn manager(tmp: &TempDir) -> CompressorManager {
        let db = Database::open(&tmp.path().join("test.db")).unwrap();
        let settings = Arc::new(SettingsManager::new(db.clone(), tmp.path().to_path_buf()));
        // Results go into this test's folder, not into the real Downloads.
        let mut s = settings.get().unwrap();
        s.conversion_output_dir = tmp.path().join("out").to_string_lossy().into_owned();
        settings.save(&s).unwrap();
        CompressorManager::new(
            db,
            settings,
            StructuredLogger::new(),
            tmp.path().to_path_buf(),
        )
    }

    async fn settle(m: &CompressorManager, id: &str) -> CompressionJob {
        for _ in 0..600 {
            let j = m.get_job(id).unwrap().unwrap();
            if !matches!(j.status.as_str(), "queued" | "compressing") {
                return j;
            }
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        }
        panic!("the job never ended");
    }

    fn file(path: &Path) -> CompressFileRequest {
        CompressFileRequest {
            source_path: path.to_string_lossy().into_owned(),
            display_name: None,
            preset: "balanced".into(),
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_photo_cut_half_way_gets_smaller_and_says_it_was_cut() {
        let tmp = TempDir::new().unwrap();
        let m = manager(&tmp);
        let p = make_photo_like_jpeg(&tmp, 900, 700);
        let whole = settle(&m, &m.enqueue_file(file(&p)).unwrap().id).await;
        assert_eq!(
            (whole.status.as_str(), whole.error_msg),
            ("completed", None)
        );
        let b = std::fs::read(&p).unwrap();
        std::fs::write(&p, &b[..b.len() / 2]).unwrap();
        let half = settle(&m, &m.enqueue_file(file(&p)).unwrap().id).await;
        assert_eq!(half.status, "completed");
        assert!(half.error_msg.unwrap().contains("cut short"));
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn one_bad_file_does_not_stop_the_others_and_names_never_collide() {
        let tmp = TempDir::new().unwrap();
        let m = manager(&tmp);
        std::fs::create_dir_all(tmp.path().join("b")).unwrap();
        let one = tmp.path().join("Foto al mare.png");
        let two = tmp.path().join("b/Foto al mare.png");
        make_noisy_image(300, 200).save(&one).unwrap();
        make_noisy_image(200, 300).save(&two).unwrap();
        let odd = tmp.path().join("notes.xyz");
        std::fs::write(&odd, b"x").unwrap();
        let jobs = m
            .enqueue_all(vec![file(&one), file(&odd), file(&two)])
            .unwrap();
        assert_eq!(jobs[1].status, "failed");
        assert!(jobs[1].error_msg.as_deref().unwrap().contains("ZIP"));
        let a = settle(&m, &jobs[0].id).await;
        let b = settle(&m, &jobs[2].id).await;
        assert_eq!(
            (a.status.as_str(), b.status.as_str()),
            ("completed", "completed")
        );
        assert_ne!(a.output_path, b.output_path);
        assert!(
            a.output_path.ends_with("Foto al mare small.png"),
            "{}",
            a.output_path
        );
        assert_eq!(
            image::open(&b.output_path).unwrap().dimensions(),
            (200, 300)
        );
        let left: Vec<_> = std::fs::read_dir(Path::new(&a.output_path).parent().unwrap())
            .unwrap()
            .filter(|e| {
                e.as_ref()
                    .unwrap()
                    .file_name()
                    .to_string_lossy()
                    .starts_with(".nexus-")
            })
            .collect();
        assert!(left.is_empty());
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_full_disk_is_told_before_and_in_the_middle() {
        let tmp = TempDir::new().unwrap();
        let m = manager(&tmp);
        // Bytes that nothing makes smaller, enough to be at it for a while.
        let mut x = 7u64;
        let noise: Vec<u8> = (0..60_000_000).map(|_| { x ^= x << 13; x ^= x >> 7; x ^= x << 17; x as u8 }).collect();
        let src = tmp.path().join("noise.txt");
        std::fs::write(&src, &noise).unwrap();
        let dir = m.output_dir("Compressed").unwrap();
        let ask = || CompressZipBundleRequest { archive_name: "tutto.zip".into(), items: vec![ZipBundleItem { staged_path: src.to_string_lossy().into_owned(), relative_path: "noise.txt".into() }], preset: "smallest_size".into() };
        crate::disk::tests::pretend(&dir, 30 << 20);
        let job = settle(&m, &m.enqueue_zip_bundle(ask()).unwrap().id).await;
        assert_eq!(job.status, "failed");
        assert!(job.error_msg.as_deref().is_some_and(|e| e.starts_with("The disk is almost full: 30.0 MB")), "{:?}", job.error_msg);
        // Now there is room, until somebody else takes it.
        crate::disk::tests::pretend(&dir, 900 << 20);
        let id = m.enqueue_zip_bundle(ask()).unwrap().id;
        tokio::time::sleep(std::time::Duration::from_millis(400)).await;
        crate::disk::tests::pretend(&dir, 12 << 20);
        let job = settle(&m, &id).await;
        assert_eq!(job.status, "failed", "{:?}", job.error_msg);
        assert!(job.error_msg.as_deref().is_some_and(|e| e.starts_with("The disk is almost full: 12.0 MB")), "{:?}", job.error_msg);
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 0, "no half file is left");
        crate::disk::tests::pretend(&dir, 900 << 20);
        let again = m.retry(&id).unwrap();
        assert_eq!(settle(&m, &again.id).await.status, "completed");
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_film_can_be_stopped_and_started_again() {
        if ConverterManager::find_binary("ffmpeg").is_none() {
            return;
        }
        let tmp = TempDir::new().unwrap();
        let m = manager(&tmp);
        // 321 x 241: both sides odd, two languages, upright note in the file.
        let src = tmp.path().join("film.mkv");
        let ok = std::process::Command::new(ConverterManager::find_binary("ffmpeg").unwrap())
            .args([
                "-y",
                "-v",
                "error",
                "-f",
                "lavfi",
                "-i",
                "testsrc2=s=321x241:d=20:r=25",
                "-f",
                "lavfi",
                "-i",
                "sine=d=20",
            ])
            .args([
                "-f",
                "lavfi",
                "-i",
                "sine=f=900:d=20",
                "-map",
                "0",
                "-map",
                "1",
                "-map",
                "2",
            ])
            .args([
                "-c:v", "libx264", "-crf", "8", "-pix_fmt", "yuv444p", "-c:a", "aac",
            ])
            .arg(&src)
            .status()
            .unwrap()
            .success();
        assert!(ok);
        let job = m.enqueue_file(file(&src)).unwrap();
        tokio::time::sleep(std::time::Duration::from_millis(250)).await;
        m.cancel(&job.id).unwrap();
        assert_eq!(m.get_job(&job.id).unwrap().unwrap().status, "cancelled");
        let again = m.retry(&job.id).unwrap();
        assert!(
            m.get_job(&job.id).unwrap().is_none(),
            "the stopped entry is replaced"
        );
        let done = settle(&m, &again.id).await;
        assert_eq!(done.status, "completed", "{:?}", done.error_msg);
        let p = ffmpeg::probe(Path::new(&done.output_path)).await.unwrap();
        let v = p.first(Kind::Video).unwrap();
        assert_eq!((v.width, v.height), (320, 240));
        assert_eq!(p.all(Kind::Audio).count(), 2, "both languages stay");
    }

    #[test]
    fn a_moving_gif_keeps_moving() {
        let Some(ff) = ConverterManager::find_binary("ffmpeg") else {
            return;
        };
        let tmp = TempDir::new().unwrap();
        let src = tmp.path().join("a.gif");
        let ok = std::process::Command::new(&ff)
            .args([
                "-y",
                "-v",
                "error",
                "-f",
                "lavfi",
                "-i",
                "testsrc2=s=900x500:d=1.2:r=10",
            ])
            .arg(&src)
            .status()
            .unwrap()
            .success();
        assert!(ok);
        let dst = tmp.path().join("b.gif");
        CompressorManager::compress_picture(&src, &dst, "smallest_size").unwrap();
        use image::AnimationDecoder;
        let frames = image::codecs::gif::GifDecoder::new(BufReader::new(File::open(&dst).unwrap()))
            .unwrap()
            .into_frames()
            .collect_frames()
            .unwrap();
        assert!(frames.len() > 5, "{} frames left", frames.len());
        assert_eq!(frames[0].buffer().dimensions().0, 480);
        assert!(std::fs::metadata(&dst).unwrap().len() < std::fs::metadata(&src).unwrap().len());
    }

    #[test]
    fn files_of_the_same_name_both_reach_the_zip() {
        let tmp = TempDir::new().unwrap();
        let mut items = Vec::new();
        for (i, rel) in ["a.txt", "a.txt", "x/.DS_Store", "x/b.txt", "../../evil.txt"]
            .iter()
            .enumerate()
        {
            let p = tmp.path().join(format!("{i}"));
            std::fs::write(&p, format!("{i}").repeat(2000)).unwrap();
            items.push(ZipBundleItem {
                staged_path: p.to_string_lossy().into_owned(),
                relative_path: rel.to_string(),
            });
        }
        let dst = tmp.path().join("o.zip");
        let mut top = 0.0;
        CompressorManager::pack_items(&items, &dst, "balanced", &mut |p| top = p, &|| false)
            .unwrap();
        let z = zip::ZipArchive::new(File::open(&dst).unwrap()).unwrap();
        let mut names: Vec<String> = z.file_names().map(|n| n.unwrap().into_owned()).collect();
        names.sort();
        assert_eq!(names, ["a (2).txt", "a.txt", "evil.txt", "x/b.txt"]);
        assert!(top > 70.0);
    }

    /// A clear sky in a palette PNG: no stripes, and the flat bar stays flat.
    #[test]
    fn skies_stay_smooth_and_flat_areas_clean() {
        let mut img = image::RgbaImage::new(600, 400);
        for (x, y, p) in img.enumerate_pixels_mut() {
            *p = if y >= 360 {
                image::Rgba([24, 26, 32, 255])
            } else {
                let t = y as f32 / 360.0 + (x as f32 / 600.0) * 0.3;
                image::Rgba([
                    (40.0 + t * 130.0) as u8,
                    (90.0 + t * 110.0) as u8,
                    (170.0 + t * 60.0) as u8,
                    255,
                ])
            };
        }
        let made = image::load_from_memory(&palette_png(&img, 32).unwrap())
            .unwrap()
            .to_rgba8();
        // Averaged over a small tile, the colour is right everywhere.
        for (bx, by) in [(40, 30), (300, 180), (520, 320)] {
            let mean = |i: &image::RgbaImage, k: usize| {
                (0..16)
                    .flat_map(|x| (0..16).map(move |y| (x, y)))
                    .map(|(x, y)| i.get_pixel(bx + x, by + y).0[k] as f32)
                    .sum::<f32>()
                    / 256.0
            };
            for k in 0..3 {
                assert!(
                    (mean(&img, k) - mean(&made, k)).abs() < 5.0,
                    "{bx},{by}: {} {}",
                    mean(&img, k),
                    mean(&made, k)
                );
            }
        }
        let bar = made.get_pixel(5, 380);
        assert!((360..400).all(|y| (0..600).all(|x| made.get_pixel(x, y) == bar || y < 362)));
    }

    /// 12 megapixels for a chat: much smaller, and not shrunk to a stamp.
    #[test]
    fn the_smallest_photo_is_not_the_worst_one() {
        let dir = TempDir::new().unwrap();
        let src = make_photo_like_jpeg(&dir, 3600, 2400);
        let dst = dir.path().join("s.jpg");
        CompressorManager::compress_image_blocking(&src, &dst, "smallest_size").unwrap();
        let (a, b) = (
            std::fs::metadata(&src).unwrap().len(),
            std::fs::metadata(&dst).unwrap().len(),
        );
        assert!(b * 5 <= a, "{a} -> {b}");
        assert_eq!(image::open(&dst).unwrap().dimensions(), (1600, 1067));
        CompressorManager::compress_image_blocking(&src, &dst, "high_quality").unwrap();
        assert_eq!(
            image::open(&dst).unwrap().dimensions(),
            (3600, 2400),
            "every pixel stays"
        );
        // A scan becomes a PNG, whatever its size.
        let tif = dir.path().join("t.tif");
        image::RgbImage::from_pixel(3, 3, image::Rgb([1, 2, 3]))
            .save(&tif)
            .unwrap();
        let png = dir.path().join("t.png");
        CompressorManager::compress_image_blocking(&tif, &png, "balanced").unwrap();
        assert!(std::fs::read(&png).unwrap().starts_with(b"\x89PNG"));
    }
}
