//! A film, a sound or a picture before it is converted: how it looks (a strip of small pictures, its wave, one single
//! moment) and what is changed on the way: only a piece of it, its size, its turn, its speed, several joined into one.

use crate::converter::ConverterManager;
use crate::error::{NexusError, NexusResult};
use crate::ffmpeg::{self, Kind, Probe, Stream};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::process::Stdio;
use std::time::Duration;
use tokio::io::AsyncReadExt;

/// What is done to a file on its way. Nothing set, nothing done.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Edit {
    /// Seconds from the beginning.
    pub from: Option<f64>,
    pub to: Option<f64>,
    /// At most this many pixels: the shorter side of a film ("1080p", also upright), the longer side of a picture.
    pub size: Option<u32>,
    /// Pictures in a second.
    pub fps: Option<f64>,
    /// Quarter turns to the right.
    pub turn: u8,
    pub mirror: bool,
    pub mute: bool,
    /// The same loudness as other films and songs (EBU R128).
    pub even: bool,
    /// 2 is twice as fast.
    pub speed: Option<f64>,
    /// These follow the first file, in this order, each whole or only a piece of it.
    pub join: Vec<Piece>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Piece {
    pub path: String,
    pub from: Option<f64>,
    pub to: Option<f64>,
}

impl Piece {
    /// The file as FFmpeg opens it: only the piece that is asked for is read.
    fn input(&self) -> Vec<String> {
        let mut a = Vec::new();
        if let Some(f) = self.from {
            a.extend(["-ss".into(), format!("{f:.3}")]);
        }
        if let Some(t) = self.to {
            a.extend(["-t".into(), format!("{:.3}", t - self.from.unwrap_or(0.0))]);
        }
        a.extend(["-i".into(), self.path.clone()]);
        a
    }

    /// How long it is, when the file says how long the whole is.
    pub fn length(&self, whole: Option<f64>) -> Option<f64> {
        let end = match (self.to, whole) {
            (Some(t), Some(w)) => t.min(w),
            (Some(t), None) => t,
            (None, w) => w?,
        };
        Some((end - self.from.unwrap_or(0.0)).max(0.0))
    }

    fn checked(&mut self) -> NexusResult<()> {
        self.from = self.from.filter(|x| *x != 0.0);
        if [self.from, self.to].iter().flatten().any(|x| !x.is_finite() || *x < 0.0) {
            return Err(NexusError::Validation("The times are not numbers.".into()));
        }
        if self.to.is_some_and(|t| t - self.from.unwrap_or(0.0) < 0.1) {
            return Err(NexusError::Validation("The end has to come after the beginning.".into()));
        }
        Ok(())
    }
}

/// The longest film that becomes a GIF: every picture of it is stored nearly whole.
pub const GIF_MOST: f64 = 60.0;

pub fn clock(s: f64) -> String {
    let t = (s * 10.0).round() / 10.0;
    let (h, m, s) = ((t / 3600.0) as u64, (t / 60.0) as u64 % 60, t % 60.0);
    let s = if (s - s.floor()).abs() < 0.05 { format!("{:02}", s as u64) } else { format!("{s:04.1}") };
    if h > 0 { format!("{h}:{m:02}:{s}") } else { format!("{m}:{s}") }
}

impl Edit {
    pub fn is_empty(&self) -> bool {
        *self == Self::default()
    }

    /// Puts in order what a page or a program sent, and says what makes no sense.
    pub fn checked(mut self) -> NexusResult<Self> {
        let no = |m: &str| Err(NexusError::Validation(m.into()));
        let mut first = self.piece("");
        first.checked()?;
        (self.from, self.to) = (first.from, first.to);
        for p in &mut self.join {
            p.checked()?;
        }
        self.speed = self.speed.filter(|x| (*x - 1.0).abs() > 1e-6);
        self.turn %= 4;
        if self.speed.is_some_and(|s| !(0.25..=4.0).contains(&s)) {
            return no("The speed goes from a quarter to four times.");
        }
        if self.fps.is_some_and(|f| !(1.0..=240.0).contains(&f)) {
            return no("Between 1 and 240 pictures a second.");
        }
        if self.size.is_some_and(|s| !(16..=16_384).contains(&s)) {
            return no("The size goes from 16 to 16,384 pixels.");
        }
        if self.join.len() > 200 {
            return no("At most 200 files become one.");
        }
        Ok(self)
    }

