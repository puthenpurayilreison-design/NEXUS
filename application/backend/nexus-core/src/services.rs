//! Your own AI services for NEXUS AI ("My AIs"): any OpenAI-compatible API — NVIDIA,
//! OpenRouter, Groq, Mistral, OpenAI, Gemini, xAI, DeepSeek, Together, Ollama or a custom
//! address. The keys live only in the protected keyring. The models you choose appear in
//! the NEXUS AI model list as `api:<service id>:<model>`; `ai.rs` streams their answers.
//!
//! The storage keeps the names of the earlier Agent AI section, so services added there stay.

use crate::db::Database;
use crate::error::{NexusError, NexusResult};
use crate::tempmail::keyring::CredentialVault;
use chrono::Utc;
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::time::Duration;

/// Ready-made services: id, name, address, needs a key, where to get one.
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

#[derive(Clone)]
pub struct Services {
    db: Database,
    vault: CredentialVault,
    http: reqwest::Client,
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

/// Omni models that think before answering take minutes: not offered, and dropped if chosen.
pub fn too_slow(model: &str) -> bool {
    let m = model.to_ascii_lowercase();
    m.contains("omni") && ["think", "reason"].iter().any(|w| m.contains(w))
}

impl Services {
    pub fn new(db: Database, vault: CredentialVault) -> NexusResult<Self> {
        db.with_conn(|c| {
            c.execute_batch(
                "CREATE TABLE IF NOT EXISTS agent_providers (
                    id TEXT PRIMARY KEY, name TEXT NOT NULL, preset TEXT NOT NULL,
                    base_url TEXT NOT NULL, created_at TEXT NOT NULL);
                 CREATE TABLE IF NOT EXISTS agent_kv (key TEXT PRIMARY KEY, value_json TEXT NOT NULL);
                 DROP TABLE IF EXISTS agent_runs;",
            )?;
            // What only the removed Agent AI section used.
            c.execute(
                "DELETE FROM agent_kv WHERE key IN ('team', 'team_pins', 'model_stats', 'auto_team')",
                [],
            )?;
            Ok(())
        })?;
        let http = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(60))
            .build()?;
        Ok(Self { db, vault, http })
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
            .filter(|m| !m["model"].as_str().is_some_and(too_slow))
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
                if too_slow(&id) {
                    return None;
                }
                Some(json!({ "id": id, "owner": m["owned_by"].as_str().unwrap_or_else(|| id.split('/').next().unwrap_or("")), "context": m["context_length"] }))
            })
            .collect();
        list.sort_by(|a, b| a["id"].as_str().cmp(&b["id"].as_str()));
        list.dedup_by(|a, b| a["id"] == b["id"]);
        Ok(list)
    }

    /// The service and its key, for one answer of NEXUS AI.
    pub(crate) fn chat_target(&self, id: &str) -> NexusResult<(Provider, Option<String>)> {
        let p = self
            .provider(id)
            .map_err(|_| invalid("That AI service was removed. Choose another model."))?;
        Ok((p, self.key_of(id)?))
    }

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

    pub async fn handle(&self, cmd: &str, args: &Value) -> NexusResult<Value> {
        let s = |k: &str| {
            args[k]
                .as_str()
                .map(str::trim)
                .filter(|v| !v.is_empty())
                .ok_or_else(|| invalid(format!("Missing {k}.")))
        };
        Ok(match cmd {
            "myai_presets" => json!(PRESETS.iter().map(|p| json!({"id": p.0, "name": p.1, "base_url": p.2, "needs_key": p.3, "keys_at": p.4})).collect::<Vec<_>>()),
            "myai_list" => json!(self.providers()?),
            "myai_save" => json!(self.save_provider(args)?),
            "myai_delete" => {
                self.delete_provider(s("id")?)?;
                json!({"ok": true})
            }
            "myai_models" => json!(self.models(s("id")?).await?),
            "myai_chosen" => json!(self.chat_models()?),
            "myai_choose" => json!(self.set_chat_models(&args["models"])?),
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

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{routing::get, Json, Router};

    fn services() -> (Services, tempfile::TempDir) {
        let dir = tempfile::tempdir().unwrap();
        let db = Database::open(&dir.path().join("t.db")).unwrap();
        let vault = CredentialVault::new(dir.path()).unwrap();
        (Services::new(db, vault).unwrap(), dir)
    }

    #[tokio::test]
    async fn a_service_with_its_key_gives_models_for_nexus_ai() {
        let app = Router::new().route(
            "/v1/models",
            get(|| async { Json(json!({"data": [{"id": "moonshotai/kimi-k3.1-pro"}, {"id": "nvidia/nemotron-3-ultra"}]})) }),
        );
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", l.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(l, app).await.unwrap() });
        let (s, _d) = services();
        let p = s
            .save_provider(&json!({"preset": "custom", "name": "My NVIDIA", "base_url": format!("{base}/v1"), "key": "nvapi-test-key-123"}))
            .unwrap();
        assert!(p.has_key);
        // The key never comes back to the page.
        assert!(
            !serde_json::to_string(&s.handle("myai_list", &json!({})).await.unwrap())
                .unwrap()
                .contains("nvapi")
        );
        let models = s.handle("myai_models", &json!({"id": p.id})).await.unwrap();
        assert!(models.to_string().contains("kimi-k3.1-pro"));
        let chosen = s
            .handle(
                "myai_choose",
                &json!({"models": [{"provider": p.id, "model": "moonshotai/kimi-k3.1-pro"}]}),
            )
            .await
            .unwrap();
        assert_eq!(
            chosen[0]["id"],
            format!("api:{}:moonshotai/kimi-k3.1-pro", p.id)
        );
        let (target, key) = s.chat_target(&p.id).unwrap();
        assert_eq!(target.base_url, format!("{base}/v1"));
        assert_eq!(key.as_deref(), Some("nvapi-test-key-123"));
        // Removed: its models leave the list too.
        s.handle("myai_delete", &json!({"id": p.id})).await.unwrap();
        assert_eq!(
            s.handle("myai_chosen", &json!({})).await.unwrap(),
            json!([])
        );
        assert!(s.chat_target(&p.id).is_err());
        assert!(
            s.handle("agents_run_start", &json!({})).await.is_err(),
            "Agent AI is gone"
        );
    }

    #[test]
    fn slow_omni_thinking_models_are_left_out() {
        assert!(too_slow("nvidia/nemotron-3-nano-omni-30b-a3b-reasoning"));
        assert!(too_slow("openrouter/qwen3-omni-thinking"));
        assert!(!too_slow("qwen/qwen3-omni-flash"));
        assert!(!too_slow("moonshotai/kimi-k2-thinking"));
    }

    #[test]
    fn only_safe_addresses() {
        assert!(check_url("https://integrate.api.nvidia.com/v1").is_ok());
        assert!(check_url("http://127.0.0.1:11434/v1").is_ok());
        assert!(check_url("http://example.com/v1").is_err());
        assert!(check_url("https://user:pass@example.com").is_err());
    }
}
