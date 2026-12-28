//! r43 - text, tables, Word files and simple PDF pages for the converter.

use crate::error::{NexusError, NexusResult};
use printpdf::{
    BuiltinFont, Mm, Op, ParsedFont, PdfDocument, PdfFontHandle, PdfPage, PdfSaveOptions, Point,
    Pt, TextItem,
};
use quick_xml::Reader as XmlReader;
use quick_xml::events::Event;

use std::io::{BufWriter, Read, Write};
use std::path::Path;
use zip::write::SimpleFileOptions;

/// The text an entity like `&amp;` or `&#233;` stands for. Since quick-xml 0.38 they come as
/// their own event, after and before the plain text around them.
pub(crate) fn xml_entity(r: &quick_xml::events::BytesRef<'_>) -> String {
    if let Ok(Some(c)) = r.resolve_char_ref() {
        return c.to_string();
    }
    let name: &str = r.as_ref();
    quick_xml::escape::resolve_predefined_entity(name)
        .map(str::to_string)
        .unwrap_or_else(|| format!("&{name};"))
}

pub enum Content {
    Text(String),
    Table(Vec<Vec<String>>),
}

impl Content {
    pub fn to_text(&self) -> String {
        match self {
            Content::Text(t) => t.clone(),
            Content::Table(rows) => rows
                .iter()
                .map(|r| r.join("\t"))
                .collect::<Vec<_>>()
                .join("\n"),
        }
    }
}

fn bad(e: impl std::fmt::Display) -> NexusError {
    NexusError::Conversion(e.to_string())
}

/// Text in whatever encoding Windows programs wrote it. Files saved by older
/// ones ("ANSI") or as "Unicode" used to be refused.
pub fn decode(bytes: &[u8]) -> String {
    if let Some((enc, skip)) = encoding_rs::Encoding::for_bom(bytes) {
        return enc
            .decode_without_bom_handling(&bytes[skip..])
            .0
            .into_owned();
    }
    if let Ok(s) = std::str::from_utf8(bytes) {
        return s.to_string();
    }
    encoding_rs::WINDOWS_1252.decode(bytes).0.into_owned()
}

/// The sign between the columns: Italian and German Excel write semicolons.
pub(crate) fn separator(text: &str) -> u8 {
    let lines: Vec<&str> = text
        .lines()
        .filter(|l| !l.trim().is_empty())
        .take(12)
        .collect();
    let count = |l: &str, sep: char| {
        let mut quoted = false;
        l.chars()
            .filter(|c| {
                if *c == '"' {
                    quoted = !quoted;
                }
                !quoted && *c == sep
            })
            .count()
    };
    [';', '\t', ',', '|']
        .into_iter()
        .map(|s| {
            (
                lines.iter().map(|l| count(l, s)).min().unwrap_or(0),
                lines.iter().map(|l| count(l, s)).sum::<usize>(),
                s,
            )
        })
        .max_by_key(|(least, total, _)| (*least, *total))
        .filter(|(_, total, _)| *total > 0)
        .map(|(_, _, s)| s as u8)
        .unwrap_or(b',')
}

pub(crate) fn rows_of(text: &str, sep: u8) -> NexusResult<Vec<Vec<String>>> {
    csv::ReaderBuilder::new()
        .delimiter(sep)
        .flexible(true)
        .has_headers(false)
        .from_reader(text.as_bytes())
        .records()
        .map(|r| r.map(|r| r.iter().map(String::from).collect()).map_err(bad))
        .collect()
}

