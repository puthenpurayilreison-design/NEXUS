//! Load of every graphics card on Windows, each one on its own.
//!
//! Windows 10 and later publish the counters Task Manager uses. They name the
//! card by a number (its LUID); DXGI says which card has which number. Laptops
//! have two cards, and adding them up showed the load of one under the name of
//! the other. No program is started here: asking `nvidia-smi` every few seconds
//! kept a sleeping card awake.
#![allow(unsafe_op_in_unsafe_fn)] // Rust 2024: the Win32 calls inside these unsafe fns are why they are unsafe.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// One kind of work of a card: "3D", "Video decode", ...
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct EngineLoad {
    pub kind: String,
    pub pct: f32,
}

/// What one card does now.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct CardReading {
    pub luids: Vec<u64>,
    pub name: String,
    pub vendor_id: u32,
    pub own_memory_mb: u64,
    pub shared_memory_mb: u64,
    /// `None` until two readings have been compared.
    pub usage_pct: Option<f32>,
    pub engines: Vec<EngineLoad>,
    pub own_used_mb: Option<u64>,
    pub shared_used_mb: Option<u64>,
    pub temperature_celsius: Option<f32>,
    /// Load by process number, the busiest first.
    pub processes: Vec<(u32, f32)>,
}

const KINDS: [&str; 6] = [
    "3D",
    "Compute",
    "Copy",
    "Video decode",
    "Video encode",
    "Video processing",
];

fn kind_of(engtype: &str) -> &'static str {
    let e = engtype.to_ascii_lowercase();
    match e.as_str() {
        _ if e.starts_with("3d") || e.starts_with("graphics") => KINDS[0],
        _ if e.starts_with("compute") || e.starts_with("cuda") => KINDS[1],
        _ if e.starts_with("copy") => KINDS[2],
        _ if e.contains("decode") => KINDS[3],
        _ if e.contains("encode") => KINDS[4],
        _ if e.contains("processing") => KINDS[5],
        _ => "Other",
    }
}

/// `..luid_0x00000000_0x0000C3D5_..` as one number.
fn luid_of(name: &str) -> Option<u64> {
    let mut parts = name[name.find("luid_")? + 5..].split('_');
    let mut hex = || {
        u64::from_str_radix(
            parts
                .next()?
                .trim_start_matches("0x")
                .trim_start_matches("0X"),
            16,
        )
        .ok()
    };
    let high = hex()?;
    Some((high << 32) | (hex()? & 0xFFFF_FFFF))
}

fn tidy(v: f64) -> f32 {
    ((v.clamp(0.0, 100.0) * 10.0).round() / 10.0) as f32
}

/// Task Manager's rule for one card: add up the processes on each engine; the
/// load of the card is the load of its busiest engine. Instances look like
/// `pid_4242_luid_0x00000000_0x0000C3D5_phys_0_eng_0_engtype_3D`.
pub fn fill_load(card: &mut CardReading, samples: &[(String, f64)]) {
    let mut engines: HashMap<&str, f64> = HashMap::new();
    let mut by_process: HashMap<(u32, &str), f64> = HashMap::new();
    for (name, value) in samples {
        if !value.is_finite()
            || *value < 0.0
            || !luid_of(name).is_some_and(|l| card.luids.contains(&l))
        {
            continue;
        }
        let engine = &name[name.find("luid_").unwrap_or(0)..];
        *engines.entry(engine).or_default() += value;
        if let Some(pid) = name
            .strip_prefix("pid_")
            .and_then(|r| r.split('_').next())
            .and_then(|p| p.parse().ok())
        {
            *by_process.entry((pid, engine)).or_default() += value;
        }
    }
    let mut kinds: HashMap<&str, f64> = HashMap::new();
    for (engine, v) in &engines {
        let kind = kind_of(engine.rsplit("engtype_").next().unwrap_or(""));
        let best = kinds.entry(kind).or_default();
        *best = best.max(*v);
    }
    // A card nobody uses has no line at all: that is a load of zero.
    card.usage_pct = Some(tidy(engines.values().copied().fold(0.0, f64::max)));
    card.engines = KINDS
        .iter()
        .filter_map(|k| {
            kinds.get(k).map(|v| EngineLoad {
                kind: (*k).into(),
                pct: tidy(*v),
            })
        })
        .collect();
    let mut processes: HashMap<u32, f64> = HashMap::new();
    for ((pid, _), v) in by_process {
        let best = processes.entry(pid).or_default();
        *best = best.max(v);
    }
    card.processes = processes
        .into_iter()
        .map(|(p, v)| (p, tidy(v)))
        .filter(|(_, v)| *v >= 0.1)
        .collect();
    card.processes.sort_by(|a, b| b.1.total_cmp(&a.1));
}

