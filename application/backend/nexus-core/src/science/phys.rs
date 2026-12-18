//! Physics, electrical, mechanics, logistics, Earth science and astronomy formulas.
//! Every input is converted to SI units first; the result is given with its unit.

use super::data::{body, computing, material, planets, road_friction};
use super::{fmt, Ask, Work};
use serde_json::json;

const G0: f64 = 9.80665; // m/s², standard gravity (exact)
const G: f64 = 6.6743e-11; // m³/(kg·s²), CODATA 2018
const CV: f64 = 735.49875; // W, metric horsepower (exact)

const VOLT: &[(&str, f64)] = &[("kv", 1000.0), ("mv", 0.001), ("v", 1.0), ("volt", 1.0)];
const AMP: &[(&str, f64)] = &[("ma", 0.001), ("a", 1.0), ("ampere", 1.0), ("µa", 1e-6)];
const OHM: &[(&str, f64)] = &[
    ("mω", 1e6),
    ("kω", 1000.0),
    ("ω", 1.0),
    ("kohm", 1000.0),
    ("mohm", 1e6),
    ("ohm", 1.0),
    ("k", 1000.0),
];
const WATT: &[(&str, f64)] = &[("kw", 1000.0), ("w", 1.0), ("watt", 1.0), ("mw", 0.001)];
const LEN: &[(&str, f64)] = &[
    ("km", 1000.0),
    ("m", 1.0),
    ("cm", 0.01),
    ("mm", 0.001),
    ("metri", 1.0),
    ("meters", 1.0),
];
const TIME: &[(&str, f64)] = &[
    ("s", 1.0),
    ("secondi", 1.0),
    ("seconds", 1.0),
    ("min", 60.0),
    ("h", 3600.0),
    ("ms", 0.001),
];
const SPEED: &[(&str, f64)] = &[
    ("km/h", 1.0 / 3.6),
    ("kmh", 1.0 / 3.6),
    ("m/s", 1.0),
    ("nodi", 0.514_444),
    ("knots", 0.514_444),
    ("mph", 0.447_04),
];
const MASS: &[(&str, f64)] = &[
    ("kg", 1.0),
    ("g", 0.001),
    ("t", 1000.0),
    ("tonnellate", 1000.0),
    ("tonnes", 1000.0),
];
const FREQ: &[(&str, f64)] = &[("hz", 1.0), ("khz", 1e3), ("mhz", 1e6), ("ghz", 1e9)];

// ───────────────────────────── electrical ─────────────────────────────

pub(crate) fn ohm(ask: &Ask) -> Option<Work> {
    if !ask.has(&[
        "ohm",
        "tensione",
        "voltage",
        "corrente",
        "current",
        "potenza",
        "power",
        "resistenza",
        "resistance",
    ]) || ask.has(&[
        "serie",
        "series",
        "parallel",
        "codice colori",
        "color code",
        "colour code",
    ]) {
        return None;
    }
    let v = ask.qty(VOLT);
    let i = ask.qty(AMP);
    let r = ask.qty(&OHM[..OHM.len() - 1]);
    let p = ask.qty(WATT);
    let known = [v, i, r, p].iter().filter(|x| x.is_some()).count();
    if known != 2 {
        return None;
    }
    let (v, i, r, p) = match (v, i, r, p) {
        (Some(v), Some(i), _, _) => (v, i, v / i, v * i),
        (Some(v), _, Some(r), _) => (v, v / r, r, v * v / r),
        (_, Some(i), Some(r), _) => (i * r, i, r, i * i * r),
        (Some(v), _, _, Some(p)) => (v, p / v, v * v / p, p),
        (_, Some(i), _, Some(p)) => (p / i, i, p / (i * i), p),
        (_, _, Some(r), Some(p)) => ((p * r).sqrt(), (p / r).sqrt(), r, p),
        _ => return None,
    };
    if !(v.is_finite() && i.is_finite() && r.is_finite()) {
        return None;
    }
    let w = Work::new(
        "ohm_law",
        ask.t("Legge di Ohm e potenza", "Ohm's law and power"),
    )
    .step(ask.t("Leggi", "Laws"), "V = R·I,  P = V·I = R·I² = V²/R")
    .step(
        ask.t("Controllo", "Check"),
        format!("V·I = {} W", fmt(v * i, 6)),
    );
    Some(w.result(
        format!(
            "V = {} V, I = {} A, R = {} Ω, P = {} W",
            fmt(v, 5),
            fmt(i, 5),
            fmt(r, 5),
            fmt(p, 5)
        ),
        json!({"volts": v, "amps": i, "ohms": r, "watts": p}),
    ))
}

