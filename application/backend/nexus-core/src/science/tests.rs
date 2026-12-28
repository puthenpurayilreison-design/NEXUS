use super::*;
use serde_json::Value;

/// Every tool that answers a question, including the older chemistry and network tools.
fn answers(q: &str) -> Vec<OmniToolOutput> {
    let mut out = run_all(q);
    out.extend(crate::omnibrain_chemistry::run(q));
    out.extend(crate::omnibrain_network::run(q));
    out
}

fn same(expected: &Value, got: &Value, tol: f64) -> bool {
    match (expected, got) {
        (Value::Number(a), Value::Number(b)) => {
            let (a, b) = (
                a.as_f64().unwrap_or(f64::NAN),
                b.as_f64().unwrap_or(f64::NAN),
            );
            (a - b).abs() <= tol * a.abs().max(1e-12) + 1e-12
        }
        (Value::Number(a), Value::String(s)) | (Value::String(s), Value::Number(a)) => s
            .parse::<f64>()
            .is_ok_and(|b| (a.as_f64().unwrap_or(f64::NAN) - b).abs() <= tol * b.abs()),
        (Value::Array(a), Value::Array(b)) => {
            a.len() == b.len() && a.iter().zip(b).all(|(x, y)| same(x, y, tol))
        }
        (Value::Object(a), Value::Object(b)) => a
            .iter()
            .all(|(k, v)| b.get(k).is_some_and(|g| same(v, g, tol))),
        (a, b) => a == b,
    }
}

fn passes(row: &Value) -> Result<(), String> {
    let q = row["question"].as_str().unwrap_or_default();
    let expect = row["expect"].as_object().ok_or("no expectation")?;
    let tol = row["tolerance"].as_f64().unwrap_or(1e-3);
    let out = answers(q);
    if expect.contains_key("tool") {
        return if out.iter().any(|o| o.ok) {
            Err(format!("a tool answered: {}", out[0].summary))
        } else {
            Ok(())
        };
    }
    let hit = out.iter().any(|o| {
        expect.iter().all(|(k, v)| {
            if k == "ok" {
                return Value::Bool(o.ok) == *v;
            }
            o.ok && o.structured.get(k).is_some_and(|g| same(v, g, tol))
                || (!o.ok && v.is_null() && o.structured.get(k).is_none())
                || o.structured
                    .get(k)
                    .is_some_and(|g| v.is_null() && g.is_null())
        })
    });
    if hit {
        Ok(())
    } else {
        Err(format!(
            "got {:?}",
            out.iter()
                .map(|o| (&o.tool, &o.summary, &o.structured))
                .collect::<Vec<_>>()
        ))
    }
}

/// The exam: qa/ai_exam/questions.json, built by scripts/ai_exam.py with answers computed
/// independently. Prints the score per field and fails on any wrong answer or routing.
#[test]
fn exam() {
    let rows: Vec<Value> =
        serde_json::from_str(include_str!("../../../../../qa/ai_exam/questions.json"))
            .expect("exam file");
    assert!(
        rows.len() >= 200,
        "the exam has {} questions, at least 200 are required",
        rows.len()
    );
    let mut score: std::collections::BTreeMap<String, (usize, usize)> = Default::default();
    let mut failures = Vec::new();
    for row in &rows {
        let field = row["field"].as_str().unwrap_or_default().to_string();
        let q = row["question"].as_str().unwrap_or_default();
        let mut result = passes(row);
        if result.is_ok() && field != "trick" && field_of(q) != Some(field.as_str()) {
            result = Err(format!("routed to {:?}", field_of(q)));
        }
        let e = score.entry(field.clone()).or_default();
        e.1 += 1;
        match result {
            Ok(()) => e.0 += 1,
            Err(why) => failures.push(format!("[{field}] {q}\n      {why}")),
        }
    }
    for (field, (ok, n)) in &score {
        println!("{field:>14}: {ok}/{n}");
        assert!(
            *n >= 12 || field == "trick",
            "{field} has only {n} questions"
        );
    }
    assert!(
        failures.is_empty(),
        "{} wrong:\n{}",
        failures.len(),
        failures.join("\n")
    );
}

