//! One question, one JSON answer, from the model chosen in NEXUS AI (the local one, or one of
//! your AIs with the others as backups). Used by Poster Studio's typography studio.

use crate::ai::AiRuntimeConfig;
use crate::error::{NexusError, NexusResult};
use crate::humanizer::Target;
use serde_json::{Value, json};
use std::time::Duration;

fn invalid(m: &str) -> NexusError {
    NexusError::Validation(m.into())
}

/// The JSON object inside a reply, also when it comes in fences or after some thinking.
pub(crate) fn json_in(content: &str) -> Option<Value> {
    let mut t = content.to_string();
    while let (Some(a), Some(b)) = (t.find("<think>"), t.find("</think>")) {
        if b < a {
            break;
        }
        t.replace_range(a..b + "</think>".len(), "");
    }
    let (a, b) = (t.find('{')?, t.rfind('}')?);
    (b > a)
        .then(|| serde_json::from_str(&t[a..=b]).ok())
        .flatten()
}

async fn local_model(http: &reqwest::Client, cfg: &AiRuntimeConfig) -> NexusResult<String> {
    let setup = || {
        invalid(
            "Ollama is not running on this computer. Start it, or choose one of your AIs in NEXUS AI.",
        )
    };
    let endpoint = url::Url::parse(&cfg.endpoint_url).map_err(|_| setup())?;
    if !matches!(
        endpoint.host_str(),
        Some("127.0.0.1" | "localhost" | "[::1]")
    ) {
        return Err(setup());
    }
    let chosen = cfg.selected_model.trim();
    if !chosen.is_empty() && !chosen.eq_ignore_ascii_case("auto") && !chosen.starts_with("api:") {
        return Ok(chosen.to_string());
    }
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
        .ok_or_else(|| {
            invalid("No model is installed in Ollama yet. Download one in NEXUS AI › Settings.")
        })
}

/// Asks `target` once and returns the JSON object of its answer.
pub(crate) async fn ask(
    cfg: &AiRuntimeConfig,
    target: &Target,
    system: &str,
    user: &str,
    temperature: f32,
) -> NexusResult<Value> {
    ask_long(cfg, target, system, user, temperature, 1500, 120)
        .await?
        .ok_or_else(|| {
            invalid("The model did not answer with a style. Try again, or describe it differently.")
        })
}

/// The same with room for a longer answer. `None`: it answered, but not with an object.
pub(crate) async fn ask_long(
    cfg: &AiRuntimeConfig,
    target: &Target,
    system: &str,
    user: &str,
    temperature: f32,
    tokens: u32,
    secs: u64,
) -> NexusResult<Option<Value>> {
    let http = crate::http()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(secs))
        .build()?;
    let content = match target {
        Target::Local => {
            let model = local_model(&http, cfg).await?;
            let body = json!({"model":model,"stream":false,"think":false,"format":"json","keep_alive":cfg.keep_alive,
                "options":{"num_ctx":cfg.num_ctx.min(8192),"temperature":temperature},
                "messages":[{"role":"system","content":system},{"role":"user","content":user}]});
            let res = http
                .post(format!("{}/api/chat", cfg.endpoint_url.trim_end_matches('/')))
                .json(&body)
                .send()
                .await
                .map_err(|e| if e.is_timeout() { invalid(&format!("The local model took more than {} minutes and did not answer. Try again or choose a smaller model.", secs.div_ceil(60))) } else { invalid("Ollama did not answer.") })?;
            if res.status().as_u16() == 404 {
                return Err(invalid(&format!(
                    "The model “{model}” is not installed in Ollama."
                )));
            }
            if !res.status().is_success() {
                return Err(invalid(&format!(
                    "Ollama answered {}.",
                    res.status().as_u16()
                )));
            }
            let v: Value = res
                .json()
                .await
                .map_err(|_| invalid("The model returned an unreadable reply."))?;
            v["message"]["content"].as_str().unwrap_or("").to_string()
        }
        Target::Api {
            base,
            key,
            model,
            name,
        } => {
            let body = json!({"model":model,"stream":false,"temperature":temperature,"max_tokens":tokens,
                "messages":[{"role":"system","content":format!("{system}\nAnswer with the JSON object only.")},{"role":"user","content":user}]});
            let mut r = http
                .post(format!("{}/chat/completions", base.trim_end_matches('/')))
                .json(&body);
            if let Some(k) = key {
                r = r.bearer_auth(k);
            }
            let res = r
                .send()
                .await
                .map_err(|_| invalid(&format!("{name} did not answer.")))?;
            let code = res.status().as_u16();
            if !res.status().is_success() {
                let text = res.text().await.unwrap_or_default().to_ascii_lowercase();
                let short = model.rsplit('/').next().unwrap_or(model);
                if text.contains("degraded") || text.contains("cannot be invoked") || code == 503 {
                    return Err(invalid(&format!(
                        "{short} is out of service at {name} right now."
                    )));
                }
                return Err(invalid(&format!("{name} answered {code}.")));
            }
            let v: Value = res
                .json()
                .await
                .map_err(|_| invalid("The model returned an unreadable reply."))?;
            v["choices"][0]["message"]["content"]
                .as_str()
                .unwrap_or("")
                .to_string()
        }
    };
    Ok(json_in(&content))
}

