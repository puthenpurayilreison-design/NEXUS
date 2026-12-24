//! What is in one of your files: words by page, headings, tables, links, pictures, files inside it, codes to scan.

use super::super::found::bytes_text;
use super::super::kind::{Family, Kind};
use super::super::look::Stop;
use super::super::{media, office, pdf, photo};
use super::patterns::{self, Bit};
use lopdf::Object;
use quick_xml::Reader;
use quick_xml::events::{BytesStart, Event};
use serde::Serialize;
use std::collections::{BTreeMap, HashSet};
use std::fs::File;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::Stdio;

#[derive(Debug, Clone, Default, Serialize, PartialEq)]
pub struct Part {
    /// `Page 3`, `Slide 2`, the name of a sheet or of a chapter.
    pub name: String,
    pub text: String,
}
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Link {
    pub url: String,
    pub text: String,
    pub at: String,
}
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Table {
    pub name: String,
    pub rows: Vec<Vec<String>>,
    /// There are more rows than these in the file.
    pub cut: bool,
}
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Inside {
    pub name: String,
    pub size: u64,
    pub picture: bool,
    pub width: u32,
    pub height: u32,
    /// Small, to be looked at.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preview: Option<String>,
}
#[derive(Debug, Clone, Default, Serialize)]
pub struct Taken {
    pub parts: Vec<Part>,
    pub outline: Vec<(u8, String)>,
    pub links: Vec<Link>,
    pub tables: Vec<Table>,
    pub bits: Vec<Bit>,
    pub inside: Vec<Inside>,
    pub codes: Vec<String>,
    pub notes: Vec<String>,
    pub words: usize,
    pub letters: usize,
}

/// The most that is taken: a book of ten thousand pages, a table of a hundred thousand cells.
const MOST_TEXT: usize = 24 << 20;
const MOST_CELLS: usize = 100_000;
const MOST_INSIDE: usize = 2000;

impl Taken {
    fn room(&self) -> usize {
        MOST_TEXT.saturating_sub(self.parts.iter().map(|p| p.text.len()).sum())
    }
    fn part(&mut self, name: impl Into<String>, text: String) {
        let room = self.room();
        let mut text = text;
        if text.len() > room {
            let mut i = room;
            while !text.is_char_boundary(i) {
                i -= 1;
            }
            text.truncate(i);
            self.note("The text is longer than NEXUS takes at once: the end is missing.");
        }
        if !text.trim().is_empty() {
            self.parts.push(Part {
                name: name.into(),
                text: text.trim_matches(|c: char| c == '\n' || c == '\r').trim_end().to_string(),
            });
        }
    }
    fn note(&mut self, t: &str) {
        if !self.notes.iter().any(|n| n == t) {
            self.notes.push(t.into());
        }
    }
    fn link(&mut self, url: &str, text: &str, at: &str) {
        let url = url.trim();
        if url.is_empty() || url.starts_with('#') || self.links.len() >= 20_000 || self.links.iter().rev().take(400).any(|l| l.url == url && l.at == at) {
            return;
        }
        self.links.push(Link {
            url: url.into(),
            text: text.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(300).collect(),
            at: at.into(),
        });
    }
    fn head(&mut self, level: u8, t: &str) {
        let t = t.split_whitespace().collect::<Vec<_>>().join(" ");
        if !t.is_empty() && self.outline.len() < 3000 {
            self.outline.push((level.clamp(1, 9), t.chars().take(300).collect()));
        }
    }
    fn table(&mut self, name: impl Into<String>, mut rows: Vec<Vec<String>>, cut: bool) {
        while rows.last().is_some_and(|r| r.iter().all(|c| c.trim().is_empty())) {
            rows.pop();
        }
        if rows.is_empty() {
            return;
        }
        let have: usize = self.tables.iter().flat_map(|t| &t.rows).map(Vec::len).sum();
        let (mut n, mut keep) = (have, 0);
        for r in &rows {
            n += r.len();
            if n > MOST_CELLS {
                break;
            }
            keep += 1;
        }
        let cut = cut || keep < rows.len();
        rows.truncate(keep);
        if cut {
            self.note("A table is longer than NEXUS shows: its first rows are here.");
        }
        if !rows.is_empty() {
            self.tables.push(Table {
                name: name.into(),
                rows,
                cut,
            });
        }
    }
    /// What can be seen of a picture; `None` when it is not one.
    fn see(&mut self, name: &str, b: &[u8], pictures: &mut usize) {
        if self.inside.len() >= MOST_INSIDE {
            return;
        }
        let img = |b: &[u8]| {
            let mut r = image::ImageReader::new(std::io::Cursor::new(b)).with_guessed_format().ok()?;
            let mut l = image::Limits::default();
            l.max_alloc = Some(512 << 20);
            r.limits(l);
            r.decode().ok()
        };
        let size = image::ImageReader::new(std::io::Cursor::new(b)).with_guessed_format().ok().and_then(|r| r.into_dimensions().ok());
        let is = size.is_some() || [".emf", ".wmf", ".svg", ".heic", ".jp2", ".jxr"].iter().any(|e| name.to_ascii_lowercase().ends_with(e));
        let mut preview = None;
        if size.is_some_and(|(w, h)| u64::from(w) * u64::from(h) < 60_000_000) && *pictures < 60 {
            *pictures += 1;
            preview = img(b).and_then(|p| {
                let p = if p.width().max(p.height()) > 320 { p.thumbnail(320, 320) } else { p };
                let mut o = std::io::Cursor::new(vec![]);
                p.to_rgb8().write_to(&mut o, image::ImageFormat::Jpeg).ok()?;
                Some(photo::as_url(o.into_inner()))
            });
        }
        let (width, height) = size.unwrap_or((0, 0));
        self.inside.push(Inside {
            name: name.into(),
            size: b.len() as u64,
            picture: is,
            width,
            height,
            preview,
        });
    }
    fn done(mut self) -> Self {
        let mut seen = HashSet::new();
        for p in &self.parts {
            self.words += p.text.split_whitespace().count();
            self.letters += p.text.chars().filter(|c| !c.is_whitespace()).count();
            patterns::bits(&p.text, &p.name, &mut seen, &mut self.bits);
        }
        for t in &self.tables {
            for r in t.rows.iter().take(5000) {
                patterns::bits(&r.join("  |  "), &t.name, &mut seen, &mut self.bits);
            }
        }
        let bare: Vec<(String, String)> = self.parts.iter().flat_map(|p| patterns::links(&p.text).into_iter().map(|u| (u, p.name.clone()))).collect();
        for (u, at) in bare {
            if !self.links.iter().any(|l| l.url.trim_end_matches('/') == u.trim_end_matches('/')) {
                self.link(&u, "", &at);
            }
        }
        self
    }
}

