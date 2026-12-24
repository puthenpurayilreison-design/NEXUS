//! PDF Studio › Sign and write: words, drawings, signatures and the fields of a form, exactly where they were put on the
//! screen. The page of NEXUS says everything in points from the top left corner of the paper as it is seen; the turns and
//! corners of the file are dealt with here.

use crate::error::{NexusError, NexusResult};
use crate::pdf_studio::{draw_on_page, escape_pdf_literal_text, lookup_inherited, obj_as_f32, open_pdf, page_frame, parse_hex_rgb_f32, pdf_text, picture_object, winansi, Frame};
use lopdf::{Dictionary, Document, Object, ObjectId, Stream, dictionary};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::fmt::Write as _;
use std::path::Path;

fn one() -> f32 {
    1.0
}
#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Item {
    /// `y` is the line the first words stand on, `lead` from one line to the next.
    Text {
        page: u32,
        x: f32,
        y: f32,
        size: f32,
        lead: f32,
        lines: Vec<String>,
        #[serde(default)]
        colour: String,
        #[serde(default)]
        bold: bool,
        /// 0 from `x`, 0.5 around it, 1 up to it.
        #[serde(default)]
        align: f32,
    },
    /// A drawing as SVG writes it (M, L, Q, C, Z). Filled when `width` is 0, otherwise a line that wide.
    Path {
        page: u32,
        d: String,
        #[serde(default)]
        colour: String,
        #[serde(default)]
        width: f32,
        #[serde(default = "one")]
        opacity: f32,
        /// Like a highlighter: the words under it stay dark.
        #[serde(default)]
        marker: bool,
    },
    Picture {
        page: u32,
        x: f32,
        y: f32,
        w: f32,
        h: f32,
        path: String,
    },
}
impl Item {
    fn page(&self) -> u32 {
        match self {
            Item::Text { page, .. } | Item::Path { page, .. } | Item::Picture { page, .. } => *page,
        }
    }
}
#[derive(Debug, Clone, Deserialize)]
pub struct Filled {
    /// The box of the form (`12-0`).
    pub id: String,
    /// Words; for a tick or a choice of one `on`, or empty.
    pub value: String,
}

/// A box of a form, where it is seen.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Field {
    pub id: String,
    pub page: u32,
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
    pub name: String,
    pub label: String,
    /// text, check, radio, choice, sign
    pub kind: &'static str,
    pub value: String,
    pub options: Vec<(String, String)>,
    /// Boxes of which only one can be chosen have the same one.
    pub group: String,
    pub lines: bool,
    pub most: Option<i64>,
    /// One letter in each little square.
    pub comb: bool,
    pub locked: bool,
    /// Of the letters, 0 when they fit themselves.
    pub size: f32,
}

fn bad(e: impl std::fmt::Display) -> NexusError {
    NexusError::Conversion(e.to_string())
}

/* ---------------------------------------------------------------- drawing */

/// SVG path data to PDF operators, upside down: in a PDF up is more.
fn path_ops(d: &str, high: f32) -> NexusResult<String> {
    let mut out = String::with_capacity(d.len());
    let (mut n, mut cmd, mut at) = (Vec::<f32>::new(), ' ', (0f32, 0f32));
    let wrong = || NexusError::Validation("A drawing could not be read.".into());
    let mut run = |cmd: char, n: &mut Vec<f32>, out: &mut String| -> NexusResult<()> {
        let y = |v: f32| high - v;
        let each = match cmd {
            'M' | 'L' => 2,
            'Q' => 4,
            'C' => 6,
            'Z' => {
                out.push_str("h\n");
                return if n.is_empty() { Ok(()) } else { Err(wrong()) };
            }
            ' ' if n.is_empty() => return Ok(()),
            _ => return Err(wrong()),
        };
        if n.is_empty() || n.len() % each != 0 || n.iter().any(|v| !v.is_finite() || v.abs() > 50_000.0) {
            return Err(wrong());
        }
        for p in n.chunks(each) {
            let _ = match cmd {
                'M' => writeln!(out, "{:.2} {:.2} m", p[0], y(p[1])),
                'L' => writeln!(out, "{:.2} {:.2} l", p[0], y(p[1])),
                'C' => writeln!(out, "{:.2} {:.2} {:.2} {:.2} {:.2} {:.2} c", p[0], y(p[1]), p[2], y(p[3]), p[4], y(p[5])),
                _ => {
                    // One control point becomes two.
                    let c = |a: f32, q: f32| a + (q - a) * 2.0 / 3.0;
                    writeln!(out, "{:.2} {:.2} {:.2} {:.2} {:.2} {:.2} c", c(at.0, p[0]), y(c(at.1, p[1])), c(p[2], p[0]), y(c(p[3], p[1])), p[2], y(p[3]))
                }
            };
            at = (p[each - 2], p[each - 1]);
        }
        n.clear();
        Ok(())
    };
    let mut word = String::new();
    for c in d.chars().chain([' ']) {
        if c.is_ascii_digit() || c == '.' || (c == '-' && word.is_empty()) {
            word.push(c);
            continue;
        }
        if !word.is_empty() {
            n.push(word.parse().map_err(|_| wrong())?);
            word.clear();
        }
        match c {
            '-' => word.push('-'),
            ' ' | ',' | '\n' => {}
            'M' | 'L' | 'Q' | 'C' | 'Z' => {
                run(cmd, &mut n, &mut out)?;
                cmd = c;
            }
            _ => return Err(wrong()),
        }
    }
    run(cmd, &mut n, &mut out)?;
    if out.starts_with(|c: char| c == 'h') || (!out.is_empty() && !out.lines().next().is_some_and(|l| l.ends_with(" m"))) {
        return Err(wrong());
    }
    Ok(out)
}

