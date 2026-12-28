//! Smart Contextual OTP & Confirmation Link Detection Engine.
//!
//! Distinguishes genuine 4-8 digit / spaced / hyphenated verification codes from
//! dates, years, phone numbers, prices, order/invoice/tracking IDs, street/ZIP
//! addresses, and CSS/URL numbers, while ranking confirmation/magic links with
//! full destination-domain transparency.

use crate::tempmail::models::{ExtractedLink, OtpCandidate};
use crate::tempmail::security::validate_safe_external_url;
use regex::Regex;
use std::collections::HashSet;
use std::sync::OnceLock;

pub struct DetectionOutput {
    pub otp_candidates: Vec<OtpCandidate>,
    pub verification_links: Vec<ExtractedLink>,
    pub all_links: Vec<ExtractedLink>,
}

fn url_strip_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"https?://[^\s<>'\x22]+").expect("valid url regex"))
}

fn spaced_otp_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    // Matches `123 456` or `123-456` (3+3 or 4+4 digits) when bounded by non-digits
    RE.get_or_init(|| {
        Regex::new(r"(?i)(?:code|otp|pin|passcode)[^\n\r0-9]{0,24}?(\b\d{3,4}[\s-]\d{3,4}\b)")
            .expect("valid spaced otp regex")
    })
}

fn alnum_code_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    // Matches explicit alphanumeric hyphenated verification codes like `G-482910` or `AB12-CD34`
    RE.get_or_init(|| {
        Regex::new(
            r"(?i)(?:verification\s+code|security\s+code|confirmation\s+code|otp|passcode)\s*(?:is|:|-)?\s*\b([A-Z0-9]{1,4}-[A-Z0-9]{4,6})\b",
        )
        .expect("valid alnum otp regex")
    })
}

fn numeric_token_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\b(\d{4,8})\b").expect("valid numeric token regex"))
}

pub fn analyze_message_intelligence(
    subject: &str,
    plain_text: &str,
    html_anchors: &[(String, String)],
) -> DetectionOutput {
    let mut raw_candidates: Vec<OtpCandidate> = Vec::new();

    scan_text_for_otps(subject, "subject", &mut raw_candidates);
    scan_text_for_otps(plain_text, "body", &mut raw_candidates);

    // Deduplicate by normalized code, keeping highest score & richest source
    raw_candidates.sort_by(|a, b| b.score.cmp(&a.score));
    let mut seen_codes = HashSet::new();
    let mut deduped: Vec<OtpCandidate> = Vec::new();
    for cand in raw_candidates {
        if cand.score < 28 {
            continue;
        }
        if seen_codes.insert(cand.code.clone()) {
            deduped.push(cand);
        }
    }

    // Calibrate confidence honestly — never claim high certainty when two distinct codes compete closely
    let top_two_close = match (deduped.first(), deduped.get(1)) {
        (Some(first), Some(second)) => first.score - second.score < 15,
        _ => false,
    };
    for cand in deduped.iter_mut() {
        if top_two_close {
            cand.confidence = "ambiguous".to_string();
            continue;
        }
        cand.confidence = if cand.score >= 55 {
            "high".to_string()
        } else if cand.score >= 38 {
            "medium".to_string()
        } else {
            "ambiguous".to_string()
        };
    }
    deduped.truncate(5);

    let (verification_links, all_links) = extract_and_rank_links(plain_text, html_anchors);

    DetectionOutput {
        otp_candidates: deduped,
        verification_links,
        all_links,
    }
}

