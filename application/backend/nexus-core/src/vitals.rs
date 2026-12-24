//! PC Analyzer › Health: how worn the drives and the battery are. The drives and the battery write this down themselves; NEXUS only reads it, without
//! rights of an administrator. What a drive does not tell is left out, never guessed.
use serde::Serialize;

#[derive(Debug, Clone, Default, Serialize, PartialEq)]
pub struct Drive {
    pub model: String,
    /// NVMe, SATA, USB…, as Windows calls the way it is connected.
    pub bus: String,
    pub letters: Vec<String>,
    pub size_bytes: u64,
    /// `good`, `watch`, `bad`, or `unknown` when it does not tell.
    pub verdict: &'static str,
    /// Why it needs a look, one sentence each.
    pub why: Vec<String>,
    /// Share of the life the maker promises that is still left.
    pub left_pct: Option<u8>,
    pub celsius: Option<i32>,
    pub written_bytes: Option<u64>,
    pub hours: Option<u64>,
    pub errors: Option<u64>,
}
#[derive(Debug, Clone, Default, Serialize, PartialEq)]
pub struct Battery {
    /// What it held when it was new and what it holds now, in thousandths of a watt hour. Left out when it only knows shares.
    pub new_mwh: Option<u32>,
    pub now_mwh: Option<u32>,
    pub health_pct: Option<f32>,
    pub cycles: Option<u32>,
    /// What goes in (more than 0) or out (less) at this moment, in thousandths of a watt.
    pub flow_mw: Option<i32>,
    /// Until it is empty, as the system reckons.
    pub seconds_left: Option<u32>,
}
#[derive(Debug, Clone, Default, Serialize, PartialEq)]
pub struct Vitals {
    pub drives: Vec<Drive>,
    pub battery: Option<Battery>,
}

/// The health page of an NVMe drive, as the NVMe standard lays it out (log page 02h).
#[cfg_attr(not(windows), allow(dead_code))]
fn nvme(log: &[u8], d: &mut Drive) {
    if log.len() < 176 || log.iter().all(|b| *b == 0) {
        return;
    }
    let number = |at: usize| u128::from_le_bytes(log[at..at + 16].try_into().unwrap()).min(u128::from(u64::MAX)) as u64;
    let (flags, used, kelvin) = (log[0], log[5], i32::from(u16::from_le_bytes([log[1], log[2]])));
    d.left_pct = Some(100u8.saturating_sub(used));
    d.celsius = (kelvin > 200 && kelvin < 420).then_some(kelvin - 273);
    // The standard counts in thousands of 512 bytes.
    d.written_bytes = Some(number(48).saturating_mul(512_000));
    d.hours = Some(number(128));
    d.errors = Some(number(160));
    let mut why = vec![];
    if flags & 0b0100 != 0 { why.push("The drive says that it is no longer reliable.".to_string()); }
    if flags & 0b1000 != 0 { why.push("It only lets itself be read any more: nothing new can be saved on it.".into()); }
    if flags & 0b0001 != 0 { why.push(format!("Its reserve for worn places is nearly used up ({}% left).", log[3])); }
    let bad = !why.is_empty();
    if used >= 100 { why.push("It has written more than its maker promises.".into()); } else if used >= 90 { why.push(format!("{used}% of the life its maker promises is used.")); }
    if d.errors > Some(0) { why.push(match d.errors { Some(1) => "One place on it could not be read.".into(), n => format!("{} places on it could not be read.", n.unwrap_or(0)) }); }
    if flags & 0b0010 != 0 { why.push("It is hotter or colder than it should be right now.".into()); }
    d.verdict = if bad { "bad" } else if why.is_empty() { "good" } else { "watch" };
    d.why = why;
}
/// What the drive says of itself: maker and model, in words. Its serial number is not read.
#[cfg_attr(not(windows), allow(dead_code))]
fn named(answer: &[u8]) -> (String, u32) {
    let number = |at: usize| answer.get(at..at + 4).map_or(0, |b| u32::from_le_bytes(b.try_into().unwrap()));
    let text = |at: u32| -> String { if at == 0 { return String::new(); } answer.get(at as usize..).unwrap_or(&[]).iter().take_while(|b| **b != 0).map(|b| *b as char).collect::<String>().trim().to_string() };
    let (maker, model) = (text(number(12)), text(number(16)));
    // Many name themselves "NVMe" as the maker, and the maker again in the model.
    let plain = ["nvme", "ata", "generic", "usb", ""].contains(&maker.to_lowercase().as_str()) || model.to_lowercase().starts_with(&maker.to_lowercase());
    (if plain { model } else { format!("{maker} {model}").trim().to_string() }, number(28))
}
#[cfg_attr(not(windows), allow(dead_code))]
fn bus(kind: u32) -> &'static str {
    match kind { 1 | 10 => "SAS", 3 => "ATA", 7 => "USB", 8 => "RAID", 11 => "SATA", 12 | 13 => "Card", 14 | 15 => "Virtual", 16 => "Storage Space", 17 => "NVMe", 19 => "UFS", _ => "" }
}
/// The page a battery keeps about itself (BATTERY_INFORMATION).
#[cfg_attr(not(windows), allow(dead_code))]
fn battery(info: &[u8]) -> Option<Battery> {
    let number = |at: usize| info.get(at..at + 4).map(|b| u32::from_le_bytes(b.try_into().unwrap()));
    let (can, new, now, cycles) = (number(0)?, number(12)?, number(16)?, number(32)?);
    // One for short breaks (a UPS) is not the battery of a laptop.
    if can & 0x2000_0000 != 0 || can & 0x8000_0000 == 0 { return None; }
    let known = |v: u32| v > 0 && v != u32::MAX;
    let shares = can & 0x4000_0000 != 0;
    Some(Battery {
        new_mwh: (!shares && known(new)).then_some(new),
        now_mwh: (!shares && known(now)).then_some(now),
        health_pct: (known(new) && known(now)).then(|| ((f64::from(now) / f64::from(new) * 1000.0).round() / 10.0).min(100.0) as f32),
        cycles: known(cycles).then_some(cycles),
        ..Battery::default()
    })
}

