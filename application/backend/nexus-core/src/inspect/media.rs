//! Films and sounds: what is written in them, never what is seen or heard. MP4 and MOV, MP3, FLAC, Ogg, WAV and
//! AIFF are read here; every other kind through FFprobe, which also gives the technical details of all.

use super::found::{Found, Group, KeyDate, Place, Sort, When, ZoneFrom, bytes_text, key_date};
use super::parts::{self, be32};
use super::xmp;
use crate::converter::ConverterManager;
use serde_json::Value;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;
use std::process::Stdio;
use std::time::{Duration, Instant};

type Row = (&'static str, Group, Option<Sort>);

/// What a tag is, whatever the file calls it. Names are compared without the beginning of their maker.
fn known(name: &str) -> Row {
    use Group::{Audio, Privacy, Technical, Video};
    let low = name.to_ascii_lowercase();
    let key = low.trim_start_matches("com.apple.quicktime.").trim_start_matches("com.android.").trim_start_matches("wm/").trim_start_matches('©');
    let base = key.split('-').next().unwrap_or(key);
    match base {
        "title" | "nam" | "tit2" | "tt2" | "inam" | "name" | "tit1" => ("Title", Audio, Some(Sort::Document)),
        "tit3" | "subtitle" => ("Subtitle", Audio, Some(Sort::Document)),
        "artist" | "art" | "tpe1" | "tp1" | "iart" | "performer" => ("Artist", Privacy, Some(Sort::Author)),
        "album_artist" | "aart" | "tpe2" | "albumartist" => ("Artist of the album", Privacy, Some(Sort::Author)),
        "author" | "aut" | "auth" => ("Author", Privacy, Some(Sort::Author)),
        "album" | "alb" | "talb" | "tal" | "iprd" => ("Album", Audio, Some(Sort::Document)),
        "composer" | "wrt" | "tcom" | "tcm" | "text" | "lyricist" => ("Composer", Privacy, Some(Sort::Author)),
        "tpe3" | "conductor" => ("Conductor", Privacy, Some(Sort::Author)),
        "tpe4" | "remixer" => ("Changed by", Privacy, Some(Sort::Author)),
        "director" | "dir" => ("Director", Privacy, Some(Sort::Author)),
        "producer" | "prd" => ("Producer", Privacy, Some(Sort::Author)),
        "publisher" | "tpub" | "label" | "organization" => ("Publisher", Privacy, Some(Sort::Author)),
        "copyright" | "cpy" | "cprt" | "tcop" | "tcr" | "icop" | "(c) " => ("Copyright", Privacy, Some(Sort::Author)),
        "encoded_by" | "enc" | "tenc" | "ten" | "ieng" | "technician" => ("Encoded by", Privacy, Some(Sort::Author)),
        "ownr" | "town" | "owner" => ("Owner", Privacy, Some(Sort::Author)),
        "apid" | "account_id" | "atid" | "cnid" | "plid" | "geid" | "sfid" | "cmid" | "akid" => ("Number of an account or a purchase", Privacy, Some(Sort::Identifier)),
        "purd" | "purchase_date" | "towne" => ("Bought on", Privacy, Some(Sort::Time)),
        "genre" | "gen" | "gnre" | "tcon" | "tco" | "ignr" => ("Genre", Audio, Some(Sort::Document)),
        "date" | "day" | "tyer" | "tye" | "tdrc" | "tdrl" | "tdor" | "tory" | "icrd" | "year" | "originaldate" => ("Date", Audio, Some(Sort::Time)),
        "track" | "tracknumber" | "trkn" | "trck" | "trk" | "itrk" | "iprt" => ("Number in the album", Audio, Some(Sort::Document)),
        "disc" | "disk" | "tpos" | "discnumber" => ("Disc", Audio, Some(Sort::Document)),
        "comment" | "cmt" | "comm" | "com" | "icmt" | "description" | "desc" | "ldes" | "synopsis" | "inf" | "information" | "anno" | "comt" => ("Comment", Audio, Some(Sort::Comment)),
        "keywords" | "ikey" => ("Keywords", Audio, Some(Sort::Comment)),
        "lyrics" | "lyr" | "uslt" | "ult" | "sylt" | "unsyncedlyrics" => ("Words of the song", Audio, Some(Sort::Comment)),
        "covr" | "apic" | "pic" | "metadata_block_picture" | "coverart" => ("Cover", Audio, Some(Sort::Thumbnail)),
        "encoder" | "too" | "swr" | "software" | "isft" | "tsse" | "tss" | "vendor" | "encodersettings" | "encodingsettings" | "writing_app" | "muxing_app" => ("Program", Technical, Some(Sort::Software)),
        "make" | "mak" | "manufacturer" => ("Brand of the device", Technical, Some(Sort::Device)),
        "model" | "mod" => ("Model of the device", Technical, Some(Sort::Device)),
        "version" => ("Version of Android", Technical, Some(Sort::Device)),
        "camera.identifier" | "camera.lens_model" | "camera.focal_length.35mm_equivalent" | "camera.framereadouttimeinmicroseconds" => ("Camera", Technical, Some(Sort::Camera)),
        "creationdate" | "dtdigitized" | "idit" | "recorded_date" | "date_recorded" => ("Recorded", Video, Some(Sort::Time)),
        "creation_time" | "tden" | "tdtg" | "encoded_date" | "tagged_date" | "date_encoded" => ("Written on", Technical, Some(Sort::Time)),
        "xyz" | "location" | "location.iso6709" | "loci" => ("Place", Privacy, Some(Sort::Location)),
        "location.name" | "location.body" | "location.role" | "location.date" | "location.note" | "location.accuracy.horizontal" => ("About the place", Privacy, Some(Sort::Location)),
        "content.identifier" => ("Number that ties it to its Live Photo", Privacy, Some(Sort::Identifier)),
        "tsrc" | "isrc" => ("ISRC (number of the recording)", Audio, Some(Sort::Identifier)),
        "ufid" | "musicbrainz_trackid" | "acoustid_id" | "barcode" | "catalognumber" => ("Number", Privacy, Some(Sort::Identifier)),
        "priv" | "geob" | "ufi" => ("Data of a program", Privacy, Some(Sort::Identifier)),
        "capture.fps" => ("Pictures a second when it was recorded", Video, Some(Sort::Camera)),
        "firm" | "came" | "lens" | "muid" | "gumi" => ("Data of the camera", Privacy, Some(Sort::Device)),
        "compatible_brands" | "major_brand" | "minor_version" => ("Shape of the file", Technical, None),
        "handler_name" | "vendor_id" => ("Name of a track", Technical, Some(Sort::Software)),
        "language" => ("Language", Technical, None),
        _ => ("Other field", Technical, Some(Sort::Comment)),
    }
}

/// What a tag tells about you, for the cleaner.
pub fn sort_of(name: &str) -> Option<Sort> {
    known(name).2
}

/// `+44.4150+012.2010+003.000/`, also in degrees and minutes: the way films write a place (ISO 6709).
pub fn iso6709(v: &str) -> Option<(f64, f64, Option<f64>)> {
    let v = v.trim().split(['/', 'C']).next()?;
    let mut parts: Vec<String> = vec![];
    for c in v.chars() {
        match c {
            '+' | '-' => parts.push(c.to_string()),
            '0'..='9' | '.' => parts.last_mut()?.push(c),
            _ => return None,
        }
    }
    // Whole digits say whether minutes and seconds are in it.
    let deg = |s: &str, d: usize| -> Option<f64> {
        let (sign, n) = (if s.starts_with('-') { -1.0 } else { 1.0 }, &s[1..]);
        let whole = n.split('.').next()?.len();
        let v: f64 = match whole.checked_sub(d)? {
            0 => n.parse().ok()?,
            2 => n[..d].parse::<f64>().ok()? + n[d..].parse::<f64>().ok()? / 60.0,
            4 => n[..d].parse::<f64>().ok()? + n[d..d + 2].parse::<f64>().ok()? / 60.0 + n[d + 2..].parse::<f64>().ok()? / 3600.0,
            _ => return None,
        };
        Some(sign * v)
    };
    let (lat, lon) = (deg(parts.first()?, 2)?, deg(parts.get(1)?, 3)?);
    (lat.abs() <= 90.0 && lon.abs() <= 180.0 && (lat, lon) != (0.0, 0.0)).then(|| (lat, lon, parts.get(2).and_then(|a| a.parse().ok())))
}

/// One tag, and what it means for the first screen.
fn tag(name: &str, value: &str, from: &str, found: &mut Found) {
    let value = value.trim_matches(|c: char| c == '\0' || c.is_whitespace());
    if value.is_empty() {
        return;
    }
    let (label, group, mut sort) = known(name);
    // The program that packed the file, without a version: it is in every file of the kind, and says nothing about anybody.
    if label == "Program" && matches!(value, "Lavf" | "ffmpeg") {
        sort = None;
    }
    let film = found.kind.family == super::kind::Family::Video;
    // The words of a song are not repeated: only that they are there.
    let shown = if label == "Words of the song" { format!("{} letters", value.chars().count()) } else { value.to_string() };
    let source = format!("{from} {name}");
    let group = if group == Group::Audio && film { Group::Video } else { group };
    let at = (sort == Some(Sort::Location)).then(|| iso6709(value)).flatten();
    let meaning = at.map(|(la, lo, _)| format!("{la:.5}, {lo:.5}")).or_else(|| (sort == Some(Sort::Time)).then(|| super::found::moment(value)).flatten().map(|(a, z)| format!("{} {}", a.replace('T', " "), z.unwrap_or_default()).trim().to_string()));
    found.say(format!("tag.{}", name.to_ascii_lowercase()), group, label, &source, shown, meaning, sort);
    match label {
        "Artist" | "Artist of the album" | "Author" | "Composer" | "Director" | "Producer" | "Publisher" | "Copyright" | "Encoded by" | "Owner" => found.author(label, value, &source),
        "Brand of the device" => found.device("Brand", value, &source),
        "Model of the device" => found.device("Model", value, &source),
        "Version of Android" => found.device("System", &format!("Android {value}"), &source),
        "Program" => found.device("Software", value, &source),
        "Recorded" => key_date(When::Captured, value, &source).into_iter().for_each(|d| found.date(d)),
        "Written on" => key_date(When::Created, value, &source).into_iter().for_each(|d| found.date(d)),
        // Of a song it is the year it came out: not a date of this file.
        "Date" if film => key_date(When::Created, value, &source).into_iter().for_each(|d| found.date(d)),
        "Place" => match at {
            Some((lat, lon, altitude)) => {
                if found.key.place.is_none() {
                    found.key.place = Some(Place {
                        lat,
                        lon,
                        altitude,
                        direction: None,
                        direction_ref: None,
                        accuracy_m: None,
                        at: None,
                        source,
                    });
                }
            }
            None => found.place_words("Place", value, &source),
        },
        "About the place" => {
            if name.ends_with("accuracy.horizontal") {
                if let (Some(p), Ok(m)) = (found.key.place.as_mut(), value.parse::<f64>()) {
                    p.accuracy_m = Some(m);
                }
            } else if name.ends_with("name") || name.ends_with("body") {
                found.place_words("Place", value, &source);
            }
        }
        _ => {}
    }
}

/* ---------------------------------------------------------------- MP4 and MOV */

/// A box of the file itself, which can be larger than the memory.
#[derive(Debug, Clone)]
pub struct Top {
    pub name: [u8; 4],
    pub at: u64,
    pub head: u64,
    pub len: u64,
}
/// The outermost boxes, and where they stop making sense.
pub fn top(f: &mut File) -> std::io::Result<(Vec<Top>, u64)> {
    let end = f.seek(SeekFrom::End(0))?;
    let (mut i, mut out) = (0u64, vec![]);
    while i + 8 <= end && out.len() < 100_000 {
        f.seek(SeekFrom::Start(i))?;
        let mut h = [0u8; 16];
        let n = f.read(&mut h)?;
        let (head, len) = match u64::from(u32::from_be_bytes(h[..4].try_into().unwrap_or_default())) {
            0 => (8, end - i),
            1 if n == 16 => (16, u64::from_be_bytes(h[8..16].try_into().unwrap_or_default())),
            l => (8, l),
        };
        let good = h[4..8].iter().all(|c| c.is_ascii_graphic() || *c == b' ' || *c == 0xA9);
        if len < head || i.checked_add(len).is_none_or(|t| t > end) || !good {
            break;
        }
        out.push(Top {
            name: h[4..8].try_into().unwrap_or_default(),
            at: i,
            head,
            len,
        });
        i += len;
    }
    Ok((out, i))
}
/// The most a table of contents may weigh: a film of a day has less.
pub const MOST_HEAD: u64 = 256 << 20;
pub fn load(f: &mut File, t: &Top) -> std::io::Result<Vec<u8>> {
    if t.len > MOST_HEAD {
        return Err(std::io::ErrorKind::FileTooLarge.into());
    }
    f.seek(SeekFrom::Start(t.at))?;
    let mut b = vec![0u8; t.len as usize];
    f.read_exact(&mut b)?;
    Ok(b)
}
pub const XMP_UUID: [u8; 16] = [0xBE, 0x7A, 0xCF, 0xCB, 0x97, 0xA9, 0x42, 0xE8, 0x9C, 0x71, 0x99, 0x94, 0x91, 0xE3, 0xAF, 0xAC];
/// Seconds between 1904, where films begin to count, and 1970.
const FROM_1904: i64 = 2_082_844_800;

/// Inside `meta`: with four bytes of version in MP4, without them in MOV.
pub fn meta_inside(b: &[u8], d: &std::ops::Range<usize>) -> std::ops::Range<usize> {
    if b.get(d.start + 4..d.start + 8) == Some(b"hdlr") { d.clone() } else { (d.start + 4).min(d.end)..d.end }
}
pub fn cc(n: &[u8; 4]) -> String {
    n.iter().map(|c| if *c == 0xA9 { '©' } else { *c as char }).collect()
}
/// The names of a list of keys.
pub fn keys(b: &[u8], d: std::ops::Range<usize>) -> Vec<String> {
    parts::boxes(b, (d.start + 8).min(d.end)..d.end).iter().map(|k| String::from_utf8_lossy(&b[k.data.clone()]).into_owned()).collect()
}
/// The value in a `data` box: text, a number, or how large it is.
fn data_of(b: &[u8], d: std::ops::Range<usize>) -> Option<(u32, &[u8])> {
    let kind = be32(b, d.start)? as u32 & 0xFF_FFFF;
    b.get(d.start + 8..d.end).map(|v| (kind, v))
}
fn list(b: &[u8], d: std::ops::Range<usize>, names: &[String], found: &mut Found) {
    for item in parts::boxes(b, d) {
        let inner = parts::boxes(b, item.data.clone());
        let mut name = match u32::from_be_bytes(item.name) as usize {
            n if n >= 1 && n <= names.len() => names[n - 1].clone(),
            _ => cc(&item.name),
        };
        if &item.name == b"----"
            && let Some(n) = inner.iter().find(|x| &x.name == b"name")
        {
            name = String::from_utf8_lossy(&b[(n.data.start + 4).min(n.data.end)..n.data.end]).into_owned();
        }
        for x in inner.iter().filter(|x| &x.name == b"data") {
            let Some((kind, v)) = data_of(b, x.data.clone()) else { continue };
            let text = match kind {
                1 | 4 => String::from_utf8_lossy(v).into_owned(),
                2 | 5 => String::from_utf16_lossy(&v.chunks_exact(2).map(|c| u16::from_be_bytes([c[0], c[1]])).collect::<Vec<_>>()),
                13 | 14 | 27 => format!("Picture, {}", bytes_text(v.len() as u64)),
                21 | 22 | 65..=78 if v.len() <= 8 => v.iter().fold(0u64, |a, x| a << 8 | u64::from(*x)).to_string(),
                23 if v.len() == 4 => f32::from_be_bytes(v.try_into().unwrap_or_default()).to_string(),
                24 if v.len() == 8 => f64::from_be_bytes(v.try_into().unwrap_or_default()).to_string(),
                0 if matches!(&item.name, b"trkn" | b"disk") && v.len() >= 6 => format!("{} of {}", u16::from_be_bytes([v[2], v[3]]), u16::from_be_bytes([v[4], v[5]])),
                0 if v.len() <= 8 => v.iter().fold(0u64, |a, x| a << 8 | u64::from(*x)).to_string(),
                _ => bytes_text(v.len() as u64),
            };
            tag(&name, &text, "MP4", found);
        }
    }
}
fn user(b: &[u8], d: std::ops::Range<usize>, found: &mut Found) {
    for x in parts::boxes(b, d) {
        let v = &b[x.data.clone()];
        match &x.name {
            b"meta" => meta(b, &x.data, found),
            b"XMP_" => {
                xmp::read(&crate::documents::decode(v), found);
            }
            b"loci" => {
                // Version, language, a name, what it is, then three numbers with sixteen bits after the point.
                let Some(z) = v.get(6..).and_then(|r| r.iter().position(|c| *c == 0)).map(|p| p + 6) else { continue };
                let p = |i: usize| be32(v, z + 2 + i * 4).map(|n| f64::from(n as u32 as i32) / 65536.0);
                if let (Some(lon), Some(lat)) = (p(0), p(1)) {
                    tag("loci", &format!("{lat:+010.6}{lon:+011.6}/"), "MP4", found);
                }
                tag("location.name", &String::from_utf8_lossy(&v[6..z]), "MP4 loci", found);
            }
            n if n[0] == 0xA9 || matches!(n, b"auth" | b"titl" | b"dscp" | b"cprt" | b"perf" | b"albm" | b"yrrc" | b"kywd") => {
                // Text with its length and its language in front, or a list like that of iTunes.
                let text = if v.get(4..8) == Some(b"data") {
                    data_of(v, 8..v.len()).map(|x| String::from_utf8_lossy(x.1).into_owned())
                } else if n[0] == 0xA9 {
                    v.get(..2).map(|l| u16::from_be_bytes([l[0], l[1]]) as usize).and_then(|l| v.get(4..4 + l)).map(|t| String::from_utf8_lossy(t).into_owned())
                } else {
                    v.get(6..).map(|t| String::from_utf8_lossy(t).into_owned())
                };
                let name = match n {
                    b"titl" => "title".into(),
                    b"dscp" => "description".into(),
                    b"perf" => "performer".into(),
                    b"albm" => "album".into(),
                    b"kywd" => "keywords".into(),
                    n => cc(n),
                };
                tag(&name, &text.unwrap_or_else(|| bytes_text(v.len() as u64)), "MP4", found);
            }
            b"FIRM" => tag("FIRM", &String::from_utf8_lossy(v), "GoPro", found),
            b"CAME" | b"MUID" | b"GUMI" => tag(&cc(&x.name), &hex::encode(&v[..v.len().min(32)]), "GoPro", found),
            b"LENS" => tag("LENS", &String::from_utf8_lossy(v), "GoPro", found),
            b"GPMF" => {
                found.add("mp4.gpmf", Group::Privacy, "Settings and sensors of the camera", "GoPro GPMF", bytes_text(v.len() as u64), Some(Sort::Device));
            }
            b"name" | b"hnti" | b"hinf" | b"free" | b"skip" | b"tagc" | b"\0\0\0\0" => {}
            n => {
                found.add(format!("mp4.udta.{}", cc(n)), Group::Privacy, "Data of a program", &format!("MP4 udta/{}", cc(n)), bytes_text(v.len() as u64), Some(Sort::Hidden));
            }
        }
    }
}
fn meta(b: &[u8], d: &std::ops::Range<usize>, found: &mut Found) {
    let inner = parts::boxes(b, meta_inside(b, d));
    let names = inner.iter().find(|x| &x.name == b"keys").map(|x| keys(b, x.data.clone())).unwrap_or_default();
    for x in inner.iter().filter(|x| &x.name == b"ilst") {
        list(b, x.data.clone(), &names, found);
    }
}

/// The time in `mvhd`, `tkhd` and `mdhd`: seconds since 1904, in 4 or 8 bytes. (created, changed)
fn times(b: &[u8], d: &std::ops::Range<usize>) -> Option<(i64, i64)> {
    let long = *b.get(d.start)? == 1;
    let n = |i: usize| -> Option<i64> {
        Some(if long { u64::from_be_bytes(b.get(d.start + 4 + i * 8..d.start + 12 + i * 8)?.try_into().ok()?) as i64 } else { i64::from(be32(b, d.start + 4 + i * 4)? as u32) })
    };
    Some((n(0)?, n(1)?))
}
fn when(secs: i64) -> Option<String> {
    (secs > 0).then_some(())?;
    let t = chrono::DateTime::from_timestamp(secs.checked_sub(FROM_1904)?, 0)?;
    // Cameras without a set clock write 1904 or 1970: that is not a date.
    (t.timestamp() > 86_400 * 365).then(|| t.format("%Y-%m-%dT%H:%M:%S").to_string())
}

/// When a film was made, in UTC, without looking at anything else in it.
pub fn film_date(path: &Path) -> Option<String> {
    let mut f = File::open(path).ok()?;
    let t = top(&mut f).ok()?.0.into_iter().find(|t| &t.name == b"moov")?;
    let b = load(&mut f, &t).ok()?;
    let x = parts::boxes(&b, t.head as usize..b.len()).into_iter().find(|x| &x.name == b"mvhd")?;
    when(times(&b, &x.data)?.0)
}

/// The kinds of tracks that are not a picture, a sound or a subtitle: sensors and the place, second by second.
pub fn sensor(handler: &[u8], format: &[u8]) -> Option<&'static str> {
    Some(match format {
        b"gpmd" => "Sensors of a GoPro: its place, speed and movements, all along the film",
        b"camm" => "Movements of the camera, and often its place, all along the film",
        b"djmd" | b"dbgi" => "Data of a drone: its place and its flight, all along the film",
        b"rtmd" => "Data of a Sony camera, all along the film",
        b"mebx" => "Data of an iPhone, all along the film",
        b"tmcd" => "Time code: the clock and the name of the camera",
        _ if handler == b"meta" => "Data that runs along the film",
        _ => return None,
    })
}
/// (handler, format, box of the track) of every track in `moov`.
pub fn tracks(b: &[u8], moov: std::ops::Range<usize>) -> Vec<([u8; 4], [u8; 4], std::ops::Range<usize>)> {
    parts::boxes(b, moov)
        .into_iter()
        .filter(|x| &x.name == b"trak")
        .map(|t| {
            let down = |r: std::ops::Range<usize>, n: &[u8; 4]| parts::boxes(b, r).into_iter().find(|x| &x.name == n).map(|x| x.data);
            let mdia = down(t.data.clone(), b"mdia");
            let four = |i: usize| b.get(i..i + 4).and_then(|x| x.try_into().ok()).unwrap_or_default();
            let handler = mdia.clone().and_then(|m| down(m, b"hdlr")).map(|h| four(h.start + 8)).unwrap_or_default();
            let format = mdia.and_then(|m| down(m, b"minf")).and_then(|m| down(m, b"stbl")).and_then(|s| down(s, b"stsd")).map(|s| four(s.start + 12)).unwrap_or_default();
            (handler, format, t.whole)
        })
        .collect()
}

