//! How much room a disk still has, asked before something large is written.
//!
//! A download larger than the free space used to fill the disk to the last byte: then not even
//! "it failed" could be written in the list, and the row said "downloading" for ever.

use crate::error::{NexusError, NexusResult};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

/// Free bytes for this user and size of the disk that holds `dir`, which may not exist yet.
pub fn space(dir: &Path) -> Option<(u64, u64)> {
    #[cfg(test)]
    if let Some((_, free, total)) = tests::PRETEND.lock().unwrap().iter().find(|(d, ..)| dir.starts_with(d)) {
        return Some((*free, *total));
    }
    let there = dir.ancestors().find(|p| p.exists())?;
    ask(there).filter(|(_, total)| *total > 0)
}

#[cfg(unix)]
fn ask(dir: &Path) -> Option<(u64, u64)> {
    use std::os::unix::ffi::OsStrExt;
    let path = std::ffi::CString::new(dir.as_os_str().as_bytes()).ok()?;
    // SAFETY: `s` is plain numbers and the path ends with a zero.
    let s = unsafe {
        let mut s: libc::statvfs = std::mem::zeroed();
        if libc::statvfs(path.as_ptr(), &mut s) != 0 {
            return None;
        }
        s
    };
    #[allow(clippy::unnecessary_cast)] // the widths change from one system to another
    let (block, free, all) = (s.f_frsize as u64, s.f_bavail as u64, s.f_blocks as u64);
    Some((block * free, block * all))
}

#[cfg(windows)]
fn ask(dir: &Path) -> Option<(u64, u64)> {
    use std::os::windows::ffi::OsStrExt;
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetDiskFreeSpaceExW(
            dir: *const u16,
            mine: *mut u64,
            total: *mut u64,
            free: *mut u64,
        ) -> i32;
    }
    let wide: Vec<u16> = dir.as_os_str().encode_wide().chain([0]).collect();
    let (mut mine, mut total, mut free) = (0u64, 0u64, 0u64);
    // SAFETY: the path ends with a zero and the three numbers live until the call returns.
    let ok = unsafe { GetDiskFreeSpaceExW(wide.as_ptr(), &mut mine, &mut total, &mut free) };
    (ok != 0).then_some((mine, total))
}

/// Both lie on the same disk: if it breaks, both are gone. What cannot be told counts as different.
pub fn same(a: &Path, b: &Path) -> bool {
    let there = |p: &Path| p.ancestors().find(|p| p.exists()).map(Path::to_path_buf);
    let (Some(a), Some(b)) = (there(a), there(b)) else { return false };
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        let dev = |p: &Path| std::fs::metadata(p).ok().map(|m| m.dev());
        dev(&a).is_some() && dev(&a) == dev(&b)
    }
    #[cfg(not(unix))]
    {
        // "C:" or "\\server\share"
        let first = |p: &Path| std::fs::canonicalize(p).ok().and_then(|p| p.components().next().map(|c| c.as_os_str().to_string_lossy().to_lowercase()));
        first(&a).is_some() && first(&a) == first(&b)
    }
}

/// What stays free for the lists of NEXUS and for the system: 64 MB, less on a tiny disk.
fn kept(total: u64) -> u64 {
    (total / 50).min(64 * 1024 * 1024)
}

/// An error that says how much is missing, before the first byte is written. A disk that does not
/// say its size is not in the way.
pub fn room_for(dir: &Path, bytes: u64) -> NexusResult<()> {
    let Some((free, total)) = space(dir) else {
        return Ok(());
    };
    if free >= bytes.saturating_add(kept(total)) {
        return Ok(());
    }
    let said = crate::downloader::human_bytes;
    Err(NexusError::Io(if bytes == 0 {
        format!(
            "The disk is almost full: {} are left. Free some space, then try again.",
            said(free)
        )
    } else {
        format!(
            "Not enough space: this needs {} and the disk has {} left. Free some space, then try again.",
            said(bytes),
            said(free)
        )
    }))
}