#[test]
fn cvss_reference_vectors() {
    for (v, s) in [
        ("AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H", 9.8),
        ("AV:N/AC:L/PR:L/UI:N/S:U/C:H/I:H/A:H", 8.8),
        ("AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:N", 0.0),
        ("AV:A/AC:L/PR:N/UI:N/S:U/C:H/I:N/A:N", 6.5),
        ("AV:N/AC:L/PR:H/UI:N/S:C/C:H/I:H/A:H", 9.1),
        ("AV:L/AC:H/PR:H/UI:R/S:U/C:L/I:N/A:N", 1.8),
    ] {
        assert_eq!(it::cvss_score(v).map(|x| x.0), Some(s), "{v}");
    }
}

#[test]
fn balancing_needs_a_unique_answer() {
    use crate::omnibrain_chemistry::mass;
    let c = |f: &str| mass(f).unwrap().0;
    assert_eq!(
        chem::balance_counts(&[c("H2"), c("O2"), c("H2O")], 2),
        Some(vec![2, 1, 2])
    );
    assert_eq!(
        chem::balance_counts(
            &[
                c("KMnO4"),
                c("HCl"),
                c("KCl"),
                c("MnCl2"),
                c("H2O"),
                c("Cl2")
            ],
            2
        ),
        Some(vec![2, 16, 2, 2, 8, 5])
    );
    assert_eq!(chem::balance_counts(&[c("H2O"), c("H2O2")], 1), None);
    assert_eq!(
        chem::balance_counts(&[c("NaCl"), c("NaCl")], 1),
        Some(vec![1, 1])
    );
}

#[test]
fn maths_engine() {
    let e = math::parse("3x^2 + 2x - 1", "x").unwrap();
    assert_eq!(math::poly(&e, 'x'), Some(vec![-1.0, 2.0, 3.0]));
    let d = math::simplify(math::derive(&math::parse("x^3", "x").unwrap(), 'x'));
    assert_eq!(math::eval(&d, &[('x', 2.0)]), 12.0);
    assert!(math::parse("2(x+1", "x").is_none());
    assert!(math::parse("y + 1", "x").is_none());
    assert_eq!(
        math::eval(&math::parse("2pi", "").unwrap(), &[]),
        2.0 * std::f64::consts::PI
    );
    assert_eq!(math::eval(&math::parse("-2^2", "").unwrap(), &[]), -4.0);
}

#[test]
fn ordinary_messages_stay_with_the_model() {
    for q in [
        "Ciao!",
        "Raccontami la storia di Roma",
        "What is love?",
        "Scrivi una mail al professore",
        "Spiegami la fotosintesi",
    ] {
        assert!(run_all(q).iter().all(|o| !o.ok), "{q}");
    }
}

#[test]
fn italian_and_english() {
    assert!(Ask::new("Calcola la potenza").it);
    assert!(!Ask::new("Calculate the power").it);
    assert!(Ask::new("Gravità su Marte").it);
    assert_eq!(fmt(6.62607015e-34, 9), "6.62607015 × 10^-34");
    assert_eq!(fmt(1500.0, 4), "1500");
    assert_eq!(numbers("0,5 e 12 e -3.5"), vec![0.5, 12.0, -3.5]);
}

#[test]
fn every_tool_is_known_to_the_checker() {
    let rows: Vec<Value> =
        serde_json::from_str(include_str!("../../../../../qa/ai_exam/questions.json"))
            .expect("exam file");
    for row in rows {
        for o in run_all(row["question"].as_str().unwrap_or_default()) {
            assert!(
                TOOL_NAMES.contains(&o.tool.as_str()),
                "{} is missing from TOOL_NAMES",
                o.tool
            );
        }
    }
}

