//! Taking data out of pictures. The picture itself is copied byte for byte: it is never drawn again.

use super::super::found::Sort;
use super::super::parts::{self, EXIF, Gif, ICC, PHOTOSHOP, XMP, XMP_MORE, be32};
use super::super::photo;
use super::super::tiff::{self, Choice, Of};
use super::super::{iptc, xmp};
use std::borrow::Cow;

/// What is worth saying about what was done.
pub type Says = Vec<String>;
pub fn say(s: &mut Says, t: &str) {
    if !s.iter().any(|x| x == t) {
        s.push(t.into());
    }
}

/// The lines newspapers write, without those that are chosen.
fn news(b: &[u8], c: &Choice) -> Vec<u8> {
    iptc::entries(b).iter().filter(|e| e.record != 2 || e.number == 0 || !c.takes(Ok(iptc::known(e.number).3))).flat_map(|e| b[e.whole.clone()].iter().copied()).collect()
}
/// What Photoshop keeps, without the small picture, the copies of the camera data, and the chosen lines.
fn photoshop(b: &[u8], c: &Choice) -> Vec<u8> {
    let mut out = vec![];
    for (id, d) in iptc::blocks(b) {
        let v = match id {
            0x0404 => {
                let v = news(&b[d], c);
                if v.is_empty() {
                    continue;
                }
                Cow::Owned(v)
            }
            0x0409 | 0x040C if c.has(Sort::Thumbnail) => continue,
            // Second copies of the camera data and of the XMP sheet, and the print of the lines above.
            0x0422 | 0x0424 | 0x0425 => continue,
            0x040F | 0x0409 | 0x040C | 0x03ED => Cow::Borrowed(&b[d]),
            _ if c.any(&[Sort::Hidden, Sort::Software]) => continue,
            _ => Cow::Borrowed(&b[d]),
        };
        out.extend(b"8BIM");
        out.extend(id.to_be_bytes());
        out.extend([0, 0]);
        out.extend((v.len() as u32).to_be_bytes());
        out.extend_from_slice(&v);
        if v.len() % 2 == 1 {
            out.push(0);
        }
    }
    out
}
fn blocks(tag: u16, b: &[u8], c: &Choice) -> Option<Vec<u8>> {
    let v = match tag {
        700 => xmp::left(&crate::documents::decode(b), c)?.into_bytes(),
        33723 => news(b, c),
        34377 => photoshop(b, c),
        _ => return None,
    };
    (!v.is_empty()).then_some(v)
}
/// Camera data without what is chosen; nothing when nothing is left. The way the picture is turned always stays.
fn camera(t: &[u8], c: &Choice) -> Option<Vec<u8>> {
    if c.whole() {
        return tiff::turn(t).filter(|v| *v > 1).map(tiff::only_turn);
    }
    let mut v = t.to_vec();
    tiff::strip(&mut v, c, Of::Photo, &|t, b| blocks(t, b, c))?;
    Some(v)
}

/// The sheet that leads to it, as Android writes it.
fn gain_sheet(len: usize) -> String {
    format!(
        "<?xpacket begin=\"\u{feff}\" id=\"W5M0MpCehiHzreSzNTczkc9d\"?><x:xmpmeta xmlns:x=\"adobe:ns:meta/\"><rdf:RDF xmlns:rdf=\"http://www.w3.org/1999/02/22-rdf-syntax-ns#\"><rdf:Description rdf:about=\"\" xmlns:hdrgm=\"http://ns.adobe.com/hdr-gain-map/1.0/\" xmlns:Container=\"http://ns.google.com/photos/1.0/container/\" xmlns:Item=\"http://ns.google.com/photos/1.0/container/item/\" hdrgm:Version=\"1.0\"><Container:Directory><rdf:Seq><rdf:li rdf:parseType=\"Resource\"><Container:Item Item:Semantic=\"Primary\" Item:Mime=\"image/jpeg\"/></rdf:li><rdf:li rdf:parseType=\"Resource\"><Container:Item Item:Semantic=\"GainMap\" Item:Mime=\"image/jpeg\" Item:Length=\"{len}\"/></rdf:li></rdf:Seq></Container:Directory></rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end=\"w\"?>"
    )
}
/// The list of the pictures in one file, for those that stay: (length of the first, lengths of the others).
fn many(first: usize, others: &[usize], at: usize) -> Vec<u8> {
    let n = 1 + others.len() as u32;
    let mut t = b"MM\0\x2A\0\0\0\x08\0\x03".to_vec();
    let mut e = |tag: u16, kind: u16, count: u32, v: [u8; 4]| {
        t.extend(tag.to_be_bytes());
        t.extend(kind.to_be_bytes());
        t.extend(count.to_be_bytes());
        t.extend(v);
    };
    e(0xB000, 7, 4, *b"0100");
    e(0xB001, 4, 1, n.to_be_bytes());
    e(0xB002, 7, n * 16, 50u32.to_be_bytes());
    t.extend([0; 4]);
    let mut from = first;
    for (i, len) in std::iter::once(first).chain(others.iter().copied()).enumerate() {
        t.extend(if i == 0 { 0x0003_0000u32 } else { 0 }.to_be_bytes());
        t.extend((len as u32).to_be_bytes());
        // Counted from where this list begins, except the first one.
        t.extend((if i == 0 { 0 } else { (from - at) as u32 }).to_be_bytes());
        t.extend([0; 4]);
        if i > 0 {
            from += len;
        }
    }
    t
}