#[cfg(windows)]
pub fn read() -> Vitals {
    win::read()
}
#[cfg(not(windows))]
pub fn read() -> Vitals {
    let text = |p: std::path::PathBuf| std::fs::read_to_string(p).ok().map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
    let mut v = Vitals::default();
    for e in std::fs::read_dir("/sys/block").into_iter().flatten().flatten() {
        let (p, n) = (e.path(), e.file_name().to_string_lossy().into_owned());
        // Loops, memory and drives of a virtual machine wear out nothing.
        let Some(model) = text(p.join("device/model")).filter(|_| !n.starts_with("loop") && !n.starts_with("ram") && !n.starts_with("sr")) else { continue };
        let warm = std::fs::read_dir(p.join("device")).into_iter().flatten().flatten().filter(|h| h.file_name().to_string_lossy().starts_with("hwmon")).find_map(|h| text(h.path().join("temp1_input"))?.parse::<i32>().ok());
        v.drives.push(Drive { model, bus: if n.starts_with("nvme") { "NVMe".into() } else { String::new() }, letters: vec![n], size_bytes: text(p.join("size")).and_then(|s| s.parse::<u64>().ok()).unwrap_or(0) * 512, verdict: "unknown", celsius: warm.map(|t| t / 1000), ..Drive::default() });
    }
    v.drives.sort_by(|a, b| a.letters.cmp(&b.letters));
    for e in std::fs::read_dir("/sys/class/power_supply").into_iter().flatten().flatten().filter(|e| e.file_name().to_string_lossy().starts_with("BAT")) {
        let number = |n: &str| text(e.path().join(n)).and_then(|s| s.parse::<f64>().ok());
        let (new, now) = (number("energy_full_design"), number("energy_full"));
        let share = new.zip(now).or_else(|| number("charge_full_design").zip(number("charge_full"))).filter(|(n, _)| *n > 0.0).map(|(n, h)| ((h / n * 1000.0).round() / 10.0).min(100.0) as f32);
        v.battery = Some(Battery { new_mwh: new.map(|n| (n / 1000.0) as u32), now_mwh: now.map(|n| (n / 1000.0) as u32), health_pct: share, cycles: number("cycle_count").map(|n| n as u32).filter(|n| *n > 0), flow_mw: number("power_now").map(|n| (n / 1000.0) as i32 * if text(e.path().join("status")).as_deref() == Some("Discharging") { -1 } else { 1 }), seconds_left: None });
        break;
    }
    v
}