#[test]
fn the_checker_reads_the_result_in_the_answer() {
    let o = run_all("Tensione con 2 A e 10 ohm").remove(0);
    assert!(answer_states("La tensione è di 20 V, la potenza 40 W.", &o));
    assert!(!answer_states("La tensione è di 25 V.", &o));
    let h = run_all("sha256 di \"ciao\"").remove(0);
    assert!(answer_states(&format!("L'hash è {}", h.summary), &h));
    let (fixed, _) =
        crate::omnibrain_verifier::verify_and_reconcile_response("", "La tensione è 25 V.", &[o]);
    assert!(
        fixed.contains("Legge di Ohm"),
        "a wrong number gets the verified working appended"
    );
}

/// What a tool says is shown as checked, and for a short question it is the whole answer: right, or nothing at all.
#[test]
fn right_or_nothing() {
    let summary = |q: &str| run_all(q).into_iter().filter(|o| o.ok).map(|o| o.summary).collect::<Vec<_>>().join(" | ");
    let mut wrong = Vec::new();
    // What has to be in the answer.
    for (q, says) in [
        // numbers as they are written in Italy, and powers of ten
        ("Che energia cinetica ha un'auto di 1.200 kg a 90 km/h?", "Eₖ = 375000 J"),
        ("Energia cinetica di un camion di 12.000 kg a 72 km/h", "Eₖ = 2400000 J"),
        ("Velocità di fuga di un pianeta con massa 5,97 × 10^24 kg e raggio 6371 km", "v = 11.184 km/s"),
        ("Velocità di fuga di un pianeta con massa 5,97·10²⁴ kg e raggio 6.371 km", "v = 11.184 km/s"),
        ("Qual è il pH se [H+] = 10^-3?", "pH = 3 "),
        ("pH con [H3O+] = 2,5 × 10^-4 mol/L", "pH = 3.602"),
        ("pH con [OH-] = 0,01", "pH = 12 "),
        // units with a capital
        ("Che corrente assorbe un impianto da 5 MW a 20 kV?", "I = 250 A"),
        ("Tensione con 2 A e 3 MΩ", "V = 6000000 V"),
        ("Tensione con 2 A e 3 mΩ", "V = 0.006 V"),
        // heat between two temperatures
        ("Quanto calore serve per scaldare 2 kg di acqua da 20 a 100 gradi?", "Q = 669120 J"),
        ("Heat to raise 1 kg of water from 10 to 30 degrees", "Q = 83640 J"),
        ("Calore per scaldare 3 kg di ferro di 50 gradi", "Q = 67350 J"),
        ("Quanto calore cede 1 kg di acqua che si raffredda di 10 gradi?", "Q = -41820 J"),
        // motion: braking slows down, "fino a" is the speed at the end
        ("Un'auto a 20 m/s decelera a 2 m/s² per 3 s", "v = 14 m/s"),
        ("Un'auto a 20 m/s frena con una decelerazione di 5 m/s²: spazio di frenata?", "s = 40 m"),
        ("Accelerazione di un'auto che passa da 0 a 100 km/h in 5 s", "a = 5.5556 m/s²"),
        ("Un treno parte da fermo e accelera fino a 30 m/s in 60 s", "s = 900 m"),
        ("Moto uniformemente accelerato: v0 = 36 km/h, a = 2, t = 5", "v = 20 m/s"),
        ("Moto uniformemente accelerato: v0 = 10 m/s, t = 4 s, s = 80 m", "a = 5 m/s²"),
        // another planet
        ("Un sasso cade da 10 m sulla Luna: quanto ci mette ad arrivare a terra?", "t = 3.536 s"),
        ("Energia potenziale di 5 kg a 10 m sulla Luna", "Eₚ = 80 J"),
        // parts in series and parallel
        ("2 resistenze da 10 ohm in serie", "R = 20 Ω"),
        ("Tre resistori da 100 ohm in parallelo", "R = 33.3333 Ω"),
        ("Resistenze da 1, 2 e 3 kohm in serie", "R = 6000 Ω"),
        ("3 resistenze da 10, 20 e 30 ohm in serie", "R = 60 Ω"),
        ("Due condensatori da 10 µF in parallelo", "C = 2 × 10^-5 F"),
        // waves
        ("Un'onda ha frequenza 50 Hz e lunghezza d'onda 2 m: che velocità ha?", "v = 100 m/s"),
        // machines
        ("Ruota condotta 60 denti e motrice 20 denti: rapporto di trasmissione?", "i = 3:1"),
        ("Un ingranaggio da 60 denti mosso da uno da 20 denti", "i = 3:1"),
        ("Forza di un cilindro idraulico con raggio 25 mm a 200 bar", "F = 39.27 kN"),
        ("Pistone idraulico con diametro 50 mm e corsa 300 mm a 200 bar: forza?", "F = 39.27 kN"),
        ("Quanti litri consuma un camion da 28 l/100 km per 850 km?", "238 L"),
        ("Un camion consuma 28 litri ogni 100 km: quanti litri per 850 km?", "238 L"),
        ("Un'auto fa 15 km/l: quanti litri per 300 km?", "20 L"),
        ("Calcola lo spazio di frenata a 50 km/h, dice il libro", "≈ 14.05 m"),
        ("Spazio di arresto a 50 km/h con attrito 0,5", "≈ 33.56 m"),
        // chemistry
        ("Quanti mL di HCl 12 M servono per preparare 500 mL di HCl 0,1 M? diluizione", "V₁ = 4.167 mL"),
        ("Diluizione: aggiungo 90 mL di acqua a 10 mL di HCl 1 M", "C₂ = 0.1 mol/L"),
        ("Qual è il numero atomico del ferro? Se puoi spiegami", "Iron (Fe): Z = 26"),
        ("Numero atomico di Fe", "Iron (Fe): Z = 26"),
        // equations
        ("Risolvi l'equazione x^3 - 3x^2 + 3x - 1 = 0", "x = 1"),
        ("Risolvi l'equazione x^4 - 4x^2 + 4 = 0", "x = -1.4142136, 1.4142136"),
        ("Risolvi l'equazione x^2 - 2 = 0", "x = ±√2"),
        ("Risolvi l'equazione x^2 - 5x + 3 = 0", "x = (5 ± √13)/2"),
        ("Risolvi l'equazione 0,5x^2 - 2,5x + 3 = 0", "x = 2, 3"),
        ("Risolvi l'equazione -x^2 + 4x + 1 = 0", "x = 2 ± √5"),
        ("Risolvi l'equazione 6x^3 - 11x^2 + 6x - 1 = 0", "x = 1/3, 1/2, 1"),
        ("Risolvi l'equazione x^2 - 5x + 6 = 0 e spiegami i passaggi", "x = 2, 3"),
        ("Risolvi l'equazione x + 1.250 = 2.000", "x = 750"),
        ("Integrale di 1/x", "ln|x|"),
        ("Derivata di x^2 per x = 3", "f'(3) = 6"),
        ("Derivata di ln(x - 5)", "f'(x) ="),
        ("Semplifica la frazione 0,75", "3/4"),
        // networks
        ("A cosa serve la porta 443?", "→ https"),
        ("Errore 404: cosa vuol dire?", "404 Not Found"),
        ("md5 di hello", "5d41402abc4b2a76b9719d911017c592"),
        ("Qual è la gravità sulla superficie di Marte?", "3.7 m/s²"),
        ("Mass of the Moon", "0.073"),
    ] {
        let got = summary(q);
        if !got.contains(says) {
            wrong.push(format!("{q}\n      wanted {says:?}, got {got:?}"));
        }
    }
    // What has no answer here: a tool that says something says it wrong, or of something else.
    for q in [
        "Un camion trasporta 25 tonnellate di mele",
        "Una porta da 80 cm quanto costa?",
        "Il treno porta 443 persone",
        "Apri https://esempio.it: costa 250 euro?",
        "Perché md5 non è sicuro? Parlami di crittografia",
        "Calcola l'MD5 dell'immagine",
        "Com'è la password dell'amico, è sicura?",
        "Traduci in inglese: il cane attacca il gatto",
        "Un raggio di sole illumina la terra",
        "Quanto pesa una massa di 5 kg sulla luna?",
        "Una massa di terra di 3 kg",
        "Una bandiera a bande verde, bianco e rosso",
        "Dammi il codice colori HTML di rosso, verde e blu",
        "Un cane ha 42 denti e un gatto 30 denti",
        "Ingranaggio con 20 denti e modulo 2 mm: diametro primitivo?",
        "Terremoto di magnitudo 5,2 a 10 km di profondità",
        "Che spessore deve avere la crosta della pizza?",
        "tensione da 5 a 10 volt",
        "Un motore trifase da 400 V e 10 A: che potenza assorbe?",
        "Un LED a 5 V con una resistenza da 220 ohm: che corrente?",
        "Cilindro alto 10 cm con pressione 2 bar",
        "Calore per scaldare 2 kg di latte da 20 a 80 gradi",
        "Calore per scaldare 1 kg di ghiaccio da -10 a 20 gradi",
        "Lavoro di una forza di 50 N per 4 m con un angolo di 30 gradi",
        "Energia potenziale elastica di una molla di 200 g allungata di 5 cm",
        "Lunghezza d'onda del suono in acqua a 440 Hz",
        "La luce di un LED lampeggia con frequenza 2 Hz",
        "Quante moli di CO2 si ottengono da 16 g di CH4?",
        "Un'auto emette 120 g di CO2 per km, è molto?",
        "pH di HClO 0,1 M mescolato con HCl 0,1 M",
        "pH mescolando 50 mL di HCl 0,1 M e 50 mL di NaOH 0,1 M",
        "Densità dell'acqua di mare",
        "Un'auto a 20 m/s si ferma in 4 s: spazio di frenata?",
        "Tensione con 2.5 A e 1,5 ohm",
        "A che ora esatta parte il treno delle 8?",
        "Siete aperti 24/7, esatto?",
        "Motore 220/380 V da 2 A: che resistenza?",
        "Il gruppo musicale di quel periodo si chiamava Se",
        "3 100 ohm resistors in parallel",
    ] {
        let got = summary(q);
        if !got.is_empty() {
            wrong.push(format!("{q}\n      nothing wanted, got {got:?}"));
        }
    }
    assert!(wrong.is_empty(), "{} wrong:\n{}", wrong.len(), wrong.join("\n"));
}

