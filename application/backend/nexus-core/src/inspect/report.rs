//! What was found, as a file to keep or to give to somebody. A report about private data is private data itself: without a
//! word from you it says what is there and leaves the values out.

use super::ai::{Result_, Toward, Verdict, Weight};
use super::clean::Proof;
use super::found::{Found, Group, KeyDate, Sort, When, ZoneFrom};
use super::places::Town;
use serde_json::{Value, json};
use std::fmt::Write;

pub struct Page<'a> {
    pub found: &'a Found,
    pub near: Vec<Town>,
    pub proof: Option<&'a Proof>,
    pub verdicts: Option<&'a [Verdict]>,
}

pub fn sort_name(s: Sort) -> &'static str {
    match s {
        Sort::Location => "Place",
        Sort::Device => "Device",
        Sort::Author => "People",
        Sort::Time => "Dates and times",
        Sort::Identifier => "Numbers that identify",
        Sort::Thumbnail => "Small pictures inside",
        Sort::Software => "Programs",
        Sort::Camera => "Settings of the camera",
        Sort::Comment => "Comments and titles",
        Sort::Document => "History of the document",
        Sort::Hidden => "Hidden things",
    }
}
pub fn group_name(g: Group) -> &'static str {
    match g {
        Group::Camera => "Camera",
        Group::Image => "Image",
        Group::Video => "Video",
        Group::Audio => "Audio",
        Group::Document => "Document",
        Group::Office => "Office",
        Group::Text => "Text",
        Group::Archive => "Archive",
        Group::Technical => "Technical",
        Group::Privacy => "Privacy",
    }
}
pub fn when_name(w: When) -> &'static str {
    match w {
        When::Captured => "Taken",
        When::Digitized => "Digitized",
        When::Created => "Created",
        When::Modified => "Modified",
        When::Printed => "Printed",
        When::Gps => "Time of the satellites",
        When::File => "Date of the file on the disk",
    }
}
fn zone(d: &KeyDate) -> String {
    match (&d.zone, d.zone_from) {
        (Some(z), ZoneFrom::Worked) => format!("{z}, worked out from the time of the satellites"),
        (_, ZoneFrom::Utc) => "UTC".into(),
        (Some(z), _) => z.clone(),
        (None, _) => "time zone not written".into(),
    }
}
fn date(d: &KeyDate) -> String {
    format!("{} ({})", d.at.replace('T', " "), zone(d))
}
pub fn result_name(r: Result_) -> &'static str {
    match r {
        Result_::Verified => "Verified provenance information",
        Result_::Ai => "AI-associated indicators detected",
        Result_::People => "Human-associated indicators detected",
        Result_::Unsure => "Inconclusive",
    }
}

/// The key data, as lines of a table: what, value, where it is written.
fn key(p: &Page) -> Vec<(String, String, String)> {
    let k = &p.found.key;
    let mut o: Vec<(String, String, String)> = vec![];
    for d in &k.dates {
        o.push((when_name(d.role).into(), date(d), d.source.clone()));
    }
    for f in k.device.iter().chain(&k.author).chain(&k.place_words) {
        o.push((f.label.clone(), f.value.clone(), f.source.clone()));
    }
    if let Some(a) = &k.place {
        o.push(("Latitude and longitude".into(), format!("{:.6}, {:.6}", a.lat, a.lon), a.source.clone()));
        if let Some(h) = a.altitude {
            o.push(("Altitude".into(), format!("{h:.0} m"), a.source.clone()));
        }
        if let Some(t) = p.near.first() {
            let far = if t.km < 1.0 { "less than 1 km away".to_string() } else { format!("{:.0} km away", t.km) };
            o.push(("Nearest town".into(), [t.name.as_str(), t.region.as_str(), t.country.as_str()].iter().filter(|x| !x.is_empty()).copied().collect::<Vec<_>>().join(", "), format!("not in the file: worked out from the point ({far}, GeoNames)")));
        }
    }
    o
}
fn sorts(f: &Found) -> Vec<(&'static str, usize)> {
    super::look::exposed(f).into_iter().map(|(s, n)| (sort_name(s), n)).collect()
}

