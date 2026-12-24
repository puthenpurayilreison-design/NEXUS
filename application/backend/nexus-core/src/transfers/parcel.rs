//! One file out of many: a ZIP of what was chosen or, with a password, one locked file (`security.rs`: any browser opens it,
//! and nobody on the way can read it, not even the names). It lies in the Staging folder until it was sent.
use super::*;
use crate::security::{self, Item};
use std::collections::{HashSet, VecDeque};
use std::io::{Read, Write};
use std::path::{Component, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, AtomicU8};
use std::time::Instant;
use zeroize::Zeroizing;

/// What a job is doing, with the word the page and the island know for it.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Step {
    Packing,
    Locking,
    Sending,
    /// The line is gone, or the service did not answer: it begins again by itself.
    Line,
}
/// Read by whoever draws the bar while the job goes on.
pub(crate) struct Gauge {
    step: AtomicU8,
    pub(crate) done: Arc<AtomicU64>,
    total: AtomicU64,
    stop: AtomicBool,
    marks: Mutex<VecDeque<(Instant, u64)>>,
}
impl Gauge {
    pub(crate) fn new() -> Self {
        Self { step: AtomicU8::new(0), done: Default::default(), total: Default::default(), stop: Default::default(), marks: Default::default() }
    }
    pub(crate) fn begin(&self, step: Step, total: u64) {
        self.step.store(step as u8, Ordering::SeqCst);
        self.total.store(total, Ordering::SeqCst);
        self.done.store(0, Ordering::SeqCst);
        if let Ok(mut m) = self.marks.lock() {
            m.clear();
            m.push_back((Instant::now(), 0));
        }
    }
    pub(crate) fn word(&self) -> &'static str {
        match self.step.load(Ordering::SeqCst) {
            0 => "packing",
            1 => "locking",
            2 => "uploading",
            _ => "line",
        }
    }
    pub(crate) fn stop(&self) {
        self.stop.store(true, Ordering::SeqCst);
    }
    pub(crate) fn tick(&self, n: u64) -> NexusResult<()> {
        self.done.fetch_add(n, Ordering::Relaxed);
        if self.stop.load(Ordering::Relaxed) { Err(NexusError::Cancelled) } else { Ok(()) }
    }
    /// How much of how much, and how fast over the last seconds: not since the beginning, which says nothing about now.
    pub(crate) fn now(&self) -> (u64, u64, Option<f64>) {
        let (done, total) = (self.done.load(Ordering::Relaxed), self.total.load(Ordering::Relaxed));
        let speed = self.marks.lock().ok().and_then(|mut m| {
            if m.back().is_none_or(|(t, _)| t.elapsed() > Duration::from_millis(250)) {
                m.push_back((Instant::now(), done));
            }
            while m.len() > 2 && m[0].0.elapsed() > Duration::from_secs(6) {
                m.pop_front();
            }
            let (t, n) = *m.front()?;
            let secs = t.elapsed().as_secs_f64();
            (secs > 0.25 && done > n).then(|| (done - n) as f64 / secs)
        });
        (done, total, speed)
    }
}

/// The file that goes out. One made here goes away with this value.
pub struct Made {
    pub path: PathBuf,
    pub name: String,
    own: bool,
}
impl Drop for Made {
    fn drop(&mut self) {
        if self.own {
            let _ = std::fs::remove_file(&self.path);
        }
    }
}

/// Several files, or one that lies in a folder.
pub(crate) fn is_many(items: &[Item]) -> bool {
    items.len() > 1 || items.first().is_some_and(|i| i.relative_path.contains(['/', '\\']))
}
/// The name of a file as its sender knows it.
pub(crate) fn plain(item: &Item) -> String {
    let n = item.relative_path.rsplit(['/', '\\']).next().unwrap_or("");
    if n.is_empty() { crate::given_name(Path::new(&item.staged_path)) } else { crate::names::safe(n, 180).unwrap_or_else(|| "file".into()) }
}
/// These are small already: packing them again costs time and saves nothing.
fn is_dense(name: &str) -> bool {
    let e = Path::new(name).extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    matches!(e.as_str(), "jpg" | "jpeg" | "png" | "webp" | "heic" | "avif" | "gif" | "mp4" | "mov" | "mkv" | "webm" | "avi" | "mp3" | "m4a" | "aac" | "ogg" | "opus" | "flac" | "zip" | "7z" | "rar" | "gz" | "xz" | "docx" | "xlsx" | "pptx" | "odt" | "epub" | "apk" | "nxsafe")
}

