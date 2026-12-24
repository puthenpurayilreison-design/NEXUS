//! Is there a way to the internet right now, and does every megabyte cost? Asked of the system, which knows it already: NEXUS calls nobody for this.
use serde::Serialize;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Line {
    Yes,
    /// Nothing leads out: no network, or one that ends at the router.
    No,
    /// The system does not say. Then it is tried.
    #[default]
    Unknown,
}
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
pub struct State {
    pub line: Line,
    /// A phone that shares its line, or a contract that counts.
    pub metered: bool,
}

pub fn state() -> State {
    // Only a program built for tests listens to this: a file with `no`, `yes` or `metered` in it.
    #[cfg(debug_assertions)]
    if let Some(t) = std::env::var_os("NEXUS_LINE_TEST").and_then(|p| std::fs::read_to_string(p).ok()) {
        return State { line: if t.trim() == "no" { Line::No } else { Line::Yes }, metered: t.trim() == "metered" };
    }
    system()
}

/// What Windows answers: how far the line leads, and what it costs (NL_NETWORK_CONNECTIVITY_HINT).
#[cfg_attr(not(windows), allow(dead_code))]
fn told(level: i32, cost: i32) -> State {
    State { line: match level { 1 | 2 => Line::No, 3 | 4 => Line::Yes, _ => Line::Unknown }, metered: matches!(cost, 2 | 3) }
}

#[cfg(windows)]
fn system() -> State {
    use std::ffi::c_void;
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn LoadLibraryW(name: *const u16) -> *mut c_void;
        fn GetProcAddress(module: *mut c_void, name: *const u8) -> *mut c_void;
    }
    #[repr(C)]
    #[derive(Default)]
    struct Hint {
        level: i32,
        cost: i32,
        near_limit: u8,
        over_limit: u8,
        roaming: u8,
    }
    type Ask = unsafe extern "system" fn(*mut Hint) -> u32;
    // Windows 10 before 2004 does not have it.
    static ASK: std::sync::LazyLock<Option<Ask>> = std::sync::LazyLock::new(|| unsafe {
        let name: Vec<u16> = "iphlpapi.dll\0".encode_utf16().collect();
        let lib = LoadLibraryW(name.as_ptr());
        if lib.is_null() {
            return None;
        }
        let f = GetProcAddress(lib, c"GetNetworkConnectivityHint".as_ptr().cast());
        (!f.is_null()).then(|| std::mem::transmute::<*mut c_void, Ask>(f))
    });
    let mut h = Hint::default();
    match *ASK {
        Some(ask) if unsafe { ask(&mut h) } == 0 => told(h.level, h.cost),
        _ => State::default(),
    }
}
/// Without Windows: is there any road that leads out?
#[cfg(not(windows))]
fn system() -> State {
    let table = |p: &str, to: usize, zero: &str| std::fs::read_to_string(p).ok().map(|t| t.lines().any(|l| l.split_whitespace().nth(to) == Some(zero) && !l.trim_end().ends_with(" lo")));
    State {
        line: match (table("/proc/net/route", 1, "00000000"), table("/proc/net/ipv6_route", 0, "00000000000000000000000000000000")) {
            (None, None) => Line::Unknown,
            (a, b) => if a == Some(true) || b == Some(true) { Line::Yes } else { Line::No },
        },
        metered: false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn windows_is_understood() {
        assert_eq!([0, 1, 2, 3, 4, 5].map(|l| told(l, 1).line), [Line::Unknown, Line::No, Line::No, Line::Yes, Line::Yes, Line::Unknown]);
        assert_eq!([0, 1, 2, 3].map(|c| told(3, c).metered), [false, false, true, true]);
        println!("{:?}", system());
    }
}
