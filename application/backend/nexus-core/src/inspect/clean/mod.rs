//! A copy without the data you choose, and the proof of it: the copy is read again from nothing, the picture is
//! compared with the one before, and the whole file is searched for the words that were taken out.

pub mod document;
pub mod media;
pub mod picture;

use super::found::{Found, Sort};
use super::look::{Stop, look, sha};
use super::tiff::Choice;
use picture::Says;
use serde::Serialize;
use std::collections::BTreeSet;
use std::fs::File;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::Stdio;

#[derive(Debug, Clone, Serialize)]
pub struct Line {
    pub label: String,
    pub name: String,
    pub value: String,
    pub sort: Sort,
}
#[derive(Debug, Clone, Serialize)]
pub struct Trace {
    pub word: String,
    pub times: usize,
}
#[derive(Debug, Clone, Serialize)]
pub struct Proof {
    pub name: String,
    pub path: String,
    pub size: u64,
    pub sha256: String,
    /// What was there and is not there any more.
    pub removed: Vec<Line>,
    /// What was chosen and is still there.
    pub left: Vec<Line>,
    /// How many things about you stay because they were not chosen.
    pub kept: usize,
    /// What was compared, and whether it is the same: the picture, the sound, the words.
    pub same: Option<(&'static str, bool)>,
    /// The original has the same print as before.
    pub untouched: bool,
    /// Words that were taken out, and are still somewhere in the file.
    pub traces: Vec<Trace>,
    pub remarks: Vec<String>,
    pub after: Found,
}

type Tick<'a> = &'a mut dyn FnMut(u64) -> bool;

fn write(src: &Path, dst: &Path, f: &Found, c: &Choice, says: &mut Says, tick: Tick) -> Result<(), Stop> {
    let id = f.kind.id;
    let damaged = || Stop::Failed("This file is damaged: it cannot be written again safely.".into());
    let whole = |says: &mut Says, how: &dyn Fn(&[u8], &mut Says) -> Option<Vec<u8>>| -> Result<(), Stop> {
        let b = std::fs::read(src)?;
        std::fs::write(dst, how(&b, says).ok_or_else(damaged)?)?;
        Ok(())
    };
    match id {
        "jpeg" => whole(says, &|b, s| picture::jpeg(b, c, s)),
        "png" => whole(says, &|b, s| picture::png(b, c, s)),
        "webp" => whole(says, &|b, s| picture::webp(b, c, s)),
        "gif" => whole(says, &|b, _| picture::gif(b, c)),
        "heic" | "avif" => whole(says, &|b, s| picture::heic(b, c, s)),
        "tiff" | "dng" | "nef" | "cr2" | "arw" | "pef" | "srw" => whole(says, &|b, s| picture::tiff(b, id, c, s)),
        "svg" => whole(says, &|b, _| Some(document::drawing(b, c))),
        "xmp" => whole(says, &|b, _| Some(super::xmp::left(&crate::documents::decode(b), c).unwrap_or_else(|| super::xmp::EMPTY.into()).into_bytes())),
        "txt" | "md" | "csv" | "json" | "xml" | "html" | "code" => whole(says, &|b, s| Some(document::words(b, id, c, s))),
        "mp4" | "mov" | "3gp" | "m4a" => {
            media::whole_copy(src, dst, tick)?;
            media::mp4(dst, c, says)
        }
        "mp3" => media::mp3(src, dst, c, says, tick),
        "flac" => media::flac(src, dst, c, tick),
        "wav" => media::wave(src, dst, false, c, tick),
        "aiff" => media::wave(src, dst, true, c, tick),
        "mkv" | "webm" | "avi" | "ogg" | "aac" | "asf" | "flv" | "ts" | "mpg" => media::packed(src, dst, id, c, says, tick),
        "pdf" => document::pdf(src, dst, c, says, tick),
        "docx" | "xlsx" | "pptx" | "odt" | "ods" | "odp" | "epub" => document::office(src, dst, id, c, says, tick),
        "zip" => document::zip(src, dst, c, says, tick),
        _ => Err(Stop::Failed(f.cleaning.limits.first().cloned().unwrap_or_else(|| "This kind of file cannot be cleaned.".into()))),
    }
}

/// The prints of picture and sound, packet for packet, as FFmpeg hands them out. A cover is not one of them.
fn streams(path: &Path, tick: Tick) -> Option<Vec<String>> {
    let bin = crate::converter::ConverterManager::find_binary("ffmpeg")?;
    let probe = super::media::ask(path)?;
    let maps: Vec<String> = probe["streams"]
        .as_array()?
        .iter()
        .enumerate()
        .filter(|(_, s)| matches!(s["codec_type"].as_str(), Some("video" | "audio")) && s["disposition"]["attached_pic"].as_i64() != Some(1) && s["disposition"]["timed_thumbnails"].as_i64() != Some(1))
        .flat_map(|(i, _)| ["-map".to_string(), format!("0:{i}")])
        .collect();
    if maps.is_empty() {
        return None;
    }
    let mut child = crate::std_cmd_no_window(bin)
        .args(["-nostdin", "-v", "error", "-i"])
        .arg(path)
        .args(maps)
        .args(["-c", "copy", "-f", "streamhash", "-hash", "sha256", "-"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let mut out = child.stdout.take()?;
    let read = std::thread::spawn(move || {
        let mut s = String::new();
        let _ = out.by_ref().take(1 << 20).read_to_string(&mut s);
        s
    });
    loop {
        match child.try_wait() {
            Ok(Some(s)) => {
                let said = read.join().unwrap_or_default();
                // `0,v,SHA256=…`: the number of a track can change, its data cannot.
                let list: Vec<String> = said.lines().filter_map(|l| l.split_once(',').map(|x| x.1.to_string())).collect();
                return (s.success() && !list.is_empty()).then_some(list);
            }
            Ok(None) if tick(0) => std::thread::sleep(std::time::Duration::from_millis(15)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
}

/// Is what you see, hear or read the same as before?
fn compare(a: &Path, b: &Path, f: &Found, c: &Choice, tick: Tick) -> Option<(&'static str, bool)> {
    match f.kind.id {
        "jpeg" | "png" | "webp" | "gif" | "tiff" => {
            let open = |p: &Path| {
                let mut r = image::ImageReader::open(p).ok()?.with_guessed_format().ok()?;
                let mut l = image::Limits::default();
                l.max_alloc = Some(1 << 30);
                r.limits(l);
                r.decode().ok()
            };
            // Both have to be read by somebody who did not write them.
            let (x, y) = (open(a)?, open(b));
            Some(("picture", y.is_some_and(|y| x.width() == y.width() && x.color() == y.color() && x.as_bytes() == y.as_bytes())))
        }
        "dng" | "nef" | "cr2" | "arw" | "pef" | "srw" => {
            // Nothing here can develop a raw photo: the bytes of the picture are compared instead.
            let (x, y) = (std::fs::read(a).ok()?, std::fs::read(b).ok()?);
            let (p, q) = (super::tiff::main_picture(&x), super::tiff::main_picture(&y));
            Some(("raw photo", !p.is_empty() && p == q && p.iter().all(|r| x[r.clone()] == y[r.clone()])))
        }
        "heic" | "avif" => {
            // Nothing here can draw them. But nothing moves in them either: every byte that is not a text about the picture has to be what it was.
            let (x, y) = (std::fs::read(a).ok()?, std::fs::read(b).ok()?);
            let own = super::parts::about(&x)?;
            let mut i = 0;
            let mut same = x.len() == y.len();
            for r in own.iter().chain([&(x.len()..x.len())]) {
                same = same && x.get(i..r.start.max(i)) == y.get(i..r.start.max(i));
                i = i.max(r.end);
            }
            Some(("picture", same))
        }
        "mp4" | "mov" | "3gp" | "m4a" | "mp3" | "flac" | "wav" | "aiff" | "mkv" | "webm" | "avi" | "ogg" | "aac" | "asf" | "flv" | "ts" | "mpg" => {
            let x = streams(a, tick)?;
            let what = if f.kind.family == super::kind::Family::Video { "film" } else { "sound" };
            Some((what, streams(b, tick).is_some_and(|y| x == y)))
        }
        "pdf" => {
            let open = |p: &Path| {
                let d = super::pdf::open(&std::fs::read(p).ok()?).ok()?;
                let n: Vec<u32> = d.get_pages().keys().copied().collect();
                Some((n.len(), n.iter().take(300).map(|p| d.extract_text(&[*p]).unwrap_or_default()).collect::<Vec<_>>()))
            };
            Some(("text", open(a)? == open(b)?))
        }
        // Accepted changes and notes that go are part of the text.
        "docx" | "odt" | "xlsx" | "ods" if !c.any(&[Sort::Hidden, Sort::Comment]) => {
            let open = |p: &Path| crate::documents::read(p, f.kind.id).ok().map(|t| t.to_text());
            Some(("text", open(a)? == open(b)?))
        }
        _ => None,
    }
}

/// Words worth looking for: names, serial numbers, places. Not `Canon`, which is in every manual.
fn words(removed: &[Line]) -> Vec<String> {
    let mut out: Vec<String> = removed
        .iter()
        .filter(|l| matches!(l.sort, Sort::Author | Sort::Identifier | Sort::Device | Sort::Location) && !matches!(l.label.as_str(), "Maker" | "Brand of the device" | "Maker of the lens"))
        .flat_map(|l| l.value.split(", ").map(str::to_string).collect::<Vec<_>>())
        .map(|w| w.trim().to_string())
        .filter(|w| (5..=120).contains(&w.chars().count()) && w.chars().any(char::is_alphabetic) && !w.contains(" sec") && !w.contains("above sea"))
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect();
    out.truncate(40);
    out
}
/// Looks through every byte, also in the way Windows writes letters, and into the parts of a document that is a ZIP.
fn search(path: &Path, id: &str, words: &[String], tick: Tick) -> Result<Vec<Trace>, Stop> {
    if words.is_empty() {
        return Ok(vec![]);
    }
    let esc = |b: &[u8]| b.iter().map(|x| format!("\\x{x:02x}")).collect::<String>();
    let list: Vec<String> = words
        .iter()
        .enumerate()
        .map(|(i, w)| {
            let wide = |f: fn(u16) -> [u8; 2]| w.encode_utf16().flat_map(f).collect::<Vec<u8>>();
            format!("(?P<w{i}>{}|{}|{})", esc(w.as_bytes()), esc(&wide(u16::to_le_bytes)), esc(&wide(u16::to_be_bytes)))
        })
        .collect();
    let r = regex::bytes::RegexBuilder::new(&list.join("|")).unicode(false).size_limit(64 << 20).build().map_err(|_| Stop::Failed("The search could not be made.".into()))?;
    let mut n = vec![0usize; words.len()];
    let mut count = |b: &[u8]| {
        for m in r.captures_iter(b) {
            if let Some(i) = (0..n.len()).find(|i| m.name(&format!("w{i}")).is_some()) {
                n[i] += 1;
            }
        }
    };
    match id {
        "docx" | "xlsx" | "pptx" | "odt" | "ods" | "odp" | "epub" => {
            let mut z = zip::ZipArchive::new(File::open(path)?).map_err(|_| Stop::Failed("The new document cannot be opened again.".into()))?;
            for i in 0..z.len() {
                let Ok(e) = z.by_index(i) else { continue };
                let mut b = vec![];
                e.take(256 << 20).read_to_end(&mut b)?;
                // Between the letters of a word there can be marks of XML: what is read is the text.
                count(&b);
                if !tick(0) {
                    return Err(Stop::Cancelled);
                }
            }
        }
        "pdf" => {
            let b = std::fs::read(path)?;
            count(&b);
            if let Ok(d) = super::pdf::open(&b) {
                for o in d.objects.values() {
                    if let Ok(s) = o.as_stream()
                        && s.dict.has(b"Filter")
                        && let Ok(v) = s.decompressed_content_with_limit(64 << 20)
                    {
                        count(&v);
                    }
                }
                let pages: Vec<u32> = d.get_pages().keys().copied().take(300).collect();
                count(d.extract_text(&pages).unwrap_or_default().as_bytes());
            }
        }
        _ => {
            let mut f = File::open(path)?;
            let mut b = vec![0u8; 4 << 20];
            let mut have = 0;
            loop {
                let k = f.read(&mut b[have..])?;
                if k == 0 {
                    break;
                }
                have += k;
                count(&b[..have]);
                // A word can lie over the border between two pieces.
                let keep = have.min(512);
                b.copy_within(have - keep..have, 0);
                // What was in the part that is kept would be counted twice.
                have = keep;
                b[..have.saturating_sub(260)].fill(0);
                if !tick(0) {
                    return Err(Stop::Cancelled);
                }
            }
        }
    }
    Ok(words.iter().zip(n).filter(|x| x.1 > 0).map(|(w, times)| Trace { word: w.clone(), times }).collect())
}

fn lines(f: &Found, c: &Choice) -> Vec<Line> {
    f.fields
        .iter()
        .filter_map(|x| {
            let sort = x.sort.filter(|s| c.has(*s))?;
            Some(Line {
                label: x.label.clone(),
                name: x.name.clone(),
                value: x.value.clone(),
                sort,
            })
        })
        .collect()
}

pub fn free(dir: &Path, name: &str) -> PathBuf {
    let base = name.rsplit(['/', '\\']).next().unwrap_or(name);
    let (stem, ext) = base.rsplit_once('.').map_or((base, String::new()), |(a, b)| (a, format!(".{b}")));
    crate::names::free(dir, &crate::names::safe(&format!("{stem} clean{ext}"), 160).unwrap_or_else(|| format!("clean{ext}")))
}

/// `before` is what was read from `src`. The copy gets its name only when everything about it was checked.
/// `say` hears what is being done: `writing`, `reading`, `comparing`, `searching`, `original`.
pub fn run(src: &Path, before: &Found, c: &Choice, dir: &Path, neutral: Option<&str>, say: &dyn Fn(&'static str), tick: Tick) -> Result<Proof, Stop> {
    if !before.cleaning.able {
        return Err(Stop::Failed(before.cleaning.limits.first().cloned().unwrap_or_default()));
    }
    if c.remove.is_empty() {
        return Err(Stop::Failed("Choose what to take out.".into()));
    }
    crate::disk::room_for(dir, before.size + before.size / 20 + (1 << 20)).map_err(|e| Stop::Failed(e.said()))?;
    let part = dir.join(format!(".{}.part", uuid::Uuid::new_v4()));
    let done = checked(src, before, c, &part, say, tick).and_then(|mut p| {
        let ext = before.name.rsplit_once('.').map(|x| format!(".{}", x.1)).filter(|e| e.len() < 12).unwrap_or_default();
        let to = match neutral {
            Some(n) => crate::names::free(dir, &format!("{n}{ext}")),
            None => free(dir, &before.name),
        };
        std::fs::rename(&part, &to)?;
        p.name = to.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        p.path = to.to_string_lossy().into_owned();
        p.after.name.clone_from(&p.name);
        Ok(p)
    });
    if done.is_err() {
        let _ = std::fs::remove_file(&part);
    }
    done
}
fn checked(src: &Path, before: &Found, c: &Choice, part: &Path, say: &dyn Fn(&'static str), tick: Tick) -> Result<Proof, Stop> {
    let mut remarks: Says = vec![];
    say("writing");
    write(src, part, before, c, &mut remarks, tick)?;
    if !tick(0) {
        return Err(Stop::Cancelled);
    }
    // Read again from nothing, with the eyes of somebody who does not know what was done.
    say("reading");
    let after = look(part, &before.id, &before.name, None, tick)?;
    if after.kind.id != before.kind.id {
        return Err(Stop::Failed("The new file is not of the same kind as before. It was not kept.".into()));
    }
    say("comparing");
    let same = compare(src, part, before, c, tick);
    if !tick(0) {
        return Err(Stop::Cancelled);
    }
    if let Some((what, false)) = same {
        return Err(Stop::Failed(format!("The {what} of the new file is not the same as before. It was not kept, and your file is as it was.")));
    }
    let mut left = lines(&after, c);
    // A PDF has to have a number: it has a new one, which leads nowhere.
    left.retain(|l| !(l.name == "PDF ID" && before.fields.iter().any(|b| b.name == l.name && b.value != l.value)));
    let removed: Vec<Line> = lines(before, c).into_iter().filter(|l| !left.iter().any(|x| x.name == l.name && x.value == l.value)).collect();
    say("searching");
    let traces = search(part, before.kind.id, &words(&removed), tick)?;
    say("original");
    let untouched = sha(src, tick)? == before.sha256;
    Ok(Proof {
        name: String::new(),
        path: String::new(),
        size: after.size,
        sha256: after.sha256.clone(),
        kept: after.fields.iter().filter(|x| x.sort.is_some_and(|s| !c.has(s))).count(),
        removed,
        left,
        same,
        untouched,
        traces,
        remarks,
        after,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A HEIC by hand: a piece of picture, EXIF and XMP, and the box that says where they are.
    fn heic(at: Option<u32>) -> Vec<u8> {
        let one = |name: &[u8; 4], d: &[u8]| [&((d.len() + 8) as u32).to_be_bytes()[..], name, d].concat();
        let picture: Vec<u8> = (0..200u8).collect();
        let exif = [&6u32.to_be_bytes()[..], b"Exif\0\0MM\0\x2A\0\0\0\x08\0\x01\x01\x0F\0\x02\0\0\0\x06\0\0\0\x1A\0\0\0\0NEXUS\0"].concat();
        let sheet = b"<x:xmpmeta xmlns:x=\"adobe:ns:meta/\"><rdf:RDF xmlns:rdf=\"http://www.w3.org/1999/02/22-rdf-syntax-ns#\"><rdf:Description xmlns:dc=\"http://purl.org/dc/elements/1.1/\"><dc:creator>Somebody Real</dc:creator></rdf:Description></rdf:RDF></x:xmpmeta>".to_vec();
        let item = |id: u8, kind: &[u8; 4], more: &[u8]| one(b"infe", &[&[2, 0, 0, 0, 0, id, 0, 0][..], kind, b"\0", more].concat());
        let list = one(b"iinf", &[&[0u8, 0, 0, 0, 0, 3][..], &item(1, b"hvc1", b""), &item(2, b"Exif", b""), &item(3, b"mime", b"application/rdf+xml\0")].concat());
        let head = one(b"ftyp", b"heic\0\0\0\0mif1heic");
        let places = |from: u32| {
            let mut v = vec![0, 0, 0, 0, 0x44, 0, 0, 3];
            let mut i = from;
            for (id, d) in [(1u8, &picture), (2, &exif), (3, &sheet)] {
                v.extend([0, id, 0, 0, 0, 1]);
                v.extend(if id == 2 { at.unwrap_or(i) } else { i }.to_be_bytes());
                v.extend((d.len() as u32).to_be_bytes());
                i += d.len() as u32;
            }
            one(b"iloc", &v)
        };
        let meta = |from: u32| one(b"meta", &[&[0u8; 4][..], &list, &places(from)].concat());
        let from = (head.len() + meta(0).len() + 8) as u32;
        [head, meta(from), one(b"mdat", &[picture.clone(), exif.clone(), sheet.clone()].concat())].concat()
    }

    #[test]
    fn a_heic_is_compared_byte_by_byte_where_the_picture_is() {
        let dir = tempfile::tempdir().unwrap();
        let (a, b) = (dir.path().join("a.heic"), dir.path().join("b.heic"));
        std::fs::write(&a, heic(None)).unwrap();
        let before = look(&a, "a", "a.heic", None, &mut |_| true).unwrap();
        assert!(before.fields.iter().any(|f| f.value.contains("Somebody Real")) && before.kind.id == "heic", "{:?}", before.fields);
        let p = run(&a, &before, &Choice::all(), dir.path(), None, &|_| {}, &mut |_| true).unwrap();
        assert!(p.same == Some(("picture", true)) && p.left.is_empty() && p.traces.is_empty() && p.untouched, "{p:?}");
        let clean = std::fs::read(&p.path).unwrap();
        assert!(clean.len() == heic(None).len() && !clean.windows(8).any(|w| w == b"Somebody"));
        // One letter of the picture, or one byte more at the end: not the same.
        let first = clean.windows(4).position(|w| w == [0, 1, 2, 3]).unwrap();
        for wrong in [[&clean[..first + 50], &[1], &clean[first + 51..]].concat(), [&clean[..], &[0]].concat()] {
            std::fs::write(&b, wrong).unwrap();
            assert_eq!(compare(&a, &b, &before, &Choice::all(), &mut |_| true), Some(("picture", false)));
        }
        // A text that lies on the picture: nothing can be said about it.
        std::fs::write(&a, heic(Some(first as u32 + 10))).unwrap();
        assert_eq!(compare(&a, &a, &before, &Choice::all(), &mut |_| true), None);
    }

    /// `NEXUS_LOOK=/in NEXUS_LOOK_OUT=/out.json NEXUS_CLEAN_TO=/dir [NEXUS_TAKE=location,device] cargo test clean_folder -- --ignored`:
    /// cleans every file of a folder, to be looked at by another program (ExifTool).
    #[test]
    #[ignore]
    fn clean_folder() {
        let (Ok(dir), Ok(out), Ok(to)) = (std::env::var("NEXUS_LOOK"), std::env::var("NEXUS_LOOK_OUT"), std::env::var("NEXUS_CLEAN_TO")) else { return };
        let c = std::env::var("NEXUS_TAKE").ok().map_or_else(Choice::all, |t| Choice {
            remove: t.split(',').map(|s| serde_json::from_value(serde_json::json!(s)).unwrap()).collect(),
        });
        let mut all = vec![];
        crate::archives::list(Path::new(&dir), Path::new(&dir), &mut all).unwrap();
        let mut list = vec![];
        for (full, rel, folder) in all {
            if folder {
                continue;
            }
            let name = rel.to_string_lossy().into_owned();
            let at = Path::new(&to).join(rel.parent().unwrap_or(Path::new("")));
            std::fs::create_dir_all(&at).unwrap();
            let t = std::time::Instant::now();
            let r = std::panic::catch_unwind(|| {
                let f = look(&full, "x", &name, None, &mut |_| true)?;
                let able = f.cleaning.able;
                run(&full, &f, &c, &at, None, &|_| {}, &mut |_| true).map(|p| (able, p)).map_err(|e| if able { e } else { Stop::Failed("NOT ABLE".into()) })
            });
            list.push(match r {
                Ok(Ok((_, p))) => serde_json::json!({"file": name, "ms": t.elapsed().as_millis() as u64, "proof": p}),
                Ok(Err(e)) => serde_json::json!({"file": name, "error": format!("{e:?}")}),
                Err(_) => serde_json::json!({"file": name, "error": "PANIC"}),
            });
        }
        std::fs::write(out, serde_json::to_vec(&list).unwrap()).unwrap();
    }
}