type Zip = office::Zip;
fn open_zip(path: &Path) -> Result<Zip, Stop> {
    zip::ZipArchive::new(std::io::Cursor::new(std::fs::read(path)?)).map_err(|_| Stop::Failed("This document is damaged: it cannot be opened.".into()))
}
fn attr(e: &BytesStart<'_>, name: &str) -> Option<String> {
    e.attributes().with_checks(false).flatten().find(|a| AsRef::<str>::as_ref(&a.key) == name).and_then(|a| a.normalized_value(quick_xml::XmlVersion::Implicit1_0).ok().map(|v| v.into_owned()))
}
fn links_of(z: &mut Zip, part: &str) -> BTreeMap<String, String> {
    let (dir, file) = part.rsplit_once('/').unwrap_or(("", part));
    let mut out = BTreeMap::new();
    if let Some(x) = office::part(z, &format!("{dir}{}_rels/{file}.rels", if dir.is_empty() { "" } else { "/" })) {
        let (mut id, mut target) = (String::new(), String::new());
        office::walk(&x, |k, v| {
            match k {
                "Relationship@Id" => id = v.into(),
                "Relationship@Target" => target = v.into(),
                _ => return,
            }
            if !id.is_empty() && !target.is_empty() {
                out.insert(std::mem::take(&mut id), std::mem::take(&mut target));
            }
        });
    }
    out
}

