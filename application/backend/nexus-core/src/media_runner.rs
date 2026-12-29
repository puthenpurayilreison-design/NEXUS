//! r43 - lifecycle of a media download: queue, run, cancel, retry, library.
//!
//! One path for every job. Before this file each kind of download had its own
//! loop, its own idea of "finished" and its own limits:
//!   * direct files were watched for 100 seconds and then forgotten, so a long
//!     transfer stayed "downloading" forever even though the file was complete;
//!   * a single download ignored the parallel limit and the speed limit;
//!   * nothing could be stopped or tried again;
//!   * clearing the history also erased downloads that were still running.

use crate::converter::ConverterManager;
use crate::downloader::EnqueueDownloadRequest;
use crate::error::{NexusError, NexusResult};
use crate::media::{
    LiveMediaProgress, MediaCollectionItem, MediaDownloadRequest, MediaDownloaderManager,
    MediaFormatOption, MediaHistoryEntry, MediaMetadata, apply_progress_sample,
    candidate_media_files, classify_staging_artifacts, file_nonempty, parse_ytdlp_progress_line,
    probe_media_file, push_stream_lines, redact_url_for_log, staging_dir_for, unique_destination,
};
use crate::media_extras::MediaExtras;
use crate::media_jobs::{self as jobs, CancelSignal, PictureLimit};
use chrono::Utc;
use futures_util::FutureExt;
use rusqlite::{OptionalExtension, Row, params};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncReadExt};
use url::Url;
use uuid::Uuid;

const COLUMNS: &str = "id, platform, source_url, title, author, thumbnail_url, quality, \
     audio_only, output_path, status, error_msg, created_at, size_bytes, completed_at, \
     format_id, audio_format, cover_path, stream_info, duration_secs, sponsor_summary, extras_json, extras_said";

/// Interrupted transfers keep their partial data this long, so Retry resumes.
const PARTIAL_KEEP: Duration = Duration::from_secs(72 * 3600);

#[derive(Debug, Clone)]
enum JobSource {
    /// Handled by the media engine (yt-dlp).
    Engine {
        limit: Option<PictureLimit>,
        audio: Option<String>,
        expected_bytes: Option<u64>,
    },
    /// A plain file, handled by the Download Manager.
    Direct {
        url: String,
        filename: String,
        album: Option<String>,
        category: &'static str,
        extract_to: Option<String>,
    },
}

#[derive(Debug, Clone)]
struct JobPlan {
    platform: String,
    source_url: String,
    title: String,
    author: Option<String>,
    thumbnail_url: Option<String>,
    quality: String,
    audio_only: bool,
    format_id: String,
    audio_format: Option<String>,
    source: JobSource,
    /// A piece, subtitles, chapters. Only the engine can do them.
    extras: MediaExtras,
}

impl JobPlan {
    /// Direct files use their own name as the title, extension included.
    fn title_without_ext(&self) -> String {
        let p = Path::new(&self.title);
        match (
            p.file_stem().and_then(|s| s.to_str()),
            p.extension().and_then(|e| e.to_str()),
        ) {
            (Some(stem), Some(ext)) if is_video_ext(ext) => stem.to_string(),
            _ => self.title.clone(),
        }
    }
}

/// What a job has to do once its turn comes.
enum Pending {
    Ready(Box<JobPlan>),
    /// The address still has to be read (batch and retry).
    Inspect(MediaDownloadRequest),
}

#[derive(Debug)]
enum JobError {
    Cancelled,
    Failed(String),
    /// What was known about the link did not work any more: read it again.
    AskAgain,
}

/// A file that goes away with this value.
struct Gone(PathBuf);
impl Drop for Gone {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

impl From<NexusError> for JobError {
    fn from(e: NexusError) -> Self {
        match e {
            NexusError::Cancelled => JobError::Cancelled,
            NexusError::Network(m) | NexusError::MediaRestricted(m) | NexusError::Validation(m) => {
                JobError::Failed(m)
            }
            other => JobError::Failed(other.said()),
        }
    }
}

/// Facts about the file being saved, reported by the engine itself.
#[derive(Debug, Default, Clone, PartialEq)]
struct StreamFacts {
    bytes: Option<u64>,
    vcodec: Option<String>,
    width: Option<u32>,
    height: Option<u32>,
    fps: Option<u32>,
}

impl StreamFacts {
    /// `size_a|size_b|vcodec|width|height|fps` (missing values print as NA).
    fn parse(payload: &str) -> Self {
        let f: Vec<&str> = payload.split('|').map(str::trim).collect();
        let n = |i: usize| {
            f.get(i)
                .and_then(|v| v.parse::<f64>().ok())
                .filter(|v| *v > 0.0)
        };
        let bytes = match (n(0), n(1)) {
            (Some(a), Some(b)) => Some((a + b) as u64),
            (Some(a), None) => Some(a as u64),
            _ => None,
        };
        Self {
            bytes,
            vcodec: f.get(2).and_then(|c| jobs::codec_name(c)).map(String::from),
            width: n(3).map(|v| v as u32),
            height: n(4).map(|v| v as u32),
            fps: n(5).map(|v| v.round() as u32),
        }
    }

    fn describe(&self) -> Option<String> {
        let mut parts: Vec<String> = Vec::new();
        if let (Some(w), Some(h)) = (self.width, self.height) {
            parts.push(format!("{w} × {h}"));
        }
        if let Some(c) = &self.vcodec {
            parts.push(c.clone());
        }
        if let Some(f) = self.fps {
            parts.push(format!("{f} fps"));
        }
        (!parts.is_empty()).then(|| parts.join(", "))
    }

    fn class(&self) -> Option<String> {
        jobs::quality_class(self.width?, self.height?).map(jobs::class_name)
    }
}

/// What is really inside a finished file, read with ffprobe. This is what the
/// library shows, whatever the source had announced.
#[derive(Debug, Default, Clone, PartialEq)]
struct FileFacts {
    picture: StreamFacts,
    has_picture: bool,
    hdr: bool,
    audio_codec: Option<String>,
    audio_kbps: Option<u32>,
    audio_hz: Option<u32>,
    duration_secs: Option<u64>,
}

/// Whether a file that should be sound is that: a sound, and no film around it.
async fn sounds(path: &Path) -> bool {
    let path = path.to_path_buf();
    match tokio::task::spawn_blocking(move || FileFacts::read(&path)).await {
        Ok(Some(f)) => f.audio_codec.is_some() && !f.has_picture,
        _ => true,
    }
}

/// Whether there is a picture or a sound in it. Without ffprobe, or for a file of another kind, nothing can be said against it.
async fn plays(path: &Path) -> bool {
    let ext = path.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
    if !is_video_ext(&ext) && !matches!(ext.as_str(), "mp3" | "m4a" | "aac" | "wav" | "flac" | "ogg" | "opus") {
        return true;
    }
    let path = path.to_path_buf();
    match tokio::task::spawn_blocking(move || FileFacts::read(&path)).await {
        Ok(Some(f)) => f.has_picture || f.audio_codec.is_some(),
        _ => true,
    }
}

impl FileFacts {
    fn read(path: &Path) -> Option<Self> {
        let ffprobe = ConverterManager::find_binary("ffprobe")?;
        let out = crate::std_cmd_no_window(ffprobe)
            .args([
                "-v",
                "error",
                "-show_entries",
                "stream=codec_type,codec_name,width,height,avg_frame_rate,color_transfer,bit_rate,sample_rate:stream_disposition=attached_pic:format=duration,bit_rate",
                "-of",
                "json",
            ])
            .arg(path)
            .stdin(std::process::Stdio::null())
            .output()
            .ok()?;
        serde_json::from_slice(&out.stdout)
            .ok()
            .map(|v| Self::from_json(&v))
    }

    fn from_json(v: &serde_json::Value) -> Self {
        let text =
            |o: &serde_json::Value, k: &str| o.get(k).and_then(|x| x.as_str()).map(String::from);
        let num = |o: &serde_json::Value, k: &str| {
            o.get(k).and_then(|x| {
                x.as_f64()
                    .or_else(|| x.as_str().and_then(|s| s.parse().ok()))
            })
        };
        let mut f = Self::default();
        let none = Vec::new();
        for s in v.get("streams").and_then(|s| s.as_array()).unwrap_or(&none) {
            match text(s, "codec_type").as_deref() {
                Some("video") => {
                    // The cover of a song is stored as a picture stream.
                    let cover = s
                        .pointer("/disposition/attached_pic")
                        .and_then(|x| x.as_i64())
                        == Some(1);
                    if cover || f.has_picture {
                        continue;
                    }
                    f.has_picture = true;
                    f.picture.width = num(s, "width").map(|n| n as u32);
                    f.picture.height = num(s, "height").map(|n| n as u32);
                    let codec = text(s, "codec_name").unwrap_or_default();
                    f.picture.vcodec = jobs::codec_name(&codec)
                        .map(String::from)
                        .or_else(|| (!codec.is_empty()).then(|| codec.to_uppercase()));
                    f.picture.fps = text(s, "avg_frame_rate").and_then(|r| {
                        let (a, b) = r.split_once('/')?;
                        let (a, b): (f64, f64) = (a.parse().ok()?, b.parse().ok()?);
                        (b > 0.0 && a > 0.0).then(|| (a / b).round() as u32)
                    });
                    f.hdr = matches!(
                        text(s, "color_transfer").as_deref(),
                        Some("smpte2084" | "arib-std-b67")
                    );
                }
                Some("audio") if f.audio_codec.is_none() => {
                    f.audio_codec = text(s, "codec_name").map(|c| match c.as_str() {
                        c if c.starts_with("pcm") => "PCM".to_string(),
                        c => c.to_uppercase(),
                    });
                    f.audio_kbps = num(s, "bit_rate").map(|b| (b / 1000.0).round() as u32);
                    f.audio_hz = num(s, "sample_rate").map(|n| n as u32);
                }
                _ => {}
            }
        }
        f.duration_secs = v
            .get("format")
            .and_then(|x| num(x, "duration"))
            .filter(|d| *d > 0.0)
            .map(|d| d.round() as u64);
        f
    }