pub(crate) fn resistors(ask: &Ask) -> Option<Work> {
    let series = ask.has(&["serie", "series"]);
    let parallel = ask.has(&["parallel"]);
    if series == parallel || !ask.has(&["resist", "ohm", "ω", "condensator", "capacitor"]) {
        return None;
    }
    let caps = ask.has(&["condensator", "capacitor"]);
    let vals: Vec<f64> = if caps {
        ask.qtys(&[
            ("µf", 1e-6),
            ("uf", 1e-6),
            ("nf", 1e-9),
            ("pf", 1e-12),
            ("mf", 1e-3),
            ("f", 1.0),
        ])
    } else {
        let with = ask.qtys(&OHM[..OHM.len() - 1]);
        if with.len() >= 2 {
            with
        } else {
            ask.numbers().into_iter().filter(|v| *v > 0.0).collect()
        }
    };
    if vals.len() < 2 || vals.len() > 12 {
        return None;
    }
    if vals.iter().any(|v| *v <= 0.0) {
        return Some(
            Work::new(
                "resistor_network",
                ask.t("Rete di componenti", "Component network"),
            )
            .fail(ask.t("I valori devono essere positivi", "Values must be positive")),
        );
    }
    let sum: f64 = vals.iter().sum();
    let inv: f64 = vals.iter().map(|v| 1.0 / v).sum();
    // Capacitors combine the other way round.
    let total = if series ^ caps { sum } else { 1.0 / inv };
    let (unit, rule) = if caps {
        (
            "F",
            if series {
                "1/C = Σ 1/Cᵢ"
            } else {
                "C = Σ Cᵢ"
            },
        )
    } else {
        (
            "Ω",
            if series {
                "R = Σ Rᵢ"
            } else {
                "1/R = Σ 1/Rᵢ"
            },
        )
    };
    let list: Vec<String> = vals.iter().map(|v| fmt(*v, 6)).collect();
    Some(
        Work::new(
            "resistor_network",
            ask.t(
                "Componenti in serie o parallelo",
                "Series or parallel components",
            ),
        )
        .step(
            ask.t("Valori", "Values"),
            format!("{} {unit}", list.join(", ")),
        )
        .step(ask.t("Regola", "Rule"), rule)
        .result(
            format!(
                "{} = {} {unit}",
                if caps { "C" } else { "R" },
                fmt(total, 6)
            ),
            json!({"total": total, "unit": unit}),
        ),
    )
}

pub(crate) fn color_code(ask: &Ask) -> Option<Work> {
    if !ask.has(&[
        "codice colori",
        "color code",
        "colour code",
        "bande",
        "bands",
        "anelli",
    ]) {
        return None;
    }
    let table = &computing()["resistor_colors"];
    let digits = table["digits"].as_array()?;
    let words: Vec<String> = ask
        .low
        .split(|c: char| !c.is_alphanumeric())
        .map(String::from)
        .collect();
    let mut colors: Vec<(usize, &str)> = Vec::new(); // (digit or 10/11 for gold/silver, english name)
    for w in &words {
        let w = w.as_str();
        if let Some(d) = digits.iter().position(|d| {
            d.as_array().is_some_and(|n| {
                n.iter().any(|x| {
                    x.as_str().is_some_and(|s| {
                        s == w
                            || (w == "arancio" && s == "arancione")
                            || (w == "gray" && s == "grey")
                    })
                })
            })
        }) {
            colors.push((d, digits[d][1].as_str()?));
        } else if w == "oro" || w == "gold" {
            colors.push((10, "gold"));
        } else if w == "argento" || w == "silver" {
            colors.push((11, "silver"));
        }
    }
    if !(3..=5).contains(&colors.len()) {
        return None;
    }
    let (sig, mult, tol) = match colors.len() {
        3 => (&colors[..2], colors[2], None),
        4 => (&colors[..2], colors[2], Some(colors[3])),
        _ => (&colors[..3], colors[3], Some(colors[4])),
    };
    if sig.iter().any(|(d, _)| *d > 9) {
        return Some(
            Work::new("resistor_color", ask.t("Codice colori", "Colour code")).fail(ask.t(
                "Oro e argento non sono cifre: controlla l'ordine delle bande",
                "Gold and silver are not digits: check the band order",
            )),
        );
    }
    let base: f64 = sig.iter().fold(0.0, |acc, (d, _)| acc * 10.0 + *d as f64);
    let m = match mult.0 {
        10 => 0.1,
        11 => 0.01,
        d => 10f64.powi(d as i32),
    };
    let ohms = base * m;
    let tol_pct = tol
        .and_then(|(_, name)| table["tolerance"][name].as_f64())
        .unwrap_or(20.0);
    let shown = if ohms >= 1e6 {
        format!("{} MΩ", fmt(ohms / 1e6, 4))
    } else if ohms >= 1e3 {
        format!("{} kΩ", fmt(ohms / 1e3, 4))
    } else {
        format!("{} Ω", fmt(ohms, 4))
    };
    Some(
        Work::new(
            "resistor_color",
            ask.t("Codice colori del resistore", "Resistor colour code"),
        )
        .step(
            ask.t("Bande", "Bands"),
            colors.iter().map(|c| c.1).collect::<Vec<_>>().join(" – "),
        )
        .step(
            ask.t("Lettura", "Reading"),
            format!("{} × {}", fmt(base, 4), fmt(m, 4)),
        )
        .step(ask.t("Norma", "Standard"), table["source"].as_str()?)
        .result(
            format!("{shown} ±{}%", fmt(tol_pct, 3)),
            json!({"ohms": ohms, "tolerance_pct": tol_pct}),
        ),
    )
}

