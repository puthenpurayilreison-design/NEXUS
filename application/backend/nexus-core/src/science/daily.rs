//! Questions of every day with one formula behind them: how long a battery lasts and what is left in it, what something consumes and
//! costs, how long a download takes, how long a satellite needs for a turn, and whether a formula can be right at all.
//!
//! As in the rest of the folder: every number of the question must have found its place, or the model answers. "La batteria da 60 Wh ne
//! ha ancora 40" says what is left, and is not taken for what was used.

use super::{Ask, Num, Units, Work, fmt, only};
use serde_json::{Value, json};

const ENERGY: Units = &[
    ("GWh", 1e9), ("MWh", 1e6), ("kwh", 1000.0), ("mWh", 0.001), ("wh", 1.0), ("kilowattora", 1000.0), ("chilowattora", 1000.0), ("wattora", 1.0),
    ("kilowatt hours", 1000.0), ("kilowatt-hours", 1000.0), ("watt hours", 1.0), ("watt-hours", 1.0),
];
const POWER: Units = &[("GW", 1e9), ("MW", 1e6), ("kw", 1000.0), ("mW", 0.001), ("w", 1.0), ("watt", 1.0), ("watts", 1.0), ("kilowatt", 1000.0), ("kilowatts", 1000.0), ("chilowatt", 1000.0)];
/// In ampere-hours.
const CHARGE: Units = &[("mah", 0.001), ("Ah", 1.0), ("ah", 1.0)];
const CURRENT: Units = &[("mA", 0.001), ("ma", 0.001), ("A", 1.0), ("ampere", 1.0), ("amps", 1.0), ("milliampere", 0.001)];
const VOLTS: Units = &[("v", 1.0), ("volt", 1.0), ("volts", 1.0)];
const TIME: Units = &[
    ("s", 1.0), ("sec", 1.0), ("secondi", 1.0), ("seconds", 1.0), ("min", 60.0), ("minuti", 60.0), ("minuto", 60.0), ("minutes", 60.0), ("minute", 60.0), ("-minute", 60.0), ("h", 3600.0), ("ore", 3600.0), ("ora", 3600.0),
    ("hours", 3600.0), ("hour", 3600.0), ("-hour", 3600.0), ("hrs", 3600.0),
];
const DAYS: Units = &[("giorni", 1.0), ("giorno", 1.0), ("days", 1.0), ("day", 1.0), ("settimane", 7.0), ("settimana", 7.0), ("weeks", 7.0), ("week", 7.0)];
/// In bytes. "gb" in small letters is the size of a file; "Gb" is a gigabit.
const DATA: Units = &[
    ("TB", 1e12), ("GB", 1e9), ("MB", 1e6), ("kB", 1e3), ("tb", 1e12), ("gb", 1e9), ("mb", 1e6), ("kb", 1e3), ("Tb", 1.25e11), ("Gb", 1.25e8), ("Mb", 1.25e5), ("tib", 1_099_511_627_776.0), ("gib", 1_073_741_824.0),
    ("mib", 1_048_576.0), ("gbit", 1.25e8), ("mbit", 1.25e5), ("terabyte", 1e12), ("terabytes", 1e12), ("gigabyte", 1e9), ("gigabytes", 1e9), ("megabyte", 1e6), ("megabytes", 1e6), ("giga", 1e9), ("mega", 1e6),
];
/// In bytes a second. "mb/s" in small letters can be either of the two, and is not read.
const RATE: Units = &[
    ("GB/s", 1e9), ("MB/s", 1e6), ("kB/s", 1e3), ("KB/s", 1e3), ("Gb/s", 1.25e8), ("Mb/s", 1.25e5), ("kb/s", 125.0), ("gbit/s", 1.25e8), ("mbit/s", 1.25e5), ("kbit/s", 125.0), ("gbps", 1.25e8), ("mbps", 1.25e5), ("kbps", 125.0),
    ("MBps", 1e6), ("megabit al secondo", 1.25e5), ("megabit", 1.25e5), ("megabits per second", 1.25e5), ("gigabit al secondo", 1.25e8), ("gigabits per second", 1.25e8), ("megabyte al secondo", 1e6), ("megabytes per second", 1e6),
];
const KM: Units = &[("km", 1.0), ("chilometri", 1.0), ("kilometers", 1.0), ("kilometres", 1.0)];