    fn describe(&self) -> Option<String> {
        if self.has_picture {
            let mut t = self.picture.describe()?;
            if self.hdr {
                t.push_str(", HDR");
            }
            return Some(t);
        }
        let mut parts = vec![self.audio_codec.clone()?];
        if let Some(k) = self.audio_kbps.filter(|k| *k > 0) {
            parts.push(format!("{k} kbps"));
        }
        if let Some(h) = self.audio_hz.filter(|h| *h > 0) {
            let khz = format!("{:.1}", h as f64 / 1000.0);
            parts.push(format!("{} kHz", khz.trim_end_matches(".0")));
        }
        Some(parts.join(", "))
    }
}

#[derive(Debug, Default)]
struct EngineOutput {
    file: Option<PathBuf>,
    title: Option<String>,
    facts: StreamFacts,
    sponsor_chapters: Option<serde_json::Value>,
    original: Option<f64>,
    finished: Option<f64>,
    log: Vec<String>,
}

fn phase_for_step(step: &str) -> &'static str {
    match step {
        "Merger" => "merging",
        "ExtractAudio" | "VideoConvertor" | "VideoRemuxer" => "extracting_audio",
        "EmbedThumbnail" | "ThumbnailsConvertor" | "Metadata" => "tagging",
        _ => "finalizing",
    }
}

/// A name a person can read while the address has not been inspected yet.
fn title_from_url(url: &str) -> String {
    let Ok(u) = Url::parse(url.trim()) else {
        return url.trim().chars().take(80).collect();
    };
    let host = u
        .host_str()
        .unwrap_or("link")
        .trim_start_matches("www.")
        .to_string();
    let tail = u
        .path_segments()
        .and_then(|s| s.filter(|p| !p.is_empty()).next_back())
        .map(jobs::percent_decode)
        .unwrap_or_default();
    let q = u
        .query_pairs()
        .find(|(k, _)| k == "v")
        .map(|(_, v)| v.into_owned());
    match q.or((!tail.is_empty()).then_some(tail)) {
        Some(t) => format!("{host}/{t}").chars().take(80).collect(),
        None => host,
    }
}

/// `Best (1080p)` describes the choice; the library wants the result.
fn recorded_quality(q: &str) -> String {
    q.strip_prefix("Best (")
        .and_then(|r| r.strip_suffix(')'))
        .unwrap_or(q)
        .to_string()
}

fn extension_in_url(url: &str) -> Option<String> {
    Url::parse(url)
        .ok()
        .and_then(|u| {
            Path::new(u.path())
                .extension()
                .and_then(|e| e.to_str())
                .map(|s| s.to_lowercase())
        })
        .filter(|e| !e.is_empty() && e.len() <= 5 && e.chars().all(|c| c.is_ascii_alphanumeric()))
}

/// `Video.mp4` + `mp4` must not become `Video.mp4.mp4`.
fn direct_filename(title: &str, ext: &str) -> String {
    let bare = Path::new(title)
        .extension()
        .and_then(|e| e.to_str())
        .filter(|e| e.eq_ignore_ascii_case(ext))
        .map(|e| &title[..title.len() - e.len() - 1])
        .unwrap_or(title);
    format!("{}.{}", jobs::file_stem_from_title(bare), ext)
}

fn row_to_entry(r: &Row) -> rusqlite::Result<MediaHistoryEntry> {
    let status: String = r.get(9)?;
    Ok(MediaHistoryEntry {
        id: r.get(0)?,
        platform: r.get(1)?,
        source_url: r.get(2)?,
        title: r.get(3)?,
        author: r.get(4)?,
        thumbnail_url: r.get(5)?,
        quality: r.get(6)?,
        audio_only: r.get::<_, i64>(7)? != 0,
        output_path: r.get(8)?,
        progress_pct: if status == "completed" { 100.0 } else { 0.0 },
        status,
        error_msg: r.get(10)?,
        created_at: r.get(11)?,
        size_bytes: r.get::<_, Option<i64>>(12)?.map(|v| v.max(0) as u64),
        completed_at: r.get(13)?,
        format_id: r.get(14)?,
        audio_format: r.get(15)?,
        cover_path: r.get(16)?,
        stream_info: r.get(17)?,
        sponsor_summary: r.get(19)?,
        duration_secs: r.get::<_, Option<i64>>(18)?.map(|v| v.max(0) as u64),
        extras: r.get::<_, Option<String>>(20)?.and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default(),
        extras_said: r.get(21)?,
        ..Default::default()
    })
}

impl MediaDownloaderManager {
    // -- shared state ------------------------------------------------------

    fn bump(&self) {
        self.revision.fetch_add(1, Ordering::SeqCst);
    }

    fn set_live(&self, id: &str, edit: impl FnOnce(&mut LiveMediaProgress)) {
        if let Ok(mut m) = self.live_progress.lock() {
            if let Some(e) = m.get_mut(id) {
                edit(e);
            }
        }
    }

    fn live_snapshot(&self) -> std::collections::HashMap<String, LiveMediaProgress> {
        self.live_progress
            .lock()
            .map(|m| m.clone())
            .unwrap_or_default()
    }

    fn max_parallel(&self) -> usize {
        self.settings
            .get()
            .map(|s| s.max_simultaneous_downloads)
            .unwrap_or(3)
            .clamp(1, 16)
    }

    fn media_dir(&self) -> NexusResult<PathBuf> {
        let s = self.settings.get()?;
        let dir = s.effective_media_dir();
        match std::fs::create_dir_all(&dir) {
            Ok(()) => Ok(dir),
            Err(e) => {
                self.logger.warn(
                    "media",
                    &format!(
                        "Media folder {} is not available ({}); using Downloads/Media",
                        dir.display(),
                        e
                    ),
                );
                let alt = PathBuf::from(&s.download_dir).join("Media");
                std::fs::create_dir_all(&alt)?;
                Ok(alt)
            }
        }
    }

    /// Downloads and conversions started on behalf of a media job. The activity
    /// list shows the job itself, not its internal steps a second time.
    pub fn owned_job_ids(&self) -> HashSet<String> {
        self.live_snapshot()
            .into_values()
            .flat_map(|l| [l.download_id, l.conversion_id])
            .flatten()
            .collect()
    }

    // -- planning ----------------------------------------------------------