/// The outlines of a line that the fonts of a PDF do not have, standing on `y`.
fn outline_ops(text: &str, size: f32, bold: bool, x: f32, y: f32, align: f32, ink: (f32, f32, f32)) -> Option<String> {
    use resvg::tiny_skia::PathSegment as S;
    let list = crate::pictures::outline_words(text, size, bold);
    if list.is_empty() {
        return None;
    }
    let right = list.iter().map(|(p, _)| p.bounds().right()).fold(0.0, f32::max);
    let x = x - right * align;
    let mut o = String::new();
    for (p, own) in &list {
        let c = own.map_or(ink, |c| (f32::from(c[0]) / 255.0, f32::from(c[1]) / 255.0, f32::from(c[2]) / 255.0));
        let _ = writeln!(o, "{:.3} {:.3} {:.3} rg", c.0, c.1, c.2);
        let mut at = (0.0, 0.0);
        for s in p.segments() {
            let q = |p: resvg::tiny_skia::Point| (x + p.x, y - p.y);
            let _ = match s {
                S::MoveTo(a) => {
                    at = q(a);
                    writeln!(o, "{:.2} {:.2} m", at.0, at.1)
                }
                S::LineTo(a) => {
                    at = q(a);
                    writeln!(o, "{:.2} {:.2} l", at.0, at.1)
                }
                S::QuadTo(a, b) => {
                    let (a, b, k) = (q(a), q(b), 2.0 / 3.0);
                    let (c, d) = ((at.0 + (a.0 - at.0) * k, at.1 + (a.1 - at.1) * k), (b.0 + (a.0 - b.0) * k, b.1 + (a.1 - b.1) * k));
                    at = b;
                    writeln!(o, "{:.2} {:.2} {:.2} {:.2} {:.2} {:.2} c", c.0, c.1, d.0, d.1, b.0, b.1)
                }
                S::CubicTo(a, b, c) => {
                    let (a, b, c) = (q(a), q(b), q(c));
                    at = c;
                    writeln!(o, "{:.2} {:.2} {:.2} {:.2} {:.2} {:.2} c", a.0, a.1, b.0, b.1, c.0, c.1)
                }
                S::Close => writeln!(o, "h"),
            };
        }
        o.push_str("f\n");
    }
    Some(o)
}

