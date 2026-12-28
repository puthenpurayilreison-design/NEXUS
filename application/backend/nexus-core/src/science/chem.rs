//! Chemistry: balancing, moles and grams, ideal gas, pH of strong acids and bases,
//! dilution, element facts. Atomic weights: CIAAW 2021 (data/science/elements.json).

use super::{Ask, Work, fmt};
use crate::omnibrain_chemistry::{Counts, mass};
use regex::Regex;
use serde::Deserialize;
use serde_json::json;
use std::sync::OnceLock;

#[derive(Deserialize)]
pub(crate) struct Element {
    pub number: u32,
    pub symbol: String,
    pub name: String,
    pub period: Option<u32>,
    pub group: Option<u32>,
    pub configuration: Option<String>,
    pub electronegativity: Option<f64>,
    pub weight: Option<f64>,
}

#[derive(Deserialize)]
struct Table {
    source: String,
    elements: Vec<Element>,
}

fn table() -> &'static Table {
    static T: OnceLock<Table> = OnceLock::new();
    T.get_or_init(|| {
        serde_json::from_str(include_str!("../../data/science/elements.json"))
            .expect("element table")
    })
}

/// Italian names (lower case) → symbol.
const IT_NAMES: &[(&str, &str)] = &[
    ("idrogeno", "H"),
    ("elio", "He"),
    ("litio", "Li"),
    ("berillio", "Be"),
    ("boro", "B"),
    ("carbonio", "C"),
    ("azoto", "N"),
    ("ossigeno", "O"),
    ("fluoro", "F"),
    ("neon", "Ne"),
    ("sodio", "Na"),
    ("magnesio", "Mg"),
    ("alluminio", "Al"),
    ("silicio", "Si"),
    ("fosforo", "P"),
    ("zolfo", "S"),
    ("cloro", "Cl"),
    ("argon", "Ar"),
    ("potassio", "K"),
    ("calcio", "Ca"),
    ("scandio", "Sc"),
    ("titanio", "Ti"),
    ("vanadio", "V"),
    ("cromo", "Cr"),
    ("manganese", "Mn"),
    ("ferro", "Fe"),
    ("cobalto", "Co"),
    ("nichel", "Ni"),
    ("rame", "Cu"),
    ("zinco", "Zn"),
    ("gallio", "Ga"),
    ("germanio", "Ge"),
    ("arsenico", "As"),
    ("selenio", "Se"),
    ("bromo", "Br"),
    ("kripton", "Kr"),
    ("rubidio", "Rb"),
    ("stronzio", "Sr"),
    ("ittrio", "Y"),
    ("zirconio", "Zr"),
    ("niobio", "Nb"),
    ("molibdeno", "Mo"),
    ("tecnezio", "Tc"),
    ("rutenio", "Ru"),
    ("rodio", "Rh"),
    ("palladio", "Pd"),
    ("argento", "Ag"),
    ("cadmio", "Cd"),
    ("indio", "In"),
    ("stagno", "Sn"),
    ("antimonio", "Sb"),
    ("tellurio", "Te"),
    ("iodio", "I"),
    ("xeno", "Xe"),
    ("cesio", "Cs"),
    ("bario", "Ba"),
    ("lantanio", "La"),
    ("cerio", "Ce"),
    ("neodimio", "Nd"),
    ("tungsteno", "W"),
    ("platino", "Pt"),
    ("oro", "Au"),
    ("mercurio", "Hg"),
    ("tallio", "Tl"),
    ("piombo", "Pb"),
    ("bismuto", "Bi"),
    ("polonio", "Po"),
    ("radon", "Rn"),
    ("francio", "Fr"),
    ("radio", "Ra"),
    ("torio", "Th"),
    ("uranio", "U"),
    ("plutonio", "Pu"),
    ("iridio", "Ir"),
    ("osmio", "Os"),
    ("renio", "Re"),
    ("tantalio", "Ta"),
    ("afnio", "Hf"),
];

fn element_by_name(word: &str) -> Option<&'static Element> {
    if word.len() < 3 {
        return None;
    }
    let w = word.to_lowercase();
    let sym = IT_NAMES.iter().find(|(n, _)| *n == w).map(|(_, s)| *s);
    table().elements.iter().find(|e| Some(e.symbol.as_str()) == sym || e.name.to_lowercase() == w)
}

