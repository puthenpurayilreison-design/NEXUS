//! Things with a shape of their own in a text: addresses, numbers of telephones, dates, amounts, accounts. Only for the
//! files you choose yourself: on web pages NEXUS does not look for people.

use regex::Regex;
use serde::Serialize;
use std::collections::HashSet;
use std::sync::LazyLock;

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Bit {
    /// `email`, `phone`, `date`, `amount`, `account`, `vat`, `address`.
    pub what: &'static str,
    pub value: String,
    pub at: String,
}

fn re(s: &str) -> Regex {
    Regex::new(s).expect("a pattern that was tested")
}
static EMAIL: LazyLock<Regex> = LazyLock::new(|| re(r"(?i)\b[a-z0-9][a-z0-9._%+-]{0,63}@(?:[a-z0-9-]+\.)+[a-z]{2,24}\b"));
static URL: LazyLock<Regex> = LazyLock::new(|| re(r#"(?i)\bhttps?://[^\s<>"'\)\]\}»”]+"#));
static PHONE: LazyLock<Regex> = LazyLock::new(|| re(r"(?:\+|00)?\(?\d[\d \u{a0}./()-]{6,18}\d"));
static AMOUNT: LazyLock<Regex> = LazyLock::new(|| re(r"(?i)(?:(?:€|\$|£|₹|\bEUR|\bUSD|\bGBP|\bCHF|\bINR)\s?-?\d{1,3}(?:[.,' \u{a0}]?\d{3})*(?:[.,]\d{1,2})?\b|\b\d{1,3}(?:[.,' \u{a0}]?\d{3})*(?:[.,]\d{1,2})?\s?(?:€|£|₹|euro\b|EUR\b|USD\b|GBP\b|CHF\b|INR\b|dollars?\b|dollari\b))"));
static DATE: LazyLock<Regex> = LazyLock::new(|| re(r"(?i)\b(?:\d{4}-\d{2}-\d{2}|\d{1,2}[/.]\d{1,2}[/.](?:19|20)\d{2}|\d{1,2}(?:st|nd|rd|th|°)?\s+(?:gennaio|febbraio|marzo|aprile|maggio|giugno|luglio|agosto|settembre|ottobre|novembre|dicembre|january|february|march|april|may|june|july|august|september|october|november|december)\s+(?:19|20)\d{2}|(?:january|february|march|april|may|june|july|august|september|october|november|december)\s+\d{1,2},?\s+(?:19|20)\d{2})\b"));
static IBAN: LazyLock<Regex> = LazyLock::new(|| re(r"\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,3})?\b"));
static VAT: LazyLock<Regex> = LazyLock::new(|| re(r"\b(?:IT ?)?\d{11}\b"));

/// The check of an IBAN: moved, turned into numbers, and one over ninety-seven.
fn iban(s: &str) -> bool {
    let s: String = s.chars().filter(|c| !c.is_whitespace()).collect();
    if !(15..=34).contains(&s.len()) || !s.is_ascii() {
        return false;
    }
    let (a, b) = s.split_at(4);
    let mut m = 0u32;
    for c in b.chars().chain(a.chars()) {
        let v = match c {
            '0'..='9' => c as u32 - 48,
            'A'..='Z' => c as u32 - 55,
            _ => return false,
        };
        m = if v > 9 { m * 100 + v } else { m * 10 + v } % 97;
    }
    m == 1
}
/// The check of an Italian VAT number.
fn vat(s: &str) -> bool {
    let d: Vec<u32> = s.chars().filter_map(|c| c.to_digit(10)).collect();
    if d.len() != 11 || d.iter().all(|x| *x == d[0]) {
        return false;
    }
    let sum: u32 = d[..10].iter().enumerate().map(|(i, x)| if i % 2 == 0 { *x } else if x * 2 > 9 { x * 2 - 9 } else { x * 2 }).sum();
    (10 - sum % 10) % 10 == d[10]
}
fn phone(s: &str, before: Option<char>, after: Option<char>) -> bool {
    let digits = s.chars().filter(char::is_ascii_digit).count();
    let around = |c: Option<char>| c.is_some_and(|c| c.is_alphanumeric() || matches!(c, '-' | '/' | '_' | '.' | ','));
    let parts = s.split([' ', '\u{a0}', '.', '/', '-', '(', ')']).filter(|p| !p.is_empty()).count();
    // Four small numbers with dots are the address of a computer, or a version.
    if s.split('.').count() == 4 && s.split('.').all(|p| p.parse::<u8>().is_ok()) {
        return false;
    }
    // Twelve digits in a row can be anything: a telephone begins with + or 0 or 3, or is written in groups.
    (8..=15).contains(&digits) && !around(before) && !after.is_some_and(char::is_alphanumeric) && (s.starts_with(['+', '0', '3', '(']) || (parts > 2 && parts < 7)) && !DATE.is_match(s) && !s.contains("..")
}

pub fn links(t: &str) -> Vec<String> {
    URL.find_iter(t).map(|m| m.as_str().trim_end_matches(['.', ',', ';', ':', '!', '?', '*', '_']).to_string()).collect()
}

pub fn bits(t: &str, at: &str, seen: &mut HashSet<(&'static str, String)>, out: &mut Vec<Bit>) {
    const MOST: usize = 5000;
    let mut put = |what: &'static str, v: &str| {
        let v = v.split_whitespace().collect::<Vec<_>>().join(" ");
        if out.len() < MOST && seen.insert((what, v.to_lowercase())) {
            out.push(Bit {
                what,
                value: v,
                at: at.into(),
            });
        }
    };
    // What was already understood as something is not understood a second time as something else.
    let mut taken: Vec<std::ops::Range<usize>> = vec![];
    let free = |r: &std::ops::Range<usize>, taken: &[std::ops::Range<usize>]| !taken.iter().any(|t| t.start < r.end && r.start < t.end);
    for m in URL.find_iter(t) {
        taken.push(m.range());
    }
    for (what, r) in [("email", &EMAIL), ("account", &IBAN), ("date", &DATE), ("amount", &AMOUNT), ("vat", &VAT), ("phone", &PHONE)] {
        for m in r.find_iter(t) {
            let s = m.as_str();
            let good = match what {
                "account" => iban(s),
                "vat" => vat(s),
                "phone" => phone(s, t[..m.start()].chars().next_back(), t[m.end()..].chars().next()),
                _ => true,
            };
            if good && free(&m.range(), &taken) {
                put(what, s);
                taken.push(m.range());
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn what_has_a_shape_is_found_and_what_only_looks_like_it_is_not() {
        let t = "Fattura 2024/118 del 01/06/2024. Totale € 1.240,50 (IVA 22%). Scrivi a ada.rossi@example.org o chiama il +39 0544 123456 oppure 333 1234567. \
                 IBAN IT60 X054 2811 1010 0000 0123 456. P.IVA 12345678903. Codice 1234567890123456. Versione 1.0.0.73, porta 192.168.1.10. Data: 3 giugno 2024, June 5, 2024. https://example.org/a?b=1.";
        let (mut seen, mut out) = (HashSet::new(), vec![]);
        bits(t, "1", &mut seen, &mut out);
        let of = |w: &str| out.iter().filter(|b| b.what == w).map(|b| b.value.as_str()).collect::<Vec<_>>();
        assert_eq!(of("email"), ["ada.rossi@example.org"]);
        assert_eq!(of("date"), ["01/06/2024", "3 giugno 2024", "June 5, 2024"]);
        assert_eq!(of("amount"), ["€ 1.240,50"]);
        assert_eq!(of("account"), ["IT60 X054 2811 1010 0000 0123 456"]);
        assert_eq!(of("vat"), ["12345678903"]);
        assert_eq!(of("phone"), ["+39 0544 123456", "333 1234567"]);
        assert_eq!(links(t), ["https://example.org/a?b=1"]);
        assert!(!iban("IT61 X054 2811 1010 0000 0123 456") && !vat("12345678901"));
    }
}
