//! Text, web pages, drawings and code: how it is written, who says to have written it, and what cannot be seen in it.

use super::found::{Found, Group, Sort, When, key_date};
use super::{office, xmp};

/// Letters that take no room. Some are needed (between the letters of an emoji, in Persian); a row of them in plain
/// words is a mark, or a way to make two texts that look the same differ.
pub fn unseen(c: char) -> Option<&'static str> {
    Some(match c {
        '\u{200B}' => "Zero-width space",
        '\u{200C}' => "Zero-width non-joiner",
        '\u{200D}' => "Zero-width joiner",
        '\u{2060}' => "Word joiner",
        '\u{FEFF}' => "Zero-width no-break space",
        '\u{00AD}' => "Soft hyphen",
        '\u{200E}' | '\u{200F}' | '\u{061C}' => "Mark of direction",
        '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}' => "Change of direction",
        '\u{2061}'..='\u{2064}' => "Invisible sign of mathematics",
        '\u{180E}' => "Mongolian vowel separator",
        '\u{E0000}'..='\u{E007F}' => "Invisible letter (tag)",
        '\u{FE00}'..='\u{FE0E}' | '\u{E0100}'..='\u{E01EF}' => "Variation selector",
        _ => return None,
    })
}
/// Spaces that are not the usual one, and look like it.
pub fn odd_space(c: char) -> bool {
    matches!(c, '\u{00A0}' | '\u{2000}'..='\u{200A}' | '\u{202F}' | '\u{205F}' | '\u{3000}')
}
/// Is this one needed where it is? Joiners between two that are not plain Latin letters are.
pub fn needed(before: Option<char>, c: char, after: Option<char>) -> bool {
    let plain = |x: Option<char>| x.is_none_or(|x| (x as u32) < 0x250);
    match c {
        '\u{200D}' | '\u{200C}' | '\u{FE00}'..='\u{FE0E}' | '\u{E0100}'..='\u{E01EF}' => !plain(before) || (c == '\u{200D}' && !plain(after)),
        // England, Scotland and Wales have flags written with them, after a black flag.
        '\u{E0000}'..='\u{E007F}' => before.is_some_and(|b| b == '\u{1F3F4}' || matches!(b, '\u{E0000}'..='\u{E007F}')),
        '\u{200E}' | '\u{200F}' | '\u{061C}' | '\u{2066}'..='\u{2069}' | '\u{202A}'..='\u{202E}' => !plain(before) || !plain(after),
        _ => false,
    }
}
/// Every hidden letter that has no business there: (what it is, how many).
pub fn hidden(t: &str) -> Vec<(&'static str, usize)> {
    let mut out: Vec<(&'static str, usize)> = vec![];
    let (mut before, mut it) = (None, t.char_indices().peekable());
    while let Some((i, c)) = it.next() {
        if let Some(name) = unseen(c)
            // The first of a file says how it is written.
            && !(i == 0 && c == '\u{FEFF}')
            && !needed(before, c, it.peek().map(|x| x.1))
        {
            match out.iter_mut().find(|x| x.0 == name) {
                Some(x) => x.1 += 1,
                None => out.push((name, 1)),
            }
        }
        before = Some(c);
    }
    out
}

fn encoding(b: &[u8]) -> &'static str {
    match b {
        [0xEF, 0xBB, 0xBF, ..] => "UTF-8, with a mark at the beginning",
        [0xFF, 0xFE, ..] => "UTF-16, little end first",
        [0xFE, 0xFF, ..] => "UTF-16, big end first",
        b if b.is_ascii() => "ASCII (plain letters only)",
        b if std::str::from_utf8(b).is_ok() => "UTF-8",
        _ => "An older one, of Windows (1252)",
    }
}

