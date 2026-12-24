//! r43 - what the machine says about itself: memory modules, programs and, on
//! Windows, processor layout, network traffic, graphics cards and firmware.
//!
//! The older Windows readings were wrong in ways nobody could see: every
//! program used 0 % of the processor, network traffic was counted once for each
//! filter above the card (four to six times the real number), and counters of
//! 32 bits jumped every four gigabytes.
#![allow(unsafe_op_in_unsafe_fn)] // Rust 2024: the Win32 calls inside these unsafe fns are why they are unsafe.

use crate::analyzer::ProcessSummary;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// One stick of memory.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MemoryModule {
    pub slot: String,
    pub bytes: u64,
    pub kind: Option<String>,
    pub speed_mts: Option<u32>,
    pub maker: Option<String>,
}

/// The memory sticks and the number of places for them, from the description
/// the firmware hands to the system (SMBIOS, structure 17).
pub fn memory_modules(table: &[u8]) -> (Vec<MemoryModule>, usize) {
    let (mut found, mut places, mut at) = (Vec::new(), 0, 0);
    while at + 4 <= table.len() {
        let (kind, len) = (table[at], table[at + 1] as usize);
        if len < 4 || at + len > table.len() || kind == 127 {
            break;
        }
        let part = &table[at..at + len];
        // The texts follow the structure, one after the other, then an empty one.
        let mut texts = Vec::new();
        let mut t = at + len;
        loop {
            let Some(end) = table[t.min(table.len())..].iter().position(|b| *b == 0) else {
                return (found, places);
            };
            if end == 0 {
                t += if texts.is_empty() { 2 } else { 1 };
                break;
            }
            texts.push(
                String::from_utf8_lossy(&table[t..t + end])
                    .trim()
                    .to_string(),
            );
            t += end + 1;
        }
        at = t;
        if kind != 17 {
            continue;
        }
        let word = |i: usize| {
            part.get(i..i + 2)
                .map_or(0, |b| u16::from_le_bytes([b[0], b[1]]))
        };
        let text = |i: usize| {
            let n = *part.get(i)? as usize;
            let s: &String = texts.get(n.checked_sub(1)?)?;
            let filler = [
                "unknown",
                "not specified",
                "undefined",
                "none",
                "n/a",
                "to be filled by o.e.m.",
                "0000",
            ];
            (!s.is_empty() && !filler.contains(&s.to_lowercase().as_str())).then(|| s.clone())
        };
        places += 1;
        let bytes = match word(0x0C) {
            0 | 0xFFFF => continue,
            0x7FFF => {
                part.get(0x1C..0x20).map_or(0, |b| {
                    u64::from(u32::from_le_bytes([b[0], b[1], b[2], b[3]]) & 0x7FFF_FFFF)
                }) << 20
            }
            kb if kb & 0x8000 != 0 => u64::from(kb & 0x7FFF) << 10,
            mb => u64::from(mb) << 20,
        };
        let generation = match part.get(0x12) {
            Some(0x12) => Some("DDR"),
            Some(0x13) => Some("DDR2"),
            Some(0x18) => Some("DDR3"),
            Some(0x1A) => Some("DDR4"),
            Some(0x1D) => Some("LPDDR3"),
            Some(0x1E) => Some("LPDDR4"),
            Some(0x22) => Some("DDR5"),
            Some(0x23) => Some("LPDDR5"),
            _ => None,
        };
        // What it runs at counts, not what is printed on it.
        let speed = [word(0x20), word(0x15)]
            .into_iter()
            .find(|s| *s > 0 && *s < 0xFFFF);
        found.push(MemoryModule {
            slot: text(0x10).unwrap_or_else(|| format!("Slot {places}")),
            bytes,
            kind: generation.map(Into::into),
            speed_mts: speed.map(u32::from),
            maker: text(0x17),
        });
    }
    (found, places)
}

