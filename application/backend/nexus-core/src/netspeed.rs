//! PC Analyzer › Speed › Internet: how fast the line is down and up, how quickly it answers, and how quickly it still answers while it is full.
//! Pieces of nothing are fetched from Cloudflare's nearest place and sent back to it, only when the button is pressed; nothing else is told.
use crate::db::Database;
use crate::error::{NexusError, NexusResult};
use bytes::Bytes;
use chrono::Utc;
use futures_util::StreamExt;
use reqwest::{Client, header};
use rusqlite::params;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Run {
    pub id: String,
    pub at: String,
    /// Megabits in a second, as the contract of the line counts them.
    pub down: f64,
    pub up: f64,
    /// Milliseconds until an answer comes, by how much that changes, and the same while the line is full.
    pub ping: f64,
    pub jitter: f64,
    pub busy: Option<f64>,
    pub bytes: u64,
    /// The three letters of the airport next to the place that answered.
    pub place: String,
    pub light: bool,
    /// Both curves in few points, to look at again later.
    pub down_curve: Vec<f64>,
    pub up_curve: Vec<f64>,
}
#[derive(Debug, Clone, Default, Serialize)]
pub struct Now {
    pub running: bool,
    /// `answer`, `down`, `up`, or nothing.
    pub phase: &'static str,
    /// Ten looks in a second at the speed of the last moment.
    pub down: Vec<f64>,
    pub up: Vec<f64>,
    pub ping: Option<f64>,
    pub bytes: u64,
    pub place: String,
    pub error: Option<String>,
    pub run: Option<Run>,
}
/// How long and how much, for one direction.
#[derive(Clone, Copy)]
struct Plan {
    pings: usize,
    lanes: usize,
    piece: u64,
    most: u64,
    time: Duration,
    /// The line needs a moment to come up to speed: that does not count.
    warm: Duration,
}
const MB: u64 = 1_000_000;
const FULL: [Plan; 2] = [
    Plan { pings: 14, lanes: 6, piece: 25 * MB, most: 900 * MB, time: Duration::from_millis(8000), warm: Duration::from_millis(2000) },
    Plan { pings: 0, lanes: 6, piece: 25 * MB, most: 600 * MB, time: Duration::from_millis(8000), warm: Duration::from_millis(2200) },
];
/// For a phone that shares its line: twenty megabytes at most, and a rougher answer.
const LIGHT: [Plan; 2] = [
    Plan { pings: 8, lanes: 3, piece: 2 * MB, most: 13 * MB, time: Duration::from_millis(5000), warm: Duration::from_millis(500) },
    Plan { pings: 0, lanes: 3, piece: MB, most: 6 * MB, time: Duration::from_millis(5000), warm: Duration::from_millis(500) },
];
/// Kept for looking back.
const KEPT: i64 = 200;

fn server() -> String {
    // Only a program built for tests listens to this.
    #[cfg(debug_assertions)]
    if let Ok(v) = std::env::var("NEXUS_SPEED_API") {
        return v;
    }
    "https://speed.cloudflare.com".into()
}
fn no(e: reqwest::Error) -> NexusError {
    NexusError::Network(format!("The test could not go on: {}.", crate::error::net(&e)))
}
fn refused(code: u16) -> NexusError {
    NexusError::Network(if code == 429 { "Cloudflare wants a rest after so many tests. Try again in some minutes.".into() } else { format!("Cloudflare answered {code}. Try again later.") })
}
fn middle(l: &[f64]) -> Option<f64> {
    let mut l = l.to_vec();
    l.sort_by(f64::total_cmp);
    match l.len() { 0 => None, n if n % 2 == 1 => Some(l[n / 2]), n => Some((l[n / 2 - 1] + l[n / 2]) / 2.0) }
}
/// How long the server itself thought about it: that is not the line.
fn thought(h: &header::HeaderMap) -> f64 {
    let t = h.get("server-timing").and_then(|v| v.to_str().ok()).unwrap_or("");
    t.split(',').find(|p| p.trim().starts_with("cfRequestDuration")).and_then(|p| p.split("dur=").nth(1)).and_then(|d| d.split(';').next()?.trim().parse().ok()).unwrap_or(0.0)
}
fn place(h: &header::HeaderMap) -> Option<String> {
    let ray = h.get("cf-ray")?.to_str().ok()?.rsplit('-').next()?;
    (ray.len() == 3 && ray.bytes().all(|b| b.is_ascii_uppercase())).then(|| ray.to_string())
}
/// The middle speed of the part that counts, in megabits. `marks`: seconds since the start and bytes until then.
fn average(marks: &[(f64, u64)], warm: f64) -> f64 {
    let Some(&(end, all)) = marks.last() else { return 0.0 };
    // A test that ended early keeps at least its second half.
    let from = warm.min(end / 2.0);
    // From a moment that is long enough ago to say something: a very fast line fills a short test in a blink.
    let ago = |m: &&(f64, u64)| end - m.0 >= 0.05;
    let &(t, b) = marks.iter().filter(ago).find(|m| m.0 >= from).or_else(|| marks.iter().rev().find(ago)).unwrap_or(&marks[0]);
    if end - t < 0.05 { 0.0 } else { (all - b) as f64 * 8.0 / 1e6 / (end - t) }
}
/// The same curve with at most forty points.
fn fewer(l: &[f64]) -> Vec<f64> {
    let step = l.len().div_ceil(40).max(1);
    l.chunks(step).map(|c| round(c.iter().sum::<f64>() / c.len() as f64)).collect()
}
fn round(v: f64) -> f64 {
    let k = if v < 10.0 { 100.0 } else { 10.0 };
    (v * k).round() / k
}