/// `author: Ada`, `Created by Ada`, `@author Ada`, `Copyright (c) 2024 Ada`, in the first lines.
fn heads(t: &str, found: &mut Found) {
    let front = t.trim_start_matches('\u{feff}').starts_with("---");
    let mut inside = false;
    for (i, line) in t.trim_start_matches('\u{feff}').lines().take(80).enumerate() {
        let l = line.trim();
        if front && l == "---" {
            if inside {
                inside = false;
                continue;
            }
            inside = i == 0;
            continue;
        }
        let bare = l.trim_start_matches(|c: char| matches!(c, '/' | '*' | '#' | ';' | '-' | '%' | '!' | '"' | '\'' | '<') || c.is_whitespace()).trim_end_matches(['*', '/', '-', '>']).trim();
        // Outside a heading only what is in a remark counts: a story can speak of its author.
        if !inside && (bare.len() == l.len() || l.starts_with("- ")) {
            continue;
        }
        let low = bare.to_ascii_lowercase();
        let after = |p: &str| low.starts_with(p).then(|| bare[p.len()..].trim_start_matches([':', '=', ' ']).trim().trim_matches(['"', '\'']).to_string()).filter(|v| !v.is_empty() && v.len() < 200);
        for (p, label, sort) in [
            ("@author", "Author", Sort::Author),
            ("author:", "Author", Sort::Author),
            ("authors:", "Author", Sort::Author),
            ("created by", "Author", Sort::Author),
            ("written by", "Author", Sort::Author),
            ("copyright", "Copyright", Sort::Author),
            ("maintainer:", "Maintainer", Sort::Author),
            ("title:", "Title", Sort::Document),
            ("date:", "Date", Sort::Time),
            ("created:", "Date", Sort::Time),
            ("created on", "Date", Sort::Time),
            ("last modified:", "Changed", Sort::Time),
            ("updated:", "Changed", Sort::Time),
            ("generator:", "Made with", Sort::Software),
        ] {
            let Some(v) = after(p) else { continue };
            let name = format!("line {}", i + 1);
            let group = if sort == Sort::Author { Group::Privacy } else { Group::Text };
            found.add(format!("text.{}", label.to_ascii_lowercase()), group, label, &name, &v, Some(sort));
            match sort {
                Sort::Author => found.author(label, &v, &name),
                Sort::Time => key_date(if label == "Date" { When::Created } else { When::Modified }, &v, &name).into_iter().for_each(|d| found.date(d)),
                Sort::Software => found.author("Made with", &v, &name),
                _ => {}
            }
            break;
        }
    }
}

/// What a line at the top of a web page is.
fn meta_known(low: &str) -> (&'static str, Group, Option<Sort>) {
    match low.replace("dcterms.", "dc.").replace("dc:", "dc.").trim_start_matches("ncc:") {
        "author" | "article:author" | "dc.creator" | "twitter:creator" => ("Author", Group::Privacy, Some(Sort::Author)),
        "generator" => ("Made with", Group::Technical, Some(Sort::Software)),
        "description" | "og:description" | "twitter:description" => ("Description", Group::Text, Some(Sort::Document)),
        "keywords" => ("Keywords", Group::Text, Some(Sort::Document)),
        "date" | "article:published_time" | "dc.date" => ("Date", Group::Text, Some(Sort::Time)),
        "article:modified_time" | "last-modified" => ("Changed", Group::Text, Some(Sort::Time)),
        "geo.position" | "icbm" | "geo.placename" | "geo.region" => ("Place", Group::Privacy, Some(Sort::Location)),
        "copyright" | "rights" => ("Copyright", Group::Privacy, Some(Sort::Author)),
        _ => ("Other field", Group::Technical, None),
    }
}
pub fn meta_sort(name: &str) -> Option<Sort> {
    meta_known(name).2
}

fn page(t: &str, found: &mut Found) {
    use scraper::{Html, Selector};
    let d = Html::parse_document(t);
    let sel = |s: &str| Selector::parse(s).ok();
    if let Some(x) = sel("title").and_then(|s| d.select(&s).next()) {
        found.add("html.title", Group::Text, "Title", "HTML title", x.text().collect::<String>(), Some(Sort::Document));
    }
    for m in sel("meta[name], meta[property]").iter().flat_map(|s| d.select(s)).take(120) {
        let name = m.attr("name").or_else(|| m.attr("property")).unwrap_or("").to_string();
        let v = m.attr("content").unwrap_or("");
        let low = name.to_ascii_lowercase();
        let (label, group, sort) = meta_known(&low);
        let from = format!("HTML meta {name}");
        found.add(format!("html.{low}"), group, label, &from, v, sort);
        match label {
            "Author" | "Copyright" | "Made with" => found.author(label, v, &from),
            "Date" => key_date(When::Created, v, &from).into_iter().for_each(|x| found.date(x)),
            "Changed" => key_date(When::Modified, v, &from).into_iter().for_each(|x| found.date(x)),
            "Place" => found.place_words("Place", v, &from),
            _ => {}
        }
    }
}

