//! r43 - opening a picture the way it is meant to be seen.
//!
//! `image::open` gives the raw grid of pixels. For a photo taken with a phone
//! that is a picture lying on its side, because the camera only notes in the
//! metadata how it was held, and for a photo with a wide colour space it is a
//! picture with wrong colours once the profile is gone. Converter, Compressor
//! and PDF Studio all go through here.

use crate::error::{NexusError, NexusResult};
use image::codecs::jpeg::JpegEncoder;
use image::codecs::png::{CompressionType, FilterType, PngEncoder};
use image::metadata::Orientation;
use image::{DynamicImage, ImageDecoder, ImageEncoder, ImageReader, RgbImage};
use std::io::{BufRead, BufWriter, Read, Seek, SeekFrom, Write};
use std::path::Path;

pub struct Picture {
    pub image: DynamicImage,
    /// Camera, date and place as stored in the file, with the rotation already
    /// applied to the pixels and therefore reset here.
    pub exif: Option<Vec<u8>>,
}

fn broken(e: impl std::fmt::Display) -> NexusError {
    NexusError::Conversion(format!("This picture cannot be read: {e}"))
}

/// In words a person can use: the decoder speaks of chunks and checksums.
fn unreadable(e: image::ImageError) -> NexusError {
    NexusError::Conversion(
        match e {
            image::ImageError::Limits(_) => "This picture has too many pixels.",
            image::ImageError::Unsupported(_) => "This file is not a picture NEXUS can read.",
            _ => "This picture is damaged and cannot be read.",
        }
        .into(),
    )
}

/// HEIC, how an iPhone keeps its photos, and AVIF: files like a film of one picture. FFmpeg reads them, puts the tiles of a large photo
/// together, turns it upright, and hands on its colours and its details.
fn film_like(brand: &[u8]) -> bool {
    matches!(brand, b"avif" | b"avis" | b"heic" | b"heix" | b"heim" | b"heis" | b"hevc" | b"hevx" | b"mif1" | b"msf1")
}

/// Any picture NEXUS knows, drawings, HEIC and AVIF included.
pub fn open(path: &Path) -> NexusResult<Picture> {
    let mut head = Vec::new();
    std::fs::File::open(path)?
        .take(512)
        .read_to_end(&mut head)?;
    let named = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();
    if named == "svg" || head.windows(4).any(|w| w == b"<svg") {
        return Ok(Picture {
            image: draw_svg(path)?,
            exif: None,
        });
    }
    if head.len() > 12 && &head[4..8] == b"ftyp" && film_like(&head[8..12]) {
        let bin = crate::converter::ConverterManager::find_binary("ffmpeg").ok_or_else(|| {
            NexusError::Conversion("FFmpeg is needed to read HEIC and AVIF pictures: Media Downloader puts it here.".into())
        })?;
        let png = tempfile::Builder::new()
            .prefix("nexus_")
            .suffix(".png")
            .tempfile()?
            .into_temp_path();
        let run = crate::std_cmd_no_window(bin)
            .args(["-y", "-hide_banner", "-nostdin", "-loglevel", "error", "-i"])
            .arg(path)
            .args(["-frames:v", "1", "-compression_level", "0"]) // read once and thrown away: writing it small would take ten times as long
            .arg(&png)
            .stdin(std::process::Stdio::null())
            .output()?;
        if !run.status.success() {
            let said = String::from_utf8_lossy(&run.stderr);
            if said.contains("moov atom not found") {
                return Err(NexusError::Conversion("The FFmpeg on this computer is too old for HEIC photos. Media Downloader puts a new one here.".into()));
            }
            return Err(broken(crate::ffmpeg::reason(&said)));
        }
        return decode(std::io::BufReader::new(std::fs::File::open(&png)?));
    }
    if head.starts_with(&[0, 0, 1, 0]) {
        if let Some(png) = icon_png(path) {
            return decode(std::io::Cursor::new(png));
        }
    }
    decode(std::io::BufReader::new(std::fs::File::open(path)?))
}

/// A picture that somebody gives NEXUS to keep: from memory and with a limit for its sides, only a HEIC goes through FFmpeg.
pub fn taken(path: &Path, side: u32) -> NexusResult<DynamicImage> {
    let bytes = std::fs::read(path)?;
    if bytes.len() > 12 && &bytes[4..8] == b"ftyp" && film_like(&bytes[8..12]) {
        return Ok(open(path)?.image);
    }
    Ok(from_memory(&bytes, side)?.0)
}

/// A picture that is only in memory and never on the disk.
pub fn from_bytes(bytes: &[u8]) -> NexusResult<DynamicImage> {
    Ok(decode(std::io::Cursor::new(bytes))?.image)
}

/// The largest picture of an icon, when it is a PNG. The decoder of icons takes only the
/// PNGs with transparency, and many programs write the others.
fn icon_png(path: &Path) -> Option<Vec<u8>> {
    let all = std::fs::read(path).ok()?;
    let count = u16::from_le_bytes([*all.get(4)?, *all.get(5)?]) as usize;
    let side = |b: u8| if b == 0 { 256 } else { b as u32 };
    let best = (0..count.min(64))
        .filter_map(|i| all.get(6 + i * 16..22 + i * 16))
        .max_by_key(|e| side(e[0]) * side(e[1]))?;
    let size = u32::from_le_bytes([best[8], best[9], best[10], best[11]]) as usize;
    let at = u32::from_le_bytes([best[12], best[13], best[14], best[15]]) as usize;
    let png = all.get(at..at.checked_add(size)?)?;
    png.starts_with(b"\x89PNG").then(|| png.to_vec())
}

/// A film kept as a picture: GIF, WebP or PNG with more than one image.
pub fn moves(path: &Path) -> bool {
    let Ok(all) = std::fs::read(path) else {
        return false;
    };
    if all.starts_with(b"GIF8") {
        use image::AnimationDecoder;
        return image::codecs::gif::GifDecoder::new(std::io::Cursor::new(&all))
            .is_ok_and(|d| d.into_frames().take(2).filter(|f| f.is_ok()).count() > 1);
    }
    if all.starts_with(b"\x89PNG") {
        // "acTL" stands before the first image, with the number of images in it.
        let mut at = 8;
        while let Some(h) = all.get(at..at + 12) {
            let len = u32::from_be_bytes([h[0], h[1], h[2], h[3]]) as usize;
            match &h[4..8] {
                b"acTL" => return u32::from_be_bytes([h[8], h[9], h[10], h[11]]) > 1,
                b"IDAT" | b"IEND" => return false,
                _ => at = at.saturating_add(len).saturating_add(12),
            }
        }
        return false;
    }
    // "VP8X" with the animation bit.
    all.len() > 20 && &all[8..12] == b"WEBP" && &all[12..16] == b"VP8X" && all[20] & 0x02 != 0
}

