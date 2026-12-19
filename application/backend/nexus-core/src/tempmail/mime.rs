//! Untrusted RFC 5322 / 2045 / 2047 MIME Parser for TEMP MAIL.
//!
//! Designed to never panic on malformed, truncated, deeply nested, or adversarial
//! raw `.eml` inputs while accurately extracting headers, recipient aliases,
//! plain-text & HTML bodies, and isolated file attachments.

use base64::Engine;

const MAX_MIME_DEPTH: usize = 8;

#[derive(Debug, Clone)]
pub struct ParsedAttachment {
    pub id: String,
    pub filename: String,
    pub mime_type: String,
    pub data: Vec<u8>,
    pub is_dangerous_executable: bool,
}

#[derive(Debug, Clone, Default)]
pub struct ParsedMimeEmail {
    pub raw_headers: String,
    pub from_name: String,
    pub from_address: String,
    pub to_addresses: Vec<String>,
    pub subject: String,
    pub date_raw: Option<String>,
    pub message_id: Option<String>,
    pub text_body: String,
    pub html_body: String,
    pub attachments: Vec<ParsedAttachment>,
}

pub fn sanitize_attachment_filename(raw: &str) -> (String, bool) {
    let decoded = decode_rfc2047(raw);
    let leaf = decoded
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or("attachment.bin")
        .trim();
    let cleaned: String = leaf
        .chars()
        .filter(|c| !c.is_control() && *c != '\0')
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '_',
            _ => c,
        })
        .collect();
    let mut safe = cleaned.trim_matches(['.', ' ']).to_string();
    let pre_trunc_dangerous = is_dangerous_extension(&safe);

    if safe.is_empty() {
        safe = "attachment.bin".to_string();
    } else {
        safe = neutralize_windows_reserved_stem(&safe);
        safe = truncate_utf8_preserving_extension(&safe, 140);
    }

    let is_dangerous = pre_trunc_dangerous || is_dangerous_extension(&safe);
    (safe, is_dangerous)
}

fn neutralize_windows_reserved_stem(filename: &str) -> String {
    let (stem, ext) = match filename.split_once('.') {
        Some((s, e)) => (s, Some(e)),
        None => (filename, None),
    };
    let upper = stem.trim().to_ascii_uppercase();
    let is_reserved = matches!(
        upper.as_str(),
        "CON"
            | "PRN"
            | "AUX"
            | "NUL"
            | "COM1"
            | "COM2"
            | "COM3"
            | "COM4"
            | "COM5"
            | "COM6"
            | "COM7"
            | "COM8"
            | "COM9"
            | "LPT1"
            | "LPT2"
            | "LPT3"
            | "LPT4"
            | "LPT5"
            | "LPT6"
            | "LPT7"
            | "LPT8"
            | "LPT9"
    );
    if is_reserved {
        match ext {
            Some(e) => format!("_{}.{}", stem, e),
            None => format!("_{}", stem),
        }
    } else {
        filename.to_string()
    }
}

fn truncate_utf8_preserving_extension(filename: &str, max_bytes: usize) -> String {
    if filename.len() <= max_bytes {
        return filename.to_string();
    }
    let (stem, ext_with_dot) = match filename.rfind('.') {
        Some(dot_idx) if dot_idx > 0 && filename.len() - dot_idx <= 16 => {
            (&filename[..dot_idx], &filename[dot_idx..])
        }
        _ => (filename, ""),
    };
    let budget = max_bytes.saturating_sub(ext_with_dot.len());
    let mut truncated_stem = String::with_capacity(budget);
    for ch in stem.chars() {
        if truncated_stem.len() + ch.len_utf8() > budget {
            break;
        }
        truncated_stem.push(ch);
    }
    let clean_stem = truncated_stem.trim_end_matches(['.', ' ']);
    if clean_stem.is_empty() {
        format!("attachment{}", ext_with_dot)
    } else {
        format!("{}{}", clean_stem, ext_with_dot)
    }
}