    fn choose_format<'a>(
        meta: &'a MediaMetadata,
        req: &MediaDownloadRequest,
    ) -> Option<&'a MediaFormatOption> {
        req.format_id
            .as_ref()
            .and_then(|id| {
                meta.formats
                    .iter()
                    .find(|f| &f.id == id)
                    .or_else(|| crate::media_jobs::within_ceiling(&meta.formats, id))
            })
            .or_else(|| {
                // The exact option may be gone on a retry: stay in the same
                // family (sound stays sound) instead of switching to video.
                if req.extract_audio {
                    let wanted = req.audio_format.as_deref().unwrap_or("mp3");
                    meta.formats
                        .iter()
                        .find(|f| f.is_audio_only && f.container == wanted)
                        .or_else(|| meta.formats.iter().find(|f| f.is_audio_only))
                } else {
                    None
                }
            })
            .or_else(|| meta.formats.first())
    }

    fn audio_target(req: &MediaDownloadRequest, f: Option<&MediaFormatOption>) -> Option<String> {
        match f {
            Some(f) if f.is_image => None,
            Some(f) if f.is_audio_only => Some(f.container.clone()),
            _ if req.extract_audio => {
                Some(req.audio_format.clone().unwrap_or_else(|| "mp3".into()))
            }
            _ => None,
        }
    }

    fn plan_single(meta: &MediaMetadata, req: &MediaDownloadRequest) -> NexusResult<JobPlan> {
        let f = Self::choose_format(meta, req).ok_or_else(|| {
            NexusError::MediaRestricted(meta.restriction_notice.clone().unwrap_or_else(|| {
                "No media that can be downloaded was found at this address.".into()
            }))
        })?;
        let audio = Self::audio_target(req, Some(f));
        let quality = match (&audio, f.is_audio_only) {
            (Some(a), false) => audio_label(a),
            _ => recorded_quality(&f.quality),
        };
        let source = if f.requires_ytdlp {
            JobSource::Engine {
                limit: PictureLimit::from_option(f),
                audio: audio.clone(),
                expected_bytes: f.filesize_bytes.filter(|_| audio.is_none()),
            }
        } else {
            let url = f.direct_url.clone().ok_or_else(|| {
                NexusError::MediaRestricted("This option has no file behind it any more.".into())
            })?;
            // The stream is already the wanted kind, or FFmpeg has to pull the
            // sound out of a video.
            let published = extension_in_url(&url);
            let needs_extract = audio.is_some()
                && (f.id == "extract-mp3"
                    || !f.is_audio_only
                    || published.as_deref().is_some_and(is_video_ext));
            let ext = if needs_extract {
                published.unwrap_or_else(|| "mp4".into())
            } else {
                f.container.clone()
            };
            JobSource::Direct {
                album: None,
                filename: direct_filename(&meta.title, &ext),
                url,
                category: if f.is_image {
                    "Images"
                } else if audio.is_some() {
                    "Audio"
                } else {
                    "Video"
                },
                extract_to: audio.clone().filter(|_| needs_extract),
            }
        };
        let extras = if matches!(source, JobSource::Engine { .. }) { req.extras.clone().checked()? } else { MediaExtras::default() };
        Ok(JobPlan {
            extras,
            platform: meta.platform.clone(),
            source_url: req.source_url.clone(),
            title: meta.title.clone(),
            author: meta.author.clone(),
            thumbnail_url: meta.thumbnail_url.clone(),
            quality,
            audio_only: audio.is_some(),
            format_id: f.id.clone(),
            audio_format: audio,
            source,
        })
    }

    fn plan_item(
        meta: &MediaMetadata,
        item: &MediaCollectionItem,
        req: &MediaDownloadRequest,
    ) -> JobPlan {
        let f = Self::choose_format(meta, req);
        let is_image = item.media_type == "image";
        let audio = if is_image {
            None
        } else {
            Self::audio_target(req, f)
        };
        let quality = match (&audio, is_image) {
            (Some(a), _) => audio_label(a),
            (None, true) => "Original".into(),
            (None, false) => f
                .map(|f| recorded_quality(&f.quality))
                .unwrap_or_else(|| "Best available".into()),
        };
        let source = if item.requires_ytdlp {
            JobSource::Engine {
                limit: f.and_then(PictureLimit::from_option),
                audio: audio.clone(),
                expected_bytes: None,
            }
        } else {
            let ext = extension_in_url(&item.media_url)
                .unwrap_or_else(|| if is_image { "jpg".into() } else if item.media_type == "audio" { "mp3".into() } else { "mp4".into() });
            let already_sound = item.media_type == "audio" || !is_video_ext(&ext);
            JobSource::Direct {
                url: item.media_url.clone(),
                album: meta
                    .formats
                    .iter()
                    .any(|f| f.id == "gallery-original")
                    .then(|| jobs::file_stem_from_title(&meta.title)),
                filename: direct_filename(&item.title, &ext),
                category: if is_image {
                    "Images"
                } else if audio.is_some() || item.media_type == "audio" {
                    "Audio"
                } else {
                    "Video"
                },
                extract_to: audio
                    .clone()
                    .filter(|a| !(already_sound && ext.eq_ignore_ascii_case(a))),
            }
        };
        // For every video of a list the same languages; a piece belongs to one video.
        let extras = if matches!(source, JobSource::Engine { .. }) {
            MediaExtras { from: None, to: None, ..req.extras.clone().checked().unwrap_or_default() }
        } else {
            MediaExtras::default()
        };
        JobPlan {
            extras,
            platform: meta.platform.clone(),
            source_url: item.media_url.clone(),
            title: item.title.clone(),
            author: item.author.clone().or_else(|| meta.author.clone()),
            thumbnail_url: item
                .thumbnail_url
                .clone()
                .or_else(|| meta.thumbnail_url.clone()),
            quality,
            audio_only: audio.is_some(),
            format_id: f.map(|f| f.id.clone()).unwrap_or_else(|| "best-mp4".into()),
            audio_format: audio,
            source,
        }
    }

    /// Every file a request stands for. A list without a selection means all of
    /// it, when its entries are separate videos.
    fn plans_for(meta: &MediaMetadata, req: &MediaDownloadRequest) -> NexusResult<Vec<JobPlan>> {
        if meta.drm_protected {
            return Err(NexusError::MediaRestricted(
                "This video is protected against copying (DRM), and NEXUS never goes around that.".into(),
            ));
        }
        if meta.is_live {
            return Err(NexusError::MediaRestricted(
                meta.restriction_notice
                    .clone()
                    .unwrap_or_else(|| "A live broadcast can be saved once it is over.".into()),
            ));
        }
        if meta.formats.iter().any(|f| f.id == "gallery-original")
            && req
                .selected_collection_indices
                .as_ref()
                .is_some_and(Vec::is_empty)
        {
            return Err(NexusError::Validation("Choose at least one file.".into()));
        }
        let picked: Vec<&MediaCollectionItem> = match &req.selected_collection_indices {
            Some(ix) if !ix.is_empty() => ix
                .iter()
                .filter_map(|i| meta.collection_items.iter().find(|c| c.index == *i))
                .collect(),
            _ if meta.is_playlist
                && !meta.collection_items.is_empty()
                && (meta.formats.iter().any(|f| f.id == "gallery-original")
                    || meta.collection_items.iter().all(|c| c.requires_ytdlp)
                    || (req.format_id.is_none() && meta.platform == "X")) =>
            {
                meta.collection_items.iter().collect()
            }
            _ => return Ok(vec![Self::plan_single(meta, req)?]),
        };
        if picked.is_empty() {
            return Err(NexusError::Validation(
                "Choose at least one item to download.".into(),
            ));
        }
        Ok(picked
            .into_iter()
            .map(|i| Self::plan_item(meta, i, req))
            .collect())
    }

    // -- public API --------------------------------------------------------

    pub async fn start_download(
        &self,
        req: MediaDownloadRequest,
    ) -> NexusResult<Vec<MediaHistoryEntry>> {
        let meta = self.inspect_url(&req.source_url).await?;
        let plans = Self::plans_for(&meta, &req)?;
        let mut out = Vec::with_capacity(plans.len());
        for plan in plans {
            let entry = self.insert_row(&plan)?;
            self.launch(entry.id.clone(), Pending::Ready(Box::new(plan)));
            out.push(entry);
        }
        Ok(out)
    }

    /// Adds addresses to the queue at once and reads them when their turn comes.
    /// The old batch read every link, one after the other, inside a single
    /// request: thirty links meant minutes of a frozen dialog.
    pub fn enqueue_links(
        &self,
        urls: &[String],
        extract_audio: bool,
        audio_format: Option<String>,
        format_id: Option<String>,
    ) -> NexusResult<(Vec<MediaHistoryEntry>, Vec<(String, String)>)> {
        let mut queued = Vec::new();
        let mut errors = Vec::new();
        for raw in urls {
            let url = raw.trim();
            if url.is_empty() {
                continue;
            }
            let parsed = match Url::parse(url) {
                Ok(u) if matches!(u.scheme(), "http" | "https") && u.host_str().is_some() => u,
                _ => {
                    errors.push((url.to_string(), "This is not a web address.".to_string()));
                    continue;
                }
            };
            let audio = extract_audio.then(|| audio_format.clone().unwrap_or_else(|| "mp3".into()));
            let plan = JobPlan {
                extras: MediaExtras::default(),
                platform: self
                    .detect_platform(parsed.as_str())
                    .unwrap_or_else(|_| "Direct / Web Media".into()),
                source_url: url.to_string(),
                title: title_from_url(url),
                author: None,
                thumbnail_url: None,
                quality: audio.as_deref().map(audio_label).unwrap_or_else(|| {
                    format_id
                        .as_deref()
                        .and_then(|f| f.strip_prefix("res-"))
                        .map(|c| format!("{c}p"))
                        .unwrap_or_else(|| "Best available".into())
                }),
                audio_only: audio.is_some(),
                format_id: format_id.clone().unwrap_or_default(),
                audio_format: audio.clone(),
                source: JobSource::Engine {
                    limit: None,
                    audio: None,
                    expected_bytes: None,
                },
            };
            let entry = self.insert_row(&plan)?;
            self.launch(
                entry.id.clone(),
                Pending::Inspect(MediaDownloadRequest {
                    source_url: url.to_string(),
                    format_id: format_id.clone(),
                    extract_audio,
                    audio_format: audio,
                    selected_collection_indices: None,
                    extras: MediaExtras::default(),
                }),
            );
            queued.push(entry);
        }
        Ok((queued, errors))
    }

    /// Starts a finished, failed or cancelled job again with the same choice.
    /// Partial data of an interrupted transfer is picked up where it stopped.
    /// A file that is there keeps its row: downloaded again, it is another download beside it.
    pub fn retry(&self, id: &str) -> NexusResult<MediaHistoryEntry> {
        let entry = self.get_entry(id)?.ok_or_else(|| {
            NexusError::NotFound("This download is no longer in the list.".into())
        })?;
        if matches!(entry.status.as_str(), "queued" | "downloading") {
            return Ok(entry);
        }
        self.forget_inspection(&entry.source_url);
        let there = entry.status == "completed" && entry.output_path.as_deref().is_some_and(|p| Path::new(p).is_file());
        let id = &if there { Uuid::new_v4().to_string() } else { id.to_string() };
        self.db.with_conn(|c| {
            if there {
                c.execute(
                    "INSERT INTO media_history (id, platform, source_url, title, author, thumbnail_url, quality, audio_only, status, created_at, format_id, audio_format, extras_json) \
                     SELECT ?1, platform, source_url, title, author, thumbnail_url, quality, audio_only, 'queued', ?2, format_id, audio_format, extras_json FROM media_history WHERE id = ?3",
                    params![id, Utc::now().to_rfc3339(), entry.id],
                )?;
            } else {
                c.execute(
                    "UPDATE media_history SET status = 'queued', error_msg = NULL, output_path = NULL, \
                     size_bytes = NULL, completed_at = NULL, sponsor_summary=NULL, extras_said=NULL, stream_info = NULL, created_at = ?1 WHERE id = ?2",
                    params![Utc::now().to_rfc3339(), id],
                )?;
            }
            Ok(())
        })?;
        self.launch(
            id.to_string(),
            Pending::Inspect(MediaDownloadRequest {
                source_url: entry.source_url.clone(),
                format_id: entry.format_id.clone().filter(|f| !f.is_empty()),
                extract_audio: entry.audio_only,
                audio_format: entry.audio_format.clone(),
                selected_collection_indices: None,
                extras: entry.extras.clone(),
            }),
        );
        self.get_entry(id)?
            .ok_or_else(|| NexusError::NotFound("This download is no longer in the list.".into()))
    }

    pub fn cancel(&self, id: &str) -> NexusResult<()> {
        if !self.cancels.cancel(id) {
            // No running job behind the row: only its state has to be settled.
            self.db.with_conn(|c| {
                c.execute(
                    "UPDATE media_history SET status = 'cancelled' WHERE id = ?1 AND status IN ('queued', 'downloading')",
                    params![id],
                )?;
                Ok(())
            })?;
        }
        self.bump();
        Ok(())
    }

    pub fn cancel_all(&self) -> NexusResult<usize> {
        let ids: Vec<String> = self.live_snapshot().into_keys().collect();
        for id in &ids {
            self.cancel(id)?;
        }
        Ok(ids.len())
    }

    /// Removes a row. The file on disk is never touched here; the caller decides
    /// that after checking that the path belongs to a NEXUS folder.
    pub fn remove(&self, id: &str) -> NexusResult<Option<MediaHistoryEntry>> {
        let entry = self.get_entry(id)?;
        self.cancels.cancel(id);
        self.db.with_conn(|c| {
            c.execute("DELETE FROM media_history WHERE id = ?1", params![id])?;
            Ok(())
        })?;
        if let Some(e) = &entry {
            self.drop_leftovers(e);
        }
        self.bump();
        Ok(entry)
    }

    /// Clears what is over. Running downloads stay, files stay.
    pub fn clear_history(&self) -> NexusResult<usize> {
        let over: Vec<MediaHistoryEntry> =
            self.select("WHERE status NOT IN ('queued', 'downloading')", params![])?;
        let n = self.db.with_conn(|c| {
            Ok(c.execute(
                "DELETE FROM media_history WHERE status NOT IN ('queued', 'downloading')",
                [],
            )?)
        })?;
        for e in &over {
            self.drop_leftovers(e);
        }
        self.bump();
        Ok(n)
    }

    fn drop_leftovers(&self, e: &MediaHistoryEntry) {
        if let (Some(dir), Some(c)) = (&self.covers_dir, &e.cover_path) {
            let p = Path::new(c);
            if p.parent() == Some(dir.as_path()) {
                let _ = std::fs::remove_file(p);
            }
        }
        if let Ok(dir) = self.media_dir() {
            let staging = staging_dir_for(&dir, &e.id);
            let _ = std::fs::remove_dir_all(&staging);
            if let Some(root) = staging.parent() {
                let _ = std::fs::remove_dir(root);
            }
        }
    }

    pub fn list_history(&self) -> NexusResult<Vec<MediaHistoryEntry>> {
        self.history(300)
    }

    pub fn history(&self, limit: usize) -> NexusResult<Vec<MediaHistoryEntry>> {
        let mut list = self.select("ORDER BY created_at DESC LIMIT ?1", params![limit as i64])?;
        let live = self.live_snapshot();
        for e in &mut list {
            self.enrich(e, &live);
            e.file_missing = e.status == "completed"
                && !e
                    .output_path
                    .as_deref()
                    .is_some_and(|p| Path::new(p).is_file());
        }
        Ok(list)
    }

    /// Only what is moving right now, plus a counter that changes whenever the
    /// library does. Cheap enough to ask several times a second.
    pub fn activity(&self) -> NexusResult<serde_json::Value> {
        Ok(serde_json::json!({
            "revision": self.revision.load(Ordering::SeqCst),
            "max_parallel": self.max_parallel(),
            "active": self.active_entries()?,
        }))
    }

    pub fn active_entries(&self) -> NexusResult<Vec<MediaHistoryEntry>> {
        let live = self.live_snapshot();
        if live.is_empty() {
            return Ok(Vec::new());
        }
        let mut list = self.select(
            "WHERE status IN ('queued', 'downloading') ORDER BY created_at ASC",
            params![],
        )?;
        for e in &mut list {
            self.enrich(e, &live);
        }
        Ok(list)
    }

    fn select(
        &self,
        tail: &str,
        args: impl rusqlite::Params,
    ) -> NexusResult<Vec<MediaHistoryEntry>> {
        self.db.with_conn(|c| {
            let mut st = c.prepare(&format!("SELECT {COLUMNS} FROM media_history {tail}"))?;
            let rows = st.query_map(args, row_to_entry)?;
            let mut out = Vec::new();
            for r in rows {
                out.push(r?);
            }
            Ok(out)
        })
    }

    pub fn get_entry(&self, id: &str) -> NexusResult<Option<MediaHistoryEntry>> {
        self.db.with_conn(|c| {
            Ok(c.query_row(
                &format!("SELECT {COLUMNS} FROM media_history WHERE id = ?1"),
                params![id],
                row_to_entry,
            )
            .optional()?)
        })
    }

    fn enrich(
        &self,
        e: &mut MediaHistoryEntry,
        live: &std::collections::HashMap<String, LiveMediaProgress>,
    ) {
        let Some(l) = live.get(&e.id) else { return };
        if !matches!(e.status.as_str(), "queued" | "downloading") {
            return;
        }
        e.phase = Some(l.phase.clone()).filter(|p| !p.is_empty());
        e.detail = l.detail.clone();
        e.progress_pct = l.progress_pct;
        e.downloaded_bytes = Some(l.downloaded_bytes).filter(|b| *b > 0);
        e.total_bytes = l.total_bytes;
        e.speed_bps = l.speed_bps;
        e.eta_secs = l.eta_secs;
        if let Some(dl) = l
            .download_id
            .as_deref()
            .filter(|_| matches!(l.phase.as_str(), "downloading" | "paused"))
            .and_then(|d| self.downloader.get_item(d).ok().flatten())
        {
            e.downloaded_bytes = Some(dl.downloaded_bytes).filter(|b| *b > 0);
            e.total_bytes = dl.total_bytes.filter(|t| *t > 0);
            e.speed_bps = Some(dl.speed_bps as f64).filter(|s| *s > 0.0);
            e.eta_secs = dl.eta_secs.filter(|s| *s > 0);
            e.progress_pct = match e.total_bytes {
                Some(t) => (dl.downloaded_bytes as f64 / t as f64 * 100.0).clamp(0.0, 99.9),
                // Unknown length: no percentage is better than an invented one.
                None => 0.0,
            };
        }
        e.speed_text = e.speed_bps.map(crate::media::format_speed_text);
        e.eta_text = e.eta_secs.map(|s| format!("{s}s"));
    }

    // -- rows --------------------------------------------------------------

    fn insert_row(&self, p: &JobPlan) -> NexusResult<MediaHistoryEntry> {
        let id = Uuid::new_v4().to_string();
        self.db.with_conn(|c| {
            c.execute(
                "INSERT INTO media_history (id, platform, source_url, title, author, thumbnail_url, \
                 quality, audio_only, status, created_at, format_id, audio_format, extras_json) \
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'queued', ?9, ?10, ?11, ?12)",
                params![
                    id,
                    p.platform,
                    p.source_url,
                    p.title,
                    p.author,
                    p.thumbnail_url,
                    p.quality,
                    p.audio_only as i64,
                    Utc::now().to_rfc3339(),
                    p.format_id,
                    p.audio_format,
                    (!p.extras.is_empty()).then(|| serde_json::to_string(&p.extras).unwrap_or_default()),
                ],
            )?;
            Ok(())
        })?;
        self.bump();
        self.get_entry(&id)?
            .ok_or_else(|| NexusError::Internal("The download could not be recorded.".into()))
    }

    fn describe_row(&self, id: &str, p: &JobPlan) {
        let _ = self.db.with_conn(|c| {
            c.execute(
                "UPDATE media_history SET platform = ?1, title = ?2, author = ?3, thumbnail_url = ?4, \
                 quality = ?5, audio_only = ?6, format_id = ?7, audio_format = ?8 WHERE id = ?9",
                params![
                    p.platform,
                    p.title,
                    p.author,
                    p.thumbnail_url,
                    p.quality,
                    p.audio_only as i64,
                    p.format_id,
                    p.audio_format,
                    id
                ],
            )?;
            Ok(())
        });
    }

    // -- running -----------------------------------------------------------

    fn launch(&self, id: String, pending: Pending) {
        let signal = self.cancels.register(&id);
        if let Ok(mut m) = self.live_progress.lock() {
            m.insert(
                id.clone(),
                LiveMediaProgress {
                    phase: "waiting".into(),
                    ..Default::default()
                },
            );
        }
        self.bump();
        let mgr = self.clone();
        tokio::spawn(async move {
            // A panic inside one job must not leave its row "downloading".
            let run = std::panic::AssertUnwindSafe(mgr.run_job(&id, pending, signal));
            let result = match run.catch_unwind().await {
                Ok(r) => r,
                Err(_) => Err(JobError::Failed(
                    "The download stopped unexpectedly.".into(),
                )),
            };
            mgr.settle(&id, result).await;
        });
    }

    async fn run_job(
        &self,
        id: &str,
        pending: Pending,
        signal: CancelSignal,
    ) -> Result<(PathBuf, JobPlan), JobError> {
        let mut sig = signal.clone();
        let _permit = tokio::select! {
            biased;
            _ = sig.cancelled() => return Err(JobError::Cancelled),
            p = self.gate.acquire(|| self.max_parallel()) => p,
        };
        let _ = self.db.with_conn(|c| {
            c.execute(
                "UPDATE media_history SET status = 'downloading' WHERE id = ?1",
                params![id],
            )?;
            Ok(())
        });
        self.bump();

        let plan = match pending {
            Pending::Ready(p) => *p,
            Pending::Inspect(req) => {
                self.set_live(id, |l| l.phase = "reading".into());
                let mut sig = signal.clone();
                let meta = tokio::select! {
                    biased;
                    _ = sig.cancelled() => return Err(JobError::Cancelled),
                    m = self.inspect_url(&req.source_url) => m?,
                };
                let mut plans = Self::plans_for(&meta, &req)?.into_iter();
                let first = plans.next().ok_or_else(|| {
                    JobError::Failed("Nothing to download was found here.".into())
                })?;
                self.describe_row(id, &first);
                // The link was a list: the remaining entries join the queue.
                for p in plans {
                    if let Ok(e) = self.insert_row(&p) {
                        self.launch(e.id.clone(), Pending::Ready(Box::new(p)));
                    }
                }
                self.bump();
                first
            }
        };

        let cover = self.spawn_cover_from_web(id, &plan);
        let stop = signal.watch();
        let out = match &plan.source {
            JobSource::Engine { .. } => {
                match self.run_engine(id, &plan, signal.clone(), true).await {
                    Err(JobError::AskAgain) => self.run_engine(id, &plan, signal, false).await,
                    other => other,
                }
            }
            JobSource::Direct { .. } => self.run_direct(id, &plan, signal).await,
        };
        let out = match out {
            Ok(path) if !plan.audio_only => self.smooth(id, path, stop).await,
            // The engine calls it done also when there was no sound to take out, and leaves the film.
            Ok(path) if !sounds(&path).await => {
                let _ = std::fs::remove_file(&path);
                Err(JobError::Failed("There is no sound in this video.".into()))
            }
            other => other,
        };
        if let Some(h) = cover {
            if out.is_err() {
                h.abort();
            } else {
                let _ = tokio::time::timeout(Duration::from_secs(4), h).await;
            }
        }
        out.map(|p| (p, plan))
    }

    /// Whatever the site, a video is only ready when it plays without stumbling (smooth.rs).
    async fn smooth(&self, id: &str, path: PathBuf, mut stop: tokio::sync::watch::Receiver<bool>) -> Result<PathBuf, JobError> {
        let ext = path.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
        if !is_video_ext(&ext) {
            return Ok(path);
        }
        self.set_live(id, |l| {
            l.phase = "verifying".into();
            l.detail = None;
            l.speed_bps = None;
            l.eta_secs = None;
        });
        let Some(t) = crate::smooth::look(&path).await else { return Ok(path) };
        self.set_live(id, |l| {
            l.phase = "smoothing".into();
            l.progress_pct = 0.0;
        });
        match crate::smooth::make(&path, &t, &mut stop, |p| self.set_live(id, |l| l.progress_pct = p)).await {
            Ok(new) => {
                self.logger.info("media", &format!("Made smooth: {} {}", t.format.as_deref().unwrap_or("H.264"), if t.pace.is_some() { "with uneven pictures" } else { "" }));
                // The Download Manager knows the same file.
                let (size, sum) = (std::fs::metadata(&new).map(|m| m.len()).unwrap_or(0), crate::media_engine::sha256_file(&new).ok());
                let _ = self.db.with_conn(|c| {
                    c.execute(
                        "UPDATE downloads SET final_path = ?1, filename = ?2, total_bytes = ?3, downloaded_bytes = ?3, sha256 = ?4 WHERE final_path = ?5 AND status = 'completed'",
                        params![new.to_string_lossy(), new.file_name().map(|n| n.to_string_lossy().into_owned()), size as i64, sum, path.to_string_lossy()],
                    )?;
                    Ok(())
                });
                Ok(new)
            }
            Err(_) if *stop.borrow() => {
                let _ = std::fs::remove_file(&path);
                Err(JobError::Cancelled)
            }
            // It could not be done: the video as the site gave it is better than none.
            Err(e) => {
                self.logger.warn("media", &format!("Kept as it came: {}", e.said()));
                Ok(path)
            }
        }
    }

    async fn settle(&self, id: &str, result: Result<(PathBuf, JobPlan), JobError>) {
        match result {
            Ok((path, plan)) => {
                let size = std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
                let probe = path.clone();
                let facts = tokio::task::spawn_blocking(move || FileFacts::read(&probe))
                    .await
                    .ok()
                    .flatten()
                    .unwrap_or_default();
                let class = facts.picture.class().filter(|_| !plan.audio_only);
                let _ = self.db.with_conn(|c| {
                    c.execute(
                        "UPDATE media_history SET status = 'completed', output_path = ?1, size_bytes = ?2, \
                         completed_at = ?3, error_msg = NULL, \
                         stream_info = COALESCE(?4, stream_info), quality = COALESCE(?5, quality), \
                         duration_secs = COALESCE(?6, duration_secs) WHERE id = ?7",
                        params![
                            path.to_string_lossy(),
                            size as i64,
                            Utc::now().to_rfc3339(),
                            facts.describe().filter(|_| facts.has_picture || plan.audio_only),
                            class,
                            facts.duration_secs.map(|d| d as i64),
                            id
                        ],
                    )?;
                    Ok(())
                });
                if let JobSource::Engine { .. } = plan.source {
                    // Plain files are already announced by the Download Manager.
                    let _ = self.db.push_notification(
                        "success",
                        "Media Downloader",
                        "Download complete",
                        &plan.title,
                    );
                }
                self.logger.info(
                    "media",
                    &format!(
                        "Completed {} download: '{}' ({} bytes)",
                        plan.platform, plan.title, size
                    ),
                );
                self.finish_live(id);
                self.ensure_cover(id, &path).await;
            }
            Err(JobError::Cancelled) => {
                let _ = self.db.with_conn(|c| {
                    c.execute(
                        "UPDATE media_history SET status = 'cancelled', error_msg = NULL WHERE id = ?1",
                        params![id],
                    )?;
                    Ok(())
                });
                self.finish_live(id);
            }
            Err(JobError::AskAgain) => unreachable!("asked again above"),
            Err(JobError::Failed(msg)) => {
                let clean = redact_url_for_log(&msg);
                let _ = self.db.with_conn(|c| {
                    c.execute(
                        "UPDATE media_history SET status = 'failed', error_msg = ?1 WHERE id = ?2",
                        params![clean, id],
                    )?;
                    Ok(())
                });
                self.logger
                    .error("media", &format!("Job {id} failed: {clean}"));
                self.finish_live(id);
            }
        }
        self.bump();
    }

    fn finish_live(&self, id: &str) {
        self.cancels.release(id);
        if let Ok(mut m) = self.live_progress.lock() {
            m.remove(id);
        }
    }

    // -- engine jobs -------------------------------------------------------

    async fn run_engine(
        &self,
        id: &str,
        plan: &JobPlan,
        mut cancel: CancelSignal,
        quick: bool,
    ) -> Result<PathBuf, JobError> {
        let JobSource::Engine {
            limit,
            audio,
            expected_bytes,
        } = &plan.source
        else {
            return Err(JobError::Failed("Wrong job kind.".into()));
        };
        self.ensure_ytdlp_engine().await?;
        let tool = self
            .tool()
            .await
            .ok_or_else(|| JobError::Failed("The media engine is not installed.".into()))?;
        let out_dir = self.media_dir()?;
        // Every job writes into its own folder and the verified file is moved to
        // the library at the end: a file can never be attributed to a wrong job.
        let staging = staging_dir_for(&out_dir, id);
        crate::disk::room_for(&out_dir, 0)?;
        std::fs::create_dir_all(&staging).map_err(NexusError::from)?;

        let ffmpeg = ConverterManager::find_binary("ffmpeg");
        let mut cmd = crate::tokio_cmd_no_window(&tool.path);
        cmd.args(&tool.args)
            .env("PYTHONUNBUFFERED", "1")
            .env("PYTHONIOENCODING", "utf-8")
            .args([
                "--newline",
                // `--print` implies quiet mode, which would also mute progress.
                "--progress",
                "--no-playlist",
                "--no-mtime",
                "--concurrent-fragments",
                "6",
                "--retries",
                "8",
                "--fragment-retries",
                "8",
                "--socket-timeout",
                "30",
                "--progress-template",
                "download:NEXUS_PROG:%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s|%(progress.fragment_index)s|%(progress.fragment_count)s|%(info.format_id)s",
                "--progress-template",
                "postprocess:NEXUS_PP:%(progress.status)s|%(progress.postprocessor)s",
                "--print",
                "before_dl:NEXUS_META:%(requested_formats.0.filesize,requested_formats.0.filesize_approx,filesize,filesize_approx)s|%(requested_formats.1.filesize,requested_formats.1.filesize_approx)s|%(vcodec)s|%(width)s|%(height)s|%(fps)s",
                "--print",
                "before_dl:NEXUS_TITLE:%(title)j",
                "--print",
                "after_move:NEXUS_FILE:%(filepath)j",
                "-o",
            ])
            .arg(staging.join("%(title).80s.%(ext)s"));
        if let Some(dir) = ffmpeg.as_deref().and_then(Path::parent) {
            cmd.arg("--ffmpeg-location").arg(dir);
        }
        let limit_kbps = self.settings.get().map(|s| s.speed_limit_kbps).unwrap_or(0);
        if limit_kbps > 0 {
            cmd.arg("--limit-rate").arg(format!("{limit_kbps}K"));
        }
        let sponsors = crate::sponsorblock::Choice::get(&self.db)?;
        // The marks of SponsorBlock count from the beginning of the whole video: with a piece of it, or with its chapters
        // as files, they would point somewhere else.
        let extras = if ffmpeg.is_some() { plan.extras.clone() } else { MediaExtras::default() };
        let whole = !extras.cuts() && !extras.chapters;
        if whole {
            cmd.args(sponsors.args(&plan.platform, audio.is_some(), ffmpeg.is_some()));
        }
        cmd.args(extras.args(audio.is_some(), &staging));
        match audio {
            Some(target) => {
                cmd.args(jobs::audio_args(target, ffmpeg.is_some()));
                if ffmpeg.is_some() && target != "wav" {
                    // Title, artist and cover inside the file: that is what a
                    // music player shows.
                    cmd.args([
                        "--embed-metadata",
                        "--embed-thumbnail",
                        "--convert-thumbnails",
                        "jpg",
                    ]);
                }
            }
            None => {
                cmd.args(jobs::video_args(*limit, ffmpeg.is_some()));
            }
        }
        // The site has just been read to show the options: go on from there.
        let mut note = None;
        if let Some(json) = quick
            .then(|| crate::media::known(&plan.source_url))
            .flatten()
        {
            let at = std::env::temp_dir().join(format!("nexus-{id}.info.json"));
            if std::fs::write(&at, json).is_ok() {
                cmd.arg("--load-info-json").arg(&at);
                note = Some(Gone(at));
            }
        }
        let from_note = note.is_some();
        if !from_note {
            cmd.arg("--").arg(&plan.source_url);
        }
        jobs::own_process_group(&mut cmd);
        cmd.stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .kill_on_drop(true);

        self.set_live(id, |l| {
            l.phase = "connecting".into();
            // Of a piece nobody knows how heavy it is.
            l.expected_total = expected_bytes.filter(|_| !extras.cuts());
        });
        let mut child = cmd
            .spawn()
            .map_err(|e| JobError::Failed(format!("The media engine could not start: {e}")))?;
        let pid = child.id();
        let out_task = self.read_engine_output(id, child.stdout.take());
        let err_task = self.read_engine_output(id, child.stderr.take());

        let guard = crate::disk::Guard::new(&staging);
        let mut look = tokio::time::interval(Duration::from_millis(500));
        let status = loop {
            let why = tokio::select! {
                biased;
                _ = cancel.cancelled() => JobError::Cancelled,
                s = child.wait() => break s.map_err(|e| JobError::Failed(e.to_string()))?,
                _ = look.tick() => {
                    // The site says how heavy it is a moment before the first byte: what does not fit is told then.
                    let mut needs = None;
                    self.set_live(id, |l| needs = l.needs.take());
                    let fits = match needs.filter(|_| !extras.cuts()) {
                        Some(n) => crate::disk::room_for(&staging, n),
                        None if guard.full() => guard.instead(Err(NexusError::Cancelled)),
                        None => Ok(()),
                    };
                    match fits {
                        Ok(()) => continue,
                        Err(e) => JobError::Failed(e.said()),
                    }
                }
            };
            if let Some(pid) = pid {
                jobs::kill_process_tree(pid).await;
            }
            let _ = child.kill().await;
            let _ = tokio::time::timeout(Duration::from_secs(3), async { let _ = out_task.await; let _ = err_task.await; }).await;
            return Err(match why {
                JobError::Failed(m) => gave_up(&staging, m),
                other => {
                    remove_staging(&staging);
                    other
                }
            });
        };
        let mut said = out_task.await.unwrap_or_default();
        let also = err_task.await.unwrap_or_default();
        said.log.extend(also.log);
        said.file = said.file.or(also.file);
        let log = said.log.join("\n");

        let wanted_ext = audio.clone();
        // An embedded cover is a nicety. If only that step failed, the sound is
        // complete and the person gets it.
        let cosmetic_only = !status.success()
            && wanted_ext.is_some()
            && log.to_lowercase().contains("postprocessing");
        // The last bytes went faster than anybody could look.
        if !status.success()
            && let Err(e) = crate::disk::room_for(&staging, 0)
        {
            return Err(gave_up(&staging, e.said()));
        }
        if !status.success() && !cosmetic_only && from_note {
            // What was known is no longer true (a link that has run out, mostly).
            crate::media::forget(&plan.source_url);
            remove_staging(&staging);
            return Err(JobError::AskAgain);
        }
        if !status.success() && !cosmetic_only {
            let mut msg = jobs::short_extractor_error(&log);
            if msg == "The source did not explain why." {
                msg = format!(
                    "The media engine stopped with code {}.",
                    status.code().unwrap_or(-1)
                );
            }
            let left = classify_staging_artifacts(&staging);
            if left.contains("not merged") {
                msg.push_str(" Picture and sound arrived but could not be joined.");
            } else if !left.contains(".part") {
                remove_staging(&staging);
            }
            return Err(JobError::Failed(msg));
        }

        self.set_live(id, |l| {
            l.phase = "verifying".into();
            l.detail = None;
            l.speed_bps = None;
            l.eta_secs = None;
        });
        let stem = said
            .title
            .as_deref()
            .filter(|t| !t.trim().is_empty())
            .unwrap_or(&plan.title)
            .to_string();
        let (st, dir, printed) = (staging.clone(), out_dir.clone(), said.file.clone());
        let name = stem.clone();
        let committed = tokio::task::spawn_blocking(move || {
            commit_from_staging(&st, &dir, printed, &name, wanted_ext.as_deref())
        })
        .await
        .unwrap_or_else(|e| Err(e.to_string()));
        if let Ok(p) = &committed {
            extras.finish(&staging, p).await;
        }
        let beside = committed.as_ref().map(|p| extras.bring_home(&staging, p)).unwrap_or_default();
        remove_staging(&staging);
        let path = committed.map_err(|why| {
            JobError::Failed(format!("The download ended without a playable file. {why}"))
        })?;

        // The library shows what was really saved.
        let parts = beside.iter().filter(|p| p.parent() != path.parent()).count();
        let mut told = extras.said(parts);
        // A site may offer a language and then not send it.
        if extras.beside && beside.len() == parts {
            told = Some(format!("{}, but the site did not send the subtitles", told.unwrap_or_default()));
        }
        let sponsor_summary =
            sponsors.summary(said.sponsor_chapters.as_ref(), said.original, said.finished);
        let facts = said.facts;
        let title = said.title.filter(|t| !t.trim().is_empty());
        let _ = self.db.with_conn(|c| {
            c.execute("UPDATE media_history SET extras_said = ?1 WHERE id = ?2", params![told, id])?;
            if let Some(t) = &title {
                c.execute("UPDATE media_history SET title = ?1 WHERE id = ?2", params![t, id])?;
            }
            if plan.audio_format.is_none() {
                c.execute(
                    "UPDATE media_history SET stream_info = ?1, quality = COALESCE(?2, quality), sponsor_summary=?4 WHERE id = ?3",
                    params![facts.describe(), facts.class(), id,sponsor_summary],
                )?;
            }
            Ok(())
        });
        Ok(path)
    }

    /// Follows one output stream of the engine: progress, steps, facts, and the
    /// last lines of everything else for the error message.
    fn read_engine_output<R>(
        &self,
        id: &str,
        stream: Option<R>,
    ) -> tokio::task::JoinHandle<EngineOutput>
    where
        R: AsyncRead + Unpin + Send + 'static,
    {
        let (mgr, id) = (self.clone(), id.to_string());
        tokio::spawn(async move {
            let mut got = EngineOutput::default();
            let Some(mut stream) = stream else { return got };
            let mut acc: Vec<u8> = Vec::new();
            let mut chunk = [0u8; 8192];
            loop {
                let n = match stream.read(&mut chunk).await {
                    Ok(0) | Err(_) => break,
                    Ok(n) => n,
                };
                for line in push_stream_lines(&mut acc, &chunk[..n]) {
                    mgr.engine_line(&id, &line, &mut got);
                }
            }
            if !acc.is_empty() {
                let tail = String::from_utf8_lossy(&acc).into_owned();
                mgr.engine_line(&id, &tail, &mut got);
            }
            got
        })
    }

    fn engine_line(&self, id: &str, line: &str, got: &mut EngineOutput) {
        if let Some(sample) = parse_ytdlp_progress_line(line) {
            self.set_live(id, |l| {
                l.phase = "downloading".into();
                apply_progress_sample(l, &sample);
            });
            return;
        }
        let t = line.trim();
        if t.is_empty() {
            return;
        }
        if let Some(p) = t.strip_prefix("NEXUS_PP:") {
            if let Some(step) = p.strip_prefix("started|") {
                self.set_live(id, |l| {
                    l.phase = phase_for_step(step).into();
                    l.detail = None;
                    l.speed_bps = None;
                    l.eta_secs = None;
                });
            }
        } else if let Some(p) = t.strip_prefix("NEXUS_SB_CHAPTERS:") {
            got.sponsor_chapters = serde_json::from_str(p).ok();
        } else if let Some(p) = t.strip_prefix("NEXUS_SB_ORIGINAL:") {
            got.original = p.parse().ok();
        } else if let Some(p) = t.strip_prefix("NEXUS_SB_FINAL:") {
            got.finished = p.parse().ok();
        } else if let Some(p) = t.strip_prefix("NEXUS_META:") {
            got.facts = StreamFacts::parse(p);
            let bytes = got.facts.bytes;
            // Picture and sound that come apart are joined into a third file before they go away.
            let apart = p.split('|').nth(1).is_some_and(|s| s.trim().parse::<f64>().is_ok());
            self.set_live(id, |l| {
                if bytes.is_some() {
                    l.expected_total = bytes;
                    l.needs = bytes.map(|b| if apart { b * 2 } else { b });
                }
            });
        } else if let Some(p) = t.strip_prefix("NEXUS_TITLE:") {
            got.title = serde_json::from_str::<String>(p).ok();
        } else if let Some(p) = t.strip_prefix("NEXUS_FILE:") {
            got.file = serde_json::from_str::<String>(p).ok().map(PathBuf::from);
        } else {
            got.log.push(t.to_string());
            if got.log.len() > 60 {
                got.log.remove(0);
            }
        }
    }

    // -- direct files ------------------------------------------------------

    async fn run_direct(
        &self,
        id: &str,
        plan: &JobPlan,
        mut cancel: CancelSignal,
    ) -> Result<PathBuf, JobError> {
        let JobSource::Direct {
            url,
            filename,
            category,
            extract_to,
            album,
        } = &plan.source
        else {
            return Err(JobError::Failed("Wrong job kind.".into()));
        };
        let library = self.media_dir()?;
        // A video that is only needed for its sound never enters the library.
        let staging = staging_dir_for(&library, id);
        let dir = if extract_to.is_some() {
            staging.clone()
        } else if let Some(name) = album {
            library.join(name)
        } else {
            library.clone()
        };
        let dl = self.downloader.enqueue(EnqueueDownloadRequest {
            url: url.clone(),
            filename: Some(filename.clone()),
            category: Some((*category).into()),
            destination_dir: Some(dir.to_string_lossy().into_owned()),
            owner: Some("media".into()),
            ..Default::default()
        })?;
        self.set_live(id, |l| {
            l.phase = "downloading".into();
            l.download_id = Some(dl.id.clone());
        });

        // No time limit: the transfer itself knows when it is over.
        let file = loop {
            tokio::select! {
                biased;
                _ = cancel.cancelled() => {
                    let _ = self.downloader.cancel(&dl.id);
                    if extract_to.is_some() {
                        remove_staging(&staging);
                    }
                    return Err(JobError::Cancelled);
                }
                _ = tokio::time::sleep(Duration::from_millis(200)) => {}
            }
            match self.downloader.get_item(&dl.id) {
                Ok(Some(cur)) => match cur.status.as_str() {
                    "completed" => break PathBuf::from(cur.final_path),
                    "failed" => {
                        return Err(JobError::Failed(
                            cur.error_msg
                                .unwrap_or_else(|| "The transfer failed.".into()),
                        ));
                    }
                    "cancelled" => return Err(JobError::Cancelled),
                    "paused" => self.set_live(id, |l| l.phase = "paused".into()),
                    _ => self.set_live(id, |l| l.phase = "downloading".into()),
                },
                // Removed from the Download Manager while it was running.
                Ok(None) => return Err(JobError::Cancelled),
                Err(_) => {}
            }
        };
        if !file_nonempty(&file) {
            return Err(JobError::Failed(
                "The transfer ended but the file is missing or empty.".into(),
            ));
        }

        // A plain link can answer with something that only has the name of a film.
        if !plays(&file).await {
            let _ = self.downloader.discard(&dl.id);
            if extract_to.is_some() {
                remove_staging(&staging);
            }
            return Err(JobError::Failed(
                "What arrived is not a video or a sound that can be played. Try again, or open the link in the browser to see what is there.".into(),
            ));
        }

        let Some(target) = extract_to else {
            return Ok(file);
        };
        self.set_live(id, |l| {
            l.phase = "extracting_audio".into();
            l.progress_pct = 0.0;
            l.speed_bps = None;
            l.eta_secs = None;
        });
        let job = self
            .converter
            .enqueue(crate::converter::ConversionRequest {
                source_path: file.to_string_lossy().into_owned(),
                target_format: target.clone(),
                quality_preset: Some("studio".into()),
                preserve_metadata: Some(true),
                output_dir: Some(dir.to_string_lossy().into_owned()),
                edit: Default::default(),
            })?;
        self.set_live(id, |l| l.conversion_id = Some(job.id.clone()));
        loop {
            tokio::select! {
                biased;
                _ = cancel.cancelled() => {
                    let _ = self.converter.cancel(&job.id);
                    let _ = self.downloader.discard(&dl.id);
                    remove_staging(&staging);
                    return Err(JobError::Cancelled);
                }
                _ = tokio::time::sleep(Duration::from_millis(200)) => {}
            }
            match self.converter.get_job(&job.id) {
                Ok(Some(j)) => match j.status.as_str() {
                    "completed" => {
                        let out = PathBuf::from(&j.output_path);
                        if !file_nonempty(&out) {
                            return Err(JobError::Failed("The audio file was not created.".into()));
                        }
                        let dest = unique_destination(
                            &library,
                            &library.join(direct_filename(&plan.title_without_ext(), target)),
                        );
                        // Another disk: the sound of a long film takes a while.
                        if tokio::fs::rename(&out, &dest).await.is_err() {
                            tokio::fs::copy(&out, &dest).await.map_err(NexusError::from)?;
                        }
                        // The video was only the way to the sound, and the
                        // conversion was a step of this job, not one of its own.
                        let _ = self.downloader.discard(&dl.id);
                        let _ = self.converter.delete(&job.id);
                        remove_staging(&staging);
                        return Ok(dest);
                    }
                    "failed" => {
                        return Err(JobError::Failed(
                            j.error_msg
                                .unwrap_or_else(|| "The audio could not be extracted.".into()),
                        ));
                    }
                    "cancelled" => return Err(JobError::Cancelled),
                    _ => {}
                },
                Ok(None) => return Err(JobError::Cancelled),
                Err(_) => {}
            }
        }
    }

    // -- covers ------------------------------------------------------------

    /// Platform thumbnails expire within days and some refuse to be shown by
    /// other applications. A small local copy keeps the library readable.
    fn spawn_cover_from_web(
        &self,
        id: &str,
        plan: &JobPlan,
    ) -> Option<tokio::task::JoinHandle<()>> {
        let dir = self.covers_dir.clone()?;
        let url = plan.thumbnail_url.clone()?;
        if self
            .get_entry(id)
            .ok()
            .flatten()
            .and_then(|e| e.cover_path)
            .is_some_and(|p| Path::new(&p).is_file())
        {
            return None;
        }
        let same_host = match (Url::parse(&url), Url::parse(&plan.source_url)) {
            (Ok(a), Ok(b)) => a.host_str() == b.host_str() && a.host_str().is_some(),
            _ => false,
        };
        let (mgr, id) = (self.clone(), id.to_string());
        Some(tokio::spawn(async move {
            let check = url.clone();
            let allowed = same_host
                || tokio::task::spawn_blocking(move || {
                    crate::live::validate_public_http_url(&check).is_ok()
                })
                .await
                .unwrap_or(false);
            if !allowed {
                return;
            }
            let Some(bytes) = mgr.fetch_small(&url, 12 * 1024 * 1024).await else {
                return;
            };
            let target = dir.join(format!("{id}.jpg"));
            let out = target.clone();
            let ok = tokio::task::spawn_blocking(move || write_cover(&bytes, &out))
                .await
                .unwrap_or(false);
            if ok {
                mgr.set_cover(&id, &target);
            }
        }))
    }

    async fn fetch_small(&self, url: &str, cap: usize) -> Option<Vec<u8>> {
        let mut resp = self
            .http()
            .get(url)
            .send()
            .await
            .ok()?
            .error_for_status()
            .ok()?;
        let mut out = Vec::new();
        while let Ok(Some(c)) = resp.chunk().await {
            out.extend_from_slice(&c);
            if out.len() > cap {
                return None;
            }
        }
        (!out.is_empty()).then_some(out)
    }

    fn set_cover(&self, id: &str, path: &Path) {
        let _ = self.db.with_conn(|c| {
            c.execute(
                "UPDATE media_history SET cover_path = ?1 WHERE id = ?2",
                params![path.to_string_lossy(), id],
            )?;
            Ok(())
        });
        self.bump();
    }

    /// No picture from the source: take one from the file itself.
    async fn ensure_cover(&self, id: &str, file: &Path) {
        let Some(dir) = self.covers_dir.clone() else {
            return;
        };
        let Ok(Some(entry)) = self.get_entry(id) else {
            return;
        };
        if entry
            .cover_path
            .as_deref()
            .is_some_and(|p| Path::new(p).is_file())
        {
            return;
        }
        let ext = file
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_lowercase();
        let target = dir.join(format!("{id}.jpg"));
        let _ = std::fs::create_dir_all(&dir);
        let (src, out) = (file.to_path_buf(), target.clone());
        let ok = if matches!(
            ext.as_str(),
            "jpg" | "jpeg" | "png" | "webp" | "gif" | "bmp"
        ) {
            tokio::task::spawn_blocking(move || {
                std::fs::read(&src)
                    .map(|b| write_cover(&b, &out))
                    .unwrap_or(false)
            })
            .await
            .unwrap_or(false)
        } else {
            let Some(ffmpeg) = ConverterManager::find_binary("ffmpeg") else {
                return;
            };
            // A frame after the first seconds avoids black or title frames; a
            // very short clip falls back to its first one. For sound files the
            // same call picks the embedded cover.
            let mut done = false;
            for seek in ["3", "0"] {
                let mut cmd = crate::tokio_cmd_no_window(&ffmpeg);
                cmd.args(["-v", "error", "-nostdin", "-y", "-ss", seek, "-i"])
                    .arg(&src)
                    .args([
                        "-an",
                        "-frames:v",
                        "1",
                        "-vf",
                        "scale='min(640,iw)':-2",
                        "-q:v",
                        "4",
                    ])
                    .arg(&out);
                let ran = jobs::run_tool(cmd, Duration::from_secs(20)).await;
                if ran.is_ok_and(|o| o.status.success()) && file_nonempty(&out) {
                    done = true;
                    break;
                }
            }
            done
        };
        if ok {
            // The row may have been removed in the meantime.
            if self.get_entry(id).ok().flatten().is_some() {
                self.set_cover(id, &target);
            } else {
                let _ = std::fs::remove_file(&target);
            }
        }
    }

    // -- start and stop of the application ---------------------------------

    /// Partial data of old interruptions is of no use to anybody.
    pub fn purge_old_partials(&self) {
        let Ok(dir) = self.media_dir() else { return };
        let probe = staging_dir_for(&dir, "x");
        let Some(root) = probe.parent() else { return };
        let Ok(rd) = std::fs::read_dir(root) else {
            return;
        };
        for e in rd.flatten() {
            let old = e
                .metadata()
                .and_then(|m| m.modified())
                .ok()
                .and_then(|t| t.elapsed().ok())
                .is_some_and(|age| age > PARTIAL_KEEP);
            let ours = Uuid::parse_str(&e.file_name().to_string_lossy()).is_ok();
            if old && ours {
                let _ = std::fs::remove_dir_all(e.path());
            }
        }
        let _ = std::fs::remove_dir(root);
    }

    /// Called when NEXUS closes: the engine runs as a separate program and would
    /// otherwise keep downloading with no window to stop it.
    pub async fn shutdown(&self) {
        if self.live_snapshot().is_empty() {
            return;
        }
        let _ = self.cancel_all();
        for _ in 0..40 {
            if self.live_snapshot().is_empty() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    }
}

