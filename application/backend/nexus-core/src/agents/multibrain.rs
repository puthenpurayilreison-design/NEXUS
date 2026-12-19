//! NEXUS Multibrain: the team builds itself. From the models you chose (or, failing that,
//! the best each service offers) it picks the strongest planner, a coder that is good at
//! code, and reviewers from a different model family than the workers: a reviewer that
//! does not think like the worker catches more mistakes. With two or more good models,
//! every step is done twice independently and compared ("double check").

use super::run::{Member, Team};
use super::Agents;
use crate::error::{NexusError, NexusResult};
use serde::Serialize;
use serde_json::{json, Value};

#[derive(Debug, Clone, Serialize)]
pub struct AutoTeam {
    pub team: Team,
    /// Why each role got its model, in plain words.
    pub why: Vec<String>,
    /// The job of each member of `team.members`, in the same order (see `JOBS`).
    pub slots: Vec<String>,
    /// Agent AI › Agent: the builder and the design reviewer.
    pub agent: Vec<Member>,
    /// The jobs you gave to a model yourself: job → `api:<service>:<model>`.
    pub pins: Value,
}

/// Every job a model can be given, with its role and its name for the person.
pub(crate) const JOBS: &[(&str, &str, &str)] = &[
    ("planner", "planner", "Planner"),
    ("researcher", "researcher", "Researcher"),
    ("coder", "coder", "Coder"),
    ("writer", "writer", "Writer"),
    ("reviewer", "reviewer", "Reviewer"),
    ("reviewer2", "reviewer", "Second reviewer"),
    ("check_researcher", "researcher", "Double check: researcher"),
    ("check_coder", "coder", "Double check: coder"),
    ("coder2", "coder", "Second coder"),
    ("researcher2", "researcher", "Second researcher"),
    ("writer2", "writer", "Second writer"),
    ("builder", "coder", "Agent: builder"),
    ("design_reviewer", "reviewer", "Agent: design reviewer"),
];

/// Your choices win over the automatic ones. A job that the automatic team leaves out
/// (a second reviewer, the double check) is added when you give it a model.
pub(crate) fn apply_pins(auto: &mut AutoTeam, pins: &Value, providers: &[String]) {
    let Some(map) = pins.as_object() else { return };
    for (slot, role, name) in JOBS {
        let Some((p, m)) = map
            .get(*slot)
            .and_then(|v| v.as_str())
            .and_then(|v| v.strip_prefix("api:"))
            .and_then(|r| r.split_once(':'))
            .filter(|(p, m)| providers.iter().any(|x| x == p) && !m.trim().is_empty())
        else {
            continue;
        };
        let chosen = Member { role: (*role).into(), provider: p.into(), model: m.into() };
        if let Some(a) = ["builder", "design_reviewer"].iter().position(|x| x == slot) {
            if let Some(x) = auto.agent.get_mut(a) {
                *x = chosen;
            }
        } else if let Some(i) = auto.slots.iter().position(|x| x == slot) {
            auto.team.members[i] = chosen;
        } else {
            auto.team.members.push(chosen);
            auto.slots.push((*slot).into());
            if slot.starts_with("check_") {
                auto.team.double_check = true;
            }
        }
        auto.why.push(format!("{name}: {m}, chosen by you."));
    }
}

#[derive(Debug, Clone)]
pub(crate) struct Candidate {
    pub provider: String,
    pub model: String,
    pub strength: f64,
    pub coder: bool,
    pub family: String,
    /// Size in billions of parameters, when the name says it.
    pub size: Option<f64>,
    /// How long it takes to answer here, measured (ms), when known.
    pub avg_ms: Option<u64>,
}

/// What NEXUS saw of a model in its own runs: answers, failures, time.
#[derive(Debug, Clone, Default, Serialize, serde::Deserialize)]
pub struct ModelStat {
    pub ok: u64,
    pub fails: u64,
    pub total_ms: u64,
}

/// The time a worker that does many steps costs: slow giants lose some points for those jobs.
fn slowness(c: &Candidate) -> f64 {
    match c.avg_ms {
        // A worker answers many times in a run: a minute per answer costs a lot.
        Some(ms) if ms > 90_000 => 6.0,
        Some(ms) if ms > 45_000 => 4.0,
        Some(ms) if ms > 20_000 => 1.5,
        Some(_) => 0.0,
        None => match c.size {
            Some(b) if b >= 300.0 => 1.5,
            Some(b) if b >= 150.0 => 0.5,
            _ => 0.0,
        },
    }
}

