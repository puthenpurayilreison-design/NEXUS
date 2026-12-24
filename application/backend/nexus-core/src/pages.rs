//! A text with headings, lists, tables and code (Markdown, as NEXUS AI writes it) as a Word file or a PDF: for a
//! conversation, the questions of Study, a report.

use crate::error::{NexusError, NexusResult};
use printpdf::{
    Actions, BorderArray, BuiltinFont, Color, LinkAnnotation, Mm, Op, PaintMode, ParsedFont, PdfDocument, PdfFontHandle, PdfPage, PdfSaveOptions, Point, Pt, Rect, Rgb, TextItem,
};
use std::collections::HashMap;
use std::io::Write;
use std::path::Path;

fn bad(e: impl std::fmt::Display) -> NexusError {
    NexusError::Conversion(e.to_string())
}

/// Some letters that look the same.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Span {
    pub text: String,
    pub bold: bool,
    pub slanted: bool,
    pub code: bool,
    pub link: Option<String>,
}
#[derive(Debug, Clone, PartialEq)]
pub enum Block {
    Head(u8, Vec<Span>),
    Text(Vec<Span>),
    /// `mark` is empty for a dot, otherwise the number.
    Item { deep: u8, mark: String, text: Vec<Span> },
    Code(String),
    Quote(Vec<Span>),
    Table(Vec<Vec<Vec<Span>>>),
    Line,
}

/* ---------------------------------------------------------------- reading Markdown */

const SIGNS: &[(&str, &str)] = &[
    ("\\rightarrow", "→"), ("\\Rightarrow", "⇒"), ("\\leftarrow", "←"), ("\\times", "×"), ("\\cdot", "·"), ("\\div", "÷"), ("\\pm", "±"), ("\\approx", "≈"), ("\\neq", "≠"),
    ("\\leq", "≤"), ("\\geq", "≥"), ("\\infty", "∞"), ("\\sum", "∑"), ("\\prod", "∏"), ("\\int", "∫"), ("\\alpha", "α"), ("\\beta", "β"), ("\\gamma", "γ"), ("\\delta", "δ"),
    ("\\theta", "θ"), ("\\lambda", "λ"), ("\\mu", "μ"), ("\\pi", "π"), ("\\rho", "ρ"), ("\\sigma", "σ"), ("\\phi", "φ"), ("\\omega", "ω"), ("\\Delta", "Δ"), ("\\Omega", "Ω"),
    ("\\le", "≤"), ("\\ge", "≥"), ("\\to", "→"), ("\\circ", "°"), ("\\%", "%"), ("\\,", " "), ("\\;", " "), ("\\!", ""), ("\\left", ""), ("\\right", ""),
];
/// A formula without its commands: `\frac{a}{b}` is `(a)/(b)`.
fn formula(s: &str) -> String {
    use regex::Regex;
    use std::sync::LazyLock;
    static FRAC: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\\[dt]?frac\{([^{}]+)\}\{([^{}]+)\}").unwrap());
    static WORDS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\\(?:text|mathrm|mathbf|operatorname)\{([^{}]*)\}").unwrap());
    static ROOT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\\sqrt\{([^{}]+)\}").unwrap());
    static UP: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\^\{?([0-9n+\-]+)\}?").unwrap());
    static DOWN: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"_\{?([0-9]+)\}?").unwrap());
    let mut s = WORDS.replace_all(s.trim(), "$1").into_owned();
    for _ in 0..4 {
        s = ROOT.replace_all(&FRAC.replace_all(&s, |c: &regex::Captures| {
            let side = |t: &str| if t.trim().contains([' ', '+', '-', '*', '/']) { format!("({})", t.trim()) } else { t.trim().to_string() };
            format!("{}/{}", side(&c[1]), side(&c[2]))
        }), "√($1)").into_owned();
    }
    for (a, b) in SIGNS {
        s = s.replace(a, b);
    }
    let raise = |t: &str, from: &str, to: &str| t.chars().map(|c| from.chars().position(|x| x == c).and_then(|i| to.chars().nth(i)).unwrap_or(c)).collect::<String>();
    let s = UP.replace_all(&s, |c: &regex::Captures| raise(&c[1], "0123456789n+-", "⁰¹²³⁴⁵⁶⁷⁸⁹ⁿ⁺⁻"));
    let s = DOWN.replace_all(&s, |c: &regex::Captures| raise(&c[1], "0123456789", "₀₁₂₃₄₅₆₇₈₉"));
    s.replace(['{', '}'], "").split_whitespace().collect::<Vec<_>>().join(" ")
}

