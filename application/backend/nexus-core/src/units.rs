//! NEXUS AI's units: "converti 100 km/h in m/s", "quanti cm sono 6 ft?", "30 gradi celsius in fahrenheit", in Italian and English.
//!
//! The factors are the ones that define the units, kept as fractions, so a mile is exactly 1609.344 metres. A question is a conversion only
//! if every word of it belongs to one: "ho corso 5 km in 30 minuti" is not.

use std::sync::OnceLock;
use std::time::Instant;

use num_bigint::BigInt;
use num_rational::BigRational;
use num_traits::{One, Zero};
use serde_json::json;

use crate::calc::{Point, Val, is_italian, number_at, point_of, say};
use crate::omnibrain_tools::OmniToolOutput;

#[derive(Clone, Copy, PartialEq, Debug)]
pub(crate) enum Kind {
    Length,
    Area,
    Volume,
    Mass,
    Time,
    Speed,
    Data,
    Rate,
    Energy,
    Power,
    Pressure,
    Heat,
}

pub(crate) struct Unit {
    pub kind: Kind,
    /// How it is written in a result.
    pub sign: &'static str,
    /// How much of the first unit of its kind it is, as a fraction.
    pub size: BigRational,
    names: Vec<String>,
}

/// "1609.344" or "5/18" as a fraction.
fn fraction(s: &str) -> BigRational {
    let one = |x: &str| number_at(x, Point::Dot).unwrap_or_else(BigRational::one);
    match s.split_once('/') {
        Some((a, b)) => one(a) / one(b),
        None => one(s),
    }
}

