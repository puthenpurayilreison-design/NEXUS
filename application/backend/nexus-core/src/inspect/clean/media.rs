//! Taking data out of films and sounds. Picture and sound are never encoded again.

use super::super::found::Sort;
use super::super::look::Stop;
use super::super::media::{self, Top};
use super::super::parts::{self, be32};
use super::super::tiff::Choice;
use super::super::xmp;
use super::picture::{Says, say};
use crate::converter::ConverterManager;
use std::fs::File;
use std::io::{BufReader, BufWriter, Read, Seek, SeekFrom, Write};
use std::ops::Range;
use std::path::Path;
use std::process::Stdio;

type Tick<'a> = &'a mut dyn FnMut(u64) -> bool;

/// Copies, and stops when nobody wants it any more.
pub fn copy(from: &mut dyn Read, to: &mut dyn Write, tick: Tick) -> Result<u64, Stop> {
    let mut b = vec![0u8; 1 << 20];
    let mut all = 0;
    loop {
        let n = from.read(&mut b)?;
        if n == 0 {
            return Ok(all);
        }
        to.write_all(&b[..n])?;
        all += n as u64;
        if !tick(n as u64) {
            return Err(Stop::Cancelled);
        }
    }
}

/* ---------------------------------------------------------------- MP4 and MOV, where they are */

/// Writes a box again in the place of the old one; the room that is left becomes an empty box. `None`: all of it does.
fn put(b: &mut [u8], whole: Range<usize>, name: &[u8; 4], new: Option<Vec<u8>>) {
    let old = whole.len();
    let mut v = vec![];
    if let Some(n) = new.filter(|n| n.len() + 8 == old || n.len() + 16 <= old) {
        v.extend(((n.len() + 8) as u32).to_be_bytes());
        v.extend(name);
        v.extend(n);
    }
    let rest = old - v.len();
    if rest >= 8 {
        v.extend((rest as u32).to_be_bytes());
        v.extend(b"free");
        v.resize(old, 0);
    }
    b[whole].copy_from_slice(&v);
}

fn items(b: &[u8], d: Range<usize>, names: &[String], c: &Choice) -> Vec<u8> {
    let mut out = vec![];
    for x in parts::boxes(b, d) {
        let mut name = match u32::from_be_bytes(x.name) as usize {
            n if n >= 1 && n <= names.len() => names[n - 1].clone(),
            _ => media::cc(&x.name),
        };
        if &x.name == b"----"
            && let Some(n) = parts::boxes(b, x.data.clone()).iter().find(|y| &y.name == b"name")
        {
            name = String::from_utf8_lossy(&b[(n.data.start + 4).min(n.data.end)..n.data.end]).into_owned();
        }
        if &x.name != b"free" && !c.takes(Ok(media::sort_of(&name))) && !(c.whole() && &x.name == b"----") {
            out.extend_from_slice(&b[x.whole]);
        }
    }
    out
}
fn boxed(name: &[u8; 4], d: &[u8]) -> Vec<u8> {
    let mut v = ((d.len() + 8) as u32).to_be_bytes().to_vec();
    v.extend(name);
    v.extend_from_slice(d);
    v
}
/// What is left of a `meta`; nothing when no value is.
fn meta(b: &[u8], d: &Range<usize>, c: &Choice) -> Option<Vec<u8>> {
    let inside = media::meta_inside(b, d);
    let list = parts::boxes(b, inside.clone());
    let names = list.iter().find(|x| &x.name == b"keys").map(|x| media::keys(b, x.data.clone())).unwrap_or_default();
    let mut out = b[d.start..inside.start].to_vec();
    let mut some = false;
    for x in &list {
        if &x.name == b"ilst" {
            let v = items(b, x.data.clone(), &names, c);
            some |= !v.is_empty();
            out.extend(boxed(b"ilst", &v));
        } else if &x.name != b"free" {
            some |= !matches!(&x.name, b"hdlr" | b"keys");
            out.extend_from_slice(&b[x.whole.clone()]);
        }
    }
    some.then_some(out)
}
/// What is left of a `udta`.
fn user(b: &[u8], d: &Range<usize>, c: &Choice) -> Option<Vec<u8>> {
    if c.whole() {
        return None;
    }
    let mut out = vec![];
    for x in parts::boxes(b, d.clone()) {
        match &x.name {
            b"meta" => {
                if let Some(v) = meta(b, &x.data, c) {
                    out.extend(boxed(b"meta", &v));
                }
            }
            b"XMP_" => {
                if let Some(v) = xmp::left(&crate::documents::decode(&b[x.data.clone()]), c) {
                    out.extend(boxed(b"XMP_", v.as_bytes()));
                }
            }
            b"free" | b"skip" => {}
            b"GPMF" => {
                if !c.any(&[Sort::Device, Sort::Location, Sort::Identifier, Sort::Hidden]) {
                    out.extend_from_slice(&b[x.whole.clone()]);
                }
            }
            n => {
                let sort = media::sort_of(&media::cc(n));
                let plain = n[0] == 0xA9 || matches!(n, b"auth" | b"titl" | b"dscp" | b"cprt" | b"perf" | b"albm" | b"yrrc" | b"kywd" | b"loci" | b"FIRM" | b"CAME" | b"LENS" | b"MUID" | b"GUMI" | b"name");
                // What a maker keeps there under a name of its own can be anything.
                let goes = if plain { c.takes(Ok(sort)) } else { c.any(&[Sort::Hidden, Sort::Identifier]) };
                if !goes {
                    out.extend_from_slice(&b[x.whole.clone()]);
                }
            }
        }
    }
    (!out.is_empty()).then_some(out)
}