fn spans(text: &str) -> Vec<Span> {
    let c: Vec<char> = text.chars().collect();
    let (mut out, mut now) = (Vec::new(), Span::default());
    let find = |from: usize, what: &str| -> Option<usize> {
        let w: Vec<char> = what.chars().collect();
        (from..=c.len().checked_sub(w.len())?).find(|i| c[*i..*i + w.len()] == w[..])
    };
    let push = |out: &mut Vec<Span>, now: &mut Span| {
        if !now.text.is_empty() {
            out.push(now.clone());
            now.text.clear();
        }
    };
    let take = |a: usize, b: usize| c[a..b].iter().collect::<String>();
    let mut i = 0;
    while i < c.len() {
        let two = c.get(i + 1).copied().unwrap_or(' ');
        // Signs inside a word (`snake_case`, `2*3*4`) mean themselves.
        let opens = |n: usize| !c.get(i + n).is_none_or(|x| x.is_whitespace()) && (c[i] == '*' || i == 0 || !c[i - 1].is_alphanumeric());
        let closes = |n: usize| i > 0 && !c[i - 1].is_whitespace() && (c[i] == '*' || c.get(i + n).is_none_or(|x| !x.is_alphanumeric()));
        match c[i] {
            '*' if i > 0 && c[i - 1].is_ascii_digit() && two.is_ascii_digit() => {
                now.text.push('*');
                i += 1;
            }
            '\\' if two.is_ascii_punctuation() && !matches!(two, '(' | '[') => {
                now.text.push(two);
                i += 2;
            }
            '\\' if two == '(' && find(i + 2, "\\)").is_some() => {
                let e = find(i + 2, "\\)").unwrap_or(c.len());
                now.text.push_str(&formula(&take(i + 2, e)));
                i = e + 2;
            }
            '$' if two != '$' && !two.is_whitespace() && find(i + 1, "$").is_some_and(|e| e > i + 1 && !c[e - 1].is_whitespace() && c.get(e + 1).is_none_or(|x| !x.is_ascii_digit())) => {
                let e = find(i + 1, "$").unwrap_or(c.len());
                now.text.push_str(&formula(&take(i + 1, e)));
                i = e + 1;
            }
            '`' if find(i + 1, "`").is_some_and(|e| e > i + 1) => {
                let e = find(i + 1, "`").unwrap_or(c.len());
                push(&mut out, &mut now);
                out.push(Span { text: take(i + 1, e), code: true, ..now.clone() });
                i = e + 1;
            }
            '*' | '_' if two == c[i] && (if now.bold { closes(2) } else { opens(2) }) => {
                push(&mut out, &mut now);
                now.bold = !now.bold;
                i += 2;
            }
            '*' | '_' if two != c[i] && (if now.slanted { closes(1) } else { opens(1) && find(i + 1, &c[i].to_string()).is_some() }) => {
                push(&mut out, &mut now);
                now.slanted = !now.slanted;
                i += 1;
            }
            '~' if two == '~' => i += 2,
            '!' if two == '[' => i += 1,
            '[' => {
                let end = find(i + 1, "](").and_then(|m| find(m + 2, ")").map(|e| (m, e)));
                if let Some((m, e)) = end.filter(|(m, _)| !c[i + 1..*m].contains(&'\n')) {
                    push(&mut out, &mut now);
                    let to = take(m + 2, e).split_whitespace().next().unwrap_or("").to_string();
                    let words = take(i + 1, m);
                    let safe = to.starts_with("https://") || to.starts_with("http://") || to.starts_with("mailto:");
                    out.push(Span { text: if words.is_empty() { to.clone() } else { words }, link: safe.then_some(to), ..now.clone() });
                    i = e + 1;
                } else {
                    now.text.push('[');
                    i += 1;
                }
            }
            x => {
                now.text.push(x);
                i += 1;
            }
        }
    }
    push(&mut out, &mut now);
    out
}

fn cells(row: &str) -> Vec<Vec<Span>> {
    let r = row.trim().trim_start_matches('|');
    let r = r.strip_suffix('|').unwrap_or(r);
    r.replace("\\|", "\u{1}").split('|').map(|c| spans(&c.trim().replace('\u{1}', "|").replace("<br>", " "))).collect()
}

