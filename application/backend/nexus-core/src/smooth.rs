//! A video that has been downloaded is looked at before anybody is told that it is ready.
//!
//! TikTok, Instagram and the others often publish their best version as HEVC, VP9 or AV1, or with pictures that do not
//! come at a steady pace. Many players stumble over these. Such a file is written again as H.264, the one that plays
//! everywhere, with a picture at every beat, not much larger than it came, and with a sound without holes. What is fine already is not touched, HDR
//! is left alone (it would lose its colours), and so is what is too long to be worth the wait.

use crate::converter::ConverterManager;
use crate::error::{NexusError, NexusResult};
use crate::ffmpeg::{self, Kind};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;
use tokio::sync::watch;

/// Ten minutes of 1080p at 60 pictures a second. A longer film of a large size keeps the format it came in.
const MOST: f64 = 1080.0 * 1920.0 * 60.0 * 600.0;
/// Reading the time of every picture means reading the whole file: up to here it is quick.
const LONGEST: f64 = 20.0 * 60.0;

/// What a player would stumble over.
#[derive(Debug, Clone, PartialEq)]
pub struct Trouble {
    /// "HEVC": not the format that plays everywhere.
    pub format: Option<String>,
    /// The steady pace that the pictures should have had.
    pub pace: Option<(u32, u32)>,
    /// The pace it has anyway. Written on every picture: many sites give times that are a little off.
    beat: Option<(u32, u32)>,
    pub seconds: f64,
    odd: bool,
    sound: bool,
    /// Not faster than this, in bits a second: the same picture, and not a file fifteen times as large.
    most: u64,
}

/// The usual paces; what is measured is one of these, a little off.
const PACES: [(u32, u32); 9] = [(24000, 1001), (24, 1), (25, 1), (30000, 1001), (30, 1), (48, 1), (50, 1), (60000, 1001), (60, 1)];

/// The usual pace that this one is. `None`: it is none of them, and its times stay as they are.
fn usual(fps: f64) -> Option<(u32, u32)> {
    PACES.iter().copied().map(|p| (p, (p.0 as f64 / p.1 as f64 - fps).abs())).filter(|(_, d)| *d / fps.max(1.0) < 0.004).min_by(|a, b| a.1.total_cmp(&b.1)).map(|(p, _)| p)
}

/// `Some(pace)` when the pictures come unevenly: more than three in a hundred are early or late by a third of a beat.
fn uneven(mut at: Vec<f64>) -> Option<(u32, u32)> {
    at.retain(|t| t.is_finite());
    // They are stored in the order in which they are decoded, not in which they are shown.
    at.sort_by(f64::total_cmp);
    let gaps: Vec<f64> = at.windows(2).map(|w| w[1] - w[0]).collect();
    if gaps.len() < 24 {
        return None;
    }
    let mut sorted = gaps.clone();
    sorted.sort_by(f64::total_cmp);
    let beat = sorted[sorted.len() / 2];
    if beat <= 0.0 {
        return None;
    }
    let off = gaps.iter().filter(|g| (**g - beat).abs() > beat * 0.34).count();
    if off < 3 || off * 100 <= gaps.len() * 3 {
        return None;
    }
    let fps = 1.0 / beat;
    let near = PACES.iter().copied().min_by(|a, b| {
        let far = |p: &(u32, u32)| (p.0 as f64 / p.1 as f64 - fps).abs();
        far(a).total_cmp(&far(b))
    })?;
    let is = near.0 as f64 / near.1 as f64;
    Some(if (is - fps).abs() / fps < 0.03 { near } else if fps > 60.0 { (60, 1) } else { ((fps * 1000.0).round().max(1000.0) as u32, 1000) })
}