pub fn is_dangerous_extension(filename: &str) -> bool {
    let lower = filename.trim().to_ascii_lowercase();
    const DANGEROUS_EXTS: &[&str] = &[
        ".exe",
        ".msi",
        ".msp",
        ".bat",
        ".cmd",
        ".com",
        ".scr",
        ".pif",
        ".vbs",
        ".vbe",
        ".js",
        ".jse",
        ".wsf",
        ".wsh",
        ".ps1",
        ".psm1",
        ".hta",
        ".cpl",
        ".jar",
        ".reg",
        ".lnk",
        ".iso",
        ".img",
        ".vhd",
        ".vhdx",
        ".dll",
        ".sys",
        ".appx",
        ".msix",
        ".sh",
        ".AppImage",
    ];
    DANGEROUS_EXTS
        .iter()
        .any(|ext| lower.ends_with(&ext.to_ascii_lowercase()))
}

pub fn parse_raw_mime(raw: &[u8]) -> ParsedMimeEmail {
    let mut out = ParsedMimeEmail::default();
    let (header_bytes, body_bytes) = split_headers_body(raw);
    let headers_str = String::from_utf8_lossy(header_bytes).into_owned();
    out.raw_headers = headers_str.clone();
    let headers = parse_headers(&headers_str);

    if let Some(from_val) = get_header(&headers, "from") {
        let (name, addr) = parse_single_mailbox(from_val);
        out.from_name = name;
        out.from_address = addr;
    }
    if let Some(subj) = get_header(&headers, "subject") {
        out.subject = decode_rfc2047(subj).trim().to_string();
    }
    if let Some(dt) = get_header(&headers, "date") {
        out.date_raw = Some(dt.trim().to_string());
    }
    if let Some(mid) = get_header(&headers, "message-id") {
        out.message_id = Some(mid.trim().to_string());
    }

    // Collect all candidate recipient headers for catch-all alias filtering
    for hname in [
        "delivered-to",
        "x-original-to",
        "envelope-to",
        "x-envelope-to",
        "x-forwarded-to",
        "to",
        "cc",
    ] {
        for (k, v) in &headers {
            if k == hname {
                for addr in extract_email_addresses(v) {
                    if !out
                        .to_addresses
                        .iter()
                        .any(|existing| existing.eq_ignore_ascii_case(&addr))
                    {
                        out.to_addresses.push(addr);
                    }
                }
            }
        }
    }
    // Also inspect `Received: ... for <alias@domain>`
    for (k, v) in &headers {
        if k == "received" {
            if let Some(for_addr) = extract_received_for_address(v) {
                if !out
                    .to_addresses
                    .iter()
                    .any(|existing| existing.eq_ignore_ascii_case(&for_addr))
                {
                    out.to_addresses.push(for_addr);
                }
            }
        }
    }

    let mut att_seq = 0usize;
    walk_mime_entity(&headers, body_bytes, 0, &mut out, &mut att_seq);
    out
}

