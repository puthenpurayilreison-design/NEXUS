//! Searchable PDFs: puts the words read by OCR (in the page, with Tesseract) under the
//! original pages as invisible text, so the PDF can be searched, selected and copied
//! while every page looks exactly as before. Pages that already have text are left alone
//! by the page; this file only writes what it is given.

use crate::error::{NexusError, NexusResult};
use lopdf::{dictionary, Document, Object, ObjectId};
use serde::{Deserialize, Serialize};
use std::path::Path;

/// One word with its box in the pixels of the picture the OCR read.
#[derive(Debug, Clone, Deserialize)]
pub struct OcrWord {
    pub t: String,
    /// x0, y0, x1, y1 from the top left.
    pub b: [f64; 4],
}

#[derive(Debug, Clone, Deserialize)]
pub struct OcrPage {
    /// 1-based page number.
    pub page: u32,
    /// Size of the picture the words were read on.
    pub w: f64,
    pub h: f64,
    pub words: Vec<OcrWord>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct OcrLayerRequest {
    pub source_path: String,
    pub display_name: Option<String>,
    pub pages: Vec<OcrPage>,
}

#[derive(Debug, Clone, Serialize)]
pub struct OcrLayerResult {
    pub filename: String,
    pub output_path: String,
    pub page_count: usize,
    pub pages_with_new_text: usize,
    pub words: usize,
    pub input_bytes: u64,
    pub output_bytes: u64,
}

/// Helvetica advance widths (Adobe AFM, 1/1000 em) for 32..=126.
const HELV: [u16; 95] = [
    278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556,
    556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667,
    611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667,
    667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500,
    222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];

/// The character in Windows-1252 (the WinAnsi encoding of the base fonts), or '?'.
fn winansi(c: char) -> u8 {
    let code = c as u32;
    match code {
        0x20..=0x7e | 0xa0..=0xff => code as u8,
        _ => match c {
            '€' => 0x80,
            '‚' => 0x82,
            '„' => 0x84,
            '…' => 0x85,
            '‘' => 0x91,
            '’' => 0x92,
            '“' => 0x93,
            '”' => 0x94,
            '–' => 0x96,
            '—' => 0x97,
            _ => b'?',
        },
    }
}

fn width_of(byte: u8) -> f64 {
    let base = match byte {
        0x20..=0x7e => byte,
        0xc0..=0xc6 => b'A',
        0xc7 => b'C',
        0xc8..=0xcb => b'E',
        0xcc..=0xcf => b'I',
        0xd2..=0xd6 | 0xd8 => b'O',
        0xd9..=0xdc => b'U',
        0xe0..=0xe6 => b'a',
        0xe7 => b'c',
        0xe8..=0xeb => b'e',
        0xec..=0xef => b'i',
        0xf2..=0xf6 | 0xf8 => b'o',
        0xf9..=0xfc => b'u',
        _ => b'n',
    };
    f64::from(HELV[(base - 0x20) as usize])
}

fn pdf_string(bytes: &[u8]) -> String {
    let mut s = String::from("(");
    for &b in bytes {
        match b {
            b'(' | b')' | b'\\' => {
                s.push('\\');
                s.push(b as char);
            }
            0x20..=0x7e => s.push(b as char),
            _ => s.push_str(&format!("\\{b:03o}")),
        }
    }
    s.push(')');
    s
}

fn number(o: Option<&Object>) -> Option<f64> {
    match o? {
        Object::Integer(i) => Some(*i as f64),
        Object::Real(r) => Some(f64::from(*r)),
        _ => None,
    }
}

/// MediaBox (x0, y0, x1, y1) and /Rotate of a page, following inherited values.
fn geometry(doc: &Document, page: ObjectId) -> ([f64; 4], i64) {
    let mut node = Some(page);
    let (mut boxed, mut rot) = (None, None);
    for _ in 0..32 {
        let Some(id) = node else { break };
        let Ok(dict) = doc.get_dictionary(id) else {
            break;
        };
        if boxed.is_none() {
            if let Ok(arr) = dict
                .get(b"MediaBox")
                .and_then(|o| match o {
                    Object::Reference(r) => doc.get_object(*r),
                    other => Ok(other),
                })
                .and_then(Object::as_array)
            {
                let v: Vec<f64> = arr.iter().filter_map(|o| number(Some(o))).collect();
                if v.len() == 4 {
                    boxed = Some([v[0], v[1], v[2], v[3]]);
                }
            }
        }
        if rot.is_none() {
            rot = dict.get(b"Rotate").ok().and_then(|o| o.as_i64().ok());
        }
        node = dict.get(b"Parent").ok().and_then(|o| o.as_reference().ok());
    }
    (
        boxed.unwrap_or([0.0, 0.0, 612.0, 792.0]),
        rot.unwrap_or(0).rem_euclid(360),
    )
}

/// The content stream with the invisible words of one page.
pub fn text_layer(page: &OcrPage, media: [f64; 4], rotate: i64, font: &str) -> (Vec<u8>, usize) {
    let (x0, y0) = (media[0], media[1]);
    let (pw, ph) = (media[2] - media[0], media[3] - media[1]);
    // Size of the page as it is seen (after /Rotate), in points.
    let (vw, vh) = if rotate % 180 == 0 {
        (pw, ph)
    } else {
        (ph, pw)
    };
    let (sx, sy) = (vw / page.w.max(1.0), vh / page.h.max(1.0));
    // Seen point (u right, v down, in points) → user space.
    let to_user = |u: f64, v: f64| -> (f64, f64) {
        match rotate {
            90 => (x0 + v, y0 + u),
            180 => (x0 + pw - u, y0 + v),
            270 => (x0 + pw - v, y0 + ph - u),
            _ => (x0 + u, y0 + ph - v),
        }
    };
    // Direction of the text line and of "up" in user space.
    let (dir, up): ((f64, f64), (f64, f64)) = match rotate {
        90 => ((0.0, 1.0), (-1.0, 0.0)),
        180 => ((-1.0, 0.0), (0.0, -1.0)),
        270 => ((0.0, -1.0), (1.0, 0.0)),
        _ => ((1.0, 0.0), (0.0, 1.0)),
    };
    let mut out = String::from("q\nBT\n3 Tr\n");
    let mut n = 0;
    for w in &page.words {
        let text = w.t.trim();
        let [bx0, by0, bx1, by1] = w.b;
        if text.is_empty() || bx1 <= bx0 || by1 <= by0 {
            continue;
        }
        let bytes: Vec<u8> = text.chars().map(winansi).collect();
        let size = ((by1 - by0) * sy).max(1.0);
        let box_w = (bx1 - bx0) * sx;
        let natural = bytes.iter().map(|b| width_of(*b)).sum::<f64>() / 1000.0 * size;
        let scale = if natural > 0.0 {
            (box_w / natural * 100.0).clamp(10.0, 400.0)
        } else {
            100.0
        };
        // Baseline a little above the bottom of the box (descenders).
        let (ox, oy) = to_user(bx0 * sx, by1 * sy - size * 0.2);
        out.push_str(&format!(
            "/{font} {size:.2} Tf\n{scale:.1} Tz\n{:.4} {:.4} {:.4} {:.4} {ox:.2} {oy:.2} Tm\n{} Tj\n",
            dir.0,
            dir.1,
            up.0,
            up.1,
            pdf_string(&bytes)
        ));
        n += 1;
    }
    out.push_str("ET\nQ\n");
    (out.into_bytes(), n)
}

fn add_font(doc: &mut Document, page: ObjectId, name: &str, font: ObjectId) -> NexusResult<()> {
    let res = doc
        .get_or_create_resources(page)
        .map_err(|e| NexusError::Conversion(e.to_string()))?;
    let res_dict = match res {
        Object::Dictionary(d) => d,
        _ => {
            return Err(NexusError::Conversion(
                "The page resources are not readable.".into(),
            ))
        }
    };
    let fonts = res_dict.get(b"Font").ok().cloned();
    let mut dict = match fonts {
        Some(Object::Dictionary(d)) => d,
        Some(Object::Reference(r)) => doc.get_dictionary(r).cloned().unwrap_or_default(),
        _ => lopdf::Dictionary::new(),
    };
    dict.set(name, Object::Reference(font));
    let res = doc
        .get_or_create_resources(page)
        .map_err(|e| NexusError::Conversion(e.to_string()))?;
    if let Object::Dictionary(d) = res {
        d.set("Font", Object::Dictionary(dict));
    }
    Ok(())
}

/// Writes `dst`: the source PDF with the words of `pages` under the pages as invisible text.
pub fn write_searchable(
    src: &Path,
    pages: &[OcrPage],
    dst: &Path,
) -> NexusResult<(usize, usize, usize)> {
    let mut doc = Document::load(src)
        .map_err(|e| NexusError::Validation(format!("This PDF could not be read: {e}")))?;
    if doc.is_encrypted() {
        return Err(NexusError::Validation(
            "This PDF is locked with a password.".into(),
        ));
    }
    let map = doc.get_pages();
    let font = doc.add_object(dictionary! {
        "Type" => "Font",
        "Subtype" => "Type1",
        "BaseFont" => "Helvetica",
        "Encoding" => "WinAnsiEncoding",
    });
    let name = "FNxOcr";
    let (mut touched, mut words) = (0, 0);
    for p in pages {
        let Some(&id) = map.get(&p.page) else {
            return Err(NexusError::Validation(format!(
                "Page {} is not in this PDF.",
                p.page
            )));
        };
        let (media, rotate) = geometry(&doc, id);
        let (content, n) = text_layer(p, media, rotate, name);
        if n == 0 {
            continue;
        }
        add_font(&mut doc, id, name, font)?;
        doc.add_page_contents(id, content)
            .map_err(|e| NexusError::Conversion(e.to_string()))?;
        touched += 1;
        words += n;
    }
    doc.compress();
    doc.save(dst)
        .map_err(|e| NexusError::Conversion(e.to_string()))?;
    Ok((map.len(), touched, words))
}

#[cfg(test)]
mod tests {
    use super::*;
    use lopdf::content::{Content, Operation};
    use lopdf::Stream;

