//! Exact science tools for NEXUS AI.
//!
//! Every tool reads one kind of question (in Italian or English), computes the answer
//! with exact rules and the reference data in `data/science/*.json` (each file names its
//! source), and returns the working: data → formula → calculation → result → check.
//! The model only explains; the numbers come from here. A tool that cannot answer
//! returns nothing, so ordinary prose never triggers it.
//!
//! Fields: maths, physics, chemistry, electrical, mechanics, logistics, computing,
//! defensive security, earth science, biology, astronomy. Security tools are only
//! defensive (decode, identify, score, check your own password).

/// A regular expression compiled once.
macro_rules! re {
    ($p:expr_2021) => {{
        static R: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
        R.get_or_init(|| regex::Regex::new($p).expect("valid pattern"))
    }};
}

mod bio;
mod chem;
mod daily;
mod data;
mod field;
mod it;
pub(crate) mod math;
mod phys;
pub(crate) mod review;

pub(crate) use field::{expert_style, field_of};
pub(crate) use it::quoted;

use crate::omnibrain_tools::OmniToolOutput;
use serde_json::{Value, json};
use std::time::Instant;

/// One question, read once.
pub(crate) struct Ask<'a> {
    pub raw: &'a str,
    /// The question with its numbers written for a machine: "1.200 kg" and "2,5 m" of an Italian one are "1200 kg" and "2.5 m".
    pub plain: String,
    /// `plain` in small letters, each as long as it was: a place found here is the same place there.
    pub low: String,
    pub it: bool,
    numbers: Vec<Num>,
}

/// A number of the question, and where it is written.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Num {
    pub at: usize,
    pub end: usize,
    pub v: f64,
}

