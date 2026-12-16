//! r43 - GPU load on Windows for every vendor.
//!
//! NEXUS could read the load of NVIDIA cards only (through `nvidia-smi`). Intel
//! and AMD graphics, which is most laptops, showed "Sensor Unavailable". Windows
//! 10 and later publish the counters Task Manager uses; they are read here with
//! the Performance Data Helper library, without starting any program.

use std::collections::HashMap;

#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct GpuLoad {
    pub usage_pct: f32,
    pub vram_used_mb: Option<u64>,
}

/// Task Manager's rule: add up the processes on each engine, then show the
/// busiest engine. Instances look like
/// `pid_4242_luid_0x00000000_0x0000C3D5_phys_0_eng_0_engtype_3D`.
pub fn busiest_engine(samples: &[(String, f64)]) -> Option<f32> {
    let mut engines: HashMap<&str, f64> = HashMap::new();
    for (name, value) in samples {
        if !value.is_finite() || *value < 0.0 {
            continue;
        }
        let engine = name.find("luid_").map(|i| &name[i..]).unwrap_or(name);
        *engines.entry(engine).or_default() += value;
    }
    engines
        .into_values()
        .fold(None, |best: Option<f64>, v| Some(best.map_or(v, |b| b.max(v))))
        .map(|v| ((v.clamp(0.0, 100.0) * 10.0).round() / 10.0) as f32)
}

#[cfg(target_os = "windows")]
mod pdh {
    use super::{busiest_engine, GpuLoad};
    use std::ffi::c_void;
    use std::sync::Mutex;

    type Handle = *mut c_void;

    #[link(name = "pdh")]
    extern "system" {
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
        warm: bool,
    }
    // The handles are used under the mutex below only.
    unsafe impl Send for Query {}

    enum State {
        Untried,
        Missing,
        Open(Query),
    }

    static STATE: Mutex<State> = Mutex::new(State::Untried);

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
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
            let speed = add(r"\Processor Information(_Total)\% Processor Performance");
            (load.is_some() || speed.is_some()).then_some(Query { query, load, speed, memory, warm: false })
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

    pub fn sample() -> Option<GpuLoad> {
        let mut state = STATE.lock().ok()?;
        if matches!(*state, State::Untried) {
            *state = open().map(State::Open).unwrap_or(State::Missing);
        }
        let State::Open(q) = &mut *state else { return None };
        if unsafe { PdhCollectQueryData(q.query) } != 0 {
            return None;
        }
        // A load is a difference: the first reading has nothing to compare with.
        if !q.warm {
            q.warm = true;
            return None;
        }
        if let Some(v) = q.speed.and_then(read).and_then(|v| v.first().map(|(_, v)| *v)).filter(|v| *v > 1.0 && *v < 1000.0) {
            super::SPEED.store(v.round() as u32, std::sync::atomic::Ordering::Relaxed);
        }
        let usage_pct = busiest_engine(&read(q.load?)?)?;
        let vram_used_mb = q
            .memory
            .and_then(read)
            .and_then(|m| m.into_iter().map(|(_, v)| v).fold(None, |a: Option<f64>, v| Some(a.map_or(v, |x| x.max(v)))))
            .filter(|b| *b > 0.0)
            .map(|b| (b / 1_048_576.0) as u64);
        Some(GpuLoad { usage_pct, vram_used_mb })
    }
}

/// The last reading of the processor's speed, in percent of its promised clock.
static SPEED: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);

/// How fast the processor runs now: 1.25 is a quarter above its promised clock.
pub fn cpu_speed() -> Option<f64> {
    Some(SPEED.load(std::sync::atomic::Ordering::Relaxed)).filter(|p| *p > 0).map(|p| f64::from(p) / 100.0)
}

#[cfg(target_os = "windows")]
pub fn sample() -> Option<GpuLoad> {
    pdh::sample()
}

#[cfg(not(target_os = "windows"))]
pub fn sample() -> Option<GpuLoad> {
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn processes_add_up_per_engine_and_the_busiest_one_counts() {
        let s = |n: &str, v: f64| (n.to_string(), v);
        let got = busiest_engine(&[
            s("pid_1_luid_0x0_0xC3D5_phys_0_eng_0_engtype_3D", 20.0),
            s("pid_2_luid_0x0_0xC3D5_phys_0_eng_0_engtype_3D", 15.5),
            s("pid_2_luid_0x0_0xC3D5_phys_0_eng_5_engtype_VideoDecode", 30.0),
            s("pid_3_luid_0x0_0xAAAA_phys_0_eng_0_engtype_3D", 3.0),
            s("pid_4_luid_0x0_0xC3D5_phys_0_eng_0_engtype_3D", f64::NAN),
        ]);
        assert_eq!(got, Some(35.5));
        assert_eq!(busiest_engine(&[]), None);
        assert_eq!(busiest_engine(&[s("luid_a", 60.0), s("luid_a", 70.0)]), Some(100.0));
    }

    #[test]
    fn reading_twice_never_panics() {
        let _ = sample();
        std::thread::sleep(std::time::Duration::from_millis(120));
        if let Some(l) = sample() {
            assert!((0.0..=100.0).contains(&l.usage_pct));
        }
    }
}