/// Fonts and settings, made once for the whole file and only when something uses them.
#[derive(Default)]
struct Box_ {
    fonts: [Option<ObjectId>; 2],
    shades: HashMap<(u32, bool), ObjectId>,
}
impl Box_ {
    fn font(&mut self, doc: &mut Document, bold: bool) -> (String, ObjectId) {
        let id = *self.fonts[usize::from(bold)].get_or_insert_with(|| {
            doc.add_object(dictionary! { "Type" => "Font", "Subtype" => "Type1", "BaseFont" => if bold { "Helvetica-Bold" } else { "Helvetica" }, "Encoding" => "WinAnsiEncoding" })
        });
        (format!("NxF{}", u8::from(bold)), id)
    }
    fn shade(&mut self, doc: &mut Document, opacity: f32, marker: bool) -> (String, ObjectId) {
        let k = ((opacity.clamp(0.0, 1.0) * 100.0).round() as u32, marker);
        let id = *self.shades.entry(k).or_insert_with(|| {
            let o = Object::Real(f64::from(k.0) / 100.0);
            doc.add_object(dictionary! { "Type" => "ExtGState", "ca" => o.clone(), "CA" => o, "BM" => if marker { "Multiply" } else { "Normal" } })
        });
        (format!("NxG{}{}", k.0, if marker { "m" } else { "" }), id)
    }
}
fn width_of(text: &str, size: f32, bold: bool) -> f32 {
    if bold { crate::pdf_studio::helvetica_bold_width(text, size) } else { text.chars().map(crate::documents::helvetica).sum::<f32>() / 1000.0 * size }
}
type Needs = Vec<(&'static str, String, ObjectId)>;

fn text_ops(doc: &mut Document, tools: &mut Box_, needs: &mut Needs, lost: &mut bool, line: &str, at: (f32, f32), size: f32, bold: bool, align: f32, ink: (f32, f32, f32)) -> String {
    if line.trim().is_empty() {
        return String::new();
    }
    if winansi(line).is_some() {
        let (name, id) = tools.font(doc, bold);
        let x = at.0 - width_of(line, size, bold) * align;
        needs.push(("Font", name.clone(), id));
        return format!("BT /{name} {size:.2} Tf {:.3} {:.3} {:.3} rg 1 0 0 1 {x:.2} {:.2} Tm ({}) Tj ET\n", ink.0, ink.1, ink.2, at.1, escape_pdf_literal_text(line));
    }
    outline_ops(line, size, bold, at.0, at.1, align, ink).unwrap_or_else(|| {
        *lost = true;
        String::new()
    })
}

/* ---------------------------------------------------------------- the fields of a form */

const READ_ONLY: i64 = 1;
const MANY_LINES: i64 = 1 << 12;
const RADIO: i64 = 1 << 15;
const PUSH: i64 = 1 << 16;
const COMB: i64 = 1 << 24;

fn whole<'a>(doc: &'a Document, o: &'a Object) -> &'a Object {
    doc.dereference(o).map_or(o, |x| x.1)
}
fn words(doc: &Document, o: Option<&Object>) -> String {
    match o.map(|o| whole(doc, o)) {
        Some(Object::String(..)) => o.and_then(|o| lopdf::decode_text_string(whole(doc, o)).ok()).unwrap_or_default(),
        Some(Object::Name(n)) => String::from_utf8_lossy(n).into_owned(),
        Some(Object::Array(a)) => words(doc, a.first()),
        _ => String::new(),
    }
}
fn up<'a>(doc: &'a Document, id: ObjectId, key: &[u8]) -> Option<&'a Object> {
    lookup_inherited(doc, id, key).map(|o| whole(doc, o))
}
/// The part that has the name and the value: the box itself, or what it belongs to.
fn holder(doc: &Document, id: ObjectId) -> ObjectId {
    let d = doc.get_dictionary(id);
    match d.as_ref().ok().and_then(|d| d.get(b"Parent").ok()).and_then(|p| p.as_reference().ok()) {
        Some(p) if d.is_ok_and(|d| !d.has(b"T")) => p,
        _ => id,
    }
}
fn full_name(doc: &Document, mut id: ObjectId) -> String {
    let mut parts = vec![];
    for _ in 0..20 {
        let Ok(d) = doc.get_dictionary(id) else { break };
        let t = words(doc, d.get(b"T").ok());
        if !t.is_empty() {
            parts.push(t);
        }
        match d.get(b"Parent").and_then(Object::as_reference) {
            Ok(p) => id = p,
            Err(_) => break,
        }
    }
    parts.reverse();
    parts.join(".")
}
/// What a tick is called when it is on.
fn on_name(doc: &Document, d: &Dictionary) -> Option<String> {
    let ap = whole(doc, d.get(b"AP").ok()?).as_dict().ok()?;
    let n = whole(doc, ap.get(b"N").ok()?).as_dict().ok()?;
    n.iter().map(|(k, _)| String::from_utf8_lossy(k).into_owned()).find(|k| k != "Off")
}
fn rect(doc: &Document, d: &Dictionary) -> Option<[f32; 4]> {
    let a = whole(doc, d.get(b"Rect").ok()?).as_array().ok()?;
    let v: Vec<f32> = a.iter().filter_map(|o| obj_as_f32(whole(doc, o))).collect();
    (v.len() == 4).then(|| [v[0].min(v[2]), v[1].min(v[3]), v[0].max(v[2]), v[1].max(v[3])])
}
/// From what is written to what is seen, y down.
fn seen(f: &Frame, r: [f32; 4]) -> (f32, f32, f32, f32) {
    let [a, b, c, d, e, g] = f.m;
    let back = |x: f32, y: f32| (d * (x - e) - c * (y - g), -b * (x - e) + a * (y - g));
    let (p, q) = (back(r[0], r[1]), back(r[2], r[3]));
    let (x, y, w, h) = (p.0.min(q.0), p.1.min(q.1), (p.0 - q.0).abs(), (p.1 - q.1).abs());
    (x, f.seen_h - y - h, w, h)
}
fn letters(da: &str) -> f32 {
    let t: Vec<&str> = da.split_whitespace().collect();
    t.iter().position(|w| *w == "Tf").and_then(|i| t.get(i.checked_sub(1)?)).and_then(|s| s.parse().ok()).unwrap_or(0.0)
}

