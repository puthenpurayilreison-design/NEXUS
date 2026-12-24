//! Bar codes. The ones of shops (EAN), of cartons (ITF-14), of pallets (GS1-128) and the free one (Code 128), with their check
//! digit counted here; and everything that is no QR code but comes before a camera: also the squares of parts and the ones of tickets.
use crate::error::{NexusError, NexusResult};
use rxing::{
    BarcodeFormat as F, BinaryBitmap, DecodeHints, Luma8LuminanceSource, MultiFormatReader,
    common::HybridBinarizer,
    multi::{GenericMultipleBarcodeReader, MultipleBarcodeReader},
    oned::{Code128Writer, EAN8Writer, EAN13Writer, EANManufacturerOrgSupport, ITFWriter, OneDimensionalCodeWriter},
};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

fn no<T>(m: impl Into<String>) -> NexusResult<T> {
    Err(NexusError::Validation(m.into()))
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Bars {
    /// code128 | ean13 | ean8 | itf14 | gs1
    pub kind: String,
    pub value: String,
    /// The number is written below the bars.
    pub words: bool,
}
/// A bar code ready to be drawn.
pub struct Written {
    /// What a scanner says when it reads it.
    pub payload: String,
    pub shown: String,
    kind: &'static str,
    dark: Vec<bool>,
}

/// The last digit of the numbers of GS1: 3 and 1 in turn, from the right.
fn last_digit(body: &str) -> char {
    let sum: u32 = body.bytes().rev().enumerate().map(|(i, b)| u32::from(b - b'0') * if i % 2 == 0 { 3 } else { 1 }).sum();
    char::from(b'0' + ((10 - sum % 10) % 10) as u8)
}
/// The number with its check digit: added when it is missing, compared when it is there.
fn checked(raw: &str, long: usize, what: &str) -> NexusResult<String> {
    let d: String = raw.chars().filter(|c| !c.is_whitespace() && *c != '-').collect();
    if d.is_empty() {
        return no(format!("Write the {} digits of the {what}. The last one is counted by NEXUS.", long - 1));
    }
    if !d.bytes().all(|b| b.is_ascii_digit()) {
        return no(format!("{what} holds only digits."));
    }
    match d.len() {
        n if n == long - 1 => Ok(format!("{d}{}", last_digit(&d))),
        n if n == long => {
            let right = last_digit(&d[..long - 1]);
            if d.ends_with(right) { Ok(d) } else { no(format!("The last digit should be {right}: a digit is wrong or in the wrong place.")) }
        }
        n => no(format!("{what} has {} digits, or {long} with its check digit. This has {n}.", long - 1)),
    }
}

/// What the numbers in brackets of a GS1 code mean: (from, to, fixed length or 0, longest, words).
const PARTS: &[(u32, u32, usize, usize, &str)] = &[
    (0, 0, 18, 18, "Pallet or parcel (SSCC)"), (1, 1, 14, 14, "Article (GTIN)"), (2, 2, 14, 14, "Articles inside (GTIN)"), (10, 10, 0, 20, "Batch"),
    (11, 11, 6, 6, "Made on"), (12, 12, 6, 6, "To be paid by"), (13, 13, 6, 6, "Packed on"), (15, 15, 6, 6, "Best before"), (16, 16, 6, 6, "Sell by"), (17, 17, 6, 6, "Expires on"),
    (20, 20, 2, 2, "Variant"), (21, 21, 0, 20, "Serial number"), (30, 30, 0, 8, "How many"), (37, 37, 0, 8, "Pieces inside"),
    (240, 240, 0, 30, "More about the article"), (241, 241, 0, 30, "Part number of the customer"), (250, 250, 0, 30, "Second serial number"),
    (400, 400, 0, 30, "Order of the customer"), (401, 401, 0, 30, "Consignment"), (402, 402, 17, 17, "Shipment"), (403, 403, 0, 30, "Route"),
    (410, 417, 13, 13, "Place (GLN)"), (420, 420, 0, 20, "Postal code of the receiver"), (421, 421, 0, 12, "Country and postal code"), (422, 422, 3, 3, "Country of origin"),
    (3100, 3105, 6, 6, "Net weight in kg"), (3300, 3305, 6, 6, "Gross weight in kg"), (3110, 3115, 6, 6, "Length in m"), (3920, 3929, 0, 15, "Price"),
    (8005, 8005, 6, 6, "Price of a unit"), (8008, 8008, 0, 12, "Made on, with the hour"), (90, 99, 0, 90, "Agreed between the two sides"),
];
fn part(ai: &str) -> Option<&'static (u32, u32, usize, usize, &'static str)> {
    let n: u32 = ai.parse().ok()?;
    PARTS.iter().find(|p| (p.0..=p.1).contains(&n) && (if p.1 < 100 { 2 } else if p.1 < 1000 { 3 } else { 4 }) == ai.len())
}
/// "(01)08001234567890(10)LOTTO7" in pieces.
fn pieces(t: &str) -> Option<Vec<(String, String)>> {
    let mut out = Vec::new();
    let mut rest = t.trim();
    while !rest.is_empty() {
        let (ai, more) = rest.strip_prefix('(')?.split_once(')')?;
        // A bracket inside a value is allowed only as the beginning of the next number.
        let end = more.match_indices('(').map(|(i, _)| i).find(|i| more[i + 1..].split_once(')').is_some_and(|(n, _)| part(n).is_some())).unwrap_or(more.len());
        out.push((ai.trim().to_string(), more[..end].trim().to_string()));
        rest = &more[end..];
    }
    (!out.is_empty()).then_some(out)
}
fn gs1(raw: &str) -> NexusResult<(String, String)> {
    let flat: String = raw.chars().filter(|c| !c.is_whitespace()).collect();
    // Seventeen or eighteen digits alone are what everybody means: the number of a pallet.
    let raw = if matches!(flat.len(), 17 | 18) && flat.bytes().all(|b| b.is_ascii_digit()) { format!("(00){flat}") } else { raw.to_string() };
    let Some(list) = pieces(&raw) else {
        return no("Write what follows each number in brackets: (00) and the number of the pallet, or (01) and the article, (10) and the batch.");
    };
    let (mut shown, mut coded) = (String::new(), String::new());
    for (i, (ai, value)) in list.iter().enumerate() {
        let Some(&(from, _, fixed, most, words)) = part(ai) else {
            return no(format!("({ai}) is not among the numbers NEXUS knows. Common ones are (00), (01), (10), (15), (17), (21) and (37)."));
        };
        let value = match from {
            0 => checked(value, 18, "SSCC")?,
            1 | 2 => checked(value, 14, "GTIN")?,
            410 => checked(value, 13, "GLN")?,
            _ => value.clone(),
        };
        if value.is_empty() || fixed > 0 && value.len() != fixed || value.len() > most || !value.bytes().all(|b| (0x21..0x7f).contains(&b)) {
            return no(format!("({ai}) {words}: {}.", if fixed > 0 { format!("exactly {fixed} digits") } else { format!("1 to {most} letters or digits, without spaces") }));
        }
        if matches!(from, 11..=17) && !(value.bytes().all(|b| b.is_ascii_digit()) && (1..=12).contains(&value[2..4].parse::<u32>().unwrap_or(0)) && value[4..].parse::<u32>().unwrap_or(99) <= 31) {
            return no(format!("({ai}) {words}: six digits, year month day, like 261224."));
        }
        shown.push_str(&format!("({ai}){value}"));
        coded.push_str(ai);
        coded.push_str(&value);
        // After a part that has no fixed length a separator says where it ends.
        if fixed == 0 && i + 1 < list.len() {
            coded.push('\u{f1}');
        }
    }
    Ok((shown, format!("\u{f1}{coded}")))
}

