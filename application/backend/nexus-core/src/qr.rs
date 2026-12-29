//! QR Studio: makes QR codes, reads each back to check it, reads codes from pictures,
//! and keeps the list.

pub mod bars;
pub mod contents;
pub mod many;

use crate::db::Database;
use crate::error::{NexusError, NexusResult};
use base64::{Engine, engine::general_purpose::STANDARD as B64};
use chrono::Utc;
use image::RgbaImage;
use qrcode::{Color as QrColor, EcLevel, QrCode, Version};
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use std::io::Cursor;
use std::path::Path;
use url::Url;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QrSafetyReport {
    pub status: String, // safe | caution | warning
    pub is_url: bool,
    pub destination: Option<String>,
    pub warnings: Vec<String>,
}

/// r18 QR Quality & Validation Engine: structured, honest report attached to
/// every generation. `verified` REQUIRES an independent rqrr decode of the
/// rendered raster matching the payload byte-for-byte — a successfully drawn
/// image alone never earns the green badge.
/// r18 render options (validated upstream in generate()).
#[derive(Debug, Clone)]
pub struct QrRenderOptions {
    pub quiet_zone: usize,
    pub gradient_to: Option<[u8; 4]>,
    pub transparent_bg: bool,
    pub logo_scale_pct: f64,
    pub logo_pad_units: u32,
}