/// Every box of the form in the file, page by page.
pub fn fields(doc: &Document) -> Vec<Field> {
    let mut out = vec![];
    let da = doc.catalog().ok().and_then(|c| c.get(b"AcroForm").ok()).and_then(|a| whole(doc, a).as_dict().ok()).map(|a| words(doc, a.get(b"DA").ok())).unwrap_or_default();
    for (page, pid) in doc.get_pages() {
        let f = page_frame(doc, pid);
        let Some(list) = doc.get_dictionary(pid).ok().and_then(|p| p.get(b"Annots").ok()).and_then(|a| whole(doc, a).as_array().ok()) else { continue };
        for id in list.iter().filter_map(|o| o.as_reference().ok()) {
            let Ok(d) = doc.get_dictionary(id) else { continue };
            if d.get(b"Subtype").and_then(Object::as_name).is_ok_and(|n| n != b"Widget") {
                continue;
            }
            let (Some(kind), Some(r)) = (up(doc, id, b"FT").and_then(|o| o.as_name().ok()), rect(doc, d)) else { continue };
            // Hidden, or not to be seen on the screen.
            if d.get(b"F").and_then(Object::as_i64).unwrap_or(0) & 0b10_0010 != 0 {
                continue;
            }
            let ff = up(doc, id, b"Ff").and_then(|o| o.as_i64().ok()).unwrap_or(0);
            let has = holder(doc, id);
            let kind = match kind {
                b"Tx" => "text",
                b"Ch" => "choice",
                b"Btn" if ff & PUSH != 0 => continue,
                b"Btn" if ff & RADIO != 0 => "radio",
                b"Btn" => "check",
                b"Sig" => "sign",
                _ => continue,
            };
            let value = words(doc, up(doc, id, b"V"));
            let value = match kind {
                "check" | "radio" => {
                    let now = d.get(b"AS").ok().map(|o| words(doc, Some(o))).unwrap_or_else(|| value.clone());
                    if !now.is_empty() && now != "Off" && (on_name(doc, d).is_none_or(|n| n == now)) { "on".into() } else { String::new() }
                }
                _ => value,
            };
            let options = up(doc, id, b"Opt").and_then(|o| o.as_array().ok()).map(|a| {
                a.iter()
                    .map(|o| match whole(doc, o) {
                        Object::Array(p) if p.len() > 1 => (words(doc, p.first()), words(doc, p.get(1))),
                        x => (words(doc, Some(x)), words(doc, Some(x))),
                    })
                    .collect()
            });
            let (x, y, w, h) = seen(&f, r);
            let own = words(doc, up(doc, id, b"DA"));
            out.push(Field {
                id: format!("{}-{}", id.0, id.1),
                page,
                x,
                y,
                w,
                h,
                name: full_name(doc, id),
                label: words(doc, up(doc, id, b"TU")),
                kind,
                value,
                options: options.unwrap_or_default(),
                group: format!("{}-{}", has.0, has.1),
                lines: ff & MANY_LINES != 0,
                most: up(doc, id, b"MaxLen").and_then(|o| o.as_i64().ok()).filter(|n| *n > 0),
                comb: ff & COMB != 0 && kind == "text",
                locked: ff & READ_ONLY != 0,
                size: letters(if own.is_empty() { &da } else { &own }),
            });
        }
    }
    out
}

/// The letters break where they reach the edge of the box.
fn wrap(text: &str, size: f32, room: f32) -> Vec<String> {
    let mut out = vec![];
    for l in text.lines() {
        let mut now = String::new();
        for w in l.split_inclusive(' ') {
            if !now.is_empty() && width_of(&(now.clone() + w.trim_end()), size, false) > room {
                out.push(std::mem::take(&mut now).trim_end().to_string());
            }
            now.push_str(w);
        }
        out.push(now.trim_end().to_string());
    }
    out
}