#[derive(Clone)]
pub struct NetSpeed {
    db: Database,
    now: Arc<Mutex<Now>>,
    stop: Arc<AtomicBool>,
    base: Option<String>,
}

impl NetSpeed {
    pub fn new(db: Database) -> NexusResult<Self> {
        db.with_conn(|c| Ok(c.execute_batch("CREATE TABLE IF NOT EXISTS net_speed_runs(id TEXT PRIMARY KEY, at TEXT NOT NULL, run_json TEXT NOT NULL)")?))?;
        Ok(Self { db, now: Arc::default(), stop: Arc::default(), base: None })
    }
    pub fn now(&self) -> Now {
        self.now.lock().map(|n| n.clone()).unwrap_or_default()
    }
    fn note(&self, f: impl FnOnce(&mut Now)) {
        if let Ok(mut n) = self.now.lock() { f(&mut n); }
    }
    pub fn runs(&self) -> NexusResult<Vec<Run>> {
        self.db.with_conn(|c| {
            let mut q = c.prepare("SELECT run_json FROM net_speed_runs ORDER BY at DESC LIMIT ?1")?;
            let l = q.query_map([KEPT], |r| r.get::<_, String>(0))?.filter_map(|r| serde_json::from_str(&r.ok()?).ok()).collect();
            Ok(l)
        })
    }

    pub fn start(&self, light: bool) -> NexusResult<Now> {
        {
            let mut n = self.now.lock().map_err(|_| NexusError::Internal("The speed test is stuck.".into()))?;
            if n.running {
                return Ok(n.clone());
            }
            *n = Now { running: true, phase: "answer", ..Now::default() };
        }
        self.stop.store(false, Ordering::Relaxed);
        let me = self.clone();
        tokio::spawn(async move {
            let end = me.whole(if light { LIGHT } else { FULL }, light).await;
            let end = end.and_then(|r| {
                me.db.with_conn(|c| {
                    c.execute("INSERT INTO net_speed_runs(id, at, run_json) VALUES (?1, ?2, ?3)", params![r.id, r.at, serde_json::to_string(&r)?])?;
                    c.execute("DELETE FROM net_speed_runs WHERE id NOT IN (SELECT id FROM net_speed_runs ORDER BY at DESC LIMIT ?1)", [KEPT])?;
                    Ok(())
                })?;
                Ok(r)
            });
            me.note(|n| {
                n.running = false;
                n.phase = "";
                match end { Ok(r) => n.run = Some(r), Err(NexusError::Cancelled) => {} Err(e) => n.error = Some(match e { NexusError::Network(m) => m, e => e.to_string() }) }
            });
        });
        Ok(self.now())
    }

