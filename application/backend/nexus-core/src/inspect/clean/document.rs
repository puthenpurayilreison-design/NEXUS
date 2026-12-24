//! Taking data out of PDFs, Office documents, archives, drawings and text. The words, the letters and the links stay.

use super::super::found::Sort;
use super::super::look::Stop;
use super::super::tiff::Choice;
use super::super::{archive, office, parts, text, xmp};
use super::picture::{self, Says, say};
use lopdf::{Dictionary, Object, ObjectId, Stream};
use quick_xml::events::Event;
use quick_xml::{Reader, Writer};
use rand::Rng;
use regex::Regex;
use std::collections::{BTreeMap, BTreeSet};
use std::fs::File;
use std::io::{BufWriter, Read, Write};
use std::path::Path;
use std::sync::LazyLock;
use zip::write::SimpleFileOptions;

fn failed(t: &str) -> Stop {
    Stop::Failed(t.into())
}

/* ---------------------------------------------------------------- PDF */

/// Notes that people put on pages. What is drawn on the page itself is not one of them.
const NOTES: [&[u8]; 3] = [b"Text", b"Popup", b"Caret"];
const MARKS: [&[u8]; 15] = [b"Text", b"Popup", b"Caret", b"Highlight", b"Underline", b"StrikeOut", b"Squiggly", b"Ink", b"Stamp", b"FreeText", b"Line", b"Square", b"Circle", b"Polygon", b"PolyLine"];

fn is(d: &Dictionary, k: &[u8], v: &[u8]) -> bool {
    d.get(k).and_then(Object::as_name).is_ok_and(|n| n == v)
}

