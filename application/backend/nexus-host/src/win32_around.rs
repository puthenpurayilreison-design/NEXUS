#![cfg(target_os = "windows")]
#![allow(unsafe_op_in_unsafe_fn)] // as in win32_webview.rs

//! What Windows does for NEXUS outside its page: the keys that open it from any program, its place in the "Send to" menu of the
//! files, the files that a second start hands to the first one, and waiting for a NEXUS that is closing.

use core::ffi::c_void;
use nexus_core::hotkey::Keys;
use std::os::windows::ffi::{OsStrExt, OsStringExt};
use std::path::{Path, PathBuf};
use std::ptr::{null, null_mut};
use std::time::Duration;

type Window = *mut c_void;

pub const WM_COPYDATA: u32 = 0x004A;
pub const WM_HOTKEY: u32 = 0x0312;
/// Says that a WM_COPYDATA is ours: "NXGV".
const MARK: usize = 0x4E58_4756;
const HOTKEY: i32 = 1;
/// More than the longest line of a program (32,767 letters) cannot come.
const MOST: usize = 256 * 1024;

#[repr(C)]
struct CopyData {
    mark: usize,
    bytes: u32,
    data: *const c_void,
}

#[link(name = "user32")]
unsafe extern "system" {
    fn SendMessageTimeoutW(window: Window, msg: u32, w: usize, l: isize, flags: u32, ms: u32, answer: *mut usize) -> isize;
    fn RegisterHotKey(window: Window, id: i32, with: u32, key: u32) -> i32;
    fn UnregisterHotKey(window: Window, id: i32) -> i32;
    fn GetForegroundWindow() -> Window;
}
#[link(name = "kernel32")]
unsafe extern "system" {
    fn OpenProcess(access: u32, inherit: i32, pid: u32) -> *mut c_void;
    fn WaitForSingleObject(handle: *mut c_void, ms: u32) -> u32;
    fn CloseHandle(handle: *mut c_void) -> i32;
    fn CreateMutexW(security: *const c_void, owned: i32, name: *const u16) -> *mut c_void;
}

/// Whether this is the only NEXUS of this person. It keeps the place until its program ends, also when that ends badly.
pub fn only_one() -> bool {
    const TAKEN: i32 = 183;
    let name = wide(r"Local\com.nexus.toolbox".as_ref());
    // SAFETY: the name ends with a zero. The handle that keeps the place is left open on purpose: Windows closes it with the program.
    unsafe {
        let place = CreateMutexW(null(), 0, name.as_ptr());
        let taken = std::io::Error::last_os_error().raw_os_error() == Some(TAKEN);
        if !place.is_null() && taken {
            CloseHandle(place);
        }
        !place.is_null() && !taken
    }
}

/// Asks the thread of the window and waits for its answer; `None` when it does not come.
pub fn ask(window: Window, msg: u32, w: usize, l: isize) -> Option<usize> {
    const NOT_IF_STUCK: u32 = 2;
    let mut answer = 0;
    (unsafe { SendMessageTimeoutW(window, msg, w, l, NOT_IF_STUCK, 5000, &mut answer) } != 0).then_some(answer)
}

/// Files for the NEXUS that has this window. `false` when it did not take them.
pub fn hand_over(window: Window, paths: &[PathBuf]) -> bool {
    let mut text: Vec<u16> = Vec::new();
    for p in paths {
        text.extend(p.as_os_str().encode_wide());
        text.push(0);
    }
    let bytes = text.len() * 2;
    if bytes == 0 || bytes > MOST {
        return false;
    }
    let what = CopyData { mark: MARK, bytes: bytes as u32, data: text.as_ptr().cast() };
    ask(window, WM_COPYDATA, 0, (&what as *const CopyData) as isize) == Some(1)
}

/// The other side: what came in a WM_COPYDATA, if it is ours. Only paths come this way: whether they exist, and what may be done
/// with them, is asked elsewhere.
pub unsafe fn received(l: isize) -> Option<Vec<PathBuf>> {
    let what = (l as *const CopyData).as_ref()?;
    let bytes = what.bytes as usize;
    if what.mark != MARK || what.data.is_null() || bytes == 0 || bytes % 2 != 0 || bytes > MOST {
        return None;
    }
    let text: Vec<u16> = std::slice::from_raw_parts(what.data.cast::<u8>(), bytes).chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
    Some(text.split(|u| *u == 0).filter(|p| !p.is_empty()).map(|p| PathBuf::from(std::ffi::OsString::from_wide(p))).collect())
}

