//! r43 - passwords on the clipboard.
//!
//! The interface used to clear a copied password with the browser's clipboard
//! function. That function refuses to work while the window is in the
//! background, which is exactly where it is after copying a password to paste it
//! somewhere else: the password stayed on the clipboard, and nobody was told.
//! It also erased whatever had been copied in the meantime.
//!
//! On Windows the secret is now written natively, marked so that the clipboard
//! history (Win+V) and the cloud clipboard ignore it, and removed later only if
//! it is still there. Other systems report `false` and the interface falls back
//! to the browser function.
//!
//! The second half of the file says what somebody has just copied elsewhere: a link, files or a picture, so that NEXUS can
//! offer what it can do with it when its window comes back. Nothing else is told: of any other text only that it is a text.
//! What a password manager marks as private is not looked at.

use crate::error::{NexusError, NexusResult};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// Fingerprint of the last secret, never the secret itself.
static LAST: Mutex<Option<[u8; 32]>> = Mutex::new(None);

fn fingerprint(text: &str) -> [u8; 32] {
    Sha256::digest(text.as_bytes()).into()
}

/// Puts a secret on the clipboard. `false` means that this system has no native
/// path and the caller has to do it.
pub fn copy_secret(text: &str) -> bool {
    if !native::write_secret(text) {
        return false;
    }
    if let Ok(mut l) = LAST.lock() {
        *l = Some(fingerprint(text));
    }
    true
}

/// Removes the last secret if it is still on the clipboard.
pub fn clear_secret() -> bool {
    let Some(last) = LAST.lock().ok().and_then(|l| *l) else {
        return false;
    };
    let gone = native::clear_if(|now| fingerprint(now) == last);
    if gone {
        if let Ok(mut l) = LAST.lock() {
            *l = None;
        }
    }
    gone
}

/// What lies on the clipboard, as far as NEXUS tells.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct Copied {
    /// Grows at every copy, whoever makes it.
    pub seq: u32,
    /// link | files | picture
    pub kind: Option<&'static str>,
    pub link: Option<String>,
    /// Their names, for "3 files".
    pub names: Vec<String>,
}

/// One web address and nothing else around it.
fn link_in(text: &str) -> Option<String> {
    let t = text.trim();
    if t.len() > 4096 || t.chars().any(char::is_whitespace) {
        return None;
    }
    let url = url::Url::parse(t).ok()?;
    (matches!(url.scheme(), "http" | "https") && url.host_str().is_some_and(|h| h.contains('.') || h == "localhost")).then(|| url.to_string())
}

/// `None` where the system has no way to tell without asking the person.
pub fn look(since: u32) -> Option<Copied> {
    let seq = native::seq()?;
    let mut said = Copied { seq, ..Default::default() };
    if seq == since || native::is_private() {
        return Some(said);
    }
    let files = native::files();
    if !files.is_empty() {
        said.kind = Some("files");
        said.names = files.iter().take(200).map(|p| p.file_name().map_or_else(|| p.to_string_lossy().into_owned(), |n| n.to_string_lossy().into_owned())).collect();
    } else if let Some(link) = native::text().as_deref().and_then(link_in) {
        said.kind = Some("link");
        said.link = Some(link);
    } else if native::has_picture() {
        said.kind = Some("picture");
    }
    Some(said)
}

/// The files that were copied, when the person wants something done with them.
pub fn files() -> Vec<PathBuf> {
    native::files()
}

/// The copied picture as a PNG in `dir`.
pub fn save_picture(dir: &Path) -> NexusResult<PathBuf> {
    let gone = || NexusError::NotFound("There is no picture on the clipboard any more.".into());
    let img = match native::picture().ok_or_else(gone)? {
        Bits::Png(b) => image::load_from_memory_with_format(&b, image::ImageFormat::Png).map_err(|_| gone())?,
        Bits::Dib(b) => {
            let read = image::codecs::bmp::BmpDecoder::new_without_file_header(std::io::Cursor::new(b)).map_err(|_| gone())?;
            let img = image::DynamicImage::from_decoder(read).map_err(|_| gone())?;
            // Many programs leave the fourth byte at zero: such a picture is whole, not invisible.
            let mut whole = img.to_rgba8();
            if whole.pixels().all(|p| p.0[3] == 0) {
                whole.pixels_mut().for_each(|p| p.0[3] = 255);
            }
            whole.into()
        }
    };
    std::fs::create_dir_all(dir)?;
    let mark = uuid::Uuid::new_v4().simple().to_string();
    let to = dir.join(format!("{}_{}_Copied picture {}.png", &mark[..16], &mark[16..20], chrono::Local::now().format("%Y-%m-%d %H.%M")));
    img.save_with_format(&to, image::ImageFormat::Png).map_err(|e| NexusError::Io(e.to_string()))?;
    Ok(to)
}

/// How a picture lies on the clipboard.
#[allow(dead_code)]
enum Bits {
    Png(Vec<u8>),
    /// A BMP without the first 14 bytes.
    Dib(Vec<u8>),
}

