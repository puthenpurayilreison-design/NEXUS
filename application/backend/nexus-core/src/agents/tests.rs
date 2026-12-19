//! A whole team run against a pretend AI service and a pretend GitHub, both on this
//! computer: plan, parallel steps, a reviewer that sends one step back, the final answer,
//! the draft pull request after Approve. No network.

use super::*;
use axum::{
    extract::State,
    routing::{get, post},
    Json, Router,
};
use std::sync::atomic::{AtomicUsize, Ordering as O};

#[derive(Clone, Default)]
struct Fake {
    reviews: Arc<AtomicUsize>,
    prs: Arc<Mutex<Vec<Value>>>,
    puts: Arc<Mutex<Vec<String>>>,
}

fn reply(content: String) -> Json<Value> {
    Json(
        json!({"choices": [{"message": {"role": "assistant", "content": content}}], "usage": {"prompt_tokens": 100, "completion_tokens": 50}}),
    )
}

/// A model whose name says "silent" never answers well: its service is down (503).
async fn chat_or_silent(state: State<Fake>, Json(b): Json<Value>) -> axum::response::Response {
    use axum::response::IntoResponse;
    if b["model"].as_str().unwrap_or_default().contains("silent") {
        return (axum::http::StatusCode::SERVICE_UNAVAILABLE, Json(json!({"error": {"message": "overloaded"}}))).into_response();
    }
    chat(state, Json(b)).await.into_response()
}

async fn chat(State(f): State<Fake>, Json(b): Json<Value>) -> Json<Value> {
    let system = b["messages"][0]["content"]
        .as_str()
        .unwrap_or_default()
        .to_string();
    let user = b["messages"][1]["content"]
        .as_str()
        .unwrap_or_default()
        .to_string();
    if system.contains("You are the planner") {
        // First answer is broken on purpose: NEXUS must send it back.
        if b["messages"].as_array().unwrap().len() == 2 {
            return reply("<think>hm</think>{\"steps\":[{\"id\":\"s1\",\"title\":\"x\",\"role\":\"pilot\",\"depends_on\":[\"s9\"],\"instructions\":\"x\",\"done_when\":[]}]}".into());
        }
        return reply(json!({"steps": [
            {"id": "s1", "title": "Read the README", "role": "researcher", "depends_on": [], "instructions": "Say what the project does.", "done_when": ["States the purpose in one sentence"], "files": ["README.md"]},
            {"id": "s2", "title": "Count to three", "role": "researcher", "depends_on": [], "instructions": "Write 1, 2, 3.", "done_when": ["Lists 1, 2 and 3"], "files": []},
            {"id": "s3", "title": "Add a greeting file", "role": "coder", "depends_on": ["s1"], "instructions": "Create hello.txt", "done_when": ["hello.txt says hello"], "files": []}
        ]}).to_string());
    }
    if system.contains("strict senior reviewer") {
        let n = f.reviews.fetch_add(1, O::SeqCst);
        let crit = user.matches("\n- ").count().max(1);
        // The first review of the greeting step fails once.
        if user.contains("STEP s3") && !user.contains("hello world") && n < 100 {
            return reply(json!({"verdict": "fix", "criteria": (0..crit.min(1)).map(|_| json!({"criterion": "hello", "met": false, "why": "says hi"})).collect::<Vec<_>>(), "problems": ["hello.txt must say hello world"]}).to_string());
        }
        let n_crit = if user.contains("DONE WHEN:\n- It answers") {
            3
        } else {
            1
        };
        return reply(json!({"verdict": "pass", "criteria": (0..n_crit).map(|_| json!({"criterion": "c", "met": true, "why": "shown"})).collect::<Vec<_>>(), "problems": []}).to_string());
    }
    if system.contains("final answer") {
        return reply(json!({"answer": "The project greets people. Added hello.txt."}).to_string());
    }
    if system.contains("software engineer") {
        let text = if user.contains("THE REVIEW FOUND") {
            "hello world"
        } else {
            "hi"
        };
        return reply(json!({"result": "Created hello.txt", "files": [{"path": "hello.txt", "content": text}], "need_files": []}).to_string());
    }
    if user.contains("Count to three") || user.contains("STEP s2") {
        return reply(json!({"result": "1, 2, 3", "need_files": []}).to_string());
    }
    assert!(
        user.contains("A tiny project that greets"),
        "README was given to the worker"
    );
    reply(json!({"result": "It greets people.", "need_files": []}).to_string())
}

