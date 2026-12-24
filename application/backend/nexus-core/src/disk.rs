//! How much room a disk still has, asked before something large is written.
//!
//! A download larger than the free space used to fill the disk to the last byte: then not even
//! "it failed" could be written in the list, and the row said "downloading" for ever.

use crate::error::{NexusError, NexusResult};
use std::path::Path;

/// Free bytes for this user and size of the disk that holds `dir`, which may not exist yet.
pub fn space(dir: &Path) -> Option<(u64, u64)> {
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

#[cfg(test)]
mod tests {
    use super::*;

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