/// Word keeps its page of properties also in a web page it saved.
fn saved_by_word(t: &str, found: &mut Found) {
    let Some(b) = t.split_once("<o:DocumentProperties>").and_then(|x| x.1.split_once("</o:DocumentProperties>")).map(|x| x.0) else { return };
    office::walk(&format!("<x>{b}</x>"), |k, v| {
        let tag = match k {
            "o:Author" => "dc:creator",
            "o:LastAuthor" => "cp:lastModifiedBy",
            "o:Created" => "dcterms:created",
            "o:LastSaved" => "dcterms:modified",
            "o:LastPrinted" => "cp:lastPrinted",
            "o:Title" => "dc:title",
            "o:Subject" => "dc:subject",
            "o:Keywords" => "cp:keywords",
            "o:Description" => "dc:description",
            "o:Company" => "Company",
            "o:Manager" => "Manager",
            "o:Template" => "Template",
            "o:TotalTime" => "TotalTime",
            "o:Revision" => "cp:revision",
            _ => return,
        };
        office::put(tag, v, "HTML of Word", found);
    });
}

fn drawing(t: &str, found: &mut Found) {
    let mut seen_nodes = 0usize;
    office::walk(t, |k, v| {
        seen_nodes += 1;
        let (label, group, sort) = match k {
            "svg@width" => ("Width", Group::Image, None),
            "svg@height" => ("Height", Group::Image, None),
            "svg@viewBox" => ("View", Group::Image, None),
            "title" | "svg:title" => ("Title", Group::Image, Some(Sort::Document)),
            "desc" | "svg:desc" => ("Description", Group::Image, Some(Sort::Comment)),
            "svg@sodipodi:docname" => ("Name of the original file", Group::Privacy, Some(Sort::Identifier)),
            "svg@inkscape:version" => ("Made with", Group::Technical, Some(Sort::Software)),
            k if k.ends_with("@inkscape:export-filename") || k.ends_with("@sodipodi:absref") => ("Folder of the computer", Group::Privacy, Some(Sort::Identifier)),
            _ => return,
        };
        found.add(format!("svg.{k}"), group, label, &format!("SVG {k}"), v, sort);
        if label == "Made with" {
            found.author("Made with", &format!("Inkscape {v}"), "SVG inkscape:version");
        }
    });
    // Illustrator and others say their name in a remark at the top.
    if let Some(r) = t.split_once("<!--").and_then(|x| x.1.split_once("-->")).map(|x| x.0.trim()).filter(|r| r.to_ascii_lowercase().contains("generator")) {
        found.add("svg.generator", Group::Technical, "Made with", "SVG comment", r, Some(Sort::Software));
        found.author("Made with", r, "SVG comment");
    }
    if t.contains("<rdf:RDF") {
        for p in xmp::props(t).iter().filter(|p| p.path.contains("dc:")) {
            let (label, group, sort) = xmp::known(&p.path);
            found.add(format!("svg.{}", p.path), group, label, &format!("SVG {}", p.path), &p.value, sort);
            if sort == Some(Sort::Author) {
                found.author(label, &p.value, &format!("SVG {}", p.path));
            }
        }
    }
    if t.to_ascii_lowercase().contains("<script") {
        found.add("svg.script", Group::Privacy, "Scripts", "SVG script", "It runs something when a browser opens it", Some(Sort::Hidden));
        found.note("warn", "There is a script in this drawing: a browser that opens it runs it.");
    }
}