async fn serve(f: Fake) -> String {
    let b64 = |s: &str| base64::engine::general_purpose::STANDARD.encode(s);
    use base64::Engine as _;
    let readme = b64("# Hello\nA tiny project that greets.\n");
    let pr_store = f.prs.clone();
    let puts = f.puts.clone();
    let trees: Arc<Mutex<Vec<Value>>> = Arc::new(Mutex::new(Vec::new()));
    let app = Router::new()
        .route("/v1/chat/completions", post(chat_or_silent))
        .route("/v1/models", get(|| async { Json(json!({"data": [{"id": "nvidia/nemotron-3-ultra", "owned_by": "nvidia"}, {"id": "moonshotai/kimi-k3.1-pro", "owned_by": "moonshotai"}]})) }))
        .route("/gh/user", get(|| async { Json(json!({"login": "reison", "name": "Reison", "avatar_url": "x"})) }))
        .route("/gh/user/repos", get(|| async { Json(json!([{"full_name": "reison/hello", "private": true, "default_branch": "main", "permissions": {"push": true}}])) }))
        .route("/gh/repos/reison/hello", get(|| async { Json(json!({"default_branch": "main", "description": "demo"})) }))
        .route("/gh/repos/reison/hello/git/trees/main", get(|| async { Json(json!({"tree": [{"path": "README.md", "type": "blob", "size": 40}, {"path": "src", "type": "tree"}]})) }))
        .route("/gh/repos/reison/hello/contents/README.md", get(move || { let r = readme.clone(); async move { Json(json!({"type": "file", "size": 40, "sha": "abc", "content": r})) } }))
        .route("/gh/repos/reison/hello/contents/hello.txt", get(|| async { (axum::http::StatusCode::NOT_FOUND, Json(json!({"message": "Not Found"}))) }))
        .route("/gh/repos/reison/hello/git/ref/heads/main", get(|| async { Json(json!({"object": {"sha": "base123"}})) }))
        // One commit with every file; the first try of the tree gets a 502 and is tried again.
        .route("/gh/repos/reison/hello/git/commits/base123", get(|| async { Json(json!({"sha": "base123", "tree": {"sha": "tree0"}})) }))
        .route("/gh/repos/reison/hello/git/trees", post(move |Json(b): Json<Value>| { let t = trees.clone(); async move {
            let mut t = t.lock().unwrap();
            t.push(b);
            if t.len() == 1 { return (axum::http::StatusCode::BAD_GATEWAY, Json(json!({"message": "Server Error"}))); }
            (axum::http::StatusCode::CREATED, Json(json!({"sha": "tree1"})))
        } }))
        .route("/gh/repos/reison/hello/git/commits", post(|Json(b): Json<Value>| async move {
            assert_eq!(b["parents"][0], "base123");
            assert_eq!(b["tree"], "tree1");
            Json(json!({"sha": "commit1"}))
        }))
        .route("/gh/repos/reison/hello/git/refs", post(move |Json(b): Json<Value>| { let p = puts.clone(); async move {
            assert_eq!(b["sha"], "commit1");
            p.lock().unwrap().push(b["ref"].as_str().unwrap_or_default().trim_start_matches("refs/heads/").to_string());
            Json(json!({"ref": "ok"}))
        } }))
        .route("/gh/repos/reison/hello/pulls", post(move |Json(b): Json<Value>| { let s = pr_store.clone(); async move { s.lock().unwrap().push(b); Json(json!({"html_url": "https://github.com/reison/hello/pull/1"})) } }))
        .with_state(f);
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = l.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(l, app).await.ok() });
    format!("http://{addr}")
}