fn segment(out: &mut Vec<u8>, marker: u8, d: &[&[u8]]) -> bool {
    let len: usize = d.iter().map(|x| x.len()).sum::<usize>() + 2;
    if len > 0xFFFF {
        return false;
    }
    out.extend([0xFF, marker]);
    out.extend((len as u16).to_be_bytes());
    d.iter().for_each(|x| out.extend_from_slice(x));
    true
}

pub fn jpeg(b: &[u8], c: &Choice, says: &mut Says) -> Option<Vec<u8>> {
    jpeg_in(b, c, says, 0)
}
fn jpeg_in(b: &[u8], c: &Choice, says: &mut Says, deep: u8) -> Option<Vec<u8>> {
    let j = parts::jpeg(b)?;
    // What lies behind the end: other pictures, films, whatever.
    let mut rest = &b[j.scan.end..];
    let mut behind: Vec<Vec<u8>> = vec![];
    let mut loose: &[u8] = &[];
    while !rest.is_empty() && deep == 0 {
        // Between two pictures there can be some empty bytes.
        let skip = rest.iter().take(64).take_while(|x| **x == 0).count();
        match parts::jpeg(&rest[skip..]).filter(|x| x.ended) {
            Some(x) => {
                let (one, more) = rest[skip..].split_at(x.scan.end);
                let hdr = photo::is_gain_map(one);
                if hdr || !c.any(&[Sort::Hidden, Sort::Thumbnail]) {
                    behind.push(jpeg_in(one, c, says, 1)?);
                } else {
                    say(says, "A second picture behind the photo was taken out.");
                }
                if hdr {
                    say(says, "The bright colours of the photo (HDR) stay: their data is in the file without anything about you.");
                }
                rest = more;
            }
            None => {
                loose = rest;
                break;
            }
        }
    }
    if !loose.is_empty() && c.has(Sort::Hidden) {
        if loose.windows(8).take(400_000).any(|w| &w[4..] == b"ftyp") {
            say(says, "The short film behind the photo was taken out.");
        }
        loose = &[];
    }
    let hdr = behind.iter().any(|x| photo::is_gain_map(x));

    let turned = j.head.iter().filter(|s| s.marker == 0xE1).find_map(|s| tiff::turn(b[s.data.clone()].strip_prefix(EXIF)?));
    let mut out = vec![0xFF, 0xD8];
    let mut list_at = None;
    let (mut exif_done, mut sheet_done) = (false, false);
    let mut own = |out: &mut Vec<u8>| {
        // Said once, in the place where cameras say it: before everything that is not JFIF.
        if !exif_done {
            exif_done = true;
            if c.whole() && let Some(v) = turned.filter(|v| *v > 1) {
                segment(out, 0xE1, &[EXIF, &tiff::only_turn(v)]);
            }
        }
    };
    for s in &j.head {
        let d = &b[s.data.clone()];
        if s.marker != 0xE0 {
            own(&mut out);
        }
        match s.marker {
            0xE0 if d.starts_with(b"JFIF\0") && c.has(Sort::Thumbnail) && d.len() > 14 => {
                segment(&mut out, 0xE0, &[&d[..12], &[0, 0]]);
            }
            0xE0 if d.starts_with(b"JFXX\0") && c.has(Sort::Thumbnail) => {}
            0xE1 if d.starts_with(EXIF) => {
                if !c.whole() && let Some(v) = camera(&d[EXIF.len()..], c) {
                    segment(&mut out, 0xE1, &[EXIF, &v]);
                }
            }
            0xE1 if d.starts_with(XMP) => {
                if hdr {
                    continue;
                }
                if !sheet_done && let Some(v) = xmp::left(&crate::documents::decode(&d[XMP.len()..]), c) {
                    segment(&mut out, 0xE1, &[XMP, v.as_bytes()]);
                }
                sheet_done = true;
            }
            0xE1 if d.starts_with(XMP_MORE) => {}
            0xE2 if d.starts_with(ICC) || d.starts_with(b"urn:iso:std:iso:ts:21496:-1") => out.extend_from_slice(&b[s.whole.clone()]),
            0xE2 if d.starts_with(b"MPF\0") => {
                if !behind.is_empty() && list_at.is_none() {
                    // Filled in at the end, when every length is known.
                    list_at = Some(out.len() + 8);
                    segment(&mut out, 0xE2, &[b"MPF\0", &many(0, &vec![0; behind.len()], 0)]);
                }
            }
            // The seal of provenance holds only for the picture it was made for.
            0xEB if d.starts_with(b"JP") => say(says, "The seal of provenance (C2PA) was taken out: it holds only for the picture as it was signed."),
            0xED if d.starts_with(PHOTOSHOP) => {
                let v = if c.whole() { vec![] } else { photoshop(&d[PHOTOSHOP.len()..], c) };
                if !v.is_empty() {
                    segment(&mut out, 0xED, &[PHOTOSHOP, &v]);
                }
            }
            // It says how the colours are kept: without it they come out wrong.
            0xEE if d.starts_with(b"Adobe") => out.extend_from_slice(&b[s.whole.clone()]),
            0xFE if c.has(Sort::Comment) => {}
            // Everything else that programs and older cameras keep: Canon wrote its first digital photos like this.
            0xE0..=0xEF if !d.starts_with(b"JFIF\0") && !d.starts_with(b"JFXX\0") && c.any(&[Sort::Hidden, Sort::Identifier]) => {}
            _ => out.extend_from_slice(&b[s.whole.clone()]),
        }
    }
    own(&mut out);
    if hdr {
        let len = behind.iter().find(|x| photo::is_gain_map(x)).map_or(0, Vec::len);
        let sheet = gain_sheet(len);
        let mut first = vec![];
        segment(&mut first, 0xE1, &[XMP, sheet.as_bytes()]);
        out.splice(2..2, first.iter().copied());
        list_at = list_at.map(|x| x + first.len());
    }
    out.extend_from_slice(&b[j.scan.clone()]);
    if !j.ended {
        out.extend([0xFF, 0xD9]);
    }
    if let Some(at) = list_at {
        let lens: Vec<usize> = behind.iter().map(Vec::len).collect();
        let t = many(out.len(), &lens, at);
        out[at..at + t.len()].copy_from_slice(&t);
    }
    behind.iter().for_each(|x| out.extend_from_slice(x));
    out.extend_from_slice(loose);
    Some(out)
}

