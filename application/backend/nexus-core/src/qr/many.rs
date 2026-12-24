//! Many codes at once: from a list, from a table, or counted up ("{A..C}-{01..24}" for the places of a shelf). They come out
//! as pictures in one ZIP, or on sheets of labels ready to print. Each one is read back before it counts.
use super::{QrGenerateRequest, QrStudioManager};
use crate::error::{NexusError, NexusResult};
use serde::Deserialize;
use serde_json::{Value, json};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

pub const MOST: usize = 5000;
fn no<T>(m: impl Into<String>) -> NexusResult<T> {
    Err(NexusError::Validation(m.into()))
}

/// "Scaffale {A..C}-{01..24}" is 72 lines. A number written with zeros keeps its width; `{1..9..2}` goes in steps.
pub fn count_up(pattern: &str) -> NexusResult<Vec<String>> {
    let mut out = vec![String::new()];
    let mut rest = pattern;
    while let Some(at) = rest.find('{') {
        let Some(end) = rest[at..].find('}').map(|e| at + e) else { return no("A bracket { is not closed with }.") };
        let steps = range(&rest[at + 1..end])?;
        if out.len().saturating_mul(steps.len()) > MOST {
            return no(format!("These would be more than {MOST} codes."));
        }
        let before = &rest[..at];
        out = out.iter().flat_map(|o| steps.iter().map(move |s| format!("{o}{before}{s}"))).collect();
        rest = &rest[end + 1..];
    }
    out.iter_mut().for_each(|o| o.push_str(rest));
    Ok(out)
}
fn range(t: &str) -> NexusResult<Vec<String>> {
    // {nord,sud} is a choice of words.
    if !t.contains("..") {
        let words: Vec<String> = t.split(',').map(|w| w.trim().to_string()).filter(|w| !w.is_empty()).collect();
        return if words.is_empty() { no("Write what goes up, like {1..20} or {A..F}.") } else { Ok(words) };
    }
    let p: Vec<&str> = t.split("..").map(str::trim).collect();
    let wrong = || NexusError::Validation(format!("{{{t}}} is not a way to count. Write {{1..20}}, {{001..150}}, {{A..F}} or {{0..100..10}}."));
    let (Some(a), Some(b)) = (p.first(), p.get(1)) else { return Err(wrong()) };
    let step: usize = p.get(2).map_or(Ok(1), |s| s.parse()).map_err(|_| wrong())?;
    if step == 0 || p.len() > 3 {
        return Err(wrong());
    }
    let run = |a: u64, b: u64| -> Vec<u64> { if a <= b { (a..=b).step_by(step).take(MOST + 1).collect() } else { (b..=a).rev().step_by(step).take(MOST + 1).collect() } };
    if let (Ok(x), Ok(y)) = (a.parse::<u64>(), b.parse::<u64>()) {
        let zeros = |t: &str| t.len() > 1 && t.starts_with('0');
        let wide = if zeros(a) || zeros(b) { a.len().max(b.len()) } else { 0 };
        return Ok(run(x, y).into_iter().map(|n| format!("{n:0wide$}")).collect());
    }
    let letter = |t: &str| { let mut c = t.chars(); c.next().filter(|x| x.is_ascii_alphabetic() && c.next().is_none()) };
    match (letter(a), letter(b)) {
        (Some(x), Some(y)) if x.is_ascii_uppercase() == y.is_ascii_uppercase() => Ok(run(x as u64, y as u64).into_iter().filter_map(|n| char::from_u32(n as u32)).map(String::from).collect()),
        _ => Err(wrong()),
    }
}

/// The first table of a file: Excel, OpenDocument, CSV, or the lines of a text.
pub fn table(path: &Path) -> NexusResult<Vec<Vec<String>>> {
    let kind = crate::inspect::kind::of(path, &crate::given_name(path))?;
    let got = crate::inspect::extract::file::take(path, &kind, &mut |_| true).map_err(|_| NexusError::Validation("This file could not be read as a table.".into()))?;
    let rows: Vec<Vec<String>> = match got.tables.into_iter().next() {
        Some(t) => t.rows,
        None => got.parts.iter().flat_map(|p| p.text.lines()).map(|l| vec![l.trim().to_string()]).collect(),
    };
    let rows: Vec<Vec<String>> = rows.into_iter().map(|r| r.into_iter().map(|c| c.trim().to_string()).collect::<Vec<_>>()).filter(|r| r.iter().any(|c| !c.is_empty())).take(MOST + 1).collect();
    if rows.is_empty() { no("There is nothing in this file to make codes of.") } else { Ok(rows) }
}