/// The memory counters have one line for each card.
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
fn memory_of(card: &CardReading, samples: &[(String, f64)]) -> Option<u64> {
    let mine = samples.iter().filter(|(n, v)| {
        v.is_finite() && *v >= 0.0 && luid_of(n).is_some_and(|l| card.luids.contains(&l))
    });
    mine.map(|(_, v)| *v)
        .fold(None, |a: Option<f64>, v| Some(a.unwrap_or(0.0) + v))
        .map(|b| (b / 1_048_576.0).round() as u64)
}

/// Part of the processor, or a card of its own? By name: the memory says little,
/// because some processors set aside several GB for their graphics.
pub fn is_integrated(vendor: &str, model: &str) -> bool {
    let (v, m) = (vendor.to_lowercase(), model.to_lowercase());
    if v.contains("nvidia") || m.contains("nvidia") || m.contains("geforce") {
        return false;
    }
    if v.contains("intel") || m.contains("intel") {
        // Arc A770, Arc B580 and Arc Pro are cards; "Arc Graphics" and "Arc 140V" are not.
        return !m.split_whitespace().any(|w| {
            w.len() >= 4
                && matches!(w.as_bytes()[0], b'a' | b'b')
                && w[1..].starts_with(|c: char| c.is_ascii_digit())
        });
    }
    if v.contains("amd") || v.contains("advanced micro") || m.contains("radeon") {
        return !(m.contains(" rx ")
            || m.contains("radeon pro")
            || m.contains("firepro")
            || m.contains("radeon vii"));
    }
    false
}

#[cfg(target_os = "windows")]
mod win {
    use super::{CardReading, fill_load, memory_of};
    use std::ffi::c_void;
    use std::sync::Mutex;
    use std::time::{Duration, Instant};

    type Handle = *mut c_void;

