//! Compressor › "At most": a film, a picture or a PDF made to fit under a given weight, as good as it can still be.
//! The result is measured: one that does not fit is never handed over as if it did.

use crate::compressor::CompressorManager;
use crate::converter::ConverterManager;
use crate::downloader::human_bytes;
use crate::error::{NexusError, NexusResult};
use crate::ffmpeg::{self, Kind, Probe};
use crate::pictures;
use image::DynamicImage;
use image::imageops::FilterType;
use std::path::Path;
use tokio::sync::watch;

/// Below this nothing recognisable is left of a film or a page.
pub const LEAST: u64 = 20_000;

/// "fit:20000000", as it is kept in the list of work.
pub fn limit_of(preset: &str) -> Option<u64> {
    preset.trim().strip_prefix("fit:")?.parse::<u64>().ok().map(|n| n.clamp(LEAST, 1 << 40))
}

fn too_much(what: &str, least: u64, limit: u64) -> NexusError {
    NexusError::Conversion(format!("{what} does not fit into {}: the smallest that can still be used is {}.", human_bytes(limit), human_bytes(least)))
}

/* ---- films ---------------------------------------------------------------------------------------------------- */

#[derive(Debug, PartialEq)]
struct Plan {
    /// Kilobits a second for the picture and for the sound.
    film: u32,
    sound: u32,
    /// The shorter side, and the pictures in a second.
    side: u32,
    fps: f64,
}

/// How to spend the weight: enough bits for each dot of the picture, so it gets smaller before it gets muddy.
fn plan(limit: u64, secs: f64, (w, h): (u32, u32), fps: f64, sound: bool, webm: bool) -> Option<Plan> {
    // What the container itself weighs: a little for each picture and each piece of sound.
    let all = (limit as f64 * 8.0 * 0.97 / secs / 1000.0 - 2.0).max(0.0);
    let sound = if !sound { 0 } else { [160, 128, 96, 64, 48, 32].into_iter().find(|a| f64::from(*a) <= all * 0.16).unwrap_or(24) };
    let film = all - f64::from(sound);
    if film < 30.0 {
        return None;
    }
    let fps = if fps > 0.0 { fps.min(60.0) } else { 30.0 };
    // Bits a dot needs, measured on films of all kinds with x264; VP9 does with a third less.
    let need = if webm { 0.034 } else { 0.05 };
    let short = w.min(h).max(1);
    let ratio = f64::from(w.max(h).max(1)) / f64::from(short);
    let fits = |side: u32, fps: f64| film * 1000.0 >= f64::from(side) * f64::from(side) * ratio * fps * need;
    for side in [short, 2160, 1440, 1080, 900, 720, 540, 480, 360, 288, 240, 180, 144] {
        if side > short {
            continue;
        }
        // Sixty pictures a second cost twice as much: they go before the sharpness does.
        for f in [fps, fps.min(30.0)] {
            if fits(side, f) {
                return Some(Plan { film: film as u32, sound, side, fps: f });
            }
        }
    }
    Some(Plan { film: film as u32, sound, side: short.min(144), fps: fps.min(24.0) })
}