/// A photo whose download or copy stopped half way. It still opens, with a grey lower part.
pub fn cut_short(path: &Path) -> bool {
    let Ok(b) = std::fs::read(path) else {
        return false;
    };
    if !b.starts_with(&[0xFF, 0xD8, 0xFF]) {
        return false;
    }
    let mut i = 2;
    while i + 4 <= b.len() && b[i] == 0xFF {
        match b[i + 1] {
            0xFF => i += 1,
            // The picture itself begins here. From here on FF D9 can only be its end: the
            // small preview, which has an end of its own, stood before.
            0xDA => return !b[i..].windows(2).any(|w| w == [0xFF, 0xD9]),
            _ => i += 2 + u16::from_be_bytes([b[i + 2], b[i + 3]]) as usize,
        }
    }
    false
}

/// One page of a scan that was saved as a single TIFF. The file begins with the
/// address of its first page: with another address there, that page is first.
pub fn open_page(path: &Path, page: usize) -> NexusResult<Picture> {
    if page == 0 {
        return open(path);
    }
    let (little, starts) = tiff_starts(path).unwrap_or_default();
    let at = *starts
        .get(page)
        .ok_or_else(|| broken("this page does not exist"))?;
    let mut all = std::fs::read(path)?;
    all[4..8].copy_from_slice(&if little {
        at.to_le_bytes()
    } else {
        at.to_be_bytes()
    });
    decode(std::io::Cursor::new(all))
}

fn decode(from: impl BufRead + Seek) -> NexusResult<Picture> {
    // By content, not by name: a JPEG called ".png" is common on the web.
    let reader = ImageReader::new(from)
        .with_guessed_format()
        .map_err(broken)?;
    let mut dec = reader.into_decoder().map_err(unreadable)?;
    let turn = dec.orientation().unwrap_or(Orientation::NoTransforms);
    let icc = dec.icc_profile().ok().flatten();
    let mut exif = dec.exif_metadata().ok().flatten();
    let mut image = DynamicImage::from_decoder(dec).map_err(unreadable)?;
    image.apply_orientation(turn);
    if let Some(x) = exif.as_mut() {
        let _ = Orientation::remove_from_exif_chunk(x);
    }
    if let Some(icc) = icc {
        to_srgb(&mut image, &icc);
    }
    Ok(Picture { image, exif })
}

/// Translates wide-gamut colours (Display P3, Adobe RGB) into the ones every
/// program assumes when a file says nothing. Anything unusual is left alone.
fn to_srgb(img: &mut DynamicImage, icc: &[u8]) {
    use moxcms::{ColorProfile, DataColorSpace, Layout, TransformOptions};
    let Ok(from) = ColorProfile::new_from_slice(icc) else {
        return;
    };
    if from.color_space != DataColorSpace::Rgb {
        return;
    }
    let to = ColorProfile::new_srgb();
    let near = |a: f64, b: f64| (a - b).abs() < 0.003;
    let same = [
        (from.red_colorant, to.red_colorant),
        (from.green_colorant, to.green_colorant),
        (from.blue_colorant, to.blue_colorant),
    ]
    .iter()
    .all(|(a, b)| near(a.x, b.x) && near(a.y, b.y) && near(a.z, b.z));
    if same {
        return;
    }
    let alpha = img.color().has_alpha();
    let layout = if alpha { Layout::Rgba } else { Layout::Rgb };
    let Ok(t) = from.create_transform_8bit(layout, &to, layout, TransformOptions::default()) else {
        return;
    };
    if alpha {
        let src = img.to_rgba8();
        let mut dst = src.clone();
        if t.transform(src.as_raw(), &mut dst).is_ok() {
            *img = DynamicImage::ImageRgba8(dst);
        }
    } else {
        let src = img.to_rgb8();
        let mut dst = src.clone();
        if t.transform(src.as_raw(), &mut dst).is_ok() {
            *img = DynamicImage::ImageRgb8(dst);
        }
    }
}

/// JPEG has no transparency. Dropping the alpha channel shows whatever colour
/// the invisible pixels happened to have, often black: paper is white.
pub fn on_white(img: &DynamicImage) -> RgbImage {
    over(img, 255)
}

/// On white, or on dark grey where what is drawn is itself almost white: a white logo on white paper cannot be seen.
pub fn on_paper(img: &DynamicImage) -> RgbImage {
    let (mut light, mut drawn) = (0u64, 0u64);
    if img.color().has_alpha() {
        for p in img.to_rgba8().pixels() {
            let [r, g, b, a] = p.0.map(u64::from);
            light += a * ((r * 218 + g * 732 + b * 74) >> 10);
            drawn += a;
        }
    }
    let all = u64::from(img.width()) * u64::from(img.height()) * 255;
    over(img, if drawn < all && light > drawn * 225 { 56 } else { 255 })
}

/// A picture on a grey of that lightness.
fn over(img: &DynamicImage, paper: u32) -> RgbImage {
    if !img.color().has_alpha() {
        return img.to_rgb8();
    }
    let src = img.to_rgba8();
    let mut out = RgbImage::new(src.width(), src.height());
    for (o, p) in out.pixels_mut().zip(src.pixels()) {
        let a = p.0[3] as u32;
        for c in 0..3 {
            o.0[c] = ((p.0[c] as u32 * a + paper * (255 - a) + 127) / 255) as u8;
        }
    }
    out
}

pub fn has_transparency(img: &DynamicImage) -> bool {
    img.color().has_alpha() && img.to_rgba8().pixels().any(|p| p.0[3] < 255)
}

fn mozjpeg_bytes(rgb: &image::RgbImage, quality: u8) -> Option<Vec<u8>> {
    let (w, h) = (rgb.width() as usize, rgb.height() as usize);
    let made = std::panic::catch_unwind(|| -> std::io::Result<Vec<u8>> {
        let mut c = mozjpeg::Compress::new(mozjpeg::ColorSpace::JCS_RGB);
        c.set_size(w, h);
        c.set_quality(f32::from(quality.clamp(1, 100)));
        c.set_progressive_mode();
        c.set_optimize_coding(true);
        let mut started = c.start_compress(Vec::new())?;
        started.write_scanlines(rgb.as_raw())?;
        started.finish()
    });
    made.ok()?.ok().filter(|b| !b.is_empty())
}