    async fn whole(&self, plan: [Plan; 2], light: bool) -> NexusResult<Run> {
        let base = self.base.clone().unwrap_or_else(server);
        // One connection for each lane: over a single one (HTTP/2) a line far away never gets full.
        let make = || crate::http().http1_only().user_agent(concat!("NEXUS/", env!("CARGO_PKG_VERSION"))).connect_timeout(Duration::from_secs(10)).read_timeout(Duration::from_secs(12)).build().map_err(no);
        let (quick, heavy) = (make()?, make()?);
        // The first answer also opens the connection, so it does not count.
        self.ping(&quick, &base).await?;
        let mut pings = vec![];
        for _ in 0..plan[0].pings {
            pings.push(self.ping(&quick, &base).await?);
            let m = middle(&pings);
            self.note(|n| n.ping = m);
        }
        let ping = middle(&pings).unwrap_or(0.0);
        let jitter = pings.windows(2).map(|w| (w[1] - w[0]).abs()).sum::<f64>() / (pings.len().max(2) - 1) as f64;
        let (down, busy) = self.flow(&heavy, &quick, &base, false, plan[0]).await?;
        let (up, _) = self.flow(&heavy, &quick, &base, true, plan[1]).await?;
        let n = self.now();
        Ok(Run { id: uuid::Uuid::new_v4().to_string(), at: Utc::now().to_rfc3339(), down: round(down), up: round(up), ping: round(ping), jitter: round(jitter), busy: busy.map(round), bytes: n.bytes, down_curve: fewer(&n.down), up_curve: fewer(&n.up), place: n.place, light })
    }

    async fn ping(&self, client: &Client, base: &str) -> NexusResult<f64> {
        if self.stop.load(Ordering::Relaxed) {
            return Err(NexusError::Cancelled);
        }
        let t = Instant::now();
        let r = client.get(format!("{base}/__down?bytes=0")).send().await.map_err(no)?;
        let ms = t.elapsed().as_secs_f64() * 1000.0;
        if !r.status().is_success() {
            return Err(refused(r.status().as_u16()));
        }
        let ms = (ms - thought(r.headers())).max(0.1);
        if let Some(p) = place(r.headers()) { self.note(|n| n.place = p); }
        let _ = r.bytes().await; // so that the connection is used again
        Ok(ms)
    }

    /// Fills the line in one direction and looks at it ten times a second.
    async fn flow(&self, heavy: &Client, quick: &Client, base: &str, up: bool, plan: Plan) -> NexusResult<(f64, Option<f64>)> {
        self.note(|n| n.phase = if up { "up" } else { "down" });
        let moved = Arc::new(AtomicU64::new(0));
        let mut lanes = tokio::task::JoinSet::new();
        for _ in 0..plan.lanes {
            let (client, base, moved) = (heavy.clone(), base.to_string(), moved.clone());
            lanes.spawn(async move { if up { sent(client, base, plan.piece, moved).await } else { fetched(client, base, plan.piece, moved).await } });
        }
        // While it is full: does a click still get an answer?
        let answers = Arc::new(Mutex::new(vec![]));
        let asking = (!up).then(|| {
            let (me, quick, base, answers) = (self.clone(), quick.clone(), base.to_string(), answers.clone());
            tokio::spawn(async move {
                tokio::time::sleep(plan.warm / 2).await;
                while let Ok(ms) = me.ping(&quick, &base).await {
                    if let Ok(mut a) = answers.lock() { a.push(ms); }
                    tokio::time::sleep(Duration::from_millis(350)).await;
                }
            })
        });
        let (started, before) = (Instant::now(), self.now().bytes);
        let mut marks = vec![(0.0, 0)];
        // Not at once: a few bytes in no time would be the fastest line of the world.
        let every = Duration::from_millis(25);
        let mut tick = tokio::time::interval_at(tokio::time::Instant::now() + every, every);
        tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        let (mut looks, mut last) = (0u32, 0);
        let end = loop {
            tokio::select! {
                _ = tick.tick() => {
                    let (t, b) = (started.elapsed().as_secs_f64(), moved.load(Ordering::Relaxed));
                    // A fast line moves megabytes between two looks: the end comes before the promise would be broken, not after.
                    let over = t >= plan.time.as_secs_f64() || b + (b - last) > plan.most;
                    (looks, last) = (looks + 1, b);
                    if looks % 4 == 0 || over {
                        marks.push((t, b));
                        // The last moment: calm enough to look at, quick enough to be true. What is sent counts in whole pieces, so it takes longer.
                        let &(t0, b0) = &marks[marks.len().saturating_sub(if up { 11 } else { 5 })];
                        let mbps = if t > t0 { (b - b0) as f64 * 8.0 / 1e6 / (t - t0) } else { 0.0 };
                        self.note(|n| { n.bytes = before + b; if up { n.up.push(round(mbps)) } else { n.down.push(round(mbps)) } });
                    }
                    if self.stop.load(Ordering::Relaxed) { break Err(NexusError::Cancelled); }
                    if over { break Ok(()); }
                }
                Some(r) = lanes.join_next() => break Err(match r { Ok(e) => e, Err(e) => NexusError::Internal(e.to_string()) }),
            }
        };
        lanes.abort_all();
        if let Some(a) = asking { a.abort(); }
        end?;
        let busy = answers.lock().ok().and_then(|a| (a.len() >= 2).then(|| middle(&a)).flatten());
        Ok((average(&marks, plan.warm.as_secs_f64()), busy))
    }