/// Measured facts move a model up or down: failures cost a lot, a slow model a little,
/// a fast one gains a little. Few calls say nothing yet.
pub(crate) fn learn(c: &mut Candidate, st: &ModelStat) {
    let total = st.ok + st.fails;
    if total >= 3 {
        let fail_rate = st.fails as f64 / total as f64;
        c.strength -= fail_rate * 6.0;
    }
    if st.ok >= 2 {
        let avg = st.total_ms / st.ok;
        c.avg_ms = Some(avg);
        if avg > 90_000 {
            c.strength -= 1.0;
        } else if avg < 10_000 {
            c.strength += 0.5;
        }
    }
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
        ("kimi-k3", 2.5),
        ("kimi-k2", 1.5),
        ("glm-5", 2.0),
        ("glm-4.6", 1.0),
        ("deepseek-v4", 3.0),
        ("deepseek-v3", 2.0),
        ("deepseek-r", 2.0),
        ("qwen3.5", 2.0),
        ("qwen3-max", 2.5),
        ("gemini-3", 3.0),
        ("gemini-2.5-pro", 2.0),
        ("grok-4", 2.5),
        ("claude", 2.0),
        ("gpt-oss-120b", 1.0),
        ("mistral-large", 1.5),
        ("llama-4", 1.0),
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
        // Free tiers answer slowly and hit their limits often.
        (":free", -1.5),
        ("preview", -0.5),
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
        size,
        avg_ms: None,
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
    // Researcher and writer do most steps: the best model that is also quick, not
    // necessarily the slow giant that plans.
    let quick = |c: &Candidate| c.strength - slowness(c);
    let researcher = list
        .iter()
        .max_by(|a, b| quick(a).partial_cmp(&quick(b)).unwrap_or(std::cmp::Ordering::Equal))
        .cloned()
        .unwrap_or_else(|| best.clone());
    if researcher.model != best.model {
        why.push(format!(
            "Researcher and writer: {}, strong and quicker for the many steps{}.",
            researcher.model,
            researcher.avg_ms.map(|ms| format!(" (about {} s an answer here)", ms / 1000)).unwrap_or_default()
        ));
    }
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
    let mut slots: Vec<String> = ["planner", "researcher", "coder", "writer", "reviewer"].map(String::from).to_vec();
    // A second reviewer of yet another family, when there is one.
    if let Some(second) = list.iter().find(|c| {
        c.family != reviewer.family && !workers.contains(&c.family) && c.model != reviewer.model
    }) {
        members.push(member("reviewer", second));
        slots.push("reviewer2".into());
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
        slots.push("check_researcher".into());
        let other_coder = list
            .iter()
            .find(|c| c.model != coder.model && (c.coder || c.strength >= coder.strength - 2.0))
            .cloned()
            .unwrap_or_else(|| o.clone());
        members.push(member("coder", &other_coder));
        slots.push("check_coder".into());
        why.push(format!("Double check: {} and {} also do each step on their own; the reviewers keep the better result.", o.model, other_coder.model));
    } else {
        why.push("Double check is off: it needs a second good model.".into());
    }
    members.truncate(8);
    slots.truncate(8);
    let agent = vec![member("coder", &coder), member("reviewer", &reviewer)];
    Ok(AutoTeam {
        team: Team {
            members,
            double_check,
            // Four steps at once: the plan asks for independent steps.
            parallel: 4,
        },
        why,
        slots,
        agent,
        pins: Value::Object(Default::default()),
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
        // What NEXUS measured in your runs moves each model up or down.
        let stats = self.model_stats();
        for c in list.iter_mut() {
            if let Some(st) = stats.get(&format!("{}:{}", c.provider, c.model)) {
                learn(c, st);
            }
        }
        let mut auto = build(list)?;
        let pins = self.get_kv("team_pins")?.unwrap_or_else(|| json!({}));
        let ids: Vec<String> = providers.iter().map(|p| p.id.clone()).collect();
        apply_pins(&mut auto, &pins, &ids);
        auto.pins = pins;
        Ok(auto)
    }

    /// Gives a job to a model (`api:<service>:<model>`), or back to the automatic choice (null).
    pub fn pin_job(&self, slot: &str, model: Option<&str>) -> NexusResult<Value> {
        if !JOBS.iter().any(|(s, _, _)| *s == slot) {
            return Err(NexusError::Validation("That job does not exist.".into()));
        }
        let mut pins = self.get_kv("team_pins")?.unwrap_or_else(|| json!({}));
        if !pins.is_object() {
            pins = json!({});
        }
        match model.map(str::trim).filter(|m| !m.is_empty() && *m != "auto") {
            Some(m) => {
                let ok = m
                    .strip_prefix("api:")
                    .and_then(|r| r.split_once(':'))
                    .is_some_and(|(p, model)| self.provider(p).is_ok() && !model.trim().is_empty() && model.len() <= 200);
                if !ok {
                    return Err(NexusError::Validation("Choose a model of one of your AI services.".into()));
                }
                pins[slot] = json!(m);
            }
            None => {
                if let Some(o) = pins.as_object_mut() {
                    o.remove(slot);
                }
            }
        }
        self.set_kv("team_pins", &pins)?;
        Ok(pins)
    }
}

#[cfg(test)]
mod pin_tests {
    use super::*;

    fn one_family() -> AutoTeam {
        // Only one model: no second reviewer, no double check.
        build(vec![candidate("nv", "nvidia/nemotron-3-ultra-550b")]).unwrap()
    }

    #[test]
    fn your_choice_wins_and_missing_jobs_are_added() {
        let mut auto = one_family();
        assert_eq!(auto.slots, ["planner", "researcher", "coder", "writer", "reviewer"]);
        assert_eq!(auto.agent.len(), 2);
        assert!(!auto.team.double_check);
        let pins = json!({
            "coder": "api:groq:qwen3-coder-480b",
            "reviewer2": "api:groq:kimi-k3",
            "check_coder": "api:nv:glm-5",
            "builder": "api:groq:qwen3-coder-480b",
            "design_reviewer": "api:gone:x",
        });
        apply_pins(&mut auto, &pins, &["nv".into(), "groq".into()]);
        let at = |slot: &str| &auto.team.members[auto.slots.iter().position(|s| s == slot).unwrap()];
        assert_eq!(at("coder").model, "qwen3-coder-480b");
        assert_eq!(at("coder").provider, "groq");
        assert_eq!(at("reviewer2").role, "reviewer");
        assert_eq!(at("check_coder").role, "coder");
        assert!(auto.team.double_check, "a double check job turns it on");
        assert_eq!(auto.agent[0].model, "qwen3-coder-480b");
        assert_eq!(auto.agent[1].model, "nvidia/nemotron-3-ultra-550b", "a removed service is ignored");
        assert_eq!(auto.team.members.len(), auto.slots.len());
        assert!(auto.why.iter().any(|w| w.contains("chosen by you")));
    }
}

#[cfg(test)]
mod learn_tests {
    use super::*;

    #[test]
    fn measured_facts_choose_the_best_for_each_job() {
        let giant = candidate("nv", "nvidia/nemotron-3-ultra-550b-a55b");
        let kimi = candidate("nv2", "moonshotai/kimi-k3.1-pro");
        let free = candidate("or", "prime/intellect-4:free");
        assert!(free.strength < candidate("or", "prime/intellect-4").strength, "a free tier counts a little less");
        // The giant plans; the quick strong one researches.
        let mut g = giant.clone();
        learn(&mut g, &ModelStat { ok: 4, fails: 0, total_ms: 4 * 70_000 });
        let mut k = kimi.clone();
        learn(&mut k, &ModelStat { ok: 6, fails: 0, total_ms: 6 * 8_000 });
        let auto = build(vec![g.clone(), k.clone()]).unwrap();
        let at = |slot: &str| auto.team.members[auto.slots.iter().position(|s| s == slot).unwrap()].model.clone();
        assert_eq!(at("planner"), g.model);
        assert_eq!(at("researcher"), k.model, "{:?}", auto.why);
        assert!(auto.why.iter().any(|w| w.contains("quicker")));
        // A model that fails most of the time loses its place.
        let mut broken = kimi.clone();
        learn(&mut broken, &ModelStat { ok: 1, fails: 5, total_ms: 9_000 });
        assert!(broken.strength < kimi.strength - 4.0);
        let auto = build(vec![giant.clone(), broken.clone()]).unwrap();
        assert_ne!(auto.team.members[auto.slots.iter().position(|s| s == "researcher").unwrap()].model, broken.model);
        // Two calls say nothing yet.
        let mut few = kimi.clone();
        learn(&mut few, &ModelStat { ok: 0, fails: 2, total_ms: 0 });
        assert_eq!(few.strength, kimi.strength);
    }
}