fn scan_text_for_otps(text: &str, source: &str, out: &mut Vec<OtpCandidate>) {
    if text.trim().is_empty() {
        return;
    }
    // Replace URLs with spaces of equal byte length so URL path/query numbers never false-trigger
    let scrubbed = replace_urls_with_spaces(text);
    let global_has_otp_intent = has_verification_vocabulary(&scrubbed.to_ascii_lowercase());

    // 1. Explicit alphanumeric hyphenated codes (`G-582910`, `NX92-8471`)
    for cap in alnum_code_regex().captures_iter(&scrubbed) {
        if let Some(m) = cap.get(1) {
            let code_str = m.as_str().trim().to_string();
            if code_str.chars().any(|c| c.is_ascii_digit()) {
                let snippet = build_context_snippet(&scrubbed, m.start(), m.end());
                out.push(OtpCandidate {
                    code: code_str,
                    confidence: "high".to_string(),
                    score: if source == "subject" { 88 } else { 80 },
                    source: source.to_string(),
                    label: "Verification Code".to_string(),
                    context_snippet: snippet,
                });
            }
        }
    }

    // 2. Spaced / hyphenated 6-8 digit OTPs (`482 910` or `482-910` near `code`/`otp`/`pin`)
    for cap in spaced_otp_regex().captures_iter(&scrubbed) {
        if let Some(m) = cap.get(1) {
            let digits_only: String = m.as_str().chars().filter(|c| c.is_ascii_digit()).collect();
            if (6..=8).contains(&digits_only.len()) {
                let snippet = build_context_snippet(&scrubbed, m.start(), m.end());
                out.push(OtpCandidate {
                    code: digits_only,
                    confidence: "high".to_string(),
                    score: if source == "subject" { 86 } else { 78 },
                    source: source.to_string(),
                    label: "One-Time Code".to_string(),
                    context_snippet: snippet,
                });
            }
        }
    }

    // 3. Contiguous 4-8 digit tokens with rich contextual scoring
    for cap in numeric_token_regex().captures_iter(&scrubbed) {
        let Some(m) = cap.get(1) else {
            continue;
        };
        let token = m.as_str();
        let start = m.start();
        let end = m.end();

        if let Some((score, label)) =
            score_numeric_candidate(&scrubbed, token, start, end, source, global_has_otp_intent)
        {
            let snippet = build_context_snippet(&scrubbed, start, end);
            out.push(OtpCandidate {
                code: token.to_string(),
                confidence: "medium".to_string(),
                score,
                source: source.to_string(),
                label,
                context_snippet: snippet,
            });
        }
    }
}

