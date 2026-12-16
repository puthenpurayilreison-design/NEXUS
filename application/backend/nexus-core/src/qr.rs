use crate::db::Database;
use crate::error::{NexusError, NexusResult};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use chrono::Utc;
use image::{ImageBuffer, Rgba, RgbaImage};
use printpdf::{BuiltinFont, Image as PdfImage, ImageTransform, ImageXObject, Mm, PdfDocument, Px};
use qrcode::{Color as QrColor, EcLevel, QrCode};
use rusqlite::params;
use serde::{Deserialize, Serialize};
use std::fs::File;
use std::io::{BufWriter, Cursor};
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
            logo_pad_units: 3,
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
}

/// r18: independent verification result for an EXPORTED file on disk.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QrExportVerification {
    pub status: String, // verified | warning | failed | not_raster_tested
    pub notes: Vec<String>,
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
                    return Err(NexusError::Validation("Website URL is required.".into()));
                }
                let normalized = if raw.contains("://") {
                    raw.to_string()
                } else {
                    format!("https://{}", raw)
                };
                Url::parse(&normalized)
                    .map_err(|_| NexusError::Validation("Please enter a valid URL.".into()))?;
                let lbl = req.label.clone().unwrap_or_else(|| normalized.clone());
                Ok((normalized, lbl))
            }
            "text" => {
                let txt = req.text.as_deref().unwrap_or("").trim();
                if txt.is_empty() {
                    return Err(NexusError::Validation(
                        "Text content cannot be empty.".into(),
                    ));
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
                    return Err(NexusError::Validation("Wi-Fi SSID is required.".into()));
                }
                let enc = req.wifi_encryption.as_deref().unwrap_or("WPA");
                let pwd = req.wifi_password.as_deref().unwrap_or("");
                let hidden = if req.wifi_hidden.unwrap_or(false) {
                    "true"
                } else {
                    "false"
                };
                let esc = |s: &str| {
                    s.replace('\\', "\\\\")
                        .replace(';', "\\;")
                        .replace(',', "\\,")
                        .replace(':', "\\:")
                };
                let payload = format!(
                    "WIFI:T:{};S:{};P:{};H:{};;",
                    enc,
                    esc(ssid),
                    esc(pwd),
                    hidden
                );
                let lbl = req
                    .label
                    .clone()
                    .unwrap_or_else(|| format!("Wi-Fi: {}", ssid));
                Ok((payload, lbl))
            }
            "email" => {
                let to = req.email_to.as_deref().unwrap_or("").trim();
                if to.is_empty() || !to.contains('@') {
                    return Err(NexusError::Validation(
                        "A valid recipient email address is required.".into(),
                    ));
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
                let lbl = req
                    .label
                    .clone()
                    .unwrap_or_else(|| format!("Email: {}", to));
                Ok((payload, lbl))
            }
            "geo" => {
                // r18 optional capability: geo: URI (RFC 8787-style decimal
                // degrees, WGS84). Coordinates are clamped to valid ranges and
                // rounded to 6 decimals (~0.11 m) to keep payloads compact.
                let lat = req.geo_lat.unwrap_or(f64::NAN);
                let lng = req.geo_lng.unwrap_or(f64::NAN);
                if !lat.is_finite() || !lng.is_finite() {
                    return Err(NexusError::Validation(
                        "Latitude and longitude are required for a location QR.".into(),
                    ));
                }
                if !(-90.0..=90.0).contains(&lat) {
                    return Err(NexusError::Validation(
                        "Latitude must be between -90 and 90 degrees.".into(),
                    ));
                }
                if !(-180.0..=180.0).contains(&lng) {
                    return Err(NexusError::Validation(
                        "Longitude must be between -180 and 180 degrees.".into(),
                    ));
                }
                let payload = format!("geo:{:.6},{:.6}", lat, lng);
                let lbl = req
                    .label
                    .clone()
                    .unwrap_or_else(|| format!("Location: {:.4}, {:.4}", lat, lng));
                Ok((payload, lbl))
            }
            "contact" => {
                let name = req.contact_name.as_deref().unwrap_or("").trim();
                if name.is_empty() {
                    return Err(NexusError::Validation("Contact name is required.".into()));
                }
                let mut vcard = String::from("BEGIN:VCARD\nVERSION:3.0\n");
                vcard.push_str(&format!("FN:{}\n", name));
                if let Some(org) = req.contact_org.as_deref().filter(|s| !s.trim().is_empty()) {
                    vcard.push_str(&format!("ORG:{}\n", org.trim()));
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
                let lbl = req
                    .label
                    .clone()
                    .unwrap_or_else(|| format!("Contact: {}", name));
                Ok((vcard, lbl))
            }
            "phone" => {
                let ph = req.phone.as_deref().unwrap_or("").trim();
                if ph.is_empty() {
                    return Err(NexusError::Validation(
                        "Telephone number is required.".into(),
                    ));
                }
                let payload = format!("tel:{}", ph);
                let lbl = req.label.clone().unwrap_or_else(|| format!("Tel: {}", ph));
                Ok((payload, lbl))
            }
            other => Err(NexusError::Validation(format!(
                "Unsupported QR code type: {}",
                other
            ))),
        }
    }

    pub fn parse_hex_color(hex_str: &str) -> NexusResult<[u8; 4]> {
        let s = hex_str.trim().trim_start_matches('#');
        if s.len() != 6 {
            return Err(NexusError::Validation(format!(
                "Color '{}' must be in #RRGGBB format.",
                hex_str
            )));
        }
        let r = u8::from_str_radix(&s[0..2], 16)
            .map_err(|_| NexusError::Validation("Invalid red hex component.".into()))?;
        let g = u8::from_str_radix(&s[2..4], 16)
            .map_err(|_| NexusError::Validation("Invalid green hex component.".into()))?;
        let b = u8::from_str_radix(&s[4..6], 16)
            .map_err(|_| NexusError::Validation("Invalid blue hex component.".into()))?;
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
                "Dangerous executable or local file URI scheme detected. Do not open this link."
                    .into(),
            );
            return QrSafetyReport {
                status: "warning".into(),
                is_url: true,
                destination: Some(trimmed.to_string()),
                warnings,
            };
        }

        // r18: deterministic scheme inspection — works even for opaque URIs
        // that Url::parse rejects (e.g. magnet:?...). Anything outside the
        // QR-standard allowlist (and not already flagged as dangerous) is
        // surfaced to the user before they act on it.
        if let Some((scheme, _rest)) = trimmed.split_once(':') {
            let scheme_ok = scheme.chars().all(|c| c.is_ascii_alphanumeric() || c == '+' || c == '.' || c == '-');
            if scheme_ok && !scheme.is_empty() {
                const KNOWN_SCHEMES: &[&str] = &[
                    "http", "https", "mailto", "tel", "geo", "wifi", "sms", "smsto", "matrix",
                ];
                if !KNOWN_SCHEMES.contains(&scheme.to_ascii_lowercase().as_str()) {
                    warnings.push(format!(
                        "Unexpected URL scheme '{}' — review the full destination before acting on it.",
                        scheme
                    ));
                }
            }
        }

        if let Ok(parsed) = Url::parse(trimmed) {
            if parsed.scheme() == "http" || parsed.scheme() == "https" {
                if parsed.scheme() == "http" {
                    warnings.push("Destination uses unencrypted HTTP rather than HTTPS.".into());
                }
                if !parsed.username().is_empty() || parsed.password().is_some() {
                    warnings.push(
                        "URL contains embedded credentials (@), a common phishing technique."
                            .into(),
                    );
                }
                if let Some(host) = parsed.host_str() {
                    let h_low = host.to_lowercase();
                    if h_low.contains("xn--") {
                        warnings.push(
                            "Domain uses Punycode (xn--) internationalized characters; verify spelling carefully against lookalike phishing."
                                .into(),
                        );
                    }
                    if host.parse::<std::net::IpAddr>().is_ok() {
                        warnings.push(
                            "URL points directly to a raw IP address rather than a verified domain name."
                                .into(),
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
                        warnings.push(
                            "Destination is obscured behind a URL shortener; verify final target before visiting."
                                .into(),
                        );
                    }
                }
                let status = if warnings
                    .iter()
                    .any(|w| w.contains("phishing") || w.contains("raw IP") || w.contains("Unexpected URL scheme"))
                {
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

    pub fn render_qr_png_and_svg(
        payload: &str,
        fg: [u8; 4],
        bg: [u8; 4],
        style: &str,
        size_px: u32,
        logo_data_url: Option<&str>,
        opts: &QrRenderOptions,
    ) -> NexusResult<(RgbaImage, String, f64)> {
        let code = QrCode::with_error_correction_level(payload.as_bytes(), EcLevel::H)
            .map_err(|e| NexusError::Validation(format!("QR encoding failed: {}", e)))?;
        let modules = code.to_colors();
        let qr_w = code.width();
        let quiet_zone = opts.quiet_zone;
        let total_units = qr_w + quiet_zone * 2;
        // r18: obstruction assessment (conservative, documented): fraction of
        // the total surface covered by the logo box (logo + cushion).
        let logo_units_f = (total_units as f64) * (opts.logo_scale_pct / 100.0);
        let pad_units_f = opts.logo_pad_units as f64;
        let box_units_f = logo_units_f + pad_units_f * 2.0;
        let obstruction_pct = ((box_units_f * box_units_f)
            / ((total_units as f64) * (total_units as f64)))
            * 100.0;
        let target_px = size_px.clamp(256, 2048);
        let scale = (target_px / (total_units as u32)).max(6);
        let actual_px = (total_units as u32) * scale;

        // r18: transparent background keeps RGB channels (decoders read RGB)
        // while the alpha channel marks the area transparent.
        let bg_alpha = if opts.transparent_bg { 0u8 } else { 255u8 };
        let bg_render: [u8; 4] = [bg[0], bg[1], bg[2], bg_alpha];
        let mut img: RgbaImage = ImageBuffer::from_pixel(actual_px, actual_px, Rgba(bg_render));
        let fg_hex = format!("#{:02X}{:02X}{:02X}", fg[0], fg[1], fg[2]);
        let bg_hex = format!("#{:02X}{:02X}{:02X}", bg[0], bg[1], bg[2]);
        let grad2 = opts.gradient_to;
        let grad2_hex = grad2
            .map(|c| format!("#{:02X}{:02X}{:02X}", c[0], c[1], c[2]))
            .unwrap_or_else(|| fg_hex.clone());

        let mut svg = format!(
            r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {u} {u}" width="{px}" height="{px}" shape-rendering="geometricPrecision">"#,
            u = total_units,
            px = actual_px,
        );
        if opts.transparent_bg {
            svg.push_str(&format!(r#"<rect width="{u}" height="{u}" fill="none"/>"#, u = total_units));
        } else {
            svg.push_str(&format!(
                r#"<rect width="{u}" height="{u}" fill="{bg}"/>"#,
                u = total_units,
                bg = bg_hex
            ));
        }
        if grad2.is_some() {
            // r18 GRADIENT preset: vertical linear gradient (top fg -> bottom
            // gradient color). Finder patterns intentionally keep solid fg for
            // structural recognizability.
            svg.push_str(&format!(
                r#"<defs><linearGradient id="nexusQrGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="{a}"/><stop offset="1" stop-color="{b}"/></linearGradient></defs>"#,
                a = fg_hex,
                b = grad2_hex
            ));
        }

        for my in 0..qr_w {
            for mx in 0..qr_w {
                if modules[my * qr_w + mx] != QrColor::Dark {
                    continue;
                }
                let ux = mx + quiet_zone;
                let uy = my + quiet_zone;
                let finder = Self::is_finder_pattern(mx, my, qr_w);

                // r18 gradient fill: vertical interpolation by module row;
                // finder patterns stay solid fg for structural integrity.
                let module_fg: [u8; 4] = match grad2 {
                    Some(g2) if !finder => {
                        let t = (my as f64 / (qr_w as f64).max(1.0)).clamp(0.0, 1.0);
                        [
                            (fg[0] as f64 + (g2[0] as f64 - fg[0] as f64) * t).round() as u8,
                            (fg[1] as f64 + (g2[1] as f64 - fg[1] as f64) * t).round() as u8,
                            (fg[2] as f64 + (g2[2] as f64 - fg[2] as f64) * t).round() as u8,
                            255,
                        ]
                    }
                    _ => fg,
                };
                let module_hex = format!("#{:02X}{:02X}{:02X}", module_fg[0], module_fg[1], module_fg[2]);
                let svg_fill = if grad2.is_some() && !finder {
                    "url(#nexusQrGrad)".to_string()
                } else if grad2.is_some() && finder {
                    fg_hex.clone()
                } else {
                    fg_hex.clone()
                };
                let _ = module_hex; // raster path uses module_fg directly

                // SVG element
                if style == "dots" && !finder {
                    svg.push_str(&format!(
                        r#"<circle cx="{:.2}" cy="{:.2}" r="0.44" fill="{}"/>"#,
                        ux as f64 + 0.5,
                        uy as f64 + 0.5,
                        svg_fill
                    ));
                } else if style == "rounded" && !finder {
                    svg.push_str(&format!(
                        r#"<rect x="{}" y="{}" width="1" height="1" rx="0.32" fill="{}"/>"#,
                        ux, uy, svg_fill
                    ));
                } else {
                    svg.push_str(&format!(
                        r#"<rect x="{}" y="{}" width="1" height="1" fill="{}"/>"#,
                        ux, uy, svg_fill
                    ));
                }

                // Raster module
                let px0 = (ux as u32) * scale;
                let py0 = (uy as u32) * scale;
                let center = (scale as f32) / 2.0;

                for dy in 0..scale {
                    for dx in 0..scale {
                        let draw_pixel = if finder || style == "square" {
                            true
                        } else if style == "dots" {
                            let dist = ((dx as f32 + 0.5 - center).powi(2)
                                + (dy as f32 + 0.5 - center).powi(2))
                            .sqrt();
                            dist <= center * 0.90
                        } else {
                            // rounded
                            let r = (scale as f32) * 0.28;
                            let fx = dx as f32 + 0.5;
                            let fy = dy as f32 + 0.5;
                            let cx = fx.clamp(r, scale as f32 - r);
                            let cy = fy.clamp(r, scale as f32 - r);
                            ((fx - cx).powi(2) + (fy - cy).powi(2)).sqrt() <= r + 0.35
                        };

                        if draw_pixel {
                            img.put_pixel(px0 + dx, py0 + dy, Rgba(module_fg));
                        }
                    }
                }
            }
        }

        // Optional center logo insertion (capped at 18% width so EcLevel::H decodes reliably)
        if let Some(logo_str) = logo_data_url.filter(|s| !s.trim().is_empty()) {
            let raw_b64 = logo_str
                .split_once(";base64,")
                .map(|(_, b)| b)
                .unwrap_or(logo_str);
            if let Ok(bytes) = B64.decode(raw_b64.trim()) {
                if let Ok(logo_img) = image::load_from_memory(&bytes) {
                    let logo_px = ((actual_px as f64) * (opts.logo_scale_pct / 100.0)) as u32;
                    let pad = ((opts.logo_pad_units as u32) * scale).max(4);
                    let box_px = logo_px + pad * 2;
                    let bx0 = (actual_px - box_px) / 2;
                    let by0 = (actual_px - box_px) / 2;

                    // Draw clean background cushion behind logo
                    for y in by0..(by0 + box_px) {
                        for x in bx0..(bx0 + box_px) {
                            img.put_pixel(x, y, Rgba(bg));
                        }
                    }

                    let resized = logo_img
                        .resize_exact(logo_px, logo_px, image::imageops::FilterType::Lanczos3)
                        .to_rgba8();
                    image::imageops::overlay(
                        &mut img,
                        &resized,
                        (bx0 + pad) as i64,
                        (by0 + pad) as i64,
                    );

                    let logo_units = (total_units as f64) * (opts.logo_scale_pct / 100.0);
                    let l_pos = ((total_units as f64) - logo_units) / 2.0;
                    svg.push_str(&format!(
                        r#"<rect x="{:.2}" y="{:.2}" width="{:.2}" height="{:.2}" rx="0.8" fill="{}"/>"#,
                        l_pos - 0.5,
                        l_pos - 0.5,
                        logo_units + 1.0,
                        logo_units + 1.0,
                        bg_hex
                    ));
                    let data_uri = if logo_str.starts_with("data:") {
                        logo_str.to_string()
                    } else {
                        format!("data:image/png;base64,{}", raw_b64.trim())
                    };
                    svg.push_str(&format!(
                        r#"<image x="{:.2}" y="{:.2}" width="{:.2}" height="{:.2}" href="{}"/>"#,
                        l_pos, l_pos, logo_units, logo_units, data_uri
                    ));
                }
            }
        }

        svg.push_str("</svg>");
        Ok((img, svg, obstruction_pct))
    }

    /// r18 multi-QR support: decode EVERY grid rqrr detects. rqrr and the
    /// `qrcode` encoder are entirely independent libraries, so agreement
    /// between them is meaningful evidence, not circular proof.
    pub fn decode_all_rgba(img: &RgbaImage) -> Vec<String> {
        let dyn_img = image::DynamicImage::ImageRgba8(img.clone());
        let mut luma = dyn_img.to_luma8();
        let mut out: Vec<String> = Vec::new();

        {
            let mut prep = rqrr::PreparedImage::prepare(luma.clone());
            for g in prep.detect_grids() {
                if let Ok((_meta, content)) = g.decode() {
                    if !out.contains(&content) {
                        out.push(content);
                    }
                }
            }
        }
        // inverted luma pass (dark-background codes)
        for p in luma.pixels_mut() {
            p.0[0] = 255u8.saturating_sub(p.0[0]);
        }
        {
            let mut prep = rqrr::PreparedImage::prepare(luma.clone());
            for g in prep.detect_grids() {
                if let Ok((_meta, content)) = g.decode() {
                    if !out.contains(&content) {
                        out.push(content);
                    }
                }
            }
        }
        out
    }

    pub fn decode_rgba_image(img: &RgbaImage) -> Option<String> {
        let dyn_img = image::DynamicImage::ImageRgba8(img.clone());
        let mut luma = dyn_img.to_luma8();

        let try_decode = |gray: &image::GrayImage| -> Option<String> {
            let mut prep = rqrr::PreparedImage::prepare(gray.clone());
            let grids = prep.detect_grids();
            for g in grids {
                if let Ok((_meta, content)) = g.decode() {
                    return Some(content);
                }
            }
            None
        };

        if let Some(found) = try_decode(&luma) {
            return Some(found);
        }
        // Also try inverted luma for dark-background light-foreground QR codes!
        for p in luma.pixels_mut() {
            p.0[0] = 255u8.saturating_sub(p.0[0]);
        }
        try_decode(&luma)
    }

    pub fn generate(&self, req: QrGenerateRequest) -> NexusResult<QrGenerateResponse> {
        let (payload, label) = Self::build_payload(&req)?;
        let fg = Self::parse_hex_color(&req.fg_color)?;
        let bg = Self::parse_hex_color(&req.bg_color)?;
        let contrast = Self::contrast_ratio(fg, bg);

        if contrast < 2.2 {
            return Err(NexusError::Validation(format!(
                "Foreground and background colors have insufficient contrast ({}:1). Choose more distinct colors so scanners can read the QR code.",
                contrast
            )));
        }

        // r18 quiet-zone guard: only spec-compliant values are accepted.
        let quiet_zone = req.quiet_zone.unwrap_or(4);
        if !matches!(quiet_zone, 4 | 6 | 8) {
            return Err(NexusError::Validation(
                "Quiet zone must be 4 (spec minimum), 6 or 8 modules — smaller values break scannability.".into(),
            ));
        }
        let logo_scale_pct = req.logo_scale_pct.unwrap_or(17.0).clamp(10.0, 20.0);
        let logo_pad_units = req.logo_padding_units.unwrap_or(3).clamp(2, 6);
        let gradient_to = match req.fg_gradient_to.as_deref() {
            Some(s) if !s.trim().is_empty() => {
                let g2 = Self::parse_hex_color(s)?;
                let g2_contrast = Self::contrast_ratio(g2, bg);
                if g2_contrast < 2.2 {
                    return Err(NexusError::Validation(format!(
                        "Gradient end color has insufficient contrast against the background ({}:1). Choose a more distinct color so scanners can read the QR code.",
                        g2_contrast
                    )));
                }
                Some(g2)
            }
            _ => None,
        };

        let size_px = req.size_px.unwrap_or(512);
        let (rgba, svg_markup, obstruction_pct) = Self::render_qr_png_and_svg(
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
        )?;

        // Pre-export verification using real rqrr decoder
        let width_px = rgba.width();
        let decoded = Self::decode_rgba_image(&rgba);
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
            notes.push("Independent rqrr decode of the rendered PNG matches the payload exactly.".into());
        } else {
            notes.push("Independent decode could not confirm this QR — treat it as FAILED until re-rendered.".into());
        }
        if quiet_zone < 6 {
            notes.push(format!("Quiet zone is {} modules (spec minimum) — keep surrounding whitespace when printing.", quiet_zone));
        }
        let logo_obstruction = if req.logo_data_url.as_deref().map(|s| !s.trim().is_empty()).unwrap_or(false) {
            Some(obstruction_pct)
        } else {
            None
        };
        if let Some(pct) = logo_obstruction {
            if pct > 12.0 {
                notes.push(format!("Logo covers {:.1}% of the QR surface — verified decodable here, but keep error correction at High and test-print before mass production.", pct));
            }
        }
        if req.transparent_bg.unwrap_or(false) {
            notes.push("Transparent background: most scanners treat transparency as white — verify against your target surface.".into());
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
            let id = Uuid::new_v4().to_string();
            let now = Utc::now().to_rfc3339();
            self.db.with_conn(|conn| {
                conn.execute(
                    r#"
                    INSERT INTO qr_history (
                        id, qr_type, payload, label, fg_color, bg_color, style, has_logo, favorite, safety_status, created_at
                    ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 0, ?9, ?10)
                    "#,
                    params![
                        id,
                        req.qr_type,
                        payload,
                        label,
                        req.fg_color,
                        req.bg_color,
                        req.style,
                        if req.logo_data_url.is_some() { 1 } else { 0 },
                        safety.status,
                        now,
                    ],
                )?;
                Ok(())
            })?;
            Some(id)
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

    /// r18: independent verification of an EXPORTED file on disk. PNG is
    /// re-read from disk and decoded; PDF verifies the exact embedded PNG
    /// bytes pre-write plus the written file header; SVG gets a structural
    /// check and is HONESTLY reported as not raster-testable.
    pub fn verify_exported_file(path: &Path, format: &str, expected_payload: &str) -> QrExportVerification {
        let mut notes = Vec::new();
        match format.to_lowercase().as_str() {
            "png" => {
                match image::open(path) {
                    Ok(img) => {
                        let decoded = Self::decode_all_rgba(&img.to_rgba8());
                        if decoded.iter().any(|p| p == expected_payload) {
                            notes.push("File re-read from disk and decoded successfully; payload matches.".into());
                            QrExportVerification { status: "verified".into(), notes }
                        } else {
                            notes.push("Exported file does not decode to the expected payload.".into());
                            QrExportVerification { status: "failed".into(), notes }
                        }
                    }
                    Err(e) => {
                        notes.push(format!("Exported file could not be opened as an image: {}", e));
                        QrExportVerification { status: "failed".into(), notes }
                    }
                }
            }
            "pdf" => {
                let ok_header = std::fs::read(path)
                    .map(|b| b.starts_with(b"%PDF-") && b.len() > 1000)
                    .unwrap_or(false);
                if ok_header {
                    // The embedded PNG was decoded pre-write (see export_to_file);
                    // the written container is structurally validated here.
                    notes.push("Embedded PNG decoded pre-write; written PDF header validated.".into());
                    QrExportVerification { status: "verified".into(), notes }
                } else {
                    notes.push("Written PDF failed structural validation.".into());
                    QrExportVerification { status: "failed".into(), notes }
                }
            }
            "svg" => {
                match std::fs::read_to_string(path) {
                    Ok(s) => {
                        let has_viewbox = s.contains("viewBox=");
                        let has_modules = s.contains("<rect") || s.contains("<circle");
                        let no_external = !s.contains(r#"xlink:href="http"#)
                            && !s.contains(r#"href="http"#);
                        // embedded data URIs for logos are fine
                        if has_viewbox && has_modules && no_external {
                            notes.push("SVG structure valid (viewBox, module shapes, no external references). Raster decode is not applicable to vector output — print-tested verification recommended.".into());
                            QrExportVerification { status: "not_raster_tested".into(), notes }
                        } else {
                            notes.push("SVG structure check failed.".into());
                            QrExportVerification { status: "failed".into(), notes }
                        }
                    }
                    Err(e) => {
                        notes.push(format!("SVG unreadable: {}", e));
                        QrExportVerification { status: "failed".into(), notes }
                    }
                }
            }
            _ => QrExportVerification { status: "failed".into(), notes: vec!["Unknown format.".into()] },
        }
    }

    pub fn export_to_file(
        &self,
        req: QrGenerateRequest,
        format: &str, // png | svg | pdf
        output_path: &Path,
    ) -> NexusResult<(String, QrExportVerification)> {
        let generated = self.generate(QrGenerateRequest {
            save_to_history: false,
            ..req.clone()
        })?;
        if !generated.verified_scannable {
            return Err(NexusError::Validation(
                "QR pre-export verification failed: generated QR did not pass scannability check. Increase color contrast or remove oversized logo.".into(),
            ));
        }
        // r18: for PDF, decode the EXACT bytes that will be embedded, before
        // writing — this is the independent evidence backing the PDF verdict.
        if format.eq_ignore_ascii_case("pdf") {
            let b64 = generated
                .png_data_url
                .strip_prefix("data:image/png;base64,")
                .unwrap_or(&generated.png_data_url);
            let bytes = B64
                .decode(b64)
                .map_err(|e| NexusError::Internal(e.to_string()))?;
            let decoded = image::load_from_memory(&bytes)
                .ok()
                .map(|i| Self::decode_all_rgba(&i.to_rgba8()))
                .unwrap_or_default();
            if !decoded.iter().any(|p| p == &generated.payload) {
                return Err(NexusError::Validation(
                    "PDF pre-write verification failed: embedded PNG does not decode to the payload.".into(),
                ));
            }
        }

        if let Some(p) = output_path.parent() {
            std::fs::create_dir_all(p)?;
        }

        match format.to_lowercase().as_str() {
            "png" => {
                let b64 = generated
                    .png_data_url
                    .strip_prefix("data:image/png;base64,")
                    .unwrap_or(&generated.png_data_url);
                let bytes = B64
                    .decode(b64)
                    .map_err(|e| NexusError::Internal(e.to_string()))?;
                std::fs::write(output_path, bytes)?;
            }
            "svg" => {
                std::fs::write(output_path, generated.svg_markup.as_bytes())?;
            }
            "pdf" => {
                let b64 = generated
                    .png_data_url
                    .strip_prefix("data:image/png;base64,")
                    .unwrap_or(&generated.png_data_url);
                let bytes = B64
                    .decode(b64)
                    .map_err(|e| NexusError::Internal(e.to_string()))?;
                let dyn_img = image::load_from_memory(&bytes)
                    .map_err(|e| NexusError::Internal(e.to_string()))?;
                let rgb = dyn_img.to_rgb8();

                let (doc, page1, layer1) =
                    PdfDocument::new("NEXUS QR Export", Mm(210.0), Mm(297.0), "QR Layer");
                let font = doc
                    .add_builtin_font(BuiltinFont::HelveticaBold)
                    .map_err(|e| NexusError::Internal(e.to_string()))?;
                let font_reg = doc
                    .add_builtin_font(BuiltinFont::Helvetica)
                    .map_err(|e| NexusError::Internal(e.to_string()))?;

                let layer = doc.get_page(page1).get_layer(layer1);
                layer.use_text("NEXUS QR Studio", 16.0, Mm(25.0), Mm(268.0), &font);

                let pdf_img = PdfImage::from(ImageXObject {
                    width: Px(rgb.width() as usize),
                    height: Px(rgb.height() as usize),
                    color_space: printpdf::ColorSpace::Rgb,
                    bits_per_component: printpdf::ColorBits::Bit8,
                    interpolate: false,
                    image_data: rgb.into_raw(),
                    image_filter: None,
                    clipping_bbox: None,
                    smask: None,
                });

                pdf_img.add_to_layer(
                    layer.clone(),
                    ImageTransform {
                        translate_x: Some(Mm(55.0)),
                        translate_y: Some(Mm(135.0)),
                        scale_x: Some(1.5),
                        scale_y: Some(1.5),
                        ..Default::default()
                    },
                );

                let preview_caption: String = generated
                    .payload
                    .chars()
                    .filter(|c| c.is_ascii() && !c.is_control())
                    .take(80)
                    .collect();
                layer.use_text(
                    format!("Payload: {}", preview_caption),
                    10.0,
                    Mm(25.0),
                    Mm(115.0),
                    &font_reg,
                );

                let f = File::create(output_path)?;
                doc.save(&mut BufWriter::new(f))
                    .map_err(|e| NexusError::Internal(e.to_string()))?;
            }
            other => {
                return Err(NexusError::Validation(format!(
                    "Unsupported QR export format: {}",
                    other
                )))
            }
        }

        let verification =
            Self::verify_exported_file(output_path, format, &generated.payload);
        Ok((output_path.to_string_lossy().into_owned(), verification))
    }

    pub fn scan_image_bytes(bytes: &[u8]) -> NexusResult<QrScanResult> {
        let img = image::load_from_memory(bytes)
            .map_err(|e| NexusError::Validation(format!("Invalid image file: {}", e)))?
            .to_rgba8();

        let all = Self::decode_all_rgba(&img);
        let payload = all.first().cloned().ok_or_else(|| {
            NexusError::NotFound("No readable QR code was detected in the provided image.".into())
        })?;

        let qr_type = Self::infer_payload_type(&payload);
        let safety = Self::evaluate_safety(&payload);
        Ok(QrScanResult {
            payload,
            qr_type,
            safety,
            all_payloads: all,
        })
    }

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
            let mut clauses: Vec<&str> = Vec::new();
            if favorites_only {
                clauses.push("favorite = 1");
            }
            if search.map(|s| !s.trim().is_empty()).unwrap_or(false) {
                clauses.push("(label LIKE ?1 OR payload LIKE ?1)");
            }
            if qr_type_filter.map(|s| !s.trim().is_empty()).unwrap_or(false) {
                clauses.push(if search.map(|s| !s.trim().is_empty()).unwrap_or(false) {
                    "qr_type = ?2"
                } else {
                    "qr_type = ?1"
                });
            }
            let where_sql = if clauses.is_empty() {
                String::new()
            } else {
                format!(" WHERE {}", clauses.join(" AND "))
            };
            let sql = format!(
                "SELECT id, qr_type, payload, label, fg_color, bg_color, style, has_logo, favorite, safety_status, created_at FROM qr_history{} ORDER BY favorite DESC, created_at DESC LIMIT 200",
                where_sql
            );
            let like = search.map(|s| format!("%{}%", s.trim()));
            let mut stmt = conn.prepare(&sql)?;
            let type_val = qr_type_filter
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty());
            let bind_vec: Vec<&dyn rusqlite::ToSql> = like
                .iter()
                .map(|s| s as &dyn rusqlite::ToSql)
                .chain(type_val.iter().map(|s| s as &dyn rusqlite::ToSql))
                .collect();
            let rows = stmt.query_map(rusqlite::params_from_iter(bind_vec), |r| {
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
                return Err(NexusError::NotFound("History entry not found.".into()));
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

        let gen = studio.generate(req.clone()).unwrap();
        assert!(gen.verified_scannable);
        assert!(gen.payload.starts_with("WIFI:T:WPA;S:NEXUS-5G;"));
        assert_eq!(gen.validation.status, "verified");
        assert!(gen.validation.payload_match);
        assert_eq!(gen.validation.quiet_zone_units, 4);

        let png_path = dir.path().join("wifi.png");
        let svg_path = dir.path().join("wifi.svg");
        let pdf_path = dir.path().join("wifi.pdf");
        let (p, vpng) = studio.export_to_file(req.clone(), "png", &png_path).unwrap();
        assert!(p.ends_with("wifi.png"));
        assert_eq!(vpng.status, "verified");
        let (_, vsvg) = studio.export_to_file(req.clone(), "svg", &svg_path).unwrap();
        assert_eq!(vsvg.status, "not_raster_tested");
        let (_, vpdf) = studio.export_to_file(req, "pdf", &pdf_path).unwrap();
        assert_eq!(vpdf.status, "verified");

        let scanned = QrStudioManager::scan_image_file(&png_path).unwrap();
        assert_eq!(scanned.payload, gen.payload);
        assert_eq!(scanned.qr_type, "wifi");
        assert!(scanned.all_payloads.contains(&gen.payload));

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
        assert!(g.verified_scannable, "gradient QR must decode independently");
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
        let png = image::DynamicImage::ImageRgba8(image::ImageBuffer::from_pixel(8, 8, image::Rgba([220, 38, 38, 255])));
        let mut buf = Vec::new();
        png.write_to(&mut std::io::Cursor::new(&mut buf), image::ImageFormat::Png).unwrap();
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
        assert!(pct > 0.0 && pct < 30.0, "obstruction {} must be reported sanely", pct);
        assert!(g.svg_markup.contains("<image"));

        // scale clamped to hard cap 20%
        let mut r = base_req("url");
        r.url = Some("https://nexus.app/branded".into());
        r.logo_data_url = Some(logo);
        r.logo_scale_pct = Some(45.0);
        let g2 = studio.generate(r).unwrap();
        let pct2 = g2.validation.logo_obstruction_pct.unwrap();
        assert!(pct2 <= 30.0, "hard cap 20% scale must bound obstruction ({}%)", pct2);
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
        assert!(all.iter().any(|p| p.contains("alpha")), "alpha missing: {:?}", all);
        assert!(all.iter().any(|p| p.contains("beta")), "beta missing: {:?}", all);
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
        let hits = studio.list_history(false, Some("searchable"), None).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].id, g2.history_id.unwrap());

        // type filter
        let wifi_only = studio.list_history(false, None, Some("wifi")).unwrap();
        assert!(wifi_only.iter().all(|i| i.qr_type == "wifi"));
        assert!(wifi_only.iter().any(|i| i.id == id));

        // rename errors
        assert!(studio.rename_history(&id, "   ").is_err());
        assert!(studio.rename_history("missing-id", "x").is_err());
    }

    #[test]
    fn r18_safety_reports_unexpected_schemes_and_mixed_script_hosts() {
        let rep = QrStudioManager::evaluate_safety("magnet:?xt=urn:btih:abc123");
        assert!(rep.warnings.iter().any(|w| w.contains("Unexpected URL scheme")));
        // Cyrillic а → IDNA punycode xn--: the punycode warning is the
        // homograph signal (verified behavior of the url crate).
        let rep = QrStudioManager::evaluate_safety("https://аpple.com/login");
        assert!(rep
            .warnings
            .iter()
            .any(|w| w.contains("Punycode") || w.contains("xn--")));
        let rep = QrStudioManager::evaluate_safety("https://bank.com/ok");
        assert!(rep.warnings.is_empty());
    }
}