fn mp4(path: &Path, found: &mut Found) -> std::io::Result<()> {
    let mut f = File::open(path)?;
    let (list, end) = top(&mut f)?;
    let whole = f.metadata()?.len();
    if whole - end > 32 {
        found.say("mp4.behind", Group::Privacy, "Behind the end of the film", "after the last box", bytes_text(whole - end), Some("Data that does not belong to the film".into()), Some(Sort::Hidden));
    }
    let mut seen = false;
    for t in &list {
        match &t.name {
            b"moov" => {
                seen = true;
                let b = load(&mut f, t)?;
                let inside = t.head as usize..b.len();
                for x in parts::boxes(&b, inside.clone()) {
                    match &x.name {
                        b"udta" => user(&b, x.data, found),
                        b"meta" => meta(&b, &x.data, found),
                        b"mvhd" => {
                            if let Some((c, m)) = times(&b, &x.data) {
                                for (secs, role, label, id) in [(c, When::Created, "Written on", "mp4.created"), (m, When::Modified, "Changed", "mp4.modified")] {
                                    if let Some(at) = when(secs) {
                                        found.say(id, if found.kind.family == super::kind::Family::Audio { Group::Audio } else { Group::Video }, label, "MP4 mvhd", &at, Some("Meant to be UTC. Some cameras write their own local time here".into()), Some(Sort::Time));
                                        found.date(KeyDate {
                                            role,
                                            at,
                                            zone: Some("+00:00".into()),
                                            zone_from: ZoneFrom::Utc,
                                            source: "MP4 mvhd".into(),
                                        });
                                    }
                                }
                            }
                        }
                        b"trak" => {
                            for y in parts::boxes(&b, x.data) {
                                match &y.name {
                                    b"udta" => user(&b, y.data, found),
                                    b"meta" => meta(&b, &y.data, found),
                                    _ => {}
                                }
                            }
                        }
                        _ => {}
                    }
                }
                let mut n = 0;
                for (h, k, _) in tracks(&b, inside) {
                    n += 1;
                    if let Some(what) = sensor(&h, &k) {
                        found.add(format!("mp4.track{n}"), Group::Privacy, "A track of data", &format!("MP4 {}/{}", cc(&h), cc(&k)), what, Some(if matches!(&k, b"gpmd" | b"camm" | b"djmd" | b"dbgi" | b"rtmd") { Sort::Location } else { Sort::Hidden }));
                        if matches!(&k, b"gpmd" | b"camm" | b"djmd") {
                            found.note("warn", "The camera wrote where it was all along this film, in a track of its own.");
                        }
                    }
                }
            }
            b"meta" => {
                let b = load(&mut f, t)?;
                meta(&b, &(t.head as usize..b.len()), found);
            }
            b"uuid" if t.len < 16 << 20 => {
                let b = load(&mut f, t)?;
                let d = &b[t.head as usize..];
                if d.starts_with(&XMP_UUID) {
                    xmp::read(&crate::documents::decode(&d[16..]), found);
                }
            }
            _ => {}
        }
    }
    if !seen {
        found.note("warn", "This film is not whole: its table of contents is missing. That happens when a recording is cut off.");
    }
    Ok(())
}

