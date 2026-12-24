//! PC Analyzer: one running program, closed the way its own cross does it, or ended when it no longer listens. What Windows cannot do without, and NEXUS
//! itself, is never ended.
use crate::error::{NexusError, NexusResult};
use serde::Serialize;
use serde_json::{Value, json};
use std::collections::HashSet;

#[derive(Debug, Clone, Default, Serialize, PartialEq)]
pub struct Program {
    pub name: String,
    pub pids: Vec<u32>,
    /// The file it was started from.
    pub path: Option<String>,
    /// What its windows are called.
    pub windows: Vec<String>,
    /// It does not answer any more.
    pub stuck: bool,
    /// Why it cannot be closed here.
    pub kept: Option<&'static str>,
}

/// Without these Windows stops at once, signs out, or shows nothing any more.
const SYSTEM: &[&str] = &[
    "system", "system idle process", "idle", "registry", "memory compression", "memcompression", "secure system", "smss", "csrss", "wininit", "winlogon", "services", "lsass", "lsaiso", "svchost", "dwm", "fontdrvhost", "sihost", "taskhostw", "runtimebroker",
    "explorer", "logonui", "userinit", "conhost", "wudfhost", "audiodg", "ntoskrnl", "vmmem", "msmpeng", "nissrv", "securityhealthservice", "trustedinstaller", "spoolsv", "dllhost", "wmiprvse", "searchindexer",
    "systemd", "init", "kthreadd", "xorg", "gnome-shell", "dbus-daemon",
];
fn plain(name: &str) -> String {
    let n = name.trim().to_lowercase();
    n.strip_suffix(".exe").map(str::to_string).unwrap_or(n)
}
fn kept(name: &str, pids: &[u32], me: u32) -> Option<&'static str> {
    let n = plain(name);
    if pids.contains(&me) || n == "nexus" || n.starts_with("nexus-") {
        Some("This is NEXUS. Close its window instead.")
    } else if n == "msedgewebview2" {
        Some("NEXUS and other programs draw their windows with it.")
    } else if SYSTEM.contains(&n.as_str()) {
        Some("The system needs it to run.")
    } else {
        None
    }
}

/// Everything that is known about the program of this name.
pub fn look(name: &str) -> NexusResult<Program> {
    let want = plain(name);
    let pids: Vec<u32> = sys::all().into_iter().filter(|(_, n)| plain(n) == want).map(|(p, _)| p).collect();
    if pids.is_empty() {
        return Err(NexusError::NotFound(format!("{name} is not running any more.")));
    }
    let windows = sys::windows(&pids);
    Ok(Program { name: name.into(), path: pids.iter().find_map(|p| sys::file(*p)), stuck: windows.iter().any(|w| w.stuck), windows: { let mut l: Vec<String> = windows.into_iter().map(|w| w.title).filter(|t| !t.is_empty()).collect(); l.dedup(); l.truncate(12); l }, kept: kept(name, &pids, std::process::id()), pids })
}
/// Asks its windows to close, as their cross does: it can still ask about what is not saved. How many windows were asked.
pub fn close(name: &str) -> NexusResult<usize> {
    let p = look(name)?;
    if let Some(why) = p.kept { return Err(NexusError::Validation(why.into())); }
    Ok(sys::close(&p.pids))
}
/// Ends all of it at once: what is not saved in it is lost. How many of its processes ended, and how many did not let go.
pub fn end(name: &str) -> NexusResult<(usize, usize)> {
    let p = look(name)?;
    if let Some(why) = p.kept { return Err(NexusError::Validation(why.into())); }
    let done = p.pids.iter().filter(|pid| sys::end(**pid)).count();
    if done == 0 && !look(name).map(|p| p.pids).unwrap_or_default().is_empty() {
        return Err(NexusError::Validation("The system does not let NEXUS end it: it runs with the rights of an administrator.".into()));
    }
    Ok((done, p.pids.len() - done))
}
/// The programs that do not answer any more, by their process.
pub fn stuck() -> HashSet<u32> {
    sys::stuck()
}

/// The file a program was started from.
#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) fn file_of(pid: u32) -> Option<String> {
    sys::file(pid)
}

