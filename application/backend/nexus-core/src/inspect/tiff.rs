//! Takes fields out of a block of camera data (EXIF, or a TIFF and the raw photos made like one) without moving
//! anything else: the entry disappears from its list and its bytes become zeros. So a picture inside a TIFF, the
//! notes of a maker and every number that points somewhere stay right.

use super::exif::sort_of;
use super::found::Sort;
use exif::Context;
use std::collections::BTreeSet;
use std::ops::Range;

/// What is to be taken out.
#[derive(Debug, Clone, Default)]
pub struct Choice {
    pub remove: BTreeSet<Sort>,
}
pub const EVERY: [Sort; 11] = [Sort::Location, Sort::Device, Sort::Author, Sort::Time, Sort::Identifier, Sort::Thumbnail, Sort::Software, Sort::Camera, Sort::Comment, Sort::Document, Sort::Hidden];
impl Choice {
    pub fn all() -> Self {
        Self {
            remove: EVERY.into(),
        }
    }
    pub fn has(&self, s: Sort) -> bool {
        self.remove.contains(&s)
    }
    pub fn any(&self, s: &[Sort]) -> bool {
        s.iter().any(|x| self.has(*x))
    }
    /// Everything that can be named: then also what nobody knows goes.
    pub fn whole(&self) -> bool {
        EVERY.iter().all(|s| self.has(*s))
    }
    pub fn takes(&self, sort: Result<Option<Sort>, ()>) -> bool {
        match sort {
            Ok(Some(s)) => self.has(s),
            Ok(None) => false,
            Err(()) => self.whole(),
        }
    }
}

struct Entry {
    at: usize,
    tag: u16,
    kind: u16,
    count: usize,
    /// Where its value lies, in the entry itself when it is short.
    value: Range<usize>,
}
struct List {
    at: usize,
    context: Context,
    entries: Vec<Entry>,
    next: usize,
}

struct Reader<'a> {
    b: &'a [u8],
    little: bool,
}
impl Reader<'_> {
    fn n16(&self, i: usize) -> Option<u16> {
        let x = self.b.get(i..i + 2)?.try_into().ok()?;
        Some(if self.little { u16::from_le_bytes(x) } else { u16::from_be_bytes(x) })
    }
    fn n32(&self, i: usize) -> Option<usize> {
        let x = self.b.get(i..i + 4)?.try_into().ok()?;
        Some(if self.little { u32::from_le_bytes(x) } else { u32::from_be_bytes(x) } as usize)
    }
    fn number(&self, e: &Entry, i: usize) -> Option<usize> {
        if i >= e.count {
            return None;
        }
        match e.kind {
            3 => self.n16(e.value.start + i * 2).map(usize::from),
            4 | 13 => self.n32(e.value.start + i * 4),
            _ => None,
        }
    }
    fn list(&self, at: usize, context: Context) -> Option<List> {
        let n = self.n16(at)? as usize;
        if n == 0 || n > 4096 {
            return None;
        }
        self.b.get(at..at + 2 + n * 12)?;
        let entries = (0..n)
            .filter_map(|k| {
                let i = at + 2 + k * 12;
                let (tag, kind, count) = (self.n16(i)?, self.n16(i + 2)?, self.n32(i + 4)?);
                let one = match kind {
                    1 | 2 | 6 | 7 => 1,
                    3 | 8 => 2,
                    4 | 9 | 11 | 13 => 4,
                    5 | 10 | 12 => 8,
                    _ => 0,
                };
                let len = count.checked_mul(one)?;
                let from = if len <= 4 { i + 8 } else { self.n32(i + 8)? };
                let to = from.checked_add(len)?;
                Some(Entry {
                    at: i,
                    tag,
                    kind,
                    count,
                    // One that points out of the block is taken away too, but there is nothing to write over.
                    value: if to <= self.b.len() { from..to } else { i + 8..i + 12 },
                })
            })
            .collect();
        Some(List {
            at,
            context,
            entries,
            next: self.n32(at + 2 + n * 12).unwrap_or(0),
        })
    }
}

/// How the picture is turned, 1 to 8. A photo without this one word lies on its side.
pub fn turn(b: &[u8]) -> Option<u16> {
    let r = open(b)?;
    let l = r.list(r.n32(4)?, Context::Tiff)?;
    let e = l.entries.iter().find(|e| e.tag == 0x0112)?;
    r.number(e, 0).map(|v| v as u16).filter(|v| (1..=8).contains(v))
}
/// A whole block that says nothing but how the picture is turned.
pub fn only_turn(v: u16) -> Vec<u8> {
    let mut o = b"MM\0\x2A\0\0\0\x08\0\x01\x01\x12\0\x03\0\0\0\x01".to_vec();
    o.extend(v.to_be_bytes());
    o.extend([0, 0, 0, 0, 0, 0]);
    o
}