#[cfg(target_os = "windows")]
mod native {
    use super::Bits;
    use std::ffi::c_void;
    use std::os::windows::ffi::OsStringExt;
    use std::path::PathBuf;
    use std::time::Duration;

    type Handle = *mut c_void;
    const CF_UNICODETEXT: u32 = 13;
    const GMEM_MOVEABLE: u32 = 0x0002;

    #[link(name = "user32")]
    unsafe extern "system" {
        fn OpenClipboard(owner: Handle) -> i32;
        fn CloseClipboard() -> i32;
        fn EmptyClipboard() -> i32;
        fn GetClipboardData(format: u32) -> Handle;
        fn SetClipboardData(format: u32, data: Handle) -> Handle;
        fn RegisterClipboardFormatW(name: *const u16) -> u32;
        fn GetClipboardSequenceNumber() -> u32;
        fn IsClipboardFormatAvailable(format: u32) -> i32;
    }
    #[link(name = "shell32")]
    unsafe extern "system" {
        fn DragQueryFileW(drop: Handle, file: u32, name: *mut u16, len: u32) -> u32;
    }
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GlobalAlloc(flags: u32, bytes: usize) -> Handle;
        fn GlobalFree(mem: Handle) -> Handle;
        fn GlobalLock(mem: Handle) -> *mut c_void;
        fn GlobalUnlock(mem: Handle) -> i32;
        fn GlobalSize(mem: Handle) -> usize;
    }

    /// The clipboard belongs to one program at a time; others hold it briefly.
    struct Open;
    impl Open {
        fn new() -> Option<Self> {
            for _ in 0..12 {
                if unsafe { OpenClipboard(std::ptr::null_mut()) } != 0 {
                    return Some(Open);
                }
                std::thread::sleep(Duration::from_millis(15));
            }
            None
        }
    }
    impl Drop for Open {
        fn drop(&mut self) {
            unsafe { CloseClipboard() };
        }
    }

    fn put(format: u32, bytes: &[u8]) -> bool {
        unsafe {
            let mem = GlobalAlloc(GMEM_MOVEABLE, bytes.len().max(1));
            if mem.is_null() {
                return false;
            }
            let at = GlobalLock(mem) as *mut u8;
            if at.is_null() {
                GlobalFree(mem);
                return false;
            }
            std::ptr::copy_nonoverlapping(bytes.as_ptr(), at, bytes.len());
            GlobalUnlock(mem);
            // On success the memory belongs to the system.
            if SetClipboardData(format, mem).is_null() {
                GlobalFree(mem);
                return false;
            }
            true
        }
    }

    fn named(name: &str) -> u32 {
        let w: Vec<u16> = name.encode_utf16().chain(std::iter::once(0)).collect();
        unsafe { RegisterClipboardFormatW(w.as_ptr()) }
    }

    const CF_DIB: u32 = 8;
    const CF_HDROP: u32 = 15;
    const CF_DIBV5: u32 = 17;
    const NOT_FOR_OTHERS: &str = "ExcludeClipboardContentFromMonitorProcessing";
    /// A picture larger than this is not a screenshot.
    const MOST: usize = 400 << 20;

    pub fn seq() -> Option<u32> {
        Some(unsafe { GetClipboardSequenceNumber() })
    }
    fn there(format: u32) -> bool {
        format != 0 && unsafe { IsClipboardFormatAvailable(format) } != 0
    }
    /// Password managers mark what they copy, each in its way.
    pub fn is_private() -> bool {
        there(named(NOT_FOR_OTHERS)) || there(named("Clipboard Viewer Ignore")) || bytes(named("CanIncludeInClipboardHistory")).is_some_and(|b| b.len() >= 4 && b[..4] == [0; 4])
    }
    pub fn has_picture() -> bool {
        there(named("PNG")) || there(CF_DIB)
    }

    fn bytes(format: u32) -> Option<Vec<u8>> {
        if !there(format) {
            return None;
        }
        let _open = Open::new()?;
        unsafe {
            let mem = GetClipboardData(format);
            if mem.is_null() {
                return None;
            }
            let (at, n) = (GlobalLock(mem) as *const u8, GlobalSize(mem));
            if at.is_null() || n > MOST {
                return None;
            }
            let b = std::slice::from_raw_parts(at, n).to_vec();
            GlobalUnlock(mem);
            Some(b)
        }
    }
    pub fn picture() -> Option<Bits> {
        bytes(named("PNG")).map(Bits::Png).or_else(|| bytes(CF_DIBV5).or_else(|| bytes(CF_DIB)).map(Bits::Dib))
    }
    pub fn text() -> Option<String> {
        let units: Vec<u16> = bytes(CF_UNICODETEXT)?.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).take_while(|u| *u != 0).collect();
        Some(String::from_utf16_lossy(&units))
    }
    pub fn files() -> Vec<PathBuf> {
        if !there(CF_HDROP) {
            return vec![];
        }
        let Some(_open) = Open::new() else { return vec![] };
        unsafe {
            let drop = GetClipboardData(CF_HDROP);
            if drop.is_null() {
                return vec![];
            }
            let n = DragQueryFileW(drop, u32::MAX, std::ptr::null_mut(), 0).min(5000);
            (0..n)
                .map(|i| {
                    let mut name = vec![0u16; DragQueryFileW(drop, i, std::ptr::null_mut(), 0) as usize + 1];
                    let len = DragQueryFileW(drop, i, name.as_mut_ptr(), name.len() as u32) as usize;
                    PathBuf::from(std::ffi::OsString::from_wide(&name[..len]))
                })
                .collect()
        }
    }

    pub fn write_secret(text: &str) -> bool {
        let wide: Vec<u8> = text
            .encode_utf16()
            .chain(std::iter::once(0))
            .flat_map(|u| u.to_le_bytes())
            .collect();
        let Some(_open) = Open::new() else {
            return false;
        };
        if unsafe { EmptyClipboard() } == 0 || !put(CF_UNICODETEXT, &wide) {
            return false;
        }
        // Documented switches for password managers. Older systems ignore them.
        let zero = 0u32.to_le_bytes();
        for name in [
            NOT_FOR_OTHERS,
            "CanIncludeInClipboardHistory",
            "CanUploadToCloudClipboard",
        ] {
            let f = named(name);
            if f != 0 {
                put(f, &zero);
            }
        }
        true
    }

    pub fn clear_if(is_ours: impl Fn(&str) -> bool) -> bool {
        let Some(_open) = Open::new() else {
            return false;
        };
        unsafe {
            let mem = GetClipboardData(CF_UNICODETEXT);
            if mem.is_null() {
                return false;
            }
            let at = GlobalLock(mem) as *const u16;
            if at.is_null() {
                return false;
            }
            let units = std::slice::from_raw_parts(at, GlobalSize(mem) / 2);
            let len = units.iter().position(|u| *u == 0).unwrap_or(units.len());
            let now = String::from_utf16_lossy(&units[..len]);
            GlobalUnlock(mem);
            is_ours(&now) && EmptyClipboard() != 0
        }
    }
}