// ───────────────────────────── mechanics of motion ─────────────────────────────

pub(crate) fn kinematics(ask: &Ask) -> Option<Work> {
    if !ask.has(&[
        "moto uniformemente",
        "uniformly accelerated",
        "accelera",
        "decelera",
        "v0",
        "suvat",
    ]) {
        return None;
    }
    let v0 = ask.label(&["v0", "vi", "u"]).or_else(|| {
        if ask.has(&["da fermo", "from rest", "parte da ferm"]) {
            Some(0.0)
        } else {
            None
        }
    });
    let v = ask.label(&["vf", "v"]);
    let a = ask
        .label(&["a"])
        .or_else(|| ask.qty(&[("m/s^2", 1.0), ("m/s²", 1.0), ("m/s2", 1.0)]));
    let t = ask.label(&["t"]).or_else(|| ask.qty(&TIME[..4]));
    let s = ask.label(&["s", "d", "x"]).or_else(|| ask.qty(&LEN[..4]));
    let v0 = v0.or_else(|| if v.is_none() { ask.qty(SPEED) } else { None });
    let n = [v0, v, a, t, s].iter().filter(|x| x.is_some()).count();
    if n < 3 {
        return None;
    }
    let (mut v0, mut v, mut a, mut t, mut s) = (v0, v, a, t, s);
    for _ in 0..3 {
        if v.is_none() {
            if let (Some(u), Some(a), Some(t)) = (v0, a, t) {
                v = Some(u + a * t);
            }
        }
        if s.is_none() {
            if let (Some(u), Some(a), Some(t)) = (v0, a, t) {
                s = Some(u * t + 0.5 * a * t * t);
            }
        }
        if a.is_none() {
            if let (Some(u), Some(vv), Some(t)) = (v0, v, t) {
                if t != 0.0 {
                    a = Some((vv - u) / t);
                }
            }
        }
        if t.is_none() {
            if let (Some(u), Some(vv), Some(a)) = (v0, v, a) {
                if a != 0.0 {
                    t = Some((vv - u) / a);
                }
            }
        }
        if s.is_none() {
            if let (Some(u), Some(vv), Some(t)) = (v0, v, t) {
                s = Some((u + vv) / 2.0 * t);
            }
        }
        if v.is_none() {
            if let (Some(u), Some(a), Some(s)) = (v0, a, s) {
                let q = u * u + 2.0 * a * s;
                if q >= 0.0 {
                    v = Some(q.sqrt());
                }
            }
        }
        if v0.is_none() {
            if let (Some(vv), Some(a), Some(t)) = (v, a, t) {
                v0 = Some(vv - a * t);
            }
        }
        if a.is_none() {
            if let (Some(u), Some(vv), Some(s)) = (v0, v, s) {
                if s != 0.0 {
                    a = Some((vv * vv - u * u) / (2.0 * s));
                }
            }
        }
    }
    let (v0, v, a, t, s) = (v0?, v?, a?, t?, s?);
    if t < 0.0 {
        return Some(
            Work::new(
                "kinematics",
                ask.t(
                    "Moto uniformemente accelerato",
                    "Uniformly accelerated motion",
                ),
            )
            .fail(ask.t(
                "Dati incoerenti: il tempo risulta negativo",
                "Inconsistent data: time comes out negative",
            )),
        );
    }
    Some(
        Work::new(
            "kinematics",
            ask.t(
                "Moto uniformemente accelerato",
                "Uniformly accelerated motion",
            ),
        )
        .step(
            ask.t("Equazioni", "Equations"),
            "v = v₀ + a·t,  s = v₀·t + ½·a·t²,  v² = v₀² + 2·a·s",
        )
        .step(
            ask.t("Controllo", "Check"),
            format!(
                "v² − v₀² = {} ≈ 2as = {}",
                fmt(v * v - v0 * v0, 5),
                fmt(2.0 * a * s, 5)
            ),
        )
        .result(
            format!(
                "v₀ = {} m/s, v = {} m/s, a = {} m/s², t = {} s, s = {} m",
                fmt(v0, 5),
                fmt(v, 5),
                fmt(a, 5),
                fmt(t, 5),
                fmt(s, 5)
            ),
            json!({"v0": v0, "v": v, "a": a, "t": t, "s": s}),
        ),
    )
}