fn open(b: &[u8]) -> Option<Reader<'_>> {
    let little = match b.get(..2)? {
        b"II" => true,
        b"MM" => false,
        _ => return None,
    };
    let r = Reader { b, little };
    // 42, or the word of their own of Olympus and Panasonic.
    matches!(r.n16(2)?, 42 | 0x4F52 | 0x5352 | 0x0055).then_some(r)
}

const EXIF_AT: u16 = 0x8769;
const GPS_AT: u16 = 0x8825;
const INTEROP_AT: u16 = 0xA005;
const MORE_AT: u16 = 0x014A;
/// Whole blocks of other kinds inside a TIFF: XMP, IPTC, what Photoshop keeps.
const BLOCKS: [u16; 3] = [700, 33723, 34377];

/// What the block belongs to.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Of {
    /// Camera data inside another picture: its second list is the small copy of it.
    Photo,
    /// A picture of its own.
    Tiff,
    /// A raw photo. The brand, the model and the private notes of the maker say how it is developed: without them no
    /// program can open it any more (tested with a Nikon and a Canon).
    Raw,
}

/// Where the largest picture of a TIFF or raw photo lies: what must not change.
pub fn main_picture(b: &[u8]) -> Vec<Range<usize>> {
    let Some(r) = open(b) else { return vec![] };
    let (mut best, mut seen) = ((0usize, vec![]), BTreeSet::new());
    let mut todo: Vec<usize> = r.n32(4).into_iter().collect();
    while let Some(at) = todo.pop() {
        if at == 0 || !seen.insert(at) || seen.len() > 200 {
            continue;
        }
        let Some(l) = r.list(at, Context::Tiff) else { continue };
        todo.push(l.next);
        let of = |t: u16| l.entries.iter().find(|e| e.tag == t);
        todo.extend(of(MORE_AT).into_iter().flat_map(|e| (0..e.count.min(16)).filter_map(|i| r.number(e, i))));
        for (from, len) in [(0x0111, 0x0117), (0x0144, 0x0145)] {
            let (Some(a), Some(n)) = (of(from), of(len)) else { continue };
            let list: Vec<Range<usize>> = (0..a.count.min(1 << 20)).filter_map(|i| Some((r.number(a, i)?, r.number(n, i)?))).filter_map(|(a, n)| Some(a..a.checked_add(n).filter(|t| *t <= b.len())?)).collect();
            let all = list.iter().map(ExactSizeIterator::len).sum();
            if all > best.0 {
                best = (all, list);
            }
        }
    }
    best.1
}