pub fn markdown(text: &str) -> Vec<Block> {
    let lines: Vec<&str> = text.lines().collect();
    let (mut out, mut para, mut i) = (Vec::new(), Vec::<String>::new(), 0);
    let end = |out: &mut Vec<Block>, para: &mut Vec<String>| {
        if !para.is_empty() {
            out.push(Block::Text(spans(&para.join(" "))));
            para.clear();
        }
    };
    let is_rule = |r: &str| r.contains('-') && r.contains('|') && r.chars().all(|c| matches!(c, '|' | '-' | ':' | ' '));
    while i < lines.len() {
        let l = lines[i];
        let t = l.trim();
        if let Some(fence) = ["```", "~~~"].into_iter().find(|f| t.starts_with(f)) {
            end(&mut out, &mut para);
            let from = i + 1;
            i = (from..lines.len()).find(|k| lines[*k].trim().starts_with(fence)).unwrap_or(lines.len());
            out.push(Block::Code(lines[from..i].join("\n")));
        } else if t == "$$" || t == "\\[" || ((t.starts_with("$$") && t.ends_with("$$") && t.len() > 4) || (t.starts_with("\\[") && t.ends_with("\\]"))) {
            end(&mut out, &mut para);
            let mut all = t.trim_start_matches("$$").trim_start_matches("\\[").trim_end_matches("$$").trim_end_matches("\\]").to_string();
            if t.len() == 2 {
                let from = i + 1;
                i = (from..lines.len()).find(|k| matches!(lines[*k].trim(), "$$" | "\\]")).unwrap_or(lines.len());
                all = lines[from..i].join(" ");
            }
            out.push(Block::Item { deep: 0, mark: " ".into(), text: vec![Span { text: formula(&all), ..Default::default() }] });
        } else if t.is_empty() {
            end(&mut out, &mut para);
        } else if t.starts_with('#') && t.trim_start_matches('#').starts_with(' ') && t.len() - t.trim_start_matches('#').len() <= 6 {
            end(&mut out, &mut para);
            let deep = t.len() - t.trim_start_matches('#').len();
            out.push(Block::Head(deep as u8, spans(t.trim_start_matches('#').trim().trim_end_matches('#').trim())));
        } else if t.len() >= 3 && ["---", "***", "___"].iter().any(|r| t.replace(' ', "").starts_with(r)) && t.chars().all(|c| matches!(c, '-' | '*' | '_' | ' ')) {
            end(&mut out, &mut para);
            out.push(Block::Line);
        } else if t.contains('|') && lines.get(i + 1).is_some_and(|n| is_rule(n.trim())) {
            end(&mut out, &mut para);
            let mut rows = vec![cells(t)];
            i += 2;
            while i < lines.len() && lines[i].contains('|') && !lines[i].trim().is_empty() {
                rows.push(cells(lines[i]));
                i += 1;
            }
            out.push(Block::Table(rows));
            continue;
        } else if let Some(q) = t.strip_prefix('>') {
            end(&mut out, &mut para);
            out.push(Block::Quote(spans(q.trim())));
        } else {
            let deep = (l.len() - l.trim_start().len()) / 2;
            let number = t.split_once(['.', ')']).filter(|(n, r)| !n.is_empty() && n.len() <= 3 && n.bytes().all(|b| b.is_ascii_digit()) && r.starts_with(' '));
            if let Some(r) = ["- ", "* ", "+ ", "• "].iter().find_map(|m| t.strip_prefix(m)) {
                end(&mut out, &mut para);
                out.push(Block::Item { deep: deep.min(4) as u8, mark: String::new(), text: spans(r.trim()) });
            } else if let Some((n, r)) = number {
                end(&mut out, &mut para);
                out.push(Block::Item { deep: deep.min(4) as u8, mark: format!("{n}."), text: spans(r.trim()) });
            } else {
                para.push(t.to_string());
            }
        }
        i += 1;
    }
    end(&mut out, &mut para);
    out
}

/* ---------------------------------------------------------------- Word */

fn xml(s: &str) -> String {
    crate::documents::xml_text(s)
}

struct Word {
    links: Vec<String>,
}
impl Word {
    fn runs(&mut self, list: &[Span], bold: bool) -> String {
        list.iter()
            .map(|s| {
                let look = [
                    (s.bold || bold).then_some("<w:b/>"),
                    s.slanted.then_some("<w:i/>"),
                    s.code.then_some("<w:rFonts w:ascii=\"Consolas\" w:hAnsi=\"Consolas\" w:cs=\"Consolas\"/><w:shd w:val=\"clear\" w:color=\"auto\" w:fill=\"F2F2F4\"/>"),
                    s.link.is_some().then_some("<w:color w:val=\"0066CC\"/><w:u w:val=\"single\"/>"),
                ]
                .into_iter()
                .flatten()
                .collect::<String>();
                // Word wants the font before the weight.
                let look = if s.code && (s.bold || bold || s.slanted) { look.replacen("<w:b/>", "", 1).replacen("<w:i/>", "", 1).replacen("<w:shd", &format!("{}{}<w:shd", if s.bold || bold { "<w:b/>" } else { "" }, if s.slanted { "<w:i/>" } else { "" }), 1) } else { look };
                let run = format!("<w:r><w:rPr>{look}</w:rPr><w:t xml:space=\"preserve\">{}</w:t></w:r>", xml(&s.text));
                match &s.link {
                    Some(to) => {
                        self.links.push(to.clone());
                        format!("<w:hyperlink r:id=\"rLink{}\">{run}</w:hyperlink>", self.links.len())
                    }
                    None => run,
                }
            })
            .collect()
    }
    fn block(&mut self, b: &Block) -> String {
        match b {
            Block::Head(n, t) => format!("<w:p><w:pPr><w:pStyle w:val=\"Heading{}\"/></w:pPr>{}</w:p>", (*n).clamp(1, 3), self.runs(t, false)),
            Block::Text(t) => format!("<w:p>{}</w:p>", self.runs(t, false)),
            Block::Quote(t) => format!("<w:p><w:pPr><w:pBdr><w:left w:val=\"single\" w:sz=\"18\" w:space=\"10\" w:color=\"C9CDD6\"/></w:pBdr><w:ind w:left=\"284\"/></w:pPr>{}</w:p>", self.runs(t, false)),
            Block::Item { deep, mark, text } => {
                let left = 340 + 340 * i32::from(*deep);
                let sign = if mark.is_empty() { if deep % 2 == 0 { "•" } else { "–" } } else { mark.trim() };
                format!(
                    "<w:p><w:pPr><w:tabs><w:tab w:val=\"left\" w:pos=\"{left}\"/></w:tabs><w:spacing w:after=\"60\"/><w:ind w:left=\"{left}\" w:hanging=\"340\"/></w:pPr><w:r><w:t xml:space=\"preserve\">{sign}</w:t><w:tab/></w:r>{}</w:p>",
                    self.runs(text, false)
                )
            }
            Block::Code(t) => t
                .lines()
                .map(|l| format!("<w:p><w:pPr><w:pStyle w:val=\"Code\"/></w:pPr><w:r><w:t xml:space=\"preserve\">{}</w:t></w:r></w:p>", xml(&l.replace('\t', "    "))))
                .collect::<String>()
                + "<w:p/>",
            Block::Line => "<w:p><w:pPr><w:pBdr><w:bottom w:val=\"single\" w:sz=\"4\" w:space=\"1\" w:color=\"D5D8DF\"/></w:pBdr></w:pPr></w:p>".into(),
            Block::Table(rows) => {
                let cols = rows.iter().map(Vec::len).max().unwrap_or(1).max(1);
                let edge = ["top", "left", "bottom", "right", "insideH", "insideV"].map(|s| format!("<w:{s} w:val=\"single\" w:sz=\"4\" w:space=\"0\" w:color=\"D5D8DF\"/>")).concat();
                let mut o = format!(
                    "<w:tbl><w:tblPr><w:tblW w:w=\"5000\" w:type=\"pct\"/><w:tblBorders>{edge}</w:tblBorders><w:tblCellMar><w:top w:w=\"60\" w:type=\"dxa\"/><w:left w:w=\"100\" w:type=\"dxa\"/><w:bottom w:w=\"60\" w:type=\"dxa\"/><w:right w:w=\"100\" w:type=\"dxa\"/></w:tblCellMar></w:tblPr><w:tblGrid>{}</w:tblGrid>",
                    "<w:gridCol/>".repeat(cols)
                );
                for (i, r) in rows.iter().enumerate() {
                    o += "<w:tr>";
                    for c in 0..cols {
                        let shade = if i == 0 { "<w:tcPr><w:shd w:val=\"clear\" w:color=\"auto\" w:fill=\"F2F4F8\"/></w:tcPr>" } else { "" };
                        o += &format!("<w:tc>{shade}<w:p><w:pPr><w:spacing w:after=\"0\"/></w:pPr>{}</w:p></w:tc>", r.get(c).map_or(String::new(), |t| self.runs(t, i == 0)));
                    }
                    o += "</w:tr>";
                }
                o + "</w:tbl><w:p/>"
            }
        }
    }
}