pub(crate) fn free_fall(ask: &Ask) -> Option<Work> {
    if !ask.has(&[
        "caduta libera",
        "free fall",
        "cade da",
        "falls from",
        "lasciato cadere",
        "dropped from",
    ]) {
        return None;
    }
    let g = body(&ask.low)
        .and_then(|b| b["gravity"].as_f64())
        .filter(|_| !ask.has(&["terra", "earth"]))
        .unwrap_or(G0);
    let w = Work::new(
        "free_fall",
        ask.t(
            "Caduta libera (senza attrito dell'aria)",
            "Free fall (no air resistance)",
        ),
    )
    .step("g", format!("{} m/s²", fmt(g, 5)));
    if let Some(h) = ask.qty(&LEN[..4]) {
        let t = (2.0 * h / g).sqrt();
        let v = g * t;
        return Some(
            w.step(ask.t("Formule", "Formulas"), "t = √(2h/g),  v = g·t")
                .result(
                    format!(
                        "t = {} s, v = {} m/s ({} km/h)",
                        fmt(t, 4),
                        fmt(v, 4),
                        fmt(v * 3.6, 4)
                    ),
                    json!({"t": t, "v": v}),
                ),
        );
    }
    let t = ask.qty(&TIME[..4])?;
    let h = 0.5 * g * t * t;
    Some(
        w.step(ask.t("Formule", "Formulas"), "h = ½·g·t²,  v = g·t")
            .result(
                format!("h = {} m, v = {} m/s", fmt(h, 4), fmt(g * t, 4)),
                json!({"h": h, "v": g * t}),
            ),
    )
}

pub(crate) fn energy(ask: &Ask) -> Option<Work> {
    let kinetic = ask.has(&["energia cinetica", "kinetic energy"]);
    let potential = ask.has(&["energia potenziale", "potential energy"]);
    let work = ask.has(&["lavoro", "work done"]) && ask.has(&["forza", "force", " n "]);
    if !(kinetic || potential || work) {
        return None;
    }
    let w = Work::new(
        "mechanical_energy",
        ask.t("Energia meccanica", "Mechanical energy"),
    );
    if kinetic {
        let m = ask.qty(MASS)?;
        let v = ask.qty(SPEED)?;
        let e = 0.5 * m * v * v;
        return Some(
            w.step(ask.t("Formula", "Formula"), "Eₖ = ½·m·v²")
                .step(
                    ask.t("Calcolo", "Calculation"),
                    format!("½ · {} kg · ({} m/s)²", fmt(m, 5), fmt(v, 5)),
                )
                .result(format!("Eₖ = {} J", fmt(e, 5)), json!({"joules": e})),
        );
    }
    if potential {
        let m = ask.qty(MASS)?;
        let h = ask.qty(&LEN[..4])?;
        let e = m * G0 * h;
        return Some(
            w.step(ask.t("Formula", "Formula"), "Eₚ = m·g·h")
                .step(
                    ask.t("Calcolo", "Calculation"),
                    format!("{} kg · 9.80665 m/s² · {} m", fmt(m, 5), fmt(h, 5)),
                )
                .result(format!("Eₚ = {} J", fmt(e, 5)), json!({"joules": e})),
        );
    }
    let f = ask.qty(&[("kn", 1000.0), ("n", 1.0), ("newton", 1.0)])?;
    let d = ask.qty(&LEN[..4])?;
    let e = f * d;
    Some(
        w.step(
            ask.t("Formula", "Formula"),
            ask.t(
                "L = F·s (forza parallela allo spostamento)",
                "W = F·d (force along the displacement)",
            ),
        )
        .result(
            format!("{} = {} J", ask.t("L", "W"), fmt(e, 5)),
            json!({"joules": e}),
        ),
    )
}

