//! NEXUS Agents: your own AI services (any OpenAI-compatible API: NVIDIA, OpenRouter,
//! Groq, Mistral, OpenAI, Gemini, xAI, DeepSeek, Together, Ollama or a custom address),
//! a team of agents that work together on one goal, and GitHub.
//!
//! - `mod.rs`: services (the keys live only in the protected keyring), models, one call.
//! - `run.rs`: the team. A planner splits the goal into checkable steps, workers do them
//!   in parallel where they can, a reviewer checks every result against its criteria and
//!   sends it back with the problems until it passes, then the answer is checked again.
//!   Nothing unchecked is ever presented as done.
//! - `github.rs`: read repositories; every write (issue, branch, pull request) waits for
//!   the person's "Approve".

pub(crate) mod build;
pub(crate) mod chat;
pub(crate) mod github;
pub(crate) mod multibrain;
pub(crate) mod run;
#[cfg(test)]
mod tests;

use crate::db::Database;
use crate::error::{NexusError, NexusResult};
use crate::tempmail::keyring::CredentialVault;
use chrono::Utc;
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// Ready-made services: id, name, address, whether a key is needed, where to get one.
pub(crate) const PRESETS: &[(&str, &str, &str, bool, &str)] = &[
    (
        "nvidia",
        "NVIDIA",
        "https://integrate.api.nvidia.com/v1",
        true,
        "https://build.nvidia.com/",
    ),
    (
        "openrouter",
        "OpenRouter",
        "https://openrouter.ai/api/v1",
        true,
        "https://openrouter.ai/keys",
    ),
    (
        "groq",
        "Groq",
        "https://api.groq.com/openai/v1",
        true,
        "https://console.groq.com/keys",
    ),
    (
        "mistral",
        "Mistral",
        "https://api.mistral.ai/v1",
        true,
        "https://console.mistral.ai/api-keys",
    ),
    (
        "gemini",
        "Google Gemini",
        "https://generativelanguage.googleapis.com/v1beta/openai",
        true,
        "https://aistudio.google.com/apikey",
    ),
    (
        "openai",
        "OpenAI",
        "https://api.openai.com/v1",
        true,
        "https://platform.openai.com/api-keys",
    ),
    (
        "xai",
        "xAI",
        "https://api.x.ai/v1",
        true,
        "https://console.x.ai/",
    ),
    (
        "deepseek",
        "DeepSeek",
        "https://api.deepseek.com/v1",
        true,
        "https://platform.deepseek.com/api_keys",
    ),
    (
        "together",
        "Together",
        "https://api.together.xyz/v1",
        true,
        "https://api.together.ai/settings/api-keys",
    ),
    (
        "ollama",
        "Ollama on this computer",
        "http://127.0.0.1:11434/v1",
        false,
        "https://ollama.com/",
    ),
    ("custom", "Custom", "", false, ""),
];

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Provider {
    pub id: String,
    pub name: String,
    pub preset: String,
    pub base_url: String,
    pub created_at: String,
    #[serde(default)]
    pub has_key: bool,
}

/// What one call to a model gave back.
#[derive(Debug, Clone, Default)]
pub(crate) struct Reply {
    pub text: String,
    pub tokens_in: u64,
    pub tokens_out: u64,
    pub ms: u64,
    /// The model stopped because the answer reached its length limit.
    pub cut: bool,
}

/// A request a service refused, made acceptable: true when something was changed.
pub(crate) fn refusal_fix(detail: &str, max: &mut u32, completion_key: &mut bool, temperature: &mut bool) -> bool {
    let d = detail.to_lowercase();
    if d.contains("max_completion_tokens") && !*completion_key {
        *completion_key = true;
        return true;
    }
    if d.contains("temperature") && *temperature {
        *temperature = false;
        return true;
    }
    let about_length = ["max_tokens", "max_completion_tokens", "maximum", "too large", "context length", "context_length", "tokens"]
        .iter()
        .any(|w| d.contains(w));
    if about_length && *max > 2_048 {
        // The limit the service names, when it names one below what was asked.
        let named = regex::Regex::new(r"(\d{3,6})")
            .ok()
            .and_then(|re| re.captures_iter(&d).filter_map(|c| c[1].parse::<u32>().ok()).filter(|n| *n >= 1_024 && *n < *max).min());
        *max = named.unwrap_or(*max / 2).max(2_048);
        return true;
    }
    false
}