fn engine() -> (Agents, tempfile::TempDir) {
    let dir = tempfile::tempdir().unwrap();
    let db = Database::open(&dir.path().join("t.db")).unwrap();
    let vault = CredentialVault::new(dir.path()).unwrap();
    (Agents::new(db, vault).unwrap(), dir)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_team_plans_works_reviews_and_opens_a_pull_request_after_approve() {
    let f = Fake::default();
    let base = serve(f.clone()).await;
    std::env::set_var("NEXUS_GITHUB_URL", format!("{base}/gh"));
    let (a, _d) = engine();
    let p = a.save_provider(&json!({"preset": "custom", "name": "Fake NVIDIA", "base_url": format!("{base}/v1"), "key": "nvapi-test-key-123"})).unwrap();
    assert!(p.has_key);
    let models = a.models(&p.id).await.unwrap();
    assert_eq!(models.len(), 2);
    assert_eq!(
        a.handle(
            "github_connect",
            &json!({"token": "github_pat_1234567890abcdefghij"})
        )
        .await
        .unwrap()["login"],
        "reison"
    );
    assert_eq!(
        a.handle("github_repos", &json!({})).await.unwrap()[0]["full_name"],
        "reison/hello"
    );
    let m =
        |role: &str| json!({"role": role, "provider": p.id, "model": "nvidia/nemotron-3-ultra"});
    let team = json!({"members": [m("planner"), m("researcher"), m("coder"), m("reviewer")], "parallel": 2});
    let v = a.start_run(&json!({"goal": "Explain the project and add a greeting file", "repo": "reison/hello", "team": team})).unwrap();
    let id = v["id"].as_str().unwrap().to_string();
    let mut view = Value::Null;
    for _ in 0..200 {
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        view = a.run_view(&id).unwrap();
        if view["finished_at"].is_string() {
            break;
        }
    }
    assert_eq!(view["status"], "done", "{view:#}");
    let steps = view["steps"].as_array().unwrap();
    assert_eq!(steps.len(), 3, "the broken plan was sent back and fixed");
    assert!(steps.iter().all(|s| s["status"] == "passed"));
    let s3 = steps.iter().find(|s| s["id"] == "s3").unwrap();
    assert_eq!(
        s3["attempts"], 2,
        "the reviewer sent the greeting back once"
    );
    assert_eq!(s3["files"][0]["content"], "hello world");
    assert!(view["answer"].as_str().unwrap().contains("greets"));
    let action = &view["actions"][0];
    assert_eq!(
        action["status"], "waiting",
        "nothing is written before Approve"
    );
    assert!(f.prs.lock().unwrap().is_empty());
    assert!(action["files"][0]["diff"]
        .as_str()
        .unwrap()
        .contains("+hello world"));
    let after = a
        .handle(
            "agents_action_approve",
            &json!({"run": id, "action": action["id"]}),
        )
        .await
        .unwrap();
    assert_eq!(after["actions"][0]["status"], "done");
    assert_eq!(
        after["actions"][0]["url"],
        "https://github.com/reison/hello/pull/1"
    );
    let pr = f.prs.lock().unwrap()[0].clone();
    assert_eq!(pr["draft"], true);
    assert_eq!(pr["base"], "main");
    assert!(f.puts.lock().unwrap()[0].starts_with("nexus-agents/"));
    assert!(view["tokens_in"].as_u64().unwrap() > 0);
    // Saved for later.
    assert_eq!(a.list_runs().unwrap()[0]["status"], "done");

    // Double check: two coders do each step on their own, the reviewer compares them.
    let team = json!({"members": [m("planner"), m("researcher"), m("coder"), m("coder"), m("reviewer"), m("reviewer")], "parallel": 3, "double_check": true});
    let id = a.start_run(&json!({"goal": "Explain the project and add a greeting file", "repo": "reison/hello", "team": team})).unwrap()["id"].as_str().unwrap().to_string();
    for _ in 0..200 {
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        view = a.run_view(&id).unwrap();
        if view["finished_at"].is_string() {
            break;
        }
    }
    assert_eq!(view["status"], "done", "{view:#}");
    let coders: Vec<&Value> = view["agents"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|x| x["role"] == "coder")
        .collect();
    assert!(
        coders.iter().all(|c| c["calls"].as_u64().unwrap() >= 2),
        "both coders worked on the step"
    );
    assert_eq!(view["actions"][0]["status"], "waiting");
}

#[tokio::test]
async fn a_step_that_never_passes_ends_as_needs_you_never_as_done() {
    // Every review fails: the run must say so, with the reasons, and prepare nothing.
    let app = Router::new().route("/v1/chat/completions", post(|Json(b): Json<Value>| async move {
        let system = b["messages"][0]["content"].as_str().unwrap_or_default().to_string();
        let user = b["messages"][1]["content"].as_str().unwrap_or_default().to_string();
        let n = if user.contains("It answers the goal") { 3 } else { 1 };
        let out = if system.contains("planner") {
            json!({"steps": [{"id": "s1", "title": "Sum", "role": "researcher", "depends_on": [], "instructions": "2+2", "done_when": ["Says 4"], "files": []}, {"id": "s2", "title": "Then", "role": "researcher", "depends_on": ["s1"], "instructions": "x", "done_when": ["y"], "files": []}]})
        } else if system.contains("strict senior reviewer") {
            json!({"verdict": "fix", "criteria": (0..n).map(|_| json!({"criterion": "c", "met": false, "why": "no"})).collect::<Vec<_>>(), "problems": ["The sum is wrong."]})
        } else if system.contains("final answer") {
            json!({"answer": "Not finished: the sum did not pass."})
        } else {
            json!({"result": "5", "need_files": []})
        };
        reply(out.to_string())
    }));
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = l.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(l, app).await.ok() });
    let (a, _d) = engine();
    let p = a
        .save_provider(
            &json!({"preset": "custom", "base_url": format!("http://{addr}/v1"), "key": "k-123"}),
        )
        .unwrap();
    let m = |role: &str| json!({"role": role, "provider": p.id, "model": "m"});
    let id = a.start_run(&json!({"goal": "What is 2+2?", "team": {"members": [m("planner"), m("researcher"), m("reviewer")]}})).unwrap()["id"].as_str().unwrap().to_string();
    let mut view = Value::Null;
    for _ in 0..200 {
        tokio::time::sleep(std::time::Duration::from_millis(30)).await;
        view = a.run_view(&id).unwrap();
        if view["finished_at"].is_string() {
            break;
        }
    }
    assert_eq!(view["status"], "needs_you");
    assert_eq!(view["steps"][0]["status"], "failed");
    assert_eq!(view["steps"][0]["attempts"], 3);
    assert_eq!(
        view["steps"][1]["status"], "blocked",
        "a step never builds on a result that did not pass"
    );
    assert!(
        view["answer_review"][0].as_str().unwrap().contains("wrong")
            || view["answer_review"][0].as_str().unwrap().contains("sum")
    );
    assert!(view["actions"].as_array().unwrap().is_empty());
}

