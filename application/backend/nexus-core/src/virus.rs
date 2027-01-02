//! Virus Total: is this file, this folder or this computer carrying something bad? The name is the one Reison gave it; the work is
//! done by NEXUS. Three looks, from the nearest to the farthest: what the file shows by itself (`virus/signs.rs`, `virus/trust.rs`),
//! what Windows Defender says (`virus/defender.rs`), and who else knows its fingerprint (`virus/online.rs`). The file itself leaves
//! this computer only after a yes for that one file. `virus/places.rs` knows where such things hide on a computer.
//!
//! NEXUS says "safe" only where somebody vouches for a file, otherwise that nothing was found, and by whom. It takes nothing away by itself: the Recycle Bin is
//! asked for by hand, file by file.

mod defender;
mod inside;
mod judge;
mod online;
mod places;
mod signs;
mod threat;
mod trust;

use crate::cleaner::recycle_file;
use crate::error::{NexusError, NexusResult};
use crate::logging::StructuredLogger;
use crate::tempmail::keyring::CredentialVault;
use defender::Said;
use inside::Inside;
use online::{Listed, Online, Opinion};
use places::{PLACES, Place, Seen, Spot};
use serde::Serialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use signs::{Kind, Sign, Weight, sign};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;
use threat::Threat;
use trust::Seal;

const KEY: &str = "virus_total_key";
const MOST_FILES: usize = 20_000;
/// Rows the page can show. Files without a find are only counted above this.
const MOST_ROWS: usize = 500;
/// A question for each, all of them free and none of them urgent.
const MOST_LISTED: usize = 60;
/// What VirusTotal is asked by itself: with a free key each question takes a quarter of a minute.
const MOST_ASKED: usize = 4;
/// And as often as this for what has something to clear up.
const MOST_CLEARED: usize = 20;
/// Programs inside archives that are asked about by themselves.
const MOST_INNER: usize = 4;
const TRUSTED: &str = "virus_trusted.json";

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Level { Quiet, Unread, Watch, Danger }

