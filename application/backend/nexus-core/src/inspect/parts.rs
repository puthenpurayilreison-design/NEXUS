//! The parts a picture file is made of. The reader looks into them, the cleaner leaves some out: both see the
//! same parts. Every length is checked against the end of the file, so a lie in it goes nowhere.

use std::ops::Range;

fn be16(b: &[u8], i: usize) -> Option<usize> {
    Some(u16::from_be_bytes(b.get(i..i + 2)?.try_into().ok()?) as usize)
}
pub fn be32(b: &[u8], i: usize) -> Option<usize> {
    Some(u32::from_be_bytes(b.get(i..i + 4)?.try_into().ok()?) as usize)
}
fn le32(b: &[u8], i: usize) -> Option<usize> {
    Some(u32::from_le_bytes(b.get(i..i + 4)?.try_into().ok()?) as usize)
}

/* ---------------------------------------------------------------- JPEG */

pub struct Seg {
    pub marker: u8,
    /// With the marker and the length.
    pub whole: Range<usize>,
    pub data: Range<usize>,
}
pub struct Jpeg {
    /// What comes before the picture itself.
    pub head: Vec<Seg>,
    /// From the first scan to the end mark, with it.
    pub scan: Range<usize>,
    pub ended: bool,
}
pub fn jpeg(b: &[u8]) -> Option<Jpeg> {
    if !b.starts_with(&[0xFF, 0xD8]) {
        return None;
    }
    let mut head = vec![];
    let mut i = 2;
    let sos = loop {
        // Any number of FF can stand before a marker.
        while b.get(i) == Some(&0xFF) && b.get(i + 1) == Some(&0xFF) {
            i += 1;
        }
        if *b.get(i)? != 0xFF {
            return None;
        }
        let marker = *b.get(i + 1)?;
        if marker == 0xD9 {
            return None;
        }
        if marker == 0x01 || (0xD0..=0xD7).contains(&marker) {
            i += 2;
            continue;
        }
        let len = be16(b, i + 2)?;
        let to = i + 2 + len;
        if len < 2 || to > b.len() {
            return None;
        }
        if marker == 0xDA {
            break i;
        }
        head.push(Seg {
            marker,
            whole: i..to,
            data: i + 4..to,
        });
        i = to;
    };
    // The picture: until the end mark, over every scan and table in between.
    let mut j = sos;
    let mut ended = false;
    while j + 1 < b.len() {
        if b[j] != 0xFF {
            j += 1;
            continue;
        }
        match b[j + 1] {
            0xD9 => {
                j += 2;
                ended = true;
                break;
            }
            0x00 | 0x01 | 0xD0..=0xD7 => j += 2,
            0xFF => j += 1,
            _ => match be16(b, j + 2) {
                Some(l) if l >= 2 && j + 2 + l <= b.len() => j += 2 + l,
                _ => {
                    j = b.len();
                }
            },
        }
    }
    Some(Jpeg {
        head,
        scan: sos..if ended { j } else { b.len() },
        ended,
    })
}

pub const EXIF: &[u8] = b"Exif\0\0";
pub const XMP: &[u8] = b"http://ns.adobe.com/xap/1.0/\0";
pub const XMP_MORE: &[u8] = b"http://ns.adobe.com/xmp/extension/\0";
pub const PHOTOSHOP: &[u8] = b"Photoshop 3.0\0";
pub const ICC: &[u8] = b"ICC_PROFILE\0";

/* ---------------------------------------------------------------- PNG and RIFF */