pub fn pdf(src: &Path, dst: &Path, c: &Choice, says: &mut Says, tick: &mut dyn FnMut(u64) -> bool) -> Result<(), Stop> {
    let b = std::fs::read(src)?;
    let mut d = lopdf::Document::load_mem(&b).map_err(|_| failed("This PDF is damaged: it cannot be written again safely."))?;
    if d.is_encrypted() || super::super::pdf::protected(&b) {
        return Err(failed("This PDF is protected: its owner does not want it changed. Take the protection off with the program that made it, then try again."));
    }
    let modern = b.windows(7).any(|w| w == b"/ObjStm");
    drop(b);
    if d.objects.values().any(|o| o.as_dict().is_ok_and(|x| is(x, b"Type", b"Sig") || (is(x, b"FT", b"Sig") && x.has(b"V")))) {
        say(says, "There was a digital signature: it is not valid any more, because the PDF was written again.");
    }
    let root = d.trailer.get(b"Root").and_then(Object::as_reference).map_err(|_| failed("This PDF is damaged: it has no beginning."))?;

    // The properties.
    let info = d.trailer.get(b"Info").ok().cloned().and_then(|o| match o {
        Object::Reference(id) => d.get_dictionary(id).ok().cloned(),
        Object::Dictionary(x) => Some(x),
        _ => None,
    });
    let mut keep = Dictionary::new();
    for (k, v) in info.iter().flat_map(Dictionary::iter) {
        let sort = match k.as_slice() {
            b"Title" | b"Subject" | b"Keywords" => Some(Sort::Document),
            b"Author" => Some(Sort::Author),
            b"Creator" | b"Producer" => Some(Sort::Software),
            b"CreationDate" | b"ModDate" => Some(Sort::Time),
            b"Trapped" => None,
            _ => Some(Sort::Identifier),
        };
        if !c.takes(Ok(sort)) {
            keep.set(k.clone(), v.clone());
        }
    }
    d.trailer.remove(b"Info");
    if !keep.is_empty() {
        let id = d.add_object(keep);
        d.trailer.set("Info", id);
    }
    if c.has(Sort::Identifier) && d.trailer.has(b"ID") {
        let mut n = [0u8; 16];
        crate::os_rng().fill_bytes(&mut n);
        let one = Object::String(n.to_vec(), lopdf::StringFormat::Hexadecimal);
        d.trailer.set("ID", vec![one.clone(), one]);
    }

    // The sheet of the document.
    let sheet = d.get_dictionary(root).ok().and_then(|x| x.get(b"Metadata").ok()).and_then(|o| o.as_reference().ok());
    let left = sheet.and_then(|id| d.get_object(id).ok()?.as_stream().ok()).map(|s| s.decompressed_content().unwrap_or_else(|_| s.content.clone())).and_then(|t| xmp::left(&crate::documents::decode(&t), c));

    let calm = c.remove.is_empty();
    let kinds: BTreeMap<ObjectId, Vec<u8>> = d.objects.iter().filter_map(|(id, o)| Some((*id, o.as_dict().ok()?.get(b"Subtype").ok()?.as_name().ok()?.to_vec()))).collect();
    let goes = |o: &Object| {
        let k = match o {
            Object::Reference(id) => kinds.get(id).map(Vec::as_slice),
            Object::Dictionary(x) => x.get(b"Subtype").and_then(Object::as_name).ok(),
            _ => None,
        };
        k.is_some_and(|k| (c.has(Sort::Comment) && NOTES.contains(&k)) || (c.has(Sort::Hidden) && k == b"FileAttachment"))
    };
    let mut photos = 0;
    let ids: Vec<ObjectId> = d.objects.keys().copied().collect();
    for (n, id) in ids.iter().enumerate() {
        if n % 512 == 0 && !tick(0) {
            return Err(Stop::Cancelled);
        }
        let Ok(o) = d.get_object_mut(*id) else { continue };
        if let Object::Array(a) = o {
            // The list of notes of a page can stand alone.
            if a.iter().any(&goes) {
                a.retain(|x| !goes(x));
            }
            continue;
        }
        if let Object::Stream(s) = o
            && let Some(b) = super::super::pdf::jpeg_of(s)
            && let Some(j) = parts::jpeg(&b)
            && j.head.iter().any(|x| matches!(x.marker, 0xE1 | 0xED | 0xFE))
            && let Some(v) = picture::jpeg(&b, c, &mut vec![])
        {
            photos += 1;
            s.dict.set("Filter", "DCTDecode");
            s.dict.remove(b"DecodeParms");
            s.set_content(v);
        }
        let x = match o {
            Object::Dictionary(x) => x,
            Object::Stream(s) => &mut s.dict,
            _ => continue,
        };
        if *id != root && !calm {
            x.remove(b"Metadata");
        }
        if c.any(&[Sort::Hidden, Sort::Software, Sort::Identifier]) {
            x.remove(b"PieceInfo");
        }
        if c.has(Sort::Time) {
            x.remove(b"LastModified");
            if let Ok(Object::Dictionary(p)) = x.get_mut(b"Params") {
                p.remove(b"CreationDate");
                p.remove(b"ModDate");
            }
        }
        if is(x, b"Type", b"Page") && c.has(Sort::Thumbnail) {
            x.remove(b"Thumb");
        }
        if let Ok(Object::Array(a)) = x.get_mut(b"Annots") {
            a.retain(|x| !goes(x));
        }
        if x.has(b"Rect") && x.get(b"Subtype").and_then(Object::as_name).is_ok_and(|k| MARKS.contains(&k)) {
            // `T` is the name of who made the mark; in the fields of a form it is the name of the field, and stays.
            for (s, keys) in [(Sort::Author, &[&b"T"[..]][..]), (Sort::Time, &[b"M", b"CreationDate"]), (Sort::Identifier, &[b"NM"]), (Sort::Comment, &[b"RC", b"Popup", b"Subj"])] {
                if c.has(s) {
                    keys.iter().for_each(|k| {
                        x.remove(k);
                    });
                }
            }
            if c.has(Sort::Comment) && !is(x, b"Subtype", b"FreeText") {
                x.remove(b"Contents");
            }
        }
    }
    if photos > 0 {
        say(says, "The photos inside the PDF were cleaned too.");
    }
    let new = left.map(|t| {
        let mut m = Dictionary::new();
        m.set("Type", "Metadata");
        m.set("Subtype", "XML");
        d.add_object(Stream::new(m, t.into_bytes()).with_compression(false))
    });
    // What runs by itself, and the files put into it.
    let named = d.get_dictionary(root).ok().and_then(|x| x.get(b"Names").ok()).and_then(|o| o.as_reference().ok());
    let mut lists: Vec<ObjectId> = vec![root];
    lists.extend(named);
    let runs = d.get_dictionary(root).ok().and_then(|x| super::super::pdf::dict(&d, x.get(b"OpenAction").ok())).is_some_and(|a| is(a, b"S", b"JavaScript"));
    for id in lists {
        let Ok(x) = d.get_object_mut(id).and_then(Object::as_dict_mut) else { continue };
        if id == root && !calm {
            x.remove(b"Metadata");
            if let Some(m) = new {
                x.set("Metadata", m);
            }
        }
        if c.has(Sort::Hidden) {
            for k in [&b"EmbeddedFiles"[..], b"JavaScript"] {
                let inside = match x.get_mut(b"Names") {
                    Ok(Object::Dictionary(n)) => n.remove(k).is_some(),
                    _ => false,
                };
                if x.remove(k).is_some() || inside {
                    say(says, if k == b"JavaScript" { "The scripts of the PDF were taken out." } else { "The files inside the PDF were taken out." });
                }
            }
            if id == root {
                x.remove(b"AF");
                x.remove(b"AA");
                if runs {
                    x.remove(b"OpenAction");
                }
            }
        }
    }
    d.prune_objects();
    let mut f = BufWriter::new(File::create(dst)?);
    let done = if modern { d.save_modern(&mut f) } else { d.save_to(&mut f) };
    done.map_err(|e| failed(&format!("The PDF could not be written: {e}")))?;
    f.flush()?;
    Ok(())
}

