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
mod data;
mod it;
pub(crate) mod math;
mod phys;
pub(crate) mod review;

use crate::omnibrain_tools::OmniToolOutput;
use regex::Regex;
use serde_json::{Value, json};
use std::sync::OnceLock;
use std::time::Instant;

/// One question, read once.
pub(crate) struct Ask<'a> {
    pub raw: &'a str,
    pub low: String,
    pub it: bool,
}

impl<'a> Ask<'a> {
    pub fn new(raw: &'a str) -> Self {
        let low = lower_same_length(raw);
        let it = is_italian(&low);
        Ask { raw, low, it }
    }

    pub fn has(&self, words: &[&str]) -> bool {
        words.iter().any(|w| self.low.contains(w))
    }

    /// Text in the language of the question.
    pub fn t<'s>(&self, it: &'s str, en: &'s str) -> &'s str {
        if self.it { it } else { en }
    }

    /// The first number followed by one of `units` (longest unit wins), in the unit's base.
    pub fn qty(&self, units: &[(&str, f64)]) -> Option<f64> {
        quantities(&self.low, units).into_iter().next()
    }

    /// All numbers followed by one of `units`, in order, converted to the base unit.
    pub fn qtys(&self, units: &[(&str, f64)]) -> Vec<f64> {
        quantities(&self.low, units)
    }

    /// A value written as `name = 12.5` (or `name: 12.5`).
    pub fn label(&self, names: &[&str]) -> Option<f64> {
        let found: Vec<(String, f64)> =
            re!(r"(?:^|[^a-z0-9_])([a-zμ][a-z0-9_μ]*)\s*[=:]\s*(-?\d+(?:[.,]\d+)?(?:e[-+]?\d+)?)")
                .captures_iter(&self.low)
                .filter_map(|c| Some((c.get(1)?.as_str().to_string(), num(c.get(2)?.as_str())?)))
                .collect();
        names
            .iter()
            .find_map(|n| found.iter().find(|(k, _)| k == n).map(|(_, v)| *v))
    }

    pub fn numbers(&self) -> Vec<f64> {
        numbers(&self.low)
    }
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

/// Parses "12", "-3.5", "0,25" (Italian decimal comma), "6.02e23".
pub(crate) fn num(s: &str) -> Option<f64> {
    s.replace(',', ".")
        .parse::<f64>()
        .ok()
        .filter(|v| v.is_finite())
}

fn number_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?:^|[^a-z0-9_.])(-?\d+(?:[.,]\d+)?(?:e[-+]?\d+)?)").expect("number pattern")
    })
}

pub(crate) fn numbers(low: &str) -> Vec<f64> {
    number_re()
        .captures_iter(low)
        .filter_map(|c| num(c.get(1)?.as_str()))
        .collect()
}

pub(crate) fn quantities(low: &str, units: &[(&str, f64)]) -> Vec<f64> {
    let mut sorted: Vec<&(&str, f64)> = units.iter().collect();
    sorted.sort_by_key(|(u, _)| std::cmp::Reverse(u.len()));
    let mut out = Vec::new();
    for c in number_re().captures_iter(low) {
        let Some(m) = c.get(1) else { continue };
        let Some(v) = num(m.as_str()) else { continue };
        let rest = low[m.end()..].trim_start();
        for (u, factor) in &sorted {
            if let Some(after) = rest.strip_prefix(u) {
                let boundary = after.chars().next().is_none_or(|ch| !ch.is_alphanumeric());
                if boundary {
                    out.push(v * factor);
                    break;
                }
            }
        }
    }
    out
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

    fn finish(self, start: Instant) -> OmniToolOutput {
        let mut block = format!("**{}**\n\n", self.title);
        for (label, body) in &self.steps {
            block.push_str(&format!("- **{label}:** {body}\n"));
        }
        block.push_str(&format!("\n**→ {}**", self.summary));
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
        data::lookup,
    ]
}

/// Names of the science tools, for the answer checker.
pub(crate) const TOOL_NAMES: &[&str] = &[
    "cvss_calculator",
    "derivative",
    "dilution",
    "dna_tools",
    "element_facts",
    "equation_balancer",
    "equation_solver",
    "escape_velocity",
    "exact_fraction",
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
    "wave",
];

/// True when the answer states the result of a science tool: its first numbers, or
/// its text when the result has no number (a hash, a protein, a service name).
pub(crate) fn answer_states(answer: &str, tool: &OmniToolOutput) -> bool {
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
    let ask = Ask::new(prompt);
    let mut out = Vec::new();
    for tool in tools() {
        let start = Instant::now();
        if let Some(work) = tool(&ask) {
            out.push(work.finish(start));
        }
    }
    out
}

/// True when the question is a short, exact calculation a tool fully answers.
pub(crate) fn is_exact(prompt: &str) -> bool {
    // Routing runs on every message: only a short question with a number can be an
    // exact calculation, the rest goes to the model (the tools still run for it).
    prompt.trim().len() <= 220
        && prompt.bytes().any(|b| b.is_ascii_digit())
        && run_all(prompt).iter().any(|o| o.ok)
}