    /// The first file with its beginning and its end.
    pub fn piece(&self, path: &str) -> Piece {
        Piece { path: path.into(), from: self.from, to: self.to }
    }

    /// How long the result is, when the original says how long it is.
    pub fn length(&self, whole: Option<f64>) -> Option<f64> {
        Some(self.piece("").length(whole)? / self.speed.unwrap_or(1.0))
    }

    pub fn cuts(&self) -> bool {
        self.from.is_some() || self.to.is_some()
    }
    pub fn touches_picture(&self) -> bool {
        self.size.is_some() || self.fps.is_some() || self.turn > 0 || self.mirror || self.speed.is_some()
    }
    pub fn touches_sound(&self) -> bool {
        self.even || self.speed.is_some()
    }

    pub fn input(&self, path: &str) -> Vec<String> {
        self.piece(path).input()
    }

    pub fn film_filters(&self, s: Option<&Stream>) -> Vec<String> {
        let mut f: Vec<String> = Vec::new();
        match self.turn {
            1 => f.push("transpose=clock".into()),
            2 => f.push("hflip,vflip".into()),
            3 => f.push("transpose=cclock".into()),
            _ => {}
        }
        if self.mirror {
            f.push("hflip".into());
        }
        if let Some(n) = self.size {
            f.push(format!("scale='if(gt(iw,ih),-2,min({n},iw))':'if(gt(iw,ih),min({n},ih),-2)':flags=lanczos"));
        }
        if let Some(x) = self.speed {
            f.push(format!("setpts=PTS/{x}"));
        }
        // Twice as fast would be twice as many pictures a second.
        if let Some(n) = self.fps.or(self.speed.filter(|x| *x > 1.0).and(s.map(|s| s.fps).filter(|x| *x > 0.0))) {
            f.push(format!("fps={n:.3}"));
        }
        f
    }

    pub fn sound_filters(&self) -> Vec<String> {
        let mut f = Vec::new();
        let mut left = self.speed.unwrap_or(1.0);
        while !(0.5..=2.0).contains(&left) {
            let step = if left > 2.0 { 2.0 } else { 0.5 };
            f.push(format!("atempo={step}"));
            left /= step;
        }
        if (left - 1.0).abs() > 1e-6 {
            f.push(format!("atempo={left:.4}"));
        }
        if self.even {
            f.push("loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000".into());
        }
        f
    }

    /// In words, for the list of finished work.
    pub fn said(&self) -> String {
        let mut l = Vec::new();
        match (self.from, self.to) {
            _ if !self.join.is_empty() => {}
            (None, None) => {}
            (f, Some(t)) => l.push(format!("{} to {}", clock(f.unwrap_or(0.0)), clock(t))),
            (Some(f), None) => l.push(format!("from {}", clock(f))),
        }
        if !self.join.is_empty() {
            l.push(format!("{} files joined", self.join.len() + 1));
        }
        if let Some(n) = self.size {
            l.push(format!("{n} pixels"));
        }
        if let Some(n) = self.fps {
            l.push(format!("{n} pictures a second"));
        }
        if let Some(x) = self.speed {
            l.push(format!("{x} times as fast"));
        }
        if self.turn > 0 {
            l.push("turned".into());
        }
        if self.mirror {
            l.push("mirrored".into());
        }
        if self.mute {
            l.push("without sound".into());
        }
        if self.even {
            l.push("even loudness".into());
        }
        l.join(", ")
    }
}