pub fn docx(title: &str, blocks: &[Block], dst: &Path) -> NexusResult<()> {
    let mut w = Word { links: vec![] };
    let body: String = blocks.iter().map(|b| w.block(b)).collect();
    let rels: String = w.links.iter().enumerate().map(|(i, l)| format!("<Relationship Id=\"rLink{}\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink\" Target=\"{}\" TargetMode=\"External\"/>", i + 1, xml(l).replace('"', "&quot;"))).collect();
    let head = |id: &str, name: &str, size: u32, before: u32| {
        format!("<w:style w:type=\"paragraph\" w:styleId=\"{id}\"><w:name w:val=\"{name}\"/><w:basedOn w:val=\"Normal\"/><w:next w:val=\"Normal\"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before=\"{before}\" w:after=\"100\"/><w:outlineLvl w:val=\"{}\"/></w:pPr><w:rPr><w:b/><w:sz w:val=\"{size}\"/></w:rPr></w:style>", id.as_bytes()[7] - b'1')
    };
    let styles = format!(
        "<w:styles xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii=\"Calibri\" w:hAnsi=\"Calibri\" w:cs=\"Calibri\" w:eastAsia=\"Calibri\"/><w:sz w:val=\"22\"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after=\"120\" w:line=\"276\" w:lineRule=\"auto\"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type=\"paragraph\" w:default=\"1\" w:styleId=\"Normal\"><w:name w:val=\"Normal\"/><w:qFormat/></w:style>{}{}{}<w:style w:type=\"paragraph\" w:styleId=\"Code\"><w:name w:val=\"Code\"/><w:basedOn w:val=\"Normal\"/><w:pPr><w:shd w:val=\"clear\" w:color=\"auto\" w:fill=\"F4F5F8\"/><w:spacing w:after=\"0\" w:line=\"240\" w:lineRule=\"auto\"/></w:pPr><w:rPr><w:rFonts w:ascii=\"Consolas\" w:hAnsi=\"Consolas\" w:cs=\"Consolas\"/><w:sz w:val=\"19\"/></w:rPr></w:style></w:styles>",
        head("Heading1", "heading 1", 34, 320), head("Heading2", "heading 2", 28, 280), head("Heading3", "heading 3", 24, 220)
    );
    const R: &str = "http://schemas.openxmlformats.org/package/2006/relationships";
    const O: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    const T: &str = "application/vnd.openxmlformats-officedocument.wordprocessingml";
    let mut zip = zip::ZipWriter::new(std::fs::File::create(dst)?);
    let how = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    for (name, text) in [
        ("[Content_Types].xml", format!("<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/><Override PartName=\"/word/document.xml\" ContentType=\"{T}.document.main+xml\"/><Override PartName=\"/word/styles.xml\" ContentType=\"{T}.styles+xml\"/><Override PartName=\"/docProps/core.xml\" ContentType=\"application/vnd.openxmlformats-package.core-properties+xml\"/></Types>")),
        ("_rels/.rels", format!("<Relationships xmlns=\"{R}\"><Relationship Id=\"rId1\" Type=\"{O}/officeDocument\" Target=\"word/document.xml\"/><Relationship Id=\"rId2\" Type=\"http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties\" Target=\"docProps/core.xml\"/></Relationships>")),
        ("docProps/core.xml", format!("<cp:coreProperties xmlns:cp=\"http://schemas.openxmlformats.org/package/2006/metadata/core-properties\" xmlns:dc=\"http://purl.org/dc/elements/1.1/\"><dc:title>{}</dc:title></cp:coreProperties>", xml(title))),
        ("word/_rels/document.xml.rels", format!("<Relationships xmlns=\"{R}\"><Relationship Id=\"rId1\" Type=\"{O}/styles\" Target=\"styles.xml\"/>{rels}</Relationships>")),
        ("word/styles.xml", styles),
        ("word/document.xml", format!("<w:document xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\" xmlns:r=\"{O}\"><w:body>{body}<w:sectPr><w:pgSz w:w=\"11906\" w:h=\"16838\"/><w:pgMar w:top=\"1134\" w:right=\"1134\" w:bottom=\"1134\" w:left=\"1134\"/></w:sectPr></w:body></w:document>")),
    ] {
        zip.start_file(name, how).map_err(bad)?;
        zip.write_all(b"<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n")?;
        zip.write_all(text.as_bytes())?;
    }
    zip.finish().map_err(bad)?;
    Ok(())
}