/// "61 min 42.86 s", "4 h 30 min", "3 d 12 h": the largest pieces that say it.
fn clock(seconds: f64) -> String {
    if seconds < 7200.0 {
        let min = (seconds / 60.0).floor();
        let rest = ((seconds - min * 60.0) * 100.0).round() / 100.0;
        return match (min > 0.0, rest > 0.0) {
            (true, true) => format!("{min} min {} s", fmt2(rest)),
            (true, false) => format!("{min} min"),
            _ => format!("{} s", fmt2(rest)),
        };
    }
    let min = (seconds / 60.0).round() as u64;
    let (d, h, m) = if min >= 72 * 60 { (min / 1440, min % 1440 / 60, 0) } else { (0, min / 60, min % 60) };
    [(d, "d"), (h, "h"), (m, "min")].iter().filter(|(n, _)| *n > 0).map(|(n, u)| format!("{n} {u}")).collect::<Vec<_>>().join(" ")
}
/// "1.1111 h (66 min 40 s)", and "4 h" once.
fn with_clock(said: String, clock: &str) -> String {
    if said == clock { said } else { format!("{said} ({clock})") }
}
fn fmt2(v: f64) -> String {
    format!("{v:.2}").trim_end_matches('0').trim_end_matches('.').to_string()
}
fn round(v: f64, places: i32) -> f64 {
    let k = 10f64.powi(places);
    (v * k).round() / k
}
fn wh(v: f64) -> String {
    if v.abs() >= 1000.0 { format!("{} kWh", fmt(v / 1000.0, 6)) } else { format!("{} Wh", fmt(v, 6)) }
}
fn watt(v: f64) -> String {
    if v.abs() >= 1000.0 { format!("{} kW", fmt(v / 1000.0, 6)) } else { format!("{} W", fmt(v, 6)) }
}

/// The question without the code in it: what a program calls `load_w: 42.0` was not said by anybody.
fn prose(ask: &Ask) -> Option<String> {
    ask.raw.contains("```").then(|| re!(r"(?s)```.*?(?:```|$)").replace_all(ask.raw, " ").into_owned())
}

const BATTERY: &[&str] = &["batteria", "batterie", "accumulatore", "power bank", "powerbank", "battery", "batteries", "battery pack", "ups", "gruppo di continuità"];

/// The part of a battery that may be used: "18% usable reserve", "utilizzabile all'80%". `Err`: a percentage that says something else.
fn usable(ask: &Ask) -> Result<Option<f64>, ()> {
    let (mut found, mut all) = (Vec::new(), 0);
    for c in re!(r"(\d+(?:\.\d+)?)\s*%").captures_iter(&ask.low) {
        let (Some(m), Some(n)) = (c.get(0), c.get(1)) else { continue };
        all += 1;
        let after = re!(r"^\s*(?:of (?:it|its capacity) )?(?:is )?(?:usable|available|utilizzabil|disponibil|effettiv|di riserva|reserve|dod|depth of discharge|di scarica|della capacit)").is_match(&ask.low[m.end()..]);
        let before = re!(r"(?:usable|utilizzabil\w*|disponibil\w*|dod|depth of discharge|profondità di scarica|scaric\w+|usare|usarne|use)\s*(?:=|:|at|to|al|all'|fino al|fino all'|solo il|solo l'|only|il|l'|of|per il|per l')?\s*$").is_match(&ask.low[..m.start()]);
        if (after || before) && n.as_str().parse::<f64>().is_ok_and(|v| v > 0.0 && v <= 100.0) {
            found.extend(n.as_str().parse::<f64>());
        }
    }
    match (all, only(&found)) {
        (0, _) => Ok(None),
        (n, Some(v)) if found.len() == n => Ok(Some(v / 100.0)),
        _ => Err(()),
    }
}