fn audio_label(container: &str) -> String {
    match container {
        "mp3" => "MP3 320 kbps".into(),
        "m4a" => "M4A (AAC)".into(),
        "wav" => "WAV (PCM)".into(),
        other => other.to_uppercase(),
    }
}

fn is_video_ext(ext: &str) -> bool {
    matches!(
        ext.to_ascii_lowercase().as_str(),
        "mp4" | "mkv" | "webm" | "mov" | "avi" | "m4v" | "ts" | "flv" | "mpg" | "mpeg"
    )
}

/// There is no more room: gigabytes of half a film would leave the computer without any.
fn gave_up(staging: &Path, why: String) -> JobError {
    let some = std::fs::read_dir(staging).is_ok_and(|d| d.flatten().next().is_some());
    remove_staging(staging);
    JobError::Failed(if some { format!("{why} What had arrived was removed.") } else { why })
}

fn remove_staging(staging: &Path) {
    let _ = std::fs::remove_dir_all(staging);
    if let Some(root) = staging.parent() {
        // Only succeeds when no other job is using the folder.
        let _ = std::fs::remove_dir(root);
    }
}

/// Finds the finished file of a job, proves that it is playable and moves it to
/// the library under a readable, unused name.
fn commit_from_staging(
    staging: &Path,
    out_dir: &Path,
    printed: Option<PathBuf>,
    title: &str,
    wanted_ext: Option<&str>,
) -> Result<PathBuf, String> {
    let root = std::fs::canonicalize(staging).unwrap_or_else(|_| staging.to_path_buf());
    let mut found = candidate_media_files(staging);
    if let Some(p) = printed.filter(|p| {
        std::fs::canonicalize(p)
            .map(|c| c.starts_with(&root))
            .unwrap_or(false)
    }) {
        found.insert(0, p);
    }
    let is_image = |p: &Path| {
        p.extension()
            .and_then(|e| e.to_str())
            .map(|e| matches!(e.to_lowercase().as_str(), "jpg" | "jpeg" | "png"))
            .unwrap_or(false)
    };
    // Covers sit next to the sound until they are embedded.
    if found.iter().any(|p| !is_image(p)) {
        found.retain(|p| !is_image(p));
    }
    if let Some(w) = wanted_ext {
        let right: Vec<PathBuf> = found
            .iter()
            .filter(|p| {
                p.extension()
                    .and_then(|e| e.to_str())
                    .is_some_and(|e| e.eq_ignore_ascii_case(w))
            })
            .cloned()
            .collect();
        if !right.is_empty() {
            found = right;
        }
    }
    let mut why = Vec::new();
    for cand in found.iter().take(5) {
        if !file_nonempty(cand) {
            why.push("The file is empty.".to_string());
            continue;
        }
        if let Err(e) = probe_media_file(cand) {
            why.push(e);
            continue;
        }
        let ext = cand.extension().and_then(|e| e.to_str()).unwrap_or("mp4");
        let wanted = out_dir.join(format!("{}.{}", jobs::file_stem_from_title(title), ext));
        let dest = unique_destination(out_dir, &wanted);
        return std::fs::rename(cand, &dest)
            .or_else(|_| std::fs::copy(cand, &dest).map(|_| ()))
            .map(|_| dest)
            .map_err(|e| format!("It could not be moved to the library: {e}."));
    }
    if why.is_empty() {
        let left = classify_staging_artifacts(staging);
        return Err(if left.is_empty() {
            "No file was produced.".into()
        } else {
            format!("{left}.")
        });
    }
    why.dedup();
    Err(why.join(" "))
}

