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
    let whole = crate::names::safe(leaf, usize::MAX).unwrap_or_default();
    let pre_trunc_dangerous = is_dangerous_extension(&whole);
    let safe = crate::names::safe(&whole, 140).unwrap_or_else(|| "attachment.bin".into());

    let is_dangerous = pre_trunc_dangerous || is_dangerous_extension(&safe);
    (safe, is_dangerous)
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
    let headers_str = crate::documents::decode(header_bytes);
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
    let (mut mime_main, ct_params) = parse_header_with_params(content_type_raw);
    let disposition_raw = get_header(headers, "content-disposition").unwrap_or("");
    let (disp_type, disp_params) = parse_header_with_params(disposition_raw);
    let transfer_enc = get_header(headers, "content-transfer-encoding")
        .unwrap_or("7bit")
        .trim()
        .to_ascii_lowercase();

    if mime_main.starts_with("multipart/") {
        if let Some(boundary) = get_param(&ct_params, "boundary") {
            let parts = split_multipart(body, &boundary);
            for part in &parts {
                let (ph_bytes, pb_bytes) = split_headers_body(part);
                let ph = parse_headers(&crate::documents::decode(ph_bytes));
                walk_mime_entity(&ph, pb_bytes, depth + 1, out, att_seq);
            }
            if !parts.is_empty() {
                return;
            }
        }
        // Said to have parts and has none: what is there is read as it is.
        mime_main = "text/plain".into();
    }

    let decoded_bytes = decode_transfer_encoding(body, &transfer_enc);
    let filename_param =
        get_param(&disp_params, "filename").or_else(|| get_param(&ct_params, "name"));

    // The letter itself is plain text or HTML. The same letter as a small program ("AMP") is for Gmail only, an invitation is a file.
    let is_letter = matches!(mime_main.as_str(), "" | "text" | "text/plain" | "text/html" | "text/enriched");
    if mime_main == "text/x-amp-html" {
        return;
    }

    if disp_type == "attachment" || !is_letter {
        // Skip empty unnamed non-text noise
        if decoded_bytes.is_empty() && filename_param.is_none() {
            return;
        }
        *att_seq += 1;
        let raw_name = filename_param.unwrap_or_else(|| format!("attachment_{}.{}", *att_seq, ending(&mime_main)));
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

/// The end of a file name for a kind of file that came without a name.
fn ending(kind: &str) -> &'static str {
    match kind {
        "application/pdf" => "pdf",
        "image/png" => "png",
        "image/jpeg" | "image/jpg" => "jpg",
        "image/gif" => "gif",
        "image/webp" => "webp",
        "text/calendar" => "ics",
        "text/csv" => "csv",
        "application/zip" => "zip",
        "message/rfc822" => "eml",
        _ => "bin",
    }
}