/// Mean SSIM of the luminance on 8×8 windows (Wang et al., 2004): 1 means identical.
pub(crate) fn ssim(a: &image::RgbImage, b: &image::RgbImage) -> f64 {
    if a.dimensions() != b.dimensions() || a.width() < 16 || a.height() < 16 {
        return 0.0;
    }
    let la = DynamicImage::ImageRgb8(a.clone()).to_luma8();
    let lb = DynamicImage::ImageRgb8(b.clone()).to_luma8();
    let (c1, c2) = ((0.01f64 * 255.0).powi(2), (0.03f64 * 255.0).powi(2));
    // Big pictures: every other window is enough for a stable mean.
    let step = if la.width() as u64 * la.height() as u64 > 4_000_000 {
        16
    } else {
        8
    };
    let (mut sum, mut n) = (0.0, 0.0);
    for y in (0..la.height() - 8).step_by(step) {
        for x in (0..la.width() - 8).step_by(step) {
            let px = |img: &image::GrayImage, i: u32, j: u32| {
                f64::from(img.get_pixel(x + i, y + j).0[0])
            };
            let (mut ma, mut mb) = (0.0, 0.0);
            for j in 0..8 {
                for i in 0..8 {
                    ma += px(&la, i, j);
                    mb += px(&lb, i, j);
                }
            }
            ma /= 64.0;
            mb /= 64.0;
            let (mut va, mut vb, mut cov) = (0.0, 0.0, 0.0);
            for j in 0..8 {
                for i in 0..8 {
                    let p = px(&la, i, j) - ma;
                    let q = px(&lb, i, j) - mb;
                    va += p * p;
                    vb += q * q;
                    cov += p * q;
                }
            }
            let (va, vb, cov) = (va / 63.0, vb / 63.0, cov / 63.0);
            sum += ((2.0 * ma * mb + c1) * (2.0 * cov + c2))
                / ((ma * ma + mb * mb + c1) * (va + vb + c2));
            n += 1.0;
        }
    }
    sum / n
}

/// Sixteen pieces from all over a large picture, side by side: the right quality is looked for on these. Trying it on a photo of
/// 24 megapixels itself took eleven seconds, and gave the same answer.
fn pieces(rgb: &RgbImage) -> Option<RgbImage> {
    const SIDE: u32 = 256;
    let (w, h) = rgb.dimensions();
    if u64::from(w) * u64::from(h) < 3_000_000 || w < SIDE * 4 || h < SIDE * 4 {
        return None;
    }
    let at = |n: u32, all: u32| (all - SIDE) * n / 3 / 16 * 16;
    let mut out = RgbImage::new(SIDE * 4, SIDE * 4);
    for (i, j) in (0..16).map(|n| (n % 4, n / 4)) {
        let part = image::imageops::crop_imm(rgb, at(i, w), at(j, h), SIDE, SIDE).to_image();
        image::imageops::replace(&mut out, &part, i64::from(i * SIDE), i64::from(j * SIDE));
    }
    Some(out)
}
fn one_jpeg(rgb: &RgbImage, quality: u8) -> NexusResult<Vec<u8>> {
    let mut out = Vec::new();
    JpegEncoder::new_with_quality(&mut out, quality).encode_image(rgb).map_err(|e| NexusError::Conversion(e.to_string()))?;
    Ok(out)
}
/// The file of mozjpeg that is smaller than the plain one and looks as good (SSIM), with the quality it took.
fn better_jpeg(rgb: &RgbImage, plain: &[u8], quality: u8) -> Option<(Vec<u8>, u8)> {
    let decode = |b: &[u8]| image::load_from_memory_with_format(b, image::ImageFormat::Jpeg).ok().map(|d| d.to_rgb8());
    let target = ssim(rgb, &decode(plain)?) - 0.002;
    // mozjpeg's tables are tuned for the eye: start a little higher and step up.
    for bump in [4u8, 9, 14, 20] {
        let q = quality.saturating_add(bump);
        let moz = mozjpeg_bytes(rgb, q)?;
        if moz.len() >= plain.len() {
            return None;
        }
        if decode(&moz).is_some_and(|m| ssim(rgb, &m) >= target) {
            return Some((moz, q));
        }
    }
    None
}

/// JPEG with the mozjpeg encoder (progressive, optimised Huffman tables, trellis
/// quantisation) when it gives a smaller file with at least the same measured quality
/// (SSIM) as the plain encoder at this setting; otherwise the plain encoder's file.
pub fn encode_jpeg(rgb: &image::RgbImage, quality: u8) -> NexusResult<Vec<u8>> {
    let Some(part) = pieces(rgb) else {
        let plain = one_jpeg(rgb, quality)?;
        return Ok(better_jpeg(rgb, &plain, quality).map_or(plain, |(b, _)| b));
    };
    let q = better_jpeg(&part, &one_jpeg(&part, quality)?, quality).map(|(_, q)| q);
    let (plain, moz) = std::thread::scope(|s| {
        let other = q.map(|q| s.spawn(move || mozjpeg_bytes(rgb, q)));
        (one_jpeg(rgb, quality), other.and_then(|t| t.join().ok()).flatten())
    });
    let plain = plain?;
    Ok(moz.filter(|m| m.len() < plain.len()).unwrap_or(plain))
}

/// Lossless PNG optimisation with oxipng (better filters and deflate). Returns the
/// input unchanged when oxipng cannot make it smaller or fails.
pub fn optimize_png(png: Vec<u8>) -> Vec<u8> {
    let mut opts = oxipng::Options::from_preset(2);
    opts.timeout = Some(std::time::Duration::from_secs(12));
    match oxipng::optimize_from_memory(&png, &opts) {
        Ok(better) if better.len() < png.len() => better,
        _ => png,
    }
}

pub fn write_jpeg(
    img: &DynamicImage,
    quality: u8,
    exif: Option<&[u8]>,
    dst: &Path,
) -> NexusResult<()> {
    let mut bytes = encode_jpeg(&on_white(img), quality)?;
    if let Some(x) = exif.filter(|x| x.len() < 60_000) {
        bytes = jpeg_with_exif(bytes, x);
    }
    std::fs::write(dst, bytes)?;
    Ok(())
}