fn walk_mime_entity(
    headers: &[(String, String)],
    body: &[u8],
    depth: usize,
    out: &mut ParsedMimeEmail,
    att_seq: &mut usize,
) {
    if depth > MAX_MIME_DEPTH {
        return;
    }

    let content_type_raw =
        get_header(headers, "content-type").unwrap_or("text/plain; charset=utf-8");
    let (mime_main, ct_params) = parse_header_with_params(content_type_raw);
    let disposition_raw = get_header(headers, "content-disposition").unwrap_or("");
    let (disp_type, disp_params) = parse_header_with_params(disposition_raw);
    let transfer_enc = get_header(headers, "content-transfer-encoding")
        .unwrap_or("7bit")
        .trim()
        .to_ascii_lowercase();

    if mime_main.starts_with("multipart/") {
        if let Some(boundary) = get_param(&ct_params, "boundary") {
            let parts = split_multipart(body, &boundary);
            for part in parts {
                let (ph_bytes, pb_bytes) = split_headers_body(part);
                let ph_str = String::from_utf8_lossy(ph_bytes);
                let ph = parse_headers(&ph_str);
                walk_mime_entity(&ph, pb_bytes, depth + 1, out, att_seq);
            }
            return;
        }
    }

    let decoded_bytes = decode_transfer_encoding(body, &transfer_enc);
    let filename_param =
        get_param(&disp_params, "filename").or_else(|| get_param(&ct_params, "name"));

    let is_explicit_attachment = disp_type == "attachment"
        || (filename_param.is_some()
            && disp_type != "inline"
            && mime_main != "text/plain"
            && mime_main != "text/html");

    if is_explicit_attachment || (!mime_main.starts_with("text/") && !mime_main.is_empty()) {
        // Skip empty unnamed non-text noise
        if decoded_bytes.is_empty() && filename_param.is_none() {
            return;
        }
        *att_seq += 1;
        let raw_name = filename_param.unwrap_or_else(|| format!("attachment_{}.bin", *att_seq));
        let (safe_name, is_dangerous) = sanitize_attachment_filename(&raw_name);
        out.attachments.push(ParsedAttachment {
            id: format!("att-{}", *att_seq),
            filename: safe_name,
            mime_type: if mime_main.is_empty() {
                "application/octet-stream".to_string()
            } else {
                mime_main
            },
            data: decoded_bytes,
            is_dangerous_executable: is_dangerous,
        });
        return;
    }

    let charset = get_param(&ct_params, "charset").unwrap_or_else(|| "utf-8".to_string());
    let text = decode_charset_bytes(&decoded_bytes, &charset);

    if mime_main == "text/html" {
        if out.html_body.is_empty() {
            out.html_body = text;
        } else {
            out.html_body.push_str("\n");
            out.html_body.push_str(&text);
        }
    } else {
        if out.text_body.is_empty() {
            out.text_body = text;
        } else {
            out.text_body.push_str("\n");
            out.text_body.push_str(&text);
        }
    }
}

fn split_headers_body(raw: &[u8]) -> (&[u8], &[u8]) {
    if let Some(pos) = raw.windows(4).position(|w| w == b"\r\n\r\n") {
        (&raw[..pos], &raw[pos + 4..])
    } else if let Some(pos) = raw.windows(2).position(|w| w == b"\n\n") {
        (&raw[..pos], &raw[pos + 2..])
    } else {
        (&[][..], raw)
    }
}

fn parse_headers(header_block: &str) -> Vec<(String, String)> {
    let mut unfolded: Vec<String> = Vec::new();
    for line in header_block.lines() {
        let trimmed_cr = line.trim_end_matches('\r');
        if (trimmed_cr.starts_with(' ') || trimmed_cr.starts_with('\t')) && !unfolded.is_empty() {
            if let Some(last) = unfolded.last_mut() {
                last.push(' ');
                last.push_str(trimmed_cr.trim());
            }
        } else if !trimmed_cr.is_empty() {
            unfolded.push(trimmed_cr.to_string());
        }
    }

    let mut out = Vec::with_capacity(unfolded.len());
    for line in unfolded {
        if let Some((k, v)) = line.split_once(':') {
            out.push((k.trim().to_ascii_lowercase(), v.trim().to_string()));
        }
    }
    out
}

fn get_header<'a>(headers: &'a [(String, String)], key_lower: &str) -> Option<&'a str> {
    headers
        .iter()
        .find(|(k, _)| k == key_lower)
        .map(|(_, v)| v.as_str())
}

fn parse_header_with_params(val: &str) -> (String, Vec<(String, String)>) {
    let mut parts = split_semicolons_respecting_quotes(val);
    let main = parts
        .first()
        .map(|s| s.trim().to_ascii_lowercase())
        .unwrap_or_default();
    let mut params = Vec::new();
    for p in parts.drain(..).skip(1) {
        if let Some((k, v)) = p.split_once('=') {
            let key = k.trim().trim_end_matches('*').to_ascii_lowercase();
            let mut val_clean = v.trim().trim_matches('"').trim_matches('\'').to_string();
            // RFC 2231 UTF-8''filename%20encoded
            if let Some((_, encoded_tail)) = val_clean.split_once("''") {
                val_clean = percent_decode(encoded_tail);
            }
            params.push((key, decode_rfc2047(&val_clean)));
        }
    }
    (main, params)
}