impl Bars {
    pub fn write(&self) -> NexusResult<Written> {
        let bad = |e: rxing::Exceptions| NexusError::Validation(format!("This cannot become bars: {e}"));
        let v = self.value.trim();
        let (kind, payload, shown, dark) = match self.kind.as_str() {
            "ean13" => {
                let n = checked(v, 13, "EAN-13")?;
                ("ean13", n.clone(), n.clone(), EAN13Writer.encode_oned(&n).map_err(bad)?)
            }
            "ean8" => {
                let n = checked(v, 8, "EAN-8")?;
                ("ean8", n.clone(), n.clone(), EAN8Writer.encode_oned(&n).map_err(bad)?)
            }
            "itf14" => {
                let n = checked(v, 14, "ITF-14")?;
                ("itf14", n.clone(), format!("{} {} {} {} {}", &n[..1], &n[1..3], &n[3..8], &n[8..13], &n[13..]), ITFWriter.encode_oned(&n).map_err(bad)?)
            }
            "gs1" => {
                let (shown, coded) = gs1(v)?;
                ("gs1", shown.clone(), shown, Code128Writer.encode_oned(&coded).map_err(bad)?)
            }
            _ => {
                if v.is_empty() {
                    return no("Write what the bars say.");
                }
                if v.len() > 60 || !v.bytes().all(|b| (0x20..0x7f).contains(&b)) {
                    return no("Code 128 holds up to 60 plain letters, digits and signs, without accents. A QR code holds more.");
                }
                ("code128", v.to_string(), v.to_string(), Code128Writer.encode_oned(v).map_err(bad)?)
            }
        };
        Ok(Written { payload, shown, kind, dark })
    }
}

