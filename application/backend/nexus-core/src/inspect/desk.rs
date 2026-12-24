//! The table of NEXUS Security. What you put on it is looked at a few files at a time and waits there for what you want to
//! do with it: a clean copy, what is inside, the AI check, a report. Everything stays on this computer; the only things that
//! ask somebody else are the pages you want to look at and, when you say yes, the map.

use super::ai::{self, Verdict};
use super::clean::{self, Proof};
use super::extract::file::{self as taking, Taken};
use super::extract::web::{self, Seen, Visitor};
use super::found::{Found, Sort};
use super::kind::Family;
use super::look::{Stop, exposed, look};
use super::tiff::Choice;
use super::{places, report};
use crate::error::{NexusError, NexusResult};
use crate::security::Security;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};
use tokio::sync::Semaphore;

const MOST_FILES: usize = 2000;
const MOST_PAGES: usize = 20;
/// Longer texts are sent to the page piece by piece.
const MOST_SENT: usize = 60_000;

fn invalid(m: impl Into<String>) -> NexusError {
    NexusError::Validation(m.into())
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
enum State {
    Waiting,
    Working,
    Done,
    Failed,
    Stopped,
}
#[derive(Debug, Clone, Serialize)]
struct Job {
    state: State,
    /// What is being done, in a word the page knows.
    stage: String,
    /// Bytes read and bytes there are, only where they are known.
    done: u64,
    of: u64,
    error: Option<String>,
    #[serde(skip)]
    stop: Arc<AtomicBool>,
}
impl Job {
    fn new() -> Self {
        Self {
            state: State::Waiting,
            stage: String::new(),
            done: 0,
            of: 0,
            error: None,
            stop: Arc::default(),
        }
    }
    fn busy(&self) -> bool {
        matches!(self.state, State::Waiting | State::Working)
    }
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Deserialize)]
#[serde(rename_all = "snake_case")]
enum What {
    Look,
    Clean,
    Take,
    Check,
}
enum Done {
    Look(Box<Found>),
    Clean(Box<Proof>),
    Take(Box<Taken>),
    Check(Vec<Verdict>),
}
struct Item {
    id: String,
    name: String,
    path: PathBuf,
    size: u64,
    jobs: HashMap<What, Job>,
    found: Option<Arc<Found>>,
    proof: Option<Arc<Proof>>,
    taken: Option<Arc<Taken>>,
    verdicts: Option<Arc<Vec<Verdict>>>,
}
struct Visit {
    id: String,
    asked: String,
    job: Job,
    seen: Option<Arc<Seen>>,
}
#[derive(Default)]
struct Table {
    items: Vec<Item>,
    visits: Vec<Visit>,
    /// Goes up with every change: a page that is up to date is told only that.
    version: u64,
}
struct Inner {
    table: Mutex<Table>,
    room: Arc<Semaphore>,
    web_room: Arc<Semaphore>,
    visitor: Visitor,
    /// Small pictures already made: file, which of the two, and how large.
    small: Mutex<HashMap<(String, bool, u32), Option<String>>>,
    map: MapAsker,
    staging: PathBuf,
    security: Security,
}
impl Inner {
    fn table(&self) -> MutexGuard<'_, Table> {
        self.table.lock().unwrap_or_else(|e| e.into_inner())
    }
    fn change<R>(&self, id: &str, what: What, f: impl FnOnce(&mut Job) -> R) -> Option<R> {
        let mut t = self.table();
        t.version += 1;
        t.items.iter_mut().find(|i| i.id == id)?.jobs.get_mut(&what).map(f)
    }
}

/// What a job has in its hands while it works.
struct Hand<'a> {
    inner: &'a Inner,
    id: &'a str,
    what: What,
    stop: &'a AtomicBool,
    last: std::cell::Cell<Option<Instant>>,
    sum: std::cell::Cell<u64>,
}
impl Hand<'_> {
    fn stage(&self, name: &str, of: u64) {
        self.sum.set(0);
        self.last.set(Some(Instant::now()));
        self.inner.change(self.id, self.what, |j| {
            j.stage = name.into();
            (j.done, j.of) = (0, of);
        });
    }
    /// Counts bytes, and says whether to go on.
    fn tick(&self, n: u64) -> bool {
        self.sum.set(self.sum.get() + n);
        if n > 0 && self.last.get().is_none_or(|t| t.elapsed() > Duration::from_millis(120)) {
            self.last.set(Some(Instant::now()));
            let sum = self.sum.get();
            self.inner.change(self.id, self.what, |j| j.done = if j.of > 0 { sum.min(j.of) } else { sum });
        }
        !self.stop.load(Ordering::Relaxed)
    }
}

#[derive(Clone)]
pub struct Desk {
    inner: Arc<Inner>,
}

#[derive(Deserialize)]
struct Given {
    staged_path: String,
    name: String,
    modified: Option<i64>,
}

fn ids(args: &Value) -> Vec<String> {
    args["ids"].as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect()).unwrap_or_default()
}
fn now() -> String {
    chrono::Local::now().format("%Y-%m-%d %H:%M").to_string()
}

impl Desk {
    pub fn new(security: Security, data_dir: &Path) -> Self {
        let cores = std::thread::available_parallelism().map_or(2, usize::from);
        Self {
            inner: Arc::new(Inner {
                table: Mutex::default(),
                room: Arc::new(Semaphore::new((cores / 2).clamp(1, 4))),
                web_room: Arc::new(Semaphore::new(3)),
                visitor: Visitor::default(),
                small: Mutex::default(),
                map: MapAsker::default(),
                staging: data_dir.join("Staging"),
                security,
            }),
        }
    }

    /// Something is looked at, cleaned or taken out.
    pub fn is_busy(&self) -> bool {
        let t = self.inner.table();
        t.items.iter().flat_map(|i| i.jobs.values()).any(Job::busy) || t.visits.iter().any(|v| v.job.busy())
    }