/// The model is left out only when nothing is left to say.
#[test]
fn a_partial_answer_goes_to_the_model() {
    for (q, whole) in [
        ("Energia cinetica di 1000 kg a 72 km/h", true),
        ("Tensione con una corrente di 2 A e una resistenza di 10 ohm", true),
        ("Spazio di frenata a 50 km/h su asciutto", true),
        ("Risolvi l'equazione x^2 - 5x + 6 = 0", true),
        ("Che servizio usa la porta 443?", true),
        ("Che forza serve per portare 10 kg da 0 a 5 m/s in 2 s, con accelerazione costante?", false),
        ("Quanto costa il viaggio se consumo 8 l/100 km per 300 km?", false),
        ("Risolvi l'equazione x^2 - 5x + 6 = 0 e spiegami i passaggi", false),
        ("Energia cinetica di 1000 kg a 72 km/h: perché cresce con il quadrato?", false),
        ("Ciao, come stai?", false),
    ] {
        assert_eq!(is_exact(q), whole, "{q}");
    }
}

/// The working is written as it is read in the language of the question.
#[test]
fn the_working_as_people_write_it() {
    let block = |q: &str| run_all(q).remove(0).markdown_block;
    let b = block("Risolvi l'equazione x^2 - 5x - 6 = 0");
    assert!(b.contains("(−5)² − 4·1·(−6) = 49"), "{b}");
    assert!(block("Tensione con 2,5 A e 1,5 ohm").contains("V = 3,75 V"));
    assert!(block("Voltage with 2.5 A and 1.5 ohm").contains("V = 3.75 V"));
    assert!(block("Punteggio CVSS del vettore CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H").contains("CVSS:3.1/AV"));
}

