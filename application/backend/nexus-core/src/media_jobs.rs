//! r43 - job control and format facts for the Media Downloader.
//!
//! Three concerns that used to be missing or scattered inside `media.rs`:
//!   * `JobGate`      - first-in first-out admission, honouring the user's
//!                      "simultaneous downloads" setting for EVERY job (a batch
//!                      of 30 links used to start 30 extractors at once).
//!   * `CancelHub`    - one cancellation signal per running job, plus a process
//!                      tree kill, so Cancel really stops yt-dlp and ffmpeg.
//!   * `quality_tiers`- what the source actually offers (resolution, codec, fps,
//!                      HDR, size), computed the same way the extractor sorts
//!                      streams, so the option shown is the file received.

use crate::media::MediaFormatOption;
use serde_json::Value;
use std::collections::{BTreeMap, HashMap, VecDeque};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::{Notify, watch};

// ---------------------------------------------------------------------------
// Admission gate
// ---------------------------------------------------------------------------

#[derive(Default)]
struct GateState {
    running: usize,
    next_ticket: u64,
    waiting: VecDeque<u64>,
}

#[derive(Default)]
struct GateInner {
    state: Mutex<GateState>,
    notify: Notify,
}

/// FIFO gate whose capacity is re-read on every admission, so a change in
/// Settings applies to the jobs that are already waiting.
#[derive(Clone, Default)]
pub struct JobGate {
    inner: Arc<GateInner>,
}

/// Held for the whole lifetime of a running job.
pub struct JobPermit {
    gate: JobGate,
}

impl Drop for JobPermit {
    fn drop(&mut self) {
        if let Ok(mut s) = self.gate.inner.state.lock() {
            s.running = s.running.saturating_sub(1);
        }
        self.gate.inner.notify.notify_waiters();
    }
}

/// A place in the queue. Dropping it (job cancelled while waiting) frees the
/// place, so a cancelled job can never block the ones behind it.
struct Ticket {
    gate: JobGate,
    id: u64,
}

impl Drop for Ticket {
    fn drop(&mut self) {
        if let Ok(mut s) = self.gate.inner.state.lock() {
            s.waiting.retain(|t| *t != self.id);
        }
        self.gate.inner.notify.notify_waiters();
    }
}

impl JobGate {
    fn enqueue(&self) -> Ticket {
        let mut id = 0;
        if let Ok(mut s) = self.inner.state.lock() {
            id = s.next_ticket;
            s.next_ticket += 1;
            s.waiting.push_back(id);
        }
        Ticket {
            gate: self.clone(),
            id,
        }
    }

    fn try_admit(&self, ticket: &Ticket, limit: usize) -> Option<JobPermit> {
        let mut s = self.inner.state.lock().ok()?;
        if s.running < limit.max(1) && s.waiting.front() == Some(&ticket.id) {
            s.waiting.pop_front();
            s.running += 1;
            drop(s);
            // The next job in line may fit as well.
            self.inner.notify.notify_waiters();
            return Some(JobPermit { gate: self.clone() });
        }
        None
    }

    pub async fn acquire<F>(&self, limit: F) -> JobPermit
    where
        F: Fn() -> usize,
    {
        let ticket = self.enqueue();
        loop {
            if let Some(permit) = self.try_admit(&ticket, limit()) {
                return permit;
            }
            // The timer covers both a settings change and a notification that
            // fires between the check above and the await below.
            tokio::select! {
                _ = self.inner.notify.notified() => {}
                _ = tokio::time::sleep(Duration::from_millis(400)) => {}
            }
        }
    }

    pub fn running(&self) -> usize {
        self.inner.state.lock().map(|s| s.running).unwrap_or(0)
    }
}

// ---------------------------------------------------------------------------
// Cancellation
// ---------------------------------------------------------------------------

#[derive(Clone, Default)]
pub struct CancelHub {
    inner: Arc<Mutex<HashMap<String, watch::Sender<bool>>>>,
}

#[derive(Clone)]
pub struct CancelSignal(watch::Receiver<bool>);

impl CancelSignal {
    /// Resolves once the job is cancelled; pends forever when it never is.
    pub async fn cancelled(&mut self) {
        loop {
            if *self.0.borrow() {
                return;
            }
            if self.0.changed().await.is_err() {
                std::future::pending::<()>().await;
            }
        }
    }

    /// The same signal, for the tools that watch it themselves.
    pub fn watch(&self) -> watch::Receiver<bool> {
        self.0.clone()
    }

    pub fn is_cancelled(&self) -> bool {
        *self.0.borrow()
    }
}

impl CancelHub {
    pub fn register(&self, id: &str) -> CancelSignal {
        let (tx, rx) = watch::channel(false);
        if let Ok(mut m) = self.inner.lock() {
            m.insert(id.to_string(), tx);
        }
        CancelSignal(rx)
    }

    /// True when a running or waiting job received the signal.
    pub fn cancel(&self, id: &str) -> bool {
        self.inner
            .lock()
            .ok()
            .and_then(|m| m.get(id).map(|tx| tx.send(true).is_ok()))
            .unwrap_or(false)
    }