/* ---------------------------------------------------------------- PDF */

/// Plain, bold, code.
const LOOKS: usize = 3;
struct Fonts {
    hand: Vec<PdfFontHandle>,
    wide: Vec<HashMap<char, f32>>,
}
impl Fonts {
    /// The fonts every reader has when they are enough, otherwise the ones of this computer.
    fn new(doc: &mut PdfDocument, text: &str) -> NexusResult<Fonts> {
        let mut need: Vec<char> = text.chars().filter(|c| !c.is_control()).chain(" .0123456789•–".chars()).collect();
        need.sort_unstable();
        need.dedup();
        if need.iter().all(|c| crate::documents::built_in(*c)) {
            let wide = |bold: bool| need.iter().map(|c| (*c, crate::documents::helvetica(*c) * if bold { 1.06 } else { 1.0 })).collect();
            return Ok(Fonts {
                hand: [BuiltinFont::Helvetica, BuiltinFont::HelveticaBold, BuiltinFont::Courier].map(PdfFontHandle::Builtin).to_vec(),
                wide: vec![wide(false), wide(true), need.iter().map(|c| (*c, 600.0)).collect()],
            });
        }
        let (mut hand, mut wide) = (vec![], vec![]);
        for look in 0..LOOKS {
            let f = crate::documents::system_font_like(text, look == 1, look == 2).or_else(|| crate::documents::system_font_like(text, false, false)).ok_or_else(|| {
                NexusError::Conversion("No font on this computer has every letter of this text. Save it as a Word file instead.".into())
            })?;
            let parsed = ParsedFont::from_bytes(&f.data, 0, &mut Vec::new()).ok_or_else(|| NexusError::Conversion("The font of this text cannot be read.".into()))?;
            hand.push(PdfFontHandle::External(doc.add_font(&parsed)));
            wide.push(f.width);
        }
        Ok(Fonts { hand, wide })
    }
}

const PAGE: (f32, f32) = (595.28, 841.89);
const EDGE: f32 = 54.0;

/// One printed line: pieces with their place, look, size, colour, link.
struct Piece {
    x: f32,
    text: String,
    look: usize,
    link: Option<String>,
    wide: f32,
}
struct Paper<'a> {
    fonts: &'a Fonts,
    pages: Vec<Vec<Op>>,
    y: f32,
}
type Tint = (f32, f32, f32);
const INK: Tint = (0.11, 0.12, 0.15);