    /// Puts a job in the row of a file. It waits until the file was looked at, and for its turn.
    fn begin(&self, id: &str, what: What, f: impl FnOnce(&Hand, Option<Arc<Found>>, &Path) -> Result<Done, Stop> + Send + 'static) {
        let job = Job::new();
        let stop = job.stop.clone();
        {
            let mut t = self.inner.table();
            t.version += 1;
            let Some(i) = t.items.iter_mut().find(|i| i.id == id) else { return };
            if i.jobs.get(&what).is_some_and(Job::busy) {
                return;
            }
            i.jobs.insert(what, job);
        }
        let (inner, id) = (self.inner.clone(), id.to_string());
        tokio::spawn(async move {
            let still = |inner: &Inner| inner.table().items.iter().find(|i| i.id == id).map(|i| (i.jobs.get(&What::Look).is_some_and(Job::busy), i.found.clone(), i.path.clone()));
            if what != What::Look {
                while still(&inner).is_some_and(|x| x.0) && !stop.load(Ordering::Relaxed) {
                    tokio::time::sleep(Duration::from_millis(40)).await;
                }
            }
            let room = inner.room.clone().acquire_owned().await;
            let Some((_, found, path)) = still(&inner) else { return };
            let done = if stop.load(Ordering::Relaxed) {
                Err(Stop::Cancelled)
            } else {
                inner.change(&id, what, |j| j.state = State::Working);
                let (i2, id2, s2) = (inner.clone(), id.clone(), stop.clone());
                tokio::task::spawn_blocking(move || {
                    let hand = Hand {
                        inner: &i2,
                        id: &id2,
                        what,
                        stop: &s2,
                        last: std::cell::Cell::new(None),
                        sum: std::cell::Cell::new(0),
                    };
                    // A file made to break programs breaks this job, not NEXUS.
                    catch_unwind(AssertUnwindSafe(|| f(&hand, found, &path)))
                })
                .await
                .ok()
                .and_then(Result::ok)
                .unwrap_or_else(|| Err(Stop::Failed("This file is damaged in a way that NEXUS does not know.".into())))
            };
            drop(room);
            let mut t = inner.table();
            t.version += 1;
            let Some(i) = t.items.iter_mut().find(|i| i.id == id) else {
                // It was taken off the table meanwhile: a clean copy that is ready stays, it is yours.
                return;
            };
            let mut end = (State::Done, None);
            match done {
                Ok(Done::Look(f)) => i.found = Some(Arc::new(*f)),
                Ok(Done::Clean(p)) => i.proof = Some(Arc::new(*p)),
                Ok(Done::Take(t)) => i.taken = Some(Arc::new(*t)),
                Ok(Done::Check(v)) => i.verdicts = Some(Arc::new(v)),
                Err(Stop::Cancelled) => end.0 = State::Stopped,
                Err(Stop::Failed(e)) => end = (State::Failed, Some(e)),
            }
            if let Some(j) = i.jobs.get_mut(&what) {
                (j.state, j.error) = end;
            }
        });
    }

    fn add(&self, files: Vec<Given>) -> NexusResult<Value> {
        let mut new = vec![];
        {
            let mut t = self.inner.table();
            if t.items.len() + files.len() > MOST_FILES {
                return Err(invalid(format!("At most {MOST_FILES} files at a time. Take some off the table first.")));
            }
            for g in files {
                let path = PathBuf::from(&g.staged_path);
                let Ok(m) = std::fs::metadata(&path) else { return Err(NexusError::NotFound(format!("{} is not there any more.", g.name))) };
                if !m.is_file() {
                    return Err(invalid(format!("{} is not a file.", g.name)));
                }
                let id = uuid::Uuid::new_v4().simple().to_string();
                t.items.push(Item {
                    id: id.clone(),
                    name: g.name.clone(),
                    path,
                    size: m.len(),
                    jobs: HashMap::new(),
                    found: None,
                    proof: None,
                    taken: None,
                    verdicts: None,
                });
                new.push((id, g.name, g.modified, m.len()));
            }
            t.version += 1;
        }
        for (id, name, modified, size) in &new {
            let (i2, name, modified, size) = (id.clone(), name.clone(), *modified, *size);
            self.begin(id, What::Look, move |h, _, path| {
                h.stage("reading", size);
                look(path, &i2, &name, modified, &mut |n| h.tick(n)).map(|f| Done::Look(Box::new(f)))
            });
        }
        Ok(json!({"ids": new.into_iter().map(|x| x.0).collect::<Vec<_>>()}))
    }

    fn row(i: &Item, others: &HashMap<&str, &str>) -> Value {
        let job = |w: What| i.jobs.get(&w);
        let found = i.found.as_ref().map(|f| {
            let same = others.get(f.sha256.as_str()).filter(|x| **x != i.id);
            json!({
                "kind": f.kind, "fits": f.fits, "exposed": exposed(f), "able": f.cleaning.able,
                "date": f.key.dates.iter().find(|d| d.role != super::found::When::File), "device": f.key.device.iter().find(|d| d.label == "Model").or(f.key.device.first()), "author": f.key.author.first(),
                "place": f.key.place.as_ref().map(|p| json!({"lat": p.lat, "lon": p.lon, "near": places::near(p.lat, p.lon, 1).first()})),
                "warns": f.notes.iter().filter(|n| n.tone == "warn").count(), "seal": f.seal.as_ref().map(|s| s.whole),
                "same_as": same,
            })
        });
        json!({
            "id": i.id, "name": i.name, "size": i.size, "found": found,
            "look": job(What::Look), "clean": job(What::Clean), "take": job(What::Take), "check": job(What::Check),
            "proof": i.proof.as_ref().map(|p| json!({"name": p.name, "path": p.path, "size": p.size, "removed": p.removed.len(), "left": p.left.len(), "kept": p.kept, "traces": p.traces.len(), "same": p.same, "untouched": p.untouched})),
            "taken": i.taken.as_ref().map(|t| json!({"words": t.words, "links": t.links.len(), "tables": t.tables.len(), "inside": t.inside.len(), "bits": t.bits.len(), "codes": t.codes.len()})),
            "result": i.verdicts.as_ref().map(|v| ai::file::whole(v)),
        })
    }