fn write_cover(bytes: &[u8], target: &Path) -> bool {
    let Ok(img) = image::load_from_memory(bytes) else {
        return false;
    };
    let small = if img.width() > 640 {
        img.resize(640, 640, image::imageops::FilterType::Triangle)
    } else {
        img
    };
    if let Some(p) = target.parent() {
        let _ = std::fs::create_dir_all(p);
    }
    let Ok(mut f) = std::fs::File::create(target) else {
        return false;
    };
    let ok = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut f, 84)
        .encode_image(&small.to_rgb8())
        .is_ok();
    if !ok {
        let _ = std::fs::remove_file(target);
    }
    ok
}

#[cfg(test)]
mod tests {
    use super::*;

    fn engine_option(id: &str, quality: &str) -> MediaFormatOption {
        MediaFormatOption {
            id: id.into(),
            quality: quality.into(),
            container: "mp4".into(),
            requires_ytdlp: true,
            ..Default::default()
        }
    }

    fn request(format: Option<&str>) -> MediaDownloadRequest {
        MediaDownloadRequest {
            source_url: "https://example.com/v".into(),
            format_id: format.map(String::from),
            extract_audio: false,
            audio_format: None,
            selected_collection_indices: None,
            extras: MediaExtras::default(),
        }
    }