impl Paper<'_> {
    fn wide(&self, s: &str, look: usize, size: f32) -> f32 {
        s.chars().map(|c| self.fonts.wide[look].get(&c).copied().unwrap_or(500.0)).sum::<f32>() / 1000.0 * size
    }
    fn room(&mut self, high: f32) {
        if self.y - high < EDGE + 14.0 {
            self.pages.push(vec![]);
            self.y = PAGE.1 - EDGE;
        }
    }
    fn paint(&mut self, x: f32, y: f32, w: f32, h: f32, tint: Tint) {
        let r = Rect { x: Pt(x), y: Pt(y), width: Pt(w), height: Pt(h), mode: Some(PaintMode::Fill), winding_order: None };
        self.ops().extend([Op::SaveGraphicsState, Op::SetFillColor { col: Color::Rgb(Rgb { r: tint.0, g: tint.1, b: tint.2, icc_profile: None }) }, Op::DrawRectangle { rectangle: r }, Op::RestoreGraphicsState]);
    }
    fn ops(&mut self) -> &mut Vec<Op> {
        self.pages.last_mut().expect("there is always a page")
    }
    /// The spans broken into lines no wider than `room`.
    fn lines(&self, list: &[Span], size: f32, room: f32, bold: bool) -> Vec<Vec<Piece>> {
        let (mut out, mut line, mut x) = (vec![], Vec::<Piece>::new(), 0.0f32);
        for s in list {
            let look = if s.code { 2 } else { usize::from(s.bold || bold) };
            let size = if s.code { size * 0.93 } else { size };
            for word in s.text.split_inclusive(' ') {
                let mut word: String = word.chars().filter(|c| !c.is_control()).collect();
                let bare = self.wide(word.trim_end(), look, size);
                if x > 0.0 && x + bare > room {
                    out.push(std::mem::take(&mut line));
                    x = 0.0;
                }
                // Longer than the page: cut where it ends.
                while self.wide(word.trim_end(), look, size) > room && word.chars().count() > 1 {
                    let mut n = 0;
                    let mut w = 0.0;
                    for c in word.chars() {
                        w += self.wide(&c.to_string(), look, size);
                        if w > room {
                            break;
                        }
                        n += 1;
                    }
                    let rest: String = word.chars().skip(n.max(1)).collect();
                    let part: String = word.chars().take(n.max(1)).collect();
                    out.push(vec![Piece { x: 0.0, wide: self.wide(&part, look, size), text: part, look, link: s.link.clone() }]);
                    word = rest;
                }
                let w = self.wide(&word, look, size);
                match line.last_mut().filter(|p| p.look == look && p.link == s.link) {
                    Some(p) => {
                        p.text.push_str(&word);
                        p.wide += w;
                    }
                    None => line.push(Piece { x, text: word, look, link: s.link.clone(), wide: w }),
                }
                x += w;
            }
        }
        if !line.is_empty() || out.is_empty() {
            out.push(line);
        }
        out
    }
    fn put(&mut self, line: &[Piece], x: f32, y: f32, size: f32, tint: Tint) {
        for p in line {
            let text = p.text.trim_end().to_string();
            if text.is_empty() {
                continue;
            }
            let size = if p.look == 2 { size * 0.93 } else { size };
            let tint = if p.link.is_some() { (0.0, 0.4, 0.8) } else { tint };
            let font = self.fonts.hand[p.look].clone();
            self.ops().extend([
                Op::StartTextSection,
                Op::SetFillColor { col: Color::Rgb(Rgb { r: tint.0, g: tint.1, b: tint.2, icc_profile: None }) },
                Op::SetFont { font, size: Pt(size) },
                Op::SetTextCursor { pos: Point { x: Pt(x + p.x), y: Pt(y) } },
                Op::ShowText { items: vec![TextItem::Text(text)] },
                Op::EndTextSection,
            ]);
            if let Some(to) = &p.link {
                let link = LinkAnnotation::new(Rect::from_xywh(Pt(x + p.x), Pt(y - 2.0), Pt(p.wide), Pt(size + 3.0)), Actions::uri(to.clone()), Some(BorderArray::Solid([0.0, 0.0, 0.0])), None, None);
                self.ops().push(Op::LinkAnnotation { link });
            }
        }
    }
    fn flow(&mut self, list: &[Span], size: f32, left: f32, bold: bool, tint: Tint) {
        let step = size * 1.42;
        for l in self.lines(list, size, PAGE.0 - 2.0 * EDGE - left, bold) {
            self.room(step);
            self.y -= step;
            let y = self.y;
            self.put(&l, EDGE + left, y, size, tint);
        }
    }
    fn table(&mut self, rows: &[Vec<Vec<Span>>]) {
        let cols = rows.iter().map(Vec::len).max().unwrap_or(1).max(1);
        let size = 9.6;
        let all = PAGE.0 - 2.0 * EDGE;
        // As wide as what is in them, within what the page has.
        let want: Vec<f32> = (0..cols).map(|c| rows.iter().filter_map(|r| r.get(c)).map(|t| self.wide(&t.iter().map(|s| s.text.as_str()).collect::<String>(), 1, size)).fold(24.0, f32::max).min(all * 0.6) + 14.0).collect();
        let k = all / want.iter().sum::<f32>();
        let wide: Vec<f32> = want.iter().map(|w| w * k).collect();
        self.y -= 5.0;
        for (i, r) in rows.iter().enumerate() {
            let set: Vec<Vec<Vec<Piece>>> = (0..cols).map(|c| self.lines(r.get(c).map_or(&[][..], Vec::as_slice), size, wide[c] - 12.0, i == 0)).collect();
            let high = set.iter().map(Vec::len).max().unwrap_or(1) as f32 * size * 1.36 + 9.0;
            self.room(high.min(PAGE.1 - 2.0 * EDGE - 20.0));
            let top = self.y;
            if i == 0 {
                self.paint(EDGE, top - high, all, high, (0.95, 0.955, 0.97));
            }
            let mut x = EDGE;
            for (c, lines) in set.iter().enumerate() {
                for (n, l) in lines.iter().enumerate() {
                    self.put(l, x + 6.0, top - 5.0 - size - n as f32 * size * 1.36, size, INK);
                }
                x += wide[c];
            }
            self.y = top - high;
            let y = self.y;
            self.paint(EDGE, y, all, 0.5, (0.83, 0.84, 0.87));
        }
        self.y -= 10.0;
    }
}