fn clean_formula(s: &str) -> String {
    s.replace(['*', '•'], "·").replace(".5H2O", "·5H2O")
}

/// Chemical formulas written in the question (case-sensitive), checked against the table.
fn formulas(raw: &str) -> Vec<(String, f64, Counts)> {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| {
        Regex::new(r"(?:^|[^A-Za-z0-9])([A-Z][A-Za-z0-9()·*]{0,40})").expect("formula pattern")
    });
    let mut out = Vec::new();
    for c in re.captures_iter(raw) {
        let Some(m) = c.get(1) else { continue };
        let f = clean_formula(m.as_str().trim_end_matches(['.', ',']));
        let before = raw[..m.start()].to_lowercase();
        let named = ["di ", "of ", "de ", "g ", "mol ", "moli "]
            .iter()
            .any(|w| before.trim_end().ends_with(w.trim()));
        let looks = f.chars().any(|c| c.is_ascii_digit())
            || f.chars().filter(|c| c.is_ascii_uppercase()).count() >= 2
            || named;
        if !looks {
            continue;
        }
        if let Some((counts, m)) = mass(&f) {
            out.push((f, m, counts));
        }
    }
    out
}

// ───────────────────────────── balancing ─────────────────────────────

fn gcd(a: i128, b: i128) -> i128 {
    if b == 0 { a.abs() } else { gcd(b, a % b) }
}

/// Smallest positive integer coefficients, or None when not uniquely balanceable.
pub(crate) fn balance_counts(species: &[Counts], n_reactants: usize) -> Option<Vec<i128>> {
    let mut elements: Vec<&String> = species.iter().flat_map(|c| c.keys()).collect();
    elements.sort();
    elements.dedup();
    let n = species.len();
    // Rational matrix (num, den) rows = elements, cols = species.
    let mut m: Vec<Vec<(i128, i128)>> = elements
        .iter()
        .map(|el| {
            species
                .iter()
                .enumerate()
                .map(|(j, c)| {
                    let v = *c.get(*el).unwrap_or(&0) as i128;
                    (if j < n_reactants { v } else { -v }, 1)
                })
                .collect()
        })
        .collect();
    let norm = |(a, b): (i128, i128)| {
        let g = gcd(a, b).max(1);
        let s = if b < 0 { -1 } else { 1 };
        (s * a / g, s * b / g)
    };
    let sub = |x: (i128, i128), y: (i128, i128)| norm((x.0 * y.1 - y.0 * x.1, x.1 * y.1));
    let mul = |x: (i128, i128), y: (i128, i128)| norm((x.0 * y.0, x.1 * y.1));
    let div = |x: (i128, i128), y: (i128, i128)| norm((x.0 * y.1, x.1 * y.0));
    let rows = m.len();
    let mut pivots = Vec::new();
    let mut r = 0;
    for c in 0..n {
        let Some(p) = (r..rows).find(|&i| m[i][c].0 != 0) else {
            continue;
        };
        m.swap(r, p);
        let pv = m[r][c];
        for k in 0..n {
            m[r][k] = div(m[r][k], pv);
        }
        for i in 0..rows {
            if i != r && m[i][c].0 != 0 {
                let f = m[i][c];
                for k in 0..n {
                    m[i][k] = sub(m[i][k], mul(f, m[r][k]));
                }
            }
        }
        pivots.push(c);
        r += 1;
        if r == rows {
            break;
        }
    }
    let free: Vec<usize> = (0..n).filter(|c| !pivots.contains(c)).collect();
    if free.len() != 1 {
        return None;
    }
    let f = free[0];
    let mut x: Vec<(i128, i128)> = vec![(0, 1); n];
    x[f] = (1, 1);
    for (row, &pc) in pivots.iter().enumerate() {
        x[pc] = norm((-m[row][f].0, m[row][f].1));
    }
    let lcm = x.iter().fold(1i128, |acc, &(_, d)| acc / gcd(acc, d) * d);
    let mut ints: Vec<i128> = x.iter().map(|&(a, d)| a * (lcm / d)).collect();
    let g = ints.iter().fold(0i128, |acc, &v| gcd(acc, v));
    if g == 0 {
        return None;
    }
    for v in &mut ints {
        *v /= g;
    }
    if ints.iter().all(|v| *v < 0) {
        for v in &mut ints {
            *v = -*v;
        }
    }
    ints.iter().all(|v| *v > 0).then_some(ints)
}

