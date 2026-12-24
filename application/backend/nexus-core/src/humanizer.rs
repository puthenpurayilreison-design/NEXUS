//! Local prose editing with a literal preservation check. No text, samples or replies are logged or persisted.
use crate::{
    ai::AiRuntimeConfig,
    error::{NexusError, NexusResult},
    omnibrain_verifier::says_number,
};
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::{BTreeMap, HashMap},
    sync::{
        Arc, Mutex, OnceLock,
        atomic::{AtomicUsize, Ordering},
    },
    time::Duration,
};
use tokio::sync::oneshot;
use uuid::Uuid;
const SKILL: &str = include_str!("../data/humanizer/SKILL.md");
const RULES: &str = include_str!("../data/humanizer/nexus.md");
const HUMAN: &str = include_str!("../data/humanizer/human.md");

/// NEXUS's own estimate (0–100) of how machine-like a text reads: even sentence lengths,
/// stock AI phrases, dashes and triplets, the same sentence starts. Not any website's score.
pub(crate) fn ai_signals(text: &str) -> (u8, Vec<String>) {
    static STOCK: &[&str] = &[
        "delve",
        "crucial",
        "pivotal",
        "tapestry",
        "landscape",
        "realm",
        "robust",
        "seamless",
        "leverage",
        "foster",
        "underscore",
        "showcase",
        "it is important to note",
        "in today's",
        "in conclusion",
        "not only",
        "plays a key role",
        "furthermore",
        "moreover",
        "additionally",
        "overall,",
        "fondamentale",
        "cruciale",
        "svolge un ruolo",
        "è importante sottolineare",
        "in un mondo in cui",
        "in conclusione",
        "non solo",
        "un vero e proprio",
        "al giorno d'oggi",
        "rappresenta",
        "inoltre",
        "in definitiva",
        "risulta essere",
        "di fondamentale importanza",
        "nel complesso",
    ];
    let lower = text.to_lowercase();
    let words = text.split_whitespace().count().max(1) as f32;
    let sentences: Vec<&str> = text
        .split(|c| matches!(c, '.' | '!' | '?' | '\n'))
        .map(str::trim)
        .filter(|s| s.split_whitespace().count() >= 2)
        .collect();
    let lens: Vec<f32> = sentences
        .iter()
        .map(|s| s.split_whitespace().count() as f32)
        .collect();
    let mut why = Vec::new();
    let even = if lens.len() >= 3 {
        let mean = lens.iter().sum::<f32>() / lens.len() as f32;
        let sd = (lens.iter().map(|l| (l - mean).powi(2)).sum::<f32>() / lens.len() as f32).sqrt();
        let cv = sd / mean.max(1.0);
        if cv < 0.45 {
            why.push("sentences of similar length".to_string());
        }
        ((0.65 - cv) / 0.4).clamp(0.0, 1.0)
    } else {
        0.3
    };
    let hits: Vec<&str> = STOCK
        .iter()
        .copied()
        .filter(|p| lower.contains(p))
        .collect();
    if !hits.is_empty() {
        why.push(format!("stock phrases: {}", hits.join(", ")));
    }
    let stock = (hits.len() as f32 * 100.0 / words / 1.5).clamp(0.0, 1.0);
    let dashes = text.matches('—').count() + text.matches(';').count();
    let triads = Regex::new(r"\w+, \w+,? (?:e|and|ed|o|or) \w+")
        .map(|r| r.find_iter(text).count())
        .unwrap_or(0);
    if dashes + triads > 1 {
        why.push("dashes or lists of three".to_string());
    }
    let shape = ((dashes + triads) as f32 * 100.0 / words / 1.2).clamp(0.0, 1.0);
    let mut starts = BTreeMap::new();
    for s in &sentences {
        if let Some(w) = s.split_whitespace().next() {
            *starts.entry(w.to_lowercase()).or_insert(0usize) += 1;
        }
    }
    let same = starts
        .values()
        .filter(|n| **n > 1)
        .map(|n| n - 1)
        .sum::<usize>() as f32
        / sentences.len().max(1) as f32;
    if same > 0.25 {
        why.push("sentences starting the same way".to_string());
    }
    let score = 100.0 * (0.5 * even + 0.3 * stock + 0.1 * shape + 0.1 * (same * 2.0).min(1.0));
    (score.round().clamp(0.0, 100.0) as u8, why)
}
fn invalid(s: &str) -> NexusError {
    NexusError::Validation(s.into())
}
fn setup() -> NexusError {
    NexusError::Validation(
        "Ollama is not running on this computer. Start it, or choose one of your AIs in NEXUS AI."
            .into(),
    )
}

