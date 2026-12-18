//! Table-based neutral-formula calculator. Atomic weights are conventional
//! values; natural isotopic composition varies. No isotope masses are guessed.
use crate::omnibrain_tools::OmniToolOutput;
use regex::Regex;
use serde::Deserialize;
use serde_json::json;
use std::{collections::BTreeMap, sync::OnceLock, time::Instant};

#[derive(Deserialize)]
struct Element {
    symbol: String,
    weight: Option<f64>,
}
#[derive(Deserialize)]
struct Reference {
    source: String,
    elements: Vec<Element>,
}
fn reference() -> &'static Reference {
    static DATA: OnceLock<Reference> = OnceLock::new();
    DATA.get_or_init(|| {
        serde_json::from_str(include_str!("../data/science/elements.json"))
            .expect("checked element reference")
    })
}

pub(crate) type Counts = BTreeMap<String, u32>;
struct Parser<'a> {
    s: &'a [u8],
    i: usize,
}
impl Parser<'_> {
    fn count(&mut self) -> Option<u32> {
        let start = self.i;
        while self.s.get(self.i).is_some_and(u8::is_ascii_digit) {
            self.i += 1;
        }
        if self.i == start {
            return Some(1);
        }
        if self.s[start] == b'0' {
            return None;
        }
        std::str::from_utf8(&self.s[start..self.i])
            .ok()?
            .parse()
            .ok()
    }
    fn group(&mut self, depth: usize) -> Option<Counts> {
        if depth > 8 {
            return None;
        }
        let mut out = Counts::new();
        while let Some(&b) = self.s.get(self.i) {
            match b {
                b'(' => {
                    self.i += 1;
                    let inner = self.group(depth + 1)?;
                    if self.s.get(self.i) != Some(&b')') {
                        return None;
                    }
                    self.i += 1;
                    merge(&mut out, inner, self.count()?)?;
                }
                b'A'..=b'Z' => {
                    let start = self.i;
                    self.i += 1;
                    if self.s.get(self.i).is_some_and(u8::is_ascii_lowercase) {
                        self.i += 1;
                    }
                    let symbol = std::str::from_utf8(&self.s[start..self.i]).ok()?.to_owned();
                    let n = out.entry(symbol).or_default();
                    *n = n.checked_add(self.count()?)?;
                }
                _ => break,
            }
        }
        (!out.is_empty()).then_some(out)
    }
}
fn merge(out: &mut Counts, part: Counts, factor: u32) -> Option<()> {
    for (k, v) in part {
        let n = out.entry(k).or_default();
        *n = n.checked_add(v.checked_mul(factor)?)?;
    }
    Some(())
}
pub(crate) fn mass(formula: &str) -> Option<(Counts, f64)> {
    if formula.len() > 180 {
        return None;
    }
    let mut counts = Counts::new();
    for (i, part) in formula.split('·').enumerate() {
        let mut p = Parser {
            s: part.as_bytes(),
            i: 0,
        };
        let factor = if i == 0 { 1 } else { p.count()? };
        merge(&mut counts, p.group(0)?, factor)?;
        if p.i != p.s.len() {
            return None;
        }
    }
    let mut total = 0.;
    for (sym, n) in &counts {
        let e = reference().elements.iter().find(|e| e.symbol == *sym)?;
        total += f64::from(*n) * e.weight?;
    }
    Some((counts, total))
}
pub(crate) fn formula(prompt: &str) -> Option<&str> {
    static QUERY: OnceLock<Regex> = OnceLock::new();
    let pattern=QUERY.get_or_init(||Regex::new(r"^(?i:(?:(?:calculate|what is|calcola|qual è)\s+(?:the\s+|la\s+)?)?(?:massa molare|molar mass)(?:\s+(?:di|of))?)\s*[:=]?\s*([A-Z(][A-Za-z0-9()·]{0,179})[?.!]?$").unwrap());
    Some(pattern.captures(prompt.trim())?.get(1)?.as_str())
}
pub(crate) fn run(prompt: &str) -> Option<OmniToolOutput> {
    let start = Instant::now();
    let f = formula(prompt)?;
    let it = prompt.to_lowercase().contains("molare");
    let (valid, summary, block, structured) = if let Some((counts, m)) = mass(f) {
        let value = format!("{m:.3}");
        let summary = format!("{f}: {value} g/mol");
        let data = counts
            .iter()
            .map(|(k, n)| format!("{n} × {k}"))
            .collect::<Vec<_>>()
            .join(" + ");
        let note = if it {
            "Pesi atomici convenzionali; la composizione isotopica naturale può variare."
        } else {
            "Conventional atomic weights; natural isotopic composition can vary."
        };
        (
            true,
            summary.clone(),
            format!("**{summary}**\n\nM = Σ nᵢ Aᵢ · g/mol ({data}). {note} CIAAW 2021."),
            json!({"formula":f,"atoms":counts,"value":value,"unit":"g/mol","source":reference().source}),
        )
    } else {
        let msg = if it {
            "Formula non supportata o peso atomico convenzionale non disponibile."
        } else {
            "Unsupported formula or no conventional atomic weight available."
        };
        (
            false,
            msg.into(),
            msg.into(),
            json!({"formula":f,"value":null}),
        )
    };
    Some(OmniToolOutput {
        tool: "molar_mass".into(),
        title: "Molar mass".into(),
        ok: valid,
        verified: valid,
        duration_ms: start.elapsed().as_secs_f64() * 1000.,
        summary,
        markdown_block: block,
        structured,
    })
}
#[cfg(test)]
mod tests {
    use super::*;
    
    #[test]
    fn reference_is_complete() {
        let t = reference();
        assert_eq!(t.elements.len(), 118);
        assert_eq!(
            t.elements
                .iter()
                .map(|e| &e.symbol)
                .collect::<std::collections::HashSet<_>>()
                .len(),
            118
        );
    }
    #[test]
    fn known_masses() {
        for (f, expected) in [
            ("H2O", 18.015),
            ("O2", 31.998),
            ("CO2", 44.009),
            ("Ca(OH)2", 74.092),
            ("CuSO4·5H2O", 249.677),
            ("Al2(SO4)3", 342.132),
            ("NaCl", 58.440),
        ] {
            let (atoms, m) = mass(f).unwrap();
            assert!(!atoms.is_empty());
            assert!((m - expected).abs() < 0.01, "{f}: {m}");
        }
    }
    #[test]
    fn unsupported_is_not_zero() {
        for f in [
            "",
            "H0",
            "H2O)",
            "(H2O",
            "H()2",
            "H9999999999999999",
            "Og",
            "Cl·",
            "CuSO4.5H2O",
            "Xx",
            "2H2O",
            "H(He4294967295)2",
        ] {
            assert!(mass(f).is_none(), "{f}");
        }
    }
    #[test]
    fn only_routes_whole_questions() {
        assert!(run("Qual è la massa molare di Ca(OH)2?").unwrap().verified);
        assert!(!run("Molar mass of Og?").unwrap().verified);
        assert!(run("Molar mass of H2O and explain the history of water").is_none());
    }
}
