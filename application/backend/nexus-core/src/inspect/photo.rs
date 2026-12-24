//! Pictures: what is written in them besides the picture. JPEG, PNG, WebP, GIF, HEIC, AVIF, TIFF and raw photos.

use super::found::{Fact, Found, Group, Sort, bytes_text};
use super::parts::{self, EXIF, Gif, ICC, PHOTOSHOP, XMP, XMP_MORE};
use super::{c2pa, exif, iptc, xmp};
use std::io::Read;

/// What programs that make pictures from words write into them, and what a watermark-free picture says about itself.
/// Only names that are written by the program itself, never guessed from how a picture looks.
pub const MAKERS: &[(&str, &str)] = &[
    ("stable diffusion", "Stable Diffusion"), ("comfyui", "ComfyUI"), ("automatic1111", "Stable Diffusion"), ("invokeai", "InvokeAI"), ("novelai", "NovelAI"), ("midjourney", "Midjourney"), ("dall-e", "DALL·E"), ("dall·e", "DALL·E"),
    ("openai", "OpenAI"), ("chatgpt", "ChatGPT"), ("gpt-4o", "ChatGPT"), ("adobe firefly", "Adobe Firefly"), ("firefly", "Adobe Firefly"), ("made with google ai", "Google AI"), ("imagen", "Google Imagen"), ("gemini", "Google Gemini"),
    ("bing image creator", "Bing Image Creator"), ("microsoft designer", "Microsoft Designer"), ("leonardo.ai", "Leonardo.Ai"), ("ideogram", "Ideogram"), ("flux.1", "FLUX"), ("black forest labs", "FLUX"), ("fooocus", "Fooocus"), ("swarmui", "SwarmUI"), ("draw things", "Draw Things"), ("playground ai", "Playground AI"), ("runway", "Runway"), ("grok", "Grok"), ("meta ai", "Meta AI"), ("seedream", "Seedream"), ("recraft", "Recraft"),
];

pub struct Read_ {
    /// How it says it was made by a machine, word for word, and where that is written.
    pub said: Vec<Fact>,
}

fn says(text: &str, source: &str, out: &mut Vec<Fact>) {
    let low = text.to_lowercase();
    for (mark, name) in MAKERS {
        // A whole word: "Pearl Runway" is a shoe.
        if low.match_indices(mark).any(|(i, m)| {
            let (a, b) = (low[..i].chars().next_back(), low[i + m.len()..].chars().next());
            !a.is_some_and(char::is_alphanumeric) && !b.is_some_and(char::is_alphanumeric)
        }) && !out.iter().any(|f| f.label == *name)
        {
            out.push(Fact {
                label: (*name).into(),
                value: text.chars().take(200).collect(),
                source: source.into(),
            });
        }
    }
}

fn profile(icc: &[u8], found: &mut Found) {
    // The name of the profile is the only part of it people know.
    let name = moxcms::ColorProfile::new_from_slice(icc).ok().and_then(|p| p.description.map(|d| match d {
        moxcms::ProfileText::PlainString(s) => s,
        moxcms::ProfileText::Localizable(l) => l.first().map(|x| x.value.clone()).unwrap_or_default(),
        moxcms::ProfileText::Description(d) => d.ascii_string,
    }));
    found.add("image.icc", Group::Image, "Colour profile", "ICC", name.filter(|n| !n.trim().is_empty()).unwrap_or_else(|| bytes_text(icc.len() as u64)), None);
}

pub fn size(w: u32, h: u32, found: &mut Found) {
    if w == 0 || h == 0 {
        return;
    }
    let mp = f64::from(w) * f64::from(h) / 1e6;
    found.say("image.size", Group::Image, "Dimensions", "pixels", format!("{w} × {h}"), Some(if mp >= 0.95 { format!("{mp:.1} megapixels") } else { format!("{:.0} thousand pixels", mp * 1000.0) }), None);
}