/// The paper: so many labels on an A4 sheet, each so large, in millimetres.
#[derive(Debug, Clone, Deserialize)]
pub struct Sheet {
    pub cols: usize,
    pub rows: usize,
    pub wide: f32,
    pub high: f32,
    pub left: f32,
    pub top: f32,
    #[serde(default)]
    pub gap_x: f32,
    #[serde(default)]
    pub gap_y: f32,
    /// The name is written beside or below the code.
    #[serde(default = "yes")]
    pub words: bool,
    /// Thin lines to cut along, for plain paper.
    #[serde(default)]
    pub cut: bool,
    /// Labels already used on the first sheet.
    #[serde(default)]
    pub skip: usize,
}
fn yes() -> bool {
    true
}
#[derive(Deserialize)]
pub struct Ask {
    /// The look all share, as `qr_generate` takes it.
    pub look: Value,
    /// What is different in each: the fields of its kind, and `label`.
    pub items: Vec<Value>,
    /// png | svg | sheet
    pub out: String,
    #[serde(default)]
    pub sheet: Option<Sheet>,
    #[serde(default)]
    pub name: String,
}
struct One {
    label: String,
    png: Vec<u8>,
    svg: String,
}
/// One of many: its number counts from one.
#[derive(Clone)]
pub struct Wrong {
    pub at: usize,
    pub label: String,
    pub why: String,
}
#[derive(Default)]
struct Job {
    done: AtomicUsize,
    total: usize,
    stop: AtomicBool,
    end: Mutex<Option<Result<(PathBuf, usize), String>>>,
    wrong: Mutex<Vec<Wrong>>,
}
#[derive(Clone, Default)]
pub struct Many {
    job: Arc<Mutex<Option<Arc<Job>>>>,
}

fn request(look: &Value, item: &Value, px: u32) -> NexusResult<QrGenerateRequest> {
    let mut all = look.as_object().cloned().unwrap_or_default();
    for (k, v) in item.as_object().into_iter().flatten() {
        all.insert(k.clone(), v.clone());
    }
    all.insert("save_to_history".into(), json!(false));
    all.insert("size_px".into(), json!(px));
    serde_json::from_value(Value::Object(all)).map_err(|_| NexusError::Validation("This line cannot become a code.".into()))
}

/// The first of them, small, to be looked at before all are made.
pub fn preview(qr: &QrStudioManager, look: &Value, items: &[Value]) -> Vec<Value> {
    items
        .iter()
        .take(24)
        .map(|i| match request(look, i, 256).and_then(|r| { let label = QrStudioManager::build_payload(&r)?.1; Ok((label, qr.generate(r)?)) }) {
            Ok((label, m)) => json!({ "label": label, "picture": m.png_data_url, "ok": m.verified_scannable }),
            Err(e) => json!({ "label": i["label"], "error": e.said() }),
        })
        .collect()
}

impl Many {
    /// Starts it. What was asked for before is stopped: nobody waits for two.
    pub fn start(&self, qr: QrStudioManager, ask: Ask, dir: PathBuf) -> NexusResult<()> {
        if ask.items.is_empty() {
            return no("There is nothing to make codes of yet.");
        }
        if ask.items.len() > MOST {
            return no(format!("At most {MOST} codes at once."));
        }
        if ask.out == "sheet" {
            let Some(s) = &ask.sheet else { return no("Choose the paper.") };
            if s.cols == 0 || s.rows == 0 || s.cols * s.rows > 400 || s.wide < 12.0 || s.high < 8.0 || s.left + s.cols as f32 * (s.wide + s.gap_x) - s.gap_x > 211.0 || s.top + s.rows as f32 * (s.high + s.gap_y) - s.gap_y > 298.0 {
                return no("These labels do not fit on an A4 sheet.");
            }
        }
        let job = Arc::new(Job { total: ask.items.len(), ..Default::default() });
        if let Some(old) = self.job.lock().unwrap_or_else(|p| p.into_inner()).replace(job.clone()) {
            old.stop.store(true, Ordering::SeqCst);
        }
        std::thread::spawn(move || {
            let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| run(&qr, &ask, &dir, &job))).unwrap_or_else(|_| no("Something went wrong inside NEXUS. Try again."));
            *job.end.lock().unwrap_or_else(|p| p.into_inner()) = Some(r.map_err(|e| e.said()));
        });
        Ok(())
    }
    pub fn stop(&self) {
        if let Some(j) = self.job.lock().unwrap_or_else(|p| p.into_inner()).as_ref() {
            j.stop.store(true, Ordering::SeqCst);
        }
    }
    pub fn state(&self) -> Value {
        let g = self.job.lock().unwrap_or_else(|p| p.into_inner());
        let Some(j) = g.as_ref() else { return json!({ "running": false }) };
        let end = j.end.lock().unwrap_or_else(|p| p.into_inner());
        let wrong = j.wrong.lock().unwrap_or_else(|p| p.into_inner());
        json!({
            "running": end.is_none(), "done": j.done.load(Ordering::Relaxed), "total": j.total,
            "path": end.as_ref().and_then(|e| e.as_ref().ok()).map(|(p, _)| p), "made": end.as_ref().and_then(|e| e.as_ref().ok()).map(|(_, n)| n),
            "error": end.as_ref().and_then(|e| e.as_ref().err()),
            "wrong": wrong.iter().take(50).map(|w| json!({ "at": w.at, "label": w.label, "why": w.why })).collect::<Vec<_>>(), "wrong_count": wrong.len(),
        })
    }
}