impl Written {
    /// The drawing, `px` pixels wide at most: every bar has a whole number of pixels, or it could not be read.
    pub fn draw(&self, words: bool, fg: &str, bg: Option<&str>, px: u32) -> (String, u32, u32) {
        let n = self.dark.len();
        let ean = matches!(self.kind, "ean13" | "ean8");
        let (left, right) = if self.kind == "ean13" { (11, 7) } else if ean { (7, 7) } else { (10, 10) };
        let (wide, top) = (n + left + right, 4);
        let bar = if ean { n * 62 / 100 } else { (n * 28 / 100).clamp(34, 70) };
        let below = if words { 11 } else { 4 };
        let high = top + bar + below;
        let field = (px as usize / wide).max(1);
        let (w, h) = (wide * field, high * field);
        // The marks at the ends and in the middle of an EAN reach down between the digits.
        let long = |x: usize| ean && words && (x < 3 || x >= n - 3 || (n / 2 - 2..=n / 2 + 2).contains(&x));
        let mut d = String::new();
        let mut x = 0;
        while x < n {
            if !self.dark[x] {
                x += 1;
                continue;
            }
            let from = x;
            while x < n && self.dark[x] && long(x) == long(from) {
                x += 1;
            }
            let (run, deep) = (x - from, bar + if long(from) { 5 } else { 0 });
            d.push_str(&format!("M{} {top}h{run}v{deep}h-{run}z", from + left));
        }
        let mut svg = format!(r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {wide} {high}" width="{w}" height="{h}">"#);
        if let Some(bg) = bg {
            svg.push_str(&format!(r#"<rect width="{wide}" height="{high}" fill="{bg}"/>"#));
        }
        svg.push_str(&format!(r#"<path fill="{fg}" d="{d}"/>"#));
        if words {
            let base = top + bar + 8;
            let mut text = |t: &str, from: f64, room: f64, size: f64| {
                // Every digit has its own place: spread by hand, a drawing program and a printer agree on it.
                let step = room / t.chars().count() as f64;
                for (i, c) in t.chars().enumerate() {
                    if c != ' ' {
                        let c = match c { '&' => "&amp;".into(), '<' => "&lt;".into(), '>' => "&gt;".into(), c => c.to_string() };
                        svg.push_str(&format!(r#"<text x="{:.2}" y="{base}" font-size="{size:.2}" font-family="Consolas, 'DejaVu Sans Mono', Menlo, monospace" text-anchor="middle" fill="{fg}">{c}</text>"#, from + step * (i as f64 + 0.5)));
                    }
                }
            };
            let l = left as f64;
            match self.kind {
                "ean13" => {
                    text(&self.payload[..1], l - 9.0, 7.0, 9.0);
                    text(&self.payload[1..7], l + 3.5, 41.0, 9.0);
                    text(&self.payload[7..], l + 50.5, 41.0, 9.0);
                }
                "ean8" => {
                    text(&self.payload[..4], l + 3.5, 27.0, 9.0);
                    text(&self.payload[4..], l + 36.5, 27.0, 9.0);
                }
                _ => {
                    let many = self.shown.chars().count() as f64;
                    let step = (n as f64 / many).min(6.4);
                    text(&self.shown, l + (n as f64 - step * many) / 2.0, step * many, (step * 1.55).min(8.5));
                }
            }
        }
        svg.push_str("</svg>");
        (svg, w as u32, h as u32)
    }
}

/// Something that was read and is no QR code.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Found {
    pub text: String,
    pub format: &'static str,
}
fn name(f: &F) -> &'static str {
    match f {
        F::EAN_13 => "EAN-13",
        F::EAN_8 => "EAN-8",
        F::UPC_A => "UPC-A",
        F::UPC_E => "UPC-E",
        F::CODE_128 => "Code 128",
        F::CODE_39 => "Code 39",
        F::CODE_93 => "Code 93",
        F::ITF => "ITF",
        F::DATA_MATRIX => "Data Matrix",
        F::PDF_417 => "PDF417",
        F::AZTEC => "Aztec",
        _ => "Code",
    }
}
/// Every other code in a picture, as a scanner at a till would find it, also turned by a quarter.
pub fn read(luma: &image::GrayImage) -> Vec<Found> {
    let Ok(source) = Luma8LuminanceSource::new(luma.as_raw().clone(), luma.width(), luma.height()) else { return Vec::new() };
    let hints = DecodeHints {
        TryHarder: Some(true),
        PossibleFormats: Some(HashSet::from([F::EAN_13, F::EAN_8, F::UPC_A, F::UPC_E, F::CODE_128, F::CODE_39, F::CODE_93, F::ITF, F::DATA_MATRIX, F::PDF_417, F::AZTEC])),
        // Short ones are found by chance in any pattern of lines.
        AllowedLengths: Some(vec![10, 12, 14, 16, 18, 20, 22, 24, 44]),
        AssumeGs1: Some(true),
        ..Default::default()
    };
    let mut out: Vec<Found> = Vec::new();
    let all = GenericMultipleBarcodeReader::new(MultiFormatReader::default()).decode_multiple_with_hints(&mut BinaryBitmap::new(HybridBinarizer::new(source)), &hints).unwrap_or_default();
    for r in all {
        let (text, format) = (r.getText(), name(r.getBarcodeFormat()));
        // Code 39 has no check digit: three letters are more often a shadow than a code.
        if text.is_empty() || (format == "Code 39" && text.len() < 4) {
            continue;
        }
        let f = match text.strip_prefix("]C1").and_then(from_gs1) {
            Some(t) => Found { text: t, format: "GS1-128" },
            None => Found { text: text.trim_start_matches("]C1").to_string(), format },
        };
        if !out.contains(&f) {
            out.push(f);
        }
    }
    out
}
/// "0108001234567890\u{1d}…" with its numbers in brackets again.
fn from_gs1(t: &str) -> Option<String> {
    let (mut out, mut rest) = (String::new(), t);
    while !rest.is_empty() {
        let (ai, p) = [2, 3, 4].iter().find_map(|n| rest.get(..*n).and_then(|ai| part(ai).map(|p| (ai, p))))?;
        let body = &rest[ai.len()..];
        let end = body.find('\u{1d}').unwrap_or(body.len());
        let end = if p.2 > 0 { p.2.min(end) } else { end };
        out.push_str(&format!("({ai}){}", body.get(..end)?));
        rest = body[end..].trim_start_matches('\u{1d}');
    }
    (!out.is_empty()).then_some(out)
}

/// What the number says to a person: (label, words).
pub fn facts(f: &Found) -> Vec<(String, String)> {
    let mut out = vec![("Kind".to_string(), format!("{}{}", f.format, match f.format { "EAN-13" | "EAN-8" | "UPC-A" | "UPC-E" => ", an article of a shop", "ITF" if f.text.len() == 14 => ", a carton", "GS1-128" => ", goods on their way", "PDF417" | "Aztec" => ", often a ticket", _ => "" }))];
    if let Some(list) = pieces(&f.text).filter(|_| f.format == "GS1-128") {
        for (ai, v) in list {
            let Some(p) = part(&ai) else { continue };
            let day = matches!(p.0, 11..=17) && v.len() == 6;
            out.push((p.4.to_string(), if day { format!("{} 20{}-{}{}", "", &v[..2], &v[2..4], if &v[4..] == "00" { String::new() } else { format!("-{}", &v[4..]) }).trim().to_string() } else { v }));
        }
        return out;
    }
    out.push((if f.text.bytes().all(|b| b.is_ascii_digit()) { "Number" } else { "Content" }.into(), f.text.clone()));
    if matches!(f.format, "EAN-13" | "UPC-A") {
        // The first digits name the office that gave the number out, not where the thing was made.
        if let Some(c) = EANManufacturerOrgSupport::default().lookupCountryIdentifier(&if f.format == "UPC-A" { format!("0{}", f.text) } else { f.text.clone() }) {
            out.push(("Company registered in".into(), c.to_string()));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    fn made(kind: &str, value: &str) -> NexusResult<Written> {
        Bars { kind: kind.into(), value: value.into(), words: true }.write()
    }
    pub(super) fn picture(w: &Written) -> image::GrayImage {
        let (svg, ..) = w.draw(true, "#000000", Some("#FFFFFF"), 1000);
        image::imageops::grayscale(&crate::pictures::draw_as_large_as_it_says(&svg).unwrap())
    }

    #[test]
    fn the_last_digit_is_counted() {
        assert_eq!(made("ean13", "400638133393").unwrap().payload, "4006381333931");
        assert_eq!(made("ean13", "4 006381 333931").unwrap().payload, "4006381333931");
        assert_eq!(made("ean8", "7351353").unwrap().payload, "73513537");
        assert_eq!(made("itf14", "1540014128876").unwrap().payload, "15400141288763");
        assert!(made("ean13", "4006381333932").err().unwrap().said().contains("should be 1"));
        assert!(made("ean13", "40063813339").is_err() && made("ean13", "40063813339A").is_err() && made("code128", "perché").is_err());
    }

    #[test]
    fn the_numbers_in_brackets() {
        let p = |v: &str| made("gs1", v).map(|w| w.payload);
        assert_eq!(p("34012345000000001").unwrap(), "(00)340123450000000017");
        assert_eq!(p("(01) 0950110153000 (17)261224(10)LOTTO-7(21)A(1)").unwrap(), "(01)09501101530003(17)261224(10)LOTTO-7(21)A(1)");
        for bad in ["(99)", "(55)1", "senza", "(17)261324", "(01)123", "(10)con spazio"] {
            assert!(p(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn what_is_drawn_is_read_again() {
        for (kind, value, format, text) in [
            ("ean13", "4006381333931", "EAN-13", "4006381333931"), ("ean8", "73513537", "EAN-8", "73513537"), ("itf14", "15400141288763", "ITF", "15400141288763"),
            ("code128", "A-01-03 Scaffale", "Code 128", "A-01-03 Scaffale"), ("gs1", "340123450000000017", "GS1-128", "(00)340123450000000017"), ("gs1", "(01)09501101530003(10)LOTTO7(37)24", "GS1-128", "(01)09501101530003(10)LOTTO7(37)24"),
        ] {
            let w = made(kind, value).unwrap();
            assert_eq!(read(&picture(&w)), [Found { text: text.into(), format }], "{kind}");
            assert_eq!(read(&image::imageops::rotate90(&picture(&w))), [Found { text: text.into(), format }], "{kind}, standing");
        }
        assert_eq!(facts(&Found { text: "8001234567895".into(), format: "EAN-13" })[2].1, "IT");
        assert!(facts(&Found { text: "(17)261224(10)L7".into(), format: "GS1-128" }).contains(&("Expires on".into(), "2026-12-24".into())));
    }
}