/// The quality a JPEG was saved with, from how coarse its first table is: the one everybody uses, scaled.
pub fn quality(table: &[u16; 64]) -> u8 {
    const STANDARD: u32 = 16 + 11 + 12 + 14 + 12 + 10 + 16 + 14 + 13 + 14 + 18 + 17 + 16 + 19 + 24 + 40 + 26 + 24 + 22 + 22 + 24 + 49 + 35 + 37 + 29 + 40 + 58 + 51 + 61 + 60 + 57 + 51 + 56 + 55 + 64 + 72 + 92 + 78 + 64 + 68 + 87 + 69 + 55 + 56 + 80 + 109 + 81 + 87 + 95 + 98 + 103 + 104 + 103 + 62 + 77 + 113 + 121 + 112 + 100 + 120 + 92 + 101 + 103 + 99;
    let scale = f64::from(table.iter().map(|x| u32::from(*x)).sum::<u32>()) * 100.0 / f64::from(STANDARD);
    let q = if scale <= 100.0 { (200.0 - scale) / 2.0 } else { 5000.0 / scale };
    q.round().clamp(1.0, 100.0) as u8
}

fn words_of(b: &[u8]) -> String {
    crate::documents::decode(b)
}
fn unzip(b: &[u8]) -> Option<Vec<u8>> {
    let mut out = vec![];
    // Eight megabytes of words are more than any picture has.
    flate2::read::ZlibDecoder::new(b).take(8 << 20).read_to_end(&mut out).ok()?;
    Some(out)
}

