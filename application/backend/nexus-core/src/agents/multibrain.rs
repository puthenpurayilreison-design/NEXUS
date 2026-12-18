//! NEXUS Multibrain: the team builds itself. From the models you chose (or, failing that,
//! the best each service offers) it picks the strongest planner, a coder that is good at
//! code, and reviewers from a different model family than the workers: a reviewer that
//! does not think like the worker catches more mistakes. With two or more good models,
//! every step is done twice independently and compared ("double check").

use super::run::{Member, Team};
use super::Agents;
use crate::error::{NexusError, NexusResult};
use serde::Serialize;
use serde_json::Value;

#[derive(Debug, Clone, Serialize)]
pub struct AutoTeam {
    pub team: Team,
    /// Why each role got its model, in plain words.
    pub why: Vec<String>,
}

#[derive(Debug, Clone)]
pub(crate) struct Candidate {
    pub provider: String,
    pub model: String,
    pub strength: f64,
    pub coder: bool,
    pub family: String,
}

/// Not for chatting: embeddings, rerankers, safety filters, speech, pictures.
fn usable(model: &str) -> bool {
    let m = model.to_ascii_lowercase();
    ![
        "embed",
        "rerank",
        "guard",
        "safety",
        "moderation",
        "tts",
        "whisper",
        "speech",
        "audio",
        "image",
        "dall-e",
        "flux",
        "stable-diffusion",
        "clip",
        "ocr",
        "parse",
        "retriever",
        "reward",
    ]
    .iter()
    .any(|w| m.contains(w))
}

pub(crate) fn candidate(provider: &str, model: &str) -> Candidate {
    let m = model.to_ascii_lowercase();
    let name = m.rsplit('/').next().unwrap_or(&m).to_string();
    // Size in billions of parameters when the name says it (70b, 235b-a22b, 8x7b).
    let size = regex::Regex::new(r"(?:(\d+)x)?(\d+(?:\.\d+)?)b\b")
        .ok()
        .and_then(|r| r.captures(&name))
        .and_then(|c| {
            let n: f64 = c.get(2)?.as_str().parse().ok()?;
            let k: f64 = c
                .get(1)
                .and_then(|x| x.as_str().parse().ok())
                .unwrap_or(1.0);
            Some(n * k)
        });
    let mut strength = size.map(|b| (b.max(1.0)).log2() * 1.2).unwrap_or(5.0);
    for (w, v) in [
        ("ultra", 3.0),
        ("opus", 3.0),
        ("max", 2.0),
        ("pro", 2.0),
        ("large", 2.0),
        ("reason", 1.5),
        ("thinking", 1.5),
        ("-r1", 1.5),
        ("gpt-5", 3.0),
        ("sonnet", 2.0),
        ("405b", 1.0),
    ] {
        if name.contains(w) {
            strength += v;
        }
    }
    for (w, v) in [
        ("nano", -3.0),
        ("tiny", -3.0),
        ("mini", -2.0),
        ("small", -2.0),
        ("lite", -2.0),
        ("flash", -1.0),
        ("haiku", -1.5),
        ("1b", -2.0),
        ("3b", -1.0),
    ] {
        if name.contains(w) {
            strength += v;
        }
    }
    let coder = [
        "coder",
        "code",
        "devstral",
        "codestral",
        "starcoder",
        "qwen3-coder",
        "swe",
    ]
    .iter()
    .any(|w| name.contains(w));
    let family = name
        .split(|c: char| c == '-' || c == '_' || c == ':' || c == '.' || c.is_ascii_digit())
        .find(|s| s.len() >= 2)
        .unwrap_or(&name)
        .to_string();
    Candidate {
        provider: provider.into(),
        model: model.into(),
        strength,
        coder,
        family,
    }
}