    #[test]
    fn facts_survive_missing_values() {
        let f = StreamFacts::parse("100|50|avc1.640028|1920|804|29.97");
        assert_eq!(f.bytes, Some(150));
        assert_eq!(f.describe().as_deref(), Some("1920 × 804, H.264, 30 fps"));
        assert_eq!(f.class().as_deref(), Some("1080p"));
        assert_eq!(
            StreamFacts::parse("NA|NA|NA|NA|NA|NA"),
            StreamFacts::default()
        );
        assert_eq!(StreamFacts::default().describe(), None);
        assert_eq!(StreamFacts::parse("7|NA|none|NA|NA|NA").bytes, Some(7));
    }

    #[test]
    fn the_library_describes_the_real_file() {
        let v = serde_json::json!({
            "streams": [
                {"codec_type":"video","codec_name":"hevc","width":3840,"height":2160,"avg_frame_rate":"60000/1001","color_transfer":"smpte2084","disposition":{"attached_pic":0}},
                {"codec_type":"audio","codec_name":"aac","bit_rate":"128000","sample_rate":"48000"}
            ],
            "format": {"duration":"61.6"}
        });
        let f = FileFacts::from_json(&v);
        assert_eq!(
            f.describe().as_deref(),
            Some("3840 × 2160, HEVC, 60 fps, HDR")
        );
        assert_eq!(f.picture.class().as_deref(), Some("4K"));
        assert_eq!(f.duration_secs, Some(62));
        let song = serde_json::json!({
            "streams": [
                {"codec_type":"audio","codec_name":"mp3","bit_rate":"320000","sample_rate":"44100"},
                {"codec_type":"video","codec_name":"mjpeg","width":640,"height":360,"disposition":{"attached_pic":1}}
            ],
            "format": {"duration":"200.2"}
        });
        let f = FileFacts::from_json(&song);
        assert!(!f.has_picture, "a cover is not a video");
        assert_eq!(f.describe().as_deref(), Some("MP3, 320 kbps, 44.1 kHz"));
        assert_eq!(
            FileFacts::from_json(&serde_json::json!({})).describe(),
            None
        );
    }

