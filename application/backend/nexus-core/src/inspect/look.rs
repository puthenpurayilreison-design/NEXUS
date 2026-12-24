//! One file, looked at whole: what it really is, its print, and everything that is written in it.

use super::found::{Cleaning, Fact, Found, Group, KeyDate, Sort, When, ZoneFrom};
use super::kind::{self, Family};
use super::{archive, media, office, pdf, photo, text};
use sha2::{Digest, Sha256};
use std::fs::File;
use std::io::Read;
use std::path::Path;

/// Larger files are not taken into memory: only their kind, size and print are given.
pub const MOST_IN_MEMORY: u64 = 1 << 30;
/// A text of this size is a book of a million pages.
const MOST_TEXT: u64 = 256 << 20;

#[derive(Debug, PartialEq)]
pub enum Stop {
    Cancelled,
    Failed(String),
}
impl From<std::io::Error> for Stop {
    fn from(e: std::io::Error) -> Self {
        Self::Failed(match e.kind() {
            std::io::ErrorKind::NotFound => "This file is not there any more.".into(),
            std::io::ErrorKind::PermissionDenied => "Windows does not let this file be read.".into(),
            _ => format!("This file cannot be read: {e}"),
        })
    }
}

/// The print of a file (SHA-256). `tick` hears how much was read and says whether to go on.
pub fn sha(path: &Path, tick: &mut dyn FnMut(u64) -> bool) -> Result<String, Stop> {
    let mut f = File::open(path)?;
    let mut h = Sha256::new();
    let mut b = vec![0u8; 1 << 20];
    loop {
        let n = f.read(&mut b)?;
        if n == 0 {
            return Ok(hex::encode(h.finalize()));
        }
        h.update(&b[..n]);
        if !tick(n as u64) {
            return Err(Stop::Cancelled);
        }
    }
}

/// What can be taken out of a kind of file, and what has to be known about it.
pub fn cleaning(id: &str, family: Family) -> Cleaning {
    let c = |lossless: bool, limits: &[&str]| Cleaning {
        able: true,
        lossless,
        limits: limits.iter().map(|x| x.to_string()).collect(),
    };
    match id {
        "jpeg" | "png" | "webp" | "gif" => c(true, &["The colour profile stays: without it the colours would change."]),
        "heic" | "avif" => c(true, &["What is taken out is written over with zeros: the file keeps its size."]),
        "tiff" | "dng" => c(true, &["The private notes of the camera maker are taken out whole."]),
        "nef" | "cr2" | "arw" | "pef" | "srw" => c(true, &["The brand, the model and the private notes of the maker stay: without them no program can develop a raw photo. The notes can hold the number of the camera."]),
        "mp4" | "mov" | "3gp" | "m4a" => c(true, &["Picture and sound are not touched.", "What the encoder wrote inside the picture itself stays: it names a program, not a person."]),
        "mp3" | "flac" | "wav" | "aiff" => c(true, &["The sound is not touched."]),
        "mkv" | "webm" | "avi" | "ogg" | "aac" | "asf" | "flv" | "ts" | "mpg" => c(true, &["The film is packed again without being encoded again. FFmpeg does it."]),
        "pdf" => c(true, &["The PDF is written anew: a digital signature on it stops being valid.", "What is written on the pages stays."]),
        "docx" | "xlsx" | "pptx" | "odt" | "ods" | "odp" | "epub" => c(true, &["What is written in the document stays, also names in the text."]),
        "zip" => c(true, &["The files inside are not opened: clean them one by one before packing them."]),
        "svg" => c(true, &["The drawing stays as it is."]),
        "xmp" => c(true, &["Only plain lines are written again: histories and lists inside lists go."]),
        "txt" | "md" | "csv" | "json" | "xml" | "html" | "code" => c(true, &["Only letters that cannot be seen are taken out. The words stay."]),
        _ => Cleaning {
            able: false,
            lossless: false,
            limits: vec![match family {
                Family::Image => "NEXUS cannot write this kind of picture without changing it. Convert it to JPEG or PNG first.".into(),
                Family::Office => "The older Office files cannot be cleaned without breaking them. Save it as DOCX, XLSX or PPTX first.".into(),
                Family::Archive => "This kind of archive cannot be written without packing everything again. Convert it to ZIP first.".into(),
                _ => "NEXUS does not know how to change this kind of file safely, so it does not.".into(),
            }],
        },
    }
}