/// The field a question belongs to, for the expert answer style.
pub(crate) fn field_of(prompt: &str) -> Option<&'static str> {
    let low = format!(
        " {} ",
        prompt
            .to_lowercase()
            .replace(['?', '!', ',', ';', ':', '(', ')', '"'], " ")
    );
    let fields: &[(&str, &[&str])] = &[
        (
            "cybersecurity",
            &[
                "password",
                "hash",
                "sha256",
                "sha-256",
                "sha1",
                "md5",
                "jwt",
                "cvss",
                "cve",
                "phishing",
                "malware",
                "firewall",
                "cifratur",
                "encrypt",
                "vulnerab",
                "bcrypt",
                "sicurezza informatica",
                "cybersecurity",
                "tls",
                "2fa",
                "autenticazion",
            ],
        ),
        (
            "computing",
            &[
                "sottorete",
                "subnet",
                "cidr",
                "ipv4",
                "ipv6",
                "indirizzo ip",
                "ip address",
                "porta ",
                " port ",
                "http ",
                "dns",
                "tcp",
                "udp",
                "chmod",
                "permessi unix",
                "unix permission",
                "regex",
                "espressione regolare",
                "regular expression",
                "algoritmo",
                "algorithm",
                "database",
                "sql",
                "sistema operativo",
                "operating system",
                "bit ",
                "byte",
                "compilat",
                "linguaggio di programmazione",
                "router",
                "switch",
            ],
        ),
        (
            "chemistry",
            &[
                "massa atomica",
                "atomic mass",
                "atomica",
                "massa molare",
                "gas ",
                "gas:",
                "balance",
                "stp",
                "molar mass",
                "moli",
                "moles",
                " mol ",
                "bilancia",
                "balance the",
                "ph ",
                " ph",
                "acido",
                "acid",
                "base ",
                "molarità",
                "molarity",
                "diluiz",
                "dilut",
                "element",
                "atomic",
                "atomico",
                "ossid",
                "redox",
                "reazione",
                "reaction",
                "stechiometr",
                "stoichiometr",
                "configurazione elettronica",
                "electron configuration",
                "elettronegativ",
                "electronegativ",
                "legame",
                "bond",
                "valenza",
            ],
        ),
        (
            "electrical",
            &[
                "ohm",
                "tensione",
                "voltage",
                "corrente",
                "current",
                "resistenz",
                "resistor",
                "condensator",
                "capacitor",
                "induttanz",
                "watt",
                "circuito",
                "circuit",
                "codice colori",
                "color code",
                "serie",
                "parallel",
                "volt",
                "ampere",
                "transistor",
                "diodo",
                "diode",
            ],
        ),
        (
            "logistics",
            &[
                "frenata",
                "braking",
                "arresto",
                "stopping distance",
                "pneumatic",
                "tyre",
                "tire",
                "carico",
                "load",
                "camion",
                "truck",
                "consumo",
                "fuel",
                "autonomia",
                "range ",
                "pallet",
                "spedizion",
                "shipping",
                "magazzino",
                "warehouse",
                "rimorchio",
                "trailer",
                "asse",
                "axle",
            ],
        ),
        (
            "mechanics",
            &[
                "ingranag",
                "gear",
                "puleg",
                "pulley",
                "coppia",
                "torque",
                "giri",
                "rpm",
                "cilindro idraulico",
                "hydraulic",
                "motore",
                "engine",
                "trasmission",
                "transmission",
                "frizion",
                "clutch",
                "pistone",
                "piston",
                " cv ",
                "cavalli",
                "horsepower",
                "freni",
                "brakes",
                "albero",
                "shaft",
                "cuscinett",
                "bearing",
            ],
        ),
        (
            "astronomy",
            &[
                "pianet",
                "planet",
                "stella",
                "star ",
                "orbita",
                "orbit",
                "galassi",
                "galax",
                "luna",
                "moon",
                "sole ",
                " sun",
                "keplero",
                "kepler",
                "velocità di fuga",
                "escape velocity",
                "anno luce",
                "light-year",
                "light year",
                "marte",
                "mars",
                "giove",
                "jupiter",
                "saturn",
                "venere",
                "venus",
                "mercurio",
                "mercury",
                "nettuno",
                "neptune",
                "urano",
                "uranus",
                "eclissi",
                "eclipse",
                "telescop",
                "big bang",
                "buco nero",
                "black hole",
            ],
        ),
        (
            "earth",
            &[
                "terremot",
                "nucleo",
                "earth's core",
                "inner core",
                "outer core",
                "earthquake",
                "magnitud",
                "sism",
                "seism",
                "vulcan",
                "volcan",
                "minerale",
                "mineral",
                "mohs",
                "roccia",
                "rock",
                "placca",
                "plate tecton",
                "tettonic",
                "mantello",
                "mantle",
                "crosta",
                "crust",
                "nucleo terrestre",
                "earth's core",
                "atmosfera",
                "atmosphere",
                "clima",
                "climate",
                "erosion",
                "fossil",
            ],
        ),
        (
            "biology",
            &[
                "dna",
                "rna",
                "gene",
                "cellul",
                "cell ",
                "protein",
                "enzim",
                "enzyme",
                "mitocondri",
                "mitochondri",
                "fotosintesi",
                "photosynthesis",
                "codon",
                "evoluz",
                "evolution",
                "batteri",
                "bacteri",
                "virus",
                "organism",
                "mitosi",
                "mitosis",
                "meiosi",
                "meiosis",
                "cromosom",
                "chromosom",
                "ecosistem",
                "ecosystem",
            ],
        ),
        (
            "physics",
            &[
                "velocità",
                "accelerat",
                "moto ",
                "costante",
                "constant",
                "densità",
                "density",
                "calore specifico",
                "velocity",
                "speed",
                "accelerazion",
                "acceleration",
                "forza",
                "force",
                "energia",
                "energy",
                "lavoro",
                "work done",
                "potenza",
                "power",
                "caduta libera",
                "free fall",
                "onda",
                "wave",
                "frequenza",
                "frequency",
                "lente",
                "lens",
                "calore",
                "heat",
                "temperatura",
                "temperature",
                "pressione",
                "pressure",
                "massa",
                "mass",
                "newton",
                "joule",
                "quantità di moto",
                "momentum",
                "gravità",
                "gravity",
                "termodinamic",
                "thermodynamic",
                "ottica",
                "optics",
                "elettromagnet",
                "electromagnet",
                "relatività",
                "relativity",
                "quantistic",
                "quantum",
            ],
        ),
        (
            "math",
            &[
                "equazione",
                "equation",
                "risolvi",
                "solve",
                "derivata",
                "derivative",
                "integrale",
                "integral",
                "frazion",
                "fraction",
                "sistema",
                "system of",
                "x^2",
                "x²",
                "radice",
                "root",
                "logaritm",
                "logarithm",
                "trigonometr",
                "seno",
                "coseno",
                "sin(",
                "cos(",
                "probabilit",
                "statistic",
                "media ",
                "mean",
                "polinom",
                "polynomial",
                "limite",
                "limit",
                "matrice",
                "matrix",
                "teorema",
                "theorem",
                "geometri",
                "geometry",
            ],
        ),
    ];
    let mut best: Option<(&'static str, usize)> = None;
    for (name, words) in fields {
        // A phrase counts more than a single word ("stopping distance" beats "reaction").
        let score: usize = words
            .iter()
            .filter(|w| low.contains(*w))
            .map(|w| 1 + w.trim().matches(' ').count())
            .sum();
        if score > 0 && best.is_none_or(|(_, s)| score > s) {
            best = Some((name, score));
        }
    }
    best.map(|(f, _)| f)
}