/* ---------------------------------------------------------------- MP3 */

pub fn sync(b: &[u8]) -> Option<usize> {
    b.get(..4)?.iter().try_fold(0usize, |a, x| (*x < 128).then_some(a << 7 | *x as usize))
}
/// How long the block of ID3v2 at the beginning is, with its head.
pub fn id3_len(b: &[u8]) -> Option<usize> {
    if !b.starts_with(b"ID3") || b.len() < 10 {
        return None;
    }
    // A foot is ten bytes more.
    Some(sync(&b[6..])? + if b[5] & 0x10 != 0 { 20 } else { 10 })
}
pub fn words(enc: u8, v: &[u8]) -> String {
    let t = match enc {
        1 | 2 => {
            let (le, v) = match v {
                [0xFF, 0xFE, r @ ..] => (true, r),
                [0xFE, 0xFF, r @ ..] => (false, r),
                r => (enc == 1, r),
            };
            String::from_utf16_lossy(&v.chunks_exact(2).map(|c| if le { u16::from_le_bytes([c[0], c[1]]) } else { u16::from_be_bytes([c[0], c[1]]) }).collect::<Vec<_>>())
        }
        3 => String::from_utf8_lossy(v).into_owned(),
        _ => match std::str::from_utf8(v) {
            Ok(t) => t.to_string(),
            Err(_) => encoding_rs::mem::decode_latin1(v).into_owned(),
        },
    };
    t.replace('\u{feff}', "").split('\0').map(str::trim).filter(|x| !x.is_empty()).collect::<Vec<_>>().join(" / ")
}
/// Cut at the first end of a text, which is two bytes long in the wide encodings.
pub fn cut(enc: u8, v: &[u8]) -> (&[u8], &[u8]) {
    if enc == 1 || enc == 2 {
        let i = v.chunks_exact(2).position(|c| c == [0, 0]).map_or(v.len(), |i| i * 2);
        (&v[..i], v.get(i + 2..).unwrap_or(&[]))
    } else {
        let i = v.iter().position(|c| *c == 0).unwrap_or(v.len());
        (&v[..i], v.get(i + 1..).unwrap_or(&[]))
    }
}
pub fn id3(b: &[u8], found: &mut Found) {
    let Some(len) = id3_len(b) else { return };
    let (ver, flags) = (b[3], b[5]);
    let body = &b[10..len.min(b.len())];
    let whole: Vec<u8> = if flags & 0x80 != 0 && ver < 4 { unsync(body) } else { body.to_vec() };
    let mut i = if flags & 0x40 != 0 && ver >= 3 { be32(&whole, 0).map_or(0, |n| if ver == 4 { sync(&whole).unwrap_or(0) } else { n + 4 }) } else { 0 };
    let from = "ID3";
    let mut covers = 0;
    while let Some(h) = whole.get(i..i + if ver == 2 { 6 } else { 10 }) {
        let (id, size) = if ver == 2 {
            (String::from_utf8_lossy(&h[..3]).into_owned(), (h[3] as usize) << 16 | (h[4] as usize) << 8 | h[5] as usize)
        } else {
            (String::from_utf8_lossy(&h[..4]).into_owned(), if ver == 4 { sync(&h[4..]).unwrap_or(usize::MAX) } else { be32(h, 4).unwrap_or(usize::MAX) })
        };
        if !id.bytes().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit()) {
            break;
        }
        let Some(raw) = whole.get(i + h.len()..(i + h.len()).saturating_add(size)) else { break };
        i += h.len() + size;
        // Rare: a frame of its own way (stuffed, with its length in front, or packed).
        let more = if ver == 4 { h[9] } else { 0 };
        let mut d = if more & 1 != 0 { raw.get(4..).unwrap_or(&[]).to_vec() } else { raw.to_vec() };
        if more & 2 != 0 {
            d = unsync(&d);
        }
        let Some((&enc, v)) = d.split_first() else { continue };
        match id.as_str() {
            "TXXX" | "TXX" | "WXXX" | "WXX" => {
                let (name, value) = cut(enc, v);
                tag(&format!("{id}:{}", words(enc, name)), &words(if id.starts_with('W') { 0 } else { enc }, value), from, found);
            }
            "COMM" | "COM" | "USLT" | "ULT" => {
                let (_, value) = cut(enc, v.get(3..).unwrap_or(&[]));
                tag(&id, &words(enc, value), from, found);
            }
            "APIC" | "PIC" => {
                covers += 1;
                tag(&id, &format!("Picture, {}", bytes_text(v.len() as u64)), from, found);
            }
            "PRIV" | "UFID" | "UFI" | "GEOB" => {
                let (owner, rest) = cut(0, &d);
                tag(&id, &format!("{} ({})", words(0, owner), bytes_text(rest.len() as u64)), from, found);
            }
            id if id.starts_with('T') => tag(id, &words(enc, v), from, found),
            id if id.starts_with('W') => tag(id, &words(0, &d), from, found),
            _ => {
                found.add(format!("id3.{id}"), Group::Technical, "Other field", &format!("ID3 {id}"), bytes_text(d.len() as u64), Some(Sort::Comment));
            }
        }
    }
    let _ = covers;
}
pub fn unsync(b: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        out.push(b[i]);
        i += if b[i] == 0xFF && b.get(i + 1) == Some(&0) { 2 } else { 1 };
    }
    out
}
/// The old tags at the end of an MP3: 128 bytes of ID3v1, and before them those of APE. How long they are together.
pub fn tail_len(end: &[u8]) -> usize {
    let mut n = 0;
    if end.len() >= 128 && &end[end.len() - 128..end.len() - 125] == b"TAG" {
        n = 128;
    }
    loop {
        let e = &end[..end.len() - n];
        if e.len() >= 32 && &e[e.len() - 32..e.len() - 24] == b"APETAGEX" {
            let f = &e[e.len() - 32..];
            let (size, flags) = (u32::from_le_bytes(f[12..16].try_into().unwrap_or_default()) as usize, u32::from_le_bytes(f[20..24].try_into().unwrap_or_default()));
            let all = size + if flags & 0x8000_0000 != 0 { 32 } else { 0 };
            if size < 32 || all > e.len() {
                return n;
            }
            n += all;
        } else if e.len() >= 10 && &e[e.len() - 10..e.len() - 7] == b"3DI" {
            // ID3v2.4 written at the end.
            match sync(&e[e.len() - 4..]).map(|s| s + 20).filter(|s| *s <= e.len()) {
                Some(s) => n += s,
                None => return n,
            }
        } else if e.len() >= 15 && &e[e.len() - 9..] == b"LYRICS200" {
            match std::str::from_utf8(&e[e.len() - 15..e.len() - 9]).ok().and_then(|s| s.parse::<usize>().ok()).map(|s| s + 15).filter(|s| *s <= e.len()) {
                Some(s) => n += s,
                None => return n,
            }
        } else {
            return n;
        }
    }
}
fn old_tags(end: &[u8], found: &mut Found) {
    if end.len() >= 128 {
        let t = &end[end.len() - 128..];
        if t.starts_with(b"TAG") {
            for (name, r) in [("title", 3..33), ("artist", 33..63), ("album", 63..93), ("year", 93..97), ("comment", 97..125)] {
                tag(name, &words(0, &t[r]), "ID3v1", found);
            }
        }
    }
    let Some(at) = end.windows(8).rposition(|w| w == b"APETAGEX") else { return };
    let f = &end[at..];
    let Some(size) = f.get(12..16).map(|x| u32::from_le_bytes(x.try_into().unwrap_or_default()) as usize) else { return };
    let mut v = end.get((at + 32).saturating_sub(size)..at).unwrap_or(&[]);
    while v.len() > 9 {
        let n = u32::from_le_bytes(v[..4].try_into().unwrap_or_default()) as usize;
        let Some(z) = v[8..].iter().position(|c| *c == 0).map(|p| p + 8) else { break };
        let Some(value) = v.get(z + 1..(z + 1).saturating_add(n)) else { break };
        let name = String::from_utf8_lossy(&v[8..z]).into_owned();
        tag(&name, &if value.contains(&0) && name.to_ascii_lowercase().contains("cover") { format!("Picture, {}", bytes_text(n as u64)) } else { words(3, value) }, "APE", found);
        v = &v[z + 1 + n..];
    }
}