    fn blank_pdf(path: &Path, rotate: i64) {
        let mut doc = Document::with_version("1.5");
        let pages_id = doc.new_object_id();
        let content = Content {
            operations: vec![
                Operation::new("re", vec![10.into(), 10.into(), 50.into(), 50.into()]),
                Operation::new("S", vec![]),
            ],
        };
        let c = doc.add_object(Stream::new(dictionary! {}, content.encode().unwrap()));
        let page = doc.add_object(dictionary! {"Type" => "Page", "Parent" => pages_id, "Contents" => c, "Rotate" => rotate});
        doc.objects.insert(pages_id, Object::Dictionary(dictionary! {"Type" => "Pages", "Kids" => vec![page.into()], "Count" => 1, "MediaBox" => vec![0.into(), 0.into(), 595.into(), 842.into()]}));
        let cat = doc.add_object(dictionary! {"Type" => "Catalog", "Pages" => pages_id});
        doc.trailer.set("Root", cat);
        doc.save(path).unwrap();
    }

    fn words() -> OcrPage {
        OcrPage {
            page: 1,
            w: 1190.0,
            h: 1684.0,
            words: vec![
                OcrWord {
                    t: "Perché".into(),
                    b: [100.0, 100.0, 260.0, 140.0],
                },
                OcrWord {
                    t: "città".into(),
                    b: [280.0, 100.0, 400.0, 140.0],
                },
                OcrWord {
                    t: "(1+1)".into(),
                    b: [420.0, 100.0, 520.0, 140.0],
                },
            ],
        }
    }