    #[tokio::test]
    async fn a_file_with_only_the_name_of_a_film_does_not_play() {
        let Some(ffmpeg) = ConverterManager::find_binary("ffmpeg").filter(|_| ConverterManager::find_binary("ffprobe").is_some()) else { return };
        let dir = tempfile::tempdir().unwrap();
        let (fake, film, song, other) = (dir.path().join("a.mp4"), dir.path().join("b.mp4"), dir.path().join("c.mp3"), dir.path().join("d.zip"));
        std::fs::write(&fake, b"<!doctype html><title>Sign in</title>").unwrap();
        std::fs::write(&other, b"not a film, and nobody said so").unwrap();
        for (from, to) in [("testsrc=d=1:s=64x64", &film), ("sine=d=1", &song)] {
            // The index at the end is asked for: some builds of ffmpeg write it first.
            assert!(crate::std_cmd_no_window(&ffmpeg).args(["-v", "error", "-f", "lavfi", "-i", from, "-movflags", "-faststart"]).arg(to).status().unwrap().success());
        }
        assert!(!plays(&fake).await);
        assert!(sounds(&song).await && !sounds(&film).await && !sounds(&fake).await);
        assert!(plays(&film).await && plays(&song).await && plays(&other).await);
        // The end of the film is missing: its index was there.
        let whole = std::fs::read(&film).unwrap();
        std::fs::write(&film, &whole[..whole.len() / 2]).unwrap();
        assert!(!plays(&film).await);
    }