/* ---------------------------------------------------------------- FLAC, Ogg, WAV, AIFF */

fn comments(b: &[u8], from: &str, found: &mut Found) {
    let n32 = |i: usize| b.get(i..i + 4).map(|x| u32::from_le_bytes(x.try_into().unwrap_or_default()) as usize);
    let Some(l) = n32(0) else { return };
    let mut i = 4usize.saturating_add(l);
    if let Some(v) = b.get(4..i) {
        tag("vendor", &String::from_utf8_lossy(v), from, found);
    }
    let count = n32(i).unwrap_or(0);
    i += 4;
    for _ in 0..count.min(5000) {
        let Some(v) = n32(i).and_then(|l| b.get(i + 4..(i + 4).checked_add(l)?)) else { break };
        i += 4 + v.len();
        let t = String::from_utf8_lossy(v);
        if let Some((k, v)) = t.split_once('=') {
            tag(k, &if k.eq_ignore_ascii_case("METADATA_BLOCK_PICTURE") || k.eq_ignore_ascii_case("COVERART") { format!("Picture, {}", bytes_text(v.len() as u64 * 3 / 4)) } else { v.to_string() }, from, found);
        }
    }
}
/// The blocks in front of the sound of a FLAC: (kind, place of the whole, place of what is in it).
pub fn flac(b: &[u8]) -> Option<(Vec<(u8, std::ops::Range<usize>, std::ops::Range<usize>)>, usize)> {
    let start = id3_len(b).unwrap_or(0);
    if b.get(start..start + 4)? != b"fLaC" {
        return None;
    }
    let mut i = start + 4;
    let mut out = vec![];
    loop {
        let h = b.get(i..i + 4)?;
        let len = (h[1] as usize) << 16 | (h[2] as usize) << 8 | h[3] as usize;
        b.get(i + 4 + len..)?;
        out.push((h[0] & 127, i..i + 4 + len, i + 4..i + 4 + len));
        i += 4 + len;
        if h[0] & 128 != 0 {
            return Some((out, i));
        }
    }
}
/// The first packets of an Ogg, put together from its pages.
fn packets(b: &[u8], most: usize) -> Vec<Vec<u8>> {
    let (mut i, mut out, mut cur) = (0usize, vec![], vec![]);
    while out.len() < most && b.get(i..i + 4) == Some(b"OggS") {
        let Some(n) = b.get(i + 26).map(|n| *n as usize) else { break };
        let Some(table) = b.get(i + 27..i + 27 + n) else { break };
        let mut at = i + 27 + n;
        for l in table {
            let Some(d) = b.get(at..at + *l as usize) else { return out };
            cur.extend_from_slice(d);
            at += *l as usize;
            if *l < 255 {
                out.push(std::mem::take(&mut cur));
            }
        }
        i = at;
    }
    out
}
/// The pieces of a WAV or AIFF, without loading the sound: (name, where its content is, how long).
pub fn pieces(f: &mut File, big: bool) -> std::io::Result<Vec<([u8; 4], u64, u64)>> {
    let end = f.seek(SeekFrom::End(0))?;
    let (mut i, mut out) = (12u64, vec![]);
    while i + 8 <= end && out.len() < 10_000 {
        f.seek(SeekFrom::Start(i))?;
        let mut h = [0u8; 8];
        f.read_exact(&mut h)?;
        let n: [u8; 4] = h[4..].try_into().unwrap_or_default();
        let len = u64::from(if big { u32::from_be_bytes(n) } else { u32::from_le_bytes(n) });
        out.push((h[..4].try_into().unwrap_or_default(), i + 8, len.min(end - i - 8)));
        i += 8 + len + (len & 1);
    }
    Ok(out)
}
fn wave(path: &Path, big: bool, found: &mut Found) -> std::io::Result<()> {
    let mut f = File::open(path)?;
    for (name, at, len) in pieces(&mut f, big)? {
        if len > 32 << 20 || matches!(&name, b"data" | b"SSND" | b"fmt " | b"COMM" | b"fact" | b"PEAK" | b"FVER" | b"JUNK" | b"PAD " | b"FLLR" | b"idx1" | b"RIFF") {
            continue;
        }
        f.seek(SeekFrom::Start(at))?;
        let mut v = vec![0u8; len as usize];
        f.read_exact(&mut v)?;
        let from = if big { "AIFF" } else { "WAV" };
        match &name {
            b"LIST" if v.starts_with(b"INFO") => {
                for c in parts::riff_in(&v, 4..v.len()) {
                    tag(&cc(&c.name), &crate::documents::decode(&v[c.data.clone()]), "WAV INFO", found);
                }
            }
            b"LIST" => {}
            b"id3 " | b"ID3 " => id3(&v, found),
            b"bext" => {
                let t = |a: usize, b: usize| v.get(a..b).map(|x| words(0, cut(0, x).0)).unwrap_or_default();
                tag("description", &t(0, 256), "WAV bext", found);
                tag("Originator", &t(256, 288), "WAV bext", found);
                tag("OriginatorReference", &t(288, 320), "WAV bext", found);
                let day = format!("{} {}", t(320, 330), t(330, 338));
                tag("date_recorded", day.trim(), "WAV bext", found);
            }
            b"iXML" | b"axml" => {
                found.add(format!("wav.{}", cc(&name)), Group::Privacy, "Notes of the recorder", &format!("{from} {}", cc(&name)), crate::documents::decode(&v), Some(Sort::Device));
            }
            b"_PMX" => {
                xmp::read(&crate::documents::decode(&v), found);
            }
            b"NAME" | b"AUTH" | b"(c) " | b"ANNO" => tag(&cc(&name), &words(0, &v), from, found),
            n => {
                found.add(format!("wav.{}", cc(n)), Group::Technical, "Other piece", &format!("{from} {}", cc(n)), bytes_text(len), Some(Sort::Comment));
            }
        }
    }
    Ok(())
}

