//! The screens of this computer: how many pictures a second Windows sends to each, and how many it could show at the same size.
//! A fast screen that was left at 60 is the most common reason for a computer that does not feel smooth.

use crate::error::{NexusError, NexusResult};
use serde::Serialize;

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct Screen {
    /// What Windows calls the model, when it knows more than "Generic".
    pub name: Option<String>,
    pub main: bool,
    /// The window of NEXUS is on it.
    pub here: bool,
    pub width: u32,
    pub height: u32,
    pub hz: u32,
    /// The most it can show at this size.
    pub best: u32,
}

/// Empty where the system does not say it.
pub fn all(window: isize) -> Vec<Screen> {
    sys::all(window)
}

/// The most of those modes that have the size of now. A mode without a number ("the default of the hardware") says 0 or 1.
#[cfg_attr(not(windows), allow(dead_code))]
fn best(now: (u32, u32, u32), modes: impl Iterator<Item = (u32, u32, u32)>) -> u32 {
    modes.filter(|m| (m.0, m.1) == (now.0, now.1) && m.2 > 1).map(|m| m.2).chain([now.2]).max().unwrap_or(now.2)
}

/// The pages of the settings of Windows that NEXUS sends somebody to. Nothing else can be opened this way.
pub fn open_page(page: &str) -> NexusResult<()> {
    let uri = match page {
        "screen" => "ms-settings:display-advanced",
        "graphics" => "ms-settings:display-advancedgraphics",
        "sleep" => "ms-settings:powersleep",
        "notifications" => "ms-settings:notifications",
        _ => return Err(NexusError::Validation("NEXUS does not open this page.".into())),
    };
    if !cfg!(windows) {
        return Err(NexusError::Validation("This is a page of Windows.".into()));
    }
    crate::std_cmd_no_window("explorer.exe").arg(uri).spawn().map(|_| ()).map_err(|e| NexusError::Internal(format!("Windows did not open its settings ({e}).")))
}

#[cfg(windows)]
mod sys {
    use super::{Screen, best};
    use std::ffi::c_void;

    #[repr(C)]
    struct Device {
        size: u32,
        name: [u16; 32],
        text: [u16; 128],
        flags: u32,
        id: [u16; 128],
        key: [u16; 128],
    }
    /// DEVMODEW: only three numbers of it are read, at their places.
    #[repr(C, align(4))]
    struct Mode([u8; 220]);
    impl Mode {
        fn new() -> Self {
            let mut m = Self([0; 220]);
            m.0[68..70].copy_from_slice(&220u16.to_le_bytes());
            m
        }
        fn read(&self) -> (u32, u32, u32) {
            let at = |i: usize| u32::from_le_bytes(self.0[i..i + 4].try_into().expect("four bytes"));
            (at(172), at(176), at(184))
        }
    }
    #[repr(C)]
    struct Info {
        size: u32,
        rects: [i32; 8],
        flags: u32,
        name: [u16; 32],
    }
    #[link(name = "user32")]
    unsafe extern "system" {
        fn EnumDisplayDevicesW(device: *const u16, n: u32, into: *mut Device, flags: u32) -> i32;
        fn EnumDisplaySettingsW(device: *const u16, n: u32, into: *mut Mode) -> i32;
        fn MonitorFromWindow(window: isize, flags: u32) -> *mut c_void;
        fn GetMonitorInfoW(monitor: *mut c_void, into: *mut c_void) -> i32;
    }
    fn text(units: &[u16]) -> String {
        String::from_utf16_lossy(&units[..units.iter().position(|u| *u == 0).unwrap_or(units.len())]).trim().to_string()
    }
    fn device(of: Option<&[u16; 32]>, n: u32) -> Option<Device> {
        let mut d: Device = unsafe { std::mem::zeroed() };
        d.size = size_of::<Device>() as u32;
        (unsafe { EnumDisplayDevicesW(of.map_or(std::ptr::null(), |o| o.as_ptr()), n, &mut d, 0) } != 0).then_some(d)
    }

    pub fn all(window: isize) -> Vec<Screen> {
        const ON: u32 = 1;
        const MAIN: u32 = 4;
        const NOW: u32 = u32::MAX;
        let here = (window != 0).then(|| unsafe {
            let mut i: Info = std::mem::zeroed();
            i.size = size_of::<Info>() as u32;
            (GetMonitorInfoW(MonitorFromWindow(window, 2), std::ptr::from_mut(&mut i).cast()) != 0).then(|| text(&i.name))
        }).flatten();
        (0..32)
            .map_while(|n| device(None, n))
            .filter(|d| d.flags & ON != 0)
            .filter_map(|d| {
                let mode = |n: u32| {
                    let mut m = Mode::new();
                    (unsafe { EnumDisplaySettingsW(d.name.as_ptr(), n, &mut m) } != 0).then(|| m.read())
                };
                let now = mode(NOW)?;
                let model = device(Some(&d.name), 0).map(|m| text(&m.text)).filter(|t| !t.is_empty() && !t.to_lowercase().starts_with("generic"));
                Some(Screen { name: model, main: d.flags & MAIN != 0, here: here.as_deref() == Some(text(&d.name).as_str()), width: now.0, height: now.1, hz: now.2, best: best(now, (0..4096).map_while(mode)) })
            })
            .collect()
    }
}

#[cfg(not(windows))]
mod sys {
    pub fn all(_window: isize) -> Vec<super::Screen> {
        vec![]
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_best_at_this_size_only() {
        let modes = [(1920, 1080, 60), (1920, 1080, 165), (2560, 1440, 200), (1920, 1080, 1), (1920, 1080, 0)];
        assert_eq!(best((1920, 1080, 60), modes.into_iter()), 165);
        assert_eq!(best((3840, 2160, 59), modes.into_iter()), 59, "a size nobody lists");
        assert!(open_page("ms-settings:about").is_err() && open_page("../calc.exe").is_err());
    }

    #[cfg(windows)]
    #[test]
    fn windows_tells_its_screens() {
        // A computer without a screen (the ones of GitHub) can say that there is none, or a made-up one.
        for s in all(0) {
            println!("{s:?}");
            assert!(s.width >= 320 && s.height >= 200 && s.width < 20_000 && s.hz < 1000 && s.best >= s.hz, "{s:?}");
        }
    }
}
