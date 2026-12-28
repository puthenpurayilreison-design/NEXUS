//! Reference data (data/science/*.json) and the lookup tool for constants, materials,
//! planets, the Mohs scale and the layers of the Earth.

use super::{Ask, Work, fmt};
use serde_json::{Value, json};
use std::sync::OnceLock;

macro_rules! dataset {
    ($name:ident, $file:literal) => {
        pub(crate) fn $name() -> &'static Value {
            static D: OnceLock<Value> = OnceLock::new();
            D.get_or_init(|| {
                serde_json::from_str(include_str!(concat!("../../data/science/", $file)))
                    .expect($file)
            })
        }
    };
}

dataset!(constants, "constants.json");
dataset!(materials, "materials.json");
dataset!(planets, "planets.json");
dataset!(earth, "earth.json");
dataset!(computing, "computing.json");

fn names_match(item: &Value, low: &str) -> bool {
    item["names"].as_array().is_some_and(|n| {
        n.iter().filter_map(Value::as_str).any(|name| {
            let pad = format!(
                " {} ",
                low.replace(['?', ',', '.', '\'', '’', ':', ';', '!'], " ")
            );
            pad.contains(&format!(" {name} ")) || (name.contains(' ') && low.contains(name))
        })
    })
}

/// The material named in the question.
pub(crate) fn material(low: &str) -> Option<&'static Value> {
    materials()["materials"]
        .as_array()?
        .iter()
        .find(|m| names_match(m, low))
}

/// The planets and moons named in the question.
pub(crate) fn bodies_named(low: &str) -> impl Iterator<Item = &'static Value> {
    let named: Vec<&'static Value> = planets()["bodies"].as_array().into_iter().flatten().filter(|m| names_match(m, low)).collect();
    named.into_iter()
}

pub(crate) fn road_friction(ask: &Ask) -> (f64, &'static str) {
    let f = &materials()["road_friction"];
    let road = if ask.has(&["ghiacc"]) || ask.word(&["ice", "icy"]) {
        "ice"
    } else if ask.has(&["neve", "nevos", "innevat"]) || ask.word(&["snow", "snowy"]) {
        "snow"
    } else if ask.has(&["bagnat", "pioggia", "umid"]) || ask.word(&["wet", "rain", "rainy"]) {
        "wet"
    } else {
        "dry"
    };
    (f[road].as_f64().unwrap_or(0.4), road)
}

/// "gravità su Marte", "mass of the Moon", "Mars's diameter": the property and the planet next to each other, with only small words between them.
/// "Quanto pesa una massa di 5 kg sulla Luna" asks nothing about the mass of the Moon, nor "una massa di terra" about that of the Earth.
fn asked_of(low: &str, property: &str, name: &str) -> bool {
    const SMALL: &str = r"(?:\s+|['’]|\b(?:di|del|dell|della|dello|de|il|la|lo|su|sul|sulla|sopra|in|superficie|superficiale|al|alla|suolo|medi[ao]|terrestre|orbitale|dal|sole|equatoriale|pianeta|è|of|on|the|surface|mean|average|from|sun|planet|is)\b)*";
    let after = format!(r"(?:^|\W){}{SMALL}(?:^|\s|['’]){}(?:\W|$)", regex::escape(property), regex::escape(name));
    let before = format!(r"(?:^|\W){}(?:['’]s?)?\s+(?:mean\s+|average\s+|surface\s+)?{}(?:\W|$)", regex::escape(name), regex::escape(property));
    let says = |p: &str| regex::Regex::new(p).is_ok_and(|r| r.is_match(low));
    let ground = name == "terra" && regex::Regex::new(r"(?:\W|^)(?:di|a|per|da) terra(?:\W|$)").is_ok_and(|r| r.is_match(low));
    !ground && (says(&after) || says(&before))
}