/// Takes out what is chosen, from what belongs to `of`.
/// `rewrite` gives what is left of a block of another kind, never longer than it was. The answer is how many entries went.
pub fn strip(b: &mut [u8], c: &Choice, of: Of, rewrite: &dyn Fn(u16, &[u8]) -> Option<Vec<u8>>) -> Option<usize> {
    let r = open(b)?;
    let little = r.little;
    let mut lists: Vec<List> = vec![];
    let mut seen = BTreeSet::new();
    let mut todo = vec![(r.n32(4)?, Context::Tiff)];
    let mut small = None;
    while let Some((at, context)) = todo.pop() {
        if at == 0 || !seen.insert(at) || seen.len() > 200 {
            continue;
        }
        let Some(l) = r.list(at, context) else { continue };
        for e in &l.entries {
            let inside = match (e.tag, context) {
                (EXIF_AT, _) => Context::Exif,
                (GPS_AT, _) => Context::Gps,
                (INTEROP_AT, _) => Context::Interop,
                (MORE_AT, Context::Tiff) => Context::Tiff,
                _ => continue,
            };
            todo.extend((0..e.count.min(16)).filter_map(|i| r.number(e, i)).map(|a| (a, inside)));
        }
        if l.next != 0 && context == Context::Tiff {
            if of == Of::Photo && lists.is_empty() {
                small = Some(l.next);
                // Without the choice it stays as it is.
                if c.has(Sort::Thumbnail) {
                    todo.push((l.next, context));
                }
            } else {
                todo.push((l.next, context));
            }
        }
        lists.push(l);
    }
    if lists.is_empty() {
        return None;
    }
    let small = small.filter(|_| c.has(Sort::Thumbnail));

    // First what goes and what stays: two entries can point at the same bytes, and then the bytes stay.
    let (mut gone, mut stay, mut write): (Vec<Range<usize>>, Vec<Range<usize>>, Vec<(usize, Vec<u8>)>) = (vec![], vec![], vec![]);
    let mut count = 0;
    let secret = c.any(&[Sort::Hidden, Sort::Device, Sort::Identifier, Sort::Location, Sort::Author]);
    let emptied = |l: &List| l.entries.iter().all(|e| goes(l.context, e, c, secret, of) == Goes::Yes);
    for l in &lists {
        let whole = small == Some(l.at);
        let mut keep = vec![];
        for e in &l.entries {
            // A list that is empty afterwards takes the word that leads to it along.
            let leads = matches!(e.tag, EXIF_AT | GPS_AT | INTEROP_AT) && r.number(e, 0).and_then(|a| lists.iter().find(|x| x.at == a)).is_some_and(&emptied);
            let how = if whole || leads { Goes::Yes } else { goes(l.context, e, c, secret, of) };
            match how {
                Goes::Yes => {
                    count += 1;
                    gone.push(e.value.clone());
                    if whole {
                        // The small picture itself, and the strips of one that is not a JPEG.
                        for (start, size) in [(0x0201, 0x0202), (0x0111, 0x0117)].iter().filter(|p| p.0 == e.tag).map(|p| (e, l.entries.iter().find(|x| x.tag == p.1))) {
                            for i in 0..start.count.min(4096) {
                                if let (Some(a), Some(n)) = (r.number(start, i), size.and_then(|s| r.number(s, i)))
                                    && let Some(to) = a.checked_add(n).filter(|t| *t <= b.len())
                                {
                                    gone.push(a..to);
                                }
                            }
                        }
                    }
                }
                Goes::Partly => match rewrite(e.tag, &b[e.value.clone()]) {
                    Some(new) if new.len() <= e.value.len() => {
                        count += usize::from(new != b[e.value.clone()]);
                        let mut v = new;
                        // White space at the end of XMP, zeros at the end of the others: both mean nothing.
                        v.resize(e.value.len(), if e.tag == 700 { b' ' } else { 0 });
                        write.push((e.value.start, v));
                        stay.push(e.value.clone());
                        keep.push(e.at);
                    }
                    _ => {
                        count += 1;
                        gone.push(e.value.clone());
                    }
                },
                Goes::No => {
                    keep.push(e.at);
                    if e.value.start != e.at + 8 {
                        stay.push(e.value.clone());
                    }
                }
            }
        }
        // The list again, with what stays, in the same place. What follows it in the file does not move.
        let n = l.entries.len();
        let end = l.at + 2 + n * 12;
        let mut v = Vec::with_capacity(6 + n * 12);
        if keep.is_empty() {
            v.resize(6 + n * 12, 0);
        } else {
            let k = keep.len() as u16;
            v.extend(if little { k.to_le_bytes() } else { k.to_be_bytes() });
            for at in &keep {
                v.extend_from_slice(&b[*at..*at + 12]);
            }
            let next = if small.is_some_and(|s| s == l.next) { 0 } else { l.next as u32 };
            v.extend(if little { next.to_le_bytes() } else { next.to_be_bytes() });
            v.resize(6 + n * 12, 0);
        }
        // The last list of a cut block can miss its last four bytes.
        v.truncate(b.len().saturating_sub(l.at));
        write.push((l.at, v));
        stay.push(0..8);
        if !keep.is_empty() {
            stay.push(l.at..(end + 4).min(b.len()));
        }
    }
    stay.sort_by_key(|r| r.start);
    for g in gone {
        let mut i = g.start;
        for s in &stay {
            if s.end <= i || s.start >= g.end {
                continue;
            }
            if s.start > i {
                b[i..s.start].fill(0);
            }
            i = i.max(s.end);
        }
        if i < g.end {
            b[i..g.end].fill(0);
        }
    }
    for (at, v) in write {
        let to = (at + v.len()).min(b.len());
        b[at..to].copy_from_slice(&v[..to - at]);
    }
    Some(count)
}

#[derive(PartialEq, Clone, Copy)]
enum Goes {
    Yes,
    No,
    Partly,
}
fn goes(context: Context, e: &Entry, c: &Choice, secret: bool, of: Of) -> Goes {
    if of == Of::Raw && matches!((context, e.tag), (Context::Exif, 0x927C) | (Context::Tiff, 0xC634 | 0x010F | 0x0110 | 0xC614)) {
        return Goes::No;
    }
    if context == Context::Tiff && BLOCKS.contains(&e.tag) {
        return if c.whole() { Goes::Yes } else { Goes::Partly };
    }
    let yes = match (context, e.tag) {
        (Context::Tiff, EXIF_AT | GPS_AT | MORE_AT) | (_, INTEROP_AT) => false,
        // The private notes of a maker can hold the number of the camera, faces and places: nobody else can read them.
        (Context::Exif, 0x927C) => secret,
        // The DNG keeps them under another number, and without its colours a raw photo cannot be developed.
        (Context::Tiff, 0xC634) => secret,
        // Without what is not known here a TIFF can stop being a picture.
        (Context::Tiff, t) if sort_of(context, t).is_err() => false,
        (x, t) => c.takes(sort_of(x, t)),
    };
    if yes { Goes::Yes } else { Goes::No }
}