fn jpeg(b: &[u8], found: &mut Found, said: &mut Vec<Fact>) {
    let Some(j) = parts::jpeg(b) else {
        found.note("warn", "This JPEG is damaged: its parts cannot be followed to the end.");
        return;
    };
    let (mut icc, mut more): (Vec<(u8, &[u8])>, Vec<(usize, &[u8])>) = (vec![], vec![]);
    let mut seen_exif = false;
    for s in &j.head {
        let d = &b[s.data.clone()];
        match s.marker {
            0xE0..=0xEF if ![&b"JFIF\0"[..], b"JFXX\0", b"Exif\0", b"http://ns.adobe.com/x", ICC, b"MPF\0", b"JP", PHOTOSHOP, b"Adobe", b"urn:iso:std:iso:ts:21496"].iter().any(|n| d.starts_with(n)) => {
                // Blocks that programs keep for themselves, under a name of their own.
                let name: String = d.iter().take(24).take_while(|c| c.is_ascii_graphic()).map(|c| *c as char).collect();
                let old = d.get(6..14) == Some(b"HEAPJPGM");
                found.say(format!("jpeg.app{}.{name}", s.marker & 15), Group::Privacy, if old { "Data of the first digital Canon cameras" } else { "Data of a program" }, &format!("JPEG APP{}", s.marker & 15), if name.len() > 2 { format!("{name} ({})", bytes_text(d.len() as u64)) } else { bytes_text(d.len() as u64) }, old.then(|| "The name of the owner, the camera and the date can be in it".into()), Some(Sort::Hidden));
            }
            0xE0 if d.starts_with(b"JFIF\0") => {
                if d.len() > 13 && d[12] > 0 && d[13] > 0 {
                    found.add("jfif.thumbnail", Group::Privacy, "Small picture inside", "JFIF", format!("{} × {}", d[12], d[13]), Some(Sort::Thumbnail));
                }
            }
            0xE1 if d.starts_with(EXIF) && !seen_exif => {
                seen_exif = true;
                exif::read(d[EXIF.len()..].to_vec(), found);
            }
            0xE1 if d.starts_with(XMP) => {
                xmp::read(&words_of(&d[XMP.len()..]), found);
            }
            0xE1 if d.starts_with(XMP_MORE) => {
                // Forty-two bytes of name and place, then a piece of a sheet that was too long for one.
                if let Some(at) = parts::be32(d, XMP_MORE.len() + 36) {
                    more.push((at, d.get(XMP_MORE.len() + 40..).unwrap_or(&[])));
                }
            }
            0xE2 if d.starts_with(ICC) && d.len() > 14 => icc.push((d[12], &d[14..])),
            0xE2 if d.starts_with(b"MPF\0") => {
                found.add("jpeg.mpf", Group::Privacy, "More pictures in one file", "MPF", "The phone kept other versions of this photo behind it", Some(Sort::Hidden));
            }
            0xED if d.starts_with(PHOTOSHOP) => {
                let p = &d[PHOTOSHOP.len()..];
                for (id, r) in iptc::blocks(p) {
                    match id {
                        0x0404 => iptc::read(&p[r], found),
                        0x040C | 0x0409 => {
                            found.add("photoshop.thumbnail", Group::Privacy, "Small picture inside", "Photoshop 0x040C", bytes_text(r.len() as u64), Some(Sort::Thumbnail));
                        }
                        _ => {}
                    }
                }
            }
            0xFE => {
                let t = words_of(d);
                says(&t, "JPEG comment", said);
                found.add("jpeg.comment", Group::Image, "Comment", "JPEG COM", t, Some(Sort::Comment));
            }
            0xDB => {
                let (precision, id) = (d.first().copied().unwrap_or(0) >> 4, d.first().copied().unwrap_or(0) & 15);
                if id == 0 && precision == 0 && d.len() >= 65 {
                    let mut t = [0u16; 64];
                    for (i, x) in t.iter_mut().enumerate() {
                        *x = u16::from(d[1 + i]);
                    }
                    found.add("jpeg.quality", Group::Image, "Saved quality", "JPEG tables", format!("about {}%", quality(&t)), None);
                }
            }
            0xC0..=0xCF if !matches!(s.marker, 0xC4 | 0xC8 | 0xCC) && d.len() >= 6 => {
                let (h, w) = (u32::from(u16::from_be_bytes([d[1], d[2]])), u32::from(u16::from_be_bytes([d[3], d[4]])));
                size(w, h, found);
                found.add("image.bits", Group::Image, "Colour depth", "JPEG SOF", format!("{} bits, {} colour channel{}", d[0], d[5], if d[5] == 1 { "" } else { "s" }), None);
                if s.marker == 0xC2 {
                    found.add("jpeg.progressive", Group::Technical, "Compression", "JPEG SOF2", "Progressive: it is seen whole at once, and becomes sharper", None);
                }
            }
            _ => {}
        }
    }
    icc.sort_by_key(|x| x.0);
    if !icc.is_empty() {
        profile(&icc.iter().flat_map(|x| x.1.iter().copied()).collect::<Vec<_>>(), found);
    }
    more.sort_by_key(|x| x.0);
    if !more.is_empty() {
        let all: Vec<u8> = more.iter().flat_map(|x| x.1.iter().copied()).collect();
        // Depth maps and second pictures are hidden here as long lines of letters: they are named, not shown.
        let list = xmp::props(&words_of(&all));
        for p in list.iter().filter(|p| p.value.len() < 500) {
            let (label, group, sort) = xmp::known(&p.path);
            found.add(format!("xmp.{}", p.path), group, label, &format!("XMP {}", p.path), p.value.clone(), sort);
        }
        if let Some(big) = list.iter().find(|p| p.value.len() >= 500) {
            found.add("xmp.more", Group::Privacy, "Data hidden in the photo", &format!("XMP {}", big.path), bytes_text(all.len() as u64), Some(Sort::Hidden));
        }
    }
    if !j.ended {
        found.note("warn", "This photo is cut short: its end is missing.");
    }
    let rest = &b[j.scan.end..];
    if rest.len() > 32 && is_gain_map(rest) && parts::jpeg(rest).is_some_and(|x| x.ended && rest.len() - x.scan.end < 64) {
        found.add("jpeg.hdr", Group::Image, "Second picture for bright screens (HDR)", "gain map", bytes_text(rest.len() as u64), None);
        found.fields.iter_mut().filter(|f| f.id.starts_with("xmp.Container:Directory")).for_each(|f| {
            f.sort = None;
            f.group = Group::Image;
        });
    } else if rest.len() > 32 {
        let film = rest.windows(8).take(200_000).any(|w| &w[4..] == b"ftyp");
        let what = if film { "A short film (motion photo)" } else if rest.windows(3).take(200_000).any(|w| w == b"\xFF\xD8\xFF") { "Another picture" } else { "Data that does not belong to the picture" };
        found.say("jpeg.behind", Group::Privacy, "Behind the end of the photo", "after EOI", bytes_text(rest.len() as u64), Some(what.into()), Some(Sort::Hidden));
        if film {
            found.note("warn", "There is a short film behind this photo. Whoever gets the file gets the film, with its sound.");
        }
    }
}

