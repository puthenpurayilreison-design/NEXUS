//! Files that somebody gives to NEXUS from outside its window: right click › Send to › NEXUS, files let go on its icon,
//! files copied in Explorer. NEXUS may read exactly these, nothing else outside its own folders, and a tool works on a copy:
//! whatever happens in NEXUS, the file that was given stays as it is.

use crate::error::{NexusError, NexusResult};
use serde::Serialize;
use serde_json::{Value, json};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

/// More than this at once is somebody's whole disk.
const MOST: usize = 1000;
const MOST_INSIDE: usize = 20_000;
/// A walk through a folder that takes longer than this says "many files" and goes on with what it has.
const PATIENCE: Duration = Duration::from_secs(4);
/// How long NEXUS may read what it was given.
const KEPT: Duration = Duration::from_secs(12 * 3600);

#[derive(Clone, Debug, Serialize)]
pub struct Thing {
    pub path: String,
    pub name: String,
    pub size: u64,
    pub folder: bool,
    /// Files inside, for a folder.
    pub files: usize,
    /// Not all of the folder was looked at.
    pub more: bool,
}

struct Kept {
    thing: Thing,
    at: Instant,
    real: PathBuf,
    shown: bool,
}

#[derive(Clone)]
pub struct Given {
    kept: Arc<Mutex<Vec<Kept>>>,
    events: tokio::sync::broadcast::Sender<Value>,
}

