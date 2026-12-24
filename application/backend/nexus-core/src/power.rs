//! The computer while NEXUS works. It does not fall asleep in the middle of something, and when everything is finished it can
//! go to sleep or be switched off.
//!
//! Switching off happens only when somebody asked for it this time (it is never remembered for tomorrow), a minute after the
//! end, in which anyone can say no, and never under the hands of who is using the computer: as long as the mouse or the
//! keyboard is touched the minute does not begin. Programs with something not saved can stop it: nothing is forced.

use crate::error::{NexusError, NexusResult};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

/// Between two files of a list nothing runs for a moment: that is not the end.
const SETTLED: Duration = Duration::from_secs(6);
/// From the end of the work to the switch.
const WARNING: Duration = Duration::from_secs(60);
/// Who has not touched the computer for this long is not in front of it.
const AWAY: Duration = Duration::from_secs(45);
/// Asked for this soon after the last thing, that was the one meant: nothing else is waited for.
const LATELY: Duration = Duration::from_secs(60);

#[derive(Clone, Copy, PartialEq, Eq, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Then {
    #[default]
    Nothing,
    Sleep,
    Hibernate,
    Off,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, Default, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Phase {
    /// Nobody asked for anything.
    #[default]
    Idle,
    /// Something still runs, or nothing has begun yet.
    Working,
    /// Everything is finished, and somebody is using the computer.
    Held,
    /// The minute is running.
    Soon,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Say {
    Nothing,
    Changed,
    Now(Then),
}

/// What decides, without a clock of its own: it is told the time.
#[derive(Default, Debug)]
struct Watch {
    then: Then,
    phase: Phase,
    worked: bool,
    quiet: Option<Instant>,
    until: Option<Instant>,
    /// When something was last at work, also when nobody had asked yet.
    last: Option<Instant>,
}

impl Watch {
    /// Chosen in the very second in which the last download ended, it used to wait all night for another one.
    fn ask(&mut self, then: Then, now: Instant) {
        let worked = self.last.is_some_and(|l| now.duration_since(l) < LATELY);
        *self = Self { then, phase: if then == Then::Nothing { Phase::Idle } else { Phase::Working }, worked, last: self.last, ..Self::default() };
    }

    /// `touched`: how long ago somebody last used the computer, where the system tells.
    fn step(&mut self, now: Instant, busy: bool, touched: Option<Duration>, warning: Duration) -> Say {
        if busy {
            self.last = Some(now);
        }
        if self.then == Then::Nothing {
            return Say::Nothing;
        }
        let was = self.phase;
        if busy {
            self.worked = true;
            self.quiet = None;
            self.until = None;
            self.phase = Phase::Working;
        } else if self.worked && now.duration_since(*self.quiet.get_or_insert(now)) >= SETTLED.min(warning) {
            let here = touched.is_some_and(|t| t < if self.phase == Phase::Soon { Duration::from_secs(3) } else { AWAY.min(warning) });
            if here {
                self.phase = Phase::Held;
                self.until = None;
            } else {
                let until = *self.until.get_or_insert(now + warning);
                self.phase = Phase::Soon;
                if now >= until {
                    let then = self.then;
                    *self = Self::default();
                    return Say::Now(then);
                }
            }
        }
        if self.phase == was { Say::Nothing } else { Say::Changed }
    }
}

#[derive(Clone)]
pub struct Power {
    inner: Arc<Mutex<Watch>>,
    events: tokio::sync::broadcast::Sender<Value>,
}

/// In a test the computer stays on: what would have happened is written into a file.
fn rehearsal() -> Option<String> {
    cfg!(debug_assertions).then(|| std::env::var("NEXUS_POWER_TEST").ok()).flatten().filter(|p| !p.is_empty())
}
fn warning() -> Duration {
    let short = rehearsal().and_then(|_| std::env::var("NEXUS_POWER_WAIT").ok()).and_then(|s| s.parse().ok());
    short.map_or(WARNING, Duration::from_secs)
}

impl Power {
    pub fn new(events: tokio::sync::broadcast::Sender<Value>) -> Self {
        Self { inner: Arc::default(), events }
    }
    fn watch(&self) -> MutexGuard<'_, Watch> {
        self.inner.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn state(&self) -> Value {
        let w = self.watch();
        json!({
            "then": w.then,
            "phase": w.phase,
            // Milliseconds left: the page has a clock of its own, and the two are not the same.
            "left": w.until.map(|u| u.saturating_duration_since(Instant::now()).as_millis() as u64),
            "span": warning().as_millis() as u64,
        })
    }

    /// Something worth a line in the answer to "what is going on": nothing when nobody asked.
    pub fn note(&self) -> Option<Value> {
        // In two steps: `state` takes the lock again.
        self.is_asked().then(|| self.state())
    }
    pub fn is_asked(&self) -> bool {
        self.watch().then != Then::Nothing
    }

    pub fn after(&self, then: Then) -> NexusResult<Value> {
        if then != Then::Nothing && !can().contains(&then) {
            return Err(NexusError::Validation(match then {
                Then::Hibernate => "Hibernation is switched off in this Windows. Sleep and Turn off work.",
                Then::Sleep => "This computer has no sleep. Turn off works.",
                _ => "NEXUS cannot do this on this computer.",
            }.into()));
        }
        self.watch().ask(then, Instant::now());
        Ok(self.told())
    }

    /// At once, without waiting for the minute.
    pub fn now(&self) -> NexusResult<Value> {
        let then = self.watch().then;
        if then == Then::Nothing {
            return Err(NexusError::Validation("Nothing was asked for.".into()));
        }
        // As after the minute: what worked before is over with it.
        *self.watch() = Watch::default();
        carry_out(then)?;
        Ok(self.told())
    }

    fn told(&self) -> Value {
        let said = self.state();
        let _ = self.events.send(json!({ "type": "around", "event": "power", "power": said }));
        said
    }

    /// Once a second. `busy`: something of NEXUS is not finished yet. The error is the one of the system.
    pub fn tick(&self, busy: bool) -> NexusResult<()> {
        let said = self.watch().step(Instant::now(), busy, untouched_for(), warning());
        match said {
            Say::Nothing => Ok(()),
            Say::Changed => {
                self.told();
                Ok(())
            }
            Say::Now(then) => {
                self.told();
                carry_out(then)
            }
        }
    }
}

fn carry_out(then: Then) -> NexusResult<()> {
    if let Some(file) = rehearsal() {
        return Ok(std::fs::write(file, serde_json::to_string(&then)?.trim_matches('"'))?);
    }
    system::carry_out(then).map_err(NexusError::Internal)
}

/// What this computer can do at the end.
pub fn can() -> Vec<Then> {
    if rehearsal().is_some() {
        return vec![Then::Sleep, Then::Hibernate, Then::Off];
    }
    system::can()
}

/// How long nobody has touched the mouse or the keyboard, where the system tells.
pub fn untouched_for() -> Option<Duration> {
    if rehearsal().is_some() {
        // A file beside the other one says it in seconds.
        return std::env::var("NEXUS_POWER_TOUCH").ok().and_then(|p| std::fs::read_to_string(p).ok()).and_then(|s| s.trim().parse().ok()).map(Duration::from_secs_f64);
    }
    system::untouched_for()
}

/// Called again and again while something works: the computer does not fall asleep meanwhile. The screen may go dark.
pub fn stay_awake(on: bool) {
    if !cfg!(test) {
        system::stay_awake(on);
    }
}

#[cfg(windows)]
mod system {
    use super::Then;
    use std::ffi::c_void;
    use std::time::Duration;

    #[repr(C)]
    struct LastInput {
        size: u32,
        at: u32,
    }
    #[repr(C)]
    struct Privileges {
        count: u32,
        luid: [u32; 2],
        attributes: u32,
    }
    #[link(name = "user32")]
    unsafe extern "system" {
        fn GetLastInputInfo(info: *mut LastInput) -> i32;
        fn GetDesktopWindow() -> *mut c_void;
        fn DefWindowProcW(window: *mut c_void, message: u32, w: usize, l: isize) -> isize;
    }
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetTickCount() -> u32;
        fn SetThreadExecutionState(flags: u32) -> u32;
        fn GetCurrentProcess() -> isize;
        fn CloseHandle(handle: isize) -> i32;
    }
    #[link(name = "advapi32")]
    unsafe extern "system" {
        fn OpenProcessToken(process: isize, access: u32, token: *mut isize) -> i32;
        fn LookupPrivilegeValueW(system: *const u16, name: *const u16, luid: *mut [u32; 2]) -> i32;
        fn AdjustTokenPrivileges(token: isize, disable_all: i32, new: *const Privileges, len: u32, old: *mut Privileges, needed: *mut u32) -> i32;
    }
    #[link(name = "powrprof")]
    unsafe extern "system" {
        fn GetPwrCapabilities(into: *mut u8) -> u8;
        fn SetSuspendState(hibernate: u8, force: u8, no_wake: u8) -> u8;
    }

    /// SYSTEM_POWER_CAPABILITIES, by place: S1 S2 S3 S4 at 3 to 6, the file for hibernation at 8, "always on" at 20.
    fn abilities() -> [u8; 128] {
        let mut a = [0u8; 128];
        unsafe { GetPwrCapabilities(a.as_mut_ptr()) };
        a
    }
    /// Sleep as on a phone: such a computer has no other, and goes there when its screen is switched off.
    fn like_a_phone(a: &[u8; 128]) -> bool {
        a[20] != 0 && a[3..6].iter().all(|s| *s == 0)
    }

    pub fn can() -> Vec<Then> {
        let a = abilities();
        let mut all = Vec::new();
        if a[3..6].iter().any(|s| *s != 0) || a[20] != 0 {
            all.push(Then::Sleep);
        }
        if a[6] != 0 && a[8] != 0 {
            all.push(Then::Hibernate);
        }
        all.push(Then::Off);
        all
    }

    pub fn untouched_for() -> Option<Duration> {
        let mut info = LastInput { size: 8, at: 0 };
        unsafe { (GetLastInputInfo(&mut info) != 0).then(|| Duration::from_millis(u64::from(GetTickCount().wrapping_sub(info.at)))) }
    }

    pub fn stay_awake(on: bool) {
        const SYSTEM: u32 = 1;
        if on {
            // Without "continuous" it only starts the clock of Windows again: nothing is left behind when NEXUS ends.
            unsafe { SetThreadExecutionState(SYSTEM) };
        }
    }

    fn allowed_to() -> bool {
        const ADJUST_AND_QUERY: u32 = 0x20 | 0x8;
        const ENABLED: u32 = 2;
        let name: Vec<u16> = "SeShutdownPrivilege".encode_utf16().chain([0]).collect();
        unsafe {
            let mut token = 0isize;
            if OpenProcessToken(GetCurrentProcess(), ADJUST_AND_QUERY, &mut token) == 0 {
                return false;
            }
            let mut p = Privileges { count: 1, luid: [0; 2], attributes: ENABLED };
            let ok = LookupPrivilegeValueW(std::ptr::null(), name.as_ptr(), &mut p.luid) != 0
                && AdjustTokenPrivileges(token, 0, &p, 0, std::ptr::null_mut(), std::ptr::null_mut()) != 0;
            CloseHandle(token);
            ok
        }
    }

    pub fn carry_out(then: Then) -> Result<(), String> {
        let failed = |what: &str| Err(format!("Windows did not {what} ({}).", std::io::Error::last_os_error()));
        match then {
            Then::Nothing => Ok(()),
            Then::Sleep if like_a_phone(&abilities()) => {
                const SYSCOMMAND: u32 = 0x0112;
                const MONITOR_POWER: usize = 0xF170;
                const OFF: isize = 2;
                // The window of the desktop answers for all the screens, without asking every program.
                unsafe { DefWindowProcW(GetDesktopWindow(), SYSCOMMAND, MONITOR_POWER, OFF) };
                Ok(())
            }
            Then::Sleep | Then::Hibernate => {
                allowed_to();
                match unsafe { SetSuspendState(u8::from(then == Then::Hibernate), 0, 0) } {
                    0 => failed("go to sleep"),
                    _ => Ok(()),
                }
            }
            // Without /f, and with no time of its own, which would force: a program with something not saved can say so.
            Then::Off => match crate::std_cmd_no_window("shutdown.exe").args(["/s", "/t", "0"]).output() {
                Ok(o) if o.status.success() => Ok(()),
                Ok(o) => Err(format!("Windows did not turn off: {}", String::from_utf8_lossy(&o.stderr).trim())),
                Err(e) => Err(format!("Windows did not turn off ({e}).")),
            },
        }
    }
}