/// Where the data of a track lies in the file.
fn data_of(b: &[u8], trak: Range<usize>) -> Option<Vec<(u64, u64)>> {
    let down = |r: Range<usize>, n: &[u8; 4]| parts::boxes(b, r).into_iter().find(|x| &x.name == n).map(|x| x.data);
    let inside = parts::boxes(b, trak.clone()).into_iter().find(|x| &x.name == b"trak")?.data;
    let s = down(down(down(inside, b"mdia")?, b"minf")?, b"stbl")?;
    let size = down(s.clone(), b"stsz")?;
    // Either all its pieces are as long as `one`, or a list says how long each is.
    let (one, count) = (be32(b, size.start + 4)?, be32(b, size.start + 8)?);
    let count = if one > 0 { count } else { count.min(size.len() / 4) };
    let of = |i: usize| be32(b, size.start + 12 + i * 4).filter(|_| size.start + 16 + i * 4 <= size.end).map(|x| x as u64);
    let (at, wide) = down(s.clone(), b"stco").map(|r| (r, false)).or_else(|| down(s.clone(), b"co64").map(|r| (r, true)))?;
    let chunks = be32(b, at.start + 4)?;
    let map = down(s, b"stsc")?;
    let rows: Vec<(usize, usize)> = (0..be32(b, map.start + 4)?.min(map.len() / 12)).filter_map(|i| Some((be32(b, map.start + 8 + i * 12)?, be32(b, map.start + 12 + i * 12)?))).collect();
    let mut out = vec![];
    let mut sample = 0;
    for k in 0..chunks.min(at.len() / if wide { 8 } else { 4 }) {
        let from = if wide { u64::from_be_bytes(b.get(at.start + 8 + k * 8..at.start + 16 + k * 8)?.try_into().ok()?) } else { be32(b, at.start + 8 + k * 4)? as u64 };
        let n = rows.iter().rev().find(|r| r.0 <= k + 1)?.1;
        let n = n.min(count - sample);
        let len = if one > 0 { n as u64 * one as u64 } else { (sample..sample + n).map(of).sum::<Option<u64>>()? };
        sample += n;
        out.push((from, len));
    }
    Some(out)
}
fn zeros(f: &mut File, at: u64, len: u64) -> std::io::Result<()> {
    f.seek(SeekFrom::Start(at))?;
    std::io::copy(&mut std::io::repeat(0).take(len), f)?;
    Ok(())
}