/// `small`: the PNG is a final file, so it also goes through oxipng.
pub fn write_png(
    img: &DynamicImage,
    exif: Option<&[u8]>,
    small: bool,
    dst: &Path,
) -> NexusResult<()> {
    let mut buf = Vec::new();
    let level = if small {
        CompressionType::Best
    } else {
        CompressionType::Default
    };
    let mut enc = PngEncoder::new_with_quality(&mut buf, level, FilterType::Adaptive);
    if let Some(x) = exif {
        let _ = enc.set_exif_metadata(x.to_vec());
    }
    enc.write_image(
        img.as_bytes(),
        img.width(),
        img.height(),
        img.color().into(),
    )
    .map_err(|e| NexusError::Conversion(e.to_string()))?;
    let bytes = if small && exif.is_none() {
        optimize_png(buf)
    } else {
        buf
    };
    let mut w = BufWriter::new(std::fs::File::create(dst)?);
    w.write_all(&bytes)?;
    w.flush()?;
    Ok(())
}

/// Puts the metadata of the camera back into a finished JPEG.
pub fn jpeg_with_exif(jpeg: Vec<u8>, exif: &[u8]) -> Vec<u8> {
    let len = exif.len() + 8;
    if !jpeg.starts_with(&[0xFF, 0xD8]) || len > 0xFFFF {
        return jpeg;
    }
    let mut out = Vec::with_capacity(jpeg.len() + len + 2);
    out.extend_from_slice(&[0xFF, 0xD8, 0xFF, 0xE1, (len >> 8) as u8, len as u8]);
    out.extend_from_slice(b"Exif\0\0");
    out.extend_from_slice(exif);
    out.extend_from_slice(&jpeg[2..]);
    out
}

pub struct PlainJpeg {
    pub bytes: Vec<u8>,
    pub grey: bool,
}

/// The file itself, when a PDF can show it unchanged: a JPEG in ordinary
/// colours that nobody has to turn.
pub fn plain_jpeg(path: &Path) -> Option<PlainJpeg> {
    let bytes = std::fs::read(path).ok()?;
    if !bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        return None;
    }
    let mut dec = image::codecs::jpeg::JpegDecoder::new(std::io::Cursor::new(&bytes)).ok()?;
    if dec.orientation().ok()? != Orientation::NoTransforms {
        return None;
    }
    if let Some(icc) = dec.icc_profile().ok().flatten() {
        let p = moxcms::ColorProfile::new_from_slice(&icc).ok()?;
        let near =
            (p.red_colorant.x - moxcms::ColorProfile::new_srgb().red_colorant.x).abs() < 0.003;
        if p.color_space != moxcms::DataColorSpace::Rgb || !near {
            return None;
        }
    }
    let parts = jpeg_parts(&bytes)?;
    match parts {
        1 => Some(PlainJpeg { bytes, grey: true }),
        3 => Some(PlainJpeg { bytes, grey: false }),
        _ => None, // CMYK
    }
}

/// Number of colour channels, from the frame header.
pub fn jpeg_parts(b: &[u8]) -> Option<u8> {
    let mut i = 2;
    while i + 9 < b.len() {
        if b[i] != 0xFF {
            return None;
        }
        let m = b[i + 1];
        if m == 0xFF {
            i += 1;
            continue;
        }
        if matches!(m, 0xC0..=0xCF) && !matches!(m, 0xC4 | 0xC8 | 0xCC) {
            return Some(b[i + 9]);
        }
        let len = u16::from_be_bytes([b[i + 2], b[i + 3]]) as usize;
        i += 2 + len;
    }
    None
}

/// How many pages a TIFF has. Anything else counts as one.
pub fn tiff_pages(path: &Path) -> usize {
    tiff_starts(path).map(|(_, s)| s.len()).unwrap_or(1).max(1)
}

/// Byte order, and where every page begins.
fn tiff_starts(path: &Path) -> Option<(bool, Vec<u32>)> {
    let mut f = std::fs::File::open(path).ok()?;
    let mut h = [0u8; 8];
    f.read_exact(&mut h).ok()?;
    let little = match &h[..4] {
        b"II*\0" => true,
        b"MM\0*" => false,
        _ => return None,
    };
    let u32_ = |b: &[u8]| {
        let a = [b[0], b[1], b[2], b[3]];
        if little {
            u32::from_le_bytes(a)
        } else {
            u32::from_be_bytes(a)
        }
    };
    let mut at = u32_(&h[4..]);
    let mut starts = Vec::new();
    while at != 0 && starts.len() < 5000 && !starts.contains(&at) {
        starts.push(at);
        f.seek(SeekFrom::Start(at as u64)).ok()?;
        let mut c = [0u8; 2];
        f.read_exact(&mut c).ok()?;
        let entries = if little {
            u16::from_le_bytes(c)
        } else {
            u16::from_be_bytes(c)
        };
        f.seek(SeekFrom::Current(entries as i64 * 12)).ok()?;
        let mut next = [0u8; 4];
        f.read_exact(&mut next).ok()?;
        at = u32_(&next);
    }
    Some((little, starts))
}

/// Draws an SVG. Its size is only a proportion, so both sides grow or shrink
/// together, and small icons come out large enough to be used.
pub fn draw_svg(path: &Path) -> NexusResult<DynamicImage> {
    draw_svg_data(&std::fs::read(path)?, path.parent())
}