#[test]
fn numbers_as_people_write_them() {
    let all = |q: &str| numbers_in(q).iter().map(|n| n.v).collect::<Vec<_>>();
    assert_eq!(all("5.97 × 10^24 e 6.02e23 e 10⁻³ e 10^2"), [5.97e24, 6.02e23, 1e-3, 100.0]);
    assert_eq!(all("da -5 a 20, 10-20, a=-4"), [-5.0, 20.0, 10.0, 20.0, -4.0]);
    for none in ["h2o", "mp3", "f-16", "10:30", "12/5/2026", "220/380 v", "192.168.1.1", "2^10", "5²", "1/2 kg"] {
        assert_eq!(all(none), [] as [f64; 0], "{none}");
    }
    assert_eq!(all("10,20,30"), [10.0, 20.0, 30.0]);
    let ask = Ask::new("un'auto di 1.200 kg da 10 a 20 m/s, 1 200 g");
    assert_eq!(ask.qtys(&[("kg", 1.0), ("g", 0.001)]), [1200.0]);
    assert_eq!(ask.range(&[("m/s", 1.0)]), Some((10.0, 20.0)));
}

#[test]
fn every_day_or_nothing() {
    let summary = |q: &str| run_all(q).into_iter().filter(|o| o.ok).map(|o| o.summary).collect::<Vec<_>>().join(" | ");
    for (q, says) in [
        ("Quanto dura una batteria da 60 Wh con un carico di 15 W?", "t = 4 h"),
        ("Quanto dura un power bank da 74 Wh che alimenta un portatile da 45 W?", "t = 1.6444 h (98 min 40 s)"),
        ("Quanto dura una batteria da 100 Wh a 20 W se è utilizzabile solo l'80%?", "t = 4 h"),
        ("How long does a 5000 mAh battery last at 200 mA?", "t = 25 h"),
        ("Quanto dura una batteria da 5000 mAh a 3,7 V con un carico di 2 W?", "t = 9.25 h (9 h 15 min)"),
        ("Un UPS da 200 Wh regge 90 minuti con 100 W?", "t = 2 h: basta, e avanzano 50 Wh"),
        ("Will a 60 Wh battery be enough for 5 hours at 20 W?", "it is not enough, short of 40 Wh"),
        ("La batteria da 60 Wh ha ancora 40 Wh: che percentuale resta?", "40 Wh = 66.6667%"),
        ("Una batteria da 50 Wh ha consumato 12 Wh: quanto resta?", "38 Wh = 76%"),
        ("Quanto consuma un forno da 2 kW in 3 ore?", "E = 6 kWh"),
        ("Quanto consuma una lampadina da 10 W accesa 5 ore al giorno in un anno?", "E = 18.25 kWh"),
        ("Quanto costa tenere acceso un PC da 300 W per 8 ore al giorno per 30 giorni a 0,25 €/kWh?", "18.00 € (72 kWh)"),
        ("Quanto costa al mese un frigorifero da 150 W sempre acceso a 0,30 €/kWh?", "32.40 € (108 kWh)"),
        ("How much does it cost to run a 1500 W heater for 4 hours at $0.15 per kWh?", "0.90 $ (6 kWh)"),
        ("Quanto costa usare 2 kW per 2 ore a 25 centesimi al kWh?", "1.00 € (4 kWh)"),
        ("La mia connessione è 100 Mbps, quanto ci metto a scaricare 50 GB?", "t = 1.1111 h (66 min 40 s)"),
        ("Quanto tempo ci vuole per copiare 500 GB a 500 MB/s?", "t = 16.667 min (16 min 40 s)"),
        ("How long does it take to download 1.5 GB at 40 Mbit/s?", "t = 5 min"),
        ("Quanto ci mette a caricare 700 mb a 20 mbps?", "t = 4.6667 min (4 min 40 s)"),
        ("Periodo di un satellite in orbita a 400 km di quota", "T = 92.56 min, v = 7.669 km/s"),
        ("How long does a satellite at an altitude of 20200 km need for one orbit?", "T = 718.7 min"),
        ("Is the formula force = mass * velocity right?", "it cannot be right: the units do not agree"),
        ("La formula velocità = spazio × tempo è corretta?", "torna velocità = spazio / tempo"),
        ("Verifica: potenza = tensione × corrente", "potenza = tensione × corrente: le unità tornano"),
    ] {
        let got = summary(q);
        assert!(got.contains(says), "{q}\n  {got}\n  not {says}");
    }
    for q in [
        // a number that does not belong to the formula, or whose place is not said
        "La batteria del portatile da 60 Wh si ricarica in 2 ore e consuma 15 W",
        "Quanto dura una batteria da 60 Wh a 15 W con lo schermo al 50%?",
        "Quanto dura una batteria da 60 Wh?",
        "Quanto durano 2 batterie da 60 Wh a 15 W?",
        "Ho una batteria da 60 Wh e una da 90 Wh, quanto dura a 15 W?",
        "La batteria da 60 Wh ne ha ancora 40, quanto resta?",
        "Batteria da 50 Wh: ieri 12 Wh, oggi 20 Wh, quanto resta?",
        "Quanto consumano 3 lampadine da 10 W in 5 ore?",
        "Quanto consuma il mio frigorifero da 150 W?",
        "Quanto consuma un forno da 2 kW in 3 ore per 5 giorni?",
        "Quanto costa tenere acceso un PC da 300 W per 8 ore?",
        "Il mio alimentatore da 750 W è acceso da 3 ore e fa rumore",
        "La stufa da 2 kW consuma troppo, la tengo accesa 3 ore",
        "Quanto ci metto a scaricare 50 GB?",
        "Quanto ci metto a scaricare 3 film da 5 GB a 100 Mbps?",
        "Quanto ci metto a scaricare 50 GB a 5 mb/s?",
        "Ho una connessione da 100 Mbps e un disco da 500 GB",
        "Siamo saliti a 200 km di altitudine nel sogno",
        "Satellite in orbita a 400 km attorno a Marte: periodo?",
        "Ogni quanto passa il satellite sopra casa mia, a 30 km da Ravenna?",
        "Quant'è il periodo di un'orbita ellittica tra 400 km e 800 km?",
        "La velocità = spazio / tempo la so",
        "Verifica se energia = massa × velocità²",
        "Una batteria da 60 Wh costa 45 €, quanto dura?",
    ] {
        assert_eq!(summary(q), "", "{q}");
    }
}