#[cfg(not(windows))]
mod system {
    use super::Then;
    use std::process::{Child, Stdio};
    use std::sync::Mutex;
    use std::time::Duration;

    fn has_systemd() -> bool {
        cfg!(target_os = "linux") && std::path::Path::new("/run/systemd/system").exists()
    }
    pub fn can() -> Vec<Then> {
        let yes = |what: &str| crate::std_cmd_no_window("systemctl").arg(what).stdout(Stdio::null()).stderr(Stdio::null()).status().is_ok_and(|s| s.success());
        if !has_systemd() {
            return vec![];
        }
        let mut all = Vec::new();
        for (then, ask) in [(Then::Sleep, "can-suspend"), (Then::Hibernate, "can-hibernate")] {
            if yes(ask) {
                all.push(then);
            }
        }
        all.push(Then::Off);
        all
    }
    pub fn untouched_for() -> Option<Duration> {
        None
    }

    /// A program of the system holds the sleep back for as long as it runs.
    static HOLDS: Mutex<Option<Child>> = Mutex::new(None);
    pub fn stay_awake(on: bool) {
        let mut held = HOLDS.lock().unwrap_or_else(|e| e.into_inner());
        match (&mut *held, on) {
            (None, true) if has_systemd() => {
                *held = crate::std_cmd_no_window("systemd-inhibit")
                    .args(["--what=idle:sleep", "--who=NEXUS", "--why=Something is not finished yet", "--mode=block", "sleep", "infinity"])
                    .stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().ok();
            }
            (Some(child), false) => {
                let _ = child.kill();
                let _ = child.wait();
                *held = None;
            }
            _ => {}
        }
    }

