use super::*;
use std::io::{Read as _, Write as _};

const NOTES: &str = "Le unità di carico\n\nLa logistica è l'insieme delle attività che organizzano il flusso delle merci dal fornitore al cliente.\nIl pallet EUR misura 800 × 1200 mm e pesa circa 25 kg. Fu introdotto nel 1961 dalle ferrovie europee.\n\nContainer: cassone di metallo con misure uguali in tutto il mondo\n\nI mezzi di trasporto sono:\n- la nave;\n- il treno;\n- il camion.\n";

/// A service that gives these answers, one for each question, and then repeats the last.
fn service(answers: Vec<String>) -> Vec<Target> {
    let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let at = l.local_addr().unwrap();
    std::thread::spawn(move || {
        for (i, s) in l.incoming().enumerate() {
            let mut s = s.unwrap();
            let (mut got, mut buf) = (vec![], [0u8; 65536]);
            loop {
                let n = s.read(&mut buf).unwrap_or(0);
                got.extend_from_slice(&buf[..n]);
                let t = String::from_utf8_lossy(&got).to_ascii_lowercase();
                let whole = t.split_once("\r\n\r\n").is_some_and(|(h, _)| {
                    let len: usize = h.lines().find_map(|l| l.strip_prefix("content-length: ")).and_then(|v| v.trim().parse().ok()).unwrap_or(0);
                    got.len() >= h.len() + 4 + len
                });
                if n == 0 || whole {
                    break;
                }
            }
            let a = answers.get(i).or(answers.last()).unwrap();
            let (code, body) = if a.is_empty() { ("503 No", String::new()) } else { ("200 OK", json!({"choices": [{"message": {"content": a}}]}).to_string()) };
            let _ = write!(s, "HTTP/1.1 {code}\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}", body.len());
        }
    });
    vec![Target::Api { base: format!("http://{at}"), key: None, model: "prova".into(), name: "Prova".into() }]
}
fn nobody() -> Vec<Target> {
    vec![Target::Api { base: "http://127.0.0.1:1".into(), key: None, model: "x".into(), name: "Nessuno".into() }]
}
fn study() -> (tempfile::TempDir, Study) {
    let d = tempfile::tempdir().unwrap();
    let s = Study::new(Database::open(&d.path().join("n.db")).unwrap()).unwrap();
    (d, s)
}
async fn ask(s: &Study, cmd: &str, a: Value, t: &[Target]) -> NexusResult<Value> {
    s.handle(cmd, &a, AiRuntimeConfig::default(), t.to_vec(), std::env::temp_dir()).await
}
async fn ready(s: &Study, id: &str) -> Value {
    for _ in 0..200 {
        let v = ask(s, "study_open", json!({"id": id}), &[]).await.unwrap();
        if v["set"]["state"] != "making" {
            return v;
        }
        tokio::time::sleep(std::time::Duration::from_millis(30)).await;
    }
    panic!("never ready");
}

#[tokio::test]
async fn without_an_ai_there_are_still_questions() {
    let (_d, s) = study();
    let made = ask(&s, "study_make", json!({"title": "", "text": NOTES, "lang": "auto"}), &nobody()).await.unwrap();
    assert_eq!((made["lang"].as_str(), made["title"].as_str()), (Some("it"), Some("Le unità di carico")));
    let v = ready(&s, made["id"].as_str().unwrap()).await;
    assert_eq!(v["set"]["state"], "ready");
    assert!(v["set"]["said"].as_str().unwrap().contains("made simple questions itself"), "{}", v["set"]);
    assert!(v["cards"].as_array().unwrap().len() >= 4, "{v:#}");
    // And an answer is weighed by its words, saying why nobody else looked at it.
    let c = v["cards"].as_array().unwrap().iter().find(|c| c["question"] == "Che cos'è la logistica?").unwrap();
    let j = ask(&s, "study_judge", json!({"id": c["id"], "answer": "organizzare il flusso di merci dal fornitore al cliente"}), &nobody()).await.unwrap();
    assert_eq!((j["verdict"].as_str(), j["by"].as_str()), (Some("right"), Some("words")), "{j}");
    assert!(j["note"].as_str().unwrap().contains("Nessuno did not answer"));
    assert_eq!(ask(&s, "study_judge", json!({"id": c["id"], "answer": "Boh"}), &nobody()).await.unwrap()["verdict"], "unknown");
    assert!(ask(&s, "study_make", json!({"text": "ciao a tutti"}), &nobody()).await.is_err());
}

