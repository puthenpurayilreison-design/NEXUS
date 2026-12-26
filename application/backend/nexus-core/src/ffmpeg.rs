//! r43 - one way to look into media files and to run FFmpeg.
//!
//! The converter and the compressor each had their own copy. Both read only the
//! progress lines: the messages of FFmpeg filled their pipe and the program
//! stopped in the middle of long or slightly damaged files, forever.

use crate::converter::ConverterManager;
use crate::error::{NexusError, NexusResult};
use crate::media_jobs::{kill_process_tree, own_process_group};
use std::collections::VecDeque;
use std::path::Path;
use std::process::Stdio;
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, BufReader};
use tokio::sync::watch;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Video,
    Audio,
    Subtitle,
    /// A picture stored inside a song.
    Cover,
    Other,
}

#[derive(Debug, Clone)]
pub struct Stream {
    pub index: u64,
    pub kind: Kind,
    pub codec: String,
    pub width: u32,
    pub height: u32,
    /// Bits of one audio sample, when more than 16.
    pub deep_audio: bool,
    /// Pictures in a second, 0 when the file does not say.
    pub fps: f64,
    /// A film taken with an upright phone lies on its side, with a note on how to turn it.
    pub sideways: bool,
}

impl Stream {
    /// Width and height as a player shows them.
    pub fn shown(&self) -> (u32, u32) {
        if self.sideways { (self.height, self.width) } else { (self.width, self.height) }
    }
}

#[derive(Debug, Clone, Default)]
pub struct Probe {
    pub duration: Option<f64>,
    pub streams: Vec<Stream>,
}

impl Probe {
    pub fn first(&self, kind: Kind) -> Option<&Stream> {
        self.streams.iter().find(|s| s.kind == kind)
    }
    pub fn all(&self, kind: Kind) -> impl Iterator<Item = &Stream> {
        self.streams.iter().filter(move |s| s.kind == kind)
    }
}

pub async fn probe(path: &Path) -> Option<Probe> {
    let bin = ConverterManager::find_binary("ffprobe")?;
    let mut cmd = crate::tokio_cmd_no_window(bin);
    cmd.args([
        "-v",
        "error",
        "-show_entries",
        "format=duration:stream=index,codec_type,codec_name,width,height,sample_fmt,bits_per_raw_sample,avg_frame_rate,r_frame_rate:stream_disposition=attached_pic:stream_side_data=rotation:stream_tags=rotate",
        "-of",
        "json",
    ])
    .arg(path)
    .stdin(Stdio::null());
    let out = tokio::time::timeout(Duration::from_secs(25), cmd.output())
        .await
        .ok()?
        .ok()?;
    let v: serde_json::Value = serde_json::from_slice(&out.stdout).ok()?;
    Some(read_probe(&v))
}

/// A film or a song whose copy stopped half way: it says how long it should be, and FFmpeg
/// ends without a word where the data ends. `made` is what came out of it.
pub async fn ends_early(should: Option<f64>, made: &Path) -> Option<String> {
    let should = should?;
    let is = probe(made).await?.duration?;
    stops_early(should, is)
}

fn stops_early(should: f64, is: f64) -> Option<String> {
    let clock = |s: f64| {
        let s = s.round() as u64;
        match s / 3600 {
            0 => format!("{}:{:02}", s / 60, s % 60),
            h => format!("{h}:{:02}:{:02}", s / 60 % 60, s % 60),
        }
    };
    (is < should * 0.9 && should - is > 1.0).then(|| {
        format!(
            "The original is cut short: it should last {} and stops at {}.",
            clock(should),
            clock(is)
        )
    })
}

/// "30000/1001" as a number.
fn share(t: &str) -> f64 {
    let (a, b) = t.split_once('/').unwrap_or((t, "1"));
    match (a.parse::<f64>(), b.parse::<f64>()) {
        (Ok(a), Ok(b)) if b > 0.0 => a / b,
        _ => 0.0,
    }
}