/// `\\?\C:\…` is how Windows writes a path for itself.
pub(crate) fn plain(p: &Path) -> String {
    let s = p.to_string_lossy();
    match s.strip_prefix(r"\\?\UNC\") {
        Some(rest) => format!(r"\\{rest}"),
        None => s.strip_prefix(r"\\?\").unwrap_or(&s).to_string(),
    }
}

/// Everything in a folder that is a file: links and junctions lead elsewhere and are left alone.
fn walk(folder: &Path, most: usize) -> (Vec<(PathBuf, u64)>, bool) {
    let (mut out, mut todo, began) = (Vec::new(), vec![folder.to_path_buf()], Instant::now());
    while let Some(dir) = todo.pop() {
        for e in std::fs::read_dir(&dir).into_iter().flatten().flatten() {
            if out.len() >= most || began.elapsed() > PATIENCE {
                return (out, true);
            }
            let Ok(m) = e.metadata() else { continue };
            let name = e.file_name();
            if m.is_file() {
                // What Windows and macOS leave everywhere is not somebody's file.
                if !matches!(name.to_str(), Some("desktop.ini" | "Thumbs.db" | ".DS_Store")) {
                    out.push((e.path(), m.len()));
                }
            } else if m.is_dir() && !m.file_type().is_symlink() {
                todo.push(e.path());
            }
        }
    }
    out.sort();
    (out, false)
}

/// For Virus Total: every file in a folder, however long it takes, also the ones that are not somebody's.
pub(crate) fn walk_all(folder: &Path, most: usize) -> (Vec<PathBuf>, bool) {
    let (mut out, mut todo) = (Vec::new(), vec![folder.to_path_buf()]);
    while let Some(dir) = todo.pop() {
        for e in std::fs::read_dir(&dir).into_iter().flatten().flatten() {
            let Ok(t) = e.file_type() else { continue };
            if t.is_dir() {
                todo.push(e.path());
            } else if t.is_file() {
                if out.len() >= most {
                    return (out, true);
                }
                out.push(e.path());
            }
        }
    }
    out.sort();
    (out, false)
}

impl Given {
    pub fn new(events: tokio::sync::broadcast::Sender<Value>) -> Self {
        Self { kept: Arc::default(), events }
    }
    fn kept(&self) -> MutexGuard<'_, Vec<Kept>> {
        self.kept.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Chosen in a window NEXUS opened itself: it may read it, and nobody has to be asked what to do with it.
    pub fn allow(&self, path: &Path) {
        let Ok(real) = std::fs::canonicalize(path) else { return };
        let mut kept = self.kept();
        kept.retain(|k| k.at.elapsed() < KEPT && k.real != real);
        let over = (kept.len() + 1).saturating_sub(MOST);
        kept.drain(..over);
        kept.push(Kept { thing: Thing { path: plain(&real), name: String::new(), size: 0, folder: real.is_dir(), files: 0, more: false }, at: Instant::now(), real, shown: true });
    }

    /// Takes what exists. Returns how many things that was.
    pub fn add(&self, paths: impl IntoIterator<Item = PathBuf>) -> usize {
        let mut new = Vec::new();
        for p in paths.into_iter().take(MOST) {
            let Ok(real) = std::fs::canonicalize(&p) else { continue };
            let Ok(m) = std::fs::metadata(&real) else { continue };
            let (files, size, more) = if m.is_dir() {
                let (all, more) = walk(&real, MOST_INSIDE);
                (all.len(), all.iter().map(|f| f.1).sum(), more)
            } else {
                (1, m.len(), false)
            };
            let shown = plain(&real);
            // "C:\" has no name of its own.
            let name = real.file_name().map_or_else(|| shown.clone(), |n| n.to_string_lossy().into_owned());
            new.push(Kept { thing: Thing { path: shown, name, size, folder: m.is_dir(), files, more }, at: Instant::now(), real, shown: false });
        }
        let n = new.len();
        if n > 0 {
            let mut kept = self.kept();
            kept.retain(|k| k.at.elapsed() < KEPT && !new.iter().any(|x| x.real == k.real));
            kept.extend(new);
            let over = kept.len().saturating_sub(MOST);
            kept.drain(..over);
            drop(kept);
            let _ = self.events.send(json!({ "type": "around", "event": "given" }));
        }
        n
    }

    /// What nobody has seen yet, once.
    pub fn take(&self) -> Vec<Thing> {
        self.kept()
            .iter_mut()
            .filter(|k| !k.shown && k.at.elapsed() < Duration::from_secs(600))
            .map(|k| {
                k.shown = true;
                k.thing.clone()
            })
            .collect()
    }

    /// `path` has been made real already.
    pub fn knows(&self, path: &Path) -> bool {
        self.kept().iter().any(|k| k.at.elapsed() < KEPT && (k.real == path || (k.thing.folder && path.starts_with(&k.real))))
    }

    fn known(&self, path: &str) -> NexusResult<PathBuf> {
        let real = std::fs::canonicalize(path).map_err(|_| NexusError::NotFound("This file is not there any more.".into()))?;
        if self.knows(&real) {
            Ok(real)
        } else {
            Err(NexusError::Validation("NEXUS was not given this file.".into()))
        }
    }

    /// The files of a folder, with the way they lie in it: "Holidays/day 1/sea.jpg".
    pub fn inside(&self, path: &str) -> NexusResult<Value> {
        let real = self.known(path)?;
        let (all, more) = walk(&real, MOST_INSIDE);
        let top = real.parent().unwrap_or(&real);
        let rows: Vec<Value> = all
            .iter()
            .map(|(p, size)| json!({ "path": plain(p), "name": p.strip_prefix(top).unwrap_or(p).to_string_lossy().replace('\\', "/"), "size": size }))
            .collect();
        Ok(json!({ "files": rows, "more": more }))
    }
}

/// A copy in the folder where the tools take their files from, called as an upload is.
pub fn copy(real: &Path, staging: &Path) -> NexusResult<Value> {
    let size = std::fs::metadata(real)?.len();
    std::fs::create_dir_all(staging)?;
    crate::disk::room_for(staging, size)?;
    let name = crate::given_name(real);
    let safe = crate::names::safe(&name, 150).unwrap_or_else(|| "file".into());
    let mark = uuid::Uuid::new_v4().simple().to_string();
    let to = staging.join(format!("{}_{}_{safe}", &mark[..16], &mark[16..20]));
    if let Err(e) = std::fs::copy(real, &to) {
        let _ = std::fs::remove_file(&to);
        return Err(e.into());
    }
    // A copy of a protected file is protected too: the tools must be able to clear it away.
    if let Ok(m) = std::fs::metadata(&to) {
        let mut may = m.permissions();
        if may.readonly() {
            #[allow(clippy::permissions_set_readonly_false)]
            may.set_readonly(false);
            let _ = std::fs::set_permissions(&to, may);
        }
    }
    // The copy counts as made today: the cleaning of old copies looks at it.
    if let Ok(f) = std::fs::File::options().write(true).open(&to) {
        let _ = f.set_modified(std::time::SystemTime::now());
    }
    Ok(json!({ "staged_path": to.to_string_lossy(), "size_bytes": size, "filename": safe, "original_filename": name }))
}

/// What was written after the name of the program: files and folders, in any order with the switches.
pub fn from_words(words: impl IntoIterator<Item = std::ffi::OsString>) -> Vec<PathBuf> {
    words
        .into_iter()
        .filter(|w| !w.to_str().is_some_and(|s| s.starts_with("--") || s.trim().is_empty()))
        .map(PathBuf::from)
        .map(|p| std::path::absolute(&p).unwrap_or(p))
        .filter(|p| p.exists())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn given() -> (Given, tokio::sync::broadcast::Receiver<Value>) {
        let (tx, rx) = tokio::sync::broadcast::channel(8);
        (Given::new(tx), rx)
    }

    #[test]
    fn only_what_was_given_and_a_copy_of_it() {
        let dir = tempfile::tempdir().unwrap();
        let (a, b) = (dir.path().join("Caffè & latte.txt"), dir.path().join("secret.txt"));
        std::fs::write(&a, "one").unwrap();
        std::fs::write(&b, "two").unwrap();
        let (g, mut heard) = given();
        assert_eq!(g.add([a.clone(), dir.path().join("not there"), a.clone()]), 2);
        assert_eq!(heard.try_recv().unwrap()["event"], "given");
        let seen = g.take();
        assert_eq!(seen[0].name, "Caffè & latte.txt");
        assert_eq!((seen[0].size, seen[0].folder, seen[0].files), (3, false, 1));
        assert!(g.take().is_empty(), "shown once");

        let staging = dir.path().join("Staging");
        let real = std::fs::canonicalize(&a).unwrap();
        assert!(g.knows(&real) && !g.knows(&std::fs::canonicalize(&b).unwrap()), "only the first one was given");
        let made = copy(&real, &staging).unwrap();
        let there = PathBuf::from(made["staged_path"].as_str().unwrap());
        assert_eq!(crate::given_name(&there), "Caffè & latte.txt", "the tools show the name it had");
        std::fs::write(&there, "changed").unwrap();
        assert_eq!(std::fs::read_to_string(&a).unwrap(), "one", "the original is somewhere else");
        std::fs::remove_file(&a).unwrap();
        assert!(copy(&real, &staging).is_err());
        assert!(g.inside(&b.to_string_lossy()).is_err());
    }

    #[test]
    fn a_folder_with_its_shape_and_not_what_its_links_lead_to() {
        let dir = tempfile::tempdir().unwrap();
        let outside = dir.path().join("outside.txt");
        std::fs::write(&outside, "private").unwrap();
        let folder = dir.path().join("Vacanze");
        std::fs::create_dir_all(folder.join("giorno 1")).unwrap();
        std::fs::write(folder.join("giorno 1/mare.jpg"), "12345").unwrap();
        std::fs::write(folder.join("lista.txt"), "123").unwrap();
        std::fs::write(folder.join("Thumbs.db"), "x").unwrap();
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&outside, folder.join("link.txt")).unwrap();
            std::os::unix::fs::symlink(dir.path(), folder.join("up")).unwrap();
        }
        let (g, _h) = given();
        g.add([folder.clone()]);
        let t = &g.take()[0];
        assert_eq!((t.folder, t.files, t.size, t.more), (true, 2, 8, false));
        let all = g.inside(&folder.to_string_lossy()).unwrap();
        let names: Vec<&str> = all["files"].as_array().unwrap().iter().map(|f| f["name"].as_str().unwrap()).collect();
        assert_eq!(names, ["Vacanze/giorno 1/mare.jpg", "Vacanze/lista.txt"]);
        let real = |p: &Path| std::fs::canonicalize(p).unwrap();
        assert!(g.knows(&real(&folder.join("lista.txt"))));
        assert!(!g.knows(&real(&outside)));
        #[cfg(unix)]
        assert!(!g.knows(&real(&folder.join("link.txt"))), "a link in the folder does not open what is outside");
    }

    #[test]
    fn words_after_the_name_of_the_program() {
        let dir = tempfile::tempdir().unwrap();
        let f = dir.path().join("two words.pdf");
        std::fs::write(&f, "").unwrap();
        let said = from_words(["--minimized".into(), f.clone().into_os_string(), "".into(), "/no/such/file".into(), "--after".into()]);
        assert_eq!(said, [f]);
    }
}