pub(crate) fn balance(ask: &Ask) -> Option<Work> {
    if !ask.has(&["bilancia", "balance", "bilanciamento", "bilanciare"]) {
        return None;
    }
    let arrow = re!(r"\s*(?:->|→|⟶|=>|=)\s*");
    let text = ask.raw.split_once(':').map_or(ask.raw, |(_, r)| r);
    let parts: Vec<&str> = arrow.split(text).collect();
    if parts.len() != 2 {
        return None;
    }
    let side = |s: &str| -> Option<Vec<(String, Counts)>> {
        s.split(" + ")
            .map(|t| {
                let word = t.split_whitespace().last()?;
                let f = clean_formula(
                    word.trim_start_matches(|c: char| c.is_ascii_digit())
                        .trim_end_matches(['?', '.', ',']),
                );
                mass(&f).map(|(c, _)| (f, c))
            })
            .collect()
    };
    let (left, right) = (side(parts[0])?, side(parts[1])?);
    let species: Vec<Counts> = left.iter().chain(&right).map(|(_, c)| c.clone()).collect();
    let w = Work::new(
        "equation_balancer",
        ask.t("Bilanciamento della reazione", "Reaction balanced"),
    )
    .step(
        ask.t("Reazione", "Reaction"),
        format!(
            "{} → {}",
            left.iter()
                .map(|s| s.0.as_str())
                .collect::<Vec<_>>()
                .join(" + "),
            right
                .iter()
                .map(|s| s.0.as_str())
                .collect::<Vec<_>>()
                .join(" + ")
        ),
    )
    .step(
        ask.t("Metodo", "Method"),
        ask.t(
            "conservazione degli atomi di ogni elemento (sistema lineare, interi minimi)",
            "conservation of each element's atoms (linear system, smallest integers)",
        ),
    );
    let Some(k) = balance_counts(&species, left.len()) else {
        return Some(w.fail(ask.t(
            "Non bilanciabile in modo unico: controlla le formule",
            "Cannot be balanced uniquely: check the formulas",
        )));
    };
    let term = |(i, (f, _)): (usize, &(String, Counts)), off: usize| {
        if k[i + off] == 1 {
            f.clone()
        } else {
            format!("{}{}", k[i + off], f)
        }
    };
    let l: Vec<String> = left.iter().enumerate().map(|x| term(x, 0)).collect();
    let r: Vec<String> = right
        .iter()
        .enumerate()
        .map(|x| term(x, left.len()))
        .collect();
    let eq = format!("{} → {}", l.join(" + "), r.join(" + "));
    Some(
        w.step(
            ask.t("Verifica", "Check"),
            ask.t(
                "stessi atomi a sinistra e a destra",
                "same atoms on both sides",
            ),
        )
        .result(eq.clone(), json!({"coefficients": k, "equation": eq})),
    )
}

// ───────────────────────────── moles ─────────────────────────────