pub fn read(path: &Path, format: &str) -> NexusResult<Content> {
    match format {
        "txt" => Ok(Content::Text(decode(&std::fs::read(path)?))),
        "csv" => {
            let text = decode(&std::fs::read(path)?);
            rows_of(&text, separator(&text)).map(Content::Table)
        }
        "docx" => read_docx(path).map(Content::Text),
        "pdf" => {
            let doc = crate::pdf_studio::open_pdf(path)?;
            let pages: Vec<u32> = doc.get_pages().keys().copied().collect();
            let text = doc.extract_text(&pages).map_err(|_| {
                NexusError::Conversion(
                    "The text of this PDF is written in a way NEXUS cannot read.".into(),
                )
            })?;
            // An empty file would look like a success.
            if text.trim().is_empty() && crate::pdf_studio::is_damaged(path) {
                return Err(NexusError::Conversion(
                    "This PDF is damaged: its text is not there any more.".into(),
                ));
            }
            if text.trim().is_empty() {
                return Err(NexusError::Conversion(
                    "This PDF has no text in it, only pictures of pages. Save its pages as pictures in PDF Studio instead.".into(),
                ));
            }
            Ok(Content::Text(text))
        }
        other => Err(NexusError::Conversion(format!(
            "Unsupported document: {other}"
        ))),
    }
}

/// Writes the document. The answer is a remark for the person, when something
/// could not be carried over.
pub fn write(
    content: &Content,
    title: &str,
    format: &str,
    dst: &Path,
) -> NexusResult<Option<String>> {
    match format {
        "txt" => std::fs::write(dst, content.to_text())?,
        "csv" => write_csv(content, dst)?,
        "docx" => write_docx(content, dst)?,
        "pdf" => return write_pdf(content, title, dst),
        other => {
            return Err(NexusError::Conversion(format!(
                "Unsupported document: {other}"
            )));
        }
    }
    Ok(None)
}

fn write_csv(content: &Content, dst: &Path) -> NexusResult<()> {
    let rows: Vec<Vec<String>> = match content {
        Content::Table(r) => r.clone(),
        Content::Text(t) => {
            // Columns only where every line really has them. "Hello, you" is a
            // sentence, not two cells.
            // An empty line is not a row.
            let lines: Vec<&str> = t.lines().filter(|l| !l.trim().is_empty()).collect();
            let full: Vec<&&str> = lines.iter().filter(|l| !l.trim().is_empty()).collect();
            let sep = ['\t', ';', ','].into_iter().find(|s| {
                let n = full.first().map(|l| l.matches(*s).count()).unwrap_or(0);
                n > 0
                    && (full.len() > 1 || *s == '\t')
                    && full.iter().all(|l| l.matches(*s).count() == n)
            });
            match sep {
                Some(s) => lines
                    .iter()
                    .map(|l| l.split(s).map(|c| c.trim().to_string()).collect())
                    .collect(),
                None => lines.iter().map(|l| vec![l.to_string()]).collect(),
            }
        }
    };
    let mut f = BufWriter::new(std::fs::File::create(dst)?);
    // Excel takes a file without this mark for the old Windows encoding.
    f.write_all(b"\xEF\xBB\xBF")?;
    let mut w = csv::WriterBuilder::new().flexible(true).from_writer(f);
    for r in &rows {
        w.write_record(r).map_err(bad)?;
    }
    w.flush()?;
    Ok(())
}

// ---- Word ---------------------------------------------------------------------

pub(crate) fn read_docx(path: &Path) -> NexusResult<String> {
    let mut zip = zip::ZipArchive::new(std::fs::File::open(path)?)
        .map_err(|_| NexusError::Conversion("This is not a Word document (.docx).".into()))?;
    let mut xml = String::new();
    // A small file can unpack into an enormous one.
    zip.by_name("word/document.xml")
        .map_err(|_| NexusError::Conversion("This is not a Word document (.docx).".into()))?
        .take(256 << 20)
        .read_to_string(&mut xml)?;
    docx_text(&xml)
}