#[derive(Debug, Clone, Serialize)]
pub struct Row {
    pub id: u64,
    pub name: String,
    pub path: String,
    pub place: String,
    /// The line that starts it, for what starts by itself.
    pub line: String,
    pub size: u64,
    pub kind: String,
    pub sha256: String,
    pub level: Level,
    /// The level in one sentence.
    pub why: String,
    /// What kind of thing it is, when it is one.
    pub threat: Option<Threat>,
    /// There is somebody who vouches for it, not only nobody who speaks against it.
    pub safe: bool,
    /// The user said so: this very file, by its fingerprint.
    pub trusted: bool,
    pub signs: Vec<Sign>,
    pub seal: Option<Seal>,
    /// What Windows Defender calls it.
    pub defender: Option<String>,
    pub listed: Option<Listed>,
    pub virustotal: Option<Opinion>,
    /// What lies in it, for an archive.
    pub inside: Option<Inside>,
    /// How much of it has gone to VirusTotal.
    pub sent: Option<u64>,
    /// A copy the page brought: the file of the user is somewhere else.
    pub copy: bool,
    pub binned: bool,
    /// It could not be read, and why.
    pub wrong: String,
    #[serde(skip)]
    acts: bool,
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct Job {
    pub n: u64,
    /// files | pc
    pub what: String,
    /// working | done | stopped
    pub state: String,
    pub stage: String,
    pub done: usize,
    pub of: usize,
    /// Everything that was looked at, also what is not in the rows.
    pub looked: usize,
    pub rows: Vec<Row>,
    pub places: Vec<Place>,
    /// clean | found | off | failed, and why
    pub defender: String,
    pub defender_why: String,
    /// There was more in the folder than NEXUS looks at.
    pub more: bool,
    pub online: bool,
    pub began: i64,
    pub ended: Option<i64>,
}

#[derive(Clone)]
pub struct Virus {
    job: Arc<Mutex<Job>>,
    count: Arc<AtomicU64>,
    online: Online,
    keyring: CredentialVault,
    logger: StructuredLogger,
    data_dir: PathBuf,
}

fn invalid(m: impl Into<String>) -> NexusError {
    NexusError::Validation(m.into())
}

/// Puts the judgement on a row (`virus/judge.rs`).
fn weighed(r: &mut Row) {
    (r.level, r.why) = judge::judge(r);
    r.threat = judge::threat(r);
    r.safe = judge::safe(r);
}
/// How much there is to clear up: these are asked about first.
fn doubt(r: &Row) -> u8 {
    match r.level {
        Level::Danger => 3,
        Level::Watch => 2,
        _ => u8::from(r.defender.is_some() || r.signs.iter().any(|s| s.weight > Weight::Note)),
    }
}

fn fingerprint(path: &Path) -> std::io::Result<String> {
    let (mut f, mut h, mut b) = (std::fs::File::open(path)?, Sha256::new(), vec![0u8; 1024 * 1024]);
    loop {
        let n = f.read(&mut b)?;
        if n == 0 {
            return Ok(hex::encode(h.finalize()));
        }
        h.update(&b[..n]);
    }
}

/// Reads one file. One of `many` is read in part, and gets its fingerprint only when it is strange, or small and able to do something:
/// the others get it when somebody asks.
fn read(mut r: Row, path: Option<&Path>, many: bool) -> Row {
    let Some(path) = path else {
        weighed(&mut r);
        return r;
    };
    match std::fs::metadata(path) {
        Ok(m) if m.is_file() => r.size = m.len(),
        Ok(_) => {
            weighed(&mut r);
            return r;
        }
        Err(e) => {
            r.wrong = if r.copy { "It went away before NEXUS could look: an antivirus takes files away like that" } else if e.kind() == std::io::ErrorKind::NotFound { "The file is not there" } else { "Windows does not let NEXUS read it" }.into();
            weighed(&mut r);
            return r;
        }
    }
    let seen = signs::look(path, &r.name, many).and_then(|l| {
        r.acts = l.kind.acts();
        r.kind = l.label.into();
        r.signs.extend(l.signs);
        // A program can carry an archive behind it and take it apart by itself.
        let carries = l.kind == Kind::Program && !many && crate::unpack::carries(path);
        if (l.kind == Kind::Archive || carries) && let Ok((mut i, more)) = inside::open(path, &r.name, many, "") {
            // Apps and packages run as they are, whatever lies in them.
            i.runs |= ["jar", "apk", "xpi", "crx", "deb", "rpm", "pkg", "dmg"].contains(&signs::ext(&r.name).as_str());
            r.signs.extend(more);
            r.inside = Some(i).filter(|i| !carries || i.looked > 0);
        }
        if l.kind == Kind::Program || l.kind == Kind::Installer || signs::ext(&r.name) == "ps1" {
            r.seal = trust::seal(path);
        }
        if !many || r.acts && r.size < 32 * 1024 * 1024 || r.signs.iter().any(|s| s.weight > Weight::Note) {
            r.sha256 = fingerprint(path)?;
        }
        Ok(())
    });
    if let Err(e) = seen {
        // ERROR_VIRUS_INFECTED, ERROR_VIRUS_DELETED
        if matches!(e.raw_os_error(), Some(225 | 226)) && cfg!(windows) {
            r.signs.push(sign(Weight::Bad, "The antivirus of this computer does not let anybody open it: it says there is a virus in it"));
        } else {
            r.wrong = "It could not be read: another program holds it, or it is kept from NEXUS".into();
        }
    }
    weigh(&mut r);
    r.signs.sort_by(|a, b| b.weight.cmp(&a.weight));
    r.signs.dedup();
    weighed(&mut r);
    r
}
/// A name that Windows trusts explains much of what is only strange; that nobody signed it makes it stranger.
fn weigh(r: &mut Row) {
    match &r.seal {
        Some(Seal::Good { .. }) => {
            for s in r.signs.iter_mut().filter(|s| s.weight > Weight::Note && !s.sure && !s.text.contains("coins")) {
                s.weight = Weight::Note;
            }
        }
        Some(Seal::Broken) => r.signs.push(sign(Weight::Odd, "It was changed or damaged after it was signed. A download that was cut off looks the same")),
        Some(Seal::Stranger { by }) => r.signs.push(sign(Weight::Odd, if by.is_empty() { "It is signed by somebody Windows does not trust".into() } else { format!("It is signed by “{by}”, whom Windows does not trust") })),
        Some(Seal::None) => {
            let heavy = r.place == "running" && r.signs.iter().any(|s| s.text.starts_with("While NEXUS looked"));
            r.signs.push(sign(if heavy { Weight::Odd } else { Weight::Note }, "Nobody signed it. Many small programs are not signed, and neither are viruses"));
        }
        None => {}
    }
}

fn blank(name: String, path: &Path, place: &str) -> Row {
    Row {
        id: 0, name, path: if path.as_os_str().is_empty() { String::new() } else { crate::given::plain(path) }, place: place.into(), line: String::new(), size: 0, kind: String::new(), sha256: String::new(), level: Level::Quiet, why: String::new(), threat: None, safe: false, trusted: false, signs: vec![], seal: None,
        defender: None, listed: None, virustotal: None, inside: None, sent: None, copy: false, binned: false, wrong: String::new(), acts: false,
    }
}

/// What was chosen: a real path, and what it is called.
pub struct Chosen {
    pub path: PathBuf,
    pub name: String,
    pub copy: bool,
}

impl Virus {
    pub fn new(keyring: CredentialVault, logger: StructuredLogger, data_dir: PathBuf) -> NexusResult<Self> {
        Ok(Self { job: Arc::default(), count: Arc::default(), online: Online::new()?, keyring, logger, data_dir })
    }
    fn lock(&self) -> MutexGuard<'_, Job> {
        self.job.lock().unwrap_or_else(|e| e.into_inner())
    }
    pub fn now(&self) -> Job {
        self.lock().clone()
    }
    /// Changes the job, if it is still the one that was begun.
    fn with<T>(&self, n: u64, f: impl FnOnce(&mut Job) -> T) -> Option<T> {
        let mut j = self.lock();
        (j.n == n && j.state == "working").then(|| f(&mut j))
    }
    /// Changes one row, also after the look has ended.
    fn row(&self, id: u64, f: impl FnOnce(&mut Row)) -> bool {
        let mut j = self.lock();
        let found = j.rows.iter_mut().find(|r| r.id == id);
        let there = found.is_some();
        if let Some(r) = found {
            f(r);
            weighed(r);
        }
        there
    }
    fn of(&self, id: u64) -> NexusResult<Row> {
        self.lock().rows.iter().find(|r| r.id == id).cloned().ok_or_else(|| NexusError::NotFound("This file is not in the list any more.".into()))
    }
    fn trusted(&self) -> Vec<String> {
        std::fs::read(self.data_dir.join(TRUSTED)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
    }
    /// "I know this one": this very file raises nothing any more, here or anywhere else. Or not any longer.
    pub async fn trust(&self, id: u64, on: bool) -> NexusResult<Job> {
        let sha = self.printed(id).await?.sha256;
        let mut all = self.trusted();
        all.retain(|s| *s != sha);
        if on {
            all.push(sha.clone());
        }
        let (to, part) = (self.data_dir.join(TRUSTED), self.data_dir.join(format!("{TRUSTED}.part")));
        std::fs::write(&part, serde_json::to_vec(&all)?)?;
        std::fs::rename(part, to)?;
        let mut j = self.lock();
        for r in j.rows.iter_mut().filter(|r| r.sha256 == sha) {
            r.trusted = on;
            weighed(r);
        }
        Self::tally(&mut j);
        Ok(j.clone())
    }
    fn key(&self) -> Option<String> {
        self.keyring.get_secret(KEY).ok().flatten().map(|k| k.to_string()).filter(|k| !k.is_empty())
    }

    fn begin(&self, what: &str, online: bool) -> NexusResult<u64> {
        let mut j = self.lock();
        if j.state == "working" {
            return Err(invalid("NEXUS is still looking. Stop it first."));
        }
        Self::throw_copies(&j, &self.data_dir);
        let n = self.count.fetch_add(1, Ordering::SeqCst) + 1;
        *j = Job { n, what: what.into(), state: "working".into(), stage: "Getting ready".into(), online, began: chrono::Utc::now().timestamp(), ..Job::default() };
        Ok(n)
    }
    fn throw_copies(j: &Job, data_dir: &Path) {
        for r in j.rows.iter().filter(|r| r.copy && Path::new(&r.path).starts_with(data_dir.join("Staging"))) {
            let _ = std::fs::remove_file(&r.path);
        }
    }
    fn end(&self, n: u64) {
        self.with(n, |j| {
            j.state = "done".into();
            j.stage.clear();
            j.ended = Some(chrono::Utc::now().timestamp());
            j.rows.sort_by(|a, b| b.level.cmp(&a.level).then_with(|| a.id.cmp(&b.id)));
        });
    }
    pub fn stop(&self) -> Job {
        {
            let mut j = self.lock();
            if j.state == "working" {
                j.state = "stopped".into();
                j.stage.clear();
                j.ended = Some(chrono::Utc::now().timestamp());
                j.rows.sort_by(|a, b| b.level.cmp(&a.level).then_with(|| a.id.cmp(&b.id)));
                for p in j.places.iter_mut().filter(|p| p.state == "looking") {
                    p.state = "waiting".into();
                }
            }
        }
        self.now()
    }
    pub fn clear(&self) -> Job {
        self.stop();
        let mut j = self.lock();
        Self::throw_copies(&j, &self.data_dir);
        *j = Job::default();
        j.clone()
    }

    fn add(&self, n: u64, mut r: Row, show: bool) {
        if r.acts && !r.sha256.is_empty() && self.trusted().contains(&r.sha256) {
            r.trusted = true;
            weighed(&mut r);
        }
        self.with(n, |j| {
            j.looked += 1;
            if r.level == Level::Quiet && !show || j.rows.len() >= MOST_ROWS && r.level < Level::Watch {
                return;
            }
            // Something that matters always has room.
            if j.rows.len() >= MOST_ROWS {
                match j.rows.iter().rposition(|x| x.level < Level::Watch) { Some(i) => { j.rows.remove(i); } None => return }
            }
            r.id = self.count.fetch_add(1, Ordering::SeqCst) + 1;
            j.rows.push(r);
        });
    }

    // ───────────────────────────── files and folders ─────────────────────────────

    pub fn check(&self, chosen: Vec<Chosen>, online: bool) -> NexusResult<Job> {
        if chosen.is_empty() {
            return Err(invalid("Choose a file or a folder."));
        }
        let n = self.begin("files", online)?;
        let me = self.clone();
        tokio::spawn(async move {
            me.check_all(n, chosen).await;
            me.end(n);
        });
        Ok(self.now())
    }
    async fn check_all(&self, n: u64, chosen: Vec<Chosen>) {
        let roots: Vec<(PathBuf, bool)> = chosen.iter().map(|c| (c.path.clone(), c.path.is_dir())).collect();
        let me = self.clone();
        let _ = tokio::task::spawn_blocking(move || {
            let (mut all, mut more) = (Vec::new(), false);
            for c in chosen {
                if c.path.is_dir() {
                    let top = c.path.parent().unwrap_or(&c.path).to_path_buf();
                    let (files, rest) = crate::given::walk_all(&c.path, MOST_FILES - all.len().min(MOST_FILES));
                    more |= rest;
                    all.extend(files.into_iter().map(|p| { let name = p.strip_prefix(&top).unwrap_or(&p).to_string_lossy().replace('\\', "/"); Chosen { path: p, name, copy: false } }));
                } else {
                    all.push(c);
                }
            }
            let few = all.len() <= 200;
            me.with(n, |j| { j.of = all.len(); j.more = more; j.stage = "Reading what is in the files".into(); });
            for (i, c) in all.into_iter().enumerate() {
                if me.with(n, |j| j.done = i).is_none() {
                    return;
                }
                let short = c.name.rsplit('/').next().unwrap_or(&c.name).to_string();
                let mut r = blank(short, &c.path, if c.name.contains('/') { c.name.rsplit_once('/').map_or("", |x| x.0) } else { "" });
                r.copy = c.copy;
                me.add(n, read(r, Some(&c.path), !few), few);
            }
            me.with(n, |j| j.done = j.of);
        })
        .await;
        self.ask_defender(n, roots).await;
        self.ask_others(n).await;
    }

    async fn ask_defender(&self, n: u64, what: Vec<(PathBuf, bool)>) {
        if !defender::there() {
            self.with(n, |j| { j.defender = "off".into(); j.defender_why = if cfg!(windows) { "Windows Defender is not on this computer" } else { "Windows Defender is only on Windows" }.into(); });
            return;
        }
        if self.with(n, |j| { j.stage = "Windows Defender is looking".into(); j.done = 0; j.of = what.len(); j.defender = "clean".into(); }).is_none() {
            return;
        }
        for (i, (path, dir)) in what.into_iter().enumerate() {
            if self.with(n, |j| j.done = i).is_none() {
                return;
            }
            // Stopped in the middle, it is not waited for.
            let asked = defender::ask(&path, Duration::from_secs(if dir { 1200 } else { 300 }));
            tokio::pin!(asked);
            let said = loop {
                tokio::select! {
                    s = &mut asked => break s,
                    () = tokio::time::sleep(Duration::from_millis(400)) => if self.with(n, |_| ()).is_none() { return },
                }
            };
            match said {
                Said::Clean => {}
                Said::Found(list) => {
                    self.with(n, |j| j.defender = "found".into());
                    for (name, file) in list {
                        let file = if file.is_empty() { crate::given::plain(&path) } else { file };
                        let known = self.with(n, |j| j.rows.iter().find(|r| r.path.eq_ignore_ascii_case(&file)).map(|r| r.id)).flatten();
                        if let Some(id) = known {
                            self.row(id, |r| r.defender = Some(name));
                            // With a fingerprint it can be asked about, and trusted.
                            if let Ok(r) = self.printed(id).await && self.trusted().contains(&r.sha256) {
                                self.row(id, |r| r.trusted = true);
                            }
                        } else {
                            let p = PathBuf::from(&file);
                            let mut r = blank(p.file_name().map_or_else(|| file.clone(), |f| f.to_string_lossy().into_owned()), &p, "");
                            r.defender = Some(name);
                            let r = tokio::task::spawn_blocking(move || read(r, Some(&p), false)).await;
                            if let Ok(r) = r { self.add(n, r, true); }
                        }
                    }
                }
                Said::Off => {
                    self.with(n, |j| { j.defender = "off".into(); j.defender_why = "Windows Defender is switched off: another antivirus may be doing its work".into(); });
                    return;
                }
                Said::Failed(why) => { self.with(n, |j| if j.defender != "found" { j.defender = "failed".into(); j.defender_why = why; }); }
            }
        }
    }

    /// The fingerprints, the strangest first.
    /// A second round takes only what was found meanwhile.
    async fn ask_others(&self, n: u64) {
        let Some((true, mut all)) = self.with(n, |j| (j.online, j.rows.iter().filter(|r| !r.sha256.is_empty() && !r.trusted && (r.listed.is_none() || r.defender.is_some() && r.virustotal.is_none())).map(|r| (r.id, r.sha256.clone(), doubt(r), r.acts)).collect::<Vec<_>>())) else { return };
        let few = all.len() <= 12;
        all.sort_by(|a, b| b.2.cmp(&a.2).then(b.3.cmp(&a.3)));
        let ask: Vec<_> = all.iter().filter(|r| few || r.3 || r.2 > 0).take(MOST_LISTED).cloned().collect();
        self.with(n, |j| { j.stage = "Asking who knows these files".into(); j.done = 0; j.of = ask.len(); });
        let mut known = vec![];
        for (i, (id, sha, ..)) in ask.iter().enumerate() {
            if self.with(n, |j| j.done = i).is_none() {
                return;
            }
            let l = self.online.listed(sha).await;
            if l.state == "known" { known.push(*id); }
            let gone = l.state == "failed";
            self.row(*id, |r| r.listed = Some(l));
            // No line: the others would wait for nothing, one after the other.
            if gone { break; }
        }
        let Some(key) = self.key() else { return };
        let (open, rest): (Vec<_>, Vec<_>) = ask.into_iter().partition(|r| r.2 > 0);
        let more = MOST_ASKED.saturating_sub(open.len());
        let ask: Vec<_> = open.into_iter().take(MOST_CLEARED).chain(rest.into_iter().filter(|r| !known.contains(&r.0)).take(more)).collect();
        self.with(n, |j| { j.stage = "Asking VirusTotal".into(); j.done = 0; j.of = ask.len(); });
        for (i, (id, sha, ..)) in ask.iter().enumerate() {
            if self.with(n, |j| j.done = i).is_none() {
                return;
            }
            let o = self.online.virustotal(&key, sha).await;
            let over = matches!(o.state.as_str(), "busy" | "key" | "failed");
            self.row(*id, |r| r.virustotal = Some(o));
            if over { return; }
        }
        self.ask_inside(n, &key).await;
    }
    /// Seventy antiviruses know an archive seldom, and what is in it often.
    async fn ask_inside(&self, n: u64, key: &str) {
        let Some(ask) = self.with(n, |j| {
            let mut all: Vec<(Weight, u64, String)> = j.rows.iter().filter(|r| r.level < Level::Danger && !r.trusted).flat_map(|r| r.inside.iter().flat_map(|i| &i.things).filter(|t| !t.sha256.is_empty() && t.virustotal.is_none()).filter_map(|t| {
                let worst = t.signs.iter().map(|s| s.weight).max().unwrap_or(Weight::Note);
                (t.program || worst > Weight::Note).then(|| (worst, r.id, t.sha256.clone()))
            })).collect();
            all.sort_by(|a, b| b.0.cmp(&a.0));
            let mut had = std::collections::HashSet::new();
            all.retain(|x| had.insert(x.2.clone()));
            all.truncate(MOST_INNER);
            (j.stage, j.done, j.of) = ("Asking VirusTotal about what is inside".into(), 0, all.len());
            all
        }) else { return };
        for (i, (_, id, sha)) in ask.iter().enumerate() {
            if self.with(n, |j| j.done = i).is_none() {
                return;
            }
            let o = self.online.virustotal(key, sha).await;
            let over = matches!(o.state.as_str(), "busy" | "key" | "failed");
            self.row(*id, |r| for t in r.inside.iter_mut().flat_map(|i| &mut i.things).filter(|t| t.sha256 == *sha) { t.virustotal = Some(o.clone()); });
            if over { return; }
        }
    }

    // ───────────────────────────── this computer ─────────────────────────────

    pub fn sweep(&self, online: bool) -> NexusResult<Job> {
        let n = self.begin("pc", online)?;
        self.with(n, |j| {
            j.places = PLACES.iter().map(|p| Place { id: (*p).into(), state: "waiting".into(), ..Place::default() }).collect();
            j.of = PLACES.len();
        });
        let me = self.clone();
        tokio::spawn(async move {
            me.sweep_all(n).await;
            me.end(n);
        });
        Ok(self.now())
    }
    async fn sweep_all(&self, n: u64) {
        let me = self.clone();
        let own = std::fs::canonicalize(&self.data_dir).unwrap_or_else(|_| self.data_dir.clone());
        let _ = tokio::task::spawn_blocking(move || {
            let mut had: Vec<(PathBuf, Vec<Sign>)> = vec![];
            for (i, id) in PLACES.iter().enumerate() {
                let set = |f: &dyn Fn(&mut Place)| me.with(n, |j| { j.done = i; j.stage = "Looking where they hide".into(); if let Some(p) = j.places.iter_mut().find(|p| p.id == *id) { f(p); } }).is_some();
                if !set(&|p| p.state = "looking".into()) {
                    return;
                }
                match places::visit(id) {
                    Seen::Nowhere => { set(&|p| p.state = "none".into()); }
                    Seen::Closed(why) => { set(&|p| { p.state = "closed".into(); p.why = why.into(); }); }
                    Seen::Spots(spots, looked) => {
                        for s in spots {
                            if me.with(n, |_| ()).is_none() {
                                return;
                            }
                            me.spot(n, s, &own, &mut had);
                        }
                        set(&|p| { p.state = "done".into(); p.looked = looked; });
                    }
                }
                me.with(n, |j| {
                    let odd = j.rows.iter().filter(|r| r.place == *id && r.level == Level::Danger).count();
                    if let Some(p) = j.places.iter_mut().find(|p| p.id == *id) { p.odd = odd; }
                });
            }
            me.with(n, |j| j.done = j.of);
        })
        .await;
        // Those who answer at once come first: Windows Defender may need many minutes for a full folder of downloads.
        self.ask_others(n).await;
        // Windows Defender: the folders where things land, and what starts from elsewhere.
        let mut ask: Vec<(PathBuf, bool)> = [dirs::download_dir(), Some(std::env::temp_dir())].into_iter().flatten().filter(|p| p.is_dir()).map(|p| (p, true)).collect();
        let files = self.now().rows.into_iter().filter(|r| r.place != "browsers" && !r.path.is_empty()).map(|r| PathBuf::from(r.path)).filter(|p| p.is_file() && !ask.iter().any(|(d, _)| p.starts_with(d))).take(40).collect::<Vec<_>>();
        ask.extend(files.into_iter().map(|p| (p, false)));
        self.ask_defender(n, ask).await;
        // What it found is asked about as well, before anybody is alarmed.
        if self.now().rows.iter().any(|r| r.defender.is_some() && r.virustotal.is_none()) {
            self.ask_others(n).await;
        }
        self.with(n, Self::tally);
    }
    /// How many things in each place still need a look.
    fn tally(j: &mut Job) {
        for p in &mut j.places {
            p.odd = j.rows.iter().filter(|r| r.place == p.id && r.level == Level::Danger && !r.binned).count();
        }
    }
    fn spot(&self, n: u64, s: Spot, own: &Path, had: &mut Vec<(PathBuf, Vec<Sign>)>) {
        let real = s.path.as_ref().and_then(|p| std::fs::canonicalize(p).ok());
        // NEXUS itself is not a find, and what was seen in one place is told once, unless the second place has more to say.
        if real.as_ref().is_some_and(|r| r.starts_with(own) || std::env::current_exe().is_ok_and(|e| std::fs::canonicalize(e).is_ok_and(|e| e == *r))) {
            return;
        }
        if let Some(r) = &real {
            if had.iter().any(|(p, l)| p == r && s.signs.iter().all(|x| l.contains(x))) {
                return;
            }
            had.push((r.clone(), s.signs.clone()));
        }
        let mut r = blank(s.name, s.path.as_deref().unwrap_or(Path::new("")), s.place);
        r.line = s.line;
        r.signs = s.signs;
        // The program of a line that lends itself (powershell, cmd) belongs to Windows; the manifest of an extension is no program.
        let lends = !r.line.is_empty() && s.path.as_deref().is_some_and(places::lent);
        let file = real.filter(|p| !lends && (s.place != "browsers" && s.place != "hooks" || signs::runs_by_name(&p.to_string_lossy())));
        if r.place != "running" && !r.line.is_empty() && file.is_none() && s.path.as_ref().is_some_and(|p| p.is_absolute() && !p.exists()) {
            r.signs.push(sign(Weight::Note, "What it starts is not there any more"));
        }
        let shown = r.name.clone();
        if let Some(p) = &file {
            // The words of a file are judged by its own name, not by what the entry is called.
            r.name = p.file_name().map(|f| f.to_string_lossy().into_owned()).unwrap_or_default();
        }
        let mut r = read(r, file.as_deref(), true);
        r.name = shown;
        self.add(n, r, true);
    }

    // ───────────────────────────── one file, by hand ─────────────────────────────

    /// The row with its fingerprint, taken now if nobody needed it before.
    async fn printed(&self, id: u64) -> NexusResult<Row> {
        let r = self.of(id)?;
        if !r.sha256.is_empty() {
            return Ok(r);
        }
        let p = PathBuf::from(&r.path);
        if !p.is_file() {
            return Err(invalid("There is no file to ask about."));
        }
        let sha = tokio::task::spawn_blocking(move || fingerprint(&p)).await.map_err(|e| NexusError::Internal(e.to_string()))??;
        self.row(id, |r| r.sha256 = sha);
        self.of(id)
    }

    pub async fn ask(&self, id: u64) -> NexusResult<Job> {
        let key = self.key().ok_or_else(|| invalid("VirusTotal wants a key. It is free: add it with the button at the top."))?;
        let r = self.printed(id).await?;
        self.row(id, |r| r.virustotal = Some(Opinion { state: "waiting".into(), ..Opinion::default() }));
        let o = self.online.virustotal(&key, &r.sha256).await;
        self.row(id, |r| r.virustotal = Some(o));
        Ok(self.now())
    }

    /// The file leaves this computer. Only with a yes that names this one file.
    pub async fn send(&self, id: u64, confirmed: bool) -> NexusResult<Job> {
        if !confirmed {
            return Err(invalid("Sending a file to VirusTotal needs a yes: others can read it there."));
        }
        let key = self.key().ok_or_else(|| invalid("VirusTotal wants a key. It is free: add it with the button at the top."))?;
        let r = self.printed(id).await?;
        if r.size > online::MOST_SENT {
            return Err(invalid("VirusTotal takes files up to 650 MB."));
        }
        if r.sent.is_some() && r.virustotal.as_ref().is_some_and(|v| v.state == "waiting") {
            return Ok(self.now());
        }
        self.row(id, |r| { r.sent = Some(0); r.virustotal = Some(Opinion { state: "waiting".into(), ..Opinion::default() }); });
        self.logger.info("virus", "A file was sent to VirusTotal at the user's request.");
        let me = self.clone();
        tokio::spawn(async move {
            let path = PathBuf::from(&r.path);
            // What was looked at is what is sent.
            let same = { let p = path.clone(); tokio::task::spawn_blocking(move || fingerprint(&p)).await.ok().and_then(Result::ok) };
            let o = if same.as_deref() != Some(r.sha256.as_str()) {
                Opinion { state: "failed".into(), why: "The file has changed since NEXUS looked at it. Look again first".into(), ..Opinion::default() }
            } else {
                let (him, size) = (me.clone(), r.size);
                match me.online.send(&key, &path, &r.name, move |n| { him.row(id, |r| r.sent = Some(n.min(size))); }).await {
                    Err(o) => o,
                    // Nobody had it before: who has learnt nothing about it yet says nothing.
                    Ok(a) => match me.look_ended(id, &key, &a, &r.sha256).await { Some(o) => Opinion { fresh: true, ..o }, None => return },
                }
            };
            me.row(id, |r| { r.virustotal = Some(o); r.sent = None; });
        });
        Ok(self.now())
    }

    /// A queue: minutes as a rule, and then NEXUS stops asking. Nothing when the row has gone.
    async fn look_ended(&self, id: u64, key: &str, look: &str, sha: &str) -> Option<Opinion> {
        for _ in 0..80 {
            if !self.row(id, |_| ()) { return None; }
            if let Some(o) = self.online.finished(key, look, sha).await { return Some(o); }
        }
        Some(Opinion { state: "failed".into(), why: "VirusTotal is still looking. Ask it again later".into(), ..Opinion::default() })
    }

    /// VirusTotal looks once more at a file it has, with what the antiviruses know today.
    pub async fn again(&self, id: u64) -> NexusResult<Job> {
        let key = self.key().ok_or_else(|| invalid("VirusTotal wants a key. It is free: add it with the button at the top."))?;
        let r = self.printed(id).await?;
        let Some(old) = r.virustotal.clone().filter(|v| v.state == "known") else { return Err(invalid("VirusTotal does not have this file yet.")) };
        self.row(id, |r| r.virustotal = Some(Opinion { state: "waiting".into(), ..old.clone() }));
        let me = self.clone();
        tokio::spawn(async move {
            let o = match me.online.again(&key, &r.sha256).await {
                Ok(a) => match me.look_ended(id, &key, &a, &r.sha256).await { Some(o) => o, None => return },
                Err(o) => o,
            };
            // What was known stays when the new look did not come about.
            me.row(id, |r| r.virustotal = Some(if o.state == "known" { Opinion { known_as: old.known_as.clone(), ..o } } else { Opinion { why: o.why, ..old } }));
        });
        Ok(self.now())
    }

    /// Looks into a locked archive. The password is used for this and kept nowhere.
    pub async fn unlock(&self, id: u64, password: String) -> NexusResult<Job> {
        let r = self.of(id)?;
        if !r.inside.as_ref().is_some_and(|i| i.locked) {
            return Err(invalid("This one is not locked."));
        }
        if password.is_empty() {
            return Err(invalid("Write the password first."));
        }
        let (path, name) = (PathBuf::from(&r.path), r.name.clone());
        let got = tokio::task::spawn_blocking(move || inside::open(&path, &name, false, &password)).await.map_err(|e| NexusError::Internal(e.to_string()))?;
        let Ok((i, more)) = got else { return Err(invalid("This password does not open it.")) };
        self.row(id, |r| {
            r.signs.retain(|s| !s.hides && !s.text.starts_with("Inside, "));
            r.signs.extend(more);
            r.signs.sort_by(|a, b| b.weight.cmp(&a.weight));
            r.inside = Some(i);
        });
        // What came to light is asked about, while the page is already told.
        if let (Some(key), true) = (self.key(), self.now().online) {
            let (me, found) = (self.clone(), self.of(id)?);
            tokio::spawn(async move {
                for t in found.inside.iter().flat_map(|i| &i.things).filter(|t| t.program).take(MOST_INNER) {
                    let o = me.online.virustotal(&key, &t.sha256).await;
                    if !me.row(id, |r| for x in r.inside.iter_mut().flat_map(|i| &mut i.things).filter(|x| x.sha256 == t.sha256) { x.virustotal = Some(o.clone()); }) { return; }
                }
            });
        }
        Ok(self.now())
    }

    /// The folder it lies in, to be opened.
    pub fn folder_of(&self, id: u64) -> NexusResult<PathBuf> {
        let r = self.of(id)?;
        if r.copy || r.path.is_empty() {
            return Err(invalid("This one came through the window of NEXUS. It lies where you took it from."));
        }
        let p = PathBuf::from(r.path);
        p.parent().filter(|d| d.is_dir()).map(Path::to_path_buf).ok_or_else(|| NexusError::NotFound("The folder is not there any more.".into()))
    }

    pub fn bin(&self, id: u64, confirmed: bool) -> NexusResult<Job> {
        let r = self.of(id)?;
        if !confirmed {
            return Err(invalid("Moving a file to the Recycle Bin needs a yes."));
        }
        if r.level < Level::Watch || r.copy || r.path.is_empty() || matches!(r.place.as_str(), "hooks" | "browsers") {
            return Err(invalid("NEXUS does not take this one away."));
        }
        let low = r.path.to_lowercase();
        let real = std::fs::canonicalize(&r.path).map_err(|_| NexusError::NotFound("The file is not there any more.".into()))?;
        if low.starts_with(r"c:\windows\") && !low.contains(r"\temp\") || ["/usr/", "/bin/", "/sbin/", "/lib", "/etc/"].iter().any(|d| real.starts_with(d)) {
            return Err(invalid("This lies in a folder of the system. Let Windows Defender deal with it."));
        }
        if !r.sha256.is_empty() && fingerprint(&real).ok().as_deref() != Some(r.sha256.as_str()) {
            return Err(invalid("The file has changed since NEXUS looked at it. Look again first."));
        }
        recycle_file(Path::new(&r.path), &self.data_dir, &self.logger)?;
        self.row(id, |r| r.binned = true);
        Self::tally(&mut self.lock());
        Ok(self.now())
    }

    pub async fn handle(&self, cmd: &str, args: &Value) -> NexusResult<Value> {
        let id = || args["id"].as_u64().ok_or_else(|| invalid("Which file?"));
        let yes = args["confirmed"].as_bool() == Some(true);
        Ok(match cmd {
            "virus_now" => serde_json::to_value(self.now())?,
            "virus_stop" => serde_json::to_value(self.stop())?,
            "virus_clear" => serde_json::to_value(self.clear())?,
            "virus_sweep" => serde_json::to_value(self.sweep(args["online"].as_bool() == Some(true))?)?,
            "virus_ask" => serde_json::to_value(self.ask(id()?).await?)?,
            "virus_again" => serde_json::to_value(self.again(id()?).await?)?,
            "virus_unlock" => serde_json::to_value(self.unlock(id()?, args["password"].as_str().unwrap_or("").to_string()).await?)?,
            "virus_trust" => serde_json::to_value(self.trust(id()?, args["on"].as_bool() == Some(true)).await?)?,
            "virus_send" => serde_json::to_value(self.send(id()?, yes).await?)?,
            "virus_bin" => {
                let (me, id) = (self.clone(), id()?);
                serde_json::to_value(tokio::task::spawn_blocking(move || me.bin(id, yes)).await.map_err(|e| NexusError::Internal(e.to_string()))??)?
            }
            "virus_key" => json!({ "there": self.key().is_some(), "defender": defender::there() }),
            "virus_key_save" => {
                let k = args["key"].as_str().unwrap_or("").trim().to_string();
                if k.len() != 64 || !k.bytes().all(|b| b.is_ascii_hexdigit()) {
                    return Err(invalid("A VirusTotal key has 64 letters and numbers. Copy all of it."));
                }
                self.online.try_key(&k).await?;
                self.keyring.put_secret(KEY, &k)?;
                json!({ "there": true })
            }
            "virus_key_delete" => {
                self.keyring.delete_secret(KEY)?;
                json!({ "there": false })
            }
            _ => return Err(NexusError::NotFound(format!("Unknown command {cmd}"))),
        })
    }
}

#[cfg(test)]
mod cases;
#[cfg(test)]
mod tests;