pub(crate) fn moles(ask: &Ask) -> Option<Work> {
    let asks_moles = ask.word(&["mol", "moli", "mole", "moles"]);
    let asks_mass = ask.has(&["gramm", "massa", "quanto pesa", "quanto pesano"]) || ask.word(&["gram", "grams", "mass", "weigh", "weight", "g"]);
    if !asks_moles {
        return None;
    }
    // How much of one thing comes out of another is a reaction, not a change of unit.
    if ask.has(&["produc", "prodott", "otteng", "ottien", "reag", "reaz", "react", "brucia", "burn", "combust", "decompo", "yield", "obtain", "liter", "litri", "molarit"]) {
        return None;
    }
    let mut found = formulas(ask.raw);
    found.dedup_by(|a, b| a.0 == b.0);
    let [f] = found.as_slice() else { return None };
    let grams = ask.qty(&[("g", 1.0), ("grammi", 1.0), ("grammo", 1.0), ("grams", 1.0), ("gram", 1.0), ("kg", 1000.0), ("mg", 0.001)]);
    let mols = ask.qty(&[("mol", 1.0), ("moli", 1.0), ("mole", 1.0), ("moles", 1.0), ("mmol", 0.001)]);
    let (name, mm) = (&f.0, f.1);
    let w = Work::new("moles_grams", ask.t("Moli e grammi", "Moles and grams")).step(
        ask.t("Massa molare", "Molar mass"),
        format!("M({name}) = {} g/mol", fmt(mm, 6)),
    );
    match (grams, mols) {
        (Some(g), None) => {
            let n = g / mm;
            Some(
                w.step(ask.t("Formula", "Formula"), "n = m / M")
                    .step(
                        ask.t("Calcolo", "Calculation"),
                        format!("{} g / {} g/mol", fmt(g, 6), fmt(mm, 6)),
                    )
                    .result(
                        format!("n = {} mol", fmt(n, 4)),
                        json!({"mol": n, "molar_mass": mm}),
                    ),
            )
        }
        (None, Some(n)) if asks_mass => {
            let g = n * mm;
            Some(
                w.step(ask.t("Formula", "Formula"), "m = n · M")
                    .step(
                        ask.t("Calcolo", "Calculation"),
                        format!("{} mol · {} g/mol", fmt(n, 6), fmt(mm, 6)),
                    )
                    .result(
                        format!("m = {} g", fmt(g, 4)),
                        json!({"grams": g, "molar_mass": mm}),
                    ),
            )
        }
        _ => None,
    }
}

// ───────────────────────────── gases ─────────────────────────────

const R: f64 = 8.314_462_618; // J/(mol·K), exact since 2019 (CODATA 2018)

pub(crate) fn gas(ask: &Ask) -> Option<Work> {
    if !ask.has(&[
        "gas",
        "pv=nrt",
        "pv = nrt",
        "stp",
        "condizioni normali",
        "c.n.",
    ]) || ask.has(&["van der waals", "gas reale", "real gas", "fahrenheit", "adiabatic", "miscela", "mixture"])
    {
        return None;
    }
    let n = ask.qty(&[("mol", 1.0), ("moli", 1.0), ("mole", 1.0), ("moles", 1.0)]);
    let t = ask.qty(&[("k", 1.0), ("kelvin", 1.0)]).or_else(|| ask.qty(&[("°c", 1.0), ("gradi", 1.0), ("C", 1.0)]).map(|c| c + 273.15));
    let p = ask.qty(&[
        ("atm", 101_325.0),
        ("kpa", 1000.0),
        ("pa", 1.0),
        ("bar", 100_000.0),
        ("mmhg", 133.322_368),
        ("torr", 133.322_368),
    ]);
    let v = ask.qty(&[
        ("l", 0.001),
        ("litri", 0.001),
        ("liters", 0.001),
        ("litres", 0.001),
        ("ml", 1e-6),
        ("m3", 1.0),
        ("m³", 1.0),
        ("dm3", 0.001),
    ]);
    let stp = ask.has(&["stp", "condizioni normali", "c.n.", "standard temperature"]);
    let w = Work::new("ideal_gas", ask.t("Gas ideale", "Ideal gas"))
        .step(ask.t("Legge", "Law"), "PV = nRT, R = 8.314462618 J/(mol·K)");
    if stp && n.is_some() && v.is_none() {
        let n = n?;
        let vm = 22.413_969_54; // L/mol at 0 °C, 101.325 kPa
        let v = n * vm;
        return Some(w.step(ask.t("Condizioni", "Conditions"), ask.t("0 °C e 1 atm (101,325 kPa): Vm = 22,414 L/mol. Con lo standard IUPAC (100 kPa) Vm = 22,711 L/mol", "0 °C and 1 atm (101.325 kPa): Vm = 22.414 L/mol. With the IUPAC standard (100 kPa) Vm = 22.711 L/mol")).result(format!("V = {} L", fmt(v, 5)), json!({"liters": v})));
    }
    let (n, t, p, v) = (n, t, p, v);
    let res = match (n, t, p, v) {
        (Some(n), Some(t), Some(p), None) => ("V", n * R * t / p * 1000.0, "L"),
        (Some(n), Some(t), None, Some(v)) => ("P", n * R * t / v / 1000.0, "kPa"),
        (Some(n), None, Some(p), Some(v)) => ("T", p * v / (n * R), "K"),
        (None, Some(t), Some(p), Some(v)) => ("n", p * v / (R * t), "mol"),
        _ => return None,
    };
    if t.is_some_and(|t| t <= 0.0) {
        return Some(w.fail(ask.t(
            "La temperatura assoluta deve essere sopra 0 K",
            "Absolute temperature must be above 0 K",
        )));
    }
    Some(
        w.step(
            ask.t("Unità SI", "SI units"),
            ask.t("P in Pa, V in m³, T in K", "P in Pa, V in m³, T in K"),
        )
        .result(
            format!("{} = {} {}", res.0, fmt(res.1, 5), res.2),
            json!({"quantity": res.0, "value": res.1, "unit": res.2}),
        ),
    )
}

