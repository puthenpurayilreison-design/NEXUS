//! PDF: the properties, the sheet of XMP, what is hidden, and what is left over from before.

use super::found::{Found, Group, Sort, When, bytes_text, key_date};
use super::xmp;
use lopdf::{Dictionary, Document, Object, ObjectId};
use std::collections::BTreeSet;

pub fn text(o: &Object) -> String {
    lopdf::decode_text_string(o).unwrap_or_else(|_| o.as_str().map(|s| String::from_utf8_lossy(s).into_owned()).unwrap_or_default())
}
pub fn dict<'a>(d: &'a Document, o: Option<&'a Object>) -> Option<&'a Dictionary> {
    match o? {
        Object::Reference(id) => d.get_dictionary(*id).ok(),
        o => o.as_dict().ok(),
    }
}
/// The leaves of a tree of names: every (name, object) in it. A tree that bites its tail ends.
fn names(d: &Document, node: Option<&Object>, out: &mut Vec<(String, Object)>, seen: &mut BTreeSet<ObjectId>) {
    if let Some(Object::Reference(id)) = node
        && !seen.insert(*id)
    {
        return;
    }
    let Some(n) = dict(d, node) else { return };
    let list = |k: &[u8]| match n.get(k) {
        Ok(Object::Array(a)) => a.clone(),
        Ok(Object::Reference(id)) => d.get_object(*id).and_then(Object::as_array).cloned().unwrap_or_default(),
        _ => vec![],
    };
    for pair in list(b"Names").chunks(2) {
        if let [k, v] = pair {
            out.push((text(k), v.clone()));
        }
    }
    for kid in list(b"Kids") {
        names(d, Some(&kid), out, seen);
    }
}
/// Files put into the PDF, with their names.
pub fn attached(d: &Document) -> Vec<(String, Vec<u8>)> {
    let mut list = vec![];
    if let Ok(c) = d.catalog() {
        names(d, dict(d, c.get(b"Names").ok()).and_then(|n| n.get(b"EmbeddedFiles").ok()), &mut list, &mut BTreeSet::new());
    }
    // Also those that hang on a page like a paper clip.
    for id in d.get_pages().values() {
        for a in d.get_page_annotations(*id).unwrap_or_default() {
            if a.get(b"Subtype").and_then(Object::as_name).is_ok_and(|n| n == b"FileAttachment")
                && let Ok(fs) = a.get(b"FS")
            {
                list.push((String::new(), fs.clone()));
            }
        }
    }
    list.into_iter()
        .filter_map(|(name, spec)| {
            let s = dict(d, Some(&spec))?;
            let called = s.get(b"UF").or_else(|_| s.get(b"F")).map(text).unwrap_or(name);
            let ef = dict(d, s.get(b"EF").ok())?;
            let Object::Reference(id) = ef.get(b"F").or_else(|_| ef.get(b"UF")).ok()? else { return None };
            let st = d.get_object(*id).ok()?.as_stream().ok()?;
            Some((called, st.decompressed_content().unwrap_or_else(|_| st.content.clone())))
        })
        .take(200)
        .collect()
}
/// The JPEG in a picture of a PDF, also when it is wrapped once more: as letters, or packed.
pub fn jpeg_of(s: &lopdf::Stream) -> Option<Vec<u8>> {
    if !s.dict.get(b"Subtype").and_then(Object::as_name).is_ok_and(|n| n == b"Image") {
        return None;
    }
    let filters: Vec<Vec<u8>> = match s.dict.get(b"Filter").ok()? {
        Object::Name(n) => vec![n.clone()],
        Object::Array(a) => a.iter().filter_map(|x| x.as_name().ok().map(<[u8]>::to_vec)).collect(),
        _ => return None,
    };
    let (last, before) = filters.split_last()?;
    if last != b"DCTDecode" {
        return None;
    }
    if before.is_empty() {
        return Some(s.content.clone());
    }
    let mut d = Dictionary::new();
    d.set("Filter", before.iter().map(|n| Object::Name(n.clone())).collect::<Vec<_>>());
    lopdf::Stream::new(d, s.content.clone()).decompressed_content_with_limit(512 << 20).ok()
}