/// States of a run that is still going.
const UNFINISHED: &[&str] = &["planning", "working", "finishing"];

#[derive(Clone)]
pub struct Agents {
    db: Database,
    vault: CredentialVault,
    http: reqwest::Client,
    runs: Arc<Mutex<HashMap<String, Arc<run::Run>>>>,
    /// One writer at a time for the measured facts about models.
    stats_lock: Arc<Mutex<()>>,
    builds: Arc<Mutex<HashMap<String, Arc<build::Build>>>>,
    videos: Arc<Mutex<HashMap<String, build::Video>>>,
}

fn invalid(m: impl Into<String>) -> NexusError {
    NexusError::Validation(m.into())
}

fn key_name(id: &str) -> String {
    format!("agents_key_{id}")
}

/// An address is accepted when it is https, or http on this computer or the home network.
pub(crate) fn check_url(raw: &str) -> NexusResult<String> {
    let u = url::Url::parse(raw.trim()).map_err(|_| invalid("That is not a valid address."))?;
    let host = u.host_str().unwrap_or_default().to_string();
    let local = matches!(host.as_str(), "127.0.0.1" | "localhost" | "[::1]" | "::1")
        || host.starts_with("192.168.")
        || host.starts_with("10.")
        || host.ends_with(".local");
    match u.scheme() {
        "https" => {}
        "http" if local => {}
        _ => {
            return Err(invalid(
                "Use an https address (http only for this computer or the home network).",
            ))
        }
    }
    if !u.username().is_empty() || u.password().is_some() {
        return Err(invalid("Put the key in the key field, not in the address."));
    }
    Ok(u.as_str().trim_end_matches('/').to_string())
}

/// The JSON object inside a model reply: drops <think> blocks and code fences.
pub(crate) fn json_in(text: &str) -> Option<Value> {
    let mut t = text.to_string();
    while let (Some(a), Some(b)) = (t.find("<think>"), t.find("</think>")) {
        if b < a {
            break;
        }
        t.replace_range(a..b + "</think>".len(), "");
    }
    let start = t.find('{')?;
    let end = t.rfind('}')?;
    if end <= start {
        return None;
    }
    serde_json::from_str::<Value>(&t[start..=end])
        .ok()
        .filter(Value::is_object)
}