// ───────────────────────────── pH ─────────────────────────────

const ACIDS: &[(&str, f64)] = &[
    ("HCl", 1.0),
    ("HBr", 1.0),
    ("HI", 1.0),
    ("HNO3", 1.0),
    ("HClO4", 1.0),
    ("H2SO4", 2.0),
];
const BASES: &[(&str, f64)] = &[
    ("NaOH", 1.0),
    ("KOH", 1.0),
    ("LiOH", 1.0),
    ("RbOH", 1.0),
    ("CsOH", 1.0),
    ("Ca(OH)2", 2.0),
    ("Sr(OH)2", 2.0),
    ("Ba(OH)2", 2.0),
];

/// Concentrations: "0,1 M" is molar and "2 m" is two metres.
const MOLAR: super::Units = &[("mol/l", 1.0), ("mol/dm3", 1.0), ("mol/dm³", 1.0), ("M", 1.0), ("mM", 0.001), ("µM", 1e-6), ("molare", 1.0), ("molar", 1.0)];

pub(crate) fn ph(ask: &Ask) -> Option<Work> {
    if !ask
        .low
        .split(|c: char| !c.is_alphanumeric())
        .any(|w| w == "ph" || w == "poh")
    {
        return None;
    }
    let w = Work::new("ph_strong", ask.t("pH", "pH"));
    // Two solutions together, one being diluted, a buffer: not the pH of one strong acid or base.
    if ask.has(&["mescol", "mix", "aggiun", "adding", "added", "diluit", "diluted", "titol", "titrat", "tampon", "buffer", "neutraliz"]) {
        return None;
    }
    // Direct [H+] or [OH-]
    let h_re = re!(r"\[\s*h[+⁺]?\s*\]|\[\s*h[3₃]o[+⁺]?\s*\]|\[\s*oh[-−⁻]?\s*\]");
    let conc = ask.qty(MOLAR);
    let (h, how) = if let Some(m) = h_re.find(&ask.low) {
        let v = ask.next_number(m.end()).filter(|v| *v > 0.0)?;
        if m.as_str().contains("oh") {
            (
                1e-14 / v,
                format!("[H₃O⁺] = Kw/[OH⁻] = 10⁻¹⁴ / {}", fmt(v, 4)),
            )
        } else {
            (v, format!("[H₃O⁺] = {}", fmt(v, 4)))
        }
    } else {
        let c = conc?;
        if c <= 0.0 {
            return None;
        }
        // As words: there is no HCl in HClO, nor HI in CHI.
        let named = |f: &str| ask.raw.split(|c: char| !c.is_ascii_alphanumeric() && !"()".contains(c)).any(|w| w == f);
        let acid = ACIDS.iter().find(|(f, _)| named(f));
        let base = BASES.iter().find(|(f, _)| named(f));
        match (acid, base) {
            (Some(_), Some(_)) => return None,
            (Some((f, k)), None) => {
                let ca = c * k;
                // Exact with water: [H+] = Ca/2 + sqrt(Ca²/4 + Kw)
                let h = ca / 2.0 + (ca * ca / 4.0 + 1e-14).sqrt();
                let note = if *k > 1.0 { ask.t(" (si assume che entrambi i protoni si dissocino del tutto)", " (assuming both protons dissociate fully)") } else { "" };
                (h, format!("{f} {}{note}: [H₃O⁺] = {}", ask.t("acido forte", "strong acid"), fmt(h, 4)))
            }
            (None, Some((f, k))) => {
                let cb = c * k;
                let oh = cb / 2.0 + (cb * cb / 4.0 + 1e-14).sqrt();
                (1e-14 / oh, format!("{f} {}: [OH⁻] = {}", ask.t("base forte", "strong base"), fmt(oh, 4)))
            }
            _ => {
                return Some(w.fail(ask.t(
                    "Calcolo esatto solo per acidi e basi forti (HCl, HNO3, H2SO4, NaOH, KOH, Ca(OH)2…): per un acido debole serve la Ka",
                    "Exact only for strong acids and bases (HCl, HNO3, H2SO4, NaOH, KOH, Ca(OH)2…): a weak acid needs its Ka",
                )))
            }
        }
    };
    let ph = -h.log10();
    Some(w.step(ask.t("Dati", "Data"), how).step(ask.t("Formula", "Formula"), "pH = −log₁₀[H₃O⁺], pOH = 14 − pH (25 °C)").result(format!("pH = {}  (pOH = {})", fmt(ph, 4), fmt(14.0 - ph, 4)), json!({"ph": (ph * 1000.0).round() / 1000.0, "poh": ((14.0 - ph) * 1000.0).round() / 1000.0})))
}