/// The system prompt of the typography studio: the model picks among the fonts we have.
pub(crate) fn style_system(fonts: &[String]) -> String {
    format!(
        "You are a senior type designer. From a short description, design the look of one title for a poster.\n\
Answer with ONE JSON object and nothing else, with these keys:\n\
{{\"font\": one of [{}],\n\
 \"weight\": 100-900, \"italic\": bool, \"case\": \"upper\"|\"none\", \"letter_spacing\": -0.05..0.6 (em),\n\
 \"fill\": {{\"type\": \"solid\"|\"linear\", \"colors\": [\"#rrggbb\", ...up to 4], \"angle\": 0-360}},\n\
 \"stroke\": {{\"color\": \"#rrggbb\", \"width\": 0-0.12 (em)}},\n\
 \"shadow\": {{\"color\": \"#rrggbb\", \"blur\": 0-0.6 (em), \"x\": -0.2..0.2 (em), \"y\": -0.2..0.3 (em), \"opacity\": 0-1}},\n\
 \"effect\": \"none\"|\"neon\"|\"extrude\"|\"chrome\"|\"outline\"|\"retro\"|\"glitch\"|\"emboss\",\n\
 \"effect_color\": \"#rrggbb\", \"depth\": 0-0.4 (em, for extrude and retro),\n\
 \"background\": {{\"type\": \"none\"|\"solid\"|\"linear\", \"colors\": [\"#rrggbb\", ...]}},\n\
 \"why\": one short sentence}}\n\
Neon: bright fill, effect neon, effect_color the glow colour, dark background. 3D or extruded: effect extrude, depth around 0.12, effect_color darker than the fill. \
Chrome or metal: effect chrome, light greys in a linear fill. Luxury: a serif such as Playfair Display, Bodoni Moda or Cinzel, gold colours, wide letter spacing. \
Minimal: a clean sans, few colours. Match the mood precisely and make it look professional.",
        fonts
            .iter()
            .map(|f| format!("\"{f}\""))
            .collect::<Vec<_>>()
            .join(", ")
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn json_comes_out_of_fences_and_thinking() {
        let v = json_in(
            "<think>neon…</think>Sure!\n```json\n{\"font\":\"Monoton\",\"effect\":\"neon\"}\n```",
        )
        .unwrap();
        assert_eq!(v["effect"], "neon");
        assert!(json_in("no json here").is_none());
        assert!(style_system(&["Anton".into()]).contains("\"Anton\""));
    }
}