    pub fn carry_out(then: Then) -> Result<(), String> {
        let what = match then {
            Then::Nothing => return Ok(()),
            Then::Sleep => "suspend",
            Then::Hibernate => "hibernate",
            Then::Off => "poweroff",
        };
        match crate::std_cmd_no_window("systemctl").arg(what).output() {
            Ok(o) if o.status.success() => Ok(()),
            Ok(o) => Err(format!("The system answered: {}", String::from_utf8_lossy(&o.stderr).trim())),
            Err(e) => Err(e.to_string()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const S: Duration = Duration::from_secs(1);

    /// Runs the watch second by second; `busy` and `touched` are asked for every second.
    fn run(w: &mut Watch, from: Instant, secs: u32, busy: impl Fn(u32) -> bool, touched: impl Fn(u32) -> Option<Duration>) -> Vec<(u32, Say, Phase)> {
        (0..secs)
            .filter_map(|s| {
                let said = w.step(from + S * s, busy(s), touched(s), WARNING);
                (said != Say::Nothing).then_some((s, said, w.phase))
            })
            .collect()
    }

    #[test]
    fn a_minute_after_the_last_thing_and_once() {
        let mut w = Watch::default();
        let t = Instant::now();
        assert!(run(&mut w, t, 200, |_| false, |_| None).is_empty(), "nobody asked");
        w.ask(Then::Sleep, Instant::now());
        // Two files, with a moment of nothing between them.
        let said = run(&mut w, t, 300, |s| s < 20 || (24..40).contains(&s), |_| None);
        assert_eq!(said, [(46, Say::Changed, Phase::Soon), (106, Say::Now(Then::Sleep), Phase::Idle)]);
        assert_eq!(w.then, Then::Nothing, "asked for once, done once");
    }

    #[test]
    fn it_waits_for_the_first_thing() {
        let mut w = Watch::default();
        w.ask(Then::Off, Instant::now());
        let t = Instant::now();
        assert!(run(&mut w, t, 3600, |_| false, |_| None).is_empty(), "nothing has begun: nothing can be finished");
        assert_eq!(w.phase, Phase::Working);
    }

    #[test]
    fn chosen_while_the_last_thing_was_ending() {
        let (mut w, t) = (Watch::default(), Instant::now());
        // Nobody had asked yet, and the last second at work was the tenth.
        assert!(run(&mut w, t, 13, |s| s < 10, |_| None).is_empty());
        w.ask(Then::Off, t + S * 13);
        assert_eq!(run(&mut w, t + S * 13, 100, |_| false, |_| None), [(6, Say::Changed, Phase::Soon), (66, Say::Now(Then::Off), Phase::Idle)]);
        // What ended long ago is not what was meant, and after it was carried out nothing is remembered.
        w.ask(Then::Sleep, t + S * 114);
        assert!(run(&mut w, t + S * 114, 600, |_| false, |_| None).is_empty());
        w.ask(Then::Nothing, t + S * 714);
        run(&mut w, t + S * 714, 5, |_| true, |_| None);
        w.ask(Then::Sleep, t + S * 900);
        assert!(run(&mut w, t + S * 900, 600, |_| false, |_| None).is_empty());
    }

    #[test]
    fn new_work_calls_it_off_and_the_end_begins_again() {
        let mut w = Watch::default();
        w.ask(Then::Off, Instant::now());
        let said = run(&mut w, Instant::now(), 300, |s| s < 5 || (50..60).contains(&s), |_| None);
        assert_eq!(said, [(11, Say::Changed, Phase::Soon), (50, Say::Changed, Phase::Working), (66, Say::Changed, Phase::Soon), (126, Say::Now(Then::Off), Phase::Idle)]);
    }

    #[test]
    fn never_under_the_hands_of_who_uses_it() {
        let mut w = Watch::default();
        w.ask(Then::Off, Instant::now());
        // Somebody types until second 400, then leaves; at 470 the mouse is moved once.
        let touched = |s: u32| Some(if s < 400 { Duration::ZERO } else if s < 470 { S * (s - 400) } else { S * (s - 470) });
        let said = run(&mut w, Instant::now(), 700, |s| s < 5, touched);
        assert_eq!(said, [
            (11, Say::Changed, Phase::Held),
            (445, Say::Changed, Phase::Soon),
            (470, Say::Changed, Phase::Held),
            (515, Say::Changed, Phase::Soon),
            (575, Say::Now(Then::Off), Phase::Idle),
        ]);
    }

    #[test]
    fn everybody_can_ask_at_the_same_time() {
        let (tx, mut rx) = tokio::sync::broadcast::channel(8);
        let p = Power::new(tx);
        assert_eq!(p.note(), None);
        p.watch().ask(Then::Off, Instant::now());
        assert_eq!(p.note().unwrap()["then"], "off");
        assert!(p.is_asked());
        p.after(Then::Nothing).unwrap();
        assert_eq!(rx.try_recv().unwrap()["power"]["then"], "nothing");
        assert!(p.now().is_err() && p.tick(true).is_ok());
    }

    #[test]
    fn no_is_no() {
        let mut w = Watch::default();
        w.ask(Then::Off, Instant::now());
        let t = Instant::now();
        run(&mut w, t, 30, |s| s < 5, |_| None);
        assert_eq!(w.phase, Phase::Soon);
        w.ask(Then::Nothing, Instant::now());
        assert!(run(&mut w, t + S * 30, 300, |_| false, |_| None).is_empty());
    }
}