fn png(b: &[u8], found: &mut Found, said: &mut Vec<Fact>) {
    let Some((chunks, end)) = parts::png(b) else {
        found.note("warn", "This PNG is damaged.");
        return;
    };
    for c in &chunks {
        let d = &b[c.data.clone()];
        match &c.name {
            b"IHDR" if d.len() >= 13 => {
                size(u32::from_be_bytes([d[0], d[1], d[2], d[3]]), u32::from_be_bytes([d[4], d[5], d[6], d[7]]), found);
                let kind = match d[9] {
                    0 => "grey",
                    2 => "colour",
                    3 => "up to 256 colours",
                    4 => "grey with transparency",
                    _ => "colour with transparency",
                };
                found.add("image.bits", Group::Image, "Colour depth", "PNG IHDR", format!("{} bits, {kind}", d[8]), None);
            }
            b"eXIf" => {
                exif::read(d.to_vec(), found);
            }
            b"iCCP" => {
                if let Some(z) = d.iter().position(|x| *x == 0).and_then(|i| unzip(d.get(i + 2..)?)) {
                    profile(&z, found);
                }
            }
            b"tIME" if d.len() >= 7 => {
                let t = format!("{:04}-{:02}-{:02}T{:02}:{:02}:{:02}Z", u16::from_be_bytes([d[0], d[1]]), d[2], d[3], d[4], d[5], d[6]);
                found.add("png.time", Group::Technical, "Changed", "PNG tIME", &t, Some(Sort::Time));
                if let Some(k) = super::found::key_date(super::found::When::Modified, &t, "PNG tIME") {
                    found.date(k);
                }
            }
            b"tEXt" | b"zTXt" | b"iTXt" => {
                let Some(z) = d.iter().position(|x| *x == 0) else { continue };
                let key = words_of(&d[..z]);
                let value = png_words(&c.name, d).unwrap_or_default();
                text(&key, value, found, said);
            }
            _ => {}
        }
    }
    if b.len() - end > 32 {
        found.say("png.behind", Group::Privacy, "Behind the end of the picture", "after IEND", bytes_text((b.len() - end) as u64), Some("Data that does not belong to the picture".into()), Some(Sort::Hidden));
    }
}

/// The words in a chunk of text, however they are packed.
pub fn png_words(name: &[u8; 4], d: &[u8]) -> Option<String> {
    let z = d.iter().position(|x| *x == 0)?;
    let value = match name {
        b"tEXt" => encoding_rs::mem::decode_latin1(&d[z + 1..]).into_owned(),
        b"zTXt" => encoding_rs::mem::decode_latin1(&unzip(d.get(z + 2..)?)?).into_owned(),
        _ => {
            // Packed or not, how, then two more words (language, name), then the text.
            let mut rest = d.get(z + 3..)?.splitn(3, |x| *x == 0).skip(2);
            let raw = rest.next()?;
            return Some(words_of(&if d.get(z + 1) == Some(&1) { unzip(raw)? } else { raw.to_vec() }));
        }
    };
    // Some programs write UTF-8 where only Latin letters are foreseen.
    if value.chars().any(|c| c as u32 > 127) {
        let raw: Vec<u8> = value.chars().map(|c| c as u32 as u8).collect();
        return Some(String::from_utf8(raw).unwrap_or(value));
    }
    Some(value)
}

/// What a line of words in a PNG is, by its name.
pub fn png_key(key: &str) -> (&'static str, Group, Option<Sort>) {
    match key.to_ascii_lowercase().as_str() {
        "title" => ("Title", Group::Image, Some(Sort::Comment)),
        "author" | "artist" => ("Author", Group::Privacy, Some(Sort::Author)),
        "copyright" => ("Copyright", Group::Privacy, Some(Sort::Author)),
        "software" => ("Software", Group::Technical, Some(Sort::Software)),
        "creation time" | "date:create" | "date:modify" | "date:timestamp" => ("Date", Group::Technical, Some(Sort::Time)),
        "source" => ("Source", Group::Technical, Some(Sort::Software)),
        "comment" | "description" => ("Description", Group::Image, Some(Sort::Comment)),
        // Written by programs that make pictures from words: everything that was asked, and how.
        "parameters" | "prompt" | "workflow" | "dream" | "sd-metadata" | "invokeai_metadata" | "generation_data" | "sui_image_params" => ("What the program was asked for", Group::Privacy, Some(Sort::Hidden)),
        _ => ("Words in the file", Group::Technical, Some(Sort::Comment)),
    }
}