pub async fn film(src: &Path, dst: &Path, limit: u64, cancel: &mut watch::Receiver<bool>, report: &mut (dyn FnMut(f64) + Send)) -> NexusResult<Option<String>> {
    let to = dst.extension().and_then(|e| e.to_str()).unwrap_or("mp4").to_lowercase();
    let p: Probe = ffmpeg::probe(src).await.unwrap_or_default();
    let v = p.first(Kind::Video).ok_or_else(|| NexusError::Conversion("There is no picture in this file.".into()))?;
    let secs = p.duration.ok_or_else(|| NexusError::Conversion("This film does not say how long it is, so its weight cannot be planned. Convert it to MP4 first.".into()))?;
    let least = ((secs * 62.0 * 1000.0 / 8.0) as u64).max(LEAST);
    let no = || too_much(&format!("A film of {}", crate::clip::clock(secs)), least, limit);
    let spend = |weight: u64| plan(weight, secs, v.shown(), v.fps, p.first(Kind::Audio).is_some(), to == "webm");
    let mut aim = limit as f64;
    let mut plan = spend(limit).ok_or_else(no)?;
    let mut looked = false;
    let log = tempfile::Builder::new().prefix("nexus_").tempdir()?;
    let log = log.path().join("two");
    let mut said = None;
    // Two rounds: the first looks where the film is difficult, the second spends the weight there. A result that is
    // still too heavy is made once more with as much less, and smaller where that would be too little for its size.
    for _ in 0..5 {
        let filters = format!(
            "scale='if(gt(iw,ih),-2,min({s},iw))':'if(gt(iw,ih),min({s},ih),-2)':flags=lanczos,scale=trunc(iw/2)*2:trunc(ih/2)*2,fps={:.3}",
            plan.fps,
            s = plan.side
        );
        let args = |pass: u8| -> Vec<String> {
            let mut a: Vec<String> = ["-i".into(), src.to_string_lossy().into_owned()].to_vec();
            let mut add = |l: &[&str]| a.extend(l.iter().map(|s| s.to_string()));
            add(&["-map", "0:V:0", "-vf", &filters, "-pix_fmt", "yuv420p"]);
            let (rate, most, room) = (format!("{}k", plan.film), format!("{}k", plan.film * 2), format!("{}k", plan.film * 4));
            if to == "webm" {
                add(&["-c:v", "libvpx-vp9", "-b:v", &rate, "-row-mt", "1", "-cpu-used", if pass == 1 { "5" } else { "3" }]);
            } else {
                add(&["-c:v", "libx264", "-preset", "medium", "-b:v", &rate, "-maxrate", &most, "-bufsize", &room]);
            }
            // Only for the film: an FFmpeg of late 2026 asks the sound for a first round, too, and stops because there was none.
            add(&["-pass:v", if pass == 1 { "1" } else { "2" }, "-passlogfile:v", &log.to_string_lossy()]);
            if pass == 1 {
                add(&["-an", "-f", "null", if cfg!(windows) { "NUL" } else { "/dev/null" }]);
                return a;
            }
            if plan.sound > 0 {
                let sound = format!("{}k", plan.sound);
                add(&["-map", "0:a:0?", "-c:a", if to == "webm" { "libopus" } else { "aac" }, "-b:a", &sound, "-ac", if plan.sound < 48 { "1" } else { "2" }]);
            }
            add(&["-map_metadata", "0"]);
            if matches!(to.as_str(), "mp4" | "mov") {
                add(&["-movflags", "+faststart"]);
            }
            a.push(dst.to_string_lossy().into_owned());
            a
        };
        if !looked {
            ffmpeg::run(&args(1), Some(secs), cancel, |p| report(p * 0.35)).await?;
        }
        ffmpeg::run(&args(2), Some(secs), cancel, |p| report(35.0 + p * 0.65)).await?;
        let size = std::fs::metadata(dst)?.len();
        if size <= limit {
            let (w, h) = v.shown();
            if plan.side < w.min(h) {
                said = Some(format!("Made {} pixels high, to stay sharp at this weight.", plan.side).replace("high", if w > h { "high" } else { "wide" }));
            }
            return Ok(ffmpeg::ends_early(p.duration, dst).await.or(said));
        }
        aim *= limit as f64 / size as f64 * 0.96;
        let next = spend(aim as u64).ok_or_else(no)?;
        // What the first round saw holds only for the same size and rhythm.
        looked = next.side == plan.side && next.fps == plan.fps;
        plan = next;
    }
    Err(too_much("This film", std::fs::metadata(dst).map(|m| m.len()).unwrap_or(least), limit))
}

/* ---- pictures --------------------------------------------------------------------------------------------------- */