fn read_probe(v: &serde_json::Value) -> Probe {
    let text = |s: &serde_json::Value, k: &str| {
        s.get(k).and_then(|x| x.as_str()).unwrap_or("").to_string()
    };
    let streams = v
        .get("streams")
        .and_then(|s| s.as_array())
        .map(|list| {
            list.iter()
                .map(|s| {
                    let cover = s
                        .pointer("/disposition/attached_pic")
                        .and_then(|x| x.as_i64())
                        == Some(1);
                    let fmt = text(s, "sample_fmt");
                    let bits: u32 = text(s, "bits_per_raw_sample").parse().unwrap_or(0);
                    Stream {
                        index: s.get("index").and_then(|x| x.as_u64()).unwrap_or(0),
                        kind: match text(s, "codec_type").as_str() {
                            "video" if cover => Kind::Cover,
                            "video" => Kind::Video,
                            "audio" => Kind::Audio,
                            "subtitle" => Kind::Subtitle,
                            _ => Kind::Other,
                        },
                        codec: text(s, "codec_name"),
                        width: s.get("width").and_then(|x| x.as_u64()).unwrap_or(0) as u32,
                        height: s.get("height").and_then(|x| x.as_u64()).unwrap_or(0) as u32,
                        deep_audio: bits > 16 || (bits == 0 && fmt.starts_with("s32")),
                        fps: ["avg_frame_rate", "r_frame_rate"].iter().map(|k| share(&text(s, k))).find(|x| *x > 0.0 && *x <= 1000.0).unwrap_or(0.0),
                        sideways: s
                            .get("side_data_list")
                            .and_then(|l| l.as_array())
                            .into_iter()
                            .flatten()
                            .find_map(|d| d.get("rotation").and_then(|r| r.as_f64()))
                            .or_else(|| s.pointer("/tags/rotate").and_then(|r| r.as_str()).and_then(|r| r.parse().ok()))
                            .is_some_and(|r: f64| (r.abs() as i64 / 90) % 2 == 1),
                    }
                })
                .collect()
        })
        .unwrap_or_default();
    Probe {
        duration: v
            .pointer("/format/duration")
            .and_then(|d| d.as_str())
            .and_then(|d| d.parse::<f64>().ok())
            .filter(|d| *d > 0.0),
        streams,
    }
}

/// Runs FFmpeg to the end. `on_pct` gets the measured share of the duration, so
/// it is never called when the duration is unknown.
pub async fn run(
    args: &[String],
    duration: Option<f64>,
    cancel: &mut watch::Receiver<bool>,
    mut on_pct: impl FnMut(f64),
) -> NexusResult<()> {
    let bin = ConverterManager::find_binary("ffmpeg").ok_or_else(|| {
        NexusError::Conversion("FFmpeg is needed for this and is not installed.".into())
    })?;
    if *cancel.borrow() {
        return Err(NexusError::Cancelled);
    }
    let mut cmd = crate::tokio_cmd_no_window(bin);
    cmd.args([
        "-hide_banner",
        "-nostdin",
        "-y",
        "-progress",
        "pipe:1",
        "-nostats",
    ])
    .args(args)
    .stdin(Stdio::null())
    .stdout(Stdio::piped())
    .stderr(Stdio::piped())
    .kill_on_drop(true);
    own_process_group(&mut cmd);
    let mut child = cmd
        .spawn()
        .map_err(|e| NexusError::Conversion(format!("FFmpeg could not be started: {e}")))?;
    let pid = child.id();

    // Read all the time, keep the end: that is where the reason is.
    let mut err = child.stderr.take().expect("piped");
    let tail = tokio::spawn(async move {
        let mut keep: VecDeque<u8> = VecDeque::with_capacity(8192);
        let mut buf = [0u8; 4096];
        while let Ok(n) = err.read(&mut buf).await {
            if n == 0 {
                break;
            }
            keep.extend(&buf[..n]);
            while keep.len() > 8192 {
                keep.pop_front();
            }
        }
        let v: Vec<u8> = keep.into();
        String::from_utf8_lossy(&v).into_owned()
    });

    // The last word is the file that is written: its disk is looked at while it grows.
    let grows = args.last().map(Path::new).filter(|p| p.is_absolute() && !p.starts_with("/dev")).and_then(Path::parent);
    let guard = grows.map(crate::disk::Guard::new);
    let mut look = tokio::time::interval(Duration::from_millis(700));
    let mut lines = BufReader::new(child.stdout.take().expect("piped")).lines();
    let mut listening = true;
    loop {
        tokio::select! {
            _ = look.tick() => if let Some(g) = guard.as_ref().filter(|g| g.full()) {
                if let Some(p) = pid {
                    kill_process_tree(p).await;
                }
                let _ = child.kill().await;
                return g.instead(Err(NexusError::Cancelled));
            },
            changed = cancel.changed(), if listening => {
                if changed.is_err() {
                    listening = false;
                } else if *cancel.borrow() {
                    if let Some(p) = pid {
                        kill_process_tree(p).await;
                    }
                    let _ = child.kill().await;
                    return Err(NexusError::Cancelled);
                }
            }
            line = lines.next_line() => match line {
                Ok(Some(l)) => {
                    if let (Some(total), Some(us)) = (
                        duration,
                        l.strip_prefix("out_time_us=").and_then(|v| v.trim().parse::<f64>().ok()),
                    ) {
                        on_pct((us / 1_000_000.0 / total * 100.0).clamp(0.0, 99.9));
                    }
                }
                _ => break,
            }
        }
    }
    let status = child
        .wait()
        .await
        .map_err(|e| NexusError::Conversion(format!("FFmpeg stopped unexpectedly: {e}")))?;
    let said = tail.await.unwrap_or_default();
    if *cancel.borrow() {
        return Err(NexusError::Cancelled);
    }
    if status.success() {
        Ok(())
    } else {
        Err(NexusError::Conversion(reason(&said)))
    }
}