pub fn crc(b: &[&[u8]]) -> u32 {
    let mut c = !0u32;
    for x in b.iter().flat_map(|x| x.iter()) {
        c ^= u32::from(*x);
        for _ in 0..8 {
            c = if c & 1 != 0 { 0xEDB8_8320 ^ (c >> 1) } else { c >> 1 };
        }
    }
    !c
}
fn chunk(out: &mut Vec<u8>, name: &[u8; 4], d: &[u8]) {
    out.extend((d.len() as u32).to_be_bytes());
    out.extend(name);
    out.extend_from_slice(d);
    out.extend(crc(&[name, d]).to_be_bytes());
}
pub fn png(b: &[u8], c: &Choice, says: &mut Says) -> Option<Vec<u8>> {
    let (list, end) = parts::png(b)?;
    let mut out = b[..8].to_vec();
    for k in &list {
        let d = &b[k.data.clone()];
        match &k.name {
            b"eXIf" => {
                if let Some(v) = camera(d, c) {
                    chunk(&mut out, b"eXIf", &v);
                }
            }
            b"tIME" if c.has(Sort::Time) => {}
            b"caBX" => say(says, "The seal of provenance (C2PA) was taken out: it holds only for the picture as it was signed."),
            b"tEXt" | b"zTXt" | b"iTXt" => {
                let key = String::from_utf8_lossy(&d[..d.iter().position(|x| *x == 0).unwrap_or(d.len())]).into_owned();
                if key == "XML:com.adobe.xmp" {
                    if let Some(v) = xmp::left(&photo::png_words(&k.name, d).unwrap_or_default(), c) {
                        let mut t = b"XML:com.adobe.xmp\0\0\0\0\0".to_vec();
                        t.extend(v.as_bytes());
                        chunk(&mut out, b"iTXt", &t);
                    }
                    continue;
                }
                // Camera data written as letters can hold everything.
                let goes = if key.to_ascii_lowercase().starts_with("raw profile type") { !c.remove.is_empty() } else { c.takes(Ok(photo::png_key(&key).2)) || c.whole() };
                if !goes {
                    out.extend_from_slice(&b[k.whole.clone()]);
                }
            }
            // The colours, the size of a dot and the steps of a moving picture stay; what nobody knows goes with everything else.
            n if n[0].is_ascii_uppercase() || matches!(n, b"tRNS" | b"cHRM" | b"gAMA" | b"iCCP" | b"sBIT" | b"sRGB" | b"cICP" | b"mDCV" | b"cLLI" | b"bKGD" | b"hIST" | b"pHYs" | b"sPLT" | b"acTL" | b"fcTL" | b"fdAT") || !c.any(&[Sort::Hidden, Sort::Software]) => out.extend_from_slice(&b[k.whole.clone()]),
            _ => {}
        }
    }
    if !c.has(Sort::Hidden) {
        out.extend_from_slice(&b[end..]);
    }
    Some(out)
}