pub(crate) fn wave(ask: &Ask) -> Option<Work> {
    if !ask.has(&["lunghezza d'onda", "wavelength", "frequenza", "frequency"])
        || !ask.has(&["onda", "wave", "suono", "sound", "luce", "light", "radio"])
    {
        return None;
    }
    let c = if ask.has(&["suono", "sound"]) {
        343.0
    } else if ask.has(&[
        "luce",
        "light",
        "radio",
        "elettromagnetic",
        "electromagnetic",
    ]) {
        299_792_458.0
    } else {
        ask.qty(SPEED)?
    };
    let f = ask.qty(FREQ);
    let l = ask.qty(&[
        ("nm", 1e-9),
        ("µm", 1e-6),
        ("mm", 0.001),
        ("cm", 0.01),
        ("km", 1000.0),
        ("m", 1.0),
    ]);
    let w = Work::new("wave", ask.t("Onde", "Waves"))
        .step(ask.t("Relazione", "Relation"), "v = λ·f")
        .step("v", format!("{} m/s", fmt(c, 9)));
    match (f, l) {
        (Some(f), None) => Some(w.result(
            format!("λ = {} m", fmt(c / f, 5)),
            json!({"wavelength": c / f}),
        )),
        (None, Some(l)) => Some(w.result(
            format!("f = {} Hz", fmt(c / l, 5)),
            json!({"frequency": c / l}),
        )),
        _ => None,
    }
}

pub(crate) fn lens(ask: &Ask) -> Option<Work> {
    if !ask.has(&["lente", "lens"]) {
        return None;
    }
    let f = ask.label(&["f"]);
    let p = ask.label(&["p", "do", "u"]);
    let q = ask.label(&["q", "di", "v"]);
    let w = Work::new("thin_lens", ask.t("Lente sottile", "Thin lens"))
        .step(ask.t("Equazione", "Equation"), "1/f = 1/p + 1/q,  G = −q/p");
    let (f, p, q) = match (f, p, q) {
        (Some(f), Some(p), None) => (f, p, 1.0 / (1.0 / f - 1.0 / p)),
        (Some(f), None, Some(q)) => (f, 1.0 / (1.0 / f - 1.0 / q), q),
        (None, Some(p), Some(q)) => (1.0 / (1.0 / p + 1.0 / q), p, q),
        _ => return None,
    };
    if !q.is_finite() {
        return Some(w.result(
            ask.t(
                "Oggetto nel fuoco: immagine all'infinito",
                "Object at the focal point: image at infinity",
            ),
            json!({"q": null}),
        ));
    }
    let g = -q / p;
    let kind = if q > 0.0 {
        ask.t("reale, capovolta", "real, inverted")
    } else {
        ask.t("virtuale, dritta", "virtual, upright")
    };
    Some(w.result(
        format!(
            "f = {}, p = {}, q = {}, G = {} ({kind})",
            fmt(f, 5),
            fmt(p, 5),
            fmt(q, 5),
            fmt(g, 4)
        ),
        json!({"f": f, "p": p, "q": q, "magnification": g}),
    ))
}

pub(crate) fn heat(ask: &Ask) -> Option<Work> {
    if !ask.has(&[
        "calore",
        "heat",
        "riscaldare",
        "scaldare",
        "to heat",
        "energia per",
    ]) || !ask.has(&["°c", "gradi", "degrees", " k "])
    {
        return None;
    }
    let m = ask.qty(MASS).or_else(|| {
        ask.qty(&[("l", 1.0), ("litri", 1.0), ("liters", 1.0)])
            .filter(|_| ask.has(&["acqua", "water"]))
    })?;
    let mat = material(&ask.low).or_else(|| material("acqua"))?;
    let c = mat["specific_heat"].as_f64()?;
    let temps = ask.qtys(&[("°c", 1.0), ("gradi", 1.0), ("degrees", 1.0), ("°", 1.0)]);
    let dt = match temps.as_slice() {
        [a, b] => b - a,
        [d] if ask.has(&["di ", "by "]) => *d,
        _ => return None,
    };
    let q = m * c * dt;
    let name = mat["names"][if ask.it { 0 } else { 1 }].as_str()?;
    Some(
        Work::new("heat", ask.t("Calore sensibile", "Sensible heat"))
            .step(ask.t("Formula", "Formula"), "Q = m·c·ΔT")
            .step(
                ask.t("Dati", "Data"),
                format!(
                    "m = {} kg, c({name}) = {} J/(kg·K), ΔT = {} K",
                    fmt(m, 5),
                    fmt(c, 5),
                    fmt(dt, 5)
                ),
            )
            .step(
                ask.t("Ipotesi", "Assumption"),
                ask.t(
                    "nessun cambiamento di stato, nessuna dispersione",
                    "no change of state, no losses",
                ),
            )
            .result(
                format!(
                    "Q = {} J ({} kJ, {} kWh)",
                    fmt(q, 5),
                    fmt(q / 1000.0, 5),
                    fmt(q / 3.6e6, 4)
                ),
                json!({"joules": q}),
            ),
    )
}

