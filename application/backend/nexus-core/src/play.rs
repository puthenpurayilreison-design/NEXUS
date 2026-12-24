//! While a game fills the screen NEXUS steps back. What it has started (FFmpeg and the like) works only in the time that nobody
//! else needs, the page behind the game draws nothing, and downloads can wait until the game is over.
//!
//! Windows itself says whether something fills the screen; a film or a presentation is not a game and slows nothing down.

use crate::programs;
use serde::Serialize;
use serde_json::{Value, json};
use std::sync::atomic::{AtomicIsize, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Full {
    /// The program, as its file is called: "eldenring".
    pub name: String,
    /// Not a film, a page or a presentation.
    pub game: bool,
    /// On the same screen as the window of NEXUS: there is nothing of it to see.
    pub covers: bool,
}

/// They fill the screen, and nobody plays with them.
const FILMS: &[&str] = &[
    "chrome", "msedge", "firefox", "opera", "opera_gx", "brave", "vivaldi", "arc", "zen", "librewolf", "waterfox", "iexplore", "vlc", "mpv", "mpc-hc", "mpc-hc64", "mpc-be", "mpc-be64", "potplayer", "potplayermini", "potplayermini64", "wmplayer",
    "microsoft.media.player", "video.ui", "kodi", "plex", "plex htpc", "jellyfinmediaplayer", "stremio", "netflix", "disneyplus", "spotify", "itunes", "powerpnt", "wpp", "acrobat", "acrord32", "sumatrapdf", "photos", "microsoft.photos",
    // The frame around the apps of the Store, and what is not a program of anybody.
    "applicationframehost", "wwahost", "explorer", "lockapp", "logonui", "searchhost", "startmenuexperiencehost", "shellexperiencehost",
    "teams", "ms-teams", "zoom", "obs64", "mstsc", "vmconnect", "parsecd", "code", "devenv", "windowsterminal",
];

fn is_game(name: &str) -> bool {
    let n = name.trim().to_lowercase();
    let n = n.strip_suffix(".exe").unwrap_or(&n);
    !n.is_empty() && n != "nexus" && !n.starts_with("nexus-") && n != "msedgewebview2" && !FILMS.contains(&n)
}

#[derive(Clone)]
pub struct Play {
    now: Arc<Mutex<Option<Full>>>,
    /// The window of NEXUS, where there is one of its own.
    window: Arc<AtomicIsize>,
    events: tokio::sync::broadcast::Sender<Value>,
}

pub enum Turn {
    Same,
    Began,
    Over,
}

impl Play {
    pub fn new(events: tokio::sync::broadcast::Sender<Value>) -> Self {
        Self { now: Arc::default(), window: Arc::default(), events }
    }
    fn lock(&self) -> MutexGuard<'_, Option<Full>> {
        self.now.lock().unwrap_or_else(|e| e.into_inner())
    }
    pub fn set_window(&self, window: isize) {
        self.window.store(window, Ordering::Relaxed);
    }
    pub fn window(&self) -> isize {
        self.window.load(Ordering::Relaxed)
    }
    pub fn now(&self) -> Option<Full> {
        self.lock().clone()
    }
    /// The game that is being played.
    pub fn game(&self) -> Option<String> {
        self.lock().as_ref().filter(|f| f.game).map(|f| f.name.clone())
    }
    pub fn covers(&self) -> bool {
        self.lock().as_ref().is_some_and(|f| f.covers)
    }

    /// Every few seconds. `aside`: whether what NEXUS has started steps back.
    pub fn tick(&self, aside: bool) -> Turn {
        let seen = sys::full(self.window.load(Ordering::Relaxed)).map(|(name, covers)| Full { game: is_game(&name), name, covers });
        let was = std::mem::replace(&mut *self.lock(), seen.clone());
        let (before, after) = (was.as_ref().is_some_and(|f| f.game), seen.as_ref().is_some_and(|f| f.game));
        // Also while it goes on: a conversion can begin in the middle of a game.
        if (after && aside) || (before && !after) {
            programs::aside(after);
        }
        if was != seen {
            let _ = self.events.send(json!({ "type": "around", "event": "full", "full": seen }));
        }
        match (before, after) {
            (false, true) => Turn::Began,
            (true, false) => Turn::Over,
            _ => Turn::Same,
        }
    }
}