/// Emoji are pictures in a colour font: better without them than no file. The answer says so.
pub fn pdf(title: &str, blocks: &[Block], dst: &Path) -> NexusResult<Option<String>> {
    let picture = |c: char| matches!(c as u32, 0x1F000..=0x1FAFF | 0x2600..=0x27BF | 0xFE00..=0xFE0F | 0x200D | 0x20E3 | 0xE0000..=0xE007F) && !crate::documents::built_in(c);
    let clean = |s: &str| s.chars().filter(|c| !picture(*c)).collect::<String>().replace('\t', "    ");
    let mut lost = false;
    let mut all = title.to_string();
    let mut tidy = |list: &[Span]| -> Vec<Span> {
        list.iter()
            .map(|s| {
                lost |= s.text.chars().any(picture);
                let text = clean(&s.text);
                all.push_str(&text);
                Span { text, ..s.clone() }
            })
            .collect()
    };
    let blocks: Vec<Block> = blocks
        .iter()
        .map(|b| match b {
            Block::Head(n, t) => Block::Head(*n, tidy(t)),
            Block::Text(t) => Block::Text(tidy(t)),
            Block::Quote(t) => Block::Quote(tidy(t)),
            Block::Item { deep, mark, text } => Block::Item { deep: *deep, mark: mark.clone(), text: tidy(text) },
            Block::Table(r) => Block::Table(r.iter().map(|r| r.iter().map(|c| tidy(c)).collect()).collect()),
            Block::Code(t) => Block::Code(t.lines().map(|l| tidy(&[Span { text: l.into(), ..Default::default() }]).remove(0).text).collect::<Vec<_>>().join("\n")),
            Block::Line => Block::Line,
        })
        .collect();
    if all.chars().any(crate::documents::needs_shaping) {
        return Err(NexusError::Conversion("This text uses a script whose letters join, which NEXUS cannot draw in a PDF. Save it as a Word file instead.".into()));
    }
    let mut doc = PdfDocument::new(title);
    let fonts = Fonts::new(&mut doc, &all)?;
    let mut p = Paper { fonts: &fonts, pages: vec![vec![]], y: PAGE.1 - EDGE };
    for (i, b) in blocks.iter().enumerate() {
        match b {
            Block::Head(n, t) => {
                let size = [21.0, 16.0, 13.0][usize::from((*n).clamp(1, 3)) - 1];
                p.y -= if i == 0 { 0.0 } else { size * 0.7 };
                // Never alone at the foot of a page.
                p.room(size * 1.42 + 40.0);
                p.flow(t, size, 0.0, true, INK);
                p.y -= 4.0;
            }
            Block::Text(t) => {
                p.flow(t, 10.8, 0.0, false, INK);
                p.y -= 6.0;
            }
            Block::Quote(t) => {
                let top = (p.pages.len(), p.y);
                p.flow(t, 10.8, 14.0, false, (0.33, 0.35, 0.4));
                if p.pages.len() == top.0 {
                    let y = p.y - 3.0;
                    p.paint(EDGE, y, 2.4, top.1 - y - 2.0, (0.78, 0.8, 0.85));
                }
                p.y -= 6.0;
            }
            Block::Item { deep, mark, text } => {
                let left = 16.0 + 16.0 * f32::from(*deep);
                p.room(10.8 * 1.42);
                let y = p.y - 10.8 * 1.42;
                let sign = if mark.is_empty() { if deep % 2 == 0 { "•" } else { "–" } } else { mark.trim() }.to_string();
                let w = p.wide(&sign, 0, 10.8);
                let at = if mark.is_empty() { left - 11.0 } else { left - 5.0 - w };
                p.put(&[Piece { x: 0.0, text: sign, look: 0, link: None, wide: w }], EDGE + at, y, 10.8, INK);
                p.flow(text, 10.8, left, false, INK);
                p.y -= 2.0;
            }
            Block::Code(t) => {
                let size = 9.0;
                let step = size * 1.4;
                p.y -= 3.0;
                for l in t.lines() {
                    for part in p.lines(&[Span { text: l.into(), code: true, ..Default::default() }], size / 0.93, PAGE.0 - 2.0 * EDGE - 16.0, false) {
                        p.room(step);
                        p.y -= step;
                        let y = p.y;
                        p.paint(EDGE, y - 3.6, PAGE.0 - 2.0 * EDGE, step + 0.3, (0.957, 0.962, 0.973));
                        p.put(&part, EDGE + 8.0, y, size / 0.93, INK);
                    }
                }
                p.y -= 12.0;
            }
            Block::Table(rows) => p.table(rows),
            Block::Line => {
                p.y -= 8.0;
                p.room(6.0);
                let y = p.y;
                p.paint(EDGE, y, PAGE.0 - 2.0 * EDGE, 0.6, (0.83, 0.84, 0.87));
                p.y -= 8.0;
            }
        }
    }
    let n = p.pages.len();
    if n > 1 {
        for i in 0..n {
            let text = format!("{} / {n}", i + 1);
            let w = p.wide(&text, 0, 8.5);
            let font = fonts.hand[0].clone();
            p.pages[i].extend([
                Op::StartTextSection,
                Op::SetFillColor { col: Color::Rgb(Rgb { r: 0.45, g: 0.47, b: 0.52, icc_profile: None }) },
                Op::SetFont { font, size: Pt(8.5) },
                Op::SetTextCursor { pos: Point { x: Pt((PAGE.0 - w) / 2.0), y: Pt(EDGE * 0.6) } },
                Op::ShowText { items: vec![TextItem::Text(text)] },
                Op::EndTextSection,
            ]);
        }
    }
    let size = (Mm::from(Pt(PAGE.0)), Mm::from(Pt(PAGE.1)));
    doc.with_pages(p.pages.into_iter().map(|ops| PdfPage::new(size.0, size.1, ops)).collect());
    std::fs::write(dst, doc.save(&PdfSaveOptions::default(), &mut Vec::new()))?;
    Ok(lost.then(|| "Emoji were left out: a PDF made here has no colour font.".into()))
}