/// Who edits: the model on this computer (Ollama) or one of your own AI services.
#[derive(Clone)]
pub(crate) enum Target {
    Local,
    Api {
        base: String,
        key: Option<String>,
        model: String,
        name: String,
    },
}

/// The edit inside a reply, also when the model wraps it in fences or thinking, names the
/// text field differently, or sends the plain text.
fn edited_in(content: &str) -> Option<Edited> {
    let mut t = content.to_string();
    while let (Some(a), Some(b)) = (t.find("<think>"), t.find("</think>")) {
        if b < a {
            break;
        }
        t.replace_range(a..b + "</think>".len(), "");
    }
    let t = t.trim();
    if let (Some(a), Some(b)) = (t.find('{'), t.rfind('}')) {
        if b > a {
            if let Ok(v) = serde_json::from_str::<Value>(&t[a..=b]) {
                let text = ["text", "rewritten", "output", "result", "edited"]
                    .iter()
                    .find_map(|k| v[*k].as_str())
                    .unwrap_or_default()
                    .to_string();
                let changes = v["changes"]
                    .as_array()
                    .map(|a| {
                        a.iter()
                            .filter_map(|c| serde_json::from_value::<Change>(c.clone()).ok())
                            .collect()
                    })
                    .unwrap_or_default();
                if !text.trim().is_empty() {
                    return Some(Edited { text, changes });
                }
            }
        }
    }
    // Plain prose back: that is the edit, without the list of changes.
    let plain = t.trim_start_matches("```").trim_end_matches("```").trim();
    (!plain.is_empty() && !plain.starts_with('{')).then(|| Edited {
        text: plain.to_string(),
        changes: Vec::new(),
    })
}