/// A graphics card that really encodes H.264 here. FFmpeg lists every encoder it
/// was built with, whether or not there is a card for it, so each is tried on a
/// few made-up pictures, once.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum CardEncoder {
    Nvidia,
    Intel,
    Amd,
}

impl CardEncoder {
    fn name(self) -> &'static str {
        match self {
            Self::Nvidia => "h264_nvenc",
            Self::Intel => "h264_qsv",
            Self::Amd => "h264_amf",
        }
    }

    /// The same quality step as `-crf` of the processor's encoder.
    fn settings(self, crf: &str) -> Vec<String> {
        let list: Vec<&str> = match self {
            Self::Nvidia => vec![
                "-c:v",
                "h264_nvenc",
                "-preset",
                "p5",
                "-tune",
                "hq",
                "-rc",
                "vbr",
                "-cq",
                crf,
                "-b:v",
                "0",
                "-spatial-aq",
                "1",
                // A picture that was asked to be whole can be jumped to.
                "-forced-idr",
                "1",
                "-pix_fmt",
                "yuv420p",
            ],
            Self::Intel => vec![
                "-c:v",
                "h264_qsv",
                "-preset",
                "medium",
                "-global_quality",
                crf,
                "-forced_idr",
                "1",
                "-pix_fmt",
                "nv12",
            ],
            Self::Amd => vec![
                "-c:v", "h264_amf", "-quality", "quality", "-rc", "cqp", "-qp_i", crf, "-qp_p",
                crf, "-pix_fmt", "yuv420p",
            ],
        };
        list.into_iter().map(String::from).collect()
    }
}

pub async fn card_encoder() -> Option<CardEncoder> {
    static FOUND: tokio::sync::OnceCell<Option<CardEncoder>> = tokio::sync::OnceCell::const_new();
    *FOUND
        .get_or_init(|| async {
            let bin = ConverterManager::find_binary("ffmpeg")?;
            for card in [CardEncoder::Nvidia, CardEncoder::Intel, CardEncoder::Amd] {
                let mut args: Vec<String> = [
                    "-hide_banner",
                    "-nostdin",
                    "-loglevel",
                    "error",
                    "-f",
                    "lavfi",
                    "-i",
                    "testsrc2=s=640x360:r=30:d=0.4",
                ]
                .map(String::from)
                .to_vec();
                args.extend(card.settings("23"));
                args.extend(["-f", "null", "-"].map(String::from));
                let mut cmd = crate::tokio_cmd_no_window(&bin);
                cmd.args(&args)
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .kill_on_drop(true);
                let tried =
                    tokio::time::timeout(std::time::Duration::from_secs(12), cmd.status()).await;
                if matches!(tried, Ok(Ok(s)) if s.success()) {
                    return Some(card);
                }
            }
            None
        })
        .await
}