#[test]
fn nexus_finds_placeholders_and_broken_code_itself() {
    let f = |p: &str, c: &str| {
        vec![run::FileOut {
            path: p.into(),
            content: c.into(),
        }]
    };
    assert!(
        run::self_check("coder", "ok", &f("a.rs", "fn main() {\n    // ...\n}"))
            .iter()
            .any(|p| p.contains("placeholder"))
    );
    assert!(run::self_check(
        "coder",
        "ok",
        &f("a.ts", "export const x = () => { return 1;")
    )
    .iter()
    .any(|p| p.contains("never closed")));
    assert!(run::self_check("coder", "ok", &f("a.json", "{\"a\": }"))
        .iter()
        .any(|p| p.contains("JSON")));
    assert!(run::self_check("coder", "ok", &f("../etc/passwd", "x"))
        .iter()
        .any(|p| p.contains("not a valid file path")));
    assert!(
        run::self_check(
            "coder",
            "ok",
            &f(
                "src/ok.rs",
                "fn main() { let s = \"{\"; println!(\"{s}\"); }"
            )
        )
        .is_empty(),
        "braces in strings are fine"
    );
    assert!(run::self_check("writer", "", &[])
        .iter()
        .any(|p| p.contains("empty")));
}

#[test]
fn multibrain_picks_a_strong_planner_a_coder_and_reviewers_of_another_family() {
    let c = |m: &str| multibrain::candidate("p", m);
    let auto = multibrain::build(vec![
        c("nvidia/nemotron-3-ultra-253b"),
        c("qwen/qwen3.5-coder-32b"),
        c("moonshotai/kimi-k3.1-pro"),
        c("nvidia/nv-embedqa-e5-v5"),
        c("meta/llama-3.2-1b-instruct"),
    ])
    .unwrap();
    let role = |r: &str| {
        auto.team
            .members
            .iter()
            .filter(|m| m.role == r)
            .map(|m| m.model.as_str())
            .collect::<Vec<_>>()
    };
    assert_eq!(role("planner"), ["nvidia/nemotron-3-ultra-253b"]);
    assert_eq!(role("coder")[0], "qwen/qwen3.5-coder-32b");
    let reviewers = role("reviewer");
    assert!(
        reviewers
            .iter()
            .all(|r| !r.contains("nemotron") && !r.contains("coder")),
        "reviewers come from another family: {reviewers:?}"
    );
    assert!(
        auto.team.members.iter().all(|m| !m.model.contains("embed")),
        "embedding models never chat"
    );
    assert!(auto.team.double_check);
    let providers = vec![Provider {
        id: "p".into(),
        name: "x".into(),
        preset: "custom".into(),
        base_url: "https://x".into(),
        created_at: String::new(),
        has_key: true,
    }];
    assert!(auto.team.check(&providers).is_ok(), "{:?}", auto.team);
    // One model only: still a valid team, without double check.
    let one = multibrain::build(vec![c("mistral-large-latest")]).unwrap();
    assert!(one.team.check(&providers).is_ok() && !one.team.double_check);
    assert!(multibrain::build(vec![c("nv-embed-v2")]).is_err());
}