/// Everything, for a program. Without values the names of the fields stay: they say what kind of thing was found.
pub fn as_json(pages: &[Page], values: bool, at: &str) -> Value {
    let list: Vec<Value> = pages
        .iter()
        .map(|p| {
            let f = p.found;
            let mut v = json!({
                "file": f.name, "size": f.size, "sha256": f.sha256, "kind": f.kind, "name_fits": f.fits,
                "exposed": super::look::exposed(f), "notes": f.notes,
            });
            if values {
                v["key"] = json!(f.key);
                v["fields"] = json!(f.fields);
                v["nearest_towns_worked_out_not_in_the_file"] = json!(p.near);
                v["seal"] = json!(f.seal);
            } else {
                v["fields"] = f.fields.iter().map(|x| json!({"group": x.group, "label": x.label, "name": x.name, "sort": x.sort})).collect();
            }
            if let Some(c) = p.proof {
                v["clean_copy"] = json!({
                    "name": c.name, "size": c.size, "sha256": c.sha256, "taken_out": c.removed.len(), "still_there": c.left.len(), "not_chosen": c.kept,
                    "compared": c.same.map(|s| json!({"what": s.0, "same": s.1})), "original_untouched": c.untouched, "traces": c.traces.len(), "remarks": c.remarks,
                });
                if values {
                    v["clean_copy"]["removed"] = json!(c.removed);
                    v["clean_copy"]["left"] = json!(c.left);
                }
            }
            if let Some(a) = p.verdicts {
                v["ai_check"] = json!(a);
            }
            v
        })
        .collect();
    json!({"made_by": format!("NEXUS {}", env!("CARGO_PKG_VERSION")), "at": at, "values_included": values, "files": list})
}

pub fn as_rows(pages: &[Page], values: bool) -> Vec<Vec<String>> {
    let mut r = vec![["file", "group", "what", "field", "value", "meaning", "sort"].map(str::to_string).to_vec()];
    for p in pages {
        for x in &p.found.fields {
            r.push(vec![
                p.found.name.clone(),
                group_name(x.group).into(),
                x.label.clone(),
                x.name.clone(),
                if values { x.value.clone() } else { "left out".into() },
                if values { x.meaning.clone().unwrap_or_default() } else { String::new() },
                x.sort.map(sort_name).unwrap_or("").into(),
            ]);
        }
    }
    r
}

fn size(n: u64) -> String {
    super::found::bytes_text(n)
}

pub fn as_text(pages: &[Page], values: bool, at: &str) -> String {
    let mut o = format!("NEXUS Security - report\nMade on {at} with NEXUS {}\n", env!("CARGO_PKG_VERSION"));
    if !values {
        o.push_str("The values are left out: this report says what is in the files, not what it says.\n");
    }
    for p in pages {
        let f = p.found;
        let _ = write!(o, "\n{}\n{}\n{} - {}\nSHA-256 {}\n", f.name, "=".repeat(f.name.chars().count().min(80)), f.kind.label, size(f.size), f.sha256);
        for n in f.notes.iter().filter(|n| n.tone != "good") {
            let _ = writeln!(o, "! {}", n.text);
        }
        let s = sorts(f);
        if s.is_empty() {
            o.push_str("\nNothing about people, places, devices or dates was found in it.\n");
        } else {
            o.push_str("\nWhat it gives away\n");
            s.iter().for_each(|(n, c)| {
                let _ = writeln!(o, "  {n}: {c}");
            });
        }
        if values {
            let k = key(p);
            if !k.is_empty() {
                o.push_str("\nKey data\n");
                k.iter().for_each(|(a, b, c)| {
                    let _ = writeln!(o, "  {a}: {b}  [{c}]");
                });
            }
            let mut last = None;
            for x in &f.fields {
                if last != Some(x.group) {
                    let _ = writeln!(o, "\n{}", group_name(x.group));
                    last = Some(x.group);
                }
                let _ = writeln!(o, "  {}: {}{}  [{}]", x.label, x.value.replace('\n', " / "), x.meaning.as_ref().map(|m| format!(" = {}", m.replace('\n', " / "))).unwrap_or_default(), x.name);
            }
        }
        if let Some(c) = p.proof {
            let _ = write!(o, "\nClean copy: {}\n  Taken out: {}. Still there: {}. Not chosen: {}.\n  Original untouched: {}.\n", c.name, c.removed.len(), c.left.len(), c.kept, if c.untouched { "yes" } else { "NO" });
            if let Some((what, same)) = c.same {
                let _ = writeln!(o, "  The {what}: {}.", if same { "the same as before" } else { "NOT the same as before" });
            }
            c.remarks.iter().for_each(|r| {
                let _ = writeln!(o, "  {r}");
            });
        }
        for v in p.verdicts.unwrap_or_default() {
            let _ = write!(o, "\nAI check, {}: {}\n  {}\n", v.what, result_name(v.result), v.says);
            for s in &v.signs {
                let _ = writeln!(o, "  - {} [{}, {}] {}", s.title, toward(s.toward), weight(s.weight), s.detail);
            }
            v.limits.iter().for_each(|l| {
                let _ = writeln!(o, "  Note: {l}");
            });
        }
    }
    o
}
fn toward(t: Toward) -> &'static str {
    match t {
        Toward::Ai => "toward a model",
        Toward::People => "toward a person",
        Toward::Nobody => "toward nobody",
    }
}
fn weight(w: Weight) -> &'static str {
    match w {
        Weight::Light => "light",
        Weight::Medium => "medium",
        Weight::Strong => "strong",
        Weight::Proof => "checked",
    }
}