/// Word: paragraphs, headings, tables, links. One walk over the text, in its order.
fn word(z: &mut Zip, part: &str, name: &str, t: &mut Taken) {
    let Some(x) = office::part(z, part) else { return };
    let to = links_of(z, part);
    let mut r = Reader::from_str(&x);
    let (mut text, mut para, mut style) = (String::new(), String::new(), 0u8);
    let (mut link, mut link_text): (Option<String>, String) = (None, String::new());
    // Tables can stand inside tables: the text of the inner one belongs to a cell of the outer one.
    let mut tables: Vec<(Vec<Vec<String>>, Vec<String>, String)> = vec![];
    let mut inside_text = false;
    let mut made = 0;
    loop {
        match r.read_event() {
            Ok(Event::Start(e)) => match AsRef::<str>::as_ref(&e.name()) {
                "w:t" => inside_text = true,
                "w:hyperlink" => {
                    link = attr(&e, "r:id").and_then(|i| to.get(&i).cloned());
                    link_text.clear();
                }
                "w:tbl" => tables.push((vec![], vec![], String::new())),
                _ => {}
            },
            Ok(Event::Empty(e)) => match AsRef::<str>::as_ref(&e.name()) {
                "w:pStyle" => {
                    let v = attr(&e, "w:val").unwrap_or_default().to_ascii_lowercase();
                    // Heading1, Titolo1, Überschrift1: the number is the level in every language.
                    if v.starts_with("heading") || v.starts_with("titolo") || v.starts_with("berschrift") || v.starts_with("titre") || v == "title" {
                        style = v.chars().next_back().and_then(|c| c.to_digit(10)).unwrap_or(1) as u8;
                    }
                }
                "w:outlineLvl" => style = attr(&e, "w:val").and_then(|v| v.parse::<u8>().ok()).map_or(0, |v| if v < 9 { v + 1 } else { 0 }),
                "w:tab" => para.push('\t'),
                "w:br" | "w:cr" => para.push('\n'),
                _ => {}
            },
            Ok(Event::Text(s)) if inside_text => {
                let s = s.xml10_content();
                para.push_str(&s);
                if link.is_some() {
                    link_text.push_str(&s);
                }
            }
            Ok(Event::GeneralRef(g)) if inside_text => {
                let s = crate::documents::xml_entity(&g);
                para.push_str(&s);
                if link.is_some() {
                    link_text.push_str(&s);
                }
            }
            Ok(Event::End(e)) => match AsRef::<str>::as_ref(&e.name()) {
                "w:t" => inside_text = false,
                "w:hyperlink" => {
                    if let Some(u) = link.take() {
                        t.link(&u, &link_text, name);
                    }
                }
                "w:p" => {
                    if style > 0 {
                        t.head(style, &para);
                    }
                    style = 0;
                    match tables.last_mut() {
                        Some(c) => {
                            if !c.2.is_empty() && !para.is_empty() {
                                c.2.push('\n');
                            }
                            c.2.push_str(&para);
                        }
                        None => {
                            text.push_str(&para);
                            text.push('\n');
                        }
                    }
                    para.clear();
                }
                "w:tc" => {
                    if let Some(c) = tables.last_mut() {
                        let v = std::mem::take(&mut c.2);
                        c.1.push(v);
                    }
                }
                "w:tr" => {
                    if let Some(c) = tables.last_mut() {
                        let v = std::mem::take(&mut c.1);
                        c.0.push(v);
                    }
                }
                "w:tbl" => {
                    if let Some((rows, ..)) = tables.pop() {
                        let flat: String = rows.iter().map(|r| r.join("\t")).collect::<Vec<_>>().join("\n");
                        made += 1;
                        t.table(format!("Table {made}"), rows, false);
                        match tables.last_mut() {
                            Some(c) => c.2.push_str(&flat),
                            None => {
                                text.push_str(&flat);
                                text.push('\n');
                            }
                        }
                    }
                }
                _ => {}
            },
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
        if text.len() > MOST_TEXT {
            break;
        }
    }
    t.part(name, text);
}

/// Text in slides and drawings: lines of `a:t` inside `a:p`.
fn drawn(xml: &str) -> String {
    let mut r = Reader::from_str(xml);
    let (mut out, mut inside) = (String::new(), false);
    loop {
        match r.read_event() {
            Ok(Event::Start(e)) if AsRef::<str>::as_ref(&e.name()) == "a:t" => inside = true,
            Ok(Event::Text(s)) if inside => out.push_str(&s.xml10_content()),
            Ok(Event::GeneralRef(g)) if inside => out.push_str(&crate::documents::xml_entity(&g)),
            Ok(Event::Empty(e)) if AsRef::<str>::as_ref(&e.name()) == "a:br" => out.push('\n'),
            Ok(Event::End(e)) => match AsRef::<str>::as_ref(&e.name()) {
                "a:t" => inside = false,
                "a:p" if !out.ends_with('\n') && !out.is_empty() => out.push('\n'),
                _ => {}
            },
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
    }
    out
}
fn number(n: &str) -> usize {
    n.chars().filter(char::is_ascii_digit).collect::<String>().parse().unwrap_or(0)
}

fn slides(z: &mut Zip, t: &mut Taken) {
    let mut list: Vec<String> = office::names(z).into_iter().filter(|n| n.starts_with("ppt/slides/slide") && n.ends_with(".xml")).collect();
    list.sort_by_key(|n| number(n));
    for (i, n) in list.iter().enumerate() {
        let name = format!("Slide {}", i + 1);
        let Some(x) = office::part(z, n) else { continue };
        let mut text = drawn(&x);
        if let Some(l) = text.lines().find(|l| !l.trim().is_empty()) {
            t.head(1, l);
        }
        for (_, u) in links_of(z, n).iter().filter(|x| x.1.starts_with("http") || x.1.starts_with("mailto:")) {
            t.link(u, "", &name);
        }
        let notes = links_of(z, n).values().find(|v| v.contains("notesSlide")).map(|v| format!("ppt/notesSlides/{}", v.rsplit('/').next().unwrap_or("")));
        if let Some(x) = notes.and_then(|n| office::part(z, &n)) {
            // The number of the slide stands alone on the last line of the notes.
            let s: String = drawn(&x).lines().filter(|l| l.trim().parse::<u32>().is_err()).collect::<Vec<_>>().join("\n");
            if !s.trim().is_empty() {
                text.push_str("\n[Notes]\n");
                text.push_str(&s);
            }
        }
        t.part(name, text);
    }
}

fn column(cell: &str) -> usize {
    cell.bytes().take_while(u8::is_ascii_alphabetic).fold(0usize, |a, c| (a * 26 + (c.to_ascii_uppercase() - b'A') as usize + 1).min(20_000)).saturating_sub(1)
}
fn sheets(z: &mut Zip, t: &mut Taken) {
    let mut shared: Vec<String> = vec![];
    if let Some(x) = office::part(z, "xl/sharedStrings.xml") {
        let mut r = Reader::from_str(&x);
        let (mut cur, mut inside, mut sound) = (String::new(), false, false);
        loop {
            match r.read_event() {
                Ok(Event::Start(e)) => match AsRef::<str>::as_ref(&e.name()) {
                    "si" => cur.clear(),
                    "t" => inside = true,
                    "rPh" => sound = true,
                    _ => {}
                },
                Ok(Event::Text(s)) if inside && !sound => cur.push_str(&s.xml10_content()),
                Ok(Event::GeneralRef(g)) if inside && !sound => cur.push_str(&crate::documents::xml_entity(&g)),
                Ok(Event::End(e)) => match AsRef::<str>::as_ref(&e.name()) {
                    "t" => inside = false,
                    "rPh" => sound = false,
                    "si" => shared.push(std::mem::take(&mut cur)),
                    _ => {}
                },
                Ok(Event::Empty(e)) if AsRef::<str>::as_ref(&e.name()) == "si" => shared.push(String::new()),
                Ok(Event::Eof) | Err(_) => break,
                _ => {}
            }
        }
    }
    // Styles that stand for a date: a number is a day since 1900 only with one of them.
    let mut dates: Vec<bool> = vec![];
    if let Some(x) = office::part(z, "xl/styles.xml") {
        let mut own: BTreeMap<String, bool> = BTreeMap::new();
        let mut inside = false;
        let mut r = Reader::from_str(&x);
        loop {
            match r.read_event() {
                Ok(Event::Start(e) | Event::Empty(e)) => match AsRef::<str>::as_ref(&e.name()) {
                    "numFmt" => {
                        let id = attr(&e, "numFmtId").unwrap_or_default();
                        let code = attr(&e, "formatCode").unwrap_or_default().to_ascii_lowercase();
                        let bare: String = code.split('"').step_by(2).collect();
                        own.insert(id, bare.contains("yy") || bare.contains("dd") || bare.contains("d/m") || bare.contains("m/d"));
                    }
                    "cellXfs" => inside = true,
                    "xf" if inside => {
                        let n = attr(&e, "numFmtId").unwrap_or_default();
                        dates.push(own.get(&n).copied().unwrap_or_else(|| matches!(n.as_str(), "14" | "15" | "16" | "17" | "22")));
                    }
                    _ => {}
                },
                Ok(Event::End(e)) if AsRef::<str>::as_ref(&e.name()) == "cellXfs" => inside = false,
                Ok(Event::Eof) | Err(_) => break,
                _ => {}
            }
        }
    }
    let to = links_of(z, "xl/workbook.xml");
    let mut list: Vec<(String, String)> = vec![];
    if let Some(x) = office::part(z, "xl/workbook.xml") {
        let mut r = Reader::from_str(&x);
        loop {
            match r.read_event() {
                Ok(Event::Start(e) | Event::Empty(e)) if AsRef::<str>::as_ref(&e.name()) == "sheet" => {
                    if let (Some(n), Some(p)) = (attr(&e, "name"), attr(&e, "r:id").and_then(|i| to.get(&i).cloned())) {
                        list.push((n, if let Some(p) = p.strip_prefix('/') { p.to_string() } else { format!("xl/{p}") }));
                    }
                }
                Ok(Event::Eof) | Err(_) => break,
                _ => {}
            }
        }
    }
    for (name, part) in list {
        let Some(x) = office::part(z, &part) else { continue };
        let mut r = Reader::from_str(&x);
        let mut rows: Vec<Vec<String>> = vec![];
        let (mut kind, mut at, mut style, mut value, mut inside) = (String::new(), 0usize, 0usize, String::new(), false);
        let (mut cells, mut cut) = (0usize, false);
        loop {
            match r.read_event() {
                Ok(Event::Start(e)) => match AsRef::<str>::as_ref(&e.name()) {
                    "row" => {
                        // Empty rows are not written: the number says how many are missing.
                        let n = attr(&e, "r").and_then(|v| v.parse::<usize>().ok()).unwrap_or(rows.len() + 1);
                        while rows.len() + 1 < n && rows.len() < 5000 {
                            rows.push(vec![]);
                        }
                        rows.push(vec![]);
                    }
                    "c" => {
                        kind = attr(&e, "t").unwrap_or_default();
                        style = attr(&e, "s").and_then(|v| v.parse().ok()).unwrap_or(0);
                        at = attr(&e, "r").map_or_else(|| rows.last().map_or(0, Vec::len), |r| column(&r));
                        value.clear();
                    }
                    "v" | "t" => inside = true,
                    _ => {}
                },
                Ok(Event::Text(s)) if inside => value.push_str(&s.xml10_content()),
                Ok(Event::GeneralRef(g)) if inside => value.push_str(&crate::documents::xml_entity(&g)),
                Ok(Event::End(e)) => match AsRef::<str>::as_ref(&e.name()) {
                    "v" | "t" => inside = false,
                    "c" => {
                        let v = match kind.as_str() {
                            "s" => value.trim().parse::<usize>().ok().and_then(|i| shared.get(i).cloned()).unwrap_or_default(),
                            "b" => if value.trim() == "1" { "TRUE" } else { "FALSE" }.into(),
                            "" | "n" if dates.get(style) == Some(&true) => day(&value).unwrap_or_else(|| value.clone()),
                            _ => value.clone(),
                        };
                        if let Some(row) = rows.last_mut()
                            && at < 2000
                        {
                            if row.len() <= at {
                                row.resize(at + 1, String::new());
                            }
                            cells += 1;
                            row[at] = v;
                        }
                        if cells > MOST_CELLS {
                            cut = true;
                            break;
                        }
                    }
                    _ => {}
                },
                Ok(Event::Eof) | Err(_) => break,
                _ => {}
            }
        }
        for (_, u) in links_of(z, &part).iter().filter(|x| x.1.starts_with("http") || x.1.starts_with("mailto:")) {
            t.link(u, "", &name);
        }
        t.table(name, rows, cut);
    }
}
/// Excel counts days since the end of 1899, and believes that 1900 was a leap year.
fn day(v: &str) -> Option<String> {
    let n: f64 = v.trim().parse().ok()?;
    if !(1.0..2_958_466.0).contains(&n) {
        return None;
    }
    let d = chrono::NaiveDate::from_ymd_opt(1899, 12, 30)? + chrono::Duration::days(n as i64);
    let s = ((n.fract()) * 86400.0).round() as u32;
    Some(if s == 0 { d.format("%Y-%m-%d").to_string() } else { d.and_hms_opt(s / 3600 % 24, s / 60 % 60, s % 60)?.format("%Y-%m-%d %H:%M:%S").to_string() })
}

/// OpenDocument: headings, paragraphs, tables, links.
fn open_document(z: &mut Zip, kind: &str, t: &mut Taken) {
    let Some(x) = office::part(z, "content.xml") else { return };
    let mut r = Reader::from_str(&x);
    let (mut text, mut para, mut level) = (String::new(), String::new(), 0u8);
    let mut tables: Vec<(String, Vec<Vec<String>>, Vec<String>, String, usize)> = vec![];
    let mut link: Option<(String, usize)> = None;
    let (mut page, mut made) = (0, 0);
    // Notes in the margin and changes that were recorded are not the text.
    let mut skip = 0usize;
    loop {
        match r.read_event() {
            Ok(Event::Start(e)) => {
                let n = AsRef::<str>::as_ref(&e.name()).to_string();
                if skip > 0 || matches!(n.as_str(), "office:annotation" | "text:tracked-changes") {
                    skip += 1;
                    continue;
                }
                match n.as_str() {
                    "text:h" => level = attr(&e, "text:outline-level").and_then(|v| v.parse().ok()).unwrap_or(1),
                    "text:a" => link = attr(&e, "xlink:href").map(|u| (u, para.len())),
                    "table:table" => tables.push((attr(&e, "table:name").unwrap_or_default(), vec![], vec![], String::new(), 1)),
                    "table:table-cell" | "table:covered-table-cell" => {
                        if let Some(c) = tables.last_mut() {
                            c.4 = attr(&e, "table:number-columns-repeated").and_then(|v| v.parse().ok()).unwrap_or(1);
                        }
                    }
                    "draw:page" => page += 1,
                    _ => {}
                }
            }
            Ok(Event::Empty(e)) if skip == 0 => match AsRef::<str>::as_ref(&e.name()) {
                "text:s" => para.push_str(&" ".repeat(attr(&e, "text:c").and_then(|v| v.parse().ok()).unwrap_or(1).min(200))),
                "text:tab" => para.push('\t'),
                "text:line-break" => para.push('\n'),
                "table:table-cell" | "table:covered-table-cell" => {
                    if let Some(c) = tables.last_mut() {
                        let n: usize = attr(&e, "table:number-columns-repeated").and_then(|v| v.parse().ok()).unwrap_or(1);
                        c.2.resize((c.2.len() + n).min(2000), String::new());
                    }
                }
                _ => {}
            },
            Ok(Event::Text(s)) if skip == 0 => para.push_str(&s.xml10_content()),
            Ok(Event::GeneralRef(g)) if skip == 0 => para.push_str(&crate::documents::xml_entity(&g)),
            Ok(Event::End(e)) => {
                if skip > 0 {
                    skip -= 1;
                    continue;
                }
                match AsRef::<str>::as_ref(&e.name()) {
                    "text:a" => {
                        if let Some((u, from)) = link.take() {
                            let s = para.get(from..).unwrap_or("").to_string();
                            t.link(&u, &s, if page > 0 { "Slide" } else { "Text" });
                        }
                    }
                    "text:h" | "text:p" => {
                        let p = std::mem::take(&mut para);
                        if level > 0 {
                            t.head(level, &p);
                            level = 0;
                        }
                        match tables.last_mut() {
                            Some(c) => {
                                if !c.3.is_empty() {
                                    c.3.push('\n');
                                }
                                c.3.push_str(p.trim());
                            }
                            None => {
                                text.push_str(p.trim_matches('\n'));
                                text.push('\n');
                            }
                        }
                    }
                    "table:table-cell" => {
                        if let Some(c) = tables.last_mut() {
                            let v = std::mem::take(&mut c.3);
                            for _ in 0..c.4.min(if v.is_empty() { 2000 } else { 200 }) {
                                if c.2.len() < 2000 {
                                    c.2.push(v.clone());
                                }
                            }
                        }
                    }
                    "table:table-row" => {
                        if let Some(c) = tables.last_mut() {
                            let mut row = std::mem::take(&mut c.2);
                            while row.last().is_some_and(String::is_empty) {
                                row.pop();
                            }
                            if c.1.len() < 60_000 {
                                c.1.push(row);
                            }
                        }
                    }
                    "table:table" => {
                        if let Some((name, rows, ..)) = tables.pop() {
                            made += 1;
                            let flat: String = rows.iter().map(|r| r.join("\t")).collect::<Vec<_>>().join("\n");
                            if kind != "ods" && tables.is_empty() {
                                text.push_str(&flat);
                                text.push('\n');
                            }
                            t.table(if name.is_empty() { format!("Table {made}") } else { name }, rows, false);
                        }
                    }
                    "draw:page" => {
                        let s = std::mem::take(&mut text);
                        if let Some(l) = s.lines().find(|l| !l.trim().is_empty()) {
                            t.head(1, l);
                        }
                        t.part(format!("Slide {page}"), s);
                    }
                    _ => {}
                }
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
    }
    t.part("Text", text);
}

/// The text of a web page or of a chapter, without what is not meant to be read.
pub fn page_text(root: scraper::ElementRef<'_>) -> String {
    fn go(n: scraper::ElementRef<'_>, out: &mut String) {
        for c in n.children() {
            if let Some(t) = c.value().as_text() {
                let s = t.split_whitespace().collect::<Vec<_>>().join(" ");
                if !s.is_empty() {
                    if t.starts_with(char::is_whitespace) && !out.ends_with([' ', '\n']) && !out.is_empty() {
                        out.push(' ');
                    }
                    out.push_str(&s);
                    if t.ends_with(char::is_whitespace) {
                        out.push(' ');
                    }
                }
            } else if let Some(e) = scraper::ElementRef::wrap(c) {
                let name = e.value().name();
                if matches!(name, "script" | "style" | "noscript" | "template" | "svg" | "head" | "iframe") || e.attr("hidden").is_some() || e.attr("aria-hidden") == Some("true") {
                    continue;
                }
                let block = matches!(name, "p" | "div" | "section" | "article" | "header" | "footer" | "main" | "aside" | "nav" | "ul" | "ol" | "li" | "table" | "tr" | "blockquote" | "pre" | "h1" | "h2" | "h3" | "h4" | "h5" | "h6" | "figure" | "figcaption" | "form" | "dl" | "dt" | "dd" | "hr");
                let end = |out: &mut String| {
                    while out.ends_with(' ') {
                        out.pop();
                    }
                    if !out.ends_with('\n') && !out.is_empty() {
                        out.push('\n');
                    }
                };
                if block {
                    end(out);
                }
                if name == "br" {
                    out.push('\n');
                }
                if name == "li" {
                    out.push_str("- ");
                }
                go(e, out);
                if matches!(name, "td" | "th") {
                    out.push('\t');
                }
                if block {
                    end(out);
                }
            }
        }
    }
    let mut out = String::new();
    go(root, &mut out);
    out
}
fn html(x: &str, name: &str, t: &mut Taken) {
    use scraper::{Html, Selector};
    let d = Html::parse_document(x);
    let sel = |s: &str| Selector::parse(s).expect("a selector that was tested");
    for h in d.select(&sel("h1, h2, h3, h4, h5, h6")) {
        let level = h.value().name().as_bytes()[1] - b'0';
        t.head(level, &h.text().collect::<String>());
    }
    for a in d.select(&sel("a[href]")) {
        t.link(a.attr("href").unwrap_or(""), &a.text().collect::<String>(), name);
    }
    for (i, b) in d.select(&sel("table")).enumerate() {
        // Tables that only put things beside each other have other tables inside.
        if b.select(&sel("table")).next().is_some() {
            continue;
        }
        let rows = b.select(&sel("tr")).map(|r| r.select(&sel("td, th")).map(|c| c.text().collect::<String>().split_whitespace().collect::<Vec<_>>().join(" ")).collect()).collect();
        t.table(format!("Table {}", i + 1), rows, false);
    }
    t.part(name, page_text(d.root_element()));
}
/// `Capitolo%201.xhtml` is `Capitolo 1.xhtml`.
pub fn unescape(s: &str) -> String {
    let b = s.as_bytes();
    let (mut out, mut i) = (vec![], 0);
    while i < b.len() {
        match (b[i], b.get(i + 1..i + 3).and_then(|h| std::str::from_utf8(h).ok()).and_then(|h| u8::from_str_radix(h, 16).ok())) {
            (b'%', Some(v)) => {
                out.push(v);
                i += 3;
            }
            (c, _) => {
                out.push(c);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}
fn book(z: &mut Zip, t: &mut Taken) {
    let mut opf = String::new();
    if let Some(x) = office::part(z, "META-INF/container.xml") {
        office::walk(&x, |k, v| {
            if k.ends_with("rootfile@full-path") {
                opf = v.into();
            }
        });
    }
    let Some(x) = office::part(z, &opf) else { return };
    let dir = opf.rsplit_once('/').map(|x| format!("{}/", x.0)).unwrap_or_default();
    let (mut items, mut order): (BTreeMap<String, String>, Vec<String>) = (BTreeMap::new(), vec![]);
    let mut r = Reader::from_str(&x);
    loop {
        match r.read_event() {
            Ok(Event::Start(e) | Event::Empty(e)) => match AsRef::<str>::as_ref(&e.name()).rsplit(':').next().unwrap_or("") {
                "item" => {
                    if let (Some(i), Some(h)) = (attr(&e, "id"), attr(&e, "href")) {
                        items.insert(i, h);
                    }
                }
                "itemref" => order.extend(attr(&e, "idref")),
                _ => {}
            },
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
    }
    for (i, id) in order.iter().enumerate() {
        let Some(h) = items.get(id) else { continue };
        let name = format!("{dir}{}", unescape(h));
        if let Some(x) = office::part(z, &name) {
            html(&x, &format!("Chapter {}", i + 1), t);
        }
    }
}

/// Rich text: everything that is not an order.
fn rtf(b: &[u8]) -> String {
    let s = encoding_rs::mem::decode_latin1(b).into_owned();
    let c: Vec<char> = s.chars().collect();
    let (mut out, mut i, mut stack, mut quiet) = (String::new(), 0, vec![], false);
    let mut bytes: Vec<u8> = vec![];
    let mut skip_after = 1usize;
    macro_rules! flush {
        () => {
            if !bytes.is_empty() {
                out.push_str(&encoding_rs::WINDOWS_1252.decode(&bytes).0);
                bytes.clear();
            }
        };
    }
    while i < c.len() {
        match c[i] {
            '{' => {
                stack.push((quiet, skip_after));
                i += 1;
                // Lists of fonts and colours, pictures, and everything a program may pass over.
                let rest: String = c[i..(i + 14).min(c.len())].iter().collect();
                if ["\\*", "\\fonttbl", "\\colortbl", "\\stylesheet", "\\info", "\\pict", "\\header", "\\footer", "\\object"].iter().any(|k| rest.starts_with(k)) {
                    quiet = true;
                }
            }
            '}' => {
                flush!();
                if let Some((q, s)) = stack.pop() {
                    quiet = q;
                    skip_after = s;
                }
                i += 1;
            }
            '\\' => {
                i += 1;
                match c.get(i) {
                    Some('\'') => {
                        let h: String = c[(i + 1).min(c.len())..(i + 3).min(c.len())].iter().collect();
                        if let Ok(v) = u8::from_str_radix(&h, 16)
                            && !quiet
                        {
                            bytes.push(v);
                        }
                        i += 3;
                    }
                    Some(x) if x.is_ascii_alphabetic() => {
                        let from = i;
                        while i < c.len() && c[i].is_ascii_alphabetic() {
                            i += 1;
                        }
                        let word: String = c[from..i].iter().collect();
                        let n0 = i;
                        if c.get(i) == Some(&'-') {
                            i += 1;
                        }
                        while i < c.len() && c[i].is_ascii_digit() {
                            i += 1;
                        }
                        let n: Option<i32> = c[n0..i].iter().collect::<String>().parse().ok();
                        if c.get(i) == Some(&' ') {
                            i += 1;
                        }
                        if quiet {
                            continue;
                        }
                        flush!();
                        match word.as_str() {
                            "par" | "line" | "row" | "sect" | "page" => out.push('\n'),
                            "tab" | "cell" => out.push('\t'),
                            "emdash" => out.push('—'),
                            "endash" => out.push('–'),
                            "lquote" => out.push('‘'),
                            "rquote" => out.push('’'),
                            "ldblquote" => out.push('“'),
                            "rdblquote" => out.push('”'),
                            "bullet" => out.push('•'),
                            "uc" => skip_after = n.unwrap_or(1).max(0) as usize,
                            "u" => {
                                let v = n.unwrap_or(0);
                                out.push(char::from_u32(if v < 0 { (v + 65536) as u32 } else { v as u32 }).unwrap_or('\u{FFFD}'));
                                // The letter for programs that do not know this one.
                                for _ in 0..skip_after {
                                    if c.get(i) == Some(&'\\') && c.get(i + 1) == Some(&'\'') {
                                        i += 4;
                                    } else if c.get(i).is_some_and(|x| !matches!(x, '{' | '}' | '\\')) {
                                        i += 1;
                                    }
                                }
                            }
                            _ => {}
                        }
                    }
                    Some(x) => {
                        if !quiet {
                            flush!();
                            match x {
                                '~' => out.push(' '),
                                '\\' | '{' | '}' => out.push(*x),
                                '\n' | '\r' => out.push('\n'),
                                _ => {}
                            }
                        }
                        i += 1;
                    }
                    None => break,
                }
            }
            '\r' | '\n' => i += 1,
            x => {
                if !quiet {
                    flush!();
                    out.push(x);
                }
                i += 1;
            }
        }
    }
    flush!();
    out
}

fn plain(s: &str, kind: &Kind, t: &mut Taken) {
    if kind.id == "md" {
        let mut code = false;
        for l in s.lines() {
            if l.trim_start().starts_with("```") {
                code = !code;
            }
            let n = l.chars().take_while(|c| *c == '#').count();
            if !code && (1..=6).contains(&n) && l[n..].starts_with(' ') {
                t.head(n as u8, l[n..].trim().trim_end_matches('#'));
            }
        }
        let mut rest = s;
        while let Some(i) = rest.find("](") {
            let text = rest[..i].rsplit('[').next().unwrap_or("").to_string();
            rest = &rest[i + 2..];
            let Some(e) = rest.find(')') else { break };
            t.link(rest[..e].split_whitespace().next().unwrap_or(""), &text, "Text");
            rest = &rest[e..];
        }
        // Tables drawn with bars.
        let mut rows: Vec<Vec<String>> = vec![];
        let mut made = 0;
        for l in s.lines().chain(std::iter::once("")) {
            let l = l.trim();
            if l.starts_with('|') && l.matches('|').count() > 1 {
                if !l.chars().all(|c| matches!(c, '|' | '-' | ':' | ' ')) {
                    rows.push(l.trim_matches('|').split('|').map(|c| c.trim().to_string()).collect());
                }
            } else if !rows.is_empty() {
                made += 1;
                t.table(format!("Table {made}"), std::mem::take(&mut rows), false);
            }
        }
    }
    t.part("Text", s.to_string());
}

/// A picture of a PDF that is not a JPEG, written as a PNG. Only the plain ones: eight bits, grey or three colours.
fn pixels(d: &lopdf::Document, s: &lopdf::Stream) -> Option<Vec<u8>> {
    let n = |k: &[u8]| s.dict.get(k).ok().and_then(|o| o.as_i64().ok()).and_then(|v| u32::try_from(v).ok());
    let (w, h) = (n(b"Width")?, n(b"Height")?);
    if n(b"BitsPerComponent")? != 8 || u64::from(w) * u64::from(h) > 80_000_000 {
        return None;
    }
    let space = match s.dict.get(b"ColorSpace").ok()? {
        Object::Reference(id) => d.get_object(*id).ok()?.clone(),
        o => o.clone(),
    };
    let parts = match &space {
        Object::Name(n) if n == b"DeviceRGB" || n == b"CalRGB" => 3,
        Object::Name(n) if n == b"DeviceGray" || n == b"CalGray" => 1,
        Object::Array(a) if a.first()?.as_name().ok()? == b"ICCBased" => d.get_object(a.get(1)?.as_reference().ok()?).ok()?.as_stream().ok()?.dict.get(b"N").ok()?.as_i64().ok()?,
        _ => return None,
    };
    let b = s.decompressed_content_with_limit(400 << 20).ok()?;
    let mut out = std::io::Cursor::new(vec![]);
    let len = w as usize * h as usize;
    match parts {
        3 => image::RgbImage::from_raw(w, h, b.get(..len * 3)?.to_vec())?.write_to(&mut out, image::ImageFormat::Png).ok()?,
        1 => image::GrayImage::from_raw(w, h, b.get(..len)?.to_vec())?.write_to(&mut out, image::ImageFormat::Png).ok()?,
        _ => return None,
    }
    Some(out.into_inner())
}
/// Every picture and every file inside, handed to `each` one after the other.
pub fn inside(path: &Path, kind: &Kind, each: &mut dyn FnMut(&str, Vec<u8>) -> bool) -> Result<(), Stop> {
    match kind.family {
        Family::Pdf => {
            let d = pdf::open(&std::fs::read(path)?).map_err(|_| Stop::Failed("This PDF cannot be opened.".into()))?;
            let (mut n, mut seen) = (0, HashSet::new());
            for (page, id) in d.get_pages() {
                for (rid, _) in d.get_page_images(id).unwrap_or_default().iter().map(|i| (i.id, ())) {
                    if !seen.insert(rid) {
                        continue;
                    }
                    let Some(s) = d.get_object(rid).ok().and_then(|o| o.as_stream().ok()) else { continue };
                    let (b, ext) = match pdf::jpeg_of(s) {
                        Some(b) => (b, "jpg"),
                        None => match pixels(&d, s) {
                            Some(b) => (b, "png"),
                            None => continue,
                        },
                    };
                    n += 1;
                    if !each(&format!("Page {page} picture {n}.{ext}"), b) {
                        return Err(Stop::Cancelled);
                    }
                }
            }
            for (name, b) in pdf::attached(&d) {
                if !each(&name, b) {
                    return Err(Stop::Cancelled);
                }
            }
        }
        Family::Office if !matches!(kind.id, "ole" | "rtf") => {
            let mut z = open_zip(path)?;
            for n in office::names(&z) {
                let low = n.to_ascii_lowercase();
                let take = n.contains("/media/") || n.starts_with("Pictures/") || n.contains("/embeddings/") || (kind.id == "epub" && [".jpg", ".jpeg", ".png", ".gif", ".webp", ".svg"].iter().any(|e| low.ends_with(e)));
                if !take || n.ends_with('/') {
                    continue;
                }
                let mut b = vec![];
                if z.by_name(&n).ok().and_then(|f| f.take(512 << 20).read_to_end(&mut b).ok()).is_some() && !each(n.rsplit('/').next().unwrap_or(&n), b) {
                    return Err(Stop::Cancelled);
                }
            }
        }
        _ => {}
    }
    Ok(())
}

fn from_pdf(path: &Path, t: &mut Taken, tick: &mut dyn FnMut(u64) -> bool) -> Result<(), Stop> {
    let b = std::fs::read(path)?;
    let d = pdf::open(&b).map_err(|e| Stop::Failed(if e == "locked" { "This PDF is protected with a password.".into() } else { "This PDF is damaged: it cannot be opened.".into() }))?;
    let pages = d.get_pages();
    for n in pages.keys() {
        if !tick(0) {
            return Err(Stop::Cancelled);
        }
        t.part(format!("Page {n}"), d.extract_text(&[*n]).unwrap_or_default());
    }
    if let Ok(toc) = d.get_toc() {
        toc.toc.iter().for_each(|x| t.head(x.level.min(9) as u8, &x.title));
    }
    for (n, id) in &pages {
        for a in d.get_page_annotations(*id).unwrap_or_default() {
            if let Some(u) = pdf::dict(&d, a.get(b"A").ok()).and_then(|x| x.get(b"URI").ok()).map(pdf::text) {
                t.link(&u, "", &format!("Page {n}"));
            }
        }
    }
    let letters: usize = t.parts.iter().map(|p| p.text.chars().filter(|c| c.is_alphanumeric()).count()).sum();
    if letters < pages.len() * 12 {
        t.note("scan");
    }
    Ok(())
}

/// The subtitles of a film, as text.
fn subtitles(path: &Path, t: &mut Taken) {
    let (Some(bin), Some(v)) = (crate::converter::ConverterManager::find_binary("ffmpeg"), media::ask(path)) else { return };
    let none = vec![];
    for (i, s) in v["streams"].as_array().unwrap_or(&none).iter().enumerate() {
        if s["codec_type"] != "subtitle" || matches!(s["codec_name"].as_str(), Some("hdmv_pgs_subtitle" | "dvd_subtitle" | "dvb_subtitle")) {
            continue;
        }
        let Ok(o) = crate::std_cmd_no_window(&bin).args(["-nostdin", "-v", "error", "-i"]).arg(path).args(["-map", &format!("0:{i}"), "-f", "srt", "-"]).stdin(Stdio::null()).output() else { continue };
        let lang = s["tags"]["language"].as_str().unwrap_or("");
        t.part(format!("Subtitles {lang}").trim(), String::from_utf8_lossy(&o.stdout).into_owned());
    }
    for (i, c) in v["chapters"].as_array().unwrap_or(&none).iter().enumerate() {
        t.head(1, c["tags"]["title"].as_str().map_or(format!("Chapter {}", i + 1), str::to_string).as_str());
    }
}

pub fn take(path: &Path, kind: &Kind, tick: &mut dyn FnMut(u64) -> bool) -> Result<Taken, Stop> {
    let mut t = Taken::default();
    let size = std::fs::metadata(path)?.len();
    if size > super::super::look::MOST_IN_MEMORY && !matches!(kind.family, Family::Video | Family::Audio | Family::Archive) {
        return Err(Stop::Failed("This file is too large to be read whole.".into()));
    }
    match (kind.family, kind.id) {
        (Family::Pdf, _) => from_pdf(path, &mut t, tick)?,
        (Family::Office, "docx") => {
            let mut z = open_zip(path)?;
            word(&mut z, "word/document.xml", "Text", &mut t);
            for (p, n) in [("word/footnotes.xml", "Footnotes"), ("word/endnotes.xml", "Endnotes"), ("word/comments.xml", "Comments")] {
                word(&mut z, p, n, &mut t);
            }
            for n in office::names(&z).iter().filter(|n| n.starts_with("word/header") || n.starts_with("word/footer")) {
                word(&mut z, n, if n.contains("header") { "Top of the pages" } else { "Bottom of the pages" }, &mut t);
            }
        }
        (Family::Office, "pptx") => slides(&mut open_zip(path)?, &mut t),
        (Family::Office, "xlsx") => sheets(&mut open_zip(path)?, &mut t),
        (Family::Office, "odt" | "ods" | "odp") => open_document(&mut open_zip(path)?, kind.id, &mut t),
        (Family::Office, "epub") => book(&mut open_zip(path)?, &mut t),
        (Family::Office, "rtf") => t.part("Text", rtf(&std::fs::read(path)?)),
        (Family::Office, _) => t.note("The older Office files are not read here. Save it as DOCX, XLSX or PPTX first."),
        (Family::Text | Family::Code, id) => {
            let s = crate::documents::decode(&std::fs::read(path)?);
            match id {
                "html" => html(&s, "Page", &mut t),
                "csv" => {
                    let rows = crate::documents::rows_of(&s, crate::documents::separator(&s)).unwrap_or_default();
                    t.table("Table", rows, false);
                }
                _ => plain(&s, kind, &mut t),
            }
        }
        (Family::Image, _) => {
            let mut r = image::ImageReader::open(path)?.with_guessed_format()?;
            let mut l = image::Limits::default();
            l.max_alloc = Some(1 << 30);
            r.limits(l);
            // The HEIC of an iPhone is nothing for this reader: the one of the other tools knows it.
            if let Some(p) = if kind.id == "heic" { crate::pictures::open(path).ok().map(|p| p.image) } else { r.decode().ok() } {
                // Codes are read as a telephone does: smaller is faster, and enough.
                let p = if p.width().max(p.height()) > 2200 { p.thumbnail(2200, 2200) } else { p };
                t.codes = crate::qr::read_like_a_phone(&p.to_luma8());
                t.codes.iter().filter(|c| c.starts_with("http")).cloned().collect::<Vec<_>>().iter().for_each(|c| t.link(c, "", "QR code"));
            }
            t.note("picture");
        }
        (Family::Video | Family::Audio, _) => subtitles(path, &mut t),
        (Family::Archive, "zip" | "jar" | "apk") => {
            if let Ok(mut z) = File::open(path).map_err(zip::result::ZipError::from).and_then(zip::ZipArchive::new) {
                for i in 0..z.len().min(MOST_INSIDE) {
                    if let Ok(e) = z.by_index_raw(i)
                        && !e.is_dir()
                    {
                        t.inside.push(Inside {
                            name: e.name().map(|n| n.into_owned()).unwrap_or_default(),
                            size: e.size(),
                            picture: false,
                            width: 0,
                            height: 0,
                            preview: None,
                        });
                    }
                }
            }
        }
        _ => t.note("NEXUS cannot take words or tables out of this kind of file."),
    }
    if !tick(size / 2) {
        return Err(Stop::Cancelled);
    }
    let mut pictures = 0;
    inside(path, kind, &mut |n, b| {
        t.see(n, &b, &mut pictures);
        tick(0)
    })?;
    if !tick(size / 2) {
        return Err(Stop::Cancelled);
    }
    Ok(t.done())
}

/* ---------------------------------------------------------------- what can be kept */

fn cell(c: &str) -> String {
    // A cell that begins like a formula would be run by Excel: it stays text.
    let c = if c.starts_with(['=', '@']) || (c.starts_with(['+', '-']) && c[1..].parse::<f64>().is_err() && !c[1..].starts_with(|x: char| x.is_ascii_digit())) { format!("'{c}") } else { c.to_string() };
    if c.contains(['"', ',', '\n', '\r', ';']) { format!("\"{}\"", c.replace('"', "\"\"")) } else { c }
}
pub fn csv(rows: &[Vec<String>]) -> String {
    rows.iter().map(|r| r.iter().map(|c| cell(c)).collect::<Vec<_>>().join(",")).collect::<Vec<_>>().join("\r\n") + "\r\n"
}
pub fn markdown(name: &str, t: &Taken) -> String {
    let mut o = format!("# {name}\n");
    for p in &t.parts {
        o.push_str(&format!("\n## {}\n\n{}\n", p.name, p.text));
    }
    for b in &t.tables {
        o.push_str(&format!("\n## {}\n\n", b.name));
        let wide = b.rows.iter().map(Vec::len).max().unwrap_or(0);
        for (i, r) in b.rows.iter().enumerate() {
            let line: Vec<String> = (0..wide).map(|k| r.get(k).map_or(String::new(), |c| c.replace('|', "\\|").replace('\n', " "))).collect();
            o.push_str(&format!("| {} |\n", line.join(" | ")));
            if i == 0 {
                o.push_str(&format!("|{}\n", " --- |".repeat(wide)));
            }
        }
    }
    if !t.links.is_empty() {
        o.push_str("\n## Links\n\n");
        t.links.iter().for_each(|l| o.push_str(&format!("- {} {}\n", l.url, if l.text.is_empty() { String::new() } else { format!("({})", l.text) })));
    }
    if !t.bits.is_empty() {
        o.push_str("\n## Found in the text\n\n");
        t.bits.iter().for_each(|b| o.push_str(&format!("- {}: {} ({})\n", b.what, b.value, b.at)));
    }
    o
}
/// Saves what was chosen in a folder of its own. The answer is where.
pub fn save(path: &Path, kind: &Kind, name: &str, t: &Taken, what: &str, dir: &Path) -> Result<PathBuf, Stop> {
    let stem = crate::names::safe(name.rsplit(['/', '\\']).next().unwrap_or(name).rsplit_once('.').map_or(name, |x| x.0), 120).unwrap_or_else(|| "Extracted".into());
    let write = |n: String, b: &[u8]| -> Result<PathBuf, Stop> {
        crate::disk::room_for(dir, b.len() as u64).map_err(|e| Stop::Failed(e.said()))?;
        let p = crate::names::free(dir, &n);
        std::fs::write(&p, b)?;
        Ok(p)
    };
    match what {
        "json" => write(format!("{stem}.json"), &serde_json::to_vec_pretty(t).map_err(|e| Stop::Failed(e.to_string()))?),
        "md" => write(format!("{stem}.md"), markdown(name, t).as_bytes()),
        "txt" => write(format!("{stem}.txt"), t.parts.iter().map(|p| p.text.as_str()).chain(t.tables.iter().map(|_| "")).collect::<Vec<_>>().join("\n\n").trim().as_bytes()),
        "csv" if t.tables.len() == 1 => write(format!("{stem}.csv"), &[&[0xEF, 0xBB, 0xBF], csv(&t.tables[0].rows).as_bytes()].concat()),
        "csv" => {
            let to = crate::names::free(dir, &format!("{stem} tables"));
            std::fs::create_dir_all(&to)?;
            for b in &t.tables {
                let n = crate::names::safe(&b.name, 100).unwrap_or_else(|| "Table".into());
                std::fs::write(crate::names::free(&to, &format!("{n}.csv")), [&[0xEF, 0xBB, 0xBF], csv(&b.rows).as_bytes()].concat())?;
            }
            Ok(to)
        }
        "inside" => {
            let to = crate::names::free(dir, &format!("{stem} files"));
            std::fs::create_dir_all(&to)?;
            let mut wrong = None;
            inside(path, kind, &mut |n, b| {
                // The name comes from the file: it can say anything, but it stays in this folder.
                let n = crate::names::safe(n.rsplit(['/', '\\']).next().unwrap_or("file"), 140).unwrap_or_else(|| "file".into());
                let done = crate::disk::room_for(&to, b.len() as u64).map_err(|e| e.said()).and_then(|()| std::fs::write(crate::names::free(&to, &n), &b).map_err(|e| e.to_string()));
                wrong = done.err();
                wrong.is_none()
            })
            .map_err(|e| wrong.take().map_or(e, Stop::Failed))?;
            Ok(to)
        }
        _ => Err(Stop::Failed(format!("Unknown kind of export: {what} ({})", bytes_text(0)))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// `NEXUS_LOOK=/folder NEXUS_LOOK_OUT=/out.json cargo test take_folder -- --ignored`: everything taken out of a folder of real files.
    #[test]
    #[ignore]
    fn take_folder() {
        let (Ok(dir), Ok(out)) = (std::env::var("NEXUS_LOOK"), std::env::var("NEXUS_LOOK_OUT")) else { return };
        let mut all = vec![];
        crate::archives::list(Path::new(&dir), Path::new(&dir), &mut all).unwrap();
        let list: Vec<_> = all
            .into_iter()
            .filter(|x| !x.2)
            .map(|(full, rel, _)| {
                let name = rel.to_string_lossy().into_owned();
                let t = std::time::Instant::now();
                let r = std::panic::catch_unwind(|| take(&full, &super::super::super::kind::of(&full, &name).unwrap(), &mut |_| true));
                match r {
                    Ok(Ok(x)) => serde_json::json!({"file": name, "ms": t.elapsed().as_millis() as u64, "taken": x}),
                    Ok(Err(e)) => serde_json::json!({"file": name, "error": format!("{e:?}")}),
                    Err(_) => serde_json::json!({"file": name, "error": "PANIC"}),
                }
            })
            .collect();
        std::fs::write(out, serde_json::to_vec(&list).unwrap()).unwrap();
    }

    #[test]
    fn letters_and_days_of_a_sheet() {
        assert_eq!((column("A1"), column("Z9"), column("AA10"), column("BC3")), (0, 25, 26, 54));
        assert_eq!(day("45444").as_deref(), Some("2024-06-01"));
        assert_eq!(day("45444.5").as_deref(), Some("2024-06-01 12:00:00"));
        assert_eq!(csv(&[vec!["a,b".into(), "=1+1".into(), "-5".into(), "x\"y".into()]]), "\"a,b\",'=1+1,-5,\"x\"\"y\"\r\n");
    }

    #[test]
    fn rich_text_without_its_orders() {
        let r = rtf(br"{\rtf1\ansi{\fonttbl{\f0 Arial;}}{\info{\author Ada}}\f0 Citt\'e0 di \b Ravenna\b0\par \u8364? 12\tab fine\'2e {\*\hidden no}}");
        assert_eq!(r, "Città di Ravenna\n€ 12\tfine. ");
    }
}