#[test]
fn a_field_only_when_it_is_one() {
    for q in [
        "consigliami una serie TV", "scrivimi un cv per un nuovo lavoro", "com'è andata la giornata?", "martedì ho una verifica di storia", "what does this mean?", "in base a cosa dovrei scegliere il telefono?",
        "il download è lentissimo", "which search engine is better?", "notizie internazionali di oggi", "il mio cellulare non si carica", "consigli per una coppia in crisi", "quanta acqua minerale dovrei bere?",
        "il trailer del film è bellissimo", "tell me about current events", "la trasmissione di ieri sera", "Nintendo Switch o PS5?", "sto cercando lavoro a Ravenna", "il sistema non mi fa entrare", "ho litigato con il mio governo",
        "scrivi una mail per il mio capo", "ciao, come stai?", "di che colore dipingo la camera?", "raccontami una storia", "traduci: the current situation is tense", "l'arresto del ladro è stato filmato", "che musica rock mi consigli?",
        "voglio dimagrire, quante proteine a pranzo?", "la reazione del pubblico è stata incredibile", "il legame con mio fratello", "mi serve un idraulico", "la mia forza è la pazienza", "limite di età per il concorso", "genere musicale preferito",
    ] {
        assert_eq!(field_of(q), None, "{q}");
    }
    let long = format!("Risolvi l'equazione 2x + 3 = 7. {} Grazie!", "parole incollate a caso ".repeat(4000));
    assert_eq!(field_of(&long), Some("math"));
}