#[test]
fn agent_cards_read_like_words() {
    assert_eq!(
        run::gist("<think>x</think>{\"steps\":[{\"title\":\"Read\"},{\"title\":\"Write\"}]}"),
        "Planned 2 steps: Read, Write"
    );
    assert_eq!(
        run::gist("{\"verdict\":\"fix\",\"problems\":[\"Wrong sum.\"]}"),
        "Sent back: Wrong sum."
    );
    assert_eq!(
        run::gist("{\"result\":\"## Done\\n\\nAll   good\"}"),
        "Done All good"
    );
    assert!(run::gist("not json").contains("not in the agreed shape"));
}

#[test]
fn teams_need_a_planner_a_reviewer_and_a_worker() {
    let p = vec![Provider {
        id: "p".into(),
        name: "x".into(),
        preset: "custom".into(),
        base_url: "https://x".into(),
        created_at: String::new(),
        has_key: true,
    }];
    let m = |r: &str| run::Member {
        role: r.into(),
        provider: "p".into(),
        model: "m".into(),
    };
    let t = |ms: Vec<run::Member>| run::Team {
        members: ms,
        double_check: false,
        parallel: 2,
    };
    assert!(t(vec![m("planner"), m("coder"), m("reviewer")])
        .check(&p)
        .is_ok());
    assert!(t(vec![m("planner"), m("coder")]).check(&p).is_err());
    assert!(t(vec![m("coder"), m("reviewer")]).check(&p).is_err());
    assert!(t(vec![m("planner"), m("reviewer")]).check(&p).is_err());
    let mut bad = t(vec![m("planner"), m("coder"), m("reviewer")]);
    bad.members[1].provider = "gone".into();
    assert!(bad.check(&p).is_err());
}