/// How a box of the form looks with these words in it.
fn appearance(doc: &mut Document, tools: &mut Box_, lost: &mut bool, id: ObjectId, f: &Field, value: &str) -> NexusResult<ObjectId> {
    let r = rect(doc, doc.get_dictionary(id).map_err(bad)?).unwrap_or([0.0, 0.0, 100.0, 16.0]);
    let (w, h) = (r[2] - r[0], r[3] - r[1]);
    let align = up(doc, id, b"Q").and_then(|o| o.as_i64().ok()).unwrap_or(0) as f32 / 2.0;
    let shown = f.options.iter().find(|o| o.0 == value).map_or(value, |o| o.1.as_str()).to_string();
    let mut size = if f.size > 0.0 { f.size } else if f.lines { 10.0 } else { (h * 0.66).clamp(4.0, 12.0) };
    let mut needs = Needs::new();
    let mut ops = String::from("/Tx BMC q\n");
    let _ = writeln!(ops, "1 1 {:.2} {:.2} re W n", (w - 2.0).max(1.0), (h - 2.0).max(1.0));
    let ink = (0.0, 0.0, 0.0);
    if f.comb && f.most.is_some_and(|m| m > 1) {
        let cell = w / f.most.unwrap_or(1) as f32;
        size = size.min(cell * 1.35);
        for (i, c) in shown.chars().take(f.most.unwrap_or(1) as usize).enumerate() {
            ops += &text_ops(doc, tools, &mut needs, lost, &c.to_string(), ((i as f32 + 0.5) * cell, (h - size * 0.72) / 2.0), size, false, 0.5, ink);
        }
    } else if f.lines {
        let mut rows = wrap(&shown, size, w - 6.0);
        // Smaller until all of it is in, as far as it can still be read.
        while f.size <= 0.0 && size > 5.0 && rows.len() as f32 * size * 1.2 > h - 4.0 {
            size -= 0.5;
            rows = wrap(&shown, size, w - 6.0);
        }
        for (i, l) in rows.iter().enumerate() {
            ops += &text_ops(doc, tools, &mut needs, lost, l, (3.0 + (w - 6.0) * align, h - 3.0 - size * 0.9 - i as f32 * size * 1.2), size, false, align, ink);
        }
    } else {
        let line = shown.lines().collect::<Vec<_>>().join(" ");
        let wide = width_of(&line, size, false);
        if f.size <= 0.0 && wide > w - 5.0 {
            size = (size * (w - 5.0) / wide).max(4.0);
        }
        ops += &text_ops(doc, tools, &mut needs, lost, &line, (2.5 + (w - 5.0) * align, (h - size * 0.72) / 2.0), size, false, align, ink);
    }
    ops += "Q EMC\n";
    let mut res = Dictionary::new();
    for (kind, name, id) in needs {
        let mut d = res.get(kind.as_bytes()).ok().and_then(|o| o.as_dict().ok()).cloned().unwrap_or_default();
        d.set(name.as_str(), id);
        res.set(kind, d);
    }
    let mut s = Stream::new(dictionary! { "Type" => "XObject", "Subtype" => "Form", "BBox" => vec![0.into(), 0.into(), Object::Real(f64::from(w)), Object::Real(f64::from(h))], "Resources" => res }, ops.into_bytes());
    let _ = s.compress();
    Ok(doc.add_object(s))
}
/// A tick for a box whose file does not say how its own looks.
fn tick(doc: &mut Document, w: f32, h: f32) -> ObjectId {
    let k = w.min(h);
    let ops = format!("q 0 G {:.2} w 1 J 1 j {:.2} {:.2} m {:.2} {:.2} l {:.2} {:.2} l S Q", k * 0.13, w / 2.0 - k * 0.28, h / 2.0, w / 2.0 - k * 0.07, h / 2.0 - k * 0.22, w / 2.0 + k * 0.3, h / 2.0 + k * 0.25);
    doc.add_object(Stream::new(dictionary! { "Type" => "XObject", "Subtype" => "Form", "BBox" => vec![0.into(), 0.into(), Object::Real(f64::from(w)), Object::Real(f64::from(h))] }, ops.into_bytes()))
}

fn parse_id(s: &str) -> Option<ObjectId> {
    let (a, b) = s.split_once('-')?;
    Some((a.parse().ok()?, b.parse().ok()?))
}

