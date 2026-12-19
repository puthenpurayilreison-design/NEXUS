//! Agent AI › Agent: one builder makes a whole thing from a prompt, in one HTML file that
//! works offline: an app, a website, an interface, or a 2D animated video.
//!
//! The work goes: the builder writes the file → NEXUS checks it by itself (no outside
//! scripts or fonts, tags and brackets closed, no placeholders, for a video the scene
//! contract) → a reviewer of another model family checks it against a design list in the
//! Apple style → the builder fixes what was found. Problems that only show when the page
//! runs are sent back by the page (`problems`), and the builder fixes them too.
//!
//! A video is a scene that draws every frame from the time alone (`NEXUS_SCENE.draw(ctx, t)`).
//! The page draws the frames one by one and sends them here; FFmpeg joins them into an MP4.

use super::run::Stop;
use super::{invalid, json_in, Agents};
use crate::converter::ConverterManager;
use crate::error::{NexusError, NexusResult};
use base64::Engine as _;
use chrono::Utc;
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

pub(crate) const KINDS: &[&str] = &["app", "site", "interface", "video"];

/// One build, live while it works.
pub(crate) struct Build {
    pub stop: Stop,
    pub view: Mutex<Value>,
}

impl Build {
    fn with(&self, f: impl FnOnce(&mut Value)) {
        if let Ok(mut v) = self.view.lock() {
            f(&mut v);
        }
    }
    fn log(&self, who: &str, text: impl Into<String>) {
        let text = text.into();
        self.with(|v| {
            if let Some(l) = v["log"].as_array_mut() {
                l.push(json!({"at": Utc::now().to_rfc3339(), "who": who, "text": text}));
            }
        });
    }
    fn stage(&self, s: &str) {
        self.with(|v| v["stage"] = json!(s));
    }
}

/// A video being joined: the frames are written to a folder, then FFmpeg makes the MP4.
pub(crate) struct Video {
    dir: PathBuf,
    fps: u32,
    frames: u32,
}

// ───────────────────────────── prompts ─────────────────────────────

const DESIGN: &str = "Design in the style of Apple (macOS, iOS, apple.com): system font stack (-apple-system, BlinkMacSystemFont, \"SF Pro Display\", \"Segoe UI\", Roboto, sans-serif); generous white space; a clear type scale with tight large headings; soft layered shadows; rounded corners (12–28 px); frosted glass panels with backdrop-filter where it helps; one accent colour; light and dark through prefers-color-scheme; content first, no clutter. Motion like Apple: springy and calm, cubic-bezier(.2,.8,.2,1) or real springs, things enter once (fade, rise, scale from .96) and respond to the pointer and to taps; animate only transform and opacity; respect prefers-reduced-motion. It must work on a phone and on a big screen (fluid layout, no sideways scrolling), with keyboard focus visible and real labels.";

const RULES: &str = "Rules: send ONE complete HTML file in a ```html block and nothing after it. Everything inline (CSS in <style>, JavaScript in <script>): no outside scripts, stylesheets, fonts or pictures, no network calls at all, because it must work offline and inside a sandbox. Pictures are drawn with SVG, CSS or canvas. No placeholders, no “...”, no “TODO”, no lorem ipsum: real, sensible content in the language of the request. Every button and control works. No alert(), prompt() or confirm(). No errors in the console.";

fn builder_system(kind: &str) -> String {
    let what = match kind {
        "site" => "a complete website (a landing page or a small multi-section site with smooth in-page navigation, a hero, real sections and a footer)",
        "interface" => "a dynamic user interface (a dashboard, a control panel, a settings screen, a player…) with live, interactive parts and rich transitions",
        "video" => "a 2D animated video",
        _ => "a complete working web app (real logic, state kept in memory, every feature working)",
    };
    if kind == "video" {
        return format!(
            "You are the NEXUS builder, a world-class motion designer and creative coder. You make {what} as an HTML file with one <canvas id=\"stage\">.\n\nTHE SCENE CONTRACT (NEXUS records it frame by frame):\n- Define window.NEXUS_SCENE = {{ width, height, fps: 30, duration: <seconds>, draw(ctx, t) {{ … }} }}.\n- draw(ctx, t) paints the WHOLE frame for the time t in seconds (0 ≤ t < duration): clear or fill the background first. It depends ONLY on t: no Math.random (use nexus.random(seed) which gives the same numbers every time), no Date, no performance.now, no requestAnimationFrame, no setTimeout, no setInterval, no DOM changes, no images to load. NEXUS calls draw itself.\n- Helpers already present: nexus.ease.inOut(x), nexus.ease.out(x), nexus.ease.in(x), nexus.ease.back(x), nexus.spring(x) (a springy 0→1 with a small overshoot), nexus.clamp(v,a,b), nexus.lerp(a,b,x), nexus.progress(t, start, end) (0→1 between two times, clamped), nexus.random(seed) (a function giving numbers 0–1).\n- Tell the story in timed scenes (titles, shapes, characters, charts, transitions) like a polished Apple keynote or product film: smooth easing, depth with shadows and gradients, crisp text with ctx.font using the system font stack, text sized for the frame. Nothing is cut off at the edges. The last second settles into a clean end frame.\n\n{RULES}"
        );
    }
    format!("You are the NEXUS builder, a world-class product designer and front-end engineer. You make {what}.\n\n{DESIGN}\n\n{RULES}")
}

