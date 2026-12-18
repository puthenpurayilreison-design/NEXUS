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
        crate::omnibrain_verifier::verify_and_reconcile_response("La tensione è 25 V.", &[o]);
    assert!(
        fixed.contains("Legge di Ohm"),
        "a wrong number gets the verified working appended"
    );
}