/// Units with the size of each in the base one. A name with a capital is looked for as it is written: "5 MW" is not "5 mW", and "da 5 a 10" is
/// no current of 5 A.
pub(crate) type Units<'u> = &'u [(&'u str, f64)];

impl<'a> Ask<'a> {
    pub fn new(raw: &'a str) -> Self {
        let it = is_italian(&lower_same_length(raw));
        // "1.5 and 2,5": which of the two is a decimal sign is not for a tool to guess. No numbers, then.
        let (plain, clear) = match crate::calc::plain_numbers_in(raw, it) {
            Some(plain) => (plain, true),
            None => (raw.to_string(), false),
        };
        let low = lower_same_length(&plain);
        let numbers = if clear { numbers_in(&low) } else { Vec::new() };
        Ask { raw, plain, low, it, numbers }
    }

    pub fn has(&self, words: &[&str]) -> bool {
        words.iter().any(|w| self.low.contains(w))
    }

    /// Whole words, or phrases: "ice" is not in "dice", nor "porta" in "trasporta".
    pub fn word(&self, words: &[&str]) -> bool {
        words.iter().any(|w| places(&self.low, w).next().is_some())
    }

    /// Text in the language of the question.
    pub fn t<'s>(&self, it: &'s str, en: &'s str) -> &'s str {
        if self.it { it } else { en }
    }

    /// The size of the unit written from `at` on, and where it ends. The longest name wins.
    fn unit_at(&self, at: usize, units: Units) -> Option<(f64, usize)> {
        let gap = self.low[at..].len() - self.low[at..].trim_start().len();
        // A unit on the next line, or after a wide gap, belongs to something else.
        if gap > 3 || self.low[at..at + gap].contains('\n') {
            return None;
        }
        let start = at + gap;
        units
            .iter()
            .filter(|(u, _)| if u.chars().any(char::is_uppercase) { self.plain[start..].starts_with(u) } else { self.low[start..].starts_with(u) })
            // "3 m/s^2" is no speed of 3 m/s, and no length of 3 m.
            .filter(|(u, _)| self.low[start + u.len()..].chars().next().is_none_or(|c| !c.is_alphanumeric() && !"/^·*⁻".contains(c)))
            .max_by_key(|(u, _)| (u.len(), u.chars().any(char::is_uppercase)))
            .map(|(u, size)| (*size, start + u.len()))
    }

    /// Every number followed by one of `units`, in order, in the base unit.
    pub fn quantities(&self, units: Units) -> Vec<Num> {
        self.numbers.iter().filter_map(|n| self.unit_at(n.end, units).map(|(size, end)| Num { at: n.at, end, v: n.v * size })).collect()
    }

    pub fn qtys(&self, units: Units) -> Vec<f64> {
        self.quantities(units).iter().map(|q| q.v).collect()
    }

    /// The number followed by one of `units`. Two different ones ("da 10 m/s a 20 m/s") are none: which of them a formula wants is not for a
    /// tool to guess, and a wrong result would be shown as checked.
    pub fn qty(&self, units: Units) -> Option<f64> {
        only(&self.qtys(units))
    }

    /// "da 20 a 100 gradi", "from 0 to 100 km/h", "tra 2 e 5 m": the two ends. The first may leave out the unit.
    pub fn range(&self, units: Units) -> Option<(f64, f64)> {
        self.numbers.windows(2).find_map(|pair| {
            let (size, _) = self.unit_at(pair[1].end, units)?;
            let (first, end) = self.unit_at(pair[0].end, units).map_or((size, pair[0].end), |(s, e)| (s, e));
            let from = re!(r"(?:^|\W)(?:da|dai|dal|from|tra|fra|between)\s+(?:i\s+|the\s+)?$").is_match(&self.low[..pair[0].at]);
            let to = re!(r"^\s*(?:a|ai|e|ed|to|and|fino a|up to|→|->|–|-)\s*$").is_match(self.low.get(end..pair[1].at)?);
            (from && to).then_some((pair[0].v * first, pair[1].v * size))
        })
    }

    /// Numbers written one after the other with one unit for all: "10, 20 e 30 ohm", or each with its own.
    pub fn list(&self, units: Units) -> Vec<f64> {
        let (mut out, mut waiting): (Vec<f64>, Vec<f64>) = (Vec::new(), Vec::new());
        for (i, n) in self.numbers.iter().enumerate() {
            if let Some((size, _)) = self.unit_at(n.end, units) {
                out.extend(waiting.drain(..).map(|v| v * size));
                out.push(n.v * size);
                continue;
            }
            let next = self.numbers.get(i + 1).map_or("", |m| &self.low[n.end..m.at]);
            if re!(r"^\s*(?:,|;|/|\+|&|,?\s*(?:e|ed|and))\s*$").is_match(next) {
                waiting.push(n.v);
            } else {
                waiting.clear();
            }
        }
        out
    }

    /// The first number written soon after one of `words`, with no other between them.
    fn next_to<T>(&self, words: &[&str], is: impl Fn(&Num) -> Option<T>) -> Option<T> {
        let near = |end: usize| {
            let n = self.numbers.iter().find(|n| n.at >= end)?;
            let between = &self.low[end..n.at];
            (between.len() <= 24 && !between.contains([';', '?', '!', '\n'])).then_some(())?;
            is(n)
        };
        words.iter().find_map(|w| places(&self.low, w).find_map(|at| near(at + w.len())))
    }

    /// "con diametro di 50 mm": the quantity said right after one of `words`.
    pub fn after(&self, words: &[&str], units: Units) -> Option<f64> {
        self.next_to(words, |n| self.unit_at(n.end, units).map(|(size, _)| n.v * size))
    }

    /// "con attrito 0,6": the same, for a number with no unit.
    pub fn after_bare(&self, words: &[&str]) -> Option<f64> {
        self.next_to(words, |n| self.unit_at(n.end, EVERY_UNIT).is_none().then_some(n.v))
    }

    /// A value written as `name = 12.5` or `name: 12.5`, with one of `units` or none; in another unit it is not read at all.
    pub fn label(&self, names: &[&str], units: Units) -> Option<f64> {
        self.labelled(names, units).map(|(v, _)| v)
    }

    /// The same, and whether its unit was written.
    pub fn labelled(&self, names: &[&str], units: Units) -> Option<(f64, bool)> {
        names.iter().find_map(|name| {
            places(&self.low, name).find_map(|at| {
                let after = &self.low[at + name.len()..];
                let sign = re!(r"^\s*[=:]\s*").find(after)?;
                let start = at + name.len() + sign.end();
                let n = self.numbers.iter().find(|n| n.at == start)?;
                if let Some((size, _)) = self.unit_at(n.end, units) {
                    return Some((n.v * size, true));
                }
                self.unit_at(n.end, EVERY_UNIT).is_none().then_some((n.v, false))
            })
        })
    }

    /// The first number written from a place on.
    pub fn next_number(&self, from: usize) -> Option<f64> {
        self.numbers.iter().find(|n| n.at >= from).map(|n| n.v)
    }

    /// The numbers on their own: with no unit, no percent sign.
    pub fn bare(&self) -> Vec<f64> {
        let alone = |n: &&Num| self.unit_at(n.end, EVERY_UNIT).is_none() && !self.low[n.end..].trim_start().starts_with('%');
        self.numbers.iter().filter(alone).map(|n| n.v).collect()
    }
}

/// One value, when all of them say the same.
pub(crate) fn only(all: &[f64]) -> Option<f64> {
    let first = *all.first()?;
    all.iter().all(|v| (v - first).abs() <= first.abs() * 1e-9).then_some(first)
}

/// Names of units, to know that a number has one even when it is not the one looked for.
const EVERY_UNIT: Units = &[
    ("km/h", 1.0), ("kmh", 1.0), ("km/l", 1.0), ("km", 1.0), ("m/s", 1.0), ("m/s^2", 1.0), ("m/s²", 1.0), ("m/s2", 1.0), ("m", 1.0), ("m²", 1.0), ("m2", 1.0), ("m³", 1.0), ("m3", 1.0),
    ("metri", 1.0), ("metro", 1.0), ("meters", 1.0), ("metres", 1.0), ("cm", 1.0), ("cm²", 1.0), ("cm2", 1.0), ("cm³", 1.0), ("cm3", 1.0), ("mm", 1.0), ("mm²", 1.0), ("mm2", 1.0),
    ("µm", 1.0), ("nm", 1.0), ("mph", 1.0), ("knots", 1.0), ("nodi", 1.0), ("kg", 1.0), ("g", 1.0), ("mg", 1.0), ("t", 1.0), ("tonnellate", 1.0), ("tonnes", 1.0), ("tons", 1.0),
    ("s", 1.0), ("sec", 1.0), ("secondi", 1.0), ("secondo", 1.0), ("seconds", 1.0), ("second", 1.0), ("ms", 1.0), ("min", 1.0), ("minuti", 1.0), ("minuto", 1.0), ("minutes", 1.0),
    ("h", 1.0), ("ore", 1.0), ("ora", 1.0), ("hours", 1.0), ("hour", 1.0), ("giorni", 1.0), ("giorno", 1.0), ("days", 1.0), ("anni", 1.0), ("anno", 1.0), ("years", 1.0),
    ("mesi", 1.0), ("months", 1.0), ("settimane", 1.0), ("weeks", 1.0), ("volte", 1.0), ("times", 1.0), ("persone", 1.0), ("people", 1.0), ("euro", 1.0), ("€", 1.0), ("$", 1.0),
    ("v", 1.0), ("volt", 1.0), ("kv", 1.0), ("mv", 1.0), ("A", 1.0), ("mA", 1.0), ("ampere", 1.0), ("w", 1.0), ("watt", 1.0), ("kw", 1.0), ("mw", 1.0), ("kwh", 1.0), ("wh", 1.0),
    ("cv", 1.0), ("hp", 1.0), ("ohm", 1.0), ("kohm", 1.0), ("ω", 1.0), ("kω", 1.0), ("mω", 1.0), ("n", 1.0), ("kn", 1.0), ("newton", 1.0), ("nm", 1.0), ("n·m", 1.0), ("j", 1.0), ("kj", 1.0),
    ("pa", 1.0), ("kpa", 1.0), ("mpa", 1.0), ("bar", 1.0), ("atm", 1.0), ("psi", 1.0), ("hz", 1.0), ("khz", 1.0), ("mhz", 1.0), ("ghz", 1.0), ("°c", 1.0), ("°f", 1.0), ("°", 1.0),
    ("gradi", 1.0), ("degrees", 1.0), ("k", 1.0), ("kelvin", 1.0), ("l", 1.0), ("litri", 1.0), ("litro", 1.0), ("liters", 1.0), ("litres", 1.0), ("ml", 1.0), ("mol", 1.0), ("moli", 1.0),
    ("mah", 1.0), ("ah", 1.0), ("kb", 1.0), ("mb", 1.0), ("gb", 1.0), ("tb", 1.0), ("mib", 1.0), ("gib", 1.0), ("tib", 1.0), ("mbit", 1.0), ("gbit", 1.0), ("giga", 1.0), ("kbps", 1.0), ("mbps", 1.0), ("gbps", 1.0),
    ("mb/s", 1.0), ("gb/s", 1.0), ("kb/s", 1.0), ("mbit/s", 1.0), ("gbit/s", 1.0), ("-minute", 1.0), ("-hour", 1.0), ("-day", 1.0), ("minute", 1.0), ("hrs", 1.0), ("moles", 1.0), ("denti", 1.0), ("teeth", 1.0), ("giri", 1.0), ("rpm", 1.0), ("au", 1.0), ("ua", 1.0),
];

/// Where a word or a phrase stands on its own in a text.
fn places<'t>(low: &'t str, word: &'t str) -> impl Iterator<Item = usize> + 't {
    low.match_indices(word).map(|(at, _)| at).filter(move |at| {
        let open = |c: Option<char>| c.is_none_or(|c| !c.is_alphanumeric() && c != '_');
        open(low[..*at].chars().next_back()) && open(low[at + word.len()..].chars().next())
    })
}

/// The numbers of a text where they are written for a machine. "5.97 × 10^24", "6.02e23" and "10⁻³" are one number each. What is a part of something
/// else is none: "h2o", "mp3", "f-16", "10:30", "12/5/2026", "1/2", "220/380 V", "192.168.1.1", "2^10", and "1 200", that is either one or two.
pub(crate) fn numbers_in(low: &str) -> Vec<Num> {
    let re = re!(r"(?P<m>\d+(?:\.\d+)?)(?:e(?P<e>[-+]?\d{1,3})\b)?(?:\s*[×x·*]\s*10\s*(?P<p>\^\s*\(?\s*[-+−]?\d{1,3}\)?|[⁻⁺]?[⁰¹²³⁴⁵⁶⁷⁸⁹]{1,3}))?");
    let raised = re!(r"^(?:\^\s*\(?\s*[-+−]?\d{1,3}\)?|[⁻⁺]?[⁰¹²³⁴⁵⁶⁷⁸⁹]{1,3})");
    let mut out: Vec<Num> = Vec::new();
    for c in re.captures_iter(low) {
        let (Some(whole), Some(m)) = (c.get(0), c.name("m")) else { continue };
        let (mut at, mut end) = (whole.start(), whole.end());
        let mut tens = c.name("e").and_then(|e| e.as_str().parse::<i32>().ok()).unwrap_or(0) + c.name("p").and_then(|p| exponent(p.as_str())).unwrap_or(0);
        let mut digits = m.as_str();
        if let Some(r) = raised.find(&low[end..]).filter(|_| c.name("p").is_none()) {
            // "10^-3" is a number, "2^10" and "5²" are sums to work out.
            let Some(p) = exponent(r.as_str()).filter(|_| digits == "10") else { continue };
            (digits, tens) = ("1", p);
            end += r.end();
        }
        // Read all together: 5.97 times a power of ten is not always 5.97e24.
        let Some(mut v) = num(&format!("{digits}e{tens}")) else { continue };
        let before = low[..at].chars().next_back();
        let two_before = low[..at].char_indices().next_back().and_then(|(i, _)| low[..i].chars().next_back());
        let digit = |c: Option<char>| c.is_some_and(|c| c.is_ascii_digit());
        let part_of_more = match before {
            Some(c) if c.is_alphanumeric() || matches!(c, '_' | '.' | '^' | '/' | '#') => true,
            Some(':') => digit(two_before),
            Some(' ') => digit(two_before) && m.as_str().len() == 3 && m.as_str().bytes().all(|b| b.is_ascii_digit()),
            _ => false,
        };
        let mut rest = low[end..].chars();
        let goes_on = matches!(rest.next(), Some('.' | ':' | '/')) && digit(rest.next());
        if part_of_more || goes_on || !v.is_finite() {
            continue;
        }
        if let Some(sign @ ('-' | '−')) = before {
            match two_before {
                // "iso-9001"
                Some(c) if c.is_alphabetic() => continue,
                // "10-20" and "a) - 5": a range or a dash
                Some(c) if c.is_ascii_digit() || matches!(c, ')' | '°' | '%') => {}
                _ => {
                    v = -v;
                    at -= sign.len_utf8();
                }
            }
        }
        out.push(Num { at, end, v });
    }
    out
}

/// "^-3", "^(24)", "⁻¹⁹"
fn exponent(s: &str) -> Option<i32> {
    let plain: String = s
        .chars()
        .filter_map(|c| match c {
            '⁻' | '−' | '-' => Some('-'),
            c if c.is_ascii_digit() => Some(c),
            c => "⁰¹²³⁴⁵⁶⁷⁸⁹".chars().position(|d| d == c).and_then(|d| char::from_digit(d as u32, 10)),
        })
        .collect();
    plain.parse().ok()
}

/// Small letters, each as long as it was: a place found here is the same place in the original.
/// (`İ` or `ẞ` change length when made small, and a cut there would fall inside a letter.)
pub(crate) fn lower_same_length(raw: &str) -> String {
    raw.chars()
        .map(|c| {
            let mut small = c.to_lowercase();
            match (small.next(), small.next()) {
                (Some(l), None) if l.len_utf8() == c.len_utf8() => l,
                _ => c,
            }
        })
        .collect()
}

fn is_italian(low: &str) -> bool {
    let it = [
        " di ",
        " il ",
        " la ",
        " che ",
        " con ",
        "quant",
        "qual",
        "calcola",
        "risolvi",
        " una ",
        " del ",
        " della ",
        " è ",
        " per ",
        " dei ",
        " delle ",
        "trova",
        "dimmi",
        "sono",
        " un ",
        " nel ",
        " alla ",
        "bilancia",
        "semplifica",
        "derivata",
        "integrale",
        "sottorete",
        "permessi",
        "giri",
        "frenata",
        "velocità",
        "tensione",
        "resistenz",
        "densità",
    ];
    let en = [
        " the ",
        " of ",
        "what",
        "calculate",
        "solve",
        " with ",
        " is ",
        " are ",
        "how ",
        "find",
        " in a ",
        "balance",
        "simplify",
        "derivative",
        "integral",
        "subnet",
        "speed",
        "voltage",
    ];
    let pad = format!(" {low} ");
    let topic = [
        "lente",
        "consumo",
        "autonomia",
        "gravità",
        "durezza",
        "ingranaggio",
        "codice",
        "porta ",
        "moto ",
        "caduta",
        "energia",
        "calore",
        "spazio",
        "forza",
        "periodo",
        "terremoto",
        "traduci",
        "costante",
        "frazione",
        "potenza",
        "coppia",
        "cilindro",
        "diluizione",
        "sequenza",
        "quanto",
        " su ",
        " da ",
        " dell",
        " nella",
        "scala",
    ];
    let accents = low.chars().any(|c| "àèéìòù".contains(c));
    let i = it
        .iter()
        .chain(topic.iter())
        .filter(|w| pad.contains(*w))
        .count()
        + usize::from(accents);
    let e = en.iter().filter(|w| pad.contains(*w)).count();
    i > 0 && i >= e
}

/// A number written for a machine ("12", "-3.5"), or with a decimal comma where there can be no doubt.
pub(crate) fn num(s: &str) -> Option<f64> {
    s.replace(',', ".").parse::<f64>().ok().filter(|v| v.is_finite())
}

/// The numbers of a result, the way NEXUS writes them ("i = 3:1", "6.626 × 10^-34" gives 6.626 first).
pub(crate) fn numbers(low: &str) -> Vec<f64> {
    re!(r"(?:^|[^a-z0-9_.])(-?\d+(?:[.,]\d+)?(?:e[-+]?\d+)?)").captures_iter(low).filter_map(|c| num(c.get(1)?.as_str())).collect()
}

/// Formats a value with `sig` significant figures, without a trailing ".0".
pub(crate) fn fmt(v: f64, sig: usize) -> String {
    if v == 0.0 {
        return "0".into();
    }
    if !v.is_finite() {
        return "—".into();
    }
    let mag = v.abs().log10().floor() as i32;
    if !(-4..=9).contains(&mag) {
        let s = format!("{:.*e}", sig.saturating_sub(1), v);
        let (mant, exp) = s.split_once('e').unwrap_or((&s, "0"));
        let mant = if mant.contains('.') {
            mant.trim_end_matches('0').trim_end_matches('.')
        } else {
            mant
        };
        return format!("{mant} × 10^{exp}");
    }
    let decimals = (sig as i32 - 1 - mag).max(0) as usize;
    let mut s = format!("{v:.decimals$}");
    if s.contains('.') {
        while s.ends_with('0') {
            s.pop();
        }
        if s.ends_with('.') {
            s.pop();
        }
    }
    s
}

/// The working of one tool, rendered for the model and the "checked" panel.
pub(crate) struct Work {
    pub tool: &'static str,
    pub title: String,
    pub ok: bool,
    pub summary: String,
    pub steps: Vec<(String, String)>,
    pub data: Value,
}

impl Work {
    pub fn new(tool: &'static str, title: &str) -> Self {
        Work {
            tool,
            title: title.into(),
            ok: true,
            summary: String::new(),
            steps: Vec::new(),
            data: json!({}),
        }
    }

    pub fn step(mut self, label: &str, body: impl Into<String>) -> Self {
        self.steps.push((label.into(), body.into()));
        self
    }

    pub fn result(mut self, summary: impl Into<String>, data: Value) -> Self {
        self.summary = summary.into();
        self.data = data;
        self
    }

    pub fn fail(mut self, summary: impl Into<String>) -> Self {
        self.ok = false;
        self.summary = summary.into();
        self.data = json!({ "ok": false });
        self
    }

    fn finish(self, start: Instant, italian: bool) -> OmniToolOutput {
        // What people read; the numbers of the summary stay as the rest of the program writes them.
        let quantities = italian && !matches!(self.tool, "jwt_decode" | "hash_compute" | "hash_identifier" | "regex_test" | "cvss_calculator" | "http_status" | "port_lookup" | "dna_tools" | "password_strength");
        let say = |text: &str| if quantities { re!(r"(\d)\.(\d)").replace_all(text, "$1,$2").into_owned() } else { text.to_string() };
        let mut block = format!("**{}**\n\n", self.title);
        for (label, body) in &self.steps {
            block.push_str(&format!("- **{label}:** {}\n", say(body)));
        }
        block.push_str(&format!("\n**→ {}**", say(&self.summary)));
        let mut data = self.data;
        if let Some(map) = data.as_object_mut() {
            map.entry("ok").or_insert(json!(self.ok));
        }
        OmniToolOutput {
            tool: self.tool.into(),
            title: self.title,
            ok: self.ok,
            verified: self.ok,
            duration_ms: start.elapsed().as_secs_f64() * 1000.0,
            summary: self.summary,
            markdown_block: block,
            structured: data,
        }
    }
}

type Tool = fn(&Ask) -> Option<Work>;

fn tools() -> &'static [Tool] {
    &[
        math::equation,
        math::system,
        math::derivative,
        math::integral,
        math::fraction,
        chem::balance,
        chem::moles,
        chem::gas,
        chem::ph,
        chem::dilution,
        chem::element,
        phys::ohm,
        phys::resistors,
        phys::color_code,
        phys::kinematics,
        phys::free_fall,
        phys::energy,
        phys::wave,
        phys::lens,
        phys::heat,
        phys::gears,
        phys::power_torque,
        phys::stopping,
        phys::hydraulic,
        phys::fuel,
        phys::kepler,
        phys::escape,
        phys::quake,
        it::hash_id,
        it::hash_text,
        it::jwt,
        it::password,
        it::port,
        it::http,
        it::cvss,
        it::regex_test,
        bio::dna,
        daily::battery,
        daily::battery_left,
        daily::consumption,
        daily::transfer,
        daily::orbit,
        daily::dimensions,
        data::lookup,
    ]
}

/// Names of the science tools, for the answer checker.
pub(crate) const TOOL_NAMES: &[&str] = &[
    "battery_left",
    "battery_time",
    "consumption",
    "cvss_calculator",
    "derivative",
    "dilution",
    "dna_tools",
    "element_facts",
    "equation_balancer",
    "equation_solver",
    "escape_velocity",
    "exact_fraction",
    "formula_units",
    "free_fall",
    "fuel_range",
    "gear_ratio",
    "hash_compute",
    "hash_identifier",
    "heat",
    "http_status",
    "hydraulic_force",
    "ideal_gas",
    "integral",
    "jwt_decode",
    "kepler_third_law",
    "kinematics",
    "linear_system",
    "mechanical_energy",
    "moles_grams",
    "ohm_law",
    "orbit_period",
    "password_strength",
    "ph_strong",
    "port_lookup",
    "power_torque",
    "quake_energy",
    "reference_constant",
    "reference_earth",
    "reference_material",
    "reference_mohs",
    "reference_planet",
    "regex_test",
    "resistor_color",
    "resistor_network",
    "stopping_distance",
    "thin_lens",
    "transfer_time",
    "wave",
];

/// True when the answer states the result of a science tool: its first numbers, or
/// its text when the result has no number (a hash, a protein, a service name).
pub(crate) fn answer_states(answer: &str, tool: &OmniToolOutput) -> bool {
    if tool.tool == "formula_units" {
        return daily::says_units(answer, &tool.structured);
    }
    // "4 ore e 30 minuti" says 4.5 h.
    if let Some(clock) = tool.structured["clock"].as_str() {
        let parts = numbers(clock);
        if !parts.is_empty() && parts.iter().take(2).all(|n| crate::omnibrain_verifier::says_number(answer, &fmt(*n, 4)) || crate::omnibrain_verifier::says_number(answer, &fmt(n.round(), 4))) {
            return true;
        }
    }
    let wanted: Vec<f64> = numbers(&tool.summary.to_lowercase())
        .into_iter()
        .take(1)
        .collect();
    if wanted.is_empty() {
        let key = tool
            .summary
            .rsplit(": ")
            .next()
            .unwrap_or(&tool.summary)
            .trim();
        return answer.to_lowercase().contains(&key.to_lowercase());
    }
    wanted.iter().all(|n| {
        crate::omnibrain_verifier::says_number(answer, &fmt(*n, 4))
            || crate::omnibrain_verifier::says_number(answer, &fmt(*n, 3))
    })
}

/// Runs every science tool that recognises the question.
pub(crate) fn run_all(prompt: &str) -> Vec<OmniToolOutput> {
    if prompt.len() > 1500 {
        return Vec::new();
    }
    run_on(&Ask::new(prompt))
}

fn run_on(ask: &Ask) -> Vec<OmniToolOutput> {
    let mut out = Vec::new();
    for tool in tools() {
        let start = Instant::now();
        if let Some(work) = tool(ask) {
            out.push(work.finish(start, ask.it));
        }
    }
    out
}

/// True when the question is a short, exact calculation a tool fully answers: then no model is asked.
pub(crate) fn is_exact(prompt: &str) -> bool {
    // Routing runs on every message: only a short question with a number can be an
    // exact calculation, the rest goes to the model (the tools still run for it).
    if prompt.trim().len() > 220 || !prompt.bytes().any(|b| b.is_ascii_digit()) {
        return false;
    }
    let ask = Ask::new(prompt);
    let wants_words = ask.has(&["perché", "perche", "spieg", "come mai", "dimostra", "racconta", "scrivi", "riassum", "confronta", "consigli", "explain", "compare", "write", "advice", "passagg", "step by step"])
        || ask.word(&["why", "how does", "how do", "come si", "come funziona"])
        || prompt.matches('?').count() > 1;
    let found = if wants_words { Vec::new() } else { run_on(&ask) };
    found.iter().any(|o| o.ok) && found.iter().filter(|o| o.ok).all(|o| !asks_for_more(&ask, &o.tool))
}

/// What a question can ask a formula for, with its words.
const QUANTITIES: &[(&str, &[&str])] = &[
    ("force", &["forza", "force", "newton"]),
    ("energy", &["energia", "energy", "lavoro", "work", "calore", "heat", "joule"]),
    ("power", &["potenza", "power", "cv", "cavalli", "horsepower", "kw", "watt"]),
    ("torque", &["coppia", "torque"]),
    ("mass", &["massa", "mass", "peso", "pesa", "weight", "weigh", "grammi", "grams"]),
    ("speed", &["velocità", "speed", "velocity", "veloce", "fast", "giri", "rpm"]),
    ("acceleration", &["accelerazione", "decelerazione", "acceleration", "deceleration"]),
    ("time", &["tempo", "time", "quanto dura", "quanto ci mette", "quanto ci metto", "how long", "quando", "when"]),
    ("distance", &["distanza", "distance", "spazio", "altezza", "height", "how far", "metri", "meters", "quanti km", "autonomia", "range", "diametro", "diameter"]),
    ("cost", &["costo", "costa", "costano", "spesa", "spendo", "spende", "prezzo", "cost", "costs", "price", "euro", "€"]),
    ("pressure", &["pressione", "pressure"]),
    ("temperature", &["temperatura", "temperature"]),
    ("volume", &["volume", "litri", "liters", "litres"]),
    ("current", &["corrente", "current", "ampere"]),
    ("voltage", &["tensione", "voltage", "volt"]),
    ("resistance", &["resistenza", "resistance"]),
    ("percent", &["percentuale", "percentage", "percent"]),
];

/// What the formula of a tool can give. Empty: the tool is not a formula.
fn gives(tool: &str) -> &'static [&'static str] {
    match tool {
        "kinematics" => &["speed", "acceleration", "time", "distance"],
        "free_fall" => &["speed", "time", "distance"],
        "mechanical_energy" | "heat" => &["energy"],
        "ohm_law" => &["voltage", "current", "resistance", "power"],
        "resistor_network" => &["resistance"],
        "gear_ratio" => &["speed", "torque"],
        "power_torque" => &["power", "torque"],
        "stopping_distance" => &["distance"],
        "hydraulic_force" => &["force"],
        "fuel_range" => &["distance", "volume"],
        "ideal_gas" => &["volume", "pressure", "temperature"],
        "moles_grams" => &["mass"],
        "dilution" => &["volume"],
        "wave" => &["speed", "distance"],
        "escape_velocity" => &["speed"],
        "kepler_third_law" => &["time"],
        "battery_time" => &["time", "energy"],
        "battery_left" => &["energy", "percent"],
        "consumption" => &["energy", "cost"],
        "transfer_time" => &["time"],
        "orbit_period" => &["time", "speed"],
        _ => &[],
    }
}

/// "Che forza serve per portarlo da 0 a 5 m/s in 2 s?": the motion is worked out, the force is left to the model. What has its number next to it
/// ("una massa di 5 kg", "2 A di corrente") is given, not asked.
fn asks_for_more(ask: &Ask, tool: &str) -> bool {
    let gives = gives(tool);
    if gives.is_empty() {
        return false;
    }
    let then = re!(r"^\s*(?:=|(?:di|del|della|da|of|pari|uguale|equal|a|ad|to|at|è|is|costante|constant|iniziale|initial|finale|final|totale|total|media|average|elettrica|circa|about)\s+)*$");
    let before = re!(r"^\s*\S{1,6}\s+(?:di\s+|of\s+)?$");
    let given = |at: usize, len: usize| {
        ask.numbers.iter().any(|n| n.at >= at + len && then.is_match(&ask.low[at + len..n.at]) || n.end <= at && before.is_match(&ask.low[n.end..at]))
    };
    QUANTITIES.iter().filter(|(name, _)| !gives.contains(name)).any(|(_, words)| words.iter().any(|w| places(&ask.low, w).any(|at| !given(at, w.len()))))
}

#[cfg(test)]
mod tests;