    #[test]
    fn the_words_become_searchable_text() {
        let dir = tempfile::tempdir().unwrap();
        let (src, dst) = (dir.path().join("a.pdf"), dir.path().join("b.pdf"));
        blank_pdf(&src, 0);
        let (pages, touched, n) = write_searchable(&src, &[words()], &dst).unwrap();
        assert_eq!((pages, touched, n), (1, 1, 3));
        let doc = Document::load(&dst).unwrap();
        let text = doc.extract_text(&[1]).unwrap();
        assert!(
            text.contains("Perch") && text.contains("citt") && text.contains("(1+1)"),
            "{text}"
        );
        // The original drawing is still there, first.
        let content = doc
            .get_page_content(*doc.get_pages().get(&1).unwrap())
            .unwrap();
        let s = String::from_utf8_lossy(&content);
        assert!(s.find(" re").unwrap() < s.find("3 Tr").unwrap());
    }

    #[test]
    fn invisible_text_follows_the_rotation() {
        for rot in [0, 90, 180, 270] {
            let (c, n) = text_layer(&words(), [0.0, 0.0, 595.0, 842.0], rot, "F");
            let s = String::from_utf8(c).unwrap();
            assert_eq!(n, 3);
            assert!(
                s.contains("3 Tr") && s.contains("\\351") && s.contains("\\340"),
                "rotation {rot}: accents as WinAnsi"
            );
        }
        let (c, _) = text_layer(&words(), [0.0, 0.0, 595.0, 842.0], 0, "F");
        let s = String::from_utf8(c).unwrap();
        // 100 px of a 1190 px wide picture on a 595 pt page is 50 pt from the left.
        assert!(s.contains(" 50.00 "), "{s}");
    }

    #[test]
    fn wrong_pages_and_empty_words_are_handled() {
        let dir = tempfile::tempdir().unwrap();
        let (src, dst) = (dir.path().join("a.pdf"), dir.path().join("b.pdf"));
        blank_pdf(&src, 0);
        let mut p = words();
        p.page = 7;
        assert!(write_searchable(&src, &[p], &dst).is_err());
        let empty = OcrPage {
            page: 1,
            w: 10.0,
            h: 10.0,
            words: vec![OcrWord {
                t: " ".into(),
                b: [0.0, 0.0, 1.0, 1.0],
            }],
        };
        assert_eq!(write_searchable(&src, &[empty], &dst).unwrap().1, 0);
    }
}