/// How long a battery feeds a load, and whether that is enough.
pub fn battery(ask: &Ask) -> Option<Work> {
    if let Some(text) = prose(ask) {
        return battery(&Ask::new(&text));
    }
    let lasts = ask.has(&["quanto dura", "quanto durer", "quanto tempo", "per quanto", "quante ore", "quanti minuti", "how long", "how many hours", "how many minutes", "autonomia", "runtime", "holdover", "battery life", "resiste", "regge", "surviv"])
        || ask.word(&["basta", "last", "lasts", "durata", "enough"]);
    if !ask.word(BATTERY) || !lasts || !ask.bare().is_empty() && !ask.word(&["ups"]) {
        return None;
    }
    let share = usable(ask).ok()?;
    // What it holds, in Wh: said, or its charge by its voltage. With a charge and a current the voltage is not needed.
    let energy = ask.quantities(ENERGY);
    let (held, load, unit) = match (energy.len(), ask.quantities(CHARGE).len()) {
        (0, 0) => return None,
        (0, _) => {
            let (ah, volts) = (ask.qty(CHARGE)?, ask.qty(VOLTS));
            match (ask.quantities(POWER).len(), ask.quantities(CURRENT).len()) {
                (0, 1..) => (ah, ask.qty(CURRENT)?, "Ah"),
                (1.., 0) => (ah * volts?, ask.qty(POWER)?, "Wh"),
                _ => return None,
            }
        }
        (_, 0) if ask.quantities(CURRENT).is_empty() => (ask.qty(ENERGY)?, ask.qty(POWER)?, "Wh"),
        _ => return None,
    };
    if !(held > 0.0 && load > 0.0) || !ask.quantities(DAYS).is_empty() {
        return None;
    }
    // A time in the question is one to get through, or something this formula knows nothing of (two hours to charge it).
    let asked = ask.quantities(TIME);
    let need = match asked.len() {
        0 => None,
        _ if ask.has(&["eclips", "eclisse", "blackout", "black out", "outage", "surviv", "resiste", "regge"]) || ask.word(&["basta", "enough"]) => Some(only(&asked.iter().map(|q| q.v).collect::<Vec<_>>())?),
        _ => return None,
    };
    let can = held * share.unwrap_or(1.0);
    let hours = can / load;
    let say = |v: f64| if unit == "Wh" { wh(v) } else if v < 1.0 { format!("{} mAh", fmt(v * 1000.0, 6)) } else { format!("{} Ah", fmt(v, 6)) };
    let drawn = if unit == "Wh" { watt(load) } else if load < 1.0 { format!("{} mA", fmt(load * 1000.0, 6)) } else { format!("{} A", fmt(load, 6)) };
    let mut w = Work::new("battery_time", ask.t("Quanto dura una batteria", "How long a battery lasts"));
    if let Some(s) = share {
        w = w.step(ask.t("Parte che si può usare", "The part that can be used"), format!("{} × {}% = {}", say(held), fmt(s * 100.0, 4), say(can)));
    }
    w = w.step(ask.t("Durata", "Time"), format!("{} / {drawn} = {} h", say(can), fmt(hours, 7)));
    let time = clock(hours * 3600.0);
    let mut data = json!({ "held": held, "usable": round(can, 6), "unit": unit, "load": load, "hours": round(hours, 6), "clock": time });
    let mut summary = format!("t = {}", with_clock(format!("{} h", fmt(hours, 5)), &time));
    if let Some(sec) = need.filter(|s| *s > 0.0) {
        let wants = load * sec / 3600.0;
        let (left, most) = (can - wants, can / (sec / 3600.0));
        let enough = left >= -1e-9;
        data["needed_seconds"] = json!(sec);
        data["enough"] = json!(enough);
        data["left"] = json!(round(left, 6));
        w = w.step(ask.t("Servono", "It needs"), format!("{drawn} × {} = {}", clock(sec), say(wants)));
        let verdict = if enough {
            format!("{} {}", ask.t("basta, e avanzano", "it is enough, with"), say(left)) + ask.t("", " left")
        } else {
            let gap = if unit == "Wh" { watt(most) } else { format!("{} A", fmt(most, 5)) };
            format!("{} {}; {} {gap}", ask.t("non basta, mancano", "it is not enough, short of"), say(-left), ask.t("per farcela il carico può essere al massimo", "to get through it the load can be at most"))
        };
        summary = format!("{summary}: {verdict}");
    }
    w = w.step(ask.t("Non contato", "Not counted"), ask.t("perdite del convertitore, freddo, età della batteria", "losses of the converter, cold, age of the battery"));
    Some(w.result(summary, data))
}