fn run(qr: &QrStudioManager, ask: &Ask, dir: &Path, job: &Job) -> NexusResult<(PathBuf, usize)> {
    std::fs::create_dir_all(dir)?;
    crate::disk::room_for(dir, ask.items.len() as u64 * 30_000)?;
    let n = ask.items.len();
    let (next, slots) = (AtomicUsize::new(0), Mutex::new((0..n).map(|_| None).collect::<Vec<Option<One>>>()));
    let px = if ask.out == "sheet" { 600 } else { ask.look["size_px"].as_u64().unwrap_or(1024).clamp(256, 2048) as u32 };
    std::thread::scope(|s| {
        for _ in 0..std::thread::available_parallelism().map_or(2, |c| c.get()).clamp(1, 8) {
            s.spawn(|| {
                loop {
                    let i = next.fetch_add(1, Ordering::SeqCst);
                    if i >= n || job.stop.load(Ordering::Relaxed) {
                        return;
                    }
                    let made = request(&ask.look, &ask.items[i], px).and_then(|r| {
                        let label = QrStudioManager::build_payload(&r)?.1;
                        let m = qr.generate(r)?;
                        if !m.verified_scannable {
                            return no("It could not be read back. Choose stronger colours or a smaller logo.");
                        }
                        use base64::Engine;
                        let png = base64::engine::general_purpose::STANDARD.decode(m.png_data_url.trim_start_matches("data:image/png;base64,")).map_err(|e| NexusError::Internal(e.to_string()))?;
                        Ok(One { label, png, svg: m.svg_markup })
                    });
                    match made {
                        Ok(o) => slots.lock().unwrap_or_else(|p| p.into_inner())[i] = Some(o),
                        Err(e) => job.wrong.lock().unwrap_or_else(|p| p.into_inner()).push(Wrong { at: i + 1, label: ask.items[i]["label"].as_str().unwrap_or("").to_string(), why: e.said() }),
                    }
                    job.done.fetch_add(1, Ordering::Relaxed);
                }
            });
        }
    });
    if job.stop.load(Ordering::SeqCst) {
        return Err(NexusError::Cancelled);
    }
    job.wrong.lock().unwrap_or_else(|p| p.into_inner()).sort_by_key(|w| w.at);
    let all: Vec<One> = slots.into_inner().unwrap_or_else(|p| p.into_inner()).into_iter().flatten().collect();
    if all.is_empty() {
        return no("None of these lines could become a code.");
    }
    let stem = crate::names::safe(&ask.name, 80).unwrap_or_else(|| format!("{} codes", all.len()));
    let (ext, bytes) = if ask.out == "sheet" { ("pdf", sheets(&all, ask.sheet.as_ref().expect("checked before"))?) } else { ("zip", packed(&all, ask.out == "svg")?) };
    let to = crate::free_path(dir, &stem, ext);
    let part = to.with_extension("part");
    std::fs::write(&part, bytes)?;
    std::fs::rename(&part, &to)?;
    Ok((to, all.len()))
}