#[derive(Deserialize)]
pub(crate) struct Request {
    text: String,
    language: Option<String>,
    strength: Option<String>,
    voice_sample: Option<String>,
    run_id: Option<Uuid>,
}
#[derive(Serialize, Deserialize, Clone)]
struct Change {
    before: String,
    after: String,
    reason: String,
}
#[derive(Deserialize)]
struct Edited {
    text: String,
    changes: Vec<Change>,
}
fn protected(text: &str) -> BTreeMap<(&'static str, String), usize> {
    static RULES: OnceLock<Vec<(&str, Regex)>> = OnceLock::new();
    let rules = RULES.get_or_init(|| {
        [
            ("number", r"[−\-+]?\d+(?:[.,]\d+)*"),
            ("URL", r#"https?://[^\s<>"`]+"#),
            ("quotation", r#""[^"\n]+"|“[^”]+”|«[^»]+»|‘[^’]+’"#),
            ("code", r"(?s)```.*?(?:```|\z)|`[^`\n]+`"),
        ]
        .into_iter()
        .map(|(k, r)| (k, Regex::new(r).unwrap()))
        .collect()
    });
    let mut out = BTreeMap::new();
    for (k, re) in rules {
        for m in re.find_iter(text) {
            let s = if *k == "URL" {
                m.as_str().trim_end_matches(['.', ',', ';', ')'])
            } else {
                m.as_str()
            };
            *out.entry((*k, s.into())).or_default() += 1;
        }
    }
    out
}
fn differences(before: &str, after: &str) -> Vec<String> {
    let a = protected(before);
    let b = protected(after);
    let mut warnings = Vec::new();
    for ((kind, literal), n) in &a {
        let other = b.get(&(*kind, literal.clone())).copied().unwrap_or(0);
        if n > &other || (*kind == "number" && !says_number(after, literal)) {
            warnings.push(format!("Check {kind}: {literal}"));
        }
    }
    for ((kind, literal), n) in &b {
        if n > a.get(&(*kind, literal.clone())).unwrap_or(&0) {
            warnings.push(format!("Unexpected {kind}: {literal}"));
        }
    }
    warnings
}
// Split only between paragraphs, never inside fenced code. Keep single long paragraphs intact.
fn blocks(text: &str, limit: usize) -> Vec<String> {
    let mut out = Vec::new();
    let mut current = String::new();
    let mut fence = false;
    let mut boundary = false;
    for line in text.split_inclusive('\n') {
        if boundary
            && !line.trim().is_empty()
            && current.len() + line.len() > limit
            && !current.trim().is_empty()
        {
            out.push(current.trim_end().to_owned());
            current.clear();
        }
        current.push_str(line);
        if line.trim_start().starts_with("```") {
            fence = !fence;
        }
        boundary = !fence && line.trim().is_empty();
    }
    if !current.trim().is_empty() {
        out.push(current.trim_end().to_owned());
    }
    out
}
fn language(hint: &str, text: &str) -> NexusResult<&'static str> {
    match hint {
        "en" => Ok("English"),
        "it" => Ok("Italian"),
        "auto" => {
            let lower = text.to_lowercase();
            let mut it = 0;
            let mut en = 0;
            for w in lower.split(|c: char| !c.is_alphabetic()) {
                match w {
                    "il" | "la" | "per" | "che" | "è" | "nel" | "una" | "con" | "della"
                    | "sono" | "non" => it += 1,
                    "the" | "and" | "with" | "for" | "but" | "this" | "that" | "are" | "is" => {
                        en += 1
                    }
                    _ => (),
                }
            }
            Ok(if it > en {
                "Italian"
            } else if en > it {
                "English"
            } else {
                "the original language"
            })
        }
        _ => Err(invalid("Choose Auto, English or Italian.")),
    }
}
struct Running {
    done: Arc<AtomicUsize>,
    total: usize,
    stop: Option<oneshot::Sender<()>>,
}
#[derive(Default, Clone)]
pub(crate) struct Humanizer(Arc<Mutex<HashMap<Uuid, Running>>>);
struct Cleanup(Humanizer, Uuid);
impl Drop for Cleanup {
    fn drop(&mut self) {
        if let Ok(mut jobs) = self.0.0.lock() {
            jobs.remove(&self.1);
        }
    }
}
impl Humanizer {
    pub(crate) fn progress(&self, id: Uuid) -> Value {
        self.0
            .lock()
            .ok()
            .and_then(|jobs| {
                jobs.get(&id)
                    .map(|j| json!({"done":j.done.load(Ordering::Relaxed),"total":j.total}))
            })
            .unwrap_or(Value::Null)
    }
    pub(crate) fn cancel(&self, id: Uuid) -> bool {
        self.0
            .lock()
            .ok()
            .and_then(|mut jobs| jobs.get_mut(&id)?.stop.take())
            .is_some_and(|tx| tx.send(()).is_ok())
    }
    pub(crate) async fn run(
        &self,
        cfg: AiRuntimeConfig,
        target: Target,
        req: Request,
    ) -> NexusResult<Value> {
        let http = crate::http()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(300))
            .build()?;
        // The local model: the one chosen in NEXUS AI, or with Auto the first one installed.
        let local_model = if matches!(target, Target::Local) {
            let endpoint = url::Url::parse(&cfg.endpoint_url).map_err(|_| setup())?;
            if !matches!(
                endpoint.host_str(),
                Some("127.0.0.1" | "localhost" | "[::1]")
            ) || !matches!(endpoint.scheme(), "http" | "https")
            {
                return Err(setup());
            }
            let chosen = cfg.selected_model.trim();
            if !chosen.is_empty()
                && !chosen.eq_ignore_ascii_case("auto")
                && !chosen.starts_with("api:")
            {
                chosen.to_string()
            } else {
                let tags: Value = http
                    .get(format!(
                        "{}/api/tags",
                        cfg.endpoint_url.trim_end_matches('/')
                    ))
                    .timeout(Duration::from_secs(8))
                    .send()
                    .await
                    .map_err(|_| setup())?
                    .json()
                    .await
                    .map_err(|_| setup())?;
                tags["models"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(|m| m["name"].as_str())
                    .find(|n| !n.contains("embed"))
                    .map(str::to_string)
                    .ok_or_else(|| invalid("No model is installed in Ollama yet. Download one in NEXUS AI › Settings."))?
            }
        } else {
            String::new()
        };
        let text = req.text.trim();
        if text.is_empty() || text.len() > 160000 {
            return Err(invalid("Enter text of up to 160 KB."));
        }
        let sample = req.voice_sample.as_deref().unwrap_or("");
        if sample.len() > 12000 {
            return Err(invalid("Use a short voice sample (up to 12 KB)."));
        }
        let lang = language(req.language.as_deref().unwrap_or("auto"), text)?;
        let strength = req.strength.as_deref().unwrap_or("full");
        if !matches!(strength, "light" | "full" | "human") {
            return Err(invalid("Choose Light, Full or Human."));
        }
        let human = strength == "human";
        let parts = blocks(text, 2400);
        let total = parts.len();
        let done = Arc::new(AtomicUsize::new(0));
        let id = req.run_id.unwrap_or_else(Uuid::new_v4);
        let (tx, rx) = oneshot::channel();
        {
            let mut jobs = self.0.lock().map_err(|_| invalid("The editor is busy."))?;
            if jobs.len() >= 2 || jobs.contains_key(&id) {
                return Err(invalid("Finish or cancel the current edit first."));
            }
            jobs.insert(
                id,
                Running {
                    done: done.clone(),
                    total,
                    stop: Some(tx),
                },
            );
        }
        let _cleanup = Cleanup(self.clone(), id);
        let system = if human {
            format!(
                "{SKILL}\n\n{RULES}\n\n{HUMAN}\nLanguage: {lang}. Strength: Human. Return only the required JSON object."
            )
        } else {
            format!(
                "{SKILL}\n\n{RULES}\nLanguage: {lang}. Strength: {strength}. Return only the required JSON object."
            )
        };
        let (temperature, top_p) = if human { (0.9, 0.95) } else { (0.2, 0.9) };
        let before_score = ai_signals(text).0;
        let work = async {
            let mut output = Vec::new();
            let mut changes = Vec::new();
            let mut warnings = Vec::new();
            for original in parts {
                let mut check = Vec::new();
                // Human: a second pass on the best draft when it still reads machine-like.
                let mut best: Option<(u8, bool, String)> = None;
                let mut source = original.clone();
                let mut feedback = String::new();
                for attempt in 0..(if human { 3 } else { 2 }) {
                    let input = if human {
                        json!({"text":source,"voice_sample":sample,"check_these_literals":check,"still_machine_like":feedback})
                    } else {
                        json!({"text":original,"voice_sample":sample,"check_these_literals":check})
                    };
                    let content = match &target {
                        Target::Local => {
                            let body = json!({"model":local_model,"stream":false,"think":false,"format":"json","keep_alive":cfg.keep_alive,"options":{"num_ctx":cfg.num_ctx,"temperature":temperature,"top_p":top_p,"repeat_penalty":if human {1.15} else {1.0}},"messages":[{"role":"system","content":system},{"role":"user","content":input.to_string()}]});
                            let res = http
                                .post(format!("{}/api/chat", cfg.endpoint_url.trim_end_matches('/')))
                                .json(&body)
                                .send()
                                .await
                                .map_err(|e| if e.is_timeout() { invalid("The local model took more than 5 minutes for one part. Try Light, or a smaller model.") } else { setup() })?;
                            let code = res.status().as_u16();
                            if code == 404 {
                                return Err(invalid(&format!(
                                    "The model “{local_model}” is not installed in Ollama. Download it or choose another in NEXUS AI."
                                )));
                            }
                            if !res.status().is_success() {
                                return Err(invalid(&format!(
                                    "Ollama answered {code}. Try again, or choose another model in NEXUS AI."
                                )));
                            }
                            let data: Value = res.json().await.map_err(|_| {
                                invalid("The local model returned an unreadable reply.")
                            })?;
                            data["message"]["content"]
                                .as_str()
                                .unwrap_or("")
                                .to_string()
                        }
                        Target::Api {
                            base,
                            key,
                            model,
                            name,
                        } => {
                            let body = json!({"model":model,"stream":false,"temperature":temperature,"top_p":top_p,"max_tokens":8000,"messages":[{"role":"system","content":format!("{system}\nAnswer with the JSON object only.")},{"role":"user","content":input.to_string()}]});
                            let mut r = http
                                .post(format!("{}/chat/completions", base.trim_end_matches('/')))
                                .json(&body);
                            if let Some(k) = key {
                                r = r.bearer_auth(k);
                            }
                            let res = r.send().await.map_err(|e| {
                                if e.is_timeout() {
                                    invalid(&format!(
                                        "{name} took more than 5 minutes for one part. Try again."
                                    ))
                                } else {
                                    invalid(&format!(
                                        "{name} did not answer. Check the connection."
                                    ))
                                }
                            })?;
                            let code = res.status().as_u16();
                            if code == 401 || code == 403 {
                                return Err(invalid(&format!(
                                    "{name} did not accept the key. Check it in NEXUS AI › My AIs."
                                )));
                            }
                            if !res.status().is_success() {
                                let body =
                                    res.text().await.unwrap_or_default().to_ascii_lowercase();
                                let short = model.rsplit('/').next().unwrap_or(model);
                                if body.contains("degraded")
                                    || body.contains("cannot be invoked")
                                    || code == 503
                                {
                                    return Err(invalid(&format!(
                                        "{short} is out of service at {name} right now. Choose another model."
                                    )));
                                }
                                return Err(invalid(&format!(
                                    "{name} answered {code}. Try again or choose another model."
                                )));
                            }
                            let data: Value = res
                                .json()
                                .await
                                .map_err(|_| invalid("The model returned an unreadable reply."))?;
                            data["choices"][0]["message"]["content"]
                                .as_str()
                                .unwrap_or("")
                                .to_string()
                        }
                    };
                    let Some(edited) = edited_in(&content) else {
                        if attempt == 0 {
                            continue;
                        }
                        return Err(invalid(
                            "The model did not return an edit twice. Try again, or choose another model.",
                        ));
                    };
                    if edited.text.trim().is_empty() {
                        return Err(invalid(
                            "The model returned empty text. Your original was not changed.",
                        ));
                    }
                    check = differences(&original, &edited.text);
                    if human {
                        let (score, why) = ai_signals(&edited.text);
                        let kept = check.is_empty();
                        let better = match &best {
                            None => true,
                            Some((s, k, _)) => (kept && !k) || (kept == *k && score < *s),
                        };
                        if better {
                            best = Some((score, kept, edited.text.clone()));
                        }
                        let (s, k, t) = best.clone().unwrap();
                        if (s > 15 || !k) && attempt < 2 {
                            source = t;
                            feedback = if why.is_empty() {
                                "Make it less predictable.".into()
                            } else {
                                why.join("; ")
                            };
                            continue;
                        }
                        check = differences(&original, &t);
                        changes.push(Change {
                            before: original.clone(),
                            after: t.clone(),
                            reason: format!("Rewritten (signals {s}%)"),
                        });
                        warnings.extend(check);
                        output.push(t);
                        break;
                    }
                    if !check.is_empty() && attempt == 0 {
                        continue;
                    }
                    let mut valid: Vec<_> = edited
                        .changes
                        .into_iter()
                        .filter(|c| {
                            original.contains(&c.before)
                                && edited.text.contains(&c.after)
                                && c.before != c.after
                        })
                        .collect();
                    if valid.is_empty() && original != edited.text {
                        valid.push(Change {
                            before: original.clone(),
                            after: edited.text.clone(),
                            reason: "Rephrased passage".into(),
                        });
                    }
                    changes.extend(valid);
                    warnings.extend(check);
                    output.push(edited.text);
                    break;
                }
                done.fetch_add(1, Ordering::Relaxed);
            }
            let text = output.join("\n\n");
            let after_score = ai_signals(&text).0;
            Ok(
                json!({"text":text,"changes":changes,"kept_ok":warnings.is_empty(),"warnings":warnings,"signals_before":before_score,"signals_after":after_score}),
            )
        };
        tokio::select! {r=work=>r,_=rx=>Err(NexusError::Cancelled)}
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{Json, Router, routing::post};
    #[test]
    fn signals_tell_machine_rhythm_from_a_person() {
        let ai = "L'intelligenza artificiale è fondamentale nella società moderna. Inoltre svolge un ruolo cruciale in molti settori diversi. È importante sottolineare che porta vantaggi concreti alle persone. In conclusione rappresenta una grande opportunità per tutti noi.";
        let person = "Ieri ho provato. Niente da fare: il programma si bloccava sempre allo stesso punto, proprio quando stavo per salvare il lavoro di tutta la mattina, e allora ho chiamato mio cugino. Lui ha riso. Poi mi ha mostrato un trucco che non conoscevo.";
        let (a, why) = ai_signals(ai);
        let (p, _) = ai_signals(person);
        assert!(a >= 45 && p <= 20, "ai {a} person {p}");
        assert!(why.iter().any(|w| w.contains("stock")));
    }

    #[test]
    fn exact_literals_and_paragraph_boundaries() {
        let a =
            "Nel 2020 erano 21. Vedi https://example.org/a\n\n```rs\n\nlet x=12;\n```\n\n«Ciao»";
        assert!(differences(a, a).is_empty());
        for (old, new) in [
            ("21", "12"),
            ("example.org", "example.it"),
            ("let x", "let y"),
            ("Ciao", "Salve"),
        ] {
            assert!(!differences(a, &a.replace(old, new)).is_empty());
        }
        assert!(
            blocks(a, 8)
                .iter()
                .any(|s| s.contains("```rs\n\nlet x=12;\n```"))
        );
        assert_eq!(language("auto", a).unwrap(), "Italian");
        assert_eq!(language("auto", "The data is clear").unwrap(), "English");
    }
    fn request(text: &str, id: Uuid) -> Request {
        Request {
            text: text.into(),
            strength: None,
            language: None,
            voice_sample: None,
            run_id: Some(id),
        }
    }
    #[tokio::test]
    async fn model_is_retried_once_then_checked_and_can_be_cancelled() {
        let calls = Arc::new(AtomicUsize::new(0));
        let counted = calls.clone();
        let entered = Arc::new(tokio::sync::Notify::new());
        let watch = entered.clone();
        let app=Router::new().route("/api/chat",post(move|Json(body):Json<Value>|{let calls=counted.clone();let watch=watch.clone();async move{
            assert_eq!(body["model"],"my-model");let input:Value=serde_json::from_str(body["messages"][1]["content"].as_str().unwrap()).unwrap();
            calls.fetch_add(1,Ordering::Relaxed);let source=input["text"].as_str().unwrap();if source=="Wait"{watch.notify_one();tokio::time::sleep(Duration::from_secs(20)).await;}
            let text=if source=="Always 12"||input["check_these_literals"].as_array().unwrap().is_empty(){"24"}else{"12"};
            Json(json!({"message":{"content":json!({"text":text,"changes":[]}).to_string()}}))
        }}));
        let server = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let cfg = AiRuntimeConfig {
            endpoint_url: format!("http://{}", server.local_addr().unwrap()),
            selected_model: "my-model".into(),
            ..Default::default()
        };
        let task = tokio::spawn(async move { axum::serve(server, app).await.unwrap() });
        let h = Humanizer::default();
        let id = Uuid::new_v4();
        assert_eq!(
            h.run(cfg.clone(), Target::Local, request("A total of 12", id))
                .await
                .unwrap()["kept_ok"],
            true
        );
        assert_eq!(calls.load(Ordering::Relaxed), 2);
        let r = h
            .run(cfg.clone(), Target::Local, request("Always 12", id))
            .await
            .unwrap();
        assert_eq!(r["kept_ok"], false);
        assert_eq!(calls.load(Ordering::Relaxed), 4);
        let worker = h.clone();
        let wait =
            tokio::spawn(async move { worker.run(cfg, Target::Local, request("Wait", id)).await });
        entered.notified().await;
        assert_eq!(h.progress(id)["total"], 1);
        assert!(h.cancel(id));
        assert!(matches!(wait.await.unwrap(), Err(NexusError::Cancelled)));
        assert!(h.progress(id).is_null());
        task.abort();
    }

    #[tokio::test]
    async fn human_rewrites_again_while_it_still_reads_machine_like() {
        const AI: &str = "La scuola è fondamentale per i 30 ragazzi della classe. Inoltre svolge un ruolo cruciale nella loro crescita personale. È importante sottolineare che offre molte opportunità diverse. In conclusione rappresenta una risorsa per tutti.";
        const PERSON: &str = "Per i 30 ragazzi della classe la scuola conta. Tanto. Lì crescono, sbagliano, ci riprovano e alla fine (quasi sempre) trovano qualcosa che non sapevano di cercare, magari in una materia che a settembre odiavano. Non è poco.";
        let calls = Arc::new(AtomicUsize::new(0));
        let counted = calls.clone();
        let app = Router::new().route(
            "/api/chat",
            post(move |Json(body): Json<Value>| {
                let calls = counted.clone();
                async move {
                    assert_eq!(body["options"]["temperature"], 0.9);
                    let input: Value =
                        serde_json::from_str(body["messages"][1]["content"].as_str().unwrap())
                            .unwrap();
                    let text = if calls.fetch_add(1, Ordering::Relaxed) == 0 {
                        AI
                    } else {
                        assert!(
                            input["still_machine_like"]
                                .as_str()
                                .unwrap()
                                .contains("stock")
                        );
                        PERSON
                    };
                    Json(json!({"message":{"content":json!({"text":text}).to_string()}}))
                }
            }),
        );
        let server = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let cfg = AiRuntimeConfig {
            endpoint_url: format!("http://{}", server.local_addr().unwrap()),
            selected_model: "my-model".into(),
            ..Default::default()
        };
        let task = tokio::spawn(async move { axum::serve(server, app).await.unwrap() });
        let mut req = request(AI, Uuid::new_v4());
        req.strength = Some("human".into());
        let r = Humanizer::default()
            .run(cfg, Target::Local, req)
            .await
            .unwrap();
        assert_eq!(r["text"], PERSON);
        assert_eq!(calls.load(Ordering::Relaxed), 2);
        assert!(
            r["signals_before"].as_u64().unwrap() > 40
                && r["signals_after"].as_u64().unwrap() <= 15,
            "{r}"
        );
        assert_eq!(r["kept_ok"], true);
        task.abort();
    }
}