/// How many fields of each sort there are: what the file gives away.
pub fn exposed(f: &Found) -> std::collections::BTreeMap<Sort, usize> {
    let mut m = std::collections::BTreeMap::new();
    for s in f.fields.iter().filter_map(|x| x.sort) {
        *m.entry(s).or_insert(0) += 1;
    }
    m
}

/// `modified` is the date the page knows, in milliseconds: the copy it sent has the time of now.
pub fn look(path: &Path, id: &str, name: &str, modified: Option<i64>, tick: &mut dyn FnMut(u64) -> bool) -> Result<Found, Stop> {
    let size = std::fs::metadata(path)?.len();
    let kind = kind::of(path, name)?;
    let fits = kind::fits(&kind, name);
    let mut f = Found::new(id, name, size, kind, fits);
    f.sha256 = sha(path, tick)?;
    let family = f.kind.family;
    f.cleaning = cleaning(f.kind.id, family);
    f.add("file.kind", Group::Technical, "Kind of file", "first bytes", f.kind.label, None);
    f.add("file.mime", Group::Technical, "MIME type", "first bytes", f.kind.mime, None);
    f.add("file.sha256", Group::Technical, "Print of the file", "SHA-256", f.sha256.clone(), None);
    if !fits {
        let ext = name.rsplit('.').next().unwrap_or("");
        f.note("warn", format!("The name ends in .{ext}, but this is a {}. Someone, or some program, changed the name.", f.kind.label));
    }
    let mut said: Vec<Fact> = vec![];
    match family {
        _ if size == 0 => f.note("info", "This file is empty."),
        Family::Video | Family::Audio => media::read(path, &mut f)?,
        Family::Archive => archive::read(path, &mut f),
        _ if size > MOST_IN_MEMORY => f.note("info", "This file is too large to be opened whole. Its kind, its size and its print are right."),
        Family::Image if f.kind.id == "svg" => text::read(&std::fs::read(path)?, &mut f),
        Family::Image => {
            said = photo::read(std::fs::read(path)?, &mut f).said;
            if !f.fields.iter().any(|x| x.id == "image.size")
                && let Ok((w, h)) = image::ImageReader::open(path).and_then(image::ImageReader::with_guessed_format).map_err(|_| ()).and_then(|r| r.into_dimensions().map_err(|_| ()))
            {
                photo::size(w, h, &mut f);
            }
        }
        Family::Pdf => pdf::read(&std::fs::read(path)?, &mut f),
        Family::Office => office::read(std::fs::read(path)?, &mut f),
        Family::Text | Family::Code if size <= MOST_TEXT => text::read(&std::fs::read(path)?, &mut f),
        Family::Text | Family::Code => f.note("info", "This text is too long to be read whole."),
        Family::Other => f.note("info", "What this kind of file says about itself is not read. Its kind, its size and its print are right."),
    }
    // A seal can be left out of the file and kept by the program that made it.
    let away = f.fields.iter().find(|x| x.id == "xmp.dcterms:provenance").and_then(|x| Some(x.value.strip_prefix("https://")?.split(['/', '?', '#']).next()?.to_string()));
    if let Some(host) = away.filter(|h| f.seal.is_none() && !h.is_empty()) {
        f.note("info", format!("The seal of this picture (C2PA) is not in the file, which says that it is kept online, at {host}. NEXUS does not ask for it: {host} would know that you have this picture."));
    }
    for s in &said {
        f.say(format!("ai.{}", s.label.to_ascii_lowercase()), Group::Privacy, "Made with a program that makes pictures", &s.source, &s.label, Some(s.value.clone()), Some(Sort::Software));
    }
    f.said_ai = said;
    if let Some(at) = modified.and_then(chrono::DateTime::from_timestamp_millis) {
        let l: chrono::DateTime<chrono::Local> = at.into();
        f.date(KeyDate {
            role: When::File,
            at: l.format("%Y-%m-%dT%H:%M:%S").to_string(),
            zone: Some(l.format("%:z").to_string()),
            zone_from: ZoneFrom::Written,
            source: "date of the file on this disk".into(),
        });
    }
    f.sort_out();
    Ok(f)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_seal_kept_online_is_told_and_not_asked_for() {
        let dir = tempfile::tempdir().unwrap();
        let xmp = |to: &str| format!("http://ns.adobe.com/xap/1.0/\0<x:xmpmeta xmlns:x=\"adobe:ns:meta/\"><rdf:RDF xmlns:rdf=\"http://www.w3.org/1999/02/22-rdf-syntax-ns#\"><rdf:Description xmlns:t=\"http://purl.org/dc/terms/\" t:provenance=\"{to}\"/></rdf:RDF></x:xmpmeta>");
        let told = |to: &str| {
            let mut b = vec![];
            image::RgbImage::new(8, 8).write_to(&mut std::io::Cursor::new(&mut b), image::ImageFormat::Jpeg).unwrap();
            let x = xmp(to);
            let mut part = vec![0xFF, 0xE1];
            part.extend(((x.len() + 2) as u16).to_be_bytes());
            part.extend(x.as_bytes());
            b.splice(2..2, part);
            let p = dir.path().join("a.jpg");
            std::fs::write(&p, b).unwrap();
            let f = look(&p, "a", "a.jpg", None, &mut |_| true).unwrap();
            assert!(f.fields.iter().any(|x| x.id == "xmp.dcterms:provenance" && x.sort == Some(Sort::Identifier)), "{:?}", f.fields);
            f.notes.iter().find(|n| n.text.contains("kept online")).map(|n| n.text.clone())
        };
        assert!(told("https://cai-manifests.adobe.com/manifests/urn-c2pa-1").unwrap().contains("at cai-manifests.adobe.com. NEXUS"));
        // In the file, or a word that is no address.
        assert_eq!((told("self#jumbf=/c2pa/x"), told("https://")), (None, None));
    }
    /// `NEXUS_LOOK=/folder NEXUS_LOOK_OUT=/file.json cargo test show_folder -- --ignored`: everything found in a folder of real files, to be
    /// put beside what another program (ExifTool) finds in them.
    #[test]
    #[ignore]
    fn show_folder() {
        let (Ok(dir), Ok(out)) = (std::env::var("NEXUS_LOOK"), std::env::var("NEXUS_LOOK_OUT")) else { return };
        let mut list = vec![];
        let mut all = vec![];
        crate::archives::list(Path::new(&dir), Path::new(&dir), &mut all).unwrap();
        for (full, rel, folder) in all {
            if folder {
                continue;
            }
            let t = std::time::Instant::now();
            let name = rel.to_string_lossy().into_owned();
            match std::panic::catch_unwind(|| look(&full, "x", &name, None, &mut |_| true)) {
                Ok(Ok(f)) => list.push(serde_json::json!({"file": name, "ms": t.elapsed().as_millis() as u64, "found": f})),
                Ok(Err(e)) => list.push(serde_json::json!({"file": name, "error": format!("{e:?}")})),
                Err(_) => list.push(serde_json::json!({"file": name, "error": "PANIC"})),
            }
        }
        std::fs::write(out, serde_json::to_vec(&list).unwrap()).unwrap();
    }
}