/// On the thread of the window only. `false`: another program has these keys.
pub unsafe fn set_keys(window: Window, keys: Option<Keys>) -> bool {
    const ONCE: u32 = 0x4000; // held down it counts once
    UnregisterHotKey(window, HOTKEY);
    keys.is_none_or(|k| RegisterHotKey(window, HOTKEY, k.with | ONCE, k.key) != 0)
}

pub fn is_in_front(window: Window) -> bool {
    unsafe { GetForegroundWindow() == window }
}

/// Until the NEXUS that asked to be started again has gone, half a minute at most.
pub fn wait_for(pid: u32) {
    const MAY_WAIT: u32 = 0x0010_0000;
    unsafe {
        let p = OpenProcess(MAY_WAIT, 0, pid);
        if !p.is_null() {
            WaitForSingleObject(p, 30_000);
            CloseHandle(p);
        }
    }
    std::thread::sleep(Duration::from_millis(150));
}

// ------------------------------------------------------------ Send to

fn wide(s: &std::ffi::OsStr) -> Vec<u16> {
    s.encode_wide().chain([0]).collect()
}

/// Where Windows keeps the "Send to" menu of this person.
pub fn send_to_file() -> Option<PathBuf> {
    let menu = PathBuf::from(std::env::var_os("APPDATA")?).join(r"Microsoft\Windows\SendTo");
    menu.is_dir().then(|| menu.join("NEXUS.lnk"))
}