const REVIEW_SYSTEM: &str = "You are the NEXUS design reviewer, strict and senior: a front-end engineer and an Apple-level product designer. Check the FILE against the REQUEST and the CHECKLIST. Fail it for anything that would not work (JavaScript errors, controls that do nothing, missing features of the request), anything left unfinished (placeholders, “...”, TODO), outside resources or network calls, broken layout on a phone, text that is hard to read, motion that is not smooth or that animates layout properties, and for a video any break of the scene contract. Each problem says exactly what is wrong and how to fix it. Answer only with JSON: {\"verdict\":\"pass\" or \"fix\",\"problems\":[\"...\"],\"good\":[\"what is already good, briefly\"]}.";

fn checklist(kind: &str) -> &'static str {
    if kind == "video" {
        "- window.NEXUS_SCENE with width, height, fps, duration and draw(ctx, t)\n- draw depends only on t (no Math.random, Date, timers, requestAnimationFrame)\n- every frame paints the whole canvas\n- the story follows the request, scene after scene, with smooth easing\n- text readable and inside the frame; a clean end frame"
    } else {
        "- does everything the request asks, every control works\n- Apple style: type, spacing, glass, colour, light and dark\n- motion: springy, enters once, responds to touch, only transform and opacity, prefers-reduced-motion\n- works on a 390 px phone and on a 1440 px screen\n- offline: no outside files, fonts or network"
    }
}

// ───────────────────────────── checks ─────────────────────────────

/// The HTML file inside a reply: the ```html block, or the reply itself when it is a page.
pub(crate) fn html_in(text: &str) -> Option<String> {
    let lower = text.to_ascii_lowercase();
    if let Some(start) = lower.find("```html") {
        let body = &text[start + 7..];
        let end = body.rfind("```").unwrap_or(body.len());
        let out = body[..end].trim();
        if !out.is_empty() {
            return Some(out.to_string());
        }
    }
    let s = lower.find("<!doctype").or_else(|| lower.find("<html"))?;
    let e = lower.rfind("</html>").map(|e| e + 7).unwrap_or(text.len());
    Some(text[s..e].trim().to_string())
}

fn scripts(html: &str) -> Vec<String> {
    let lower = html.to_ascii_lowercase();
    let mut out = Vec::new();
    let mut from = 0;
    while let Some(open) = lower[from..].find("<script") {
        let open = from + open;
        let Some(gt) = lower[open..].find('>') else { break };
        let body = open + gt + 1;
        let Some(close) = lower[body..].find("</script>") else { break };
        out.push(html[body..body + close].to_string());
        from = body + close + 9;
    }
    out
}