/// The best quality that fits, at the largest size where that quality is still a pleasure to look at.
fn best_of(img: &DynamicImage, limit: u64, encode: &dyn Fn(&DynamicImage, u8) -> NexusResult<Vec<u8>>) -> NexusResult<(Vec<u8>, u32)> {
    let long = img.width().max(img.height());
    let sides: Vec<u32> = std::iter::once(long).chain([6000, 4800, 4000, 3200, 2560, 2048, 1600, 1280, 1024, 800, 640, 480, 360, 240].into_iter().filter(|s| *s < long)).collect();
    let mut least = u64::MAX;
    let mut most = long;
    for (i, side) in sides.iter().enumerate() {
        if *side > most && i + 1 < sides.len() {
            continue;
        }
        let now = if *side == long { img.clone() } else { img.resize(*side, *side, FilterType::Lanczos3) };
        // On the way down 60 is the floor; at the smallest size anything that fits is good.
        let floor = if i + 1 == sides.len() { 20 } else { 60 };
        let first = encode(&now, floor)?;
        least = least.min(first.len() as u64);
        if first.len() as u64 > limit {
            most = next_side(*side, first.len() as u64, limit);
            continue;
        }
        let (mut best, mut low, mut high) = (first, floor, 93);
        while low < high {
            let mid = (low + high).div_ceil(2);
            let made = encode(&now, mid)?;
            if made.len() as u64 <= limit {
                (best, low) = (made, mid);
            } else {
                high = mid - 1;
            }
        }
        return Ok((best, *side));
    }
    Err(too_much("This picture", least, limit))
}

/// The weight follows the number of dots: sizes that cannot fit are not even tried.
fn next_side(side: u32, size: u64, limit: u64) -> u32 {
    (f64::from(side) * (limit as f64 / size as f64).sqrt() * 1.2) as u32
}

pub fn picture(src: &Path, dst: &Path, limit: u64) -> NexusResult<Option<String>> {
    if pictures::moves(src) {
        return moving(src, dst, limit);
    }
    let to = dst.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
    let pic = pictures::open(src)?;
    let exif = pic.exif.as_deref().filter(|x| (x.len() as u64) < limit / 10);
    let room = limit - exif.map_or(0, |x| x.len() as u64 + 40);
    let long = pic.image.width().max(pic.image.height());
    let (made, side) = match to.as_str() {
        "jpg" | "jpeg" => {
            let (b, side) = best_of(&pic.image, room, &|i, q| pictures::encode_jpeg(&pictures::on_white(i), q))?;
            (exif.map_or(b.clone(), |x| pictures::jpeg_with_exif(b, x)), side)
        }
        "webp" => best_of(&pic.image, limit, &|i, q| CompressorManager::webp(i, q))?,
        // A PNG has no quality to turn down: fewer colours first, then fewer dots.
        "png" => {
            let mut found = None;
            let (mut least, mut most) = (u64::MAX, long);
            for side in std::iter::once(long).chain([4000, 3200, 2560, 2048, 1600, 1280, 1024, 800, 640, 480, 360, 240].into_iter().filter(|s| *s < long)) {
                if side > most && side > 240 {
                    continue;
                }
                let now = if side == long { pic.image.clone() } else { pic.image.resize(side, side, FilterType::Lanczos3) };
                let mut lightest = u64::MAX;
                for colours in [0, 256, 96] {
                    let made = if colours == 0 {
                        let tmp = tempfile::Builder::new().prefix("nexus_").suffix(".png").tempfile()?.into_temp_path();
                        pictures::write_png(&now, None, true, &tmp)?;
                        Some(std::fs::read(&tmp)?)
                    } else {
                        CompressorManager::few_colours(&now.to_rgba8(), colours)
                    };
                    let Some(made) = made else { continue };
                    let made = if made.len() as u64 > limit && (made.len() as u64) < limit * 13 / 10 { pictures::optimize_png(made) } else { made };
                    least = least.min(made.len() as u64);
                    lightest = lightest.min(made.len() as u64);
                    if made.len() as u64 <= limit {
                        found = Some((made, side));
                        break;
                    }
                }
                most = next_side(side, lightest, limit);
                if found.is_some() {
                    break;
                }
            }
            found.ok_or_else(|| too_much("This picture", least, limit))?
        }
        other => return Err(NexusError::Conversion(format!("NEXUS cannot make a .{other} picture fit."))),
    };
    std::fs::write(dst, made)?;
    Ok((side < long).then(|| format!("Made {side} pixels long, to stay clear at this weight.")))
}