/// The table of contents without what is chosen, as long as before. The answer is where data of sensors lies in the film.
fn contents(b: &mut [u8], head: usize, c: &Choice, says: &mut Says) -> Vec<(u64, u64)> {
    let mut spots = vec![];
    let list = parts::boxes(b, head..b.len());
    let mut gone_ids: Vec<u32> = vec![];
    for (h, k, at) in media::tracks(b, head..b.len()) {
        if media::sensor(&h, &k).is_none() {
            continue;
        }
        let quiet = matches!(&k, b"tmcd" | b"mebx") || !matches!(&k, b"gpmd" | b"camm" | b"djmd" | b"dbgi" | b"rtmd");
        if !(c.has(Sort::Hidden) || (!quiet && c.any(&[Sort::Location, Sort::Device]))) {
            continue;
        }
        match data_of(b, at.clone()) {
            Some(s) => spots.extend(s),
            None => {
                say(says, "A track of data could not be followed to its end: some of it can still be in the film.");
                continue;
            }
        }
        // Its number, to take away what points at it.
        if let Some(t) = parts::boxes(b, at.clone()).into_iter().next().and_then(|t| parts::boxes(b, t.data).into_iter().find(|x| &x.name == b"tkhd")) {
            let long = b[t.data.start] == 1;
            gone_ids.extend(be32(b, t.data.start + if long { 20 } else { 12 }).map(|x| x as u32));
        }
        put(b, at, b"free", None);
        say(says, if quiet { "A track of data that ran along the film was taken out." } else { "The track where the camera wrote its place and its movements was taken out, and its data written over with zeros." });
    }
    for x in list {
        match &x.name {
            b"udta" => {
                let v = user(b, &x.data, c);
                put(b, x.whole, b"udta", v);
            }
            b"meta" => {
                let v = if c.whole() { None } else { meta(b, &x.data, c) };
                put(b, x.whole, b"meta", v);
            }
            b"uuid" => sheet(b, &x.whole, &x.data, c),
            b"mvhd" => no_time(b, &x.data, c),
            b"trak" => {
                // Gone already.
                if &b[x.whole.start + 4..x.whole.start + 8] != b"trak" {
                    continue;
                }
                for y in parts::boxes(b, x.data) {
                    match &y.name {
                        b"tkhd" => no_time(b, &y.data, c),
                        b"udta" => {
                            let v = user(b, &y.data, c);
                            put(b, y.whole, b"udta", v);
                        }
                        b"meta" => {
                            let v = if c.whole() { None } else { meta(b, &y.data, c) };
                            put(b, y.whole, b"meta", v);
                        }
                        b"tref" => {
                            let points = parts::boxes(b, y.data.clone()).iter().any(|r| b[r.data.clone()].chunks_exact(4).any(|i| gone_ids.contains(&u32::from_be_bytes(i.try_into().unwrap_or_default()))));
                            if points {
                                put(b, y.whole, b"tref", None);
                            }
                        }
                        b"mdia" => {
                            for z in parts::boxes(b, y.data) {
                                match &z.name {
                                    b"mdhd" => no_time(b, &z.data, c),
                                    b"hdlr" => no_name(b, &z.data, c),
                                    b"minf" => {
                                        for w in parts::boxes(b, z.data) {
                                            match &w.name {
                                                b"hdlr" => no_name(b, &w.data, c),
                                                b"stbl" if c.has(Sort::Software) => {
                                                    // A film says the name of its encoder in thirty-two letters.
                                                    if let Some(d) = parts::boxes(b, w.data).into_iter().find(|v| &v.name == b"stsd")
                                                        && let Some(e) = parts::boxes(b, d.data.start + 8..d.data.end).into_iter().next()
                                                        && e.whole.len() > 86
                                                        && matches!(&e.name, b"avc1" | b"avc3" | b"hvc1" | b"hev1" | b"av01" | b"vp09" | b"mp4v" | b"ap4h" | b"apch" | b"apcn" | b"apcs" | b"apco" | b"jpeg" | b"dvh1" | b"dvhe")
                                                    {
                                                        b[e.whole.start + 50..e.whole.start + 82].fill(0);
                                                    }
                                                }
                                                _ => {}
                                            }
                                        }
                                    }
                                    _ => {}
                                }
                            }
                        }
                        _ => {}
                    }
                }
            }
            _ => {}
        }
    }
    spots
}
fn no_time(b: &mut [u8], d: &Range<usize>, c: &Choice) {
    if c.has(Sort::Time) && d.len() >= 20 {
        let n = if b[d.start] == 1 { 16 } else { 8 };
        b[d.start + 4..d.start + 4 + n].fill(0);
    }
}
fn no_name(b: &mut [u8], d: &Range<usize>, c: &Choice) {
    if c.has(Sort::Software) && d.len() > 24 {
        b[d.start + 24..d.end].fill(0);
    }
}
fn sheet(b: &mut [u8], whole: &Range<usize>, d: &Range<usize>, c: &Choice) {
    if !b[d.clone()].starts_with(&media::XMP_UUID) {
        return;
    }
    let v = xmp::left(&crate::documents::decode(&b[d.start + 16..d.end]), c).map(|t| [&media::XMP_UUID[..], t.as_bytes()].concat());
    put(b, whole.clone(), b"uuid", v);
}