/// Several films or sounds one after the other. Films get the shape that fills most of the time, at its largest, with
/// black where theirs does not fill it; one without sound is silent for as long as it lasts.
pub fn joined(pieces: &[Piece], probes: &[Probe], film: bool, e: &Edit) -> NexusResult<(Vec<String>, Vec<String>)> {
    let no = |i: usize, m: &str| NexusError::Conversion(format!("{}: {m}", crate::given_name(Path::new(&pieces[i].path))));
    let mut input: Vec<String> = pieces.iter().flat_map(Piece::input).collect();
    let mut parts = Vec::new();
    let mut order = String::new();
    let (mut w, mut h, mut fps) = (0, 0, 0.0f64);
    if film {
        let mut shapes: Vec<(i64, f64, (u32, u32))> = Vec::new();
        for (i, p) in probes.iter().enumerate() {
            let s = p.first(Kind::Video).ok_or_else(|| no(i, "there is no picture in this file."))?;
            let (a, b) = s.shown();
            let (shape, secs) = ((f64::from(a) / f64::from(b.max(1)) * 50.0).round() as i64, pieces[i].length(p.duration).unwrap_or(1.0));
            match shapes.iter_mut().find(|x| x.0 == shape) {
                Some(x) => (x.1, x.2) = (x.1 + secs, if a > x.2.0 { (a, b) } else { x.2 }),
                None => shapes.push((shape, secs, (a, b))),
            }
            fps = fps.max(s.fps);
        }
        if let Some(x) = shapes.iter().max_by(|x, y| x.1.total_cmp(&y.1)) {
            (w, h) = x.2;
        }
        if let Some(n) = e.size.filter(|n| *n < w.min(h)) {
            let k = f64::from(n) / f64::from(w.min(h));
            (w, h) = ((f64::from(w) * k) as u32, (f64::from(h) * k) as u32);
        }
        (w, h) = (w.max(2) / 2 * 2, h.max(2) / 2 * 2);
        fps = e.fps.unwrap_or(if fps > 0.0 { fps.min(60.0) } else { 30.0 });
    }
    let silent = e.mute || probes.iter().all(|p| p.first(Kind::Audio).is_none());
    if !film && silent {
        return Err(NexusError::Conversion("There is no sound in these files.".into()));
    }
    for (i, p) in probes.iter().enumerate() {
        if film {
            parts.push(format!(
                "[{i}:V:0]scale={w}:{h}:force_original_aspect_ratio=decrease:flags=lanczos,pad={w}:{h}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps={fps:.3},format=yuv420p[v{i}]"
            ));
            order.push_str(&format!("[v{i}]"));
        }
        if !silent {
            if p.first(Kind::Audio).is_some() {
                parts.push(format!("[{i}:a:0]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[a{i}]"));
            } else if film {
                let long = pieces[i].length(p.duration).ok_or_else(|| no(i, "it does not say how long it is."))?;
                parts.push(format!("anullsrc=r=48000:cl=stereo,atrim=0:{long:.3}[a{i}]"));
            } else {
                return Err(no(i, "there is no sound in this file."));
            }
            order.push_str(&format!("[a{i}]"));
        }
    }
    parts.push(format!(
        "{order}concat=n={}:v={}:a={}{}{}",
        probes.len(),
        u8::from(film),
        u8::from(!silent),
        if film { "[v]" } else { "" },
        if silent { "" } else { "[a0x]" }
    ));
    // What is done to the whole comes after the joining.
    let rest = Edit { size: None, fps: None, ..e.clone() };
    let after = |from: &str, list: Vec<String>, to: &str| (!list.is_empty()).then(|| format!("[{from}]{}[{to}]", list.join(",")));
    let mut maps = Vec::new();
    if film {
        let f = after("v", rest.film_filters(None), "vx");
        maps.extend(["-map".to_string(), if f.is_some() { "[vx]" } else { "[v]" }.into()]);
        parts.extend(f);
    }
    if !silent {
        let f = after("a0x", rest.sound_filters(), "ax");
        maps.extend(["-map".to_string(), if f.is_some() { "[ax]" } else { "[a0x]" }.into()]);
        parts.extend(f);
    }
    input.extend(["-filter_complex".into(), parts.join(";")]);
    Ok((input, maps))
}