/// What is left in a battery, when it is said what it holds, where it starts and what was used.
pub fn battery_left(ask: &Ask) -> Option<Work> {
    if prose(ask).is_some() || !ask.word(BATTERY) || !ask.has(&["rest", "rimane", "rimang", "rimast", "remain", "left", "percent", "%", "avanz"]) || !ask.quantities(POWER).is_empty() || !ask.quantities(TIME).is_empty() || !ask.bare().is_empty() {
        return None;
    }
    let (mut holds, mut starts, mut used, mut now) = (Vec::new(), Vec::new(), Vec::new(), Vec::new());
    let all = ask.quantities(ENERGY);
    for q in &all {
        let (before, after) = (&ask.low[..q.at], &ask.low[q.end..]);
        let is_used = re!(r"(?:consum\w*|\buses?|\busing|\bused|\bspent|\bdrain\w*|\busa|\busat\w*|\bspes\w*)\s+(?:(?:another|about|altri|circa|già)\s+)?$").is_match(before) || re!(r"^\s*(?:(?:are|were|have been|sono stati|sono)\s+)?(?:consum|used|spent|usat)").is_match(after);
        let is_start = re!(r"(?:\bstarts? (?:with|at|from)|\bparte (?:con|da)|\biniz\w+ (?:con|da)|\bstarting (?:with|at|from)|\bcontains|\bcontiene|\bholding|\bcharged to|\bcarica (?:a|di))\s*$").is_match(before);
        let is_all = re!(r"^\s*(?:nominal\s+|nominali\s+)?(?:battery|battery pack|pack|capacity|power bank|di capacit|nominali)").is_match(after) || re!(r"(?:batteria|accumulatore|capacità|capacity|power bank)\s*(?:nominale\s*)?(?:da|di|of|=|:|è|is)?\s*$").is_match(before);
        let is_now = re!(r"(?:\bancora|\bstill has|\bhas|\brest\w+|\brimang\w+|\brimane)\s*$").is_match(before) || re!(r"^\s*(?:left|remaining|rimast|residu|restant)").is_match(after);
        match (is_used, is_start, is_all, is_now) {
            (true, false, false, false) => used.push(q.v),
            (false, true, false, false) => starts.push(q.v),
            (false, false, true, false) => holds.push(q.v),
            (false, false, false, true) => now.push(q.v),
            _ => return None,
        }
    }
    let full = only(&holds)?;
    let start = if starts.is_empty() { full } else { only(&starts)? };
    let gone = match (used.as_slice(), now.as_slice()) {
        ([v], []) => *v,
        ([], [v]) if starts.is_empty() => full - v,
        _ => return None,
    };
    let left = start - gone;
    if left < 0.0 || gone < 0.0 || start > full || full <= 0.0 || re!(r"\d\s*%").is_match(&ask.low) {
        return None;
    }
    let (of_all, of_start) = (left / full * 100.0, left / start * 100.0);
    let mut w = Work::new("battery_left", ask.t("Quello che resta nella batteria", "What is left in the battery"));
    if !used.is_empty() {
        w = w.step(ask.t("Resta", "Left"), format!("{} − {} = {}", wh(start), wh(gone), wh(left)));
    }
    w = w.step(ask.t("Della batteria intera", "Of the whole battery"), format!("{} / {} = {:.4}%", wh(left), wh(full), of_all));
    if !starts.is_empty() {
        w = w.step(ask.t("Di quello che c'era", "Of what was in it"), format!("{} / {} = {:.4}%", wh(left), wh(start), of_start));
    }
    Some(w.result(format!("{} = {}%", wh(left), fmt(of_all, 6)), json!({ "full": full, "start": start, "used": gone, "left": round(left, 6), "percent_of_full": round(of_all, 4), "percent_of_start": round(of_start, 4) })))
}

/// "0,25 €/kWh", "at $0.15 per kWh", "25 cent al kWh": the price, its sign, and the number as it was written.
fn price(low: &str) -> Option<(f64, &'static str, f64)> {
    let c = re!(r"([€$£])?\s*(\d+(?:\.\d+)?)\s*(€|\$|£|euro|eur|dollari|dollars?|usd|sterline|pounds?|cent(?:esimi|s)?)?\s*(?:/|al|a|per|ogni|each|il)\s*kwh").captures(low)?;
    let v: f64 = c[2].parse().ok()?;
    let sign = c.get(1).or(c.get(3)).map_or("", |m| m.as_str());
    Some(match sign {
        "$" | "dollari" | "dollar" | "dollars" | "usd" => (v, "$", v),
        "£" | "sterline" | "pound" | "pounds" => (v, "£", v),
        s if s.starts_with("cent") => (v / 100.0, "€", v),
        "" => return None,
        _ => (v, "€", v),
    })
}