/// Only what is printed on the page. Field codes ("PAGE", "HYPERLINK ...") and
/// text removed with change tracking are in the file too.
fn docx_text(xml: &str) -> NexusResult<String> {
    let mut reader = XmlReader::from_str(xml);
    reader.config_mut().trim_text(false);
    let mut out = String::new();
    let (mut shown, mut cell) = (false, 0usize);
    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => match e.name().as_ref() {
                "w:t" => shown = true,
                "w:tc" => cell += 1,
                _ => {}
            },
            Ok(Event::Text(t)) if shown => out.push_str(&t.xml10_content()),
            Ok(Event::GeneralRef(r)) if shown => out.push_str(&xml_entity(&r)),
            Ok(Event::Empty(e)) => match e.name().as_ref() {
                "w:tab" => out.push('\t'),
                "w:br" | "w:cr" => out.push('\n'),
                "w:noBreakHyphen" => out.push('-'),
                "w:p" if cell == 0 => out.push('\n'),
                _ => {}
            },
            Ok(Event::End(e)) => match e.name().as_ref() {
                "w:t" => shown = false,
                "w:p" => out.push(if cell > 0 { ' ' } else { '\n' }),
                "w:tc" => {
                    cell = cell.saturating_sub(1);
                    while out.ends_with(' ') {
                        out.pop();
                    }
                    out.push('\t');
                }
                "w:tr" => {
                    if out.ends_with('\t') {
                        out.pop();
                    }
                    out.push('\n');
                }
                _ => {}
            },
            Ok(Event::Eof) => break,
            Err(e) => {
                return Err(NexusError::Conversion(format!(
                    "This Word document is damaged: {e}"
                )));
            }
            _ => {}
        }
    }
    Ok(out)
}

/// Word refuses a whole file because of one control character, and PDF texts
/// are full of them.
pub(crate) fn xml_text(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 16);
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '\u{20}'..='\u{D7FF}' | '\u{E000}'..='\u{FFFD}' | '\u{10000}'..='\u{10FFFF}' => {
                out.push(c)
            }
            _ => {}
        }
    }
    out
}

fn docx_run(line: &str) -> String {
    let parts: Vec<String> = line
        .split('\t')
        .map(|p| format!("<w:t xml:space=\"preserve\">{}</w:t>", xml_text(p)))
        .collect();
    format!("<w:r>{}</w:r>", parts.join("<w:tab/>"))
}

fn write_docx(content: &Content, dst: &Path) -> NexusResult<()> {
    let mut body = String::new();
    match content {
        Content::Text(t) => {
            for line in t.lines() {
                // A page break in a text file is one on paper, too.
                for (i, part) in line.split('\u{0C}').enumerate() {
                    if i > 0 {
                        body.push_str("<w:p><w:r><w:br w:type=\"page\"/></w:r></w:p>");
                    }
                    body.push_str(&format!("<w:p>{}</w:p>", docx_run(part)));
                }
            }
        }
        Content::Table(rows) => {
            let cols = rows.iter().map(Vec::len).max().unwrap_or(1).max(1);
            let edge = ["top", "left", "bottom", "right", "insideH", "insideV"]
                .map(|s| {
                    format!("<w:{s} w:val=\"single\" w:sz=\"4\" w:space=\"0\" w:color=\"BFBFBF\"/>")
                })
                .concat();
            body.push_str(&format!(
                "<w:tbl><w:tblPr><w:tblW w:w=\"5000\" w:type=\"pct\"/><w:tblBorders>{edge}</w:tblBorders></w:tblPr><w:tblGrid>{}</w:tblGrid>",
                "<w:gridCol/>".repeat(cols)
            ));
            for (i, r) in rows.iter().enumerate() {
                body.push_str("<w:tr>");
                for c in 0..cols {
                    let text = xml_text(r.get(c).map(String::as_str).unwrap_or(""));
                    let bold = if i == 0 { "<w:rPr><w:b/></w:rPr>" } else { "" };
                    body.push_str(&format!(
                        "<w:tc><w:p><w:r>{bold}<w:t xml:space=\"preserve\">{text}</w:t></w:r></w:p></w:tc>"
                    ));
                }
                body.push_str("</w:tr>");
            }
            body.push_str("</w:tbl><w:p/>");
        }
    }
    let mut zip = zip::ZipWriter::new(std::fs::File::create(dst)?);
    let opts = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    let head = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n";
    for (name, text) in [
        ("[Content_Types].xml", "<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/><Override PartName=\"/word/document.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml\"/></Types>".to_string()),
        ("_rels/.rels", "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"word/document.xml\"/></Relationships>".to_string()),
        ("word/document.xml", format!("<w:document xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\"><w:body>{body}<w:sectPr><w:pgSz w:w=\"11906\" w:h=\"16838\"/><w:pgMar w:top=\"1134\" w:right=\"1134\" w:bottom=\"1134\" w:left=\"1134\"/></w:sectPr></w:body></w:document>")),
    ] {
        zip.start_file(name, opts).map_err(bad)?;
        zip.write_all(head.as_bytes())?;
        zip.write_all(text.as_bytes())?;
    }
    zip.finish().map_err(bad)?;
    Ok(())
}