fn fill(doc: &mut Document, tools: &mut Box_, lost: &mut bool, list: &[Filled]) -> NexusResult<usize> {
    let all = fields(doc);
    let mut n = 0;
    for v in list {
        let Some(f) = all.iter().find(|f| f.id == v.id && !f.locked && f.kind != "sign") else { continue };
        let Some(id) = parse_id(&f.id) else { continue };
        let has = holder(doc, id);
        match f.kind {
            "check" | "radio" => {
                let on = v.value == "on";
                let name = doc.get_dictionary(id).ok().and_then(|d| on_name(doc, d));
                if name.is_none() && on {
                    let r = rect(doc, doc.get_dictionary(id).map_err(bad)?).unwrap_or([0.0, 0.0, 12.0, 12.0]);
                    let t = tick(doc, r[2] - r[0], r[3] - r[1]);
                    doc.get_dictionary_mut(id).map_err(bad)?.set("AP", dictionary! { "N" => dictionary! { "Yes" => t } });
                }
                let name = name.unwrap_or_else(|| "Yes".into());
                // Of a group only one is on.
                for o in all.iter().filter(|o| o.group == f.group && (f.kind == "radio" || o.id == f.id)) {
                    if o.id != f.id && !on {
                        continue;
                    }
                    if let Some(d) = parse_id(&o.id).and_then(|i| doc.get_dictionary_mut(i).ok()) {
                        d.set("AS", Object::Name(if o.id == f.id && on { name.clone() } else { "Off".into() }.into_bytes()));
                    }
                }
                doc.get_dictionary_mut(has).map_err(bad)?.set("V", Object::Name(if on { name } else { "Off".into() }.into_bytes()));
            }
            _ => {
                let value: String = v.value.chars().take(f.most.map_or(20_000, |m| m as usize)).filter(|c| *c == '\n' || !c.is_control()).collect();
                doc.get_dictionary_mut(has).map_err(bad)?.set("V", pdf_text(&value));
                for o in all.iter().filter(|o| o.group == f.group) {
                    let Some(i) = parse_id(&o.id) else { continue };
                    let ap = appearance(doc, tools, lost, i, o, &value)?;
                    doc.get_dictionary_mut(i).map_err(bad)?.set("AP", dictionary! { "N" => ap });
                }
            }
        }
        n += 1;
    }
    if n > 0
        && let Ok(cat) = doc.catalog_mut()
    {
        // Some readers would show the form of another kind that is still empty.
        let form = cat.get(b"AcroForm").ok().cloned();
        match form {
            Some(Object::Reference(r)) => {
                if let Ok(d) = doc.get_dictionary_mut(r) {
                    d.remove(b"XFA");
                }
            }
            Some(Object::Dictionary(mut d)) => {
                d.remove(b"XFA");
                cat.set("AcroForm", d);
            }
            _ => {}
        }
    }
    Ok(n)
}

/// The boxes become part of the paper: they look the same everywhere, and nobody changes them by mistake.
fn flatten(doc: &mut Document) -> NexusResult<()> {
    let boxes: HashMap<ObjectId, ()> = fields(doc).iter().filter(|f| f.kind != "sign").filter_map(|f| parse_id(&f.id)).map(|i| (i, ())).collect();
    for (_, pid) in doc.get_pages() {
        let Some(list) = doc.get_dictionary(pid).ok().and_then(|p| p.get(b"Annots").ok()).and_then(|a| whole(doc, a).as_array().ok()).cloned() else { continue };
        let (mut ops, mut needs, mut keep) = (String::new(), Needs::new(), vec![]);
        for o in list {
            let Some(id) = o.as_reference().ok().filter(|i| boxes.contains_key(i)) else {
                keep.push(o);
                continue;
            };
            let Ok(d) = doc.get_dictionary(id) else { continue };
            let (Some(r), Some(ap)) = (rect(doc, d), d.get(b"AP").ok().and_then(|a| whole(doc, a).as_dict().ok()).and_then(|a| a.get(b"N").ok())) else { continue };
            let form = match whole(doc, ap) {
                Object::Stream(_) => ap.as_reference().ok(),
                Object::Dictionary(states) => {
                    let now = words(doc, d.get(b"AS").ok());
                    states.get(now.as_bytes()).ok().and_then(|s| s.as_reference().ok())
                }
                _ => None,
            };
            let Some(form) = form else { continue };
            let Ok(s) = doc.get_object(form).and_then(Object::as_stream) else { continue };
            let nums = |k: &[u8]| -> Option<Vec<f32>> { Some(whole(doc, s.dict.get(k).ok()?).as_array().ok()?.iter().filter_map(|o| obj_as_f32(whole(doc, o))).collect()) };
            let b = nums(b"BBox").filter(|b| b.len() == 4).unwrap_or(vec![0.0, 0.0, r[2] - r[0], r[3] - r[1]]);
            let m = nums(b"Matrix").filter(|m| m.len() == 6).unwrap_or(vec![1.0, 0.0, 0.0, 1.0, 0.0, 0.0]);
            // As the standard says: the box of the drawing, turned, is stretched onto the box on the page.
            let to = |x: f32, y: f32| (m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]);
            let c = [to(b[0], b[1]), to(b[2], b[1]), to(b[0], b[3]), to(b[2], b[3])];
            let (x0, x1) = (c.iter().map(|p| p.0).fold(f32::MAX, f32::min), c.iter().map(|p| p.0).fold(f32::MIN, f32::max));
            let (y0, y1) = (c.iter().map(|p| p.1).fold(f32::MAX, f32::min), c.iter().map(|p| p.1).fold(f32::MIN, f32::max));
            if x1 - x0 < 0.01 || y1 - y0 < 0.01 {
                continue;
            }
            let (kx, ky) = ((r[2] - r[0]) / (x1 - x0), (r[3] - r[1]) / (y1 - y0));
            let name = format!("NxA{}", needs.len());
            let _ = writeln!(ops, "q {kx:.5} 0 0 {ky:.5} {:.3} {:.3} cm /{name} Do Q", r[0] - x0 * kx, r[1] - y0 * ky);
            needs.push(("XObject", name, form));
        }
        if needs.is_empty() && keep.is_empty() {
            continue;
        }
        if !needs.is_empty() {
            // Some appearances do not say that they are one.
            for (_, _, f) in &needs {
                if let Ok(s) = doc.get_object_mut(*f).and_then(Object::as_stream_mut) {
                    s.dict.set("Type", "XObject");
                    s.dict.set("Subtype", "Form");
                }
            }
            draw_on_page(doc, pid, &needs, format!("Q\n{ops}"))?;
        }
        let page = doc.get_dictionary_mut(pid).map_err(bad)?;
        if keep.is_empty() {
            page.remove(b"Annots");
        } else {
            page.set("Annots", keep);
        }
    }
    keep_only_signatures(doc)
}