    fn state(&self, since: Option<u64>) -> Value {
        let t = self.inner.table();
        if since == Some(t.version) {
            return json!({"version": t.version, "same": true});
        }
        // The first file with a print owns it: the others are the same file again.
        let mut first: HashMap<&str, &str> = HashMap::new();
        for i in &t.items {
            if let Some(f) = i.found.as_ref().filter(|f| f.size > 0) {
                first.entry(f.sha256.as_str()).or_insert(i.id.as_str());
            }
        }
        let busy = t.items.iter().flat_map(|i| i.jobs.values()).filter(|j| j.busy()).count() + t.visits.iter().filter(|v| v.job.busy()).count();
        json!({
            "version": t.version, "busy": busy,
            "items": t.items.iter().map(|i| Self::row(i, &first)).collect::<Vec<_>>(),
            "visits": t.visits.iter().map(|v| json!({
                "id": v.id, "asked": v.asked, "job": v.job, "title": v.seen.as_ref().and_then(|s| s.title.clone()), "url": v.seen.as_ref().map(|s| s.url.clone()), "status": v.seen.as_ref().map(|s| s.status), "stopped": v.seen.as_ref().and_then(|s| s.stopped.clone()),
            })).collect::<Vec<_>>(),
        })
    }

    fn one(&self, id: &str) -> NexusResult<Value> {
        let t = self.inner.table();
        let i = t.items.iter().find(|i| i.id == id).ok_or_else(|| NexusError::NotFound("This file is not on the table any more.".into()))?;
        let near = i.found.as_ref().and_then(|f| f.key.place.as_ref()).map(|p| places::near(p.lat, p.lon, 6));
        let taken = i.taken.as_ref().map(|t| {
            let mut left = MOST_SENT * 4;
            let parts: Vec<Value> = t
                .parts
                .iter()
                .map(|p| {
                    let mut n = p.text.len().min(MOST_SENT).min(left);
                    while !p.text.is_char_boundary(n) {
                        n -= 1;
                    }
                    left -= n;
                    json!({"name": p.name, "text": &p.text[..n], "size": p.text.len(), "whole": n == p.text.len()})
                })
                .collect();
            let tables: Vec<Value> = t.tables.iter().map(|b| json!({"name": b.name, "rows": b.rows.iter().take(200).collect::<Vec<_>>(), "all": b.rows.len(), "cut": b.cut})).collect();
            json!({"parts": parts, "tables": tables, "outline": t.outline, "links": t.links, "bits": t.bits, "inside": t.inside, "codes": t.codes, "notes": t.notes, "words": t.words, "letters": t.letters})
        });
        Ok(json!({"id": i.id, "name": i.name, "size": i.size, "found": i.found.as_deref(), "near": near, "proof": i.proof.as_deref(), "taken": taken, "verdicts": i.verdicts.as_deref()}))
    }

    /// Off the table. The copy that NEXUS was given is deleted; your file is somewhere else and is not touched.
    fn remove(&self, ids: &[String]) -> Value {
        let mut t = self.inner.table();
        t.version += 1;
        let staging = self.inner.staging.canonicalize().ok();
        let all = ids.is_empty();
        let mut n = 0;
        t.items.retain(|i| {
            if !all && !ids.contains(&i.id) {
                return true;
            }
            i.jobs.values().for_each(|j| j.stop.store(true, Ordering::Relaxed));
            if staging.as_ref().is_some_and(|s| i.path.canonicalize().is_ok_and(|p| p.starts_with(s))) {
                let _ = std::fs::remove_file(&i.path);
            }
            n += 1;
            false
        });
        drop(t);
        self.inner.small.lock().unwrap_or_else(|e| e.into_inner()).retain(|k, _| !all && !ids.contains(&k.0));
        json!({"removed": n})
    }

    /// When NEXUS closes, nothing of the table stays on the disk.
    pub fn clear(&self) {
        self.remove(&[]);
    }

    fn cancel(&self, ids: &[String]) -> Value {
        let t = self.inner.table();
        let mut n = 0;
        for j in t.items.iter().filter(|i| ids.is_empty() || ids.contains(&i.id)).flat_map(|i| i.jobs.values()).chain(t.visits.iter().filter(|v| ids.is_empty() || ids.contains(&v.id)).map(|v| &v.job)).filter(|j| j.busy()) {
            j.stop.store(true, Ordering::Relaxed);
            n += 1;
        }
        json!({"stopping": n})
    }

    fn clean(&self, ids: &[String], remove: Vec<Sort>, neutral: bool) -> NexusResult<Value> {
        if remove.is_empty() {
            return Err(invalid("Choose what to take out."));
        }
        let choice = Arc::new(Choice {
            remove: remove.into_iter().collect(),
        });
        let dir = self.inner.security.out_dir("Clean")?;
        for id in ids {
            let (choice, dir) = (choice.clone(), dir.clone());
            self.begin(id, What::Clean, move |h, found, path| {
                let f = found.ok_or_else(|| Stop::Failed("This file could not be read, so it cannot be cleaned.".into()))?;
                let size = f.size;
                let name = neutral.then_some(match f.kind.family {
                    Family::Image => "Photo",
                    Family::Video => "Video",
                    Family::Audio => "Sound",
                    Family::Pdf | Family::Office | Family::Text => "Document",
                    _ => "File",
                });
                // What reads the file from the first byte to the last can say how far it is.
                let say = |s: &'static str| h.stage(s, if matches!(s, "reading" | "searching" | "original") { size } else { 0 });
                clean::run(path, &f, &choice, &dir, name, &say, &mut |n| h.tick(n)).map(|p| Done::Clean(Box::new(p)))
            });
        }
        Ok(json!({"started": ids.len(), "folder": dir.to_string_lossy()}))
    }

    fn take(&self, ids: &[String]) -> Value {
        for id in ids {
            self.begin(id, What::Take, move |h, found, path| {
                let f = found.ok_or_else(|| Stop::Failed("This file could not be read.".into()))?;
                h.stage("reading", 0);
                taking::take(path, &f.kind, &mut |n| h.tick(n)).map(|t| Done::Take(Box::new(t)))
            });
        }
        json!({"started": ids.len()})
    }

    fn check(&self, ids: &[String]) -> Value {
        for id in ids {
            self.begin(id, What::Check, move |h, found, path| {
                let f = found.ok_or_else(|| Stop::Failed("This file could not be read.".into()))?;
                ai::file::judge(path, &f, &mut |s| {
                    h.stage(s, 0);
                    h.tick(0)
                })
                .map(Done::Check)
            });
        }
        json!({"started": ids.len()})
    }