/* ---------------------------------------------------------------- Office */

/// Takes every element of this name out. They never stand inside one of the same name.
fn cut(xml: &str, tag: &str) -> String {
    let (open, close) = (format!("<{tag}"), format!("</{tag}>"));
    let mut out = String::with_capacity(xml.len());
    let mut rest = xml;
    while let Some(i) = rest.find(&open) {
        let after = &rest[i + open.len()..];
        // `<w:del` is also the beginning of `<w:delText`.
        if !after.starts_with([' ', '>', '/', '\t', '\r', '\n']) {
            out.push_str(&rest[..i + open.len()]);
            rest = after;
            continue;
        }
        let Some(end) = after.find('>') else { break };
        out.push_str(&rest[..i]);
        rest = if after[..end].ends_with('/') {
            &after[end + 1..]
        } else {
            match after.find(&close) {
                Some(j) => &after[j + close.len()..],
                None => return xml.to_string(),
            }
        };
    }
    out.push_str(rest);
    out
}
fn re(s: &str) -> Regex {
    Regex::new(s).expect("a pattern that was tested")
}
static RSID: LazyLock<Regex> = LazyLock::new(|| re(r#" w:rsid[A-Za-z]*="[0-9A-Fa-f]{8}""#));
static WHO: LazyLock<Regex> = LazyLock::new(|| re(r#"(w:author|w15:author)="[^"]*""#));
static SHORT: LazyLock<Regex> = LazyLock::new(|| re(r#"w:initials="[^"]*""#));
static WHEN: LazyLock<Regex> = LazyLock::new(|| re(r#" (w:date|w16du:dateUtc|w16cex:dateUtc|dT)="[^"]*""#));
static ACCOUNT: LazyLock<Regex> = LazyLock::new(|| re(r#"(w15:userId|userId|providerId|w15:providerId)="[^"]*""#));
static NAME: LazyLock<Regex> = LazyLock::new(|| re(r#"(<(?:p:cmAuthor|p188:author|person)\b[^>]*?\b(?:name|displayName))="([^"]*)""#));
static LETTERS: LazyLock<Regex> = LazyLock::new(|| re(r#"(<(?:p:cmAuthor|p188:author)\b[^>]*?\binitials)="[^"]*""#));
static ABS: LazyLock<Regex> = LazyLock::new(|| re(r#"(x15ac:absPath\b[^>]*?\burl)="[^"]*""#));
static AUTHOR: LazyLock<Regex> = LazyLock::new(|| re(r"<author>([^<]*)</author>"));
static REL: LazyLock<Regex> = LazyLock::new(|| re(r#"<Relationship\b[^>]*?/>"#));
static OVER: LazyLock<Regex> = LazyLock::new(|| re(r#"<Override\b[^>]*?/>"#));
static NOTE_ODF: LazyLock<Regex> = LazyLock::new(|| re(r"(?s)(<(?:office:annotation|office:change-info)\b.*?<dc:creator>)[^<]*(</dc:creator>)"));

fn attr<'a>(e: &'a str, name: &str) -> Option<&'a str> {
    let i = e.find(&format!(" {name}=\""))? + name.len() + 3;
    e[i..].split('"').next()
}
/// `word/` and `../media/a.png` make `media/a.png`.
fn path_of(base: &str, target: &str) -> String {
    if let Some(t) = target.strip_prefix('/') {
        return t.to_string();
    }
    let mut p: Vec<&str> = base.split('/').filter(|x| !x.is_empty()).collect();
    for x in target.split('/') {
        match x {
            ".." => {
                p.pop();
            }
            "." | "" => {}
            x => p.push(x),
        }
    }
    p.join("/")
}

/// The changes that were recorded, accepted: what was deleted is gone, what was added belongs to the text.
fn accept(xml: &str) -> Option<String> {
    let mut r = Reader::from_str(xml);
    let mut w = Writer::new(vec![]);
    let mut skip = 0usize;
    let drops = |n: &str| matches!(n, "w:del" | "w:moveFrom" | "w:moveFromRangeStart" | "w:moveFromRangeEnd" | "w:moveToRangeStart" | "w:moveToRangeEnd" | "w:cellDel" | "w:cellIns" | "w:cellMerge" | "w:numberingChange") || (n.starts_with("w:") && n.ends_with("PrChange")) || n.ends_with("PrExChange");
    let unwraps = |n: &str| matches!(n, "w:ins" | "w:moveTo");
    loop {
        let e = r.read_event().ok()?;
        match &e {
            Event::Start(t) => {
                let n = AsRef::<str>::as_ref(&t.name()).to_string();
                if skip > 0 || drops(&n) {
                    skip += 1;
                    continue;
                }
                if unwraps(&n) {
                    continue;
                }
            }
            Event::Empty(t) => {
                let n = AsRef::<str>::as_ref(&t.name()).to_string();
                if skip > 0 || drops(&n) || unwraps(&n) {
                    continue;
                }
            }
            Event::End(t) => {
                let n = AsRef::<str>::as_ref(&t.name()).to_string();
                if skip > 0 {
                    skip -= 1;
                    continue;
                }
                if unwraps(&n) {
                    continue;
                }
            }
            Event::Eof => break,
            _ if skip > 0 => continue,
            _ => {}
        }
        w.write_event(e).ok()?;
    }
    String::from_utf8(w.into_inner()).ok()
}

/// How much a document may unpack to. A small file that says more is made to fill the memory.
const MOST_UNPACKED: u64 = 4 << 30;

pub fn office(src: &Path, dst: &Path, kind: &str, c: &Choice, says: &mut Says, tick: &mut dyn FnMut(u64) -> bool) -> Result<(), Stop> {
    let mut z = zip::ZipArchive::new(File::open(src)?).map_err(|_| failed("This document is damaged: it cannot be opened."))?;
    let names = z.file_names().flatten().map(|n| n.into_owned()).collect::<Vec<_>>();
    let mut all: Vec<(String, Vec<u8>, bool)> = vec![];
    let mut total = 0u64;
    for i in 0..z.len() {
        let e = z.by_index(i).map_err(|_| failed("This document is damaged, or protected: one of its parts cannot be read."))?;
        let name = e.name().map(|n| n.into_owned()).unwrap_or_default();
        let folder = e.is_dir();
        let mut b = vec![];
        e.take(MOST_UNPACKED - total + 1).read_to_end(&mut b)?;
        total += b.len() as u64;
        if total > MOST_UNPACKED {
            return Err(failed("Unpacked, this document is larger than four gigabytes. It was not opened."));
        }
        if !tick(b.len() as u64 / 4) {
            return Err(Stop::Cancelled);
        }
        all.push((name, b, folder));
    }
    let odf = matches!(kind, "odt" | "ods" | "odp");
    let text_of = |all: &[(String, Vec<u8>, bool)], n: &str| all.iter().find(|x| x.0 == n).map(|x| crate::documents::decode(&x.1));

    // Parts that go whole.
    let mut gone: BTreeSet<String> = BTreeSet::new();
    let mut loose: BTreeSet<String> = BTreeSet::new();
    for n in &names {
        let last = n.rsplit('/').next().unwrap_or(n);
        let goes = (c.has(Sort::Thumbnail) && (n.starts_with("docProps/thumbnail") || n == "Thumbnails/thumbnail.png"))
            || (c.has(Sort::Identifier) && (n == "docProps/custom.xml" || n.starts_with("docMetadata/") || n.contains("/printerSettings/") || last.starts_with("printerSettings")))
            || (c.has(Sort::Author) && n == "word/people.xml")
            || (c.has(Sort::Comment) && matches!(n.as_str(), "word/comments.xml" | "word/commentsExtended.xml" | "word/commentsIds.xml" | "word/commentsExtensible.xml" | "word/people.xml"))
            || (c.has(Sort::Comment) && (n.starts_with("ppt/comments/") || n == "ppt/commentAuthors.xml" || n == "ppt/authors.xml"));
        if goes {
            gone.insert(n.clone());
        }
    }
    if c.has(Sort::Comment) && kind == "xlsx" {
        // The notes of a sheet are drawn in a part of their own, together with old buttons: it goes only when there are no buttons.
        for n in names.iter().filter(|n| n.starts_with("xl/worksheets/_rels/")) {
            let rels = text_of(&all, n).unwrap_or_default();
            let targets: Vec<String> = REL.find_iter(&rels).filter_map(|m| attr(m.as_str(), "Target")).map(|t| path_of("xl/worksheets", t)).collect();
            if !targets.iter().any(|t| t.contains("comments") || t.contains("Comments")) {
                continue;
            }
            let drawn: Vec<&String> = targets.iter().filter(|t| t.ends_with(".vml")).collect();
            let only = drawn.iter().all(|t| text_of(&all, t).is_some_and(|v| v.matches("ObjectType=").count() == v.matches("ObjectType=\"Note\"").count()));
            if only {
                gone.extend(targets.iter().filter(|t| t.contains("comments") || t.contains("Comments") || t.ends_with(".vml")).cloned());
            } else {
                say(says, "The notes of a sheet stay: they share their place with buttons that would be lost.");
            }
        }
        if names.iter().filter(|n| n.contains("threadedComment")).all(|n| gone.contains(n)) {
            gone.extend(names.iter().filter(|n| n.starts_with("xl/persons/")).cloned());
        }
    }

    // Links to what goes, and where they are used.
    let mut ids: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for (n, b, _) in all.iter_mut().filter(|x| x.0.ends_with(".rels")) {
        let t = crate::documents::decode(b);
        // `word/_rels/document.xml.rels` belongs to `word/document.xml`.
        let (dir, file) = n.split_once("_rels/").unwrap_or(("", ""));
        let owner = format!("{dir}{}", file.trim_end_matches(".rels"));
        let new = REL.replace_all(&t, |m: &regex::Captures| {
            let e = &m[0];
            let target = attr(e, "Target").unwrap_or("");
            let outside = attr(e, "TargetMode") == Some("External");
            // The template a document was made from is written with its whole path, and with the name of who used it.
            let template = outside && attr(e, "Type").is_some_and(|t| t.ends_with("/attachedTemplate")) && c.has(Sort::Identifier);
            if template || (!outside && gone.contains(&path_of(dir, target))) {
                ids.entry(owner.clone()).or_default().extend(attr(e, "Id").map(str::to_string));
                return String::new();
            }
            e.to_string()
        });
        *b = new.into_owned().into_bytes();
        // Links of a part that goes are not needed any more.
        if gone.contains(&owner) {
            loose.insert(n.clone());
        }
    }
    gone.extend(loose);

    let mut out = zip::ZipWriter::new(BufWriter::new(File::create(dst)?));
    let flat = |n: &str| SimpleFileOptions::default().compression_method(if n == "mimetype" { zip::CompressionMethod::Stored } else { zip::CompressionMethod::Deflated }).last_modified_time(zip::DateTime::default());
    let bad = |e: zip::result::ZipError| failed(&format!("The document could not be written: {e}"));
    let mut photos = 0;
    for (n, b, folder) in all {
        if gone.contains(&n) {
            continue;
        }
        if !tick(b.len() as u64 / 4) {
            return Err(Stop::Cancelled);
        }
        if folder {
            out.add_directory(n.clone(), flat(&n)).map_err(bad)?;
            continue;
        }
        let low = n.to_ascii_lowercase();
        let new = if low.ends_with(".xml") || low.ends_with(".opf") || low.ends_with(".rels") || low.ends_with(".vml") {
            let t = crate::documents::decode(&b);
            let v = part(&n, t, kind, c, &gone, ids.get(&n), says);
            v.into_bytes()
        } else if n.contains("/media/") || n.starts_with("Pictures/") || kind == "epub" {
            let v = if low.ends_with(".jpg") || low.ends_with(".jpeg") { picture::jpeg(&b, c, &mut vec![]) } else if low.ends_with(".png") { picture::png(&b, c, &mut vec![]) } else if low.ends_with(".gif") { picture::gif(&b, c) } else if low.ends_with(".webp") { picture::webp(&b, c, &mut vec![]) } else { None };
            match v {
                Some(v) => {
                    photos += usize::from(v != b);
                    v
                }
                None => b,
            }
        } else {
            b
        };
        out.start_file(n.clone(), flat(&n)).map_err(bad)?;
        out.write_all(&new)?;
    }
    out.finish().map_err(bad)?.flush()?;
    if photos > 0 {
        say(says, "The photos inside the document were cleaned too.");
    }
    if names.iter().any(|n| n.contains("/embeddings/")) && c.has(Sort::Hidden) {
        say(says, "There are other files inside this document. They stay, with what is written in them.");
    }
    if odf || kind == "epub" {
        return Ok(());
    }
    if names.iter().any(|n| n.starts_with("customXml/")) && c.has(Sort::Identifier) {
        say(says, "The document has data of a company system in it (customXml). It stays, because fields of the text can depend on it.");
    }
    Ok(())
}

/// One part of a document, as text, without what is chosen.
fn part(n: &str, mut t: String, kind: &str, c: &Choice, gone: &BTreeSet<String>, ids: Option<&Vec<String>>, says: &mut Says) -> String {
    let odf = matches!(kind, "odt" | "ods" | "odp");
    let meta = matches!(n, "docProps/core.xml" | "docProps/app.xml" | "meta.xml") || n.ends_with(".opf");
    if meta {
        for tag in office::PROPERTIES.iter().filter(|p| c.takes(Ok(office::sort_of(p)))) {
            // A book without a title, a number and a language is not a book any more.
            if kind == "epub" && matches!(*tag, "dc:title" | "dc:identifier" | "dc:language") {
                say(says, "The title, the number and the language of a book stay: without them it does not open.");
                continue;
            }
            t = cut(&t, tag);
        }
        if odf && c.has(Sort::Identifier) {
            t = cut(&cut(&t, "meta:user-defined"), "meta:template");
        }
        return t;
    }
    if n == "[Content_Types].xml" {
        return OVER.replace_all(&t, |m: &regex::Captures| if attr(&m[0], "PartName").is_some_and(|p| gone.contains(p.trim_start_matches('/'))) { String::new() } else { m[0].to_string() }).into_owned();
    }
    if n == "META-INF/manifest.xml" {
        for g in gone {
            t = Regex::new(&format!(r#"<manifest:file-entry\b[^>]*manifest:full-path="{}"[^>]*/>"#, regex::escape(g))).map(|r| r.replace_all(&t, "").into_owned()).unwrap_or(t);
        }
        return t;
    }
    // What pointed at a part that is gone.
    for id in ids.into_iter().flatten() {
        for tag in ["legacyDrawing", "w:attachedTemplate"] {
            let e = format!("<{tag} r:id=\"{id}\"/>");
            t = t.replace(&e, "");
        }
        if n.starts_with("xl/") {
            t = Regex::new(&format!(r#"(<pageSetup\b[^>]*?) r:id="{}""#, regex::escape(id))).map(|r| r.replace_all(&t, "$1").into_owned()).unwrap_or(t);
        }
    }
    if n.starts_with("word/") {
        if c.has(Sort::Hidden) && (t.contains("<w:ins ") || t.contains("<w:del ") || t.contains("<w:moveFrom ") || t.contains("PrChange "))
            && let Some(v) = accept(&t)
        {
            t = v;
            say(says, "The changes that were recorded were accepted: what was deleted is gone for good.");
        }
        if c.has(Sort::Identifier) {
            t = RSID.replace_all(&t, "").into_owned();
            if n == "word/settings.xml" {
                for tag in ["w:rsids", "w14:docId", "w15:docId"] {
                    t = cut(&t, tag);
                }
            }
        }
        if c.has(Sort::Author) {
            t = SHORT.replace_all(&WHO.replace_all(&t, "$1=\"Author\""), "w:initials=\"A\"").into_owned();
        }
        if c.has(Sort::Comment) {
            for tag in ["w:commentRangeStart", "w:commentRangeEnd", "w:commentReference"] {
                t = cut(&t, tag);
            }
        }
    }
    if c.has(Sort::Time) && (n.starts_with("word/") || n.starts_with("xl/threadedComments/")) {
        t = WHEN.replace_all(&t, "").into_owned();
    }
    if c.has(Sort::Author) {
        if n.starts_with("xl/comments") {
            // Excel writes the name a second time in the text of the note.
            let who: Vec<String> = AUTHOR.captures_iter(&t).map(|m| m[1].to_string()).filter(|w| !w.trim().is_empty() && w != "Author").collect();
            t = AUTHOR.replace_all(&t, "<author>Author</author>").into_owned();
            for w in who {
                t = t.replace(&format!(">{w}:"), ">Author:");
            }
        }
        if n.starts_with("ppt/") || n.starts_with("xl/persons/") {
            t = LETTERS.replace_all(&NAME.replace_all(&t, "$1=\"Author\""), "$1=\"A\"").into_owned();
        }
        if odf && n == "content.xml" {
            t = NOTE_ODF.replace_all(&t, "${1}Author$2").into_owned();
        }
    }
    if c.any(&[Sort::Identifier, Sort::Author]) && (n.starts_with("ppt/") || n.starts_with("xl/persons/") || n == "word/people.xml") {
        t = ACCOUNT.replace_all(&t, "$1=\"\"").into_owned();
    }
    if c.has(Sort::Identifier) && n == "xl/workbook.xml" {
        t = ABS.replace_all(&t, "$1=\"\"").into_owned();
    }
    if n == "xl/workbook.xml" && c.has(Sort::Hidden) && (t.contains("state=\"hidden\"") || t.contains("state=\"veryHidden\"")) {
        say(says, "The hidden sheets stay: NEXUS does not delete what you wrote. Show them in Excel, then delete them.");
    }
    if odf {
        if n == "settings.xml" && c.has(Sort::Identifier) {
            t = re(r#"(?s)(<config:config-item\b[^>]*config:name="(?:PrinterName|PrinterSetup)"[^>]*>)[^<]*"#).replace_all(&t, "$1").into_owned();
        }
        if n == "content.xml" && c.has(Sort::Comment) {
            t = cut(&cut(&t, "office:annotation"), "office:annotation-end");
        }
        if n == "content.xml" && c.has(Sort::Hidden) && t.contains("<text:tracked-changes") {
            for tag in ["text:tracked-changes", "text:change", "text:change-start", "text:change-end"] {
                t = cut(&t, tag);
            }
            say(says, "The changes that were recorded were accepted: what was deleted is gone for good.");
        }
    }
    t
}

/* ---------------------------------------------------------------- archives, drawings, text */

pub fn zip(src: &Path, dst: &Path, c: &Choice, says: &mut Says, tick: &mut dyn FnMut(u64) -> bool) -> Result<(), Stop> {
    let mut z = zip::ZipArchive::new(File::open(src)?).map_err(|_| failed("This archive is damaged: its list of files cannot be read."))?;
    let bad = |e: zip::result::ZipError| failed(&format!("The archive could not be written: {e}"));
    let mut out = zip::ZipWriter::new(BufWriter::new(File::create(dst)?));
    if !c.has(Sort::Comment) {
        let _ = out.set_raw_comment(z.comment().to_vec().into_boxed_slice());
    }
    let mut left = 0;
    for i in 0..z.len() {
        let (name, folder, size, packed, locked) = {
            let e = z.by_index_raw(i).map_err(bad)?;
            (e.name().map(|n| n.into_owned()).unwrap_or_default(), e.is_dir(), e.size(), e.compressed_size(), e.encrypted())
        };
        if c.has(Sort::Hidden) && archive::left_behind(&name) {
            left += 1;
            continue;
        }
        if !tick(packed) {
            return Err(Stop::Cancelled);
        }
        // Copied as it is packed when nothing of it changes; the extra data of the program that made it is lost either way.
        if c.any(&[Sort::Time, Sort::Identifier]) && !locked {
            let o = SimpleFileOptions::default().large_file(size > 0xFFFF_0000);
            let o = if c.has(Sort::Time) { o.last_modified_time(zip::DateTime::default()) } else { z.by_index_raw(i).ok().and_then(|e| e.last_modified()).map_or(o, |d| o.last_modified_time(d)) };
            if folder {
                out.add_directory(name, o).map_err(bad)?;
            } else {
                out.start_file(name, o).map_err(bad)?;
                let mut e = z.by_index(i).map_err(bad)?;
                super::media::copy(&mut e, &mut out, &mut |_| tick(0))?;
            }
        } else {
            out.raw_copy_file(z.by_index_raw(i).map_err(bad)?).map_err(bad)?;
            if locked && c.any(&[Sort::Time, Sort::Identifier]) {
                say(says, "Files protected with a password keep their dates: they cannot be packed again without it.");
            }
        }
    }
    out.finish().map_err(bad)?.flush()?;
    if left > 0 {
        say(says, &format!("{left} files left behind by the system were not packed again."));
    }
    Ok(())
}

/// The same way of writing as before: with its mark at the beginning, and in the same letters.
fn as_before(b: &[u8], t: &str) -> Vec<u8> {
    match b {
        [0xEF, 0xBB, 0xBF, ..] => [&[0xEF, 0xBB, 0xBF], t.as_bytes()].concat(),
        [0xFF, 0xFE, ..] => [0xFF, 0xFE].into_iter().chain(t.encode_utf16().flat_map(u16::to_le_bytes)).collect(),
        [0xFE, 0xFF, ..] => [0xFE, 0xFF].into_iter().chain(t.encode_utf16().flat_map(u16::to_be_bytes)).collect(),
        b if std::str::from_utf8(b).is_ok() => t.as_bytes().to_vec(),
        _ => encoding_rs::WINDOWS_1252.encode(t).0.into_owned(),
    }
}
/// Without the letters that nobody sees, except those that are needed where they are.
pub fn seen(t: &str) -> String {
    let mut out = String::with_capacity(t.len());
    let (mut before, mut it) = (None, t.chars().peekable());
    while let Some(c) = it.next() {
        if text::unseen(c).is_none() || text::needed(before, c, it.peek().copied()) {
            out.push(c);
        }
        before = Some(c);
    }
    out
}
pub fn words(b: &[u8], kind: &str, c: &Choice, says: &mut Says) -> Vec<u8> {
    let mut t = crate::documents::decode(b);
    if c.has(Sort::Hidden) {
        t = seen(&t);
    }
    if kind == "html" {
        static META: LazyLock<Regex> = LazyLock::new(|| re(r#"(?is)<meta\b[^>]*>\s*"#));
        t = META
            .replace_all(&t, |m: &regex::Captures| {
                let low = m[0].to_ascii_lowercase();
                let name = ["name", "property"].iter().find_map(|k| {
                    let i = low.find(&format!("{k}="))? + k.len() + 1;
                    let v = low[i..].trim_start_matches(['"', '\'']);
                    v.split(['"', '\'', ' ', '>']).next().map(str::to_string)
                });
                if name.is_some_and(|n| c.takes(Ok(text::meta_sort(&n)))) { String::new() } else { m[0].to_string() }
            })
            .into_owned();
        // The properties of a page that Word saved.
        for (tag, s) in [("Author", Sort::Author), ("LastAuthor", Sort::Author), ("Company", Sort::Author), ("Manager", Sort::Author), ("Created", Sort::Time), ("LastSaved", Sort::Time), ("LastPrinted", Sort::Time), ("Title", Sort::Document), ("Subject", Sort::Document), ("Keywords", Sort::Document), ("Description", Sort::Document), ("Template", Sort::Document), ("TotalTime", Sort::Document), ("Revision", Sort::Document)] {
            if c.has(s) {
                t = cut(&t, &format!("o:{tag}"));
            }
        }
    } else if c.any(&[Sort::Author, Sort::Time]) {
        say(says, "Names and dates that are written in the text itself stay: they are words like the others.");
    }
    as_before(b, &t)
}
pub fn drawing(b: &[u8], c: &Choice) -> Vec<u8> {
    let mut t = crate::documents::decode(b);
    if c.any(&[Sort::Author, Sort::Software, Sort::Identifier, Sort::Time, Sort::Location]) {
        t = cut(&t, "metadata");
    }
    if c.any(&[Sort::Software, Sort::Identifier]) {
        t = cut(&t, "sodipodi:namedview");
        static OWN: LazyLock<Regex> = LazyLock::new(|| re(r#"\s(?:inkscape|sodipodi):[A-Za-z-]+="[^"]*""#));
        static SAID: LazyLock<Regex> = LazyLock::new(|| re(r"(?s)<!--.*?-->"));
        t = OWN.replace_all(&t, "").into_owned();
        t = SAID.replace_all(&t, |m: &regex::Captures| if m[0].to_ascii_lowercase().contains("generator") || c.has(Sort::Comment) { String::new() } else { m[0].to_string() }).into_owned();
    }
    if c.has(Sort::Document) {
        t = cut(&t, "title");
    }
    if c.has(Sort::Comment) {
        t = cut(&t, "desc");
    }
    if c.has(Sort::Hidden) {
        t = cut(&seen(&t), "script");
    }
    as_before(b, &t)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn elements_go_and_those_with_a_longer_name_stay() {
        assert_eq!(cut("<a><dc:creator>Ada</dc:creator><dc:creators/>x</a>", "dc:creator"), "<a><dc:creators/>x</a>");
        assert_eq!(cut("<a><b/><b x='1'/>t</a>", "b"), "<a>t</a>");
        assert_eq!(cut("<a><b>never closed", "b"), "<a><b>never closed");
        assert_eq!(path_of("word/", "../docProps/thumbnail.jpeg"), "docProps/thumbnail.jpeg");
        assert_eq!(path_of("", "/xl/comments1.xml"), "xl/comments1.xml");
    }

    #[test]
    fn recorded_changes_become_the_text() {
        let x = r#"<w:p><w:r><w:t>Ciao </w:t></w:r><w:del w:id="1" w:author="Ada"><w:r><w:delText>brutto </w:delText></w:r></w:del><w:ins w:id="2" w:author="Ada"><w:r><w:rPr><w:b/><w:rPrChange w:id="3"><w:rPr/></w:rPrChange></w:rPr><w:t xml:space="preserve">bel </w:t></w:r></w:ins><w:r><w:t>mondo &amp; altro</w:t></w:r></w:p>"#;
        assert_eq!(accept(x).unwrap(), r#"<w:p><w:r><w:t>Ciao </w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">bel </w:t></w:r><w:r><w:t>mondo &amp; altro</w:t></w:r></w:p>"#);
    }

    #[test]
    fn letters_nobody_sees_go_and_an_emoji_stays_whole() {
        assert_eq!(seen("Ci\u{200B}ao\u{E0041} 👨\u{200D}👩\u{200D}👧"), "Ciao 👨\u{200D}👩\u{200D}👧");
        assert_eq!(as_before(&[0xFF, 0xFE, b'a', 0], "b"), [0xFF, 0xFE, b'b', 0]);
        assert_eq!(as_before(b"citt\xE0", "città"), b"citt\xE0");
    }
}
