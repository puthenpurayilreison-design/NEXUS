//! NEXUS LIVE, with FFmpeg: a channel filmed now or when a programme begins, as it comes and without encoding it again;
//! and a channel handed to the page in the one form every browser plays, when its own is not (raw MPEG-TS, HEVC, AC-3).
//!
//! FFmpeg never sees the address of a channel: it asks NEXUS itself, on this computer, so what guards the player (no
//! private networks, the password of the portal stays in the vault) guards this too.

use crate::converter::ConverterManager;
use crate::db::Database;
use crate::error::{NexusError, NexusResult};
use crate::ffmpeg::{self, Kind};
use crate::live::{LiveManager, LiveProxyPayload};
use crate::logging::StructuredLogger;
use crate::media::unique_destination;
use crate::media_jobs::{self as jobs, kill_process_tree, own_process_group};
use crate::settings::SettingsManager;
use chrono::{DateTime, Duration as Span, Local, Utc};
use rusqlite::params;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::sync::watch;

/// Where NEXUS answers on this computer. Said by the program when its door is open.
static HOME: OnceLock<u16> = OnceLock::new();
pub fn set_home(port: u16) {
    let _ = HOME.set(port);
}

/// Films that run at the same time. A subscription rarely allows more, and each one fills a disk.
const AT_ONCE: usize = 4;
/// The longest film without an end of its own: something left running overnight must not fill the disk.
const LONGEST_HOURS: i64 = 12;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum State {
    Planned,
    Recording,
    /// The pieces become one file.
    Joining,
    Done,
    Failed,
    Cancelled,
    /// NEXUS was closed when it should have begun.
    Missed,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Recording {
    pub id: String,
    pub channel_id: String,
    pub channel: String,
    /// The programme, when the guide knows it.
    pub title: Option<String>,
    pub state: State,
    pub starts_at: DateTime<Utc>,
    pub ends_at: Option<DateTime<Utc>>,
    pub path: Option<String>,
    pub bytes: u64,
    /// How long the film is, as FFmpeg measures it.
    pub secs: f64,
    pub note: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Ask {
    pub id: String,
    #[serde(default)]
    pub minutes: Option<i64>,
    #[serde(default)]
    pub starts_at: Option<DateTime<Utc>>,
    #[serde(default)]
    pub ends_at: Option<DateTime<Utc>>,
    #[serde(default)]
    pub title: Option<String>,
}

#[derive(Clone, Copy, PartialEq)]
enum Stop {
    No,
    /// Keep what there is.
    Enough,
    /// Throw it away.
    Forget,
}

#[derive(Clone)]
pub struct Recorder {
    db: Database,
    settings: Arc<SettingsManager>,
    logger: StructuredLogger,
    live: LiveManager,
    running: Arc<Mutex<HashMap<String, (watch::Sender<Stop>, Recording)>>>,
    watching: Arc<AtomicBool>,
}

impl Recorder {
    pub fn new(db: Database, settings: Arc<SettingsManager>, logger: StructuredLogger, live: LiveManager) -> NexusResult<Self> {
        db.with_conn(|c| {
            c.execute_batch("CREATE TABLE IF NOT EXISTS live_recordings (id TEXT PRIMARY KEY, starts_at TEXT NOT NULL, data_json TEXT NOT NULL)")?;
            Ok(())
        })?;
        Ok(Self { db, settings, logger, live, running: Arc::default(), watching: Arc::default() })
    }

    /// Once, when the program is up: what was being filmed when it was closed or the computer went off is put together
    /// from its pieces, and what is planned is waited for.
    pub fn wake(&self) {
        let left: Vec<Recording> = self.list().unwrap_or_default().into_iter().filter(|r| matches!(r.state, State::Recording | State::Joining)).collect();
        if !left.is_empty() && tokio::runtime::Handle::try_current().is_ok() {
            let me = self.clone();
            tokio::spawn(async move {
                for r in left {
                    let r = me.rescued(r).await;
                    let _ = me.keep(&r);
                }
            });
        }
        self.watch();
    }

    async fn rescued(&self, mut r: Recording) -> Recording {
        r.state = State::Failed;
        r.note = Some("NEXUS was closed while it was recording.".into());
        let Ok(dir) = self.settings.get().map(|s| s.effective_media_dir().join("TV")) else { return r };
        let work = dir.join(format!(".nexus-tv-{}", &r.id[..8]));
        let mut parts: Vec<PathBuf> = std::fs::read_dir(&work).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| p.extension().is_some_and(|e| e == "ts") && std::fs::metadata(p).is_ok_and(|m| m.len() > 20_000)).collect();
        parts.sort();
        if !parts.is_empty() {
            if let Ok(path) = Self::join(&parts, &work, &dir, &r.file_name()).await {
                r.state = State::Done;
                r.bytes = std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
                r.secs = ffmpeg::probe(&path).await.and_then(|p| p.duration).unwrap_or(r.secs);
                r.path = Some(path.to_string_lossy().into_owned());
                r.note = Some("NEXUS was closed while it was recording: this is what there was.".into());
            }
        }
        let _ = std::fs::remove_dir_all(&work);
        r
    }

    fn keep(&self, r: &Recording) -> NexusResult<()> {
        self.db.with_conn(|c| {
            c.execute("INSERT OR REPLACE INTO live_recordings (id, starts_at, data_json) VALUES (?1, ?2, ?3)", params![r.id, r.starts_at.to_rfc3339(), serde_json::to_string(r)?])?;
            Ok(())
        })
    }

    /// The newest first; what runs with its numbers of this moment.
    pub fn list(&self) -> NexusResult<Vec<Recording>> {
        let mut out: Vec<Recording> = self.db.with_conn(|c| {
            let mut st = c.prepare("SELECT data_json FROM live_recordings ORDER BY starts_at DESC LIMIT 200")?;
            let rows = st.query_map([], |r| r.get::<_, String>(0))?.flatten().filter_map(|t| serde_json::from_str(&t).ok()).collect();
            Ok(rows)
        })?;
        let now = self.running.lock().map_err(|_| NexusError::Internal("lock".into()))?;
        for r in &mut out {
            if let Some((_, live)) = now.get(&r.id) {
                *r = live.clone();
            }
        }
        Ok(out)
    }

    pub fn running(&self) -> Vec<Recording> {
        self.running.lock().map(|m| m.values().map(|x| x.1.clone()).collect()).unwrap_or_default()
    }
    pub fn is_busy(&self) -> bool {
        self.running.lock().is_ok_and(|m| !m.is_empty())
    }
    fn update(&self, id: &str, f: impl FnOnce(&mut Recording)) {
        if let Ok(mut m) = self.running.lock() {
            if let Some((_, r)) = m.get_mut(id) {
                f(r);
            }
        }
    }

    pub fn start(&self, ask: Ask) -> NexusResult<Recording> {
        let no = |m: &str| Err(NexusError::Validation(m.into()));
        if ConverterManager::find_binary("ffmpeg").is_none() {
            return no("Recording needs FFmpeg. Media Downloader can set it up for you.");
        }
        // Says why when the channel is gone or its kind cannot be opened.
        self.live.resolve_channel_url(&ask.id)?;
        let channel = self.live.channel_name(&ask.id)?;
        let now = Utc::now();
        let starts_at = ask.starts_at.unwrap_or(now).max(now);
        let ends_at = ask.ends_at.or_else(|| ask.minutes.filter(|m| *m > 0).map(|m| starts_at + Span::minutes(m.min(LONGEST_HOURS * 60))));
        if ends_at.is_some_and(|e| e <= starts_at + Span::seconds(5)) {
            return no("This programme is already over.");
        }
        if starts_at > now + Span::days(14) {
            return no("At most two weeks ahead.");
        }
        let title = ask.title.map(|t| t.trim().chars().take(140).collect::<String>()).filter(|t| !t.is_empty());
        let same = |r: &Recording| r.channel_id == ask.id && matches!(r.state, State::Planned | State::Recording | State::Joining);
        if let Some(r) = self.list()?.into_iter().find(|r| same(r) && (r.starts_at - starts_at).num_seconds().abs() < 60) {
            return Ok(r); // pressed twice
        }
        let r = Recording { id: uuid::Uuid::new_v4().to_string(), channel_id: ask.id, channel, title, state: State::Planned, starts_at, ends_at, path: None, bytes: 0, secs: 0.0, note: None };
        if starts_at <= now + Span::seconds(2) {
            return self.go(r);
        }
        self.keep(&r)?;
        self.watch();
        Ok(r)
    }

    /// Looks every few seconds for programmes that begin. Runs only while something is planned.
    pub fn watch(&self) {
        let planned = |me: &Self| me.list().unwrap_or_default().into_iter().filter(|r| r.state == State::Planned).collect::<Vec<_>>();
        if planned(self).is_empty() || tokio::runtime::Handle::try_current().is_err() || self.watching.swap(true, Ordering::SeqCst) {
            return;
        }
        let me = self.clone();
        tokio::spawn(async move {
            loop {
                let list = planned(&me);
                if list.is_empty() {
                    break;
                }
                let now = Utc::now();
                for mut r in list.into_iter().filter(|r| r.starts_at <= now) {
                    if r.ends_at.is_some_and(|e| e <= now + Span::seconds(20)) || (r.ends_at.is_none() && now - r.starts_at > Span::minutes(10)) {
                        r.state = State::Missed;
                        r.note = Some("NEXUS was closed when it should have begun.".into());
                        let _ = me.keep(&r);
                    } else if let Err(e) = me.go(r.clone()) {
                        r.state = State::Failed;
                        r.note = Some(e.said());
                        let _ = me.keep(&r);
                    }
                }
                tokio::time::sleep(Duration::from_secs(3)).await;
            }
            me.watching.store(false, Ordering::SeqCst);
        });
    }

    fn go(&self, mut r: Recording) -> NexusResult<Recording> {
        let dir = self.settings.get()?.effective_media_dir().join("TV");
        std::fs::create_dir_all(&dir)?;
        crate::disk::room_for(&dir, 500_000_000)?;
        r.state = State::Recording;
        let (tx, rx) = watch::channel(Stop::No);
        {
            let mut m = self.running.lock().map_err(|_| NexusError::Internal("lock".into()))?;
            if m.len() >= AT_ONCE {
                return Err(NexusError::Validation(format!("{AT_ONCE} channels are being recorded already. Stop one first.")));
            }
            m.insert(r.id.clone(), (tx, r.clone()));
        }
        self.keep(&r)?;
        let (me, id) = (self.clone(), r.id.clone());
        tokio::spawn(async move {
            let work = dir.join(format!(".nexus-tv-{}", &id[..8]));
            let made = me.film(&id, &dir, &work, rx).await;
            let _ = std::fs::remove_dir_all(&work);
            let last = me.running.lock().ok().and_then(|mut m| m.remove(&id)).map(|x| x.1);
            let Some(mut r) = last else { return };
            r.ends_at = Some(r.ends_at.unwrap_or_else(Utc::now).min(Utc::now()));
            match made {
                Ok(Some((path, note))) => {
                    r.state = State::Done;
                    r.bytes = std::fs::metadata(&path).map(|m| m.len()).unwrap_or(r.bytes);
                    r.path = Some(path.to_string_lossy().into_owned());
                    r.note = note;
                    let _ = me.db.push_notification("success", "NEXUS LIVE", "Recording saved", &r.said());
                }
                Ok(None) => r.state = State::Cancelled,
                Err(e) => {
                    r.state = State::Failed;
                    me.logger.error("live", &format!("Recording failed: {e}"));
                    let _ = me.db.push_notification("error", "NEXUS LIVE", "Recording failed", &format!("{}. {e}", r.said()));
                    r.note = Some(e);
                }
            }
            let _ = me.keep(&r);
        });
        Ok(r)
    }

    pub fn stop(&self, id: &str, keep: bool) -> NexusResult<()> {
        if let Some((tx, _)) = self.running.lock().map_err(|_| NexusError::Internal("lock".into()))?.get(id) {
            let _ = tx.send(if keep { Stop::Enough } else { Stop::Forget });
            return Ok(());
        }
        let Some(mut r) = self.list()?.into_iter().find(|r| r.id == id) else {
            return Err(NexusError::NotFound("This recording is no longer in the list.".into()));
        };
        if r.state == State::Planned {
            r.state = State::Cancelled;
            self.keep(&r)?;
        }
        Ok(())
    }

    /// Takes it off the list. The film itself stays where it is.
    pub fn forget(&self, id: &str) -> NexusResult<()> {
        if self.running.lock().is_ok_and(|m| m.contains_key(id)) {
            return Err(NexusError::Validation("Stop it first.".into()));
        }
        self.db.with_conn(|c| {
            c.execute("DELETE FROM live_recordings WHERE id = ?1", params![id])?;
            Ok(())
        })
    }

    pub fn stop_all(&self) {
        if let Ok(m) = self.running.lock() {
            for (tx, _) in m.values() {
                let _ = tx.send(Stop::Enough);
            }
        }
    }

    /// Piece after piece until the end: a stream that breaks off is taken up again, and at the end there is one film.
    async fn film(&self, id: &str, dir: &Path, work: &Path, mut stop: watch::Receiver<Stop>) -> Result<Option<(PathBuf, Option<String>)>, String> {
        std::fs::create_dir_all(work).map_err(|e| e.to_string())?;
        let r = self.running().into_iter().find(|r| r.id == id).ok_or("It is gone.")?;
        let latest = r.starts_at + Span::hours(LONGEST_HOURS);
        let end = r.ends_at.unwrap_or(latest).min(latest);
        let mut parts: Vec<PathBuf> = Vec::new();
        let mut broken = 0u32;
        let mut why = String::new();
        let mut note = None;
        let mut before = 0.0;
        while *stop.borrow() == Stop::No && Utc::now() < end {
            let part = work.join(format!("{:03}.ts", parts.len() + 1));
            let input = match self.input(&r.channel_id).await {
                Ok(i) => i,
                Err(e) => {
                    why = e.said();
                    Vec::new()
                }
            };
            let began = Instant::now();
            if !input.is_empty() {
                match self.one_part(id, &input, &part, before, end, &mut stop).await {
                    Ok(secs) => before += secs,
                    Err(e) => why = e,
                }
            }
            if std::fs::metadata(&part).is_ok_and(|m| m.len() > 20_000) {
                parts.push(part);
            }
            if crate::disk::room_for(dir, 300_000_000).is_err() {
                note = Some("Stopped because the disk was nearly full.".to_string());
                break;
            }
            if *stop.borrow() != Stop::No || Utc::now() >= end {
                break;
            }
            // A stream that held for a while earns a fresh start; one that breaks at once is asked less and less often.
            broken = if began.elapsed() > Duration::from_secs(60) { 1 } else { broken + 1 };
            // Nothing at all after three tries: it is not there today, and whoever pressed the button is still looking.
            if broken > 6 || (broken > 2 && parts.is_empty()) {
                note = Some("The channel stopped sending.".to_string());
                break;
            }
            tokio::select! {
                _ = tokio::time::sleep(Duration::from_secs(2u64.pow(broken).min(20))) => {}
                _ = stop.changed() => {}
            }
        }
        if *stop.borrow() == Stop::Forget {
            return Ok(None);
        }
        if parts.is_empty() {
            return Err(if why.is_empty() { "The channel sent nothing that can be recorded.".into() } else { why });
        }
        self.update(id, |r| r.state = State::Joining);
        let film = Self::join(&parts, work, dir, &r.file_name()).await?;
        if parts.len() > 1 && note.is_none() {
            note = Some(format!("The channel broke off {}. A moment is missing there.", if parts.len() == 2 { "once".into() } else { format!("{} times", parts.len() - 1) }));
        }
        Ok(Some((film, note)))
    }

    /// The words FFmpeg needs to open a channel through NEXUS itself.
    async fn input(&self, channel: &str) -> NexusResult<Vec<String>> {
        let port = HOME.get().ok_or_else(|| NexusError::Internal("NEXUS does not know its own address yet.".into()))?;
        let r = self.live.proxy_fetch_channel(channel).await?;
        let mut a: Vec<String> = ["-fflags", "+genpts+discardcorrupt", "-rw_timeout", "20000000"].map(String::from).to_vec();
        match r.payload {
            LiveProxyPayload::Manifest { .. } => {
                a.extend(["-f", "hls", "-allowed_extensions", "ALL"].map(String::from));
                // Since 7.1 FFmpeg looks at the endings of the pieces. Behind NEXUS they have none.
                if picky().await {
                    a.extend(["-allowed_segment_extensions", "ALL", "-extension_picky", "0"].map(String::from));
                }
            }
            LiveProxyPayload::Direct { resp, .. } => {
                if !resp.status().is_success() {
                    return Err(NexusError::Network(format!("The channel answered {}.", resp.status().as_u16())));
                }
            }
        }
        a.extend(["-i".into(), format!("http://127.0.0.1:{port}/api/live/hls?ch={channel}")]);
        Ok(a)
    }

    async fn one_part(&self, id: &str, input: &[String], part: &Path, before: f64, end: DateTime<Utc>, stop: &mut watch::Receiver<Stop>) -> Result<f64, String> {
        let bin = ConverterManager::find_binary("ffmpeg").ok_or("FFmpeg is gone.")?;
        let mut cmd = crate::tokio_cmd_no_window(bin);
        cmd.args(["-hide_banner", "-nostdin", "-loglevel", "error", "-y", "-progress", "pipe:1", "-nostats"])
            .args(input)
            .args(["-map", "0:V:0?", "-map", "0:a?", "-c", "copy", "-f", "mpegts"])
            .arg(part)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        own_process_group(&mut cmd);
        let mut child = cmd.spawn().map_err(|e| format!("FFmpeg could not be started: {e}"))?;
        let pid = child.id();
        let mut err = child.stderr.take().ok_or("no words")?;
        let words = tokio::spawn(async move {
            let mut b = Vec::new();
            let _ = tokio::io::AsyncReadExt::read_to_end(&mut tokio::io::AsyncReadExt::take(&mut err, 64 * 1024), &mut b).await;
            // Whatever follows is read and let go: a full pipe would stop the film.
            let _ = tokio::io::copy(&mut err, &mut tokio::io::sink()).await;
            String::from_utf8_lossy(&b).into_owned()
        });
        let mut lines = BufReader::new(child.stdout.take().ok_or("no numbers")?).lines();
        let mut secs = 0.0;
        let mut look = tokio::time::interval(Duration::from_millis(1000));
        let mut moved = Instant::now();
        loop {
            tokio::select! {
                l = lines.next_line() => match l {
                    Ok(Some(l)) => {
                        if let Some(us) = l.strip_prefix("out_time_us=").and_then(|v| v.trim().parse::<f64>().ok()) {
                            if us / 1e6 > secs {
                                (secs, moved) = (us / 1e6, Instant::now());
                            }
                        }
                    }
                    _ => break,
                },
                _ = stop.changed() => {}
                _ = look.tick() => {}
            }
            let size = std::fs::metadata(part).map(|m| m.len()).unwrap_or(0);
            let sum: u64 = part.parent().and_then(|d| std::fs::read_dir(d).ok()).into_iter().flatten().flatten().filter_map(|e| e.metadata().ok()).map(|m| m.len()).sum();
            self.update(id, |r| (r.secs, r.bytes) = (before + secs, sum.max(size)));
            // Half a minute without a single picture: the line is dead even if nobody said so.
            let dead = moved.elapsed() > Duration::from_secs(30);
            if *stop.borrow() != Stop::No || Utc::now() >= end || dead || part.parent().is_some_and(|d| crate::disk::room_for(d, 200_000_000).is_err()) {
                if let Some(p) = pid {
                    kill_process_tree(p).await;
                }
                let _ = child.kill().await;
                break;
            }
        }
        let _ = child.wait().await;
        let said = tokio::time::timeout(Duration::from_secs(2), words).await.ok().and_then(Result::ok).unwrap_or_default();
        if secs == 0.0 && !said.trim().is_empty() {
            return Err(ffmpeg::reason(&said));
        }
        Ok(secs)
    }

    async fn join(parts: &[PathBuf], work: &Path, dir: &Path, name: &str) -> Result<PathBuf, String> {
        let p = ffmpeg::probe(&parts[0]).await.unwrap_or_default();
        let picture = p.first(Kind::Video).map(|s| s.codec.clone()).unwrap_or_default();
        let sound = p.first(Kind::Audio).map(|s| s.codec.clone()).unwrap_or_default();
        // MP4 plays everywhere; what does not fit into it (MPEG-2 of older channels) goes into MKV.
        let ext = if picture.is_empty() && !sound.is_empty() { "m4a" } else if matches!(picture.as_str(), "h264" | "hevc" | "av1") { "mp4" } else { "mkv" };
        let list = work.join("list.txt");
        let quoted: String = parts.iter().map(|p| format!("file '{}'\n", p.to_string_lossy().replace('\\', "/").replace('\'', "'\\''"))).collect();
        std::fs::write(&list, quoted).map_err(|e| e.to_string())?;
        let made = work.join(format!("film.{ext}"));
        let mut cmd = crate::tokio_cmd_no_window(ConverterManager::find_binary("ffmpeg").ok_or("FFmpeg is gone.")?);
        cmd.args(["-hide_banner", "-nostdin", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i"]).arg(&list).args(["-map", "0", "-c", "copy"]);
        if !matches!(sound.as_str(), "" | "aac" | "mp3" | "ac3" | "eac3") {
            cmd.args(["-c:a", "aac", "-b:a", "192k"]);
        }
        if picture == "hevc" && ext == "mp4" {
            cmd.args(["-tag:v", "hvc1"]);
        }
        if ext != "mkv" {
            cmd.args(["-movflags", "+faststart"]);
        }
        cmd.arg(&made);
        let out = jobs::run_tool(cmd, Duration::from_secs(3600)).await.map_err(|_| "The pieces could not be put together.".to_string())?;
        let whole = std::fs::metadata(&made).map(|m| m.len()).unwrap_or(0) > 20_000;
        // Better the raw film than none.
        let (from, ext) = if out.status.success() && whole { (made, ext) } else { (parts[0].clone(), "ts") };
        let to = unique_destination(dir, &dir.join(format!("{name}.{ext}")));
        std::fs::rename(&from, &to).map_err(|e| format!("It could not be moved to the library: {e}"))?;
        Ok(to)
    }

    /// A channel as fragmented MP4 with H.264 and AAC, for the page. The picture is only encoded again when it has to be.
    pub async fn play(&self, channel: &str) -> NexusResult<tokio::process::Child> {
        let bin = ConverterManager::find_binary("ffmpeg").ok_or_else(|| NexusError::Validation("This channel needs FFmpeg to be shown. Media Downloader can set it up for you.".into()))?;
        let r = self.live.proxy_fetch_channel(channel).await?;
        let quick = ["-analyzeduration", "1500000", "-probesize", "1500000"].map(String::from);
        let mut cmd = crate::tokio_cmd_no_window(bin);
        cmd.args(["-hide_banner", "-nostdin", "-loglevel", "error"]).args(&quick).stdin(Stdio::null());
        let (plain, mut feed) = match r.payload {
            LiveProxyPayload::Manifest { .. } => {
                let input = self.input(channel).await?;
                let codec = async {
                    let mut cmd = crate::tokio_cmd_no_window(ConverterManager::find_binary("ffprobe")?);
                    cmd.args(["-v", "error"]).args(&quick).args(&input).args(["-select_streams", "V:0", "-show_entries", "stream=codec_name,pix_fmt", "-of", "csv=p=0"]);
                    let out = jobs::run_tool(cmd, Duration::from_secs(14)).await.ok()?;
                    Some(String::from_utf8_lossy(&out.stdout).trim().to_string())
                }
                .await
                .unwrap_or_default();
                cmd.args(&input);
                (codec.starts_with("h264,yuv420p") || codec.starts_with("h264,yuvj420p"), None)
            }
            // One line to the provider and no more: many subscriptions allow a single one. What has been read to find out
            // the kind of picture goes to FFmpeg too.
            LiveProxyPayload::Direct { mut resp, peeked } => {
                if !resp.status().is_success() {
                    return Err(NexusError::Network(format!("The channel answered {}.", resp.status().as_u16())));
                }
                let mut head = peeked;
                let until = Instant::now() + Duration::from_secs(5);
                while picture_in(&head).is_none() && head.len() < 2_000_000 && Instant::now() < until {
                    match tokio::time::timeout(Duration::from_secs(3), resp.chunk()).await {
                        Ok(Ok(Some(b))) => head.extend_from_slice(&b),
                        _ => break,
                    }
                }
                let kind = picture_in(&head);
                if kind.is_some() {
                    cmd.args(["-f", "mpegts"]);
                }
                cmd.args(["-fflags", "+genpts+discardcorrupt", "-i", "pipe:0"]).stdin(Stdio::piped());
                (kind == Some("h264"), Some((head, resp)))
            }
        };
        cmd.args(["-map", "0:V:0?", "-map", "0:a:0?"]);
        if plain {
            cmd.args(["-c:v", "copy"]);
        } else {
            let own: Vec<String> = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p"].map(String::from).to_vec();
            let how = ffmpeg::card_encoder().await.and_then(|card| ffmpeg::on_card(&own, card)).unwrap_or(own);
            // Older channels send half pictures (interlaced): put together, they no longer show combs.
            cmd.args(["-vf", "yadif=deint=interlaced,scale='min(1920,iw)':-2"]).args(how).args(["-g", "50"]);
        }
        cmd.args(["-c:a", "aac", "-b:a", "160k", "-ac", "2", "-f", "mp4", "-movflags", "frag_keyframe+empty_moov+default_base_moof", "-frag_duration", "800000", "-flush_packets", "1", "pipe:1"])
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true);
        let mut child = cmd.spawn().map_err(|e| NexusError::Internal(format!("FFmpeg could not be started: {e}")))?;
        if let (Some((head, mut resp)), Some(mut to)) = (feed.take(), child.stdin.take()) {
            tokio::spawn(async move {
                // Ends by itself: when the page goes away FFmpeg does too, and nobody takes the next piece.
                if to.write_all(&head).await.is_err() {
                    return;
                }
                while let Ok(Ok(Some(b))) = tokio::time::timeout(Duration::from_secs(30), resp.chunk()).await {
                    if to.write_all(&b).await.is_err() {
                        break;
                    }
                }
            });
        }
        Ok(child)
    }
}

/// Which kind of picture an MPEG transport stream carries, from its table of contents (PAT, then PMT).
fn picture_in(b: &[u8]) -> Option<&'static str> {
    const P: usize = 188;
    let start = (0..P.min(b.len())).find(|i| (0..4).all(|k| b.get(i + k * P) == Some(&0x47)))?;
    let mut table: Option<u16> = None;
    for p in b[start..].chunks_exact(P) {
        if p[0] != 0x47 {
            return None;
        }
        let pid = u16::from(p[1] & 0x1f) << 8 | u16::from(p[2]);
        // Only the beginning of a table is of use, and only one that is not torn.
        if p[1] & 0x40 == 0 || p[3] & 0x10 == 0 {
            continue;
        }
        let skip = if p[3] & 0x20 != 0 { 5 + usize::from(p[4]) } else { 4 };
        let Some(d) = p.get(skip..).and_then(|d| d.get(1 + usize::from(*d.first()?)..)) else { continue };
        if d.len() < 12 {
            continue;
        }
        let end = (3 + (usize::from(d[1] & 0x0f) << 8 | usize::from(d[2]))).min(d.len()).saturating_sub(4);
        if pid == 0 && d[0] == 0 {
            table = d.get(8..end).and_then(|l| l.chunks_exact(4).find(|c| c[0] != 0 || c[1] != 0)).map(|c| u16::from(c[2] & 0x1f) << 8 | u16::from(c[3]));
        } else if Some(pid) == table && d[0] == 2 {
            let mut at = 12 + (usize::from(d[10] & 0x0f) << 8 | usize::from(d[11]));
            while at + 5 <= end {
                match d[at] {
                    0x1b => return Some("h264"),
                    0x24 => return Some("hevc"),
                    0x01 | 0x02 => return Some("mpeg2"),
                    0x10 => return Some("mpeg4"),
                    _ => {}
                }
                at += 5 + (usize::from(d[at + 3] & 0x0f) << 8 | usize::from(d[at + 4]));
            }
            return Some("none");
        }
    }
    None
}

impl Recording {
    /// "Rai 1 Il commissario 2026-12-24 21.30"
    fn file_name(&self) -> String {
        let when = self.starts_at.with_timezone(&Local).format("%Y-%m-%d %H.%M").to_string();
        jobs::file_stem_from_title(&[Some(self.channel.as_str()), self.title.as_deref(), Some(when.as_str())].into_iter().flatten().collect::<Vec<_>>().join(" "))
    }

    fn said(&self) -> String {
        match &self.title {
            Some(t) => format!("{}: {t}", self.channel),
            None => self.channel.clone(),
        }
    }
}

/// Does this FFmpeg look at the endings of the pieces of a stream?
async fn picky() -> bool {
    static KNOWN: tokio::sync::OnceCell<bool> = tokio::sync::OnceCell::const_new();
    *KNOWN
        .get_or_init(|| async {
            let Some(bin) = ConverterManager::find_binary("ffmpeg") else { return false };
            let mut cmd = crate::tokio_cmd_no_window(bin);
            cmd.args(["-hide_banner", "-h", "demuxer=hls"]);
            jobs::run_tool(cmd, Duration::from_secs(10)).await.is_ok_and(|o| String::from_utf8_lossy(&o.stdout).contains("extension_picky"))
        })
        .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_table_of_contents_of_a_stream_is_read() {
        let Some(bin) = ConverterManager::find_binary("ffmpeg") else { return };
        let dir = tempfile::tempdir().unwrap();
        for (codec, sound, says) in [("libx264", "aac", "h264"), ("mpeg2video", "ac3", "mpeg2"), ("mpeg4", "mp2", "mpeg4")] {
            let f = dir.path().join(format!("{codec}.ts"));
            let ok = crate::std_cmd_no_window(&bin)
                .args(["-y", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc=s=160x120:d=0.5", "-f", "lavfi", "-i", "sine=d=0.5", "-c:v", codec, "-pix_fmt", "yuv420p", "-c:a", sound, "-f", "mpegts"])
                .arg(&f)
                .status()
                .unwrap();
            assert!(ok.success());
            let b = std::fs::read(&f).unwrap();
            assert_eq!(picture_in(&b), Some(says), "{codec}");
            // It may begin in the middle of a packet, and may be cut anywhere.
            assert_eq!(picture_in(&b[70..]).unwrap_or(says), says);
            for cut in [0, 1, 187, 188, 400, 900] {
                let _ = picture_in(&b[..cut.min(b.len())]);
            }
        }
        assert_eq!(picture_in(&[0x47; 4000]), None);
        assert_eq!(picture_in(b"<html>not a film</html>"), None);
    }

    #[test]
    fn a_recording_is_called_by_its_channel_its_programme_and_its_time() {
        let mut r = Recording { id: "x".into(), channel_id: "c".into(), channel: "Canale 5/HD".into(), title: Some("Il mare: parte 1?".into()), state: State::Done, starts_at: Utc::now(), ends_at: None, path: None, bytes: 0, secs: 0.0, note: None };
        let n = r.file_name();
        assert!(n.starts_with("Canale 5") && n.contains("Il mare") && !n.contains(['/', ':', '?', '*', '"', '<', '>', '|', '\\']), "{n}");
        r.title = None;
        assert_eq!(r.said(), "Canale 5/HD");
    }
}