/// Of the form only its boxes for a signature are left, or nothing.
fn keep_only_signatures(doc: &mut Document) -> NexusResult<()> {
    let left: Vec<ObjectId> = fields(doc).iter().filter(|f| f.kind == "sign").filter_map(|f| parse_id(&f.id)).collect();
    // The field of a box is the box itself, or what stands above it.
    let mut roots: Vec<Object> = vec![];
    for mut id in left {
        for _ in 0..32 {
            let Some(up) = doc.get_dictionary(id).ok().and_then(|d| d.get(b"Parent").ok()).and_then(|p| p.as_reference().ok()) else { break };
            id = up;
        }
        if !roots.iter().any(|r| r.as_reference().is_ok_and(|r| r == id)) {
            roots.push(id.into());
        }
    }
    let form = doc.catalog().ok().and_then(|c| c.get(b"AcroForm").ok()).and_then(|o| o.as_reference().ok());
    if roots.is_empty() {
        if let Ok(c) = doc.catalog_mut() {
            c.remove(b"AcroForm");
        }
    } else if let Some(d) = form.and_then(|id| doc.get_dictionary_mut(id).ok()) {
        d.set("Fields", roots);
    } else if let Ok(d) = doc.catalog_mut().and_then(|c| c.get_mut(b"AcroForm")).and_then(Object::as_dict_mut) {
        d.set("Fields", roots);
    }
    Ok(())
}

/// Boxes for a signature where somebody has now signed by hand: no program offers to sign there again.
fn take_boxes(doc: &mut Document, ids: &[String]) -> NexusResult<()> {
    let gone: Vec<ObjectId> = ids.iter().filter_map(|i| parse_id(i)).collect();
    if gone.is_empty() {
        return Ok(());
    }
    let stays = |o: &Object| !o.as_reference().is_ok_and(|r| gone.contains(&r));
    for (_, pid) in doc.get_pages() {
        let Some(list) = doc.get_dictionary(pid).ok().and_then(|p| p.get(b"Annots").ok()).and_then(|a| whole(doc, a).as_array().ok()).cloned() else { continue };
        if !list.iter().all(stays) {
            let list: Vec<Object> = list.into_iter().filter(stays).collect();
            doc.get_dictionary_mut(pid).map_err(bad)?.set("Annots", list);
        }
    }
    let form = doc.catalog().ok().and_then(|c| c.get(b"AcroForm").ok()).and_then(|o| o.as_reference().ok());
    let list = match form {
        Some(id) => doc.get_dictionary_mut(id).ok(),
        None => doc.catalog_mut().and_then(|c| c.get_mut(b"AcroForm")).and_then(Object::as_dict_mut).ok(),
    };
    if let Some(f) = list.and_then(|d| d.get_mut(b"Fields").ok()).and_then(|f| f.as_array_mut().ok()) {
        f.retain(stays);
    }
    Ok(())
}

/* ---------------------------------------------------------------- all of it */

#[derive(Debug, Clone, Deserialize)]
pub struct Request {
    pub source_path: String,
    #[serde(default)]
    pub items: Vec<Item>,
    #[serde(default)]
    pub fields: Vec<Filled>,
    /// Boxes for a signature that somebody has signed by hand.
    #[serde(default)]
    pub signed: Vec<String>,
    /// The form can still be changed in the new file.
    #[serde(default)]
    pub open: bool,
    /// What the new file is called after the old one: `signed`, `numbered`.
    #[serde(default)]
    pub word: String,
}
#[derive(Debug, Clone, Serialize)]
pub struct Done {
    pub pages: usize,
    pub touched: usize,
    pub filled: usize,
    pub note: Option<String>,
}