// ---- PDF ------------------------------------------------------------------------

/// Signs the built-in fonts of every PDF reader can draw.
pub(crate) fn built_in(c: char) -> bool {
    matches!(c, '\u{20}'..='\u{7E}' | '\u{A0}'..='\u{FF}')
        || "€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ".contains(c)
}

/// Scripts whose letters join or change places: drawing them one by one gives
/// something nobody can read.
pub(crate) fn needs_shaping(c: char) -> bool {
    matches!(c as u32, 0x0590..=0x08FF | 0x0900..=0x109F | 0x1780..=0x18AF | 0xA840..=0xA8FF | 0xFB1D..=0xFDFF | 0xFE70..=0xFEFF)
}

/// Width of a Helvetica glyph in thousandths of the size.
pub(crate) fn helvetica(c: char) -> f32 {
    const ASCII: [u16; 95] = [
        278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556,
        556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722,
        722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722,
        667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556,
        556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500,
        500, 334, 260, 334, 584,
    ];
    let w = match c {
        ' '..='~' => ASCII[c as usize - 32],
        '‘' | '’' | '‚' | '·' => 222,
        '“' | '”' | '„' | '°' => 333,
        '—' | '…' | '™' | '‰' | 'Æ' | 'Œ' => 1000,
        '•' => 350,
        'À'..='Å' | 'È'..='Ë' | 'Ý' | 'Þ' => 667,
        'Ç' | 'Ñ' | 'Ù'..='Ü' => 722,
        'Ò'..='Ö' | 'Ø' => 778,
        'Ì'..='Ï' | 'ì'..='ï' => 278,
        'æ' | 'œ' => 889,
        'ç' | 'ý' | 'ÿ' => 500,
        _ => 556,
    };
    w as f32
}

pub(crate) struct Face {
    pub data: Vec<u8>,
    /// Advance per character, in thousandths of the size.
    pub width: std::collections::HashMap<char, f32>,
}

/// A font of this computer that has every sign of the text.
fn system_font(text: &str) -> Option<Face> {
    system_font_like(text, false, false)
}
pub(crate) fn system_font_like(text: &str, bold: bool, code: bool) -> Option<Face> {
    use resvg::usvg::fontdb;
    let mut need: Vec<char> = text.chars().filter(|c| !c.is_control()).chain(" .0123456789•–".chars()).collect();
    need.sort_unstable();
    need.dedup();
    let mut db = fontdb::Database::new();
    db.load_system_fonts();
    let mono = ["Consolas", "Cascadia Mono", "DejaVu Sans Mono", "Liberation Mono", "Courier New"];
    let names = [
        "Segoe UI",
        "Arial",
        "Calibri",
        "Noto Sans",
        "DejaVu Sans",
        "Liberation Sans",
        "Helvetica",
        "Arial Unicode MS",
        "Microsoft YaHei",
        "Yu Gothic",
        "Malgun Gothic",
    ];
    for n in mono.iter().take(if code { 9 } else { 0 }).chain(&names) {
        let q = fontdb::Query {
            families: &[fontdb::Family::Name(n)],
            weight: if bold { fontdb::Weight::BOLD } else { fontdb::Weight::NORMAL },
            ..Default::default()
        };
        let Some(id) = db.query(&q) else { continue };
        let found = db.with_face_data(id, |data, index| {
            let face = ttf_parser::Face::parse(data, index).ok()?;
            let unit = 1000.0 / face.units_per_em() as f32;
            let mut width = std::collections::HashMap::new();
            for c in &need {
                let g = face.glyph_index(*c)?;
                width.insert(*c, face.glyph_hor_advance(g).unwrap_or(500) as f32 * unit);
            }
            // The PDF writer takes single fonts, not collections.
            (index == 0 && !data.starts_with(b"ttcf")).then(|| Face {
                data: data.to_vec(),
                width,
            })
        });
        if let Some(Some(f)) = found {
            return Some(f);
        }
    }
    None
}