    /// A small picture of a file, turned the right way. `clean` asks for the one of the clean copy.
    fn picture(&self, id: &str, clean: bool, size: u32) -> NexusResult<Value> {
        let key = (id.to_string(), clean, size);
        if let Some(p) = self.inner.small.lock().unwrap_or_else(|e| e.into_inner()).get(&key) {
            return Ok(json!({"url": p}));
        }
        let (path, f) = {
            let t = self.inner.table();
            let i = t.items.iter().find(|i| i.id == id).ok_or_else(|| NexusError::NotFound("This file is not on the table any more.".into()))?;
            let Some(f) = i.found.clone() else { return Ok(json!({"url": null, "wait": true})) };
            match (clean, &i.proof) {
                (true, Some(p)) => (PathBuf::from(&p.path), Arc::new(p.after.clone())),
                (true, None) => return Ok(json!({"url": null})),
                (false, _) => (i.path.clone(), f),
            }
        };
        let url = catch_unwind(AssertUnwindSafe(|| small(&path, &f, size))).ok().flatten();
        let mut m = self.inner.small.lock().unwrap_or_else(|e| e.into_inner());
        if m.len() > 600 {
            m.clear();
        }
        m.insert(key, url.clone());
        Ok(json!({"url": url}))
    }

    fn report(&self, ids: &[String], format: &str, values: bool) -> NexusResult<Value> {
        type Whole = (Arc<Found>, Option<Arc<Proof>>, Option<Arc<Vec<Verdict>>>);
        let whole: Vec<Whole> = self.inner.table().items.iter().filter(|i| ids.is_empty() || ids.contains(&i.id)).filter_map(|i| Some((i.found.clone()?, i.proof.clone(), i.verdicts.clone()))).collect();
        if whole.is_empty() {
            return Err(invalid("There is nothing to write a report about yet."));
        }
        let pages: Vec<report::Page> = whole
            .iter()
            .map(|(f, p, v)| report::Page {
                found: f,
                near: f.key.place.as_ref().map(|p| places::near(p.lat, p.lon, 3)).unwrap_or_default(),
                proof: p.as_deref(),
                verdicts: v.as_ref().map(|v| v.as_slice()),
            })
            .collect();
        let at = now();
        let text = match format {
            "json" => serde_json::to_string_pretty(&report::as_json(&pages, values, &at))?,
            "csv" => format!("\u{feff}{}", taking::csv(&report::as_rows(&pages, values))),
            "txt" => report::as_text(&pages, values, &at),
            "html" => report::as_html(&pages, values, &at),
            _ => return Err(invalid("A report can be HTML, text, JSON or CSV.")),
        };
        let stem = if let [(f, ..)] = whole.as_slice() { f.name.rsplit(['/', '\\']).next().unwrap_or("file").rsplit_once('.').map_or(f.name.clone(), |x| x.0.to_string()) } else { format!("{} files", whole.len()) };
        self.keep("Reports", &format!("Report {stem}.{format}"), text.as_bytes())
    }

    fn keep(&self, sub: &str, name: &str, b: &[u8]) -> NexusResult<Value> {
        let dir = self.inner.security.out_dir(sub)?;
        crate::disk::room_for(&dir, b.len() as u64)?;
        let p = crate::names::free(&dir, &crate::names::safe(name, 160).unwrap_or_else(|| "Report".into()));
        std::fs::write(&p, b)?;
        Ok(json!({"path": p.to_string_lossy(), "name": p.file_name().map(|n| n.to_string_lossy()), "size": b.len()}))
    }

    fn save(&self, id: &str, what: &str) -> NexusResult<Value> {
        let (path, name, found, taken) = {
            let t = self.inner.table();
            let i = t.items.iter().find(|i| i.id == id).ok_or_else(|| NexusError::NotFound("This file is not on the table any more.".into()))?;
            (i.path.clone(), i.name.clone(), i.found.clone(), i.taken.clone())
        };
        let (Some(f), Some(t)) = (found, taken) else { return Err(invalid("Take out what is inside first.")) };
        let p = taking::save(&path, &f.kind, &name, &t, what, &self.inner.security.out_dir("Extracted")?).map_err(|e| match e {
            Stop::Failed(m) => NexusError::Conversion(m),
            Stop::Cancelled => NexusError::Cancelled,
        })?;
        Ok(json!({"path": p.to_string_lossy(), "name": p.file_name().map(|n| n.to_string_lossy()), "folder": p.is_dir()}))
    }

    /* ---------------------------------------------------------------- pages of the web */

    /// Every address is asked for once, by you: nothing is followed from one page to the next.
    fn visit(&self, text: &str) -> NexusResult<Value> {
        let mut list: Vec<String> = vec![];
        for u in text.split_whitespace().map(|u| u.trim_matches([',', ';', '<', '>', '"'])).filter(|u| !u.is_empty()) {
            let u = u.to_string();
            if !list.contains(&u) {
                list.push(u);
            }
        }
        if list.is_empty() {
            return Err(invalid("Write the address of a page."));
        }
        if list.len() > MOST_PAGES {
            return Err(invalid(format!("At most {MOST_PAGES} pages at a time.")));
        }
        let mut new = vec![];
        for asked in list {
            let (id, job) = (uuid::Uuid::new_v4().simple().to_string(), Job::new());
            let stop = job.stop.clone();
            {
                let mut t = self.inner.table();
                t.version += 1;
                // The same address again takes the place of the old answer.
                t.visits.retain(|v| v.asked != asked || v.job.busy());
                t.visits.insert(
                    0,
                    Visit {
                        id: id.clone(),
                        asked: asked.clone(),
                        job,
                        seen: None,
                    },
                );
                t.visits.truncate(200);
            }
            new.push(id.clone());
            let inner = self.inner.clone();
            tokio::spawn(async move {
                let _room = inner.web_room.clone().acquire_owned().await;
                let change = |f: &mut dyn FnMut(&mut Visit)| {
                    let mut t = inner.table();
                    t.version += 1;
                    if let Some(v) = t.visits.iter_mut().find(|v| v.id == id) {
                        f(v);
                    }
                };
                change(&mut |v| v.job.state = State::Working);
                let done = if stop.load(Ordering::Relaxed) {
                    Err(Stop::Cancelled)
                } else {
                    inner.visitor.look(&asked, &stop, &|s, _| change(&mut |v| v.job.stage = s.into())).await
                };
                let mut done = Some(done);
                change(&mut |v| match done.take() {
                    Some(Ok(s)) => (v.job.state, v.seen) = (State::Done, Some(Arc::new(s))),
                    Some(Err(Stop::Failed(e))) => (v.job.state, v.job.error) = (State::Failed, Some(e)),
                    _ => v.job.state = State::Stopped,
                });
            });
        }
        Ok(json!({"ids": new}))
    }
    /// Download Manager: every file one page leads to. Asked for by hand, one page at a time, with the same manners as here.
    pub async fn files_of(&self, url: &str) -> NexusResult<Value> {
        let _room = self.inner.web_room.clone().acquire_owned().await;
        match self.inner.visitor.look(url, &AtomicBool::new(false), &|_, _| {}).await {
            Ok(s) => Ok(json!({"url": s.url, "title": s.title, "stopped": s.stopped, "files": s.files})),
            Err(Stop::Failed(e)) => Err(NexusError::Network(e)),
            Err(_) => Err(NexusError::Cancelled),
        }
    }
    fn seen(&self, id: &str) -> NexusResult<Arc<Seen>> {
        self.inner.table().visits.iter().find(|v| v.id == id).and_then(|v| v.seen.clone()).ok_or_else(|| NexusError::NotFound("This page was not read yet.".into()))
    }