/// One line of writing as a picture with a transparent background, cut to the
/// letters. Works for every script the fonts of this computer can write.
pub fn draw_words(text: &str, rgb: (f32, f32, f32)) -> NexusResult<DynamicImage> {
    let safe: String = text
        .chars()
        .map(|c| match c {
            '&' => "&amp;".to_string(),
            '<' => "&lt;".to_string(),
            '>' => "&gt;".to_string(),
            c if c.is_control() => " ".to_string(),
            c => c.to_string(),
        })
        .collect();
    let hex = |v: f32| (v.clamp(0.0, 1.0) * 255.0).round() as u8;
    let wide = (text.chars().count().clamp(2, 120) * 130 + 200) as u32;
    let svg = format!(
        "<svg xmlns='http://www.w3.org/2000/svg' width='{wide}' height='320'><text x='{}' y='200' font-size='120' font-weight='700' \
         font-family='Helvetica, Arial, Nirmala UI, sans-serif' text-anchor='middle' fill='#{:02x}{:02x}{:02x}'>{safe}</text></svg>",
        wide / 2,
        hex(rgb.0),
        hex(rgb.1),
        hex(rgb.2),
    );
    let img = draw_svg_data(svg.as_bytes(), None)?.to_rgba8();
    let (mut x0, mut y0, mut x1, mut y1) = (u32::MAX, u32::MAX, 0, 0);
    for (x, y, p) in img.enumerate_pixels() {
        if p[3] > 0 {
            (x0, y0, x1, y1) = (x0.min(x), y0.min(y), x1.max(x), y1.max(y));
        }
    }
    if x0 > x1 {
        return Err(NexusError::Validation(
            "No font on this computer can write this text.".into(),
        ));
    }
    Ok(DynamicImage::ImageRgba8(
        image::imageops::crop_imm(&img, x0, y0, x1 - x0 + 1, y1 - y0 + 1).to_image(),
    ))
}

/// Draws a square plan of `units` fields on a picture of exactly `px` pixels.
/// Every field gets a whole number of pixels, so straight edges stay sharp;
/// what is left over widens the border.
pub fn draw_grid(
    svg: &str,
    units: u32,
    px: u32,
    paper: Option<[u8; 4]>,
) -> NexusResult<image::RgbaImage> {
    let tree = resvg::usvg::Tree::from_data(
        svg.as_bytes(),
        &resvg::usvg::Options::default(),
        &resvg::usvg::Resolvers::default(),
    )
    .map_err(|e| NexusError::Internal(format!("drawing: {e}")))?;
    let mut map = resvg::tiny_skia::Pixmap::new(px, px)
        .ok_or_else(|| NexusError::Internal("drawing size".into()))?;
    if let Some([r, g, b, _]) = paper {
        map.fill(resvg::tiny_skia::Color::from_rgba8(r, g, b, 255));
    }
    let field = (px / units).max(1);
    let border = (px.saturating_sub(units * field) / 2) as f32;
    // The drawing says how wide it is in pixels; its fields are counted in units.
    let k = (units * field) as f32 / tree.size().width();
    resvg::render(
        &tree,
        resvg::tiny_skia::Transform::from_scale(k, k).post_translate(border, border),
        &mut map.as_mut(),
    );
    Ok(plain_pixels(&map))
}

fn plain_pixels(map: &resvg::tiny_skia::Pixmap) -> image::RgbaImage {
    let mut out = image::RgbaImage::new(map.width(), map.height());
    for (to, from) in out.pixels_mut().zip(map.pixels()) {
        let c = from.demultiply();
        to.0 = [c.red(), c.green(), c.blue(), c.alpha()];
    }
    out
}

/// Without fonts every word in a drawing disappears. The computer's fonts are read once.
static FONTS: std::sync::LazyLock<resvg::usvg::FontdbResolver> =
    std::sync::LazyLock::new(resvg::usvg::FontdbResolver::system);

/// One outline of a line of words: where it goes, in points from the beginning of the line (down is more), and its
/// colour when it has one of its own.
pub type Outline = (resvg::tiny_skia::Path, Option<[u8; 3]>);
/// A line in any script as outlines, joined and stacked as the script wants it. Empty when no font here has it.
pub fn outline_words(text: &str, size: f32, bold: bool) -> Vec<Outline> {
    use resvg::usvg::{Group, Node, Paint};
    let safe = text.replace('&', "&amp;").replace('<', "&lt;").replace(|c: char| c.is_control(), " ");
    let svg = format!(
        "<svg xmlns='http://www.w3.org/2000/svg' width='4000' height='4000'><text x='0' y='1000' xml:space='preserve' font-size='{size}' font-weight='{}' font-family='Arial, Helvetica, Liberation Sans, Segoe UI, Nirmala UI, sans-serif' fill='#010203'>{safe}</text></svg>",
        if bold { 700 } else { 400 }
    );
    let mut res = resvg::usvg::Resolvers::default();
    res.font = &*FONTS;
    let Ok(tree) = resvg::usvg::Tree::from_data(svg.as_bytes(), &resvg::usvg::Options::default(), &res) else { return vec![] };
    fn walk(g: &Group, out: &mut Vec<Outline>) {
        for n in g.children() {
            match n {
                Node::Group(g) => walk(g, out),
                Node::Text(t) => walk(t.flattened(), out),
                Node::Path(p) => {
                    let own = match p.fill().map(|f| f.paint()) {
                        Some(Paint::Color(c)) if (c.red, c.green, c.blue) != (1, 2, 3) => Some([c.red, c.green, c.blue]),
                        _ => None,
                    };
                    let place = p.abs_transform().post_translate(0.0, -1000.0);
                    if let Some(d) = p.data().clone().transform(place) {
                        out.push((d, own));
                    }
                }
                Node::Image(_) => {}
            }
        }
    }
    let mut out = vec![];
    walk(tree.root(), &mut out);
    out
}

/// A drawing in exactly the pixels it asks for, with its words: bars and lines on whole pixels stay sharp.
pub(crate) fn draw_as_large_as_it_says(svg: &str) -> NexusResult<image::RgbaImage> {
    let mut res = resvg::usvg::Resolvers::default();
    if svg.contains("<text") {
        res.font = &*FONTS;
    }
    let tree = resvg::usvg::Tree::from_data(svg.as_bytes(), &resvg::usvg::Options::default(), &res).map_err(|e| NexusError::Internal(format!("drawing: {e}")))?;
    let mut map = resvg::tiny_skia::Pixmap::new(tree.size().width().round() as u32, tree.size().height().round() as u32).ok_or_else(|| NexusError::Internal("drawing size".into()))?;
    resvg::render(&tree, resvg::tiny_skia::Transform::identity(), &mut map.as_mut());
    Ok(plain_pixels(&map))
}