#[cfg(windows)]
mod sys {
    type Handle = isize;
    #[link(name = "shell32")]
    unsafe extern "system" {
        fn SHQueryUserNotificationState(state: *mut i32) -> i32;
    }
    #[link(name = "user32")]
    unsafe extern "system" {
        fn GetForegroundWindow() -> Handle;
        fn GetWindowThreadProcessId(window: Handle, pid: *mut u32) -> u32;
        fn MonitorFromWindow(window: Handle, flags: u32) -> *mut std::ffi::c_void;
        fn GetMonitorInfoW(monitor: *mut std::ffi::c_void, info: *mut std::ffi::c_void) -> i32;
        fn GetWindowRect(window: Handle, rect: *mut Rect) -> i32;
        fn IsZoomed(window: Handle) -> i32;
    }
    #[repr(C)]
    #[derive(Default, PartialEq)]
    struct Rect(i32, i32, i32, i32);
    #[repr(C)]
    #[derive(Default)]
    struct Screen {
        size: u32,
        all: Rect,
        work: Rect,
        flags: u32,
    }

    /// From edge to edge and not maximised, as a borderless game is; Windows tells it by itself only for the main screen.
    unsafe fn fills(window: Handle) -> bool {
        const NEAREST: u32 = 2;
        let (mut r, mut s) = (Rect::default(), Screen { size: size_of::<Screen>() as u32, ..Default::default() });
        unsafe { IsZoomed(window) == 0 && GetWindowRect(window, &mut r) != 0 && GetMonitorInfoW(MonitorFromWindow(window, NEAREST), std::ptr::from_mut(&mut s).cast()) != 0 && r == s.all }
    }

    /// Who fills the screen, and whether it is the screen of `ours`.
    pub fn full(ours: Handle) -> Option<(String, bool)> {
        const BUSY: i32 = 2;
        const GAME: i32 = 3;
        const NEAREST: u32 = 2;
        unsafe {
            let mut state = 0;
            let front = GetForegroundWindow();
            let told = SHQueryUserNotificationState(&mut state) == 0 && matches!(state, BUSY | GAME);
            if !told && !fills(front) {
                return None;
            }
            let mut pid = 0;
            if front == 0 || front == ours || GetWindowThreadProcessId(front, &mut pid) == 0 || pid == std::process::id() {
                return None;
            }
            let file = crate::programs::file_of(pid)?;
            let name = file.rsplit(['\\', '/']).next()?.to_string();
            let name = name.strip_suffix(".exe").map(str::to_string).unwrap_or(name);
            // The desktop itself fills the screen, too.
            if name.eq_ignore_ascii_case("explorer") {
                return None;
            }
            Some((name, ours != 0 && MonitorFromWindow(front, NEAREST) == MonitorFromWindow(ours, NEAREST)))
        }
    }
}

/// Elsewhere nobody says it. In a test a file does: the name of the program, and "covers" after it.
#[cfg(not(windows))]
mod sys {
    pub fn full(_ours: isize) -> Option<(String, bool)> {
        let file = cfg!(debug_assertions).then(|| std::env::var_os("NEXUS_PLAY_TEST")).flatten()?;
        let said = std::fs::read_to_string(file).ok()?;
        let mut words = said.split_whitespace();
        Some((words.next()?.to_string(), words.next() == Some("covers")))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_film_is_not_a_game() {
        for film in ["chrome.exe", "MsEdge", "vlc.exe", "POWERPNT.EXE", "ApplicationFrameHost", "NEXUS.exe", "nexus-host", "msedgewebview2", ""] {
            assert!(!is_game(film), "{film}");
        }
        for game in ["eldenring.exe", "RocketLeague", "FortniteClient-Win64-Shipping.exe", "javaw", "cs2"] {
            assert!(is_game(game), "{game}");
        }
    }
}