/// What NEXUS has started, and what that has started.
fn mine(all: &[(u32, u32, String)], me: u32) -> Vec<(u32, String)> {
    let mut out: Vec<(u32, String)> = Vec::new();
    let mut from = vec![me];
    while let Some(parent) = from.pop() {
        for (pid, _, name) in all.iter().filter(|(pid, p, _)| *p == parent && *pid != parent && *pid != 0) {
            // A number is used again: nobody is his own grandfather.
            if *pid != me && !out.iter().any(|(o, _)| o == pid) {
                out.push((*pid, plain(name)));
                from.push(*pid);
            }
        }
    }
    out
}

/// What NEXUS has started gets only the time that nobody else needs, or its usual time again. The window is not one of them.
pub(crate) fn aside(on: bool) {
    let me = std::process::id();
    let all = sys::parents();
    for (pid, _) in mine(&all, me).into_iter().filter(|(_, n)| n != "msedgewebview2") {
        sys::turn(pid, on);
    }
    sys::turn_self(on);
}

pub fn rpc(cmd: &str, args: &Value) -> NexusResult<Value> {
    let name = args["name"].as_str().filter(|n| !n.trim().is_empty()).ok_or_else(|| NexusError::Validation("Which program?".into()))?;
    Ok(match cmd {
        "program_look" => match look(name) { Ok(p) => serde_json::to_value(p)?, Err(NexusError::NotFound(_)) => Value::Null, Err(e) => return Err(e) },
        "program_close" => json!({ "windows": close(name)? }),
        "program_end" => {
            if args["confirmed"].as_bool() != Some(true) {
                return Err(NexusError::Validation("Ending a program needs a yes: what is not saved in it is lost.".into()));
            }
            let (ended, kept) = end(name)?;
            json!({ "ended": ended, "kept": kept })
        }
        _ => return Err(NexusError::NotFound(format!("Unknown command {cmd}"))),
    })
}

struct Window {
    title: String,
    stuck: bool,
}

#[cfg(windows)]
mod sys {
    use super::*;

    #[link(name = "user32")]
    unsafe extern "system" {
        fn EnumWindows(each: unsafe extern "system" fn(isize, isize) -> i32, with: isize) -> i32;
        fn GetWindowThreadProcessId(window: isize, pid: *mut u32) -> u32;
        fn IsWindowVisible(window: isize) -> i32;
        fn GetWindow(window: isize, which: u32) -> isize;
        fn IsHungAppWindow(window: isize) -> i32;
        fn PostMessageW(window: isize, message: u32, w: usize, l: isize) -> i32;
        fn InternalGetWindowText(window: isize, text: *mut u16, most: i32) -> i32;
    }
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn OpenProcess(access: u32, inherit: i32, pid: u32) -> isize;
        fn TerminateProcess(process: isize, code: u32) -> i32;
        fn QueryFullProcessImageNameW(process: isize, flags: u32, name: *mut u16, size: *mut u32) -> i32;
        fn CloseHandle(h: isize) -> i32;
        fn GetCurrentProcess() -> isize;
        fn SetPriorityClass(process: isize, class: u32) -> i32;
    }
    unsafe extern "system" fn each(window: isize, list: isize) -> i32 {
        let mut pid = 0;
        unsafe {
            GetWindowThreadProcessId(window, &mut pid);
            // Only what one sees: hidden helpers and the small windows that belong to another one do not count.
            if IsWindowVisible(window) != 0 && GetWindow(window, 4) == 0 { (*(list as *mut Vec<(isize, u32)>)).push((window, pid)); }
        }
        1
    }
    fn seen() -> Vec<(isize, u32)> {
        let mut l: Vec<(isize, u32)> = vec![];
        unsafe { EnumWindows(each, std::ptr::from_mut(&mut l) as isize) };
        l
    }
    fn title(window: isize) -> String {
        let mut t = [0u16; 256];
        let n = unsafe { InternalGetWindowText(window, t.as_mut_ptr(), 256) }.clamp(0, 255) as usize;
        String::from_utf16_lossy(&t[..n]).trim().to_string()
    }
    pub fn all() -> Vec<(u32, String)> {
        crate::readings::processes().into_iter().map(|(p, n, ..)| (p, n)).collect()
    }
    pub fn windows(pids: &[u32]) -> Vec<Window> {
        seen().into_iter().filter(|(_, p)| pids.contains(p)).map(|(w, _)| Window { title: title(w), stuck: unsafe { IsHungAppWindow(w) } != 0 }).filter(|w| w.stuck || !w.title.is_empty()).collect()
    }
    pub fn stuck() -> HashSet<u32> {
        seen().into_iter().filter(|(w, _)| unsafe { IsHungAppWindow(*w) } != 0).map(|(_, p)| p).collect()
    }
    pub fn close(pids: &[u32]) -> usize {
        const CLOSE: u32 = 0x0010;
        seen().into_iter().filter(|(w, p)| pids.contains(p) && !title(*w).is_empty()).filter(|(w, _)| unsafe { PostMessageW(*w, CLOSE, 0, 0) } != 0).count()
    }
    fn with<T>(pid: u32, access: u32, f: impl FnOnce(isize) -> T) -> Option<T> {
        let h = unsafe { OpenProcess(access, 0, pid) };
        (h != 0).then(|| { let r = f(h); unsafe { CloseHandle(h) }; r })
    }
    pub fn file(pid: u32) -> Option<String> {
        with(pid, 0x1000, |h| {
            let (mut name, mut len) = ([0u16; 1024], 1024u32);
            (unsafe { QueryFullProcessImageNameW(h, 0, name.as_mut_ptr(), &mut len) } != 0).then(|| String::from_utf16_lossy(&name[..len as usize]))
        }).flatten()
    }
    pub fn end(pid: u32) -> bool {
        with(pid, 0x0001, |h| unsafe { TerminateProcess(h, 1) } != 0).unwrap_or(false)
    }
    pub fn parents() -> Vec<(u32, u32, String)> {
        crate::readings::parents()
    }
    const USUAL: u32 = 0x20;
    pub fn turn(pid: u32, aside: bool) {
        const IDLE: u32 = 0x40;
        with(pid, 0x0200, |h| unsafe { SetPriorityClass(h, if aside { IDLE } else { USUAL }) });
    }
    pub fn turn_self(aside: bool) {
        const BELOW: u32 = 0x4000;
        unsafe { SetPriorityClass(GetCurrentProcess(), if aside { BELOW } else { USUAL }) };
    }
}