fn draw_svg_data(bytes: &[u8], folder: Option<&Path>) -> NexusResult<DynamicImage> {
    let opt = resvg::usvg::Options {
        resources_dir: folder.map(Path::to_path_buf),
        ..Default::default()
    };
    let mut res = resvg::usvg::Resolvers::default();
    if bytes.windows(5).any(|w| w == b"<text") {
        res.font = &*FONTS;
    }
    let tree = resvg::usvg::Tree::from_data(bytes, &opt, &res).map_err(|_| {
        NexusError::Conversion("This drawing is damaged and cannot be read.".into())
    })?;
    let (w, h) = (tree.size().width(), tree.size().height());
    let long = w.max(h).max(1.0);
    let k = long.clamp(1024.0, 4096.0) / long;
    let (pw, ph) = (
        (w * k).round().max(1.0) as u32,
        (h * k).round().max(1.0) as u32,
    );
    let mut map = resvg::tiny_skia::Pixmap::new(pw, ph)
        .ok_or_else(|| NexusError::Conversion("This drawing is too large.".into()))?;
    resvg::render(
        &tree,
        resvg::tiny_skia::Transform::from_scale(pw as f32 / w, ph as f32 / h),
        &mut map.as_mut(),
    );
    Ok(DynamicImage::ImageRgba8(plain_pixels(&map)))
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /// The photo of a telephone held upright: its pixels lie on their side, and the file says how to turn them. An FFmpeg from before
    /// HEIC (Ubuntu 24.04 has one) says so in words, and that is all it can do.
    #[test]
    fn a_photo_of_an_iphone_opens_upright_with_its_details() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("IMG_0042.HEIC");
        std::fs::write(&file, include_bytes!("../../../../qa/fixtures/phone.heic")).unwrap();
        let pic = match open(&file) {
            Ok(p) => p,
            Err(e) => {
                let said = e.to_string();
                assert!(said.contains("Media Downloader puts") && !said.contains("moov"), "{said}");
                eprintln!("not tried: this FFmpeg does not know HEIC, or there is none");
                return;
            }
        };
        let img = pic.image.to_rgb8();
        assert_eq!(img.dimensions(), (600, 800));
        let near = |x: u32, y: u32, c: [u8; 3]| img.get_pixel(x, y).0.iter().zip(c).all(|(a, b)| a.abs_diff(b) < 8);
        assert!(near(20, 20, [220, 30, 30]) && near(580, 20, [30, 170, 60]) && near(20, 780, [40, 70, 220]) && near(580, 780, [240, 240, 240]));
        assert!(pic.exif.is_some_and(|x| x.windows(13).any(|w| w == b"Pretend Phone")));
        // For a picture of one's own in Home or NX COUNT, and as a picture that every window shows, without leaving anything behind.
        assert_eq!(taken(&file, 16_000).unwrap().to_rgb8().dimensions(), (600, 800));
        let staged = dir.path().join("Staging");
        std::fs::create_dir_all(&staged).unwrap();
        let copy = staged.join("abcd_IMG_0042.HEIC");
        std::fs::copy(&file, &copy).unwrap();
        let r = crate::photo::plain(&copy, &staged).unwrap();
        assert!(r["type"] == "image/jpeg" && r["data"].as_str().unwrap().len() > 4000 && !copy.exists());
        assert!(crate::photo::plain(&file, &staged).is_ok() && file.exists(), "a file that is not a copy stays where it is");
    }

    use image::{Rgba, RgbaImage};

    fn jpeg(w: u32, h: u32) -> Vec<u8> {
        let img = RgbImage::from_fn(w, h, |x, y| {
            image::Rgb([(x * 7) as u8, (y * 5) as u8, (x * y) as u8])
        });
        encode_jpeg(&img, 90).unwrap()
    }

    #[test]
    fn a_photo_cut_half_way_is_noticed_and_its_preview_does_not_hide_it() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("a.jpg");
        // A preview in the EXIF block, with an end of its own.
        let whole = jpeg_with_exif(jpeg(400, 300), &jpeg(40, 30));
        std::fs::write(&p, &whole).unwrap();
        assert!(!cut_short(&p));
        std::fs::write(&p, &whole[..whole.len() / 2]).unwrap();
        assert!(cut_short(&p));
        std::fs::write(&p, b"altro").unwrap();
        assert!(!cut_short(&p));
    }

    #[test]
    fn pictures_that_move_are_told_from_still_ones() {
        let d = tempfile::tempdir().unwrap();
        let frame = |n: u8| image::Frame::new(RgbaImage::from_pixel(8, 8, Rgba([n, 0, 0, 255])));
        for (n, moving) in [(1u8, false), (3, true)] {
            let p = d.path().join(format!("{n}.gif"));
            let mut e = image::codecs::gif::GifEncoder::new(std::fs::File::create(&p).unwrap());
            e.encode_frames((0..n).map(|k| frame(k * 60))).unwrap();
            drop(e);
            assert_eq!(moves(&p), moving, "{n} images");
        }
        let still = d.path().join("a.png");
        RgbaImage::new(4, 4).save(&still).unwrap();
        assert!(!moves(&still));
        // The same file with "acTL" after its header: two images, then one.
        let b = std::fs::read(&still).unwrap();
        for (count, moving) in [(2u32, true), (1, false)] {
            let mut c = b[..33].to_vec();
            c.extend_from_slice(&8u32.to_be_bytes());
            c.extend_from_slice(b"acTL");
            c.extend_from_slice(&count.to_be_bytes());
            c.extend_from_slice(&[0; 8]);
            c.extend_from_slice(&b[33..]);
            let p = d.path().join("m.png");
            std::fs::write(&p, c).unwrap();
            assert_eq!(moves(&p), moving);
        }
        std::fs::write(
            d.path().join("x"),
            b"RIFF\0\0\0\0WEBPVP8X\x0a\0\0\0\x02\0\0\0",
        )
        .unwrap();
        assert!(moves(&d.path().join("x")));
    }

    #[test]
    fn an_icon_with_an_ordinary_png_inside_opens() {
        let d = tempfile::tempdir().unwrap();
        let png = |side: u32, c: u8| {
            let mut b = std::io::Cursor::new(Vec::new());
            RgbImage::from_pixel(side, side, image::Rgb([c, 9, 9]))
                .write_to(&mut b, image::ImageFormat::Png)
                .unwrap();
            b.into_inner()
        };
        let (small, large) = (png(16, 10), png(256, 200));
        let mut ico = vec![0, 0, 1, 0, 2, 0];
        let mut at = 6 + 32;
        for (side, p) in [(16u8, &small), (0u8, &large)] {
            ico.extend_from_slice(&[side, side, 0, 0, 1, 0, 24, 0]);
            ico.extend_from_slice(&(p.len() as u32).to_le_bytes());
            ico.extend_from_slice(&(at as u32).to_le_bytes());
            at += p.len();
        }
        ico.extend_from_slice(&small);
        ico.extend_from_slice(&large);
        let p = d.path().join("a.ico");
        std::fs::write(&p, &ico).unwrap();
        let got = open(&p).unwrap().image;
        assert_eq!(
            (got.width(), got.to_rgb8().get_pixel(5, 5).0[0]),
            (256, 200)
        );
        // An address outside the file is not followed.
        ico[18 + 16] = 0xff;
        ico[19 + 16] = 0xff;
        ico[20 + 16] = 0xff;
        std::fs::write(&p, &ico).unwrap();
        assert!(open(&p).is_err());
    }

    #[test]
    fn a_bad_picture_is_told_without_the_words_of_the_decoder() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("a.png");
        let mut lie = b"\x89PNG\r\n\x1a\n\0\0\0\x0dIHDR".to_vec();
        lie.extend_from_slice(&[
            0, 0, 0xea, 0x60, 0, 0, 0xea, 0x60, 8, 6, 0, 0, 0, 0, 0, 0, 0,
        ]);
        for (b, word) in [
            (lie, "damaged"),
            (b"ciao".to_vec(), "not a picture"),
            (Vec::new(), "not a picture"),
        ] {
            std::fs::write(&p, b).unwrap();
            let said = open(&p).err().unwrap().to_string();
            assert!(said.contains(word) && !said.contains("CRC"), "{said}");
        }
    }

    /// A tiny EXIF block that only says how the camera was held.
    pub(crate) fn exif_turned(value: u8) -> Vec<u8> {
        let mut x = b"II*\0\x08\0\0\0\x01\0".to_vec();
        x.extend_from_slice(&[
            0x12, 0x01, 0x03, 0x00, 1, 0, 0, 0, value, 0, 0, 0, 0, 0, 0, 0,
        ]);
        x
    }

    #[test]
    fn a_photo_held_upright_stays_upright() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("a.jpg");
        let mut img = RgbImage::from_pixel(80, 60, image::Rgb([240, 240, 240]));
        for x in 0..80 {
            for y in 0..12 {
                img.put_pixel(x, y, image::Rgb([200, 20, 20]));
            }
        }
        let mut w = std::fs::File::create(&p).unwrap();
        let mut enc = JpegEncoder::new_with_quality(&mut w, 95);
        enc.set_exif_metadata(exif_turned(6)).unwrap();
        enc.encode_image(&img).unwrap();
        drop(w);

        let pic = open(&p).unwrap();
        assert_eq!(
            (pic.image.width(), pic.image.height()),
            (60, 80),
            "turned by 90 degrees"
        );
        let rgb = pic.image.to_rgb8();
        assert!(
            rgb.get_pixel(55, 40).0[1] < 90,
            "the red band is on the right"
        );
        assert!(rgb.get_pixel(5, 40).0[1] > 200);

        // Saved again with its metadata, it must not be turned a second time.
        let q = dir.path().join("b.jpg");
        write_jpeg(&pic.image, 90, pic.exif.as_deref(), &q).unwrap();
        let again = open(&q).unwrap();
        assert_eq!((again.image.width(), again.image.height()), (60, 80));
        assert!(again.exif.is_some(), "the rest of the metadata is kept");
    }

    #[test]
    fn a_jpeg_goes_into_a_pdf_unchanged_only_when_it_can() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("a.jpg");
        let img = DynamicImage::ImageRgb8(RgbImage::from_pixel(20, 10, image::Rgb([9, 99, 199])));
        write_jpeg(&img, 90, None, &p).unwrap();
        let plain = plain_jpeg(&p).unwrap();
        assert!(!plain.grey && plain.bytes == std::fs::read(&p).unwrap());
        write_jpeg(&img, 90, Some(&exif_turned(6)), &p).unwrap();
        assert!(plain_jpeg(&p).is_none(), "it has to be turned first");
        let back = jpeg_with_exif(std::fs::read(&p).unwrap(), &exif_turned(3));
        assert!(back.len() > 30 && back[3] == 0xE1);
        std::fs::write(&p, b"not a picture").unwrap();
        assert!(plain_jpeg(&p).is_none());
        assert_eq!(tiff_pages(&p), 1);
    }

    #[test]
    fn transparent_pixels_become_white_paper() {
        let mut img = RgbaImage::from_pixel(4, 4, Rgba([255, 0, 0, 0]));
        img.put_pixel(1, 1, Rgba([0, 0, 255, 255]));
        img.put_pixel(2, 2, Rgba([0, 0, 0, 128]));
        let d = DynamicImage::ImageRgba8(img);
        assert!(has_transparency(&d));
        let out = on_white(&d);
        assert_eq!(out.get_pixel(0, 0).0, [255, 255, 255]);
        assert_eq!(out.get_pixel(1, 1).0, [0, 0, 255]);
        assert!((120..=135).contains(&out.get_pixel(2, 2).0[0]));
    }

    #[test]
    fn a_wide_drawing_keeps_its_shape() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("a.svg");
        std::fs::write(&p, r##"<svg xmlns="http://www.w3.org/2000/svg" width="400" height="40"><rect width="400" height="40" fill="#0b5"/></svg>"##).unwrap();
        let img = draw_svg(&p).unwrap();
        assert_eq!((img.width(), img.height()), (1024, 102));
        assert_eq!(img.to_rgba8().get_pixel(500, 50).0, [0, 187, 85, 255]);
    }

    #[test]
    fn wide_gamut_colours_are_translated() {
        let p3 = moxcms::ColorProfile::new_display_p3().encode().unwrap();
        let mut img =
            DynamicImage::ImageRgb8(RgbImage::from_pixel(2, 2, image::Rgb([200, 100, 100])));
        to_srgb(&mut img, &p3);
        let c = img.to_rgb8().get_pixel(0, 0).0;
        assert!(
            c[0] > 205,
            "a P3 red is stronger than the same numbers in sRGB: {c:?}"
        );
        let srgb = moxcms::ColorProfile::new_srgb().encode().unwrap();
        let mut img =
            DynamicImage::ImageRgb8(RgbImage::from_pixel(2, 2, image::Rgb([200, 100, 100])));
        to_srgb(&mut img, &srgb);
        assert_eq!(img.to_rgb8().get_pixel(0, 0).0, [200, 100, 100]);
    }

    /// Three pages in one file, written by hand: every page has its own shade.
    #[test]
    fn every_page_of_a_scan_is_found() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("scan.tif");
        let (w, h) = (4u32, 2u32);
        let mut f = b"II*\0\0\0\0\0".to_vec();
        let mut hole = 4;
        for shade in [10u8, 120, 240] {
            let data = f.len() as u32;
            f.extend(vec![shade; (w * h) as usize]);
            let ifd = f.len() as u32;
            f[hole..hole + 4].copy_from_slice(&ifd.to_le_bytes());
            let tags: [(u16, u16, u32); 8] = [
                (256, 4, w),
                (257, 4, h),
                (258, 3, 8),
                (259, 3, 1),
                (262, 3, 1),
                (273, 4, data),
                (278, 4, h),
                (279, 4, w * h),
            ];
            f.extend((tags.len() as u16).to_le_bytes());
            for (tag, kind, v) in tags {
                f.extend(tag.to_le_bytes());
                f.extend(kind.to_le_bytes());
                f.extend(1u32.to_le_bytes());
                f.extend(v.to_le_bytes());
            }
            hole = f.len();
            f.extend([0u8; 4]);
        }
        std::fs::write(&p, f).unwrap();
        assert_eq!(tiff_pages(&p), 3);
        for (i, shade) in [10u8, 120, 240].iter().enumerate() {
            assert_eq!(
                open_page(&p, i).unwrap().image.to_luma8().get_pixel(1, 1).0[0],
                *shade
            );
        }
        assert!(open_page(&p, 3).is_err());
    }

    /// Test pictures made here: a photo-like scene, a screenshot with text-like edges, a drawing.
    fn samples() -> Vec<(&'static str, image::RgbImage)> {
        let photo = image::RgbImage::from_fn(640, 480, |x, y| {
            // Gentle grain like a phone camera, on smooth light and shadow.
            let n = (((x * 7919 + y * 104_729) % 7) as f32) - 3.0;
            let r = 120.0 + 80.0 * ((x as f32) / 90.0).sin() + n;
            let g = 100.0 + 60.0 * ((y as f32) / 70.0).cos() + n;
            let b = 140.0 + 50.0 * (((x + y) as f32) / 120.0).sin();
            image::Rgb([
                r.clamp(0.0, 255.0) as u8,
                g.clamp(0.0, 255.0) as u8,
                b.clamp(0.0, 255.0) as u8,
            ])
        });
        let shot = image::RgbImage::from_fn(800, 500, |x, y| {
            let text = (y % 18 < 11) && (x % 9 < 6) && (x / 90 % 3 != 2) && y > 60;
            if y < 48 {
                image::Rgb([30, 110, 230])
            } else if text {
                image::Rgb([30, 30, 34])
            } else {
                image::Rgb([248, 248, 250])
            }
        });
        let drawing = image::RgbImage::from_fn(500, 500, |x, y| {
            let d = (((x as i32 - 250).pow(2) + (y as i32 - 250).pow(2)) as f32).sqrt();
            if (d - 150.0).abs() < 6.0 {
                image::Rgb([220, 40, 60])
            } else if x.abs_diff(y) < 4 {
                image::Rgb([20, 20, 20])
            } else {
                image::Rgb([255, 255, 255])
            }
        });
        vec![("photo", photo), ("screenshot", shot), ("drawing", drawing)]
    }

    #[test]
    fn mozjpeg_is_smaller_at_the_same_quality() {
        for (name, img) in samples() {
            for q in [50u8, 68, 84] {
                let mut old = Vec::new();
                JpegEncoder::new_with_quality(&mut old, q)
                    .encode_image(&img)
                    .unwrap();
                let new = encode_jpeg(&img, q).unwrap();
                let decode = |b: &[u8]| image::load_from_memory(b).unwrap().to_rgb8();
                let (so, sn) = (ssim(&img, &decode(&old)), ssim(&img, &decode(&new)));
                println!(
                    "{name} q{q}: {} → {} bytes ({:.1}% smaller), SSIM {so:.4} → {sn:.4}",
                    old.len(),
                    new.len(),
                    100.0 * (1.0 - new.len() as f64 / old.len() as f64)
                );
                assert!(new.len() <= old.len(), "{name} q{q}: bigger than before");
                assert!(sn >= so - 0.01, "{name} q{q}: quality dropped");
            }
        }
    }

    #[test]
    fn oxipng_is_lossless_and_never_bigger() {
        for (name, img) in samples() {
            let mut old = Vec::new();
            PngEncoder::new_with_quality(&mut old, CompressionType::Best, FilterType::Adaptive)
                .write_image(
                    img.as_raw(),
                    img.width(),
                    img.height(),
                    image::ExtendedColorType::Rgb8,
                )
                .unwrap();
            let new = optimize_png(old.clone());
            println!("{name} png: {} → {} bytes", old.len(), new.len());
            assert!(new.len() <= old.len());
            assert_eq!(
                image::load_from_memory(&new).unwrap().to_rgb8(),
                img,
                "{name}: pixels changed"
            );
        }
        assert_eq!(optimize_png(b"not a png".to_vec()), b"not a png".to_vec());
    }
}

/// A picture from memory, turned the right way up. Nothing touches the disk. `most` is the
/// longest side that is accepted: a small file can unpack into an enormous picture.
pub(crate) fn from_memory(
    bytes: &[u8],
    most: u32,
) -> NexusResult<(DynamicImage, image::ImageFormat)> {
    let no = |m: &str| NexusError::Validation(m.into());
    let mut r = ImageReader::new(std::io::Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|_| no("This file is not a picture NEXUS can read."))?;
    let format = r.format().ok_or_else(|| {
        no("This file is not a picture NEXUS can read. Use JPG, PNG, WebP, GIF, BMP or TIFF.")
    })?;
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(most);
    limits.max_image_height = Some(most);
    limits.max_alloc = Some(768 * 1024 * 1024);
    r.limits(limits);
    let bad = |e: image::ImageError| match e {
        image::ImageError::Limits(_) => no("This picture has too many pixels."),
        _ => no("This picture is damaged and cannot be read."),
    };
    let mut dec = r.into_decoder().map_err(bad)?;
    let turn = dec.orientation().unwrap_or(Orientation::NoTransforms);
    let mut image = DynamicImage::from_decoder(dec).map_err(bad)?;
    image.apply_orientation(turn);
    Ok((image, format))
}