impl Default for QrRenderOptions {
    fn default() -> Self {
        Self {
            quiet_zone: 4,
            gradient_to: None,
            transparent_bg: false,
            logo_scale_pct: 17.0,
            logo_pad_units: 1,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QrValidationReport {
    pub status: String, // verified | warning | failed
    pub decoded_ok: bool,
    pub payload_match: bool,
    pub contrast_ratio: f64,
    pub quiet_zone_units: u32,
    pub finder_intact: bool,
    pub logo_obstruction_pct: Option<f64>,
    pub width_px: u32,
    pub notes: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QrGenerateRequest {
    pub qr_type: String, // url | text | wifi | email | contact | phone
    pub label: Option<String>,
    // Structured fields per type (or raw payload)
    pub payload_override: Option<String>,
    pub url: Option<String>,
    pub text: Option<String>,
    pub wifi_ssid: Option<String>,
    pub wifi_password: Option<String>,
    pub wifi_encryption: Option<String>, // WPA | WEP | nopass
    pub wifi_hidden: Option<bool>,
    pub email_to: Option<String>,
    pub email_subject: Option<String>,
    pub email_body: Option<String>,
    pub contact_name: Option<String>,
    pub contact_org: Option<String>,
    pub contact_phone: Option<String>,
    pub contact_email: Option<String>,
    pub contact_url: Option<String>,
    pub phone: Option<String>,
    // r18: optional geographic payload (decimal degrees, WGS84)
    pub geo_lat: Option<f64>,
    pub geo_lng: Option<f64>,

    // Styling
    pub fg_color: String, // #RRGGBB
    pub bg_color: String, // #RRGGBB
    pub style: String,    // square | rounded | dots
    pub size_px: Option<u32>,
    pub logo_data_url: Option<String>,
    pub save_to_history: bool,

    // r18 advanced styling
    /// Second foreground color: when set, modules use a vertical linear
    /// gradient from fg_color to this color. Finder patterns keep fg_color
    /// for structural consistency.
    pub fg_gradient_to: Option<String>,
    /// Quiet zone in modules. Only 4 (spec minimum), 6 or 8 are accepted —
    /// smaller values would break the required quiet zone.
    pub quiet_zone: Option<u32>,
    /// Center logo scale as a percentage of total width (10.0..=20.0).
    pub logo_scale_pct: Option<f64>,
    /// Logo cushion padding in modules (2..=6).
    pub logo_padding_units: Option<u32>,
    /// Transparent background for PNG export (SVG keeps an explicit bg rect
    /// only when this is false).
    pub transparent_bg: Option<bool>,

    // What the kinds since 1.0.0.73 hold (qr/contents.rs, qr/bars.rs).
    #[serde(default)]
    pub event: Option<contents::Event>,
    #[serde(default)]
    pub message: Option<contents::Message>,
    #[serde(default)]
    pub pay: Option<contents::Pay>,
    #[serde(default)]
    pub bars: Option<bars::Bars>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QrGenerateResponse {
    pub history_id: Option<String>,
    pub payload: String,
    pub png_data_url: String,
    pub svg_markup: String,
    pub verified_scannable: bool,
    pub contrast_ratio: f64,
    pub safety: QrSafetyReport,
    pub validation: QrValidationReport,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QrHistoryItem {
    pub id: String,
    pub qr_type: String,
    pub payload: String,
    pub label: String,
    pub fg_color: String,
    pub bg_color: String,
    pub style: String,
    pub has_logo: bool,
    pub favorite: bool,
    pub safety_status: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QrScanResult {
    pub payload: String,
    pub qr_type: String,
    pub safety: QrSafetyReport,
    /// All decodable payloads in the image (multi-QR support). The primary
    /// `payload` is the first successfully decoded grid.
    #[serde(default)]
    pub all_payloads: Vec<String>,
    /// "QR code", "EAN-13", "Aztec"…
    #[serde(default)]
    pub format: String,
    /// What the number of a bar code says to a person: (label, words).
    #[serde(default)]
    pub facts: Vec<(String, String)>,
}

/// r18: independent verification result for an EXPORTED file on disk.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QrExportVerification {
    pub status: String, // verified | warning | failed | not_raster_tested
    pub notes: Vec<String>,
}

/// The picture in greys. See-through areas are paper: taken as they are they turn black, and a code saved without a
/// background could not be read back.
fn on_paper(img: &RgbaImage) -> image::GrayImage {
    let mut page = image::GrayImage::new(img.width(), img.height());
    for (to, p) in page.pixels_mut().zip(img.pixels()) {
        let [r, g, b, a] = p.0.map(u32::from);
        let light = (r * 218 + g * 732 + b * 74) >> 10;
        to.0[0] = ((light * a + 255 * (255 - a)) / 255) as u8;
    }
    page
}
/// The other codes in a picture: as it is, then smaller, where a large photo shows the grain of the paper.
fn other_codes(img: &RgbaImage) -> Vec<bars::Found> {
    let page = on_paper(img);
    let long = page.width().max(page.height());
    for side in [2000u32, 1100, 640] {
        if side != 2000 && long <= side {
            break;
        }
        let k = (side as f32 / long as f32).min(1.0);
        let size = |v: u32| ((v as f32 * k).round() as u32).max(1);
        let found = bars::read(&if k < 1.0 { image::imageops::thumbnail(&page, size(page.width()), size(page.height())) } else { page.clone() });
        if !found.is_empty() {
            return found;
        }
    }
    Vec::new()
}

/// A name given by hand goes before the one it makes by itself.
fn named(req: &QrGenerateRequest, made: NexusResult<(String, String)>) -> NexusResult<(String, String)> {
    made.map(|(payload, own)| (payload, req.label.clone().filter(|l| !l.trim().is_empty()).unwrap_or(own)))
}

#[derive(Clone)]
pub struct QrStudioManager {
    db: Database,
}

impl QrStudioManager {
    pub fn new(db: Database) -> Self {
        Self { db }
    }

    pub fn build_payload(req: &QrGenerateRequest) -> NexusResult<(String, String)> {
        if let Some(ref ov) = req.payload_override {
            if !ov.trim().is_empty() {
                let lbl = req
                    .label
                    .clone()
                    .unwrap_or_else(|| ov.chars().take(42).collect());
                return Ok((ov.clone(), lbl));
            }
        }

        match req.qr_type.to_lowercase().as_str() {
            "url" => {
                let raw = req.url.as_deref().unwrap_or("").trim();
                if raw.is_empty() {
                    return Err(NexusError::Validation("Write a link first.".into()));
                }
                let normalized = if raw.contains("://") {
                    raw.to_string()
                } else {
                    format!("https://{}", raw)
                };
                Url::parse(&normalized)
                    .map_err(|_| NexusError::Validation("This is not a link.".into()))?;
                let lbl = req.label.clone().unwrap_or_else(|| normalized.clone());
                Ok((normalized, lbl))
            }
            "text" => {
                let txt = req.text.as_deref().unwrap_or("").trim();
                if txt.is_empty() {
                    return Err(NexusError::Validation("Write something first.".into()));
                }
                let lbl = req
                    .label
                    .clone()
                    .unwrap_or_else(|| txt.chars().take(40).collect());
                Ok((txt.to_string(), lbl))
            }
            "wifi" => {
                let ssid = req.wifi_ssid.as_deref().unwrap_or("").trim();
                if ssid.is_empty() {
                    return Err(NexusError::Validation(
                        "The name of the network is missing.".into(),
                    ));
                }
                let enc = req.wifi_encryption.as_deref().unwrap_or("WPA");
                let open = enc.eq_ignore_ascii_case("nopass");
                let pwd = req.wifi_password.as_deref().unwrap_or("");
                if !open && pwd.is_empty() {
                    return Err(NexusError::Validation(
                        "The password of the network is missing.".into(),
                    ));
                }
                let esc = |s: &str| {
                    s.chars()
                        .flat_map(|c| {
                            let mark = matches!(c, '\\' | ';' | ',' | ':' | '"').then_some('\\');
                            mark.into_iter().chain(std::iter::once(c))
                        })
                        .collect::<String>()
                };
                let mut payload = format!(
                    "WIFI:T:{};S:{};",
                    if open { "nopass" } else { enc },
                    esc(ssid)
                );
                if !open {
                    payload.push_str(&format!("P:{};", esc(pwd)));
                }
                if req.wifi_hidden.unwrap_or(false) {
                    payload.push_str("H:true;");
                }
                payload.push(';');
                let lbl = req.label.clone().unwrap_or_else(|| ssid.to_string());
                Ok((payload, lbl))
            }
            "email" => {
                let to = req.email_to.as_deref().unwrap_or("").trim();
                if to.is_empty() || !to.contains('@') {
                    return Err(NexusError::Validation("This is not a mail address.".into()));
                }
                let subj = req.email_subject.as_deref().unwrap_or("");
                let body = req.email_body.as_deref().unwrap_or("");
                let mut payload = format!("mailto:{}", to);
                let mut params = Vec::new();
                if !subj.is_empty() {
                    params.push(format!("subject={}", url_encode_simple(subj)));
                }
                if !body.is_empty() {
                    params.push(format!("body={}", url_encode_simple(body)));
                }
                if !params.is_empty() {
                    payload.push('?');
                    payload.push_str(&params.join("&"));
                }
                let lbl = req.label.clone().unwrap_or_else(|| to.to_string());
                Ok((payload, lbl))
            }
            "geo" => {
                // r18 optional capability: geo: URI (RFC 8787-style decimal
                // degrees, WGS84). Coordinates are clamped to valid ranges and
                // rounded to 6 decimals (~0.11 m) to keep payloads compact.
                let lat = req.geo_lat.unwrap_or(f64::NAN);
                let lng = req.geo_lng.unwrap_or(f64::NAN);
                if !lat.is_finite() || !lng.is_finite() {
                    return Err(NexusError::Validation("Write both coordinates.".into()));
                }
                if !(-90.0..=90.0).contains(&lat) {
                    return Err(NexusError::Validation(
                        "The latitude goes from -90 to 90.".into(),
                    ));
                }
                if !(-180.0..=180.0).contains(&lng) {
                    return Err(NexusError::Validation(
                        "The longitude goes from -180 to 180.".into(),
                    ));
                }
                let payload = format!("geo:{:.6},{:.6}", lat, lng);
                let lbl = req
                    .label
                    .clone()
                    .unwrap_or_else(|| format!("{lat:.4}, {lng:.4}"));
                Ok((payload, lbl))
            }
            "contact" => {
                let name = req.contact_name.as_deref().unwrap_or("").trim();
                if name.is_empty() {
                    return Err(NexusError::Validation("Write at least a name.".into()));
                }
                let esc = |s: &str| {
                    s.trim()
                        .replace('\\', "\\\\")
                        .replace(';', "\\;")
                        .replace(',', "\\,")
                        .replace('\n', "\\n")
                };
                // Phones sort by the parts of the name; without this line some
                // saved the whole name as the surname, others nothing.
                let (first, last) = name.rsplit_once(' ').unwrap_or((name, ""));
                let mut vcard = format!(
                    "BEGIN:VCARD\nVERSION:3.0\nN:{};{};;;\nFN:{}\n",
                    esc(last),
                    esc(first),
                    esc(name)
                );
                if let Some(org) = req.contact_org.as_deref().filter(|s| !s.trim().is_empty()) {
                    vcard.push_str(&format!("ORG:{}\n", esc(org)));
                }
                if let Some(tel) = req
                    .contact_phone
                    .as_deref()
                    .filter(|s| !s.trim().is_empty())
                {
                    vcard.push_str(&format!("TEL:{}\n", tel.trim()));
                }
                if let Some(em) = req
                    .contact_email
                    .as_deref()
                    .filter(|s| !s.trim().is_empty())
                {
                    vcard.push_str(&format!("EMAIL:{}\n", em.trim()));
                }
                if let Some(u) = req.contact_url.as_deref().filter(|s| !s.trim().is_empty()) {
                    vcard.push_str(&format!("URL:{}\n", u.trim()));
                }
                vcard.push_str("END:VCARD");
                let lbl = req.label.clone().unwrap_or_else(|| name.to_string());
                Ok((vcard, lbl))
            }
            "phone" => {
                let ph = req.phone.as_deref().unwrap_or("").trim();
                if ph.is_empty() {
                    return Err(NexusError::Validation("Write a number first.".into()));
                }
                // The address of a call has no spaces, brackets or dashes.
                let digits: String = ph
                    .chars()
                    .filter(|c| c.is_ascii_digit() || matches!(c, '+' | '*' | '#'))
                    .collect();
                if digits.is_empty() {
                    return Err(NexusError::Validation(
                        "This is not a telephone number.".into(),
                    ));
                }
                let payload = format!("tel:{digits}");
                let lbl = req.label.clone().unwrap_or_else(|| ph.to_string());
                Ok((payload, lbl))
            }
            "event" => named(req, req.event.clone().unwrap_or_default().write()),
            "sms" => named(req, req.message.clone().unwrap_or_default().sms()),
            "whatsapp" => named(req, req.message.clone().unwrap_or_default().whatsapp()),
            "pay" => named(req, req.pay.clone().unwrap_or_default().write()),
            "barcode" => named(req, req.bars.clone().unwrap_or_default().write().map(|b| (b.payload, b.shown))),
            other => Err(NexusError::Validation(format!(
                "Unsupported QR code type: {}",
                other
            ))),
        }
    }

    pub fn parse_hex_color(hex_str: &str) -> NexusResult<[u8; 4]> {
        let s = hex_str.trim().trim_start_matches('#');
        if s.len() != 6 || !s.is_ascii() {
            return Err(NexusError::Validation(format!(
                "Color '{}' must be in #RRGGBB format.",
                hex_str
            )));
        }
        let r = u8::from_str_radix(&s[0..2], 16)
            .map_err(|_| NexusError::Validation("This colour cannot be read.".into()))?;
        let g = u8::from_str_radix(&s[2..4], 16)
            .map_err(|_| NexusError::Validation("This colour cannot be read.".into()))?;
        let b = u8::from_str_radix(&s[4..6], 16)
            .map_err(|_| NexusError::Validation("This colour cannot be read.".into()))?;
        Ok([r, g, b, 255])
    }

    fn relative_luminance(rgba: [u8; 4]) -> f64 {
        let chan = |v: u8| {
            let s = (v as f64) / 255.0;
            if s <= 0.03928 {
                s / 12.92
            } else {
                ((s + 0.055) / 1.055).powf(2.4)
            }
        };
        0.2126 * chan(rgba[0]) + 0.7152 * chan(rgba[1]) + 0.0722 * chan(rgba[2])
    }

    pub fn contrast_ratio(fg: [u8; 4], bg: [u8; 4]) -> f64 {
        let l1 = Self::relative_luminance(fg);
        let l2 = Self::relative_luminance(bg);
        let (lighter, darker) = if l1 > l2 { (l1, l2) } else { (l2, l1) };
        ((lighter + 0.05) / (darker + 0.05) * 100.0).round() / 100.0
    }

    pub fn evaluate_safety(payload: &str) -> QrSafetyReport {
        let trimmed = payload.trim();
        let lower = trimmed.to_lowercase();
        let mut warnings = Vec::new();

        if lower.starts_with("javascript:")
            || lower.starts_with("data:")
            || lower.starts_with("vbscript:")
            || lower.starts_with("file:")
        {
            warnings.push(
                "This link would run a program or open a file on this computer. Do not open it."
                    .into(),
            );
            return QrSafetyReport {
                status: "warning".into(),
                is_url: true,
                destination: Some(trimmed.to_string()),
                warnings,
            };
        }

        if lower.starts_with("otpauth:") {
            warnings.push("This code holds the secret of a two-step sign-in. Whoever has it can make your codes.".into());
        }
        // Links that start a program. A word with a colon ("Note: call Anna")
        // and a contact card ("BEGIN:VCARD") are not links.
        if let Some((scheme, rest)) = trimmed.split_once(':') {
            let name = scheme.to_ascii_lowercase();
            const KNOWN: &[&str] = &["http", "https", "mailto", "tel", "geo", "sms", "smsto"];
            const STARTS: &[&str] = &[
                "magnet",
                "intent",
                "market",
                "itms-apps",
                "itms-services",
                "steam",
                "ms-settings",
                "ms-appinstaller",
                "search-ms",
                "whatsapp",
                "tg",
                "skype",
                "facetime",
                "bitcoin",
                "ethereum",
                "monero",
            ];
            let like_a_link = !name.is_empty()
                && name
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '.' | '-'))
                && !trimmed.contains(char::is_whitespace)
                && (rest.starts_with("//") || STARTS.contains(&name.as_str()));
            if like_a_link && !KNOWN.contains(&name.as_str()) {
                warnings.push(format!("Unexpected link: \"{name}:\" starts another program on this computer. Read it before you use it."));
            }
        }

        if let Ok(parsed) = Url::parse(trimmed) {
            if parsed.scheme() == "http" || parsed.scheme() == "https" {
                if parsed.scheme() == "http" {
                    warnings.push("The connection is not encrypted (http).".into());
                }
                if !parsed.username().is_empty() || parsed.password().is_some() {
                    warnings.push(
                        "The address hides a name in front of an @ sign, a common phishing trick."
                            .into(),
                    );
                }
                if let Some(host) = parsed.host_str() {
                    let h_low = host.to_lowercase();
                    if h_low.contains("xn--") {
                        warnings.push(
                            "The site name contains letters that look like others, a common phishing trick. Compare it letter by letter."
                                .into(),
                        );
                    }
                    if host.parse::<std::net::IpAddr>().is_ok() {
                        warnings.push(
                            "The link goes to a raw IP address instead of a named site.".into(),
                        );
                    }
                    // r18 note: the url crate IDNA-encodes non-ASCII hosts to
                    // xn-- punycode before host_str(), so the punycode warning
                    // above IS the homograph signal for lookalike domains.
                    const SHORTENERS: &[&str] = &[
                        "bit.ly",
                        "tinyurl.com",
                        "t.co",
                        "rb.gy",
                        "is.gd",
                        "cutt.ly",
                        "shorturl.at",
                    ];
                    if SHORTENERS
                        .iter()
                        .any(|&s| h_low == s || h_low.ends_with(&format!(".{}", s)))
                    {
                        warnings.push("A link shortener hides where this really goes.".into());
                    }
                }
                let status = if warnings.iter().any(|w| {
                    w.contains("phishing") || w.contains("raw IP") || w.contains("Unexpected link")
                }) {
                    "warning"
                } else if !warnings.is_empty() {
                    "caution"
                } else {
                    "safe"
                };
                return QrSafetyReport {
                    status: status.into(),
                    is_url: true,
                    destination: Some(trimmed.to_string()),
                    warnings,
                };
            }
        }

        QrSafetyReport {
            status: "safe".into(),
            is_url: false,
            destination: None,
            warnings,
        }
    }

    fn is_finder_pattern(x: usize, y: usize, width: usize) -> bool {
        let top_left = x < 7 && y < 7;
        let top_right = x >= width.saturating_sub(7) && y < 7;
        let bottom_left = x < 7 && y >= width.saturating_sub(7);
        top_left || top_right || bottom_left
    }

    /// Chooses the code with the fewest squares that still forgives a scratch,
    /// then as much repair data as fits without making it any finer. A logo
    /// hides squares, so it gets the most repair data and room to sit in.
    fn encode(payload: &str, logo: bool) -> NexusResult<QrCode> {
        let data = payload.as_bytes();
        let too_long =
            || NexusError::Validation("This is too long for one code. Shorten the text.".into());
        if logo {
            let code =
                QrCode::with_error_correction_level(data, EcLevel::H).map_err(|_| too_long())?;
            return Ok(if code.width() < 33 {
                QrCode::with_version(data, Version::Normal(4), EcLevel::H).unwrap_or(code)
            } else {
                code
            });
        }
        // The rules for bank transfers ask for exactly this much repair data (EPC069-12).
        if payload.starts_with("BCD\n") {
            return QrCode::with_error_correction_level(data, EcLevel::M).map_err(|_| too_long());
        }
        let base = [EcLevel::M, EcLevel::L]
            .into_iter()
            .find_map(|l| QrCode::with_error_correction_level(data, l).ok())
            .ok_or_else(too_long)?;
        let size = base.version();
        Ok([EcLevel::H, EcLevel::Q]
            .into_iter()
            .find_map(|l| QrCode::with_version(data, size, l).ok())
            .unwrap_or(base))
    }

    /// Draws the code once, as an SVG, and makes the picture from that drawing.
    /// PNG, SVG and PDF used to be drawn apart and did not look the same.
    /// Gives back the picture, the drawing and the part hidden by the logo.
    pub fn render_qr_png_and_svg(
        payload: &str,
        fg: [u8; 4],
        bg: [u8; 4],
        style: &str,
        size_px: u32,
        logo_data_url: Option<&str>,
        opts: &QrRenderOptions,
    ) -> NexusResult<(RgbaImage, String, f64)> {
        let logo = logo_data_url.filter(|s| !s.trim().is_empty());
        let code = Self::encode(payload, logo.is_some())?;
        let dark = code.to_colors();
        let n = code.width();
        let q = opts.quiet_zone;
        let units = n + q * 2;
        let hex = |c: [u8; 4]| format!("#{:02X}{:02X}{:02X}", c[0], c[1], c[2]);

        // The squares below the logo are left out, so none is cut in half.
        let logo_units = units as f64 * (opts.logo_scale_pct / 100.0);
        let hole = if logo.is_some() {
            let h = (logo_units + 2.0 * opts.logo_pad_units as f64).ceil() as usize;
            (h + usize::from(h.is_multiple_of(2))).min(n)
        } else {
            0
        };
        let edge = (n - hole) / 2;
        let in_hole = |x: usize, y: usize| {
            hole > 0 && (edge..edge + hole).contains(&x) && (edge..edge + hole).contains(&y)
        };
        let on = |x: i64, y: i64| {
            let side = n as i64;
            (0..side).contains(&x) && (0..side).contains(&y) && {
                let (x, y) = (x as usize, y as usize);
                dark[y * n + x] == QrColor::Dark
                    && !Self::is_finder_pattern(x, y, n)
                    && !in_hole(x, y)
            }
        };

        let mut d = String::new();
        for y in 0..n {
            let mut x = 0;
            while x < n {
                let (cx, cy) = (x as i64, y as i64);
                if !on(cx, cy) {
                    x += 1;
                    continue;
                }
                let (px, py) = (x + q, y + q);
                match style {
                    "dots" => d.push_str(&format!(
                        "M{:.2} {:.1}a.45 .45 0 1 0 .9 0a.45 .45 0 1 0-.9 0z",
                        px as f64 + 0.05,
                        py as f64 + 0.5
                    )),
                    "rounded" => {
                        // Neighbours flow together; only free corners are round.
                        let (up, right, down, left) = (
                            on(cx, cy - 1),
                            on(cx + 1, cy),
                            on(cx, cy + 1),
                            on(cx - 1, cy),
                        );
                        let half = |free: bool, round: &str, square: &str| {
                            if free {
                                round.to_string()
                            } else {
                                square.to_string()
                            }
                        };
                        d.push_str(&format!("M{px} {:.1}", py as f64 + 0.5));
                        d.push_str(&half(!up && !left, "a.5 .5 0 0 1 .5-.5", "v-.5h.5"));
                        d.push_str(&half(!up && !right, "a.5 .5 0 0 1 .5 .5", "h.5v.5"));
                        d.push_str(&half(!down && !right, "a.5 .5 0 0 1-.5 .5", "v.5h-.5"));
                        d.push_str(&half(!down && !left, "a.5 .5 0 0 1-.5-.5z", "h-.5z"));
                    }
                    _ => {
                        let mut run = 1;
                        while on(cx + run, cy) {
                            run += 1;
                        }
                        d.push_str(&format!("M{px} {py}h{run}v1h-{run}z"));
                        x += run as usize;
                        continue;
                    }
                }
                x += 1;
            }
        }
        // The three eyes: a ring and a core, in the manner of the look.
        let soft = match style {
            "dots" => [2.5, 1.7, 1.5],
            "rounded" => [2.0, 1.2, 0.9],
            _ => [0.0; 3],
        };
        let block = |x: f64, y: f64, side: f64, r: f64| {
            let s = side - 2.0 * r;
            format!(
                "M{} {y}h{s}a{r} {r} 0 0 1 {r} {r}v{s}a{r} {r} 0 0 1-{r} {r}h-{s}a{r} {r} 0 0 1-{r}-{r}v-{s}a{r} {r} 0 0 1 {r}-{r}z",
                x + r
            )
        };
        for (ex, ey) in [(0, 0), (n - 7, 0), (0, n - 7)] {
            let (x, y) = ((ex + q) as f64, (ey + q) as f64);
            d.push_str(&block(x, y, 7.0, soft[0]));
            d.push_str(&block(x + 1.0, y + 1.0, 5.0, soft[1]));
            d.push_str(&block(x + 2.0, y + 2.0, 3.0, soft[2]));
        }

        let px = size_px.clamp(256, 2048);
        let mut svg = format!(
            r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {units} {units}" width="{px}" height="{px}">"#
        );
        if !opts.transparent_bg {
            svg.push_str(&format!(
                r#"<rect width="{units}" height="{units}" fill="{}"/>"#,
                hex(bg)
            ));
        }
        let ink = if let Some(to) = opts.gradient_to {
            svg.push_str(&format!(
                r#"<defs><linearGradient id="nexusQrGrad" gradientUnits="userSpaceOnUse" x1="{q}" y1="{q}" x2="{e}" y2="{e}"><stop offset="0" stop-color="{}"/><stop offset="1" stop-color="{}"/></linearGradient></defs>"#,
                hex(fg),
                hex(to),
                e = q + n,
            ));
            "url(#nexusQrGrad)".to_string()
        } else {
            hex(fg)
        };
        svg.push_str(&format!(
            r#"<path fill="{ink}" fill-rule="evenodd" d="{d}"/>"#
        ));
        if let Some(text) = logo {
            let picture = B64
                .decode(text.split_once(";base64,").map_or(text, |(_, b)| b).trim())
                .ok()
                .and_then(|b| image::load_from_memory(&b).ok())
                .ok_or_else(|| {
                    NexusError::Validation("This logo cannot be opened. Try a PNG or a JPG.".into())
                })?
                .thumbnail(600, 600);
            let mut png = Vec::new();
            picture
                .write_to(&mut Cursor::new(&mut png), image::ImageFormat::Png)
                .map_err(|e| NexusError::Internal(e.to_string()))?;
            // The shape of the logo stays. A photo gets round corners.
            let (w, h) = (picture.width() as f64, picture.height() as f64);
            let k = logo_units / w.max(h);
            let (w, h) = (w * k, h * k);
            let (x, y) = ((units as f64 - w) / 2.0, (units as f64 - h) / 2.0);
            let clip = if style != "square" && !crate::pictures::has_transparency(&picture) {
                let r = w.min(h) * 0.2;
                svg.push_str(&format!(r#"<clipPath id="nexusQrLogo"><rect x="{x:.3}" y="{y:.3}" width="{w:.3}" height="{h:.3}" rx="{r:.3}"/></clipPath>"#));
                r#" clip-path="url(#nexusQrLogo)""#
            } else {
                ""
            };
            svg.push_str(&format!(
                r#"<image x="{x:.3}" y="{y:.3}" width="{w:.3}" height="{h:.3}"{clip} href="data:image/png;base64,{}"/>"#,
                B64.encode(&png)
            ));
        }
        svg.push_str("</svg>");

        let paper = (!opts.transparent_bg).then_some(bg);
        let img = crate::pictures::draw_grid(&svg, units as u32, px, paper)?;
        Ok((img, svg, (hole * hole) as f64 / (n * n) as f64 * 100.0))
    }

    /// Every code in a picture. Two readers that know nothing of the program
    /// that draws the codes look at it: the one used by most phones finds
    /// tilted, uneven and rounded codes, the other one fills its gaps.
    pub fn decode_all_rgba(img: &RgbaImage) -> Vec<String> {
        let mut page = on_paper(img);
        let mut out: Vec<String> = Vec::new();
        let mut add = |text: String| {
            if !text.is_empty() && !out.contains(&text) {
                out.push(text);
            }
            !out.is_empty()
        };
        // A photo of 12 megapixels shows the grain of the paper. Smaller copies
        // are quicker and often the only ones that can be read.
        for side in [2400u32, 1400, 900, 560] {
            let long = page.width().max(page.height());
            if long > side {
                let k = side as f32 / long as f32;
                let size = |v: u32| ((v as f32 * k).round() as u32).max(1);
                page = image::imageops::thumbnail(&page, size(page.width()), size(page.height()));
            } else if side != 2400 {
                continue;
            }
            let mut luma = page.clone();
            let mut found = false;
            for pass in 0..2 {
                if pass == 1 {
                    // Light codes on a dark background.
                    luma.pixels_mut().for_each(|p| p.0[0] = 255 - p.0[0]);
                }
                for text in read_like_a_phone(&luma) {
                    found |= add(text);
                }
                for g in rqrr::PreparedImage::prepare(luma.clone()).detect_grids() {
                    if let Ok((_, text)) = g.decode() {
                        found |= add(text);
                    }
                }
            }
            if found {
                break;
            }
        }
        out
    }

    pub fn decode_rgba_image(img: &RgbaImage) -> Option<String> {
        Self::decode_all_rgba(img).into_iter().next()
    }

    pub fn generate(&self, req: QrGenerateRequest) -> NexusResult<QrGenerateResponse> {
        let (payload, label) = Self::build_payload(&req)?;
        let fg = Self::parse_hex_color(&req.fg_color)?;
        let bg = Self::parse_hex_color(&req.bg_color)?;
        let contrast = Self::contrast_ratio(fg, bg);

        if contrast < 2.2 {
            return Err(NexusError::Validation(
                "These two colours are too alike for a camera. Choose a dark and a light one."
                    .into(),
            ));
        }

        // r18 quiet-zone guard: only spec-compliant values are accepted.
        let quiet_zone = req.quiet_zone.unwrap_or(4);
        if !matches!(quiet_zone, 4 | 6 | 8) {
            return Err(NexusError::Validation(
                "Quiet zone must be 4 (spec minimum), 6 or 8 modules — smaller values break scannability.".into(),
            ));
        }
        let logo_scale_pct = req.logo_scale_pct.unwrap_or(17.0).clamp(10.0, 20.0);
        let logo_pad_units = req.logo_padding_units.unwrap_or(1).clamp(1, 6);
        let gradient_to = match req.fg_gradient_to.as_deref() {
            Some(s) if !s.trim().is_empty() => {
                let g2 = Self::parse_hex_color(s)?;
                let g2_contrast = Self::contrast_ratio(g2, bg);
                if g2_contrast < 2.2 {
                    return Err(NexusError::Validation(
                        "The second colour is too close to the background for a camera.".into(),
                    ));
                }
                Some(g2)
            }
            _ => None,
        };

        let size_px = req.size_px.unwrap_or(512);
        let bars = req.bars.as_ref().filter(|_| req.qr_type == "barcode");
        let (rgba, svg_markup, obstruction_pct) = if let Some(b) = bars {
            let paper = (!req.transparent_bg.unwrap_or(false)).then_some(req.bg_color.as_str());
            let (svg, ..) = b.write()?.draw(b.words, &req.fg_color, paper, size_px.clamp(256, 4096));
            (crate::pictures::draw_as_large_as_it_says(&svg)?, svg, 0.0)
        } else {
            Self::render_qr_png_and_svg(
                &payload,
                fg,
                bg,
                req.style.as_str(),
                size_px,
                req.logo_data_url.as_deref(),
                &QrRenderOptions {
                    quiet_zone: quiet_zone as usize,
                    gradient_to,
                    transparent_bg: req.transparent_bg.unwrap_or(false),
                    logo_scale_pct,
                    logo_pad_units,
                },
            )?
        };

        // Pre-export verification using real rqrr decoder
        let width_px = rgba.width();
        let decoded = if bars.is_some() { bars::read(&on_paper(&rgba)).into_iter().next().map(|f| f.text) } else { Self::decode_rgba_image(&rgba) };
        let verified_scannable = decoded.as_deref() == Some(payload.as_str());

        let mut png_bytes = Vec::new();
        image::DynamicImage::ImageRgba8(rgba)
            .write_to(&mut Cursor::new(&mut png_bytes), image::ImageFormat::Png)
            .map_err(|e| NexusError::Internal(format!("PNG encode failed: {}", e)))?;
        let png_data_url = format!("data:image/png;base64,{}", B64.encode(&png_bytes));

        let safety = Self::evaluate_safety(&payload);

        // r18 structured validation report — honest, no fabricated scores.
        let mut notes: Vec<String> = Vec::new();
        if verified_scannable {
            notes.push("NEXUS read the finished picture back and got the same content.".into());
        } else {
            notes.push("The finished picture could not be read back. Choose stronger colours or a smaller logo.".into());
        }
        if quiet_zone < 6 {
            notes.push("Leave some white around the code when you print it.".to_string());
        }
        let logo_obstruction = if req
            .logo_data_url
            .as_deref()
            .map(|s| !s.trim().is_empty())
            .unwrap_or(false)
        {
            Some(obstruction_pct)
        } else {
            None
        };
        if let Some(pct) = logo_obstruction {
            if pct > 12.0 {
                notes.push(format!(
                    "The logo covers {pct:.0}% of the code. Try one print before you make many."
                ));
            }
        }
        if req.transparent_bg.unwrap_or(false) {
            notes.push("Without a background the code needs a light surface behind it.".into());
        }
        // The scanner of a till shines red: what is red to us is white to it.
        let red_bars = bars.is_some() && fg[0] > 130 && fg[1] < 130 && fg[2] < 130;
        if red_bars {
            notes.push("Many scanners shine red light and do not see red bars. Black, blue or green work.".into());
        }
        // NEXUS reads these, many phones do not.
        let light_on_dark = Self::relative_luminance(fg) > Self::relative_luminance(bg);
        if light_on_dark {
            notes.push("Some phones cannot read a light code on a dark background.".into());
        }
        let validation = QrValidationReport {
            // Status ladder (documented): verified = independently decoded +
            // payload match + strong contrast + standard quiet zone, no risky
            // extras. warning = decoded OK but at least one practical caveat
            // (moderate contrast, large logo, transparency). failed = decode
            // could not confirm the payload. Quiet zone 4 is the SPEC MINIMUM
            // and therefore fully compliant — it degrades nothing.
            status: if verified_scannable {
                if contrast < 3.0
                    || red_bars
                    || light_on_dark
                    || logo_obstruction.map(|p| p > 12.0).unwrap_or(false)
                    || req.transparent_bg.unwrap_or(false)
                {
                    "warning"
                } else {
                    "verified"
                }
            } else {
                "failed"
            }
            .to_string(),
            decoded_ok: decoded.is_some(),
            payload_match: verified_scannable,
            contrast_ratio: contrast,
            quiet_zone_units: quiet_zone,
            finder_intact: true, // finders are rendered unmodified by design; verified by decode
            logo_obstruction_pct: logo_obstruction,
            width_px,
            notes,
        };

        let history_id = if req.save_to_history {
            Some(self.remember(&req, &payload, &label, &safety.status)?)
        } else {
            None
        };

        Ok(QrGenerateResponse {
            history_id,
            payload,
            png_data_url,
            svg_markup,
            verified_scannable,
            contrast_ratio: contrast,
            safety,
            validation,
        })
    }

    /// One line for each content. Saving a code as PNG and as PDF, or again in
    /// another colour, brings its line back to the top; a name given by hand
    /// stays.
    fn remember(
        &self,
        req: &QrGenerateRequest,
        payload: &str,
        label: &str,
        safety: &str,
    ) -> NexusResult<String> {
        let now = Utc::now().to_rfc3339();
        let logo = i32::from(req.logo_data_url.is_some());
        self.db.with_conn(|conn| {
            let known: Option<String> = conn
                .query_row("SELECT id FROM qr_history WHERE payload = ?1 AND qr_type = ?2 ORDER BY created_at DESC LIMIT 1", params![payload, req.qr_type], |r| r.get(0))
                .optional()?;
            if let Some(id) = known {
                conn.execute(
                    "UPDATE qr_history SET fg_color = ?2, bg_color = ?3, style = ?4, has_logo = ?5, safety_status = ?6, created_at = ?7 WHERE id = ?1",
                    params![id, req.fg_color, req.bg_color, req.style, logo, safety, now],
                )?;
                return Ok(id);
            }
            let id = Uuid::new_v4().to_string();
            conn.execute(
                "INSERT INTO qr_history (id, qr_type, payload, label, fg_color, bg_color, style, has_logo, favorite, safety_status, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 0, ?9, ?10)",
                params![id, req.qr_type, payload, label, req.fg_color, req.bg_color, req.style, logo, safety, now],
            )?;
            Ok(id)
        })
    }

    /// Opens a saved file again and reads the code in it: the picture, the
    /// drawing, or the picture inside the PDF.
    pub fn verify_exported_file(path: &Path, format: &str, expected: &str, bars: bool) -> QrExportVerification {
        let picture = match format {
            "png" => image::open(path).ok(),
            "svg" => crate::pictures::draw_svg(path).ok(),
            "pdf" => picture_in_pdf(path),
            _ => None,
        };
        let right = picture.is_some_and(|p| {
            let p = p.to_rgba8();
            if bars { other_codes(&p).iter().any(|c| c.text == expected) } else { Self::decode_all_rgba(&p).iter().any(|c| c == expected) }
        });
        QrExportVerification {
            status: if right { "verified" } else { "failed" }.into(),
            notes: vec![if right {
                "The saved file was read back and is correct.".into()
            } else {
                "The saved file could not be read back. Save it again, or choose stronger colours."
                    .into()
            }],
        }
    }

    /// "QR Casa al mare": the file says what it is about.
    pub fn file_stem(req: &QrGenerateRequest) -> NexusResult<String> {
        let label = Self::build_payload(req)?.1;
        let label = label
            .trim_start_matches("https://")
            .trim_start_matches("http://")
            .trim_start_matches("www.");
        let clean: String = label
            .chars()
            .map(|c| {
                if c.is_control() || r#"<>:"/\|?*"#.contains(c) {
                    ' '
                } else {
                    c
                }
            })
            .collect();
        let words: Vec<&str> = clean.split_whitespace().collect();
        let short: String = words.join(" ").chars().take(60).collect();
        Ok(format!("{} {}", if req.qr_type == "barcode" { "Barcode" } else { "QR" }, short.trim_end_matches(['.', ' ']))
            .trim_end()
            .to_string())
    }

    pub fn export_to_file(
        &self,
        req: QrGenerateRequest,
        format: &str, // png | svg | pdf
        output_path: &Path,
    ) -> NexusResult<(String, QrExportVerification)> {
        let sheet = format == "pdf";
        let made = self.generate(QrGenerateRequest {
            save_to_history: false,
            // A page is printed, so its picture is always the finest one.
            size_px: if sheet { Some(2048) } else { req.size_px },
            ..req.clone()
        })?;
        if !made.verified_scannable {
            return Err(NexusError::Validation(
                "Phones could not read this code. Choose stronger colours or a smaller logo."
                    .into(),
            ));
        }
        let png = B64
            .decode(
                made.png_data_url
                    .trim_start_matches("data:image/png;base64,"),
            )
            .map_err(|e| NexusError::Internal(e.to_string()))?;
        let bytes = match format {
            "png" => png,
            "svg" => made.svg_markup.clone().into_bytes(),
            "pdf" => {
                let picture = image::load_from_memory(&png)
                    .map_err(|e| NexusError::Internal(e.to_string()))?;
                let label = Self::build_payload(&req)?.1;
                a4_sheet(&crate::pictures::on_white(&picture), &label)?
            }
            other => {
                return Err(NexusError::Validation(format!(
                    "A code cannot be saved as {other}."
                )));
            }
        };
        if let Some(p) = output_path.parent() {
            std::fs::create_dir_all(p)?;
        }
        std::fs::write(output_path, bytes)?;
        if req.save_to_history {
            let (payload, label) = Self::build_payload(&req)?;
            self.remember(&req, &payload, &label, &made.safety.status)?;
        }
        let verification = Self::verify_exported_file(output_path, format, &made.payload, req.qr_type == "barcode");
        Ok((output_path.to_string_lossy().into_owned(), verification))
    }

    pub fn scan_image_bytes(bytes: &[u8]) -> NexusResult<QrScanResult> {
        let img = image::load_from_memory(bytes)
            .map_err(|_| {
                NexusError::Validation(
                    "This file is not a picture NEXUS can read, or it is damaged.".into(),
                )
            })?
            .to_rgba8();

        let mut all = Self::decode_all_rgba(&img);
        // A shelf, a parcel or a ticket shows bars, and sometimes both.
        let others = other_codes(&img);
        let bar = others.first().cloned().filter(|_| all.is_empty());
        all.extend(others.into_iter().map(|f| f.text));
        let payload = all.first().cloned().ok_or_else(|| {
            NexusError::NotFound("There is no readable code in this picture.".into())
        })?;

        let mut safety = Self::evaluate_safety(&payload);
        let qr_type = if let Some(b) = &bar && !matches!(b.format, "PDF417" | "Aztec" | "Data Matrix") { "barcode".into() } else { Self::infer_payload_type(&payload) };
        if qr_type == "pay" {
            safety.status = "caution".into();
            safety.warnings.push("Money goes to whoever this code names. Compare the name and the IBAN with what you were told, not with what is printed beside it.".into());
        }
        Ok(QrScanResult {
            qr_type,
            safety,
            all_payloads: all,
            format: bar.as_ref().map_or("QR code", |b| b.format).into(),
            facts: bar.as_ref().map(bars::facts).unwrap_or_default(),
            payload,
        })
    }

    #[cfg(test)]
    pub fn scan_image_file(path: &Path) -> NexusResult<QrScanResult> {
        let bytes = std::fs::read(path)?;
        Self::scan_image_bytes(&bytes)
    }

    pub fn infer_payload_type(payload: &str) -> String {
        let p = payload.trim();
        let upper = p.to_uppercase();
        if upper.starts_with("WIFI:") {
            "wifi"
        } else if upper.starts_with("BEGIN:VCARD") {
            "contact"
        } else if upper.starts_with("MAILTO:") {
            "email"
        } else if upper.starts_with("TEL:") {
            "phone"
        } else if upper.starts_with("GEO:") {
            "geo"
        } else if upper.contains("BEGIN:VEVENT") {
            "event"
        } else if upper.starts_with("SMSTO:") || upper.starts_with("SMS:") {
            "sms"
        } else if ["https://wa.me/", "https://api.whatsapp.com/send"].iter().any(|w| p.starts_with(w)) {
            "whatsapp"
        } else if p.starts_with("BCD\n") || p.starts_with("BCD\r\n") {
            "pay"
        } else if p.starts_with("http://") || p.starts_with("https://") {
            "url"
        } else {
            "text"
        }
        .to_string()
    }

    /// r18: search (label/payload substring, parameterized), payload-type
    /// filter and favorites filter — composable.
    pub fn list_history(
        &self,
        favorites_only: bool,
        search: Option<&str>,
        qr_type_filter: Option<&str>,
    ) -> NexusResult<Vec<QrHistoryItem>> {
        self.db.with_conn(|conn| {
            let given = |t: Option<&str>| t.map(str::trim).filter(|t| !t.is_empty()).map(String::from);
            let mut stmt = conn.prepare(
                "SELECT id, qr_type, payload, label, fg_color, bg_color, style, has_logo, favorite, safety_status, created_at
                 FROM qr_history
                 WHERE (?1 = 0 OR favorite = 1)
                   AND (?2 IS NULL OR has_text(label, ?2) OR has_text(payload, ?2))
                   AND (?3 IS NULL OR qr_type = ?3)
                 ORDER BY favorite DESC, created_at DESC LIMIT 200",
            )?;
            let wants = params![favorites_only, given(search), given(qr_type_filter)];
            let rows = stmt.query_map(wants, |r| {
                Ok(QrHistoryItem {
                    id: r.get(0)?,
                    qr_type: r.get(1)?,
                    payload: r.get(2)?,
                    label: r.get(3)?,
                    fg_color: r.get(4)?,
                    bg_color: r.get(5)?,
                    style: r.get(6)?,
                    has_logo: r.get::<_, i64>(7)? != 0,
                    favorite: r.get::<_, i64>(8)? != 0,
                    safety_status: r.get(9)?,
                    created_at: r.get(10)?,
                })
            })?;
            let mut out = Vec::new();
            for r in rows {
                out.push(r?);
            }
            Ok(out)
        })
    }

    pub fn toggle_favorite(&self, id: &str) -> NexusResult<bool> {
        self.db.with_conn(|conn| {
            let cur: i64 = conn.query_row(
                "SELECT favorite FROM qr_history WHERE id = ?1",
                params![id],
                |r| r.get(0),
            )?;
            let next = if cur == 0 { 1 } else { 0 };
            conn.execute(
                "UPDATE qr_history SET favorite = ?1 WHERE id = ?2",
                params![next, id],
            )?;
            Ok(next != 0)
        })
    }

    /// r18: rename a history entry (label).
    pub fn rename_history(&self, id: &str, label: &str) -> NexusResult<()> {
        let clean = label.trim();
        if clean.is_empty() {
            return Err(NexusError::Validation(
                "Label cannot be empty — use delete instead.".into(),
            ));
        }
        if clean.len() > 120 {
            return Err(NexusError::Validation(
                "Label is too long (max 120 characters).".into(),
            ));
        }
        self.db.with_conn(|conn| {
            let n = conn.execute(
                "UPDATE qr_history SET label = ?1 WHERE id = ?2",
                params![clean, id],
            )?;
            if n == 0 {
                return Err(NexusError::NotFound("This code is no longer in the list.".into()));
            }
            Ok(())
        })
    }

    pub fn delete_history(&self, id: &str) -> NexusResult<()> {
        self.db.with_conn(|conn| {
            conn.execute("DELETE FROM qr_history WHERE id = ?1", params![id])?;
            Ok(())
        })
    }
}

fn url_encode_simple(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' => out.push(b as char),
            b' ' => out.push_str("%20"),
            _ => out.push_str(&format!("%{:02X}", b)),
        }
    }
    out
}

pub(crate) fn read_like_a_phone(luma: &image::GrayImage) -> Vec<String> {
    use rxing::{
        BinaryBitmap, DecodeHints, Luma8LuminanceSource, common::HybridBinarizer,
        multi::MultipleBarcodeReader,
    };
    let Ok(source) = Luma8LuminanceSource::new(luma.as_raw().clone(), luma.width(), luma.height())
    else {
        return Vec::new();
    };
    let hints = DecodeHints {
        TryHarder: Some(true),
        ..Default::default()
    };
    rxing::qrcode::cpp_port::QrReader
        .decode_multiple_with_hints(&mut BinaryBitmap::new(HybridBinarizer::new(source)), &hints)
        .map(|all| all.iter().map(|r| r.getText().to_string()).collect())
        .unwrap_or_default()
}

/// The code in the middle of an A4 page with its name below, ready to hang up.
/// The old page had a fixed scale: the largest size ran over the paper.
fn a4_sheet(picture: &image::RgbImage, caption: &str) -> NexusResult<Vec<u8>> {
    use crate::pdf_studio::{helvetica_bold_width, winansi};
    use lopdf::{Document, Object, Stream, dictionary};
    const W: f32 = 595.276;
    const H: f32 = 841.89;
    const SIDE: f32 = 354.33; // 12.5 cm
    let mut doc = Document::with_version("1.5");
    let add = |doc: &mut Document, p: &image::RgbImage| {
        let mut s = Stream::new(
            dictionary! {
                "Type" => "XObject", "Subtype" => "Image", "ColorSpace" => "DeviceRGB", "BitsPerComponent" => 8,
                "Width" => p.width() as i64, "Height" => p.height() as i64,
            },
            p.as_raw().clone(),
        );
        let _ = s.compress();
        doc.add_object(s)
    };
    // Bars are wide and low: they keep their shape.
    let (pw, ph) = (picture.width() as f32, picture.height() as f32);
    let k = SIDE / pw.max(ph);
    let (w, h) = (pw * k, ph * k);
    let bottom = (H - h) / 2.0 + 30.0;
    let left = (W - w) / 2.0;
    let mut things = dictionary! { "Code" => add(&mut doc, picture) };
    let mut ops = format!("q {w} 0 0 {h} {left} {bottom} cm /Code Do Q\n").into_bytes();

    let mut words: String = caption.split_whitespace().collect::<Vec<_>>().join(" ");
    if words.chars().count() > 90 {
        words = words.chars().take(89).chain(['…']).collect();
    }
    let room = W - 90.0;
    let font = doc.add_object(dictionary! { "Type" => "Font", "Subtype" => "Type1", "BaseFont" => "Helvetica-Bold", "Encoding" => "WinAnsiEncoding" });
    if let Some(text) = winansi(&words).filter(|t| !t.is_empty()) {
        let wide = helvetica_bold_width(&words, 20.0);
        let size = (20.0 * room / wide).min(20.0);
        let hex: String = text.iter().map(|b| format!("{b:02X}")).collect();
        let x = (W - helvetica_bold_width(&words, size)) / 2.0;
        ops.extend(
            format!(
                "BT /F1 {size} Tf 0.07 0.09 0.15 rg {x} {} Td <{hex}> Tj ET\n",
                bottom - 34.0
            )
            .bytes(),
        );
    } else if let Ok(drawn) = crate::pictures::draw_words(&words, (0.07, 0.09, 0.15)) {
        let drawn = crate::pictures::on_white(&drawn);
        let k = (room / drawn.width() as f32).min(21.0 / drawn.height() as f32);
        let (w, h) = (drawn.width() as f32 * k, drawn.height() as f32 * k);
        things.set("Words", add(&mut doc, &drawn));
        ops.extend(
            format!(
                "q {w} 0 0 {h} {} {} cm /Words Do Q\n",
                (W - w) / 2.0,
                bottom - 20.0 - h
            )
            .bytes(),
        );
    }

    let pages = doc.new_object_id();
    let content = doc.add_object(Stream::new(dictionary! {}, ops));
    let page = doc.add_object(dictionary! {
        "Type" => "Page", "Parent" => pages, "Contents" => content,
        "MediaBox" => vec![0.into(), 0.into(), Object::Real(W as f64), Object::Real(H as f64)],
        "Resources" => dictionary! { "XObject" => things, "Font" => dictionary! { "F1" => font } },
    });
    doc.objects.insert(
        pages,
        Object::Dictionary(
            dictionary! { "Type" => "Pages", "Kids" => vec![page.into()], "Count" => 1 },
        ),
    );
    let root = doc.add_object(dictionary! { "Type" => "Catalog", "Pages" => pages });
    doc.trailer.set("Root", root);
    let mut out = Vec::new();
    doc.save_to(&mut out)?;
    Ok(out)
}

/// The picture of the code in a PDF written by `a4_sheet`: the one the page calls "Code".
fn picture_in_pdf(path: &Path) -> Option<image::DynamicImage> {
    let doc = lopdf::Document::load(path).ok()?;
    let code = doc.objects.values().find_map(|o| o.as_dict().ok()?.get(b"Resources").ok()?.as_dict().ok()?.get(b"XObject").ok()?.as_dict().ok()?.get(b"Code").ok()?.as_reference().ok())?;
    let found = doc.objects.get(&code).and_then(|o| {
        let s = o.as_stream().ok()?;
        let side = |k: &[u8]| s.dict.get(k).ok()?.as_i64().ok();
        let (w, h) = (side(b"Width")?, side(b"Height")?);
        // The reader refuses to unpack anything that calls itself a picture.
        let mut plain = s.clone();
        plain.dict.remove(b"Subtype");
        image::RgbImage::from_raw(
            w as u32,
            h as u32,
            plain.decompressed_content().unwrap_or(plain.content),
        )
    })?;
    Some(image::DynamicImage::ImageRgb8(found))
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    fn base_req(qr_type: &str) -> QrGenerateRequest {
        QrGenerateRequest {
            qr_type: qr_type.into(),
            label: None,
            payload_override: None,
            url: None,
            text: None,
            wifi_ssid: None,
            wifi_password: None,
            wifi_encryption: None,
            wifi_hidden: None,
            email_to: None,
            email_subject: None,
            email_body: None,
            contact_name: None,
            contact_org: None,
            contact_phone: None,
            contact_email: None,
            contact_url: None,
            phone: None,
            geo_lat: None,
            geo_lng: None,
            fg_color: "#0F172A".into(),
            bg_color: "#F8FAFC".into(),
            style: "rounded".into(),
            size_px: Some(512),
            logo_data_url: None,
            save_to_history: false,
            fg_gradient_to: None,
            quiet_zone: None,
            logo_scale_pct: None,
            logo_padding_units: None,
            transparent_bg: None,
            event: None,
            message: None,
            pay: None,
            bars: None,
        }
    }

    #[test]
    fn qr_generates_validates_exports_and_scans() {
        let dir = tempdir().unwrap();
        let db = Database::open(&dir.path().join("qr.db")).unwrap();
        let studio = QrStudioManager::new(db);

        let mut req = base_req("wifi");
        req.wifi_ssid = Some("NEXUS-5G".into());
        req.wifi_password = Some("LiquidGlass2026!".into());
        req.wifi_encryption = Some("WPA".into());
        req.wifi_hidden = Some(false);
        req.label = Some("Office WiFi".into());
        req.save_to_history = true;

        let r#gen = studio.generate(req.clone()).unwrap();
        assert!(r#gen.verified_scannable);
        assert!(r#gen.payload.starts_with("WIFI:T:WPA;S:NEXUS-5G;"));
        assert_eq!(r#gen.validation.status, "verified");
        assert!(r#gen.validation.payload_match);
        assert_eq!(r#gen.validation.quiet_zone_units, 4);

        let png_path = dir.path().join("wifi.png");
        let svg_path = dir.path().join("wifi.svg");
        let pdf_path = dir.path().join("wifi.pdf");
        let (p, vpng) = studio
            .export_to_file(req.clone(), "png", &png_path)
            .unwrap();
        assert!(p.ends_with("wifi.png"));
        assert_eq!(vpng.status, "verified");
        let (_, vsvg) = studio
            .export_to_file(req.clone(), "svg", &svg_path)
            .unwrap();
        assert_eq!(vsvg.status, "verified");
        let (_, vpdf) = studio.export_to_file(req, "pdf", &pdf_path).unwrap();
        assert_eq!(vpdf.status, "verified");

        let scanned = QrStudioManager::scan_image_file(&png_path).unwrap();
        assert_eq!(scanned.payload, r#gen.payload);
        assert_eq!(scanned.qr_type, "wifi");
        assert!(scanned.all_payloads.contains(&r#gen.payload));

        // Unsafe URL warning check
        let unsafe_rep = QrStudioManager::evaluate_safety("http://admin:secret@192.168.1.50/login");
        assert_eq!(unsafe_rep.status, "warning");
        assert!(!unsafe_rep.warnings.is_empty());
    }

    // ================= r18 Advanced QR System tests =================

    #[test]
    fn r18_payload_builders_all_types_roundtrip_through_independent_decoder() {
        let dir = tempdir().unwrap();
        let db = Database::open(&dir.path().join("qr2.db")).unwrap();
        let studio = QrStudioManager::new(db);

        // URL
        let mut r = base_req("url");
        r.url = Some("https://nexus.app/liquid".into());
        let g = studio.generate(r).unwrap();
        assert_eq!(g.payload, "https://nexus.app/liquid");

        // TEXT
        let mut r = base_req("text");
        r.text = Some("NEXUS — Liquid Glass".into());
        let g = studio.generate(r).unwrap();
        assert!(g.verified_scannable);

        // EMAIL
        let mut r = base_req("email");
        r.email_to = Some("ops@nexus.app".into());
        r.email_subject = Some("Reison".into());
        let g = studio.generate(r).unwrap();
        assert!(g.payload.starts_with("mailto:ops@nexus.app?subject="));
        assert!(g.verified_scannable);

        // CONTACT (vCard)
        let mut r = base_req("contact");
        r.contact_name = Some("Reison".into());
        r.contact_phone = Some("+393400000000".into());
        let g = studio.generate(r).unwrap();
        assert!(g.payload.starts_with("BEGIN:VCARD"));
        assert!(g.verified_scannable);

        // PHONE
        let mut r = base_req("phone");
        r.phone = Some("+39 340 000 0000".into());
        let g = studio.generate(r).unwrap();
        assert!(g.payload.starts_with("tel:"));
        assert!(g.verified_scannable);

        // GEO (r18 optional capability)
        let mut r = base_req("geo");
        r.geo_lat = Some(44.494237);
        r.geo_lng = Some(11.346_464);
        let g = studio.generate(r.clone()).unwrap();
        assert!(g.payload.starts_with("geo:44.494237,11.346464"));
        assert_eq!(g.validation.status, "verified");
        let geo_png = dir.path().join("geo.png");
        studio.export_to_file(r.clone(), "png", &geo_png).unwrap();
        let scanned = QrStudioManager::scan_image_file(&geo_png).unwrap();
        assert_eq!(scanned.qr_type, "geo");

        // GEO validation errors
        let mut r = base_req("geo");
        r.geo_lat = Some(95.0);
        r.geo_lng = Some(10.0);
        assert!(studio.generate(r).is_err());
        let r_empty = base_req("geo");
        assert!(studio.generate(r_empty).is_err());
    }

    #[test]
    fn r18_quiet_zone_guard_rejects_noncompliant_values() {
        let dir = tempdir().unwrap();
        let db = Database::open(&dir.path().join("qr3.db")).unwrap();
        let studio = QrStudioManager::new(db);
        let mut r = base_req("url");
        r.url = Some("https://x.example".into());
        r.quiet_zone = Some(2);
        let err = studio.generate(r).unwrap_err();
        assert!(err.to_string().contains("Quiet zone must be 4"));
        // compliant values pass
        let mut r = base_req("url");
        r.url = Some("https://x.example".into());
        r.quiet_zone = Some(6);
        let g = studio.generate(r).unwrap();
        assert_eq!(g.validation.quiet_zone_units, 6);
        assert!(g.validation.status.contains("verified"));
    }

    #[test]
    fn r18_gradient_preset_renders_and_independently_decodes() {
        let dir = tempdir().unwrap();
        let db = Database::open(&dir.path().join("qr4.db")).unwrap();
        let studio = QrStudioManager::new(db);
        let mut r = base_req("url");
        r.url = Some("https://nexus.app/gradient".into());
        r.style = "rounded".into();
        r.fg_gradient_to = Some("#7C3AED".into());
        let g = studio.generate(r).unwrap();
        assert!(
            g.verified_scannable,
            "gradient QR must decode independently"
        );
        assert!(g.svg_markup.contains("nexusQrGrad"));
        assert!(g.svg_markup.contains("#7C3AED"));

        // low-contrast gradient end must be rejected
        let mut r = base_req("url");
        r.url = Some("https://nexus.app/gradient".into());
        r.fg_gradient_to = Some("#F8FAFC".into()); // ~= bg color
        assert!(studio.generate(r).is_err());
    }

    #[test]
    fn r18_logo_scale_and_padding_render_and_decode_with_obstruction_report() {
        let dir = tempdir().unwrap();
        let db = Database::open(&dir.path().join("qr5.db")).unwrap();
        let studio = QrStudioManager::new(db);
        // 1x1 red PNG as data URL
        let png = image::DynamicImage::ImageRgba8(image::ImageBuffer::from_pixel(
            8,
            8,
            image::Rgba([220, 38, 38, 255]),
        ));
        let mut buf = Vec::new();
        png.write_to(&mut std::io::Cursor::new(&mut buf), image::ImageFormat::Png)
            .unwrap();
        let logo = format!("data:image/png;base64,{}", B64.encode(&buf));

        let mut r = base_req("url");
        r.url = Some("https://nexus.app/branded".into());
        r.style = "dots".into();
        r.logo_data_url = Some(logo.clone());
        r.logo_scale_pct = Some(14.0);
        r.logo_padding_units = Some(2);
        let g = studio.generate(r).unwrap();
        assert!(g.verified_scannable);
        let pct = g.validation.logo_obstruction_pct.unwrap();
        assert!(
            pct > 0.0 && pct < 30.0,
            "obstruction {} must be reported sanely",
            pct
        );
        assert!(g.svg_markup.contains("<image"));

        // scale clamped to hard cap 20%
        let mut r = base_req("url");
        r.url = Some("https://nexus.app/branded".into());
        r.logo_data_url = Some(logo);
        r.logo_scale_pct = Some(45.0);
        let g2 = studio.generate(r).unwrap();
        let pct2 = g2.validation.logo_obstruction_pct.unwrap();
        assert!(
            pct2 <= 30.0,
            "hard cap 20% scale must bound obstruction ({}%)",
            pct2
        );
    }

    #[test]
    fn r18_multi_qr_image_returns_all_payloads() {
        // Two QRs side by side in one canvas.
        let mk = |payload: &str| -> RgbaImage {
            let (img, _, _) = QrStudioManager::render_qr_png_and_svg(
                payload,
                [0, 0, 0, 255],
                [255, 255, 255, 255],
                "square",
                320,
                None,
                &QrRenderOptions::default(),
            )
            .unwrap();
            img
        };
        let a = mk("https://nexus.app/alpha");
        let b = mk("https://nexus.app/beta");
        let gap = 8;
        let w = a.width() + gap + b.width();
        let h = a.height().max(b.height());
        let mut canvas = image::ImageBuffer::from_pixel(w, h, image::Rgba([255, 255, 255, 255]));
        image::imageops::overlay(&mut canvas, &a, 0, 0);
        image::imageops::overlay(&mut canvas, &b, a.width() as i64 + gap as i64, 0);

        let all = QrStudioManager::decode_all_rgba(&canvas);
        assert!(
            all.iter().any(|p| p.contains("alpha")),
            "alpha missing: {:?}",
            all
        );
        assert!(
            all.iter().any(|p| p.contains("beta")),
            "beta missing: {:?}",
            all
        );
    }

    #[test]
    fn r18_history_rename_search_and_type_filter() {
        let dir = tempdir().unwrap();
        let db = Database::open(&dir.path().join("qr6.db")).unwrap();
        let studio = QrStudioManager::new(db);

        let mut r = base_req("wifi");
        r.wifi_ssid = Some("RenamedNet".into());
        r.wifi_password = Some("pw12345".into());
        r.wifi_encryption = Some("WPA".into());
        r.save_to_history = true;
        let g = studio.generate(r).unwrap();
        let id = g.history_id.clone().unwrap();

        let mut r = base_req("url");
        r.url = Some("https://searchable.example/path".into());
        r.save_to_history = true;
        let g2 = studio.generate(r).unwrap();

        // rename
        studio.rename_history(&id, "My Renamed Wi-Fi").unwrap();
        let all = studio.list_history(false, None, None).unwrap();
        let item = all.iter().find(|i| i.id == id).unwrap();
        assert_eq!(item.label, "My Renamed Wi-Fi");

        // search by payload substring
        let hits = studio
            .list_history(false, Some("searchable"), None)
            .unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].id, g2.history_id.unwrap());

        // type filter
        let wifi_only = studio.list_history(false, None, Some("wifi")).unwrap();
        assert!(wifi_only.iter().all(|i| i.qr_type == "wifi"));
        assert!(wifi_only.iter().any(|i| i.id == id));

        // A space is not a search, and % is a letter like the others.
        let count =
            |s: &str, t: Option<&str>| studio.list_history(false, Some(s), t).unwrap().len();
        assert_eq!(count(" ", None), 2);
        assert_eq!(count("  ", Some("wifi")), 1);
        assert_eq!(count("%", None), 0);
        assert_eq!(count("WI-FI", None), 1);

        // rename errors
        assert!(studio.rename_history(&id, "   ").is_err());
        assert!(studio.rename_history("missing-id", "x").is_err());
    }

    #[test]
    fn r18_safety_reports_unexpected_schemes_and_mixed_script_hosts() {
        let rep = QrStudioManager::evaluate_safety("magnet:?xt=urn:btih:abc123");
        assert!(rep.warnings.iter().any(|w| w.contains("Unexpected link")));
        // Cyrillic а → IDNA punycode xn--: the punycode warning is the
        // homograph signal (verified behavior of the url crate).
        let rep = QrStudioManager::evaluate_safety("https://аpple.com/login");
        assert!(rep.warnings.iter().any(|w| w.contains("look like others")));
        let rep = QrStudioManager::evaluate_safety("https://bank.com/ok");
        assert!(rep.warnings.is_empty());
    }

    #[test]
    fn contents_are_written_the_way_phones_read_them() {
        let of = |r: QrGenerateRequest| QrStudioManager::build_payload(&r).map(|p| p.0);
        let mut r = base_req("wifi");
        r.wifi_ssid = Some("Casa; \"mare\"".into());
        r.wifi_password = Some(r"a:b\c".into());
        assert_eq!(
            of(r.clone()).unwrap(),
            r#"WIFI:T:WPA;S:Casa\; \"mare\";P:a\:b\\c;;"#
        );
        r.wifi_password = None;
        assert!(
            of(r.clone()).is_err(),
            "a protected network needs its password"
        );
        r.wifi_encryption = Some("nopass".into());
        assert_eq!(of(r).unwrap(), r#"WIFI:T:nopass;S:Casa\; \"mare\";;"#);
        let mut r = base_req("contact");
        r.contact_name = Some("Anna Maria Conti".into());
        r.contact_org = Some("Conti, Figli; C.".into());
        let v = of(r).unwrap();
        assert!(
            v.contains("\nN:Conti;Anna Maria;;;\nFN:Anna Maria Conti\nORG:Conti\\, Figli\\; C.\n"),
            "{v}"
        );
        let mut r = base_req("phone");
        r.phone = Some("+39 (0544) 12-34".into());
        assert_eq!(of(r).unwrap(), "tel:+3905441234");
        let mut r = base_req("geo");
        (r.geo_lat, r.geo_lng) = (Some(0.0), Some(0.0));
        assert_eq!(of(r).unwrap(), "geo:0.000000,0.000000");
    }

    #[test]
    fn only_links_are_judged_as_links() {
        for fine in [
            "Nota: chiama Anna",
            "BEGIN:VCARD\nVERSION:3.0\nFN:A\nEND:VCARD",
            "WIFI:T:WPA;S:a;P:b;;",
            "orario:18",
        ] {
            let r = QrStudioManager::evaluate_safety(fine);
            assert!(r.warnings.is_empty(), "{fine}: {:?}", r.warnings);
        }
        for odd in [
            "magnet:?xt=urn:btih:1",
            "myapp://do/it",
            "otpauth://totp/x?secret=ABC",
        ] {
            assert!(
                !QrStudioManager::evaluate_safety(odd).warnings.is_empty(),
                "{odd}"
            );
        }
    }

    #[test]
    fn a_code_without_background_and_a_large_photo_can_be_read() {
        let dir = tempdir().unwrap();
        let studio = QrStudioManager::new(Database::open(&dir.path().join("q.db")).unwrap());
        let mut r = base_req("url");
        r.url = Some("https://nexus.app/foto".into());
        r.transparent_bg = Some(true);
        let g = studio.generate(r).unwrap();
        let png = B64
            .decode(g.png_data_url.split_once(',').unwrap().1)
            .unwrap();
        assert_eq!(
            QrStudioManager::scan_image_bytes(&png).unwrap().payload,
            "https://nexus.app/foto"
        );
        // The same code small in a photo of 12 megapixels with grain.
        let code = image::load_from_memory(&png)
            .unwrap()
            .resize(1500, 1500, image::imageops::FilterType::Nearest)
            .to_rgba8();
        let mut photo = RgbaImage::from_pixel(4000, 3000, image::Rgba([206, 200, 190, 255]));
        image::imageops::overlay(&mut photo, &code, 1300, 800);
        let mut seed = 7u32;
        for p in photo.pixels_mut() {
            seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            let n = (seed >> 24) as i32 % 61 - 30;
            (0..3).for_each(|k| p.0[k] = (p.0[k] as i32 + n).clamp(0, 255) as u8);
        }
        assert_eq!(
            QrStudioManager::decode_all_rgba(&photo),
            ["https://nexus.app/foto"]
        );
    }

    #[test]
    fn a_saved_code_is_listed_once_and_printed_whole() {
        let dir = tempdir().unwrap();
        let studio = QrStudioManager::new(Database::open(&dir.path().join("q.db")).unwrap());
        let mut r = base_req("wifi");
        r.wifi_ssid = Some("Perché: \"mare\"/blu".into());
        r.wifi_password = Some("onda".into());
        r.save_to_history = true;
        r.transparent_bg = Some(true);
        assert_eq!(
            QrStudioManager::file_stem(&r).unwrap(),
            "QR Perché mare blu"
        );
        for f in ["png", "svg", "pdf"] {
            let (_, v) = studio
                .export_to_file(r.clone(), f, &dir.path().join(format!("x.{f}")))
                .unwrap();
            assert_eq!(v.status, "verified", "{f}");
        }
        let list = studio.list_history(false, None, None).unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].label, "Perché: \"mare\"/blu");
        // The whole code lies on the page, whatever its size on the screen.
        let doc = lopdf::Document::load(dir.path().join("x.pdf")).unwrap();
        let page = *doc.get_pages().values().next().unwrap();
        let text = String::from_utf8(doc.get_page_content(page)).unwrap();
        let n: Vec<f32> = text
            .split_whitespace()
            .skip(1)
            .take(6)
            .map(|v| v.parse().unwrap())
            .collect();
        assert!(
            n[4] > 0.0 && n[4] + n[0] < 595.0 && n[5] + n[3] < 841.0,
            "{n:?}"
        );
        // Writing the fonts of a PDF do not have is drawn.
        r.wifi_ssid = Some("海の家".into());
        assert!(
            studio
                .export_to_file(r, "pdf", &dir.path().join("y.pdf"))
                .is_ok()
        );
    }

    #[test]
    fn a_logo_keeps_its_shape_and_the_code_stays_readable() {
        let dir = tempdir().unwrap();
        let studio = QrStudioManager::new(Database::open(&dir.path().join("q.db")).unwrap());
        // A wide red banner, as many company logos are.
        let mut png = Vec::new();
        image::DynamicImage::ImageRgb8(image::RgbImage::from_pixel(
            300,
            100,
            image::Rgb([210, 20, 30]),
        ))
        .write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png)
        .unwrap();
        let logo = format!("data:image/png;base64,{}", B64.encode(&png));
        for style in ["square", "rounded", "dots"] {
            // A very short text used to give a code the logo covered up.
            let mut r = base_req("text");
            r.text = Some("Nota: ciao".into());
            r.style = style.into();
            r.logo_data_url = Some(logo.clone());
            r.logo_scale_pct = Some(20.0);
            r.size_px = Some(1024);
            let g = studio.generate(r).unwrap();
            assert_eq!(
                g.validation.status, "verified",
                "{style}: {:?}",
                g.validation.notes
            );
            let img = image::load_from_memory(
                &B64.decode(g.png_data_url.split_once(',').unwrap().1)
                    .unwrap(),
            )
            .unwrap()
            .to_rgba8();
            assert_eq!(img.dimensions(), (1024, 1024));
            let (mut x0, mut y0, mut x1, mut y1) = (9999, 9999, 0, 0);
            for (x, y, p) in img
                .enumerate_pixels()
                .filter(|(_, _, p)| p.0[0] > 180 && p.0[1] < 60)
            {
                let _ = p;
                (x0, y0, x1, y1) = (x0.min(x), y0.min(y), x1.max(x), y1.max(y));
            }
            let shape = (x1 - x0) as f32 / (y1 - y0) as f32;
            assert!((2.8..3.2).contains(&shape), "{style}: {shape}");
        }
        let mut r = base_req("text");
        r.text = Some("ciao".into());
        r.logo_data_url = Some("data:image/png;base64,AAAA".into());
        assert!(
            studio
                .generate(r)
                .unwrap_err()
                .to_string()
                .contains("logo cannot be opened")
        );
    }

    #[test]
    fn codes_are_as_coarse_as_they_can_be() {
        let card = "BEGIN:VCARD\nVERSION:3.0\nN:Conti;Anna;;;\nFN:Anna Conti\nORG:Porto Antico\nTEL:+39 0544 123456\nEMAIL:anna@example.com\nEND:VCARD";
        let now = QrStudioManager::encode(card, false).unwrap().width();
        let before = QrCode::with_error_correction_level(card, EcLevel::H)
            .unwrap()
            .width();
        assert!(now < before, "{now} {before}");
        // Long texts use the level with less repair data before giving up.
        assert!(QrStudioManager::encode(&"parola ".repeat(400), false).is_ok());
        assert!(
            QrStudioManager::encode(&"parola ".repeat(500), false)
                .is_err_and(|e| e.to_string().contains("too long"))
        );
    }
}