/// Where each joined file begins, as chapters with its name.
pub fn chapters(pieces: &[Piece], probes: &[Probe], speed: f64) -> Option<String> {
    let mut at = 0.0;
    let mut t = String::from(";FFMETADATA1\n");
    for (p, probe) in pieces.iter().zip(probes) {
        let end = at + p.length(probe.duration)? / speed;
        let name = crate::given_name(Path::new(&p.path));
        let name = Path::new(&name).file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or(name.clone());
        let safe: String = name.chars().filter(|c| !c.is_control()).flat_map(|c| if "=;#\\".contains(c) { vec!['\\', c] } else { vec![c] }).collect();
        t.push_str(&format!("[CHAPTER]\nTIMEBASE=1/1000\nSTART={}\nEND={}\ntitle={safe}\n", (at * 1000.0) as u64, (end * 1000.0) as u64));
        at = end;
    }
    Some(t)
}

/* ---- looking ------------------------------------------------------------------------------------------------- */

#[derive(Debug, Serialize)]
pub struct Look {
    /// film, sound, or other for what is neither.
    pub kind: &'static str,
    pub length: Option<f64>,
    pub width: u32,
    pub height: u32,
    pub fps: f64,
    pub sound: bool,
    /// Small pictures from the beginning to the end, as addresses.
    pub strip: Vec<String>,
    /// How loud it is along the way, 0 to 1.
    pub wave: Vec<f32>,
}

/// At most a few at once: the strip of a film is a dozen small jobs.
static HANDS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(3);

async fn picture_at(path: &Path, at: f64, height: u32, exact: bool) -> Option<String> {
    let bin = ConverterManager::find_binary("ffmpeg")?;
    let _hand = HANDS.acquire().await.ok()?;
    let mut cmd = crate::tokio_cmd_no_window(bin);
    cmd.args(["-hide_banner", "-nostdin", "-loglevel", "error", "-ss", &format!("{at:.3}")]);
    if !exact {
        cmd.arg("-noaccurate_seek");
    }
    cmd.arg("-i")
        .arg(path)
        .args(["-an", "-sn", "-frames:v", "1", "-vf", &format!("scale=-2:'min({height},ih)'"), "-q:v", "4", "-f", "image2pipe", "-c:v", "mjpeg", "-"])
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    let out = tokio::time::timeout(Duration::from_secs(20), cmd.output()).await.ok()?.ok()?;
    (out.stdout.len() > 100).then(|| format!("data:image/jpeg;base64,{}", STANDARD.encode(&out.stdout)))
}

/// One moment of a film. Past the end it is the last picture.
pub async fn still(path: &Path, at: f64, height: u32) -> NexusResult<String> {
    let height = height.clamp(48, 1080);
    if let Some(p) = picture_at(path, at, height, true).await {
        return Ok(p);
    }
    let end = ffmpeg::probe(path).await.and_then(|p| p.duration).unwrap_or(at).min(at);
    for back in [0.05, 0.3, 1.5] {
        if let Some(p) = picture_at(path, (end - back).max(0.0), height, true).await {
            return Ok(p);
        }
    }
    Err(NexusError::Conversion("There is no picture at this moment.".into()))
}