#[cfg(not(windows))]
mod sys {
    use super::*;
    /// A number after the name in /proc/…/stat: 0 is what it is doing.
    fn stat(pid: u32, at: usize) -> Option<String> {
        let s = std::fs::read_to_string(format!("/proc/{pid}/stat")).ok()?;
        s.rsplit_once(')')?.1.split_whitespace().nth(at).map(str::to_string)
    }
    pub fn all() -> Vec<(u32, String)> {
        std::fs::read_dir("/proc").into_iter().flatten().flatten().filter_map(|e| { let p: u32 = e.file_name().to_str()?.parse().ok()?; Some((p, std::fs::read_to_string(e.path().join("comm")).ok()?.trim().to_string())) }).collect()
    }
    /// Without Windows there are no windows to ask: one that was stopped counts as stuck.
    pub fn windows(pids: &[u32]) -> Vec<Window> {
        pids.iter().filter(|p| matches!(stat(**p, 0).as_deref(), Some("T" | "t"))).map(|_| Window { title: String::new(), stuck: true }).collect()
    }
    pub fn stuck() -> HashSet<u32> {
        all().into_iter().filter(|(p, _)| matches!(stat(*p, 0).as_deref(), Some("T" | "t"))).map(|(p, _)| p).collect()
    }
    fn tell(pid: u32, what: i32) -> bool {
        i32::try_from(pid).is_ok_and(|p| p > 1 && unsafe { libc::kill(p, what) } == 0)
    }
    pub fn close(pids: &[u32]) -> usize {
        pids.iter().filter(|p| tell(**p, libc::SIGTERM)).count()
    }
    pub fn file(pid: u32) -> Option<String> {
        std::fs::read_link(format!("/proc/{pid}/exe")).ok().map(|p| p.to_string_lossy().into_owned())
    }
    pub fn end(pid: u32) -> bool {
        tell(pid, libc::SIGKILL)
    }
    pub fn parents() -> Vec<(u32, u32, String)> {
        all().into_iter().filter_map(|(p, n)| Some((p, stat(p, 1)?.parse().ok()?, n))).collect()
    }
    /// Going back up needs the rights of the system on some computers: then it stays behind until it is finished.
    pub fn turn(pid: u32, aside: bool) {
        #[cfg(target_os = "linux")]
        unsafe { libc::setpriority(libc::PRIO_PROCESS, pid, if aside { 19 } else { 0 }) };
        #[cfg(not(target_os = "linux"))]
        let _ = (pid, aside);
    }
    pub fn turn_self(_aside: bool) {}
}

#[cfg(test)]
mod tests;