/// Forty browser processes are one browser. Adds up what belongs together and
/// keeps the programs that use the most of either.
pub fn by_program(all: Vec<ProcessSummary>) -> Vec<ProcessSummary> {
    let mut sums: HashMap<String, ProcessSummary> = HashMap::new();
    for p in all {
        let name = p
            .name
            .strip_suffix(".exe")
            .or_else(|| p.name.strip_suffix(".EXE"))
            .unwrap_or(&p.name)
            .to_string();
        let sum = sums
            .entry(name.to_lowercase())
            .or_insert_with(|| ProcessSummary {
                name,
                cpu_pct: 0.0,
                memory_bytes: 0,
                count: 0,
                ..p.clone()
            });
        sum.cpu_pct += p.cpu_pct;
        sum.memory_bytes += p.memory_bytes;
        sum.count += p.count;
        sum.stuck |= p.stuck;
    }
    let mut list: Vec<ProcessSummary> = sums.into_values().collect();
    for p in &mut list {
        p.cpu_pct = (p.cpu_pct.min(100.0) * 10.0).round() / 10.0;
    }
    list.sort_by(|a, b| {
        b.cpu_pct
            .total_cmp(&a.cpu_pct)
            .then(b.memory_bytes.cmp(&a.memory_bytes))
    });
    let rest = list.split_off(list.len().min(10));
    let mut hungry = rest;
    // The hungriest come along, and every one that does not answer any more.
    hungry.sort_by_key(|p| (!p.stuck, std::cmp::Reverse(p.memory_bytes)));
    let more = hungry.iter().filter(|p| p.stuck).count().max(10);
    list.extend(hungry.into_iter().take(more));
    list
}

/// "32.0.15.6094" is how Windows writes the driver everybody calls 560.94.
pub fn nvidia_version(windows: &str) -> Option<String> {
    let digits: String = windows.chars().filter(char::is_ascii_digit).collect();
    let last = digits.get(digits.len().checked_sub(5)?..)?;
    Some(format!("{}.{}", &last[..3], &last[3..]))
}

#[cfg(target_os = "linux")]
pub fn firmware_table() -> Vec<u8> {
    std::fs::read("/sys/firmware/dmi/tables/DMI").unwrap_or_default()
}

#[cfg(not(any(target_os = "linux", target_os = "windows")))]
pub fn firmware_table() -> Vec<u8> {
    Vec::new()
}

#[cfg(target_os = "windows")]
pub use win::*;

