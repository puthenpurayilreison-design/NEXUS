//! Physics, electrical, mechanics, logistics, Earth science and astronomy formulas.
//! Every input is converted to SI units first; the result is given with its unit.
//!
//! What a tool says is shown as checked: when the question has something the formula leaves out (an angle, three phases, a slope), or
//! does not say which quantity is which, the tool says nothing and the model answers.

use super::data::{bodies_named, computing, material, road_friction};
use super::{Ask, Num, Units, Work, fmt, only};
use serde_json::json;

const G0: f64 = 9.80665; // m/s², standard gravity (exact)
const G: f64 = 6.6743e-11; // m³/(kg·s²), CODATA 2018
const CV: f64 = 735.49875; // W, metric horsepower (exact)
const HP: f64 = 745.699_872; // W, mechanical horsepower

const VOLT: Units = &[("kv", 1000.0), ("MV", 1e6), ("mv", 0.001), ("µv", 1e-6), ("v", 1.0), ("volt", 1.0), ("volts", 1.0)];
const AMP: Units = &[("kA", 1000.0), ("mA", 0.001), ("µA", 1e-6), ("A", 1.0), ("ampere", 1.0), ("amperes", 1.0), ("amp", 1.0), ("amps", 1.0), ("milliampere", 0.001)];
const OHM: Units = &[
    ("MΩ", 1e6),
    ("Mohm", 1e6),
    ("megaohm", 1e6),
    ("mω", 0.001),
    ("mohm", 0.001),
    ("milliohm", 0.001),
    ("kω", 1000.0),
    ("kohm", 1000.0),
    ("ω", 1.0),
    ("ohm", 1.0),
    ("ohms", 1.0),
    // The sign of the ohm that is not the Greek letter.
    ("M\u{2126}", 1e6),
    ("m\u{2126}", 0.001),
    ("k\u{2126}", 1000.0),
    ("K\u{2126}", 1000.0),
    ("\u{2126}", 1.0),
];
const FARAD: Units = &[("µf", 1e-6), ("uf", 1e-6), ("nf", 1e-9), ("pf", 1e-12), ("mf", 1e-3), ("f", 1.0)];
const WATT: Units = &[("GW", 1e9), ("MW", 1e6), ("kw", 1000.0), ("mw", 0.001), ("w", 1.0), ("watt", 1.0), ("watts", 1.0), ("kilowatt", 1000.0)];
const LEN: Units = &[("km", 1000.0), ("m", 1.0), ("cm", 0.01), ("mm", 0.001), ("metri", 1.0), ("metro", 1.0), ("meters", 1.0), ("metres", 1.0), ("chilometri", 1000.0)];
const SECONDS: Units = &[("s", 1.0), ("sec", 1.0), ("secondi", 1.0), ("secondo", 1.0), ("seconds", 1.0), ("second", 1.0), ("ms", 0.001)];
const TIME: Units = &[
    ("s", 1.0),
    ("sec", 1.0),
    ("secondi", 1.0),
    ("secondo", 1.0),
    ("seconds", 1.0),
    ("second", 1.0),
    ("ms", 0.001),
    ("min", 60.0),
    ("minuti", 60.0),
    ("minuto", 60.0),
    ("minutes", 60.0),
    ("h", 3600.0),
    ("ore", 3600.0),
    ("hours", 3600.0),
];
const SPEED: Units = &[
    ("km/h", 1.0 / 3.6),
    ("kmh", 1.0 / 3.6),
    ("chilometri all'ora", 1.0 / 3.6),
    ("chilometri orari", 1.0 / 3.6),
    ("m/s", 1.0),
    ("metri al secondo", 1.0),
    ("nodi", 0.514_444),
    ("knots", 0.514_444),
    ("mph", 0.447_04),
];
const ACC: Units = &[("m/s^2", 1.0), ("m/s²", 1.0), ("m/s2", 1.0), ("m/s/s", 1.0)];
const MASS: Units = &[("kg", 1.0), ("g", 0.001), ("t", 1000.0), ("tonnellate", 1000.0), ("tonnellata", 1000.0), ("tonnes", 1000.0), ("chili", 1.0), ("grammi", 0.001), ("grams", 0.001)];
const FREQ: Units = &[("mHz", 1e-3), ("hz", 1.0), ("khz", 1e3), ("mhz", 1e6), ("ghz", 1e9), ("thz", 1e12)];
const CELSIUS: Units = &[("°c", 1.0), ("° c", 1.0), ("gradi", 1.0), ("degrees", 1.0), ("°", 1.0), ("C", 1.0)];
const RPM: Units = &[("giri/min", 1.0), ("giri al minuto", 1.0), ("rpm", 1.0), ("giri", 1.0)];
const TORQUE: Units = &[("nm", 1.0), ("n·m", 1.0), ("n m", 1.0), ("n*m", 1.0)];
const BORE: Units = &[("mm", 0.001), ("cm", 0.01), ("m", 1.0)];

/// The gravity where the question is set: that of a planet or a moon it names, or the standard one. "Arriva a terra" is no place.
fn gravity_here(ask: &Ask) -> Option<f64> {
    let others: Vec<f64> = bodies_named(&ask.low).filter(|b| b["key"] != "earth").filter_map(|b| b["gravity"].as_f64()).collect();
    match others.as_slice() {
        [] => Some(G0),
        [g] => Some(*g),
        _ => None,
    }
}

// ───────────────────────────── electrical ─────────────────────────────