/// `at` is a copy of the film: it is changed where it is.
pub fn mp4(at: &Path, c: &Choice, says: &mut Says) -> Result<(), Stop> {
    let mut f = File::options().read(true).write(true).open(at)?;
    let (list, end) = media::top(&mut f)?;
    if !list.iter().any(|t| &t.name == b"moov") {
        return Err(Stop::Failed("This film is not whole: its table of contents is missing, so nothing in it can be changed safely.".into()));
    }
    let mut spots = vec![];
    let whole = f.metadata()?.len();
    for t in &list {
        let Top { name, at, head, len } = t;
        let touch = matches!(name, b"moov" | b"meta") || (name == b"uuid" && *len < 16 << 20);
        if !touch {
            continue;
        }
        let mut b = media::load(&mut f, t)?;
        let (h, all) = (*head as usize, 0..*len as usize);
        match name {
            b"moov" => spots.extend(contents(&mut b, h, c, says)),
            b"meta" => {
                let v = if c.whole() { None } else { meta(&b, &(h..all.end), c) };
                put(&mut b, all, b"meta", v);
            }
            _ => sheet(&mut b, &all, &(h..all.end), c),
        }
        f.seek(SeekFrom::Start(*at))?;
        f.write_all(&b)?;
    }
    for (from, n) in spots {
        if from.checked_add(n).is_some_and(|t| t <= whole) {
            zeros(&mut f, from, n)?;
        } else {
            say(says, "A track of data could not be followed to its end: some of it can still be in the film.");
        }
    }
    if whole > end && c.has(Sort::Hidden) {
        f.set_len(end)?;
        say(says, "What was behind the end of the film was cut off.");
    }
    f.flush()?;
    Ok(())
}

/* ---------------------------------------------------------------- MP3, FLAC, WAV, AIFF */

/// The tags at the beginning, without what is chosen.
fn id3(b: &[u8], c: &Choice) -> Vec<u8> {
    let Some(len) = media::id3_len(b) else { return vec![] };
    if c.whole() {
        return vec![];
    }
    let (ver, flags) = (b[3], b[5]);
    let body = &b[10..len.min(b.len())];
    let whole = if flags & 0x80 != 0 && ver < 4 { media::unsync(body) } else { body.to_vec() };
    let mut i = if flags & 0x40 != 0 && ver >= 3 { be32(&whole, 0).map_or(0, |n| if ver == 4 { media::sync(&whole).unwrap_or(0) } else { n + 4 }) } else { 0 };
    let step = if ver == 2 { 6 } else { 10 };
    let mut out = vec![];
    while let Some(h) = whole.get(i..i + step) {
        let id = &h[..if ver == 2 { 3 } else { 4 }];
        if !id.iter().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit()) {
            break;
        }
        let size = if ver == 2 { (h[3] as usize) << 16 | (h[4] as usize) << 8 | h[5] as usize } else if ver == 4 { media::sync(&h[4..]).unwrap_or(usize::MAX) } else { be32(h, 4).unwrap_or(usize::MAX) };
        let Some(d) = whole.get(i + step..(i + step).saturating_add(size)) else { break };
        let id = String::from_utf8_lossy(id).into_owned();
        // A frame with a name of its own: the name says what it is.
        let sort = if matches!(id.as_str(), "TXXX" | "TXX") { d.split_first().and_then(|(e, v)| media::sort_of(&media::words(*e, media::cut(*e, v).0))) } else { media::sort_of(&id) };
        if !c.takes(Ok(sort)) {
            out.extend_from_slice(&whole[i..i + step + size]);
        }
        i += step + size;
    }
    if out.is_empty() {
        return out;
    }
    let n = out.len();
    let mut all = vec![b'I', b'D', b'3', ver, 0, 0, (n >> 21 & 127) as u8, (n >> 14 & 127) as u8, (n >> 7 & 127) as u8, (n & 127) as u8];
    all.extend(out);
    all
}
fn old(b: &[u8], c: &Choice) -> Vec<u8> {
    // The oldest tags have five words in fixed places.
    let mut t = b.to_vec();
    for (sort, r) in [(Sort::Document, 3..33), (Sort::Author, 33..63), (Sort::Document, 63..93), (Sort::Time, 93..97), (Sort::Comment, 97..125)] {
        if c.has(sort) {
            t[r].fill(0);
        }
    }
    if t[3..125].iter().all(|x| *x == 0 || *x == b' ') { vec![] } else { t }
}