/// One line of words in a PNG, by its name.
fn text(key: &str, value: String, found: &mut Found, said: &mut Vec<Fact>) {
    let low = key.to_ascii_lowercase();
    if key == "XML:com.adobe.xmp" {
        xmp::read(&value, found);
        return;
    }
    if low.starts_with("raw profile type") {
        // Hexadecimal, after its name and its length.
        let hex: String = value.lines().skip(3).collect::<String>().chars().filter(char::is_ascii_hexdigit).collect();
        if let Ok(raw) = hex::decode(&hex[..hex.len() & !1]) {
            if low.ends_with("exif") || low.ends_with("app1") {
                exif::read(raw.strip_prefix(EXIF).unwrap_or(&raw).to_vec(), found);
            } else if low.ends_with("iptc") {
                iptc::blocks(&raw).iter().filter(|x| x.0 == 0x0404).for_each(|x| iptc::read(&raw[x.1.clone()], found));
            } else if low.ends_with("xmp") {
                xmp::read(&words_of(&raw), found);
            }
        }
        return;
    }
    let (label, group, sort) = png_key(key);
    let by = match low.as_str() {
        "parameters" if value.contains("Steps:") && value.contains("Sampler") => Some("Stable Diffusion"),
        "workflow" | "prompt" if value.trim_start().starts_with('{') && (value.contains("class_type") || value.contains("\"nodes\"")) => Some("ComfyUI"),
        "invokeai_metadata" | "sd-metadata" | "dream" => Some("InvokeAI"),
        "sui_image_params" => Some("SwarmUI"),
        _ => None,
    };
    if let Some(name) = by {
        said.push(Fact {
            label: name.into(),
            value: value.chars().take(200).collect(),
            source: format!("PNG {key}"),
        });
    } else if low != "xml:com.adobe.xmp" {
        says(&value, &format!("PNG {key}"), said);
    }
    if sort == Some(Sort::Author) {
        found.author(label, &value, &format!("PNG {key}"));
    }
    if low == "software" {
        found.device("Software", &value, "PNG Software");
    }
    found.add(format!("png.{low}"), group, label, &format!("PNG {key}"), value, sort);
}

fn webp(b: &[u8], found: &mut Found) {
    for c in parts::riff(b).unwrap_or_default() {
        let d = &b[c.data.clone()];
        match &c.name {
            b"EXIF" => {
                exif::read(d.strip_prefix(EXIF).unwrap_or(d).to_vec(), found);
            }
            b"XMP " => {
                xmp::read(&words_of(d), found);
            }
            b"ICCP" => profile(d, found),
            b"ANIM" => {
                found.add("webp.anim", Group::Image, "Moves", "WebP ANIM", "Yes, it is an animation", None);
            }
            b"VP8L" => {
                found.add("webp.how", Group::Technical, "Compression", "WebP VP8L", "Without loss", None);
            }
            b"VP8 " => {
                found.add("webp.how", Group::Technical, "Compression", "WebP VP8", "With loss, like a JPEG", None);
            }
            _ => {}
        }
    }
}

fn gif(b: &[u8], found: &mut Found, said: &mut Vec<Fact>) {
    if b.len() > 10 {
        size(u32::from(u16::from_le_bytes([b[6], b[7]])), u32::from(u16::from_le_bytes([b[8], b[9]])), found);
    }
    let Some((_, list, _)) = parts::gif(b) else {
        found.note("warn", "This GIF is damaged.");
        return;
    };
    let n = list.iter().filter(|p| matches!(p.is, Gif::Picture)).count();
    found.add("gif.frames", Group::Image, "Pictures in it", "GIF", if n == 1 { "One, it does not move".into() } else { format!("{n}, one after the other") }, None);
    for p in &list {
        match &p.is {
            Gif::Comment => {
                let t = words_of(&p.data);
                says(&t, "GIF comment", said);
                found.add("gif.comment", Group::Image, "Comment", "GIF comment", t, Some(Sort::Comment));
            }
            Gif::App(name) if name.starts_with("XMP Data") => {}
            Gif::App(name) if !name.starts_with("NETSCAPE") && !name.starts_with("ANIMEXTS") && !name.starts_with("ICCRGBG1") => {
                found.add("gif.app", Group::Technical, "Data of a program", "GIF application", name.clone(), Some(Sort::Software));
            }
            _ => {}
        }
    }
}