// ───────────────────────────── machines ─────────────────────────────

pub(crate) fn gears(ask: &Ask) -> Option<Work> {
    if !ask.has(&[
        "ingranagg",
        "gear",
        "puleg",
        "pulley",
        "rapporto di trasmissione",
        "gear ratio",
        "denti",
        "teeth",
    ]) {
        return None;
    }
    let teeth = ask.qtys(&[("denti", 1.0), ("teeth", 1.0), ("mm", 1.0), ("cm", 1.0)]);
    let (drive, driven) = match teeth.as_slice() {
        [a, b] => (*a, *b),
        _ => return None,
    };
    if drive <= 0.0 || driven <= 0.0 {
        return None;
    }
    let ratio = driven / drive;
    let rpm = ask.qty(&[("giri/min", 1.0), ("rpm", 1.0), ("giri", 1.0)]);
    let torque = ask.qty(&[("nm", 1.0), ("n·m", 1.0), ("n m", 1.0)]);
    let mut w = Work::new(
        "gear_ratio",
        ask.t("Rapporto di trasmissione", "Gear ratio"),
    )
    .step(
        ask.t("Formula", "Formula"),
        ask.t(
            "i = Z condotta / Z motrice (o diametri delle pulegge)",
            "i = driven / driver (teeth or pulley diameters)",
        ),
    )
    .step(
        "i",
        format!("{} / {} = {}", fmt(driven, 5), fmt(drive, 5), fmt(ratio, 5)),
    );
    let mut data = json!({"ratio": ratio});
    let mut summary = format!("i = {}:1", fmt(ratio, 4));
    if let Some(n) = rpm {
        data["output_rpm"] = json!(n / ratio);
        summary.push_str(&format!(
            ", {} {} rpm",
            ask.t("uscita", "output"),
            fmt(n / ratio, 5)
        ));
    }
    if let Some(c) = torque {
        data["output_torque"] = json!(c * ratio);
        summary.push_str(&format!(
            ", {} {} N·m",
            ask.t("coppia in uscita", "output torque"),
            fmt(c * ratio, 5)
        ));
    }
    w = w.step(
        ask.t("Ipotesi", "Assumption"),
        ask.t(
            "rendimento 100%: nella realtà un po' meno coppia",
            "100% efficiency: a little less torque in practice",
        ),
    );
    Some(w.result(summary, data))
}

pub(crate) fn power_torque(ask: &Ask) -> Option<Work> {
    if !ask.has(&[
        "coppia",
        "torque",
        " cv",
        "cavalli",
        "horsepower",
        " hp",
        "kw",
    ]) {
        return None;
    }
    if ask.has(&["ingranagg", "gear", "puleg", "pulley"]) {
        return None;
    }
    let rpm = ask.qty(&[("giri/min", 1.0), ("rpm", 1.0), ("giri", 1.0)]);
    let torque = ask.qty(&[("nm", 1.0), ("n·m", 1.0), ("n m", 1.0)]);
    let watts = ask.qty(&[("kw", 1000.0), ("cv", CV), ("hp", 745.699_872), ("w", 1.0)]);
    let w = Work::new(
        "power_torque",
        ask.t("Potenza, coppia e giri", "Power, torque and speed"),
    )
    .step(
        ask.t("Formula", "Formula"),
        "P = C·ω, ω = 2π·n/60;  1 CV = 735.49875 W",
    );
    match (rpm, torque, watts) {
        (Some(n), Some(c), None) => {
            let p = c * 2.0 * std::f64::consts::PI * n / 60.0;
            Some(w.result(
                format!("P = {} kW = {} CV", fmt(p / 1000.0, 5), fmt(p / CV, 5)),
                json!({"kw": p / 1000.0, "cv": p / CV}),
            ))
        }
        (Some(n), None, Some(p)) => {
            let c = p / (2.0 * std::f64::consts::PI * n / 60.0);
            Some(w.result(format!("C = {} N·m", fmt(c, 5)), json!({"torque": c})))
        }
        (None, None, Some(p))
            if ask.has(&[
                "in cv",
                "to cv",
                "in kw",
                "to kw",
                "in hp",
                "to hp",
                "quanti cv",
                "quanti kw",
                "how many",
            ]) =>
        {
            Some(w.result(
                format!(
                    "{} kW = {} CV = {} hp",
                    fmt(p / 1000.0, 5),
                    fmt(p / CV, 5),
                    fmt(p / 745.699_872, 5)
                ),
                json!({"kw": p / 1000.0, "cv": p / CV, "hp": p / 745.699_872}),
            ))
        }
        _ => None,
    }
}