pub fn mp3(src: &Path, dst: &Path, c: &Choice, says: &mut Says, tick: Tick) -> Result<(), Stop> {
    let size = std::fs::metadata(src)?.len();
    let mut head = vec![];
    File::open(src)?.take(64 << 20).read_to_end(&mut head)?;
    let front = media::id3_len(&head).unwrap_or(0) as u64;
    let end = media::ending(src, 4 << 20)?;
    let tail = media::tail_len(&end) as u64;
    if front + tail > size {
        return Err(Stop::Failed("The tags of this song lie about how long they are. It was not changed.".into()));
    }
    let mut out = BufWriter::new(File::create(dst)?);
    out.write_all(&id3(&head, c))?;
    let mut f = File::open(src)?;
    f.seek(SeekFrom::Start(front))?;
    copy(&mut f.take(size - front - tail), &mut out, tick)?;
    if tail > 0 {
        if tail != 128 {
            say(says, "The old tags at the end of the song (APE, Lyrics3) were taken out whole.");
        }
        if end.len() >= 128 && end[end.len() - 128..].starts_with(b"TAG") {
            out.write_all(&old(&end[end.len() - 128..], c))?;
        }
    }
    out.flush()?;
    say(says, "The name of the encoder can stay in the first moment of the sound: it names a program.");
    Ok(())
}

pub fn flac(src: &Path, dst: &Path, c: &Choice, tick: Tick) -> Result<(), Stop> {
    let mut head = vec![];
    File::open(src)?.take(256 << 20).read_to_end(&mut head)?;
    let (list, from) = media::flac(&head).ok_or_else(|| Stop::Failed("This FLAC is damaged.".into()))?;
    let mut blocks: Vec<(u8, Vec<u8>)> = vec![];
    for (k, _, d) in list {
        let v = &head[d];
        match k {
            4 => blocks.push((4, comments(v, c))),
            6 if c.has(Sort::Thumbnail) => {}
            2 if c.any(&[Sort::Identifier, Sort::Hidden]) => {}
            5 if c.has(Sort::Document) => {}
            // Empty room, which can hold what was there before.
            1 => {}
            _ => blocks.push((k, v.to_vec())),
        }
    }
    let mut out = BufWriter::new(File::create(dst)?);
    out.write_all(b"fLaC")?;
    let n = blocks.len();
    for (i, (k, v)) in blocks.iter().enumerate() {
        let l = v.len() as u32;
        out.write_all(&[k | if i + 1 == n { 128 } else { 0 }, (l >> 16) as u8, (l >> 8) as u8, l as u8])?;
        out.write_all(v)?;
    }
    let mut f = File::open(src)?;
    f.seek(SeekFrom::Start(from as u64))?;
    copy(&mut f, &mut out, tick)?;
    out.flush()?;
    Ok(())
}
fn comments(b: &[u8], c: &Choice) -> Vec<u8> {
    let n32 = |i: usize| b.get(i..i + 4).map(|x| u32::from_le_bytes(x.try_into().unwrap_or_default()) as usize);
    let vendor = n32(0).and_then(|l| b.get(4..4usize.checked_add(l)?)).unwrap_or(&[]);
    let mut i = 4 + vendor.len();
    let count = n32(i).unwrap_or(0);
    i += 4;
    let mut keep: Vec<&[u8]> = vec![];
    for _ in 0..count.min(5000) {
        let Some(v) = n32(i).and_then(|l| b.get(i + 4..(i + 4).checked_add(l)?)) else { break };
        i += 4 + v.len();
        let key = String::from_utf8_lossy(v.split(|x| *x == b'=').next().unwrap_or(&[])).into_owned();
        if !c.whole() && !c.takes(Ok(media::sort_of(&key))) {
            keep.push(v);
        }
    }
    let vendor = if c.has(Sort::Software) { &[] } else { vendor };
    let mut out = (vendor.len() as u32).to_le_bytes().to_vec();
    out.extend_from_slice(vendor);
    out.extend((keep.len() as u32).to_le_bytes());
    for k in keep {
        out.extend((k.len() as u32).to_le_bytes());
        out.extend_from_slice(k);
    }
    out
}