/// A GIF: fewer dots, then fewer colours, until it fits.
fn moving(src: &Path, dst: &Path, limit: u64) -> NexusResult<Option<String>> {
    if dst.extension().and_then(|e| e.to_str()) != Some("gif") {
        return Err(NexusError::Conversion("Only a GIF that moves can be made to fit, not a moving WebP or PNG.".into()));
    }
    let bin = ConverterManager::find_binary("ffmpeg").ok_or_else(|| NexusError::Conversion("FFmpeg is needed to make a GIF smaller.".into()))?;
    let steps = [(800, 256, 0), (640, 200, 20), (560, 160, 15), (480, 128, 15), (400, 128, 12), (320, 96, 12), (280, 64, 10), (240, 48, 8), (180, 32, 6)];
    let make = |(side, colours, fps): (u32, u32, u32)| -> NexusResult<u64> {
        let rate = if fps > 0 { format!("fps='min({fps},source_fps)',") } else { String::new() };
        let filter = format!("[0:v]{rate}scale='if(gte(iw,ih),min({side},iw),-1)':'if(gte(iw,ih),-1,min({side},ih))':flags=lanczos,split[a][b];[a]palettegen=max_colors={colours}:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle");
        let out = crate::std_cmd_no_window(&bin)
            .args(["-y", "-hide_banner", "-nostdin", "-loglevel", "error", "-i"])
            .arg(src)
            .args(["-filter_complex", &filter, "-loop", "0"])
            .arg(dst)
            .stdin(std::process::Stdio::null())
            .output()?;
        if !out.status.success() {
            return Err(NexusError::Conversion(ffmpeg::reason(&String::from_utf8_lossy(&out.stderr))));
        }
        Ok(std::fs::metadata(dst)?.len())
    };
    let mut least = u64::MAX;
    for s in steps {
        let size = make(s)?;
        least = least.min(size);
        if size <= limit {
            return Ok(None);
        }
    }
    Err(too_much("This GIF", least, limit))
}

/* ---- PDFs ------------------------------------------------------------------------------------------------------- */