fn score_numeric_candidate(
    text: &str,
    token: &str,
    start: usize,
    end: usize,
    source: &str,
    global_has_otp_intent: bool,
) -> Option<(i32, String)> {
    let bytes = text.as_bytes();

    // Immediate character adjacency guards:
    // Reject hex `#123456`, decimals `49.99` / `1,250`, dates `2026-12-07` / `12/07/2026`, times `14:30`, ports `:8080`, phone `-0199`
    let prev_char = text[..start].chars().next_back();
    let next_char = text[end..].chars().next();

    if matches!(
        prev_char,
        Some('#') | Some('$') | Some('€') | Some('£') | Some('¥') | Some('+')
    ) {
        return None;
    }
    if matches!(prev_char, Some('/') | Some('.')) || matches!(next_char, Some('/') | Some('-')) {
        return None;
    }
    // r17 Phase-20 root-cause fix: `G-204118` (letter-prefixed dash code) is
    // the canonical Google OTP SMS shape ("G-204118 is your Google
    // verification code" puts the CODE first, so the alnum path above cannot
    // see it) and must be context-scored, while digit chains (`2026-12-07`,
    // ranges, `-0199` phone suffixes) stay rejected. Allow ONLY a letter
    // directly before the dash; every other dash keeps the old rejection.
    if prev_char == Some('-') {
        let before_dash = text[..start - 1].chars().next_back();
        if !before_dash.map_or(false, |c| c.is_ascii_alphabetic()) {
            return None;
        }
    }
    if prev_char == Some(':') {
        // Allow `Code: 482910` (has space, so prev_char is `' '`), reject `12:30` or `localhost:4173`
        return None;
    }
    if next_char == Some(':') {
        return None;
    }
    if next_char == Some('.') {
        // Check if decimal number like `1200.50`, vs sentence-ending period `Your code is 482910.`
        if text[end + 1..]
            .chars()
            .next()
            .map(|c| c.is_ascii_digit())
            .unwrap_or(false)
        {
            return None;
        }
    }
    if next_char == Some('%') {
        return None;
    }
    // Reject `600px`
    if text[end..].get(..2).is_some_and(|unit| unit.eq_ignore_ascii_case("px")) {
        return None;
    }

    let before_win = slice_char_window_before(text, start, 85).to_ascii_lowercase();
    let after_win = slice_char_window_after(text, end, 65).to_ascii_lowercase();
    let local_win = format!("{} {}", before_win, after_win);

    // 4-digit year guard (`1990..=2039`)
    if token.len() == 4 {
        if let Ok(yr) = token.parse::<u32>() {
            if (1990..=2039).contains(&yr) {
                let is_year_context = local_win.contains('©')
                    || local_win.contains("copyright")
                    || local_win.contains("rights reserved")
                    || local_win.contains("inc.")
                    || local_win.contains("llc")
                    || local_win.contains("gmbh")
                    || contains_month_or_tz(&local_win);
                if is_year_context {
                    return None;
                }
            }
        }
    }

    // Hard negative contexts: Order/Invoice/Ticket/Tracking, Prices, Phones, Street/Postal Addresses
    const NEGATIVE_NEAR_PREFIXES: &[&str] = &[
        "order #",
        "order id",
        "order number",
        "order:",
        "invoice #",
        "invoice id",
        "invoice:",
        "invoice ",
        "receipt #",
        "ticket #",
        "ticket id",
        "case #",
        "tracking",
        "shipment",
        "reference #",
        "transaction",
        "usd ",
        "eur ",
        "gbp ",
        "total:",
        "amount:",
        "price:",
        "subtotal",
        "suite ",
        "apt ",
        "floor ",
        "po box",
        "tel:",
        "phone",
        "call us",
    ];
    let immediate_before = slice_char_window_before(text, start, 36).to_ascii_lowercase();
    if NEGATIVE_NEAR_PREFIXES
        .iter()
        .any(|neg| immediate_before.contains(neg))
    {
        return None;
    }

    // US/International postal / street address pattern: e.g. `CA 94107` or `1600 Amphitheatre Pkwy`
    if token.len() == 5 && is_state_zip_pattern(&before_win) {
        return None;
    }
    if is_street_suffix_after(&after_win) {
        return None;
    }
    // Phone segment pattern `(555) 234 5678`
    if is_phone_neighbor(bytes, start, end) {
        return None;
    }

    let mut score: i32 = match token.len() {
        6 => 18,
        5 | 7 | 8 => 12,
        4 => 6,
        _ => 0,
    };
    let mut label = "Verification Code".to_string();

    // Strong positive proximity cues
    const HIGH_CUES: &[(&str, i32, &str)] = &[
        ("verification code", 58, "Verification Code"),
        ("security code", 58, "Security Code"),
        ("confirmation code", 56, "Confirmation Code"),
        ("one-time password", 58, "One-Time Password"),
        ("one-time code", 58, "One-Time Code"),
        ("login code", 55, "Login Code"),
        ("sign-in code", 55, "Sign-In Code"),
        ("signin code", 55, "Sign-In Code"),
        ("auth code", 54, "Auth Code"),
        ("authentication code", 56, "Auth Code"),
        ("2fa code", 56, "2FA Code"),
        ("two-factor", 48, "2FA Code"),
        ("passcode", 52, "Passcode"),
        ("your otp", 56, "OTP Code"),
        ("otp is", 56, "OTP Code"),
        ("otp:", 56, "OTP Code"),
        ("is your code", 54, "Verification Code"),
        ("your code is", 54, "Verification Code"),
        ("enter code", 50, "Verification Code"),
        ("use code", 44, "Verification Code"),
        ("pin is", 48, "PIN Code"),
        ("verification pin", 52, "PIN Code"),
        ("código", 52, "Verification Code"),
        ("codice", 52, "Verification Code"),
        ("vérification", 50, "Verification Code"),
        ("bestätigungscode", 54, "Verification Code"),
        // Multilingual verification cues (r15, public-SMS aggregator):
        // additive — the numeric-token scoring guards still apply.
        ("verifieringskod", 50, "Verification Code"), // sv
        ("bekräftelsekod", 52, "Verification Code"),  // sv
        ("bekreftelseskode", 52, "Verification Code"), // no
        ("kod weryfikacyjny", 52, "Verification Code"), // pl
        ("weryfikacyjny", 48, "Verification Code"),   // pl
        ("codice di verifica", 54, "Verification Code"), // it
        ("codice è", 46, "Verification Code"),        // it: "Il tuo codice è 222506"
        ("codice di conferma", 52, "Confirmation Code"), // it
        ("código de verificação", 54, "Verification Code"), // pt
        ("sicherheitscode", 54, "Security Code"),     // de
        ("prüfcode", 52, "Verification Code"),        // de
        ("mã xác nhận", 50, "Verification Code"),     // vi
        ("onay kodu", 50, "Verification Code"),       // tr
        ("doğrulama kodu", 50, "Verification Code"),  // tr
        ("код подтверждения", 52, "Verification Code"), // ru
        ("verificat", 46, "Verification Code"),       // ro/it family stem
    ];

    let mut matched_strong_cue = false;
    for (phrase, pts, lbl) in HIGH_CUES {
        if local_win.contains(phrase) {
            score += *pts;
            label = (*lbl).to_string();
            matched_strong_cue = true;
            break;
        }
    }

    if !matched_strong_cue {
        const MEDIUM_CUES: &[(&str, i32)] = &[
            ("verify", 28),
            ("confirm", 22),
            ("code", 26),
            ("otp", 34),
            ("sign in", 20),
            ("log in", 20),
            ("account security", 22),
            ("expires in", 24),
            ("valid for", 24),
            ("verifiering", 26), // sv: verifieringskod (stem already in HIGH)
            ("bekräft", 24),     // sv
            ("bekreft", 24),     // no
            ("weryfik", 24),     // pl
            ("verifica", 24),    // it/pt/ro stem
            ("doğrulama", 24),   // tr
            ("onay", 22),        // tr
            ("xác nhận", 22),    // vi
        ];
        for (phrase, pts) in MEDIUM_CUES {
            if local_win.contains(phrase) {
                score += *pts;
            }
        }
    }

    // Standalone line bonus (transactional HTML templates almost always render the OTP on its own block/line)
    let standalone_line = is_on_standalone_line(text, start, end);
    if standalone_line && global_has_otp_intent {
        score += 26;
    }

    if source == "subject" && (matched_strong_cue || global_has_otp_intent) {
        score += 18;
    }

    // Mild negative dampeners if broader window mentions billing/shipping
    if local_win.contains("shipping")
        || local_win.contains("billing")
        || local_win.contains("unsubscribe")
    {
        score -= 18;
    }

    if score >= 28 {
        Some((score, label))
    } else {
        None
    }
}