const SIZE: f32 = 10.5;
const LEADING_MM: f32 = 5.0;
const PAGE: (f32, f32) = (210.0, 297.0);
const MARGIN: f32 = 18.0;
const PT_TO_MM: f32 = 0.352_778;

/// Breaks between words, and inside one only when it is wider than the page.
fn wrap(line: &str, room_mm: f32, width: &dyn Fn(char) -> f32) -> Vec<String> {
    let mm = |s: &str| s.chars().map(width).sum::<f32>() / 1000.0 * SIZE * PT_TO_MM;
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut cur_w = 0.0;
    for word in line.split_inclusive(' ') {
        let w = mm(word);
        let bare = mm(word.trim_end());
        if !cur.is_empty() && cur_w + bare > room_mm {
            out.push(cur.trim_end().to_string());
            cur.clear();
            cur_w = 0.0;
        }
        if bare > room_mm {
            for c in word.chars() {
                let cw = width(c) / 1000.0 * SIZE * PT_TO_MM;
                if cur_w + cw > room_mm {
                    out.push(std::mem::take(&mut cur));
                    cur_w = 0.0;
                }
                cur.push(c);
                cur_w += cw;
            }
        } else {
            cur.push_str(word);
            cur_w += w;
        }
    }
    out.push(cur.trim_end().to_string());
    out
}