pub(crate) fn stopping(ask: &Ask) -> Option<Work> {
    if !ask.has(&[
        "frenata", "braking", "arresto", "stopping", "fermarsi", "to stop",
    ]) {
        return None;
    }
    let v = ask.qty(SPEED)?;
    let tr = ask
        .qty(&[("s", 1.0), ("secondi", 1.0), ("seconds", 1.0)])
        .unwrap_or(1.0);
    let (mu, road) = match ask.label(&["μ", "mu", "attrito"]) {
        Some(m) => (m, "given"),
        None => road_friction(&ask.low),
    };
    if mu <= 0.0 {
        return None;
    }
    let reaction = v * tr;
    let braking = v * v / (2.0 * mu * G0);
    let road_it = match road {
        "dry" => "asciutto",
        "wet" => "bagnato",
        "snow" => "neve",
        "ice" => "ghiaccio",
        _ => "dato",
    };
    Some(
        Work::new("stopping_distance", ask.t("Spazio di arresto", "Stopping distance"))
            .step(ask.t("Dati", "Data"), format!("v = {} km/h = {} m/s, {} = {} s, μ = {} ({})", fmt(v * 3.6, 4), fmt(v, 4), ask.t("tempo di reazione", "reaction time"), fmt(tr, 3), fmt(mu, 2), if ask.it { road_it } else { road }))
            .step(ask.t("Formule", "Formulas"), ask.t("reazione = v·t;  frenata = v²/(2·μ·g)", "reaction = v·t;  braking = v²/(2·μ·g)"))
            .step(ask.t("Parziali", "Parts"), format!("{} {} m + {} {} m", ask.t("reazione", "reaction"), fmt(reaction, 4), ask.t("frenata", "braking"), fmt(braking, 4)))
            .step(ask.t("Nota", "Note"), ask.t("μ tipico di pneumatici in buono stato; con mezzo carico, gomme usurate o discesa lo spazio aumenta", "typical μ for good tyres; a loaded vehicle, worn tyres or a downhill road make it longer"))
            .result(format!("{} {} m", ask.t("Spazio di arresto ≈", "Stopping distance ≈"), fmt(reaction + braking, 4)), json!({"reaction_m": reaction, "braking_m": braking, "total_m": reaction + braking})),
    )
}

pub(crate) fn hydraulic(ask: &Ask) -> Option<Work> {
    if !ask.has(&[
        "cilindro",
        "cylinder",
        "pistone",
        "piston",
        "idraulic",
        "hydraulic",
    ]) {
        return None;
    }
    let d = ask.qty(&[("mm", 0.001), ("cm", 0.01), ("m", 1.0)])?;
    let p = ask.qty(&[
        ("bar", 1e5),
        ("mpa", 1e6),
        ("kpa", 1e3),
        ("psi", 6894.757),
        ("pa", 1.0),
    ])?;
    let a = std::f64::consts::PI * d * d / 4.0;
    let f = p * a;
    Some(
        Work::new(
            "hydraulic_force",
            ask.t("Forza del cilindro idraulico", "Hydraulic cylinder force"),
        )
        .step(
            ask.t("Area", "Area"),
            format!("A = π·d²/4 = {} m² ({} cm²)", fmt(a, 5), fmt(a * 1e4, 5)),
        )
        .step(ask.t("Formula", "Formula"), "F = p·A")
        .step(
            ask.t("Nota", "Note"),
            ask.t(
                "forza teorica in spinta; in rientro conta l'area senza lo stelo",
                "theoretical push force; on retraction subtract the rod area",
            ),
        )
        .result(
            format!("F = {} kN (≈ {} kg)", fmt(f / 1000.0, 5), fmt(f / G0, 5)),
            json!({"newtons": f}),
        ),
    )
}

