//! What NEXUS measures by itself in the pictures of a question: their size, the QR codes in them, how light and dark they are, and what changes
//! between two. What a picture shows is for a model that can see.

use crate::ai::AiAttachment;
use crate::omnibrain_tools::{OmniToolOutput, point_said, tongue};
use image::RgbaImage;
use regex::Regex;
use serde_json::{Value, json};
use std::sync::OnceLock;
use std::time::Instant;

/// The words of a question that ask for a measure. Without them the measures are only told to the model.
struct Asked {
    size: bool,
    code: bool,
    light: bool,
    /// Whether two pictures are the same one, dot by dot.
    same: bool,
}

fn asked(prompt: &str) -> Asked {
    static WORDS: OnceLock<[Regex; 4]> = OnceLock::new();
    let low = prompt.to_lowercase();
    let is = WORDS.get_or_init(|| {
        [
            r"\b(?:risoluzione|resolution|pixels?|megapixels?)\b|\b(?:dimension[ei]|dimensions|misure|size|width|height|larghezza|altezza|grande|grandi|big|large)\s+(?:\S+\s+){0,3}?(?:immagin[ei]|foto|pictures?|images?|photos?|screenshots?)\b",
            r"\bqr\b|\bbarcode|codic[ei] a barre",
            r"\b(?:contrast\w*|esposizione|exposure|luminosità|brightness|\w*esposta|\w*esposto|overexposed|underexposed|bruciat[aeio])\b",
            r"\b(?:identic\w*|ugual[ei]|pixels?|the same|la stessa|le stesse|gli stessi)\b",
        ]
        .map(|p| Regex::new(p).expect("words"))
    });
    Asked { size: is[0].is_match(&low), code: is[1].is_match(&low), light: is[2].is_match(&low), same: is[3].is_match(&low) }
}

/// How light a dot is, from 0 to 1, as the rules for readable text (WCAG) count it.
fn lightness(rgb: [u8; 3]) -> f64 {
    static LINEAR: OnceLock<[f64; 256]> = OnceLock::new();
    let t = LINEAR.get_or_init(|| {
        std::array::from_fn(|c| {
            let s = c as f64 / 255.0;
            if s <= 0.04045 { s / 12.92 } else { ((s + 0.055) / 1.055).powf(2.4) }
        })
    });
    0.2126 * t[rgb[0] as usize] + 0.7152 * t[rgb[1] as usize] + 0.0722 * t[rgb[2] as usize]
}

/// The contrast between the lightest and the darkest dot, and how much of the picture is plain white and plain black.
fn light(img: &RgbaImage) -> (f64, f64, f64) {
    let (mut least, mut most, mut white, mut black) = (1f64, 0f64, 0u64, 0u64);
    for p in img.pixels() {
        let rgb = [p.0[0], p.0[1], p.0[2]];
        white += u64::from(rgb.iter().all(|c| *c >= 254));
        black += u64::from(rgb.iter().all(|c| *c <= 1));
        let l = lightness(rgb);
        least = least.min(l);
        most = most.max(l);
    }
    let of_all = |n: u64| n as f64 * 100.0 / (img.width() as f64 * img.height() as f64).max(1.0);
    ((most + 0.05) / (least + 0.05), of_all(white), of_all(black))
}

/// How many dots differ, and the corners of the part they are in.
fn difference(a: &RgbaImage, b: &RgbaImage) -> (u64, [u32; 4]) {
    let (mut n, mut part) = (0, [u32::MAX, u32::MAX, 0, 0]);
    for ((x, y, p), q) in a.enumerate_pixels().zip(b.pixels()) {
        if p != q {
            n += 1;
            part = [part[0].min(x), part[1].min(y), part[2].max(x), part[3].max(y)];
        }
    }
    (n, part)
}

/// The codes of a picture. The reader that finds the difficult ones takes seconds on a large photo: only when the question is about them.
fn codes(img: &RgbaImage, about_them: bool) -> Vec<String> {
    if about_them {
        return crate::qr::QrStudioManager::decode_all_rgba(img);
    }
    let luma = image::imageops::grayscale(img);
    rqrr::PreparedImage::prepare(luma).detect_grids().iter().filter_map(|g| g.decode().ok()).map(|(_, text)| text).collect()
}

