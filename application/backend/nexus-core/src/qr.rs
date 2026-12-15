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

    // Styling
    pub fg_color: String, // #RRGGBB
    pub bg_color: String, // #RRGGBB
    pub style: String,    // square | rounded | dots
    pub size_px: Option<u32>,
    pub logo_data_url: Option<String>,
    pub save_to_history: bool,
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
                    .any(|w| w.contains("phishing") || w.contains("raw IP"))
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
    ) -> NexusResult<(RgbaImage, String)> {
        let code = QrCode::with_error_correction_level(payload.as_bytes(), EcLevel::H)
            .map_err(|e| NexusError::Validation(format!("QR encoding failed: {}", e)))?;
        let modules = code.to_colors();
        let qr_w = code.width();
        let quiet_zone = 4usize;
        let total_units = qr_w + quiet_zone * 2;
        let target_px = size_px.clamp(256, 2048);
        let scale = (target_px / (total_units as u32)).max(6);
        let actual_px = (total_units as u32) * scale;

        let mut img: RgbaImage = ImageBuffer::from_pixel(actual_px, actual_px, Rgba(bg));
        let fg_hex = format!("#{:02X}{:02X}{:02X}", fg[0], fg[1], fg[2]);
        let bg_hex = format!("#{:02X}{:02X}{:02X}", bg[0], bg[1], bg[2]);

        let mut svg = format!(
            r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {u} {u}" width="{px}" height="{px}" shape-rendering="geometricPrecision"><rect width="{u}" height="{u}" fill="{bg}"/>"#,
            u = total_units,
            px = actual_px,
            bg = bg_hex
        );

        for my in 0..qr_w {
            for mx in 0..qr_w {
                if modules[my * qr_w + mx] != QrColor::Dark {
                    continue;
                }
                let ux = mx + quiet_zone;
                let uy = my + quiet_zone;
                let finder = Self::is_finder_pattern(mx, my, qr_w);

                // SVG element
                if style == "dots" && !finder {
                    svg.push_str(&format!(
                        r#"<circle cx="{:.2}" cy="{:.2}" r="0.44" fill="{}"/>"#,
                        ux as f64 + 0.5,
                        uy as f64 + 0.5,
                        fg_hex
                    ));
                } else if style == "rounded" && !finder {
                    svg.push_str(&format!(
                        r#"<rect x="{}" y="{}" width="1" height="1" rx="0.32" fill="{}"/>"#,
                        ux, uy, fg_hex
                    ));
                } else {
                    svg.push_str(&format!(
                        r#"<rect x="{}" y="{}" width="1" height="1" fill="{}"/>"#,
                        ux, uy, fg_hex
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
                            img.put_pixel(px0 + dx, py0 + dy, Rgba(fg));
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
                    let logo_px = ((actual_px as f32) * 0.17) as u32;
                    let pad = (scale / 2).max(4);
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

                    let logo_units = (total_units as f64) * 0.17;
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
        Ok((img, svg))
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

        let size_px = req.size_px.unwrap_or(512);
        let (rgba, svg_markup) = Self::render_qr_png_and_svg(
            &payload,
            fg,
            bg,
            req.style.as_str(),
            size_px,
            req.logo_data_url.as_deref(),
        )?;

        // Pre-export verification using real rqrr decoder
        let decoded = Self::decode_rgba_image(&rgba);
        let verified_scannable = decoded.as_deref() == Some(payload.as_str());

        let mut png_bytes = Vec::new();
        image::DynamicImage::ImageRgba8(rgba)
            .write_to(&mut Cursor::new(&mut png_bytes), image::ImageFormat::Png)
            .map_err(|e| NexusError::Internal(format!("PNG encode failed: {}", e)))?;
        let png_data_url = format!("data:image/png;base64,{}", B64.encode(&png_bytes));

        let safety = Self::evaluate_safety(&payload);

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
        })
    }

    pub fn export_to_file(
        &self,
        req: QrGenerateRequest,
        format: &str, // png | svg | pdf
        output_path: &Path,
    ) -> NexusResult<String> {
        let generated = self.generate(QrGenerateRequest {
            save_to_history: false,
            ..req.clone()
        })?;
        if !generated.verified_scannable {
            return Err(NexusError::Validation(
                "QR pre-export verification failed: generated QR did not pass scannability check. Increase color contrast or remove oversized logo.".into(),
            ));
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

        Ok(output_path.to_string_lossy().into_owned())
    }

    pub fn scan_image_bytes(bytes: &[u8]) -> NexusResult<QrScanResult> {
        let img = image::load_from_memory(bytes)
            .map_err(|e| NexusError::Validation(format!("Invalid image file: {}", e)))?
            .to_rgba8();

        let payload = Self::decode_rgba_image(&img).ok_or_else(|| {
            NexusError::NotFound("No readable QR code was detected in the provided image.".into())
        })?;

        let qr_type = Self::infer_payload_type(&payload);
        let safety = Self::evaluate_safety(&payload);
        Ok(QrScanResult {
            payload,
            qr_type,
            safety,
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
        } else if p.starts_with("http://") || p.starts_with("https://") {
            "url"
        } else {
            "text"
        }
        .to_string()
    }

    pub fn list_history(&self, favorites_only: bool) -> NexusResult<Vec<QrHistoryItem>> {
        self.db.with_conn(|conn| {
            let sql = if favorites_only {
                "SELECT id, qr_type, payload, label, fg_color, bg_color, style, has_logo, favorite, safety_status, created_at FROM qr_history WHERE favorite = 1 ORDER BY created_at DESC"
            } else {
                "SELECT id, qr_type, payload, label, fg_color, bg_color, style, has_logo, favorite, safety_status, created_at FROM qr_history ORDER BY favorite DESC, created_at DESC LIMIT 100"
            };
            let mut stmt = conn.prepare(sql)?;
            let rows = stmt.query_map([], |r| {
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

    #[test]
    fn qr_generates_validates_exports_and_scans() {
        let dir = tempdir().unwrap();
        let db = Database::open(&dir.path().join("qr.db")).unwrap();
        let studio = QrStudioManager::new(db);

        let req = QrGenerateRequest {
            qr_type: "wifi".into(),
            label: Some("Office WiFi".into()),
            payload_override: None,
            url: None,
            text: None,
            wifi_ssid: Some("NEXUS-5G".into()),
            wifi_password: Some("LiquidGlass2026!".into()),
            wifi_encryption: Some("WPA".into()),
            wifi_hidden: Some(false),
            email_to: None,
            email_subject: None,
            email_body: None,
            contact_name: None,
            contact_org: None,
            contact_phone: None,
            contact_email: None,
            contact_url: None,
            phone: None,
            fg_color: "#0F172A".into(),
            bg_color: "#F8FAFC".into(),
            style: "rounded".into(),
            size_px: Some(512),
            logo_data_url: None,
            save_to_history: true,
        };

        let gen = studio.generate(req.clone()).unwrap();
        assert!(gen.verified_scannable);
        assert!(gen.payload.starts_with("WIFI:T:WPA;S:NEXUS-5G;"));

        let png_path = dir.path().join("wifi.png");
        let svg_path = dir.path().join("wifi.svg");
        let pdf_path = dir.path().join("wifi.pdf");
        studio
            .export_to_file(req.clone(), "png", &png_path)
            .unwrap();
        studio
            .export_to_file(req.clone(), "svg", &svg_path)
            .unwrap();
        studio.export_to_file(req, "pdf", &pdf_path).unwrap();

        let scanned = QrStudioManager::scan_image_file(&png_path).unwrap();
        assert_eq!(scanned.payload, gen.payload);
        assert_eq!(scanned.qr_type, "wifi");

        // Unsafe URL warning check
        let unsafe_rep = QrStudioManager::evaluate_safety("http://admin:secret@192.168.1.50/login");
        assert_eq!(unsafe_rep.status, "warning");
        assert!(!unsafe_rep.warnings.is_empty());
    }
}