async fn ask(path: &Path, what: &[&str]) -> Option<String> {
    let mut cmd = crate::tokio_cmd_no_window(ConverterManager::find_binary("ffprobe")?);
    cmd.args(["-v", "error", "-select_streams", "v:0", "-show_entries"]).args(what).arg(path).stdin(Stdio::null()).kill_on_drop(true);
    let out = tokio::time::timeout(Duration::from_secs(40), cmd.output()).await.ok()?.ok()?;
    Some(String::from_utf8_lossy(&out.stdout).into_owned())
}

/// `None`: it plays everywhere as it is, or it is better left alone.
pub async fn look(path: &Path) -> Option<Trouble> {
    let p = ffmpeg::probe(path).await?;
    let v = p.first(Kind::Video)?;
    let seconds = p.duration.filter(|s| *s <= LONGEST)?;
    let load = v.width as f64 * v.height as f64 * if v.fps > 0.0 { v.fps } else { 30.0 } * seconds;
    if v.width == 0 || load > MOST {
        return None;
    }
    let says = ask(path, &["stream=pix_fmt,color_transfer", "-of", "default=nw=1"]).await?;
    let of = |k: &str| says.lines().find_map(|l| l.strip_prefix(k)).unwrap_or("").trim().to_string();
    if matches!(of("color_transfer=").as_str(), "smpte2084" | "arib-std-b67") {
        return None;
    }
    let plain = v.codec == "h264" && matches!(of("pix_fmt=").as_str(), "yuv420p" | "yuvj420p");
    let times = ask(path, &["packet=pts_time", "-of", "csv=p=0"]).await.unwrap_or_default();
    let pace = uneven(times.lines().filter_map(|l| l.trim().trim_end_matches(',').parse().ok()).collect());
    if plain && pace.is_none() {
        return None;
    }
    let came = std::fs::metadata(path).map(|m| m.len()).unwrap_or(0) as f64 * 8.0 / seconds.max(0.5);
    Some(Trouble {
        format: (!plain).then(|| crate::media_jobs::codec_name(&v.codec).map(String::from).unwrap_or_else(|| v.codec.to_uppercase())),
        pace,
        beat: usual(v.fps),
        seconds,
        odd: v.width % 2 == 1 || v.height % 2 == 1,
        sound: p.first(Kind::Audio).is_some(),
        most: room(came, v.width as f64 * v.height as f64, v.fps),
    })
}

/// H.264 needs about twice the room of HEVC for the same picture. Never so little that a large picture becomes blocks,
/// never more than a screen shows.
fn room(came: f64, dots: f64, fps: f64) -> u64 {
    let least = dots * fps.clamp(24.0, 60.0) * 0.035;
    (came * 2.2).clamp(least.max(600_000.0), 24_000_000.0) as u64
}

fn arguments(from: &Path, to: &Path, t: &Trouble) -> Vec<String> {
    let mut a: Vec<String> = vec!["-i".into(), from.to_string_lossy().into_owned()];
    a.extend(["-map", "0:v:0", "-map", "0:a:0?", "-map_metadata", "0", "-c:v", "libx264", "-preset", "fast", "-crf", "19", "-pix_fmt", "yuv420p"].map(String::from));
    a.extend(["-maxrate".into(), t.most.to_string(), "-bufsize".into(), (t.most * 2).to_string()]);
    if t.odd {
        a.extend(["-vf".into(), "scale=trunc(iw/2)*2:trunc(ih/2)*2".into()]);
    }
    if let Some((n, d)) = t.pace.or(t.beat) {
        a.extend(["-fps_mode".into(), "cfr".into(), "-r".into(), format!("{n}/{d}")]);
    }
    // A whole picture at least every two seconds: jumping about in it is quick.
    a.extend(["-force_key_frames".into(), "expr:gte(t,n_forced*2)".into()]);
    // Written again without holes: a player that comes to one goes on with the pictures, and stays without sound.
    if t.sound {
        a.extend(["-af", "aresample=async=1:first_pts=0", "-c:a", "aac", "-b:a", "192k", "-ar", "48000"].map(String::from));
    }
    a.extend(["-movflags".into(), "+faststart".into(), to.to_string_lossy().into_owned()]);
    a
}