    pub async fn handle(&self, cmd: &str, args: &Value) -> NexusResult<Value> {
        let text = |k: &str| args[k].as_str().unwrap_or("").to_string();
        let yes = |k: &str| args[k].as_bool().unwrap_or(false);
        let point = || match (args["lat"].as_f64(), args["lon"].as_f64()) {
            (Some(a), Some(b)) if a.abs() <= 90.0 && b.abs() <= 180.0 => Ok((a, b)),
            _ => Err(invalid("This is not a point on the map.")),
        };
        match cmd {
            "inspect_add" => {
                let files: Vec<Given> = serde_json::from_value(args["files"].clone()).map_err(|_| invalid("Choose some files."))?;
                self.add(files)
            }
            "inspect_state" => Ok(self.state(args["since"].as_u64())),
            "inspect_one" => self.one(&text("id")),
            "inspect_remove" => Ok(self.remove(&ids(args))),
            "inspect_cancel" => Ok(self.cancel(&ids(args))),
            "inspect_clean" => {
                let remove: Vec<Sort> = serde_json::from_value(args["remove"].clone()).map_err(|_| invalid("Choose what to take out."))?;
                self.clean(&ids(args), remove, yes("neutral"))
            }
            "inspect_take" => Ok(self.take(&ids(args))),
            "inspect_check" => Ok(self.check(&ids(args))),
            "inspect_words" => {
                let (t, as_) = (text("text"), args["as"].as_str().map(str::to_string));
                tokio::task::spawn_blocking(move || catch_unwind(|| ai::file::words("", &t, as_.as_deref())))
                    .await
                    .ok()
                    .and_then(Result::ok)
                    .map(|v| json!(v))
                    .ok_or_else(|| NexusError::Internal("This text could not be checked.".into()))
            }
            "inspect_picture" => {
                let (s, id, clean, size) = (self.clone(), text("id"), yes("clean"), args["size"].as_u64().unwrap_or(320).clamp(32, 1600) as u32);
                tokio::task::spawn_blocking(move || s.picture(&id, clean, size)).await.map_err(|e| NexusError::Internal(e.to_string()))?
            }
            "inspect_report" => self.report(&ids(args), &text("format"), yes("values")),
            "inspect_save" => {
                let (s, id, what) = (self.clone(), text("id"), text("what"));
                tokio::task::spawn_blocking(move || s.save(&id, &what)).await.map_err(|e| NexusError::Internal(e.to_string()))?
            }
            "inspect_part" => {
                let n = args["part"].as_u64().unwrap_or(0) as usize;
                let id = text("id");
                let t = self.inner.table();
                let p = t.items.iter().find(|i| i.id == id).and_then(|i| i.taken.as_ref()?.parts.get(n)).ok_or_else(|| NexusError::NotFound("This part is not there any more.".into()))?;
                Ok(json!({"name": p.name, "text": p.text}))
            }
            "inspect_visit" => self.visit(&text("urls")),
            "inspect_page" => Ok(json!(*self.seen(&text("id"))?)),
            "inspect_forget" => {
                let ids = ids(args);
                let mut t = self.inner.table();
                t.version += 1;
                t.visits.retain(|v| {
                    let goes = ids.is_empty() || ids.contains(&v.id);
                    if goes {
                        v.job.stop.store(true, Ordering::Relaxed);
                    }
                    !goes
                });
                Ok(json!({"ok": true}))
            }
            "inspect_keep_page" => {
                let s = self.seen(&text("id"))?;
                let host = s.url.split('/').nth(2).unwrap_or("page").trim_start_matches("www.").to_string();
                let (ext, body) = match text("format").as_str() {
                    "json" => ("json", serde_json::to_string_pretty(&*s)?),
                    "md" => ("md", web::markdown(&s)),
                    "csv" => ("csv", format!("\u{feff}{}", taking::csv(&web::rows(&s)))),
                    "txt" => ("txt", s.text.clone()),
                    _ => return Err(invalid("A page can be kept as Markdown, text, JSON or CSV.")),
                };
                self.keep("Extracted", &format!("{host}.{ext}"), body.as_bytes())
            }
            "inspect_address" => {
                let (a, b) = point()?;
                self.inner.map.address(a, b, yes("agreed")).await
            }
            "inspect_tile" => {
                let n = |k: &str| args[k].as_u64().unwrap_or(u64::MAX);
                self.inner.map.tile(n("z"), n("x"), n("y"), yes("agreed")).await
            }
            _ => Err(NexusError::NotFound(format!("Unknown command {cmd}"))),
        }
    }
}