fn heic(b: &[u8], found: &mut Found) {
    // Every picture in it has its size in a box of its own; the largest one is the photo.
    let mut best = (0u32, 0u32);
    let mut i = 0;
    while let Some(at) = b.get(i..b.len().min(4 << 20)).and_then(|s| s.windows(4).position(|w| w == b"ispe")).map(|p| p + i) {
        if let (Some(w), Some(h)) = (parts::be32(b, at + 8), parts::be32(b, at + 12))
            && w < 100_000
            && h < 100_000
            && w * h > best.0 as usize * best.1 as usize
        {
            best = (w as u32, h as u32);
        }
        i = at + 4;
    }
    size(best.0, best.1, found);
    let Some(list) = parts::stored(b) else {
        found.note("info", "What is stored next to this photo is written in a way NEXUS does not know.");
        return;
    };
    for s in &list {
        match &s.kind {
            b"Exif" => {
                let d = s.bytes(b);
                // Four bytes say how far the data is from here.
                let skip = parts::be32(&d, 0).unwrap_or(0) + 4;
                if let Some(t) = d.get(skip..) {
                    exif::read(t.strip_prefix(EXIF).unwrap_or(t).to_vec(), found);
                }
            }
            b"mime" if s.mime.contains("rdf+xml") => {
                xmp::read(&words_of(&s.bytes(b)), found);
            }
            _ => {}
        }
    }
    let pictures = list.iter().filter(|s| matches!(&s.kind, b"hvc1" | b"av01" | b"grid")).count();
    if pictures > 0 {
        found.add("heic.items", Group::Technical, "Stored pictures and tiles", "HEIF iinf", pictures.to_string(), None);
    }
}

/// Photoshop: a head, the colours, and then the same blocks a JPEG of Photoshop has.
fn psd(b: &[u8], found: &mut Found) {
    if let (Some(h), Some(w)) = (parts::be32(b, 14), parts::be32(b, 18)) {
        size(w as u32, h as u32, found);
        found.add("image.bits", Group::Image, "Colour depth", "PSD header", format!("{} bits, {} colour channels", u16::from_be_bytes([b[22], b[23]]), u16::from_be_bytes([b[12], b[13]])), None);
    }
    let Some(at) = parts::be32(b, 26).and_then(|n| n.checked_add(30)) else { return };
    let Some(r) = parts::be32(b, at).and_then(|n| b.get(at + 4..(at + 4).checked_add(n)?)) else { return };
    for (id, d) in iptc::blocks(r) {
        let v = &r[d];
        match id {
            0x0404 => iptc::read(v, found),
            0x0422 => {
                exif::read(v.to_vec(), found);
            }
            0x0424 => {
                xmp::read(&words_of(v), found);
            }
            0x040F => profile(v, found),
            0x0409 | 0x040C => {
                found.add("photoshop.thumbnail", Group::Privacy, "Small picture inside", "Photoshop 0x040C", bytes_text(v.len() as u64), Some(Sort::Thumbnail));
                found.preview = found.preview.take().or_else(|| small_picture(v).map(as_url));
            }
            _ => {}
        }
    }
}

/// JPEG XL and JPEG 2000 are boxes, like a HEIC, with simpler names.
fn boxed(b: &[u8], found: &mut Found) {
    const EXIF_ID: [u8; 16] = *b"JpgTiffExif->JP2";
    for x in parts::boxes(b, 0..b.len()) {
        let d = &b[x.data.clone()];
        match &x.name {
            b"Exif" => {
                if let Some(t) = d.get(4 + parts::be32(d, 0).unwrap_or(0)..) {
                    exif::read(t.to_vec(), found);
                }
            }
            b"xml " => {
                xmp::read(&words_of(d), found);
            }
            b"brob" => {
                found.add("jxl.packed", Group::Privacy, "Data packed inside", "JXL brob", bytes_text(d.len() as u64), Some(Sort::Hidden));
            }
            b"uuid" if d.starts_with(&EXIF_ID) => {
                exif::read(d[16..].to_vec(), found);
            }
            b"uuid" if d.starts_with(&super::media::XMP_UUID) => {
                xmp::read(&words_of(&d[16..]), found);
            }
            b"jp2h" => {
                if let Some(h) = parts::boxes(b, x.data.clone()).iter().find(|y| &y.name == b"ihdr").map(|y| y.data.start)
                    && let (Some(hh), Some(w)) = (parts::be32(b, h), parts::be32(b, h + 4))
                {
                    size(w as u32, hh as u32, found);
                }
            }
            _ => {}
        }
    }
}