/// What something that is switched on consumes, and what that costs.
pub fn consumption(ask: &Ask) -> Option<Work> {
    if prose(ask).is_some() || ask.word(BATTERY) {
        return None;
    }
    let cost = ask.has(&["quanto cost", "quanto spend", "quanto pag", "bolletta", "how much does it cost", "how much will it cost"]) || ask.word(&["costo", "costa", "cost", "costs", "spesa"]);
    if !cost && !ask.has(&["quanto consum", "quanta energia", "quanta corrente", "quanti kwh", "how much energy", "how much electricity", "how much power", "how many kwh", "energy consumption", "consumo di ", "consumption of "]) {
        return None;
    }
    let (load, price) = (ask.qty(POWER)?, price(&ask.low));
    if load <= 0.0 || cost && price.is_none() || !ask.quantities(ENERGY).is_empty() {
        return None;
    }
    // Every number but the price and the power is a time.
    let bare = ask.bare();
    if bare.iter().any(|b| price.is_none_or(|(_, _, said)| (said - b).abs() > 1e-9)) || ask.has(&["%"]) {
        return None;
    }
    let times = ask.quantities(TIME);
    let always = ask.has(&["24/7", "24 ore su 24", "24h su 24", "sempre acces", "always on", "giorno e notte", "day and night"]);
    let a_day = |q: &Num| re!(r"^\s*(?:al giorno|ogni giorno|al dì|/\s*giorno|a day|per day|every day|each day|/\s*day|daily)\b").is_match(&ask.low[q.end..]);
    // "al giorno" is a day too, but it counts nothing.
    let days: Vec<f64> = ask.quantities(DAYS).iter().map(|q| q.v).collect();
    let long = if ask.has(&["al mese", "in un mese", "ogni mese", "per month", "a month", "monthly", "mensil"]) {
        Some((30.0, ask.t("un mese di 30 giorni", "a month of 30 days")))
    } else if ask.has(&["all'anno", "in un anno", "ogni anno", "per year", "a year", "yearly", "annu"]) {
        Some((365.0, ask.t("un anno di 365 giorni", "a year of 365 days")))
    } else if ask.has(&["in un giorno", "in a day", "in one day"]) {
        Some((1.0, ask.t("un giorno", "one day")))
    } else {
        None
    };
    let (hours, how) = if always {
        let n = match (days.as_slice(), long) {
            ([n], None) => *n,
            ([], Some((n, _))) => n,
            _ => return None,
        };
        (24.0 * n, format!("24 h × {}", fmt(n, 6)))
    } else {
        match times.as_slice() {
            [t] if a_day(t) => {
                let (n, note) = match (days.as_slice(), long) {
                    ([n], None) => (*n, String::new()),
                    ([], Some((n, note))) => (n, format!(" ({note})")),
                    ([], None) => (1.0, String::new()),
                    _ => return None,
                };
                (t.v / 3600.0 * n, format!("{} h × {}{note}", fmt(t.v / 3600.0, 6), fmt(n, 6)))
            }
            [t] if days.is_empty() && long.is_none() => (t.v / 3600.0, format!("{} h", fmt(t.v / 3600.0, 6))),
            _ => return None,
        }
    };
    if hours <= 0.0 {
        return None;
    }
    let energy = load * hours;
    let mut w = Work::new("consumption", ask.t("Consumo", "Consumption")).step(ask.t("Energia", "Energy"), format!("{} × {how} = {}", watt(load), wh(energy)));
    let mut data = json!({ "power_w": load, "hours": hours, "kwh": round(energy / 1000.0, 6) });
    let mut summary = format!("E = {}", wh(energy));
    if let Some((p, sign, _)) = price {
        let total = energy / 1000.0 * p;
        w = w.step(ask.t("Costo", "Cost"), format!("{} kWh × {} {sign} = {total:.2} {sign}", fmt(energy / 1000.0, 6), fmt(p, 6)));
        data["cost"] = json!(round(total, 2));
        summary = if cost { format!("{total:.2} {sign} ({})", wh(energy)) } else { format!("{summary}, {total:.2} {sign}") };
    }
    Some(w.result(summary, data))
}