pub struct Chunk {
    pub name: [u8; 4],
    pub whole: Range<usize>,
    pub data: Range<usize>,
}
/// The chunks of a PNG, up to its end; and where that end is.
pub fn png(b: &[u8]) -> Option<(Vec<Chunk>, usize)> {
    if !b.starts_with(b"\x89PNG\r\n\x1a\n") {
        return None;
    }
    let mut out = vec![];
    let mut i = 8;
    while let Some(len) = be32(b, i) {
        let to = i.checked_add(12)?.checked_add(len)?;
        if to > b.len() {
            break;
        }
        let name = b[i + 4..i + 8].try_into().ok()?;
        out.push(Chunk {
            name,
            whole: i..to,
            data: i + 8..i + 8 + len,
        });
        i = to;
        if &name == b"IEND" {
            break;
        }
    }
    (!out.is_empty()).then_some((out, i))
}
/// The chunks of a RIFF file (WebP, WAV, AVI). Odd ones are followed by an empty byte.
pub fn riff(b: &[u8]) -> Option<Vec<Chunk>> {
    if !b.starts_with(b"RIFF") {
        return None;
    }
    let end = le32(b, 4)?.saturating_add(8).min(b.len());
    Some(riff_in(b, 12..end))
}
pub fn riff_in(b: &[u8], r: Range<usize>) -> Vec<Chunk> {
    let mut out = vec![];
    let mut i = r.start;
    while i + 8 <= r.end {
        let Some(len) = le32(b, i + 4) else { break };
        let Some(to) = (i + 8).checked_add(len).filter(|t| *t <= r.end) else { break };
        out.push(Chunk {
            name: b[i..i + 4].try_into().unwrap_or_default(),
            data: i + 8..to,
            whole: i..(to + (len & 1)).min(r.end),
        });
        i = to + (len & 1);
    }
    out
}

/* ---------------------------------------------------------------- GIF */

pub enum Gif {
    Comment,
    /// The name of the program it is for: `NETSCAPE2.0` says how often it repeats.
    App(String),
    Text,
    Picture,
    Control,
}
pub struct GifPart {
    pub is: Gif,
    pub whole: Range<usize>,
    /// The words or data, put together from their small pieces.
    pub data: Vec<u8>,
}
/// Where the parts begin, the parts, and where they end.
pub fn gif(b: &[u8]) -> Option<(usize, Vec<GifPart>, usize)> {
    if !b.starts_with(b"GIF8") || b.len() < 13 {
        return None;
    }
    let table = |flags: u8| if flags & 0x80 != 0 { 3usize << ((flags & 7) + 1) } else { 0 };
    let from = 13 + table(b[10]);
    let mut i = from;
    let mut out = vec![];
    let pieces = |mut i: usize| -> Option<(usize, Vec<u8>)> {
        let mut v = vec![];
        loop {
            let n = *b.get(i)? as usize;
            i += 1;
            if n == 0 {
                return Some((i, v));
            }
            v.extend_from_slice(b.get(i..i + n)?);
            i += n;
        }
    };
    while let Some(&mark) = b.get(i) {
        match mark {
            0x3B => {
                i += 1;
                break;
            }
            0x21 => {
                let label = *b.get(i + 1)?;
                let start = i;
                let (is, to, data) = match label {
                    0xFF => {
                        let n = *b.get(i + 2)? as usize;
                        let name = String::from_utf8_lossy(b.get(i + 3..i + 3 + n)?).into_owned();
                        let (to, d) = pieces(i + 3 + n)?;
                        (Gif::App(name), to, d)
                    }
                    0xFE => {
                        let (to, d) = pieces(i + 2)?;
                        (Gif::Comment, to, d)
                    }
                    0xF9 => {
                        let (to, d) = pieces(i + 2)?;
                        (Gif::Control, to, d)
                    }
                    _ => {
                        let (to, d) = pieces(i + 2)?;
                        (Gif::Text, to, d)
                    }
                };
                out.push(GifPart {
                    is,
                    whole: start..to,
                    data,
                });
                i = to;
            }
            0x2C => {
                let start = i;
                let at = i + 10 + table(*b.get(i + 9)?) + 1;
                let (to, _) = pieces(at)?;
                out.push(GifPart {
                    is: Gif::Picture,
                    whole: start..to,
                    data: vec![],
                });
                i = to;
            }
            _ => break,
        }
    }
    Some((from, out, i))
}