pub fn wave(src: &Path, dst: &Path, big: bool, c: &Choice, tick: Tick) -> Result<(), Stop> {
    let mut f = File::open(src)?;
    let list = media::pieces(&mut f, big)?;
    f.seek(SeekFrom::Start(0))?;
    let mut head = [0u8; 12];
    f.read_exact(&mut head)?;
    let mut out = BufWriter::new(File::create(dst)?);
    out.write_all(&head)?;
    let mut all = 4u64;
    let put = |out: &mut BufWriter<File>, name: &[u8; 4], v: &[u8]| -> std::io::Result<u64> {
        out.write_all(name)?;
        out.write_all(&if big { (v.len() as u32).to_be_bytes() } else { (v.len() as u32).to_le_bytes() })?;
        out.write_all(v)?;
        if v.len() % 2 == 1 {
            out.write_all(&[0])?;
        }
        Ok(8 + v.len() as u64 + (v.len() as u64 & 1))
    };
    for (name, at, len) in list {
        let sound = matches!(&name, b"data" | b"SSND" | b"fmt " | b"COMM" | b"fact" | b"FVER" | b"PEAK" | b"cue " | b"smpl" | b"inst" | b"MARK" | b"INST");
        f.seek(SeekFrom::Start(at))?;
        if sound || len > 32 << 20 {
            out.write_all(&name)?;
            out.write_all(&if big { (len as u32).to_be_bytes() } else { (len as u32).to_le_bytes() })?;
            copy(&mut (&mut f).take(len), &mut out, tick)?;
            if len & 1 == 1 {
                out.write_all(&[0])?;
            }
            all += 8 + len + (len & 1);
            continue;
        }
        let mut v = vec![0u8; len as usize];
        f.read_exact(&mut v)?;
        let new = match &name {
            b"LIST" if v.starts_with(b"INFO") => {
                let mut o = b"INFO".to_vec();
                for k in parts::riff_in(&v, 4..v.len()) {
                    if !c.whole() && !c.takes(Ok(media::sort_of(&media::cc(&k.name)))) {
                        o.extend_from_slice(&v[k.whole]);
                    }
                }
                (o.len() > 4).then_some(o)
            }
            b"LIST" => (!c.has(Sort::Comment)).then_some(v),
            b"id3 " | b"ID3 " => Some(id3(&v, c)).filter(|x| !x.is_empty()),
            b"bext" => {
                for (s, r) in [(Sort::Comment, 0..256), (Sort::Author, 256..288), (Sort::Identifier, 288..320), (Sort::Time, 320..346), (Sort::Identifier, 348..412), (Sort::Software, 602..v.len())] {
                    if c.has(s) && r.start < v.len() {
                        let e = r.end.min(v.len());
                        v[r.start..e].fill(0);
                    }
                }
                (!c.whole()).then_some(v)
            }
            b"_PMX" => xmp::left(&crate::documents::decode(&v), c).map(String::into_bytes),
            b"iXML" | b"axml" | b"aXML" => c.remove.is_empty().then_some(v),
            b"NAME" => (!c.has(Sort::Document)).then_some(v),
            b"AUTH" | b"(c) " => (!c.has(Sort::Author)).then_some(v),
            b"ANNO" | b"COMT" => (!c.has(Sort::Comment)).then_some(v),
            // Empty room.
            b"JUNK" | b"PAD " | b"FLLR" => None,
            _ => (!c.any(&[Sort::Hidden, Sort::Identifier])).then_some(v),
        };
        if let Some(v) = new {
            all += put(&mut out, &name, &v)?;
        }
    }
    let mut f = out.into_inner().map_err(|e| Stop::from(e.into_error()))?;
    f.seek(SeekFrom::Start(4))?;
    let n = u32::try_from(all).map_err(|_| Stop::Failed("This recording is larger than its kind allows.".into()))?;
    f.write_all(&if big { n.to_be_bytes() } else { n.to_le_bytes() })?;
    Ok(())
}