    pub fn release(&self, id: &str) {
        if let Ok(mut m) = self.inner.lock() {
            m.remove(id);
        }
    }
}

/// Stops a process AND everything it started. The official yt-dlp executable is
/// a launcher that spawns the real extractor, which in turn spawns ffmpeg:
/// killing only the first process leaves the download running invisibly.
pub async fn kill_process_tree(pid: u32) {
    #[cfg(target_os = "windows")]
    {
        let _ = crate::tokio_cmd_no_window("taskkill")
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .output()
            .await;
    }
    #[cfg(not(target_os = "windows"))]
    {
        // Jobs are started in their own process group (see `own_process_group`).
        let _ = crate::tokio_cmd_no_window("kill")
            .args(["-KILL", "--", &format!("-{}", pid)])
            .output()
            .await;
    }
}

#[derive(Debug)]
pub enum ToolError {
    TimedOut,
    Failed(String),
}

/// Runs a helper program to completion. On timeout the whole process tree is
/// stopped first, so a hung extractor never stays behind in the background.
pub async fn run_tool(
    mut cmd: tokio::process::Command,
    limit: Duration,
) -> Result<std::process::Output, ToolError> {
    own_process_group(&mut cmd);
    cmd.stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .kill_on_drop(true);
    let child = cmd.spawn().map_err(|e| ToolError::Failed(e.to_string()))?;
    let pid = child.id();
    let mut run = Box::pin(child.wait_with_output());
    match tokio::time::timeout(limit, &mut run).await {
        Ok(Ok(out)) => Ok(out),
        Ok(Err(e)) => Err(ToolError::Failed(e.to_string())),
        Err(_) => {
            if let Some(pid) = pid {
                kill_process_tree(pid).await;
            }
            Err(ToolError::TimedOut)
        }
    }
}

/// The sentence a person needs out of an extractor error: no `ERROR:` prefix,
/// no internal identifiers, no command-line advice that does not apply here.
pub fn short_extractor_error(stderr: &str) -> String {
    let line = stderr
        .lines()
        .rev()
        .map(str::trim)
        .find(|l| l.starts_with("ERROR:"))
        .or_else(|| stderr.lines().rev().map(str::trim).find(|l| !l.is_empty()))
        .unwrap_or("");
    let mut t = line.trim_start_matches("ERROR:").trim();
    if t.starts_with('[') {
        if let Some((_, rest)) = t.split_once(']') {
            t = rest.trim();
        }
        // "dQw4w9WgXcQ: Video unavailable" -> the identifier says nothing.
        if let Some((id, rest)) = t.split_once(": ") {
            if !id.contains(' ') {
                t = rest.trim();
            }
        }
    }
    let cut = [
        " Use --",
        " See  http",
        " See http",
        "; please report",
        " (caused by",
        " Confirm you are on the latest",
    ]
    .iter()
    .filter_map(|m| t.find(m))
    .min()
    .unwrap_or(t.len());
    let t = t[..cut].trim().trim_end_matches([';', ',']);
    if t.is_empty() {
        "The source did not explain why.".into()
    } else if t.ends_with(['.', '!', '?']) {
        t.to_string()
    } else {
        format!("{t}.")
    }
}

/// Gives the child its own process group so `kill_process_tree` can reach every
/// descendant without touching NEXUS itself.
pub fn own_process_group(cmd: &mut tokio::process::Command) {
    #[cfg(unix)]
    {
        cmd.process_group(0);
    }
    #[cfg(not(unix))]
    {
        let _ = cmd;
    }
}

// ---------------------------------------------------------------------------
// Format facts
// ---------------------------------------------------------------------------

/// Positive integer field. yt-dlp emits `"filesize": null` next to a usable
/// `filesize_approx`, so "key present" is not the same as "value known".
fn num(v: &Value, key: &str) -> Option<u64> {
    v.get(key)
        .and_then(|x| x.as_u64().or_else(|| x.as_f64().map(|f| f as u64)))
        .filter(|n| *n > 0)
}

fn codec_is_none(v: &Value, key: &str) -> bool {
    matches!(
        v.get(key).and_then(|c| c.as_str()),
        None | Some("none") | Some("")
    )
}

/// Human codec name plus its preference rank. Lower is better: H.264 plays
/// everywhere, so it wins whenever the source has it at the chosen resolution.
fn codec_label(raw: &str) -> (&'static str, u8) {
    let c = raw.to_ascii_lowercase();
    if c.starts_with("avc") || c.starts_with("h264") {
        ("H.264", 0)
    } else if c.starts_with("hev") || c.starts_with("hvc") || c.starts_with("h265") {
        ("HEVC", 1)
    } else if c.starts_with("vp9") || c.starts_with("vp09") {
        ("VP9", 2)
    } else if c.starts_with("av01") || c.starts_with("av1") {
        ("AV1", 3)
    } else {
        ("", 4)
    }
}