#[cfg(test)]
mod tests {
    use super::super::found::Found;
    use super::*;
    use exif::experimental::Writer;
    use exif::{Field, In, Rational, Tag, Value};

    fn block(little: bool) -> Vec<u8> {
        let f = |tag, value| Field {
            tag,
            ifd_num: In::PRIMARY,
            value,
        };
        let t = |s: &str| Value::Ascii(vec![s.as_bytes().to_vec()]);
        let r = |a: &[(u32, u32)]| Value::Rational(a.iter().map(|x| Rational { num: x.0, denom: x.1 }).collect());
        let list = [
            f(Tag::Make, t("Fairphone")),
            f(Tag::Model, t("FP9 of Ada")),
            f(Tag::Orientation, Value::Short(vec![6])),
            f(Tag::Artist, t("Ada Rossi")),
            f(Tag::DateTime, t("2024:06:02 09:00:00")),
            f(Tag::DateTimeOriginal, t("2024:06:01 12:33:21")),
            f(Tag::ExposureTime, r(&[(1, 250)])),
            f(Tag::BodySerialNumber, t("SN-77120")),
            f(Tag::MakerNote, Value::Undefined(b"private notes SN-77120".to_vec(), 0)),
            f(Tag::GPSLatitudeRef, t("N")),
            f(Tag::GPSLatitude, r(&[(44, 1), (24, 1), (5400, 100)])),
            f(Tag::GPSLongitudeRef, t("E")),
            f(Tag::GPSLongitude, r(&[(12, 1), (12, 1), (360, 100)])),
        ];
        let mut w = Writer::new();
        list.iter().for_each(|x| w.push_field(x));
        w.set_jpeg(b"\xFF\xD8\xFF\xD9small picture", In::THUMBNAIL);
        let mut out = std::io::Cursor::new(vec![]);
        w.write(&mut out, little).unwrap();
        out.into_inner()
    }
    fn has(b: &[u8], s: &str) -> bool {
        b.windows(s.len()).any(|w| w == s.as_bytes())
    }
    fn read(b: &[u8]) -> Found {
        let mut f = Found::new("x", "x", 1, super::super::kind::UNKNOWN, true);
        super::super::exif::read(b.to_vec(), &mut f);
        f
    }

    #[test]
    fn only_what_is_chosen_goes_and_the_rest_stays_where_it_was() {
        for little in [true, false] {
            let whole = block(little);
            assert!(read(&whole).key.place.is_some());

            let mut b = whole.clone();
            let c = Choice {
                remove: [Sort::Location].into(),
            };
            assert!(strip(&mut b, &c, Of::Photo, &|_, _| None).unwrap() >= 4);
            assert_eq!(b.len(), whole.len());
            let f = read(&b);
            assert!(f.key.place.is_none() && !f.fields.iter().any(|x| x.sort == Some(Sort::Location)));
            assert_eq!(f.key.device[1].value, "FP9 of Ada");
            assert!(has(&b, "Ada Rossi") && !has(&b, "private notes"), "the notes of the maker can hold the place");
            assert!(has(&b, "small picture"));
            assert_eq!(turn(&b), Some(6));

            let mut b = whole.clone();
            strip(&mut b, &Choice::all(), Of::Photo, &|_, _| None).unwrap();
            let f = read(&b);
            assert_eq!(f.fields.iter().filter(|x| x.sort.is_some()).count(), 0, "{:?}", f.fields);
            for s in ["Fairphone", "FP9", "Ada", "2024", "SN-77", "small picture"] {
                assert!(!has(&b, s), "{s} is still in the bytes");
            }
            assert_eq!(turn(&b), Some(6));
        }
        assert_eq!(turn(&only_turn(8)), Some(8));
    }

    #[test]
    fn a_torn_block_does_no_harm() {
        let whole = block(true);
        for i in 0..whole.len() {
            let mut b = whole[..i].to_vec();
            let _ = strip(&mut b, &Choice::all(), Of::Photo, &|_, _| None);
            let mut b = whole.clone();
            b[i] ^= 0xA5;
            let _ = strip(&mut b, &Choice::all(), Of::Photo, &|_, _| None);
        }
    }
}