pub fn pdf(src: &Path, dst: &Path, limit: u64) -> NexusResult<Option<String>> {
    // How long and how good the pictures inside may be, from the best down.
    let steps: [(u32, u8); 9] = [(3000, 88), (2400, 84), (2000, 74), (1600, 65), (1300, 55), (1080, 44), (860, 34), (680, 28), (520, 22)];
    let (mut low, mut high) = (0, steps.len() - 1);
    let mut least = u64::MAX;
    let mut found: Option<usize> = None;
    let spare = dst.with_extension("try.pdf");
    // Each step weighs less than the one before it: half of them need not be tried.
    while low <= high {
        let mid = (low + high) / 2;
        CompressorManager::pdf_with(src, &spare, steps[mid], mid < 2)?;
        let size = std::fs::metadata(&spare)?.len();
        least = least.min(size);
        if size <= limit {
            std::fs::rename(&spare, dst)?;
            found = Some(mid);
            if mid == 0 {
                break;
            }
            high = mid - 1;
        } else {
            low = mid + 1;
        }
    }
    let _ = std::fs::remove_file(&spare);
    match found {
        Some(n) => Ok((n > 4).then(|| "The pictures inside had to lose a lot of detail to fit.".into())),
        None => Err(too_much("This PDF", least, limit)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_weight_is_spent_where_it_shows() {
        // 20 MB: ten seconds stay as they are, two minutes too, an hour becomes small.
        let p = |secs, fps| plan(20_000_000, secs, (1920, 1080), fps, true, false);
        assert_eq!(p(10.0, 60.0).unwrap().side, 1080);
        assert_eq!(p(10.0, 60.0).unwrap().fps, 60.0);
        let two = p(120.0, 60.0).unwrap();
        assert!(two.side <= 720 && two.sound >= 96, "{two:?}");
        assert!(plan(20_000_000, 3600.0, (1920, 1080), 30.0, true, false).is_none(), "an hour in 20 MB is a slide show");
        let hour = plan(200_000_000, 3600.0, (1920, 1080), 30.0, true, false).unwrap();
        assert!((288..=540).contains(&hour.side), "{hour:?}");
        assert!(plan(LEAST, 7200.0, (640, 360), 30.0, true, false).is_none(), "two hours do not fit into nothing");
        assert_eq!(limit_of("fit:20000000"), Some(20_000_000));
        assert_eq!((limit_of("balanced"), limit_of("fit:x"), limit_of("fit:3")), (None, None, Some(LEAST)));
    }

    #[tokio::test]
    async fn films_and_pictures_really_fit() {
        if ConverterManager::find_binary("ffmpeg").is_none() {
            return;
        }
        let dir = tempfile::tempdir().unwrap();
        let at = |n: &str| dir.path().join(n);
        let run = |a: &str, out: &Path| {
            let ok = crate::std_cmd_no_window(ConverterManager::find_binary("ffmpeg").unwrap()).args(["-y", "-loglevel", "error"]).args(a.split(' ')).arg(out).status().unwrap();
            assert!(ok.success());
        };
        // Noise is the worst a film can be: nothing in it repeats.
        run("-f lavfi -i testsrc2=s=640x360:r=30:d=4,noise=alls=40:allf=t -f lavfi -i sine=f=300:d=4 -c:v libx264 -preset ultrafast -crf 12 -pix_fmt yuv420p", &at("a.mp4"));
        let (_tx, mut rx) = watch::channel(false);
        for (limit, name) in [(900_000u64, "b.mp4"), (150_000, "c.mp4"), (200_000, "d.webm")] {
            let mut last = 0.0;
            film(&at("a.mp4"), &at(name), limit, &mut rx, &mut |p| last = p).await.unwrap();
            let size = std::fs::metadata(at(name)).unwrap().len();
            assert!(size <= limit && size > limit / 3, "{name}: {size} of {limit}");
            assert!(last > 80.0);
            let long = ffmpeg::probe(&at(name)).await.unwrap().duration.unwrap();
            assert!((long - 4.0).abs() < 0.2);
        }
        let e = film(&at("a.mp4"), &at("e.mp4"), LEAST, &mut rx, &mut |_| {}).await.unwrap_err().said();
        assert!(e.contains("does not fit into"), "{e}");

        run("-f lavfi -i testsrc2=s=1200x800:d=1,noise=alls=30 -frames:v 1 -q:v 2", &at("p.jpg"));
        // A PDF of two photos, down to a third and to a tenth, and one that cannot get there.
        let page = |n: &str| crate::compressor::PdfImagePageInput { path: at(n).to_string_lossy().into_owned(), rotation_deg: 0, page_pt: None };
        let req = crate::compressor::ImagesToPdfRequest { images: vec![page("p.jpg"), page("p.jpg")], output_filename: None, page_size: "a4".into(), orientation: "auto".into(), margin_pt: 0.0, compress: false, compression_preset: None, draft: false };
        let (_, _, whole) = CompressorManager::build_images_pdf_blocking(&req, &at("a.pdf")).unwrap();
        for part in [3, 10] {
            pdf(&at("a.pdf"), &at("b.pdf"), whole / part).unwrap();
            let size = std::fs::metadata(at("b.pdf")).unwrap().len();
            assert!(size <= whole / part, "{size} of {}", whole / part);
            assert_eq!(lopdf::Document::load(at("b.pdf")).unwrap().get_pages().len(), 2);
        }
        assert!(pdf(&at("a.pdf"), &at("c.pdf"), LEAST / 4).unwrap_err().said().starts_with("This PDF does not fit into"));
        assert!(!at("c.try.pdf").exists() && !at("c.pdf").exists());

        run("-f lavfi -i mandelbrot=s=640x480:r=1 -frames:v 1", &at("p.png"));
        for (from, to, limit) in [("p.jpg", "q.jpg", 200_000u64), ("p.jpg", "r.jpg", 25_000), ("p.png", "s.png", 40_000), ("p.png", "q.webp", 20_000)] {
            picture(&at(from), &at(to), limit).unwrap();
            let size = std::fs::metadata(at(to)).unwrap().len();
            assert!(size <= limit, "{to}: {size} of {limit}");
            assert!(size > limit / 3, "{to}: {size} of {limit} leaves too much unused");
            assert!(pictures::open(&at(to)).is_ok());
        }
    }
}