    pub fn rpc(&self, cmd: &str, args: &Value) -> NexusResult<Value> {
        Ok(match cmd {
            "netspeed_start" => serde_json::to_value(self.start(args["light"].as_bool().unwrap_or(false))?)?,
            "netspeed_now" => serde_json::to_value(self.now())?,
            "netspeed_stop" => {
                self.stop.store(true, Ordering::Relaxed);
                json!(true)
            }
            "netspeed_runs" => serde_json::to_value(self.runs()?)?,
            "netspeed_forget" => {
                self.db.with_conn(|c| Ok(c.execute("DELETE FROM net_speed_runs WHERE id = ?1", [args["id"].as_str().unwrap_or("")])?))?;
                json!(true)
            }
            _ => return Err(NexusError::NotFound(format!("Unknown command {cmd}"))),
        })
    }
}

/// Fetches one piece after the other, until it is told to stop: it only comes back with what went wrong.
async fn fetched(client: Client, base: String, piece: u64, moved: Arc<AtomicU64>) -> NexusError {
    let url = format!("{base}/__down?bytes={piece}");
    loop {
        match client.get(&url).send().await {
            Ok(r) if !r.status().is_success() => return refused(r.status().as_u16()),
            Ok(r) => {
                let mut s = r.bytes_stream();
                while let Some(b) = s.next().await {
                    match b { Ok(b) => { moved.fetch_add(b.len() as u64, Ordering::Relaxed); } Err(e) => return no(e) }
                }
            }
            Err(e) => return no(e),
        }
    }
}
/// Sends one piece after the other. It counts when the other side says that it has it: what only waits in this computer did not go anywhere yet.
async fn sent(client: Client, base: String, most: u64, moved: Arc<AtomicU64>) -> NexusError {
    const CUT: usize = 32 * 1024;
    // Noise: what repeats itself could be packed on the way.
    let mut noise = vec![0u8; CUT * 32];
    rand::fill(&mut noise[..]);
    let (noise, url, mut piece) = (Bytes::from(noise), format!("{base}/__up"), 64 * 1024u64);
    loop {
        let (noise, began) = (noise.clone(), Instant::now());
        let body = futures_util::stream::iter(0..piece.div_ceil(CUT as u64)).map(move |i| {
            let at = (i as usize % 32) * CUT;
            Ok::<_, std::io::Error>(noise.slice(at..at + CUT.min((piece - i * CUT as u64) as usize)))
        });
        match client.post(&url).header(header::CONTENT_TYPE, "application/octet-stream").header(header::CONTENT_LENGTH, piece).body(reqwest::Body::wrap_stream(body)).send().await {
            Ok(r) if !r.status().is_success() => return refused(r.status().as_u16()),
            Ok(r) => {
                let _ = r.bytes().await;
                moved.fetch_add(piece, Ordering::Relaxed);
            }
            Err(e) => return no(e),
        }
        // As large as fits in a third of a second: small enough to see, large enough to fill the line.
        let fits = piece as f64 * 0.33 / began.elapsed().as_secs_f64().max(0.001);
        piece = (fits as u64).clamp(piece / 2, piece * 4).clamp(32 * 1024, most);
    }
}

#[cfg(test)]
mod tests;