fn extract_and_rank_links(
    plain_text: &str,
    html_anchors: &[(String, String)],
) -> (Vec<ExtractedLink>, Vec<ExtractedLink>) {
    let mut seen = HashSet::new();
    let mut all_links = Vec::new();
    let mut verification_links = Vec::new();

    // 1. Anchors from parsed HTML DOM (preserve human anchor text!)
    for (href, anchor_label) in html_anchors {
        push_classified_link(
            href,
            anchor_label,
            &mut seen,
            &mut verification_links,
            &mut all_links,
        );
    }

    // 2. Plain-text URLs
    for m in url_strip_regex().find_iter(plain_text) {
        let raw_url = m
            .as_str()
            .trim_end_matches(['.', ',', ';', ')', ']', '>', '"', '\'', '!']);
        let before = slice_char_window_before(plain_text, m.start(), 60);
        push_classified_link(
            raw_url,
            before.trim(),
            &mut seen,
            &mut verification_links,
            &mut all_links,
        );
    }

    (verification_links, all_links)
}

fn push_classified_link(
    raw_url: &str,
    context_or_anchor: &str,
    seen: &mut HashSet<String>,
    verification_links: &mut Vec<ExtractedLink>,
    all_links: &mut Vec<ExtractedLink>,
) {
    let Some((url, is_http)) = validate_safe_external_url(raw_url) else {
        return;
    };
    let canonical = url.to_string();
    if !seen.insert(canonical.clone()) {
        return;
    }

    let domain = url.host_str().unwrap_or("unknown").to_ascii_lowercase();
    let path_and_query = format!(
        "{}?{}",
        url.path().to_ascii_lowercase(),
        url.query().unwrap_or("").to_ascii_lowercase()
    );
    let anchor_lower = context_or_anchor.to_ascii_lowercase();

    let is_noise = anchor_lower.contains("unsubscribe")
        || anchor_lower.contains("opt out")
        || anchor_lower.contains("opt-out")
        || anchor_lower.contains("email preferences")
        || anchor_lower.contains("privacy policy")
        || anchor_lower.contains("terms of service")
        || anchor_lower.contains("view in browser")
        || path_and_query.contains("unsubscribe")
        || path_and_query.contains("optout")
        || matches!(
            domain.as_str(),
            "twitter.com"
                | "x.com"
                | "facebook.com"
                | "instagram.com"
                | "linkedin.com"
                | "youtube.com"
                | "tiktok.com"
        );

    let has_verify_signal = !is_noise
        && (anchor_lower.contains("verify")
            || anchor_lower.contains("confirm")
            || anchor_lower.contains("activate")
            || anchor_lower.contains("magic link")
            || anchor_lower.contains("sign in")
            || anchor_lower.contains("log in")
            || anchor_lower.contains("complete signup")
            || anchor_lower.contains("accept invite")
            || anchor_lower.contains("reset password")
            || path_and_query.contains("verify")
            || path_and_query.contains("confirm")
            || path_and_query.contains("activate")
            || path_and_query.contains("magic")
            || path_and_query.contains("token=")
            || path_and_query.contains("auth")
            || path_and_query.contains("callback"));

    let mut warnings = Vec::new();
    if is_http {
        warnings.push("Unencrypted HTTP connection".to_string());
    }
    if !url.username().is_empty() || url.password().is_some() {
        warnings.push("Deceptive URL userinfo (@) — verify destination host".to_string());
    }
    if crate::tempmail::security::is_private_or_loopback_host(&domain) {
        warnings
            .push("Localhost / private network target — do not open unless expected".to_string());
    }
    if domain.starts_with("xn--") || domain.contains(".xn--") {
        warnings.push("IDN / Punycode domain — verify spelling carefully".to_string());
    }
    if domain.parse::<std::net::IpAddr>().is_ok() {
        warnings.push("Direct IP address URL".to_string());
    }

    let clean_anchor =
        if context_or_anchor.trim().is_empty() || context_or_anchor.chars().count() > 90 {
            if has_verify_signal {
                format!("Verify on {}", domain)
            } else {
                domain.clone()
            }
        } else {
            context_or_anchor.trim().to_string()
        };

    let item = ExtractedLink {
        url: canonical,
        destination_domain: domain,
        anchor_text: clean_anchor,
        is_verification: has_verify_signal,
        scheme: url.scheme().to_string(),
        is_unencrypted_http: is_http,
        warning: if warnings.is_empty() {
            None
        } else {
            Some(warnings.join(" • "))
        },
    };

    if has_verify_signal && verification_links.len() < 6 {
        verification_links.push(item.clone());
    }
    if all_links.len() < 25 {
        all_links.push(item);
    }
}