/// Elsewhere a program may not look without the person saying so each time. In a test a file stands for the clipboard: a text, or
/// lines that begin with "file:" or "picture:".
#[cfg(not(target_os = "windows"))]
mod native {
    use super::Bits;
    use std::path::PathBuf;

    fn stand_in() -> Option<(u32, String)> {
        let p = cfg!(debug_assertions).then(|| std::env::var_os("NEXUS_CLIP_TEST")).flatten()?;
        let at = std::fs::metadata(&p).ok()?.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?;
        Some((at.as_millis() as u32, std::fs::read_to_string(&p).ok()?))
    }
    fn lines(what: &str) -> Vec<PathBuf> {
        stand_in().map(|(_, t)| t.lines().filter_map(|l| l.strip_prefix(what)).map(PathBuf::from).collect()).unwrap_or_default()
    }
    pub fn seq() -> Option<u32> {
        stand_in().map(|s| s.0)
    }
    pub fn is_private() -> bool {
        stand_in().is_some_and(|s| s.1.starts_with("private:"))
    }
    pub fn text() -> Option<String> {
        stand_in().map(|s| s.1)
    }
    pub fn files() -> Vec<PathBuf> {
        lines("file:")
    }
    pub fn has_picture() -> bool {
        !lines("picture:").is_empty()
    }
    pub fn picture() -> Option<Bits> {
        lines("picture:").first().and_then(|p| std::fs::read(p).ok()).map(Bits::Png)
    }

    pub fn write_secret(_text: &str) -> bool {
        false
    }
    pub fn clear_if(_is_ours: impl Fn(&str) -> bool) -> bool {
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_link_alone_is_a_link_and_nothing_else_is() {
        for yes in ["https://www.youtube.com/watch?v=abc", "  http://example.org/a%20b.zip\r\n", "https://münchen.de/x"] {
            assert!(link_in(yes).is_some(), "{yes}");
        }
        for no in ["look at https://example.org", "https://example.org and more", "javascript:alert(1)", "file:///etc/passwd", "ftp://example.org/x", "https://", "my password", "", "https://a b"] {
            assert!(link_in(no).is_none(), "{no}");
        }
    }

    /// There is one clipboard, and tests run side by side.
    static ONE: Mutex<()> = Mutex::new(());

    #[cfg(windows)]
    #[test]
    fn what_is_copied_is_told_by_its_kind_only() {
        let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
        assert!(copy_secret("https://example.org/private"));
        let seen = look(0).unwrap();
        assert_eq!(seen.kind, None, "marked as private: {seen:?}");
        assert!(clear_secret());
        assert_ne!(look(0).unwrap().seq, seen.seq);
    }

    #[test]
    fn a_secret_is_removed_only_while_it_is_still_there() {
        let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
        if !copy_secret("pässwörd 🔑") {
            // No native clipboard here: nothing may claim to have cleared it.
            assert!(!clear_secret());
            return;
        }
        assert!(clear_secret());
        assert!(!clear_secret(), "already gone");
        assert!(copy_secret("first"));
        assert!(native::write_secret("copied later by somebody else"));
        assert!(!clear_secret(), "a newer text must survive");
    }
}