/// Codec name for display; `None` when it is unknown or there is no picture.
pub fn codec_name(raw: &str) -> Option<&'static str> {
    Some(codec_label(raw.trim()).0).filter(|l| !l.is_empty())
}

/// The quality class people know a picture by. A 1920x804 film IS the 1080p
/// version: classing it by its 804 lines alone called it 720p and then fetched
/// the 1280x536 stream.
pub fn quality_class(width: u32, height: u32) -> Option<u32> {
    let edge = if width == 0 || height == 0 {
        width.max(height)
    } else if width >= height {
        height.max((width as u64 * 9 / 16) as u32)
    } else {
        width
    };
    match edge {
        1800..=9000 => Some(2160),
        1200..=1799 => Some(1440),
        900..=1199 => Some(1080),
        600..=899 => Some(720),
        420..=599 => Some(480),
        300..=419 => Some(360),
        144..=299 => Some(240),
        _ => None,
    }
}

#[derive(Debug, Clone)]
pub struct QualityTier {
    pub class: u32,
    /// Smallest dimension of the stream, the value the extractor sorts by.
    pub short_edge: u32,
    pub width: u32,
    pub height: u32,
    pub fps: Option<u32>,
    pub vcodec: Option<String>,
    pub hdr: bool,
    pub bytes: Option<u64>,
    pub estimated: bool,
    rank: u8,
}

#[derive(Debug, Clone, Default)]
pub struct AudioFacts {
    pub bytes: Option<u64>,
    pub estimated: bool,
    pub sample_rate: Option<u32>,
    /// The source has an AAC track, so an M4A file is a plain copy of it.
    pub is_aac: bool,
    /// Every stream the source listed is sound (podcasts, music platforms).
    pub audio_only_source: bool,
    /// The source says of every stream that it has no sound.
    pub silent: bool,
}

/// Reads an extractor format table. Sizes include the audio track whenever the
/// picture and the sound are separate streams. Without FFmpeg those streams
/// cannot be joined, so `can_merge = false` keeps only the ready-made files:
/// offering 1080p and then delivering 360p would be a false label.
pub fn quality_tiers(meta: &Value, can_merge: bool) -> (Vec<QualityTier>, AudioFacts) {
    let mut audio = AudioFacts::default();
    let mut tiers: BTreeMap<u32, QualityTier> = BTreeMap::new();
    let empty = Vec::new();
    let fmts = meta
        .get("formats")
        .and_then(|f| f.as_array())
        .unwrap_or(&empty);

    // Audio first: the picture sizes below depend on it. MP4 wants an AAC
    // track, so an m4a stream wins over a larger Opus one.
    let mut audio_is_m4a = false;
    let says_no_video = |f: &Value| f.get("vcodec").and_then(|v| v.as_str()) == Some("none");
    audio.audio_only_source = !fmts.is_empty()
        && fmts.iter().all(says_no_video)
        && fmts.iter().any(|f| !codec_is_none(f, "acodec"));
    // Only what is said counts: a stream that does not name its sound may well have one.
    audio.silent = !fmts.is_empty() && fmts.iter().all(|f| f.get("acodec").and_then(|a| a.as_str()) == Some("none"));
    for f in fmts {
        if says_no_video(f) && !codec_is_none(f, "acodec") {
            let exact = num(f, "filesize");
            let size = exact.or_else(|| num(f, "filesize_approx"));
            let m4a = f.get("ext").and_then(|e| e.as_str()) == Some("m4a");
            let better = (m4a && !audio_is_m4a)
                || (m4a == audio_is_m4a && size.unwrap_or(0) >= audio.bytes.unwrap_or(0));
            if better {
                audio_is_m4a = m4a;
                audio.is_aac = m4a;
                audio.bytes = size;
                audio.estimated = exact.is_none() && size.is_some();
                audio.sample_rate = num(f, "asr").map(|a| a as u32);
            }
        }
    }

    for f in fmts {
        // Storyboards and cover thumbnails are image strips, not video.
        let ext = f.get("ext").and_then(|e| e.as_str()).unwrap_or("");
        if ext == "mhtml" {
            continue;
        }
        let raw_codec = f.get("vcodec").and_then(|v| v.as_str()).unwrap_or("");
        if raw_codec == "none" {
            continue;
        }
        let w = num(f, "width").unwrap_or(0) as u32;
        let h = num(f, "height").unwrap_or(0) as u32;
        let Some(class) = quality_class(w, h) else {
            continue;
        };
        let (label, rank) = codec_label(raw_codec);
        let exact = num(f, "filesize");
        let size = exact.or_else(|| num(f, "filesize_approx"));
        let separate_audio =
            f.get("acodec").and_then(|a| a.as_str()) == Some("none") && !raw_codec.is_empty();
        if separate_audio && !can_merge {
            continue;
        }
        let bytes = match (size, separate_audio) {
            (Some(v), true) => Some(v + audio.bytes.unwrap_or(0)),
            (s, _) => s,
        };
        let cand = QualityTier {
            class,
            short_edge: if w > 0 && h > 0 { w.min(h) } else { w.max(h) },
            width: w,
            height: h,
            fps: num(f, "fps").map(|x| x as u32),
            vcodec: if label.is_empty() {
                None
            } else {
                Some(label.to_string())
            },
            hdr: f
                .get("dynamic_range")
                .and_then(|d| d.as_str())
                .map(|d| d.to_ascii_uppercase().starts_with("HDR") || d.eq_ignore_ascii_case("DV"))
                .unwrap_or(false),
            bytes,
            estimated: bytes.is_some()
                && (exact.is_none()
                    || (separate_audio && (audio.estimated || audio.bytes.is_none()))),
            rank,
        };
        let replace = match tiers.get(&class) {
            None => true,
            Some(cur) => {
                // Same order as the `-S` expression in `video_sort`.
                (
                    cand.short_edge,
                    std::cmp::Reverse(cand.rank),
                    cand.fps.unwrap_or(0),
                    cand.bytes.unwrap_or(0),
                ) > (
                    cur.short_edge,
                    std::cmp::Reverse(cur.rank),
                    cur.fps.unwrap_or(0),
                    cur.bytes.unwrap_or(0),
                )
            }
        };
        if replace {
            tiers.insert(class, cand);
        }
    }
    (tiers.into_values().rev().collect(), audio)
}