/// How long something needs to come or go over a line.
pub fn transfer(ask: &Ask) -> Option<Work> {
    let moves = ask.has(&["scaric", "download", "upload", "trasfer", "transfer", "copiare", "copia", "inviare", "invio", "caricare", "caricamento", "mandare", "to send", "to copy", "to move", "backup"]);
    let asks = ask.has(&["quanto ci mett", "quanto ci vuole", "quanto tempo", "quanto impieg", "quanti minuti", "quante ore", "how long", "how many minutes", "how many hours", "how much time", "in quanto"]) || ask.word(&["tempo", "time"]);
    if !(moves && asks) || prose(ask).is_some() || !ask.bare().is_empty() || ask.has(&["%"]) || !ask.quantities(TIME).is_empty() {
        return None;
    }
    let (size, rate) = (ask.qty(DATA)?, ask.qty(RATE)?);
    if ask.quantities(DATA).len() != 1 || !(size > 0.0 && rate > 0.0) {
        return None;
    }
    let sec = size / rate;
    let time = clock(sec);
    let bytes = |v: f64| if v >= 1e9 { format!("{} GB", fmt(v / 1e9, 6)) } else { format!("{} MB", fmt(v / 1e6, 6)) };
    let first = if sec >= 3600.0 { format!("{} h", fmt(sec / 3600.0, 5)) } else if sec >= 60.0 { format!("{} min", fmt(sec / 60.0, 5)) } else { format!("{} s", fmt(sec, 5)) };
    Some(
        Work::new("transfer_time", ask.t("Tempo di trasferimento", "Time to move it"))
            .step(ask.t("Linea", "Line"), format!("{} Mbit/s = {} MB/s", fmt(rate * 8.0 / 1e6, 6), fmt(rate / 1e6, 6)))
            .step(ask.t("Tempo", "Time"), format!("{} / {} MB/s = {} s", bytes(size), fmt(rate / 1e6, 6), fmt(sec, 6)))
            .step(ask.t("A linea piena", "On a full line"), ask.t("quella vera è un po' più lenta: conta anche il server", "a real one is a little slower, and the server counts too"))
            .result(format!("t = {}", with_clock(first, &time)), json!({ "bytes": size, "bytes_per_second": rate, "seconds": round(sec, 2), "clock": time })),
    )
}