#[test]
fn addresses_keys_and_replies_are_checked() {
    assert!(check_url("https://integrate.api.nvidia.com/v1/").is_ok());
    assert!(check_url("http://127.0.0.1:11434/v1").is_ok());
    assert!(check_url("http://example.com/v1").is_err());
    assert!(check_url("https://user:pw@example.com").is_err());
    assert_eq!(
        json_in("<think>{no}</think>```json\n{\"a\":1}\n```"),
        Some(json!({"a": 1}))
    );
    assert_eq!(json_in("no json here"), None);
    assert!(github::check_repo("reison/NEXUS").is_ok());
    assert!(github::check_repo("../x").is_err());
    assert!(github::check_path("src/a.rs").is_ok());
    assert!(github::check_path("src/../a.rs").is_err());
    let d = run::diff_of("a.txt", Some("one\ntwo\n"), "one\nthree\n");
    assert_eq!((d.additions, d.deletions, d.added), (1, 1, false));
}

#[tokio::test]
async fn a_slow_service_is_stopped_at_once() {
    let app = Router::new().route(
        "/v1/chat/completions",
        post(|| async {
            tokio::time::sleep(std::time::Duration::from_secs(30)).await;
            reply("{}".into())
        }),
    );
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = l.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(l, app).await.ok() });
    let (a, _d) = engine();
    let p = a
        .save_provider(
            &json!({"preset": "custom", "base_url": format!("http://{addr}/v1"), "key": "k-123"}),
        )
        .unwrap();
    let stop = Arc::new(run::Stop::default());
    let s2 = stop.clone();
    tokio::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_millis(200)).await;
        s2.cancel();
    });
    let t = std::time::Instant::now();
    assert!(a
        .chat(
            &p.id,
            "m",
            &[json!({"role": "user", "content": "hi"})],
            10,
            &stop
        )
        .await
        .is_err());
    assert!(t.elapsed() < std::time::Duration::from_secs(3));
}

#[test]
fn small_plan_mistakes_are_fixed_without_asking_again() {
    use super::run::repair_plan;
    use std::collections::HashSet;
    let paths: HashSet<String> = ["src/App.tsx".to_string(), "src/motion.ts".to_string()].into_iter().collect();
    // The plan of the real run that was thrown away: seven criteria and two files to create.
    let plan = json!({"steps": [{"id": "s7", "title": "Animations", "role": "coder", "depends_on": [], "instructions": "Add PageTransition.tsx",
        "done_when": ["a", "b", "c", "d", "e", "f", "g"],
        "files": ["src/components/PageTransition.tsx", "./src/motion.ts", "src/styles/animations.css"]}]});
    let fixed = repair_plan(&plan, &paths, true);
    assert_eq!(fixed["steps"][0]["done_when"].as_array().unwrap().len(), 6);
    assert_eq!(fixed["steps"][0]["files"], json!(["src/motion.ts"]));
    // Without a repository every name stays (they are ignored later).
    let free = repair_plan(&plan, &HashSet::new(), false);
    assert_eq!(free["steps"][0]["files"].as_array().unwrap().len(), 3);
}