/// Addresses the PDF leads to.
pub fn links(d: &Document) -> Vec<String> {
    let mut out: Vec<String> = vec![];
    for id in d.get_pages().values() {
        for a in d.get_page_annotations(*id).unwrap_or_default() {
            if let Some(u) = dict(d, a.get(b"A").ok()).and_then(|x| x.get(b"URI").ok()).map(text)
                && !out.contains(&u)
                && out.len() < 2000
            {
                out.push(u);
            }
        }
    }
    out
}

/// Opens it, also with the empty password that only forbids printing. `Err` says why not.
/// Did its owner protect it? Opened with an empty password it looks as if not.
pub fn protected(b: &[u8]) -> bool {
    b.windows(8).any(|w| w == b"/Encrypt")
}
pub fn open(b: &[u8]) -> Result<Document, &'static str> {
    let mut d = Document::load_mem(b).map_err(|_| "damaged")?;
    if d.is_encrypted() && d.decrypt("").is_err() {
        return Err("locked");
    }
    Ok(d)
}

pub fn read(b: &[u8], found: &mut Found) {
    if let Some(v) = b.get(5..8) {
        found.add("pdf.version", Group::Technical, "Version of the format", "PDF header", String::from_utf8_lossy(v), None);
    }
    // Every time a PDF is changed "without saving it anew" what was there before stays inside.
    let ends = b.windows(5).filter(|w| w == b"%%EOF").count();
    let linear = b[..b.len().min(2048)].windows(11).any(|w| w == b"/Linearized");
    let older = ends.saturating_sub(if linear { 2 } else { 1 });
    let d = match open(b) {
        Ok(d) => d,
        Err("locked") => {
            found.add("pdf.locked", Group::Document, "Protection", "PDF Encrypt", "A password is needed to open it", None);
            found.note("warn", "This PDF is protected with a password: what is written inside it cannot be read.");
            return;
        }
        Err(_) => {
            found.note("warn", "This PDF is damaged, or not a PDF.");
            return;
        }
    };
    if protected(b) {
        found.add("pdf.protected", Group::Document, "Protection", "PDF Encrypt", "It opens, but its owner forbids some things: copying, printing or changing", None);
        found.cleaning.able = false;
        found.cleaning.limits = vec!["This PDF is protected: its owner does not want it changed. Take the protection off with the program that made it, then try again.".into()];
    }
    let pages = d.get_pages();
    found.add("pdf.pages", Group::Document, "Pages", "PDF", pages.len().to_string(), None);
    if let Some((w, h)) = pages.values().next().and_then(|id| page_size(&d, *id)) {
        let mm = |v: f64| (v * 25.4 / 72.0).round();
        found.say("pdf.size", Group::Document, "Size of the page", "MediaBox", format!("{} × {} mm", mm(w), mm(h)), paper(mm(w), mm(h)).map(str::to_string), None);
    }

    let info = d.trailer.get(b"Info").ok().and_then(|o| dict(&d, Some(o)));
    for (key, label, group, sort) in [
        ("Title", "Title", Group::Document, Sort::Document),
        ("Author", "Author", Group::Privacy, Sort::Author),
        ("Subject", "Subject", Group::Document, Sort::Document),
        ("Keywords", "Keywords", Group::Document, Sort::Document),
        ("Creator", "Made with", Group::Technical, Sort::Software),
        ("Producer", "Turned into a PDF by", Group::Technical, Sort::Software),
        ("CreationDate", "Created", Group::Document, Sort::Time),
        ("ModDate", "Changed", Group::Document, Sort::Time),
    ] {
        let Some(v) = info.and_then(|i| i.get(key.as_bytes()).ok()).map(text) else { continue };
        let meaning = super::found::moment(&v).filter(|_| key.ends_with("Date")).map(|(a, z)| format!("{} {}", a.replace('T', " "), z.unwrap_or_default()));
        found.say(format!("pdf.{key}"), group, label, &format!("PDF {key}"), &v, meaning, Some(sort));
        match key {
            "Author" => found.author("Author", &v, "PDF Author"),
            "Creator" => found.author("Made with", &v, "PDF Creator"),
            "Producer" => found.author("Turned into a PDF by", &v, "PDF Producer"),
            "CreationDate" => key_date(When::Created, &v, "PDF CreationDate").into_iter().for_each(|d| found.date(d)),
            "ModDate" => key_date(When::Modified, &v, "PDF ModDate").into_iter().for_each(|d| found.date(d)),
            _ => {}
        }
    }
    // Programs add their own: the company, the file it was made from, the number of the scanner.
    for (k, v) in info.into_iter().flat_map(Dictionary::iter) {
        let k = String::from_utf8_lossy(k);
        if !["Title", "Author", "Subject", "Keywords", "Creator", "Producer", "CreationDate", "ModDate", "Trapped"].contains(&k.as_ref()) {
            found.add(format!("pdf.{k}"), Group::Privacy, "Added by a program", &format!("PDF {k}"), text(v), Some(Sort::Identifier));
        }
    }
    let catalog = d.catalog().ok();
    if let Some(s) = catalog.and_then(|c| c.get(b"Metadata").ok()).and_then(|o| o.as_reference().ok()).and_then(|id| d.get_object(id).ok()).and_then(|o| o.as_stream().ok()) {
        let raw = s.decompressed_content().unwrap_or_else(|_| s.content.clone());
        xmp::read(&crate::documents::decode(&raw), found);
    }
    if let Some(v) = catalog.and_then(|c| c.get(b"Lang").ok()).map(text) {
        found.add("pdf.Lang", Group::Document, "Language", "PDF Lang", v, None);
    }
    if let Ok(Object::Array(id)) = d.trailer.get(b"ID")
        && let Some(Ok(a)) = id.first().map(Object::as_str)
    {
        found.add("pdf.ID", Group::Privacy, "Number that follows the file", "PDF ID", hex::encode(a), Some(Sort::Identifier));
    }

    let mut fonts: BTreeSet<String> = BTreeSet::new();
    let mut notes_by: BTreeSet<String> = BTreeSet::new();
    let (mut notes, mut fields) = (0, 0);
    for id in pages.values().take(400) {
        for f in d.get_page_fonts(*id).unwrap_or_default().values() {
            if let Ok(n) = f.get(b"BaseFont").and_then(Object::as_name) {
                let n = String::from_utf8_lossy(n);
                // Six capitals and a plus say that only the letters used are in it.
                fonts.insert(n.split_once('+').filter(|(a, _)| a.len() == 6).map_or(n.as_ref(), |x| x.1).to_string());
            }
        }
        for a in d.get_page_annotations(*id).unwrap_or_default() {
            match a.get(b"Subtype").and_then(Object::as_name).unwrap_or_default() {
                b"Link" | b"Popup" => {}
                b"Widget" => fields += 1,
                // A line drawn on the page without a word or a name is part of the page.
                _ if [&b"Contents"[..], b"T", b"RC"].iter().all(|k| a.get(k).map(text).unwrap_or_default().trim().is_empty()) => {}
                _ => {
                    notes += 1;
                    notes_by.extend(a.get(b"T").ok().map(text).filter(|t| !t.trim().is_empty()));
                }
            }
        }
    }
    found.add("pdf.fonts", Group::Document, "Fonts", "PDF Font", fonts.iter().take(40).cloned().collect::<Vec<_>>().join(", "), None);
    if notes > 0 {
        found.say("pdf.notes", Group::Privacy, "Notes and marks on the pages", "PDF Annots", notes.to_string(), (!notes_by.is_empty()).then(|| format!("By {}", notes_by.iter().take(12).cloned().collect::<Vec<_>>().join(", "))), Some(Sort::Comment));
        for n in notes_by.iter().take(6) {
            found.author("Wrote notes on it", n, "PDF Annots");
        }
    }
    if fields > 0 {
        found.add("pdf.form", Group::Document, "Fields to fill in", "PDF AcroForm", fields.to_string(), None);
    }
    let files = attached(&d);
    if !files.is_empty() {
        found.add("pdf.files", Group::Privacy, "Files inside the PDF", "PDF EmbeddedFiles", files.iter().map(|(n, b)| format!("{n} ({})", bytes_text(b.len() as u64))).collect::<Vec<_>>().join(", "), Some(Sort::Hidden));
    }
    let mut scripts = vec![];
    if let Some(c) = catalog {
        names(&d, dict(&d, c.get(b"Names").ok()).and_then(|n| n.get(b"JavaScript").ok()), &mut scripts, &mut BTreeSet::new());
        let acts = dict(&d, c.get(b"OpenAction").ok()).and_then(|a| a.get(b"S").ok()).is_some_and(|s| s.as_name().is_ok_and(|n| n == b"JavaScript"));
        if !scripts.is_empty() || acts {
            found.add("pdf.scripts", Group::Privacy, "Scripts", "PDF JavaScript", "It runs something when it is opened", Some(Sort::Hidden));
            found.note("warn", "This PDF runs a script when it is opened. Forms do, and so do traps: open it only if you know who made it.");
        }
        if c.get(b"PieceInfo").is_ok() {
            found.add("pdf.piece", Group::Privacy, "Data of the program that made it", "PDF PieceInfo", "Kept for editing it again", Some(Sort::Hidden));
        }
    }
    if older > 0 {
        found.say("pdf.older", Group::Privacy, "Earlier versions inside", "PDF %%EOF", older.to_string(), Some("What was deleted later can still be read in them".into()), Some(Sort::Hidden));
        found.note("warn", "Earlier versions of this PDF are still inside it. What was deleted or covered later can be brought back.");
    }
    // Photos keep the data of their camera also inside a PDF.
    let (mut pictures, mut with) = (0, 0);
    for o in d.objects.values() {
        if let Ok(s) = o.as_stream()
            && s.dict.get(b"Subtype").and_then(Object::as_name).is_ok_and(|n| n == b"Image")
        {
            pictures += 1;
            if s.dict.get(b"Metadata").is_ok() || jpeg_of(s).is_some_and(|j| super::photo::tells(&j)) {
                with += 1;
            }
        }
    }
    if pictures > 0 {
        found.add("pdf.pictures", Group::Document, "Pictures", "PDF XObject", pictures.to_string(), None);
    }
    if with > 0 {
        found.add("pdf.camera", Group::Privacy, "Photos with their camera data", "EXIF, XMP in pictures", with.to_string(), Some(Sort::Hidden));
        found.note("warn", "Photos in this PDF still have the data of their camera, which can hold the place and the phone.");
    }
}

fn page_size(d: &Document, id: ObjectId) -> Option<(f64, f64)> {
    // It can be written once for many pages, further up.
    let mut node = d.get_dictionary(id).ok()?;
    for _ in 0..40 {
        if let Ok(o) = node.get(b"MediaBox") {
            let a = match o {
                Object::Reference(r) => d.get_object(*r).ok()?.as_array().ok()?,
                o => o.as_array().ok()?,
            };
            let v: Vec<f64> = a.iter().filter_map(|x| x.as_float().ok().map(f64::from)).collect();
            return (v.len() == 4).then(|| ((v[2] - v[0]).abs(), (v[3] - v[1]).abs()));
        }
        node = dict(d, node.get(b"Parent").ok())?;
    }
    None
}
fn paper(w: f64, h: f64) -> Option<&'static str> {
    let (a, b) = if w < h { (w, h) } else { (h, w) };
    [("A3", 297.0, 420.0), ("A4", 210.0, 297.0), ("A5", 148.0, 210.0), ("Letter", 216.0, 279.0), ("Legal", 216.0, 356.0)].iter().find(|(_, x, y)| (a - x).abs() <= 2.0 && (b - y).abs() <= 2.0).map(|x| x.0)
}