fn esc(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}
const STYLE: &str = "
:root{color-scheme:light dark;--ink:#1d1d1f;--soft:#6e6e73;--line:#d9d9de;--paper:#fff;--card:#f7f7f9;--good:#1a7f37;--warn:#a15c00}
@media(prefers-color-scheme:dark){:root{--ink:#f5f5f7;--soft:#a1a1a6;--line:#38383c;--paper:#161617;--card:#1f1f22;--good:#5ddb7e;--warn:#ffb454}}
*{box-sizing:border-box}body{margin:0;background:var(--paper);color:var(--ink);font:15px/1.5 -apple-system,'Segoe UI',system-ui,sans-serif}
main{max-width:60rem;margin:0 auto;padding:3rem 1.5rem 5rem}h1{font-size:2rem;letter-spacing:-.02em;margin:0}h2{font-size:1.3rem;margin:3rem 0 .25rem;overflow-wrap:anywhere}h3{font-size:1rem;margin:1.75rem 0 .5rem}
p{margin:.25rem 0}.soft{color:var(--soft)}.warn{color:var(--warn)}.good{color:var(--good)}code{font:12px/1.4 ui-monospace,Consolas,monospace;color:var(--soft);overflow-wrap:anywhere}
section{border-top:1px solid var(--line);margin-top:2.5rem}table{width:100%;border-collapse:collapse;font-size:14px}td,th{text-align:left;vertical-align:top;padding:.45rem .6rem .45rem 0;border-bottom:1px solid var(--line);overflow-wrap:anywhere}th{font-weight:600;color:var(--soft);width:30%}
ul{padding-left:1.1rem;margin:.25rem 0}.tags{display:flex;flex-wrap:wrap;gap:.4rem;padding:0;margin:.5rem 0;list-style:none}.tags li{background:var(--card);border:1px solid var(--line);border-radius:999px;padding:.15rem .7rem;font-size:13px}
@media print{main{padding:0}section{break-inside:auto}tr{break-inside:avoid}}
";
pub fn as_html(pages: &[Page], values: bool, at: &str) -> String {
    let mut o = format!(
        "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width\"><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'\"><title>NEXUS Security report</title><style>{STYLE}</style></head><body><main><h1>Security report</h1><p class=\"soft\">{} {}, {}. Made by NEXUS {} on your computer.</p>",
        pages.len(),
        if pages.len() == 1 { "file" } else { "files" },
        esc(at),
        env!("CARGO_PKG_VERSION")
    );
    if !values {
        o.push_str("<p class=\"soft\">The values are left out: this report says what is in the files, not what it says.</p>");
    }
    for p in pages {
        let f = p.found;
        let _ = write!(o, "<section><h2>{}</h2><p class=\"soft\">{}, {}</p><code>SHA-256 {}</code>", esc(&f.name), esc(f.kind.label), size(f.size), f.sha256);
        for n in &f.notes {
            let _ = write!(o, "<p class=\"{}\">{}</p>", if n.tone == "warn" { "warn" } else { "soft" }, esc(&n.text));
        }
        let s = sorts(f);
        o.push_str("<h3>What it gives away</h3>");
        if s.is_empty() {
            o.push_str("<p>Nothing about people, places, devices or dates was found in it.</p>");
        } else {
            o.push_str("<ul class=\"tags\">");
            s.iter().for_each(|(n, c)| {
                let _ = write!(o, "<li>{n}: {c}</li>");
            });
            o.push_str("</ul>");
        }
        if values {
            let k = key(p);
            if !k.is_empty() {
                o.push_str("<h3>Key data</h3><table>");
                k.iter().for_each(|(a, b, c)| {
                    let _ = write!(o, "<tr><th>{}</th><td>{}<br><code>{}</code></td></tr>", esc(a), esc(b), esc(c));
                });
                o.push_str("</table>");
            }
            let mut last = None;
            for x in &f.fields {
                if last != Some(x.group) {
                    if last.is_some() {
                        o.push_str("</table>");
                    }
                    let _ = write!(o, "<h3>{}</h3><table>", group_name(x.group));
                    last = Some(x.group);
                }
                let _ = write!(o, "<tr><th>{}<br><code>{}</code></th><td>{}{}</td></tr>", esc(&x.label), esc(&x.name), esc(&x.value), x.meaning.as_ref().map(|m| format!("<br><span class=\"soft\">{}</span>", esc(m))).unwrap_or_default());
            }
            if last.is_some() {
                o.push_str("</table>");
            }
        }
        if let Some(c) = p.proof {
            let _ = write!(
                o,
                "<h3>Clean copy</h3><p>{}</p><table><tr><th>Taken out</th><td>{}</td></tr><tr><th>Still there</th><td>{}</td></tr><tr><th>Not chosen</th><td>{}</td></tr><tr><th>Original</th><td class=\"{}\">{}</td></tr>",
                esc(&c.name),
                c.removed.len(),
                c.left.len(),
                c.kept,
                if c.untouched { "good" } else { "warn" },
                if c.untouched { "Untouched: it has the same print as before" } else { "It changed while NEXUS was working" }
            );
            if let Some((what, same)) = c.same {
                let _ = write!(o, "<tr><th>The {what}</th><td class=\"{}\">{}</td></tr>", if same { "good" } else { "warn" }, if same { "The same as before" } else { "Not the same as before" });
            }
            o.push_str("</table>");
            if !c.remarks.is_empty() {
                o.push_str("<ul>");
                c.remarks.iter().for_each(|r| {
                    let _ = write!(o, "<li>{}</li>", esc(r));
                });
                o.push_str("</ul>");
            }
        }
        for v in p.verdicts.unwrap_or_default() {
            let _ = write!(o, "<h3>AI check: {}</h3><p><strong>{}</strong></p><p>{}</p><ul>", if v.name.is_empty() { v.what.to_string() } else { format!("{}, {}", v.what, esc(&v.name)) }, result_name(v.result), esc(&v.says));
            for s in &v.signs {
                let _ = write!(o, "<li><strong>{}</strong> <span class=\"soft\">({}, {})</span><br>{}</li>", esc(&s.title), toward(s.toward), weight(s.weight), esc(&s.detail));
            }
            o.push_str("</ul><ul class=\"soft\">");
            v.limits.iter().for_each(|l| {
                let _ = write!(o, "<li>{}</li>", esc(l));
            });
            o.push_str("</ul>");
        }
        o.push_str("</section>");
    }
    o.push_str("</main></body></html>");
    o
}

#[cfg(test)]
mod tests {
    use super::super::kind;
    use super::*;

    fn page() -> Found {
        let mut f = Found::new("1", "a <b>.jpg", 1234, kind::UNKNOWN, true);
        f.sha256 = "ab".repeat(32);
        f.add("exif.artist", Group::Privacy, "Artist", "EXIF Artist", "Anna \"Rossi\" <script>", Some(Sort::Author));
        f.add("image.size", Group::Image, "Dimensions", "pixels", "10 × 10", None);
        f
    }

    #[test]
    fn values_come_only_when_asked_for_and_never_as_code() {
        let f = page();
        let p = [Page {
            found: &f,
            near: vec![],
            proof: None,
            verdicts: None,
        }];
        for (text, values) in [(as_html(&p, false, "today"), false), (as_html(&p, true, "today"), true), (as_text(&p, false, "today"), false), (as_text(&p, true, "today"), true), (as_json(&p, false, "today").to_string(), false), (as_json(&p, true, "today").to_string(), true), (crate::inspect::extract::file::csv(&as_rows(&p, false)), false), (crate::inspect::extract::file::csv(&as_rows(&p, true)), true)] {
            assert_eq!(text.contains("Rossi"), values, "{text}");
            assert!(text.contains("People") || text.contains("author"), "{text}");
        }
        let html = as_html(&p, true, "today");
        assert!(!html.contains("<script>") && html.contains("a &lt;b&gt;.jpg"));
        assert_eq!(html.matches("<table>").count(), html.matches("</table>").count());
    }
}