fn small(path: &Path, f: &Found, size: u32) -> Option<String> {
    use base64::Engine;
    let url = |mime: &str, b: &[u8]| format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(b));
    let made = |p: image::DynamicImage| {
        let p = if p.width().max(p.height()) > size { p.thumbnail(size, size) } else { p };
        let mut o = std::io::Cursor::new(vec![]);
        // What can be seen through stays so.
        if p.color().has_alpha() && p.to_rgba8().pixels().any(|x| x.0[3] < 250) {
            p.write_to(&mut o, image::ImageFormat::Png).ok()?;
            return Some(url("image/png", o.get_ref()));
        }
        p.to_rgb8().write_to(&mut o, image::ImageFormat::Jpeg).ok()?;
        Some(url("image/jpeg", o.get_ref()))
    };
    match f.kind.family {
        Family::Image => crate::pictures::open(path).ok().and_then(|p| made(p.image)).or_else(|| f.preview.clone()),
        Family::Video => {
            let bin = crate::converter::ConverterManager::find_binary("ffmpeg")?;
            // A second in: the first picture of a film is often black.
            for at in ["1", "0"] {
                let o = crate::std_cmd_no_window(&bin).args(["-nostdin", "-v", "error", "-ss", at, "-i"]).arg(path).args(["-frames:v", "1", "-vf", &format!("scale='min({size},iw)':-2"), "-f", "image2pipe", "-c:v", "mjpeg", "-"]).stdin(std::process::Stdio::null()).output().ok()?;
                if o.stdout.len() > 200 {
                    return Some(url("image/jpeg", &o.stdout));
                }
            }
            None
        }
        _ => f.preview.clone(),
    }
}

/* ---------------------------------------------------------------- the map, only when you say yes */

/// OpenStreetMap: the name of an address, and the pictures of the map. Both learn the point you ask about, so they are asked
/// only after a yes, once a second at most, and what they answer is remembered until NEXUS closes.
#[derive(Default)]
struct MapAsker {
    last: tokio::sync::Mutex<Option<Instant>>,
    known: Mutex<HashMap<String, Value>>,
}
impl MapAsker {
    fn server(which: &str) -> String {
        // Only a program built for tests listens to this.
        #[cfg(debug_assertions)]
        if let Ok(v) = std::env::var("NEXUS_MAP_API") {
            return v;
        }
        format!("https://{which}.openstreetmap.org")
    }
    async fn ask(url: &str) -> NexusResult<reqwest::Response> {
        let no = |e: reqwest::Error| NexusError::Network(crate::error::net(&e));
        let c = crate::http().user_agent(format!("NEXUS/{} (personal desktop program; github.com/puthenpurayilreison-design/NEXUS)", env!("CARGO_PKG_VERSION"))).timeout(Duration::from_secs(12)).build().map_err(no)?;
        let r = c.get(url).header("Accept-Language", "it,en;q=0.8").send().await.map_err(no)?;
        if r.status().as_u16() == 429 {
            return Err(NexusError::Network("OpenStreetMap asks to wait a little. Try again in a minute.".into()));
        }
        if !r.status().is_success() {
            return Err(NexusError::Network(format!("OpenStreetMap answered {}.", r.status().as_u16())));
        }
        Ok(r)
    }
    fn known(&self, k: &str) -> Option<Value> {
        self.known.lock().unwrap_or_else(|e| e.into_inner()).get(k).cloned()
    }
    fn learn(&self, k: String, v: &Value) {
        let mut m = self.known.lock().unwrap_or_else(|e| e.into_inner());
        if m.len() > 800 {
            m.clear();
        }
        m.insert(k, v.clone());
    }
    async fn address(&self, lat: f64, lon: f64, agreed: bool) -> NexusResult<Value> {
        if !agreed {
            return Err(invalid("The name of an address comes from OpenStreetMap: NEXUS asks only when you say yes."));
        }
        // Five decimals are a metre.
        let key = format!("{lat:.5},{lon:.5}");
        if let Some(v) = self.known(&key) {
            return Ok(v);
        }
        let mut last = self.last.lock().await;
        if let Some(t) = *last {
            tokio::time::sleep(Duration::from_secs(1).saturating_sub(t.elapsed())).await;
        }
        let r = Self::ask(&format!("{}/reverse?format=jsonv2&zoom=18&lat={lat:.6}&lon={lon:.6}", Self::server("nominatim"))).await;
        *last = Some(Instant::now());
        drop(last);
        let v: Value = r?.json().await.map_err(|_| NexusError::Network("OpenStreetMap sent an answer that cannot be read.".into()))?;
        let a = &v["address"];
        let of = |k: &[&str]| k.iter().find_map(|k| a[*k].as_str()).map(str::to_string);
        let out = json!({
            "name": v["display_name"].as_str(), "street": of(&["road", "pedestrian", "footway", "path"]), "number": of(&["house_number"]),
            "area": of(&["neighbourhood", "suburb", "quarter"]), "city": of(&["city", "town", "village", "hamlet", "municipality"]), "region": of(&["state", "region", "county"]), "country": of(&["country"]),
            "credit": "© OpenStreetMap contributors",
        });
        if out["name"].is_null() {
            return Err(NexusError::NotFound("OpenStreetMap does not know an address there.".into()));
        }
        self.learn(key, &out);
        Ok(out)
    }
    async fn tile(&self, z: u64, x: u64, y: u64, agreed: bool) -> NexusResult<Value> {
        if !agreed {
            return Err(invalid("The pictures of the map come from OpenStreetMap: NEXUS asks only when you say yes."));
        }
        if z > 19 || x >= 1 << z || y >= 1 << z {
            return Err(invalid("There is no such piece of the map."));
        }
        let key = format!("{z}/{x}/{y}");
        if let Some(v) = self.known(&key) {
            return Ok(v);
        }
        let b = Self::ask(&format!("{}/{key}.png", Self::server("tile"))).await?.bytes().await.map_err(|e| NexusError::Network(crate::error::net(&e)))?;
        if b.len() > 1 << 20 || image::guess_format(&b).ok() != Some(image::ImageFormat::Png) {
            return Err(NexusError::Network("OpenStreetMap sent something that is not a piece of map.".into()));
        }
        use base64::Engine;
        let v = json!({"url": format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(&b))});
        self.learn(key, &v);
        Ok(v)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::Database;
    use crate::settings::SettingsManager;