#[cfg(windows)]
mod win {
    use super::*;
    use std::ffi::c_void;
    use std::ptr::{null, null_mut};

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn CreateFileW(name: *const u16, access: u32, share: u32, security: *const c_void, how: u32, flags: u32, template: isize) -> isize;
        fn DeviceIoControl(device: isize, code: u32, input: *const c_void, input_len: u32, output: *mut c_void, output_len: u32, returned: *mut u32, overlapped: *mut c_void) -> i32;
        fn CloseHandle(h: isize) -> i32;
        fn GetLogicalDrives() -> u32;
        fn GetSystemPowerStatus(status: *mut Power) -> i32;
    }
    #[link(name = "setupapi")]
    unsafe extern "system" {
        fn SetupDiGetClassDevsW(class: *const [u8; 16], enumerator: *const u16, parent: isize, flags: u32) -> isize;
        fn SetupDiEnumDeviceInterfaces(list: isize, device: *const c_void, class: *const [u8; 16], index: u32, found: *mut Interface) -> i32;
        fn SetupDiGetDeviceInterfaceDetailW(list: isize, which: *const Interface, detail: *mut u8, size: u32, needed: *mut u32, device: *mut c_void) -> i32;
        fn SetupDiDestroyDeviceInfoList(list: isize) -> i32;
    }
    #[repr(C)]
    struct Interface {
        size: u32,
        class: [u8; 16],
        flags: u32,
        reserved: usize,
    }

    #[repr(C)]
    #[derive(Default)]
    struct Power {
        line: u8,
        flag: u8,
        share: u8,
        system: u8,
        left: u32,
        full: u32,
    }

    /// A thing one can ask questions, closed again at the end.
    struct Device(isize);
    impl Device {
        /// Without the right to read or write: these questions need none.
        fn open(path: &str, access: u32) -> Option<Self> {
            let name: Vec<u16> = path.encode_utf16().chain([0]).collect();
            let h = unsafe { CreateFileW(name.as_ptr(), access, 0x3, null(), 3, 0, 0) };
            (h != -1 && h != 0).then_some(Self(h))
        }
        fn ask(&self, code: u32, question: &[u8], room: usize) -> Option<Vec<u8>> {
            let mut answer = vec![0u8; room];
            answer[..question.len().min(room)].copy_from_slice(&question[..question.len().min(room)]);
            let (mut got, input) = (0u32, question.to_vec());
            let ok = unsafe { DeviceIoControl(self.0, code, if input.is_empty() { null() } else { input.as_ptr().cast() }, input.len() as u32, answer.as_mut_ptr().cast(), room as u32, &mut got, null_mut()) };
            (ok != 0).then(|| { answer.truncate((got as usize).min(room)); answer })
        }
    }
    impl Drop for Device {
        fn drop(&mut self) {
            unsafe { CloseHandle(self.0) };
        }
    }
    fn words(l: &[u32]) -> Vec<u8> {
        l.iter().flat_map(|n| n.to_le_bytes()).collect()
    }
    fn number(b: &[u8], at: usize) -> u32 {
        b.get(at..at + 4).map_or(0, |b| u32::from_le_bytes(b.try_into().unwrap()))
    }

    const QUERY_PROPERTY: u32 = 0x002D_1400;
    const PREDICT_FAILURE: u32 = 0x002D_1100;
    const DEVICE_NUMBER: u32 = 0x002D_1080;
    const GEOMETRY: u32 = 0x0007_00A0;

    pub fn read() -> Vitals {
        // Which letters lie on which drive.
        let mask = unsafe { GetLogicalDrives() };
        let letters: Vec<(u32, String)> = (0..26u8).filter(|b| mask & (1 << b) != 0).filter_map(|b| {
            let l = (b'A' + b) as char;
            let n = Device::open(&format!(r"\\.\{l}:"), 0)?.ask(DEVICE_NUMBER, &[], 12)?;
            // 7 is a disk; a CD has the same numbers over again.
            (n.len() >= 8 && number(&n, 0) == 7).then(|| (number(&n, 4), format!("{l}:")))
        }).collect();
        let mut v = Vitals { battery: battery_now(), ..Vitals::default() };
        for i in 0..24u32 {
            let Some(h) = Device::open(&format!(r"\\.\PhysicalDrive{i}"), 0) else { continue };
            let Some(about) = h.ask(QUERY_PROPERTY, &words(&[0, 0, 0]), 1024) else { continue };
            let (model, kind) = named(&about);
            let mut d = Drive { model, bus: bus(kind).into(), letters: letters.iter().filter(|(n, _)| *n == i).map(|(_, l)| l.clone()).collect(), verdict: "unknown", ..Drive::default() };
            if let Some(g) = h.ask(GEOMETRY, &[], 256).filter(|g| g.len() >= 32) { d.size_bytes = u64::from_le_bytes(g[24..32].try_into().unwrap()); }
            // The health page: asked of the drive itself, then of what it hangs on. 3 is NVMe, 2 a page of the log, page 2 its health.
            for property in [50u32, 49] {
                let mut q = words(&[property, 0, 3, 2, 2, 0, 40, 512, 0, 0, 0, 0]);
                q.resize(48 + 512, 0); // some drivers want the room for the answer in the question, too
                if let Some(a) = h.ask(QUERY_PROPERTY, &q, 48 + 512).filter(|a| a.len() >= 48 + 176) { nvme(&a[48..], &mut d); }
                if d.left_pct.is_some() { break; }
            }
            if d.celsius.is_none() {
                d.celsius = h.ask(QUERY_PROPERTY, &words(&[52, 0, 0]), 256).filter(|a| a.len() >= 28 && a[12] > 0).map(|a| i32::from(i16::from_le_bytes([a[26], a[27]]))).filter(|t| (1..120).contains(t));
            }
            // An older drive only says whether it expects to fail.
            if let Some(p) = h.ask(PREDICT_FAILURE, &[], 516).filter(|p| p.len() >= 4) {
                if number(&p, 0) != 0 { d.verdict = "bad"; d.why.insert(0, "The drive itself expects to fail soon.".into()); } else if d.verdict == "unknown" { d.verdict = "good"; }
            }
            v.drives.push(d);
        }
        v
    }

    fn battery_now() -> Option<Battery> {
        // {72631e54-78a4-11d0-bcf7-00aa00b7b32a}
        const CLASS: [u8; 16] = [0x54, 0x1e, 0x63, 0x72, 0xa4, 0x78, 0xd0, 0x11, 0xbc, 0xf7, 0x00, 0xaa, 0x00, 0xb7, 0xb3, 0x2a];
        const QUERY_TAG: u32 = 0x0029_4040;
        const QUERY_INFORMATION: u32 = 0x0029_4044;
        const QUERY_STATUS: u32 = 0x0029_404C;
        let list = unsafe { SetupDiGetClassDevsW(&CLASS, null(), 0, 0x12) };
        if list == -1 { return None; }
        let mut out = None;
        for i in 0..8 {
            let mut one = Interface { size: std::mem::size_of::<Interface>() as u32, class: [0; 16], flags: 0, reserved: 0 };
            if unsafe { SetupDiEnumDeviceInterfaces(list, null(), &CLASS, i, &mut one) } == 0 { break; }
            let mut detail = vec![0u64; 128];
            unsafe { *detail.as_mut_ptr().cast::<u32>() = 8 };
            if unsafe { SetupDiGetDeviceInterfaceDetailW(list, &one, detail.as_mut_ptr().cast(), 1024, null_mut(), null_mut()) } == 0 { continue; }
            let raw: Vec<u8> = detail.iter().flat_map(|w| w.to_le_bytes()).collect();
            let path: Vec<u16> = raw[4..].chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).take_while(|c| *c != 0).collect();
            let Some(h) = Device::open(&String::from_utf16_lossy(&path), 0xC000_0000) else { continue };
            let Some(tag) = h.ask(QUERY_TAG, &words(&[0]), 4).map(|t| number(&t, 0)).filter(|t| *t != 0) else { continue };
            let Some(mut b) = h.ask(QUERY_INFORMATION, &words(&[tag, 0, 0]), 36).and_then(|a| battery(&a)) else { continue };
            if let Some(s) = h.ask(QUERY_STATUS, &words(&[tag, 0, 0, 0, 0]), 16).filter(|s| s.len() >= 16) {
                let rate = number(&s, 12) as i32;
                b.flow_mw = (b.new_mwh.is_some() && rate != i32::MIN && rate != 0).then_some(rate);
            }
            let mut power = Power::default();
            if unsafe { GetSystemPowerStatus(&mut power) } != 0 && power.line == 0 { b.seconds_left = Some(power.left).filter(|s| *s != u32::MAX); }
            out = Some(b);
            break;
        }
        unsafe { SetupDiDestroyDeviceInfoList(list) };
        out
    }
}

#[cfg(test)]
mod tests;