/// The lines before the first blank one, and what follows it. A part may have no headers at all: then it begins with the blank line.
fn split_headers_body(raw: &[u8]) -> (&[u8], &[u8]) {
    if let Some(body) = raw.strip_prefix(b"\r\n").or_else(|| raw.strip_prefix(b"\n")) {
        return (&[], body);
    }
    let blank = |line: &[u8]| raw.windows(line.len()).position(|w| w == line).map(|at| (at, at + line.len()));
    if let Some((end, from)) = [blank(b"\r\n\r\n"), blank(b"\n\n"), blank(b"\n\r\n")].into_iter().flatten().min() {
        return (&raw[..end], &raw[from..]);
    }
    // No blank line: headers with nothing under them, or a text without headers.
    let header = |line: &[u8]| line.first().is_some_and(|b| b" \t".contains(b)) || line.iter().position(|b| *b == b':').is_some_and(|at| at > 0 && line[..at].iter().all(|b| b.is_ascii_alphanumeric() || *b == b'-'));
    if raw.split(|b| *b == b'\n').all(|l| l.trim_ascii().is_empty() || header(l)) { (raw, &[]) } else { (&[], raw) }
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

/// `text/plain; charset="utf-8"; name*0*=UTF-8''perch%C3%A9; name*1=".pdf"`: what it is, and its details with whole names (RFC 2231).
fn parse_header_with_params(val: &str) -> (String, Vec<(String, String)>) {
    let mut parts = split_semicolons_respecting_quotes(val).into_iter();
    let main = parts.next().map(|s| s.trim().to_ascii_lowercase()).unwrap_or_default();
    let mut params = Vec::new();
    // By name and place: whether it is written in codes, and the text.
    let mut pieces: std::collections::BTreeMap<(String, u32), (bool, String)> = Default::default();
    for p in parts {
        let Some((k, v)) = p.split_once('=') else { continue };
        let (key, value) = (k.trim().to_ascii_lowercase(), v.trim().trim_matches('"').to_string());
        let coded = key.ends_with('*');
        let key = key.trim_end_matches('*');
        match key.split_once('*').map(|(name, n)| (name, n.parse::<u32>())) {
            Some((name, Ok(n))) => {
                pieces.insert((name.to_string(), n), (coded, value));
            }
            _ if coded => {
                pieces.insert((key.to_string(), 0), (true, value));
            }
            _ => params.push((key.to_string(), decode_rfc2047(&value))),
        }
    }
    let mut whole: Vec<(String, String, Vec<u8>)> = Vec::new();
    for ((name, _), (coded, text)) in &pieces {
        if whole.last().is_none_or(|w| w.0 != *name) {
            whole.push((name.clone(), String::new(), Vec::new()));
        }
        let Some((_, charset, bytes)) = whole.last_mut() else { continue };
        let mut text = text.as_str();
        // UTF-8'it'… : the alphabet and the language, once.
        if *coded && bytes.is_empty() && charset.is_empty() {
            let mut said = text.splitn(3, '\'');
            if let (Some(alphabet), Some(_), Some(rest)) = (said.next(), said.next(), said.next()) {
                *charset = alphabet.to_string();
                text = rest;
            }
        }
        if *coded { bytes.extend(percent_decode(text)) } else { bytes.extend(text.bytes()) }
    }
    // Before the plain ones: a program that writes both keeps the plain one for the old readers.
    params.splice(0..0, whole.into_iter().map(|(name, charset, bytes)| (name, decode_charset_bytes(&bytes, &charset))));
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

/// The parts between the lines of a boundary. A longer boundary that begins like this one belongs to somebody else, and a letter that was cut
/// short still has its last part.
fn split_multipart<'a>(body: &'a [u8], boundary: &str) -> Vec<&'a [u8]> {
    let mut parts = Vec::new();
    if boundary.trim().is_empty() {
        return parts;
    }
    let marker = format!("--{}", boundary.trim_end()).into_bytes();
    let (mut open, mut at) = (None::<usize>, 0);
    while at < body.len() {
        let next = body[at..].iter().position(|b| *b == b'\n').map_or(body.len(), |n| at + n + 1);
        let last = match body[at..next].strip_prefix(marker.as_slice()).map(<[u8]>::trim_ascii_end) {
            Some(b"") => false,
            Some(b"--") => true,
            _ => {
                at = next;
                continue;
            }
        };
        if let Some(from) = open.take() {
            // The end of the line before a boundary belongs to the boundary.
            let part = &body[from..at.max(from)];
            parts.push(part.strip_suffix(b"\r\n").or_else(|| part.strip_suffix(b"\n")).unwrap_or(part));
        }
        if last {
            return parts;
        }
        open = Some(next);
        at = next;
    }
    parts.extend(open.map(|from| &body[from..]));
    parts
}

/// Base64 as it is found in letters: with line ends, sometimes in pieces that each have their own end, sometimes with the footer of a mailing list
/// under it.
fn decode_base64(text: &[u8]) -> Vec<u8> {
    use base64::engine::{DecodePaddingMode, GeneralPurpose, GeneralPurposeConfig};
    const LOOSE: GeneralPurpose = GeneralPurpose::new(&base64::alphabet::STANDARD, GeneralPurposeConfig::new().with_decode_padding_mode(DecodePaddingMode::Indifferent).with_decode_allow_trailing_bits(true));
    let (mut out, mut held) = (Vec::with_capacity(text.len() / 4 * 3), Vec::new());
    let mut open = |held: &mut Vec<u8>| {
        // One sign alone is less than a byte.
        held.truncate(held.len() - usize::from(held.len() % 4 == 1));
        out.extend(LOOSE.decode(&held).unwrap_or_default());
        held.clear();
    };
    for line in text.split(|b| *b == b'\n') {
        let line: Vec<u8> = line.iter().copied().filter(|b| !b.is_ascii_whitespace()).collect();
        let signs = line.iter().position(|b| *b == b'=').unwrap_or(line.len());
        if !line.iter().all(|b| b.is_ascii_alphanumeric() || b"+/=".contains(b)) {
            break;
        }
        held.extend(&line[..signs]);
        if signs < line.len() {
            open(&mut held);
        }
    }
    open(&mut held);
    // Called base64 and written plainly.
    if out.is_empty() { text.to_vec() } else { out }
}