fn replace_urls_with_spaces(text: &str) -> String {
    let mut bytes = text.as_bytes().to_vec();
    for m in url_strip_regex().find_iter(text) {
        for b in &mut bytes[m.start()..m.end()] {
            *b = b' ';
        }
    }
    String::from_utf8(bytes).unwrap_or_else(|_| text.to_string())
}

fn has_verification_vocabulary(lower: &str) -> bool {
    const WORDS: &[&str] = &[
        "verify",
        "verification",
        "security code",
        "confirmation",
        "one-time",
        "otp",
        "passcode",
        "2fa",
        "two-factor",
        "sign-in",
        "sign in",
        "login code",
        "auth code",
        "código",
        "codice",
        "bestätigung",
        // Multilingual verification vocabulary (public-SMS aggregator, r15):
        // SMS on shared public numbers frequently arrives in non-English
        // languages. Additive keywords — scoring still guards false positives.
        "kod",         // sv/no/pl: verifieringskod, bekreftelseskode, kod weryfikacyjny
        "verifica",    // it/pt/ro: codice di verifica, verificação, verificare
        "verifiera",   // sv: verifiera
        "bekräft",     // sv: bekräftelsekod
        "bekreft",     // no: bekreftelseskode
        "codigo",      // es/pt without accent
        "pin kodu",    // pl
        "sicherheits", // de: Sicherheitscode (also caught by 'code')
        "prüf",        // de: Prüfcodes / Prüfziffer
        "кода",        // ru/bg: кода / кодът
        "weryfik",     // pl: weryfikacyjny
        "mã xác",      // vi: mã xác nhận
        "onay kodu",   // tr
        "doğrulama",   // tr
        "acknowledg",  // generic confirm-family
    ];
    WORDS.iter().any(|w| lower.contains(w))
}

