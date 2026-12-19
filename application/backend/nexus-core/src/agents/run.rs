//! The team at work. How a result is made reliable:
//! 1. The planner writes steps with concrete "done when" criteria; the plan is checked
//!    (ids, order, roles, files that really exist) and sent back until it is right.
//! 2. A worker does one step and answers in a fixed JSON shape; NEXUS checks the shape,
//!    file paths, placeholders and JSON files itself before anyone reads it.
//! 3. Every reviewer in the team checks the result criterion by criterion. All must pass.
//!    A "fix" goes back to the worker with the exact problems, at most twice more.
//!    With double check, two workers do the step independently and the reviewer compares.
//! 4. A step that still fails stops the steps that depend on it; the run ends as
//!    "needs you" with the reasons, never as done.
//! 5. The final answer is written from passed steps only and reviewed against the goal.
//! 6. Files for a repository become a draft pull request only after "Approve".

use super::github::{self, GitHub};
use super::{json_in, Agents, Reply};
use crate::error::{NexusError, NexusResult};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;
use tokio::sync::Notify;

pub(crate) fn stopped() -> NexusError {
    NexusError::Validation("Stopped.".into())
}

/// Stop button: checked between calls, and it also interrupts a call in flight.
#[derive(Default)]
pub(crate) struct Stop {
    flag: AtomicBool,
    notify: Notify,
}

impl Stop {
    pub fn cancel(&self) {
        self.flag.store(true, Ordering::SeqCst);
        self.notify.notify_waiters();
    }
    pub fn is_set(&self) -> bool {
        self.flag.load(Ordering::SeqCst)
    }
    pub fn check(&self) -> NexusResult<()> {
        if self.is_set() {
            Err(stopped())
        } else {
            Ok(())
        }
    }
    pub async fn wait(&self) {
        while !self.is_set() {
            let n = self.notify.notified();
            if self.is_set() {
                break;
            }
            n.await;
        }
    }
}

pub(crate) const WORKER_ROLES: &[&str] = &["researcher", "coder", "writer"];

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Member {
    pub role: String,
    pub provider: String,
    pub model: String,
}