    #[link(name = "pdh")]
    unsafe extern "system" {
        fn PdhOpenQueryW(source: *const u16, user: usize, query: *mut Handle) -> u32;
        fn PdhAddEnglishCounterW(
            query: Handle,
            path: *const u16,
            user: usize,
            counter: *mut Handle,
        ) -> u32;
        fn PdhCollectQueryData(query: Handle) -> u32;
        fn PdhGetFormattedCounterArrayW(
            counter: Handle,
            format: u32,
            buffer_size: *mut u32,
            item_count: *mut u32,
            items: *mut c_void,
        ) -> u32;
    }
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn LoadLibraryW(name: *const u16) -> Handle;
        fn GetProcAddress(module: Handle, name: *const u8) -> Handle;
    }

    /// Numbers with a fraction, and not cut off at 100: a processor runs faster
    /// than its promised clock.
    const PDH_FMT_DOUBLE: u32 = 0x0000_0200 | 0x0000_8000;
    const PDH_MORE_DATA: u32 = 0x8000_07D2;

    /// `PDH_FMT_COUNTERVALUE_ITEM_W` on 64-bit Windows.
    #[repr(C)]
    struct Item {
        name: *const u16,
        status: u32,
        _pad: u32,
        value: f64,
    }

    struct Query {
        query: Handle,
        load: Option<Handle>,
        speed: Option<Handle>,
        memory: Option<Handle>,
        shared: Option<Handle>,
        warm: bool,
        cards: Vec<CardReading>,
        cards_at: Instant,
        heat: Vec<Option<f32>>,
        heat_at: Option<Instant>,
    }
    // The handles are used under the mutex below only.
    unsafe impl Send for Query {}

    enum State {
        Untried,
        Missing,
        Open(Box<Query>),
    }

    static STATE: Mutex<State> = Mutex::new(State::Untried);

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    /// A function that may be missing on an older Windows or in Wine.
    unsafe fn find<F: Copy>(library: &str, name: &[u8]) -> Option<F> {
        debug_assert!(
            name.ends_with(&[0]) && std::mem::size_of::<F>() == std::mem::size_of::<Handle>()
        );
        let module = LoadLibraryW(wide(library).as_ptr());
        if module.is_null() {
            return None;
        }
        let f = GetProcAddress(module, name.as_ptr());
        (!f.is_null()).then(|| std::mem::transmute_copy::<Handle, F>(&f))
    }

    /// `DXGI_ADAPTER_DESC1`
    #[repr(C)]
    struct Desc {
        description: [u16; 128],
        vendor: u32,
        device: u32,
        subsystem: u32,
        revision: u32,
        own: usize,
        own_system: usize,
        shared: usize,
        luid_low: u32,
        luid_high: i32,
        flags: u32,
    }

    /// The cards Windows draws with, by their number.
    pub fn cards() -> Vec<CardReading> {
        type Create = unsafe extern "system" fn(*const [u8; 16], *mut Handle) -> i32;
        type Enumerate = unsafe extern "system" fn(Handle, u32, *mut Handle) -> i32;
        type Describe = unsafe extern "system" fn(Handle, *mut Desc) -> i32;
        type Release = unsafe extern "system" fn(Handle) -> u32;
        // {770aae78-f26f-4dba-a829-253c83d1b387} IDXGIFactory1
        const FACTORY1: [u8; 16] = [
            0x78, 0xAE, 0x0A, 0x77, 0x6F, 0xF2, 0xBA, 0x4D, 0xA8, 0x29, 0x25, 0x3C, 0x83, 0xD1,
            0xB3, 0x87,
        ];
        const SOFTWARE: u32 = 2;
        /// Function number `i` of a COM object.
        unsafe fn method<F: Copy>(object: Handle, i: usize) -> F {
            let table = *object.cast::<*const Handle>();
            std::mem::transmute_copy::<Handle, F>(&*table.add(i))
        }
        let mut out: Vec<CardReading> = Vec::new();
        unsafe {
            let Some(create) = find::<Create>("dxgi.dll", b"CreateDXGIFactory1\0") else {
                return out;
            };
            let mut factory: Handle = std::ptr::null_mut();
            if create(&FACTORY1, &mut factory) < 0 || factory.is_null() {
                return out;
            }
            for i in 0..16 {
                let mut adapter: Handle = std::ptr::null_mut();
                if method::<Enumerate>(factory, 12)(factory, i, &mut adapter) < 0
                    || adapter.is_null()
                {
                    break;
                }
                let mut d: Desc = std::mem::zeroed();
                let known = method::<Describe>(adapter, 10)(adapter, &mut d) >= 0;
                method::<Release>(adapter, 2)(adapter);
                // 1414 is Microsoft's own renderer, which is the processor.
                if !known || d.flags & SOFTWARE != 0 || d.vendor == 0x1414 {
                    continue;
                }
                let len = d.description.iter().position(|c| *c == 0).unwrap_or(128);
                let luid = (u64::from(d.luid_high as u32) << 32) | u64::from(d.luid_low);
                if out.iter().any(|c| c.luids.contains(&luid)) {
                    continue;
                }
                out.push(CardReading {
                    luids: vec![luid],
                    name: String::from_utf16_lossy(&d.description[..len])
                        .trim()
                        .to_string(),
                    vendor_id: d.vendor,
                    own_memory_mb: (d.own >> 20) as u64,
                    shared_memory_mb: (d.shared >> 20) as u64,
                    ..Default::default()
                });
            }
            method::<Release>(factory, 2)(factory);
        }
        out
    }

    /// The temperature Task Manager shows, from the driver of any maker.
    pub fn temperature(luid: u64) -> Option<f32> {
        #[repr(C)]
        struct Open {
            low: u32,
            high: i32,
            adapter: u32,
        }
        #[repr(C)]
        struct Ask {
            adapter: u32,
            kind: i32,
            data: *mut c_void,
            size: u32,
        }
        /// `D3DKMT_ADAPTER_PERFDATA`
        #[repr(C)]
        #[derive(Default)]
        struct Perf {
            physical: u32,
            memory_frequency: u64,
            max_memory_frequency: u64,
            max_memory_frequency_oc: u64,
            memory_bandwidth: u64,
            pcie_bandwidth: u64,
            fan_rpm: u32,
            power: u32,
            /// Tenths of a degree.
            temperature: u32,
            power_state_override: u8,
        }
        const ADAPTER_PERFDATA: i32 = 62;
        type Call<T> = unsafe extern "system" fn(*mut T) -> i32;
        unsafe {
            let open = find::<Call<Open>>("gdi32.dll", b"D3DKMTOpenAdapterFromLuid\0")?;
            let ask = find::<Call<Ask>>("gdi32.dll", b"D3DKMTQueryAdapterInfo\0")?;
            let close = find::<Call<u32>>("gdi32.dll", b"D3DKMTCloseAdapter\0")?;
            let mut o = Open {
                low: luid as u32,
                high: (luid >> 32) as i32,
                adapter: 0,
            };
            if open(&mut o) != 0 || o.adapter == 0 {
                return None;
            }
            let mut perf = Perf::default();
            let mut q = Ask {
                adapter: o.adapter,
                kind: ADAPTER_PERFDATA,
                data: (&mut perf as *mut Perf).cast(),
                size: std::mem::size_of::<Perf>() as u32,
            };
            let answered = ask(&mut q) == 0;
            close(&mut o.adapter);
            let degrees = perf.temperature as f32 / 10.0;
            (answered && (5.0..130.0).contains(&degrees)).then_some(degrees)
        }
    }

    /// The promised clock of the fastest cores. The registry only has the pace
    /// of an internal timer, which is higher on recent Intel processors.
    pub fn base_clock_mhz(cores: usize) -> Option<u64> {
        type Ask = unsafe extern "system" fn(i32, *const c_void, u32, *mut c_void, u32) -> i32;
        const PROCESSOR_INFORMATION: i32 = 11;
        unsafe {
            let ask = find::<Ask>("powrprof.dll", b"CallNtPowerInformation\0")?;
            let mut each = vec![[0u32; 6]; cores.clamp(1, 64)];
            let size = (each.len() * 24) as u32;
            if ask(
                PROCESSOR_INFORMATION,
                std::ptr::null(),
                0,
                each.as_mut_ptr().cast(),
                size,
            ) != 0
            {
                return None;
            }
            each.iter()
                .map(|p| u64::from(p[1]))
                .max()
                .filter(|mhz| (400..8000).contains(mhz))
        }
    }

    /// For every logical processor: the core it belongs to and how fast that
    /// kind of core is (0 is the economical one).
    pub fn core_kinds() -> Vec<(u8, u8)> {
        type Ask = unsafe extern "system" fn(*mut c_void, u32, *mut u32, Handle, u32) -> i32;
        let mut out = Vec::new();
        unsafe {
            let Some(ask) = find::<Ask>("kernel32.dll", b"GetSystemCpuSetInformation\0") else {
                return out;
            };
            let mut size = 0u32;
            ask(std::ptr::null_mut(), 0, &mut size, std::ptr::null_mut(), 0);
            if size == 0 || size > 1 << 20 {
                return out;
            }
            let mut raw = vec![0u8; size as usize];
            if ask(
                raw.as_mut_ptr().cast(),
                size,
                &mut size,
                std::ptr::null_mut(),
                0,
            ) == 0
            {
                return out;
            }
            let mut rest = &raw[..(size as usize).min(raw.len())];
            while rest.len() >= 20 {
                let len = u32::from_le_bytes([rest[0], rest[1], rest[2], rest[3]]) as usize;
                if len < 20 || len > rest.len() {
                    break;
                }
                let index = rest[14] as usize;
                if u32::from_le_bytes([rest[4], rest[5], rest[6], rest[7]]) == 0
                    && rest[12] == 0
                    && rest[13] == 0
                {
                    if out.len() <= index {
                        out.resize(index + 1, (0, 0));
                    }
                    out[index] = (rest[15], rest[18]);
                }
                rest = &rest[len..];
            }
        }
        out
    }

    fn open() -> Option<Query> {
        unsafe {
            let mut query: Handle = std::ptr::null_mut();
            if PdhOpenQueryW(std::ptr::null(), 0, &mut query) != 0 {
                return None;
            }
            let add = |path: &str| {
                let mut c: Handle = std::ptr::null_mut();
                let p = wide(path);
                (PdhAddEnglishCounterW(query, p.as_ptr(), 0, &mut c) == 0 && !c.is_null())
                    .then_some(c)
            };
            let load = add(r"\GPU Engine(*)\Utilization Percentage");
            let memory = add(r"\GPU Adapter Memory(*)\Dedicated Usage");
            let shared = add(r"\GPU Adapter Memory(*)\Shared Usage");
            let speed = add(r"\Processor Information(_Total)\% Processor Performance");
            (load.is_some() || speed.is_some()).then(|| Query {
                query,
                load,
                speed,
                memory,
                shared,
                warm: false,
                cards: cards(),
                cards_at: Instant::now(),
                heat: Vec::new(),
                heat_at: None,
            })
        }
    }

    fn read(counter: Handle) -> Option<Vec<(String, f64)>> {
        unsafe {
            let (mut size, mut count) = (0u32, 0u32);
            let first = PdhGetFormattedCounterArrayW(
                counter,
                PDH_FMT_DOUBLE,
                &mut size,
                &mut count,
                std::ptr::null_mut(),
            );
            if first != PDH_MORE_DATA || size == 0 || size > 16 * 1024 * 1024 {
                return None;
            }
            // u64 keeps the buffer aligned for the items; the names follow them.
            let mut buf = vec![0u64; size as usize / 8 + 1];
            if PdhGetFormattedCounterArrayW(
                counter,
                PDH_FMT_DOUBLE,
                &mut size,
                &mut count,
                buf.as_mut_ptr() as *mut c_void,
            ) != 0
            {
                return None;
            }
            let bytes = buf.len() * 8;
            if count as usize * std::mem::size_of::<Item>() > bytes {
                return None;
            }
            let start = buf.as_ptr() as usize;
            let items = std::slice::from_raw_parts(buf.as_ptr() as *const Item, count as usize);
            let mut out = Vec::with_capacity(items.len());
            for it in items {
                let at = it.name as usize;
                // Names live inside the same buffer; anything else is not ours.
                if it.status > 1 || at < start || at >= start + bytes {
                    continue;
                }
                let max = (start + bytes - at) / 2;
                let text = std::slice::from_raw_parts(it.name, max);
                let len = text.iter().position(|c| *c == 0).unwrap_or(max);
                out.push((String::from_utf16_lossy(&text[..len]), it.value));
            }
            Some(out)
        }
    }

    pub fn sample() -> Vec<CardReading> {
        let Ok(mut state) = STATE.lock() else {
            return Vec::new();
        };
        if matches!(*state, State::Untried) {
            *state = open()
                .map(|q| State::Open(Box::new(q)))
                .unwrap_or(State::Missing);
        }
        let State::Open(q) = &mut *state else {
            return Vec::new();
        };
        if unsafe { PdhCollectQueryData(q.query) } != 0 {
            return Vec::new();
        }
        // A driver that starts again gives its card another number.
        if q.cards_at.elapsed() > Duration::from_secs(60) {
            q.cards = cards();
            q.cards_at = Instant::now();
            q.heat_at = None;
        }
        // A load is a difference: the first reading has nothing to compare with.
        if !q.warm {
            q.warm = true;
            return q.cards.clone();
        }
        if let Some(v) = q
            .speed
            .and_then(read)
            .and_then(|v| v.first().map(|(_, v)| *v))
            .filter(|v| *v > 1.0 && *v < 1000.0)
        {
            super::SPEED.store(
                (v * 10.0).round() as u32,
                std::sync::atomic::Ordering::Relaxed,
            );
        }
        if q.heat_at
            .is_none_or(|t| t.elapsed() > Duration::from_secs(4))
        {
            q.heat = q
                .cards
                .iter()
                .map(|c| c.luids.iter().find_map(|l| temperature(*l)))
                .collect();
            q.heat_at = Some(Instant::now());
        }
        let load = q.load.and_then(read);
        let own = q.memory.and_then(read).unwrap_or_default();
        let shared = q.shared.and_then(read).unwrap_or_default();
        let mut out = q.cards.clone();
        for (i, card) in out.iter_mut().enumerate() {
            if let Some(samples) = &load {
                fill_load(card, samples);
            }
            card.own_used_mb = memory_of(card, &own);
            card.shared_used_mb = memory_of(card, &shared);
            card.temperature_celsius = q.heat.get(i).copied().flatten();
        }
        out
    }
}