/* ---------------------------------------------------------------- boxes (HEIC, AVIF, MP4) */

pub struct Boxed {
    pub name: [u8; 4],
    pub whole: Range<usize>,
    pub data: Range<usize>,
}
pub fn boxes(b: &[u8], r: Range<usize>) -> Vec<Boxed> {
    let mut out = vec![];
    let mut i = r.start;
    while i + 8 <= r.end && out.len() < 20_000 {
        let Some(short) = be32(b, i) else { break };
        let (head, len) = match short {
            0 => (8, r.end - i),
            1 => {
                let Some(l) = b.get(i + 8..i + 16).and_then(|x| usize::try_from(u64::from_be_bytes(x.try_into().ok()?)).ok()) else { break };
                (16, l)
            }
            l => (8, l),
        };
        let Some(to) = i.checked_add(len).filter(|t| *t <= r.end && len >= head) else { break };
        out.push(Boxed {
            name: b[i + 4..i + 8].try_into().unwrap_or_default(),
            whole: i..to,
            data: i + head..to,
        });
        i = to;
    }
    out
}

/// Something stored in a HEIC or AVIF: its number, its kind, and where its bytes lie in the file.
pub struct Stored {
    pub id: u32,
    pub kind: [u8; 4],
    pub mime: String,
    pub at: Vec<Range<usize>>,
}
/// Where a HEIC or AVIF keeps what is said about the picture, in order: everything else in the file is the picture. `None` when a
/// text and a piece of the picture lie on each other.
pub fn about(b: &[u8]) -> Option<Vec<Range<usize>>> {
    let (text, picture): (Vec<Stored>, Vec<Stored>) = stored(b)?.into_iter().partition(|s| &s.kind == b"Exif" || (&s.kind == b"mime" && s.mime.contains("rdf+xml")));
    let mut out: Vec<Range<usize>> = text.into_iter().flat_map(|s| s.at).chain(boxes(b, 0..b.len()).into_iter().filter(|x| &x.name == b"uuid" && [&super::media::XMP_UUID[..], &[0xD8, 0xFE, 0xC3, 0xD6]].iter().any(|u| b[x.data.clone()].starts_with(u))).map(|x| x.whole)).collect();
    out.sort_by_key(|r| (r.start, r.end));
    (!picture.iter().flat_map(|s| &s.at).any(|p| out.iter().any(|t| p.start < t.end && t.start < p.end))).then_some(out)
}

