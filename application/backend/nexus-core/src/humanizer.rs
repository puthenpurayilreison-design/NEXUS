//! Local prose editing with a literal preservation check. No text, samples or replies are logged or persisted.
use crate::{
    ai::AiRuntimeConfig,
    error::{NexusError, NexusResult},
    omnibrain_verifier::says_number,
};
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, HashMap},
    sync::{
        atomic::{AtomicUsize, Ordering},
        Arc, Mutex, OnceLock,
    },
    time::Duration,
};
use tokio::sync::oneshot;
use uuid::Uuid;
const SKILL: &str = include_str!("../data/humanizer/SKILL.md");
const RULES: &str = include_str!("../data/humanizer/nexus.md");
fn invalid(s: &str) -> NexusError {
    NexusError::Validation(s.into())
}
fn setup() -> NexusError {
    NexusError::Validation("Open AI settings and choose a running local Ollama model.".into())
}

#[derive(Deserialize)]
pub(crate) struct Request {
    text: String,
    language: Option<String>,
    strength: Option<String>,
    voice_sample: Option<String>,
    run_id: Option<Uuid>,
}
#[derive(Serialize, Deserialize)]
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
        if let Ok(mut jobs) = self.0 .0.lock() {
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
    pub(crate) async fn run(&self, cfg: AiRuntimeConfig, req: Request) -> NexusResult<Value> {
        let endpoint = url::Url::parse(&cfg.endpoint_url).map_err(|_| setup())?;
        if cfg.selected_model.trim().is_empty()
            || !matches!(
                endpoint.host_str(),
                Some("127.0.0.1" | "localhost" | "[::1]")
            )
            || !matches!(endpoint.scheme(), "http" | "https")
        {
            return Err(setup());
        }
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
        if !matches!(strength, "light" | "full") {
            return Err(invalid("Choose Light or Full."));
        }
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
        let http = reqwest::Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(180))
            .build()?;
        let system=format!("{SKILL}\n\n{RULES}\nLanguage: {lang}. Strength: {strength}. Return only the required JSON object.");
        let work = async {
            let mut output = Vec::new();
            let mut changes = Vec::new();
            let mut warnings = Vec::new();
            for original in parts {
                let mut check = Vec::new();
                for attempt in 0..2 {
                    let input =
                        json!({"text":original,"voice_sample":sample,"check_these_literals":check});
                    let body = json!({"model":cfg.selected_model,"stream":false,"think":false,"format":"json","keep_alive":cfg.keep_alive,"options":{"num_ctx":cfg.num_ctx,"temperature":0.2},"messages":[{"role":"system","content":system},{"role":"user","content":input.to_string()}]});
                    let res = http
                        .post(format!(
                            "{}/api/chat",
                            cfg.endpoint_url.trim_end_matches('/')
                        ))
                        .json(&body)
                        .send()
                        .await
                        .map_err(|_| setup())?;
                    if !res.status().is_success() {
                        return Err(setup());
                    }
                    let data: Value = res
                        .json()
                        .await
                        .map_err(|_| invalid("The local model returned an unreadable reply."))?;
                    let edited: Edited =
                        serde_json::from_str(data["message"]["content"].as_str().unwrap_or(""))
                            .map_err(|_| {
                                invalid("The local model did not return an edit. Try again.")
                            })?;
                    if edited.text.trim().is_empty() {
                        return Err(invalid(
                            "The model returned empty text. Your original was not changed.",
                        ));
                    }
                    check = differences(&original, &edited.text);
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
            Ok(
                json!({"text":output.join("\n\n"),"changes":changes,"kept_ok":warnings.is_empty(),"warnings":warnings}),
            )
        };
        tokio::select! {r=work=>r,_=rx=>Err(NexusError::Cancelled)}
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{routing::post, Json, Router};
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
        assert!(blocks(a, 8)
            .iter()
            .any(|s| s.contains("```rs\n\nlet x=12;\n```")));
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
            h.run(cfg.clone(), request("A total of 12", id))
                .await
                .unwrap()["kept_ok"],
            true
        );
        assert_eq!(calls.load(Ordering::Relaxed), 2);
        let r = h.run(cfg.clone(), request("Always 12", id)).await.unwrap();
        assert_eq!(r["kept_ok"], false);
        assert_eq!(calls.load(Ordering::Relaxed), 4);
        let worker = h.clone();
        let wait = tokio::spawn(async move { worker.run(cfg, request("Wait", id)).await });
        entered.notified().await;
        assert_eq!(h.progress(id)["total"], 1);
        assert!(h.cancel(id));
        assert!(matches!(wait.await.unwrap(), Err(NexusError::Cancelled)));
        assert!(h.progress(id).is_null());
        task.abort();
    }
}