/// kind | sign | size | names. Upper and lower case count only where they part two units (Mb and MB).
const TABLE: &str = "
L|m|1|m metro metri meter meters metre metres
L|km|1000|km chilometro chilometri kilometer kilometers kilometre kilometres
L|dm|0.1|dm decimetro decimetri
L|cm|0.01|cm centimetro centimetri centimeter centimeters centimetre centimetres
L|mm|0.001|mm millimetro millimetri millimeter millimeters millimetre millimetres
L|µm|0.000001|µm um micron micrometro micrometri
L|nm|0.000000001|nm nanometro nanometri nanometers
L|mi|1609.344|mi miglio miglia mile miles
L|NM|1852|nmi miglia_nautiche miglio_nautico miglia_marine nautical_miles nautical_mile
L|yd|0.9144|yd iarda iarde yard yards
L|ft|0.3048|ft piede piedi foot feet
L|in|0.0254|in\" pollice pollici inch inches
A|m²|1|m2 m² mq m^2 metri_quadri metri_quadrati metro_quadro metro_quadrato square_meters square_metres square_meter
A|km²|1000000|km2 km² kmq km^2 chilometri_quadrati chilometri_quadri square_kilometers square_kilometres
A|cm²|0.0001|cm2 cm² cmq cm^2 centimetri_quadrati centimetri_quadri square_centimeters
A|ha|10000|ha ettaro ettari hectare hectares
A|acre|4046.8564224|acro acri acre acres
A|sq ft|0.09290304|sqft sq_ft ft2 ft² piedi_quadrati square_feet square_foot
V|l|1|l litro litri lt liter liters litre litres
V|ml|0.001|ml millilitro millilitri milliliter milliliters
V|cl|0.01|cl centilitro centilitri
V|dl|0.1|dl decilitro decilitri
V|hl|100|hl ettolitro ettolitri
V|m³|1000|m3 m³ mc m^3 metri_cubi metro_cubo metri_cubici cubic_meters cubic_metres
V|cm³|0.001|cm3 cm³ cc cm^3 centimetri_cubi centimetro_cubo
V|gal (US)|3.785411784|gal gallone galloni gallon gallons
V|fl oz (US)|0.0295735295625|fl_oz once_liquide fluid_ounces fluid_ounce
V|cup (US)|0.2365882365|cup cups
M|kg|1|kg chilo chili chilogrammo chilogrammi kilo kilos kilogram kilograms
M|g|0.001|g gr grammo grammi gram grams
M|mg|0.000001|mg milligrammo milligrammi milligrams
M|hg|0.1|hg etto etti ettogrammo ettogrammi
M|q|100|q quintale quintali
M|t|1000|t ton tonnellata tonnellate tonne tonnes
M|lb|0.45359237|lb lbs libbra libbre pound pounds
M|oz|0.028349523125|oz oncia once ounce ounces
T|s|1|s sec secondo secondi second seconds
T|ms|0.001|ms millisecondo millisecondi milliseconds
T|min|60|min minuto minuti minute minutes
T|h|3600|h ora ore hour hours hr hrs
T|d|86400|d giorno giorni day days gg
T|wk|604800|settimana settimane week weeks
S|m/s|1|m/s mps metri_al_secondo meters_per_second metres_per_second
S|km/h|5/18|km/h kmh kph chilometri_orari chilometri_all'ora km_all'ora km_orari kilometers_per_hour kilometres_per_hour
S|mph|0.44704|mph miglia_orarie miglia_all'ora miles_per_hour
S|kn|463/900|kn kt nodo nodi knot knots
D|bit|1/8|bit bits
D|byte|1|B byte bytes
D|kB|1000|kB KB kilobyte kilobytes
D|MB|1000000|MB mega megabyte megabytes
D|GB|1000000000|GB giga gigabyte gigabytes
D|TB|1000000000000|TB tera terabyte terabytes
D|PB|1000000000000000|PB petabyte petabytes
D|KiB|1024|KiB kibibyte
D|MiB|1048576|MiB mebibyte
D|GiB|1073741824|GiB gibibyte
D|TiB|1099511627776|TiB tebibyte
D|kbit|125|kb kbit kilobit
D|Mbit|125000|Mb Mbit megabit
D|Gbit|125000000|Gb Gbit gigabit
B|B/s|1|B/s byte/s
B|kB/s|1000|kB/s KB/s
B|MB/s|1000000|MB/s MBps megabyte_al_secondo megabytes_per_second
B|GB/s|1000000000|GB/s gigabyte_al_secondo gigabytes_per_second
B|bit/s|1/8|bit/s bps
B|kbit/s|125|kbit/s kb/s kbps
B|Mbit/s|125000|Mbit/s Mb/s Mbps megabit_al_secondo megabits_per_second
B|Gbit/s|125000000|Gbit/s Gb/s Gbps gigabit_al_secondo gigabits_per_second
E|J|1|J joule joules
E|kJ|1000|kJ kilojoule kilojoules
E|cal|4.184|cal caloria calorie_piccole
E|kcal|4184|kcal chilocalorie chilocaloria calorie calories kilocalories
E|Wh|3600|Wh wattora
E|kWh|3600000|kWh chilowattora kilowattora
P|W|1|W watt watts
P|kW|1000|kW kilowatt kilowatts chilowatt
P|MW|1000000|MW megawatt megawatts
P|CV|735.49875|CV cavallo_vapore cavalli_vapore cavalli PS metric_horsepower
P|hp|745.69987158227022|hp horsepower
R|Pa|1|Pa pascal
R|hPa|100|hPa ettopascal
R|kPa|1000|kPa
R|MPa|1000000|MPa
R|bar|100000|bar
R|mbar|100|mbar millibar
R|atm|101325|atm atmosfera atmosfere atmosphere atmospheres
R|psi|6894.757293168361|psi
R|mmHg|133.322387415|mmHg torr
H|°C|1|°C C celsius gradi_celsius gradi_centigradi gradi_c centigradi °celsius degrees_celsius
H|°F|1|°F F fahrenheit gradi_fahrenheit gradi_f °fahrenheit degrees_fahrenheit
H|K|1|K kelvin gradi_kelvin
";