/* ---------------------------------------------------------------- everything else, with FFmpeg */

pub fn packed(src: &Path, dst: &Path, kind: &str, c: &Choice, says: &mut Says, tick: Tick) -> Result<(), Stop> {
    let bin = ConverterManager::find_binary("ffmpeg").ok_or_else(|| Stop::Failed("This kind of file is cleaned with FFmpeg, which is not installed. Settings › Tools can get it.".into()))?;
    let probe = media::ask(src).ok_or_else(|| Stop::Failed("FFmpeg cannot read this file: it is damaged.".into()))?;
    let shape = match kind {
        "mkv" => "matroska",
        "webm" => "webm",
        "avi" => "avi",
        "ogg" => "ogg",
        "aac" => "adts",
        "asf" => "asf",
        "flv" => "flv",
        "ts" => "mpegts",
        _ => "mpeg",
    };
    let mut args: Vec<String> = ["-nostdin", "-y", "-v", "error", "-i"].map(str::to_string).into();
    args.push(src.to_string_lossy().into_owned());
    args.extend(["-map".into(), "0".into()]);
    let none = vec![];
    let streams = probe["streams"].as_array().unwrap_or(&none);
    let mut n = 0;
    for (i, s) in streams.iter().enumerate() {
        let kind = s["codec_type"].as_str().unwrap_or("");
        let cover = s["disposition"]["attached_pic"].as_i64() == Some(1);
        if (kind == "data" && c.any(&[Sort::Location, Sort::Hidden])) || (kind == "attachment" && c.has(Sort::Hidden)) || (cover && c.has(Sort::Thumbnail)) || !matches!(kind, "video" | "audio" | "subtitle" | "data" | "attachment") {
            args.extend(["-map".into(), format!("-0:{i}")]);
            say(says, if cover { "The cover was taken out." } else { "A track of data was taken out." });
            continue;
        }
        for (k, _) in s["tags"].as_object().into_iter().flatten() {
            // The language of a sound or of subtitles is needed to choose it.
            if !k.eq_ignore_ascii_case("language") && (c.whole() || c.takes(Ok(media::sort_of(k)))) {
                args.extend([format!("-metadata:s:{n}"), format!("{k}=")]);
            }
        }
        n += 1;
    }
    if c.whole() {
        args.extend(["-map_metadata".into(), "-1".into()]);
    } else {
        for (k, _) in probe["format"]["tags"].as_object().into_iter().flatten() {
            if c.takes(Ok(media::sort_of(k))) {
                args.extend(["-metadata".into(), format!("{k}=")]);
            }
        }
    }
    if c.has(Sort::Document) {
        args.extend(["-map_chapters".into(), "-1".into()]);
    }
    args.extend(["-c", "copy", "-fflags", "+bitexact", "-flags:v", "+bitexact", "-flags:a", "+bitexact", "-f", shape].map(str::to_string));
    args.push(dst.to_string_lossy().into_owned());
    let mut child = crate::std_cmd_no_window(bin).args(&args).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::piped()).spawn()?;
    let mut err = child.stderr.take();
    let said = std::thread::spawn(move || {
        let mut s = String::new();
        if let Some(e) = err.as_mut() {
            let _ = e.take(1 << 20).read_to_string(&mut s);
        }
        s
    });
    let mut before = 0;
    let end = loop {
        if let Some(s) = child.try_wait()? {
            break s;
        }
        // Real bytes that are on the disk already.
        let now = std::fs::metadata(dst).map(|m| m.len()).unwrap_or(0);
        if !tick(now.saturating_sub(before)) {
            let _ = child.kill();
            let _ = child.wait();
            return Err(Stop::Cancelled);
        }
        before = now.max(before);
        std::thread::sleep(std::time::Duration::from_millis(40));
    };
    let said = said.join().unwrap_or_default();
    if !end.success() {
        return Err(Stop::Failed(format!("FFmpeg could not pack this file again: {}", crate::ffmpeg::reason(&said))));
    }
    Ok(())
}

/// The beginning of a file is read again by the one who packed it: nothing is left open.
pub fn whole_copy(src: &Path, dst: &Path, tick: Tick) -> Result<(), Stop> {
    let mut out = BufWriter::new(File::create(dst)?);
    copy(&mut BufReader::new(File::open(src)?), &mut out, tick)?;
    out.flush()?;
    Ok(())
}