/// `-S` expression for a picture download. Resolution first, then the codec that
/// plays everywhere, then smoothness.
pub fn video_sort(short_edge: Option<u32>) -> String {
    match short_edge {
        Some(e) => format!("res:{},vcodec:h264,fps,ext:mp4:m4a", e),
        None => "res,vcodec:h264,fps,ext:mp4:m4a".to_string(),
    }
}

/// Extractor arguments for an audio-only job. Keeping an existing AAC track is
/// lossless; MP3 is encoded at the 320 kbps the interface promises.
pub fn audio_args(target: &str, have_ffmpeg: bool) -> Vec<String> {
    let mut a: Vec<&str> = Vec::new();
    if !have_ffmpeg {
        a.extend(["-f", "ba[ext=m4a]/ba/b"]);
    } else {
        match target {
            "m4a" => a.extend(["-f", "ba[ext=m4a]/ba/b", "-x", "--audio-format", "m4a"]),
            "wav" => a.extend(["-f", "ba/b", "-x", "--audio-format", "wav"]),
            _ => a.extend([
                "-f",
                "ba/b",
                "-x",
                "--audio-format",
                "mp3",
                "--audio-quality",
                "320K",
            ]),
        }
    }
    a.into_iter().map(String::from).collect()
}

/// Ceilings offered where the real qualities are only known per video.
pub fn ceiling_options() -> Vec<MediaFormatOption> {
    [1080u32, 720, 480]
        .into_iter()
        .map(|c| MediaFormatOption {
            id: format!("res-{c}"),
            label: format!("{} × {c} at most", if c == 480 { 854 } else { c * 16 / 9 }),
            quality: format!("Up to {}", class_name(c)),
            container: "mp4".into(),
            requires_ytdlp: true,
            ..Default::default()
        })
        .collect()
}

/// The option that respects a ceiling the source does not offer exactly: the
/// highest one below it, or the smallest there is.
pub fn within_ceiling<'a>(
    formats: &'a [MediaFormatOption],
    wanted: &str,
) -> Option<&'a MediaFormatOption> {
    let class = |id: &str| id.strip_prefix("res-").and_then(|n| n.parse::<u32>().ok());
    let limit = class(wanted)?;
    let tiers: Vec<(u32, &MediaFormatOption)> = formats
        .iter()
        .filter_map(|f| class(&f.id).map(|c| (c, f)))
        .collect();
    tiers
        .iter()
        .filter(|(c, _)| *c <= limit)
        .max_by_key(|(c, _)| *c)
        .or_else(|| tiers.iter().min_by_key(|(c, _)| *c))
        .map(|(_, f)| *f)
}

pub fn class_name(class: u32) -> String {
    if class >= 2160 {
        "4K".to_string()
    } else {
        format!("{}p", class)
    }
}