/// How an expert in the field answers, added to the model's instructions.
pub(crate) fn expert_style(field: &str) -> &'static str {
    match field {
        "math" => {
            "You answer as a senior mathematician: state the method, show each algebraic step, check the result by substitution, give exact forms before decimals."
        }
        "physics" => {
            "You answer as a senior physicist: list the data with SI units, name the law, substitute with units, check dimensions and order of magnitude, round to the significant figures of the data."
        }
        "chemistry" => {
            "You answer as a senior chemist: balanced equations, molar masses from the periodic table, units at every step (mol, g, L, mol/L), state the assumptions (ideal gas, complete dissociation)."
        }
        "electrical" => {
            "You answer as a senior electrical engineer: circuit quantities with units (V, A, Ω, W), name the law (Ohm, Kirchhoff, Joule), check the power, mention safety limits when real mains voltage is involved."
        }
        "mechanics" => {
            "You answer as a senior mechanical engineer and mechanic: gear and pulley ratios, torque, power and speed with units (N·m, kW, CV, rpm), materials and practical limits, safety when working on vehicles."
        }
        "logistics" => {
            "You answer as a senior transport and logistics instructor: stopping and braking distances, loads and axle limits, fuel and range, state the assumptions (reaction time, road friction) and the safety margin."
        }
        "computing" => {
            "You answer as a senior IT engineer: exact technical terms explained once, commands and addresses exact, standards named (RFC, IEEE, POSIX)."
        }
        "cybersecurity" => {
            "You answer as a senior security engineer, defensively only: explain risks and protections, how to check your own systems and data. Never give attack instructions, exploits, malware or ways around protections."
        }
        "earth" => {
            "You answer as a senior geologist and Earth scientist: processes, scales (time, depth, energy) with units, and the difference between observation and model."
        }
        "biology" => {
            "You answer as a senior biologist: correct terms explained, processes step by step, molecular detail where it matters, and what is established versus debated."
        }
        "astronomy" => {
            "You answer as a senior astronomer: real values with units and sources (NASA, IAU), orders of magnitude, and the physics behind them."
        }
        _ => "",
    }
}

#[cfg(test)]
mod tests;