fn contains_month_or_tz(lower: &str) -> bool {
    const TOKENS: &[&str] = &[
        "jan ",
        "feb ",
        "mar ",
        "apr ",
        "may ",
        "jun ",
        "jul ",
        "aug ",
        "sep ",
        "oct ",
        "nov ",
        "dec ",
        "january",
        "february",
        "march",
        "april",
        "june",
        "july",
        "august",
        "september",
        "october",
        "november",
        "december",
        " utc",
        " gmt",
        " pst",
        " est",
        " cet",
    ];
    TOKENS.iter().any(|t| lower.contains(t))
}

fn is_state_zip_pattern(before_lower: &str) -> bool {
    // e.g. ", ca " or " ny " right before 5-digit ZIP
    let trimmed = before_lower.trim_end();
    const US_STATES: &[&str] = &[
        " ca", " ny", " tx", " fl", " wa", " il", " ma", " pa", " de", " co", " va", " ga", " nc",
        " nj", " az", " or",
    ];
    US_STATES.iter().any(|st| trimmed.ends_with(st))
}

fn is_street_suffix_after(after_lower: &str) -> bool {
    let trimmed = after_lower.trim_start();
    let words: Vec<&str> = trimmed.split_whitespace().take(3).collect();
    const STREET_WORDS: &[&str] = &[
        "st", "st.", "street", "ave", "ave.", "avenue", "blvd", "road", "rd", "rd.", "pkwy",
        "parkway", "lane", "ln", "drive", "dr", "way",
    ];
    words
        .iter()
        .any(|w| STREET_WORDS.contains(&w.trim_matches(',')))
}

fn is_phone_neighbor(bytes: &[u8], start: usize, end: usize) -> bool {
    // Look for `)` or `-` phone grouping like `(555) 1234`
    let before = &bytes[start.saturating_sub(4)..start];
    if before.contains(&b')') {
        return true;
    }
    let after = &bytes[end..(end + 4).min(bytes.len())];
    if after.starts_with(b" - ") {
        return true;
    }
    false
}

fn is_on_standalone_line(text: &str, start: usize, end: usize) -> bool {
    let line_start = text[..start].rfind('\n').map(|i| i + 1).unwrap_or(0);
    let line_end = text[end..]
        .find('\n')
        .map(|i| end + i)
        .unwrap_or(text.len());
    text[line_start..line_end].trim().len() == (end - start)
}

fn slice_char_window_before(s: &str, byte_pos: usize, max_chars: usize) -> &str {
    let prefix = &s[..byte_pos];
    let mut count = 0usize;
    let mut idx = byte_pos;
    for (i, _) in prefix.char_indices().rev() {
        idx = i;
        count += 1;
        if count >= max_chars {
            break;
        }
    }
    &s[idx..byte_pos]
}

fn slice_char_window_after(s: &str, byte_pos: usize, max_chars: usize) -> &str {
    let suffix = &s[byte_pos..];
    for (count, (i, _)) in suffix.char_indices().enumerate() {
        if count >= max_chars {
            return &suffix[..i];
        }
    }
    suffix
}

fn build_context_snippet(s: &str, start: usize, end: usize) -> String {
    let before = slice_char_window_before(s, start, 36);
    let after = slice_char_window_after(s, end, 36);
    let raw = format!("{}{}{}", before, &s[start..end], after);
    raw.split_whitespace().collect::<Vec<_>>().join(" ")
}

#[cfg(test)]
mod otp_pr_dataset_tests {
    use super::*;

    /// r17 Phase-20 completion: labeled precision/recall campaign for the
    /// SHARED contextual OTP engine (spec: genuine 4-8 digit verification
    /// codes; must distinguish dates, prices, order/invoice/tracking IDs).
    /// Labels below follow the engine spec, not arbitrary wishes.
    struct Case {
        body: &'static str,
        is_otp: bool,
        expected_code: Option<&'static str>,
    }