/// Turns the measured tiers into the options offered by the interface.
pub fn format_options(
    tiers: &[QualityTier],
    audio: &AudioFacts,
    duration_secs: Option<u64>,
    have_ffmpeg: bool,
) -> Vec<MediaFormatOption> {
    let mut out: Vec<MediaFormatOption> = Vec::new();
    let from_tier = |id: String, quality: String, t: &QualityTier| MediaFormatOption {
        id,
        label: if t.width > 0 && t.height > 0 {
            format!("{} × {}", t.width, t.height)
        } else {
            quality.clone()
        },
        quality,
        container: "mp4".into(),
        filesize_bytes: t.bytes,
        size_is_estimate: t.estimated,
        requires_ytdlp: true,
        width: Some(t.width).filter(|v| *v > 0),
        height: Some(t.height).filter(|v| *v > 0),
        fps: t.fps,
        vcodec: t.vcodec.clone(),
        hdr: t.hdr,
        ..Default::default()
    };
    match tiers.first() {
        Some(best) => out.push(from_tier(
            "best-mp4".into(),
            format!("Best ({})", class_name(best.class)),
            best,
        )),
        None if audio.audio_only_source => {}
        None => out.push(MediaFormatOption {
            id: "best-mp4".into(),
            label: "Highest quality the source offers".into(),
            quality: "Best available".into(),
            container: "mp4".into(),
            requires_ytdlp: true,
            ..Default::default()
        }),
    }
    for t in tiers {
        out.push(from_tier(
            format!("res-{}", t.class),
            class_name(t.class),
            t,
        ));
    }

    if audio.silent {
        return out;
    }

    let audio_option =
        |id: &str, container: &str, quality: &str, label: &str, size: Option<u64>, guess: bool| {
            MediaFormatOption {
                id: id.into(),
                label: label.into(),
                quality: quality.into(),
                container: container.into(),
                filesize_bytes: size,
                size_is_estimate: guess && size.is_some(),
                is_audio_only: true,
                requires_ytdlp: true,
                ..Default::default()
            }
        };
    if !have_ffmpeg {
        // Nothing can be converted without FFmpeg: the only honest option is the
        // track exactly as the source publishes it.
        out.push(audio_option(
            "audio-m4a",
            "m4a",
            "Original track",
            "As published by the source",
            audio.bytes,
            audio.estimated,
        ));
        return out;
    }
    let est = |bytes_per_sec: u64| duration_secs.filter(|d| *d > 0).map(|d| d * bytes_per_sec);
    out.push(audio_option(
        "audio-mp3",
        "mp3",
        "MP3 320 kbps",
        "Plays everywhere",
        est(40_000),
        true,
    ));
    out.push(audio_option(
        "audio-m4a",
        "m4a",
        "M4A (AAC)",
        if audio.is_aac {
            "Original track, no re-encoding"
        } else {
            "Converted to AAC"
        },
        audio.bytes,
        audio.estimated || !audio.is_aac,
    ));
    out.push(audio_option(
        "audio-wav",
        "wav",
        "WAV (PCM)",
        "Uncompressed, for editing",
        est(audio.sample_rate.unwrap_or(48_000) as u64 * 4),
        true,
    ));
    out
}

/// Which pictures an extractor job may pick: at most `width` across and sorted
/// towards `short_edge`. Unknown dimensions are allowed, because some sources
/// do not report them.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PictureLimit {
    pub width: u32,
    pub short_edge: u32,
}

impl PictureLimit {
    /// From the option the user chose. Playlists only carry the class, because
    /// their entries are not inspected one by one.
    pub fn from_option(f: &MediaFormatOption) -> Option<Self> {
        let class: u32 = f.id.strip_prefix("res-")?.parse().ok()?;
        Some(match (f.width, f.height) {
            (Some(w), Some(h)) => Self {
                width: w,
                short_edge: w.min(h),
            },
            _ => Self {
                width: (class as u64 * 16 / 9) as u32 + 1,
                short_edge: class,
            },
        })
    }
}

/// Extractor arguments for a picture job.
pub fn video_args(limit: Option<PictureLimit>, have_ffmpeg: bool) -> Vec<String> {
    let sort = video_sort(limit.map(|l| l.short_edge));
    let cap = limit
        .map(|l| format!("[width<=?{}]", l.width))
        .unwrap_or_default();
    let mut a = vec!["-S".to_string(), sort, "-f".to_string()];
    if have_ffmpeg {
        // The last two alternatives keep the job alive when the cap excludes
        // everything: a larger picture is better than no file.
        a.push(format!("bv*{cap}+ba/b{cap}/bv*+ba/b"));
        a.extend(["--merge-output-format".to_string(), "mp4".to_string()]);
    } else {
        a.push(format!("b[ext=mp4]{cap}/b{cap}/b"));
    }
    a
}

/// A file name people recognise: the title as written, minus the characters a
/// Windows file system refuses. Spaces and accents stay.
pub fn file_stem_from_title(title: &str) -> String {
    let words: String = title
        .chars()
        .map(|c| match c {
            '/' | '\\' | ':' | '|' => '-',
            '*' | '?' | '"' | '<' | '>' => ' ',
            c if c.is_control() => ' ',
            c => c,
        })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    // 80 letters, and at most 160 bytes: a title in Malayalam or made of emoji takes three or
    // four for each letter, and a name on disk ends at 255 with what the tools add to it.
    let short: String = words.chars().take(80).collect();
    let mut at = short.len().min(160);
    while !short.is_char_boundary(at) {
        at -= 1;
    }
    let s = short[..at]
        .replace(|c: char| crate::names::is_hidden(c) && c != '\u{200D}', "")
        .trim_matches(|c: char| c == '.' || c == ' ' || c == '-')
        .to_string();
    if s.is_empty() {
        "Media".into()
    } else if crate::names::is_reserved(&s) {
        format!("{s} file")
    } else {
        s
    }
}

/// `%20` and friends back to text. Invalid sequences are kept as written.
pub fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            let hex = |c: u8| (c as char).to_digit(16);
            if let (Some(h), Some(l)) = (hex(b[i + 1]), hex(b[i + 2])) {
                out.push((h * 16 + l) as u8);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8(out).unwrap_or_else(|_| s.to_string())
}