#[tokio::test]
async fn an_ai_makes_them_and_only_from_the_notes() {
    let (_d, s) = study();
    let cards = json!({"cards": [
        {"question": "Quanto pesa circa un pallet EUR?", "answer": "Circa 25 kg", "simple": "Come una valigia piena.", "quote": "Il pallet EUR misura 800 × 1200 mm e pesa circa 25 kg."},
        {"question": "Chi ha inventato il container?", "answer": "Malcom McLean nel 1956", "simple": "", "quote": "Malcom McLean inventò il container nel 1956."},
        {"question": "Quando fu introdotto il pallet EUR?", "answer": "Nel 1961", "simple": "", "quote": "Fu introdotto nel 1961 dalle ferrovie europee."},
        {"question": "Quando fu introdotto il pallet EUR", "answer": "1961", "simple": "", "quote": "Fu introdotto nel 1961 dalle ferrovie europee."}
    ]}).to_string();
    let t = service(vec!["non è un oggetto".into(), format!("Ecco:\n```json\n{cards}\n```"), json!({"verdict": "partly", "say": "Manca il numero."}).to_string(), String::new()]);
    let id = ask(&s, "study_make", json!({"title": "Carico", "subject": "Logistica", "text": NOTES}), &t).await.unwrap()["id"].as_str().unwrap().to_string();
    let v = ready(&s, &id).await;
    let c = v["cards"].as_array().unwrap();
    assert_eq!(c.len(), 2, "{v:#}");
    assert!(v["set"]["said"].as_str().unwrap().starts_with("One question was left out"));
    let j = ask(&s, "study_judge", json!({"id": c[0]["id"], "answer": "pesa poco"}), &t).await.unwrap();
    assert_eq!((j["verdict"].as_str(), j["say"].as_str(), j["by"].as_str()), (Some("partly"), Some("Manca il numero."), Some("ai")));
    // Out of service: the words decide, and it is said.
    let j = ask(&s, "study_judge", json!({"id": c[0]["id"], "answer": "una tonnellata"}), &t).await.unwrap();
    assert_eq!((j["verdict"].as_str(), j["by"].as_str()), (Some("wrong"), Some("words")), "{j}");
    assert!(j["note"].as_str().unwrap().contains("out of service"), "{j}");
}

#[tokio::test]
async fn stopped_in_the_middle_it_goes_on() {
    let (_d, s) = study();
    let part = |n: usize| format!("La parte {n} parla del magazzino numero {n}. Il magazzino numero {n} contiene {} casse di merce ordinata.\n{}\n\n", n * 100, "Altre parole che riempiono la pagina senza dire molto di nuovo a chi legge. ".repeat(38));
    let notes: String = (1..=3).map(part).collect();
    let answer = |n: usize| json!({"cards": [{"question": format!("Quante casse contiene il magazzino numero {n}?"), "answer": format!("{} casse", n * 100), "simple": "", "quote": format!("Il magazzino numero {n} contiene {} casse di merce ordinata.", n * 100)}]}).to_string();
    // The second part finds the service closed, twice nothing is asked again.
    let t = service(vec![answer(1), String::new(), answer(2), answer(3)]);
    let id = ask(&s, "study_make", json!({"title": "x", "text": notes}), &t).await.unwrap()["id"].as_str().unwrap().to_string();
    let v = ready(&s, &id).await;
    assert_eq!((v["set"]["state"].as_str(), v["set"]["part"].as_i64(), v["cards"].as_array().unwrap().len()), (Some("stopped"), Some(1), 1), "{}", v["set"]);
    ask(&s, "study_more", json!({"id": id}), &t).await.unwrap();
    let v = ready(&s, &id).await;
    assert_eq!((v["set"]["state"].as_str(), v["cards"].as_array().unwrap().len()), (Some("ready"), 3), "{}", v["set"]);
    // Closed while it made questions: it says so, and what was there stays.
    s.state(&id, "making", None).unwrap();
    let again = Study::new(s.db.clone()).unwrap();
    assert_eq!(again.set(&id).unwrap().state, "stopped");
}

