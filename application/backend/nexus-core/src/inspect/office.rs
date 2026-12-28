//! Word, Excel, PowerPoint, OpenDocument, EPUB, and the older Office files: who wrote it, for whom, how long, and
//! what was left inside.

use super::found::{Found, Group, Sort, When, bytes_text, key_date};
use quick_xml::Reader;
use quick_xml::events::Event;
use std::collections::BTreeSet;
use std::io::Read;

pub type Zip = zip::ZipArchive<std::io::Cursor<Vec<u8>>>;

/// A part of the document as text; not more of it than a document can sensibly have.
pub fn part(z: &mut Zip, name: &str) -> Option<String> {
    let f = z.by_name(name).ok()?;
    let mut b = vec![];
    f.take(64 << 20).read_to_end(&mut b).ok()?;
    Some(crate::documents::decode(&b))
}
pub fn names(z: &Zip) -> Vec<String> {
    z.file_names().flatten().map(|n| n.into_owned()).collect()
}

/// Every element with words in it, as (name, words); and every attribute, as (element@name, value).
pub fn walk(xml: &str, mut each: impl FnMut(&str, &str)) {
    let mut r = Reader::from_str(xml);
    let mut stack: Vec<String> = vec![];
    let mut words = String::new();
    loop {
        match r.read_event() {
            Ok(Event::Start(e)) | Ok(Event::Empty(e)) if { false } => drop(e),
            Ok(ev @ (Event::Start(_) | Event::Empty(_))) => {
                let (e, empty) = match &ev {
                    Event::Start(e) => (e, false),
                    Event::Empty(e) => (e, true),
                    _ => continue,
                };
                let tag = AsRef::<str>::as_ref(&e.name()).to_string();
                for a in e.attributes().with_checks(false).flatten() {
                    if let Ok(v) = a.normalized_value(quick_xml::XmlVersion::Implicit1_0) {
                        each(&format!("{tag}@{}", AsRef::<str>::as_ref(&a.key)), &v);
                    }
                }
                words.clear();
                if !empty {
                    stack.push(tag);
                }
            }
            Ok(Event::Text(t)) => words.push_str(&t.xml10_content()),
            Ok(Event::CData(t)) => words.push_str(&t.xml10_content()),
            Ok(Event::GeneralRef(g)) => words.push_str(&crate::documents::xml_entity(&g)),
            Ok(Event::End(_)) => {
                if let Some(t) = stack.pop()
                    && !words.trim().is_empty()
                {
                    each(&t, words.trim());
                }
                words.clear();
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
    }
}

type Row = (&'static str, &'static str, Group, Option<Sort>);
fn core(tag: &str) -> Option<Row> {
    use Group::{Document, Office, Privacy, Technical};
    let (author, time, soft, doc) = (Some(Sort::Author), Some(Sort::Time), Some(Sort::Software), Some(Sort::Document));
    Some(match tag {
        "dc:creator" | "meta:initial-creator" => ("office.creator", "Author", Privacy, author),
        "cp:lastModifiedBy" => ("office.lastModifiedBy", "Last changed by", Privacy, author),
        "dcterms:created" | "meta:creation-date" => ("office.created", "Created", Office, time),
        "dcterms:modified" | "dc:date" => ("office.modified", "Changed", Office, time),
        "cp:lastPrinted" | "meta:print-date" => ("office.printed", "Last printed", Office, time),
        "cp:revision" | "meta:editing-cycles" => ("office.revision", "Times it was saved", Office, doc),
        "dc:title" => ("office.title", "Title", Document, doc),
        "dc:subject" => ("office.subject", "Subject", Document, doc),
        "dc:description" => ("office.description", "Comments", Document, doc),
        "cp:keywords" | "meta:keyword" => ("office.keywords", "Keywords", Document, doc),
        "cp:category" => ("office.category", "Category", Document, doc),
        "cp:contentStatus" => ("office.status", "Status", Document, doc),
        "cp:version" => ("office.version", "Version", Document, doc),
        "dc:language" => ("office.language", "Language", Document, None),
        "Application" | "meta:generator" => ("office.application", "Program", Technical, soft),
        "AppVersion" => ("office.appversion", "Version of the program", Technical, soft),
        "Company" => ("office.company", "Company", Privacy, author),
        "Manager" => ("office.manager", "Manager", Privacy, author),
        "Template" => ("office.template", "Template", Office, doc),
        "TotalTime" | "meta:editing-duration" => ("office.time", "Time spent on it", Office, doc),
        "Pages" => ("office.pages", "Pages", Office, None),
        "Words" => ("office.words", "Words", Office, None),
        "Characters" => ("office.characters", "Letters", Office, None),
        "Paragraphs" => ("office.paragraphs", "Paragraphs", Office, None),
        "Slides" => ("office.slides", "Slides", Office, None),
        "HiddenSlides" => ("office.hiddenslides", "Hidden slides", Privacy, Some(Sort::Hidden)),
        "Notes" => ("office.notes", "Slides with notes", Office, None),
        "PresentationFormat" => ("office.format", "Format of the slides", Office, None),
        "HyperlinkBase" => ("office.base", "Folder of the links", Privacy, Some(Sort::Identifier)),
        "dc:publisher" => ("office.publisher", "Publisher", Privacy, author),
        "meta:printed-by" => ("office.printedby", "Printed by", Privacy, author),
        "dc:contributor" => ("office.contributor", "Contributor", Privacy, author),
        "dc:rights" => ("office.rights", "Rights", Privacy, author),
        "dc:identifier" => ("office.identifier", "Number of the book", Document, None),
        _ => return None,
    })
}
/// Everything in the pages of properties that has a name here.
pub const PROPERTIES: [&str; 42] = [
    "dc:creator", "meta:initial-creator", "cp:lastModifiedBy", "dcterms:created", "meta:creation-date", "dcterms:modified", "dc:date", "cp:lastPrinted", "meta:print-date", "cp:revision", "meta:editing-cycles", "dc:title", "dc:subject", "dc:description", "cp:keywords", "meta:keyword", "cp:category", "cp:contentStatus", "cp:version", "dc:language", "Application", "meta:generator", "AppVersion", "Company", "Manager", "Template", "TotalTime", "meta:editing-duration", "Pages", "Words", "Characters", "Paragraphs", "Slides", "HiddenSlides", "Notes", "PresentationFormat", "HyperlinkBase", "dc:publisher", "dc:identifier", "meta:printed-by", "dc:contributor", "dc:rights",
];
/// What a property tells about you, for the cleaner.
pub fn sort_of(tag: &str) -> Option<Sort> {
    core(tag).and_then(|r| r.3)
}

/// `PT2H31M4S`, or the minutes of Word.
fn lasted(v: &str) -> Option<String> {
    let min = if let Some(p) = v.strip_prefix('P') {
        let mut total = 0f64;
        let mut n = String::new();
        for c in p.chars() {
            if c.is_ascii_digit() || c == '.' {
                n.push(c);
            } else {
                let x: f64 = std::mem::take(&mut n).parse().unwrap_or(0.0);
                total += match c {
                    'D' => x * 1440.0,
                    'H' => x * 60.0,
                    'M' => x,
                    'S' => x / 60.0,
                    _ => 0.0,
                };
            }
        }
        total.round() as u64
    } else {
        v.parse().ok()?
    };
    Some(match (min / 60, min % 60) {
        (0, m) => format!("{m} minutes"),
        (h, m) => format!("{h} h {m} min"),
    })
}

pub fn put(tag: &str, v: &str, from: &str, found: &mut Found) {
    let Some((id, label, group, sort)) = core(tag) else { return };
    let source = format!("{from} {tag}");
    let meaning = match sort {
        Some(Sort::Time) => super::found::moment(v).map(|(a, z)| format!("{} {}", a.replace('T', " "), z.map_or(String::new(), |z| if z == "+00:00" { "UTC".into() } else { z }))),
        _ if id == "office.time" => lasted(v),
        _ => None,
    };
    if id == "office.hiddenslides" && v == "0" {
        return;
    }
    found.say(id, group, label, &source, v, meaning, sort);
    match id {
        "office.creator" => found.author("Author", v, &source),
        "office.lastModifiedBy" => found.author("Last changed by", v, &source),
        "office.company" => found.author("Company", v, &source),
        "office.manager" => found.author("Manager", v, &source),
        "office.publisher" => found.author("Publisher", v, &source),
        "office.application" => found.author("Made with", v, &source),
        "office.created" => key_date(When::Created, v, &source).into_iter().for_each(|d| found.date(d)),
        "office.modified" => key_date(When::Modified, v, &source).into_iter().for_each(|d| found.date(d)),
        "office.printed" => key_date(When::Printed, v, &source).into_iter().for_each(|d| found.date(d)),
        _ => {}
    }
}

/// `C:\Users\name\…` and `/home/name/…` say who sat at the computer.
fn path_of(v: &str) -> Option<&str> {
    let low = v.to_ascii_lowercase();
    (low.contains(":\\") || low.contains("\\\\") || low.starts_with("file:") || low.contains("/users/") || low.contains("/home/")).then_some(v)
}

pub fn read(b: Vec<u8>, found: &mut Found) {
    match found.kind.id {
        "ole" => return ole(b, found),
        "rtf" => return rtf(&b, found),
        _ => {}
    }
    let Ok(mut z) = zip::ZipArchive::new(std::io::Cursor::new(b)) else {
        found.note("warn", "This document is damaged: it cannot be opened.");
        return;
    };
    let all = names(&z);
    for name in ["docProps/core.xml", "docProps/app.xml", "meta.xml"] {
        if let Some(x) = part(&mut z, name) {
            walk(&x, |t, v| put(t, v, name, found));
            // Counts of an OpenDocument are attributes.
            if name == "meta.xml" {
                walk(&x, |t, v| {
                    if let Some(k) = t.strip_prefix("meta:document-statistic@meta:") {
                        let label = match k {
                            "page-count" => "Pages",
                            "word-count" => "Words",
                            "character-count" => "Letters",
                            "paragraph-count" => "Paragraphs",
                            "image-count" => "Pictures",
                            "table-count" => "Tables",
                            _ => return,
                        };
                        found.add(format!("office.{k}"), Group::Office, label, &format!("meta.xml {k}"), v, None);
                    }
                });
                let mut name_ = String::new();
                walk(&x, |t, v| match t {
                    "meta:user-defined@meta:name" => name_ = v.into(),
                    "meta:user-defined" => {
                        found.add(format!("office.custom.{name_}"), Group::Privacy, "Added by a program", &format!("meta.xml {name_}"), v, Some(Sort::Identifier));
                    }
                    _ => {}
                });
            }
        }
    }
    if let Some(x) = part(&mut z, "docProps/custom.xml") {
        let mut name = String::new();
        walk(&x, |t, v| {
            if t == "property@name" {
                name = v.to_string();
            } else if !t.contains('@') {
                found.add(format!("office.custom.{name}"), Group::Privacy, "Added by a program", &format!("docProps/custom.xml {name}"), v, Some(Sort::Identifier));
            }
        });
    }
    if found.kind.id == "epub" {
        let opf = part(&mut z, "META-INF/container.xml").and_then(|x| {
            let mut p = None;
            walk(&x, |t, v| {
                if t.ends_with("rootfile@full-path") {
                    p = Some(v.to_string());
                }
            });
            p
        });
        if let Some(x) = opf.as_deref().and_then(|n| part(&mut z, n)) {
            walk(&x, |t, v| put(t, v, "book", found));
        }
    }

    // Who wrote comments, who changed what, and the accounts of the people.
    let (mut people, mut accounts, mut paths) = (BTreeSet::new(), BTreeSet::new(), BTreeSet::new());
    let (mut comments, mut changes, mut rsids) = (0usize, 0usize, 0usize);
    let mut hidden_sheets: Vec<String> = vec![];
    for n in &all {
        let look = matches!(n.as_str(), "word/document.xml" | "word/comments.xml" | "word/people.xml" | "word/settings.xml" | "xl/workbook.xml" | "ppt/commentAuthors.xml" | "ppt/authors.xml" | "content.xml")
            || n.starts_with("xl/comments") || n.starts_with("xl/persons/") || n.starts_with("xl/threadedComments/") || n.starts_with("ppt/comments/") || n.ends_with(".rels");
        if !look {
            continue;
        }
        let Some(x) = part(&mut z, n) else { continue };
        let mut sheet = String::new();
        walk(&x, |t, v| match t {
            "w:comment@w:author" | "p188:author@name" | "p:cmAuthor@name" | "person@displayName" | "author" if !v.trim().is_empty() => {
                // The word that stands for nobody: Word writes it itself when names are taken out.
                if v.trim() == "Author" {
                    if t == "w:comment@w:author" {
                        comments += 1;
                    }
                    return;
                }
                if t == "w:comment@w:author" {
                    comments += 1;
                }
                people.insert(v.trim().to_string());
            }
            "comment@ref" | "threadedComment@id" | "p:cm@authorId" | "office:annotation@office:name" => comments += 1,
            "w:ins@w:author" | "w:del@w:author" | "w:moveFrom@w:author" | "w:moveTo@w:author" => {
                changes += 1;
                if v != "Author" {
                    people.insert(v.to_string());
                }
            }
            "w15:presenceInfo@w15:userId" | "person@userId" | "p188:author@userId" if !v.is_empty() => {
                accounts.insert(v.to_string());
            }
            "w15:person@w15:author" => {
                people.insert(v.to_string());
            }
            "w:rsid@w:val" => rsids += 1,
            "sheet@name" => sheet = v.to_string(),
            "sheet@state" if v != "visible" => hidden_sheets.push(sheet.clone()),
            "x15ac:absPath@url" | "Relationship@Target" => {
                if let Some(p) = path_of(v) {
                    paths.insert(p.to_string());
                }
            }
            _ => {}
        });
    }
    let list = |s: &BTreeSet<String>| s.iter().take(20).cloned().collect::<Vec<_>>().join(", ");
    if !people.is_empty() {
        found.add("office.people", Group::Privacy, "People who wrote in it", "comments and changes", list(&people), Some(Sort::Author));
        for p in people.iter().take(8) {
            found.author("Wrote in it", p, "comments and changes");
        }
    }
    if !accounts.is_empty() {
        found.add("office.accounts", Group::Privacy, "Accounts of these people", "people.xml", list(&accounts), Some(Sort::Identifier));
    }
    if comments > 0 {
        found.add("office.comments", Group::Privacy, "Comments", "comments", comments.to_string(), Some(Sort::Comment));
    }
    if changes > 0 {
        found.say("office.changes", Group::Privacy, "Changes that were recorded", "w:ins, w:del", changes.to_string(), Some("What was deleted can still be read".into()), Some(Sort::Hidden));
        found.note("warn", "Changes were recorded in this document and never accepted: what was deleted can still be read.");
    }
    if rsids > 0 {
        found.say("office.rsid", Group::Privacy, "Marks of the times it was edited", "w:rsid", rsids.to_string(), Some("They show which documents come from the same one".into()), Some(Sort::Identifier));
    }
    if !hidden_sheets.is_empty() {
        found.add("office.hiddensheets", Group::Privacy, "Hidden sheets", "xl/workbook.xml", hidden_sheets.join(", "), Some(Sort::Hidden));
        found.note("warn", "There are hidden sheets in this workbook. Whoever gets it can show them.");
    }
    if !paths.is_empty() {
        found.add("office.paths", Group::Privacy, "Folders of the computer", "paths", list(&paths), Some(Sort::Identifier));
    }
    if all.iter().any(|n| n.ends_with("vbaProject.bin")) {
        found.add("office.macros", Group::Privacy, "Macros", "vbaProject.bin", "Yes: small programs that run in it", Some(Sort::Hidden));
        found.note("warn", "There are macros in this document. Open it only if you know who made it.");
    }
    if all.iter().any(|n| n.starts_with("docProps/thumbnail") || n.starts_with("Thumbnails/")) {
        found.add("office.thumbnail", Group::Privacy, "Small picture of the first page", "thumbnail", "Yes", Some(Sort::Thumbnail));
    }
    if all.iter().any(|n| n.contains("printerSettings")) {
        found.add("office.printer", Group::Privacy, "Settings of a printer", "printerSettings", "Its name can be in them", Some(Sort::Identifier));
    }
    let files: Vec<&String> = all.iter().filter(|n| n.contains("/embeddings/") || n.starts_with("Object ")).collect();
    if !files.is_empty() {
        found.add("office.files", Group::Privacy, "Files inside the document", "embeddings", files.len().to_string(), Some(Sort::Hidden));
    }

    // Pictures keep what the camera wrote, also inside a document.
    let media: Vec<&String> = all.iter().filter(|n| n.contains("/media/") || n.starts_with("Pictures/")).collect();
    if !media.is_empty() {
        found.add("office.media", Group::Office, "Pictures and media", "media", media.len().to_string(), None);
    }
    let mut with = vec![];
    for n in media.iter().take(300) {
        let mut d = vec![];
        if z.by_name(n).ok().and_then(|f| f.take(40 << 20).read_to_end(&mut d).ok()).is_none() {
            continue;
        }
        if super::photo::tells(&d) {
            with.push(n.rsplit('/').next().unwrap_or(n).to_string());
        }
    }
    if !with.is_empty() {
        found.add("office.camera", Group::Privacy, "Photos with their camera data", "EXIF, XMP in pictures", with.join(", "), Some(Sort::Hidden));
        found.note("warn", "Photos in this document still have the data of their camera, which can hold the place and the phone.");
    }
    found.add("office.parts", Group::Technical, "Parts of the document", "ZIP", all.len().to_string(), None);
}

/// The two pages of properties of Office 97–2003.
fn ole(b: Vec<u8>, found: &mut Found) {
    let Ok(mut c) = cfb::CompoundFile::open(std::io::Cursor::new(b)) else {
        found.note("warn", "This document is damaged: it cannot be opened.");
        return;
    };
    let kind = if c.is_stream("/WordDocument") { "Word document (97–2003)" } else if c.is_stream("/Workbook") || c.is_stream("/Book") { "Excel workbook (97–2003)" } else if c.is_stream("/PowerPoint Document") { "PowerPoint presentation (97–2003)" } else if c.is_stream("/__properties_version1.0") { "Outlook message" } else { "Compound file" };
    found.add("ole.kind", Group::Office, "Kind of document", "OLE", kind, None);
    if c.is_storage("/Macros") || c.is_storage("/_VBA_PROJECT_CUR") {
        found.add("office.macros", Group::Privacy, "Macros", "VBA", "Yes: small programs that run in it", Some(Sort::Hidden));
        found.note("warn", "There are macros in this document. Open it only if you know who made it.");
    }
    for (name, first) in [("/\u{5}SummaryInformation", true), ("/\u{5}DocumentSummaryInformation", false)] {
        let mut d = vec![];
        if c.open_stream(name).ok().and_then(|s| s.take(4 << 20).read_to_end(&mut d).ok()).is_none() {
            continue;
        }
        for (id, v) in properties(&d) {
            let tag = match (first, id) {
                (true, 2) => "dc:title",
                (true, 3) => "dc:subject",
                (true, 4) => "dc:creator",
                (true, 5) => "cp:keywords",
                (true, 6) => "dc:description",
                (true, 7) => "Template",
                (true, 8) => "cp:lastModifiedBy",
                (true, 9) => "cp:revision",
                (true, 10) => "TotalTime",
                (true, 11) => "cp:lastPrinted",
                (true, 12) => "dcterms:created",
                (true, 13) => "dcterms:modified",
                (true, 14) => "Pages",
                (true, 15) => "Words",
                (true, 16) => "Characters",
                (true, 18) => "Application",
                (false, 2) => "cp:category",
                (false, 14) => "Manager",
                (false, 15) => "Company",
                _ => continue,
            };
            // The time spent is kept as a length of time, not as a date.
            let v = if tag == "TotalTime" { seconds_of(&v).map(|s| (s / 60).to_string()).unwrap_or_default() } else { v };
            put(tag, &v, "OLE", found);
        }
    }
}
/// Dates come out of `properties` as `@` and the hundreds of nanoseconds since 1601.
fn seconds_of(v: &str) -> Option<u64> {
    Some(v.strip_prefix('@')?.parse::<u64>().ok()? / 10_000_000)
}
fn properties(d: &[u8]) -> Vec<(u32, String)> {
    let p32 = |i: usize| d.get(i..i + 4).map(|x| u32::from_le_bytes(x.try_into().unwrap_or_default()));
    let mut out = vec![];
    let Some(at) = p32(44).map(|x| x as usize) else { return out };
    let n = p32(at + 4).unwrap_or(0).min(200) as usize;
    let list: Vec<(u32, usize)> = (0..n).filter_map(|i| Some((p32(at + 8 + i * 8)?, at + p32(at + 12 + i * 8)? as usize))).collect();
    let page = list.iter().find(|x| x.0 == 1).and_then(|x| d.get(x.1 + 4..x.1 + 6)).map_or(1252, |b| u16::from_le_bytes([b[0], b[1]]));
    for (id, i) in list {
        let Some(kind) = p32(i) else { continue };
        let v = match kind & 0xFFFF {
            2 => d.get(i + 4..i + 6).map(|b| u16::from_le_bytes([b[0], b[1]]).to_string()),
            3 => p32(i + 4).map(|x| x.to_string()),
            30 => p32(i + 4).and_then(|l| d.get(i + 8..i + 8 + l as usize)).map(|b| {
                let b = b.split(|c| *c == 0).next().unwrap_or(b);
                if page == 65001 { String::from_utf8_lossy(b).into_owned() } else { crate::documents::decode(b) }
            }),
            31 => p32(i + 4).and_then(|l| d.get(i + 8..i + 8 + (l as usize) * 2)).map(|b| String::from_utf16_lossy(&b.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).take_while(|c| *c != 0).collect::<Vec<_>>())),
            64 => d.get(i + 4..i + 12).and_then(|b| {
                let t = u64::from_le_bytes(b.try_into().ok()?);
                if id == 10 {
                    return Some(format!("@{t}"));
                }
                let s = (t / 10_000_000).checked_sub(11_644_473_600)?;
                Some(chrono::DateTime::from_timestamp(s as i64, 0)?.format("%Y-%m-%dT%H:%M:%SZ").to_string())
            }),
            _ => None,
        };
        if let Some(v) = v.filter(|v| !v.trim().is_empty()) {
            out.push((id, v));
        }
    }
    out
}

fn rtf(b: &[u8], found: &mut Found) {
    let s = encoding_rs::mem::decode_latin1(&b[..b.len().min(1 << 20)]).into_owned();
    let Some(i) = s.find("{\\info") else { return };
    // A letter with an accent takes two bytes here: cut in its middle the whole reading stopped.
    let info = &s[i..s.floor_char_boundary(i + 20_000)];
    for (key, tag) in [("\\title ", "dc:title"), ("\\subject ", "dc:subject"), ("\\author ", "dc:creator"), ("\\operator ", "cp:lastModifiedBy"), ("\\keywords ", "cp:keywords"), ("\\company ", "Company"), ("\\manager ", "Manager")] {
        if let Some(v) = info.split_once(&format!("{{{key}")).or_else(|| info.split_once(&format!("{{\\*{key}"))).and_then(|x| x.1.split_once('}')) {
            put(tag, v.0, "RTF", found);
        }
    }
    for (key, tag) in [("\\creatim", "dcterms:created"), ("\\revtim", "dcterms:modified"), ("\\printim", "cp:lastPrinted")] {
        if let Some(v) = info.split_once(&format!("{{{key}")).and_then(|x| x.1.split_once('}')) {
            let of = |k: &str| v.0.split_once(k).map_or(0, |x| x.1.chars().take_while(char::is_ascii_digit).collect::<String>().parse::<u32>().unwrap_or(0));
            put(tag, &format!("{:04}-{:02}-{:02}T{:02}:{:02}:00", of("\\yr"), of("\\mo"), of("\\dy"), of("\\hr"), of("\\min")), "RTF", found);
        }
    }
    let _ = bytes_text;
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn time_spent_in_words() {
        assert_eq!(lasted("151").as_deref(), Some("2 h 31 min"));
        assert_eq!(lasted("PT2H31M4S").as_deref(), Some("2 h 31 min"));
        assert_eq!(lasted("P1DT1H").as_deref(), Some("25 h 0 min"));
        assert_eq!(lasted("4").as_deref(), Some("4 minutes"));
    }

    #[test]
    fn an_old_document_full_of_accents_is_read() {
        for before in ["", " "] {
            let mut b = format!("{{\\rtf1{before}{{\\info{{\\title Perch").into_bytes();
            b.extend([0xE9; 4]);
            b.extend(b"}}");
            b.extend([0xE8; 40_000]);
            let mut found = Found::new("x", "x.rtf", 1, super::super::kind::UNKNOWN, true);
            rtf(&b, &mut found);
            assert!(found.fields.iter().any(|f| f.value.starts_with("Perch\u{e9}")), "{before:?}");
        }
    }
}