    struct Bench {
        desk: Desk,
        dir: tempfile::TempDir,
    }
    fn bench() -> Bench {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join("Staging")).unwrap();
        let db = Database::open(&dir.path().join("a.db")).unwrap();
        let settings = Arc::new(SettingsManager::new(db, dir.path().to_path_buf()));
        Bench {
            desk: Desk::new(Security::new(settings, dir.path().to_path_buf()), dir.path()),
            dir,
        }
    }
    impl Bench {
        fn put(&self, name: &str, b: &[u8]) -> Value {
            let p = self.dir.path().join("Staging").join(format!("{}_{name}", uuid::Uuid::new_v4()));
            std::fs::write(&p, b).unwrap();
            json!({"staged_path": p, "name": name, "modified": 1_700_000_000_000i64})
        }
        async fn ask(&self, cmd: &str, args: Value) -> Value {
            self.desk.handle(cmd, &args).await.unwrap_or_else(|e| panic!("{cmd}: {e}"))
        }
        async fn add(&self, files: Vec<Value>) -> Vec<String> {
            serde_json::from_value(self.ask("inspect_add", json!({"files": files})).await["ids"].clone()).unwrap()
        }
        async fn quiet(&self) -> Value {
            for _ in 0..9000 {
                let s = self.ask("inspect_state", json!({})).await;
                if s["busy"] == 0 {
                    return s;
                }
                tokio::time::sleep(Duration::from_millis(15)).await;
            }
            let s = self.ask("inspect_state", json!({})).await;
            let busy: Vec<String> = s["items"].as_array().unwrap().iter().flat_map(|i| ["look", "clean", "take", "check"].map(|w| (i["name"].clone(), w, i[w].clone()))).filter(|x| x.2["state"] == "working" || x.2["state"] == "waiting").map(|x| format!("{} {} {} {}", x.0, x.1, x.2["state"], x.2["stage"])).collect();
            panic!("it never ends: {} {:?}", busy.len(), &busy[..busy.len().min(12)]);
        }
    }
    /// A photo with a place, a camera, a name and a small picture, made here: nothing of a real person.
    fn photo() -> Vec<u8> {
        std::fs::read(format!("{}/tests/seals/no_manifest.jpg", env!("CARGO_MANIFEST_DIR"))).unwrap()
    }
    fn text(b: &str) -> Vec<u8> {
        b.as_bytes().to_vec()
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn files_are_looked_at_and_then_everything_can_be_done_with_them() {
        let b = bench();
        let zero = "Sentences here.\u{200B} And\u{200B} hidden\u{200B} letters\u{200B} in\u{200B} them. Write to anna@example.org.\n";
        let list = b.add(vec![b.put("a.jpg", &photo()), b.put("a.txt", &text(zero)), b.put("again.txt", &text(zero)), b.put("empty.dat", b"")]).await;
        // Asked before the first look has ended: it waits for its turn.
        b.ask("inspect_clean", json!({"ids": list, "remove": ["location", "device", "hidden", "software", "author", "time", "comment"], "neutral": false})).await;
        b.ask("inspect_take", json!({"ids": list})).await;
        b.ask("inspect_check", json!({"ids": list})).await;
        let s = b.quiet().await;
        let row = |n: usize| &s["items"][n];
        assert_eq!((row(0)["found"]["kind"]["id"].as_str(), row(1)["found"]["kind"]["id"].as_str()), (Some("jpeg"), Some("txt")));
        assert_eq!(row(2)["found"]["same_as"], row(1)["id"], "the same file twice is said");
        assert!(row(1)["found"]["same_as"].is_null());
        assert_eq!(row(1)["clean"]["state"], "done", "{}", row(1));
        assert_eq!((row(1)["proof"]["left"].as_u64(), row(1)["proof"]["untouched"].as_bool()), (Some(0), Some(true)), "{}", row(1));
        assert_eq!(row(3)["clean"]["state"], "failed", "an empty file cannot be cleaned: {}", row(3));
        assert_eq!(row(1)["taken"]["bits"], 1);
        assert_eq!(row(0)["result"], "unsure");
        let one = b.ask("inspect_one", json!({"id": list[1]})).await;
        assert!(one["taken"]["parts"][0]["text"].as_str().unwrap().contains("Sentences here"));
        assert!(one["proof"]["name"].as_str().unwrap().contains("clean"));
        assert_eq!(one["verdicts"][0]["what"], "text");
        // Nothing new: one word, not everything again.
        let v = s["version"].clone();
        assert_eq!(b.ask("inspect_state", json!({"since": v})).await["same"], true);
        // A small picture of the photo, and none of the text.
        assert!(b.ask("inspect_picture", json!({"id": list[0], "size": 64})).await["url"].as_str().unwrap().starts_with("data:image/jpeg"));
        assert!(b.ask("inspect_picture", json!({"id": list[1], "size": 64})).await["url"].is_null());
        for (f, has) in [("html", true), ("txt", true), ("json", true), ("csv", true)] {
            let r = b.ask("inspect_report", json!({"ids": [], "format": f, "values": true})).await;
            let t = std::fs::read_to_string(r["path"].as_str().unwrap()).unwrap();
            assert_eq!(t.contains("a.jpg") && t.len() > 300, has, "{f}");
        }
        for what in ["md", "txt", "json"] {
            let r = b.ask("inspect_save", json!({"id": list[1], "what": what})).await;
            assert!(Path::new(r["path"].as_str().unwrap()).is_file(), "{what}");
        }
        // Off the table: the copy NEXUS was given goes, what it made for you stays.
        let made = one["proof"]["path"].as_str().unwrap().to_string();
        b.ask("inspect_remove", json!({"ids": list})).await;
        assert_eq!(std::fs::read_dir(b.dir.path().join("Staging")).unwrap().count(), 0);
        assert!(Path::new(&made).is_file());
        assert!(b.desk.handle("inspect_one", &json!({"id": list[0]})).await.is_err());
    }

    /// Hundreds of files, good and broken, all kinds together: each one ends, and none stops the others.
    #[tokio::test(flavor = "multi_thread")]
    async fn hundreds_of_files_and_broken_ones_all_come_to_an_end() {
        let b = bench();
        let (good, mut files) = (photo(), vec![]);
        let kinds: Vec<(&str, Vec<u8>)> = vec![
            ("a.jpg", good.clone()),
            ("cut.jpg", good[..good.len() / 3].to_vec()),
            ("a.png", b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec()),
            ("a.pdf", b"%PDF-1.7\n1 0 obj <</Type/Catalog>> endobj\nxref\n0 0\ntrailer<</Root 1 0 R>>\n%%EOF".to_vec()),
            ("a.docx", b"PK\x03\x04broken".to_vec()),
            ("a.mp4", [b"\0\0\0\x18ftypmp42".as_slice(), &[0xFF; 300]].concat()),
            ("a.mp3", [b"ID3\x04\0\0\x7F\x7F\x7F\x7F".as_slice(), &[0; 200]].concat()),
            ("a.txt", text("Plain words.\n")),
            ("a.py", text("def add(a, b):\n    return a + b\n")),
            ("noise.bin", (0..4000u32).map(|i| (i.wrapping_mul(2_654_435_761) >> 13) as u8).collect()),
            ("a.zip", b"PK\x05\x06\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0".to_vec()),
        ];
        // `NEXUS_MANY=330` for hundreds: in a test program each one takes a tenth of a second.
        let many: usize = std::env::var("NEXUS_MANY").ok().and_then(|n| n.parse().ok()).unwrap_or(66);
        for i in 0..many {
            let (n, k) = &kinds[i % kinds.len()];
            // Each one a little different, so that none is the same file as another.
            files.push(b.put(&format!("{i}-{n}"), &[k.as_slice(), vec![b'.'; if n.ends_with("txt") { i } else { 0 }].as_slice()].concat()));
        }
        let t = Instant::now();
        let list = b.add(files).await;
        b.ask("inspect_take", json!({"ids": list})).await;
        b.ask("inspect_clean", json!({"ids": list, "remove": ["location", "hidden", "device"], "neutral": true})).await;
        b.ask("inspect_check", json!({"ids": list})).await;
        let s = b.quiet().await;
        println!("{many} files, four things each: {:?}", t.elapsed());
        let items = s["items"].as_array().unwrap();
        assert_eq!(items.len(), many);
        for i in items {
            assert_eq!(i["look"]["state"], "done", "{i}");
            for w in ["clean", "take", "check"] {
                assert!(matches!(i[w]["state"].as_str(), Some("done" | "failed")), "{w} {i}");
                // A failure always says why, in words.
                assert_eq!(i[w]["state"] == "failed", i[w]["error"].as_str().is_some_and(|e| e.len() > 10), "{w} {i}");
            }
        }
        // No half-made file is left behind.
        let clean = b.dir.path().join("Converted/NEXUS Security/Clean");
        let clean = if clean.exists() { clean } else { PathBuf::from(b.ask("inspect_clean", json!({"ids": [], "remove": ["location"]})).await["folder"].as_str().unwrap()) };
        assert!(std::fs::read_dir(clean).unwrap().flatten().all(|e| !e.file_name().to_string_lossy().starts_with('.')));
        b.ask("inspect_remove", json!({"ids": []})).await;
        assert_eq!(std::fs::read_dir(b.dir.path().join("Staging")).unwrap().count(), 0);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn stopping_stops_and_nothing_goes_out_without_a_yes() {
        let b = bench();
        let big = b.put("big.bin", &vec![7u8; 60 << 20]);
        let list = b.add(vec![big, b.put("a.txt", b"a")]).await;
        b.ask("inspect_cancel", json!({"ids": [list[0]]})).await;
        let s = b.quiet().await;
        assert_eq!((s["items"][0]["look"]["state"].as_str(), s["items"][1]["look"]["state"].as_str()), (Some("stopped"), Some("done")));
        // A file that was never read cannot be cleaned, and says so.
        b.ask("inspect_clean", json!({"ids": [list[0]], "remove": ["location"]})).await;
        assert_eq!(b.quiet().await["items"][0]["clean"]["state"], "failed");
        for (cmd, args) in [
            ("inspect_address", json!({"lat": 44.4, "lon": 12.2})),
            ("inspect_tile", json!({"z": 3, "x": 1, "y": 1})),
            ("inspect_address", json!({"lat": 444.0, "lon": 12.2, "agreed": true})),
            ("inspect_tile", json!({"z": 3, "x": 99, "y": 1, "agreed": true})),
            ("inspect_clean", json!({"ids": [], "remove": []})),
            ("inspect_clean", json!({"ids": [], "remove": ["everything"]})),
            ("inspect_add", json!({"files": [{"staged_path": "/not/there", "name": "x"}]})),
            ("inspect_add", json!({"files": [{"staged_path": b.dir.path(), "name": "a folder"}]})),
            ("inspect_visit", json!({"urls": "  "})),
            ("inspect_visit", json!({"urls": (0..30).map(|i| format!("a{i}.example ")).collect::<String>()})),
            ("inspect_report", json!({"format": "exe"})),
            ("inspect_page", json!({"id": "x"})),
        ] {
            let e = b.desk.handle(cmd, &args).await.expect_err(cmd);
            assert!(e.to_string().len() > 15, "{cmd} {e}");
        }
        // Addresses of one's own network are refused before anything is asked.
        b.ask("inspect_visit", json!({"urls": "http://127.0.0.1:80/ localhost ftp://a.example http://192.168.1.1/"})).await;
        let s = b.quiet().await;
        let v = s["visits"].as_array().unwrap();
        assert_eq!(v.len(), 4);
        assert!(v.iter().all(|v| v["job"]["state"] == "failed" && v["job"]["error"].as_str().is_some_and(|e| e.len() > 20)), "{v:?}");
        b.ask("inspect_forget", json!({"ids": []})).await;
        assert_eq!(b.quiet().await["visits"].as_array().unwrap().len(), 0);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn pasted_words_and_code_are_checked_at_once() {
        let b = bench();
        let v = b.ask("inspect_words", json!({"text": "As an AI language model, I cannot do that."})).await;
        assert_eq!((v["result"].as_str(), v["what"].as_str()), (Some("ai"), Some("text")));
        let v = b.ask("inspect_words", json!({"text": "def f(a):\n    return a\n\nprint(f(1))\n"})).await;
        assert_eq!((v["what"].as_str(), v["language"].as_str()), (Some("code"), Some("Python")));
        assert_eq!(b.ask("inspect_words", json!({"text": ""})).await["result"], "unsure");
    }
}