pub(crate) fn ohm(ask: &Ask) -> Option<Work> {
    if !ask.has(&["ohm", "tension", "voltage", "corrent", "current", "potenz", "power", "resisten", "resistance"]) {
        return None;
    }
    // Several parts, or parts and mains that do not follow V = R·I alone.
    if ask.has(&[
        "serie", "series", "parallel", "codice colori", "color code", "colour code", "trifas", "three-phase", "three phase", "impeden", "impedance", "reattan", "reactance", "indutt", "inductor",
        "inductance", "condensator", "capacitor", "trasformator", "transformer", "transistor", "diod", "cos φ", "cosφ", "cosfi", "cos fi", "cos phi", "fattore di potenza", "power factor", "rendimento",
        "efficien", "motor", "resistività", "resistivity",
    ]) || ask.word(&["led", "zener"])
    {
        return None;
    }
    let (v, i, r, p) = (ask.qty(VOLT), ask.qty(AMP), ask.qty(OHM), ask.qty(WATT));
    if [v, i, r, p].iter().filter(|x| x.is_some()).count() != 2 {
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
    if ![v, i, r, p].iter().all(|x| x.is_finite()) {
        return None;
    }
    let w = Work::new("ohm_law", ask.t("Legge di Ohm e potenza", "Ohm's law and power"))
        .step(ask.t("Leggi", "Laws"), "V = R·I,  P = V·I = R·I² = V²/R")
        .step(ask.t("Controllo", "Check"), format!("V·I = {} W", fmt(v * i, 6)));
    Some(w.result(
        format!("V = {} V, I = {} A, R = {} Ω, P = {} W", fmt(v, 5), fmt(i, 5), fmt(r, 5), fmt(p, 5)),
        json!({"volts": v, "amps": i, "ohms": r, "watts": p}),
    ))
}

/// "2 resistenze", "tre resistori", "four capacitors": how many of the same.
fn how_many_parts(ask: &Ask) -> Option<usize> {
    let c = re!(r"(?:^|\W)(\d{1,2}|due|tre|quattro|cinque|sei|sette|otto|nove|dieci|two|three|four|five|six|seven|eight|nine|ten)\s+(?:\w+\s+)?(?:resist|condensator|capacitor|lampad|lamp|bulb)").captures(&ask.low)?;
    let word = c.get(1)?.as_str();
    word.parse().ok().or_else(|| {
        let it = ["due", "tre", "quattro", "cinque", "sei", "sette", "otto", "nove", "dieci"];
        let en = ["two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
        it.iter().position(|w| *w == word).or_else(|| en.iter().position(|w| *w == word)).map(|i| i + 2)
    })
}

pub(crate) fn resistors(ask: &Ask) -> Option<Work> {
    let series = ask.has(&["serie", "series"]);
    let parallel = ask.has(&["parallel"]);
    if series == parallel || !ask.has(&["resist", "ohm", "ω", "\u{2126}", "condensator", "capacitor"]) {
        return None;
    }
    let caps = ask.has(&["condensator", "capacitor"]);
    if caps && ask.has(&["resist", "ohm"]) {
        return None;
    }
    let units = if caps { FARAD } else { OHM };
    let mut vals = ask.list(units);
    if vals.is_empty() {
        vals = ask.bare();
        // How many there are is not one of them.
        if vals.len() > 2 && how_many_parts(ask).is_some_and(|n| n == vals.len() - 1 && vals[0] == n as f64) {
            vals.remove(0);
        }
    }
    match (how_many_parts(ask), vals.as_slice()) {
        (Some(n), [one]) if (2..=12).contains(&n) => vals = vec![*one; n],
        (Some(n), all) if n != all.len() => return None,
        _ => {}
    }
    if vals.len() < 2 || vals.len() > 12 {
        return None;
    }
    if vals.iter().any(|v| *v <= 0.0) {
        return Some(
            Work::new("resistor_network", ask.t("Rete di componenti", "Component network")).fail(ask.t("I valori devono essere positivi", "Values must be positive")),
        );
    }
    let sum: f64 = vals.iter().sum();
    let inv: f64 = vals.iter().map(|v| 1.0 / v).sum();
    // Capacitors combine the other way round.
    let total = if series ^ caps { sum } else { 1.0 / inv };
    let (name, unit, rule) = match (caps, series) {
        (true, true) => ("C", "F", "1/C = Σ 1/Cᵢ"),
        (true, false) => ("C", "F", "C = Σ Cᵢ"),
        (false, true) => ("R", "Ω", "R = Σ Rᵢ"),
        (false, false) => ("R", "Ω", "1/R = Σ 1/Rᵢ"),
    };
    let list: Vec<String> = vals.iter().map(|v| fmt(*v, 6)).collect();
    Some(
        Work::new("resistor_network", ask.t("Componenti in serie o parallelo", "Series or parallel components"))
            .step(ask.t("Valori", "Values"), format!("{} {unit}", list.join(", ")))
            .step(ask.t("Regola", "Rule"), rule)
            .result(format!("{name} = {} {unit}", fmt(total, 6)), json!({"total": total, "unit": unit})),
    )
}

pub(crate) fn color_code(ask: &Ask) -> Option<Work> {
    let code = ask.has(&["codice colori", "codice dei colori", "color code", "colour code"]);
    let part = ask.has(&["resist", "ohm", "ω"]);
    // "Una bandiera a bande", "il codice colori HTML di…": other colours.
    if !(code || part && ask.word(&["bande", "bands", "anelli", "rings"])) || ask.word(&["html", "css", "rgb", "hex", "esadecimale", "bandiera", "flag"]) {
        return None;
    }
    let table = &computing()["resistor_colors"];
    let digits = table["digits"].as_array()?;
    let mut colors: Vec<(usize, &str)> = Vec::new(); // (digit or 10/11 for gold/silver, english name)
    for w in ask.low.split(|c: char| !c.is_alphanumeric()) {
        let w = match w {
            "arancio" => "arancione",
            "gray" => "grey",
            "bruno" => "marrone",
            "purple" => "violet",
            w => w,
        };
        if let Some(d) = digits.iter().position(|d| d.as_array().is_some_and(|n| n.iter().any(|x| x == w))) {
            colors.push((d, digits[d][1].as_str()?));
        } else if w == "oro" || w == "gold" {
            colors.push((10, "gold"));
        } else if w == "argento" || w == "silver" {
            colors.push((11, "silver"));
        }
    }
    if !(3..=5).contains(&colors.len()) || !part && colors.len() == 3 && !code {
        return None;
    }
    let (sig, mult, tol) = match colors.len() {
        3 => (&colors[..2], colors[2], None),
        4 => (&colors[..2], colors[2], Some(colors[3])),
        _ => (&colors[..3], colors[3], Some(colors[4])),
    };
    let w = Work::new("resistor_color", ask.t("Codice colori del resistore", "Resistor colour code"));
    if sig.iter().any(|(d, _)| *d > 9) {
        return Some(w.fail(ask.t("Oro e argento non sono cifre: controlla l'ordine delle bande", "Gold and silver are not digits: check the band order")));
    }
    let base: f64 = sig.iter().fold(0.0, |acc, (d, _)| acc * 10.0 + *d as f64);
    let m = match mult.0 {
        10 => 0.1,
        11 => 0.01,
        d => 10f64.powi(d as i32),
    };
    let ohms = base * m;
    let tol_pct = match tol {
        None => 20.0,
        Some((_, name)) => match table["tolerance"][name].as_f64() {
            Some(t) => t,
            None => return Some(w.fail(ask.t("L'ultima banda non è una tolleranza: controlla l'ordine delle bande", "The last band is no tolerance: check the band order"))),
        },
    };
    let shown = if ohms >= 1e6 {
        format!("{} MΩ", fmt(ohms / 1e6, 4))
    } else if ohms >= 1e3 {
        format!("{} kΩ", fmt(ohms / 1e3, 4))
    } else {
        format!("{} Ω", fmt(ohms, 4))
    };
    Some(
        w.step(ask.t("Bande", "Bands"), colors.iter().map(|c| c.1).collect::<Vec<_>>().join(" – "))
            .step(ask.t("Lettura", "Reading"), format!("{} × {}", fmt(base, 4), fmt(m, 4)))
            .step(ask.t("Norma", "Standard"), table["source"].as_str()?)
            .result(format!("{shown} ±{}%", fmt(tol_pct, 3)), json!({"ohms": ohms, "tolerance_pct": tol_pct})),
    )
}

// ───────────────────────────── mechanics of motion ─────────────────────────────

/// What is known of a motion with a constant acceleration, in SI units.
#[derive(Clone, Copy, Default)]
struct Motion {
    v0: Option<f64>,
    v: Option<f64>,
    a: Option<f64>,
    t: Option<f64>,
    s: Option<f64>,
}

impl Motion {
    fn read(ask: &Ask) -> Self {
        let slower = ask.has(&["deceler", "rallent", "frena", "frenata", "brak", "slows"]);
        let stops = ask.has(&["si ferma", "fermarsi", "fino a ferma", "arrestarsi", "si arresta", "comes to rest", "to a stop", "until it stops", "come to rest", "to stop"])
            || slower && ask.has(&["spazio di frenata", "spazio di arresto", "distanza di frenata", "distanza di arresto", "braking distance", "stopping distance"]);
        let from_rest = ask.has(&["da ferm", "from rest", "from a standstill"]);
        let mut m = Motion {
            v0: ask.label(&["v0", "v₀", "vi", "u"], SPEED),
            v: ask.label(&["vf", "v"], SPEED),
            a: ask.label(&["a"], ACC).or_else(|| ask.qty(ACC)),
            t: ask.label(&["t"], TIME).or_else(|| ask.qty(TIME)),
            s: ask.label(&["s", "d", "x"], LEN).or_else(|| ask.qty(LEN)),
        };
        if m.v0.is_none() && m.v.is_none() {
            if let Some((first, last)) = ask.range(SPEED) {
                (m.v0, m.v) = (Some(first), Some(last));
            } else if let [one] = ask.quantities(SPEED).as_slice() {
                // "raggiunge i 30 m/s", "fino a 100 km/h": the speed at the end. Any other is the one at the start.
                let reached = re!(r"(?:raggiung\w+|arriva\w*|fino|tocca\w*|reach\w*|up)\s+(?:la\s+velocità\s+di|una\s+velocità\s+di|a\s+speed\s+of|a|ai|i|to)?\s*$").is_match(&ask.low[..one.at]);
                if reached || from_rest {
                    m.v = Some(one.v);
                } else {
                    m.v0 = Some(one.v);
                }
            }
        }
        if from_rest {
            m.v0 = m.v0.or(Some(0.0));
        }
        if stops {
            m.v = m.v.or(Some(0.0));
        }
        if slower {
            m.a = m.a.map(|a| -a.abs());
        }
        m
    }

    fn known(&self) -> usize {
        [self.v0, self.v, self.a, self.t, self.s].iter().filter(|x| x.is_some()).count()
    }

    /// Everything from three of the five. None when they do not give one motion.
    fn solve(mut self) -> Option<[f64; 5]> {
        let given = self;
        for _ in 0..3 {
            let Motion { v0, v, a, t, s } = self;
            self.v = v.or_else(|| match (v0, a, t, s) {
                (Some(u), Some(a), Some(t), _) => Some(u + a * t),
                (Some(u), None, Some(t), Some(s)) if t != 0.0 => Some(2.0 * s / t - u),
                (Some(u), Some(a), None, Some(s)) => Some(u * u + 2.0 * a * s).filter(|q| *q >= 0.0).map(f64::sqrt),
                _ => None,
            });
            self.v0 = v0.or_else(|| match (v, a, t, s) {
                (Some(v), Some(a), Some(t), _) => Some(v - a * t),
                (Some(v), None, Some(t), Some(s)) if t != 0.0 => Some(2.0 * s / t - v),
                (Some(v), Some(a), None, Some(s)) => Some(v * v - 2.0 * a * s).filter(|q| *q >= 0.0).map(f64::sqrt),
                (None, Some(a), Some(t), Some(s)) if t != 0.0 => Some(s / t - 0.5 * a * t),
                _ => None,
            });
            self.a = a.or_else(|| match (v0, v, t, s) {
                (Some(u), Some(v), Some(t), _) if t != 0.0 => Some((v - u) / t),
                (Some(u), Some(v), None, Some(s)) if s != 0.0 => Some((v * v - u * u) / (2.0 * s)),
                _ => None,
            });
            self.t = t.or_else(|| match (v0, v, a, s) {
                (Some(u), Some(v), Some(a), _) if a != 0.0 => Some((v - u) / a),
                (Some(u), Some(v), _, Some(s)) if u + v != 0.0 => Some(2.0 * s / (u + v)),
                _ => None,
            });
            self.s = s.or_else(|| match (v0, v, a, t) {
                (Some(u), Some(v), _, Some(t)) => Some((u + v) / 2.0 * t),
                (Some(u), None, Some(a), Some(t)) => Some(u * t + 0.5 * a * t * t),
                _ => None,
            });
        }
        let all = [self.v0?, self.v?, self.a?, self.t?, self.s?];
        let [u, v, a, t, s] = all;
        let near = |x: f64, y: f64| (x - y).abs() <= 1e-3 * (1.0 + x.abs().max(y.abs()));
        // Four given values can contradict each other.
        let agrees = near(v, u + a * t) && near(s, (u + v) / 2.0 * t);
        (given.known() == 3 || agrees).then_some(all).filter(|x| x.iter().all(|n| n.is_finite()))
    }
}

pub(crate) fn kinematics(ask: &Ask) -> Option<Work> {
    if !ask.has(&["moto uniformemente", "uniformly accelerated", "acceler", "deceler", "suvat"]) && !ask.word(&["v0", "v₀"]) {
        return None;
    }
    if ask.has(&["circolar", "circular", "proiettil", "projectile", "angolar", "angular", "attrito", "friction", "piano inclinat", "inclined"]) {
        return None;
    }
    let motion = Motion::read(ask);
    if motion.known() < 3 {
        return None;
    }
    let [v0, v, a, t, s] = motion.solve()?;
    let w = Work::new("kinematics", ask.t("Moto uniformemente accelerato", "Uniformly accelerated motion"));
    if t < 0.0 {
        return Some(w.fail(ask.t("Dati incoerenti: il tempo risulta negativo", "Inconsistent data: time comes out negative")));
    }
    Some(
        w.step(ask.t("Equazioni", "Equations"), "v = v₀ + a·t,  s = v₀·t + ½·a·t²,  v² = v₀² + 2·a·s")
            .step(ask.t("Controllo", "Check"), format!("v² − v₀² = {} ≈ 2as = {}", fmt(v * v - v0 * v0, 5), fmt(2.0 * a * s, 5)))
            .result(
                format!("v₀ = {} m/s, v = {} m/s, a = {} m/s², t = {} s, s = {} m", fmt(v0, 5), fmt(v, 5), fmt(a, 5), fmt(t, 5), fmt(s, 5)),
                json!({"v0": v0, "v": v, "a": a, "t": t, "s": s}),
            ),
    )
}

pub(crate) fn free_fall(ask: &Ask) -> Option<Work> {
    if !ask.has(&["caduta libera", "free fall", "cade da", "falls from", "lasciato cadere", "lasciata cadere", "dropped from"]) {
        return None;
    }
    // Thrown, or held back by the air: other formulas.
    if ask.has(&["lancia", "thrown", "velocità iniziale", "initial velocity", "initial speed", "paracadut", "parachut", "attrito dell'aria", "air resistance", "rimbalz", "bounc"]) || ask.qty(SPEED).is_some() {
        return None;
    }
    let g = gravity_here(ask)?;
    let w = Work::new("free_fall", ask.t("Caduta libera (senza attrito dell'aria)", "Free fall (no air resistance)")).step("g", format!("{} m/s²", fmt(g, 6)));
    match (ask.qty(LEN), ask.qty(TIME)) {
        (Some(h), None) if h > 0.0 => {
            let t = (2.0 * h / g).sqrt();
            let v = g * t;
            Some(w.step(ask.t("Formule", "Formulas"), "t = √(2h/g),  v = g·t").result(
                format!("t = {} s, v = {} m/s ({} km/h)", fmt(t, 4), fmt(v, 4), fmt(v * 3.6, 4)),
                json!({"t": t, "v": v}),
            ))
        }
        (None, Some(t)) if t > 0.0 => {
            let h = 0.5 * g * t * t;
            Some(w.step(ask.t("Formule", "Formulas"), "h = ½·g·t²,  v = g·t").result(format!("h = {} m, v = {} m/s", fmt(h, 4), fmt(g * t, 4)), json!({"h": h, "v": g * t})))
        }
        _ => None,
    }
}

pub(crate) fn energy(ask: &Ask) -> Option<Work> {
    let kinetic = ask.has(&["energia cinetica", "kinetic energy"]);
    let potential = ask.has(&["energia potenziale", "potential energy"]);
    let work = ask.word(&["lavoro", "work"]) && ask.word(&["forza", "force"]);
    if !(kinetic || potential || work) || kinetic && potential {
        return None;
    }
    if ask.has(&["rotazion", "rotation", "relativ", "elastic", "molla", "spring", "elettric", "electric", "chimic", "chemical", "nuclear"]) {
        return None;
    }
    let w = Work::new("mechanical_energy", ask.t("Energia meccanica", "Mechanical energy"));
    if kinetic {
        let (m, v) = (ask.qty(MASS)?, ask.qty(SPEED)?);
        let e = 0.5 * m * v * v;
        return Some(
            w.step(ask.t("Formula", "Formula"), "Eₖ = ½·m·v²")
                .step(ask.t("Calcolo", "Calculation"), format!("½ · {} kg · ({} m/s)²", fmt(m, 5), fmt(v, 5)))
                .result(format!("Eₖ = {} J", fmt(e, 5)), json!({"joules": e})),
        );
    }
    if potential {
        let (m, h, g) = (ask.qty(MASS)?, ask.qty(LEN)?, gravity_here(ask)?);
        let e = m * g * h;
        return Some(
            w.step(ask.t("Formula", "Formula"), "Eₚ = m·g·h")
                .step(ask.t("Calcolo", "Calculation"), format!("{} kg · {} m/s² · {} m", fmt(m, 5), fmt(g, 6), fmt(h, 5)))
                .result(format!("Eₚ = {} J", fmt(e, 5)), json!({"joules": e})),
        );
    }
    if ask.has(&["angolo", "angle", "inclinat", "inclined", "attrito", "friction", "°"]) || ask.word(&["gradi", "degrees"]) {
        return None;
    }
    let (f, d) = (ask.qty(&[("kn", 1000.0), ("n", 1.0), ("newton", 1.0), ("newtons", 1.0)])?, ask.qty(LEN)?);
    let e = f * d;
    Some(
        w.step(ask.t("Formula", "Formula"), ask.t("L = F·s (forza parallela allo spostamento)", "W = F·d (force along the displacement)"))
            .result(format!("{} = {} J", ask.t("L", "W"), fmt(e, 5)), json!({"joules": e})),
    )
}

pub(crate) fn wave(ask: &Ask) -> Option<Work> {
    let (asks_length, asks_rate) = (ask.has(&["lunghezza d'onda", "lunghezza d’onda", "wavelength", "λ"]), ask.has(&["frequenz", "frequency"]));
    let sound = ask.word(&["suono", "suoni", "sound", "sonora", "sonore", "acustica"]);
    let light = ask.word(&["luce", "light", "radio", "laser", "microonde", "microwave", "raggi x", "x-ray"]) || ask.has(&["elettromagnetic", "electromagnetic"]);
    if !(asks_length || asks_rate) || !(sound || light || ask.word(&["onda", "onde", "wave", "waves"])) {
        return None;
    }
    let f = ask.qty(FREQ);
    let l = ask.qty(&[("nm", 1e-9), ("µm", 1e-6), ("mm", 0.001), ("cm", 0.01), ("km", 1000.0), ("m", 1.0), ("metri", 1.0), ("meters", 1.0)]);
    // In water, in glass, in a fibre: another speed, that the question has to give.
    let elsewhere = ask.word(&["acqua", "water", "acciaio", "steel", "vetro", "glass", "elio", "helium", "fibra", "fiber", "fibre", "ghiaccio", "ice", "diamante", "diamond", "indice", "index", "corda", "string"]);
    let (c, note) = match ask.qty(SPEED) {
        Some(v) => (Some(v), ""),
        None if elsewhere => (None, ""),
        None if sound => (Some(343.0), ask.t(" (aria, 20 °C)", " (air, 20 °C)")),
        None if light => (Some(299_792_458.0), ask.t(" (nel vuoto)", " (in vacuum)")),
        None => (None, ""),
    };
    let w = Work::new("wave", ask.t("Onde", "Waves")).step(ask.t("Relazione", "Relation"), "v = λ·f");
    let speed = |w: Work, c: f64| w.step("v", format!("{} m/s{note}", fmt(c, 9)));
    match (f.filter(|f| *f > 0.0), l.filter(|l| *l > 0.0), c) {
        (Some(f), None, Some(c)) if asks_length => Some(speed(w, c).result(format!("λ = {} m", fmt(c / f, 5)), json!({"wavelength": c / f}))),
        (None, Some(l), Some(c)) if asks_rate => Some(speed(w, c).result(format!("f = {} Hz", fmt(c / l, 5)), json!({"frequency": c / l}))),
        (Some(f), Some(l), None) if ask.has(&["velocità", "speed", "veloc", "fast"]) => Some(w.result(format!("v = {} m/s", fmt(f * l, 5)), json!({"speed": f * l}))),
        _ => None,
    }
}

pub(crate) fn lens(ask: &Ask) -> Option<Work> {
    if !ask.word(&["lente", "lenti", "lens", "lenses"]) {
        return None;
    }
    const CM: Units = &[("mm", 0.1), ("cm", 1.0), ("m", 100.0), ("metri", 100.0)];
    let (f, p, q) = (ask.labelled(&["f"], CM), ask.labelled(&["p", "do", "u"], CM), ask.labelled(&["q", "di", "v"], CM));
    // Two with their unit and one without: which one it has is a guess.
    let written: Vec<bool> = [f, p, q].iter().flatten().map(|(_, unit)| *unit).collect();
    if written.iter().any(|u| *u != written[0]) {
        return None;
    }
    let unit = if written.first() == Some(&true) { " cm" } else { "" };
    let (mut f, p, q) = (f.map(|x| x.0), p.map(|x| x.0), q.map(|x| x.0));
    if ask.has(&["diverg", "concav"]) {
        f = f.map(|f| -f.abs());
    }
    let w = Work::new("thin_lens", ask.t("Lente sottile", "Thin lens")).step(ask.t("Equazione", "Equation"), "1/f = 1/p + 1/q,  G = −q/p");
    let (f, p, q) = match (f, p, q) {
        (Some(f), Some(p), None) => (f, p, 1.0 / (1.0 / f - 1.0 / p)),
        (Some(f), None, Some(q)) => (f, 1.0 / (1.0 / f - 1.0 / q), q),
        (None, Some(p), Some(q)) => (1.0 / (1.0 / p + 1.0 / q), p, q),
        _ => return None,
    };
    if !q.is_finite() {
        return Some(w.result(ask.t("Oggetto nel fuoco: immagine all'infinito", "Object at the focal point: image at infinity"), json!({"q": null})));
    }
    let g = -q / p;
    let kind = match (q > 0.0, p > 0.0) {
        (true, _) => ask.t("reale, capovolta", "real, inverted"),
        _ => ask.t("virtuale, dritta", "virtual, upright"),
    };
    Some(w.result(
        format!("f = {}{unit}, p = {}{unit}, q = {}{unit}, G = {} ({kind})", fmt(f, 5), fmt(p, 5), fmt(q, 5), fmt(g, 4)),
        json!({"f": f, "p": p, "q": q, "magnification": g}),
    ))
}

pub(crate) fn heat(ask: &Ask) -> Option<Work> {
    if !ask.has(&["calore", "riscald", "scaldar", "raffredd", "energia per"]) && !ask.word(&["heat", "heats", "warm", "cool"]) {
        return None;
    }
    // Melting and boiling take heat of their own, and the freezer is colder than water stays water.
    if ask.has(&["fusion", "fonder", "scioglier", "melt", "evapor", "vapor", "steam", "bollir", "ebollizion", "boiling", "ghiaccio", "congel", "freez", "fahrenheit", "°f", "calore latente", "latent"]) || ask.word(&["ice"]) {
        return None;
    }
    let mat = material(&ask.low)?;
    let m = ask.qty(MASS).or_else(|| ask.qty(&[("l", 1.0), ("litri", 1.0), ("litro", 1.0), ("liters", 1.0), ("litres", 1.0), ("ml", 0.001)]).filter(|_| mat["key"] == "water"))?;
    let c = mat["specific_heat"].as_f64()?;
    let by = re!(r"(?:di|by|of)\s+$");
    let temps = ask.quantities(CELSIUS);
    let (dt, ends) = match (ask.range(CELSIUS), temps.as_slice()) {
        (Some((a, b)), _) => (b - a, vec![a, b]),
        (None, [a, b]) => (b.v - a.v, vec![a.v, b.v]),
        (None, [d]) if by.is_match(&ask.low[..d.at]) => (if ask.has(&["raffredd"]) || ask.word(&["cool"]) { -d.v.abs() } else { d.v }, vec![]),
        _ => return None,
    };
    if mat["key"] == "water" && ends.iter().any(|t| !(0.0..=100.0).contains(t)) {
        return None;
    }
    let q = m * c * dt;
    let name = mat["names"][if ask.it { 0 } else { 1 }].as_str()?;
    Some(
        Work::new("heat", ask.t("Calore sensibile", "Sensible heat"))
            .step(ask.t("Formula", "Formula"), "Q = m·c·ΔT")
            .step(ask.t("Dati", "Data"), format!("m = {} kg, c({name}) = {} J/(kg·K), ΔT = {} K", fmt(m, 5), fmt(c, 5), fmt(dt, 5)))
            .step(ask.t("Ipotesi", "Assumption"), ask.t("nessun cambiamento di stato, nessuna dispersione", "no change of state, no losses"))
            .result(format!("Q = {} J ({} kJ, {} kWh)", fmt(q, 5), fmt(q / 1000.0, 5), fmt(q / 3.6e6, 4)), json!({"joules": q})),
    )
}

// ───────────────────────────── machines ─────────────────────────────

pub(crate) fn gears(ask: &Ask) -> Option<Work> {
    let pulleys = ask.has(&["puleg", "pulley"]);
    if !(pulleys || ask.has(&["ingranagg", "gear", "rapporto di trasmissione", "ruota dentata", "ruote dentate", "pignone", "sprocket"])) {
        return None;
    }
    const TEETH: Units = &[("denti", 1.0), ("dente", 1.0), ("teeth", 1.0), ("tooth", 1.0)];
    let mut sizes: Vec<Num> = ask.quantities(TEETH);
    if sizes.is_empty() && pulleys {
        sizes = ask.quantities(BORE);
    }
    let [mut drive, mut driven] = sizes[..] else { return None };
    // "Condotta 60 denti e motrice 20": the one that is driven can come first. Its name is before its size, or after it ("40 denti motore").
    let names: Vec<(usize, bool)> = re!(r"(condott|driven|moss[ao])|motric|motor|driver|driving|conduttr")
        .captures_iter(&ask.low)
        .filter_map(|c| Some((c.get(0)?.start(), c.get(1).is_some())))
        .collect();
    let of = |from: usize, to: usize| names.iter().find(|(at, _)| (from..to).contains(at)).map(|(_, is_driven)| *is_driven);
    let first_is_driven = names.iter().rev().find(|(at, _)| *at < drive.at).map(|(_, d)| *d).or_else(|| of(drive.end, driven.at)).or_else(|| of(driven.end, ask.low.len()).map(|d| !d));
    if first_is_driven == Some(true) {
        std::mem::swap(&mut drive, &mut driven);
    }
    let (drive, driven) = (drive.v, driven.v);
    if drive <= 0.0 || driven <= 0.0 {
        return None;
    }
    let ratio = driven / drive;
    let mut data = json!({"ratio": ratio});
    let mut summary = format!("i = {}:1", fmt(ratio, 4));
    if let Some(n) = ask.qty(RPM) {
        data["output_rpm"] = json!(n / ratio);
        summary.push_str(&format!(", {} {} rpm", ask.t("uscita", "output"), fmt(n / ratio, 5)));
    }
    if let Some(c) = ask.qty(TORQUE) {
        data["output_torque"] = json!(c * ratio);
        summary.push_str(&format!(", {} {} N·m", ask.t("coppia in uscita", "output torque"), fmt(c * ratio, 5)));
    }
    Some(
        Work::new("gear_ratio", ask.t("Rapporto di trasmissione", "Gear ratio"))
            .step(ask.t("Formula", "Formula"), ask.t("i = Z condotta / Z motrice (o diametri delle pulegge)", "i = driven / driver (teeth or pulley diameters)"))
            .step(
                "i",
                format!("{} ({}) / {} ({}) = {}", fmt(driven, 5), ask.t("condotta", "driven"), fmt(drive, 5), ask.t("motrice", "driver"), fmt(ratio, 5)),
            )
            .step(ask.t("Ipotesi", "Assumption"), ask.t("rendimento 100%: nella realtà un po' meno coppia", "100% efficiency: a little less torque in practice"))
            .result(summary, data),
    )
}

pub(crate) fn power_torque(ask: &Ask) -> Option<Work> {
    if !ask.has(&["coppia", "torque", "cavalli", "horsepower", "kw"]) && !ask.word(&["cv", "hp"]) {
        return None;
    }
    if ask.has(&["ingranagg", "gear", "puleg", "pulley", "rendimento", "efficien"]) {
        return None;
    }
    const POWER: Units = &[("MW", 1e6), ("kw", 1000.0), ("cv", CV), ("cavalli", CV), ("hp", HP), ("horsepower", HP), ("w", 1.0), ("watt", 1.0)];
    let w = Work::new("power_torque", ask.t("Potenza, coppia e giri", "Power, torque and speed")).step(ask.t("Formula", "Formula"), "P = C·ω, ω = 2π·n/60;  1 CV = 735.49875 W");
    let omega = |n: f64| 2.0 * std::f64::consts::PI * n / 60.0;
    match (ask.qty(RPM), ask.qty(TORQUE), ask.qty(POWER)) {
        (Some(n), Some(c), None) if n > 0.0 => {
            let p = c * omega(n);
            Some(w.result(format!("P = {} kW = {} CV", fmt(p / 1000.0, 5), fmt(p / CV, 5)), json!({"kw": p / 1000.0, "cv": p / CV})))
        }
        (Some(n), None, Some(p)) if n > 0.0 => {
            let c = p / omega(n);
            Some(w.result(format!("C = {} N·m", fmt(c, 5)), json!({"torque": c})))
        }
        (None, None, Some(p)) if re!(r"(?:^|\W)(?:in|to|quanti|quante|how many)\s+(?:cv|kw|hp|cavalli|horsepower|kilowatt|watt)(?:\W|$)").is_match(&ask.low) && ask.quantities(POWER).len() == 1 => Some(w.result(
            format!("{} kW = {} CV = {} hp", fmt(p / 1000.0, 5), fmt(p / CV, 5), fmt(p / HP, 5)),
            json!({"kw": p / 1000.0, "cv": p / CV, "hp": p / HP}),
        )),
        _ => None,
    }
}

pub(crate) fn stopping(ask: &Ask) -> Option<Work> {
    let asks_stopping = ask.has(&["arresto", "stopping"]);
    if !asks_stopping && !ask.has(&["frenata", "braking", "per fermarsi", "spazio per ferma", "to stop"]) {
        return None;
    }
    // How long it takes, a braking that is given, a slope: other sums (the first two are those of `kinematics`).
    if ask.qty(ACC).is_some() || ask.qty(LEN).is_some() || ask.has(&["deceler", "pendenza", "slope", "discesa", "downhill", "in salita", "uphill"]) {
        return None;
    }
    let v = ask.qty(SPEED)?;
    let reaction_given = ask.has(&["reazion", "reaction"]);
    let tr = match (ask.qty(SECONDS), reaction_given) {
        (Some(t), true) => t,
        (None, _) => 1.0,
        (Some(_), false) => return None,
    };
    let given = ask.label(&["μ", "mu", "attrito"], &[]).or_else(|| ask.after_bare(&["attrito", "friction", "aderenza"]));
    let (mu, road) = match given {
        Some(m) if m > 0.0 && m <= 1.5 => (m, "given"),
        Some(_) => return None,
        None => road_friction(ask),
    };
    let reaction = v * tr;
    let braking = v * v / (2.0 * mu * G0);
    let total = reaction + braking;
    let road = match (road, ask.it) {
        ("dry", true) => "asciutto",
        ("wet", true) => "bagnato",
        ("snow", true) => "neve",
        ("ice", true) => "ghiaccio",
        (_, true) => "dato",
        (r, false) => r,
    };
    let (r, b, all) = (fmt(reaction, 4), fmt(braking, 4), fmt(total, 4));
    let summary = if asks_stopping {
        format!("{} {all} m ({} {r} m + {} {b} m)", ask.t("Spazio di arresto ≈", "Stopping distance ≈"), ask.t("reazione", "reaction"), ask.t("frenata", "braking"))
    } else {
        format!("{} {b} m ({} {r} m {} {all} m)", ask.t("Spazio di frenata ≈", "Braking distance ≈"), ask.t("con i", "with the"), ask.t("di reazione: arresto in", "of reaction: it stops in"))
    };
    Some(
        Work::new("stopping_distance", ask.t("Spazio di frenata e di arresto", "Braking and stopping distance"))
            .step(
                ask.t("Dati", "Data"),
                format!("v = {} km/h = {} m/s, {} = {} s, μ = {} ({road})", fmt(v * 3.6, 4), fmt(v, 4), ask.t("tempo di reazione", "reaction time"), fmt(tr, 3), fmt(mu, 2)),
            )
            .step(ask.t("Formule", "Formulas"), ask.t("reazione = v·t;  frenata = v²/(2·μ·g)", "reaction = v·t;  braking = v²/(2·μ·g)"))
            .step(
                ask.t("Nota", "Note"),
                ask.t(
                    "μ tipico di pneumatici in buono stato; con mezzo carico, gomme usurate o discesa lo spazio aumenta",
                    "typical μ for good tyres; a loaded vehicle, worn tyres or a downhill road make it longer",
                ),
            )
            .result(summary, json!({"reaction_m": reaction, "braking_m": braking, "total_m": total})),
    )
}

pub(crate) fn hydraulic(ask: &Ask) -> Option<Work> {
    if !ask.has(&["cilindro", "cylinder", "pistone", "piston", "idraulic", "hydraulic"]) || ask.has(&["rientr", "retract", "in trazione", "pulling"]) {
        return None;
    }
    let p = ask.qty(&[("bar", 1e5), ("mpa", 1e6), ("kpa", 1e3), ("psi", 6894.757), ("pa", 1.0), ("atm", 101_325.0)])?;
    // Its bore, said as such or as "un cilindro da 50 mm"; its radius; or its area. A height or a stroke is none of these.
    let bore = ask
        .after(&["diametro", "diameter", "alesaggio", "bore", "ø"], BORE)
        .or_else(|| ask.after(&["raggio", "radius"], BORE).map(|r| 2.0 * r))
        .or_else(|| ask.after(&["cilindro da", "cilindro idraulico da", "pistone da", "cilindro di", "cylinder of", "hydraulic da"], BORE))
        .or_else(|| {
            let one = only(&ask.qtys(BORE))?;
            re!(r"\d\s*(?:mm|cm)\s+(?:bore|hydraulic|cylinder|piston)").is_match(&ask.low).then_some(one)
        });
    let area = ask.qty(&[("cm²", 1e-4), ("cm2", 1e-4), ("cm^2", 1e-4), ("mm²", 1e-6), ("mm2", 1e-6), ("m²", 1.0), ("m2", 1.0)]);
    let (a, how) = match (bore, area) {
        (Some(d), None) => (std::f64::consts::PI * d * d / 4.0, "A = π·d²/4"),
        (None, Some(a)) => (a, "A"),
        _ => return None,
    };
    let f = p * a;
    Some(
        Work::new("hydraulic_force", ask.t("Forza del cilindro idraulico", "Hydraulic cylinder force"))
            .step(ask.t("Area", "Area"), format!("{how} = {} m² ({} cm²)", fmt(a, 5), fmt(a * 1e4, 5)))
            .step(ask.t("Formula", "Formula"), "F = p·A")
            .step(
                ask.t("Nota", "Note"),
                ask.t("forza teorica in spinta; in rientro conta l'area senza lo stelo", "theoretical push force; on retraction subtract the rod area"),
            )
            .result(format!("F = {} kN (≈ {} kg)", fmt(f / 1000.0, 5), fmt(f / G0, 5)), json!({"newtons": f})),
    )
}

pub(crate) fn fuel(ask: &Ask) -> Option<Work> {
    if !ask.has(&["autonomia", "consum", "l/100", "km/l", "serbatoio", "litri", "carburante", "fuel"]) && !ask.word(&["range", "tank"]) {
        return None;
    }
    let per100 = ask.qty(&[("l/100km", 1.0), ("l/100 km", 1.0), ("l/100", 1.0), ("litri ogni 100 km", 1.0), ("litri per 100 km", 1.0), ("liters per 100 km", 1.0), ("litres per 100 km", 1.0)]);
    let kml = ask.qty(&[("km/l", 1.0), ("km al litro", 1.0), ("km con un litro", 1.0), ("km per litro", 1.0), ("km per liter", 1.0)]);
    let l100 = match (per100, kml) {
        (Some(l), None) if l > 0.0 => l,
        (None, Some(k)) if k > 0.0 => 100.0 / k,
        _ => return None,
    };
    // The 100 of "28 litri ogni 100 km" is no journey.
    let said = re!(r"(?:litri|liters|litres|l)\s*(?:ogni|per|/)\s*100\s*km");
    let rates: Vec<(usize, usize)> = said.find_iter(&ask.low).map(|m| (m.start(), m.end())).collect();
    let free = |n: &&Num| !rates.iter().any(|(a, b)| n.at >= *a && n.at < *b || n.end == *a || n.at < *a && *a < n.end);
    let tank = only(&ask.quantities(&[("l", 1.0), ("litri", 1.0), ("liters", 1.0), ("litres", 1.0)]).iter().filter(free).map(|n| n.v).collect::<Vec<_>>());
    let dist = only(&ask.quantities(&[("km", 1.0), ("chilometri", 1.0)]).iter().filter(free).map(|n| n.v).collect::<Vec<_>>());
    let w = Work::new("fuel_range", ask.t("Consumi e autonomia", "Fuel use and range"))
        .step(ask.t("Consumo", "Consumption"), format!("{} L/100 km = {} km/L", fmt(l100, 4), fmt(100.0 / l100, 4)));
    if let Some(t) = tank.filter(|_| ask.has(&["autonomia", "serbatoio", "quanti km", "how far"]) || ask.word(&["range", "tank"])) {
        let r = t / l100 * 100.0;
        return Some(
            w.step(ask.t("Formula", "Formula"), ask.t("autonomia = litri / consumo × 100", "range = litres / consumption × 100"))
                .result(format!("{} {} km", ask.t("Autonomia ≈", "Range ≈"), fmt(r, 4)), json!({"range_km": r})),
        );
    }
    let l = dist? * l100 / 100.0;
    Some(w.result(format!("{} {} L", ask.t("Carburante per il viaggio ≈", "Fuel for the trip ≈"), fmt(l, 4)), json!({"liters": l})))
}

// ───────────────────────────── space and Earth ─────────────────────────────

pub(crate) fn kepler(ask: &Ask) -> Option<Work> {
    if !ask.has(&["keplero", "kepler", "periodo orbitale", "orbital period"]) || ask.has(&["masse solari", "massa solare", "solar mass", "massa della stella"]) {
        return None;
    }
    // From the question as it was written: "1.524 AU" is one and a half, never fifteen hundred.
    let c = re!(r"(?i)(?:^|[^\w.,])(\d+(?:[.,]\d+)?)\s*(?:au|ua|unità astronomic\w+|astronomical units?)(?:\W|$)");
    let found: Vec<f64> = c.captures_iter(ask.raw).filter_map(|c| super::num(c.get(1)?.as_str())).collect();
    let a = only(&found).filter(|a| *a > 0.0)?;
    let t = a.powf(1.5);
    Some(
        Work::new("kepler_third_law", ask.t("Terza legge di Keplero", "Kepler's third law"))
            .step(ask.t("Legge", "Law"), ask.t("T² = a³ (T in anni, a in UA, intorno al Sole)", "T² = a³ (T in years, a in AU, around the Sun)"))
            .result(format!("T = {} {} ({} {})", fmt(t, 5), ask.t("anni", "years"), fmt(t * 365.256, 5), ask.t("giorni", "days")), json!({"years": t})),
    )
}

pub(crate) fn escape(ask: &Ask) -> Option<Work> {
    if !ask.has(&["velocità di fuga", "escape velocity"]) {
        return None;
    }
    let (m, r) = (ask.qty(&[("kg", 1.0)])?, ask.qty(&[("km", 1000.0), ("m", 1.0)])?);
    let v = (2.0 * G * m / r).sqrt();
    (v.is_finite() && v > 0.0 && v < 299_792_458.0).then_some(())?;
    Some(
        Work::new("escape_velocity", ask.t("Velocità di fuga", "Escape velocity"))
            .step(ask.t("Formula", "Formula"), "v = √(2GM/r), G = 6.6743 × 10⁻¹¹ m³/(kg·s²)")
            .step(ask.t("Dati", "Data"), format!("M = {} kg, r = {} m", fmt(m, 5), fmt(r, 5)))
            .result(format!("v = {} km/s", fmt(v / 1000.0, 5)), json!({"kms": v / 1000.0})),
    )
}

pub(crate) fn quake(ask: &Ask) -> Option<Work> {
    if !ask.has(&["magnitud"]) || !ask.has(&["terremot", "earthquake", "sism", "quake"]) {
        return None;
    }
    // How deep it was and when are no magnitudes.
    let mags: Vec<f64> = ask.bare().into_iter().filter(|m| (0.0..=10.0).contains(m)).collect();
    let [a, b] = mags.as_slice() else { return None };
    let ratio = 10f64.powf(1.5 * (b - a).abs());
    let amp = 10f64.powf((b - a).abs());
    Some(
        Work::new("quake_energy", ask.t("Magnitudo ed energia", "Magnitude and energy"))
            .step(
                ask.t("Relazione", "Relation"),
                ask.t(
                    "energia × 10^1,5 per ogni grado di magnitudo momento (Mw); ampiezza × 10",
                    "energy × 10^1.5 per unit of moment magnitude (Mw); amplitude × 10",
                ),
            )
            .result(
                format!("{} ≈ {}, {} {}", ask.t("energia ×", "energy ×"), fmt(ratio, 4), ask.t("ampiezza ×", "amplitude ×"), fmt(amp, 4)),
                json!({"energy_ratio": ratio, "amplitude_ratio": amp}),
            ),
    )
}