/// `None` when the box says something this does not understand; then nothing in it is touched.
pub fn stored(b: &[u8]) -> Option<Vec<Stored>> {
    let meta = boxes(b, 0..b.len()).into_iter().find(|x| &x.name == b"meta")?;
    let inner = boxes(b, meta.data.start + 4..meta.data.end);
    let of = |n: &[u8; 4]| inner.iter().find(|x| &x.name == n);
    let (info, places) = (of(b"iinf")?, of(b"iloc")?);
    let idat = of(b"idat").map(|x| x.data.clone());
    let num = |i: usize, size: usize| -> Option<usize> { b.get(i..i + size)?.iter().try_fold(0usize, |a, x| a.checked_mul(256)?.checked_add(*x as usize)) };

    let mut out: Vec<Stored> = vec![];
    let v = *b.get(info.data.start)?;
    let from = info.data.start + 4 + if v == 0 { 2 } else { 4 };
    for e in boxes(b, from..info.data.end).iter().filter(|e| &e.name == b"infe") {
        let v = *b.get(e.data.start)?;
        if v < 2 {
            continue;
        }
        let wide = if v == 2 { 2 } else { 4 };
        let id = num(e.data.start + 4, wide)? as u32;
        let at = e.data.start + 4 + wide + 2;
        let kind: [u8; 4] = b.get(at..at + 4)?.try_into().ok()?;
        // Its name, then (for `mime`) what it holds; both end with a zero.
        let mut words = b.get(at + 4..e.data.end)?.split(|c| *c == 0).map(|w| String::from_utf8_lossy(w).into_owned());
        let _ = words.next();
        out.push(Stored {
            id,
            kind,
            mime: words.next().unwrap_or_default(),
            at: vec![],
        });
    }
    let d = places.data.start;
    let v = *b.get(d)?;
    let (sizes, sizes2) = (*b.get(d + 4)?, *b.get(d + 5)?);
    let (off, len, base, index) = ((sizes >> 4) as usize, (sizes & 15) as usize, (sizes2 >> 4) as usize, if v > 0 { (sizes2 & 15) as usize } else { 0 });
    let wide = if v < 2 { 2 } else { 4 };
    let count = num(d + 6, wide)?;
    let mut i = d + 6 + wide;
    for _ in 0..count.min(20_000) {
        let id = num(i, wide)? as u32;
        i += wide;
        let mut how = 0;
        if v > 0 {
            how = num(i, 2)? & 15;
            i += 2;
        }
        i += 2;
        let start = num(i, base)?;
        i += base;
        let n = num(i, 2)?;
        i += 2;
        let mut at = vec![];
        for _ in 0..n {
            i += index;
            let (o, l) = (num(i, off)?, num(i + off, len)?);
            i += off + len;
            let from = match how {
                0 => start.checked_add(o)?,
                1 => idat.as_ref()?.start.checked_add(start)?.checked_add(o)?,
                _ => return None,
            };
            let to = from.checked_add(l)?;
            if to > b.len() {
                return None;
            }
            at.push(from..to);
        }
        if let Some(s) = out.iter_mut().find(|s| s.id == id) {
            s.at = at;
        }
    }
    Some(out)
}
impl Stored {
    pub fn bytes(&self, b: &[u8]) -> Vec<u8> {
        self.at.iter().flat_map(|r| b[r.clone()].iter().copied()).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_length_that_lies_goes_nowhere() {
        assert!(jpeg(b"\xFF\xD8\xFF\xE1\xFF\xFFshort").is_none());
        assert!(jpeg(b"\xFF\xD8").is_none());
        assert!(png(b"\x89PNG\r\n\x1a\n\xFF\xFF\xFF\xFFIHDR").is_none());
        assert_eq!(riff(b"RIFF\xFF\xFF\xFF\xFFWEBPEXIF\xF0\xFF\xFF\xFF").unwrap().len(), 0);
        assert!(boxes(b"\0\0\0\x04meta", 0..8).is_empty());
        assert!(boxes(b"\0\0\0\x01meta\xFF\xFF\xFF\xFF\xFF\xFF\xFF\xFF", 0..16).is_empty());
        assert!(gif(b"GIF89a\0\0\0\0\0\0\0\x21\xFE\xFF").is_none());
        for n in 0..64usize {
            let junk: Vec<u8> = (0..200u32).map(|i| (i.wrapping_mul(2654435761).rotate_left(n as u32) >> 24) as u8).collect();
            let _ = (jpeg(&junk), png(&junk), riff(&junk), gif(&junk), stored(&junk));
        }
    }

    #[test]
    fn the_end_of_a_jpeg_is_found_over_every_scan() {
        // Two scans with a table in between, then something that was added behind the end.
        let mut b = b"\xFF\xD8\xFF\xFE\0\x04hi".to_vec();
        b.extend(b"\xFF\xDA\0\x02ab\xFF\0cd\xFF\xD0ef\xFF\xC4\0\x04xy\xFF\xDA\0\x02gh\xFF\xD9");
        let end = b.len();
        b.extend(b"extra");
        let j = jpeg(&b).unwrap();
        assert!(j.ended && j.scan.end == end);
        assert_eq!(&b[j.head[0].data.clone()], b"hi");
    }
}