/// Halves of files that a NEXUS which was closed, or a computer that went off, left behind: ".nexus-1a2b3c4d.mp4" of a job that is over.
pub fn sweep(db: &crate::db::Database, table: &'static str) {
    let over: NexusResult<Vec<(String, String)>> = db.with_conn(|c| {
        let mut st = c.prepare(&format!("SELECT id, output_path FROM {table} WHERE status = 'failed' AND error_msg LIKE '%interrupted when application closed%'"))?;
        let rows = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.flatten().collect();
        Ok(rows)
    });
    let over = over.unwrap_or_default();
    if over.is_empty() {
        return;
    }
    std::thread::spawn(move || {
        let dirs: std::collections::HashSet<PathBuf> = over.iter().filter_map(|(_, p)| Path::new(p).parent().map(Path::to_path_buf)).collect();
        for e in dirs.iter().filter_map(|d| std::fs::read_dir(d).ok()).flatten().flatten() {
            let name = e.file_name().to_string_lossy().into_owned();
            let Some(id) = name.strip_prefix(".nexus-").and_then(|r| r.get(..8)) else { continue };
            if over.iter().any(|(i, _)| i.starts_with(id)) {
                let p = e.path();
                let _ = if e.file_type().is_ok_and(|t| t.is_dir()) { std::fs::remove_dir_all(&p) } else { std::fs::remove_file(&p) };
            }
        }
    });
}

/// Looks at the disk while something grows on it, twice a second at most, and stops the work before the
/// last byte is gone: what was asked for tells why, and the half-written file goes away as usual.
pub struct Guard {
    dir: PathBuf,
    next: Mutex<Instant>,
    full: OnceLock<String>,
}

impl Guard {
    pub fn new(dir: &Path) -> Self {
        Self { dir: dir.to_path_buf(), next: Mutex::new(Instant::now()), full: OnceLock::new() }
    }

    /// Asked as often as one likes, from any thread.
    pub fn full(&self) -> bool {
        if self.full.get().is_some() {
            return true;
        }
        let Ok(mut next) = self.next.try_lock() else { return false };
        let now = Instant::now();
        if now < *next {
            return false;
        }
        *next = now + Duration::from_millis(500);
        match room_for(&self.dir, 0) {
            Err(e) => {
                let _ = self.full.set(e.said());
                true
            }
            Ok(()) => false,
        }
    }

    /// The disk, where the work only knows that it was stopped.
    pub fn instead<T>(&self, r: NexusResult<T>) -> NexusResult<T> {
        match self.full.get() {
            Some(said) if r.is_err() => Err(NexusError::Io(said.clone())),
            _ => r,
        }
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /// Folders of a test whose disk is said to have so much free of so much.
    pub(crate) static PRETEND: Mutex<Vec<(PathBuf, u64, u64)>> = Mutex::new(Vec::new());
    pub(crate) fn pretend(dir: &Path, free: u64) {
        let mut l = PRETEND.lock().unwrap();
        l.retain(|(d, ..)| d != dir);
        l.push((dir.to_path_buf(), free, 500 << 30));
    }

    #[test]
    fn the_work_stops_before_the_last_byte() {
        let dir = tempfile::tempdir().unwrap();
        pretend(dir.path(), 200 << 20);
        let g = Guard::new(dir.path());
        assert!(!g.full());
        assert!(g.instead::<()>(Err(NexusError::Cancelled)).is_err_and(|e| matches!(e, NexusError::Cancelled)));
        pretend(dir.path(), 60 << 20);
        assert!(!g.full(), "asked again only after half a second");
        std::thread::sleep(Duration::from_millis(520));
        assert!(g.full() && g.full());
        let said = g.instead::<()>(Err(NexusError::Cancelled)).unwrap_err().said();
        assert!(said.starts_with("The disk is almost full"), "{said}");
        assert_eq!(g.instead(Ok(7)).unwrap(), 7, "what is finished stays finished");
    }

    #[test]
    fn what_does_not_fit_is_said_before() {
        let dir = tempfile::tempdir().unwrap();
        let (free, total) = space(&dir.path().join("not/yet/here")).unwrap();
        assert!(free <= total && total > 0);
        room_for(dir.path(), 1).unwrap();
        let said = room_for(dir.path(), total + 1).unwrap_err().said();
        assert!(said.starts_with("Not enough space"), "{said}");
        assert_eq!(kept(24 << 20), (24 << 20) / 50);
        assert_eq!(kept(1 << 40), 64 << 20);
    }
}