fn units() -> &'static [Unit] {
    static U: OnceLock<Vec<Unit>> = OnceLock::new();
    U.get_or_init(|| {
        TABLE
            .lines()
            .filter_map(|l| {
                let mut p = l.split('|');
                let kind = match p.next()? {
                    "L" => Kind::Length,
                    "A" => Kind::Area,
                    "V" => Kind::Volume,
                    "M" => Kind::Mass,
                    "T" => Kind::Time,
                    "S" => Kind::Speed,
                    "D" => Kind::Data,
                    "B" => Kind::Rate,
                    "E" => Kind::Energy,
                    "P" => Kind::Power,
                    "R" => Kind::Pressure,
                    "H" => Kind::Heat,
                    _ => return None,
                };
                Some(Unit { kind, sign: p.next()?, size: fraction(p.next()?), names: p.next()?.split(' ').map(|n| n.trim_end_matches('"').replace('_', " ")).collect() })
            })
            .collect()
    })
}

/// The unit that is written like this in a result.
pub(crate) fn named(sign: &str) -> Option<&'static Unit> {
    units().iter().find(|u| u.sign == sign)
}

/// The unit a text begins with, and how long its name is. `after_number`: "5 in" is five inches, in "km in miles" it is a word.
pub(crate) fn unit_at(text: &str, after_number: bool) -> Option<(&'static Unit, usize)> {
    let mut best: Option<(&'static Unit, usize, bool)> = None;
    let first = text.as_bytes().first()?.to_ascii_lowercase();
    for u in units() {
        for name in &u.names {
            if name.as_bytes()[0].to_ascii_lowercase() != first {
                continue;
            }
            let Some(head) = text.get(..name.len()) else { continue };
            let same = head == name;
            // "mb" for megabyte, "KM" for km. A capital parts two units only among bits and bytes, and C and F.
            let clear = match u.kind {
                Kind::Data => name.len() != 2 || !name.ends_with('b'),
                // "100 mbps" are bits; "5 mb/s" can be either, and is read only when it is written right.
                Kind::Rate => name.contains(' ') || name.ends_with("bps"),
                _ => true,
            };
            if !same && !(clear && head.eq_ignore_ascii_case(name)) {
                continue;
            }
            if name == "in" && !after_number {
                continue;
            }
            let ends = text[name.len()..].chars().next().is_none_or(|c| !c.is_alphanumeric() && !matches!(c, '/' | '^' | '²' | '³' | '_'));
            if ends && best.as_ref().is_none_or(|(_, l, s)| name.len() > *l || (name.len() == *l && same && !s)) {
                best = Some((u, name.len(), same));
            }
        }
    }
    best.map(|(u, l, _)| (u, l))
}

/// Words that may stand in a conversion. Any other word makes it another question.
const WORDS: &str = " converti convertire convertimi convertimelo trasforma trasformami trasformare quanto quanti quante quanta sono è e' fa fanno ci in a al all' alla di da per i gli le il lo la quant'è
 corrisponde corrispondono equivale equivalgono vale valgono pesa pesano misura misurano mi dici dimmi sai dire dirmi puoi potresti per favore grazie circa esattamente sarebbero sarebbe si può contiene
 convert to into how many much is are there the what what's please change equal equals do does make can you tell me = ? and exactly about gives it be would ";

const ARTICLES: &[(&str, i64, i64)] = &[("un'", 1, 1), ("un ", 1, 1), ("uno ", 1, 1), ("una ", 1, 1), ("mezzo ", 1, 2), ("mezza ", 1, 2), ("a ", 1, 1), ("an ", 1, 1), ("one ", 1, 1)];

fn to_base(v: &BigRational, u: &Unit) -> BigRational {
    let r = |a: i64, b: i64| BigRational::new(BigInt::from(a), BigInt::from(b));
    match u.sign {
        "°F" => (v - r(32, 1)) * r(5, 9),
        "K" => v - r(27315, 100),
        _ => v * &u.size,
    }
}
fn from_base(v: &BigRational, u: &Unit) -> BigRational {
    let r = |a: i64, b: i64| BigRational::new(BigInt::from(a), BigInt::from(b));
    match u.sign {
        "°F" => v * r(9, 5) + r(32, 1),
        "K" => v + r(27315, 100),
        _ => v / &u.size,
    }
}

struct Found {
    n: BigRational,
    from: &'static Unit,
    to: &'static Unit,
}

/// Reads a sentence as a conversion: one quantity, one other unit of the same kind, and only words of a conversion around them.
fn read(sentence: &str, point: Point) -> Option<Found> {
    let mut rest = sentence.trim();
    let mut quantity: Option<(BigRational, &'static Unit)> = None;
    let mut other: Option<&'static Unit> = None;
    while !rest.is_empty() {
        let c = rest.chars().next()?;
        if c.is_whitespace() || matches!(c, '?' | '.' | ',' | ':' | '=' | '!' | '(' | ')' | '→' | '-' | '"') && !(c == '-' && rest[1..].starts_with(|d: char| d.is_ascii_digit())) {
            rest = &rest[c.len_utf8()..];
            continue;
        }
        static NUMBER: OnceLock<regex::Regex> = OnceLock::new();
        let number = NUMBER.get_or_init(|| regex::Regex::new(r"^[-−]?\d+(?:[.,]\d+)*(?:[eE][+-]?\d+)?").expect("number"));
        if let Some(m) = number.find(rest) {
            let s = m.as_str();
            let (minus, body) = s.strip_prefix(['-', '−']).map_or((false, s), |b| (true, b));
            let n = number_at(body, point)?;
            rest = rest[m.end()..].trim_start();
            let (u, len) = unit_at(rest, true)?;
            if quantity.replace((if minus { -n } else { n }, u)).is_some() {
                return None;
            }
            rest = &rest[len..];
            continue;
        }
        // "un miglio", "a mile", "mezzo litro": the number is a word.
        let article = ARTICLES.iter().find(|(w, ..)| rest.get(..w.len()).is_some_and(|h| h.eq_ignore_ascii_case(w)));
        if let Some((w, a, b)) = article.filter(|_| quantity.is_none()) {
            let after = rest[w.len()..].trim_start();
            // "100 km/h a m/s": here the "a" is a direction, and the quantity is already known; "a mile" comes first.
            if let Some((u, len)) = unit_at(after, false) {
                quantity = Some((BigRational::new(BigInt::from(*a), BigInt::from(*b)), u));
                rest = &after[len..];
                continue;
            }
        }
        if let Some((u, len)) = unit_at(rest, false) {
            // One letter alone is a unit only as the thing asked for: "72 F in C".
            let single = len == 1 && !rest.starts_with(['C', 'F', 'K', 'J', 'W', 'B', 'm', 'g', 'l', 't', 'h', 's']);
            if !single {
                if other.replace(u).is_some_and(|o| !std::ptr::eq(o, u)) {
                    return None;
                }
                rest = &rest[len..];
                continue;
            }
        }
        let end = rest.find(|c: char| c.is_whitespace() || matches!(c, '?' | '.' | ',' | ':' | '=' | '!' | '(' | ')')).unwrap_or(rest.len());
        static KNOWN: OnceLock<std::collections::HashSet<&'static str>> = OnceLock::new();
        if !KNOWN.get_or_init(|| WORDS.split_whitespace().collect()).contains(rest[..end].to_lowercase().as_str()) {
            return None;
        }
        rest = &rest[end..];
    }
    let ((n, from), to) = (quantity?, other?);
    (from.kind == to.kind && !std::ptr::eq(from, to)).then_some(Found { n, from, to })
}

/// A result as it is written: whole when it ends, else with six figures. 27.777777778 says no more than 27.7778, and less clearly.
fn written(value: &BigRational, point: Point) -> crate::calc::Said {
    let mut said = say(&Val::Exact(value.clone()), point);
    if !said.exact || said.plain.len() > 14 {
        let v = Val::Exact(value.clone()).f();
        if v != 0.0 && v.is_finite() {
            let decimals = (5 - v.abs().log10().floor() as i32).clamp(0, 12) as usize;
            let short = format!("{v:.decimals$}");
            let short = if short.contains('.') { short.trim_end_matches('0').trim_end_matches('.').to_string() } else { short };
            said.exact = false;
            said.text = crate::calc::write_plain(&short, point);
            said.plain = short;
        }
    }
    said
}

fn told(line: String, notes: Vec<String>, structured: serde_json::Value, start: Instant) -> OmniToolOutput {
    let mut block = format!("**{line}**");
    for n in &notes {
        block.push_str(&format!("\n- {n}"));
    }
    OmniToolOutput {
        tool: "unit_converter".into(),
        title: "Units".into(),
        ok: true,
        verified: true,
        duration_ms: start.elapsed().as_secs_f64() * 1000.0,
        summary: std::iter::once(line).chain(notes).collect::<Vec<_>>().join("; "),
        markdown_block: block,
        structured,
    }
}

/// "12 kWh / 350 W", worked out (quantities.rs).
fn worked(w: &crate::quantities::Worked, point: Point, start: Instant) -> OmniToolOutput {
    let said = written(&w.value, point);
    let unit = w.unit.map_or("", |u| u.sign);
    let mut also = said.also();
    also.extend(say(&Val::Exact(w.value.clone()), point).also());
    also.extend(w.hours.clone());
    let line = format!("{} {} {} {unit}", w.asked, if said.exact { "=" } else { "≈" }, said.text);
    told(line.trim_end().to_string(), w.clock.iter().cloned().collect(), json!({ "expression": w.asked, "to": unit, "result": said.plain, "also": also, "exact": said.exact }), start)
}

fn output(f: &Found, point: Point, italian: bool, start: Instant) -> OmniToolOutput {
    let value = from_base(&to_base(&f.n, f.from), f.to);
    let amount = say(&Val::Exact(f.n.clone()), point);
    let said = written(&value, point);
    let line = format!("{} {} {} {} {}", amount.text, f.from.sign, if said.exact { "=" } else { "≈" }, said.text, f.to.sign);
    let mut notes = Vec::new();
    // Windows counts in 1024 and writes GB: both numbers are met every day.
    let binary = |s: &str| matches!(s, "kB" | "MB" | "GB" | "TB" | "PB").then(|| ["kB", "MB", "GB", "TB", "PB"].iter().position(|x| *x == s).unwrap_or(0) as u32 + 1);
    if let (Some(a), Some(b)) = (binary(f.from.sign), binary(f.to.sign)) {
        let k = BigRational::from_integer(BigInt::from(1024).pow(a)) / BigRational::from_integer(BigInt::from(1024).pow(b));
        let w = say(&Val::Exact(&f.n * k), point);
        notes.push(if italian { format!("Come conta Windows (1024): {} {}", w.text, f.to.sign) } else { format!("As Windows counts (1024): {} {}", w.text, f.to.sign) });
    }
    let mut also = said.also();
    also.extend(say(&Val::Exact(value), point).also());
    told(line, notes, json!({ "input": amount.plain, "from": f.from.sign, "to": f.to.sign, "result": said.plain, "also": also, "exact": said.exact }), start)
}

/// The conversions of a question and the calculations with quantities, one for each sentence that is one.
pub fn run(prompt: &str) -> Vec<OmniToolOutput> {
    if prompt.len() > 8000 {
        return Vec::new();
    }
    let start = Instant::now();
    let numbered = crate::omnibrain_policy::numbered_tasks(prompt) > 0;
    static ENDS: OnceLock<regex::Regex> = OnceLock::new();
    let ends = ENDS.get_or_init(|| regex::Regex::new(r"[?!;](?:\s+|$)|\.(?:\s+|$)").expect("ends"));
    prompt
        .lines()
        .flat_map(|l| {
            let l = if numbered { l.trim_start().trim_start_matches(|c: char| c.is_ascii_digit()).trim_start_matches(['.', ')']) } else { l };
            ends.split(l)
        })
        // Every message passes here: one without a number, not even as a word, goes on at once.
        .filter(|s| s.len() < 200 && (s.bytes().any(|b| b.is_ascii_digit()) || ARTICLES.iter().any(|(w, ..)| s.to_lowercase().contains(w))))
        .filter_map(|s| {
            let italian = is_italian(s);
            let point = point_of(s, italian)?;
            let Some(f) = read(s, point) else { return crate::quantities::read(s, point, italian).map(|w| worked(&w, point, start)) };
            // A temperature below absolute zero, a length below nought: not a quantity of this world.
            let base = to_base(&f.n, f.from);
            let least = if f.from.kind == Kind::Heat { BigRational::new((-27315).into(), 100.into()) } else { BigRational::zero() };
            (base >= least).then(|| output(&f, point, italian, start))
        })
        .take(6)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn result(q: &str) -> String {
        run(q).first().map_or("-".into(), |o| o.summary.clone())
    }

    #[test]
    fn conversions_as_people_ask_them() {
        for (q, want) in [
            ("Converti 100 km/h in m/s", "100 km/h ≈ 27,7778 m/s"),
            ("converti 5 miglia in km", "5 mi = 8,04672 km"),
            ("quanti cm sono 6 ft?", "6 ft = 182,88 cm"),
            ("30 gradi celsius in fahrenheit", "30 °C = 86 °F"),
            ("converti 72 F in C", "72 °F ≈ 22,2222 °C"),
            ("quanto pesano 150 lb in kg?", "150 lb = 68,0388555 kg"),
            ("quanti metri ci sono in un miglio?", "1 mi = 1609,344 m"),
            ("how many feet are in a mile?", "1 mi = 5280 ft"),
            ("convert 5 in to cm", "5 in = 12.7 cm"),
            ("quanti pollici sono 30 cm?", "30 cm ≈ 11,811 in"),
            ("Quanti minuti sono 2,5 ore?", "2,5 h = 150 min"),
            ("quante ore sono 3 giorni", "3 d = 72 h"),
            ("150 CV in kW", "150 CV = 110,3248125 kW"),
            ("quanti litri sono 2 galloni?", "2 gal (US) = 7,570823568 l"),
            ("-40 °C in °F", "-40 °C = -40 °F"),
            ("converti 0 K in °C", "0 K = −273,15 °C"),
            ("quanti ettari sono 25000 mq?", "25.000 m² = 2,5 ha"),
            ("quanti kg sono mezzo quintale", "0,5 q = 50 kg"),
            ("Quanti Mbit sono 50 MB?", "50 MB = 400 Mbit"),
        ] {
            assert_eq!(result(q).replace('−', "-"), want.replace('−', "-"), "{q}");
        }
        assert_eq!(result("Quanti MB sono 2,5 GB?"), "2,5 GB = 2500 MB; Come conta Windows (1024): 2560 MB");
    }

    #[test]
    fn a_story_with_two_units_is_not_a_conversion() {
        for q in [
            "ho corso 5 km in 30 minuti",
            "Un'auto percorre 150 km in 2 ore, qual è la velocità media?",
            "Il mio PC ha 16 GB di RAM e una RTX 5050 da 8 GB",
            "quanti kg sono 5 metri?",
            "La mia connessione è 100 Mbps, quanto ci metto a scaricare un gioco da 50 GB?",
            "Quanti km ci sono da Ravenna a Bologna?",
            "What is 5 km in Japan like?",
            "Quanto è alto l'Everest in piedi?",
            "30 gradi in casa sono troppi?",
            "quanti giorni sono in un mese?",
            "converti -500 °C in °F",
            "converti -3 kg in g",
            "",
            "in in in in",
        ] {
            assert_eq!(result(q), "-", "{q}");
        }
    }

    #[test]
    fn every_unit_there_and_back() {
        for a in units() {
            for b in units().iter().filter(|b| b.kind == a.kind) {
                let n = BigRational::new(BigInt::from(1234567), BigInt::from(1000));
                let there = from_base(&to_base(&n, a), b);
                assert_eq!(from_base(&to_base(&there, b), a), n, "{} {}", a.sign, b.sign);
            }
        }
        // Names are never two things at once.
        for u in units() {
            for name in &u.names {
                let (found, len) = unit_at(name, true).unwrap_or_else(|| panic!("{name}"));
                assert!(std::ptr::eq(found, u) && len == name.len(), "{name} is read as {}", found.sign);
            }
        }
    }
}