pub fn run(prompt: &str, attachments: &[AiAttachment]) -> Option<OmniToolOutput> {
    let t0 = Instant::now();
    let asked = asked(prompt);
    let (say, point) = (tongue(prompt), point_said(prompt));
    let write = |v: f64| crate::calc::write_plain(&crate::omnibrain_tools::format_number_clean((v * 100.0).round() / 100.0), point);
    let (mut lines, mut told, mut open) = (Vec::new(), Vec::new(), Vec::new());
    for a in attachments.iter().filter(|a| a.kind == "image") {
        // What is kept here may be a smaller copy: the size is the one of the file that was given.
        let Some(img) = a.stored_path.as_ref().and_then(|p| std::fs::read(p).ok()).and_then(|b| crate::pictures::from_memory(&b, 16_384).ok()).map(|(i, _)| i.to_rgba8()) else { continue };
        let (w, h) = (a.width.unwrap_or(img.width()), a.height.unwrap_or(img.height()));
        let found = codes(&img, asked.code);
        lines.push(format!("**{}**: {w} × {h} pixel{}, {}", a.filename, say("", "s"), crate::downloader::human_bytes(a.size_bytes)));
        lines.extend(found.iter().map(|c| format!("- QR: `{c}`")));
        if asked.code && found.is_empty() {
            lines.push(format!("- {}", say("Nessun codice QR leggibile", "No QR code that can be read")));
        }
        let mut one = json!({"name": a.filename, "width": w, "height": h, "codes": found});
        if asked.light {
            let (contrast, white, black) = light(&img);
            lines.push(format!("- {} {} : 1", say("Contrasto fra il punto più chiaro e il più scuro:", "Contrast between the lightest and the darkest dot:"), write(contrast)));
            lines.push(format!("- {} {} %, {} {} %", say("Bianco senza dettagli:", "White without detail:"), write(white), say("nero senza dettagli:", "black without detail:"), write(black)));
            one["contrast"] = json!(contrast);
        }
        told.push(one);
        open.push((a, img));
    }
    if open.is_empty() {
        return None;
    }
    let mut same = Value::Null;
    if let [(a, one), (b, other), ..] = open.as_slice() {
        // A smaller copy says nothing about the dots of the file.
        let whole = |a: &AiAttachment, img: &RgbaImage| a.width.is_none_or(|w| w == img.width());
        if a.width != b.width || a.height != b.height || one.dimensions() != other.dimensions() {
            lines.push(say("Hanno misure diverse, quindi non si possono confrontare pixel per pixel.", "They have different sizes, so they cannot be compared pixel by pixel.").into());
            same = json!(false);
        } else if whole(a, one) && whole(b, other) {
            let (n, part) = difference(one, other);
            let all = u64::from(one.width()) * u64::from(one.height());
            lines.push(if n == 0 {
                say("**Sono identiche, pixel per pixel.**", "**They are identical, pixel by pixel.**").into()
            } else {
                format!("{} **{n}** {} {all} ({} %), {} ({}, {}) {} ({}, {}).", say("Pixel diversi:", "Pixels that differ:"), say("su", "of"), write(n as f64 * 100.0 / all as f64), say("fra", "between"), part[0], part[1], say("e", "and"), part[2], part[3])
            });
            same = json!(n == 0);
        }
    }
    let words: Vec<&str> = [("size", asked.size), ("code", asked.code), ("same", asked.same && !same.is_null())].iter().filter(|w| w.1).map(|w| w.0).collect();
    Some(OmniToolOutput {
        tool: "picture".into(),
        title: say("Misure dell'immagine", "Measures of the picture").into(),
        ok: true,
        verified: true,
        duration_ms: t0.elapsed().as_secs_f64() * 1000.0,
        summary: told.iter().map(|o| format!("{} {} × {}", o["name"].as_str().unwrap_or_default(), o["width"], o["height"])).collect::<Vec<_>>().join(", "),
        markdown_block: lines.join("\n\n").replace("\n\n- ", "\n- "),
        structured: json!({"images": told, "same": same, "asked": words}),
    })
}