impl Agents {
    pub fn new(db: Database, vault: CredentialVault) -> NexusResult<Self> {
        db.with_conn(|c| {
            c.execute_batch(
                "CREATE TABLE IF NOT EXISTS agent_providers (
                    id TEXT PRIMARY KEY, name TEXT NOT NULL, preset TEXT NOT NULL,
                    base_url TEXT NOT NULL, created_at TEXT NOT NULL);
                 CREATE TABLE IF NOT EXISTS agent_kv (key TEXT PRIMARY KEY, value_json TEXT NOT NULL);
                 CREATE TABLE IF NOT EXISTS agent_runs (
                    id TEXT PRIMARY KEY, goal TEXT NOT NULL, status TEXT NOT NULL,
                    created_at TEXT NOT NULL, state_json TEXT NOT NULL);",
            )?;
            Ok(())
        })?;
        let http = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(240))
            .build()?;
        Ok(Self {
            db,
            vault,
            http,
            runs: Arc::new(Mutex::new(HashMap::new())),
            stats_lock: Arc::new(Mutex::new(())),
            builds: Arc::new(Mutex::new(HashMap::new())),
            videos: Arc::new(Mutex::new(HashMap::new())),
        })
    }

    // ───────────────────────────── services ─────────────────────────────

    pub fn providers(&self) -> NexusResult<Vec<Provider>> {
        let mut list: Vec<Provider> = self.db.with_conn(|c| {
            let mut st = c.prepare("SELECT id, name, preset, base_url, created_at FROM agent_providers ORDER BY created_at")?;
            let rows = st.query_map([], |r| {
                Ok(Provider { id: r.get(0)?, name: r.get(1)?, preset: r.get(2)?, base_url: r.get(3)?, created_at: r.get(4)?, has_key: false })
            })?;
            Ok(rows.collect::<Result<Vec<_>, _>>()?)
        })?;
        for p in &mut list {
            p.has_key = self.vault.has_secret(&key_name(&p.id));
        }
        Ok(list)
    }

    pub fn provider(&self, id: &str) -> NexusResult<Provider> {
        self.providers()?
            .into_iter()
            .find(|p| p.id == id)
            .ok_or_else(|| invalid("That AI service is not there any more."))
    }

    pub fn save_provider(&self, args: &Value) -> NexusResult<Provider> {
        let preset = args["preset"].as_str().unwrap_or("custom");
        let Some(&(_, preset_name, preset_url, needs_key, _)) =
            PRESETS.iter().find(|p| p.0 == preset)
        else {
            return Err(invalid("Unknown service."));
        };
        let base = match args["base_url"].as_str().filter(|s| !s.trim().is_empty()) {
            Some(u) => check_url(u)?,
            None if !preset_url.is_empty() => preset_url.to_string(),
            None => return Err(invalid("Write the address of the service.")),
        };
        let name = args["name"]
            .as_str()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(preset_name);
        if name.chars().count() > 40 {
            return Err(invalid("The name is too long."));
        }
        let id = args["id"]
            .as_str()
            .map(String::from)
            .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
        let key = args["key"]
            .as_str()
            .map(str::trim)
            .filter(|k| !k.is_empty());
        if let Some(k) = key {
            if k.len() > 400 || k.chars().any(|c| c.is_whitespace()) {
                return Err(invalid("That key does not look right."));
            }
        } else if needs_key && !self.vault.has_secret(&key_name(&id)) {
            return Err(invalid("Paste the key of this service."));
        }
        let now = Utc::now().to_rfc3339();
        self.db.with_conn(|c| {
            c.execute(
                "INSERT INTO agent_providers (id, name, preset, base_url, created_at) VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT(id) DO UPDATE SET name = excluded.name, preset = excluded.preset, base_url = excluded.base_url",
                params![id, name, preset, base, now],
            )?;
            Ok(())
        })?;
        if let Some(k) = key {
            self.vault.put_secret(&key_name(&id), k)?;
        }
        self.provider(&id)
    }

    pub fn delete_provider(&self, id: &str) -> NexusResult<()> {
        self.db.with_conn(|c| {
            c.execute("DELETE FROM agent_providers WHERE id = ?1", params![id])?;
            Ok(())
        })?;
        let _ = self.vault.delete_secret(&key_name(id));
        Ok(())
    }

    /// Models chosen for Agent AI › Chat (at most 30); Multibrain picks from them too.
    pub fn chat_models(&self) -> NexusResult<Vec<Value>> {
        let providers = self.providers()?;
        let list = self
            .get_kv("chat_models")?
            .and_then(|v| v.as_array().cloned())
            .unwrap_or_default();
        Ok(list
            .into_iter()
            .filter_map(|m| {
                let p = providers.iter().find(|p| Some(p.id.as_str()) == m["provider"].as_str())?;
                Some(json!({"provider": p.id, "provider_name": p.name, "model": m["model"], "id": format!("api:{}:{}", p.id, m["model"].as_str()?)}))
            })
            .collect())
    }

    pub fn set_chat_models(&self, list: &Value) -> NexusResult<Vec<Value>> {
        let providers = self.providers()?;
        let mut clean = Vec::new();
        for m in list.as_array().cloned().unwrap_or_default() {
            let (Some(p), Some(model)) =
                (m["provider"].as_str(), m["model"].as_str().map(str::trim))
            else {
                return Err(invalid("Each model needs its service."));
            };
            if !providers.iter().any(|x| x.id == p) || model.is_empty() || model.len() > 200 {
                return Err(invalid("That model is not available any more."));
            }
            if !clean
                .iter()
                .any(|c: &Value| c["provider"] == p && c["model"] == model)
            {
                clean.push(json!({"provider": p, "model": model}));
            }
        }
        if clean.len() > 30 {
            return Err(invalid("Choose at most 30 models for the chat."));
        }
        self.set_kv("chat_models", &json!(clean))?;
        self.chat_models()
    }

    fn key_of(&self, id: &str) -> NexusResult<Option<String>> {
        Ok(self.vault.get_secret(&key_name(id))?.map(|k| k.to_string()))
    }

    /// The models a service offers (GET /models), sorted by name.
    pub async fn models(&self, id: &str) -> NexusResult<Vec<Value>> {
        let p = self.provider(id)?;
        let mut req = self
            .http
            .get(format!("{}/models", p.base_url))
            .timeout(Duration::from_secs(25));
        if let Some(k) = self.key_of(id)? {
            req = req.bearer_auth(k);
        }
        let resp = req.send().await.map_err(|e| {
            NexusError::Network(format!("{} did not answer: {}", p.name, short_err(&e)))
        })?;
        let status = resp.status();
        if status.as_u16() == 401 || status.as_u16() == 403 {
            return Err(invalid(format!("{} did not accept the key.", p.name)));
        }
        if !status.is_success() {
            return Err(NexusError::Network(format!(
                "{} answered {}.",
                p.name,
                status.as_u16()
            )));
        }
        let v: Value = resp.json().await.map_err(|_| {
            NexusError::Network(format!("{} sent a list NEXUS cannot read.", p.name))
        })?;
        let mut list: Vec<Value> = v["data"]
            .as_array()
            .or_else(|| v["models"].as_array())
            .cloned()
            .unwrap_or_default()
            .into_iter()
            .filter_map(|m| {
                let id = m["id"].as_str().or_else(|| m["name"].as_str())?.trim_start_matches("models/").to_string();
                Some(json!({ "id": id, "owner": m["owned_by"].as_str().unwrap_or_else(|| id.split('/').next().unwrap_or("")), "context": m["context_length"] }))
            })
            .collect();
        list.sort_by(|a, b| a["id"].as_str().cmp(&b["id"].as_str()));
        list.dedup_by(|a, b| a["id"] == b["id"]);
        Ok(list)
    }

    /// One chat call. Retries twice on 429, 5xx and dropped connections, waiting as the
    /// service asks (Retry-After) or 2 s then 6 s.
    pub(crate) async fn chat(
        &self,
        provider: &str,
        model: &str,
        messages: &[Value],
        max_tokens: u32,
        stop: &run::Stop,
    ) -> NexusResult<Reply> {
        self.chat_with(provider, model, messages, max_tokens, stop, &|_| {}).await
    }

    /// A model call that says what is happening (`note`): a slow or silent service, a try
    /// again, a request it refused and NEXUS fixed. A card of the team shows it.
    pub(crate) async fn chat_with(
        &self,
        provider: &str,
        model: &str,
        messages: &[Value],
        max_tokens: u32,
        stop: &run::Stop,
        note: &(dyn Fn(String) + Sync),
    ) -> NexusResult<Reply> {
        let out = self.chat_inner(provider, model, messages, max_tokens, stop, note).await;
        // What Multibrain learns: did it answer, and how fast (not when you stopped it).
        match &out {
            Ok(r) => self.record_model(provider, model, true, r.ms),
            Err(_) if stop.is_set() => {}
            Err(_) => self.record_model(provider, model, false, 0),
        }
        out
    }

    async fn chat_inner(
        &self,
        provider: &str,
        model: &str,
        messages: &[Value],
        max_tokens: u32,
        stop: &run::Stop,
        note: &(dyn Fn(String) + Sync),
    ) -> NexusResult<Reply> {
        let p = self.provider(provider)?;
        let key = self.key_of(provider)?;
        let started = Instant::now();
        let mut last = String::new();
        // What a service refuses is fixed and tried again at once: a smaller length limit,
        // `max_completion_tokens` (OpenAI reasoning models), no temperature.
        let mut max = max_tokens;
        let mut completion_key = false;
        let mut temperature = true;
        let mut fixes = 0u32;
        let mut attempt = 0u32;
        while attempt < 3 {
            stop.check()?;
            let mut body = json!({ "model": model, "messages": messages, "stream": false });
            body[if completion_key { "max_completion_tokens" } else { "max_tokens" }] = json!(max);
            if temperature {
                body["temperature"] = json!(0.2);
            }
            // About 2 min for an ordinary answer, more for a long file: a service that stays
            // silent longer is tried again instead of waiting for ever.
            let limit = Duration::from_secs((90 + max as u64 / 100).min(300));
            let mut req = self
                .http
                .post(format!("{}/chat/completions", p.base_url))
                .timeout(limit)
                .json(&body);
            if let Some(k) = &key {
                req = req.bearer_auth(k);
            }
            let sent = tokio::select! {
                r = req.send() => r,
                _ = stop.wait() => return Err(run::stopped()),
            };
            let wait = match sent {
                Ok(resp) if resp.status().is_success() => {
                    let v: Value = resp.json().await.map_err(|_| {
                        NexusError::Network(format!("{} sent an answer NEXUS cannot read.", p.name))
                    })?;
                    let msg = &v["choices"][0]["message"];
                    let text = msg["content"].as_str().unwrap_or_default().to_string();
                    let thought = ["reasoning_content", "reasoning"].iter().any(|k| msg[*k].as_str().is_some_and(|t| !t.trim().is_empty()));
                    if text.trim().is_empty() && thought && max < 32_000 && fixes < 4 {
                        // A reasoning model spent the whole limit thinking: more room, at once.
                        fixes += 1;
                        max = (max * 2).min(32_000);
                        note(format!("{model} only thought and wrote nothing: more room ({max} tokens), trying again"));
                        continue;
                    }
                    if text.trim().is_empty() {
                        last = format!("{} sent an empty answer.", p.name);
                        Duration::from_secs(2)
                    } else {
                        return Ok(Reply {
                            text,
                            tokens_in: v["usage"]["prompt_tokens"].as_u64().unwrap_or(0),
                            tokens_out: v["usage"]["completion_tokens"].as_u64().unwrap_or(0),
                            ms: started.elapsed().as_millis() as u64,
                            cut: v["choices"][0]["finish_reason"] == "length",
                        });
                    }
                }
                Ok(resp) => {
                    let code = resp.status().as_u16();
                    let after = resp
                        .headers()
                        .get("retry-after")
                        .and_then(|h| h.to_str().ok())
                        .and_then(|s| s.parse::<u64>().ok());
                    let detail = resp
                        .json::<Value>()
                        .await
                        .ok()
                        .and_then(|v| {
                            v["error"]["message"]
                                .as_str()
                                .or(v["error"].as_str())
                                .or(v["detail"].as_str())
                                .map(|s| s.chars().take(200).collect::<String>())
                        })
                        .unwrap_or_default();
                    match code {
                        401 | 403 => {
                            return Err(invalid(format!("{} did not accept the key.", p.name)))
                        }
                        404 => {
                            return Err(invalid(format!(
                                "{} does not have the model “{model}”.",
                                p.name
                            )))
                        }
                        400 | 422 if fixes < 4 && refusal_fix(&detail, &mut max, &mut completion_key, &mut temperature) => {
                            fixes += 1;
                            last = format!("{} refused the request: {detail}", p.name);
                            note(format!("{} refused the request, fixed it: trying again", p.name));
                            continue;
                        }
                        400 | 422 => {
                            return Err(invalid(format!(
                                "{} refused the request: {detail}",
                                p.name
                            )))
                        }
                        _ => {
                            last = format!(
                                "{} answered {code}{}",
                                p.name,
                                if detail.is_empty() {
                                    String::new()
                                } else {
                                    format!(": {detail}")
                                }
                            );
                            Duration::from_secs(
                                after.unwrap_or(if attempt == 0 { 2 } else { 6 }).min(30),
                            )
                        }
                    }
                }
                Err(e) => {
                    last = if e.is_timeout() {
                        format!("{} did not answer in {} min", p.name, limit.as_secs().div_ceil(60))
                    } else {
                        format!("{} did not answer: {}", p.name, short_err(&e))
                    };
                    Duration::from_secs(if attempt == 0 { 2 } else { 6 })
                }
            };
            attempt += 1;
            if attempt < 3 {
                note(format!("{last}: trying again ({} of 3)", attempt + 1));
                tokio::select! {
                    _ = tokio::time::sleep(wait) => {}
                    _ = stop.wait() => return Err(run::stopped()),
                }
            }
        }
        Err(NexusError::Network(last))
    }

    // ───────────────────────────── team and runs ─────────────────────────────

    pub fn get_kv(&self, key: &str) -> NexusResult<Option<Value>> {
        self.db.with_conn(|c| {
            let v: Option<String> = c
                .query_row(
                    "SELECT value_json FROM agent_kv WHERE key = ?1",
                    params![key],
                    |r| r.get(0),
                )
                .optional()?;
            Ok(v.and_then(|s| serde_json::from_str(&s).ok()))
        })
    }

    pub fn set_kv(&self, key: &str, v: &Value) -> NexusResult<()> {
        self.db.with_conn(|c| {
            c.execute("INSERT INTO agent_kv (key, value_json) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json", params![key, v.to_string()])?;
            Ok(())
        })
    }

    pub(crate) fn save_run(&self, view: &Value) -> NexusResult<()> {
        self.db.with_conn(|c| {
            c.execute(
                "INSERT INTO agent_runs (id, goal, status, created_at, state_json) VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT(id) DO UPDATE SET status = excluded.status, state_json = excluded.state_json",
                params![view["id"].as_str().unwrap_or_default(), view["goal"].as_str().unwrap_or_default(), view["status"].as_str().unwrap_or_default(), view["started_at"].as_str().unwrap_or_default(), view.to_string()],
            )?;
            Ok(())
        })
    }

    pub fn list_runs(&self) -> NexusResult<Vec<Value>> {
        self.db.with_conn(|c| {
            let mut st = c.prepare("SELECT id, goal, status, created_at FROM agent_runs ORDER BY created_at DESC LIMIT 40")?;
            let rows = st.query_map([], |r| Ok(json!({"id": r.get::<_, String>(0)?, "goal": r.get::<_, String>(1)?, "status": r.get::<_, String>(2)?, "created_at": r.get::<_, String>(3)?})))?;
            Ok(rows.collect::<Result<Vec<_>, _>>()?)
        })
        .map(|mut list| {
            for r in list.iter_mut() {
                let live = r["id"].as_str().is_some_and(|id| self.is_live(id));
                if !live && UNFINISHED.contains(&r["status"].as_str().unwrap_or_default()) {
                    r["status"] = json!("stopped");
                }
            }
            list
        })
    }

    /// Every model's measured answers, failures and time ("provider:model" → stat).
    pub(crate) fn model_stats(&self) -> HashMap<String, multibrain::ModelStat> {
        self.get_kv("model_stats")
            .ok()
            .flatten()
            .and_then(|v| serde_json::from_value(v).ok())
            .unwrap_or_default()
    }

    fn record_model(&self, provider: &str, model: &str, ok: bool, ms: u64) {
        let Ok(_g) = self.stats_lock.lock() else { return };
        let mut all = self.model_stats();
        // Old facts fade: past 200 calls a model keeps its average but counts from fresh.
        let st = all.entry(format!("{provider}:{model}")).or_default();
        if st.ok + st.fails >= 200 {
            let avg = st.total_ms / st.ok.max(1);
            *st = multibrain::ModelStat { ok: st.ok / 2, fails: st.fails / 2, total_ms: avg * (st.ok / 2) };
        }
        if ok {
            st.ok += 1;
            st.total_ms += ms;
        } else {
            st.fails += 1;
        }
        let _ = self.set_kv("model_stats", &json!(all));
    }

    fn is_live(&self, id: &str) -> bool {
        self.runs.lock().ok().and_then(|m| m.get(id).map(|r| r.is_running())).unwrap_or(false)
    }

    /// Runs and builds still working: NEXUS stays beside the clock until they finish.
    pub fn active_count(&self) -> usize {
        let runs = self.runs.lock().map(|m| m.values().filter(|r| r.is_running()).count()).unwrap_or(0);
        let builds = self
            .builds
            .lock()
            .map(|m| m.values().filter(|b| b.view.lock().map(|v| v["status"] == "working").unwrap_or(false)).count())
            .unwrap_or(0);
        runs + builds
    }

    pub fn run_view(&self, id: &str) -> NexusResult<Value> {
        if let Some(r) = self.runs.lock().ok().and_then(|m| m.get(id).cloned()) {
            return Ok(r.view());
        }
        self.db.with_conn(|c| {
            let s: Option<String> = c
                .query_row(
                    "SELECT state_json FROM agent_runs WHERE id = ?1",
                    params![id],
                    |r| r.get(0),
                )
                .optional()?;
            s.and_then(|s| serde_json::from_str::<Value>(&s).ok())
                .map(|mut v| {
                    // Saved while it worked, and NEXUS was closed or the computer turned off.
                    if UNFINISHED.contains(&v["status"].as_str().unwrap_or_default()) {
                        v["status"] = json!("stopped");
                        v["phase"] = json!("Interrupted: NEXUS was closed while the team worked");
                        if let Some(agents) = v["agents"].as_array_mut() {
                            for a in agents {
                                a["status"] = json!("idle");
                                a["task"] = json!("");
                                a["since"] = Value::Null;
                            }
                        }
                    }
                    v
                })
                .ok_or_else(|| invalid("That run is not there any more."))
        })
    }

    pub fn delete_run(&self, id: &str) -> NexusResult<()> {
        if let Ok(mut m) = self.runs.lock() {
            if let Some(r) = m.remove(id) {
                r.stop.cancel();
            }
        }
        self.db.with_conn(|c| {
            c.execute("DELETE FROM agent_runs WHERE id = ?1", params![id])?;
            Ok(())
        })
    }

    pub fn start_run(&self, args: &Value) -> NexusResult<Value> {
        let team: run::Team = serde_json::from_value(args["team"].clone())
            .map_err(|e| invalid(format!("The team is not complete: {e}")))?;
        team.check(&self.providers()?)?;
        let goal = args["goal"]
            .as_str()
            .map(str::trim)
            .unwrap_or_default()
            .to_string();
        if goal.chars().count() < 8 {
            return Err(invalid("Write the goal in a sentence or two."));
        }
        if goal.chars().count() > 8000 {
            return Err(invalid(
                "The goal is too long: keep it under 8000 characters.",
            ));
        }
        let repo = args["repo"]
            .as_str()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(String::from);
        if let Some(r) = &repo {
            github::check_repo(r)?;
            if !github::GitHub::connected(&self.vault) {
                return Err(invalid("Connect GitHub first."));
            }
        }
        let busy = self
            .runs
            .lock()
            .map(|m| m.values().filter(|r| r.is_running()).count())
            .unwrap_or(0);
        if busy >= 2 {
            return Err(invalid(
                "Two teams are already working. Wait for one to finish.",
            ));
        }
        let r = Arc::new(run::Run::new(goal, repo, team));
        let view = r.view();
        self.runs
            .lock()
            .map_err(|_| NexusError::Internal("runs".into()))?
            .insert(r.id.clone(), r.clone());
        // In the list of runs from the first moment, not only after the plan.
        let _ = self.save_run(&view);
        let me = self.clone();
        tokio::spawn(async move {
            run::execute(me.clone(), r.clone()).await;
            let _ = me.save_run(&r.view());
        });
        Ok(view)
    }

    pub fn stop_run(&self, id: &str) -> NexusResult<()> {
        let r = self
            .runs
            .lock()
            .ok()
            .and_then(|m| m.get(id).cloned())
            .ok_or_else(|| invalid("That run is not working."))?;
        r.stop.cancel();
        Ok(())
    }

    pub(crate) fn run_handle(&self, id: &str) -> NexusResult<Arc<run::Run>> {
        self.runs
            .lock()
            .ok()
            .and_then(|m| m.get(id).cloned())
            .ok_or_else(|| invalid("Open the run again: NEXUS was restarted after it finished."))
    }

    pub(crate) fn vault(&self) -> &CredentialVault {
        &self.vault
    }

    /// One place for every `agents_*` and `github_*` command.
    pub async fn handle(&self, cmd: &str, args: &Value) -> NexusResult<Value> {
        let s = |k: &str| {
            args[k]
                .as_str()
                .map(str::trim)
                .filter(|v| !v.is_empty())
                .ok_or_else(|| invalid(format!("Missing {k}.")))
        };
        Ok(match cmd {
            "agents_presets" => json!(PRESETS.iter().map(|p| json!({"id": p.0, "name": p.1, "base_url": p.2, "needs_key": p.3, "keys_at": p.4})).collect::<Vec<_>>()),
            "agents_providers" => json!(self.providers()?),
            "agents_provider_save" => json!(self.save_provider(args)?),
            "agents_provider_delete" => {
                self.delete_provider(s("id")?)?;
                json!({"ok": true})
            }
            "agents_models" => json!(self.models(s("id")?).await?),
            "agents_chat_models" => json!(self.chat_models()?),
            "agents_chat_models_set" => json!(self.set_chat_models(&args["models"])?),
            "agents_auto_team" => serde_json::to_value(self.auto_team().await?).unwrap_or(Value::Null),
            // A job given to a model by hand (null: back to the automatic choice).
            "agents_team_pin" => {
                self.pin_job(s("slot")?, args["model"].as_str())?;
                serde_json::to_value(self.auto_team().await?).unwrap_or(Value::Null)
            }
            "agents_team_get" => self.get_kv("team")?.unwrap_or(Value::Null),
            "agents_team_save" => {
                let team: run::Team = serde_json::from_value(args["team"].clone()).map_err(|e| invalid(format!("The team is not complete: {e}")))?;
                team.check(&self.providers()?)?;
                self.set_kv("team", &args["team"])?;
                json!({"ok": true})
            }
            "agents_run_start" if args["auto"] == true => {
                // NEXUS Multibrain: the team builds itself, then works like any other.
                let auto = self.auto_team().await?;
                let mut a = args.clone();
                a["team"] = serde_json::to_value(&auto.team).unwrap_or(Value::Null);
                let view = self.start_run(&a)?;
                if let Some(id) = view["id"].as_str() {
                    if let Ok(r) = self.run_handle(id) {
                        r.set_multibrain(&auto.why);
                    }
                }
                self.run_view(view["id"].as_str().unwrap_or_default())?
            }
            "agents_run_start" => self.start_run(args)?,
            "agents_run_status" => self.run_view(s("id")?)?,
            // Another model for one agent while the run works (it does not answer, it is slow…).
            "agents_run_swap" => {
                let (pid, model) = s("model")?
                    .strip_prefix("api:")
                    .and_then(|r| r.split_once(':'))
                    .filter(|(p, m)| self.provider(p).is_ok() && !m.trim().is_empty() && m.len() <= 200)
                    .ok_or_else(|| invalid("Choose a model of one of your AI services."))?;
                let run = self.run_handle(s("run")?)?;
                if !run.is_running() {
                    return Err(invalid("This run has finished."));
                }
                run.swap(s("agent")?, pid, model)?;
                self.run_view(s("run")?)?
            }
            "agents_run_stop" => {
                self.stop_run(s("id")?)?;
                json!({"ok": true})
            }
            "agents_run_delete" => {
                self.delete_run(s("id")?)?;
                json!({"ok": true})
            }
            "agents_runs" => json!(self.list_runs()?),
            "agents_action_approve" => run::approve(self, s("run")?, s("action")?).await?,
            "agents_action_discard" => run::discard(self, s("run")?, s("action")?)?,
            // Agent AI › Chat and › Agent (build.rs).
            "agents_chat_send" => self.chat_answer(args).await?,
            "agents_build_start" => self.start_build(args)?,
            "agents_build_status" => self.build_view(s("id")?)?,
            "agents_build_stop" => {
                self.stop_build(s("id")?)?;
                json!({"ok": true})
            }
            "agents_build_save" => self.save_html(args)?,
            "agents_build_github" => self.build_to_github(args).await?,
            "agents_video_ready" => Self::video_ready(),
            "agents_video_begin" => self.video_begin(args)?,
            "agents_video_frames" => self.video_frames(args)?,
            "agents_video_finish" => self.video_finish(args).await?,
            "agents_video_cancel" => {
                self.video_cancel(s("id")?);
                json!({"ok": true})
            }
            c if c.starts_with("github_") => github::GitHub::new(&self.vault, &self.http)?.handle(c, args).await?,
            _ => return Err(invalid(format!("Unknown command {cmd}"))),
        })
    }
}

pub(crate) fn short_err(e: &reqwest::Error) -> String {
    if e.is_timeout() {
        "it took too long".into()
    } else if e.is_connect() {
        "no connection".into()
    } else {
        "the connection broke".into()
    }
}