/// TIFF, and the raw photos that are a TIFF inside. Two of them only have another first word.
fn tiff(mut b: Vec<u8>, found: &mut Found) {
    if b.starts_with(b"IIRO") || b.starts_with(b"IIU\0") {
        b[2] = 0x2A;
        b[3] = 0;
    }
    let Some(e) = exif::read(b, found) else { return };
    // In a TIFF the second list is another page, and in a raw photo the picture programs show first: neither can be spared.
    let raw = found.kind.id != "tiff";
    if let Some(f) = found.fields.iter_mut().find(|f| f.id == "exif.thumbnail") {
        f.group = Group::Image;
        f.sort = None;
        (f.label, f.value) = if raw { ("Picture for quick viewing".into(), "Raw programs show it before the photo is developed".into()) } else { ("More pages".into(), "This TIFF has more than one picture".into()) };
    }
    for f in e.fields().filter(|f| f.ifd_num == ::exif::In::PRIMARY && f.tag.context() == ::exif::Context::Tiff) {
        let raw = match &f.value {
            ::exif::Value::Byte(b) | ::exif::Value::Undefined(b, _) => b.clone(),
            ::exif::Value::Long(l) => l.iter().flat_map(|x| x.to_be_bytes()).collect(),
            _ => continue,
        };
        match f.tag.number() {
            700 => {
                xmp::read(&words_of(&raw), found);
            }
            33723 => iptc::read(&raw, found),
            34377 => iptc::blocks(&raw).iter().filter(|x| x.0 == 0x0404).for_each(|x| iptc::read(&raw[x.1.clone()], found)),
            34675 => profile(&raw, found),
            _ => {}
        }
    }
    let of = |t| e.get_field(t, ::exif::In::PRIMARY).and_then(|f| f.value.get_uint(0)).unwrap_or(0);
    // The first picture of a raw photo is a small one: the size of the photo is with the camera data.
    let (w, h) = (of(::exif::Tag::PixelXDimension).max(of(::exif::Tag::ImageWidth)), of(::exif::Tag::PixelYDimension).max(of(::exif::Tag::ImageLength)));
    size(w, h, found);
}

/// The JPEG a raw photo, or a HEIC, keeps for quick looking.
pub fn small_picture(b: &[u8]) -> Option<Vec<u8>> {
    let b = &b[..b.len().min(24 << 20)];
    let mut best: Option<&[u8]> = None;
    let mut i = 0;
    while let Some(at) = b[i..].windows(3).position(|w| w == b"\xFF\xD8\xFF").map(|p| p + i) {
        if let Some(j) = parts::jpeg(&b[at..]).filter(|j| j.ended) {
            let p = &b[at..at + j.scan.end];
            // Large enough to be seen, small enough to be sent to the page.
            if p.len() < 3 << 20 && p.len() > best.map_or(3000, <[u8]>::len) {
                best = Some(p);
            }
            i = at + j.scan.end;
        } else {
            i = at + 3;
        }
        if i + 3 > b.len() {
            break;
        }
    }
    let p = best?;
    // Without the data of the camera: the page only shows it.
    let img = image::load_from_memory(p).ok()?;
    let img = if img.width().max(img.height()) > 720 { img.thumbnail(720, 720) } else { img };
    let mut out = std::io::Cursor::new(vec![]);
    img.to_rgb8().write_to(&mut out, image::ImageFormat::Jpeg).ok()?;
    Some(out.into_inner())
}

/// A picture behind the picture that makes it brighter on screens that can (HDR). It belongs to the photo.
pub fn is_gain_map(b: &[u8]) -> bool {
    let head = &b[..b.len().min(256 << 10)];
    let has = |s: &[u8]| head.windows(s.len()).any(|w| w == s);
    has(b"hdr-gain-map/1.0") || has(b"HDRGainMap") || has(b"urn:iso:std:iso:ts:21496:-1")
}