/// Reads `1280x720` out of a stream address. Several platforms put the real
/// size there; guessing it from the bitrate produced invented labels.
pub fn size_in_url(url: &str) -> Option<(u32, u32)> {
    url.split(['/', '?', '&', '=', '_', '-']).find_map(|part| {
        let (w, h) = part.split_once('x')?;
        let (w, h) = (w.parse::<u32>().ok()?, h.parse::<u32>().ok()?);
        ((100..=8000).contains(&w) && (100..=8000).contains(&h)).then_some((w, h))
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_ceiling_never_picks_something_larger_while_a_smaller_one_exists() {
        let f = |id: &str| MediaFormatOption {
            id: id.into(),
            ..Default::default()
        };
        let all = [
            f("best-mp4"),
            f("res-2160"),
            f("res-1440"),
            f("res-720"),
            f("audio-mp3"),
        ];
        assert_eq!(within_ceiling(&all, "res-1080").unwrap().id, "res-720");
        assert_eq!(within_ceiling(&all, "res-1440").unwrap().id, "res-1440");
        assert_eq!(
            within_ceiling(&all, "res-480").unwrap().id,
            "res-720",
            "smallest there is"
        );
        assert!(within_ceiling(&all, "audio-mp3").is_none());
        assert!(within_ceiling(&[f("best-mp4")], "res-1080").is_none());
    }

    #[test]
    fn cinemascope_is_classed_like_the_platform_labels_it() {
        assert_eq!(quality_class(1920, 804), Some(1080));
        assert_eq!(quality_class(1280, 536), Some(720));
        assert_eq!(quality_class(1920, 1080), Some(1080));
        assert_eq!(quality_class(1440, 1080), Some(1080));
        assert_eq!(quality_class(3840, 1608), Some(2160));
    }

    #[test]
    fn vertical_video_is_classed_by_width() {
        assert_eq!(quality_class(1080, 1920), Some(1080));
        assert_eq!(quality_class(1080, 2400), Some(1080));
        assert_eq!(quality_class(720, 1280), Some(720));
        assert_eq!(quality_class(0, 480), Some(480));
        assert_eq!(quality_class(48, 27), None);
    }

    #[test]
    fn null_filesize_falls_back_to_the_estimate() {
        let v = json!({"formats":[
            {"ext":"m4a","vcodec":"none","acodec":"mp4a.40.2","filesize":null,"filesize_approx":5_000_000,"asr":44100},
            {"ext":"mp4","vcodec":"avc1.640028","acodec":"none","width":1920,"height":1080,"fps":30,"filesize":null,"filesize_approx":100_000_000}
        ]});
        let (t, a) = quality_tiers(&v, true);
        assert_eq!(a.bytes, Some(5_000_000));
        assert!(a.estimated);
        assert_eq!(t.len(), 1);
        assert_eq!(t[0].bytes, Some(105_000_000));
        assert!(t[0].estimated);
    }

    #[test]
    fn h264_wins_at_equal_resolution_and_size_follows_it() {
        let v = json!({"formats":[
            {"ext":"m4a","vcodec":"none","acodec":"mp4a.40.2","filesize":4_000_000},
            {"ext":"webm","vcodec":"none","acodec":"opus","filesize":6_000_000},
            {"ext":"mp4","vcodec":"av01.0.08M.08","acodec":"none","width":1920,"height":1080,"fps":30,"filesize":60_000_000},
            {"ext":"webm","vcodec":"vp9","acodec":"none","width":1920,"height":1080,"fps":30,"filesize":80_000_000},
            {"ext":"mp4","vcodec":"avc1.640028","acodec":"none","width":1920,"height":1080,"fps":30,"filesize":120_000_000}
        ]});
        let (t, a) = quality_tiers(&v, true);
        assert_eq!(a.bytes, Some(4_000_000), "the AAC track goes into an MP4");
        assert_eq!(t[0].vcodec.as_deref(), Some("H.264"));
        assert_eq!(t[0].bytes, Some(124_000_000));
        assert!(!t[0].estimated);
    }

    #[test]
    fn above_1080p_reports_the_real_codec_fps_and_hdr() {
        let v = json!({"formats":[
            {"ext":"webm","vcodec":"vp9.2","acodec":"none","width":3840,"height":2160,"fps":60.0,"dynamic_range":"HDR10","filesize":900_000_000},
            {"ext":"mhtml","vcodec":"none","acodec":"none","width":48,"height":27},
            {"ext":"mp4","vcodec":"avc1.4d401f","acodec":"none","width":1280,"height":720,"fps":60,"filesize":90_000_000}
        ]});
        let (t, _) = quality_tiers(&v, true);
        assert_eq!(
            t.iter().map(|x| x.class).collect::<Vec<_>>(),
            vec![2160, 720]
        );
        assert_eq!(t[0].vcodec.as_deref(), Some("VP9"));
        assert!(t[0].hdr);
        assert_eq!(t[0].fps, Some(60));
        let opts = format_options(&t, &AudioFacts::default(), Some(100), true);
        assert_eq!(opts[0].quality, "Best (4K)");
        assert!(opts.iter().any(|o| o.id == "res-720" && o.fps == Some(60)));
        let mp3 = opts.iter().find(|o| o.id == "audio-mp3").unwrap();
        assert_eq!(mp3.filesize_bytes, Some(4_000_000));
    }

    #[test]
    fn no_invented_tiers_when_the_source_lists_none() {
        let (t, a) = quality_tiers(&json!({}), true);
        assert!(t.is_empty());
        let opts = format_options(&t, &a, None, true);
        let video: Vec<_> = opts.iter().filter(|o| !o.is_audio_only).collect();
        assert_eq!(video.len(), 1);
        assert_eq!(video[0].id, "best-mp4");
        assert!(opts.iter().all(|o| o.filesize_bytes.is_none()));
    }

    #[test]
    fn a_silent_video_offers_no_sound() {
        let offered = |acodec: Value| {
            let (t, a) = quality_tiers(&json!({"formats":[{"ext":"mp4","vcodec":"avc1.640028","acodec":acodec,"width":720,"height":1280}]}), true);
            format_options(&t, &a, Some(5), true).iter().any(|o| o.is_audio_only)
        };
        assert!(!offered(json!("none")));
        assert!(offered(json!("mp4a.40.2")) && offered(Value::Null), "nothing said is not silence");
    }

    #[test]
    fn sort_and_audio_arguments_match_what_the_interface_promises() {
        assert_eq!(video_sort(Some(804)), "res:804,vcodec:h264,fps,ext:mp4:m4a");
        assert!(video_sort(None).starts_with("res,vcodec:h264"));
        assert!(audio_args("mp3", true).contains(&"320K".to_string()));
        assert!(audio_args("m4a", true).contains(&"ba[ext=m4a]/ba/b".to_string()));
        assert!(!audio_args("mp3", false).contains(&"-x".to_string()));
    }

    #[test]
    fn without_ffmpeg_only_ready_made_files_are_offered() {
        let v = json!({"formats":[
            {"ext":"m4a","vcodec":"none","acodec":"mp4a.40.2","filesize":4_000_000},
            {"ext":"mp4","vcodec":"avc1.42001E","acodec":"mp4a.40.2","width":640,"height":360,"filesize":20_000_000},
            {"ext":"mp4","vcodec":"avc1.640028","acodec":"none","width":1920,"height":1080,"filesize":120_000_000}
        ]});
        let (t, a) = quality_tiers(&v, false);
        assert_eq!(t.iter().map(|x| x.class).collect::<Vec<_>>(), vec![360]);
        let opts = format_options(&t, &a, Some(60), false);
        assert_eq!(opts.iter().filter(|o| o.is_audio_only).count(), 1);
        assert!(opts.iter().all(|o| !o.quality.contains("MP3")));
        assert_eq!(quality_tiers(&v, true).0.len(), 2);
    }

    #[test]
    fn music_sources_do_not_get_a_video_option() {
        let v = json!({"formats":[
            {"ext":"mp3","vcodec":"none","acodec":"mp3","filesize":4_000_000},
            {"ext":"opus","vcodec":"none","acodec":"opus","filesize":3_000_000}
        ]});
        let (t, a) = quality_tiers(&v, true);
        assert!(a.audio_only_source);
        assert!(!a.is_aac);
        let opts = format_options(&t, &a, Some(60), true);
        assert!(opts.iter().all(|o| o.is_audio_only));
        assert_eq!(
            opts.iter().find(|o| o.id == "audio-m4a").unwrap().label,
            "Converted to AAC"
        );
    }

    #[test]
    fn picture_limit_uses_the_measured_size_or_the_class() {
        let scope = MediaFormatOption {
            id: "res-1080".into(),
            width: Some(1920),
            height: Some(804),
            ..Default::default()
        };
        assert_eq!(
            PictureLimit::from_option(&scope),
            Some(PictureLimit {
                width: 1920,
                short_edge: 804
            })
        );
        let class_only = MediaFormatOption {
            id: "res-1080".into(),
            ..Default::default()
        };
        assert_eq!(
            PictureLimit::from_option(&class_only),
            Some(PictureLimit {
                width: 1921,
                short_edge: 1080
            })
        );
        let best = MediaFormatOption {
            id: "best-mp4".into(),
            ..Default::default()
        };
        assert_eq!(PictureLimit::from_option(&best), None);
        let args = video_args(PictureLimit::from_option(&scope), true);
        assert!(args.contains(&"bv*[width<=?1920]+ba/b[width<=?1920]/bv*+ba/b".to_string()));
        assert!(video_args(None, true).contains(&"bv*+ba/b/bv*+ba/b".to_string()));
        assert!(!video_args(None, false).contains(&"--merge-output-format".to_string()));
    }

    #[test]
    fn file_names_stay_readable_and_legal() {
        assert_eq!(
            file_stem_from_title("Tramonto: a Ravenna / parte 1?"),
            "Tramonto- a Ravenna - parte 1"
        );
        assert_eq!(file_stem_from_title("  ..  "), "Media");
        assert_eq!(file_stem_from_title("CON"), "CON file");
        assert!(file_stem_from_title(&"\u{0D05}".repeat(200)).len() <= 160);
        assert!(file_stem_from_title(&"🙂".repeat(200)).len() <= 160);
        assert_eq!(file_stem_from_title("Perché no"), "Perché no");
        assert_eq!(file_stem_from_title(&"a".repeat(300)).chars().count(), 80);
    }

    #[test]
    fn extractor_errors_become_one_plain_sentence() {
        assert_eq!(
            short_extractor_error(
                "WARNING: x\nERROR: [youtube] dQw4w9WgXcQ: Video unavailable. This video is private"
            ),
            "Video unavailable. This video is private."
        );
        assert_eq!(
            short_extractor_error(
                "ERROR: [youtube] abc: Sign in to confirm you’re not a bot. Use --cookies-from-browser or --cookies for the authentication. See  https://github.com/x"
            ),
            "Sign in to confirm you’re not a bot."
        );
        assert_eq!(
            short_extractor_error(
                "ERROR: Unable to download webpage: HTTP Error 404: Not Found (caused by <HTTPError 404>)"
            ),
            "Unable to download webpage: HTTP Error 404: Not Found."
        );
        assert_eq!(short_extractor_error(""), "The source did not explain why.");
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_hung_tool_is_stopped_together_with_its_children() {
        let dir = tempfile::tempdir().unwrap();
        let mark = dir.path().join("child.pid");
        let mut cmd = crate::tokio_cmd_no_window("sh");
        cmd.arg("-c")
            .arg(format!("sleep 60 & echo $! > {}; wait", mark.display()));
        let started = std::time::Instant::now();
        let out = run_tool(cmd, Duration::from_millis(400)).await;
        assert!(matches!(out, Err(ToolError::TimedOut)));
        assert!(started.elapsed() < Duration::from_secs(5));
        let pid = std::fs::read_to_string(&mark).unwrap().trim().to_string();
        tokio::time::sleep(Duration::from_millis(150)).await;
        let state = std::fs::read_to_string(format!("/proc/{pid}/stat")).unwrap_or_default();
        assert!(
            state.is_empty() || state.contains(") Z "),
            "the grandchild is still running: {state}"
        );
    }

    #[test]
    fn percent_and_size_helpers() {
        assert_eq!(percent_decode("My%20File%C3%A8.mp4"), "My Fileè.mp4");
        assert_eq!(percent_decode("100%"), "100%");
        assert_eq!(percent_decode("a%zz%2"), "a%zz%2");
        assert_eq!(percent_decode("x%41"), "xA");
        assert_eq!(
            size_in_url("https://video.twimg.com/amplify_video/1/vid/avc1/1280x720/ab.mp4?tag=14"),
            Some((1280, 720))
        );
        assert_eq!(size_in_url("https://a.b/c.mp4"), None);
    }

    #[tokio::test]
    async fn gate_admits_in_order_and_never_exceeds_the_limit() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        let gate = JobGate::default();
        let peak = Arc::new(AtomicUsize::new(0));
        let order = Arc::new(Mutex::new(Vec::new()));
        let mut handles = Vec::new();
        for i in 0..6usize {
            let (g, p, o) = (gate.clone(), peak.clone(), order.clone());
            handles.push(tokio::spawn(async move {
                let _permit = g.acquire(|| 2).await;
                o.lock().unwrap_or_else(|p| p.into_inner()).push(i);
                p.fetch_max(g.running(), Ordering::SeqCst);
                tokio::time::sleep(Duration::from_millis(25)).await;
            }));
            // Make the arrival order deterministic.
            tokio::time::sleep(Duration::from_millis(3)).await;
        }
        for h in handles {
            h.await.unwrap();
        }
        assert_eq!(peak.load(Ordering::SeqCst), 2);
        assert_eq!(
            *order.lock().unwrap_or_else(|p| p.into_inner()),
            vec![0, 1, 2, 3, 4, 5]
        );
        assert_eq!(gate.running(), 0);
    }

    #[tokio::test]
    async fn a_cancelled_waiting_job_does_not_block_the_queue() {
        let gate = JobGate::default();
        let hub = CancelHub::default();
        let first = gate.acquire(|| 1).await;
        let mut sig = hub.register("b");
        let g = gate.clone();
        let waiting = tokio::spawn(async move {
            tokio::select! {
                _ = g.acquire(|| 1) => false,
                _ = sig.cancelled() => true,
            }
        });
        tokio::time::sleep(Duration::from_millis(20)).await;
        assert!(hub.cancel("b"));
        assert!(waiting.await.unwrap());
        drop(first);
        let third = tokio::time::timeout(Duration::from_secs(1), gate.acquire(|| 1)).await;
        assert!(third.is_ok());
        assert!(!hub.cancel("missing"));
    }
}