/// The whole choice, without network: used by `Agents::auto_team` and by the tests.
pub(crate) fn build(mut list: Vec<Candidate>) -> NexusResult<AutoTeam> {
    list.retain(|c| usable(&c.model));
    list.sort_by(|a, b| {
        b.strength
            .partial_cmp(&a.strength)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    list.dedup_by(|a, b| a.provider == b.provider && a.model == b.model);
    let Some(best) = list.first().cloned() else {
        return Err(NexusError::Validation(
            "Add an AI service and choose at least one model first.".into(),
        ));
    };
    let member = |role: &str, c: &Candidate| Member {
        role: role.into(),
        provider: c.provider.clone(),
        model: c.model.clone(),
    };
    let mut why = vec![format!(
        "Planner: {}, the strongest of your models.",
        best.model
    )];
    let coder = list
        .iter()
        .filter(|c| c.coder)
        .max_by(|a, b| {
            a.strength
                .partial_cmp(&b.strength)
                .unwrap_or(std::cmp::Ordering::Equal)
        })
        .cloned()
        .unwrap_or_else(|| best.clone());
    why.push(format!(
        "Coder: {}{}.",
        coder.model,
        if coder.coder { ", made for code" } else { "" }
    ));
    let researcher = best.clone();
    // Reviewer: the strongest model of another family than the workers.
    let workers = [coder.family.clone(), researcher.family.clone()];
    let reviewer = list.iter().find(|c| !workers.contains(&c.family)).cloned();
    let reviewer = match reviewer {
        Some(r) => {
            why.push(format!("Reviewer: {}, a different family from the workers, so it does not share their blind spots.", r.model));
            r
        }
        None => {
            why.push(format!(
                "Reviewer: {} (add a model of another family for stronger checks).",
                best.model
            ));
            best.clone()
        }
    };
    let mut members = vec![
        member("planner", &best),
        member("researcher", &researcher),
        member("coder", &coder),
        member("writer", &researcher),
        member("reviewer", &reviewer),
    ];
    // A second reviewer of yet another family, when there is one.
    if let Some(second) = list.iter().find(|c| {
        c.family != reviewer.family && !workers.contains(&c.family) && c.model != reviewer.model
    }) {
        members.push(member("reviewer", second));
        why.push(format!(
            "Second reviewer: {}. Both must agree before a result counts.",
            second.model
        ));
    }
    // Double check: a second worker with another model does every step on its own.
    let other = list
        .iter()
        .find(|c| c.model != researcher.model && c.strength >= (best.strength - 7.0).max(3.0))
        .cloned();
    let double_check = other.is_some();
    if let Some(o) = &other {
        members.push(member("researcher", o));
        let other_coder = list
            .iter()
            .find(|c| c.model != coder.model && (c.coder || c.strength >= coder.strength - 2.0))
            .cloned()
            .unwrap_or_else(|| o.clone());
        members.push(member("coder", &other_coder));
        why.push(format!("Double check: {} and {} also do each step on their own; the reviewers keep the better result.", o.model, other_coder.model));
    } else {
        why.push("Double check is off: it needs a second good model.".into());
    }
    members.truncate(8);
    Ok(AutoTeam {
        team: Team {
            members,
            double_check,
            parallel: 3,
        },
        why,
    })
}

impl Agents {
    /// Builds the Multibrain team from the models you chose for the chat and the team you
    /// saved; with none, from the best model each service lists.
    pub async fn auto_team(&self) -> NexusResult<AutoTeam> {
        let providers = self.providers()?;
        if providers.is_empty() {
            return Err(NexusError::Validation("Add an AI service first.".into()));
        }
        let mut list: Vec<Candidate> = Vec::new();
        for m in self.chat_models()? {
            if let (Some(p), Some(model)) = (m["provider"].as_str(), m["model"].as_str()) {
                list.push(candidate(p, model));
            }
        }
        if let Some(team) = self.get_kv("team")? {
            for m in team["members"].as_array().cloned().unwrap_or_default() {
                if let (Some(p), Some(model)) = (m["provider"].as_str(), m["model"].as_str()) {
                    if providers.iter().any(|x| x.id == p) && !model.trim().is_empty() {
                        list.push(candidate(p, model));
                    }
                }
            }
        }
        if list.is_empty() {
            for p in &providers {
                if let Ok(models) = self.models(&p.id).await {
                    let mut c: Vec<Candidate> = models
                        .iter()
                        .filter_map(|m: &Value| m["id"].as_str())
                        .filter(|m| usable(m))
                        .map(|m| candidate(&p.id, m))
                        .collect();
                    c.sort_by(|a, b| {
                        b.strength
                            .partial_cmp(&a.strength)
                            .unwrap_or(std::cmp::Ordering::Equal)
                    });
                    // The best few of each service, from different families.
                    let mut seen = Vec::new();
                    for x in c {
                        if !seen.contains(&x.family) {
                            seen.push(x.family.clone());
                            list.push(x);
                        }
                        if seen.len() >= 3 {
                            break;
                        }
                    }
                }
            }
        }
        build(list)
    }
}