fn two() -> u8 {
    2
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Team {
    pub members: Vec<Member>,
    #[serde(default)]
    pub double_check: bool,
    #[serde(default = "two")]
    pub parallel: u8,
}

impl Team {
    pub fn check(&self, providers: &[super::Provider]) -> NexusResult<()> {
        let count = |r: &str| self.members.iter().filter(|m| m.role == r).count();
        let bad = |m: &str| Err(NexusError::Validation(m.into()));
        if self.members.is_empty() || self.members.len() > 8 {
            return bad("A team has 3 to 8 agents.");
        }
        if count("planner") != 1 {
            return bad("The team needs exactly one planner.");
        }
        if count("reviewer") == 0 {
            return bad(
                "The team needs at least one reviewer: nothing is accepted without a check.",
            );
        }
        if WORKER_ROLES.iter().all(|r| count(r) == 0) {
            return bad("The team needs at least one researcher, coder or writer.");
        }
        if !(1..=4).contains(&self.parallel) {
            return bad("Between 1 and 4 steps can run at the same time.");
        }
        for m in &self.members {
            if !matches!(
                m.role.as_str(),
                "planner" | "reviewer" | "researcher" | "coder" | "writer"
            ) {
                return bad("Unknown role in the team.");
            }
            if m.model.trim().is_empty() || m.model.len() > 200 {
                return Err(NexusError::Validation(format!(
                    "Choose a model for the {}.",
                    m.role
                )));
            }
            if !providers.iter().any(|p| p.id == m.provider) {
                return Err(NexusError::Validation(format!(
                    "The service of the {} is not there any more.",
                    m.role
                )));
            }
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FileOut {
    pub path: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentView {
    pub key: String,
    pub role: String,
    pub provider: String,
    pub model: String,
    pub status: String,
    pub task: String,
    pub calls: u32,
    pub tokens_in: u64,
    pub tokens_out: u64,
    pub ms: u64,
    pub last: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct StepView {
    pub id: String,
    pub title: String,
    pub role: String,
    pub depends_on: Vec<String>,
    pub instructions: String,
    pub done_when: Vec<String>,
    pub files_wanted: Vec<String>,
    pub status: String,
    pub attempts: u32,
    pub agent: String,
    pub result: String,
    pub files: Vec<FileOut>,
    pub problems: Vec<String>,
    pub criteria: Vec<Value>,
    pub ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FileDiff {
    pub path: String,
    pub added: bool,
    pub additions: usize,
    pub deletions: usize,
    pub diff: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ActionView {
    pub id: String,
    pub kind: String,
    pub title: String,
    pub body: String,
    pub base: String,
    pub branch: String,
    pub files: Vec<FileDiff>,
    #[serde(default)]
    pub contents: Vec<FileOut>,
    pub status: String,
    pub url: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LogLine {
    pub at_ms: u64,
    pub who: String,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct View {
    pub id: String,
    pub goal: String,
    pub repo: Option<String>,
    pub branch: Option<String>,
    pub status: String,
    pub phase: String,
    pub started_at: String,
    pub finished_at: Option<String>,
    pub elapsed_ms: u64,
    pub double_check: bool,
    pub agents: Vec<AgentView>,
    pub steps: Vec<StepView>,
    pub answer: Option<String>,
    pub answer_review: Vec<String>,
    pub actions: Vec<ActionView>,
    pub log: Vec<LogLine>,
    pub error: Option<String>,
    pub tokens_in: u64,
    pub tokens_out: u64,
    /// Set when NEXUS Multibrain chose the team: why each model got its role.
    #[serde(default)]
    pub multibrain: Vec<String>,
}

pub(crate) struct Run {
    pub id: String,
    pub stop: Stop,
    team: Team,
    started: Instant,
    state: Mutex<View>,
    files: Mutex<HashMap<String, String>>,
    next_worker: Mutex<HashMap<String, usize>>,
}

impl Run {
    pub fn new(goal: String, repo: Option<String>, team: Team) -> Self {
        let id = uuid::Uuid::new_v4().to_string();
        let agents = team
            .members
            .iter()
            .enumerate()
            .map(|(i, m)| AgentView {
                key: format!("a{i}"),
                role: m.role.clone(),
                provider: m.provider.clone(),
                model: m.model.clone(),
                status: "idle".into(),
                task: String::new(),
                calls: 0,
                tokens_in: 0,
                tokens_out: 0,
                ms: 0,
                last: String::new(),
            })
            .collect();
        let view = View {
            id: id.clone(),
            goal,
            repo,
            branch: None,
            status: "planning".into(),
            phase: "Reading the goal".into(),
            started_at: Utc::now().to_rfc3339(),
            finished_at: None,
            elapsed_ms: 0,
            double_check: team.double_check,
            agents,
            steps: Vec::new(),
            answer: None,
            answer_review: Vec::new(),
            actions: Vec::new(),
            log: Vec::new(),
            error: None,
            tokens_in: 0,
            tokens_out: 0,
            multibrain: Vec::new(),
        };
        Self {
            id,
            stop: Stop::default(),
            team,
            started: Instant::now(),
            state: Mutex::new(view),
            files: Mutex::new(HashMap::new()),
            next_worker: Mutex::new(HashMap::new()),
        }
    }

    pub fn view(&self) -> Value {
        let mut v = self.state.lock().map(|s| s.clone()).ok();
        if let Some(v) = v.as_mut() {
            if v.finished_at.is_none() {
                v.elapsed_ms = self.started.elapsed().as_millis() as u64;
            }
        }
        serde_json::to_value(v).unwrap_or(Value::Null)
    }

    pub fn set_multibrain(&self, why: &[String]) {
        self.with(|v| v.multibrain = why.to_vec());
        self.log("Multibrain", "Built the team by itself.");
    }

    pub fn is_running(&self) -> bool {
        self.state
            .lock()
            .map(|s| s.finished_at.is_none())
            .unwrap_or(false)
    }

    fn with<T>(&self, f: impl FnOnce(&mut View) -> T) -> T {
        let mut g = self.state.lock().unwrap_or_else(|e| e.into_inner());
        f(&mut g)
    }

    fn log(&self, who: &str, text: impl Into<String>) {
        let at = self.started.elapsed().as_millis() as u64;
        let text = text.into();
        self.with(|v| {
            v.log.push(LogLine {
                at_ms: at,
                who: who.into(),
                text,
            });
            let n = v.log.len();
            if n > 300 {
                v.log.drain(0..n - 300);
            }
        });
    }

    fn phase(&self, status: &str, phase: &str) {
        self.with(|v| {
            v.status = status.into();
            v.phase = phase.into();
        });
    }

    fn step(&self, id: &str, f: impl FnOnce(&mut StepView)) {
        self.with(|v| {
            if let Some(s) = v.steps.iter_mut().find(|s| s.id == id) {
                f(s);
            }
        });
    }

    fn members_of(&self, role: &str) -> Vec<usize> {
        self.team
            .members
            .iter()
            .enumerate()
            .filter(|(_, m)| m.role == role)
            .map(|(i, _)| i)
            .collect()
    }

    /// Workers of a role take steps in turn.
    fn pick(&self, role: &str, skip: Option<usize>) -> Option<usize> {
        let list: Vec<usize> = self
            .members_of(role)
            .into_iter()
            .filter(|i| Some(*i) != skip)
            .collect();
        if list.is_empty() {
            return None;
        }
        let mut g = self.next_worker.lock().unwrap_or_else(|e| e.into_inner());
        let n = g.entry(role.to_string()).or_insert(0);
        let i = list[*n % list.len()];
        *n += 1;
        Some(i)
    }

    fn finish(&self, status: &str, phase: &str, error: Option<String>) {
        let ms = self.started.elapsed().as_millis() as u64;
        self.with(|v| {
            v.status = status.into();
            v.phase = phase.into();
            v.error = error;
            v.finished_at = Some(Utc::now().to_rfc3339());
            v.elapsed_ms = ms;
            for a in &mut v.agents {
                if a.status == "working" {
                    a.status = "idle".into();
                }
            }
        });
    }
}

const JSON_ONLY: &str =
    "Reply with one JSON object only: no code fences, no text before or after it.";

/// One call of one agent, with its JSON checked by `valid`; wrong shapes go back with the
/// problems (up to `tries` times).
async fn ask(
    agents: &Agents,
    run: &Run,
    member: usize,
    task: &str,
    system: &str,
    user: String,
    max_tokens: u32,
    tries: u32,
    valid: &(dyn Fn(&Value) -> Vec<String> + Sync),
) -> NexusResult<Value> {
    let m = run.team.members[member].clone();
    let key = format!("a{member}");
    run.with(|v| {
        if let Some(a) = v.agents.iter_mut().find(|a| a.key == key) {
            a.status = "working".into();
            a.task = task.into();
        }
    });
    let mut messages = vec![
        json!({"role": "system", "content": format!("{system}\n\n{JSON_ONLY}")}),
        json!({"role": "user", "content": user}),
    ];
    let mut last_problems = Vec::new();
    let result = async {
        for attempt in 0..tries.max(1) {
            run.stop.check()?;
            let reply: Reply = agents.chat(&m.provider, &m.model, &messages, max_tokens, &run.stop).await?;
            run.with(|v| {
                v.tokens_in += reply.tokens_in;
                v.tokens_out += reply.tokens_out;
                if let Some(a) = v.agents.iter_mut().find(|a| a.key == key) {
                    a.calls += 1;
                    a.tokens_in += reply.tokens_in;
                    a.tokens_out += reply.tokens_out;
                    a.ms += reply.ms;
                    a.last = gist(&reply.text);
                }
            });
            let problems = match json_in(&reply.text) {
                Some(v) => {
                    let p = valid(&v);
                    if p.is_empty() {
                        return Ok(v);
                    }
                    p
                }
                None => vec!["The reply was not a JSON object.".to_string()],
            };
            run.log(&m.role, format!("{task}: the answer had to be redone ({})", problems.join("; ")));
            last_problems = problems.clone();
            if attempt + 1 < tries {
                messages.push(json!({"role": "assistant", "content": reply.text.chars().take(20_000).collect::<String>()}));
                messages.push(json!({"role": "user", "content": format!("Your JSON has these problems:\n- {}\nSend the whole JSON again with all of them fixed. {JSON_ONLY}", problems.join("\n- "))}));
            }
        }
        Err(NexusError::Validation(format!("The {} could not give a valid answer: {}", m.role, last_problems.join("; "))))
    }
    .await;
    run.with(|v| {
        if let Some(a) = v.agents.iter_mut().find(|a| a.key == key) {
            a.status = if result.is_ok() {
                "idle".into()
            } else {
                "error".into()
            };
            a.task = String::new();
        }
    });
    result
}

/// What an agent just said, in words a person reads on its card (not raw JSON).
pub(crate) fn gist(text: &str) -> String {
    let clean = |s: &str| -> String {
        let one: String = s.split_whitespace().collect::<Vec<_>>().join(" ");
        let one = one.trim_start_matches('#').trim();
        one.chars().take(200).collect()
    };
    let Some(v) = json_in(text) else {
        return "Sent an answer that was not in the agreed shape.".into();
    };
    if let Some(steps) = v["steps"].as_array() {
        let titles: Vec<&str> = steps
            .iter()
            .filter_map(|s| s["title"].as_str())
            .take(4)
            .collect();
        return clean(&format!(
            "Planned {} step{}: {}",
            steps.len(),
            if steps.len() == 1 { "" } else { "s" },
            titles.join(", ")
        ));
    }
    match v["verdict"].as_str() {
        Some("pass") => return "Checked: every criterion is met.".into(),
        Some(_) => return clean(&format!("Sent back: {}", strs(&v["problems"]).join("; "))),
        None => {}
    }
    for k in ["answer", "result"] {
        if let Some(t) = v[k].as_str().filter(|t| !t.trim().is_empty()) {
            return clean(t);
        }
    }
    "Answered.".into()
}

fn strs(v: &Value) -> Vec<String> {
    v.as_array()
        .map(|a| {
            a.iter()
                .filter_map(|x| x.as_str().map(|s| s.trim().to_string()))
                .filter(|s| !s.is_empty())
                .collect()
        })
        .unwrap_or_default()
}

// ───────────────────────────── checks NEXUS makes itself ─────────────────────────────

/// Problems a reviewer should never have to find: placeholders, broken paths, bad JSON.
pub(crate) fn self_check(role: &str, result: &str, files: &[FileOut]) -> Vec<String> {
    let mut p = Vec::new();
    if result.trim().is_empty() && files.is_empty() {
        p.push("The result is empty.".into());
    }
    if role == "coder" && files.is_empty() && !result.contains("```") {
        p.push("A coder step must give the complete files (or the code in fenced blocks).".into());
    }
    let mut seen = HashSet::new();
    let placeholder = regex::Regex::new(r"(?im)(\.\.\.\s*(rest|existing|remaining|other)\b|\brest of (the )?(code|file|implementation)\b|\bexisting code\b.{0,20}\b(here|unchanged)\b|\btodo:?\s*implement\b|<insert[^>]*>|^\s*(//|#)\s*\.\.\.\s*$|^\s*\.\.\.\s*$)").expect("placeholder pattern");
    for f in files {
        if let Err(e) = github::check_path(&f.path) {
            p.push(e.to_string());
        }
        if !seen.insert(f.path.clone()) {
            p.push(format!("“{}” appears twice.", f.path));
        }
        if f.content.trim().is_empty() {
            p.push(format!("“{}” is empty.", f.path));
        }
        if f.content.len() > github::MAX_FILE {
            p.push(format!("“{}” is too large.", f.path));
        }
        if placeholder.is_match(&f.content) {
            p.push(format!("“{}” has a placeholder instead of real code (like “...” or “rest of the code”): write the whole file.", f.path));
        }
        if f.path.ends_with(".json") && serde_json::from_str::<Value>(&f.content).is_err() {
            p.push(format!("“{}” is not valid JSON.", f.path));
        }
        if [
            ".rs", ".ts", ".tsx", ".js", ".jsx", ".java", ".c", ".cpp", ".cs", ".go", ".kt",
            ".swift", ".css",
        ]
        .iter()
        .any(|e| f.path.ends_with(e))
        {
            if let Some(m) = unbalanced(&f.content) {
                p.push(format!("“{}”: {m}", f.path));
            }
        }
    }
    if files.len() > 20 {
        p.push("More than 20 files in one step: split the step.".into());
    }
    p
}

/// Brackets that do not close, ignoring strings and comments (C-like languages).
pub(crate) fn unbalanced(src: &str) -> Option<String> {
    let b: Vec<char> = src.chars().collect();
    let mut stack = Vec::new();
    let mut i = 0;
    while i < b.len() {
        let c = b[i];
        let next = b.get(i + 1).copied();
        match c {
            '/' if next == Some('/') => {
                while i < b.len() && b[i] != '\n' {
                    i += 1;
                }
            }
            '/' if next == Some('*') => {
                i += 2;
                while i + 1 < b.len() && !(b[i] == '*' && b[i + 1] == '/') {
                    i += 1;
                }
                i += 1;
            }
            '"' | '\'' | '`' => {
                let q = c;
                i += 1;
                while i < b.len() && b[i] != q {
                    if b[i] == '\\' {
                        i += 1;
                    }
                    if q != '`' && b[i.min(b.len() - 1)] == '\n' {
                        break;
                    }
                    i += 1;
                }
            }
            '(' | '[' | '{' => stack.push(c),
            ')' | ']' | '}' => {
                let want = match c {
                    ')' => '(',
                    ']' => '[',
                    _ => '{',
                };
                if stack.pop() != Some(want) {
                    return Some(format!("a “{c}” closes something that is not open."));
                }
            }
            _ => {}
        }
        i += 1;
    }
    stack.last().map(|c| format!("a “{c}” is never closed."))
}

// ───────────────────────────── prompts ─────────────────────────────

fn worker_system(role: &str) -> &'static str {
    match role {
        "coder" => "You are a senior software engineer in a team of AI agents. You write complete, working files: every import, every function, no placeholders, no “...”, no “rest unchanged”. Keep the style of the existing code. Change only what the step needs. If a file you need is not given, ask for it in need_files.",
        "writer" => "You are a senior writer in a team of AI agents. You write clear, correct, well-structured text for people, in the language of the goal. You never invent facts: you use the goal, the earlier results and the files given.",
        _ => "You are a senior researcher in a team of AI agents. You find, check and explain facts precisely, and you say what is certain, what is likely and what is unknown. You never invent sources, numbers or code behaviour: you use the goal, the earlier results and the files given, and you ask for repository files in need_files when you need them.",
    }
}

const REVIEWER: &str = "You are a strict senior reviewer in a team of AI agents. Check the OUTPUT against EVERY criterion in DONE WHEN, the step instructions and the goal. A criterion is met only if the output itself shows it. Fail the step for any unmet criterion, any invented or unsupported fact, any number without basis, code that is incomplete, has placeholders, misses imports, would not compile or run, or breaks what was there, and text that is wrong or unclear. Each problem says exactly what is wrong and how to fix it. Answer with {\"verdict\":\"pass\" or \"fix\",\"criteria\":[{\"criterion\":\"...\",\"met\":true or false,\"why\":\"...\"}],\"problems\":[\"...\"]}.";

fn review_valid(n: usize) -> impl Fn(&Value) -> Vec<String> {
    move |v: &Value| {
        let mut p = Vec::new();
        let verdict = v["verdict"].as_str().unwrap_or_default();
        if verdict != "pass" && verdict != "fix" {
            p.push("verdict must be \"pass\" or \"fix\".".into());
        }
        let crit = v["criteria"].as_array().cloned().unwrap_or_default();
        if crit.len() != n {
            p.push(format!(
                "criteria must have exactly {n} entries, one per DONE WHEN item, in order."
            ));
        }
        if crit.iter().any(|c| !c["met"].is_boolean()) {
            p.push("every criterion needs \"met\": true or false.".into());
        }
        let all_met = crit.iter().all(|c| c["met"] == true);
        let problems = strs(&v["problems"]);
        if verdict == "pass" && (!all_met || !problems.is_empty()) {
            p.push(
                "\"pass\" is only for all criteria met and no problems; otherwise use \"fix\"."
                    .into(),
            );
        }
        if verdict == "fix" && problems.is_empty() {
            p.push("\"fix\" needs at least one concrete problem.".into());
        }
        p
    }
}

// ───────────────────────────── the run ─────────────────────────────

pub(crate) async fn execute(agents: Agents, run: Arc<Run>) {
    let outcome = work(&agents, &run).await;
    let _ = agents.save_run(&run.view());
    match outcome {
        Ok(()) => {}
        Err(e) if run.stop.is_set() => {
            let _ = e;
            run.log("NEXUS", "Stopped by you.");
            run.finish("stopped", "Stopped", None);
        }
        Err(e) => {
            run.log("NEXUS", e.to_string());
            run.finish("failed", "Could not finish", Some(e.to_string()));
        }
    }
    let _ = agents.save_run(&run.view());
}

struct Repo {
    full: String,
    branch: String,
    paths: Vec<String>,
    overview: String,
}

async fn read_repo(agents: &Agents, run: &Run, full: &str) -> NexusResult<Repo> {
    let gh = GitHub::new(agents.vault(), &agents.http)?;
    let info = gh.repo(full).await?;
    let branch = info["default_branch"]
        .as_str()
        .unwrap_or("main")
        .to_string();
    let tree = gh.tree(full, &branch).await?;
    let paths: Vec<String> = tree.iter().map(|(p, _)| p.clone()).collect();
    let mut overview = format!(
        "Repository {full}, branch {branch}. {} files.\n",
        paths.len()
    );
    if let Some(d) = info["description"].as_str() {
        overview.push_str(&format!("Description: {d}\n"));
    }
    let shown: Vec<&String> = paths
        .iter()
        .filter(|p| !p.starts_with(".git/") && !p.contains("node_modules/"))
        .take(400)
        .collect();
    overview.push_str(&format!(
        "File list{}:\n{}\n",
        if shown.len() < paths.len() {
            " (first 400)"
        } else {
            ""
        },
        shown
            .iter()
            .map(|s| s.as_str())
            .collect::<Vec<_>>()
            .join("\n")
    ));
    if let Some(readme) = paths
        .iter()
        .find(|p| p.eq_ignore_ascii_case("README.md") || p.eq_ignore_ascii_case("readme"))
    {
        if let Ok(Some((text, _))) = gh.file(full, readme, &branch).await {
            overview.push_str(&format!(
                "\n{readme} (start):\n{}\n",
                text.chars().take(6000).collect::<String>()
            ));
        }
    }
    run.with(|v| v.branch = Some(branch.clone()));
    run.log(
        "NEXUS",
        format!("Read {full}: {} files on {branch}.", paths.len()),
    );
    Ok(Repo {
        full: full.to_string(),
        branch,
        paths,
        overview,
    })
}

async fn fetch_files(agents: &Agents, run: &Run, repo: &Repo, wanted: &[String]) -> String {
    let gh = match GitHub::new(agents.vault(), &agents.http) {
        Ok(g) => g,
        Err(_) => return String::new(),
    };
    let mut out = String::new();
    let mut total = 0usize;
    for p in wanted.iter().take(12) {
        let cached = run.files.lock().ok().and_then(|f| f.get(p).cloned());
        let text = match cached {
            Some(t) => Some(t),
            None => match gh.file(&repo.full, p, &repo.branch).await {
                Ok(Some((t, _))) => {
                    if let Ok(mut f) = run.files.lock() {
                        f.insert(p.clone(), t.clone());
                    }
                    Some(t)
                }
                _ => None,
            },
        };
        match text {
            Some(t) if total + t.len() <= 160_000 => {
                total += t.len();
                out.push_str(&format!("\n### File {p}\n```\n{t}\n```\n"));
            }
            Some(_) => out.push_str(&format!(
                "\n### File {p}\n(too large to include with the others)\n"
            )),
            None => out.push_str(&format!("\n### File {p}\n(not in the repository)\n")),
        }
    }
    out
}

async fn work(agents: &Agents, run: &Arc<Run>) -> NexusResult<()> {
    let goal = run.with(|v| v.goal.clone());
    let repo = match run.with(|v| v.repo.clone()) {
        Some(full) => {
            run.phase("planning", "Reading the repository");
            Some(read_repo(agents, run, &full).await?)
        }
        None => None,
    };

    // 1. Plan
    run.phase("planning", "Planning the steps");
    let roles: Vec<&str> = WORKER_ROLES
        .iter()
        .copied()
        .filter(|r| !run.members_of(r).is_empty())
        .collect();
    let planner = run.members_of("planner")[0];
    let paths: HashSet<String> = repo
        .as_ref()
        .map(|r| r.paths.iter().cloned().collect())
        .unwrap_or_default();
    let has_repo = repo.is_some();
    let roles_c = roles.iter().map(|s| s.to_string()).collect::<Vec<_>>();
    let plan_valid = move |v: &Value| -> Vec<String> {
        let mut p = Vec::new();
        let steps = v["steps"].as_array().cloned().unwrap_or_default();
        if steps.is_empty() || steps.len() > 8 {
            p.push("steps must have between 1 and 8 entries.".into());
        }
        let mut seen = Vec::new();
        for s in &steps {
            let id = s["id"].as_str().unwrap_or_default();
            if id.is_empty() || id.len() > 12 || seen.contains(&id.to_string()) {
                p.push(format!("step id “{id}” must be short and unique."));
            }
            if !roles_c
                .iter()
                .any(|r| r == s["role"].as_str().unwrap_or_default())
            {
                p.push(format!(
                    "step {id}: role must be one of {}.",
                    roles_c.join(", ")
                ));
            }
            for d in strs(&s["depends_on"]) {
                if !seen.contains(&d) {
                    p.push(format!(
                        "step {id} depends on “{d}”, which is not an earlier step."
                    ));
                }
            }
            if s["title"].as_str().unwrap_or_default().trim().is_empty()
                || s["instructions"]
                    .as_str()
                    .unwrap_or_default()
                    .trim()
                    .is_empty()
            {
                p.push(format!("step {id} needs a title and instructions."));
            }
            let crit = strs(&s["done_when"]);
            if crit.is_empty() || crit.len() > 6 {
                p.push(format!(
                    "step {id} needs 1 to 6 concrete done_when criteria."
                ));
            }
            for f in strs(&s["files"]) {
                if !has_repo {
                    // Without a repository there are no files to read: the list is ignored.
                    break;
                }
                if !paths.contains(&f) {
                    p.push(format!(
                        "step {id}: “{f}” is not in the repository file list."
                    ));
                }
            }
            seen.push(id.to_string());
        }
        p
    };
    let plan = ask(
        agents,
        run,
        planner,
        "Planning",
        &format!("You are the planner of a team of AI agents. Split the GOAL into the smallest set of steps (1 to 8) that fully achieves it. Roles available for steps: {}. researcher finds and explains facts and reads files; coder writes complete files; writer writes text for people. A reviewer checks every step only against its done_when criteria, so each criterion must be concrete and checkable from that step's output alone. A step may depend only on earlier steps. Steps that do not depend on each other run at the same time. If the goal needs repository files, put their exact paths in files (only from the repository file list). Answer with {{\"steps\":[{{\"id\":\"s1\",\"title\":\"...\",\"role\":\"...\",\"depends_on\":[],\"instructions\":\"...\",\"done_when\":[\"...\"],\"files\":[]}}]}}.", roles.join(", ")),
        format!("GOAL:\n{goal}\n\n{}", repo.as_ref().map(|r| r.overview.clone()).unwrap_or_else(|| "No repository.".into())),
        3000,
        3,
        &plan_valid,
    )
    .await?;
    let steps: Vec<StepView> = plan["steps"]
        .as_array()
        .cloned()
        .unwrap_or_default()
        .iter()
        .map(|s| StepView {
            id: s["id"].as_str().unwrap_or_default().to_string(),
            title: s["title"].as_str().unwrap_or_default().trim().to_string(),
            role: s["role"].as_str().unwrap_or_default().to_string(),
            depends_on: strs(&s["depends_on"]),
            instructions: s["instructions"]
                .as_str()
                .unwrap_or_default()
                .trim()
                .to_string(),
            done_when: strs(&s["done_when"]),
            files_wanted: if has_repo { strs(&s["files"]) } else { Vec::new() },
            status: "waiting".into(),
            ..Default::default()
        })
        .collect();
    run.log("planner", format!("{} steps.", steps.len()));
    run.with(|v| v.steps = steps.clone());
    let _ = agents.save_run(&run.view());

    // 2. Steps, in parallel where they do not depend on each other
    run.phase("working", "The team is working");
    let repo = repo.map(Arc::new);
    let mut done: HashMap<String, bool> = HashMap::new();
    let mut set = tokio::task::JoinSet::new();
    let mut running: HashSet<String> = HashSet::new();
    loop {
        run.stop.check()?;
        // Blocked: a dependency failed.
        for s in &steps {
            if !done.contains_key(&s.id)
                && !running.contains(&s.id)
                && s.depends_on.iter().any(|d| done.get(d) == Some(&false))
            {
                done.insert(s.id.clone(), false);
                let failed: Vec<String> = s
                    .depends_on
                    .iter()
                    .filter(|d| done.get(*d) == Some(&false))
                    .cloned()
                    .collect();
                run.step(&s.id, |v| {
                    v.status = "blocked".into();
                    v.problems = vec![format!(
                        "Waits for {} that did not pass.",
                        failed.join(", ")
                    )];
                });
            }
        }
        let ready: Vec<StepView> = steps
            .iter()
            .filter(|s| {
                !done.contains_key(&s.id)
                    && !running.contains(&s.id)
                    && s.depends_on.iter().all(|d| done.get(d) == Some(&true))
            })
            .cloned()
            .collect();
        for s in ready {
            if running.len() >= run.team.parallel as usize {
                break;
            }
            running.insert(s.id.clone());
            let (a, r, rp, g) = (agents.clone(), run.clone(), repo.clone(), goal.clone());
            set.spawn(async move {
                let id = s.id.clone();
                let ok = do_step(&a, &r, rp.as_deref(), &g, s).await;
                (id, ok)
            });
        }
        if running.is_empty() {
            break;
        }
        let Some(joined) = set.join_next().await else {
            break;
        };
        let (id, ok) = joined.map_err(|e| NexusError::Internal(e.to_string()))?;
        running.remove(&id);
        let passed = match ok {
            Ok(p) => p,
            Err(e) if run.stop.is_set() => return Err(e),
            Err(e) => {
                run.step(&id, |v| {
                    v.status = "failed".into();
                    v.problems.push(e.to_string());
                });
                false
            }
        };
        done.insert(id, passed);
        let _ = agents.save_run(&run.view());
    }

    finish_up(agents, run, repo.as_deref(), &goal, planner).await
}

async fn finish_up(
    agents: &Agents,
    run: &Arc<Run>,
    repo: Option<&Repo>,
    goal: &str,
    planner: usize,
) -> NexusResult<()> {
    // 3. Final answer from passed steps only, then reviewed against the goal
    run.phase("finishing", "Writing the answer");
    let all = run.with(|v| v.steps.clone());
    let passed: Vec<&StepView> = all.iter().filter(|s| s.status == "passed").collect();
    let failed: Vec<&StepView> = all.iter().filter(|s| s.status != "passed").collect();
    let results = passed
        .iter()
        .map(|s| {
            format!(
                "### {} {}\n{}\n{}",
                s.id,
                s.title,
                s.result,
                s.files
                    .iter()
                    .map(|f| format!("(file {})", f.path))
                    .collect::<Vec<_>>()
                    .join(" ")
            )
        })
        .collect::<Vec<_>>()
        .join("\n\n");
    let missing = failed
        .iter()
        .map(|s| format!("{} {}: {}", s.id, s.title, s.problems.join("; ")))
        .collect::<Vec<_>>();
    let author = run.members_of("writer").first().copied().unwrap_or(planner);
    let mut answer_user = format!(
        "GOAL:\n{goal}\n\nCHECKED STEP RESULTS:\n{results}\n\nSTEPS THAT DID NOT PASS:\n{}",
        if missing.is_empty() {
            "none".into()
        } else {
            missing.join("\n")
        }
    );
    let final_criteria = [
        "It answers the goal completely, or says exactly what is missing.",
        "Everything in it matches the checked step results; nothing is invented.",
        "It is clear and well organised for the person, in the language of the goal.",
    ];
    let mut answer = String::new();
    let mut verdict_problems = Vec::new();
    for round in 0..3 {
        let a = match ask(agents, run, author, "Final answer", "You write the final answer of a team of AI agents for the person. Use only the CHECKED STEP RESULTS. If some steps did not pass, say clearly what is missing and why. Mention files by path instead of repeating long code. Answer with {\"answer\":\"markdown\"}.", answer_user.clone(), 6000, 3, &|v: &Value| if v["answer"].as_str().unwrap_or_default().trim().len() < 2 { vec!["answer is empty.".into()] } else { vec![] }).await {
            Ok(a) => a,
            Err(e) if run.stop.is_set() => return Err(e),
            Err(e) => {
                verdict_problems = vec![format!("The final answer could not be written: {e}")];
                break;
            }
        };
        answer = a["answer"].as_str().unwrap_or_default().to_string();
        verdict_problems.clear();
        for rv in run.members_of("reviewer") {
            let r = match ask(agents, run, rv, "Checking the answer", REVIEWER, format!("GOAL:\n{goal}\n\nDONE WHEN:\n- {}\n\nCHECKED STEP RESULTS:\n{results}\n\nOUTPUT:\n{answer}", final_criteria.join("\n- ")), 2500, 3, &review_valid(final_criteria.len())).await {
                Ok(r) => r,
                Err(e) if run.stop.is_set() => return Err(e),
                Err(e) => {
                    verdict_problems.push(format!("The answer could not be checked: {e}"));
                    continue;
                }
            };
            if r["verdict"] != "pass" {
                verdict_problems.extend(strs(&r["problems"]));
            }
        }
        if verdict_problems.is_empty() {
            break;
        }
        run.log(
            "reviewer",
            format!("The answer needs fixes: {}", verdict_problems.join("; ")),
        );
        if round < 2 {
            answer_user = format!("{answer_user}\n\nYOUR PREVIOUS ANSWER:\n{answer}\n\nA REVIEWER FOUND THESE PROBLEMS, FIX ALL OF THEM:\n- {}", verdict_problems.join("\n- "));
        }
    }
    let answer_ok = verdict_problems.is_empty();
    run.with(|v| {
        v.answer = (!answer.is_empty()).then(|| answer.clone());
        v.answer_review = if answer_ok {
            vec!["Checked by every reviewer against the goal.".into()]
        } else {
            verdict_problems.clone()
        };
    });

    // 4. A pull request waiting for Approve
    if let Some(repo) = repo {
        let mut files: Vec<FileOut> = Vec::new();
        for s in &passed {
            for f in &s.files {
                files.retain(|x| x.path != f.path);
                files.push(f.clone());
            }
        }
        if !files.is_empty() {
            let gh = GitHub::new(agents.vault(), &agents.http)?;
            let mut diffs = Vec::new();
            for f in &files {
                let old = match run.files.lock().ok().and_then(|c| c.get(&f.path).cloned()) {
                    Some(t) => Some(t),
                    None => gh
                        .file(&repo.full, &f.path, &repo.branch)
                        .await
                        .ok()
                        .flatten()
                        .map(|(t, _)| t),
                };
                diffs.push(diff_of(&f.path, old.as_deref(), &f.content));
            }
            let short: String = goal.chars().take(64).collect();
            let action = ActionView {
                id: uuid::Uuid::new_v4().to_string(),
                kind: "pull_request".into(),
                title: format!("NEXUS Multibrain: {short}"),
                body: format!("{}\n\n---\nMade by NEXUS Multibrain. Every step was checked by the reviewers before this pull request was prepared.", answer.chars().take(55_000).collect::<String>()),
                base: repo.branch.clone(),
                branch: format!("nexus-agents/{}", &run.id[..8]),
                files: diffs,
                contents: files,
                status: "waiting".into(),
                url: None,
                error: None,
            };
            run.with(|v| v.actions.push(action));
            run.log(
                "NEXUS",
                "A draft pull request is ready. It is sent only when you press Approve.",
            );
        }
    }

    let all_passed = failed.is_empty() && answer_ok;
    if all_passed {
        run.finish("done", "Done and checked", None);
    } else {
        run.finish(
            "needs_you",
            "Needs you: not everything passed the checks",
            None,
        );
    }
    Ok(())
}

/// One step: worker(s), NEXUS's own checks, every reviewer, up to two redos.
async fn do_step(
    agents: &Agents,
    run: &Arc<Run>,
    repo: Option<&Repo>,
    goal: &str,
    s: StepView,
) -> NexusResult<bool> {
    let started = Instant::now();
    let deps: String = run.with(|v| {
        v.steps
            .iter()
            .filter(|x| s.depends_on.contains(&x.id))
            .map(|x| {
                let files = x
                    .files
                    .iter()
                    .map(|f| format!("\n#### {}\n```\n{}\n```", f.path, f.content))
                    .collect::<String>();
                format!("### {} {}\n{}{}", x.id, x.title, x.result, files)
            })
            .collect::<Vec<_>>()
            .join("\n\n")
    });
    let mut wanted = s.files_wanted.clone();
    let mut files_text = match repo {
        Some(r) if !wanted.is_empty() => fetch_files(agents, run, r, &wanted).await,
        _ => String::new(),
    };
    let first = run
        .pick(&s.role, None)
        .ok_or_else(|| NexusError::Validation(format!("No {} in the team.", s.role)))?;
    let second = if run.team.double_check {
        run.pick(&s.role, Some(first)).or(Some(first))
    } else {
        None
    };
    let mut problems: Vec<String> = Vec::new();
    let mut previous: Option<String> = None;
    let crit = s.done_when.clone();
    for attempt in 1..=3u32 {
        run.stop.check()?;
        run.step(&s.id, |v| {
            v.status = if attempt == 1 {
                "working".into()
            } else {
                "redo".into()
            };
            v.attempts = attempt;
        });
        let mut outputs: Vec<(usize, String, Vec<FileOut>)> = Vec::new();
        for member in std::iter::once(first).chain(second) {
            let mut need_round = 0;
            loop {
                let user = format!(
                    "GOAL:\n{goal}\n\nSTEP {} — {}\n{}\n\nDONE WHEN (all must be true):\n- {}\n\nRESULTS OF EARLIER STEPS:\n{}\n\n{}{}{}",
                    s.id,
                    s.title,
                    s.instructions,
                    crit.join("\n- "),
                    if deps.is_empty() { "none".into() } else { deps.clone() },
                    repo.map(|r| format!("REPOSITORY:\n{}\n", r.overview.chars().take(20_000).collect::<String>())).unwrap_or_default(),
                    if files_text.is_empty() { String::new() } else { format!("\nREPOSITORY FILES:\n{files_text}\n") },
                    match &previous {
                        Some(prev) => format!("\nYOUR PREVIOUS RESULT:\n{prev}\n\nTHE REVIEW FOUND THESE PROBLEMS — FIX ALL OF THEM:\n- {}\n", problems.join("\n- ")),
                        None => String::new(),
                    }
                );
                let shape = format!(
                    "Answer with {{\"result\":\"markdown\",{}\"need_files\":[],\"notes\":\"assumptions\"}}. need_files: up to 5 exact repository paths you still need (only when a repository is given); leave it empty when you have what you need.",
                    if s.role == "coder" { "\"files\":[{\"path\":\"relative/path\",\"content\":\"the whole file\"}]," } else { "" }
                );
                let role = s.role.clone();
                let out = ask(
                    agents,
                    run,
                    member,
                    &format!("Step {} {}", s.id, s.title),
                    &format!("{}\n{shape}", worker_system(&s.role)),
                    user,
                    if role == "coder" { 16_000 } else { 6_000 },
                    3,
                    &|v: &Value| {
                        let mut p = Vec::new();
                        if !v["result"].is_string() {
                            p.push("result must be a string.".to_string());
                        }
                        if v.get("files")
                            .is_some_and(|f| !f.is_array() && !f.is_null())
                        {
                            p.push("files must be a list.".into());
                        }
                        p
                    },
                )
                .await?;
                let need: Vec<String> = strs(&out["need_files"])
                    .into_iter()
                    .filter(|p| !wanted.contains(p))
                    .take(5)
                    .collect();
                if let (Some(r), false, true) = (repo, need.is_empty(), need_round < 2) {
                    need_round += 1;
                    run.log(&s.role, format!("{} asks for {}", s.id, need.join(", ")));
                    wanted.extend(need);
                    files_text = fetch_files(agents, run, r, &wanted).await;
                    continue;
                }
                let files: Vec<FileOut> = out["files"]
                    .as_array()
                    .cloned()
                    .unwrap_or_default()
                    .iter()
                    .filter_map(|f| {
                        Some(FileOut {
                            path: f["path"]
                                .as_str()?
                                .trim()
                                .trim_start_matches("./")
                                .to_string(),
                            content: f["content"].as_str()?.to_string(),
                        })
                    })
                    .collect();
                outputs.push((
                    member,
                    out["result"].as_str().unwrap_or_default().to_string(),
                    files,
                ));
                break;
            }
        }
        // NEXUS's own checks first: no reviewer time spent on broken shapes.
        let own: Vec<String> = outputs
            .iter()
            .flat_map(|(_, r, f)| self_check(&s.role, r, f))
            .collect();
        let (mut result, mut files) = (outputs[0].1.clone(), outputs[0].2.clone());
        if !own.is_empty() {
            problems = own;
            run.log(
                "NEXUS",
                format!("{} checks failed: {}", s.id, problems.join("; ")),
            );
        } else {
            run.step(&s.id, |v| v.status = "review".into());
            problems.clear();
            let mut criteria = Vec::new();
            let shown = |r: &str, f: &[FileOut]| {
                format!(
                    "{r}{}",
                    f.iter()
                        .map(|x| format!("\n\nFile {}:\n```\n{}\n```", x.path, x.content))
                        .collect::<String>()
                )
            };
            for rv in run.members_of("reviewer") {
                let body = if outputs.len() == 2 {
                    format!("OUTPUT A:\n{}\n\nOUTPUT B (made independently):\n{}\n\nAlso add \"pick\":\"A\" or \"B\" for the better output. If A and B disagree on a fact or a result, that is a problem unless the better one is clearly proven right.", shown(&outputs[0].1, &outputs[0].2), shown(&outputs[1].1, &outputs[1].2))
                } else {
                    format!("OUTPUT:\n{}", shown(&result, &files))
                };
                let r = ask(
                    agents,
                    run,
                    rv,
                    &format!("Checking {}", s.id),
                    REVIEWER,
                    format!(
                        "GOAL:\n{goal}\n\nSTEP {} — {}\n{}\n\nDONE WHEN:\n- {}\n\n{}{body}",
                        s.id,
                        s.title,
                        s.instructions,
                        crit.join("\n- "),
                        if files_text.is_empty() {
                            String::new()
                        } else {
                            format!("REPOSITORY FILES THE WORKER HAD:\n{files_text}\n\n")
                        }
                    ),
                    3000,
                    3,
                    &review_valid(crit.len()),
                )
                .await?;
                if outputs.len() == 2 && r["pick"] == "B" {
                    result = outputs[1].1.clone();
                    files = outputs[1].2.clone();
                }
                criteria = r["criteria"].as_array().cloned().unwrap_or_default();
                if r["verdict"] != "pass" {
                    problems.extend(strs(&r["problems"]));
                }
            }
            run.step(&s.id, |v| v.criteria = criteria);
        }
        let agent_key = format!("a{}", outputs[0].0);
        if problems.is_empty() {
            let ms = started.elapsed().as_millis() as u64;
            run.step(&s.id, |v| {
                v.status = "passed".into();
                v.result = result;
                v.files = files;
                v.problems.clear();
                v.agent = agent_key;
                v.ms = ms;
            });
            run.log(
                "reviewer",
                format!(
                    "{} passed{}",
                    s.id,
                    if attempt > 1 {
                        format!(" after {attempt} tries")
                    } else {
                        String::new()
                    }
                ),
            );
            return Ok(true);
        }
        run.log(
            "reviewer",
            format!("{} needs fixes: {}", s.id, problems.join("; ")),
        );
        previous = Some(format!(
            "{result}{}",
            files
                .iter()
                .map(|x| format!("\n\nFile {}:\n```\n{}\n```", x.path, x.content))
                .collect::<String>()
        ));
        run.step(&s.id, |v| {
            v.result = result.clone();
            v.files = files.clone();
            v.problems = problems.clone();
            v.agent = agent_key.clone();
        });
    }
    let ms = started.elapsed().as_millis() as u64;
    run.step(&s.id, |v| {
        v.status = "failed".into();
        v.ms = ms;
    });
    Ok(false)
}

/// Unified diff of one file (3 lines of context), with counts.
pub(crate) fn diff_of(path: &str, old: Option<&str>, new: &str) -> FileDiff {
    let d = similar::TextDiff::from_lines(old.unwrap_or(""), new);
    let (mut add, mut del) = (0, 0);
    for c in d.iter_all_changes() {
        match c.tag() {
            similar::ChangeTag::Insert => add += 1,
            similar::ChangeTag::Delete => del += 1,
            similar::ChangeTag::Equal => {}
        }
    }
    let text = d
        .unified_diff()
        .context_radius(3)
        .header(&format!("a/{path}"), &format!("b/{path}"))
        .to_string();
    FileDiff {
        path: path.into(),
        added: old.is_none(),
        additions: add,
        deletions: del,
        diff: text.chars().take(120_000).collect(),
    }
}

pub(crate) async fn approve(agents: &Agents, run_id: &str, action_id: &str) -> NexusResult<Value> {
    let run = agents.run_handle(run_id)?;
    let (repo, action) = run.with(|v| {
        (
            v.repo.clone(),
            v.actions.iter().find(|a| a.id == action_id).cloned(),
        )
    });
    let repo = repo.ok_or_else(|| NexusError::Validation("This run has no repository.".into()))?;
    let mut action =
        action.ok_or_else(|| NexusError::Validation("That action is not there.".into()))?;
    if action.status != "waiting" && action.status != "failed" {
        return Err(NexusError::Validation(
            "That action was already handled.".into(),
        ));
    }
    let set = |status: &str, url: Option<String>, err: Option<String>| {
        run.with(|v| {
            if let Some(a) = v.actions.iter_mut().find(|a| a.id == action_id) {
                a.status = status.into();
                a.url = url;
                a.error = err;
            }
        })
    };
    set("working", None, None);
    let gh = GitHub::new(agents.vault(), &agents.http)?;
    let files: Vec<(String, String)> = action
        .contents
        .iter()
        .map(|f| (f.path.clone(), f.content.clone()))
        .collect();
    let res = gh
        .open_pull_request(
            &repo,
            &action.base,
            &action.branch,
            &action.title,
            &action.body,
            &files,
        )
        .await;
    match res {
        Ok(url) => {
            set("done", Some(url.clone()), None);
            run.log("NEXUS", format!("Draft pull request opened: {url}"));
            action.status = "done".into();
        }
        Err(e) => {
            set("failed", None, Some(e.to_string()));
            run.log(
                "NEXUS",
                format!("The pull request could not be opened: {e}"),
            );
        }
    }
    let _ = agents.save_run(&run.view());
    Ok(run.view())
}

pub(crate) fn discard(agents: &Agents, run_id: &str, action_id: &str) -> NexusResult<Value> {
    let run = agents.run_handle(run_id)?;
    run.with(|v| {
        if let Some(a) = v
            .actions
            .iter_mut()
            .find(|a| a.id == action_id && a.status == "waiting")
        {
            a.status = "discarded".into();
        }
    });
    let _ = agents.save_run(&run.view());
    Ok(run.view())
}