/// Does this picture, kept inside a document, still say something about somebody?
pub fn tells(b: &[u8]) -> bool {
    let kind = if b.starts_with(b"\xFF\xD8\xFF") { "jpeg" } else if b.starts_with(b"\x89PNG") { "png" } else { return false };
    let mut f = Found::new("", "", 0, super::kind::UNKNOWN, true);
    f.kind.id = kind;
    read(b.to_vec(), &mut f);
    f.fields.iter().any(|x| x.sort.is_some())
}

pub fn read(b: Vec<u8>, found: &mut Found) -> Read_ {
    let mut said = vec![];
    found.seal = c2pa::find(&b).and_then(|_| c2pa::read(&b));
    match found.kind.id {
        "jpeg" => jpeg(&b, found, &mut said),
        "png" => png(&b, found, &mut said),
        "webp" => webp(&b, found),
        "gif" => gif(&b, found, &mut said),
        "heic" | "avif" => heic(&b, found),
        "psd" => psd(&b, found),
        "jxl" | "jp2" => boxed(&b, found),
        "tiff" | "cr2" | "nef" | "arw" | "dng" | "pef" | "srw" | "orf" | "rw2" => {
            found.preview = small_picture(&b).map(as_url);
            // Panasonic keeps the data of the camera only in the JPEG it puts beside the raw picture.
            if found.kind.id == "rw2"
                && let Some(at) = b.windows(4).position(|w| w[0] == 0xFF && w[1] == 0xD8 && w[2] == 0xFF && w[3] == 0xE1)
                && let Some(s) = parts::jpeg(&b[at..]).and_then(|j| j.head.into_iter().find(|s| s.marker == 0xE1))
                && let Some(t) = b[at..][s.data].strip_prefix(EXIF)
            {
                exif::read(t.to_vec(), found);
            }
            tiff(b, found);
        }
        "raf" => {
            found.preview = small_picture(&b).map(as_url);
            // The JPEG in front of the raw data has everything the camera wrote.
            if let Some(at) = parts::be32(&b, 84).filter(|a| *a < b.len()) {
                jpeg(&b[at..], found, &mut said);
                found.fields.retain(|f| f.id != "jpeg.behind");
                found.notes.clear();
            }
        }
        "cr3" => {
            found.preview = small_picture(&b).map(as_url);
            // Four boxes, each a TIFF of its own, deep in the first one.
            for name in [b"CMT1", b"CMT2", b"CMT4"] {
                if let Some(at) = b[..b.len().min(2 << 20)].windows(4).position(|w| w == name) {
                    let len = at.checked_sub(4).and_then(|i| parts::be32(&b, i)).unwrap_or(0);
                    if let Some(t) = b.get(at + 4..(at - 4).saturating_add(len)) {
                        cr3(name, t.to_vec(), found);
                    }
                }
            }
        }
        _ => {}
    }
    for f in &found.fields {
        if matches!(f.sort, Some(Sort::Software)) || f.id == "xmp.photoshop:Credit" || f.id == "iptc.110" || f.id.starts_with("exif.tiff.010e") || f.id == "xmp.dc:description" {
            says(&f.value, &f.name, &mut said);
        }
    }
    Read_ { said }
}

/// In a CR3 the camera data is in the second box and the place in the fourth, without the first one that would say so.
fn cr3(name: &[u8; 4], t: Vec<u8>, found: &mut Found) {
    if name == b"CMT1" {
        exif::read(t, found);
        return;
    }
    // As a TIFF whose first list only points to this one.
    let le = t.starts_with(b"II");
    let (p16, p32) = (|v: u16| if le { v.to_le_bytes() } else { v.to_be_bytes() }, |v: u32| if le { v.to_le_bytes() } else { v.to_be_bytes() });
    let Some(first) = t.get(4..8).map(|x| if le { u32::from_le_bytes(x.try_into().unwrap_or_default()) } else { u32::from_be_bytes(x.try_into().unwrap_or_default()) }) else { return };
    let at = t.len() as u32;
    let mut out = t;
    out[4..8].copy_from_slice(&p32(at));
    out.extend(p16(1));
    out.extend(p16(if name == b"CMT2" { 0x8769 } else { 0x8825 }));
    out.extend(p16(4));
    out.extend(p32(1));
    out.extend(p32(first));
    out.extend(p32(0));
    exif::read(out, found);
}

pub fn as_url(b: Vec<u8>) -> String {
    use base64::Engine;
    format!("data:image/jpeg;base64,{}", base64::engine::general_purpose::STANDARD.encode(b))
}