/* ---------------------------------------------------------------- the technical side, from FFprobe */

/// Asks FFprobe, and does not wait longer than a file deserves.
pub fn ask(path: &Path) -> Option<Value> {
    let bin = ConverterManager::find_binary("ffprobe")?;
    let mut child = crate::std_cmd_no_window(bin)
        .args(["-v", "error", "-show_format", "-show_streams", "-show_chapters", "-of", "json"])
        .arg(path)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let mut out = child.stdout.take()?;
    let read = std::thread::spawn(move || {
        let mut b = vec![];
        let _ = out.by_ref().take(32 << 20).read_to_end(&mut b);
        b
    });
    let t = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if t.elapsed() < Duration::from_secs(25) => std::thread::sleep(Duration::from_millis(8)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
    serde_json::from_slice(&read.join().ok()?).ok()
}
fn text_of(v: &Value) -> String {
    v.as_str().map(str::to_string).unwrap_or_else(|| if v.is_null() { String::new() } else { v.to_string() })
}
fn clock(secs: f64) -> String {
    let s = secs.round() as u64;
    if s >= 3600 { format!("{}:{:02}:{:02}", s / 3600, s / 60 % 60, s % 60) } else { format!("{}:{:02}", s / 60, s % 60) }
}
fn rate(v: &str) -> Option<f64> {
    let (a, b) = v.split_once('/')?;
    let (a, b): (f64, f64) = (a.parse().ok()?, b.parse().ok()?);
    (a > 0.0 && b > 0.0).then(|| a / b)
}
fn technical(v: &Value, own: bool, found: &mut Found) {
    let film = found.kind.family == super::kind::Family::Video;
    let main = if film { Group::Video } else { Group::Audio };
    let f = &v["format"];
    let num = |v: &Value| v.as_str().and_then(|s| s.parse::<f64>().ok()).or_else(|| v.as_f64());
    if let Some(d) = num(&f["duration"]) {
        found.add("media.length", main, "Length", "duration", clock(d), None);
    }
    if let Some(r) = num(&f["bit_rate"]) {
        found.add("media.rate", main, "Weight of a second", "bit rate", if r >= 1e6 { format!("{:.1} Mbit/s", r / 1e6) } else { format!("{:.0} kbit/s", r / 1e3) }, None);
    }
    if !own {
        for (k, x) in f["tags"].as_object().into_iter().flatten() {
            tag(k, &text_of(x), "FFprobe", found);
        }
    }
    let none = vec![];
    for (i, s) in v["streams"].as_array().unwrap_or(&none).iter().enumerate() {
        let kind = s["codec_type"].as_str().unwrap_or("");
        let codec = s["codec_long_name"].as_str().or_else(|| s["codec_name"].as_str()).unwrap_or("unknown").to_string();
        let id = |n: &str| format!("media.{i}.{n}");
        match kind {
            "video" if s["disposition"]["attached_pic"].as_i64() == Some(1) => {}
            "video" => {
                found.add(id("codec"), Group::Video, "Kind of picture", "video codec", codec, None);
                found.add(id("size"), Group::Video, "Dimensions", "pixels", format!("{} × {}", s["width"], s["height"]), None);
                if let Some(r) = rate(s["avg_frame_rate"].as_str().unwrap_or("")) {
                    found.add(id("fps"), Group::Video, "Pictures a second", "frame rate", format!("{:.2}", r).trim_end_matches('0').trim_end_matches('.').to_string(), None);
                }
                if let Some(t) = s["color_transfer"].as_str().filter(|t| *t == "smpte2084" || *t == "arib-std-b67") {
                    found.add(id("hdr"), Group::Video, "Bright colours (HDR)", "color transfer", if t == "smpte2084" { "HDR10 (PQ)" } else { "HLG" }, None);
                }
                if let Some(r) = s["side_data_list"].as_array().and_then(|l| l.iter().find_map(|x| x["rotation"].as_i64())) {
                    found.add(id("turn"), Group::Video, "Turned by", "rotation", format!("{r}°"), None);
                }
            }
            "audio" => {
                found.add(id("codec"), Group::Audio, "Kind of sound", "audio codec", codec, None);
                if let Some(r) = num(&s["sample_rate"]) {
                    found.add(id("rate"), Group::Audio, "Samples a second", "sample rate", format!("{r:.0} Hz"), None);
                }
                if let Some(c) = s["channels"].as_u64() {
                    found.add(id("channels"), Group::Audio, "Channels", "channels", match c {
                        1 => "1, mono".into(),
                        2 => "2, stereo".into(),
                        n => format!("{n}, {}", s["channel_layout"].as_str().unwrap_or("surround")),
                    }, None);
                }
            }
            "subtitle" => {
                found.add(id("codec"), Group::Video, "Subtitles", "subtitle codec", format!("{codec} {}", s["tags"]["language"].as_str().unwrap_or("")), None);
            }
            _ => {}
        }
        for (k, x) in s["tags"].as_object().into_iter().flatten() {
            let v = text_of(x);
            // Every film has them, and they say nothing.
            let dull = matches!(k.to_ascii_lowercase().as_str(), "language" | "vendor_id" | "duration" | "bps" | "number_of_frames" | "number_of_bytes" | "_statistics_writing_app" | "_statistics_tags" | "_statistics_writing_date_utc" | "timecode") || k.starts_with("DURATION") || k.starts_with("BPS") || k.starts_with("NUMBER_OF") || k.starts_with("_STAT") || matches!(v.as_str(), "VideoHandler" | "SoundHandler" | "GPAC ISO Video Handler" | "ISO Media file produced by Google Inc." | "[0][0][0][0]");
            if !dull && (!own || !matches!(k.as_str(), "creation_time")) {
                found.add(id(k), Group::Technical, known(k).0, &format!("FFprobe track {} {k}", i + 1), v, known(k).2.or(Some(Sort::Software)));
            }
        }
    }
    let chapters = v["chapters"].as_array().map_or(0, Vec::len);
    if chapters > 0 {
        found.add("media.chapters", main, "Chapters", "chapters", chapters.to_string(), Some(Sort::Document));
    }
}

fn head(path: &Path, most: u64) -> std::io::Result<Vec<u8>> {
    let mut b = vec![];
    File::open(path)?.take(most).read_to_end(&mut b)?;
    Ok(b)
}
pub fn ending(path: &Path, most: u64) -> std::io::Result<Vec<u8>> {
    let mut f = File::open(path)?;
    let end = f.metadata()?.len();
    f.seek(SeekFrom::Start(end.saturating_sub(most)))?;
    let mut b = vec![];
    f.read_to_end(&mut b)?;
    Ok(b)
}

pub fn read(path: &Path, found: &mut Found) -> std::io::Result<()> {
    let mut own = true;
    match found.kind.id {
        "mp4" | "mov" | "3gp" | "m4a" => mp4(path, found)?,
        "mp3" => {
            id3(&head(path, 64 << 20)?, found);
            old_tags(&ending(path, 1 << 20)?, found);
        }
        "flac" => {
            let b = head(path, 128 << 20)?;
            id3(&b, found);
            for (k, _, d) in flac(&b).map(|x| x.0).unwrap_or_default() {
                match k {
                    4 => comments(&b[d], "FLAC", found),
                    6 => tag("covr", &format!("Picture, {}", bytes_text(d.len() as u64)), "FLAC picture", found),
                    2 => {
                        found.add("flac.app", Group::Privacy, "Data of a program", "FLAC application", String::from_utf8_lossy(&b[d.start..(d.start + 4).min(d.end)]).into_owned(), Some(Sort::Identifier));
                    }
                    _ => {}
                }
            }
        }
        "ogg" => {
            for p in packets(&head(path, 32 << 20)?, 3) {
                if let Some(c) = p.strip_prefix(b"\x03vorbis").or_else(|| p.strip_prefix(b"OpusTags")).or_else(|| p.strip_prefix(b"\x81theora")) {
                    comments(c, "Ogg", found);
                }
            }
        }
        "wav" => wave(path, false, found)?,
        "aiff" => wave(path, true, found)?,
        // Its pieces are those of a WAV; FFprobe says the rest.
        "avi" => {
            wave(path, false, found)?;
            own = false;
        }
        _ => own = false,
    }
    match ask(path) {
        Some(v) => technical(&v, own, found),
        None => found.note("info", if own { "The technical details need FFmpeg, which did not answer. What is written in the file is all here." } else { "This kind of file is read with FFmpeg, which did not answer: nothing can be said about what is written in it." }),
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::super::kind;
    use super::*;

    pub fn look(path: &Path, name: &str) -> Found {
        let k = kind::of(path, name).unwrap();
        let mut f = Found::new("x", name, 1, k, true);
        read(path, &mut f).unwrap();
        f
    }

    #[test]
    fn places_in_the_way_of_films() {
        assert_eq!(iso6709("+44.4150+012.2010+003.500/"), Some((44.415, 12.201, Some(3.5))));
        assert_eq!(iso6709("-33.8688+151.2093/"), Some((-33.8688, 151.2093, None)));
        let (a, b, _) = iso6709("+4424.90+01212.06/").unwrap();
        assert!((a - 44.415).abs() < 1e-9 && (b - 12.201).abs() < 1e-9);
        for bad in ["", "Ravenna", "+91.0+012.0/", "+44.4", "+00.0000+000.0000/"] {
            assert_eq!(iso6709(bad), None, "{bad}");
        }
    }

    #[test]
    fn a_film_of_a_phone_says_when_with_what_and_where() {
        let Some(ff) = ConverterManager::find_binary("ffmpeg") else { return };
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("a.mov");
        let ok = std::process::Command::new(ff)
            .args(["-v", "error", "-f", "lavfi", "-i", "testsrc=s=160x120:d=1:r=10", "-f", "lavfi", "-i", "sine=d=1", "-movflags", "use_metadata_tags"])
            .args(["-metadata", "com.apple.quicktime.make=Fairphone", "-metadata", "com.apple.quicktime.model=FP9", "-metadata", "com.apple.quicktime.location.ISO6709=+44.4150+012.2010+003.500/"])
            .args(["-metadata", "com.apple.quicktime.creationdate=2024-06-01T12:33:21+0200", "-metadata", "creation_time=2024-06-01T10:33:21Z", "-metadata", "com.apple.quicktime.author=Ada Rossi"])
            .args(["-pix_fmt", "yuv420p", "-y"])
            .arg(&p)
            .status()
            .unwrap();
        assert!(ok.success());
        let f = look(&p, "a.mov");
        assert_eq!(f.key.device.iter().map(|x| x.value.as_str()).filter(|x| !x.starts_with("Lavf")).collect::<Vec<_>>(), ["Fairphone", "FP9"]);
        assert_eq!(f.key.author[0].value, "Ada Rossi");
        let place = f.key.place.unwrap();
        assert_eq!((place.lat, place.lon, place.altitude), (44.415, 12.201, Some(3.5)));
        let c = f.key.dates.iter().find(|x| x.role == When::Captured).unwrap();
        assert_eq!((c.at.as_str(), c.zone.as_deref()), ("2024-06-01T12:33:21", Some("+02:00")));
        assert!(f.key.dates.iter().any(|x| x.role == When::Created && x.at == "2024-06-01T10:33:21" && x.zone_from == ZoneFrom::Utc));
        assert!(f.fields.iter().any(|x| x.label == "Dimensions" && x.value == "160 × 120"));
    }

    #[test]
    fn songs_say_who_sings_and_never_show_the_words() {
        let Some(ff) = ConverterManager::find_binary("ffmpeg") else { return };
        let d = tempfile::tempdir().unwrap();
        for name in ["a.mp3", "a.flac", "a.ogg", "a.wav", "a.m4a", "a.mkv", "a.aiff"] {
            let p = d.path().join(name);
            let mut c = std::process::Command::new(&ff);
            c.args(["-v", "error", "-f", "lavfi", "-i", "sine=d=1", "-metadata", "title=Prova", "-metadata", "artist=Ada Rossi", "-metadata", "comment=for Marco", "-y"]);
            if name == "a.aiff" {
                c.args(["-write_id3v2", "1"]);
            }
            if name == "a.ogg" {
                c.args(["-c:a", "libvorbis"]);
            }
            assert!(c.arg(&p).status().unwrap().success(), "{name}");
            let f = look(&p, name);
            assert!(f.key.author.iter().any(|x| x.value == "Ada Rossi"), "{name}: {:?}", f.fields);
            assert!(f.fields.iter().any(|x| x.value == "Prova"), "{name}: {:?}", f.fields);
            assert!(f.fields.iter().any(|x| x.label == "Samples a second"), "{name}");
        }
    }

    #[test]
    fn the_old_tags_of_an_mp3_are_measured() {
        let mut b = vec![1u8; 500];
        assert_eq!(tail_len(&b), 0);
        let mut ape = b"APETAGEX".to_vec();
        ape.extend(2000u32.to_le_bytes());
        ape.extend(32u32.to_le_bytes());
        ape.extend([0u8; 16]);
        b.extend(&ape);
        b.extend(b"TAG");
        b.extend([0u8; 125]);
        assert_eq!(tail_len(&b), 160);
    }
}