fn split_semicolons_respecting_quotes(s: &str) -> Vec<String> {
    let mut res = Vec::new();
    let mut cur = String::new();
    let mut in_quotes = false;
    let mut chars = s.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch == '\\' && in_quotes {
            if matches!(chars.peek(), Some('"') | Some('\\')) {
                if let Some(next_ch) = chars.next() {
                    cur.push(next_ch);
                }
            } else {
                cur.push('\\');
            }
            continue;
        }
        if ch == '"' {
            in_quotes = !in_quotes;
            cur.push(ch);
            continue;
        }
        if ch == ';' && !in_quotes {
            res.push(std::mem::take(&mut cur));
        } else {
            cur.push(ch);
        }
    }
    if !cur.is_empty() {
        res.push(cur);
    }
    res
}

fn get_param(params: &[(String, String)], name: &str) -> Option<String> {
    params
        .iter()
        .find(|(k, _)| k == name)
        .map(|(_, v)| v.clone())
}

fn split_multipart<'a>(body: &'a [u8], boundary: &str) -> Vec<&'a [u8]> {
    let marker = format!("--{}", boundary);
    let mbytes = marker.as_bytes();
    if mbytes.is_empty() || body.len() < mbytes.len() {
        return Vec::new();
    }

    let mut positions = Vec::new();
    let mut i = 0;
    while i + mbytes.len() <= body.len() {
        if &body[i..i + mbytes.len()] == mbytes {
            let at_line_start = i == 0 || body[i - 1] == b'\n';
            if at_line_start {
                positions.push(i);
                i += mbytes.len();
                continue;
            }
        }
        i += 1;
    }

    let mut parts = Vec::new();
    for win in positions.windows(2) {
        let start_marker_end = win[0] + mbytes.len();
        if start_marker_end + 2 <= body.len()
            && &body[start_marker_end..start_marker_end + 2] == b"--"
        {
            break;
        }
        let mut part_start = start_marker_end;
        // Skip optional transport padding and CRLF/LF after boundary
        while part_start < win[1] && (body[part_start] == b' ' || body[part_start] == b'\t') {
            part_start += 1;
        }
        if part_start + 2 <= win[1] && &body[part_start..part_start + 2] == b"\r\n" {
            part_start += 2;
        } else if part_start < win[1] && body[part_start] == b'\n' {
            part_start += 1;
        }

        let mut part_end = win[1];
        if part_end >= 2 && &body[part_end - 2..part_end] == b"\r\n" {
            part_end -= 2;
        } else if part_end >= 1 && body[part_end - 1] == b'\n' {
            part_end -= 1;
        }
        if part_start <= part_end {
            parts.push(&body[part_start..part_end]);
        }
    }
    parts
}

fn decode_transfer_encoding(body: &[u8], encoding: &str) -> Vec<u8> {
    match encoding {
        "base64" => {
            let cleaned: Vec<u8> = body
                .iter()
                .copied()
                .filter(|b| !b.is_ascii_whitespace())
                .collect();
            base64::engine::general_purpose::STANDARD
                .decode(&cleaned)
                .or_else(|_| base64::engine::general_purpose::STANDARD_NO_PAD.decode(&cleaned))
                .unwrap_or_else(|_| body.to_vec())
        }
        "quoted-printable" => decode_quoted_printable(body),
        _ => body.to_vec(),
    }
}

pub fn decode_quoted_printable(input: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(input.len());
    let mut i = 0;
    while i < input.len() {
        if input[i] == b'=' {
            if i + 2 < input.len() && input[i + 1] == b'\r' && input[i + 2] == b'\n' {
                i += 3;
                continue;
            }
            if i + 1 < input.len() && input[i + 1] == b'\n' {
                i += 2;
                continue;
            }
            if i + 2 < input.len() {
                if let (Some(hi), Some(lo)) = (hex_val(input[i + 1]), hex_val(input[i + 2])) {
                    out.push((hi << 4) | lo);
                    i += 3;
                    continue;
                }
            }
        }
        out.push(input[i]);
        i += 1;
    }
    out
}

fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(hi), Some(lo)) = (hex_val(bytes[i + 1]), hex_val(bytes[i + 2])) {
                out.push((hi << 4) | lo);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn decode_charset_bytes(bytes: &[u8], charset: &str) -> String {
    let cs = charset.trim().to_ascii_lowercase();
    if cs == "iso-8859-1" || cs == "latin1" || cs == "windows-1252" {
        bytes.iter().map(|&b| b as char).collect()
    } else {
        match std::str::from_utf8(bytes) {
            Ok(s) => s.to_string(),
            Err(_) => String::from_utf8_lossy(bytes).into_owned(),
        }
    }
}

pub fn decode_rfc2047(input: &str) -> String {
    if !input.contains("=?") {
        return input.to_string();
    }
    let mut result = String::with_capacity(input.len());
    let mut rest = input;
    let mut prev_was_encoded = false;

    while let Some(start) = rest.find("=?") {
        let prefix = &rest[..start];
        if !(prev_was_encoded && prefix.chars().all(|c| c.is_ascii_whitespace())) {
            result.push_str(prefix);
        }
        let after_start = &rest[start + 2..];
        if let Some((charset, enc, payload, consumed)) = parse_encoded_word(after_start) {
            let decoded_bytes = match enc.to_ascii_uppercase().as_str() {
                "B" => base64::engine::general_purpose::STANDARD
                    .decode(payload.trim())
                    .or_else(|_| {
                        base64::engine::general_purpose::STANDARD_NO_PAD.decode(payload.trim())
                    })
                    .unwrap_or_else(|_| payload.as_bytes().to_vec()),
                "Q" => {
                    let q_adjusted: Vec<u8> = payload
                        .bytes()
                        .map(|b| if b == b'_' { b' ' } else { b })
                        .collect();
                    decode_quoted_printable(&q_adjusted)
                }
                _ => payload.as_bytes().to_vec(),
            };
            result.push_str(&decode_charset_bytes(&decoded_bytes, charset));
            rest = &after_start[consumed..];
            prev_was_encoded = true;
        } else {
            result.push_str("=?");
            rest = after_start;
            prev_was_encoded = false;
        }
    }
    result.push_str(rest);
    result
}

fn parse_encoded_word(s: &str) -> Option<(&str, &str, &str, usize)> {
    let q1 = s.find('?')?;
    let charset = &s[..q1];
    let s2 = &s[q1 + 1..];
    let q2 = s2.find('?')?;
    let enc = &s2[..q2];
    let s3 = &s2[q2 + 1..];
    let end = s3.find("?=")?;
    let payload = &s3[..end];
    let consumed = q1 + 1 + q2 + 1 + end + 2;
    Some((charset, enc, payload, consumed))
}

pub fn parse_single_mailbox(raw: &str) -> (String, String) {
    let decoded = decode_rfc2047(raw);
    let trimmed = decoded.trim();
    if let (Some(lt), Some(gt)) = (trimmed.rfind('<'), trimmed.rfind('>')) {
        if lt < gt {
            let name = trimmed[..lt]
                .trim()
                .trim_matches('"')
                .trim_matches('\'')
                .trim()
                .to_string();
            let addr = trimmed[lt + 1..gt].trim().to_ascii_lowercase();
            return (name, addr);
        }
    }
    if trimmed.contains('@') && !trimmed.contains(' ') {
        return (
            String::new(),
            trimmed.trim_matches(['<', '>', '"']).to_ascii_lowercase(),
        );
    }
    (trimmed.to_string(), String::new())
}

pub fn extract_email_addresses(raw: &str) -> Vec<String> {
    let decoded = decode_rfc2047(raw);
    let mut out = Vec::new();
    for part in decoded.split([',', ';']) {
        let (_, addr) = parse_single_mailbox(part);
        if addr.contains('@') {
            out.push(addr);
        } else {
            for token in part.split_whitespace() {
                let clean = token
                    .trim_matches(['<', '>', '"', '\'', '(', ')'])
                    .to_ascii_lowercase();
                if clean.contains('@') && !clean.starts_with('@') && !clean.ends_with('@') {
                    out.push(clean);
                }
            }
        }
    }
    out
}

fn extract_received_for_address(received_header: &str) -> Option<String> {
    let lower = received_header.to_ascii_lowercase();
    let idx = lower.find(" for ")?;
    let tail = &received_header[idx + 5..];
    let first_clause = tail.split(';').next().unwrap_or(tail).trim();
    let (_, addr) = parse_single_mailbox(first_clause);
    if addr.contains('@') {
        Some(addr)
    } else {
        None
    }
}
