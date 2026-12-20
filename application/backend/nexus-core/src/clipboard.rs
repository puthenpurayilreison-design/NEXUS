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

use sha2::{Digest, Sha256};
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

#[cfg(target_os = "windows")]
mod native {
    use std::ffi::c_void;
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
            "ExcludeClipboardContentFromMonitorProcessing",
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

#[cfg(not(target_os = "windows"))]
mod native {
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
    fn a_secret_is_removed_only_while_it_is_still_there() {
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
