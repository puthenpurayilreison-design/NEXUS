//! Computing and defensive security: identify and compute hashes, decode a JWT (without
//! trusting it), estimate the strength of your own password, ports, HTTP codes,
//! CVSS v3.1 base scores and regular expressions. Nothing here attacks anything.

use super::data::computing;
use super::{Ask, Work, fmt};
use base64::Engine as _;
use serde_json::{Value, json};

/// Text between quotes or backticks, in order.
pub(crate) fn quoted(raw: &str) -> Vec<String> {
    // An apostrophe is no quotation mark: "l'MD5 dell'immagine" quotes nothing.
    let re = re!(r#"`([^`]+)`|"([^"]+)"|“([^”]+)”|«\s*([^»]+?)\s*»|(?:^|[\s(:=,])['‘]([^'’]{1,200})['’](?:$|[\s).,;:?!])"#);
    re.captures_iter(raw)
        .filter_map(|c| {
            (1..=5)
                .find_map(|i| c.get(i))
                .map(|m| m.as_str().to_string())
        })
        .collect()
}

fn after(raw: &str, keys: &[&str]) -> Option<String> {
    let low = super::lower_same_length(raw);
    for k in keys {
        if let Some(i) = low.find(k) {
            let s = raw[i + k.len()..]
                .trim()
                .trim_end_matches(['?', '.'])
                .trim();
            if !s.is_empty() {
                return Some(s.to_string());
            }
        }
    }
    None
}

pub(crate) fn hash_id(ask: &Ask) -> Option<Work> {
    if !ask.has(&[
        "che hash",
        "what hash",
        "tipo di hash",
        "hash type",
        "identify",
        "identifica",
        "riconosci",
        "which hash",
    ]) {
        return None;
    }
    let cand = quoted(ask.raw).into_iter().next().or_else(|| {
        ask.raw
            .split_whitespace()
            .max_by_key(|w| w.len())
            .map(String::from)
    })?;
    let c = cand
        .trim()
        .trim_matches(|ch: char| matches!(ch, '?' | '.' | ',' | '!' | ':' | ';'));
    let hex = c.chars().all(|ch| ch.is_ascii_hexdigit());
    let kinds: Vec<&str> =
        if c.starts_with("$2a$") || c.starts_with("$2b$") || c.starts_with("$2y$") {
            vec!["bcrypt"]
        } else if c.starts_with("$argon2id$")
            || c.starts_with("$argon2i$")
            || c.starts_with("$argon2d$")
        {
            vec!["Argon2"]
        } else if c.starts_with("$6$") {
            vec!["SHA-512 crypt"]
        } else if c.starts_with("$5$") {
            vec!["SHA-256 crypt"]
        } else if c.starts_with("$1$") {
            vec!["MD5 crypt"]
        } else if c.starts_with("$y$") {
            vec!["yescrypt"]
        } else if hex {
            match c.len() {
                32 => vec!["MD5", "NTLM", "MD4"],
                40 => vec!["SHA-1", "RIPEMD-160"],
                56 => vec!["SHA-224", "SHA3-224"],
                64 => vec!["SHA-256", "SHA3-256", "BLAKE2s"],
                96 => vec!["SHA-384", "SHA3-384"],
                128 => vec!["SHA-512", "SHA3-512", "BLAKE2b"],
                _ => return None,
            }
        } else {
            return None;
        };
    let slow = matches!(
        kinds[0],
        "bcrypt" | "Argon2" | "SHA-512 crypt" | "SHA-256 crypt" | "yescrypt"
    );
    Some(
        Work::new("hash_identifier", ask.t("Tipo di hash", "Hash type"))
            .step(
                ask.t("Indizi", "Clues"),
                if hex {
                    format!(
                        "{} {} {}",
                        c.len(),
                        ask.t("cifre esadecimali =", "hex digits ="),
                        c.len() * 4
                    ) + " bit"
                } else {
                    ask.t("prefisso del formato crypt", "crypt format prefix")
                        .to_string()
                },
            )
            .step(
                ask.t("Sicurezza", "Security"),
                if slow {
                    ask.t(
                        "algoritmo lento con sale: adatto alle password",
                        "slow salted algorithm: suitable for passwords",
                    )
                } else {
                    ask.t(
                        "hash veloce: non va usato da solo per salvare password",
                        "fast hash: not suitable alone for storing passwords",
                    )
                },
            )
            .result(
                format!(
                    "{}: {}",
                    ask.t("Probabile", "Likely"),
                    kinds.join(ask.t(" oppure ", " or "))
                ),
                json!({"candidates": kinds}),
            ),
    )
}

pub(crate) fn hash_text(ask: &Ask) -> Option<Work> {
    let algo = [
        "sha-256", "sha256", "sha-512", "sha512", "sha-1", "sha1", "md5",
    ]
    .into_iter()
    .find(|a| ask.word(&[a]))?;
    if ask.has(&["che hash", "what hash", "tipo di hash", "perché", "perche", "why", "sicur", "secure"]) {
        return None;
    }
    // The text in quotes, or the one word after "sha256 di": anything longer may be a sentence about it, or a file.
    let asks = ask.has(&["hash", "calcol", "calculate", "compute", "impronta", "digest"]) || re!(r"^\W*(?:sha-?\d+|md5)\s+(?:di|of|for)\s").is_match(&ask.low);
    let one_word = |s: String| (!s.contains(char::is_whitespace) && !s.contains(['/', '\\'])).then_some(s);
    let text = quoted(ask.raw)
        .into_iter()
        .next()
        .or_else(|| after(ask.raw, &[&format!("{algo} di "), &format!("{algo} of "), &format!("{algo} for ")]).and_then(one_word))
        .filter(|_| asks)?;
    use sha2::Digest;
    let hex = |b: &[u8]| b.iter().map(|x| format!("{x:02x}")).collect::<String>();
    let (name, digest) = match algo {
        "sha-256" | "sha256" => ("SHA-256", hex(&sha2::Sha256::digest(text.as_bytes()))),
        "sha-512" | "sha512" => ("SHA-512", hex(&sha2::Sha512::digest(text.as_bytes()))),
        "sha-1" | "sha1" => ("SHA-1", hex(&sha1::Sha1::digest(text.as_bytes()))),
        _ => ("MD5", hex(&md5::Md5::digest(text.as_bytes()))),
    };
    let weak = matches!(name, "MD5" | "SHA-1");
    let mut w = Work::new("hash_compute", ask.t("Impronta del testo", "Text digest"))
        .step(
            ask.t("Testo (UTF-8)", "Text (UTF-8)"),
            format!("\"{text}\""),
        )
        .step(ask.t("Algoritmo", "Algorithm"), name);
    if weak {
        w = w.step(ask.t("Nota", "Note"), ask.t("MD5 e SHA-1 non sono più sicuri contro le collisioni: va bene solo per controlli non critici", "MD5 and SHA-1 are broken for collisions: fine only for non-critical checks"));
    }
    Some(w.result(digest.clone(), json!({"algorithm": name, "digest": digest})))
}

pub(crate) fn jwt(ask: &Ask) -> Option<Work> {
    if !ask.raw.contains("eyJ") {
        return None;
    }
    let re = re!(r"(eyJ[A-Za-z0-9_-]+)\.(eyJ[A-Za-z0-9_-]+)\.([A-Za-z0-9_-]*)");
    let c = re.captures(ask.raw)?;
    let dec = |s: &str| -> Option<Value> {
        let b = base64::engine::general_purpose::URL_SAFE_NO_PAD
            .decode(s.trim_end_matches('='))
            .ok()?;
        serde_json::from_slice(&b).ok()
    };
    let header = dec(c.get(1)?.as_str())?;
    let payload = dec(c.get(2)?.as_str())?;
    let alg = header["alg"].as_str().unwrap_or("?").to_string();
    let now = chrono::Utc::now().timestamp();
    let when = |k: &str| {
        payload[k]
            .as_i64()
            .and_then(|t| chrono::DateTime::from_timestamp(t, 0))
            .map(|d| d.format("%Y-%m-%d %H:%M UTC").to_string())
    };
    let mut w = Work::new("jwt_decode", ask.t("Token JWT decodificato", "JWT decoded"))
        .step("Header", header.to_string())
        .step("Payload", payload.to_string())
        .step(ask.t("Firma", "Signature"), ask.t("NON verificata: serve la chiave del server; non fidarti del contenuto finché non è verificato", "NOT verified: that needs the server's key; do not trust the content until it is"));
    if let Some(e) = when("exp") {
        let expired = payload["exp"].as_i64().is_some_and(|t| t < now);
        w = w.step(
            ask.t("Scadenza", "Expires"),
            format!(
                "{e}{}",
                if expired {
                    ask.t(" (scaduto)", " (expired)")
                } else {
                    ""
                }
            ),
        );
    }
    if alg.eq_ignore_ascii_case("none") {
        w = w.step(
            ask.t("Attenzione", "Warning"),
            ask.t(
                "alg \"none\": token senza firma, un server non deve accettarlo",
                "alg \"none\": unsigned token, a server must reject it",
            ),
        );
    }
    Some(w.result(
        format!(
            "alg {alg}, {} {}",
            ask.t("soggetto", "subject"),
            payload["sub"].as_str().unwrap_or("—")
        ),
        json!({"header": header, "payload": payload, "verified": false}),
    ))
}

const COMMON: &[&str] = &[
    "password",
    "123456",
    "123456789",
    "qwerty",
    "12345678",
    "111111",
    "1234567",
    "iloveyou",
    "admin",
    "welcome",
    "abc123",
    "letmein",
    "monkey",
    "dragon",
    "football",
    "juventus",
    "napoli",
    "inter",
    "milan",
    "ciao",
    "amore",
    "password1",
    "qwertyuiop",
    "123123",
    "000000",
    "passw0rd",
];

pub(crate) fn password(ask: &Ask) -> Option<Work> {
    if !ask.has(&["password", "passphrase"])
        || !ask.has(&[
            "forte",
            "strong",
            "sicura",
            "secure",
            "entropia",
            "entropy",
            "robusta",
            "debole",
            "weak",
            "quanto ci vuole",
            "how long",
        ])
    {
        return None;
    }
    let pw = quoted(ask.raw).into_iter().next()?;
    let len = pw.chars().count();
    let mut pool = 0u32;
    if pw.chars().any(|c| c.is_ascii_lowercase()) {
        pool += 26;
    }
    if pw.chars().any(|c| c.is_ascii_uppercase()) {
        pool += 26;
    }
    if pw.chars().any(|c| c.is_ascii_digit()) {
        pool += 10;
    }
    if pw.chars().any(|c| c.is_ascii_punctuation() || c == ' ') {
        pool += 33;
    }
    if !pw.is_ascii() {
        pool += 100;
    }
    let mut bits = len as f64 * f64::from(pool.max(1)).log2();
    // Undo common substitutions (p4ssw0rd) before the dictionary check.
    let lower: String = pw
        .to_lowercase()
        .chars()
        .map(|c| match c {
            '0' => 'o',
            '1' => 'i',
            '3' => 'e',
            '4' | '@' => 'a',
            '5' | '$' => 's',
            '7' => 't',
            _ => c,
        })
        .collect();
    let mut issues = Vec::new();
    if let Some(word) = COMMON
        .iter()
        .filter(|c| lower.contains(*c))
        .max_by_key(|c| c.len())
    {
        // A known word costs an attacker only a dictionary lookup, the rest is brute force.
        let rest = len.saturating_sub(word.chars().count()) as f64;
        bits = bits.min((COMMON.len() as f64).log2() + rest * f64::from(pool.max(1)).log2());
        issues.push(ask.t(
            "contiene una parola o password tra le più usate",
            "contains one of the most common words or passwords",
        ));
    }
    let chars: Vec<char> = lower.chars().collect();
    let seq = chars
        .windows(3)
        .filter(|w| (w[1] as i32 - w[0] as i32 == 1) && (w[2] as i32 - w[1] as i32 == 1))
        .count();
    let rep = chars
        .windows(3)
        .filter(|w| w[0] == w[1] && w[1] == w[2])
        .count();
    if seq > 0 {
        bits -= seq as f64 * 4.0;
        issues.push(ask.t("sequenze (abc, 123)", "sequences (abc, 123)"));
    }
    if rep > 0 {
        bits -= rep as f64 * 4.0;
        issues.push(ask.t("caratteri ripetuti", "repeated characters"));
    }
    if len < 12 {
        issues.push(ask.t("meno di 12 caratteri", "shorter than 12 characters"));
    }
    let bits = bits.max(0.0);
    let secs = 2f64.powf(bits) / 2.0 / 1e10; // half the space at 10^10 guesses/s (fast offline hash)
    let human = |s: f64| -> String {
        let (v, u) = if s < 1.0 {
            return ask.t("meno di un secondo", "under a second").into();
        } else if s < 3600.0 {
            (s / 60.0, ask.t("minuti", "minutes"))
        } else if s < 86_400.0 * 2.0 {
            (s / 3600.0, ask.t("ore", "hours"))
        } else if s < 3.15e7 * 2.0 {
            (s / 86_400.0, ask.t("giorni", "days"))
        } else {
            (s / 3.15e7, ask.t("anni", "years"))
        };
        format!("{} {u}", fmt(v, 3))
    };
    let level = if bits < 40.0 {
        ask.t("debole", "weak")
    } else if bits < 60.0 {
        ask.t("media", "fair")
    } else if bits < 80.0 {
        ask.t("forte", "strong")
    } else {
        ask.t("molto forte", "very strong")
    };
    let mut w = Work::new(
        "password_strength",
        ask.t("Robustezza della password", "Password strength"),
    )
    .step(
        ask.t("Lunghezza e caratteri", "Length and characters"),
        format!(
            "{len} {}, {} {pool}",
            ask.t("caratteri", "characters"),
            ask.t("alfabeto ≈", "alphabet ≈")
        ),
    )
    .step(
        ask.t("Entropia stimata", "Estimated entropy"),
        format!("{} bit", fmt(bits, 3)),
    )
    .step(
        ask.t(
            "Tempo medio con 10¹⁰ tentativi/s",
            "Average time at 10¹⁰ guesses/s",
        ),
        human(secs),
    )
    .step(
        ask.t("Privacy", "Privacy"),
        ask.t(
            "calcolata sul computer, non salvata e non inviata",
            "computed on this computer, not saved or sent",
        ),
    );
    if !issues.is_empty() {
        w = w.step(ask.t("Problemi", "Problems"), issues.join(", "));
    }
    Some(w.result(
        format!("{} ({} bit)", level, fmt(bits, 3)),
        json!({"bits": bits, "level": level}),
    ))
}

pub(crate) fn port(ask: &Ask) -> Option<Work> {
    // "Il camion trasporta 25 tonnellate", "una porta da 80 cm": a port of a network has its number right after its name, and nothing after that.
    if !ask.word(&["porta", "porte", "port", "ports"]) {
        return None;
    }
    let ports = computing()["ports"].as_array()?;
    let by_num = re!(r"(?:^|\W)(?:porta|port)\s+(?:di rete\s+|tcp\s+|udp\s+|numero\s+|number\s+|n[.°]\s*)?(\d{1,5})(?:/(?:tcp|udp))?(?:\s*[?.!,;:)]|\s*$|\s+(?:tcp|udp|è|e'|is|serve|usa|used|for|di rete|aperta|open|chiusa|closed|sul|su|on|del router|del firewall)(?:\W|$))")
        .captures(&ask.low)
        .and_then(|c| c[1].parse::<u64>().ok())
        .filter(|n| (1..=65535).contains(n));
    if by_num.is_none() && !re!(r"(?:quale|che|qual è la|what|which)\s+(?:porta|port)\s+(?:di rete\s+)?(?:usa|utilizza|ha|è|does|is|do)?|(?:^|\W)(?:porta|port)\s+(?:di default\s+|predefinita\s+|standard\s+|default\s+)?(?:di|del|dell['’]|per|of|for)\W").is_match(&ask.low) {
        return None;
    }
    let hit = if let Some(n) = by_num {
        ports.iter().find(|p| p[0].as_u64() == Some(n))
    } else {
        ports.iter().find(|p| {
            p[1].as_str().is_some_and(|s| {
                s.split([' ', '(']).next().is_some_and(|name| {
                    ask.low
                        .split(|c: char| !c.is_alphanumeric())
                        .any(|w| w == name)
                })
            })
        })
    };
    let w = Work::new("port_lookup", ask.t("Porte di rete", "Network ports"));
    let Some(p) = hit else {
        return by_num.map(|n| {
            w.step(ask.t("Fonte", "Source"), "IANA").result(
                format!(
                    "{} {n}: {}",
                    ask.t("Porta", "Port"),
                    ask.t(
                        "non è tra le porte comuni nei dati di riferimento",
                        "not among the common ports in the reference data"
                    )
                ),
                json!({"port": n, "service": null}),
            )
        });
    };
    Some(w.step(ask.t("Fonte", "Source"), "IANA").result(
        format!(
            "{} {} → {} · {}",
            ask.t("Porta", "Port"),
            p[0],
            p[1].as_str()?,
            p[2].as_str()?
        ),
        json!({"port": p[0], "service": p[1], "transport": p[2]}),
    ))
}

pub(crate) fn http(ask: &Ask) -> Option<Work> {
    if !ask.has(&[
        "http",
        "codice di stato",
        "status code",
        "errore 4",
        "errore 5",
        "error 4",
        "error 5",
    ]) {
        return None;
    }
    // The number next to the word that makes it a code: a price beside an address of a page is not one.
    let code: u64 = re!(r"(?:http|codice(?:\s+di\s+stato)?|status(?:\s+code)?|errore|error|risposta|response)(?:\s+(?:http|code|codice))*\s*[:=]?\s*([1-5]\d\d)(?:\W|$)|(?:^|\W)([1-5]\d\d)\s+(?:http|not found|forbidden|unauthorized|bad request|bad gateway)")
        .captures(&ask.low)
        .and_then(|c| c.get(1).or_else(|| c.get(2)))
        .and_then(|m| m.as_str().parse().ok())?;
    let list = computing()["http"].as_array()?;
    let name = list
        .iter()
        .find(|c| c[0].as_u64() == Some(code))
        .and_then(|c| c[1].as_str());
    let class = match code / 100 {
        1 => ask.t("informativo", "informational"),
        2 => ask.t("successo", "success"),
        3 => ask.t("reindirizzamento", "redirection"),
        4 => ask.t(
            "errore del client (la richiesta)",
            "client error (the request)",
        ),
        _ => ask.t("errore del server", "server error"),
    };
    Some(
        Work::new("http_status", ask.t("Codice HTTP", "HTTP status"))
            .step(ask.t("Classe", "Class"), class)
            .step(ask.t("Fonte", "Source"), "RFC 9110")
            .result(
                format!(
                    "{code} {}",
                    name.unwrap_or(ask.t("(non standard)", "(non-standard)"))
                ),
                json!({"code": code, "name": name}),
            ),
    )
}

/// CVSS v3.1 base score (FIRST specification, section 7).
pub(crate) fn cvss_score(vector: &str) -> Option<(f64, &'static str)> {
    let mut m = std::collections::HashMap::new();
    for part in vector
        .trim_start_matches("CVSS:3.1/")
        .trim_start_matches("CVSS:3.0/")
        .split('/')
    {
        let (k, v) = part.split_once(':')?;
        m.insert(k, v);
    }
    let changed = *m.get("S")? == "C";
    let av = match *m.get("AV")? {
        "N" => 0.85,
        "A" => 0.62,
        "L" => 0.55,
        "P" => 0.2,
        _ => return None,
    };
    let ac = match *m.get("AC")? {
        "L" => 0.77,
        "H" => 0.44,
        _ => return None,
    };
    let pr = match (*m.get("PR")?, changed) {
        ("N", _) => 0.85,
        ("L", false) => 0.62,
        ("L", true) => 0.68,
        ("H", false) => 0.27,
        ("H", true) => 0.5,
        _ => return None,
    };
    let ui = match *m.get("UI")? {
        "N" => 0.85,
        "R" => 0.62,
        _ => return None,
    };
    let cia = |k: &str| -> Option<f64> {
        Some(match *m.get(k)? {
            "H" => 0.56,
            "L" => 0.22,
            "N" => 0.0,
            _ => return None,
        })
    };
    let (c, i, a) = (cia("C")?, cia("I")?, cia("A")?);
    let iss = 1.0 - (1.0 - c) * (1.0 - i) * (1.0 - a);
    let impact = if changed {
        7.52 * (iss - 0.029) - 3.25 * (iss - 0.02).powi(15)
    } else {
        6.42 * iss
    };
    let expl = 8.22 * av * ac * pr * ui;
    let roundup = |x: f64| {
        let int = (x * 100_000.0).round() as i64;
        if int % 10_000 == 0 {
            int as f64 / 100_000.0
        } else {
            ((int / 10_000) + 1) as f64 / 10.0
        }
    };
    let score = if impact <= 0.0 {
        0.0
    } else if changed {
        roundup((1.08 * (impact + expl)).min(10.0))
    } else {
        roundup((impact + expl).min(10.0))
    };
    let sev = match score {
        s if s == 0.0 => "None",
        s if s < 4.0 => "Low",
        s if s < 7.0 => "Medium",
        s if s < 9.0 => "High",
        _ => "Critical",
    };
    Some((score, sev))
}

pub(crate) fn cvss(ask: &Ask) -> Option<Work> {
    if !ask.raw.contains("AV:") {
        return None;
    }
    let re =
        re!(r"(?:CVSS:3\.[01]/)?AV:[NALP]/AC:[LH]/PR:[NLH]/UI:[NR]/S:[UC]/C:[HLN]/I:[HLN]/A:[HLN]");
    let v = re.find(ask.raw)?.as_str();
    let (score, sev) = cvss_score(v)?;
    Some(
        Work::new(
            "cvss_calculator",
            ask.t("Punteggio CVSS v3.1", "CVSS v3.1 score"),
        )
        .step(ask.t("Vettore", "Vector"), v)
        .step(
            ask.t("Metodo", "Method"),
            ask.t(
                "formule ufficiali FIRST CVSS v3.1 (punteggio base)",
                "official FIRST CVSS v3.1 formulas (base score)",
            ),
        )
        .result(
            format!("{} ({sev})", fmt(score, 3)),
            json!({"score": score, "severity": sev}),
        ),
    )
}

pub(crate) fn regex_test(ask: &Ask) -> Option<Work> {
    if !ask.has(&["regex", "espressione regolare", "regular expression"]) {
        return None;
    }
    let q = quoted(ask.raw);
    let [pat, text, ..] = q.as_slice() else {
        return None;
    };
    let w = Work::new(
        "regex_test",
        ask.t("Prova dell'espressione regolare", "Regular expression test"),
    )
    .step("Pattern", format!("`{pat}`"))
    .step(ask.t("Testo", "Text"), format!("\"{text}\""));
    let re = match regex::RegexBuilder::new(pat).size_limit(1 << 20).build() {
        Ok(r) => r,
        Err(e) => {
            let e = e.to_string();
            // Right in other languages, only not something this engine can try.
            let other = e.contains("look-around") || e.contains("backreferences");
            let why = if other { ask.t("Qui non si può provare", "Cannot be tried here") } else { ask.t("Pattern non valido", "Invalid pattern") };
            return Some(w.fail(format!("{why}: {}", e.lines().last().unwrap_or(&e).trim_start_matches("error: "))));
        }
    };
    let found: Vec<&str> = re.find_iter(text).map(|m| m.as_str()).take(20).collect();
    Some(
        w.step(
            ask.t("Motore", "Engine"),
            ask.t(
                "crate regex di Rust (niente lookaround)",
                "Rust regex crate (no lookaround)",
            ),
        )
        .result(
            if found.is_empty() {
                ask.t("Nessuna corrispondenza", "No match").to_string()
            } else {
                format!(
                    "{} {}: {}",
                    found.len(),
                    ask.t("corrispondenze", "matches"),
                    found.join(", ")
                )
            },
            json!({"matches": found}),
        ),
    )
}