pub fn webp(b: &[u8], c: &Choice, says: &mut Says) -> Option<Vec<u8>> {
    let mut out = b"RIFF\0\0\0\0WEBP".to_vec();
    let (mut exif, mut sheet) = (false, false);
    let put = |out: &mut Vec<u8>, name: &[u8; 4], d: &[u8]| {
        out.extend(name);
        out.extend((d.len() as u32).to_le_bytes());
        out.extend_from_slice(d);
        if d.len() % 2 == 1 {
            out.push(0);
        }
    };
    let mut flags = None;
    for k in parts::riff(b)? {
        let d = &b[k.data.clone()];
        match &k.name {
            b"VP8X" => {
                flags = Some(out.len() + 8);
                put(&mut out, &k.name, d);
            }
            b"EXIF" => {
                // The picture is turned by whoever shows it, so this one word stays here too.
                if let Some(v) = camera(d.strip_prefix(EXIF).unwrap_or(d), c) {
                    exif = true;
                    put(&mut out, b"EXIF", &v);
                }
            }
            b"XMP " => {
                if let Some(v) = xmp::left(&crate::documents::decode(d), c) {
                    sheet = true;
                    put(&mut out, b"XMP ", v.as_bytes());
                }
            }
            b"C2PA" => say(says, "The seal of provenance (C2PA) was taken out: it holds only for the picture as it was signed."),
            b"ICCP" | b"ANIM" | b"ANMF" | b"ALPH" | b"VP8 " | b"VP8L" => put(&mut out, &k.name, d),
            _ if c.has(Sort::Hidden) => {}
            _ => put(&mut out, &k.name, d),
        }
    }
    if let Some(at) = flags {
        out[at] = out[at] & !0x0C | if exif { 8 } else { 0 } | if sheet { 4 } else { 0 };
    }
    let n = (out.len() - 8) as u32;
    out[4..8].copy_from_slice(&n.to_le_bytes());
    Some(out)
}

pub fn gif(b: &[u8], c: &Choice) -> Option<Vec<u8>> {
    let (from, list, end) = parts::gif(b)?;
    let mut out = b[..from].to_vec();
    for p in &list {
        let goes = match &p.is {
            Gif::Comment => c.has(Sort::Comment),
            Gif::App(n) if n.starts_with("NETSCAPE") || n.starts_with("ANIMEXTS") || n.starts_with("ICCRGBG1") => false,
            // XMP in a GIF cannot be cut: it is all there or it is gone.
            Gif::App(n) if n.starts_with("XMP Data") => !c.remove.is_empty(),
            Gif::App(_) => c.any(&[Sort::Software, Sort::Hidden]),
            Gif::Text | Gif::Picture | Gif::Control => false,
        };
        if !goes {
            out.extend_from_slice(&b[p.whole.clone()]);
        }
    }
    out.push(0x3B);
    if !c.has(Sort::Hidden) {
        out.extend_from_slice(&b[end.min(b.len())..]);
    }
    Some(out)
}