fn decode_transfer_encoding(body: &[u8], encoding: &str) -> Vec<u8> {
    match encoding {
        "base64" => decode_base64(body),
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
            // The last line goes on, and there is no other one.
            if i + 1 == input.len() {
                break;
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

fn percent_decode(s: &str) -> Vec<u8> {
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
    out
}

/// Text in the alphabet a letter says. What is called "us-ascii" or "iso-8859-1" is often UTF-8, and otherwise what Windows writes, with its € and ’.
fn decode_charset_bytes(bytes: &[u8], charset: &str) -> String {
    match encoding_rs::Encoding::for_label(charset.trim().as_bytes()) {
        Some(enc) if enc != encoding_rs::UTF_8 && enc != encoding_rs::WINDOWS_1252 => enc.decode(bytes).0.into_owned(),
        _ => crate::documents::decode(bytes),
    }
}

/// `=?UTF-8?Q?Caf=C3=A9?=` and its kind (RFC 2047). Words that stand side by side in one alphabet are one text: some programs cut a letter in two.
pub fn decode_rfc2047(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut held: Option<(&str, Vec<u8>)> = None;
    let say = |held: &mut Option<(&str, Vec<u8>)>, out: &mut String| {
        if let Some((charset, bytes)) = held.take() {
            out.push_str(&decode_charset_bytes(&bytes, charset));
        }
    };
    let mut rest = input;
    while let Some(start) = rest.find("=?") {
        let (before, after) = (&rest[..start], &rest[start + 2..]);
        let Some((charset, enc, payload, used)) = parse_encoded_word(after) else {
            say(&mut held, &mut out);
            out.push_str(before);
            out.push_str("=?");
            rest = after;
            continue;
        };
        let bytes = if enc.eq_ignore_ascii_case("b") { decode_base64(payload.as_bytes()) } else { decode_quoted_printable(payload.replace('_', " ").as_bytes()) };
        // The space between two words is not part of the text.
        let beside = held.is_some() && before.trim_ascii().is_empty();
        match &mut held {
            Some((c, b)) if beside && c.eq_ignore_ascii_case(charset) => b.extend(bytes),
            _ => {
                say(&mut held, &mut out);
                if !beside {
                    out.push_str(before);
                }
                held = Some((charset, bytes));
            }
        }
        rest = &after[used..];
    }
    say(&mut held, &mut out);
    out.push_str(rest);
    out
}

/// The alphabet, the way it is written, the text, and how long the word is. `UTF-8*it` names a language too.
fn parse_encoded_word(s: &str) -> Option<(&str, &str, &str, usize)> {
    let mut it = s.splitn(3, '?');
    let (charset, enc, rest) = (it.next()?, it.next()?, it.next()?);
    if !(enc.eq_ignore_ascii_case("b") || enc.eq_ignore_ascii_case("q")) || charset.is_empty() || charset.contains(char::is_whitespace) {
        return None;
    }
    let end = rest.find("?=")?;
    Some((charset.split('*').next()?, enc, &rest[..end], charset.len() + 1 + enc.len() + 1 + end + 2))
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
    if addr.contains('@') { Some(addr) } else { None }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_alphabet_is_read() {
        for (said, bytes, text) in [
            ("windows-1252", &b"L\x92\x80 \x96 perch\xe9"[..], "L’€ – perché"),
            ("iso-8859-1", b"perch\xe9", "perché"),
            // Called one thing and written as another: the usual case.
            ("us-ascii", "perché".as_bytes(), "perché"),
            ("iso-8859-15", b"10 \xa4", "10 €"),
            ("windows-1251", b"\xca\xee\xe4", "Код"),
            ("koi8-r", b"\xeb\xcf\xc4", "Код"),
            ("shift_jis", b"\x83R\x81[\x83h", "コード"),
            ("gb2312", b"\xd1\xe9\xd6\xa4\xc2\xeb", "验证码"),
            ("euc-kr", b"\xc4\xda\xb5\xe5", "코드"),
            ("utf-8", b"perch\xe9", "perché"),
            ("that-does-not-exist", "è".as_bytes(), "è"),
        ] {
            assert_eq!(decode_charset_bytes(bytes, said), text, "{said}");
        }
        assert_eq!(decode_rfc2047("=?windows-1252?Q?L=92offerta_a_10_=80?="), "L’offerta a 10 €");
        assert_eq!(decode_rfc2047("Re: =?UTF-8?B?Q2FmZsOo?= pronto"), "Re: Caffè pronto");
        assert_eq!(decode_rfc2047("=?utf-8*it?q?citt=C3=A0?="), "città");
        // A letter cut in two between two words, and words of two alphabets.
        assert_eq!(decode_rfc2047("=?UTF-8?Q?citt=C3?=\r\n =?UTF-8?Q?=A0_bella?="), "città bella");
        assert_eq!(decode_rfc2047("=?UTF-8?Q?a?= =?iso-8859-1?Q?=E8?= b"), "aè b");
        // What only looks like one.
        assert_eq!(decode_rfc2047("quanto fa 2=?1 e x=?y?z?w?="), "quanto fa 2=?1 e x=?y?z?w?=");
    }

    #[test]
    fn long_names_of_files_come_in_pieces() {
        let name = |h: &str| get_param(&parse_header_with_params(h).1, "filename");
        assert_eq!(name("attachment; filename*0*=UTF-8''Perch%C3; filename*1*=%A9%20no; filename*2=\".pdf\"").as_deref(), Some("Perché no.pdf"));
        assert_eq!(name("attachment; filename=\"old.pdf\"; filename*=iso-8859-1'it'citt%E0.pdf").as_deref(), Some("città.pdf"));
        assert_eq!(name("attachment; filename=\"a; b.pdf\"").as_deref(), Some("a; b.pdf"));
        assert_eq!(get_param(&parse_header_with_params("multipart/mixed; boundary=\"'x'\"").1, "boundary").as_deref(), Some("'x'"));
    }

    #[test]
    fn letters_as_they_are_in_the_wild() {
        // One boundary begins like the other one, a part without headers, an AMP twin, an invitation, and no end.
        let raw = b"Subject: x\r\nContent-Type: multipart/mixed; boundary=ab\r\n\r\nfor old readers\r\n--ab\r\nContent-Type: multipart/alternative; boundary=ab1\r\n\r\n--ab1\r\n\r\nCiao,\r\n\r\nil codice \xe8 482913\r\n--ab1\r\nContent-Type: text/x-amp-html\r\n\r\n<html amp4email>\r\n--ab1\r\nContent-Type: text/html; charset=windows-1252\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\n<b>10 =80</b>=\r\n!\r\n--ab1--\r\n--ab\r\nContent-Type: text/calendar\r\n\r\nBEGIN:VCALENDAR\r\n--ab\r\nContent-Type: application/pdf; name=\"a.pdf\"\r\nContent-Transfer-Encoding: base64\r\n\r\nJVBE\r\nRg==\r\n";
        let mail = parse_raw_mime(raw);
        assert_eq!(mail.text_body, "Ciao,\r\n\r\nil codice è 482913");
        assert_eq!(mail.html_body, "<b>10 €</b>!");
        assert_eq!(mail.attachments.iter().map(|a| (a.filename.as_str(), a.data.as_slice())).collect::<Vec<_>>(), [("attachment_1.ics", &b"BEGIN:VCALENDAR"[..]), ("a.pdf", b"%PDF")]);

        // Said to have parts, and has none.
        let bare = parse_raw_mime(b"Subject: y\nContent-Type: multipart/mixed; boundary=zz\n\nThe code is 4821");
        assert_eq!((bare.text_body.as_str(), bare.attachments.len()), ("The code is 4821", 0));
        // Headers that end with a plain line, over a text with the other kind of blank lines.
        assert_eq!(parse_raw_mime(b"Subject: z\n\none\r\n\r\ntwo").text_body, "one\r\n\r\ntwo");

        // In pieces, and with a footer that is no base64.
        assert_eq!(decode_base64(b"SGVs\r\nbG8=\r\nIHdvcmxk\r\n-- \r\nThe list"), b"Hello world");
        assert_eq!(decode_base64(b"SGVsbG8"), b"Hello");
        assert_eq!(decode_quoted_printable(b"a=20b="), b"a b");
    }
}