fn write_pdf(content: &Content, title: &str, dst: &Path) -> NexusResult<Option<String>> {
    let mut remark = None;
    let clean = |s: &str| -> String {
        s.chars()
            .map(|c| if c == '\t' { ' ' } else { c })
            .filter(|c| !c.is_control())
            .collect()
    };
    let mut all = content.to_text();
    if all.chars().any(needs_shaping) {
        return Err(NexusError::Conversion(
            "This text uses a script whose letters join, which the PDF writer cannot draw correctly. Convert it to DOCX and save the PDF from Word or LibreOffice.".into(),
        ));
    }
    // Emoji are pictures in a colour font. Better without them than no file.
    let is_picture = |c: char| matches!(c as u32, 0x1F000..=0x1FAFF | 0x2600..=0x27BF | 0xFE00..=0xFE0F | 0x200D | 0x20E3 | 0xE0000..=0xE007F);
    let pictures = all
        .chars()
        .filter(|c| !built_in(*c) && is_picture(*c))
        .count();
    let drop_pictures = |s: &str| -> String {
        s.chars()
            .filter(|c| built_in(*c) || !is_picture(*c) || c.is_control())
            .collect()
    };
    if pictures > 0 {
        all = drop_pictures(&all);
        remark = Some("Emoji were left out: the PDF writer has no colour font.".to_string());
    }

    let mut doc = PdfDocument::new(title);
    let plain = all.chars().all(|c| c.is_control() || built_in(c));
    let (font, face): (PdfFontHandle, Option<Face>) = if plain {
        (PdfFontHandle::Builtin(BuiltinFont::Helvetica), None)
    } else {
        let f = system_font(&all).ok_or_else(|| {
            NexusError::Conversion(
                "No font on this computer has every letter of this text. Convert it to DOCX instead.".into(),
            )
        })?;
        let parsed = ParsedFont::from_bytes(&f.data, 0, &mut Vec::new()).ok_or_else(|| {
            NexusError::Conversion("The font of this text cannot be read.".into())
        })?;
        (PdfFontHandle::External(doc.add_font(&parsed)), Some(f))
    };
    let width = move |c: char| match &face {
        Some(f) => f.width.get(&c).copied().unwrap_or(500.0),
        None => helvetica(c),
    };
    let mm = |s: &str| s.chars().map(&width).sum::<f32>() / 1000.0 * SIZE * PT_TO_MM;
    let room = PAGE.0 - 2.0 * MARGIN;

    // Every entry is one printed line: the pieces and where they start.
    let mut lines: Vec<Vec<(f32, String)>> = Vec::new();
    let mut flow = |text: &str| {
        for l in wrap(&clean(&text.replace('\t', "    ")), room, &width) {
            lines.push(vec![(0.0, l)]);
        }
    };
    match content {
        Content::Text(_) => {
            for l in all.lines() {
                flow(l);
            }
        }
        Content::Table(rows) => {
            let rows: Vec<Vec<String>> = rows
                .iter()
                .map(|r| {
                    r.iter()
                        .map(|c| drop_pictures(&clean(&c.replace('\n', " "))))
                        .collect()
                })
                .collect();
            let cols = rows.iter().map(Vec::len).max().unwrap_or(0);
            let widths: Vec<f32> = (0..cols)
                .map(|c| {
                    rows.iter()
                        .filter_map(|r| r.get(c))
                        .map(|t| mm(t))
                        .fold(0.0, f32::max)
                        + 5.0
                })
                .collect();
            if widths.iter().sum::<f32>() <= room + 5.0 {
                for r in &rows {
                    let mut x = 0.0;
                    lines.push(
                        r.iter()
                            .zip(&widths)
                            .map(|(t, w)| {
                                let at = x;
                                x += w;
                                (at, t.clone())
                            })
                            .collect(),
                    );
                }
            } else {
                // Too wide for columns: one row per paragraph, nothing cut off.
                for r in &rows {
                    flow(&r.join("  |  "));
                }
            }
        }
    }

    let per_page = ((PAGE.1 - 2.0 * MARGIN) / LEADING_MM) as usize;
    let empty = vec![vec![(0.0, String::new())]];
    let source = if lines.is_empty() { &empty } else { &lines };
    let mut pages = Vec::new();
    for chunk in source.chunks(per_page) {
        let mut ops = vec![
            Op::StartTextSection,
            Op::SetFont {
                font: font.clone(),
                size: Pt(SIZE),
            },
        ];
        let mut at = (0.0f32, 0.0f32);
        for (n, line) in chunk.iter().enumerate() {
            let y = PAGE.1 - MARGIN - 4.0 - n as f32 * LEADING_MM;
            for (x, t) in line {
                if !t.is_empty() {
                    // `Td` moves from the start of the line before, so the step is relative.
                    let to = (MARGIN + x, y);
                    ops.push(Op::SetTextCursor {
                        pos: Point::new(Mm(to.0 - at.0), Mm(to.1 - at.1)),
                    });
                    ops.push(Op::ShowText {
                        items: vec![TextItem::Text(t.clone())],
                    });
                    at = to;
                }
            }
        }
        ops.push(Op::EndTextSection);
        pages.push(PdfPage::new(Mm(PAGE.0), Mm(PAGE.1), ops));
    }
    doc.with_pages(pages);
    let bytes = doc.save(&PdfSaveOptions::default(), &mut Vec::new());
    let mut out = BufWriter::new(std::fs::File::create(dst)?);
    out.write_all(&bytes)?;
    out.flush()?;
    Ok(remark)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_empty_line_is_not_a_row() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("a.csv");
        write(
            &Content::Text("\nPagina 1\n\nPagina 2\n".into()),
            "a",
            "csv",
            &p,
        )
        .unwrap();
        assert_eq!(
            std::fs::read_to_string(&p).unwrap(),
            "\u{feff}Pagina 1\nPagina 2\n"
        );
    }

    #[test]
    fn old_windows_files_are_read() {
        assert_eq!(
            decode(b"Perch\xe9 \xe8 cos\xec: 25 \x80, l\x92et\xe0"),
            "Perché è così: 25 €, l’età"
        );
        let mut u = vec![0xFF, 0xFE];
        u.extend("Città".encode_utf16().flat_map(|x| x.to_le_bytes()));
        assert_eq!(decode(&u), "Città");
        assert_eq!(decode(b"\xEF\xBB\xBFciao"), "ciao");
        assert_eq!(decode("già".as_bytes()), "già");
    }

    #[test]
    fn the_separator_is_recognised_outside_quotes() {
        assert_eq!(separator("Nome;Città\n\"Rossi, Anna\";Forlì\n"), b';');
        assert_eq!(separator("a,b,c\n1,2,3\n"), b',');
        assert_eq!(separator("a\tb\n1\t2\n"), b'\t');
        assert_eq!(separator("solo una colonna\n"), b',');
        let r = rows_of("Nome;Città\n\"Rossi; Anna\";Forlì\n", b';').unwrap();
        assert_eq!(r[1], vec!["Rossi; Anna", "Forlì"]);
    }

    #[test]
    fn word_codes_and_removed_text_stay_out() {
        let xml = r#"<w:document xmlns:w="x"><w:body><w:p><w:r><w:t>Uno</w:t></w:r><w:r><w:instrText> PAGE </w:instrText></w:r><w:del><w:r><w:delText>via</w:delText></w:r></w:del><w:r><w:tab/><w:t>due</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>A</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>B</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>"#;
        assert_eq!(docx_text(xml).unwrap(), "Uno\tdue\nA\tB\n");
    }

    #[test]
    fn a_word_file_survives_the_round_trip() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("a.docx");
        write_docx(
            &Content::Text("Prima & <riga>\u{0B}\nSeconda\tcolonna".into()),
            &p,
        )
        .unwrap();
        assert_eq!(read_docx(&p).unwrap(), "Prima & <riga>\nSeconda\tcolonna\n");
    }

    #[test]
    fn words_are_not_cut() {
        let l = "Questa frase contiene il segno € e le virgolette “tipografiche” e deve andare a capo tra una parola e l’altra. ".repeat(3);
        let out = wrap(&l, 174.0, &helvetica);
        assert!(out.len() >= 3);
        let back: Vec<&str> = out.iter().flat_map(|x| x.split(' ')).collect();
        assert_eq!(back, l.split_whitespace().collect::<Vec<_>>());
        for x in &out {
            assert!(x.chars().map(helvetica).sum::<f32>() / 1000.0 * SIZE * PT_TO_MM <= 174.0);
        }
        assert!(
            wrap(&"x".repeat(400), 174.0, &helvetica).len() > 1,
            "a very long word still fits the page"
        );
    }

    #[test]
    fn a_pdf_says_what_it_cannot_draw() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("a.pdf");
        assert!(
            write_pdf(&Content::Text("25 € “ok” – è".into()), "t", &p)
                .unwrap()
                .is_none()
        );
        assert!(
            write_pdf(&Content::Text("ciao 😀".into()), "t", &p)
                .unwrap()
                .is_some()
        );
        assert!(
            write_pdf(&Content::Text("മലയാളം".into()), "t", &p).is_err(),
            "never a page of question marks"
        );
    }

    #[test]
    fn sentences_do_not_become_columns() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("a.csv");
        write_csv(&Content::Text("Ciao, come va\nBene".into()), &p).unwrap();
        assert_eq!(
            decode(&std::fs::read(&p).unwrap()),
            "\"Ciao, come va\"\nBene\n"
        );
        write_csv(&Content::Text("a;b\nc;d".into()), &p).unwrap();
        assert_eq!(decode(&std::fs::read(&p).unwrap()), "a,b\nc,d\n");
    }
}