/// Whether an answer says what was asked of the measures. `None` when nothing of them was asked.
pub fn answer_states(answer: &str, t: &OmniToolOutput) -> Option<bool> {
    let asked = |what: &str| t.structured["asked"].as_array().is_some_and(|a| a.iter().any(|x| x == what));
    if !["size", "code", "same"].into_iter().any(asked) {
        return None;
    }
    let images = t.structured["images"].as_array().map(Vec::as_slice).unwrap_or_default();
    let says = |v: &Value| crate::omnibrain_verifier::says_number(answer, &v.to_string());
    let size = !asked("size") || images.iter().all(|i| says(&i["width"]) && says(&i["height"]));
    let code = !asked("code") || images.iter().filter_map(|i| i["codes"].as_array()).flatten().filter_map(Value::as_str).all(|c| answer.contains(c));
    let low = answer.to_lowercase();
    let differ = ["non sono ug", "non sono id", "not ident", "not the same", "divers", "differ"].iter().any(|w| low.contains(w));
    let same = !asked("same") || differ != (t.structured["same"] == true);
    Some(size && code && same)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::omnibrain_verifier::verify_and_reconcile_response as check;

    fn kept(dir: &std::path::Path, name: &str, img: &RgbaImage, full: (u32, u32)) -> AiAttachment {
        let path = dir.join(name);
        img.save(&path).unwrap();
        serde_json::from_value(json!({"id": name, "kind": "image", "filename": name, "mime_type": "image/png", "size_bytes": 2048, "stored_path": path, "width": full.0, "height": full.1})).unwrap()
    }

    #[test]
    fn only_what_was_asked_is_put_in_an_answer() {
        let d = tempfile::tempdir().unwrap();
        let grey = |v: u8| image::Rgba([v, v, v, 255]);
        let plain = RgbaImage::from_fn(64, 40, |x, _| grey(if x < 32 { 255 } else { 0 }));
        let mut other = plain.clone();
        other.put_pixel(3, 4, grey(9));
        other.put_pixel(6, 9, grey(9));
        // The first is a smaller copy of a photo of 4000 × 2500.
        let (photo, a, b) = (kept(d.path(), "gatto.png", &plain, (4000, 2500)), kept(d.path(), "a.png", &plain, (64, 40)), kept(d.path(), "b.png", &other, (64, 40)));

        // A question about the cat gets the answer about the cat, and nothing says it was checked.
        let o = run("Che razza è questo gatto?", std::slice::from_ref(&photo)).unwrap();
        assert_eq!(o.markdown_block, "**gatto.png**: 4000 × 2500 pixel, 2.0 KB");
        let (text, report) = check("", "Sembra un certosino.", &[o]);
        assert_eq!((text.as_str(), report.status.as_str()), ("Sembra un certosino.", "model_only"));

        let o = run("Che dimensioni ha questa foto?", std::slice::from_ref(&photo)).unwrap();
        assert_eq!(check("", "È di 4000 per 2500 pixel.", std::slice::from_ref(&o)).1.status, "verified");
        assert!(check("", "È di 1600 per 1000 pixel.", &[o]).0.contains("4000 × 2500"));

        let o = run("How is the contrast of this image?", std::slice::from_ref(&a)).unwrap();
        assert!(o.markdown_block.contains("dot: 21 : 1\n- White without detail: 50 %, black without detail: 50 %"), "{}", o.markdown_block);

        let o = run("Queste due foto sono uguali?", &[a.clone(), b.clone()]).unwrap();
        assert!(o.markdown_block.contains("Pixel diversi: **2** su 2560 (0,08 %), fra (3, 4) e (6, 9)."), "{}", o.markdown_block);
        assert!(check("", "Sì, sono uguali.", std::slice::from_ref(&o)).0.contains("Pixel diversi: **2**"));
        assert_eq!(check("", "No, non sono uguali: cambiano due punti.", &[o]).1.status, "verified");
        let o = run("Are these two pictures identical?", &[a.clone(), a.clone()]).unwrap();
        assert!(o.markdown_block.contains("**They are identical, pixel by pixel.**"));
        // Two copies of large photos: nothing is said of their dots.
        assert!(!run("Sono identiche?", &[photo.clone(), photo]).unwrap().markdown_block.contains("ixel per"));
        assert!(run("ciao", &[]).is_none());
    }

    #[test]
    fn a_code_in_a_picture_is_read_word_for_word() {
        let d = tempfile::tempdir().unwrap();
        let (code, _, _) = crate::qr::QrStudioManager::render_qr_png_and_svg("https://example.com/ciao?x=1", [0, 0, 0, 255], [255; 4], "square", 400, None, &Default::default()).unwrap();
        let a = kept(d.path(), "qr.png", &code, code.dimensions());
        for q in ["Che cosa c'è qui?", "Che cosa dice questo codice QR?"] {
            assert!(run(q, std::slice::from_ref(&a)).unwrap().markdown_block.contains("- QR: `https://example.com/ciao?x=1`"), "{q}");
        }
    }
}