pub(crate) fn fuel(ask: &Ask) -> Option<Work> {
    if !ask.has(&[
        "autonomia",
        "range",
        "consumo",
        "consumption",
        "l/100",
        "km/l",
        "serbatoio",
        "tank",
    ]) {
        return None;
    }
    let per100 = ask.qty(&[("l/100km", 1.0), ("l/100 km", 1.0), ("l/100", 1.0)]);
    let kml = ask.qty(&[("km/l", 1.0), ("km al litro", 1.0)]);
    let tank = ask
        .qtys(&[("l", 1.0), ("litri", 1.0), ("liters", 1.0)])
        .into_iter()
        .last();
    let without_rate = re!(r"l\s*/\s*100\s*km|km\s*/\s*l").replace_all(&ask.low, " ");
    let dist = super::quantities(&without_rate, &[("km", 1.0)])
        .into_iter()
        .next();
    let l100 = per100.or_else(|| kml.map(|k| 100.0 / k))?;
    let w = Work::new(
        "fuel_range",
        ask.t("Consumi e autonomia", "Fuel use and range"),
    )
    .step(
        ask.t("Consumo", "Consumption"),
        format!("{} L/100 km = {} km/L", fmt(l100, 4), fmt(100.0 / l100, 4)),
    );
    if let Some(t) = tank.filter(|_| ask.has(&["autonomia", "range", "serbatoio", "tank"])) {
        let r = t / l100 * 100.0;
        return Some(
            w.step(
                ask.t("Formula", "Formula"),
                ask.t(
                    "autonomia = litri / consumo × 100",
                    "range = litres / consumption × 100",
                ),
            )
            .result(
                format!("{} {} km", ask.t("Autonomia ≈", "Range ≈"), fmt(r, 4)),
                json!({"range_km": r}),
            ),
        );
    }
    let d = dist?;
    let l = d * l100 / 100.0;
    Some(w.result(
        format!(
            "{} {} L",
            ask.t("Carburante per il viaggio ≈", "Fuel for the trip ≈"),
            fmt(l, 4)
        ),
        json!({"liters": l}),
    ))
}

// ───────────────────────────── space and Earth ─────────────────────────────

pub(crate) fn kepler(ask: &Ask) -> Option<Work> {
    if !ask.has(&["keplero", "kepler", "periodo orbitale", "orbital period"])
        || !ask.has(&[
            "au",
            "ua",
            "unità astronomic",
            "astronomical unit",
            "semiasse",
            "semi-major",
        ])
    {
        return None;
    }
    let a = ask.qty(&[
        ("au", 1.0),
        ("ua", 1.0),
        ("unità astronomiche", 1.0),
        ("astronomical units", 1.0),
    ])?;
    let t = a.powf(1.5);
    Some(
        Work::new(
            "kepler_third_law",
            ask.t("Terza legge di Keplero", "Kepler's third law"),
        )
        .step(
            ask.t("Legge", "Law"),
            ask.t(
                "T² = a³ (T in anni, a in UA, intorno al Sole)",
                "T² = a³ (T in years, a in AU, around the Sun)",
            ),
        )
        .result(
            format!(
                "T = {} {} ({} {})",
                fmt(t, 5),
                ask.t("anni", "years"),
                fmt(t * 365.256, 5),
                ask.t("giorni", "days")
            ),
            json!({"years": t}),
        ),
    )
}

pub(crate) fn escape(ask: &Ask) -> Option<Work> {
    if !ask.has(&["velocità di fuga", "escape velocity"]) {
        return None;
    }
    let m = ask.qty(&[("kg", 1.0)])?;
    let r = ask.qty(&[("km", 1000.0), ("m", 1.0)])?;
    let v = (2.0 * G * m / r).sqrt();
    let _ = planets();
    Some(
        Work::new(
            "escape_velocity",
            ask.t("Velocità di fuga", "Escape velocity"),
        )
        .step(
            ask.t("Formula", "Formula"),
            "v = √(2GM/r), G = 6.6743 × 10⁻¹¹ m³/(kg·s²)",
        )
        .result(
            format!("v = {} km/s", fmt(v / 1000.0, 5)),
            json!({"kms": v / 1000.0}),
        ),
    )
}

pub(crate) fn quake(ask: &Ask) -> Option<Work> {
    if !ask.has(&["magnitud"]) || !ask.has(&["terremot", "earthquake", "sism", "quake"]) {
        return None;
    }
    let mags: Vec<f64> = ask
        .numbers()
        .into_iter()
        .filter(|m| (0.0..=10.0).contains(m))
        .collect();
    let [a, b] = mags.as_slice() else { return None };
    let ratio = 10f64.powf(1.5 * (b - a).abs());
    let amp = 10f64.powf((b - a).abs());
    Some(
        Work::new(
            "quake_energy",
            ask.t("Magnitudo ed energia", "Magnitude and energy"),
        )
        .step(
            ask.t("Relazione", "Relation"),
            ask.t(
                "energia × 10^1,5 per ogni grado di magnitudo momento (Mw); ampiezza × 10",
                "energy × 10^1.5 per unit of moment magnitude (Mw); amplitude × 10",
            ),
        )
        .result(
            format!(
                "{} ≈ {}, {} {}",
                ask.t("energia", "energy"),
                fmt(ratio, 4),
                ask.t("ampiezza ×", "amplitude ×"),
                fmt(amp, 4)
            ),
            json!({"energy_ratio": ratio, "amplitude_ratio": amp}),
        ),
    )
}