pub(crate) fn lookup(ask: &Ask) -> Option<Work> {
    let low = &ask.low;
    // Physical constants
    let wants_const = ask.has(&[
        "costante",
        "constant",
        "velocità della luce",
        "speed of light",
        "numero di avogadro",
        "avogadro",
        "carica elementare",
        "elementary charge",
        "massa dell'elettrone",
        "electron mass",
        "massa del protone",
        "proton mass",
        "anno luce",
        "light-year",
        "light year",
        "unità astronomica",
        "astronomical unit",
    ]);
    if wants_const && !ask.has(&["calcola", "calculate", "quanto tempo", "how long"]) {
        if let Some(c) = constants()["constants"]
            .as_array()?
            .iter()
            .find(|c| names_match(c, low))
        {
            let exact = c["exact"].as_bool().unwrap_or(false);
            let v = c["value"].as_f64()?;
            return Some(
                Work::new(
                    "reference_constant",
                    ask.t("Costante fisica", "Physical constant"),
                )
                .step(
                    ask.t("Valore", "Value"),
                    format!(
                        "{} = {} {}",
                        c["symbol"].as_str()?,
                        fmt(v, 12),
                        c["unit"].as_str()?
                    ),
                )
                .step(
                    ask.t("Stato", "Status"),
                    if exact {
                        ask.t(
                            "esatta per definizione (SI 2019)",
                            "exact by definition (SI 2019)",
                        )
                    } else {
                        ask.t("misurata, con incertezza", "measured, with uncertainty")
                    },
                )
                .step(ask.t("Fonte", "Source"), constants()["source"].as_str()?)
                .result(
                    format!(
                        "{} = {} {}",
                        c["symbol"].as_str()?,
                        fmt(v, 12),
                        c["unit"].as_str()?
                    ),
                    json!({"value": v, "unit": c["unit"], "exact": exact}),
                ),
            );
        }
    }
    // Material properties
    let prop = [
        (
            "density",
            &["densità", "density", "peso specifico"][..],
            "kg/m³",
        ),
        (
            "specific_heat",
            &["calore specifico", "specific heat"][..],
            "J/(kg·K)",
        ),
        (
            "young_gpa",
            &[
                "modulo di young",
                "young's modulus",
                "young modulus",
                "modulo elastico",
            ][..],
            "GPa",
        ),
        ("resistivity", &["resistività", "resistivity"][..], "Ω·m"),
    ]
    .into_iter()
    .find(|(_, words, _)| ask.has(words));
    if let Some((key, _, unit)) = prop {
        // The sea is not the water of the table, and the density of a town is that of its people.
        if ask.has(&["calcola", "calculate"]) && !ask.has(&["qual", "what"]) || ask.has(&["popolazione", "population", "salat", "sea water", "seawater", "di mare", "del mare"]) {
            return None;
        }
        let m = material(low)?;
        let name = m["names"][if ask.it {
            0
        } else {
            m["names"].as_array()?.len() - 1
        }]
        .as_str()?;
        let w = Work::new(
            "reference_material",
            ask.t("Proprietà del materiale", "Material property"),
        );
        return Some(match m[key].as_f64() {
            Some(v) => w
                .step(ask.t("Materiale", "Material"), name)
                .step(ask.t("Fonte", "Source"), materials()["source"].as_str()?)
                .result(
                    format!("{name}: {} {unit}", fmt(v, 4)),
                    json!({"value": v, "unit": unit}),
                ),
            None => w.fail(ask.t(
                "Valore non presente nei dati di riferimento",
                "Not in the reference data",
            )),
        });
    }
    // Planets and the Moon
    let planet_words = [
        "gravità",
        "gravity",
        "diametro",
        "diameter",
        "raggio",
        "radius",
        "distanza dal sole",
        "distance from the sun",
        "periodo orbitale",
        "orbital period",
        "anno di",
        "year on",
        "massa di",
        "mass of",
        "temperatura media",
        "mean temperature",
        "velocità di fuga",
        "escape velocity",
    ];
    let asked = |p: &Value| {
        let names: Vec<&str> = p["names"].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
        planet_words.iter().filter(|w| low.contains(**w)).any(|w| names.iter().any(|n| asked_of(low, w.trim_end_matches(" di").trim_end_matches(" of").trim_end_matches(" on"), n)))
    };
    if ask.has(&planet_words) {
        if let Some(p) = bodies_named(low).find(|p| asked(p)) {
            let raw_name = p["names"][if ask.it { 0 } else { 1 }].as_str()?;
            let name = raw_name[..1].to_uppercase() + &raw_name[1..];
            let name = name.as_str();
            let (label, key, unit, factor) = if ask.has(&["velocità di fuga", "escape velocity"]) {
                (
                    ask.t("Velocità di fuga", "Escape velocity"),
                    "escape_kms",
                    "km/s",
                    1.0,
                )
            } else if ask.has(&["gravità", "gravity"]) {
                (
                    ask.t("Gravità in superficie", "Surface gravity"),
                    "gravity",
                    "m/s²",
                    1.0,
                )
            } else if ask.has(&["raggio", "radius"]) {
                (
                    ask.t("Raggio medio", "Mean radius"),
                    "diameter_km",
                    "km",
                    0.5,
                )
            } else if ask.has(&["diametro", "diameter"]) {
                (ask.t("Diametro", "Diameter"), "diameter_km", "km", 1.0)
            } else if ask.has(&["distanza", "distance"]) {
                (
                    ask.t("Distanza media dal Sole", "Mean distance from the Sun"),
                    "distance_mkm",
                    "milioni di km",
                    1.0,
                )
            } else if ask.has(&["periodo", "period", "anno", "year"]) {
                (
                    ask.t("Periodo orbitale", "Orbital period"),
                    "period_days",
                    "giorni",
                    1.0,
                )
            } else if ask.has(&["temperatura", "temperature"]) {
                (
                    ask.t("Temperatura media", "Mean temperature"),
                    "mean_temp_c",
                    "°C",
                    1.0,
                )
            } else {
                (ask.t("Massa", "Mass"), "mass", "× 10²⁴ kg", 1.0)
            };
            let unit: String = if ask.it {
                unit.to_string()
            } else {
                unit.replace("milioni di km", "million km")
                    .replace("giorni", "days")
            };
            let v = p[key].as_f64()? * factor;
            let mut w = Work::new(
                "reference_planet",
                ask.t("Dati planetari", "Planetary data"),
            )
            .step(ask.t("Corpo", "Body"), name)
            .step(ask.t("Fonte", "Source"), planets()["source"].as_str()?);
            if key == "distance_mkm" && p["orbits"] == "earth" {
                w = w.step(
                    ask.t("Nota", "Note"),
                    ask.t(
                        "la Luna orbita la Terra: distanza media Terra–Luna",
                        "the Moon orbits the Earth: mean Earth–Moon distance",
                    ),
                );
            }
            return Some(w.result(
                format!("{label} ({name}): {} {unit}", fmt(v, 4)),
                json!({"value": v, "unit": unit}),
            ));
        }
    }
    // Mohs hardness
    if ask.has(&["mohs", "durezza", "hardness"]) {
        let e = earth();
        if let Some(m) = e["mohs"].as_array()?.iter().find(|m| names_match(m, low)) {
            let h = m["hardness"].as_u64()?;
            let name = m["names"][if ask.it { 0 } else { 1 }].as_str()?;
            return Some(
                Work::new("reference_mohs", ask.t("Scala di Mohs", "Mohs scale"))
                    .step(
                        ask.t("Scala", "Scale"),
                        ask.t(
                            "1 talco … 10 diamante: ogni minerale riga quelli più teneri",
                            "1 talc … 10 diamond: each mineral scratches the softer ones",
                        ),
                    )
                    .step(ask.t("Fonte", "Source"), e["source"].as_str()?)
                    .result(format!("{name}: {h}"), json!({"hardness": h})),
            );
        }
    }
    // Earth's layers
    if ask.has(&[
        "strati della terra",
        "layers of the earth",
        "earth's layers",
        "profondità del",
        "depth of the",
        "spessore",
        "thickness",
    // The crust of a pizza and the coat of a horse are thick too.
    ]) && (ask.has(&["terrestre", "geolog", "nucleo", "inner core", "outer core", "profondità", "oceanic", "continental"]) || ask.word(&["terra", "earth", "earth's", "pianeta", "planet"]))
    {
        let e = earth();
        if let Some(l) = e["layers"].as_array()?.iter().find(|m| names_match(m, low)) {
            let name = l["names"][if ask.it { 0 } else { 1 }].as_str()?;
            let (a, c) = (l["from_km"].as_f64()?, l["to_km"].as_f64()?);
            let mut w = Work::new(
                "reference_earth",
                ask.t("Struttura della Terra", "Earth's structure"),
            )
            .step(ask.t("Fonte", "Source"), e["source"].as_str()?);
            if let Some(n) = l["note"].as_str() {
                w = w.step(ask.t("Nota", "Note"), n);
            }
            return Some(w.result(
                format!(
                    "{name}: {} – {} km ({} {} km)",
                    fmt(a, 5),
                    fmt(c, 5),
                    ask.t("spessore circa", "about"),
                    fmt(c - a, 4)
                ),
                json!({"from_km": a, "to_km": c}),
            ));
        }
    }
    None
}