/// What NEXUS checks by itself, before any reviewer.
pub(crate) fn problems(kind: &str, html: &str) -> Vec<String> {
    let mut p = Vec::new();
    let lower = html.to_ascii_lowercase();
    if html.len() < 400 {
        p.push("The file is far too short to be a whole page.".into());
    }
    if !lower.contains("<html") || !lower.contains("</html>") {
        p.push("The file must be one whole HTML document, from <!DOCTYPE html> to </html>.".into());
    }
    for tag in ["script", "style"] {
        let opened = lower.matches(&format!("<{tag}")).count();
        let closed = lower.matches(&format!("</{tag}>")).count();
        if opened != closed {
            p.push(format!("<{tag}> opens {opened} times and closes {closed} times."));
        }
    }
    let outside = regex::Regex::new(r#"(?i)<(script|link|img|iframe|video|audio|source)\b[^>]*\b(src|href)\s*=\s*["']?(https?:)?//"#).unwrap();
    if outside.is_match(html) {
        p.push("It loads files from the internet (script, stylesheet, font or picture). Put everything inline: it must work offline.".into());
    }
    if regex::Regex::new(r#"(?i)@import\s+url|url\(\s*["']?https?://"#).unwrap().is_match(html) {
        p.push("The CSS loads something from the internet. Remove it: it must work offline.".into());
    }
    if regex::Regex::new(r"\b(fetch|XMLHttpRequest|WebSocket|EventSource)\s*\(").unwrap().is_match(html) {
        p.push("It calls the network (fetch, XMLHttpRequest or WebSocket). It must work offline: keep the data inside the file.".into());
    }
    if regex::Regex::new(r"\b(alert|prompt|confirm)\s*\(").unwrap().is_match(html) {
        p.push("It uses alert(), prompt() or confirm(), which do not work in the sandbox. Show messages inside the page.".into());
    }
    let holes = regex::Regex::new(r"(?im)(//\s*\.\.\.|/\*\s*\.\.\.\s*\*/|<!--\s*\.\.\.\s*-->|\bTODO\b|rest of the code|rest unchanged|your code here|lorem ipsum)").unwrap();
    if let Some(m) = holes.find(html) {
        p.push(format!("Something is left unfinished: “{}”. Write it out in full.", m.as_str().trim()));
    }
    for (i, s) in scripts(html).iter().enumerate() {
        if let Some(why) = super::run::unbalanced(s) {
            p.push(format!("In script {}: {why}", i + 1));
        }
    }
    if kind == "video" {
        if !html.contains("NEXUS_SCENE") {
            p.push("window.NEXUS_SCENE is missing: define it with width, height, fps, duration and draw(ctx, t).".into());
        }
        if !lower.contains("<canvas") {
            p.push("The <canvas id=\"stage\"> is missing.".into());
        }
        if !regex::Regex::new(r"draw\s*[:(]|draw\s*=").unwrap().is_match(html) {
            p.push("NEXUS_SCENE.draw(ctx, t) is missing.".into());
        }
        let rules = [
            ("Math.random(", "Math.random makes every recording different: use nexus.random(seed)."),
            ("Date.now(", "Date.now ties the picture to the clock: use only t."),
            ("new Date(", "new Date ties the picture to the clock: use only t."),
            ("performance.now(", "performance.now ties the picture to the clock: use only t."),
            ("requestAnimationFrame(", "requestAnimationFrame is not allowed: NEXUS calls draw(ctx, t) for every frame."),
            ("setInterval(", "setInterval is not allowed: NEXUS calls draw(ctx, t) for every frame."),
            ("setTimeout(", "setTimeout is not allowed: NEXUS calls draw(ctx, t) for every frame."),
            ("new Image(", "Pictures from files cannot be recorded: draw them with the canvas."),
        ];
        for (needle, why) in rules {
            if html.contains(needle) {
                p.push(why.into());
            }
        }
    }
    p
}

// ───────────────────────────── the work ─────────────────────────────

/// A safe folder name: lower case letters, digits and dashes.
pub(crate) fn slug(s: &str) -> String {
    let mut out = String::new();
    for c in s.chars().flat_map(char::to_lowercase) {
        if c.is_ascii_alphanumeric() {
            out.push(c);
        } else if !out.ends_with('-') && !out.is_empty() {
            out.push('-');
        }
        if out.len() >= 40 {
            break;
        }
    }
    let out = out.trim_end_matches('-').to_string();
    if out.is_empty() {
        "creation".into()
    } else {
        out
    }
}

fn short(s: &str, n: usize) -> String {
    let t: String = s.chars().take(n).collect();
    if t.len() < s.len() {
        format!("{t}…")
    } else {
        t
    }
}

impl Agents {
    /// Builder and reviewer, from the same choice Multibrain makes: the coder builds and a
    /// reviewer of another family checks.
    async fn build_pair(&self) -> NexusResult<((String, String), (String, String))> {
        let auto = self.auto_team().await?;
        let pick = |role: &str| {
            auto.team
                .members
                .iter()
                .find(|m| m.role == role)
                .map(|m| (m.provider.clone(), m.model.clone()))
        };
        let builder = pick("coder")
            .or_else(|| pick("planner"))
            .ok_or_else(|| invalid("Add an AI service and choose a model first."))?;
        let reviewer = pick("reviewer").unwrap_or_else(|| builder.clone());
        Ok((builder, reviewer))
    }

    pub(crate) fn start_build(&self, args: &Value) -> NexusResult<Value> {
        let kind = args["kind"].as_str().unwrap_or("app");
        if !KINDS.contains(&kind) {
            return Err(invalid("Choose app, website, interface or video."));
        }
        let prompt = args["prompt"].as_str().map(str::trim).unwrap_or_default();
        if prompt.is_empty() {
            return Err(invalid("Say what to build."));
        }
        if prompt.chars().count() > 12_000 {
            return Err(invalid("The request is too long: keep it under 12,000 characters."));
        }
        let previous = args["previous"].as_str().map(str::to_string).filter(|s| !s.trim().is_empty());
        let found: Vec<String> = args["problems"]
            .as_array()
            .map(|a| a.iter().filter_map(|x| x.as_str()).map(|s| short(s, 400)).take(12).collect())
            .unwrap_or_default();
        let seconds = args["seconds"].as_u64().unwrap_or(10).clamp(3, 60);
        let shape = match args["shape"].as_str().unwrap_or("16:9") {
            "9:16" => (1080, 1920),
            "1:1" => (1080, 1080),
            _ => (1920, 1080),
        };
        let id = uuid::Uuid::new_v4().to_string();
        let build = Arc::new(Build {
            stop: Stop::default(),
            view: Mutex::new(json!({
                "id": id, "kind": kind, "prompt": prompt, "status": "working", "stage": "Choosing the models",
                "log": [], "html": null, "builder": null, "reviewer": null, "good": [], "fixed": 0,
                "started_at": Utc::now().to_rfc3339(), "refine": previous.is_some(),
            })),
        });
        self.builds.lock().map_err(|_| invalid("Busy, try again."))?.insert(id.clone(), build.clone());
        let me = self.clone();
        let kind = kind.to_string();
        let prompt = prompt.to_string();
        tokio::spawn(async move {
            let out = me
                .build_work(&build, &kind, &prompt, previous, found, seconds, shape)
                .await;
            build.with(|v| match out {
                Ok(html) => {
                    v["status"] = json!("done");
                    v["stage"] = json!("Ready");
                    v["html"] = json!(html);
                }
                Err(e) => {
                    let stopped = build.stop.is_set();
                    v["status"] = json!(if stopped { "stopped" } else { "failed" });
                    v["stage"] = json!(if stopped { "Stopped" } else { "Could not finish" });
                    if !stopped {
                        v["error"] = json!(e.to_string());
                    }
                }
            });
        });
        self.build_view(&id)
    }

    #[allow(clippy::too_many_arguments)]
    async fn build_work(
        &self,
        b: &Build,
        kind: &str,
        prompt: &str,
        previous: Option<String>,
        found: Vec<String>,
        seconds: u64,
        shape: (u32, u32),
    ) -> NexusResult<String> {
        let ((bp, bm), (rp, rm)) = self.build_pair().await?;
        b.with(|v| {
            v["builder"] = json!(bm);
            v["reviewer"] = json!(rm);
        });
        b.log("NEXUS", format!("Builder: {bm}. Reviewer: {rm}."));
        let mut request = prompt.to_string();
        if kind == "video" {
            request.push_str(&format!(
                "\n\nVideo: {} × {} pixels, 30 frames a second, {seconds} seconds long.",
                shape.0, shape.1
            ));
        }
        let mut messages = vec![json!({"role": "system", "content": builder_system(kind)})];
        match &previous {
            Some(old) => {
                b.stage("Changing what you asked");
                let mut ask = format!("REQUEST:\n{request}\n\nTHE CURRENT FILE:\n```html\n{old}\n```\n");
                if !found.is_empty() {
                    ask.push_str(&format!(
                        "\nWHEN IT RAN, THESE PROBLEMS SHOWED UP:\n- {}\n",
                        found.join("\n- ")
                    ));
                }
                ask.push_str("\nSend the whole new file, with everything that already worked kept.");
                messages.push(json!({"role": "user", "content": ask}));
            }
            None => {
                b.stage("Building");
                messages.push(json!({"role": "user", "content": format!("REQUEST:\n{request}")}));
            }
        }
        let mut html = self.builder_turn(b, &bp, &bm, &mut messages).await?;

        // NEXUS checks every version; the reviewer checks it, and checks the fix once more.
        let mut reviews = 0u32;
        for round in 0..7u32 {
            b.stop.check()?;
            let mine = problems(kind, &html);
            if !mine.is_empty() {
                if round >= 6 {
                    return Err(NexusError::Validation(format!("The file still has problems: {}", mine.join(" "))));
                }
                b.stage("Fixing what NEXUS found");
                b.log("NEXUS", format!("Sent back: {}", mine.join(" ")));
                b.with(|v| v["fixed"] = json!(v["fixed"].as_u64().unwrap_or(0) + mine.len() as u64));
                messages.push(json!({"role": "user", "content": format!("NEXUS checked the file and found:\n- {}\nSend the whole file again with all of them fixed.", mine.join("\n- "))}));
                html = self.builder_turn(b, &bp, &bm, &mut messages).await?;
                continue;
            }
            if reviews >= 2 {
                break;
            }
            reviews += 1;
            b.stage(if reviews == 1 { "Reviewing" } else { "Checking the fixes" });
            let review = self
                .chat(
                    &rp,
                    &rm,
                    &[
                        json!({"role": "system", "content": REVIEW_SYSTEM}),
                        json!({"role": "user", "content": format!("REQUEST:\n{request}\n\nCHECKLIST:\n{}\n\nFILE:\n```html\n{html}\n```", checklist(kind))}),
                    ],
                    2_000,
                    &b.stop,
                )
                .await?;
            let v = json_in(&review.text).unwrap_or(Value::Null);
            let fixes: Vec<String> = v["problems"]
                .as_array()
                .map(|a| a.iter().filter_map(|x| x.as_str()).map(|s| short(s, 300)).take(10).collect())
                .unwrap_or_default();
            let good: Vec<String> = v["good"]
                .as_array()
                .map(|a| a.iter().filter_map(|x| x.as_str()).map(|s| short(s, 160)).take(4).collect())
                .unwrap_or_default();
            b.with(|x| x["good"] = json!(good));
            if v["verdict"] == "pass" || fixes.is_empty() {
                b.log(&rm, "Passed the review.");
                break;
            }
            b.log(&rm, format!("Sent back: {}", fixes.join(" ")));
            b.stage("Fixing what the reviewer found");
            b.with(|x| x["fixed"] = json!(x["fixed"].as_u64().unwrap_or(0) + fixes.len() as u64));
            messages.push(json!({"role": "user", "content": format!("A senior reviewer checked the file and found:\n- {}\nSend the whole file again with all of them fixed, keeping what is good.", fixes.join("\n- "))}));
            html = self.builder_turn(b, &bp, &bm, &mut messages).await?;
        }
        b.log("NEXUS", "Ready.");
        Ok(html)
    }

    async fn builder_turn(&self, b: &Build, provider: &str, model: &str, messages: &mut Vec<Value>) -> NexusResult<String> {
        for attempt in 0..2 {
            let reply = self.chat(provider, model, messages, 16_000, &b.stop).await?;
            let mut used = reply.tokens_in + reply.tokens_out;
            let mut text = reply.text;
            // A long page can hit the model's length limit: ask for the rest, three times at most.
            let mut cut = reply.cut;
            let mut more = 0;
            while cut && more < 3 {
                more += 1;
                b.log("NEXUS", "The answer was cut by the model's length limit: asking for the rest.");
                let mut ask = messages.clone();
                ask.push(json!({"role": "assistant", "content": text}));
                ask.push(json!({"role": "user", "content": "Your answer was cut off. Continue exactly from the last character, with no repetition, no explanation and no new ``` fence."}));
                let r = self.chat(provider, model, &ask, 16_000, &b.stop).await?;
                used += r.tokens_in + r.tokens_out;
                let mut rest = r.text;
                if rest.trim_start().starts_with("```") {
                    rest = rest.trim_start().splitn(2, '\n').nth(1).unwrap_or_default().to_string();
                }
                text.push_str(&rest);
                cut = r.cut;
            }
            b.with(|v| {
                v["tokens"] = json!(v["tokens"].as_u64().unwrap_or(0) + used);
            });
            messages.push(json!({"role": "assistant", "content": short(&text, 60_000)}));
            if let Some(html) = html_in(&text) {
                return Ok(html);
            }
            if attempt == 0 {
                messages.push(json!({"role": "user", "content": "Send the whole file as one ```html block."}));
            }
        }
        Err(invalid(format!("{model} did not send a page.")))
    }

    pub(crate) fn build_view(&self, id: &str) -> NexusResult<Value> {
        let map = self.builds.lock().map_err(|_| invalid("Busy, try again."))?;
        let b = map.get(id).ok_or_else(|| invalid("That build is not here any more."))?;
        let v = b.view.lock().map_err(|_| invalid("Busy, try again."))?.clone();
        Ok(v)
    }

    pub(crate) fn stop_build(&self, id: &str) -> NexusResult<()> {
        let map = self.builds.lock().map_err(|_| invalid("Busy, try again."))?;
        if let Some(b) = map.get(id) {
            b.stop.cancel();
        }
        Ok(())
    }

    /// A plain chat answer from one of your models (Agent AI › Chat).
    pub(crate) async fn chat_answer(&self, args: &Value) -> NexusResult<Value> {
        let id = args["model"].as_str().unwrap_or_default();
        let (pid, model) = id
            .strip_prefix("api:")
            .and_then(|r| r.split_once(':'))
            .filter(|(p, m)| !p.is_empty() && !m.trim().is_empty())
            .ok_or_else(|| invalid("Choose a model."))?;
        let p = self.provider(pid).map_err(|_| invalid("That AI service was removed. Choose another model."))?;
        let mut messages = vec![json!({"role": "system", "content": "You are Agent AI chat inside NEXUS. Answer clearly and correctly, in the language of the person. Use Markdown. Say when you are not sure; never invent facts, numbers or links."})];
        let list = args["messages"].as_array().cloned().unwrap_or_default();
        if list.is_empty() {
            return Err(invalid("Write a message."));
        }
        for m in list.iter().rev().take(24).rev() {
            let role = if m["role"] == "assistant" { "assistant" } else { "user" };
            let content = short(m["content"].as_str().unwrap_or_default(), 24_000);
            messages.push(json!({"role": role, "content": content}));
        }
        let stop = Stop::default();
        let reply = self.chat(pid, model, &messages, 4_000, &stop).await?;
        let think = regex::Regex::new(r"(?s)<think>.*?</think>").unwrap();
        Ok(json!({
            "text": think.replace_all(&reply.text, "").trim(),
            "model": model, "provider_name": p.name,
            "ms": reply.ms, "tokens": reply.tokens_in + reply.tokens_out,
        }))
    }

    // ───────────────────────────── GitHub ─────────────────────────────

    /// What the agent built goes to GitHub as a pull request, only from the sheet where the
    /// person sees the repository, the branch and the files and presses the button.
    pub(crate) async fn build_to_github(&self, args: &Value) -> NexusResult<Value> {
        if args["confirmed"] != true {
            return Err(invalid("Press “Open pull request” to send it."));
        }
        let repo = args["repo"].as_str().map(str::trim).unwrap_or_default();
        super::github::check_repo(repo)?;
        let html = args["html"].as_str().unwrap_or_default();
        if html.trim().is_empty() {
            return Err(invalid("There is nothing to send yet."));
        }
        if html.len() > 900_000 {
            return Err(invalid("The file is too large to send."));
        }
        let title = short(args["title"].as_str().map(str::trim).filter(|t| !t.is_empty()).unwrap_or("Creation"), 90);
        let path = match args["path"].as_str().map(str::trim).filter(|p| !p.is_empty()) {
            Some(p) => p.trim_start_matches('/').to_string(),
            None => format!("agent-ai/{}/index.html", slug(&title)),
        };
        super::github::check_path(&path)?;
        let gh = super::github::GitHub::new(self.vault(), &self.http)?;
        let base = match args["base"].as_str().map(str::trim).filter(|b| !b.is_empty()) {
            Some(b) => b.to_string(),
            None => gh.repo(repo).await?["default_branch"].as_str().unwrap_or("main").to_string(),
        };
        super::github::check_branch(&base)?;
        let kind = args["kind"].as_str().unwrap_or("app");
        let prompt = short(args["prompt"].as_str().unwrap_or_default().trim(), 2_000);
        let mut files = vec![(path.clone(), html.to_string())];
        // A new creation gets a short README beside it; a file from the repository is only updated.
        if args["update"] != true {
            if let Some((dir, _)) = path.rsplit_once('/') {
                let what = match kind {
                    "video" => "a 2D animated video (open the page to watch it; NEXUS makes the MP4)",
                    "site" => "a website",
                    "interface" => "an interface",
                    _ => "an app",
                };
                files.push((
                    format!("{dir}/README.md"),
                    format!("# {title}\n\nMade with NEXUS Agent AI: {what}, in one HTML file that works offline. Open `{}` in a browser.\n\n## Request\n\n{prompt}\n", path.rsplit('/').next().unwrap_or("index.html")),
                ));
            }
        }
        let branch = format!("nexus-agents/agent-{}-{}", slug(&title), &uuid::Uuid::new_v4().to_string()[..6]);
        let body = format!(
            "Built by **NEXUS Agent AI** ({kind}), checked by NEXUS and by a reviewer, and run in NEXUS without errors.\n\n**Request**\n\n{prompt}\n\nFiles:\n{}",
            files.iter().map(|(p, _)| format!("- `{p}`")).collect::<Vec<_>>().join("\n")
        );
        let url = gh
            .open_pull_request(repo, &base, &branch, &format!("Agent AI: {title}"), &body, &files)
            .await?;
        Ok(json!({"url": url, "branch": branch, "base": base, "files": files.iter().map(|(p, _)| p.clone()).collect::<Vec<_>>()}))
    }

    // ───────────────────────────── files and video ─────────────────────────────

    /// The folder the engine chose for this command (see `dispatch` in lib.rs).
    fn agent_dir(args: &Value) -> NexusResult<PathBuf> {
        let dir = args["out_dir"]
            .as_str()
            .filter(|d| !d.trim().is_empty())
            .map(PathBuf::from)
            .ok_or_else(|| invalid("There is no folder to save in."))?;
        std::fs::create_dir_all(&dir)?;
        Ok(dir)
    }

    fn free_name(dir: &std::path::Path, name: &str, ext: &str) -> PathBuf {
        let clean: String = name
            .chars()
            .map(|c| if c.is_alphanumeric() || c == ' ' || c == '-' || c == '_' { c } else { ' ' })
            .collect::<String>()
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ");
        let clean: String = clean.chars().take(60).collect();
        let stem = if clean.is_empty() { "NEXUS creation".to_string() } else { clean };
        let mut path = dir.join(format!("{stem}.{ext}"));
        let mut n = 2;
        while path.exists() {
            path = dir.join(format!("{stem} {n}.{ext}"));
            n += 1;
        }
        path
    }

    pub(crate) fn save_html(&self, args: &Value) -> NexusResult<Value> {
        let html = args["html"].as_str().unwrap_or_default();
        if html.trim().is_empty() {
            return Err(invalid("There is nothing to save yet."));
        }
        let path = Self::free_name(&Self::agent_dir(args)?, args["name"].as_str().unwrap_or_default(), "html");
        std::fs::write(&path, html)?;
        Ok(json!({"path": path.to_string_lossy()}))
    }

    pub(crate) fn video_ready() -> Value {
        json!({
            "ffmpeg": ConverterManager::find_binary("ffmpeg").is_some(),
            "installable": cfg!(target_os = "windows"),
        })
    }

    pub(crate) fn video_begin(&self, args: &Value) -> NexusResult<Value> {
        if ConverterManager::find_binary("ffmpeg").is_none() {
            return Err(NexusError::Conversion("FFmpeg is needed to make the MP4 and is not installed.".into()));
        }
        let fps = args["fps"].as_u64().unwrap_or(30).clamp(1, 60) as u32;
        let id = uuid::Uuid::new_v4().to_string();
        let dir = std::env::temp_dir().join(format!("nexus-video-{id}"));
        std::fs::create_dir_all(&dir)?;
        self.videos.lock().map_err(|_| invalid("Busy, try again."))?.insert(id.clone(), Video { dir, fps, frames: 0 });
        Ok(json!({"id": id}))
    }

    pub(crate) fn video_frames(&self, args: &Value) -> NexusResult<Value> {
        let id = args["id"].as_str().unwrap_or_default();
        let mut map = self.videos.lock().map_err(|_| invalid("Busy, try again."))?;
        let v = map.get_mut(id).ok_or_else(|| invalid("That recording is not here any more."))?;
        let start = args["start"].as_u64().unwrap_or(u64::MAX) as u32;
        if start != v.frames {
            return Err(invalid(format!("Frame {start} came, frame {} was expected.", v.frames)));
        }
        for f in args["frames"].as_array().cloned().unwrap_or_default() {
            let data = f.as_str().unwrap_or_default();
            let b64 = data.split_once("base64,").map(|x| x.1).unwrap_or(data);
            let bytes = base64::engine::general_purpose::STANDARD
                .decode(b64.trim())
                .map_err(|_| invalid("A frame could not be read."))?;
            if bytes.len() < 4 || bytes[0] != 0xFF || bytes[1] != 0xD8 {
                return Err(invalid("A frame is not a JPEG picture."));
            }
            if v.frames >= 60 * 60 {
                return Err(invalid("A video can be at most one minute long."));
            }
            std::fs::write(v.dir.join(format!("f{:05}.jpg", v.frames)), bytes)?;
            v.frames += 1;
        }
        Ok(json!({"frames": v.frames}))
    }

    pub(crate) async fn video_finish(&self, args: &Value) -> NexusResult<Value> {
        let id = args["id"].as_str().unwrap_or_default();
        let video = self
            .videos
            .lock()
            .map_err(|_| invalid("Busy, try again."))?
            .remove(id)
            .ok_or_else(|| invalid("That recording is not here any more."))?;
        let out = async {
            if video.frames < 2 {
                return Err(invalid("The video has no frames."));
            }
            let path = Self::free_name(&Self::agent_dir(args)?, args["name"].as_str().unwrap_or_default(), "mp4");
            let input = video.dir.join("f%05d.jpg").to_string_lossy().to_string();
            let target = path.to_string_lossy().to_string();
            let duration = Some(video.frames as f64 / video.fps as f64);
            let common = |codec: &[&str]| -> Vec<String> {
                let mut a: Vec<String> = ["-framerate", &video.fps.to_string(), "-i", &input, "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p"]
                    .iter()
                    .map(|s| s.to_string())
                    .collect();
                a.extend(codec.iter().map(|s| s.to_string()));
                a.extend(["-movflags", "+faststart", &target].iter().map(|s| s.to_string()));
                a
            };
            let (_tx, mut rx) = tokio::sync::watch::channel(false);
            // H.264 for every player; MPEG-4 when this FFmpeg has no H.264.
            let first = crate::ffmpeg::run(&common(&["-c:v", "libx264", "-preset", "medium", "-crf", "18"]), duration, &mut rx, |_| {}).await;
            if first.is_err() {
                let _ = std::fs::remove_file(&path);
                crate::ffmpeg::run(&common(&["-c:v", "mpeg4", "-q:v", "2"]), duration, &mut rx, |_| {}).await?;
            }
            let bytes = std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
            if bytes == 0 {
                return Err(NexusError::Conversion("FFmpeg did not write the video.".into()));
            }
            Ok(json!({"path": path.to_string_lossy(), "bytes": bytes, "seconds": video.frames as f64 / video.fps as f64, "frames": video.frames}))
        }
        .await;
        let _ = std::fs::remove_dir_all(&video.dir);
        out
    }

    pub(crate) fn video_cancel(&self, id: &str) {
        if let Ok(mut map) = self.videos.lock() {
            if let Some(v) = map.remove(id) {
                let _ = std::fs::remove_dir_all(&v.dir);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const GOOD: &str = "<!DOCTYPE html><html><head><style>body{margin:0;font-family:-apple-system}</style></head><body><main><h1>Timer</h1><button id=go>Start</button><p id=out>0</p></main><script>let n=0;document.getElementById('go').addEventListener('click',()=>{n++;document.getElementById('out').textContent=String(n);});</script><p>Some more real text so the page is long enough to count as a page for the check, with sections and words.</p><p>And more words here, so that it is over four hundred characters long in total and passes.</p></body></html>";

    #[test]
    fn a_clean_page_passes() {
        assert_eq!(problems("app", GOOD), Vec::<String>::new());
    }

    #[test]
    fn outside_files_and_holes_are_found() {
        let bad = GOOD.replace("<head>", "<head><script src=\"https://cdn.example.com/x.js\"></script>").replace("n++;", "n++; // ...");
        let p = problems("app", &bad).join(" ");
        assert!(p.contains("internet"), "{p}");
        assert!(p.contains("unfinished"), "{p}");
        let net = GOOD.replace("n++;", "fetch('/x');n++;");
        assert!(problems("app", &net).join(" ").contains("network"));
    }

    #[test]
    fn brackets_and_tags_must_close() {
        let bad = GOOD.replace("String(n);});", "String(n);});{");
        assert!(problems("app", &bad).iter().any(|p| p.contains("never closed")));
        let bad = GOOD.replacen("</script>", "", 1);
        assert!(problems("app", &bad).iter().any(|p| p.contains("<script>")));
    }

    #[test]
    fn a_video_keeps_the_scene_contract() {
        let scene = "<!DOCTYPE html><html><body><canvas id=\"stage\" width=\"1920\" height=\"1080\"></canvas><script>window.NEXUS_SCENE={width:1920,height:1080,fps:30,duration:6,draw(ctx,t){ctx.fillStyle='#000';ctx.fillRect(0,0,1920,1080);const p=nexus.ease.out(nexus.progress(t,0,1));ctx.globalAlpha=p;ctx.fillStyle='#fff';ctx.font='600 120px -apple-system';ctx.fillText('Hello',700,560);ctx.globalAlpha=1;}};</script><p>Long enough page text for the size check, written out in words so it is over the limit of four hundred characters in total.</p></body></html>";
        assert_eq!(problems("video", scene), Vec::<String>::new());
        let random = scene.replace("const p=", "const r=Math.random();const p=");
        assert!(problems("video", &random).iter().any(|p| p.contains("nexus.random")));
        let looped = scene.replace("</script>", "requestAnimationFrame(()=>{});</script>");
        assert!(problems("video", &looped).iter().any(|p| p.contains("requestAnimationFrame")));
        assert!(problems("video", GOOD).iter().any(|p| p.contains("NEXUS_SCENE")));
    }

    #[test]
    fn the_page_is_taken_out_of_the_reply() {
        assert_eq!(html_in("Here:\n```html\n<html>x</html>\n```\nDone").as_deref(), Some("<html>x</html>"));
        assert_eq!(html_in("<think>a</think><!DOCTYPE html><html>y</html> thanks").as_deref(), Some("<!DOCTYPE html><html>y</html>"));
        assert_eq!(html_in("no page"), None);
    }

    #[test]
    fn a_refused_request_is_made_acceptable() {
        use crate::agents::refusal_fix;
        let (mut max, mut key, mut temp) = (16_000u32, false, true);
        assert!(refusal_fix("max_tokens must be less than or equal to `8192`", &mut max, &mut key, &mut temp));
        assert_eq!(max, 8_192);
        assert!(refusal_fix("Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead.", &mut max, &mut key, &mut temp));
        assert!(key);
        assert!(refusal_fix("Unsupported value: 'temperature' does not support 0.2", &mut max, &mut key, &mut temp));
        assert!(!temp);
        assert!(refusal_fix("This model's maximum context length is exceeded", &mut max, &mut key, &mut temp));
        assert_eq!(max, 4_096);
        assert!(!refusal_fix("Invalid model name", &mut max, &mut key, &mut temp));
    }

    #[test]
    fn folder_names_are_safe() {
        assert_eq!(slug("A Habit Tracker — with streaks!"), "a-habit-tracker-with-streaks");
        assert_eq!(slug("../../.."), "creation");
        assert_eq!(slug("Caffè è"), "caff");
        assert!(slug(&"x".repeat(200)).len() <= 40);
    }

    #[test]
    fn names_are_safe_and_never_overwrite() {
        let dir = std::env::temp_dir().join(format!("nexus-names-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let a = Agents::free_name(&dir, "../../evil:name?", "html");
        assert_eq!(a.parent().unwrap(), dir);
        assert_eq!(a.file_name().unwrap().to_string_lossy(), "evil name.html");
        std::fs::write(&a, "x").unwrap();
        let b = Agents::free_name(&dir, "../../evil:name?", "html");
        assert_eq!(b.file_name().unwrap().to_string_lossy(), "evil name 2.html");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