/// The turn of a satellite round the Earth at a height, on a circle.
pub fn orbit(ask: &Ask) -> Option<Work> {
    if let Some(text) = prose(ask) {
        return orbit(&Ask::new(&text));
    }
    let about = ask.has(&["satellit", "orbit"]) && ask.has(&["period", "quanto ci mette", "how long", "velocità", "speed", "velocity", "ogni quanto", "how often"]);
    let elsewhere = ask.word(&["marte", "mars", "luna", "moon", "giove", "jupiter", "venere", "venus", "saturno", "saturn", "sole", "sun", "mercurio", "mercury", "ellittica", "elliptical", "perigeo", "perigee", "geostazionari", "geostationary", "nettuno", "neptune", "urano", "uranus", "plutone", "pluto"]);
    let km = ask.quantities(KM);
    if !about || elsewhere || km.len() != 1 || !(120.0..=100_000.0).contains(&km[0].v) {
        return None;
    }
    // A height, and not the length of something: said as one, or right beside the orbit.
    let from = ask.low[..km[0].at].char_indices().rev().nth(40).map_or(0, |(i, _)| i);
    let near: String = ask.low[from..].chars().take(110).collect();
    if !["orbit", "altezza", "altitudine", "quota", "altitude", "height", "above", "sopra"].iter().any(|w| near.contains(w)) {
        return None;
    }
    const EARTH: f64 = 6378.0;
    const MU: f64 = 398_600.0;
    let (h, r) = (km[0].v, EARTH + km[0].v);
    let minutes = std::f64::consts::TAU * (r.powi(3) / MU).sqrt() / 60.0;
    let speed = (MU / r).sqrt();
    let shadow = minutes * 2.0 * (EARTH / r).asin() / std::f64::consts::TAU;
    // A longer darkness than the shadow of the Earth can make was not worked out from this orbit.
    let dark = ask.has(&["eclips", "eclisse"]).then(|| only(&ask.qtys(TIME))).flatten().map(|s| s / 60.0).filter(|m| *m > shadow + 2.0);
    let note = dark.map(|m| {
        ask.t("Su un cerchio a questa quota l'ombra della Terra dura al massimo {max} minuti: i {n} della domanda sono un requisito, non un'eclissi di questa orbita.", "On a circle at this height the shadow of the Earth lasts {max} minutes at most: the {n} of the question are a requirement, not an eclipse of this orbit.")
            .replace("{max}", &fmt(shadow, 3))
            .replace("{n}", &fmt(m, 4))
    });
    let mut w = Work::new("orbit_period", ask.t("Giro attorno alla Terra", "A turn round the Earth"))
        .step(ask.t("Raggio", "Radius"), format!("6378 km + {} km = {} km", fmt(h, 6), fmt(r, 7)))
        .step(ask.t("Periodo", "Period"), format!("T = 2π√(r³/μ) = {} min, μ = 398600 km³/s²", fmt(minutes, 4)))
        .step(ask.t("Velocità", "Speed"), format!("v = √(μ/r) = {} km/s", fmt(speed, 4)))
        .step(ask.t("Vale per", "It holds for"), ask.t("un'orbita circolare, senza l'attrito dell'aria: è un calcolo, non una misura", "a circular orbit, without the drag of the air: worked out, not measured"));
    if let Some(n) = &note {
        w = w.step(ask.t("Attenzione", "Careful"), n.clone());
    }
    Some(w.result(format!("T = {} min, v = {} km/s", fmt(minutes, 4), fmt(speed, 4)), json!({ "height_km": h, "radius_km": r, "minutes": round(minutes, 2), "speed_km_s": round(speed, 3), "longest_shadow_min": round(shadow, 2), "note": note })))
}

/// Length, mass, time, current.
type Dims = [i32; 4];
const NAMES: &[(&str, &str, Dims)] = &[
    ("velocità", "velocity", [1, 0, -1, 0]), ("speed", "speed", [1, 0, -1, 0]), ("velocity", "velocity", [1, 0, -1, 0]), ("spazio", "distance", [1, 0, 0, 0]), ("distanza", "distance", [1, 0, 0, 0]), ("distance", "distance", [1, 0, 0, 0]),
    ("displacement", "displacement", [1, 0, 0, 0]), ("spostamento", "displacement", [1, 0, 0, 0]), ("altezza", "height", [1, 0, 0, 0]), ("height", "height", [1, 0, 0, 0]), ("tempo", "time", [0, 0, 1, 0]), ("time", "time", [0, 0, 1, 0]),
    ("duration", "duration", [0, 0, 1, 0]), ("accelerazione", "acceleration", [1, 0, -2, 0]), ("acceleration", "acceleration", [1, 0, -2, 0]), ("massa", "mass", [0, 1, 0, 0]), ("mass", "mass", [0, 1, 0, 0]), ("forza", "force", [1, 1, -2, 0]),
    ("force", "force", [1, 1, -2, 0]), ("quantità di moto", "momentum", [1, 1, -1, 0]), ("momentum", "momentum", [1, 1, -1, 0]), ("energia", "energy", [2, 1, -2, 0]), ("energy", "energy", [2, 1, -2, 0]), ("lavoro", "work", [2, 1, -2, 0]),
    ("work", "work", [2, 1, -2, 0]), ("potenza", "power", [2, 1, -3, 0]), ("power", "power", [2, 1, -3, 0]), ("tensione", "voltage", [2, 1, -3, -1]), ("voltage", "voltage", [2, 1, -3, -1]), ("corrente", "current", [0, 0, 0, 1]),
    ("current", "current", [0, 0, 0, 1]), ("resistenza", "resistance", [2, 1, -3, -2]), ("resistance", "resistance", [2, 1, -3, -2]), ("carica", "charge", [0, 0, 1, 1]), ("charge", "charge", [0, 0, 1, 1]), ("superficie", "area", [2, 0, 0, 0]),
    ("area", "area", [2, 0, 0, 0]), ("volume", "volume", [3, 0, 0, 0]), ("pressione", "pressure", [-1, 1, -2, 0]), ("pressure", "pressure", [-1, 1, -2, 0]), ("densità", "density", [-3, 1, 0, 0]), ("density", "density", [-3, 1, 0, 0]),
    ("frequenza", "frequency", [0, 0, -1, 0]), ("frequency", "frequency", [0, 0, -1, 0]),
];