/// `format` is docx, pdf or md. The remark, if something could not be carried over.
pub fn save(title: &str, text: &str, format: &str, dst: &Path) -> NexusResult<Option<String>> {
    match format {
        "docx" => docx(title, &markdown(text), dst).map(|()| None),
        "pdf" => pdf(title, &markdown(text), dst),
        "md" | "txt" => std::fs::write(dst, text).map(|()| None).map_err(Into::into),
        _ => Err(NexusError::Validation("Save it as Word, PDF or text.".into())),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const TEXT: &str = "# La logistica\n\nIl **trasporto** porta la merce dal *magazzino* al `cliente` e [costa](https://example.com/a?b=1&c=2).\nSeconda riga.\n\n## Unità di carico\n\n- Pallet EUR: 800 × 1200 mm\n  - pesa circa 25 kg\n- Container\n1. Primo\n2. Secondo\n\n| Tipo | Peso |\n|---|---:|\n| Pallet | 25 kg |\n| Cassa \\| box | 5 kg |\n\n```rust\nlet a_b = 1 < 2;\n\tprintln!(\"&\");\n```\n\n> Una citazione\n\n---\n\n$$\\frac{m}{V + 1} \\times 10^{3}$$\n\nIl prezzo è $5 e poi $7, la formula $x^2 \\leq 4$ e snake_case_name, 2*3*4.\n";

    #[test]
    fn markdown_is_read() {
        let b = markdown(TEXT);
        let words = |t: &[Span]| t.iter().map(|s| s.text.as_str()).collect::<String>();
        assert!(matches!(&b[0], Block::Head(1, t) if words(t) == "La logistica"));
        let Block::Text(t) = &b[1] else { panic!() };
        assert_eq!(words(t), "Il trasporto porta la merce dal magazzino al cliente e costa. Seconda riga.");
        assert!(t.iter().any(|s| s.bold && s.text == "trasporto") && t.iter().any(|s| s.slanted && s.text == "magazzino") && t.iter().any(|s| s.code && s.text == "cliente"));
        assert_eq!(t.iter().find_map(|s| s.link.clone()).as_deref(), Some("https://example.com/a?b=1&c=2"));
        assert!(b.iter().any(|x| matches!(x, Block::Item { deep: 1, mark, .. } if mark.is_empty())) && b.iter().any(|x| matches!(x, Block::Item { mark, .. } if mark == "2.")));
        let Some(Block::Table(rows)) = b.iter().find(|x| matches!(x, Block::Table(_))) else { panic!() };
        assert_eq!((rows.len(), words(&rows[2][0]).as_str()), (3, "Cassa | box"));
        assert!(b.iter().any(|x| matches!(x, Block::Code(c) if c.contains("a_b = 1 < 2"))));
        assert!(b.iter().any(|x| matches!(x, Block::Item { mark, text, .. } if mark == " " && words(text) == "m/(V + 1) × 10³")), "{b:#?}");
        let Some(Block::Text(last)) = b.last() else { panic!() };
        assert_eq!(words(last), "Il prezzo è $5 e poi $7, la formula x² ≤ 4 e snake_case_name, 2*3*4.");
        assert_eq!(markdown(""), vec![]);
        assert_eq!(words(&spans("**aperto e mai chiuso")), "aperto e mai chiuso");
        // A link that runs something is only its words.
        assert_eq!(spans("[x](javascript:alert(1))")[0].link, None);
    }

    #[test]
    fn a_word_file_and_a_pdf() {
        let d = tempfile::tempdir().unwrap();
        let long = format!("{TEXT}\n{}", "Una frase abbastanza lunga da andare a capo più volte sulla pagina, con l'accento è. ".repeat(400));
        for (name, text) in [("a", long.as_str()), ("b", "Ciao 🎉 мир Ω"), ("c", "")] {
            let w = d.path().join(format!("{name}.docx"));
            save("Titolo & prova", text, "docx", &w).unwrap();
            let back = crate::documents::read(&w, "docx").unwrap().to_text();
            assert!(name == "c" || back.contains(if name == "a" { "Pallet EUR: 800 × 1200 mm" } else { "мир" }), "{back}");
            let p = d.path().join(format!("{name}.pdf"));
            let said = save("Titolo", text, "pdf", &p);
            if name == "b" && said.is_err() {
                continue; // no font of this computer has these letters
            }
            assert_eq!(said.unwrap().is_some(), name == "b");
            let doc = lopdf::Document::load(&p).unwrap();
            assert_eq!(doc.get_pages().len() > 5, name == "a");
        }
        if let Ok(to) = std::env::var("NEXUS_PAGES_OUT") {
            save("Prova", TEXT, "docx", &Path::new(&to).join("prova.docx")).unwrap();
            save("Prova", &long, "pdf", &Path::new(&to).join("prova.pdf")).unwrap();
        }
    }
}