/// The same work with the card as the encoder. `None` when there is nothing to
/// encode as H.264.
pub fn on_card(args: &[String], card: CardEncoder) -> Option<Vec<String>> {
    let from = args
        .windows(2)
        .position(|w| w[0] == "-c:v" && w[1] == "libx264")?;
    let crf = args[from..].windows(2).find(|w| w[0] == "-crf")?[1].clone();
    // `-c:v libx264 -preset x -crf y -pix_fmt z`
    let to = from
        + 2
        + args[from + 2..]
            .chunks(2)
            .take_while(|c| matches!(c[0].as_str(), "-preset" | "-crf" | "-pix_fmt"))
            .count()
            * 2;
    let mut out = args[..from].to_vec();
    out.extend(card.settings(&crf));
    out.extend_from_slice(&args[to..]);
    debug_assert!(out.iter().any(|a| a == card.name()));
    Some(out)
}

/// The last useful line, in words where the usual cases are concerned.
pub fn reason(stderr: &str) -> String {
    let low = stderr.to_lowercase();
    for (mark, text) in [
        ("no space left", "The disk is full."),
        ("not enough space", "The disk is full."),
        (
            "permission denied",
            "The folder or the file cannot be written or read.",
        ),
        (
            "invalid data found",
            "This file is damaged, or it is not what its name says.",
        ),
        (
            "moov atom not found",
            "This video is incomplete: its recording or download was interrupted.",
        ),
        (
            "does not contain any stream",
            "The file has nothing that fits the chosen format.",
        ),
        (
            "matches no streams",
            "The file has nothing that fits the chosen format.",
        ),
        (
            "unknown encoder",
            "This copy of FFmpeg cannot write the chosen format.",
        ),
        (
            "cannot allocate memory",
            "There is not enough memory for this file.",
        ),
    ] {
        if low.contains(mark) {
            return text.into();
        }
    }
    let line = stderr
        .lines()
        .rev()
        .map(str::trim)
        .find(|l| {
            !l.is_empty()
                && !l.starts_with("Conversion failed")
                && !l.starts_with("video:")
                && !l.starts_with("[out#")
        })
        .unwrap_or("FFmpeg did not say why.");
    let line: String = line.chars().take(220).collect();
    format!("FFmpeg stopped: {line}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test(flavor = "multi_thread")]
    async fn a_film_stops_when_the_disk_gets_full() {
        if ConverterManager::find_binary("ffmpeg").is_none() {
            return;
        }
        let tmp = tempfile::tempdir().unwrap();
        let out = tmp.path().join("long.mkv");
        crate::disk::tests::pretend(tmp.path(), 900 << 20);
        let args: Vec<String> = ["-f", "lavfi", "-i", "testsrc2=s=1280x720:d=3600:r=25", "-c:v", "libx264", out.to_str().unwrap()].map(String::from).into();
        let (_stop, mut cancel) = watch::channel(false);
        let place = tmp.path().to_path_buf();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(900)).await;
            crate::disk::tests::pretend(&place, 20 << 20);
        });
        let began = std::time::Instant::now();
        let said = run(&args, Some(3600.0), &mut cancel, |_| {}).await.unwrap_err();
        assert!(matches!(&said, NexusError::Io(m) if m.starts_with("The disk is almost full: 20.0 MB are left")), "{said:?}");
        assert!(began.elapsed() > Duration::from_millis(800) && began.elapsed() < Duration::from_secs(8), "{:?}", began.elapsed());
    }

    #[test]
    fn a_film_cut_short_is_told_and_a_whole_one_is_not() {
        assert_eq!(
            stops_early(3725.0, 61.4).unwrap(),
            "The original is cut short: it should last 1:02:05 and stops at 1:01."
        );
        assert!(stops_early(120.0, 119.2).is_none()); // the last frames differ a little
        assert!(stops_early(1.2, 0.6).is_none()); // too short to tell
        assert!(stops_early(60.0, 75.0).is_none());
    }

    #[test]
    fn the_card_takes_over_only_the_encoder() {
        let words = |t: &str| t.split(' ').map(String::from).collect::<Vec<_>>();
        let cpu = words(
            "-i a.mkv -map 0:V:0 -c:v libx264 -preset fast -crf 19 -pix_fmt yuv420p -vf scale=2 -c:a copy out.mp4",
        );
        let nv = on_card(&cpu, CardEncoder::Nvidia).unwrap().join(" ");
        assert!(
            nv.starts_with("-i a.mkv -map 0:V:0 -c:v h264_nvenc ")
                && nv.contains("-cq 19 ")
                && nv.ends_with(" -vf scale=2 -c:a copy out.mp4"),
            "{nv}"
        );
        assert!(!nv.contains("-crf") && !nv.contains("libx264"));
        assert_eq!(
            on_card(
                &words("-i a.webm -c:v libvpx-vp9 -crf 33 out.webm"),
                CardEncoder::Intel
            ),
            None
        );
        assert_eq!(
            on_card(&words("-i a.mkv -c:v copy out.mp4"), CardEncoder::Intel),
            None
        );
    }

    #[test]
    fn a_cover_is_not_a_film() {
        let v = serde_json::json!({"streams":[
            {"index":0,"codec_type":"audio","codec_name":"mp3","sample_fmt":"fltp","disposition":{"attached_pic":0}},
            {"index":1,"codec_type":"video","codec_name":"mjpeg","width":600,"height":600,"disposition":{"attached_pic":1}}],
            "format":{"duration":"181.5"}});
        let p = read_probe(&v);
        assert!(p.first(Kind::Video).is_none());
        assert_eq!(p.first(Kind::Cover).unwrap().index, 1);
        assert_eq!(p.duration, Some(181.5));
        assert!(!p.first(Kind::Audio).unwrap().deep_audio);
    }

    #[test]
    fn reasons_are_readable() {
        assert_eq!(
            reason(
                "x\n[mov @ 1] moov atom not found\nfile.mp4: Invalid data found when processing input\n"
            ),
            "This file is damaged, or it is not what its name says."
        );
        assert_eq!(
            reason("[libx264] width not divisible by 2 (321x241)\nConversion failed!\n"),
            "FFmpeg stopped: [libx264] width not divisible by 2 (321x241)"
        );
        assert_eq!(reason(""), "FFmpeg stopped: FFmpeg did not say why.");
    }

    #[tokio::test]
    async fn chatty_runs_do_not_hang_and_cancel_is_quick() {
        if ConverterManager::find_binary("ffmpeg").is_none() {
            return;
        }
        let dir = tempfile::tempdir().unwrap();
        let out = dir.path().join("a.mp4").to_string_lossy().into_owned();
        // Debug output is far larger than a pipe: the old loop stopped here.
        let args: Vec<String> = [
            "-loglevel",
            "debug",
            "-f",
            "lavfi",
            "-i",
            "testsrc2=s=320x240:d=4:r=30",
            "-c:v",
            "libx264",
            "-preset",
            "ultrafast",
            &out,
        ]
        .iter()
        .map(|s| s.to_string())
        .collect();
        let (_keep, mut rx) = watch::channel(false);
        let mut seen = 0;
        tokio::time::timeout(
            Duration::from_secs(60),
            run(&args, Some(4.0), &mut rx, |_| seen += 1),
        )
        .await
        .expect("must not hang")
        .unwrap();
        assert!(seen > 0);

        let long: Vec<String> = [
            "-re",
            "-f",
            "lavfi",
            "-i",
            "testsrc2=s=64x64:d=600",
            "-f",
            "null",
            "-",
        ]
        .iter()
        .map(|s| s.to_string())
        .collect();
        let (tx, mut rx) = watch::channel(false);
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(400)).await;
            let _ = tx.send(true);
            tokio::time::sleep(Duration::from_secs(5)).await;
        });
        let t = std::time::Instant::now();
        let r = run(&long, Some(600.0), &mut rx, |_| {}).await;
        assert!(matches!(r, Err(NexusError::Cancelled)));
        assert!(t.elapsed() < Duration::from_secs(4));
    }
}