pub fn read(b: &[u8], found: &mut Found) {
    let t = crate::documents::decode(b);
    found.add("text.encoding", Group::Technical, "Way the letters are written", "encoding", encoding(b), None);
    let (crlf, lf, cr) = (t.matches("\r\n").count(), t.matches('\n').count(), t.matches('\r').count());
    if lf + cr > 0 {
        let how = if crlf == lf && crlf > 0 { "Windows (CR LF)" } else if crlf == 0 && cr == 0 { "Linux and macOS (LF)" } else if lf == 0 { "Old Mac (CR)" } else { "Mixed: some of one kind, some of another" };
        found.add("text.lines_end", Group::Technical, "Ends of the lines", "line endings", how, None);
    }
    let n = |v: usize| v.to_string();
    found.add("text.lines", Group::Text, "Lines", "lines", n(t.lines().count()), None);
    if found.kind.id != "svg" {
        found.add("text.words", Group::Text, "Words", "words", n(t.split_whitespace().count()), None);
        found.add("text.letters", Group::Text, "Letters", "characters", n(t.chars().count()), None);
    }
    if let Some(l) = super::kind::language_of(&found.name).filter(|_| found.kind.id == "code") {
        found.add("text.language", Group::Text, "Language", "name of the file", l, None);
    }
    let odd = hidden(&t);
    if !odd.is_empty() {
        let all: usize = odd.iter().map(|x| x.1).sum();
        found.say("text.hidden", Group::Privacy, "Letters that cannot be seen", "Unicode", odd.iter().map(|(n, c)| format!("{n} × {c}")).collect::<Vec<_>>().join(", "), Some("They can mark a copy, or come from a program or a web page".into()), Some(Sort::Hidden));
        if all > 3 || odd.iter().any(|x| x.0.starts_with("Invisible letter") || x.0 == "Change of direction") {
            found.note("warn", "There are letters in this text that nobody can see. They can be used to recognise who passed it on.");
        }
    }
    match found.kind.id {
        "xmp" => {
            xmp::read(&t, found);
        }
        "html" => {
            page(&t, found);
            saved_by_word(&t, found);
        }
        "svg" => drawing(&t, found),
        "json" => {
            if let Ok(v) = serde_json::from_str::<serde_json::Value>(t.trim_start_matches('\u{feff}')) {
                let what = match &v {
                    serde_json::Value::Array(a) => format!("A list of {}", a.len()),
                    serde_json::Value::Object(o) => format!("An object with {} fields", o.len()),
                    _ => "One value".into(),
                };
                found.add("json.shape", Group::Text, "Shape", "JSON", what, None);
            } else {
                found.note("warn", "This JSON is not well formed: a program that reads it will stop.");
            }
        }
        "csv" => {
            let head = t.lines().next().unwrap_or("");
            let sep = [',', ';', '\t', '|'].into_iter().max_by_key(|c| head.matches(*c).count()).unwrap_or(',');
            found.add("csv.columns", Group::Text, "Columns", "CSV", format!("{} (split by {})", head.split(sep).count(), match sep { ',' => "commas", ';' => "semicolons", '\t' => "tabs", _ => "bars" }), None);
        }
        _ => heads(&t, found),
    }
}

#[cfg(test)]
mod tests {
    use super::super::kind;
    use super::*;
    fn look(name: &str, t: &str) -> Found {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("x");
        std::fs::write(&p, t).unwrap();
        let mut f = Found::new("x", name, 1, kind::of(&p, name).unwrap(), true);
        read(t.as_bytes(), &mut f);
        f
    }

    #[test]
    fn letters_nobody_sees() {
        assert_eq!(hidden("Ciao\u{200B} mondo\u{200B}!"), [("Zero-width space", 2)]);
        // A family, a flag, Persian and a mark at the beginning are as they should be.
        assert!(hidden("\u{feff}👨\u{200D}👩\u{200D}👧 ok").is_empty());
        assert!(hidden("🏴\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}").is_empty());
        assert!(hidden("می\u{200C}خواهم").is_empty());
        assert_eq!(hidden("a\u{E0041}\u{E0042}")[0].0, "Invisible letter (tag)");
        assert_eq!(hidden("safe\u{202E}gpj.exe")[0].0, "Change of direction");
    }

    #[test]
    fn who_wrote_it_is_read_where_it_is_said() {
        let f = look("a.md", "---\ntitle: Prova\nauthor: Ada Rossi\ndate: 2024-06-01\n---\n\nL'autore: nessuno\n");
        assert_eq!(f.key.author[0].value, "Ada Rossi");
        assert_eq!(f.key.dates[0].at, "2024-06-01");
        let f = look("a.py", "#!/usr/bin/env python\n# Created by Marco Bianchi\n# Copyright (c) 2023 Marco\nprint(1)\n");
        assert!(f.key.author.iter().any(|a| a.value == "Marco Bianchi"));
        // A story that speaks of an author says nothing about the file.
        assert!(look("a.txt", "author: I was one, once.\nBut that was long ago.\n").key.author.is_empty());
        let f = look("a.html", "<!doctype html><title>Casa</title><meta name=author content='Ada'><meta name=generator content='WordPress 6.5'>");
        assert!(f.key.author.iter().any(|a| a.value == "WordPress 6.5") && f.key.author.iter().any(|a| a.value == "Ada"));
        let f = look("a.svg", "<svg xmlns='x' width='10' height='20' sodipodi:docname='tesi di Ada.svg'><title>Logo</title></svg>");
        assert!(f.fields.iter().any(|x| x.value == "tesi di Ada.svg" && x.sort == Some(Sort::Identifier)));
    }
}