/// The last reading of the processor's speed, in tenths of a percent of its
/// promised clock.
static SPEED: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);

/// How fast the processor runs now: 1.25 is a quarter above its promised clock.
pub fn cpu_speed() -> Option<f64> {
    Some(SPEED.load(std::sync::atomic::Ordering::Relaxed))
        .filter(|p| *p > 0)
        .map(|p| f64::from(p) / 1000.0)
}

#[cfg(target_os = "windows")]
pub use win::{base_clock_mhz, core_kinds, sample};

#[cfg(not(target_os = "windows"))]
pub fn sample() -> Vec<CardReading> {
    Vec::new()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn s(n: &str, v: f64) -> (String, f64) {
        (n.to_string(), v)
    }

    #[test]
    fn every_card_has_its_own_load() {
        let samples = [
            s(
                "pid_1_luid_0x00000000_0x0000C3D5_phys_0_eng_0_engtype_3D",
                20.0,
            ),
            s(
                "pid_2_luid_0x00000000_0x0000C3D5_phys_0_eng_0_engtype_3D",
                15.5,
            ),
            s(
                "pid_2_luid_0x00000000_0x0000C3D5_phys_0_eng_5_engtype_VideoDecode",
                30.0,
            ),
            s(
                "pid_4_luid_0x00000000_0x0000C3D5_phys_0_eng_0_engtype_3D",
                f64::NAN,
            ),
            s(
                "pid_3_luid_0x00000001_0x0000AAAA_phys_0_eng_0_engtype_Compute_0",
                3.0,
            ),
        ];
        let mut intel = CardReading {
            luids: vec![0xC3D5],
            ..Default::default()
        };
        fill_load(&mut intel, &samples);
        assert_eq!(intel.usage_pct, Some(35.5));
        assert_eq!(
            intel.engines,
            vec![
                EngineLoad {
                    kind: "3D".into(),
                    pct: 35.5
                },
                EngineLoad {
                    kind: "Video decode".into(),
                    pct: 30.0
                }
            ]
        );
        assert_eq!(intel.processes, vec![(2, 30.0), (1, 20.0)]);
        let mut nvidia = CardReading {
            luids: vec![0x1_0000_AAAA],
            ..Default::default()
        };
        fill_load(&mut nvidia, &samples);
        assert_eq!(nvidia.usage_pct, Some(3.0));
        // Asleep: no line at all, and that is zero, not the load of the other one.
        let mut asleep = CardReading {
            luids: vec![7],
            ..Default::default()
        };
        fill_load(&mut asleep, &samples);
        assert_eq!((asleep.usage_pct, asleep.engines.len()), (Some(0.0), 0));
    }

    #[test]
    fn never_above_a_hundred_and_memory_by_card() {
        let mut c = CardReading {
            luids: vec![0xA],
            ..Default::default()
        };
        fill_load(
            &mut c,
            &[
                s("pid_1_luid_0x0_0xA_phys_0_eng_0_engtype_3D", 60.0),
                s("pid_2_luid_0x0_0xA_phys_0_eng_0_engtype_3D", 70.0),
            ],
        );
        assert_eq!(c.usage_pct, Some(100.0));
        let m = [
            s("luid_0x00000000_0x0000000A_phys_0", 1_048_576.0 * 512.0),
            s("luid_0x00000000_0x0000000B_phys_0", 9e9),
        ];
        assert_eq!(memory_of(&c, &m), Some(512));
        assert_eq!(memory_of(&CardReading::default(), &m), None);
        assert_eq!(luid_of("something else"), None);
    }

    #[test]
    fn the_card_and_the_graphics_of_the_processor() {
        for m in [
            "Intel(R) UHD Graphics",
            "Intel(R) Iris(R) Xe Graphics",
            "Intel(R) Arc(TM) 140V GPU (16GB)",
            "Intel(R) Arc(TM) Graphics",
            "AMD Radeon(TM) Graphics",
            "AMD Radeon 780M Graphics",
            "AMD Radeon(TM) Vega 8 Graphics",
        ] {
            assert!(is_integrated("", m), "{m}");
        }
        for m in [
            "NVIDIA GeForce RTX 5050 Laptop GPU",
            "Intel(R) Arc(TM) A770 Graphics",
            "Intel(R) Arc(TM) B580 Graphics",
            "AMD Radeon RX 7600",
            "AMD Radeon RX 6700 XT",
        ] {
            assert!(!is_integrated("", m), "{m}");
        }
    }

    #[test]
    fn reading_twice_never_panics() {
        let _ = sample();
        std::thread::sleep(std::time::Duration::from_millis(120));
        for c in sample() {
            assert!(c.usage_pct.is_none_or(|v| (0.0..=100.0).contains(&v)));
        }
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn windows_answers_are_sane() {
        for c in win::sample() {
            assert!(!c.name.is_empty() && !c.luids.is_empty(), "{c:?}");
        }
        assert!(base_clock_mhz(4).is_none_or(|m| m >= 400));
        assert!(core_kinds().len() <= 256);
    }
}