// ───────────────────────────── dilution ─────────────────────────────

pub(crate) fn dilution(ask: &Ask) -> Option<Work> {
    if !ask.has(&["diluiz", "dilui", "dilut", "c1v1", "c1 v1"]) {
        return None;
    }
    let cs = ask.quantities(MOLAR);
    let vs = ask.quantities(&[("ml", 1.0), ("cl", 10.0), ("l", 1000.0), ("litri", 1000.0), ("litro", 1000.0), ("liters", 1000.0), ("litres", 1000.0)]);
    let w = Work::new("dilution", ask.t("Diluizione", "Dilution")).step(ask.t("Legge", "Law"), "C₁V₁ = C₂V₂");
    let adds = ask.has(&["aggiun", "adding", "added"]) || ask.word(&["add"]);
    let far = |a: &super::Num, b: &super::Num| if a.at < b.at { b.at.saturating_sub(a.end) } else { a.at.saturating_sub(b.end) };
    let calculation = |w: Work, s: String| w.step(ask.t("Calcolo", "Calculation"), s);
    match (cs.as_slice(), vs.as_slice()) {
        ([first, last], [v]) if !adds => {
            // The strong one and the weak one; the volume is that of the one it is written next to.
            let of_first = far(first, v) <= far(last, v);
            let prepares = ask.has(&["prepar", "ottener", "obtain"]) || ask.word(&["make"]);
            if last.v > first.v && (of_first || !prepares) {
                return Some(w.fail(ask.t("Diluendo la concentrazione non può aumentare", "Dilution cannot increase the concentration")));
            }
            let (strong, weak) = (first.v.max(last.v), first.v.min(last.v));
            if weak <= 0.0 {
                return None;
            }
            let is_strong = of_first == (first.v == strong);
            if is_strong && !prepares {
                let v2 = strong * v.v / weak;
                return Some(calculation(w, format!("V₂ = {}·{} / {}", fmt(strong, 4), fmt(v.v, 4), fmt(weak, 4))).result(
                    format!("V₂ = {} mL ({} {} mL)", fmt(v2, 4), ask.t("aggiungi", "add"), fmt(v2 - v.v, 4)),
                    json!({"v2_ml": v2, "water_ml": v2 - v.v}),
                ));
            }
            if !is_strong && prepares {
                let v1 = weak * v.v / strong;
                return Some(calculation(w, format!("V₁ = {}·{} / {}", fmt(weak, 4), fmt(v.v, 4), fmt(strong, 4))).result(
                    format!("V₁ = {} mL ({} {} mL)", fmt(v1, 4), ask.t("porta con acqua a", "bring with water to"), fmt(v.v, 4)),
                    json!({"v1_ml": v1, "water_ml": v.v - v1}),
                ));
            }
            None
        }
        ([c1], [a, b]) => {
            // Bringing 10 mL to 100 mL, or adding 90 mL of water to 10 mL.
            let (v1, v2) = if adds {
                let own = if far(c1, a) <= far(c1, b) { a.v } else { b.v };
                (own, a.v + b.v)
            } else {
                (a.v.min(b.v), a.v.max(b.v))
            };
            if v2 <= 0.0 {
                return None;
            }
            let c2 = c1.v * v1 / v2;
            Some(calculation(w, format!("C₂ = {}·{} / {}", fmt(c1.v, 4), fmt(v1, 4), fmt(v2, 4))).result(format!("C₂ = {} mol/L", fmt(c2, 4)), json!({"c2": c2})))
        }
        _ => None,
    }
}