/// HEIC and AVIF: every place in the file is written down somewhere else in it, so nothing moves. What goes becomes zeros.
pub fn heic(b: &[u8], c: &Choice, says: &mut Says) -> Option<Vec<u8>> {
    let mut out = b.to_vec();
    let mut put = |at: &[std::ops::Range<usize>], v: &[u8]| {
        let mut i = 0;
        for r in at {
            out[r.clone()].copy_from_slice(&v[i..i + r.len()]);
            i += r.len();
        }
    };
    for s in parts::stored(b)? {
        let mut v = s.bytes(b);
        match &s.kind {
            b"Exif" => {
                let skip = be32(&v, 0)?.checked_add(4)?;
                let t = v.get_mut(skip..)?;
                let from = if t.starts_with(EXIF) { EXIF.len() } else { 0 };
                let t = &mut t[from..];
                let turned = tiff::turn(t);
                tiff::strip(t, c, Of::Photo, &|k, x| blocks(k, x, c))?;
                if c.whole() {
                    // Not even the empty lists stay: only how it is turned, which is said a second time in the picture.
                    t.fill(0);
                    let one = tiff::only_turn(turned.unwrap_or(1));
                    t.get_mut(..one.len())?.copy_from_slice(&one);
                }
                put(&s.at, &v);
            }
            b"mime" if s.mime.contains("rdf+xml") => {
                let new = xmp::left(&crate::documents::decode(&v), c).map(String::into_bytes).filter(|n| n.len() <= v.len()).unwrap_or_else(|| b"<x:xmpmeta xmlns:x=\"adobe:ns:meta/\"/>".to_vec());
                let len = v.len();
                let mut new = if new.len() > len { vec![] } else { new };
                new.resize(len, b' ');
                put(&s.at, &new);
            }
            _ => {}
        }
    }
    for x in parts::boxes(b, 0..b.len()) {
        let sealed = &x.name == b"uuid" && b[x.data.clone()].starts_with(&[0xD8, 0xFE, 0xC3, 0xD6]);
        let sheet = &x.name == b"uuid" && b[x.data.clone()].starts_with(&super::super::media::XMP_UUID);
        if sealed || sheet {
            out[x.whole.start + 4..x.whole.start + 8].copy_from_slice(b"free");
            out[x.data.clone()].fill(0);
        }
        if sealed {
            say(says, "The seal of provenance (C2PA) was taken out: it holds only for the picture as it was signed.");
        }
    }
    Some(out)
}

pub fn tiff(b: &[u8], kind: &str, c: &Choice, says: &mut Says) -> Option<Vec<u8>> {
    let mut out = b.to_vec();
    // A DNG says everything about its colours in words everybody knows; the raw photos of the makers do not.
    let of = if matches!(kind, "tiff" | "dng") { Of::Tiff } else { Of::Raw };
    if of == Of::Raw && c.any(&[Sort::Device, Sort::Hidden, Sort::Identifier]) {
        say(says, "The brand, the model and the private notes of the maker stay in a raw photo: without them no program can develop it. To share it, make a JPEG of it first.");
    }
    tiff::strip(&mut out, c, of, &|t, x| blocks(t, x, c))?;
    // The small pictures of a raw photo are JPEGs, and can have data of their own: it becomes zeros where it is.
    let mut i = 0;
    while let Some(at) = out[i..].windows(4).position(|w| w[0] == 0xFF && w[1] == 0xD8 && w[2] == 0xFF && w[3] >= 0xDB).map(|p| p + i) {
        i = at + 4;
        let Some(j) = parts::jpeg(&out[at..]).filter(|j| j.ended) else { continue };
        i = at + j.scan.end;
        for s in j.head.iter().filter(|s| matches!(s.marker, 0xE1 | 0xED | 0xFE)) {
            let r = at + s.data.start..at + s.data.end;
            let d = &mut out[r];
            if d.starts_with(EXIF) {
                if tiff::strip(&mut d[EXIF.len()..], c, Of::Photo, &|t, x| blocks(t, x, c)).is_none() {
                    d.fill(0);
                }
            } else {
                d.fill(0);
            }
            say(says, "The small pictures inside the raw photo were cleaned too.");
        }
    }
    Some(out)
}