    fn dataset() -> Vec<Case> {
        vec![
            // ---- POSITIVE: canonical real-world verification SMS patterns ----
            Case {
                body: "Your verification code is 482913",
                is_otp: true,
                expected_code: Some("482913"),
            },
            Case {
                body: "G-204118 is your Google verification code",
                is_otp: true,
                expected_code: Some("204118"),
            },
            Case {
                body: "Din verifieringskod är 5527. Den gäller i 10 minuter.",
                is_otp: true,
                expected_code: Some("5527"),
            },
            Case {
                body: "Your NEXUS login OTP is 815427",
                is_otp: true,
                expected_code: Some("815427"),
            },
            Case {
                body: "330129 is your login code. Never share it with anyone.",
                is_otp: true,
                expected_code: Some("330129"),
            },
            Case {
                body: "Use 559102 to verify your identity",
                is_otp: true,
                expected_code: Some("559102"),
            },
            Case {
                body: "Votre code de vérification : 7241",
                is_otp: true,
                expected_code: Some("7241"),
            },
            Case {
                body: "Your one-time password is 601384",
                is_otp: true,
                expected_code: Some("601384"),
            },
            Case {
                body: "To confirm your account enter code 118342",
                is_otp: true,
                expected_code: Some("118342"),
            },
            Case {
                body: "2FA code 904152 for your secure sign-in",
                is_otp: true,
                expected_code: Some("904152"),
            },
            // ---- NEGATIVE: spec'd distinctions (dates, prices, order IDs, chat) ----
            Case {
                body: "Lunch tomorrow at the usual place? 🍜",
                is_otp: false,
                expected_code: None,
            },
            Case {
                body: "50% OFF all shoes today only! Visit our store.",
                is_otp: false,
                expected_code: None,
            },
            Case {
                body: "Your order #A77B94 has shipped and arrives Thursday.",
                is_otp: false,
                expected_code: None,
            },
            Case {
                body: "Your invoice total is 1250 EUR, due 30 June.",
                is_otp: false,
                expected_code: None,
            },
            Case {
                body: "Meeting moved to 1430, room 12B.",
                is_otp: false,
                expected_code: None,
            },
            Case {
                body: "Happy birthday! Have a wonderful day 🎂",
                is_otp: false,
                expected_code: None,
            },
            Case {
                body: "Your subscription renews on 15 January for 9.99 EUR.",
                is_otp: false,
                expected_code: None,
            },
            Case {
                body: "Traffic alert: motorway closed between exit 23 and 27.",
                is_otp: false,
                expected_code: None,
            },
            Case {
                body: "Your parcel will be delivered between 1400 and 1600.",
                is_otp: false,
                expected_code: None,
            },
            Case {
                body: "Reminder: dentist appointment Wednesday at 930.",
                is_otp: false,
                expected_code: None,
            },
        ]
    }

    #[test]
    fn test_shared_otp_engine_precision_recall_campaign() {
        let mut tp = 0usize;
        let mut fn_ = 0usize;
        let mut fp = 0usize;
        let mut misses: Vec<String> = Vec::new();
        let mut false_alarms: Vec<String> = Vec::new();

        for case in dataset() {
            let out = analyze_message_intelligence("", case.body, &[]);
            let detected: Vec<&str> = out.otp_candidates.iter().map(|c| c.code.as_str()).collect();
            if case.is_otp {
                let want = case.expected_code.unwrap();
                // digits-only comparison (engine may normalize G-xxxxxx forms)
                let hit = out.otp_candidates.iter().any(|c| {
                    let digits: String = c.code.chars().filter(|ch| ch.is_ascii_digit()).collect();
                    digits == want || c.code == want
                });
                if hit {
                    tp += 1
                } else {
                    fn_ += 1;
                    misses.push(format!("MISSED {:?} -> {:?}", want, detected));
                }
            } else if !detected.is_empty() {
                fp += 1;
                false_alarms.push(format!("FALSE-ALARM on {:?} -> {:?}", case.body, detected));
            }
        }

        let recall = tp as f64 / (tp + fn_) as f64;
        let precision = if tp + fp == 0 {
            1.0
        } else {
            tp as f64 / (tp + fp) as f64
        };
        eprintln!(
            "PR CAMPAIGN: tp={} fn={} fp={} recall={:.3} precision={:.3}\nmisses:\n{}\nfalse-alarms:\n{}",
            tp,
            fn_,
            fp,
            recall,
            precision,
            misses.join("\n"),
            false_alarms.join("\n")
        );
        assert!(
            recall >= 0.9,
            "recall {recall:.3} below 0.9 — misses: {misses:?}"
        );
        assert!(
            precision >= 0.9,
            "precision {precision:.3} below 0.9 — false alarms: {false_alarms:?}"
        );
    }
}