/// `name` is what the whole is called when there is more than one file.
pub(crate) fn make(items: &[Item], name: &str, password: Option<&Zeroizing<String>>, g: &Gauge, dir: &Path) -> NexusResult<Made> {
    let many = is_many(items);
    let own_name = if many { crate::names::safe(name, 120).unwrap_or_else(|| "Files".into()) } else { plain(&items[0]) };
    if !many && password.is_none() {
        return Ok(Made { path: PathBuf::from(&items[0].staged_path), name: own_name, own: false });
    }
    let total: u64 = items.iter().filter_map(|i| std::fs::metadata(&i.staged_path).ok()).map(|m| m.len()).sum();
    std::fs::create_dir_all(dir)?;
    crate::disk::room_for(dir, total)?;
    let path = dir.join(format!("{}.parcel", uuid::Uuid::new_v4()));
    if let Some(p) = password {
        g.begin(Step::Locking, total);
        security::seal(items, many, &own_name, p, None, security::ANYWHERE, &path, &mut |n| g.tick(n))?;
        // Its name says nothing: the true one is inside.
        return Ok(Made { path, name: format!("locked.{}", security::EXT), own: true });
    }
    g.begin(Step::Packing, total);
    // Removed also when it stops half way.
    let made = Made { path, name: format!("{own_name}.zip"), own: true };
    let bad = |e: zip::result::ZipError| match e {
        zip::result::ZipError::Io(e) => NexusError::from(e),
        e => NexusError::Conversion(format!("The files could not be put together: {e}")),
    };
    let mut z = zip::ZipWriter::new(std::io::BufWriter::new(std::fs::File::create(&made.path)?));
    let (mut taken, mut buf) = (HashSet::new(), vec![0u8; 256 * 1024]);
    for it in items {
        let from = Path::new(&it.staged_path);
        let mut f = std::fs::File::open(from).map_err(|_| NexusError::NotFound(format!("{} is not there any more.", it.relative_path)))?;
        let mut options = crate::archives::zip_options(from);
        if is_dense(&it.relative_path) {
            options = options.compression_method(zip::CompressionMethod::Stored);
        }
        z.start_file(free(&it.relative_path, &mut taken), options).map_err(bad)?;
        loop {
            let n = f.read(&mut buf)?;
            if n == 0 {
                break;
            }
            z.write_all(&buf[..n])?;
            g.tick(n as u64)?;
        }
    }
    z.finish().map_err(bad)?.flush()?;
    Ok(made)
}

/// A place in the ZIP that nobody has yet, and that leads nowhere else.
fn free(rel: &str, taken: &mut HashSet<String>) -> String {
    let path: PathBuf = Path::new(&rel.replace('\\', "/")).components().filter_map(|c| match c { Component::Normal(p) => Some(p.to_owned()), _ => None }).collect();
    let path = path.to_string_lossy().replace('\\', "/");
    let (dir, name) = path.rsplit_once('/').map_or(("", path.as_str()), |(d, n)| (d, n));
    let (stem, ext) = name.rsplit_once('.').filter(|(s, _)| !s.is_empty()).map_or((name, String::new()), |(s, e)| (s, format!(".{e}")));
    (1..)
        .map(|k| {
            let name = if k == 1 { format!("{stem}{ext}") } else { format!("{stem} ({k}){ext}") };
            if dir.is_empty() { name } else { format!("{dir}/{name}") }
        })
        .find(|n| taken.insert(n.to_lowercase()))
        .expect("there is always a next number")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn many_become_one_and_come_back() {
        let d = tempfile::tempdir().unwrap();
        let put = |n: &str, b: &[u8]| {
            let p = d.path().join(n);
            std::fs::write(&p, b).unwrap();
            p.to_string_lossy().into_owned()
        };
        let text = "La logistica è l’insieme delle attività. ".repeat(4000);
        let items = [("a", "Foto/porto.jpg", vec![7u8; 9000]), ("b", "Foto/Porto.jpg", vec![8u8; 5]), ("c", "../../fuori.txt", text.clone().into_bytes()), ("d", "vuoto.txt", vec![])]
            .map(|(p, r, b)| Item { staged_path: put(p, &b), relative_path: r.into() });
        let (g, dir) = (Gauge::new(), d.path().join("out"));
        let made = make(&items, "Gita: 2026?", None, &g, &dir).unwrap();
        assert!(made.name.starts_with("Gita") && made.name.ends_with(".zip") && !made.name.contains(':'), "{}", made.name);
        let mut z = zip::ZipArchive::new(std::fs::File::open(&made.path).unwrap()).unwrap();
        let names: Vec<String> = z.file_names().map(|n| n.unwrap().into_owned()).collect();
        assert_eq!(names, ["Foto/porto.jpg", "Foto/Porto (2).jpg", "fuori.txt", "vuoto.txt"]);
        let mut back = String::new();
        z.by_name("fuori.txt").unwrap().read_to_string(&mut back).unwrap();
        assert_eq!(back, text);
        assert_eq!((g.word(), g.now().0, g.now().1), ("packing", 9000 + 5 + text.len() as u64, 9000 + 5 + text.len() as u64));
        let path = made.path.clone();
        drop(made);
        assert!(!path.exists(), "a parcel does not stay behind");
        // One file goes as it is, and stays.
        let one = make(&items[3..], "x", None, &g, &dir).unwrap();
        assert_eq!(one.name, "vuoto.txt");
        drop(one);
        assert!(Path::new(&items[3].staged_path).exists());
        // Stopped: nothing is left either.
        g.stop();
        assert!(matches!(make(&items, "x", None, &g, &dir), Err(NexusError::Cancelled)));
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 0);
    }
}