/// Puts NEXUS into the menu, or takes it out.
pub fn set_send_to(on: bool) -> Result<(), String> {
    let file = send_to_file().ok_or("Windows has no \"Send to\" menu here.")?;
    if !on {
        return match std::fs::remove_file(&file) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(format!("NEXUS stays in the menu ({e}).")),
            _ => Ok(()),
        };
    }
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let exe = exe.to_string_lossy();
    link(Path::new(exe.trim_start_matches(r"\\?\")), &file, "Opens it with a tool of NEXUS")
}

/// A shortcut, as Explorer makes them.
fn link(to: &Path, file: &Path, says: &str) -> Result<(), String> {
    #[repr(C)]
    struct Id(u32, u16, u16, [u8; 8]);
    const SHELL_LINK: Id = Id(0x0002_1401, 0, 0, [0xC0, 0, 0, 0, 0, 0, 0, 0x46]);
    const LINK_W: Id = Id(0x0002_14F9, 0, 0, [0xC0, 0, 0, 0, 0, 0, 0, 0x46]);
    const PERSIST_FILE: Id = Id(0x0000_010B, 0, 0, [0xC0, 0, 0, 0, 0, 0, 0, 0x46]);
    #[link(name = "ole32")]
    unsafe extern "system" {
        fn CoInitializeEx(reserved: *mut c_void, how: u32) -> i32;
        fn CoUninitialize();
        fn CoCreateInstance(class: *const Id, outer: *mut c_void, context: u32, iid: *const Id, out: *mut *mut c_void) -> i32;
    }
    // Places in the lists of functions, in the order of the Windows headers.
    const QUERY: usize = 0;
    const RELEASE: usize = 2;
    const SET_DESCRIPTION: usize = 7;
    const SET_FOLDER: usize = 9;
    const SET_ICON: usize = 17;
    const SET_PATH: usize = 20;
    const SAVE: usize = 6;
    unsafe fn f(object: *mut c_void, at: usize) -> *const c_void {
        *(*(object as *const *const *const c_void)).add(at)
    }
    type Text = unsafe extern "system" fn(*mut c_void, *const u16) -> i32;
    unsafe {
        const ONE_THREAD: u32 = 2;
        let started = CoInitializeEx(null_mut(), ONE_THREAD) >= 0;
        let mut l: *mut c_void = null_mut();
        let mut hr = CoCreateInstance(&SHELL_LINK, null_mut(), 1, &LINK_W, &mut l);
        if hr >= 0 && !l.is_null() {
            let text = |at: usize, s: &std::ffi::OsStr| {
                let set: Text = std::mem::transmute(f(l, at));
                set(l, wide(s).as_ptr())
            };
            hr = text(SET_PATH, to.as_os_str());
            if let Some(dir) = to.parent() {
                text(SET_FOLDER, dir.as_os_str());
            }
            text(SET_DESCRIPTION, says.as_ref());
            let icon: unsafe extern "system" fn(*mut c_void, *const u16, i32) -> i32 = std::mem::transmute(f(l, SET_ICON));
            icon(l, wide(to.as_os_str()).as_ptr(), 0);
            if hr >= 0 {
                let mut p: *mut c_void = null_mut();
                let query: unsafe extern "system" fn(*mut c_void, *const Id, *mut *mut c_void) -> i32 = std::mem::transmute(f(l, QUERY));
                hr = query(l, &PERSIST_FILE, &mut p);
                if hr >= 0 && !p.is_null() {
                    let save: unsafe extern "system" fn(*mut c_void, *const u16, i32) -> i32 = std::mem::transmute(f(p, SAVE));
                    hr = save(p, wide(file.as_os_str()).as_ptr(), 1);
                    let release: unsafe extern "system" fn(*mut c_void) -> u32 = std::mem::transmute(f(p, RELEASE));
                    release(p);
                }
            }
            let release: unsafe extern "system" fn(*mut c_void) -> u32 = std::mem::transmute(f(l, RELEASE));
            release(l);
        }
        if started {
            CoUninitialize();
        }
        if hr < 0 { Err(format!("Windows did not make the shortcut (0x{:08X}).", hr as u32)) } else { Ok(()) }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_shortcut_that_explorer_reads() {
        let dir = std::env::temp_dir().join(format!("nexus-link-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let (exe, file) = (std::env::current_exe().unwrap(), dir.join("NEXUS è qui.lnk"));
        link(&exe, &file, "Opens it with a tool of NEXUS").unwrap();
        let b = std::fs::read(&file).unwrap();
        assert_eq!(&b[..4], &[0x4C, 0, 0, 0], "the first bytes of every shortcut");
        let name: Vec<u8> = exe.file_name().unwrap().encode_wide().flat_map(u16::to_le_bytes).collect();
        assert!(b.windows(name.len()).any(|w| w == name), "and the program is in it");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn files_go_from_one_nexus_to_the_other() {
        let paths = [PathBuf::from(r"C:\Users\x\Foto è\mare 1.jpg"), PathBuf::from(r"\\server\share\b.pdf")];
        let mut text: Vec<u16> = Vec::new();
        paths.iter().for_each(|p| { text.extend(p.as_os_str().encode_wide()); text.push(0); });
        let good = CopyData { mark: MARK, bytes: (text.len() * 2) as u32, data: text.as_ptr().cast() };
        unsafe {
            assert_eq!(received((&good as *const CopyData) as isize).unwrap(), paths);
            let other = CopyData { mark: 7, ..good };
            assert!(received((&other as *const CopyData) as isize).is_none(), "of another program");
            assert!(received(0).is_none());
        }
        assert!(!hand_over(null_mut(), &paths), "nobody is there");
    }

    #[test]
    fn one_nexus_at_a_time() {
        assert!(only_one(), "nobody is here");
        assert!(!only_one(), "and now somebody is");
    }

    #[test]
    fn keys_belong_to_one_program_at_a_time() {
        // Without a window the keys belong to the thread: two threads are like two programs.
        let keys = nexus_core::hotkey::parse("Ctrl+Alt+Shift+F11");
        assert!(keys.is_some());
        unsafe {
            assert!(set_keys(null_mut(), keys));
            assert!(!std::thread::spawn(move || set_keys(null_mut(), keys)).join().unwrap(), "taken");
            assert!(set_keys(null_mut(), None));
            assert!(std::thread::spawn(move || { let ok = set_keys(null_mut(), keys); set_keys(null_mut(), None); ok }).join().unwrap(), "free again");
        }
    }
}