#[tokio::test]
async fn every_answer_moves_the_day() {
    let (_d, s) = study();
    let id = ask(&s, "study_make", json!({"title": "Mie", "cards": (0..20).map(|i| json!({"question": format!("Domanda {i}?"), "answer": format!("risposta {i}"), "simple": "", "quote": "", "kind": "own"})).collect::<Vec<_>>()}), &nobody()).await.unwrap()["id"].as_str().unwrap().to_string();
    let one = ask(&s, "study_session", json!({"id": id, "kind": "today"}), &[]).await.unwrap();
    assert_eq!(one.as_array().unwrap().len(), 12, "twelve new ones a day");
    let c = one[0]["id"].as_str().unwrap().to_string();
    let g = ask(&s, "study_grade", json!({"id": c, "grade": 1}), &[]).await.unwrap();
    assert_eq!(g["wait"], 0, "not known: still today");
    let g = ask(&s, "study_regrade", json!({"log": g["log"], "grade": 3}), &[]).await.unwrap();
    assert_eq!(g["wait"], 2);
    let k = s.card(&c).unwrap();
    assert_eq!((k.times, k.slips, k.grade), (1, 0, Some(3)), "as if the first answer had never been");
    assert!((k.known - 1.0).abs() < 1e-9);
    // One of the twelve is done: eleven are left, and tomorrow's are not asked today.
    assert_eq!(ask(&s, "study_session", json!({"id": id, "kind": "today"}), &[]).await.unwrap().as_array().unwrap().len(), 11);
    assert_eq!(ask(&s, "study_session", json!({"id": id, "kind": "all"}), &[]).await.unwrap().as_array().unwrap().len(), 20);
    let t = s.today().unwrap();
    assert_eq!((t["answered"].as_i64(), t["days"].as_i64()), (Some(1), Some(1)));
    // A test in four days: everything comes at least once more, and all the new ones in time.
    let test = today() + Days::days(4);
    ask(&s, "study_set", json!({"id": id, "title": "Mie", "exam": test.to_string()}), &[]).await.unwrap();
    assert_eq!(ask(&s, "study_session", json!({"id": id, "kind": "today"}), &[]).await.unwrap().as_array().unwrap().len(), 6, "20 in 3 days are 7, one is done");
    let g = ask(&s, "study_grade", json!({"id": one[1]["id"], "grade": 4}), &[]).await.unwrap();
    assert_eq!(g["wait"], 3, "eight days by itself, but the test is in four");
    assert!(ask(&s, "study_set", json!({"id": id, "title": "Mie", "exam": "2026-02-31"}), &[]).await.is_err());
    // Editing keeps what is known, deleting takes everything.
    ask(&s, "study_card", json!({"id": c, "question": "Nuova?", "answer": "sì"}), &[]).await.unwrap();
    assert_eq!((s.card(&c).unwrap().question.as_str(), s.card(&c).unwrap().times), ("Nuova?", 1));
    ask(&s, "study_drop", json!({"id": id}), &[]).await.unwrap();
    assert!(s.sets().unwrap().is_empty() && s.card(&c).is_err());
}

#[tokio::test]
async fn files_are_read_and_written() {
    let (d, s) = study();
    let f = d.path().join("quizlet.csv");
    std::fs::write(&f, "Capitale d'Italia;Roma;La città del Colosseo\nCapitale di Francia;Parigi;\n").unwrap();
    let v = ask(&s, "study_read", json!({"path": f, "name": "quizlet.csv"}), &[]).await.unwrap();
    assert_eq!(v["cards"].as_array().unwrap().len(), 2, "{v}");
    let id = ask(&s, "study_make", json!({"title": "Capitali: Europa?", "cards": v["cards"]}), &[]).await.unwrap()["id"].as_str().unwrap().to_string();
    for (format, has) in [("csv", "Capitale d'Italia;Roma;La città del Colosseo"), ("md", "**1. Capitale d'Italia**"), ("docx", ""), ("pdf", "")] {
        let r = s.handle("study_save", &json!({"id": id, "format": format}), AiRuntimeConfig::default(), vec![], d.path().join("out")).await.unwrap();
        let p = PathBuf::from(r["path"].as_str().unwrap());
        assert!(std::fs::metadata(&p).unwrap().len() > 40 && !p.file_name().unwrap().to_string_lossy().contains(['?', ':']), "{p:?}");
        assert!(has.is_empty() || std::fs::read_to_string(&p).unwrap().contains(has));
    }
    let n = d.path().join("note.txt");
    std::fs::write(&n, NOTES).unwrap();
    let v = ask(&s, "study_read", json!({"path": n, "name": "note.txt"}), &[]).await.unwrap();
    assert!(v["text"].as_str().unwrap().contains("Il pallet EUR") && v["cards"].as_array().unwrap().is_empty() && v["scan"] == false);
    assert!(ask(&s, "study_read", json!({"path": "/non/esiste.pdf", "name": "x.pdf"}), &[]).await.is_err());
}

#[test]
fn notes_are_cut_where_a_paragraph_ends() {
    let long = "Prima frase del testo che continua. ".repeat(300);
    let p = pieces(&format!("{NOTES}\n{long}\n{NOTES}"), 900);
    assert!(p.iter().all(|x| x.chars().count() <= 960), "{:?}", p.iter().map(|x| x.chars().count()).collect::<Vec<_>>());
    assert!(p.len() >= 12);
    assert!(pieces("", 900).is_empty());
    assert_eq!(new_a_day(20, None, today()), 12);
    assert_eq!(new_a_day(40, Some(today() + Days::days(1)), today()), 40);
    assert_eq!(new_a_day(3, Some(today() + Days::days(30)), today()), 5);
}