/// Writes it again so that it plays smoothly and puts it in the place of the first one. The one that came stays until
/// the new one is complete; if anything goes wrong, it simply remains.
pub async fn make(path: &Path, t: &Trouble, cancel: &mut watch::Receiver<bool>, mut on_pct: impl FnMut(f64)) -> NexusResult<PathBuf> {
    let made = path.with_extension("nexus-smooth.mp4");
    let gone = |e: NexusError| {
        let _ = std::fs::remove_file(&made);
        e
    };
    let args = arguments(path, &made, t);
    let mut done = Err(NexusError::Conversion(String::new()));
    if let Some(card) = ffmpeg::card_encoder().await.and_then(|c| ffmpeg::on_card(&args, c)) {
        done = ffmpeg::run(&card, Some(t.seconds), cancel, &mut on_pct).await;
        // Not every card keeps to the limit: then the processor does it.
        let is = std::fs::metadata(&made).map(|m| m.len()).unwrap_or(0) as f64 * 8.0 / t.seconds.max(0.5);
        if done.is_ok() && is > (t.most + 192_000) as f64 * 1.35 {
            done = Err(NexusError::Conversion(String::new()));
        }
    }
    // The processor does what the graphics card does not want to do.
    if done.is_err() && !*cancel.borrow() {
        done = ffmpeg::run(&args, Some(t.seconds), cancel, &mut on_pct).await;
    }
    done.map_err(&gone)?;
    let is = ffmpeg::probe(&made).await.filter(|p| p.first(Kind::Video).is_some_and(|v| v.codec == "h264") && (p.first(Kind::Audio).is_some() || !t.sound));
    if !is.and_then(|p| p.duration).is_some_and(|d| (d - t.seconds).abs() < 1.0_f64.max(t.seconds * 0.02)) {
        return Err(gone(NexusError::Conversion("The smooth copy did not come out whole.".into())));
    }
    let place = path.with_extension("mp4");
    let place = if place == path || !place.exists() { place } else { crate::media::unique_destination(place.parent().unwrap_or(Path::new(".")), &place) };
    // Over the old one in a single step. On Windows somebody may have it open already: then the new one gets a name of its own.
    if std::fs::rename(&made, &place).is_err() {
        let other = crate::media::unique_destination(path.parent().unwrap_or(Path::new(".")), &path.with_extension("mp4"));
        std::fs::rename(&made, &other).map_err(|e| gone(e.into()))?;
        return Ok(other);
    }
    if place != path {
        let _ = std::fs::remove_file(path);
    }
    Ok(place)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_steady_film_is_left_alone_and_a_stumbling_one_gets_its_pace() {
        let steady = |fps: f64, n: usize| (0..n).map(|i| i as f64 / fps).collect::<Vec<_>>();
        for fps in [23.976, 25.0, 29.97, 60.0] {
            assert_eq!(uneven(steady(fps, 300)), None);
        }
        // Times written in whole thousandths, and the decoding order of a film with B-pictures.
        let mut rough: Vec<f64> = steady(30.0, 300).iter().map(|t| (t * 1000.0).round() / 1000.0).collect();
        rough.chunks_mut(3).for_each(|c| c.reverse());
        assert_eq!(uneven(rough), None);
        // One stop in a whole film is a cut, not a fault.
        assert_eq!(uneven(steady(30.0, 300).into_iter().map(|t| if t > 5.0 { t + 0.4 } else { t }).collect()), None);
        let holes: Vec<f64> = steady(30.0, 300).into_iter().enumerate().filter(|(i, _)| i % 11 != 4 && i % 11 != 5).map(|(_, t)| t).collect();
        assert_eq!(uneven(holes), Some((30, 1)));
        let late: Vec<f64> = steady(60.0, 300).into_iter().enumerate().map(|(i, t)| if i % 5 == 0 { t + 0.007 } else { t }).collect();
        assert_eq!(uneven(late), Some((60, 1)));
        assert_eq!(uneven(vec![0.0, 1.0, 5.0]), None);
    }

    #[tokio::test]
    async fn what_a_player_stumbles_over_is_made_smooth() {
        let Some(bin) = ConverterManager::find_binary("ffmpeg").filter(|_| ConverterManager::find_binary("ffprobe").is_some()) else { return };
        let dir = tempfile::tempdir().unwrap();
        let film = |name: &str, size: &str, args: &str| {
            let to = dir.path().join(name);
            let src = format!("testsrc2=s={size}:r=30:d=3");
            let ok = crate::std_cmd_no_window(&bin).args(["-y", "-loglevel", "error", "-f", "lavfi", "-i", &src, "-f", "lavfi", "-i", "sine=d=3"]).args(args.split(' ')).arg(&to).status().unwrap();
            ok.success().then_some(to)
        };
        let (_tx, mut rx) = watch::channel(false);
        let good = film("good.mp4", "270x480", "-c:v libx264 -pix_fmt yuv420p -c:a aac").unwrap();
        assert_eq!(look(&good).await, None);
        for (name, args, format, pace) in [
            ("hevc.mp4", "-c:v libx265 -pix_fmt yuv420p -c:a aac", Some("HEVC"), None),
            ("vp9.webm", "-c:v libvpx-vp9 -deadline realtime -cpu-used 8 -c:a libopus", Some("VP9"), None),
            ("deep.mp4", "-c:v libx264 -pix_fmt yuv444p -c:a aac", Some("H.264"), None),
            ("holes.mp4", "-vf select='gte(mod(n,11),2)' -fps_mode vfr -c:v libx264 -pix_fmt yuv420p -c:a aac", None, Some((30, 1))),
        ] {
            // A small FFmpeg may not have every encoder.
            let Some(is) = film(name, "270x480", args) else { continue };
            let t = look(&is).await.unwrap_or_else(|| panic!("{name} was found good"));
            assert_eq!((t.format.as_deref(), t.pace), (format, pace), "{name}");
            let mut last = 0.0;
            let new = make(&is, &t, &mut rx, |p| last = p).await.unwrap();
            assert_eq!(new, is.with_extension("mp4"), "{name}");
            assert!(last > 0.0);
            assert_eq!(look(&new).await, None, "{name} is smooth now");
            let p = ffmpeg::probe(&new).await.unwrap();
            assert_eq!((p.first(Kind::Video).unwrap().width, p.first(Kind::Video).unwrap().height), (270, 480));
            assert!(p.first(Kind::Audio).is_some() && (p.duration.unwrap() - 3.0).abs() < 0.2);
        }
        // A light file with much going on in it does not become a giant.
        if let Some(is) = film("noise.mp4", "720x1280", "-vf noise=alls=40:allf=t -c:v libx265 -b:v 1500k -pix_fmt yuv420p -c:a aac") {
            let was = std::fs::metadata(&is).unwrap().len();
            let t = look(&is).await.unwrap();
            let new = make(&is, &t, &mut rx, |_| {}).await.unwrap();
            let size = std::fs::metadata(&new).unwrap().len();
            assert!(size < was * 3, "{was} became {size}");
        }
        // Nothing is left over, and what was stopped half way leaves the first file as it was.
        let is = film("stop.mp4", "270x480", "-c:v libx264 -pix_fmt yuv444p -c:a aac").unwrap();
        let (tx, mut rx) = watch::channel(false);
        tx.send(true).unwrap();
        let t = look(&is).await.unwrap();
        assert!(make(&is, &t, &mut rx, |_| {}).await.is_err());
        assert!(is.exists());
        assert!(!std::fs::read_dir(dir.path()).unwrap().any(|e| e.unwrap().file_name().to_string_lossy().contains("nexus-smooth")));
    }
}