/// "L/T", "L·T", "M·L/T^2"
fn written(d: Dims) -> String {
    let part = |up: bool| [("M", d[1]), ("L", d[0]), ("T", d[2]), ("I", d[3])].iter().filter(|(_, n)| if up { *n > 0 } else { *n < 0 }).map(|(s, n)| if n.abs() == 1 { (*s).to_string() } else { format!("{s}^{}", n.abs()) }).collect::<Vec<_>>().join("·");
    match (part(true), part(false)) {
        (a, b) if a.is_empty() && b.is_empty() => "1".into(),
        (a, b) if b.is_empty() => a,
        (a, b) => format!("{}/{b}", if a.is_empty() { "1".into() } else { a }),
    }
}

/// "Is velocity = distance × time right?": the two sides must be the same kind of quantity.
pub fn dimensions(ask: &Ask) -> Option<Work> {
    if !ask.has(&["dimension", "verif", "valid", "corrett", "giust", "sbaglia", "controll", "check", "wrong"]) && !ask.word(&["right", "correct", "è vero"]) {
        return None;
    }
    let names = NAMES.iter().map(|n| n.0).collect::<Vec<_>>().join("|");
    static R: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let c = R.get_or_init(|| regex::Regex::new(&format!(r"\b({names})\s*=\s*({names})\s*([*×x·/÷:])\s*({names})\b(?P<more>\s*[-+*×x·/÷:^²³(]?)")).expect("names")).captures(&ask.low)?;
    if c["more"].trim() != "" {
        return None;
    }
    let of = |i: usize| NAMES.iter().find(|n| n.0 == &c[i]).map(|n| n.2);
    let (left, a, b) = (of(1)?, of(2)?, of(4)?);
    let times = !matches!(&c[3], "/" | "÷" | ":");
    let put = |plus: bool| {
        let mut d = a;
        d.iter_mut().zip(b).for_each(|(x, y)| *x += if plus { y } else { -y });
        d
    };
    let right = put(times);
    let ok = left == right;
    let sign = |t: bool| if t { "×" } else { "/" };
    let formula = |t: bool| format!("{} = {} {} {}", &c[1], &c[2], sign(t), &c[4]);
    let better = (!ok && put(!times) == left).then(|| formula(!times));
    let verdict = if ok {
        ask.t("le unità tornano", "the units agree").to_string()
    } else {
        format!("{}{}", ask.t("non può essere giusta: le unità non tornano", "it cannot be right: the units do not agree"), better.as_ref().map(|f| format!("; {} {f}", ask.t("torna", "this one does:"))).unwrap_or_default())
    };
    Some(
        Work::new("formula_units", ask.t("Unità di una formula", "The units of a formula"))
            .step(ask.t("A sinistra", "On the left"), format!("{}: {}", &c[1], written(left)))
            .step(ask.t("A destra", "On the right"), format!("{} {} {}: {}", &c[2], sign(times), &c[4], written(right)))
            .result(format!("{}: {verdict}", formula(times)), json!({ "formula": formula(times), "left": written(left), "right": written(right), "agree": ok, "instead": better })),
    )
}

/// Is this the question of "Is velocity = distance × time right?" answered: the word that says so, or the formula that would be.
pub fn says_units(answer: &str, data: &Value) -> bool {
    let low = answer.to_lowercase();
    if data["agree"] == json!(true) {
        return ["right", "valid", "correct", "consisten", "agree", "corrett", "giust", "torna", "valida"].iter().any(|w| low.contains(w));
    }
    let instead = data["instead"].as_str().unwrap_or("\u{0}");
    let same = |s: &str| s.replace(['×', '*', '·'], "x").replace(' ', "").to_lowercase();
    same(&low).contains(&same(instead)) || ["not ", "invalid", "incorrect", "wrong", "mismatch", "non ", "sbagliat", "errat"].iter().any(|w| low.contains(w))
}