#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_silent_model_does_not_stop_the_work_and_can_be_swapped() {
    let f = Fake::default();
    let base = serve(f.clone()).await;
    let (a, _d) = engine();
    let p = a.save_provider(&json!({"preset": "custom", "name": "Fake", "base_url": format!("{base}/v1"), "key": "nvapi-test-key-123"})).unwrap();
    let m = |role: &str, model: &str| json!({"role": role, "provider": p.id, "model": model});
    let team = json!({"members": [m("planner", "nvidia/nemotron-3-ultra"), m("researcher", "nvidia/nemotron-3-ultra"), m("researcher", "silent-kimi"),
        m("coder", "nvidia/nemotron-3-ultra"), m("reviewer", "moonshotai/kimi-k3.1-pro"), m("reviewer", "silent-glm")], "parallel": 2, "double_check": true});
    let wait = |id: String| {
        let a = a.clone();
        async move {
            let mut v = Value::Null;
            for _ in 0..800 {
                tokio::time::sleep(std::time::Duration::from_millis(50)).await;
                v = a.run_view(&id).unwrap();
                if v["finished_at"].is_string() {
                    break;
                }
            }
            v
        }
    };
    // 1. Nobody touches it: the silent researcher and reviewer are left out, the work is done.
    let id = a.start_run(&json!({"goal": "Count to three", "team": team})).unwrap()["id"].as_str().unwrap().to_string();
    assert!(a.list_runs().unwrap().iter().any(|r| r["id"] == id.as_str()), "in the list from the first moment");
    let v = wait(id).await;
    assert_eq!(v["status"], "done", "{v:#}");
    let silent = v["agents"].as_array().unwrap().iter().find(|x| x["model"] == "silent-kimi").unwrap().clone();
    assert_eq!(silent["status"], "error");
    assert!(silent["note"].as_str().unwrap().starts_with("Could not answer"), "{silent:#}");
    let log = v["log"].to_string();
    assert!(log.contains("trying again"), "the card said it was trying again");
    assert!(log.contains("goes on with the other"), "{log}");
    assert!(log.contains("left out of the next jobs"), "{log}");
    let benched_at = log.rfind("silent-kimi is left out").unwrap();
    assert!(!log[benched_at..].contains("silent-kimi: Fake answered"), "a benched agent is not asked again: {log}");

    // 2. You give the silent one another model while it waits: it works at once with that one.
    let id = a.start_run(&json!({"goal": "Count to three", "team": team})).unwrap()["id"].as_str().unwrap().to_string();
    let mut swapped = false;
    for _ in 0..400 {
        tokio::time::sleep(std::time::Duration::from_millis(25)).await;
        let v = a.run_view(&id).unwrap();
        let ag = v["agents"].as_array().unwrap();
        if let Some(k) = ag.iter().find(|x| x["model"] == "silent-kimi" && x["status"] == "working") {
            let key = k["key"].as_str().unwrap().to_string();
            let out = a.handle("agents_run_swap", &json!({"run": id, "agent": key, "model": format!("api:{}:nvidia/nemotron-3-ultra", p.id)})).await.unwrap();
            assert!(out["agents"].as_array().unwrap().iter().any(|x| x["key"] == key.as_str() && x["model"] == "nvidia/nemotron-3-ultra"));
            swapped = true;
            break;
        }
    }
    assert!(swapped, "the silent researcher was seen at work");
    assert!(a.handle("agents_run_swap", &json!({"run": id, "agent": "a99", "model": format!("api:{}:x", p.id)})).await.is_err());
    assert!(a.handle("agents_run_swap", &json!({"run": id, "agent": "a2", "model": "api:nope:x"})).await.is_err());
    let v = wait(id).await;
    assert_eq!(v["status"], "done", "{v:#}");
    assert!(v["log"].to_string().contains("You gave the researcher"));
    let now = v["agents"].as_array().unwrap().iter().find(|x| x["key"] == "a2").unwrap().clone();
    assert_ne!(now["status"], "error", "{now:#}");
}
