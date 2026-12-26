//! System Cleaner › Tidy and Rename: puts the files of one folder into folders, or gives many files new names. The page makes the plan and shows it;
//! here it is checked, written down and done. Nothing is ever written over, nothing is deleted, and every round can be taken back.
use crate::db::Database;
use crate::error::{NexusError, NexusResult};
use crate::names;
use chrono::{DateTime, Local, NaiveDate, NaiveDateTime, TimeZone, Utc};
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{BTreeSet, HashSet};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

/// More than this in one folder is no longer something one looks through.
const MOST: usize = 5000;
/// So many rounds can be taken back.
const ROUNDS: i64 = 40;

#[derive(Serialize, Debug, Clone)]
pub struct Found {
    /// Below the folder, with `/` between the parts.
    pub name: String,
    pub size: u64,
    /// When it was changed, as the clock of this computer says it.
    pub changed: String,
    /// When a photo or a film was made: written by the camera, or in the name. Never guessed from `changed`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub taken: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub by: Option<&'static str>,
}
#[derive(Serialize, Debug)]
pub struct Look {
    pub path: String,
    pub name: String,
    pub files: Vec<Found>,
    /// Files that stay where they are, and why.
    pub left: Vec<(String, &'static str)>,
    pub folders: Vec<String>,
    /// There are more than fit in one look.
    pub more: bool,
    /// Something to think about before anything is moved here.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub careful: Option<String>,
}
#[derive(Deserialize, Serialize, Debug, Clone)]
pub struct Move {
    pub from: String,
    pub to: String,
}
#[derive(Serialize, Debug, Default)]
pub struct Done {
    pub id: String,
    pub done: usize,
    /// Those whose name was taken and that got a number.
    pub numbered: usize,
    pub failed: Vec<(String, String)>,
}
#[derive(Serialize, Debug, Clone, Default)]
pub struct Progress {
    pub running: bool,
    pub done: usize,
    pub total: usize,
}

#[derive(Clone)]
pub struct OrderManager {
    db: Database,
    now: Arc<Mutex<Progress>>,
    stop: Arc<AtomicBool>,
}

fn invalid(m: impl Into<String>) -> NexusError {
    NexusError::Validation(m.into())
}
fn stamp(t: std::time::SystemTime) -> String {
    DateTime::<Local>::from(t).format("%Y-%m-%dT%H:%M:%S").to_string()
}

/* ---------------------------------------------------------------- which folders */

/// A folder of a person, never one of the system or of a program.
pub(crate) fn allowed(path: &str) -> NexusResult<PathBuf> {
    let p = Path::new(path.trim());
    if !p.is_absolute() {
        return Err(invalid("Choose a folder first."));
    }
    let real = p.canonicalize().map_err(|_| invalid("This folder is not there."))?;
    if !real.is_dir() {
        return Err(invalid("This is a file, not a folder."));
    }
    let real = PathBuf::from(real.to_string_lossy().trim_start_matches(r"\\?\"));
    if real.parent().is_none() {
        return Err(invalid("This is a whole disk. Choose a folder in it."));
    }
    if dirs::home_dir().and_then(|h| h.canonicalize().ok()).is_some_and(|h| h.to_string_lossy().trim_start_matches(r"\\?\") == real.to_string_lossy()) {
        return Err(invalid("This folder holds all your other folders, and Windows needs them where they are. Choose one of them."));
    }
    let low = format!("{}/", real.to_string_lossy().replace('\\', "/").to_lowercase());
    let of = |k: &str| std::env::var(k).ok().map(|v| format!("{}/", v.replace('\\', "/").to_lowercase()));
    let system: Vec<String> = if cfg!(windows) {
        ["SystemRoot", "ProgramFiles", "ProgramFiles(x86)", "ProgramData", "APPDATA", "LOCALAPPDATA"].iter().filter_map(|k| of(k)).collect()
    } else {
        ["/bin/", "/boot/", "/dev/", "/etc/", "/lib/", "/proc/", "/run/", "/sbin/", "/sys/", "/usr/", "/var/lib/"].iter().map(|s| s.to_string()).collect()
    };
    // A folder for passing things on lies in there on every Windows, and tests on it.
    let temp = std::env::temp_dir().canonicalize().ok().map(|t| format!("{}/", t.to_string_lossy().trim_start_matches(r"\\?\").replace('\\', "/").to_lowercase()));
    if system.iter().any(|s| low.starts_with(s.as_str())) && !temp.is_some_and(|t| low.starts_with(&t) && low != t) {
        return Err(invalid("This folder belongs to Windows or to a program. Its files have to stay where they are."));
    }
    if real.ancestors().any(|a| a.join("nexus.db").exists()) {
        return Err(invalid("NEXUS keeps its own things in this folder."));
    }
    if low.contains("/$recycle.bin/") || low.contains("/system volume information/") {
        return Err(invalid("This folder belongs to Windows."));
    }
    Ok(real)
}

const STILL_COMING: [&str; 10] = ["crdownload", "part", "partial", "download", "opdownload", "aria2", "!ut", "!qb", "tmp", "unconfirmed"];
const PHOTOS: [&str; 14] = ["jpg", "jpeg", "heic", "heif", "tif", "tiff", "png", "webp", "avif", "dng", "cr2", "nef", "arw", "orf"];
const FILMS: [&str; 5] = ["mp4", "mov", "m4v", "3gp", "3g2"];

fn hidden(name: &str, _m: &std::fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if _m.file_attributes() & 0x6 != 0 {
            return true;
        }
    }
    name.starts_with('.') || ["desktop.ini", "thumbs.db"].contains(&name.to_lowercase().as_str())
}
fn ending(name: &str) -> String {
    name.rsplit_once('.').map(|(a, b)| if a.is_empty() { "" } else { b }).unwrap_or("").to_lowercase()
}

/// The day in a name, "IMG-20240512-WA0001", "Screenshot 2024-05-12 at 10.22.01": only a real day, alone among other numbers.
fn day_in(name: &str) -> Option<String> {
    let b = name.as_bytes();
    let digit = |i: usize| b.get(i).is_some_and(u8::is_ascii_digit);
    let num = |i: usize, n: usize| -> Option<(u32, usize)> { (0..n).all(|k| digit(i + k)).then(|| (name[i..i + n].parse().unwrap_or(0), i + n)) };
    let skip = |i: usize| if matches!(b.get(i), Some(b'-' | b'_' | b'.' | b':')) { i + 1 } else { i };
    for i in 0..b.len() {
        if i > 0 && digit(i - 1) {
            continue;
        }
        let Some((y, a)) = num(i, 4).filter(|(y, _)| (1990..=2099).contains(y)) else { continue };
        let Some((m, c)) = num(skip(a), 2) else { continue };
        let Some((d, e)) = num(skip(c), 2) else { continue };
        let Some(day) = NaiveDate::from_ymd_opt(y as i32, m, d).filter(|d| *d <= Local::now().date_naive()) else { continue };
        if digit(e) {
            continue;
        }
        // The time may follow, after a sign or a word such as "at".
        let rest = name[e..].find(|c: char| c.is_ascii_digit()).filter(|n| *n > 0 && *n <= 6).map(|n| e + n);
        let time = rest.and_then(|t| {
            let (h, t) = num(t, 2)?;
            let (m, t) = num(skip(t), 2)?;
            let (s, t) = num(skip(t), 2)?;
            (h < 24 && m < 60 && s < 60 && !digit(t)).then(|| format!("{h:02}:{m:02}:{s:02}"))
        });
        return Some(format!("{day}T{}", time.unwrap_or_else(|| "00:00:00".into())));
    }
    None
}
/// When a photo or a film was made, and who says so.
fn taken(path: &Path, name: &str) -> Option<(String, &'static str)> {
    let end = ending(name);
    if PHOTOS.contains(&end.as_str()) {
        let read = || -> Option<String> {
            let mut f = std::io::BufReader::new(std::fs::File::open(path).ok()?);
            let mut r = exif::Reader::new();
            r.continue_on_error(true);
            let e = r.read_from_container(&mut f).or_else(|e| e.distill_partial_result(|_| ())).ok()?;
            let v = e.get_field(exif::Tag::DateTimeOriginal, exif::In::PRIMARY)?;
            let exif::Value::Ascii(list) = &v.value else { return None };
            let t = NaiveDateTime::parse_from_str(std::str::from_utf8(list.first()?).ok()?.trim_matches(['\0', ' ']), "%Y:%m:%d %H:%M:%S").ok()?;
            (t.and_utc().timestamp() > 86_400 * 365).then(|| t.format("%Y-%m-%dT%H:%M:%S").to_string())
        };
        if let Some(t) = read() {
            return Some((t, "camera"));
        }
    } else if FILMS.contains(&end.as_str())
        && let Some(t) = crate::inspect::media::film_date(path).and_then(|t| NaiveDateTime::parse_from_str(&t, "%Y-%m-%dT%H:%M:%S").ok())
    {
        return Some((Utc.from_utc_datetime(&t).with_timezone(&Local).format("%Y-%m-%dT%H:%M:%S").to_string(), "camera"));
    }
    day_in(name).map(|t| (t, "name"))
}

/// The folder as it is now. `dates` reads into the photos and films, which takes longer.
pub fn look(path: &str, dates: bool, deep: bool) -> NexusResult<Look> {
    let root = allowed(path)?;
    let mut out = Look { path: root.to_string_lossy().into_owned(), name: root.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(), files: vec![], left: vec![], folders: vec![], more: false, careful: None };
    let (mut open, mut parts) = (vec![(root.clone(), String::new(), 0)], 0);
    while let Some((dir, before, depth)) = open.pop() {
        let list = match std::fs::read_dir(&dir) {
            Ok(l) => l,
            Err(e) if before.is_empty() => return Err(e.into()),
            // One closed folder further down does not hide the others.
            Err(_) => continue,
        };
        for e in list.flatten() {
            let name = e.file_name().to_string_lossy().into_owned();
            // The size and the date come from the folder itself: a file that lies in the cloud is not fetched for them.
            let (Ok(kind), Ok(m)) = (e.file_type(), e.metadata()) else { continue };
            if kind.is_symlink() || hidden(&name, &m) {
                continue;
            }
            if m.is_dir() {
                if depth == 0 { out.folders.push(name.clone()); }
                if deep && depth < 6 { open.push((e.path(), format!("{before}{name}/"), depth + 1)); }
                continue;
            }
            let end = ending(&name);
            if STILL_COMING.contains(&end.as_str()) {
                out.left.push((format!("{before}{name}"), "still coming"));
                continue;
            }
            if ["lnk", "url", "desktop"].contains(&end.as_str()) {
                out.left.push((format!("{before}{name}"), "a shortcut"));
                continue;
            }
            parts += usize::from(["dll", "so", "sys"].contains(&end.as_str()));
            if out.files.len() >= MOST {
                out.more = true;
                continue;
            }
            out.files.push(Found { name: format!("{before}{name}"), size: m.len(), changed: m.modified().map(stamp).unwrap_or_default(), taken: None, by: None });
        }
    }
    if parts > 2 {
        return Err(invalid("This looks like the folder of a program. It would no longer start if its files were moved or had other names."));
    }
    if [".git", "package.json", "Cargo.toml", "node_modules", "pom.xml", "CMakeLists.txt"].iter().any(|n| root.join(n).exists()) {
        out.careful = Some("This looks like the folder of a project. Its files find each other by their names and places.".into());
    }
    out.files.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    out.folders.sort_by_key(|n| n.to_lowercase());
    // The disk gives them in any order: the same folder has to look the same twice.
    out.left.sort_by_key(|(n, _)| n.to_lowercase());
    if dates {
        // Four at a time: most of the wait is for the disk.
        let size = out.files.len().div_ceil(4).max(1);
        std::thread::scope(|s| {
            for part in out.files.chunks_mut(size) {
                let root = &root;
                s.spawn(move || for f in part { (f.taken, f.by) = taken(&root.join(&f.name), f.name.rsplit('/').next().unwrap_or(&f.name)).unzip(); });
            }
        });
    }
    Ok(out)
}

/* ---------------------------------------------------------------- moving */

/// A place below the folder: no way out of it, and only names every disk takes.
fn below(to: &str) -> NexusResult<PathBuf> {
    let p = Path::new(to);
    let mut out = PathBuf::new();
    for c in p.components() {
        let Component::Normal(n) = c else { return Err(invalid(format!("“{to}” is not a place in this folder."))) };
        let n = n.to_string_lossy();
        if names::safe(&n, 240).as_deref() != Some(n.as_ref()) {
            return Err(invalid(format!("“{n}” cannot be the name of a file or a folder.")));
        }
        out.push(n.as_ref());
    }
    if out.as_os_str().is_empty() || out.components().count() > 8 || to.contains('\\') {
        return Err(invalid(format!("“{to}” is not a place in this folder.")));
    }
    Ok(out)
}

/// Moves only when nothing is there: `rename` alone would write over it.
fn go(from: &Path, to: &Path) -> std::io::Result<()> {
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        #[link(name = "kernel32")]
        unsafe extern "system" {
            fn MoveFileExW(from: *const u16, to: *const u16, flags: u32) -> i32;
        }
        let wide = |p: &Path| p.as_os_str().encode_wide().chain([0]).collect::<Vec<u16>>();
        // Without "replace existing", and never as a copy to another disk.
        if unsafe { MoveFileExW(wide(from).as_ptr(), wide(to).as_ptr(), 0) } == 0 {
            return Err(std::io::Error::last_os_error());
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        if std::fs::symlink_metadata(to).is_ok() {
            return Err(std::io::ErrorKind::AlreadyExists.into());
        }
        std::fs::rename(from, to)
    }
}
fn why(e: &std::io::Error) -> String {
    match (e.raw_os_error(), e.kind()) {
        (Some(32 | 33), _) if cfg!(windows) => "Another program is using it.".into(),
        (Some(206 | 3), _) if cfg!(windows) => "Its place would have too long a name.".into(),
        (_, std::io::ErrorKind::PermissionDenied) => "Windows does not allow it, or another program is using it.".into(),
        (_, std::io::ErrorKind::NotFound) => "It is not there any more.".into(),
        (_, std::io::ErrorKind::AlreadyExists) => "Something with this name came in between.".into(),
        _ => NexusError::from(std::io::Error::from(e.kind())).to_string(),
    }
}
/// Disks of Windows take "Foto" and "foto" for the same name, so two such places are one everywhere.
fn same(p: &Path) -> String {
    p.to_string_lossy().replace('\\', "/").to_lowercase()
}

impl OrderManager {
    pub fn new(db: Database) -> Self {
        Self { db, now: Arc::default(), stop: Arc::default() }
    }
    fn table(&self) -> NexusResult<()> {
        self.db.with_conn(|c| {
            c.execute_batch("CREATE TABLE IF NOT EXISTS order_rounds(id TEXT PRIMARY KEY, what TEXT NOT NULL, root TEXT NOT NULL, moves_json TEXT NOT NULL, folders_json TEXT NOT NULL, at TEXT NOT NULL, state TEXT NOT NULL); CREATE TABLE IF NOT EXISTS order_rules(id INTEGER PRIMARY KEY CHECK (id = 1), rules_json TEXT NOT NULL)")?;
            Ok(())
        })
    }
    pub fn progress(&self) -> Progress {
        self.now.lock().map(|p| p.clone()).unwrap_or_default()
    }
    pub fn stop(&self) {
        self.stop.store(true, Ordering::Relaxed);
    }
    fn tell(&self, running: bool, done: usize, total: usize) {
        if let Ok(mut p) = self.now.lock() {
            *p = Progress { running, done, total };
        }
    }

    /// Does what the page has shown. First the whole round is written down with its final places: also after a power cut it can be taken back.
    pub fn apply(&self, path: &str, what: &str, moves: &[Move]) -> NexusResult<Done> {
        if moves.is_empty() || moves.len() > MOST {
            return Err(invalid("There is nothing to do."));
        }
        if !["tidy", "rename"].contains(&what) {
            return Err(invalid("Unknown kind of round."));
        }
        let root = allowed(path)?;
        let mut plan: Vec<(PathBuf, PathBuf)> = vec![];
        for m in moves {
            let (a, b) = (below(&m.from).or_else(|_| odd(&m.from))?, below(&m.to)?);
            if a != b {
                plan.push((a, b));
            }
        }
        if plan.is_empty() {
            return Err(invalid("Everything is already as it should be."));
        }
        // What will be gone from its place makes room for another one.
        let leaving: HashSet<String> = plan.iter().map(|(a, _)| same(a)).collect();
        let mut taken: HashSet<String> = HashSet::new();
        let (mut numbered, mut makes) = (0, BTreeSet::new());
        for (a, b) in &mut plan {
            let (dir, name) = (b.parent().unwrap_or(Path::new("")).to_path_buf(), b.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default());
            let (stem, end) = match name.rfind('.') { Some(d) if d > 0 => name.split_at(d), _ => (name.as_str(), "") };
            let free = (1..).map(|n| if n == 1 { dir.join(&name) } else { dir.join(format!("{stem} ({n}){end}")) }).find(|t| {
                let key = same(t);
                !taken.contains(&key) && (key == same(a) || leaving.contains(&key) || std::fs::symlink_metadata(root.join(t)).is_err())
            });
            let Some(free) = free else { continue };
            numbered += usize::from(free != *b);
            taken.insert(same(&free));
            *b = free;
            for p in b.ancestors().skip(1).filter(|p| !p.as_os_str().is_empty() && !root.join(p).exists()) {
                makes.insert(p.to_path_buf());
            }
        }
        // A file where a folder should be.
        if let Some(d) = plan.iter().filter_map(|(_, b)| b.parent()).find(|d| !d.as_os_str().is_empty() && root.join(d).is_file()) {
            return Err(invalid(format!("There is a file called “{}”. The folder needs another name.", d.display())));
        }
        let id = uuid::Uuid::new_v4().to_string();
        self.table()?;
        let list: Vec<Move> = plan.iter().map(|(a, b)| Move { from: slash(a), to: slash(b) }).collect();
        self.db.with_conn(|c| {
            c.execute("INSERT INTO order_rounds(id, what, root, moves_json, folders_json, at, state) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'begun')", params![id, what, root.to_string_lossy(), serde_json::to_string(&list)?, serde_json::to_string(&makes.iter().map(|p| slash(p)).collect::<Vec<_>>())?, Utc::now().to_rfc3339()])?;
            c.execute("DELETE FROM order_rounds WHERE id NOT IN (SELECT id FROM order_rounds ORDER BY at DESC LIMIT ?1)", [ROUNDS])?;
            Ok(())
        })?;
        self.stop.store(false, Ordering::Relaxed);
        self.tell(true, 0, plan.len());
        let r = self.moving(&root, &id, plan, numbered);
        self.tell(false, 0, 0);
        let kept: Vec<Move> = { let bad: HashSet<&str> = r.failed.iter().map(|(n, _)| n.as_str()).collect(); list.into_iter().filter(|m| !bad.contains(m.from.as_str())).collect() };
        self.db.with_conn(|c| {
            if kept.is_empty() { c.execute("DELETE FROM order_rounds WHERE id = ?1", [&id])?; } else { c.execute("UPDATE order_rounds SET moves_json = ?2, state = 'done' WHERE id = ?1", params![id, serde_json::to_string(&kept)?])?; }
            Ok(())
        })?;
        Ok(r)
    }

    fn moving(&self, root: &Path, id: &str, plan: Vec<(PathBuf, PathBuf)>, numbered: usize) -> Done {
        let mut out = Done { id: id.into(), numbered, ..Done::default() };
        // Names that change places with each other (a to b, b to a) wait under a name of their own.
        let from: HashSet<String> = plan.iter().map(|(a, _)| same(a)).collect();
        let mut waiting = vec![];
        for (i, (a, b)) in plan.into_iter().enumerate() {
            let (src, dst) = (root.join(&a), root.join(&b));
            let stopped = self.stop.load(Ordering::Relaxed);
            let made = if stopped { Err("Stopped before it was its turn.".to_string()) } else { dst.parent().map_or(Ok(()), |d| std::fs::create_dir_all(d).map_err(|e| why(&e))) };
            if let Err(w) = made {
                out.failed.push((slash(&a), w));
                continue;
            }
            // Only the letters change size: the same file for Windows, and no conflict.
            let only_case = same(&a) == same(&b);
            if from.contains(&same(&b)) && !only_case {
                let hold = src.with_file_name(format!(".nexus-{}-{i}.wait", &id[..8]));
                match go(&src, &hold) {
                    Ok(()) => waiting.push((a, hold, dst, src)),
                    Err(e) => out.failed.push((slash(&a), why(&e))),
                }
            } else {
                let r = if only_case { std::fs::rename(&src, &dst) } else { go(&src, &dst) };
                match r {
                    Ok(()) => out.done += 1,
                    Err(e) => out.failed.push((slash(&a), why(&e))),
                }
            }
            self.tell(true, out.done, out.done + out.failed.len() + waiting.len());
        }
        for (a, hold, dst, src) in waiting {
            match go(&hold, &dst) {
                Ok(()) => out.done += 1,
                Err(e) => {
                    // Back to its own name, or it would be lost under one nobody knows.
                    let _ = go(&hold, &src).or_else(|_| go(&hold, &names::free(src.parent().unwrap_or(root), &src.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default())));
                    out.failed.push((slash(&a), why(&e)));
                }
            }
        }
        out
    }

    /// Everything of one round back to where it was. What is no longer there is named.
    pub fn undo(&self, id: &str) -> NexusResult<Value> {
        self.table()?;
        let row = self.db.with_conn(|c| Ok(c.query_row("SELECT root, moves_json, folders_json, state FROM order_rounds WHERE id = ?1", [id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?))).optional()?))?;
        let Some((root, moves, folders, state)) = row else { return Err(NexusError::NotFound("This round is not remembered any more.".into())) };
        if state == "undone" {
            return Err(invalid("This has already been taken back."));
        }
        let root = allowed(&root)?;
        let moves: Vec<Move> = serde_json::from_str(&moves)?;
        let mut left: Vec<(String, String)> = vec![];
        // The other way round is a round of its own, with the same care for names that change places.
        let plan: Vec<(PathBuf, PathBuf)> = moves.iter().filter_map(|m| {
            let (now, then) = (PathBuf::from(&m.to), PathBuf::from(&m.from));
            if std::fs::symlink_metadata(root.join(&now)).is_err() {
                // After a power cut some had not moved yet: those are where they belong.
                if std::fs::symlink_metadata(root.join(&then)).is_err() { left.push((m.to.clone(), "It is not there any more.".into())); }
                return None;
            }
            Some((now, then))
        }).collect();
        let leaving: HashSet<String> = plan.iter().map(|(a, _)| same(a)).collect();
        let plan: Vec<(PathBuf, PathBuf)> = plan.into_iter().map(|(a, b)| {
            let there = root.join(&b);
            if std::fs::symlink_metadata(&there).is_ok() && !leaving.contains(&same(&b)) && same(&a) != same(&b) {
                let free = names::free(there.parent().unwrap_or(&root), &b.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default());
                return (a, free.strip_prefix(&root).map(Path::to_path_buf).unwrap_or(b));
            }
            (a, b)
        }).collect();
        self.stop.store(false, Ordering::Relaxed);
        let mut r = self.moving(&root, &uuid::Uuid::new_v4().to_string(), plan, 0);
        self.tell(false, 0, 0);
        left.append(&mut r.failed);
        // The folders of that round go when nothing is in them; the deepest first.
        let mut folders: Vec<String> = serde_json::from_str(&folders)?;
        folders.sort_by_key(|f| std::cmp::Reverse(f.matches('/').count()));
        for f in folders {
            let _ = std::fs::remove_dir(root.join(f));
        }
        self.db.with_conn(|c| Ok(c.execute("UPDATE order_rounds SET state = 'undone' WHERE id = ?1", [id])?))?;
        Ok(json!({ "back": r.done, "left": left }))
    }

    pub fn rounds(&self) -> NexusResult<Value> {
        self.table()?;
        self.db.with_conn(|c| {
            let mut q = c.prepare("SELECT id, what, root, moves_json, at, state FROM order_rounds ORDER BY at DESC LIMIT 12")?;
            let list = q.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?, r.get::<_, String>(4)?, r.get::<_, String>(5)?)))?.collect::<Result<Vec<_>, _>>()?;
            Ok(Value::Array(list.into_iter().map(|(id, what, root, moves, at, state)| {
                let n = serde_json::from_str::<Vec<Move>>(&moves).map(|m| m.len()).unwrap_or(0);
                let name = Path::new(&root).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| root.clone());
                json!({ "id": id, "what": what, "path": root, "name": name, "count": n, "at": at, "undone": state == "undone" })
            }).collect()))
        })
    }

    /// "Files with these words in the name go into this folder": the same on every device that opens NEXUS.
    pub fn rules(&self, set: Option<&Value>) -> NexusResult<Value> {
        self.table()?;
        if let Some(v) = set {
            let list = v.as_array().ok_or_else(|| invalid("These are no rules."))?;
            if list.len() > 60 {
                return Err(invalid("These are more rules than one can keep in mind."));
            }
            for r in list {
                below(r["folder"].as_str().unwrap_or(""))?;
                if r["words"].as_str().is_none_or(|w| w.trim().is_empty() || w.len() > 400) {
                    return Err(invalid("A rule needs a word to look for."));
                }
            }
            self.db.with_conn(|c| Ok(c.execute("INSERT INTO order_rules(id, rules_json) VALUES (1, ?1) ON CONFLICT(id) DO UPDATE SET rules_json = excluded.rules_json", [v.to_string()])?))?;
        }
        let now: Option<String> = self.db.with_conn(|c| Ok(c.query_row("SELECT rules_json FROM order_rules WHERE id = 1", [], |r| r.get(0)).optional()?))?;
        Ok(now.and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(json!([])))
    }

    pub fn desk(&self, cmd: &str, args: &Value) -> NexusResult<Value> {
        let s = |k: &str| args[k].as_str().unwrap_or("");
        match cmd {
            "order_look" => Ok(serde_json::to_value(look(s("path"), args["dates"] == true, args["deep"] == true)?)?),
            "order_apply" => Ok(serde_json::to_value(self.apply(s("path"), s("what"), &serde_json::from_value::<Vec<Move>>(args["moves"].clone())?)?)?),
            "order_undo" => self.undo(s("id")),
            "order_rounds" => self.rounds(),
            "order_rules" => self.rules(args.get("set").filter(|v| !v.is_null())),
            "order_progress" => Ok(serde_json::to_value(self.progress())?),
            "order_stop" => { self.stop(); Ok(json!(true)) }
            _ => Err(invalid(format!("Unknown command: {cmd}"))),
        }
    }
}
fn slash(p: &Path) -> String {
    p.to_string_lossy().replace('\\', "/")
}
/// A name that is there already may be one NEXUS would not give: that is no reason to refuse to move it, as long as it stays in the folder.
fn odd(from: &str) -> NexusResult<PathBuf> {
    let p = PathBuf::from(from);
    if from.is_empty() || p.components().any(|c| !matches!(c, Component::Normal(_))) {
        return Err(invalid(format!("“{from}” is not in this folder.")));
    }
    Ok(p)
}

#[cfg(test)]
mod tests;