pub fn write(req: &Request, dst: &Path) -> NexusResult<Done> {
    if req.items.is_empty() && req.fields.is_empty() {
        return Err(NexusError::Validation("Nothing is on the pages yet.".into()));
    }
    if req.items.len() > 20_000 {
        return Err(NexusError::Validation("These are too many things for one file.".into()));
    }
    let mut doc = open_pdf(Path::new(&req.source_path))?;
    let pages: BTreeMap<u32, ObjectId> = doc.get_pages();
    let (mut tools, mut lost) = (Box_::default(), false);
    let filled = fill(&mut doc, &mut tools, &mut lost, &req.fields)?;
    take_boxes(&mut doc, &req.signed)?;
    if filled > 0 && !req.open {
        flatten(&mut doc)?;
    }
    let mut by: BTreeMap<u32, Vec<&Item>> = BTreeMap::new();
    for i in &req.items {
        by.entry(i.page()).or_default().push(i);
    }
    let mut pictures: HashMap<&str, ObjectId> = HashMap::new();
    let mut touched = 0;
    for (n, items) in &by {
        let Some(&pid) = pages.get(n) else { return Err(NexusError::Validation(format!("There is no page {n}."))) };
        let f = page_frame(&doc, pid);
        let (mut ops, mut needs) = (String::new(), Needs::new());
        for i in items {
            match i {
                Item::Text { x, y, size, lead, lines, colour, bold, align, .. } => {
                    let ink = if colour.is_empty() { (0.0, 0.0, 0.0) } else { parse_hex_rgb_f32(colour) };
                    if !(1.0..=400.0).contains(size) || ![*x, *y, *lead].iter().all(|v| v.is_finite()) {
                        return Err(NexusError::Validation("This size of letters is not possible.".into()));
                    }
                    for (k, l) in lines.iter().enumerate() {
                        ops += &text_ops(&mut doc, &mut tools, &mut needs, &mut lost, l, (*x, f.seen_h - y - k as f32 * lead), *size, *bold, align.clamp(0.0, 1.0), ink);
                    }
                }
                Item::Path { d, colour, width, opacity, marker, .. } => {
                    let c = if colour.is_empty() { (0.0, 0.0, 0.0) } else { parse_hex_rgb_f32(colour) };
                    let (name, id) = tools.shade(&mut doc, *opacity, *marker);
                    let body = path_ops(d, f.seen_h)?;
                    let _ = if *width > 0.0 {
                        write!(ops, "q /{name} gs {:.3} {:.3} {:.3} RG {:.2} w 1 J 1 j\n{body}S Q\n", c.0, c.1, c.2, width.min(200.0))
                    } else {
                        write!(ops, "q /{name} gs {:.3} {:.3} {:.3} rg\n{body}f Q\n", c.0, c.1, c.2)
                    };
                    needs.push(("ExtGState", name, id));
                }
                Item::Picture { x, y, w, h, path, .. } => {
                    let id = match pictures.get(path.as_str()) {
                        Some(id) => *id,
                        None => {
                            let img = crate::pictures::open(Path::new(path))?.image;
                            let img = if img.width().max(img.height()) > 2400 { img.resize(2400, 2400, image::imageops::FilterType::Lanczos3) } else { img };
                            let id = picture_object(&mut doc, &img)?;
                            pictures.insert(path, id);
                            id
                        }
                    };
                    let name = format!("NxI{}", id.0);
                    let _ = writeln!(ops, "q {w:.2} 0 0 {h:.2} {x:.2} {:.2} cm /{name} Do Q", f.seen_h - y - h);
                    needs.push(("XObject", name, id));
                }
            }
        }
        if !ops.is_empty() {
            needs.sort_by(|a, b| a.1.cmp(&b.1));
            needs.dedup_by(|a, b| a.1 == b.1);
            draw_on_page(&mut doc, pid, &needs, format!("Q\nq {} cm\n{ops}Q\n", f.matrix))?;
            touched += 1;
        }
    }
    doc.prune_objects();
    doc.save(dst)?;
    // What was written has to open, with all its pages.
    let back = Document::load(dst).map_err(|e| NexusError::Conversion(format!("The new file cannot be read back: {e}")))?;
    if back.get_pages().len() != pages.len() {
        return Err(NexusError::Conversion("Pages are missing in the new file. Nothing was kept.".into()));
    }
    Ok(Done {
        pages: pages.len(),
        touched,
        filled,
        note: lost.then(|| "Some letters are in no font of this computer and were left out.".into()),
    })
}

/// Whether somebody signed the file with a certificate: any change makes that signature invalid.
pub fn sealed(doc: &Document) -> bool {
    doc.objects.values().any(|o| o.as_dict().is_ok_and(|d| d.get(b"FT").and_then(Object::as_name).is_ok_and(|n| n == b"Sig") && d.has(b"V")))
}

#[cfg(test)]
mod tests;