/// How loud it is, piece by piece. The sound is read as a stream and never kept.
async fn wave(path: &Path, length: f64, pieces: usize) -> Option<Vec<f32>> {
    const RATE: usize = 4000;
    let bin = ConverterManager::find_binary("ffmpeg")?;
    let _hand = HANDS.acquire().await.ok()?;
    let mut cmd = crate::tokio_cmd_no_window(bin);
    cmd.args(["-hide_banner", "-nostdin", "-loglevel", "error", "-i"])
        .arg(path)
        .args(["-vn", "-sn", "-map", "0:a:0", "-ac", "1", "-ar", &RATE.to_string(), "-f", "s16le", "-"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    let mut child = cmd.spawn().ok()?;
    let mut out = child.stdout.take()?;
    let each = ((length * RATE as f64 / pieces as f64).ceil() as usize).max(1);
    let mut sums = vec![(0f64, 0usize); pieces];
    let (mut n, mut odd): (usize, Option<u8>) = (0, None);
    let mut buf = vec![0u8; 32 * 1024];
    let read = async {
        while let Ok(k) = out.read(&mut buf).await {
            if k == 0 {
                break;
            }
            let mut bytes = odd.take().into_iter().chain(buf[..k].iter().copied());
            while let Some(a) = bytes.next() {
                let Some(b) = bytes.next() else {
                    odd = Some(a);
                    break;
                };
                let v = f64::from(i16::from_le_bytes([a, b])) / 32768.0;
                let s = &mut sums[(n / each).min(pieces - 1)];
                *s = (s.0 + v * v, s.1 + 1);
                n += 1;
            }
        }
    };
    tokio::time::timeout(Duration::from_secs(40), read).await.ok()?;
    let list: Vec<f64> = sums.iter().map(|(s, k)| (s / (*k).max(1) as f64).sqrt()).collect();
    let top = list.iter().copied().fold(0.0, f64::max);
    (top > 1e-4).then(|| list.iter().map(|v| ((v / top).powf(0.7)) as f32).collect())
}

pub async fn look(path: &Path, pieces: usize) -> NexusResult<Look> {
    if !path.is_file() {
        return Err(NexusError::NotFound("This file is not there any more.".into()));
    }
    let p = ffmpeg::probe(path).await.unwrap_or_default();
    let (film, sound) = (p.first(Kind::Video).cloned(), p.first(Kind::Audio).is_some());
    let mut l = Look { kind: "other", length: p.duration, width: 0, height: 0, fps: 0.0, sound, strip: vec![], wave: vec![] };
    let long = p.duration.unwrap_or(0.0);
    if let Some(s) = film {
        (l.kind, l.fps) = ("film", s.fps);
        (l.width, l.height) = s.shown();
        let n = pieces.clamp(4, 24);
        let shots = (0..n).map(|i| picture_at(path, long * (i as f64 + 0.5) / n as f64, 96, false));
        l.strip = futures_util::future::join_all(shots).await.into_iter().flatten().collect();
    } else if sound {
        l.kind = "sound";
        l.wave = if long > 0.0 { wave(path, long, 180).await.unwrap_or_default() } else { vec![] };
    }
    Ok(l)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_makes_no_sense_is_said_and_nothing_set_is_nothing() {
        let e = |j: serde_json::Value| serde_json::from_value::<Edit>(j).unwrap().checked();
        assert!(e(serde_json::json!({"from": 0, "speed": 1, "turn": 4})).unwrap().is_empty());
        for bad in [
            serde_json::json!({"from": 10, "to": 10}),
            serde_json::json!({"to": -1}),
            serde_json::json!({"speed": 9}),
            serde_json::json!({"fps": 0.1}),
            serde_json::json!({"size": 3}),
            serde_json::json!({"join": [{"path": "b.mp4", "from": 4, "to": 2}]}),
        ] {
            assert!(e(bad.clone()).is_err(), "{bad}");
        }
        assert!(serde_json::from_value::<Edit>(serde_json::json!({"form": 3})).is_err(), "a word written wrong is not passed over");
    }

    #[test]
    fn the_length_and_the_words() {
        let e = Edit { from: Some(10.0), to: Some(30.0), speed: Some(2.0), mute: true, size: Some(720), ..Edit::default() };
        assert_eq!(e.length(Some(100.0)), Some(10.0));
        assert_eq!(e.length(Some(20.0)), Some(5.0));
        assert_eq!(e.said(), "0:10 to 0:30, 720 pixels, 2 times as fast, without sound");
        assert_eq!((clock(3725.4), clock(5.0), clock(0.25)), ("1:02:05.4".into(), "0:05".into(), "0:00.3".into()));
        assert_eq!(Edit { speed: Some(4.0), ..Edit::default() }.sound_filters(), ["atempo=2", "atempo=2.0000"]);
        assert_eq!(Edit { speed: Some(0.25), ..Edit::default() }.sound_filters(), ["atempo=0.5", "atempo=0.5000"]);
    }
}