#[cfg(target_os = "windows")]
mod win {
    use super::*;
    use std::ffi::c_void;

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetSystemFirmwareTable(provider: u32, table: u32, buffer: *mut u8, size: u32) -> u32;
        fn GetFirmwareType(kind: *mut u32) -> i32;
        fn GetLogicalProcessorInformation(buffer: *mut u8, size: *mut u32) -> i32;
    }
    #[link(name = "ntdll")]
    unsafe extern "system" {
        fn NtQuerySystemInformation(
            class: u32,
            buffer: *mut c_void,
            size: u32,
            needed: *mut u32,
        ) -> i32;
    }
    #[link(name = "iphlpapi")]
    unsafe extern "system" {
        fn GetIfTable2(table: *mut *mut u8) -> u32;
        fn FreeMibTable(table: *mut c_void);
        fn GetAdaptersAddresses(
            family: u32,
            flags: u32,
            reserved: *mut c_void,
            list: *mut u8,
            size: *mut u32,
        ) -> u32;
    }
    #[link(name = "setupapi")]
    unsafe extern "system" {
        fn SetupDiGetClassDevsW(
            class: *const [u8; 16],
            enumerator: *const u16,
            parent: isize,
            flags: u32,
        ) -> isize;
        fn SetupDiEnumDeviceInfo(list: isize, index: u32, device: *mut Device) -> i32;
        fn SetupDiGetDeviceRegistryPropertyW(
            list: isize,
            device: *mut Device,
            what: u32,
            kind: *mut u32,
            buffer: *mut u8,
            size: u32,
            needed: *mut u32,
        ) -> i32;
        fn SetupDiDestroyDeviceInfoList(list: isize) -> i32;
    }

    #[repr(C)]
    struct Device {
        size: u32,
        class: [u8; 16],
        instance: u32,
        reserved: usize,
    }

    /// Reads a plain number at a place in a buffer Windows filled.
    unsafe fn at<T: Copy>(base: *const u8, offset: usize) -> T {
        std::ptr::read_unaligned(base.add(offset).cast())
    }

    unsafe fn wide_text(p: *const u16, most: usize) -> String {
        if p.is_null() {
            return String::new();
        }
        let len = (0..most)
            .take_while(|i| std::ptr::read_unaligned(p.add(*i)) != 0)
            .count();
        let units: Vec<u16> = (0..len)
            .map(|i| std::ptr::read_unaligned(p.add(i)))
            .collect();
        String::from_utf16_lossy(&units).trim().to_string()
    }

    /// The description of the hardware. Any program may read it.
    pub fn firmware_table() -> Vec<u8> {
        const RSMB: u32 = u32::from_be_bytes(*b"RSMB");
        unsafe {
            let size = GetSystemFirmwareTable(RSMB, 0, std::ptr::null_mut(), 0);
            if !(8..=1 << 20).contains(&size) {
                return Vec::new();
            }
            let mut raw = vec![0u8; size as usize];
            let got = GetSystemFirmwareTable(RSMB, 0, raw.as_mut_ptr(), size) as usize;
            if got < 8 || got > raw.len() {
                return Vec::new();
            }
            // Four bytes of version, four of length, then the table.
            let len = at::<u32>(raw.as_ptr(), 4) as usize;
            raw[8..got].iter().copied().take(len).collect()
        }
    }

    pub fn firmware_kind() -> Option<String> {
        let mut kind = 0u32;
        match unsafe { GetFirmwareType(&mut kind) } {
            0 => None,
            _ => match kind {
                1 => Some("BIOS".into()),
                2 => Some("UEFI".into()),
                _ => None,
            },
        }
    }

    /// Real cores, and the cache of each level in KB.
    pub fn processor_layout() -> (Option<usize>, [Option<u64>; 3]) {
        const ENTRY: usize = 32;
        let mut size = 0u32;
        unsafe {
            GetLogicalProcessorInformation(std::ptr::null_mut(), &mut size);
            if size == 0 || size > 1 << 20 {
                return (None, [None; 3]);
            }
            let mut raw = vec![0u64; size as usize / 8 + 1];
            if GetLogicalProcessorInformation(raw.as_mut_ptr().cast(), &mut size) == 0 {
                return (None, [None; 3]);
            }
            let (mut cores, mut cache) = (0, [0u64; 3]);
            for i in 0..size as usize / ENTRY {
                let e = raw.as_ptr().cast::<u8>().add(i * ENTRY);
                match at::<u32>(e, 8) {
                    0 => cores += 1,
                    2 => {
                        if let Some(sum) = cache.get_mut((at::<u8>(e, 16) as usize).wrapping_sub(1))
                        {
                            *sum += u64::from(at::<u32>(e, 20)) / 1024;
                        }
                    }
                    _ => {}
                }
            }
            (
                (cores > 0).then_some(cores),
                cache.map(|kb| (kb > 0).then_some(kb)),
            )
        }
    }

    /// One question for all the running programs; `each` reads what it needs from every answer.
    unsafe fn each_process(mut each: impl FnMut(*const u8)) {
        const SYSTEM_PROCESS_INFORMATION: u32 = 5;
        const TOO_SMALL: i32 = 0xC000_0004u32 as i32;
        let mut raw = vec![0u64; 1 << 16];
        let mut needed = 0u32;
        let filled = (0..6).any(|_| {
            let size = (raw.len() * 8) as u32;
            match unsafe {
                NtQuerySystemInformation(
                    SYSTEM_PROCESS_INFORMATION,
                    raw.as_mut_ptr().cast(),
                    size,
                    &mut needed,
                )
            } {
                0 => true,
                TOO_SMALL => {
                    raw.resize((needed.max(size) as usize + (1 << 16)) / 8, 0);
                    false
                }
                _ => false,
            }
        });
        if !filled {
            return;
        }
        let (mut offset, end) = (0usize, raw.len() * 8);
        while offset + 0x98 <= end {
            unsafe {
                let e = raw.as_ptr().cast::<u8>().add(offset);
                each(e);
                match at::<u32>(e, 0) as usize {
                    0 => break,
                    next => offset += next,
                }
            }
        }
    }
    unsafe fn name_of(e: *const u8) -> String {
        unsafe { wide_text(at::<*const u16>(e, 0x40), at::<u16>(e, 0x38) as usize / 2) }
    }

    /// Every running program: number, name, processor time in 100 ns, memory of
    /// its own, the same memory the Task Manager shows.
    pub fn processes() -> Vec<(u32, String, u64, u64)> {
        let mut out = Vec::new();
        unsafe {
            each_process(|e| {
                let pid = at::<usize>(e, 0x50) as u32;
                let name = name_of(e);
                let time = at::<i64>(e, 0x28).max(0) as u64 + at::<i64>(e, 0x30).max(0) as u64;
                let own = at::<i64>(e, 0x08).max(0) as u64;
                let memory = if own > 0 {
                    own
                } else {
                    at::<usize>(e, 0x90) as u64
                };
                if pid != 0 && !name.is_empty() {
                    out.push((pid, name, time, memory));
                }
            });
        }
        out
    }

    /// Every running program with the one that started it: number, parent, name.
    pub fn parents() -> Vec<(u32, u32, String)> {
        let mut out = Vec::new();
        unsafe {
            each_process(|e| {
                out.push((at::<usize>(e, 0x50) as u32, at::<usize>(e, 0x58) as u32, name_of(e)));
            });
        }
        out
    }

    pub struct Card {
        pub index: u32,
        pub alias: String,
        pub description: String,
        pub kind: u32,
        pub up: bool,
        /// A real card, as opposed to a tunnel or a virtual switch.
        pub hardware: bool,
        pub mac: Option<String>,
        pub mtu: u32,
        pub mbps: Option<u64>,
        pub received: u64,
        pub sent: u64,
    }

    /// Network cards with 64-bit counters and without the filters Windows puts
    /// above them, which repeat the traffic of the card below.
    pub fn network_cards() -> Vec<Card> {
        const ROW: usize = 1352;
        let mut table: *mut u8 = std::ptr::null_mut();
        let mut out = Vec::new();
        unsafe {
            if GetIfTable2(&mut table) != 0 || table.is_null() {
                return out;
            }
            for i in 0..(at::<u32>(table, 0) as usize).min(512) {
                let r = table.add(8 + i * ROW);
                let flags = at::<u8>(r, 1152);
                let kind = at::<u32>(r, 1128);
                if flags & 0b10 != 0 || kind == 24 {
                    continue;
                }
                let len = (at::<u32>(r, 1056) as usize).min(32);
                let mac: Vec<u8> = (0..len).map(|k| at::<u8>(r, 1060 + k)).collect();
                let bits = at::<u64>(r, 1200);
                out.push(Card {
                    index: at(r, 8),
                    alias: wide_text(r.add(28).cast(), 257),
                    description: wide_text(r.add(542).cast(), 257),
                    kind,
                    up: at::<u32>(r, 1156) == 1,
                    hardware: flags & 1 != 0,
                    mac: (len == 6 && mac.iter().any(|b| *b != 0)).then(|| {
                        mac.iter()
                            .map(|b| format!("{b:02X}"))
                            .collect::<Vec<_>>()
                            .join(":")
                    }),
                    mtu: at(r, 1124),
                    mbps: (bits > 0 && bits < u64::MAX / 2).then_some(bits / 1_000_000),
                    received: at(r, 1208),
                    sent: at(r, 1280),
                });
            }
            FreeMibTable(table.cast());
        }
        out
    }

    /// The addresses of every card, by its number.
    pub fn addresses() -> HashMap<u32, Vec<String>> {
        const SKIP_ANYCAST_MULTICAST_DNS: u32 = 0x2 | 0x4 | 0x8;
        let mut out: HashMap<u32, Vec<String>> = HashMap::new();
        let mut size = 32_768u32;
        for _ in 0..4 {
            let mut raw = vec![0u64; size as usize / 8 + 1];
            match unsafe {
                GetAdaptersAddresses(
                    0,
                    SKIP_ANYCAST_MULTICAST_DNS,
                    std::ptr::null_mut(),
                    raw.as_mut_ptr().cast(),
                    &mut size,
                )
            } {
                0 => {}
                111 if size <= 1 << 22 => continue,
                _ => return out,
            }
            let mut card: *const u8 = raw.as_ptr().cast();
            while !card.is_null() {
                unsafe {
                    let mut address = at::<*const u8>(card, 24);
                    while !address.is_null() {
                        let socket = at::<*const u8>(address, 16);
                        if !socket.is_null() {
                            let text = match at::<u16>(socket, 0) {
                                2 => Some(
                                    std::net::Ipv4Addr::from(at::<[u8; 4]>(socket, 4)).to_string(),
                                ),
                                23 => Some(
                                    std::net::Ipv6Addr::from(at::<[u8; 16]>(socket, 8)).to_string(),
                                ),
                                _ => None,
                            };
                            out.entry(at(card, 4)).or_default().extend(text);
                        }
                        address = at(address, 8);
                    }
                    card = at(card, 8);
                }
            }
            break;
        }
        out
    }

    /// The registry keys of the graphics cards that are in the computer now.
    /// The class key also keeps cards that were taken out years ago.
    pub fn present_graphics() -> Vec<String> {
        // {4d36e968-e325-11ce-bfc1-08002be10318}
        const DISPLAY: [u8; 16] = [
            0x68, 0xE9, 0x36, 0x4D, 0x25, 0xE3, 0xCE, 0x11, 0xBF, 0xC1, 0x08, 0x00, 0x2B, 0xE1,
            0x03, 0x18,
        ];
        const ONLY_PRESENT: u32 = 0x2;
        const DRIVER_KEY: u32 = 0x9;
        let mut out = Vec::new();
        unsafe {
            let list = SetupDiGetClassDevsW(&DISPLAY, std::ptr::null(), 0, ONLY_PRESENT);
            if list == -1 || list == 0 {
                return out;
            }
            for i in 0..16 {
                let mut device = Device {
                    size: std::mem::size_of::<Device>() as u32,
                    class: [0; 16],
                    instance: 0,
                    reserved: 0,
                };
                if SetupDiEnumDeviceInfo(list, i, &mut device) == 0 {
                    break;
                }
                let mut key = [0u16; 260];
                let (mut kind, mut needed) = (0u32, 0u32);
                if SetupDiGetDeviceRegistryPropertyW(
                    list,
                    &mut device,
                    DRIVER_KEY,
                    &mut kind,
                    key.as_mut_ptr().cast(),
                    518,
                    &mut needed,
                ) != 0
                {
                    out.push(format!(
                        r"HKLM\SYSTEM\CurrentControlSet\Control\Class\{}",
                        wide_text(key.as_ptr(), 260)
                    ));
                }
            }
            SetupDiDestroyDeviceInfoList(list);
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A structure the way firmware writes it.
    fn part(kind: u8, body: &[(usize, &[u8])], len: usize, texts: &[&str]) -> Vec<u8> {
        let mut p = vec![0u8; len];
        p[0] = kind;
        p[1] = len as u8;
        for (at, bytes) in body {
            p[*at..at + bytes.len()].copy_from_slice(bytes);
        }
        for t in texts {
            p.extend_from_slice(t.as_bytes());
            p.push(0);
        }
        p.push(0);
        if texts.is_empty() {
            p.push(0);
        }
        p
    }

    #[test]
    fn memory_sticks_are_read_from_the_firmware_table() {
        let mut table = part(0, &[], 24, &["A maker", "1.0"]);
        table.extend(part(4, &[], 48, &[]));
        // 16 GB of DDR5: too much for the small field, so the large one counts.
        table.extend(part(
            17,
            &[
                (0x0C, &[0xFF, 0x7F]),
                (0x10, &[1]),
                (0x12, &[0x22]),
                (0x15, &5600u16.to_le_bytes()),
                (0x17, &[2]),
                (0x1C, &32768u32.to_le_bytes()),
                (0x20, &4800u16.to_le_bytes()),
            ],
            40,
            &["DIMM_A2", "Kingston"],
        ));
        table.extend(part(
            17,
            &[(0x0C, &[0, 0]), (0x10, &[1]), (0x12, &[2])],
            40,
            &["DIMM_A1"],
        ));
        table.extend(part(
            17,
            &[
                (0x0C, &8192u16.to_le_bytes()),
                (0x10, &[1]),
                (0x12, &[0x1A]),
                (0x15, &3200u16.to_le_bytes()),
                (0x17, &[2]),
            ],
            40,
            &["DIMM_B2", "Unknown"],
        ));
        table.extend(part(127, &[], 4, &[]));
        let (found, places) = memory_modules(&table);
        assert_eq!(places, 3);
        let stick = |slot: &str, gb: u64, kind: &str, mts: u32, maker: Option<&str>| MemoryModule {
            slot: slot.into(),
            bytes: gb << 30,
            kind: Some(kind.into()),
            speed_mts: Some(mts),
            maker: maker.map(Into::into),
        };
        assert_eq!(
            found,
            vec![
                stick("DIMM_A2", 32, "DDR5", 4800, Some("Kingston")),
                stick("DIMM_B2", 8, "DDR4", 3200, None)
            ]
        );
        // A table that was cut off is no reason to fall over.
        for cut in 0..table.len() {
            memory_modules(&table[..cut]);
        }
    }

    #[test]
    fn processes_of_one_program_are_one_line() {
        let p = |name: &str, cpu: f32, mb: u64| ProcessSummary {
            pid: 1,
            name: name.into(),
            cpu_pct: cpu,
            memory_bytes: mb << 20,
            count: 1,
            stuck: false,
        };
        let list = by_program(vec![
            p("chrome.exe", 2.04, 100),
            p("Chrome.exe", 1.0, 300),
            p("game.exe", 40.0, 2000),
            p("idle", 0.0, 5),
        ]);
        let got: Vec<_> = list
            .iter()
            .map(|p| (p.name.as_str(), p.cpu_pct, p.memory_bytes >> 20, p.count))
            .collect();
        assert_eq!(
            got,
            [
                ("game", 40.0, 2000, 1),
                ("chrome", 3.0, 400, 2),
                ("idle", 0.0, 5, 1)
            ]
        );
        // The largest is in the list even when it does nothing.
        let mut many: Vec<_> = (0..30).map(|i| p(&format!("p{i}"), i as f32, 10)).collect();
        many.push(p("sleeper", 0.0, 9000));
        assert!(by_program(many).iter().any(|p| p.name == "sleeper"));
    }

    #[test]
    fn nvidia_drivers_get_their_known_number() {
        assert_eq!(nvidia_version("32.0.15.6094").as_deref(), Some("560.94"));
        assert_eq!(nvidia_version("1.2"), None);
    }

    /// Runs on Windows only: the numbers must be plausible, not just present.
    #[cfg(target_os = "windows")]
    #[test]
    fn windows_answers_make_sense() {
        let (cores, cache) = processor_layout();
        let cores = cores.expect("cores");
        assert!((1..=1024).contains(&cores), "{cores} cores");
        println!(
            "cores {cores}, cache {cache:?}, firmware {:?}",
            firmware_kind()
        );
        let all = processes();
        assert!(
            all.iter().any(|(pid, ..)| *pid == std::process::id()),
            "{all:?}"
        );
        println!(
            "{} programs, first {:?}",
            all.len(),
            all.iter().take(4).collect::<Vec<_>>()
        );
        for c in network_cards() {
            println!(
                "card {} {:?} {:?} kind {} up {} hardware {} {:?} {:?} Mbps, {} in, {} out",
                c.index,
                c.alias,
                c.description,
                c.kind,
                c.up,
                c.hardware,
                c.mac,
                c.mbps,
                c.received,
                c.sent
            );
            assert!(!c.alias.is_empty() || !c.description.is_empty());
        }
        println!("addresses {:?}", addresses());
        println!("graphics {:?}", present_graphics());
        println!("memory {:?}", memory_modules(&firmware_table()));
    }
}