fn packed(all: &[One], svg: bool) -> NexusResult<Vec<u8>> {
    let bad = |e: zip::result::ZipError| NexusError::Internal(e.to_string());
    let mut z = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let mut taken = std::collections::HashSet::new();
    let digits = all.len().to_string().len();
    for (i, o) in all.iter().enumerate() {
        // The number keeps the order of the list, the name says which one it is.
        let name = crate::names::safe(&o.label, 80).unwrap_or_default();
        let stem = format!("{:0digits$} {name}", i + 1).trim().to_string();
        taken.insert(stem.clone());
        let how = zip::write::SimpleFileOptions::default().compression_method(if svg { zip::CompressionMethod::Deflated } else { zip::CompressionMethod::Stored });
        z.start_file(format!("{stem}.{}", if svg { "svg" } else { "png" }), how).map_err(bad)?;
        z.write_all(if svg { o.svg.as_bytes() } else { &o.png })?;
    }
    Ok(z.finish().map_err(bad)?.into_inner())
}

/// Sheets of A4 with a code and its name in every field.
fn sheets(all: &[One], s: &Sheet) -> NexusResult<Vec<u8>> {
    use crate::pdf_studio::{helvetica_bold_width, winansi};
    use lopdf::{Document, Object, Stream, dictionary};
    const MM: f32 = 72.0 / 25.4;
    const H: f32 = 841.89;
    let mut doc = Document::with_version("1.5");
    let font = doc.add_object(dictionary! { "Type" => "Font", "Subtype" => "Type1", "BaseFont" => "Helvetica-Bold", "Encoding" => "WinAnsiEncoding" });
    let tree = doc.new_object_id();
    let mut pages: Vec<Object> = Vec::new();
    let per = s.cols * s.rows;
    let mut fields: Vec<Option<&One>> = vec![None; s.skip.min(per.saturating_sub(1))];
    fields.extend(all.iter().map(Some));
    for page in fields.chunks(per) {
        let (mut ops, mut things) = (String::new(), lopdf::Dictionary::new());
        for (i, o) in page.iter().enumerate() {
            let (col, row) = (i % s.cols, i / s.cols);
            let (x, y) = ((s.left + col as f32 * (s.wide + s.gap_x)) * MM, H - (s.top + row as f32 * (s.high + s.gap_y) + s.high) * MM);
            let (w, h) = (s.wide * MM, s.high * MM);
            if s.cut {
                ops.push_str(&format!("0.72 G 0.4 w {x:.2} {y:.2} {w:.2} {h:.2} re S\n"));
            }
            let Some(o) = o else { continue };
            let pic = image::load_from_memory(&o.png).map_err(|e| NexusError::Internal(e.to_string()))?;
            let pic = crate::pictures::on_white(&pic);
            let (pw, ph) = (pic.width() as f32, pic.height() as f32);
            let pad = (h * 0.06).clamp(2.5, 9.0);
            let (iw, ih) = (w - 2.0 * pad, h - 2.0 * pad);
            let bars = pw > ph * 1.2;
            // A wide label has its words beside the code, a high one below it. Bars take the whole width.
            let beside = s.words && !bars && iw > ih * 1.55;
            let lines_room = if s.words && !beside { (ih * 0.2).clamp(8.0, 26.0) } else { 0.0 };
            let k = (if beside { ih } else { iw } / pw).min((ih - lines_room) / ph);
            let (cw, ch) = (pw * k, ph * k);
            let cx = if beside { x + pad } else { x + (w - cw) / 2.0 };
            let cy = if beside { y + (h - ch) / 2.0 } else { y + pad + lines_room + (ih - lines_room - ch) / 2.0 };
            // Black on white weighs a third when it is stored as grey.
            let grey = pic.pixels().all(|p| p.0[0] == p.0[1] && p.0[1] == p.0[2]);
            let raw = if grey { pic.pixels().map(|p| p.0[0]).collect() } else { pic.as_raw().clone() };
            let mut img = Stream::new(dictionary! { "Type" => "XObject", "Subtype" => "Image", "ColorSpace" => if grey { "DeviceGray" } else { "DeviceRGB" }, "BitsPerComponent" => 8, "Width" => pw as i64, "Height" => ph as i64 }, raw);
            let _ = img.compress();
            let name = format!("C{i}");
            things.set(name.clone(), doc.add_object(img));
            ops.push_str(&format!("q {cw:.2} 0 0 {ch:.2} {cx:.2} {cy:.2} cm /{name} Do Q\n"));
            if !s.words || (bars && o.svg.contains("<text")) {
                continue; // bars say their number themselves
            }
            let words: String = o.label.split_whitespace().collect::<Vec<_>>().join(" ");
            let (tx, room, most) = if beside { (x + pad + cw + pad * 0.7, iw - cw - pad * 0.7, 3) } else { (x + pad, iw, if lines_room > 17.0 { 2 } else { 1 }) };
            let size = if beside { (ih / 5.5).clamp(6.0, 15.0) } else { (lines_room / most as f32 * 0.72).clamp(5.5, 11.0) };
            let lines = broken(&words, room, size, most);
            let step = size * 1.18;
            let first = if beside { y + h / 2.0 + step * (lines.len() as f32 / 2.0) - size * 0.86 } else { y + pad + lines_room - size * 0.95 };
            for (n, l) in lines.iter().enumerate() {
                let at = first - step * n as f32;
                if let Some(t) = winansi(l).filter(|t| !t.is_empty()) {
                    let left = if beside { tx } else { tx + (room - helvetica_bold_width(l, size)) / 2.0 };
                    let hex: String = t.iter().map(|b| format!("{b:02X}")).collect();
                    ops.push_str(&format!("BT /F1 {size:.2} Tf 0.07 0.09 0.15 rg {left:.2} {at:.2} Td <{hex}> Tj ET\n"));
                } else if let Ok(drawn) = crate::pictures::draw_words(l, (0.07, 0.09, 0.15)) {
                    // Letters the plain font of a PDF does not have are drawn.
                    let d = crate::pictures::on_white(&drawn);
                    let k = (room / d.width() as f32).min(size * 0.95 / d.height() as f32);
                    let mut img = Stream::new(dictionary! { "Type" => "XObject", "Subtype" => "Image", "ColorSpace" => "DeviceRGB", "BitsPerComponent" => 8, "Width" => d.width() as i64, "Height" => d.height() as i64 }, d.as_raw().clone());
                    let _ = img.compress();
                    let name = format!("W{i}x{n}");
                    things.set(name.clone(), doc.add_object(img));
                    let dw = d.width() as f32 * k;
                    ops.push_str(&format!("q {dw:.2} 0 0 {:.2} {:.2} {:.2} cm /{name} Do Q\n", d.height() as f32 * k, if beside { tx } else { tx + (room - dw) / 2.0 }, at - size * 0.2));
                }
            }
        }
        let content = doc.add_object(Stream::new(dictionary! {}, ops.into_bytes()));
        pages.push(doc.add_object(dictionary! {
            "Type" => "Page", "Parent" => tree, "Contents" => content,
            "MediaBox" => vec![0.into(), 0.into(), Object::Real(595.276), Object::Real(H as f64)],
            "Resources" => dictionary! { "XObject" => things, "Font" => dictionary! { "F1" => font } },
        }).into());
    }
    let count = pages.len() as i64;
    doc.objects.insert(tree, Object::Dictionary(dictionary! { "Type" => "Pages", "Kids" => pages, "Count" => count }));
    let root = doc.add_object(dictionary! { "Type" => "Catalog", "Pages" => tree });
    doc.trailer.set("Root", root);
    let mut out = Vec::new();
    doc.save_to(&mut out)?;
    Ok(out)
}
/// The words in at most `most` lines that fit; the last one ends with … when something is left over.
fn broken(words: &str, room: f32, size: f32, most: usize) -> Vec<String> {
    let wide = |t: &str| crate::pdf_studio::helvetica_bold_width(t, size);
    let mut out: Vec<String> = Vec::new();
    let mut line = String::new();
    let mut left: std::collections::VecDeque<String> = words.split(' ').map(str::to_string).collect();
    while let Some(w) = left.pop_front() {
        let next = if line.is_empty() { w.clone() } else { format!("{line} {w}") };
        if wide(&next) <= room {
            line = next;
            continue;
        }
        if line.is_empty() {
            // One word that is too long, like an address, is cut where the line ends.
            let mut cut = 0;
            for (i, c) in w.char_indices() {
                if wide(&w[..i + c.len_utf8()]) > room {
                    break;
                }
                cut = i + c.len_utf8();
            }
            let cut = if cut == 0 { w.chars().next().map_or(0, char::len_utf8) } else { cut };
            line = w[..cut].to_string();
            if cut < w.len() {
                left.push_front(w[cut..].to_string());
            }
        } else {
            left.push_front(w);
        }
        if out.len() + 1 == most {
            while !line.is_empty() && wide(&format!("{line}…")) > room {
                line.pop();
            }
            out.push(format!("{line}…"));
            return out;
        }
        out.push(std::mem::take(&mut line));
    }
    if !line.is_empty() {
        out.push(line);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn it_counts_up() {
        assert_eq!(count_up("{A..B}-{08..10}").unwrap(), ["A-08", "A-09", "A-10", "B-08", "B-09", "B-10"]);
        assert_eq!(count_up("Porta {nord, sud}").unwrap(), ["Porta nord", "Porta sud"]);
        assert_eq!(count_up("{0..20..10}").unwrap(), ["0", "10", "20"]);
        assert_eq!(count_up("{3..1}").unwrap(), ["3", "2", "1"]);
        assert_eq!(count_up("uno solo").unwrap(), ["uno solo"]);
        for bad in ["{1..", "{a..Z}", "{1..x}", "{1..9..0}", "{}", "{1..100000}", "{1..999}{1..999}"] { assert!(count_up(bad).is_err(), "{bad}"); }
    }

    #[test]
    fn a_list_becomes_labels_that_can_be_read() {
        let d = tempfile::tempdir().unwrap();
        let qr = QrStudioManager::new(crate::db::Database::open(&d.path().join("t.db")).unwrap());
        let look = json!({ "qr_type": "text", "fg_color": "#0F172A", "bg_color": "#FFFFFF", "style": "rounded", "size_px": 512 });
        let mut items: Vec<Value> = count_up("Corsia {A..B} campata {01..15}").unwrap().iter().map(|t| json!({ "text": t, "label": t })).collect();
        items.push(json!({ "qr_type": "barcode", "bars": { "kind": "ean13", "value": "4006381333931", "words": true }, "label": "4006381333931" }));
        items.push(json!({ "text": "", "label": "vuota" }));
        items.push(json!({ "text": "カフェ", "label": "カフェ" }));
        let run = |out: &str, sheet: Option<Sheet>| {
            let m = Many::default();
            m.start(qr.clone(), Ask { look: look.clone(), items: items.clone(), out: out.into(), sheet, name: "Scaffali: 1".into() }, d.path().join("out")).unwrap();
            let t = std::time::Instant::now();
            while m.state()["running"] == true { assert!(t.elapsed().as_secs() < 90); std::thread::sleep(std::time::Duration::from_millis(30)); }
            m.state()
        };
        let s = run("png", None);
        assert_eq!((s["made"].as_u64(), s["wrong_count"].as_u64(), s["wrong"][0]["at"].as_u64(), s["done"].as_u64()), (Some(32), Some(1), Some(32), Some(33)), "{s}");
        let z = zip::ZipArchive::new(std::fs::File::open(s["path"].as_str().unwrap()).unwrap()).unwrap();
        assert_eq!(z.len(), 32);
        let paper = |cols, rows, wide, high| Sheet { cols, rows, wide, high, left: (210.0 - cols as f32 * wide) / 2.0, top: (297.0 - rows as f32 * high) / 2.0, gap_x: 0.0, gap_y: 0.0, words: true, cut: true, skip: 2 };
        let s = run("sheet", Some(paper(3, 8, 70.0, 37.0)));
        let file = s["path"].as_str().unwrap().to_string();
        assert!(std::path::Path::new(&file).file_name().is_some_and(|n| n.to_string_lossy().ends_with(".pdf") && !n.to_string_lossy().contains(':')), "{file}");
        // Two fields are left out on the first sheet: 34 fields are two pages of 24.
        assert_eq!(lopdf::Document::load(&file).unwrap().get_pages().len(), 2);
        assert!(Many::default().start(qr.clone(), Ask { look: look.clone(), items: items.clone(), out: "sheet".into(), sheet: Some(paper(4, 8, 70.0, 37.0)), name: String::new() }, d.path().into()).is_err());
        assert_eq!(broken("Magazzino centrale corsia A", 60.0, 9.0, 2).len(), 2);
        assert!(broken("https://example.com/una/pagina/molto/lunga", 60.0, 9.0, 3).iter().all(|l| crate::pdf_studio::helvetica_bold_width(l, 9.0) <= 60.0));
    }

    #[test]
    fn a_table_gives_its_rows() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("elenco.csv");
        std::fs::write(&p, "Nome;Telefono\nAnna Conti;+39 333 1\n\nLuca Rossi;+39 333 2\n").unwrap();
        assert_eq!(table(&p).unwrap(), [["Nome", "Telefono"], ["Anna Conti", "+39 333 1"], ["Luca Rossi", "+39 333 2"]]);
    }
}