    #[test]
    fn names_never_double_the_extension() {
        assert_eq!(direct_filename("Clip.mp4", "mp4"), "Clip.mp4");
        assert_eq!(direct_filename("Clip.MP4", "mp4"), "Clip.mp4");
        assert_eq!(
            direct_filename("Intervista v1.2", "mp4"),
            "Intervista v1.2.mp4"
        );
        assert_eq!(
            title_from_url("https://www.youtube.com/watch?v=abc123"),
            "youtube.com/abc123"
        );
        assert_eq!(
            title_from_url("https://a.b/dir/My%20Clip.mp4"),
            "a.b/My Clip.mp4"
        );
        assert_eq!(title_from_url("https://a.b/"), "a.b");
        assert_eq!(recorded_quality("Best (1080p)"), "1080p");
        assert_eq!(recorded_quality("MP3 320 kbps"), "MP3 320 kbps");
    }

    #[test]
    fn retry_stays_in_the_same_family_when_the_option_is_gone() {
        let mut audio = engine_option("audio-m4a", "M4A (AAC)");
        audio.is_audio_only = true;
        audio.container = "m4a".into();
        let meta = MediaMetadata {
            formats: vec![engine_option("best-mp4", "Best (720p)"), audio],
            ..Default::default()
        };
        let req = MediaDownloadRequest {
            extract_audio: true,
            audio_format: Some("mp3".into()),
            ..request(Some("audio-flac"))
        };
        let plan = MediaDownloaderManager::plan_single(&meta, &req).unwrap();
        assert!(plan.audio_only);
        assert_eq!(plan.audio_format.as_deref(), Some("m4a"));
        let video = MediaDownloaderManager::plan_single(&meta, &request(Some("res-4320"))).unwrap();
        assert!(!video.audio_only);
        assert_eq!(video.quality, "720p");
    }

    #[test]
    fn a_list_without_selection_means_every_entry() {
        let item = |i: usize| MediaCollectionItem {
            index: i,
            title: format!("Episodio {i}"),
            media_url: format!("https://example.com/v/{i}"),
            media_type: "video".into(),
            thumbnail_url: None,
            duration_secs: None,
            author: None,
            requires_ytdlp: true,
        };
        let meta = MediaMetadata {
            is_playlist: true,
            formats: vec![engine_option("best-mp4", "Best available")],
            collection_items: (0..3).map(item).collect(),
            ..Default::default()
        };
        let all = MediaDownloaderManager::plans_for(&meta, &request(None)).unwrap();
        assert_eq!(all.len(), 3);
        assert_eq!(all[1].source_url, "https://example.com/v/1");
        let some = MediaDownloaderManager::plans_for(
            &meta,
            &MediaDownloadRequest {
                selected_collection_indices: Some(vec![2]),
                ..request(None)
            },
        )
        .unwrap();
        assert_eq!(some.len(), 1);
        assert_eq!(some[0].title, "Episodio 2");
        let none = MediaDownloaderManager::plans_for(
            &meta,
            &MediaDownloadRequest {
                selected_collection_indices: Some(vec![9]),
                ..request(None)
            },
        );
        assert!(none.is_err());
    }

    #[test]
    fn gallery_selection_stays_under_one_safe_album_directory() {
        let meta = MediaMetadata {
            title: "../A/B".into(),
            is_playlist: true,
            formats: vec![MediaFormatOption {
                id: "gallery-original".into(),
                ..Default::default()
            }],
            collection_items: (1..=2)
                .map(|index| MediaCollectionItem {
                    index,
                    title: format!("photo {index}"),
                    media_url: format!("https://i.imgur.com/{index}.jpg"),
                    media_type: "image".into(),
                    thumbnail_url: None,
                    duration_secs: None,
                    author: None,
                    requires_ytdlp: false,
                })
                .collect(),
            ..Default::default()
        };
        let pick = |indices| MediaDownloadRequest {
            selected_collection_indices: Some(indices),
            ..request(None)
        };
        let plans = MediaDownloaderManager::plans_for(&meta, &pick(vec![2])).unwrap();
        assert_eq!(plans.len(), 1);
        assert!(plans[0].source_url.ends_with("/2.jpg"));
        assert!(matches!(&plans[0].source,JobSource::Direct{album:Some(name),..} if name=="A-B"));
        assert!(MediaDownloaderManager::plans_for(&meta, &pick(vec![])).is_err());
    }

    #[test]
    fn live_broadcasts_are_refused_with_the_reason() {
        let meta = MediaMetadata {
            is_live: true,
            restriction_notice: Some("Live now.".into()),
            formats: vec![engine_option("best-mp4", "Best available")],
            ..Default::default()
        };
        match MediaDownloaderManager::plans_for(&meta, &request(None)) {
            Err(NexusError::MediaRestricted(m)) => assert_eq!(m, "Live now."),
            other => panic!("unexpected: {other:?}"),
        }
    }

    #[test]
    fn a_page_is_never_committed_as_media() {
        let dir = tempfile::tempdir().unwrap();
        let (st, out) = (dir.path().join("st"), dir.path().join("out"));
        std::fs::create_dir_all(&st).unwrap();
        std::fs::create_dir_all(&out).unwrap();
        assert!(commit_from_staging(&st, &out, None, "x", None).is_err());
        std::fs::write(st.join("a.mp4"), b"<html>nope</html>").unwrap();
        if ConverterManager::find_binary("ffprobe").is_some() {
            assert!(commit_from_staging(&st, &out, None, "x", None).is_err());
        }
        assert_eq!(std::fs::read_dir(&out).unwrap().count(), 0);
    }
}