// ───────────────────────────── elements ─────────────────────────────

pub(crate) fn element(ask: &Ask) -> Option<Work> {
    let wants = ask.has(&[
        "numero atomico",
        "atomic number",
        "configurazione elettronica",
        "electron configuration",
        "elettronegativ",
        "electronegativ",
        "massa atomica",
        "atomic mass",
        "atomic weight",
        "peso atomico",
        "simbolo chimico",
        "chemical symbol",
        "tavola periodica",
        "periodic table",
    ]) || (ask.word(&["gruppo", "group"]) && ask.word(&["periodo", "period"]) && ask.has(&["element", "chimic", "chemical", "atom"]));
    if !wants {
        return None;
    }
    let mut named: Vec<&'static Element> = ask.raw.split(|c: char| !c.is_alphabetic()).filter_map(element_by_name).collect();
    if named.is_empty() {
        // A symbol, where it can only be one: "Se puoi, dimmi…" speaks of no selenium.
        named = re!(r"(?:\b(?i:di|del|dell|dello|of|for|elemento|element|simbolo|symbol)\s*['’:]?\s*|\(\s*|^)([A-Z][a-z]?)(?:\s*\)|\s*[?.!,;:]|\s*$)")
            .captures_iter(ask.raw)
            .filter_map(|c| table().elements.iter().find(|e| e.symbol == c[1]))
            .collect();
    }
    named.dedup_by_key(|e| e.number);
    // One element: two are a comparison, for the model to make.
    let [el] = named[..] else { return None };
    let it = ask.it;
    let w = Work::new("element_facts", ask.t("Tavola periodica", "Periodic table"))
        .step(
            ask.t("Elemento", "Element"),
            format!("{} ({}), Z = {}", el.name, el.symbol, el.number),
        )
        .step(
            ask.t("Posizione", "Position"),
            format!(
                "{} {}, {} {}",
                if it { "periodo" } else { "period" },
                el.period.map_or("—".into(), |p| p.to_string()),
                if it { "gruppo" } else { "group" },
                el.group.map_or("—".into(), |g| g.to_string())
            ),
        )
        .step(
            ask.t("Configurazione", "Configuration"),
            el.configuration.clone().unwrap_or_else(|| "—".into()),
        )
        .step(
            ask.t("Elettronegatività (Pauling)", "Electronegativity (Pauling)"),
            el.electronegativity
                .map_or(ask.t("non tabulata", "not tabulated").to_string(), |v| {
                    fmt(v, 3)
                }),
        )
        .step(
            ask.t("Massa atomica", "Atomic weight"),
            el.weight.map_or(
                ask.t("nessun valore standard", "no standard value")
                    .to_string(),
                |v| format!("{} u", fmt(v, 7)),
            ),
        )
        .step(ask.t("Fonte", "Source"), table().source.clone());
    let summary = if ask.has(&["configurazione", "configuration"]) {
        format!(
            "{}: {}",
            el.symbol,
            el.configuration.clone().unwrap_or_default()
        )
    } else if ask.has(&["elettronegativ", "electronegativ"]) {
        format!(
            "χ({}) = {}",
            el.symbol,
            el.electronegativity.map_or("—".into(), |v| fmt(v, 3))
        )
    } else if ask.has(&[
        "massa atomica",
        "atomic mass",
        "atomic weight",
        "peso atomico",
    ]) {
        format!(
            "{}: {} u",
            el.symbol,
            el.weight.map_or("—".into(), |v| fmt(v, 7))
        )
    } else {
        format!("{} ({}): Z = {}", el.name, el.symbol, el.number)
    };
    Some(w.result(summary, json!({"symbol": el.symbol, "number": el.number, "group": el.group, "period": el.period, "configuration": el.configuration, "electronegativity": el.electronegativity, "weight": el.weight})))
}
