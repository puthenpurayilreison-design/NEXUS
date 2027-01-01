//! PC Analyzer: processor, memory, disks, graphics cards and temperatures, the programs
//! that start with the computer, and the speed test.

use crate::db::Database;
use crate::error::{NexusError, NexusResult};
use crate::readings::{self, MemoryModule};
use chrono::{DateTime, Local, TimeZone, Utc};
use rusqlite::params;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
#[cfg(target_os = "windows")]
use std::collections::HashMap;
use std::collections::VecDeque;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Instant;
use uuid::Uuid;

#[cfg(not(target_os = "windows"))]
use sysinfo::{Components, DiskKind, Disks, Networks, System};

/// Four to five minutes at one reading every two seconds.
const MAX_HISTORY_SAMPLES: usize = 150;
const MIN_SAMPLE_GAP: std::time::Duration = std::time::Duration::from_millis(700);

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CpuTelemetry {
    pub model: String,
    pub vendor: String,
    pub architecture: String,
    pub physical_cores: Option<usize>,
    pub logical_cores: usize,
    pub frequency_mhz: u64,
    pub max_frequency_mhz: Option<u64>,
    /// What the maker promises under full load.
    #[serde(default)]
    pub base_frequency_mhz: Option<u64>,
    pub l1_cache_kb: Option<u64>,
    pub l2_cache_kb: Option<u64>,
    pub l3_cache_kb: Option<u64>,
    pub stepping_info: Option<String>,
    pub instruction_sets: Vec<String>,
    pub global_usage_pct: f32,
    pub per_core_usage_pct: Vec<f32>,
    /// For every logical processor, whether its core is an economical one.
    /// Empty where all cores are the same.
    #[serde(default)]
    pub efficient: Vec<bool>,
    pub temperature_celsius: Option<f32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GpuAdapterDetail {
    pub index: usize,
    pub model: String,
    pub vendor: String,
    pub driver_version: Option<String>,
    pub driver_date: Option<String>,
    pub vram_total_mb: Option<u64>,
    pub vram_used_mb: Option<u64>,
    pub usage_pct: Option<f32>,
    pub temperature_celsius: Option<f32>,
    pub bus_info: Option<String>,
    /// Part of the processor, not a card of its own.
    #[serde(default)]
    pub integrated: bool,
    /// Computer memory it may borrow, and how much of it is in use.
    #[serde(default)]
    pub shared_total_mb: Option<u64>,
    #[serde(default)]
    pub shared_used_mb: Option<u64>,
    #[serde(default)]
    pub engines: Vec<crate::gpu_counter::EngineLoad>,
    /// Programs that use it now, the busiest first.
    #[serde(default)]
    pub programs: Vec<crate::gpu_counter::EngineLoad>,
    #[serde(skip)]
    pub processes: Vec<(u32, f32)>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GpuTelemetry {
    pub detected: bool,
    pub model: Option<String>,
    pub vendor: Option<String>,
    pub driver_version: Option<String>,
    pub driver_date: Option<String>,
    pub usage_pct: Option<f32>,
    pub temperature_celsius: Option<f32>,
    pub vram_total_mb: Option<u64>,
    pub vram_used_mb: Option<u64>,
    pub adapters: Vec<GpuAdapterDetail>,
    pub note: String,
}

impl GpuTelemetry {
    fn nothing(note: &str) -> Self {
        Self {
            detected: false,
            model: None,
            vendor: None,
            driver_version: None,
            driver_date: None,
            usage_pct: None,
            temperature_celsius: None,
            vram_total_mb: None,
            vram_used_mb: None,
            adapters: Vec::new(),
            note: note.into(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MemoryTelemetry {
    pub total_bytes: u64,
    pub used_bytes: u64,
    pub available_bytes: u64,
    pub cached_bytes: Option<u64>,
    pub usage_pct: f32,
    pub swap_total_bytes: u64,
    pub swap_used_bytes: u64,
    pub swap_free_bytes: u64,
    pub memory_type: Option<String>,
    pub speed_mts: Option<u32>,
    /// "2 of 4"
    pub slots_populated: Option<String>,
    #[serde(default)]
    pub modules: Vec<MemoryModule>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DriveInfo {
    pub name: String,
    pub mount_point: String,
    pub file_system: String,
    pub media_type: String,
    pub total_bytes: u64,
    pub available_bytes: u64,
    pub used_bytes: u64,
    pub usage_pct: f32,
    pub is_removable: bool,
    pub health_status: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MotherboardTelemetry {
    pub board_vendor: Option<String>,
    pub board_model: Option<String>,
    pub board_version: Option<String>,
    pub system_vendor: Option<String>,
    pub system_product: Option<String>,
    pub chassis_type: Option<String>,
    pub bios_vendor: Option<String>,
    pub bios_version: Option<String>,
    pub bios_release_date: Option<String>,
    pub firmware_mode: Option<String>,
    pub secure_boot: Option<String>,
    pub note: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NetworkInterfaceStats {
    pub name: String,
    pub interface_type: String,
    /// The card itself, when the name is only what the system calls it.
    #[serde(default)]
    pub model: Option<String>,
    pub oper_state: String,
    pub mac_address: Option<String>,
    pub ip_addresses: Vec<String>,
    pub link_speed_mbps: Option<u64>,
    pub mtu: Option<u64>,
    pub is_loopback: bool,
    pub total_rx_bytes: u64,
    pub total_tx_bytes: u64,
    pub rx_bytes_per_sec: u64,
    pub tx_bytes_per_sec: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BatteryTelemetry {
    pub available: bool,
    pub charge_pct: Option<f32>,
    pub status: Option<String>,
    pub health_pct: Option<f32>,
    pub note: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SystemSpecs {
    pub os_name: String,
    pub os_version: String,
    pub long_os_version: String,
    pub kernel_version: String,
    pub hostname: String,
    pub arch: String,
    pub uptime_secs: u64,
    pub boot_time_utc: Option<String>,
    pub timezone: String,
    pub logical_cpus: usize,
    pub process_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProcessSummary {
    pub pid: u32,
    pub name: String,
    /// Share of the whole processor, like in the Task Manager.
    pub cpu_pct: f32,
    pub memory_bytes: u64,
    /// How many processes of this program run.
    #[serde(default)]
    pub count: u32,
    /// Its window does not answer any more.
    #[serde(default)]
    pub stuck: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TelemetryPoint {
    pub timestamp_ms: i64,
    pub cpu_pct: f32,
    pub ram_pct: f32,
    pub gpu_pct: Option<f32>,
    /// Every card, in the order of `gpu.adapters`.
    #[serde(default)]
    pub gpus: Vec<Option<f32>>,
    pub rx_bps: u64,
    pub tx_bps: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FullSystemSnapshot {
    pub captured_at: String,
    pub cpu: CpuTelemetry,
    pub gpu: GpuTelemetry,
    pub memory: MemoryTelemetry,
    pub drives: Vec<DriveInfo>,
    pub motherboard: MotherboardTelemetry,
    pub networks: Vec<NetworkInterfaceStats>,
    pub total_rx_bps: u64,
    pub total_tx_bps: u64,
    pub battery: BatteryTelemetry,
    pub specs: SystemSpecs,
    pub top_processes: Vec<ProcessSummary>,
    pub history: Vec<TelemetryPoint>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StartupAppEntry {
    pub id: String,
    pub name: String,
    pub command: String,
    pub location: String,
    pub enabled: bool,
    pub user_modifiable: bool,
    /// The program it would start is not there any more.
    pub missing: bool,
}

/// The program at the start of a command line, with or without quotes and with
/// spaces in its path.
fn program_in(command: &str) -> Option<PathBuf> {
    let command = command.trim();
    if let Some(rest) = command.strip_prefix('"') {
        return Some(PathBuf::from(rest.split('"').next()?));
    }
    let whole = PathBuf::from(command);
    if whole.is_file() {
        return Some(whole);
    }
    let cuts = command
        .match_indices(' ')
        .map(|(i, _)| i)
        .chain([command.len()]);
    let mut first = None;
    for i in cuts {
        let p = PathBuf::from(&command[..i]);
        if p.is_file() || p.extension().is_some_and(|e| e.eq_ignore_ascii_case("exe")) {
            return Some(p);
        }
        first.get_or_insert(p);
    }
    first
}

/// `%ProgramFiles%\App\app.exe` with what each name stands for, or nothing when one is not known. What was put in is not read
/// again: a variable that names itself (`PATH=%PATH%;C:\Tools`, written by hand) went on for ever.
fn opened(command: &str, value: impl Fn(&str) -> Option<String>) -> Option<String> {
    let (mut out, mut rest) = (String::new(), command);
    while let Some((before, more)) = rest.split_once('%') {
        let Some((name, after)) = more.split_once('%') else {
            break;
        };
        out.push_str(before);
        out.push_str(&value(name)?);
        rest = after;
    }
    Some(out + rest)
}

/// For Virus Total: the line with its variables opened, and the program it starts.
pub(crate) fn line_opened(line: &str) -> String {
    opened(line, |name| std::env::var(name).ok()).unwrap_or_else(|| line.to_string())
}
pub(crate) fn program_of_line(line: &str) -> Option<PathBuf> {
    program_in(line)
}

/// Only a full path that leads nowhere counts: for anything else the system
/// looks in more places than NEXUS.
fn leads_nowhere(command: &str) -> bool {
    leads_nowhere_with(command, |name| std::env::var(name).ok())
}

fn leads_nowhere_with(command: &str, value: impl Fn(&str) -> Option<String>) -> bool {
    opened(command, value)
        .and_then(|full| program_in(&full))
        .is_some_and(|p| p.is_absolute() && !p.exists())
}

// ============================================================================
// Performance Lab — Authentic Measured Hardware Benchmark Types
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CpuBenchmarkResult {
    pub single_thread_mops: f64,
    pub multi_thread_mops: f64,
    pub sha256_mb_per_sec: f64,
    pub scaling_ratio: f64,
    pub threads_used: usize,
    pub duration_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MemoryBenchmarkResult {
    pub sequential_gb_per_sec: f64,
    pub random_latency_ns: f64,
    pub working_set_mb: u64,
    pub duration_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StorageBenchmarkResult {
    pub seq_write_mb_per_sec: f64,
    pub seq_read_mb_per_sec: f64,
    pub random_4k_iops: f64,
    pub test_file_mb: u64,
    pub target_mount: String,
    pub duration_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GpuBenchmarkResult {
    pub supported: bool,
    pub renderer: Option<String>,
    pub vendor: Option<String>,
    pub is_software_rasterizer: bool,
    pub shader_mpixels_per_sec: Option<f64>,
    pub duration_ms: Option<u64>,
    pub note: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BenchmarkRunRecord {
    pub id: String,
    pub suite_mode: String,
    pub created_at: String,
    pub hostname: String,
    pub os_summary: String,
    pub cpu_model: String,
    pub logical_cores: usize,
    pub total_ram_bytes: u64,
    pub cpu: Option<CpuBenchmarkResult>,
    pub memory: Option<MemoryBenchmarkResult>,
    pub storage: Option<StorageBenchmarkResult>,
    pub gpu: Option<GpuBenchmarkResult>,
    pub total_duration_ms: u64,
    /// Results of another test cannot be compared with these.
    #[serde(default)]
    pub method: u32,
}

/// 2: longer runs, the drive itself instead of the memory, a real walk through
/// the memory.
const BENCHMARK_METHOD: u32 = 2;

// ============================================================================
// System Intelligence Diagnostics & PC DNA Report Types
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SystemDiagnosticFinding {
    pub id: String,
    pub category: String,
    pub severity: String, // "healthy" | "info" | "advisory" | "warning" | "critical"
    pub title: String,
    pub evidence: String,
    pub explanation: String,
    pub recommendation: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SystemDiagnosticsReport {
    pub generated_at: String,
    pub overall_status: String,
    pub healthy_count: usize,
    pub advisory_count: usize,
    pub warning_count: usize,
    pub critical_count: usize,
    pub findings: Vec<SystemDiagnosticFinding>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DnaReportExportResult {
    pub filename: String,
    pub output_path: String,
    pub format: String,
    pub size_bytes: u64,
    pub content: String,
    pub generated_at: String,
}

// ============================================================================
// Shared CPUID / Static Hardware Helpers
// ============================================================================

fn detect_cpu_instruction_sets() -> Vec<String> {
    #[allow(unused_mut)]
    let mut flags: Vec<String> = Vec::new();

    #[cfg(any(target_arch = "x86", target_arch = "x86_64"))]
    {
        if std::arch::is_x86_feature_detected!("sse4.2") {
            flags.push("SSE4.2".into());
        }
        if std::arch::is_x86_feature_detected!("avx") {
            flags.push("AVX".into());
        }
        if std::arch::is_x86_feature_detected!("avx2") {
            flags.push("AVX2".into());
        }
        if std::arch::is_x86_feature_detected!("avx512f") {
            flags.push("AVX-512F".into());
        }
        if std::arch::is_x86_feature_detected!("fma") {
            flags.push("FMA3".into());
        }
        if std::arch::is_x86_feature_detected!("aes") {
            flags.push("AES-NI".into());
        }
        if std::arch::is_x86_feature_detected!("sha") {
            flags.push("SHA".into());
        }
        if std::arch::is_x86_feature_detected!("bmi2") {
            flags.push("BMI2".into());
        }
    }

    #[cfg(target_os = "linux")]
    {
        if let Ok(cpuinfo) = std::fs::read_to_string("/proc/cpuinfo") {
            if let Some(line) = cpuinfo.lines().find(|l| l.starts_with("flags")) {
                let tokens: Vec<&str> = line.split_whitespace().collect();
                if tokens.contains(&"vmx") && !flags.iter().any(|f| f == "VT-x") {
                    flags.push("VT-x".into());
                }
                if tokens.contains(&"svm") && !flags.iter().any(|f| f == "AMD-V") {
                    flags.push("AMD-V".into());
                }
            }
        }
    }

    flags
}

#[cfg(not(target_os = "windows"))]
#[derive(Debug, Clone, Default)]
struct StaticCpuDetails {
    max_frequency_mhz: Option<u64>,
    base_frequency_mhz: Option<u64>,
    l1_cache_kb: Option<u64>,
    l2_cache_kb: Option<u64>,
    l3_cache_kb: Option<u64>,
    stepping_info: Option<String>,
    instruction_sets: Vec<String>,
}

#[cfg(not(target_os = "windows"))]
fn probe_linux_cpu_details() -> StaticCpuDetails {
    let mut details = StaticCpuDetails {
        instruction_sets: detect_cpu_instruction_sets(),
        ..Default::default()
    };

    details.base_frequency_mhz =
        std::fs::read_to_string("/sys/devices/system/cpu/cpu0/cpufreq/base_frequency")
            .ok()
            .and_then(|s| s.trim().parse::<u64>().ok())
            .map(|khz| khz / 1000);
    if let Ok(raw) =
        std::fs::read_to_string("/sys/devices/system/cpu/cpu0/cpufreq/cpuinfo_max_freq")
    {
        if let Ok(khz) = raw.trim().parse::<u64>() {
            if khz > 0 {
                details.max_frequency_mhz = Some(khz / 1000);
            }
        }
    }

    // Read cache hierarchy from sysfs (/sys/devices/system/cpu/cpu0/cache/index*)
    let mut l1_kb = 0u64;
    let mut l2_kb = 0u64;
    let mut l3_kb = 0u64;
    if let Ok(entries) = std::fs::read_dir("/sys/devices/system/cpu/cpu0/cache") {
        for ent in entries.flatten() {
            let p = ent.path();
            let level = std::fs::read_to_string(p.join("level"))
                .ok()
                .and_then(|s| s.trim().parse::<u8>().ok());
            let size_raw = std::fs::read_to_string(p.join("size"))
                .ok()
                .map(|s| s.trim().to_uppercase());
            if let (Some(lvl), Some(sz)) = (level, size_raw) {
                let kb = if let Some(num) = sz.strip_suffix('K') {
                    num.parse::<u64>().unwrap_or(0)
                } else if let Some(num) = sz.strip_suffix('M') {
                    num.parse::<u64>().unwrap_or(0) * 1024
                } else {
                    sz.parse::<u64>().unwrap_or(0)
                };
                match lvl {
                    1 => l1_kb += kb,
                    2 => l2_kb = l2_kb.max(kb),
                    3 => l3_kb = l3_kb.max(kb),
                    _ => {}
                }
            }
        }
    }
    if l1_kb > 0 {
        details.l1_cache_kb = Some(l1_kb);
    }
    if l2_kb > 0 {
        details.l2_cache_kb = Some(l2_kb);
    }
    if l3_kb > 0 {
        details.l3_cache_kb = Some(l3_kb);
    }

    if let Ok(cpuinfo) = std::fs::read_to_string("/proc/cpuinfo") {
        let mut fam = None;
        let mut model = None;
        let mut stepping = None;
        for line in cpuinfo.lines() {
            if let Some((k, v)) = line.split_once(':') {
                let key = k.trim();
                let val = v.trim();
                if key == "cpu family" && fam.is_none() {
                    fam = Some(val.to_string());
                } else if key == "model" && model.is_none() {
                    model = Some(val.to_string());
                } else if key == "stepping" && stepping.is_none() {
                    stepping = Some(val.to_string());
                } else if key == "cache size" && details.l3_cache_kb.is_none() {
                    if let Some(num) = val.strip_suffix(" KB") {
                        details.l3_cache_kb = num.trim().parse::<u64>().ok();
                    }
                }
            }
        }
        if fam.is_some() || model.is_some() {
            details.stepping_info = Some(format!(
                "Family {} • Model {} • Stepping {}",
                fam.unwrap_or_else(|| "?".into()),
                model.unwrap_or_else(|| "?".into()),
                stepping.unwrap_or_else(|| "?".into())
            ));
        }
    }

    details
}

#[cfg(not(target_os = "windows"))]
fn read_dmi_field(name: &str) -> Option<String> {
    let p = Path::new("/sys/class/dmi/id").join(name);
    let val = std::fs::read_to_string(p).ok()?;
    let trimmed = val.trim();
    if trimmed.is_empty()
        || trimmed.eq_ignore_ascii_case("to be filled by o.e.m.")
        || trimmed.eq_ignore_ascii_case("default string")
        || trimmed.eq_ignore_ascii_case("none")
        || trimmed.eq_ignore_ascii_case("not specified")
    {
        return None;
    }
    Some(trimmed.to_string())
}

#[cfg(not(target_os = "windows"))]
fn probe_linux_motherboard() -> MotherboardTelemetry {
    let board_vendor = read_dmi_field("board_vendor");
    let board_model = read_dmi_field("board_name");
    let board_version = read_dmi_field("board_version");
    let system_vendor = read_dmi_field("sys_vendor");
    let system_product = read_dmi_field("product_name");
    let bios_vendor = read_dmi_field("bios_vendor");
    let bios_version = read_dmi_field("bios_version");
    let bios_release_date = read_dmi_field("bios_date");

    let chassis_type = read_dmi_field("chassis_type").map(|code| match code.as_str() {
        "3" => "Desktop".into(),
        "4" => "Low Profile Desktop".into(),
        "6" => "Mini Tower".into(),
        "7" => "Tower".into(),
        "8" => "Portable".into(),
        "9" => "Laptop".into(),
        "10" => "Notebook".into(),
        "14" => "Sub-Notebook".into(),
        "17" => "Main Server Chassis".into(),
        "23" => "Rack Mount Chassis".into(),
        "30" => "Tablet".into(),
        "31" => "Convertible".into(),
        "32" => "Detachable".into(),
        other => format!("SMBIOS Type {}", other),
    });

    let firmware_mode = if Path::new("/sys/firmware/efi").exists() {
        Some("UEFI".into())
    } else {
        Some("BIOS / Virtualized Firmware".into())
    };

    let mut secure_boot = None;
    if let Ok(entries) = std::fs::read_dir("/sys/firmware/efi/efivars") {
        for ent in entries.flatten() {
            if ent.file_name().to_string_lossy().starts_with("SecureBoot-") {
                if let Ok(bytes) = std::fs::read(ent.path()) {
                    if let Some(&last) = bytes.last() {
                        secure_boot = Some(if last == 1 {
                            "Enabled".into()
                        } else {
                            "Disabled".into()
                        });
                    }
                }
                break;
            }
        }
    }

    let any_dmi = board_vendor.is_some()
        || board_model.is_some()
        || system_vendor.is_some()
        || bios_version.is_some();

    MotherboardTelemetry {
        board_vendor,
        board_model,
        board_version,
        system_vendor,
        system_product,
        chassis_type,
        bios_vendor,
        bios_version,
        bios_release_date,
        firmware_mode,
        secure_boot,
        note: if any_dmi {
            "Read directly from Linux SMBIOS / sysfs DMI tables.".into()
        } else {
            "SMBIOS / DMI tables are restricted or unpopulated in this environment.".into()
        },
    }
}

#[cfg(not(target_os = "windows"))]
fn read_linux_cached_memory_bytes() -> Option<u64> {
    let meminfo = std::fs::read_to_string("/proc/meminfo").ok()?;
    let mut cached_kb = 0u64;
    let mut buffers_kb = 0u64;
    let mut found = false;
    for line in meminfo.lines() {
        if let Some(rest) = line.strip_prefix("Cached:") {
            if let Some(tok) = rest.split_whitespace().next() {
                if let Ok(v) = tok.parse::<u64>() {
                    cached_kb = v;
                    found = true;
                }
            }
        } else if let Some(rest) = line.strip_prefix("Buffers:") {
            if let Some(tok) = rest.split_whitespace().next() {
                if let Ok(v) = tok.parse::<u64>() {
                    buffers_kb = v;
                    found = true;
                }
            }
        }
    }
    if found {
        Some((cached_kb + buffers_kb) * 1024)
    } else {
        None
    }
}

// ============================================================================
// Pure Win32 Direct FFI Telemetry Engine (Zero PowerShell/WMI Cold-Start Lag!)
// ============================================================================
/// The network cards as they are now, for who only wants to know their addresses (`nearby.rs`).
#[cfg(target_os = "windows")]
pub(crate) fn networks_now() -> Vec<NetworkInterfaceStats> {
    win32_ffi::read_networks(&mut HashMap::new(), 1.0).0
}

#[cfg(target_os = "windows")]
pub(crate) mod win32_ffi {
    use super::*;
    use std::ffi::OsString;
    use std::os::windows::ffi::{OsStrExt, OsStringExt};

    #[repr(C)]
    #[derive(Copy, Clone, Default)]
    pub struct FileTime {
        pub dw_low_date_time: u32,
        pub dw_high_date_time: u32,
    }

    #[repr(C)]
    struct MemoryStatusEx {
        dw_length: u32,
        dw_memory_load: u32,
        ull_total_phys: u64,
        ull_avail_phys: u64,
        ull_total_page_file: u64,
        ull_avail_page_file: u64,
        ull_total_virtual: u64,
        ull_avail_virtual: u64,
        ull_avail_extended_virtual: u64,
    }

    #[repr(C)]
    struct SystemInfo {
        w_processor_architecture: u16,
        w_reserved: u16,
        dw_page_size: u32,
        lp_minimum_application_address: *mut core::ffi::c_void,
        lp_maximum_application_address: *mut core::ffi::c_void,
        dw_active_processor_mask: usize,
        dw_number_of_processors: u32,
        dw_processor_type: u32,
        dw_allocation_granularity: u32,
        w_processor_level: u16,
        w_processor_revision: u16,
    }

    #[repr(C)]
    #[derive(Copy, Clone, Default)]
    pub struct SystemProcessorPerformanceInformation {
        pub idle_time: i64,
        pub kernel_time: i64,
        pub user_time: i64,
        pub dpc_time: i64,
        pub interrupt_time: i64,
        pub interrupt_count: u32,
    }

    #[repr(C)]
    struct SystemPowerStatus {
        ac_line_status: u8,
        battery_flag: u8,
        battery_life_percent: u8,
        system_status_flag: u8,
        battery_life_time: u32,
        battery_full_life_time: u32,
    }

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetSystemTimes(
            lp_idle_time: *mut FileTime,
            lp_kernel_time: *mut FileTime,
            lp_user_time: *mut FileTime,
        ) -> i32;
        fn GlobalMemoryStatusEx(lp_buffer: *mut MemoryStatusEx) -> i32;
        fn GetSystemInfo(lp_system_info: *mut SystemInfo);
        pub fn GetTickCount64() -> u64;
        fn GetLogicalDrives() -> u32;
        fn GetDriveTypeW(lp_root_path_name: *const u16) -> u32;
        fn GetDiskFreeSpaceExW(
            lp_directory_name: *const u16,
            lp_free_bytes_available_to_caller: *mut u64,
            lp_total_number_of_bytes: *mut u64,
            lp_total_number_of_free_bytes: *mut u64,
        ) -> i32;
        fn GetVolumeInformationW(
            lp_root_path_name: *const u16,
            lp_volume_name_buffer: *mut u16,
            n_volume_name_size: u32,
            lp_volume_serial_number: *mut u32,
            lp_maximum_component_length: *mut u32,
            lp_file_system_flags: *mut u32,
            lp_file_system_name_buffer: *mut u16,
            n_file_system_name_size: u32,
        ) -> i32;
        fn GetSystemPowerStatus(lp_system_power_status: *mut SystemPowerStatus) -> i32;
        fn CreateFileW(
            name: *const u16,
            access: u32,
            share: u32,
            security: *const core::ffi::c_void,
            how: u32,
            flags: u32,
            template: isize,
        ) -> isize;
        fn DeviceIoControl(
            device: isize,
            code: u32,
            input: *const core::ffi::c_void,
            input_len: u32,
            output: *mut core::ffi::c_void,
            output_len: u32,
            returned: *mut u32,
            overlapped: *mut core::ffi::c_void,
        ) -> i32;
        fn CloseHandle(h_object: isize) -> i32;
    }

    #[link(name = "ntdll")]
    unsafe extern "system" {
        fn NtQuerySystemInformation(
            system_information_class: u32,
            system_information: *mut core::ffi::c_void,
            system_information_length: u32,
            return_length: *mut u32,
        ) -> i32;
    }

    #[link(name = "advapi32")]
    unsafe extern "system" {
        fn RegOpenKeyExW(
            h_key: usize,
            lp_sub_key: *const u16,
            ul_options: u32,
            sam_desired: u32,
            phk_result: *mut usize,
        ) -> i32;
        fn RegQueryValueExW(
            h_key: usize,
            lp_value_name: *const u16,
            lp_reserved: *const u32,
            lp_type: *mut u32,
            lp_data: *mut u8,
            lpcb_data: *mut u32,
        ) -> i32;
        fn RegEnumValueW(
            h_key: usize,
            dw_index: u32,
            lp_value_name: *mut u16,
            lpcch_value_name: *mut u32,
            lp_reserved: *const u32,
            lp_type: *mut u32,
            lp_data: *mut u8,
            lpcb_data: *mut u32,
        ) -> i32;
        fn RegCloseKey(h_key: usize) -> i32;
    }

    const HKEY_CURRENT_USER: usize = 0x80000001;
    const HKEY_LOCAL_MACHINE: usize = 0x80000002;
    const KEY_READ: u32 = 0x20019;
    const REG_SZ: u32 = 1;
    const REG_EXPAND_SZ: u32 = 2;
    const REG_BINARY: u32 = 3;
    const REG_DWORD: u32 = 4;
    const REG_QWORD: u32 = 11;

    fn to_wide(s: &str) -> Vec<u16> {
        std::ffi::OsStr::new(s)
            .encode_wide()
            .chain(std::iter::once(0))
            .collect()
    }

    fn from_wide_nul(buf: &[u16]) -> String {
        let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
        OsString::from_wide(&buf[..len])
            .to_string_lossy()
            .trim()
            .to_string()
    }

    fn ft_to_u64(ft: FileTime) -> u64 {
        ((ft.dw_high_date_time as u64) << 32) | (ft.dw_low_date_time as u64)
    }

    pub fn read_cpu_times() -> (u64, u64) {
        let mut idle = FileTime::default();
        let mut kernel = FileTime::default();
        let mut user = FileTime::default();
        let ok = unsafe { GetSystemTimes(&mut idle, &mut kernel, &mut user) };
        if ok == 0 {
            return (0, 0);
        }
        let idle_u = ft_to_u64(idle);
        let total_u = ft_to_u64(kernel).saturating_add(ft_to_u64(user));
        (idle_u, total_u)
    }

    pub fn read_per_core_times(core_count: usize) -> Vec<(u64, u64)> {
        let count = core_count.max(1);
        let mut infos = vec![SystemProcessorPerformanceInformation::default(); count];
        let byte_len =
            (count * std::mem::size_of::<SystemProcessorPerformanceInformation>()) as u32;
        let mut ret_len = 0u32;
        // SystemProcessorPerformanceInformation = 8
        let status = unsafe {
            NtQuerySystemInformation(
                8,
                infos.as_mut_ptr() as *mut core::ffi::c_void,
                byte_len,
                &mut ret_len,
            )
        };
        if status != 0 {
            return Vec::new();
        }
        infos
            .into_iter()
            .map(|inf| {
                let idle = inf.idle_time.max(0) as u64;
                let total =
                    (inf.kernel_time.max(0) as u64).saturating_add(inf.user_time.max(0) as u64);
                (idle, total)
            })
            .collect()
    }

    pub fn logical_core_count() -> usize {
        unsafe {
            let mut info: SystemInfo = std::mem::zeroed();
            GetSystemInfo(&mut info);
            (info.dw_number_of_processors as usize).max(1)
        }
    }

    pub fn read_memory() -> MemoryTelemetry {
        unsafe {
            let mut mem: MemoryStatusEx = std::mem::zeroed();
            mem.dw_length = std::mem::size_of::<MemoryStatusEx>() as u32;
            if GlobalMemoryStatusEx(&mut mem) == 0 {
                return MemoryTelemetry {
                    total_bytes: 0,
                    used_bytes: 0,
                    available_bytes: 0,
                    cached_bytes: None,
                    usage_pct: 0.0,
                    swap_total_bytes: 0,
                    swap_used_bytes: 0,
                    swap_free_bytes: 0,
                    memory_type: None,
                    speed_mts: None,
                    slots_populated: None,
                    modules: Vec::new(),
                };
            }
            let total = mem.ull_total_phys;
            let avail = mem.ull_avail_phys;
            let used = total.saturating_sub(avail);
            let pct = if total > 0 {
                ((used as f64 / total as f64) * 1000.0).round() as f32 / 10.0
            } else {
                0.0
            };
            let swap_total = mem.ull_total_page_file.saturating_sub(total);
            let swap_avail = mem.ull_avail_page_file.saturating_sub(avail);
            let swap_used = swap_total.saturating_sub(swap_avail);
            MemoryTelemetry {
                total_bytes: total,
                used_bytes: used,
                available_bytes: avail,
                cached_bytes: None,
                usage_pct: pct,
                swap_total_bytes: swap_total,
                swap_used_bytes: swap_used,
                swap_free_bytes: swap_avail,
                memory_type: None,
                speed_mts: None,
                slots_populated: None,
                modules: Vec::new(),
            }
        }
    }

    /// Whether a drive has moving parts: the answer of the drive itself to the
    /// question Windows asks before it defragments. Needs no special rights.
    fn spins(letter: char) -> Option<bool> {
        const SHARE_READ_WRITE: u32 = 0x3;
        const OPEN_EXISTING: u32 = 3;
        const IOCTL_STORAGE_QUERY_PROPERTY: u32 = 0x002D_1400;
        const SEEK_PENALTY_PROPERTY: u32 = 7;
        let path = to_wide(&format!(r"\\.\{letter}:"));
        let query = [SEEK_PENALTY_PROPERTY, 0, 0];
        let mut answer = [0u32; 3];
        let mut got = 0u32;
        unsafe {
            let drive = CreateFileW(
                path.as_ptr(),
                0,
                SHARE_READ_WRITE,
                std::ptr::null(),
                OPEN_EXISTING,
                0,
                0,
            );
            if drive == -1 || drive == 0 {
                return None;
            }
            let ok = DeviceIoControl(
                drive,
                IOCTL_STORAGE_QUERY_PROPERTY,
                query.as_ptr().cast(),
                12,
                answer.as_mut_ptr().cast(),
                12,
                &mut got,
                std::ptr::null_mut(),
            );
            CloseHandle(drive);
            (ok != 0 && got >= 9).then_some(answer[2] & 0xFF != 0)
        }
    }

    pub fn read_drives() -> Vec<DriveInfo> {
        let mut drives = Vec::new();
        let mask = unsafe { GetLogicalDrives() };
        for bit in 0..26u32 {
            if (mask & (1 << bit)) == 0 {
                continue;
            }
            let letter = (b'A' + bit as u8) as char;
            let root = format!("{}:\\", letter);
            let root_w = to_wide(&root);
            let dtype = unsafe { GetDriveTypeW(root_w.as_ptr()) };
            if dtype != 2 && dtype != 3 && dtype != 4 {
                continue;
            }
            let mut avail = 0u64;
            let mut total = 0u64;
            let mut free_total = 0u64;
            let ok_space = unsafe {
                GetDiskFreeSpaceExW(root_w.as_ptr(), &mut avail, &mut total, &mut free_total)
            };
            if ok_space == 0 || total == 0 {
                continue;
            }
            let mut vol_buf = [0u16; 261];
            let mut fs_buf = [0u16; 261];
            let ok_vol = unsafe {
                GetVolumeInformationW(
                    root_w.as_ptr(),
                    vol_buf.as_mut_ptr(),
                    vol_buf.len() as u32,
                    std::ptr::null_mut(),
                    std::ptr::null_mut(),
                    std::ptr::null_mut(),
                    fs_buf.as_mut_ptr(),
                    fs_buf.len() as u32,
                )
            };
            let vol_name = if ok_vol != 0 {
                let s = from_wide_nul(&vol_buf);
                if s.is_empty() {
                    format!("Drive {letter}")
                } else {
                    s
                }
            } else {
                format!("Drive {letter}")
            };
            let fs_name = if ok_vol != 0 {
                from_wide_nul(&fs_buf)
            } else {
                String::new()
            };
            let used = total.saturating_sub(avail);
            let pct = ((used as f64 / total as f64) * 1000.0).round() as f32 / 10.0;
            let media_type = match (dtype, spins(letter)) {
                (2, _) => "Removable",
                (4, _) => "Network",
                (_, Some(false)) => "SSD",
                (_, Some(true)) => "Hard disk",
                _ => "",
            }
            .to_string();

            drives.push(DriveInfo {
                name: vol_name,
                mount_point: root,
                file_system: fs_name,
                media_type,
                total_bytes: total,
                available_bytes: avail,
                used_bytes: used,
                usage_pct: pct,
                is_removable: dtype == 2,
                health_status: None,
            });
        }
        drives
    }

    /// Every network card, and what went through the real ones since last time.
    pub fn read_networks(
        prev: &mut HashMap<u32, (u64, u64)>,
        dt_secs: f64,
    ) -> (Vec<NetworkInterfaceStats>, u64, u64) {
        let cards = readings::network_cards();
        let mut addresses = readings::addresses();
        // A tunnel carries what the card below it carries again. Only where no
        // card calls itself real, as in some virtual machines, all count.
        let any_real = cards.iter().any(|c| c.hardware && c.up);
        let (mut list, mut rx_all, mut tx_all) = (Vec::new(), 0, 0);
        for c in cards {
            let speed =
                |now: u64, before: u64| (now.saturating_sub(before) as f64 / dt_secs) as u64;
            let (rx, tx) = prev
                .get(&c.index)
                .map_or((0, 0), |(r, t)| (speed(c.received, *r), speed(c.sent, *t)));
            prev.insert(c.index, (c.received, c.sent));
            if c.hardware || !any_real {
                rx_all += rx;
                tx_all += tx;
            }
            if !c.up && !c.hardware {
                continue;
            }
            list.push(NetworkInterfaceStats {
                interface_type: match c.kind {
                    6 => "Ethernet",
                    71 => "Wi-Fi",
                    53 | 131 => "Virtual",
                    243 | 244 => "Mobile",
                    _ => "Network",
                }
                .into(),
                oper_state: if c.up { "Up" } else { "Down" }.into(),
                ip_addresses: addresses.remove(&c.index).unwrap_or_default(),
                model: (!c.description.is_empty() && c.description != c.alias)
                    .then(|| c.description.clone()),
                name: if c.alias.is_empty() {
                    c.description
                } else {
                    c.alias
                },
                mac_address: c.mac,
                link_speed_mbps: c.mbps.filter(|_| c.up),
                mtu: (c.mtu > 0).then_some(u64::from(c.mtu)),
                is_loopback: false,
                total_rx_bytes: c.received,
                total_tx_bytes: c.sent,
                rx_bytes_per_sec: rx,
                tx_bytes_per_sec: tx,
            });
        }
        list.sort_by_key(|n| (n.oper_state != "Up", n.interface_type == "Virtual"));
        (list, rx_all, tx_all)
    }

    pub fn read_battery_fast() -> Option<BatteryTelemetry> {
        unsafe {
            let mut st: SystemPowerStatus = std::mem::zeroed();
            if GetSystemPowerStatus(&mut st) == 0 {
                return None;
            }
            if st.battery_flag == 128 || st.battery_flag == 255 {
                return Some(BatteryTelemetry {
                    available: false,
                    charge_pct: None,
                    status: None,
                    health_pct: None,
                    note: String::new(),
                });
            }
            let charge = if st.battery_life_percent <= 100 {
                Some(st.battery_life_percent as f32)
            } else {
                None
            };
            let status = match st.ac_line_status {
                1 => Some(if (st.battery_flag & 8) != 0 {
                    "Charging".into()
                } else {
                    "Plugged in".into()
                }),
                0 => Some("On battery".into()),
                _ => None,
            };
            Some(BatteryTelemetry {
                available: true,
                charge_pct: charge,
                status,
                health_pct: None,
                note: String::new(),
            })
        }
    }

    /// The busiest programs. Processor time is what each one used since the
    /// last look; the old reading answered 0 % for all of them.
    pub fn read_top_processes(
        prev: &mut (Option<Instant>, HashMap<u32, u64>),
        cores: usize,
    ) -> (Vec<ProcessSummary>, usize, HashMap<u32, String>) {
        let all = readings::processes();
        let room = prev.0.map_or(0.0, |t| {
            t.elapsed().as_secs_f64() * 10_000_000.0 * cores.max(1) as f64
        });
        let now: HashMap<u32, u64> = all.iter().map(|(pid, _, time, _)| (*pid, *time)).collect();
        let count = all.len();
        let stuck = crate::programs::stuck();
        let names = all
            .iter()
            .map(|(pid, name, ..)| (*pid, name.clone()))
            .collect();
        let list = all
            .into_iter()
            .map(|(pid, name, time, memory_bytes)| ProcessSummary {
                cpu_pct: prev
                    .1
                    .get(&pid)
                    .filter(|_| room > 0.0)
                    .map_or(0.0, |before| {
                        (time.saturating_sub(*before) as f64 / room * 100.0) as f32
                    }),
                stuck: stuck.contains(&pid),
                pid,
                name,
                memory_bytes,
                count: 1,
            })
            .collect();
        *prev = (Some(Instant::now()), now);
        (readings::by_program(list), count, names)
    }

    fn split_hive(full_key: &str) -> Option<(usize, &str)> {
        if let Some(sub) = full_key
            .strip_prefix("HKCU\\")
            .or_else(|| full_key.strip_prefix("HKEY_CURRENT_USER\\"))
        {
            Some((HKEY_CURRENT_USER, sub))
        } else if let Some(sub) = full_key
            .strip_prefix("HKLM\\")
            .or_else(|| full_key.strip_prefix("HKEY_LOCAL_MACHINE\\"))
        {
            Some((HKEY_LOCAL_MACHINE, sub))
        } else {
            None
        }
    }

    pub fn query_reg_value(full_key: &str, value_name: &str) -> Option<String> {
        let (hive, subkey) = split_hive(full_key)?;
        unsafe {
            let mut hkey: usize = 0;
            let sub_w = to_wide(subkey);
            if RegOpenKeyExW(hive, sub_w.as_ptr(), 0, KEY_READ, &mut hkey) != 0 {
                return None;
            }
            let val_w = to_wide(value_name);
            let mut vtype = 0u32;
            let mut size = 0u32;
            let st = RegQueryValueExW(
                hkey,
                val_w.as_ptr(),
                std::ptr::null(),
                &mut vtype,
                std::ptr::null_mut(),
                &mut size,
            );
            if st != 0 || size == 0 || size > 65536 {
                let _ = RegCloseKey(hkey);
                return None;
            }
            let mut buf = vec![0u8; size as usize];
            let st2 = RegQueryValueExW(
                hkey,
                val_w.as_ptr(),
                std::ptr::null(),
                &mut vtype,
                buf.as_mut_ptr(),
                &mut size,
            );
            let _ = RegCloseKey(hkey);
            if st2 != 0 {
                return None;
            }
            match vtype {
                REG_SZ | REG_EXPAND_SZ => {
                    let u16_len = (size as usize) / 2;
                    let wslice = std::slice::from_raw_parts(buf.as_ptr() as *const u16, u16_len);
                    let s = from_wide_nul(wslice);
                    if s.is_empty() { None } else { Some(s) }
                }
                REG_DWORD if size >= 4 => {
                    let n = u32::from_le_bytes([buf[0], buf[1], buf[2], buf[3]]);
                    Some(n.to_string())
                }
                REG_QWORD if size >= 8 => {
                    let n = u64::from_le_bytes([
                        buf[0], buf[1], buf[2], buf[3], buf[4], buf[5], buf[6], buf[7],
                    ]);
                    Some(n.to_string())
                }
                REG_BINARY if (4..8).contains(&size) => {
                    Some(u32::from_le_bytes([buf[0], buf[1], buf[2], buf[3]]).to_string())
                }
                REG_BINARY if size >= 8 => {
                    let n = u64::from_le_bytes([
                        buf[0], buf[1], buf[2], buf[3], buf[4], buf[5], buf[6], buf[7],
                    ]);
                    Some(n.to_string())
                }
                _ => None,
            }
        }
    }

    /// Every value of a key. The old readers stopped at the first one that did
    /// not fit, and everything after it was missing from the list.
    fn enum_reg_values(full_key: &str) -> Vec<(String, u32, Vec<u8>)> {
        const ERROR_MORE_DATA: i32 = 234;
        let mut out = Vec::new();
        let Some((hive, subkey)) = split_hive(full_key) else {
            return out;
        };
        let mut name = vec![0u16; 16_384];
        let mut data = vec![0u8; 4096];
        unsafe {
            let mut hkey: usize = 0;
            if RegOpenKeyExW(hive, to_wide(subkey).as_ptr(), 0, KEY_READ, &mut hkey) != 0 {
                return out;
            }
            let mut idx = 0u32;
            loop {
                let (mut name_len, mut data_len, mut kind) =
                    (name.len() as u32, data.len() as u32, 0u32);
                let st = RegEnumValueW(
                    hkey,
                    idx,
                    name.as_mut_ptr(),
                    &mut name_len,
                    std::ptr::null(),
                    &mut kind,
                    data.as_mut_ptr(),
                    &mut data_len,
                );
                if st == ERROR_MORE_DATA && data_len as usize > data.len() && data_len < 16 << 20 {
                    data.resize(data_len as usize, 0);
                    continue;
                }
                idx += 1;
                match st {
                    0 => out.push((
                        String::from_utf16_lossy(&name[..name_len as usize]),
                        kind,
                        data[..data_len as usize].to_vec(),
                    )),
                    ERROR_MORE_DATA => {}
                    _ => break,
                }
            }
            let _ = RegCloseKey(hkey);
        }
        out
    }

    pub fn enum_reg_string_values(full_key: &str) -> Vec<(String, String)> {
        enum_reg_values(full_key)
            .into_iter()
            .filter(|(_, kind, _)| *kind == REG_SZ || *kind == REG_EXPAND_SZ)
            .map(|(name, _, data)| {
                let wide: Vec<u16> = data
                    .chunks_exact(2)
                    .map(|b| u16::from_le_bytes([b[0], b[1]]))
                    .collect();
                (name, from_wide_nul(&wide))
            })
            .filter(|(name, value)| !name.is_empty() && !value.is_empty())
            .collect()
    }

    pub fn enum_reg_binary_first_byte(full_key: &str) -> HashMap<String, u8> {
        enum_reg_values(full_key)
            .into_iter()
            .filter(|(_, kind, data)| *kind == REG_BINARY && !data.is_empty())
            .map(|(name, _, data)| (name, data[0]))
            .collect()
    }

    pub fn probe_windows_motherboard() -> MotherboardTelemetry {
        let bios_key = r"HKLM\HARDWARE\DESCRIPTION\System\BIOS";
        let board_vendor = query_reg_value(bios_key, "BaseBoardManufacturer");
        let board_model = query_reg_value(bios_key, "BaseBoardProduct");
        let board_version = query_reg_value(bios_key, "BaseBoardVersion");
        let system_vendor = query_reg_value(bios_key, "SystemManufacturer");
        let system_product = query_reg_value(bios_key, "SystemProductName");
        let bios_vendor = query_reg_value(bios_key, "BIOSVendor");
        let bios_version = query_reg_value(bios_key, "BIOSVersion");
        let bios_release_date = query_reg_value(bios_key, "BIOSReleaseDate");

        let sb_key = r"HKLM\SYSTEM\CurrentControlSet\Control\SecureBoot\State";
        let secure_boot = query_reg_value(sb_key, "UEFISecureBootEnabled").map(|v| {
            if v == "1" {
                "Enabled".into()
            } else {
                "Disabled".into()
            }
        });
        let firmware_mode = readings::firmware_kind();

        MotherboardTelemetry {
            board_vendor,
            board_model,
            board_version,
            system_vendor,
            system_product,
            chassis_type: None,
            bios_vendor,
            bios_version,
            bios_release_date,
            firmware_mode,
            secure_boot,
            note: String::new(),
        }
    }
}

/// Adds what the firmware says about the memory sticks. They do not change
/// while the computer runs, so they are read once.
fn with_modules(mut m: MemoryTelemetry) -> MemoryTelemetry {
    static STICKS: std::sync::OnceLock<(Vec<MemoryModule>, usize)> = std::sync::OnceLock::new();
    let (sticks, places) =
        STICKS.get_or_init(|| readings::memory_modules(&readings::firmware_table()));
    let shared = |of: &dyn Fn(&MemoryModule) -> Option<String>| {
        let first = of(sticks.first()?)?;
        sticks
            .iter()
            .all(|s| of(s).as_deref() == Some(&first))
            .then_some(first)
    };
    m.memory_type = shared(&|s| s.kind.clone());
    m.speed_mts = sticks.iter().filter_map(|s| s.speed_mts).min();
    m.slots_populated =
        (*places > 0 && !sticks.is_empty()).then(|| format!("{} of {places}", sticks.len()));
    m.modules = sticks.clone();
    m
}

#[cfg(target_os = "windows")]
struct AnalyzerState {
    prev_cpu_idle: u64,
    prev_cpu_total: u64,
    prev_per_core: Vec<(u64, u64)>,
    prev_net_totals: HashMap<u32, (u64, u64)>,
    prev_programs: (Option<Instant>, HashMap<u32, u64>),
    cpu_layout: (Option<usize>, [Option<u64>; 3]),
    last_net_sample: Instant,
    history: VecDeque<TelemetryPoint>,
    cached_gpu: Option<(Instant, GpuTelemetry)>,
    last_overview: Option<(Instant, FullSystemSnapshot)>,
    cpu_model: String,
    cpu_vendor: String,
    cpu_mhz: u64,
    cpu_efficient: Vec<bool>,
    cpu_stepping: Option<String>,
    cpu_flags: Vec<String>,
    logical_cores: usize,
    motherboard: MotherboardTelemetry,
    os_specs: SystemSpecs,
}

#[cfg(not(target_os = "windows"))]
struct AnalyzerState {
    sys: System,
    disks: Disks,
    networks: Networks,
    components: Components,
    last_net_sample: Instant,
    history: VecDeque<TelemetryPoint>,
    cached_gpu: Option<(Instant, GpuTelemetry)>,
    last_overview: Option<(Instant, FullSystemSnapshot)>,
    static_cpu: StaticCpuDetails,
    motherboard: MotherboardTelemetry,
}

#[derive(Clone)]
pub struct PcAnalyzer {
    state: Arc<Mutex<AnalyzerState>>,
    gpu_probe_running: Arc<std::sync::atomic::AtomicBool>,
    ask_maker_for_heat: Arc<std::sync::atomic::AtomicBool>,
    phase: Arc<std::sync::atomic::AtomicU8>,
    db: Option<Database>,
    data_dir: PathBuf,
    vitals: Arc<Mutex<Option<(Instant, crate::vitals::Vitals)>>>,
}

impl Default for PcAnalyzer {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(target_os = "windows")]
const STARTUP_NOTES: &str = r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved";

/// RAII cleanup guard ensuring temporary storage benchmark files are always deleted
struct TempBenchFileGuard(PathBuf);

impl Drop for TempBenchFileGuard {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

/// Puts every reading on the card it belongs to. Two entries of Windows with
/// the same name are one card only where the computer has one of that name.
fn join_readings(gpu: &mut GpuTelemetry, readings: Vec<crate::gpu_counter::CardReading>) {
    let same = |a: &str, b: &str| {
        let plain = |s: &str| {
            s.to_lowercase()
                .replace("nvidia ", "")
                .replace("(r)", "")
                .replace("(tm)", "")
                .split_whitespace()
                .collect::<Vec<_>>()
                .join(" ")
        };
        plain(a) == plain(b)
    };
    if gpu.adapters.is_empty() {
        gpu.detected = true;
        gpu.note.clear();
        gpu.adapters = readings
            .iter()
            .enumerate()
            .map(|(index, r)| GpuAdapterDetail {
                index,
                model: r.name.clone(),
                vendor: match r.vendor_id {
                    0x10DE => "NVIDIA",
                    0x1002 | 0x1022 => "AMD",
                    0x8086 => "Intel",
                    _ => "",
                }
                .into(),
                driver_version: None,
                driver_date: None,
                vram_total_mb: Some(r.own_memory_mb).filter(|mb| *mb > 0),
                vram_used_mb: None,
                usage_pct: None,
                temperature_celsius: None,
                bus_info: None,
                integrated: crate::gpu_counter::is_integrated("", &r.name),
                shared_total_mb: None,
                shared_used_mb: None,
                engines: Vec::new(),
                programs: Vec::new(),
                processes: Vec::new(),
            })
            .collect();
        gpu.adapters.sort_by_key(|a| {
            (
                a.integrated,
                std::cmp::Reverse(a.vram_total_mb.unwrap_or(0)),
            )
        });
    }
    let mut taken = vec![false; gpu.adapters.len()];
    for r in readings {
        let free = (0..taken.len()).find(|i| !taken[*i] && same(&gpu.adapters[*i].model, &r.name));
        // A driver can call itself differently in the two places: then the maker decides.
        let maker = match r.vendor_id {
            0x10DE => "nvidia",
            0x1002 | 0x1022 => "amd",
            0x8086 => "intel",
            _ => "?",
        };
        let by_maker = || {
            (0..taken.len()).find(|i| {
                !taken[*i]
                    && format!("{} {}", gpu.adapters[*i].vendor, gpu.adapters[*i].model)
                        .to_lowercase()
                        .contains(maker)
            })
        };
        let named =
            free.or_else(|| (0..taken.len()).find(|i| same(&gpu.adapters[*i].model, &r.name)));
        let Some(i) = named.or_else(by_maker) else {
            continue;
        };
        let a = &mut gpu.adapters[i];
        // The same card listed a second time: keep the entry that is at work.
        if taken[i] && r.usage_pct.unwrap_or(0.0) <= a.usage_pct.unwrap_or(0.0) {
            continue;
        }
        taken[i] = true;
        a.usage_pct = r.usage_pct;
        a.temperature_celsius = r.temperature_celsius;
        a.shared_total_mb = Some(r.shared_memory_mb).filter(|mb| *mb > 0);
        a.shared_used_mb = r.shared_used_mb;
        // The registry stops at 4 GB for some drivers.
        a.vram_total_mb = a
            .vram_total_mb
            .max(Some(r.own_memory_mb).filter(|mb| *mb > 0));
        a.vram_used_mb = r.own_used_mb;
        a.engines = r.engines;
        a.processes = r.processes;
    }
    for (a, known) in gpu.adapters.iter_mut().zip(taken) {
        if !known {
            // Nothing is known now, and an old number would look like a new one.
            a.usage_pct = None;
        }
    }
    if let Some(a) = gpu.adapters.first() {
        gpu.model = Some(a.model.clone());
        gpu.vendor = Some(a.vendor.clone());
        gpu.driver_version = a.driver_version.clone();
        gpu.driver_date = a.driver_date.clone();
        gpu.usage_pct = a.usage_pct;
        gpu.temperature_celsius = a.temperature_celsius;
        gpu.vram_total_mb = a.vram_total_mb;
        gpu.vram_used_mb = a.vram_used_mb;
    }
}

/// The programs behind the load of a card, by name.
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
fn programs_of(
    processes: &[(u32, f32)],
    names: &std::collections::HashMap<u32, String>,
) -> Vec<crate::gpu_counter::EngineLoad> {
    let mut sum: std::collections::HashMap<String, f32> = Default::default();
    for (pid, pct) in processes {
        if let Some(name) = names.get(pid) {
            *sum.entry(name.trim_end_matches(".exe").to_string())
                .or_default() += pct;
        }
    }
    let mut list: Vec<_> = sum
        .into_iter()
        .map(|(kind, pct)| crate::gpu_counter::EngineLoad {
            kind,
            pct: (pct.min(100.0) * 10.0).round() / 10.0,
        })
        .collect();
    list.sort_by(|a, b| b.pct.total_cmp(&a.pct));
    list.truncate(5);
    list
}

impl PcAnalyzer {
    pub fn with_storage(db: Database, data_dir: PathBuf) -> Self {
        let mut me = Self::new();
        me.db = Some(db);
        me.data_dir = data_dir;
        me
    }

    #[cfg(target_os = "windows")]
    pub fn new() -> Self {
        let (idle0, total0) = win32_ffi::read_cpu_times();
        let cores = win32_ffi::logical_core_count();
        let per_core0 = win32_ffi::read_per_core_times(cores);
        let cpu_key = r"HKLM\HARDWARE\DESCRIPTION\System\CentralProcessor\0";
        let cpu_model = win32_ffi::query_reg_value(cpu_key, "ProcessorNameString")
            .unwrap_or_else(|| "Windows x64 Processor".into());
        let cpu_vendor = win32_ffi::query_reg_value(cpu_key, "VendorIdentifier")
            .unwrap_or_else(|| "Genuine Processor".into());
        let cpu_mhz = win32_ffi::query_reg_value(cpu_key, "~MHz")
            .and_then(|s| s.parse::<u64>().ok())
            .unwrap_or(0);
        let cpu_mhz = crate::gpu_counter::base_clock_mhz(cores).unwrap_or(cpu_mhz);
        let kinds = crate::gpu_counter::core_kinds();
        let fastest = kinds.iter().map(|k| k.1).max().unwrap_or(0);
        let cpu_efficient = if kinds.len() == cores && kinds.iter().any(|k| k.1 != fastest) {
            kinds.iter().map(|k| k.1 != fastest).collect()
        } else {
            Vec::new()
        };
        let cpu_stepping = win32_ffi::query_reg_value(cpu_key, "Identifier");

        let ver_key = r"HKLM\SOFTWARE\Microsoft\Windows NT\CurrentVersion";
        let mut prod_name = win32_ffi::query_reg_value(ver_key, "ProductName")
            .unwrap_or_else(|| "Microsoft Windows".into());
        let build = win32_ffi::query_reg_value(ver_key, "CurrentBuildNumber")
            .or_else(|| win32_ffi::query_reg_value(ver_key, "CurrentBuild"))
            .unwrap_or_else(|| "0".into());
        if build.parse::<u32>().unwrap_or(0) >= 22000 && prod_name.contains("Windows 10") {
            prod_name = prod_name.replace("Windows 10", "Windows 11");
        }
        let disp_ver = win32_ffi::query_reg_value(ver_key, "DisplayVersion").unwrap_or_default();
        let long_os = if disp_ver.is_empty() {
            format!("{} (Build {})", prod_name, build)
        } else {
            format!("{} {} (Build {})", prod_name, disp_ver, build)
        };
        let hostname = std::env::var("COMPUTERNAME")
            .ok()
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "Windows-PC".into());

        let os_specs = SystemSpecs {
            os_name: "Windows".into(),
            os_version: build.clone(),
            long_os_version: long_os,
            kernel_version: format!("NT Build {}", build),
            hostname,
            arch: std::env::consts::ARCH.to_string(),
            uptime_secs: unsafe { win32_ffi::GetTickCount64() / 1000 },
            boot_time_utc: None,
            timezone: Local::now().format("%Z (UTC%:z)").to_string(),
            logical_cpus: cores,
            process_count: 0,
        };

        Self {
            state: Arc::new(Mutex::new(AnalyzerState {
                prev_cpu_idle: idle0,
                prev_cpu_total: total0,
                prev_per_core: per_core0,
                prev_net_totals: HashMap::new(),
                prev_programs: Default::default(),
                cpu_layout: readings::processor_layout(),
                last_net_sample: Instant::now(),
                history: VecDeque::with_capacity(MAX_HISTORY_SAMPLES),
                cached_gpu: None,
                last_overview: None,
                cpu_model,
                cpu_vendor,
                cpu_mhz,
                cpu_efficient,
                cpu_stepping,
                cpu_flags: detect_cpu_instruction_sets(),
                logical_cores: cores,
                motherboard: win32_ffi::probe_windows_motherboard(),
                os_specs,
            })),
            gpu_probe_running: Default::default(),
            ask_maker_for_heat: Default::default(),
            phase: Default::default(),
            db: None,
            data_dir: std::env::temp_dir(),
            vitals: Arc::default(),
        }
    }

    #[cfg(not(target_os = "windows"))]
    pub fn new() -> Self {
        // sysinfo 0.40 says when a part cannot be read; on Linux and macOS they all can.
        let mut sys = System::new_all().expect("sysinfo: system");
        sys.refresh_cpu_all();
        let disks = Disks::new_with_refreshed_list().expect("sysinfo: disks");
        let networks = Networks::new_with_refreshed_list().expect("sysinfo: networks");
        let components = Components::new_with_refreshed_list().expect("sysinfo: components");

        Self {
            state: Arc::new(Mutex::new(AnalyzerState {
                sys,
                disks,
                networks,
                components,
                last_net_sample: Instant::now(),
                history: VecDeque::with_capacity(MAX_HISTORY_SAMPLES),
                cached_gpu: None,
                last_overview: None,
                static_cpu: probe_linux_cpu_details(),
                motherboard: probe_linux_motherboard(),
            })),
            gpu_probe_running: Default::default(),
            ask_maker_for_heat: Default::default(),
            phase: Default::default(),
            db: None,
            data_dir: std::env::temp_dir(),
            vitals: Arc::default(),
        }
    }

    fn resolve_gpu_cached(&self, overview_mode: bool) -> NexusResult<GpuTelemetry> {
        let cached = self
            .state
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .cached_gpu
            .clone();
        let fresh = cached.as_ref().is_some_and(|(ts, g)| {
            // On Windows the counters give the moving numbers, so what is asked
            // here (names, drivers, sizes) does not change. Elsewhere the load
            // itself comes from here.
            // On Windows the counters bring the moving numbers; names, drivers and
            // sizes stay. Only a driver that keeps its temperature to itself is
            // asked again, through the maker's tool. Elsewhere the load comes from here.
            let ttl = if cfg!(target_os = "windows") {
                if self
                    .ask_maker_for_heat
                    .load(std::sync::atomic::Ordering::Relaxed)
                {
                    20
                } else {
                    900
                }
            } else if g.usage_pct.is_none() {
                300
            } else if overview_mode {
                15
            } else {
                5
            };
            ts.elapsed().as_secs() < ttl
        });
        let mut gpu = match cached {
            Some((_, g)) if fresh => g,
            // Asking the driver takes up to a second or two. Once there is an
            // answer, the next one is fetched while the page goes on.
            Some((_, old)) => {
                self.refresh_gpu_in_background();
                old
            }
            None if overview_mode => {
                self.refresh_gpu_in_background();
                GpuTelemetry::nothing("Looking for the graphics card")
            }
            None => {
                // Outside the state mutex, so other readers are not blocked.
                let probed = Self::probe_gpu();
                if let Ok(mut guard) = self.state.lock() {
                    guard.cached_gpu = Some((Instant::now(), probed.clone()));
                }
                probed
            }
        };
        let told_heat: Vec<Option<f32>> =
            gpu.adapters.iter().map(|a| a.temperature_celsius).collect();
        let readings = crate::gpu_counter::sample();
        if !readings.is_empty() {
            join_readings(&mut gpu, readings);
            let silent = gpu
                .adapters
                .iter()
                .any(|a| a.vendor == "NVIDIA" && a.temperature_celsius.is_none());
            let was = self
                .ask_maker_for_heat
                .swap(silent, std::sync::atomic::Ordering::Relaxed);
            if silent && was {
                // The last answer of the tool, at most some seconds old.
                for (a, told) in gpu.adapters.iter_mut().zip(told_heat) {
                    a.temperature_celsius = a.temperature_celsius.or(told);
                }
            }
        }
        Ok(gpu)
    }

    fn refresh_gpu_in_background(&self) {
        use std::sync::atomic::Ordering;
        if self.gpu_probe_running.swap(true, Ordering::SeqCst) {
            return;
        }
        let me = self.clone();
        let started = std::thread::Builder::new()
            .name("nexus-gpu-probe".into())
            .spawn(move || {
                let probed = Self::probe_gpu();
                if let Ok(mut guard) = me.state.lock() {
                    guard.cached_gpu = Some((Instant::now(), probed));
                }
                me.gpu_probe_running.store(false, Ordering::SeqCst);
            });
        if started.is_err() {
            self.gpu_probe_running.store(false, Ordering::SeqCst);
        }
    }

    pub fn snapshot_overview(&self) -> NexusResult<FullSystemSnapshot> {
        // Loads are differences between two readings. Two questions within a
        // moment would measure a few milliseconds and answer with noise.
        if let Ok(guard) = self.state.lock() {
            if let Some((at, last)) = &guard.last_overview {
                if at.elapsed() < MIN_SAMPLE_GAP {
                    return Ok(last.clone());
                }
            }
        }
        let snap = self.snapshot_inner(false)?;
        if let Ok(mut guard) = self.state.lock() {
            guard.last_overview = Some((Instant::now(), snap.clone()));
        }
        Ok(snap)
    }

    /// Keeps the history continuous while no page asks for it, so a chart that
    /// opens later is not empty.
    pub fn sample_if_idle(&self, min_age: std::time::Duration) {
        let recent = self
            .state
            .lock()
            .map(|g| g.last_net_sample.elapsed() < min_age)
            .unwrap_or(true);
        if !recent {
            let _ = self.snapshot_overview();
        }
    }

    pub fn snapshot(&self) -> NexusResult<FullSystemSnapshot> {
        // Home, the history and this page all ask. Whoever comes right after
        // somebody else gets the same loads instead of a difference over a few
        // milliseconds, which is only noise.
        let wait = self.state.lock().ok().and_then(|g| {
            g.last_overview
                .as_ref()
                .map(|(at, _)| MIN_SAMPLE_GAP.saturating_sub(at.elapsed()))
        });
        if let Some(wait) = wait.filter(|w| !w.is_zero()) {
            std::thread::sleep(wait);
        }
        let snap = self.snapshot_inner(true)?;
        if let Ok(mut guard) = self.state.lock() {
            guard.last_overview = Some((Instant::now(), snap.clone()));
        }
        Ok(snap)
    }

    #[cfg(target_os = "windows")]
    fn snapshot_inner(&self, include_processes: bool) -> NexusResult<FullSystemSnapshot> {
        let mut gpu = self.resolve_gpu_cached(!include_processes)?;
        let mut guard = self
            .state
            .lock()
            .unwrap_or_else(|p| p.into_inner());

        let dt_secs = guard.last_net_sample.elapsed().as_secs_f64().max(0.2);
        guard.last_net_sample = Instant::now();

        let (idle_now, total_now) = win32_ffi::read_cpu_times();
        let d_idle = idle_now.saturating_sub(guard.prev_cpu_idle);
        let d_total = total_now.saturating_sub(guard.prev_cpu_total);
        guard.prev_cpu_idle = idle_now;
        guard.prev_cpu_total = total_now;

        let global_cpu = if d_total > 0 {
            (((d_total.saturating_sub(d_idle) as f64 / d_total as f64) * 1000.0).round() as f32
                / 10.0)
                .clamp(0.0, 100.0)
        } else {
            0.0
        };

        let now_per_core = win32_ffi::read_per_core_times(guard.logical_cores);
        let per_core_usage_pct =
            if now_per_core.len() == guard.prev_per_core.len() && !now_per_core.is_empty() {
                let computed: Vec<f32> = now_per_core
                    .iter()
                    .zip(guard.prev_per_core.iter())
                    .map(|(&(idle_c, total_c), &(prev_idle_c, prev_total_c))| {
                        let dc_idle = idle_c.saturating_sub(prev_idle_c);
                        let dc_total = total_c.saturating_sub(prev_total_c);
                        if dc_total > 0 {
                            (((dc_total.saturating_sub(dc_idle) as f64 / dc_total as f64) * 1000.0)
                                .round() as f32
                                / 10.0)
                                .clamp(0.0, 100.0)
                        } else {
                            global_cpu
                        }
                    })
                    .collect();
                guard.prev_per_core = now_per_core;
                computed
            } else {
                if !now_per_core.is_empty() {
                    guard.prev_per_core = now_per_core;
                }
                vec![global_cpu; guard.logical_cores]
            };

        let cpu = CpuTelemetry {
            model: guard.cpu_model.clone(),
            vendor: guard.cpu_vendor.clone(),
            architecture: std::env::consts::ARCH.to_string(),
            physical_cores: guard.cpu_layout.0,
            logical_cores: guard.logical_cores,
            // The registry knows the promised clock only. Windows counts how
            // far above or below it the processor runs.
            frequency_mhz: crate::gpu_counter::cpu_speed()
                .map_or(guard.cpu_mhz, |f| (guard.cpu_mhz as f64 * f).round() as u64),
            max_frequency_mhz: None,
            base_frequency_mhz: (guard.cpu_mhz > 0).then_some(guard.cpu_mhz),
            l1_cache_kb: guard.cpu_layout.1[0],
            l2_cache_kb: guard.cpu_layout.1[1],
            l3_cache_kb: guard.cpu_layout.1[2],
            stepping_info: guard.cpu_stepping.clone(),
            instruction_sets: guard.cpu_flags.clone(),
            efficient: guard.cpu_efficient.clone(),
            global_usage_pct: global_cpu,
            per_core_usage_pct,
            temperature_celsius: None,
        };

        let memory = with_modules(win32_ffi::read_memory());
        let ram_pct = memory.usage_pct;
        let drives = win32_ffi::read_drives();
        let (net_stats, total_rx_bps, total_tx_bps) =
            win32_ffi::read_networks(&mut guard.prev_net_totals, dt_secs);

        let battery = win32_ffi::read_battery_fast().unwrap_or_else(Self::probe_battery);
        let (procs, proc_count) = if include_processes {
            let cores = guard.logical_cores;
            let (list, count, names) =
                win32_ffi::read_top_processes(&mut guard.prev_programs, cores);
            for a in &mut gpu.adapters {
                a.programs = programs_of(&a.processes, &names);
            }
            guard.os_specs.process_count = count;
            (list, count)
        } else {
            (Vec::new(), guard.os_specs.process_count)
        };
        let uptime_secs = unsafe { win32_ffi::GetTickCount64() / 1000 };
        let mut specs = guard.os_specs.clone();
        specs.uptime_secs = uptime_secs;
        specs.process_count = proc_count;
        specs.boot_time_utc = Utc
            .timestamp_opt((Utc::now().timestamp() - uptime_secs as i64).max(0), 0)
            .single()
            .map(|dt: DateTime<Utc>| dt.to_rfc3339());

        let pt = TelemetryPoint {
            timestamp_ms: Utc::now().timestamp_millis(),
            cpu_pct: global_cpu,
            ram_pct,
            gpu_pct: gpu.usage_pct,
            gpus: gpu.adapters.iter().map(|a| a.usage_pct).collect(),
            rx_bps: total_rx_bps,
            tx_bps: total_tx_bps,
        };
        if guard.history.len() >= MAX_HISTORY_SAMPLES {
            guard.history.pop_front();
        }
        guard.history.push_back(pt);
        let history: Vec<TelemetryPoint> = guard.history.iter().cloned().collect();
        let motherboard = guard.motherboard.clone();

        Ok(FullSystemSnapshot {
            captured_at: Utc::now().to_rfc3339(),
            cpu,
            gpu,
            memory,
            drives,
            motherboard,
            networks: net_stats,
            total_rx_bps,
            total_tx_bps,
            battery,
            specs,
            top_processes: procs,
            history,
        })
    }

    #[cfg(not(target_os = "windows"))]
    fn snapshot_inner(&self, include_processes: bool) -> NexusResult<FullSystemSnapshot> {
        let gpu = self.resolve_gpu_cached(!include_processes)?;
        let mut guard = self
            .state
            .lock()
            .unwrap_or_else(|p| p.into_inner());

        let dt_secs = guard.last_net_sample.elapsed().as_secs_f64().max(0.2);
        guard.sys.refresh_cpu_all();
        guard.sys.refresh_memory();
        if include_processes {
            guard
                .sys
                .refresh_processes(sysinfo::ProcessesToUpdate::All, true);
        }
        guard.disks.refresh(true);
        guard.networks.refresh(true);
        guard.components.refresh(true);
        guard.last_net_sample = Instant::now();

        let cpus = guard.sys.cpus();
        let logical_cpus_len = cpus.len();
        let cpu_model = cpus
            .first()
            .map(|c| c.brand().trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "Unknown Processor".into());
        let cpu_vendor = cpus
            .first()
            .map(|c| c.vendor_id().trim().to_string())
            .unwrap_or_default();
        let freq_mhz = cpus.first().map(|c| c.frequency()).unwrap_or(0);
        let per_core: Vec<f32> = cpus
            .iter()
            .map(|c| (c.usage() * 10.0).round() / 10.0)
            .collect();
        let global_cpu = (guard.sys.global_cpu_usage() * 10.0).round() / 10.0;

        let cpu_temp = guard
            .components
            .iter()
            .find(|c| {
                let l = c.label().to_lowercase();
                l.contains("cpu")
                    || l.contains("package")
                    || l.contains("core 0")
                    || l.contains("tctl")
                    || l.contains("tdie")
                    || l.contains("coretemp")
                    || l.contains("k10temp")
            })
            .and_then(|c| c.temperature())
            .filter(|t| t.is_finite() && *t > 0.0 && *t < 150.0);

        let cpu = CpuTelemetry {
            model: cpu_model,
            vendor: cpu_vendor,
            architecture: std::env::consts::ARCH.to_string(),
            physical_cores: System::physical_core_count().ok(),
            logical_cores: logical_cpus_len,
            frequency_mhz: freq_mhz,
            max_frequency_mhz: guard.static_cpu.max_frequency_mhz,
            base_frequency_mhz: guard.static_cpu.base_frequency_mhz,
            l1_cache_kb: guard.static_cpu.l1_cache_kb,
            l2_cache_kb: guard.static_cpu.l2_cache_kb,
            l3_cache_kb: guard.static_cpu.l3_cache_kb,
            stepping_info: guard.static_cpu.stepping_info.clone(),
            instruction_sets: guard.static_cpu.instruction_sets.clone(),
            global_usage_pct: global_cpu,
            per_core_usage_pct: per_core,
            efficient: Vec::new(),
            temperature_celsius: cpu_temp,
        };

        // Memory
        let total_mem = guard.sys.total_memory();
        let used_mem = guard.sys.used_memory();
        let avail_mem = guard.sys.available_memory();
        let ram_pct = if total_mem > 0 {
            ((used_mem as f64 / total_mem as f64) * 1000.0).round() as f32 / 10.0
        } else {
            0.0
        };
        let swap_total = guard.sys.total_swap();
        let swap_used = guard.sys.used_swap();
        let memory = with_modules(MemoryTelemetry {
            total_bytes: total_mem,
            used_bytes: used_mem,
            available_bytes: avail_mem,
            cached_bytes: read_linux_cached_memory_bytes(),
            usage_pct: ram_pct,
            swap_total_bytes: swap_total,
            swap_used_bytes: swap_used,
            swap_free_bytes: swap_total.saturating_sub(swap_used),
            memory_type: None,
            speed_mts: None,
            slots_populated: None,
            modules: Vec::new(),
        });

        // Drives
        let mut drives = Vec::new();
        for d in guard.disks.iter() {
            let kind = d.file_system().to_string_lossy();
            let seen = drives
                .iter()
                .any(|x: &DriveInfo| d.name().to_string_lossy() == x.name);
            // One disk can hang in several places, and some mounts are no disk.
            if seen
                || kind.starts_with("fuse.")
                || ["overlay", "squashfs", "tmpfs"].contains(&kind.as_ref())
            {
                continue;
            }
            let total = d.total_space();
            let avail = d.available_space();
            let used = total.saturating_sub(avail);
            let pct = if total > 0 {
                ((used as f64 / total as f64) * 1000.0).round() as f32 / 10.0
            } else {
                0.0
            };
            let dev_name = d.name().to_string_lossy().into_owned();
            let media_type = if dev_name.to_lowercase().contains("nvme") {
                "NVMe SSD".to_string()
            } else {
                match d.kind() {
                    DiskKind::SSD => "SSD".to_string(),
                    DiskKind::HDD => "Hard disk".to_string(),
                    DiskKind::Unknown(_) => String::new(),
                }
            };

            drives.push(DriveInfo {
                name: dev_name,
                mount_point: d.mount_point().to_string_lossy().into_owned(),
                file_system: d.file_system().to_string_lossy().into_owned(),
                media_type,
                total_bytes: total,
                available_bytes: avail,
                used_bytes: used,
                usage_pct: pct,
                is_removable: d.is_removable(),
                health_status: None,
            });
        }

        // Networks
        let mut net_stats = Vec::new();
        let mut total_rx_bps = 0u64;
        let mut total_tx_bps = 0u64;
        for (iface, data) in guard.networks.iter() {
            let iface = iface.to_string_lossy().into_owned();
            let lower = iface.to_lowercase();
            let is_loopback = iface == "lo" || lower.contains("loopback");
            if is_loopback {
                continue;
            }
            let rx_bps = (data.received() as f64 / dt_secs) as u64;
            let tx_bps = (data.transmitted() as f64 / dt_secs) as u64;
            total_rx_bps += rx_bps;
            total_tx_bps += tx_bps;

            let sys_net = Path::new("/sys/class/net").join(&iface);
            let oper_state = std::fs::read_to_string(sys_net.join("operstate"))
                .ok()
                .map(|s| {
                    let t = s.trim();
                    if t.eq_ignore_ascii_case("up") {
                        "Up".into()
                    } else if t.eq_ignore_ascii_case("down") {
                        "Down".into()
                    } else {
                        t.to_string()
                    }
                })
                .unwrap_or_else(|| "Up".into());

            let link_speed_mbps = std::fs::read_to_string(sys_net.join("speed"))
                .ok()
                .and_then(|s| s.trim().parse::<i64>().ok())
                .filter(|&v| v > 0)
                .map(|v| v as u64);

            let mtu = std::fs::read_to_string(sys_net.join("mtu"))
                .ok()
                .and_then(|s| s.trim().parse::<u64>().ok());

            let mac_raw = data.mac_address().to_string();
            let mac_address = if mac_raw != "00:00:00:00:00:00" && !mac_raw.is_empty() {
                Some(mac_raw.to_uppercase())
            } else {
                std::fs::read_to_string(sys_net.join("address"))
                    .ok()
                    .map(|s| s.trim().to_uppercase())
                    .filter(|s| s != "00:00:00:00:00:00" && !s.is_empty())
            };

            let ip_addresses: Vec<String> = data
                .ip_networks()
                .iter()
                .map(|ipn| format!("{}/{}", ipn.addr, ipn.prefix))
                .collect();

            let interface_type = if sys_net.join("wireless").exists() || lower.starts_with("wl") {
                "Wi-Fi".into()
            } else if lower.starts_with("en") || lower.starts_with("eth") {
                "Ethernet".into()
            } else if lower.starts_with("docker")
                || lower.starts_with("veth")
                || lower.starts_with("br-")
                || lower.starts_with("tun")
                || lower.starts_with("wg")
            {
                "Virtual".into()
            } else {
                "Network".into()
            };

            net_stats.push(NetworkInterfaceStats {
                name: iface.clone(),
                model: None,
                interface_type,
                oper_state,
                mac_address,
                ip_addresses,
                link_speed_mbps,
                mtu,
                is_loopback: false,
                total_rx_bytes: data.total_received(),
                total_tx_bytes: data.total_transmitted(),
                rx_bytes_per_sec: rx_bps,
                tx_bytes_per_sec: tx_bps,
            });
        }

        let battery = Self::probe_battery();
        // The list also holds every thread, each with the memory of its program.
        let all_procs: Vec<&sysinfo::Process> = guard
            .sys
            .processes()
            .values()
            .filter(|p| p.thread_kind().is_none())
            .collect();
        let process_count = all_procs.len();
        let boot_secs = System::boot_time().unwrap_or(0);
        let boot_time_utc = if boot_secs > 0 {
            Utc.timestamp_opt(boot_secs as i64, 0)
                .single()
                .map(|dt: DateTime<Utc>| dt.to_rfc3339())
        } else {
            None
        };

        let specs = SystemSpecs {
            os_name: System::name().unwrap_or_else(|_| std::env::consts::OS.to_string()),
            os_version: System::os_version().unwrap_or_else(|_| "Unknown".into()),
            long_os_version: System::long_os_version()
                .unwrap_or_else(|_| std::env::consts::OS.to_string()),
            kernel_version: System::kernel_version().unwrap_or_else(|_| "Unknown".into()),
            hostname: System::host_name().unwrap_or_else(|_| "localhost".into()),
            arch: std::env::consts::ARCH.to_string(),
            uptime_secs: System::uptime().unwrap_or(0),
            boot_time_utc,
            timezone: Local::now().format("%Z (UTC%:z)").to_string(),
            logical_cpus: logical_cpus_len,
            process_count,
        };

        let procs = if include_processes {
            let cores = logical_cpus_len.max(1) as f32;
            let stuck = crate::programs::stuck();
            let each = |p: &&sysinfo::Process| ProcessSummary {
                stuck: stuck.contains(&p.pid().as_u32()),
                pid: p.pid().as_u32(),
                name: p.name().to_string_lossy().into_owned(),
                cpu_pct: p.cpu_usage() / cores,
                memory_bytes: p.memory(),
                count: 1,
            };
            readings::by_program(all_procs.iter().map(each).collect())
        } else {
            Vec::new()
        };

        let pt = TelemetryPoint {
            timestamp_ms: Utc::now().timestamp_millis(),
            cpu_pct: global_cpu,
            ram_pct,
            gpu_pct: gpu.usage_pct,
            gpus: gpu.adapters.iter().map(|a| a.usage_pct).collect(),
            rx_bps: total_rx_bps,
            tx_bps: total_tx_bps,
        };
        if guard.history.len() >= MAX_HISTORY_SAMPLES {
            guard.history.pop_front();
        }
        guard.history.push_back(pt);

        let history: Vec<TelemetryPoint> = guard.history.iter().cloned().collect();
        let motherboard = guard.motherboard.clone();

        Ok(FullSystemSnapshot {
            captured_at: Utc::now().to_rfc3339(),
            cpu,
            gpu,
            memory,
            drives,
            motherboard,
            networks: net_stats,
            total_rx_bps,
            total_tx_bps,
            battery,
            specs,
            top_processes: procs,
            history,
        })
    }

    /// What NVIDIA's own tool says, on Windows and Linux.
    fn nvidia_cards() -> Vec<GpuAdapterDetail> {
        let asked = crate::std_cmd_no_window("nvidia-smi")
            .args(["--query-gpu=name,utilization.gpu,temperature.gpu,memory.total,memory.used,driver_version", "--format=csv,noheader,nounits"])
            .output();
        let Some(out) = asked.ok().filter(|o| o.status.success()) else {
            return Vec::new();
        };
        String::from_utf8_lossy(&out.stdout)
            .lines()
            .filter_map(|line| {
                let c: Vec<&str> = line.split(',').map(str::trim).collect();
                (c.len() >= 5 && !c[0].is_empty()).then(|| GpuAdapterDetail {
                    index: 0,
                    model: c[0].to_string(),
                    vendor: "NVIDIA".into(),
                    driver_version: c.get(5).filter(|v| !v.is_empty()).map(|v| v.to_string()),
                    driver_date: None,
                    vram_total_mb: c[3].parse().ok(),
                    vram_used_mb: c[4].parse().ok(),
                    usage_pct: c[1].parse().ok(),
                    temperature_celsius: c[2].parse().ok(),
                    bus_info: None,
                    integrated: false,
                    shared_total_mb: None,
                    shared_used_mb: None,
                    engines: Vec::new(),
                    programs: Vec::new(),
                    processes: Vec::new(),
                })
            })
            .collect()
    }

    /// Every card that is in the computer now, with what Windows knows of it.
    #[cfg(target_os = "windows")]
    fn other_cards() -> Vec<GpuAdapterDetail> {
        let mut keys = readings::present_graphics();
        if keys.is_empty() {
            keys = (0..4).map(|n| format!(r"HKLM\SYSTEM\CurrentControlSet\Control\Class\{{4d36e968-e325-11ce-bfc1-08002be10318}}\{n:04}")).collect();
        }
        keys.iter()
            .filter_map(|key| {
                let ask = |name: &str| win32_ffi::query_reg_value(key, name);
                let model = ask("DriverDesc")?;
                let vendor = ask("ProviderName").unwrap_or_default();
                let version = ask("DriverVersion");
                let nvidia = vendor.to_lowercase().contains("nvidia");
                Some(GpuAdapterDetail {
                    index: 0,
                    driver_version: version
                        .as_deref()
                        .filter(|_| nvidia)
                        .and_then(readings::nvidia_version)
                        .or(version),
                    driver_date: ask("DriverDate"),
                    vram_total_mb: ask("HardwareInformation.qwMemorySize")
                        .or_else(|| ask("HardwareInformation.MemorySize"))
                        .and_then(|b| b.parse::<u64>().ok())
                        .map(|b| b >> 20)
                        .filter(|mb| *mb > 0),
                    model,
                    vendor,
                    vram_used_mb: None,
                    usage_pct: None,
                    temperature_celsius: None,
                    bus_info: None,
                    integrated: false,
                    shared_total_mb: None,
                    shared_used_mb: None,
                    engines: Vec::new(),
                    programs: Vec::new(),
                    processes: Vec::new(),
                })
            })
            .collect()
    }

    #[cfg(target_os = "linux")]
    fn other_cards() -> Vec<GpuAdapterDetail> {
        let mut cards = Vec::new();
        for entry in std::fs::read_dir("/sys/class/drm")
            .into_iter()
            .flatten()
            .flatten()
        {
            let name = entry.file_name().to_string_lossy().into_owned();
            if !name.starts_with("card") || name.contains('-') {
                continue;
            }
            let dir = entry.path().join("device");
            let read = |file: &str| {
                std::fs::read_to_string(dir.join(file))
                    .ok()
                    .map(|s| s.trim().to_string())
            };
            let mb = |file: &str| {
                read(file)
                    .and_then(|s| s.parse::<u64>().ok())
                    .map(|b| b >> 20)
            };
            let vendor = match read("vendor").as_deref() {
                Some("0x10de") => "NVIDIA",
                Some("0x1002" | "0x1022") => "AMD",
                Some("0x8086") => "Intel",
                Some("0x1af4") => "VirtIO",
                Some("0x15ad") => "VMware",
                _ => "",
            };
            let driver = read("uevent").and_then(|u| {
                u.lines()
                    .find_map(|l| l.strip_prefix("DRIVER=").map(str::to_string))
            });
            cards.push(GpuAdapterDetail {
                index: 0,
                model: format!("{vendor} graphics").trim().to_string(),
                vendor: vendor.into(),
                driver_version: driver.map(|d| {
                    match std::fs::read_to_string(format!("/sys/module/{d}/version")) {
                        Ok(v) => format!("{d} {}", v.trim()),
                        Err(_) => d,
                    }
                }),
                driver_date: None,
                vram_total_mb: mb("mem_info_vram_total"),
                vram_used_mb: mb("mem_info_vram_used"),
                usage_pct: read("gpu_busy_percent").and_then(|s| s.parse().ok()),
                temperature_celsius: None,
                bus_info: None,
                integrated: false,
                shared_total_mb: None,
                shared_used_mb: None,
                engines: Vec::new(),
                programs: Vec::new(),
                processes: Vec::new(),
            });
        }
        cards
    }

    #[cfg(not(any(target_os = "windows", target_os = "linux")))]
    fn other_cards() -> Vec<GpuAdapterDetail> {
        Vec::new()
    }

    /// All cards, the strongest first. Laptops have two, and the weaker one
    /// used to be shown on its own or not at all.
    fn probe_gpu() -> GpuTelemetry {
        let mut cards = Self::nvidia_cards();
        for other in Self::other_cards() {
            let same = |c: &&mut GpuAdapterDetail| {
                c.model.contains(&other.model)
                    || other.model.contains(&c.model)
                    || (c.vendor == "NVIDIA" && other.vendor.to_uppercase().contains("NVIDIA"))
            };
            match cards.iter_mut().find(same) {
                Some(known) => known.driver_date = other.driver_date,
                None => cards.push(other),
            }
        }
        for c in &mut cards {
            c.integrated = crate::gpu_counter::is_integrated(&c.vendor, &c.model);
        }
        // The card first, the graphics of the processor after it.
        cards.sort_by_key(|c| {
            (
                c.integrated,
                std::cmp::Reverse(c.vram_total_mb.unwrap_or(0)),
            )
        });
        for (i, c) in cards.iter_mut().enumerate() {
            c.index = i;
        }
        let Some(best) = cards.first().cloned() else {
            return GpuTelemetry::nothing("No graphics card reported");
        };
        GpuTelemetry {
            detected: true,
            model: Some(best.model),
            vendor: Some(best.vendor),
            driver_version: best.driver_version,
            driver_date: best.driver_date,
            usage_pct: best.usage_pct,
            temperature_celsius: best.temperature_celsius,
            vram_total_mb: best.vram_total_mb,
            vram_used_mb: best.vram_used_mb,
            adapters: cards,
            note: String::new(),
        }
    }

    fn probe_battery() -> BatteryTelemetry {
        #[cfg(target_os = "linux")]
        {
            if let Ok(entries) = std::fs::read_dir("/sys/class/power_supply") {
                for ent in entries.flatten() {
                    let fname = ent.file_name().to_string_lossy().into_owned();
                    if fname.starts_with("BAT") {
                        let p = ent.path();
                        let cap = std::fs::read_to_string(p.join("capacity"))
                            .ok()
                            .and_then(|s| s.trim().parse::<f32>().ok());
                        let status = std::fs::read_to_string(p.join("status"))
                            .ok()
                            .map(|s| s.trim().to_string());
                        let full = std::fs::read_to_string(p.join("energy_full"))
                            .or_else(|_| std::fs::read_to_string(p.join("charge_full")))
                            .ok()
                            .and_then(|s| s.trim().parse::<f64>().ok());
                        let design = std::fs::read_to_string(p.join("energy_full_design"))
                            .or_else(|_| std::fs::read_to_string(p.join("charge_full_design")))
                            .ok()
                            .and_then(|s| s.trim().parse::<f64>().ok());
                        let health = match (full, design) {
                            (Some(f), Some(d)) if d > 0.0 => {
                                Some(((f / d * 100.0).min(100.0) * 10.0).round() as f32 / 10.0)
                            }
                            _ => None,
                        };
                        return BatteryTelemetry {
                            available: true,
                            charge_pct: cap,
                            status,
                            health_pct: health,
                            note: String::new(),
                        };
                    }
                }
            }
        }

        BatteryTelemetry {
            available: false,
            charge_pct: None,
            status: None,
            health_pct: None,
            note: String::new(),
        }
    }

    /// Lists startup applications on Windows (Registry Run + Startup Folder) or Linux (XDG autostart).
    pub fn list_startup_apps() -> NexusResult<Vec<StartupAppEntry>> {
        let mut items = Vec::new();

        #[cfg(target_os = "windows")]
        {
            // Windows notes what was switched off in the Task Manager in lists
            // of their own. Only one of the four used to be read, so programs
            // that were off were shown as on.
            let off = |hive: &str, list: &str| {
                let notes = win32_ffi::enum_reg_binary_first_byte(&format!(
                    "{hive}\\{STARTUP_NOTES}\\{list}"
                ));
                move |name: &str| notes.get(name).is_some_and(|b| b & 1 == 1)
            };
            for (id, hive, key, list, yours) in [
                (
                    "hkcu_run",
                    "HKCU",
                    r"Software\Microsoft\Windows\CurrentVersion\Run",
                    "Run",
                    true,
                ),
                (
                    "hklm_run",
                    "HKLM",
                    r"Software\Microsoft\Windows\CurrentVersion\Run",
                    "Run",
                    false,
                ),
                (
                    "hklm_run32",
                    "HKLM",
                    r"Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Run",
                    "Run32",
                    false,
                ),
            ] {
                let is_off = off(hive, list);
                for (name, command) in win32_ffi::enum_reg_string_values(&format!("{hive}\\{key}"))
                {
                    items.push(StartupAppEntry {
                        id: format!("{id}:{name}"),
                        enabled: !is_off(&name),
                        missing: leads_nowhere(&command),
                        name,
                        command,
                        location: if yours {
                            "For you"
                        } else {
                            "For everyone on this computer"
                        }
                        .into(),
                        user_modifiable: yours,
                    });
                }
            }
            for (base, hive, yours) in [("APPDATA", "HKCU", true), ("ProgramData", "HKLM", false)] {
                let Ok(base) = std::env::var(base) else {
                    continue;
                };
                let dir =
                    PathBuf::from(base).join(r"Microsoft\Windows\Start Menu\Programs\Startup");
                let is_off = off(hive, "StartupFolder");
                for entry in std::fs::read_dir(&dir).into_iter().flatten().flatten() {
                    let file = entry.file_name().to_string_lossy().into_owned();
                    if file.eq_ignore_ascii_case("desktop.ini") {
                        continue;
                    }
                    items.push(StartupAppEntry {
                        id: format!("{}:{file}", if yours { "folder" } else { "common_folder" }),
                        // Older NEXUS versions renamed the shortcut instead.
                        enabled: !file.ends_with(".nexus_disabled") && !is_off(&file),
                        name: file
                            .trim_end_matches(".nexus_disabled")
                            .trim_end_matches(".lnk")
                            .to_string(),
                        missing: false,
                        command: entry.path().to_string_lossy().into_owned(),
                        location: if yours {
                            "For you"
                        } else {
                            "For everyone on this computer"
                        }
                        .into(),
                        user_modifiable: yours,
                    });
                }
            }
        }

        #[cfg(not(target_os = "windows"))]
        {
            if let Some(cfg) = dirs::config_dir() {
                let autostart = cfg.join("autostart");
                if let Ok(entries) = std::fs::read_dir(&autostart) {
                    for ent in entries.flatten() {
                        let p = ent.path();
                        let fname = ent.file_name().to_string_lossy().into_owned();
                        if fname.ends_with(".desktop") {
                            if let Ok(txt) = std::fs::read_to_string(&p) {
                                let name = txt
                                    .lines()
                                    .find_map(|l| l.strip_prefix("Name="))
                                    .unwrap_or(&fname)
                                    .to_string();
                                let exec = txt
                                    .lines()
                                    .find_map(|l| l.strip_prefix("Exec="))
                                    .unwrap_or("")
                                    .to_string();
                                let hidden = txt
                                    .lines()
                                    .any(|l| l.trim().eq_ignore_ascii_case("Hidden=true"));
                                items.push(StartupAppEntry {
                                    id: format!("xdg:{}", fname),
                                    missing: leads_nowhere(&exec),
                                    name,
                                    command: exec,
                                    location: "For you".into(),
                                    enabled: !hidden,
                                    user_modifiable: true,
                                });
                            }
                        }
                    }
                }
            }
        }

        Ok(items)
    }

    /// Validates that a startup identifier token is a single plain filename without path separators or `..`.
    fn validate_plain_startup_filename(token: &str) -> NexusResult<&str> {
        let trimmed = token.trim();
        if trimmed.is_empty()
            || trimmed.contains('/')
            || trimmed.contains('\\')
            || trimmed.contains('\0')
        {
            return Err(NexusError::Validation(
                "Startup entry identifier must not contain path separators.".into(),
            ));
        }
        let mut comps = Path::new(trimmed).components();
        match (comps.next(), comps.next()) {
            (Some(Component::Normal(_)), None) => Ok(trimmed),
            _ => Err(NexusError::Validation(
                "NEXUS does not touch a start-up entry with this name.".into(),
            )),
        }
    }

    pub fn set_startup_app_enabled(id: &str, enabled: bool, confirmed: bool) -> NexusResult<()> {
        if !confirmed {
            return Err(NexusError::Validation(
                "Explicit confirmation is required before modifying startup entries.".into(),
            ));
        }
        #[cfg(target_os = "windows")]
        {
            if let Some(name) = id.strip_prefix("hkcu_run:") {
                if name.is_empty() || name.contains('\0') || name.len() > 255 {
                    return Err(NexusError::Validation(
                        "NEXUS does not touch a start-up entry with this name.".into(),
                    ));
                }
                return Self::note_startup("Run", name, enabled);
            } else if let Some(raw_token) = id.strip_prefix("folder:") {
                let appdata = std::env::var("APPDATA").map_err(|_| {
                    NexusError::Validation("APPDATA environment variable not set.".into())
                })?;
                let startup_dir =
                    PathBuf::from(appdata).join(r"Microsoft\Windows\Start Menu\Programs\Startup");
                let canon_startup = std::fs::canonicalize(&startup_dir).map_err(|_| {
                    NexusError::Validation("Windows Startup directory does not exist.".into())
                })?;

                // Accept either plain filename inside Startup dir or legacy full path inside Startup dir
                let candidate = if raw_token.contains('\\') || raw_token.contains('/') {
                    PathBuf::from(raw_token)
                } else {
                    let clean_name = Self::validate_plain_startup_filename(raw_token)?;
                    startup_dir.join(clean_name)
                };

                let meta = std::fs::symlink_metadata(&candidate).map_err(|_| {
                    NexusError::Validation("Startup shortcut file does not exist.".into())
                })?;
                if meta.file_type().is_symlink() || !meta.is_file() {
                    return Err(NexusError::Validation(
                        "Refusing to modify symlink or non-regular startup entry.".into(),
                    ));
                }

                let canon_file = std::fs::canonicalize(&candidate)?;
                if canon_file.parent() != Some(canon_startup.as_path()) {
                    return Err(NexusError::Validation(
                        "Security violation: target path is outside Windows Startup folder.".into(),
                    ));
                }

                let fname = canon_file
                    .file_name()
                    .and_then(|n| n.to_str())
                    .ok_or_else(|| NexusError::Validation("NEXUS does not touch a start-up entry with this name.".into()))?;
                let lower = fname.to_ascii_lowercase();
                let allowed_ext = lower.ends_with(".lnk")
                    || lower.ends_with(".url")
                    || lower.ends_with(".bat")
                    || lower.ends_with(".cmd")
                    || lower.ends_with(".nexus_disabled");
                if !allowed_ext {
                    return Err(NexusError::Validation(
                        "Unsupported file extension in Windows Startup folder.".into(),
                    ));
                }

                // A shortcut an older version renamed gets its name back first.
                let name = fname.trim_end_matches(".nexus_disabled").to_string();
                if name != fname {
                    std::fs::rename(&canon_file, canon_startup.join(&name))?;
                }
                Self::note_startup("StartupFolder", &name, enabled)?;
                return Ok(());
            }
            Err(NexusError::Validation(
                "This one belongs to the whole computer. Only the Task Manager can switch it off."
                    .into(),
            ))
        }

        #[cfg(not(target_os = "windows"))]
        {
            let cfg = dirs::config_dir()
                .ok_or_else(|| NexusError::Validation("No XDG config directory.".into()))?;
            Self::set_xdg_startup_enabled_in_dir(&cfg.join("autostart"), id, enabled)
        }
    }

    /// Switches a start-up program the way the Task Manager does, so both
    /// always show the same.
    #[cfg(target_os = "windows")]
    fn note_startup(list: &str, name: &str, enabled: bool) -> NexusResult<()> {
        let key = format!("HKCU\\{STARTUP_NOTES}\\{list}");
        let data = if enabled {
            "020000000000000000000000"
        } else {
            "030000000000000000000000"
        };
        let done = crate::std_cmd_no_window("reg")
            .args([
                "add",
                &key,
                "/v",
                name,
                "/t",
                "REG_BINARY",
                "/d",
                data,
                "/f",
            ])
            .status()?;
        if done.success() {
            Ok(())
        } else {
            Err(NexusError::Io("Windows did not accept the change.".into()))
        }
    }

    /// Testable & canonicalized XDG autostart modifier blocking `..` traversal and symlinks
    pub fn set_xdg_startup_enabled_in_dir(
        autostart_dir: &Path,
        id: &str,
        enabled: bool,
    ) -> NexusResult<()> {
        let raw = id.strip_prefix("xdg:").ok_or_else(|| {
            NexusError::Validation("Startup entry cannot be modified on this platform.".into())
        })?;

        // Extract plain filename or verify legacy path resolves inside autostart_dir
        let fname = if raw.contains('/') || raw.contains('\\') {
            let p = Path::new(raw);
            // Reject any `..` component immediately
            if p.components().any(|c| matches!(c, Component::ParentDir)) {
                return Err(NexusError::Validation(
                    "Path traversal detected in startup identifier.".into(),
                ));
            }
            p.file_name()
                .and_then(|s| s.to_str())
                .ok_or_else(|| NexusError::Validation("NEXUS does not touch a start-up entry with this name.".into()))?
        } else {
            Self::validate_plain_startup_filename(raw)?
        };

        if !fname.ends_with(".desktop") {
            return Err(NexusError::Validation(
                "XDG autostart entry must be a .desktop file.".into(),
            ));
        }

        let canon_dir = std::fs::canonicalize(autostart_dir).map_err(|_| {
            NexusError::Validation("XDG autostart directory does not exist.".into())
        })?;
        let target = canon_dir.join(fname);
        let sym_meta = std::fs::symlink_metadata(&target).map_err(|_| {
            NexusError::Validation("Target .desktop autostart file not found.".into())
        })?;
        if sym_meta.file_type().is_symlink() || !sym_meta.is_file() {
            return Err(NexusError::Validation(
                "Refusing to modify symlink or non-regular autostart file.".into(),
            ));
        }
        let canon_target = std::fs::canonicalize(&target)?;
        if canon_target.parent() != Some(canon_dir.as_path()) {
            return Err(NexusError::Validation(
                "Security violation: target escapes XDG autostart directory.".into(),
            ));
        }

        let content = std::fs::read_to_string(&canon_target)?;
        let mut lines: Vec<String> = content
            .lines()
            .filter(|l| !l.trim().starts_with("Hidden="))
            .map(|s| s.to_string())
            .collect();
        if !enabled {
            lines.push("Hidden=true".into());
        }
        std::fs::write(&canon_target, lines.join("\n") + "\n")?;
        Ok(())
    }

    // ========================================================================
    // Performance Lab — Real Measured Hardware Benchmarks + SQLite Persistence
    // ========================================================================

    fn cpu_kernel_chunk(seed: u64, iterations: u64) -> u64 {
        let mut acc = seed ^ 0x9E37_79B9_7F4A_7C15;
        let mut fp = 1.000_001_f64;
        for i in 0..iterations {
            acc = acc
                .wrapping_mul(6364136223846793005)
                .wrapping_add(1442695040888963407 ^ i);
            acc ^= acc >> 29;
            fp = (fp * 1.000_000_119_209) + ((acc & 0xFF) as f64 * 1e-7);
            if fp > 1e6 {
                fp *= 1e-5;
            }
        }
        std::hint::black_box(acc ^ (fp as u64))
    }

    /// Millions of steps in a second, for a while on one core and then on all.
    fn measure_cpu_benchmark(logical_cores: usize) -> CpuBenchmarkResult {
        const CHUNK: u64 = 250_000;
        let t0 = Instant::now();
        let work = |seed: u64, ms: u128| {
            let start = Instant::now();
            let (mut ops, mut sink) = (0u64, 0u64);
            while start.elapsed().as_millis() < ms {
                sink ^= Self::cpu_kernel_chunk(seed << 32 | ops, CHUNK);
                ops += CHUNK;
            }
            std::hint::black_box(sink);
            ops as f64 / start.elapsed().as_secs_f64() / 1_000_000.0
        };
        let round = |v: f64| (v * 10.0).round() / 10.0;
        // A processor takes a moment to reach its full clock.
        work(0, 120);
        let single = round(work(1, 600));

        let block = vec![0x5Au8; 64 * 1024];
        let start = Instant::now();
        let mut hashed = 0usize;
        while start.elapsed().as_millis() < 300 {
            std::hint::black_box(Sha256::digest(&block));
            hashed += block.len();
        }
        let sha256_mb_per_sec =
            round(hashed as f64 / (1024.0 * 1024.0) / start.elapsed().as_secs_f64());

        let threads = logical_cores.clamp(1, 256);
        let multi = round(std::thread::scope(|s| {
            let all: Vec<_> = (0..threads)
                .map(|id| s.spawn(move || work(id as u64 + 2, 900)))
                .collect();
            all.into_iter()
                .map(|h| h.join().unwrap_or(0.0))
                .sum::<f64>()
        }));
        CpuBenchmarkResult {
            single_thread_mops: single,
            multi_thread_mops: multi,
            sha256_mb_per_sec,
            scaling_ratio: if single > 0.0 {
                (multi / single * 100.0).round() / 100.0
            } else {
                1.0
            },
            threads_used: threads,
            duration_ms: t0.elapsed().as_millis() as u64,
        }
    }

    fn measure_memory_benchmark() -> MemoryBenchmarkResult {
        const BYTES: usize = 64 * 1024 * 1024;
        let t0 = Instant::now();
        let from = vec![0xA5u8; BYTES];
        let mut to = vec![1u8; BYTES];
        let start = Instant::now();
        let mut moved = 0u64;
        while start.elapsed().as_millis() < 400 {
            to.copy_from_slice(&from);
            std::hint::black_box(&mut to);
            // Every byte is read once and written once.
            moved += 2 * BYTES as u64;
        }
        let gb = moved as f64 / (1024.0 * 1024.0 * 1024.0) / start.elapsed().as_secs_f64();
        drop((from, to));

        // How long one answer takes: a walk through 64 MB where every step
        // says where the next one is. The old walk came back to its start
        // after a short round and measured the cache of the processor.
        const LINES: usize = BYTES / 64;
        let mut order: Vec<u32> = (0..LINES as u32).collect();
        let mut seed = 0x9E37_79B9_7F4A_7C15u64;
        for i in (1..LINES).rev() {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            order.swap(i, (seed % i as u64) as usize);
        }
        let mut room = vec![[0u32; 16]; LINES];
        for (i, next) in order.iter().enumerate() {
            room[i][0] = *next;
        }
        let steps = 1_500_000u32;
        let start = Instant::now();
        let mut at = 0usize;
        for _ in 0..steps {
            at = room[at][0] as usize;
        }
        std::hint::black_box(at);
        let ns = start.elapsed().as_nanos() as f64 / f64::from(steps);
        MemoryBenchmarkResult {
            sequential_gb_per_sec: (gb * 10.0).round() / 10.0,
            random_latency_ns: (ns * 10.0).round() / 10.0,
            working_set_mb: (BYTES / (1024 * 1024)) as u64,
            duration_ms: t0.elapsed().as_millis() as u64,
        }
    }

    /// Opens a file so that reading it asks the drive and not the memory, where
    /// the system still keeps what was just written. The old test read from
    /// there and gave every drive the speed of memory.
    fn open_past_memory(path: &Path) -> std::io::Result<std::fs::File> {
        let mut o = std::fs::OpenOptions::new();
        o.read(true);
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::fs::OpenOptionsExt;
            o.custom_flags(0x2000_0000); // FILE_FLAG_NO_BUFFERING
        }
        #[cfg(target_os = "linux")]
        {
            use std::os::unix::fs::OpenOptionsExt;
            o.custom_flags(if cfg!(any(target_arch = "aarch64", target_arch = "arm")) {
                0x1_0000
            } else {
                0x4000
            }); // O_DIRECT
        }
        o.open(path)
    }

    fn measure_storage_benchmark(bench_dir: &Path) -> NexusResult<StorageBenchmarkResult> {
        const MB: usize = 1024 * 1024;
        const MOST: usize = 256;
        let t0 = Instant::now();
        std::fs::create_dir_all(bench_dir)?;
        let path = bench_dir.join(format!(".nexus_perf_{}.tmp", Uuid::new_v4()));
        let _cleanup = TempBenchFileGuard(path.clone());
        // Noise, so that no drive can squeeze it. Reading past the memory wants
        // room that starts at a multiple of 4096.
        let mut raw = vec![0u8; 4 * MB + 4096];
        let shift = raw.as_ptr().align_offset(4096);
        let room = &mut raw[shift..shift + 4 * MB];
        let mut seed = 0xA5A5_5A5A_F0F0_0F0Fu64;
        for b in room.chunks_exact_mut(8) {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            b.copy_from_slice(&seed.to_le_bytes());
        }
        let per_second = |mb: usize, t: &Instant| {
            (mb as f64 / t.elapsed().as_secs_f64().max(1e-6) * 10.0).round() / 10.0
        };

        let start = Instant::now();
        let mut written = 0usize;
        {
            let mut f = std::fs::File::create(&path)?;
            while written < MOST && (written < 16 || start.elapsed().as_millis() < 2500) {
                f.write_all(room)?;
                written += 4;
            }
            // Only now is it on the drive.
            f.sync_all()?;
        }
        let write = per_second(written, &start);

        let (mut read, mut small) = (0.0, 0.0);
        if let Ok(mut f) = Self::open_past_memory(&path) {
            let start = Instant::now();
            let mut done = 0usize;
            while done < written && start.elapsed().as_millis() < 2500 && f.read_exact(room).is_ok()
            {
                done += 4;
            }
            if done > 0 {
                read = per_second(done, &start);
                let pages = (written * MB / 4096) as u64;
                let start = Instant::now();
                let mut asked = 0u64;
                while start.elapsed().as_millis() < 600 {
                    seed = seed.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1);
                    f.seek(SeekFrom::Start((seed >> 16) % pages * 4096))?;
                    f.read_exact(&mut room[..4096])?;
                    asked += 1;
                }
                small = (asked as f64 / start.elapsed().as_secs_f64()).round();
            }
        }
        Ok(StorageBenchmarkResult {
            seq_write_mb_per_sec: write,
            seq_read_mb_per_sec: read,
            random_4k_iops: small,
            test_file_mb: written as u64,
            target_mount: bench_dir.to_string_lossy().into_owned(),
            duration_ms: t0.elapsed().as_millis() as u64,
        })
    }

    /// What the speed test is doing right now.
    pub fn benchmark_phase(&self) -> &'static str {
        ["", "cpu", "memory", "storage"]
            [usize::from(self.phase.load(std::sync::atomic::Ordering::Relaxed).min(3))]
    }

    pub async fn run_benchmark(
        &self,
        suite_mode: &str,
        client_gpu: Option<GpuBenchmarkResult>,
    ) -> NexusResult<BenchmarkRunRecord> {
        let mode = match suite_mode.trim().to_lowercase().as_str() {
            "full" | "cpu" | "memory" | "storage" | "gpu" => suite_mode.trim().to_lowercase(),
            _ => {
                return Err(NexusError::Validation(
                    "suite_mode must be one of: full, cpu, memory, storage, gpu".into(),
                ));
            }
        };

        let snap = self.snapshot()?;
        let logical_cores = snap.cpu.logical_cores.max(1);
        let bench_dir = self.data_dir.join("Benchmarks");

        let mode_clone = mode.clone();
        let phase = self.phase.clone();
        let (cpu_res, mem_res, storage_res, elapsed_ms) =
            tokio::task::spawn_blocking(move || -> NexusResult<_> {
                let start = Instant::now();
                let at = |n: u8| phase.store(n, std::sync::atomic::Ordering::Relaxed);
                at(1);
                let cpu = if mode_clone == "full" || mode_clone == "cpu" {
                    Some(Self::measure_cpu_benchmark(logical_cores))
                } else {
                    None
                };
                at(2);
                let mem = if mode_clone == "full" || mode_clone == "memory" {
                    Some(Self::measure_memory_benchmark())
                } else {
                    None
                };
                at(3);
                let storage = if mode_clone == "full" || mode_clone == "storage" {
                    let measured = Self::measure_storage_benchmark(&bench_dir);
                    at(0);
                    Some(measured?)
                } else {
                    None
                };
                at(0);
                Ok((cpu, mem, storage, start.elapsed().as_millis() as u64))
            })
            .await
            .map_err(|e| NexusError::Internal(format!("Benchmark worker failed: {}", e)))??;

        let gpu_duration = client_gpu.as_ref().and_then(|g| g.duration_ms).unwrap_or(0);

        let record = BenchmarkRunRecord {
            id: Uuid::new_v4().to_string(),
            suite_mode: mode,
            created_at: Utc::now().to_rfc3339(),
            hostname: snap.specs.hostname,
            os_summary: snap.specs.long_os_version,
            cpu_model: snap.cpu.model,
            logical_cores: snap.cpu.logical_cores,
            total_ram_bytes: snap.memory.total_bytes,
            cpu: cpu_res,
            memory: mem_res,
            storage: storage_res,
            gpu: client_gpu,
            total_duration_ms: elapsed_ms + gpu_duration,
            method: BENCHMARK_METHOD,
        };

        if let Some(db) = &self.db {
            let payload_json = serde_json::to_string(&record)?;
            db.with_conn(|conn| {
                conn.execute(
                    "INSERT INTO analyzer_benchmarks (id, suite_mode, hostname, cpu_model, payload_json, created_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                    params![
                        record.id,
                        record.suite_mode,
                        record.hostname,
                        record.cpu_model,
                        payload_json,
                        record.created_at
                    ],
                )?;
                conn.execute(
                    "DELETE FROM analyzer_benchmarks WHERE id NOT IN (
                        SELECT id FROM analyzer_benchmarks ORDER BY created_at DESC LIMIT 50
                    )",
                    [],
                )?;
                Ok(())
            })?;
        }

        Ok(record)
    }

    pub fn list_benchmarks(&self) -> NexusResult<Vec<BenchmarkRunRecord>> {
        let Some(db) = &self.db else {
            return Ok(Vec::new());
        };
        db.with_conn(|conn| {
            let mut stmt = conn.prepare(
                "SELECT payload_json FROM analyzer_benchmarks ORDER BY created_at DESC LIMIT 50",
            )?;
            let rows = stmt.query_map([], |row| row.get::<_, String>(0))?;
            let mut list = Vec::new();
            for r in rows {
                if let Ok(rec) = serde_json::from_str::<BenchmarkRunRecord>(&r?) {
                    if rec.method == BENCHMARK_METHOD {
                        list.push(rec);
                    }
                }
            }
            Ok(list)
        })
    }

    pub fn delete_benchmark(&self, id: &str) -> NexusResult<()> {
        let Some(db) = &self.db else {
            return Ok(());
        };
        db.with_conn(|conn| {
            conn.execute("DELETE FROM analyzer_benchmarks WHERE id = ?1", params![id])?;
            Ok(())
        })
    }

    // ========================================================================
    // System Intelligence — Evidence-Based Diagnostics Engine
    // ========================================================================

    /// Looks at the things that make a computer slow or fail, and says what to
    /// do about them. Every line rests on a reading.
    /// How worn the drives and the battery are. Asked again after some minutes at the earliest: it does not change faster.
    pub fn vitals(&self) -> crate::vitals::Vitals {
        const FRESH: std::time::Duration = std::time::Duration::from_secs(180);
        let Ok(mut kept) = self.vitals.lock() else { return crate::vitals::read() };
        match &*kept {
            Some((at, v)) if at.elapsed() < FRESH => v.clone(),
            _ => kept.insert((Instant::now(), crate::vitals::read())).1.clone(),
        }
    }

    pub fn diagnose_system(&self) -> NexusResult<SystemDiagnosticsReport> {
        let snap = self.snapshot()?;
        let startups = Self::list_startup_apps().unwrap_or_default();
        Ok(Self::judge(
            &snap,
            startups.iter().filter(|s| s.enabled).count(),
            &self.vitals(),
        ))
    }

    fn judge(snap: &FullSystemSnapshot, starting: usize, vitals: &crate::vitals::Vitals) -> SystemDiagnosticsReport {
        let size = Self::fmt_bytes_human;
        let mut findings: Vec<SystemDiagnosticFinding> = Vec::new();
        let mut say = |id: &str,
                       category: &str,
                       severity: &str,
                       title: String,
                       evidence: String,
                       explanation: &str,
                       recommendation: &str| {
            findings.push(SystemDiagnosticFinding {
                id: id.into(),
                category: category.into(),
                severity: severity.into(),
                title,
                evidence,
                explanation: explanation.into(),
                recommendation: recommendation.into(),
            })
        };

        let n = snap.history.len();
        let load = if n == 0 {
            snap.cpu.global_usage_pct
        } else {
            snap.history.iter().map(|p| p.cpu_pct).sum::<f32>() / n as f32
        };
        let evidence = format!("{load:.0}% busy on average while NEXUS was watching");
        if load >= 85.0 {
            say(
                "cpu_load",
                "Processor",
                "warning",
                "The processor works at its limit".into(),
                evidence,
                "Everything waits for its turn, and fans get loud.",
                "Look at the busiest programs in the overview and close what you do not need.",
            );
        } else {
            say(
                "cpu_load",
                "Processor",
                "healthy",
                "The processor has room".into(),
                evidence,
                "",
                "",
            );
        }
        if let Some(t) = snap.cpu.temperature_celsius {
            let evidence = format!("{t:.0} °C");
            if t >= 90.0 {
                say(
                    "cpu_heat",
                    "Processor",
                    "warning",
                    "The processor is very hot".into(),
                    evidence,
                    "From about 90 °C on it slows itself down to cool off.",
                    "Clean the fans and keep the air vents free.",
                );
            } else {
                say(
                    "cpu_heat",
                    "Processor",
                    "healthy",
                    "The processor is cool enough".into(),
                    evidence,
                    "",
                    "",
                );
            }
        }

        for p in snap.top_processes.iter().filter(|p| p.stuck) {
            say(
                &format!("stuck:{}", p.name),
                "Programs",
                "warning",
                format!("{} does not answer any more", p.name),
                format!("It holds {}", size(p.memory_bytes)),
                "It may only be busy, and come back by itself.",
                "Wait a minute. If nothing changes, end it under Live: what is not saved in it is lost.",
            );
        }

        let m = &snap.memory;
        let evidence = format!(
            "{} of {} free",
            size(m.available_bytes),
            size(m.total_bytes)
        );
        if m.usage_pct >= 90.0 || m.available_bytes < 700 * 1024 * 1024 {
            say(
                "memory",
                "Memory",
                "warning",
                "The memory is almost full".into(),
                evidence,
                "Windows then moves programs to the disk, and everything feels slow.",
                "Close programs and browser tabs you do not use.",
            );
        } else if m.usage_pct >= 80.0 {
            say(
                "memory",
                "Memory",
                "advisory",
                "The memory is getting full".into(),
                evidence,
                "There is still some room, but not for another large program.",
                "Close something before you start a game or a large file.",
            );
        } else {
            say(
                "memory",
                "Memory",
                "healthy",
                "There is enough memory".into(),
                evidence,
                "",
                "",
            );
        }

        const GB: u64 = 1024 * 1024 * 1024;
        // Sticks and network folders may be as full as they like.
        let fixed: Vec<&DriveInfo> = snap
            .drives
            .iter()
            .filter(|d| !d.is_removable && d.media_type != "Network" && d.total_bytes > 16 * GB)
            .collect();
        let mut tight = false;
        for d in &fixed {
            let name = d.mount_point.trim_end_matches('\\');
            let evidence = format!(
                "{} of {} free",
                size(d.available_bytes),
                size(d.total_bytes)
            );
            if d.available_bytes < 5 * GB || (d.usage_pct >= 95.0 && d.available_bytes < 20 * GB) {
                tight = true;
                say(
                    &format!("storage:{name}"),
                    "Storage",
                    "critical",
                    format!("{name} is full"),
                    evidence,
                    "Updates, downloads and saving can fail without room.",
                    "Open the System Cleaner, or move large files to another drive.",
                );
            } else if d.usage_pct >= 88.0 && d.available_bytes < 60 * GB {
                tight = true;
                say(
                    &format!("storage:{name}"),
                    "Storage",
                    "advisory",
                    format!("{name} is filling up"),
                    evidence,
                    "SSDs get slower when little is free.",
                    "Open the System Cleaner to see what can go.",
                );
            }
        }
        if !tight && !fixed.is_empty() {
            let most = fixed.iter().map(|d| d.available_bytes).min().unwrap_or(0);
            let what = if fixed.len() == 1 {
                "There is enough room on the drive"
            } else {
                "There is enough room on every drive"
            };
            say(
                "storage",
                "Storage",
                "healthy",
                what.into(),
                format!("at least {} free", size(most)),
                "",
                "",
            );
        }

        // What the drives say of themselves.
        let told: Vec<_> = vitals.drives.iter().filter(|d| d.verdict != "unknown").collect();
        for d in told.iter().filter(|d| d.verdict != "good") {
            let bad = d.verdict == "bad";
            say(
                &format!("drive:{}", d.model),
                "Drives",
                if bad { "critical" } else if d.errors > Some(0) || d.left_pct == Some(0) { "warning" } else { "advisory" },
                if bad { format!("{} is failing", d.model) } else { format!("{} needs an eye on it", d.model) },
                d.letters.join(" "),
                &d.why.join(" "),
                if bad { "Copy what matters to another drive today, then replace it." } else { "Keep a second copy of what matters to you." },
            );
        }
        if !told.is_empty() && told.iter().all(|d| d.verdict == "good") {
            let least = told.iter().filter_map(|d| d.left_pct).min();
            say(
                "drives",
                "Drives",
                "healthy",
                if told.len() == 1 { "The drive is healthy".into() } else { "The drives are healthy".into() },
                least.map_or_else(|| "none of them expects to fail".into(), |l| format!("at least {l}% of their life left")),
                "",
                "",
            );
        }

        let programs = if starting == 1 {
            "1 program starts with the computer".to_string()
        } else {
            format!("{starting} programs start with the computer")
        };
        if starting >= 10 {
            say(
                "startup",
                "Start-up",
                "advisory",
                "Many programs start by themselves".into(),
                programs,
                "Each makes the start longer and keeps some memory.",
                "Switch off what you do not need right away, under Start-up.",
            );
        } else {
            say(
                "startup",
                "Start-up",
                "healthy",
                "Few programs start by themselves".into(),
                programs,
                "",
                "",
            );
        }

        let days = snap.specs.uptime_secs / 86_400;
        if days >= 14 {
            say(
                "uptime",
                "System",
                "advisory",
                format!("On for {days} days without a restart"),
                String::new(),
                "Updates wait for a restart, and programs collect memory over time.",
                "Restart when it suits you.",
            );
        }
        let holds = vitals.battery.as_ref().and_then(|b| b.health_pct).or(snap.battery.health_pct.filter(|_| snap.battery.available));
        if let Some(left) = holds.filter(|h| *h >= 60.0) {
            say("battery", "Battery", "healthy", "The battery is in good shape".into(), format!("it holds {left:.0}% of what it held when it was new"), "", "");
        }
        if let Some(left) = holds.filter(|h| *h < 60.0)
        {
            say(
                "battery",
                "Battery",
                "advisory",
                "The battery has aged".into(),
                format!("It holds {left:.0}% of what it held when it was new"),
                "It is empty sooner than it used to be.",
                "A new battery helps if you often work without the charger.",
            );
        }

        let rank = |s: &str| {
            ["critical", "warning", "advisory"]
                .iter()
                .position(|x| *x == s)
                .unwrap_or(3)
        };
        findings.sort_by_key(|f| rank(&f.severity));
        let count = |s: &str| findings.iter().filter(|f| f.severity == s).count();
        let (critical_count, warning_count, advisory_count) =
            (count("critical"), count("warning"), count("advisory"));
        SystemDiagnosticsReport {
            generated_at: Utc::now().to_rfc3339(),
            overall_status: match critical_count + warning_count {
                0 if advisory_count == 0 => "Everything looks good".into(),
                0 => "Good, with a hint".into(),
                1 => "One thing needs you".into(),
                n => format!("{n} things need you"),
            },
            healthy_count: count("healthy"),
            advisory_count,
            warning_count,
            critical_count,
            findings,
        }
    }

    // ========================================================================
    // Branded Exportable NEXUS PC DNA Report (Self-Contained HTML & JSON)
    // ========================================================================

    fn html_escape(input: &str) -> String {
        input
            .replace('&', "&amp;")
            .replace('<', "&lt;")
            .replace('>', "&gt;")
            .replace('"', "&quot;")
            .replace('\'', "&#39;")
    }

    fn fmt_bytes_human(bytes: u64) -> String {
        const UNITS: [&str; 5] = ["B", "KB", "MB", "GB", "TB"];
        if bytes == 0 {
            return "0 B".into();
        }
        let exp = ((bytes as f64).ln() / 1024_f64.ln()).floor() as usize;
        let idx = exp.min(UNITS.len() - 1);
        let val = bytes as f64 / 1024_f64.powi(idx as i32);
        format!("{:.2} {}", val, UNITS[idx])
    }

    pub fn export_dna_report(
        &self,
        format: &str,
        output_dir: &Path,
    ) -> NexusResult<DnaReportExportResult> {
        let mut snap = self.snapshot()?;
        // A report is made to be sent. The addresses of this computer are not.
        for n in &mut snap.networks {
            n.mac_address = None;
            n.ip_addresses.clear();
        }
        let diag = self.diagnose_system()?;
        let benchmarks = self.list_benchmarks().unwrap_or_default();
        let latest_bench = benchmarks.first().cloned();
        let generated_at = Utc::now().to_rfc3339();
        let stamp = Local::now().format("%Y-%m-%d %H.%M.%S");
        let safe_host: String = snap
            .specs
            .hostname
            .chars()
            .map(|c| {
                if c.is_ascii_alphanumeric() || c == '-' {
                    c
                } else {
                    '_'
                }
            })
            .collect();

        std::fs::create_dir_all(output_dir)?;

        let fmt = format.trim().to_lowercase();
        let (filename, content) = if fmt == "json" {
            let payload = serde_json::json!({
                "report": "This computer, by NEXUS",
                "version": crate::VERSION,
                "generated_at": generated_at,
                "snapshot": snap,
                "diagnostics": diag,
                "latest_benchmark": latest_bench,
            });
            (
                format!("{safe_host} report {stamp}.json"),
                serde_json::to_string_pretty(&payload)?,
            )
        } else {
            let html = Self::render_report_html(&snap, &diag, latest_bench.as_ref());
            (format!("{safe_host} report {stamp}.html"), html)
        };

        let out_path = output_dir.join(&filename);
        std::fs::write(&out_path, content.as_bytes())?;

        Ok(DnaReportExportResult {
            filename,
            output_path: out_path.to_string_lossy().into_owned(),
            format: if fmt == "json" {
                "json".into()
            } else {
                "html".into()
            },
            size_bytes: content.len() as u64,
            content,
            generated_at,
        })
    }

    /// One page about this computer, to keep, print or send to somebody who
    /// helps. No addresses of network cards, no names of files.
    fn render_report_html(
        snap: &FullSystemSnapshot,
        diag: &SystemDiagnosticsReport,
        bench: Option<&BenchmarkRunRecord>,
    ) -> String {
        let esc = Self::html_escape;
        let size = Self::fmt_bytes_human;
        let row = |name: &str, value: Option<String>| {
            value
                .filter(|v| !v.trim().is_empty())
                .map_or(String::new(), |v| {
                    format!("<tr><th>{name}</th><td>{}</td></tr>", esc(&v))
                })
        };
        let join = |parts: &[Option<&str>]| {
            Some(
                parts
                    .iter()
                    .flatten()
                    .filter(|p| !p.is_empty())
                    .copied()
                    .collect::<Vec<_>>()
                    .join(" "),
            )
            .filter(|s| !s.is_empty())
        };
        let b = &snap.motherboard;
        let mut parts = String::new();
        parts += &row("Processor", Some(snap.cpu.model.clone()));
        parts += &row(
            "Cores",
            Some(match snap.cpu.physical_cores {
                Some(c) if c != snap.cpu.logical_cores => {
                    format!("{c}, {} threads", snap.cpu.logical_cores)
                }
                _ => snap.cpu.logical_cores.to_string(),
            }),
        );
        parts += &row("Memory", Some(size(snap.memory.total_bytes)));
        for a in &snap.gpu.adapters {
            parts += &row("Graphics", Some(a.model.clone()));
            parts += &row("Graphics driver", a.driver_version.clone());
        }
        if snap.gpu.adapters.is_empty() {
            parts += &row("Graphics", snap.gpu.model.clone());
        }
        parts += &row(
            "Computer",
            join(&[b.system_vendor.as_deref(), b.system_product.as_deref()]),
        );
        parts += &row(
            "Motherboard",
            join(&[b.board_vendor.as_deref(), b.board_model.as_deref()]),
        );
        parts += &row(
            "BIOS",
            join(&[b.bios_version.as_deref(), b.bios_release_date.as_deref()]),
        );
        parts += &row("System", Some(snap.specs.long_os_version.clone()));
        let drives: String = snap
            .drives
            .iter()
            .map(|d| {
                format!(
                    "<tr><th>{}</th><td>{}</td><td>{} free of {}</td></tr>",
                    esc(&d.mount_point),
                    esc(&[
                        d.name.as_str(),
                        d.media_type.as_str(),
                        d.file_system.as_str()
                    ]
                    .iter()
                    .filter(|p| !p.is_empty())
                    .copied()
                    .collect::<Vec<_>>()
                    .join(", ")),
                    size(d.available_bytes),
                    size(d.total_bytes)
                )
            })
            .collect();
        let health: String = diag
            .findings
            .iter()
            .map(|f| {
                let advice = [f.explanation.as_str(), f.recommendation.as_str()]
                    .iter()
                    .filter(|t| !t.is_empty())
                    .copied()
                    .collect::<Vec<_>>()
                    .join(" ");
                format!(
                    "<li class=\"{}\"><strong>{}</strong> <span>{}</span>{}</li>",
                    esc(&f.severity),
                    esc(&f.title),
                    esc(&f.evidence),
                    if advice.is_empty() {
                        String::new()
                    } else {
                        format!("<p>{}</p>", esc(&advice))
                    }
                )
            })
            .collect();
        let speed = bench.map_or(String::new(), |b| {
            let mut rows = String::new();
            if let Some(c) = &b.cpu {
                rows += &row(
                    "Processor, one core",
                    Some(format!("{:.0} points", c.single_thread_mops)),
                );
                rows += &row(
                    "Processor, all cores",
                    Some(format!("{:.0} points", c.multi_thread_mops)),
                );
            }
            if let Some(m) = &b.memory {
                rows += &row(
                    "Memory",
                    Some(format!(
                        "{:.1} GB per second, {:.0} ns until it answers",
                        m.sequential_gb_per_sec, m.random_latency_ns
                    )),
                );
            }
            if let Some(d) = &b.storage {
                rows += &row(
                    "Drive, writing",
                    Some(format!("{:.0} MB per second", d.seq_write_mb_per_sec)),
                );
                if d.seq_read_mb_per_sec > 0.0 {
                    rows += &row(
                        "Drive, reading",
                        Some(format!(
                            "{:.0} MB per second, {:.0} small pieces per second",
                            d.seq_read_mb_per_sec, d.random_4k_iops
                        )),
                    );
                }
            }
            if let Some(g) = b.gpu.as_ref().and_then(|g| g.shader_mpixels_per_sec) {
                rows += &row("Graphics", Some(format!("{g:.0} points")));
            }
            format!("<h2>Speed test</h2><table>{rows}</table>")
        });
        format!(
            r#"<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{host}, report by NEXUS</title>
<style>
  :root {{ color-scheme: light dark; --ink: #101828; --soft: #5b6475; --line: #dfe3ec; --paper: #fff; --good: #067647; --hint: #8a5a00; --bad: #b42318; }}
  @media (prefers-color-scheme: dark) {{ :root {{ --ink: #f2f5fb; --soft: #a4aec2; --line: #28344d; --paper: #0b1326; --good: #4ade9b; --hint: #fbbf24; --bad: #fb7185; }} }}
  body {{ margin: 0; padding: 48px 24px; font: 16px/1.5 system-ui, "Segoe UI", sans-serif; color: var(--ink); background: var(--paper); }}
  main {{ max-width: 760px; margin: 0 auto; }}
  h1 {{ margin: 0; font-size: 34px; letter-spacing: -0.02em; line-height: 1.15; }}
  h2 {{ margin: 40px 0 8px; font-size: 20px; letter-spacing: -0.01em; }}
  p {{ margin: 6px 0 0; color: var(--soft); }}
  table {{ width: 100%; border-collapse: collapse; }}
  th, td {{ padding: 10px 12px 10px 0; text-align: left; vertical-align: top; border-bottom: 1px solid var(--line); font-weight: 400; overflow-wrap: anywhere; }}
  th {{ width: 34%; color: var(--soft); }}
  ul {{ margin: 0; padding: 0; list-style: none; }}
  li {{ padding: 12px 0 12px 26px; border-bottom: 1px solid var(--line); position: relative; }}
  li::before {{ content: ""; position: absolute; left: 2px; top: 19px; width: 11px; height: 11px; border-radius: 50%; background: var(--good); }}
  li.advisory::before {{ background: var(--hint); }}
  li.warning::before, li.critical::before {{ background: var(--bad); }}
  li span {{ color: var(--soft); }}
  @media print {{ body {{ padding: 0; }} }}
</style>
</head>
<body>
<main>
  <h1>{host}</h1>
  <p>{status}. Written by NEXUS on {when}.</p>
  <h2>What is inside</h2>
  <table>{parts}</table>
  <h2>Drives</h2>
  <table>{drives}</table>
  <h2>Health</h2>
  <ul>{health}</ul>
  {speed}
</main>
</body>
</html>"#,
            host = esc(&snap.specs.hostname),
            status = esc(&diag.overall_status),
            when = Local::now().format("%-d %B %Y, %H:%M"),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn a_reading_has_the_basics() {
        let analyzer = PcAnalyzer::new();
        let snap = analyzer.snapshot().unwrap();
        assert!(snap.cpu.logical_cores >= 1);
        assert!(snap.memory.total_bytes > 0);
        assert!(!snap.specs.arch.is_empty());
    }

    #[test]
    fn test_startup_path_traversal_and_symlink_blocked() {
        let tmp = tempdir().unwrap();
        let autostart = tmp.path().join("autostart");
        std::fs::create_dir_all(&autostart).unwrap();

        let outside_victim = tmp.path().join("victim.desktop");
        std::fs::write(&outside_victim, "[Desktop Entry]\nName=Victim\n").unwrap();

        // 1. Lexical `..` traversal attempt MUST fail without touching victim.desktop
        let res =
            PcAnalyzer::set_xdg_startup_enabled_in_dir(&autostart, "xdg:../victim.desktop", false);
        assert!(res.is_err());
        let untouched = std::fs::read_to_string(&outside_victim).unwrap();
        assert!(!untouched.contains("Hidden=true"));

        // 2. Valid `.desktop` inside autostart directory succeeds cleanly
        let valid_desktop = autostart.join("nexus-helper.desktop");
        std::fs::write(
            &valid_desktop,
            "[Desktop Entry]\nName=NEXUS Helper\nExec=/usr/bin/true\n",
        )
        .unwrap();
        PcAnalyzer::set_xdg_startup_enabled_in_dir(&autostart, "xdg:nexus-helper.desktop", false)
            .unwrap();
        assert!(
            std::fs::read_to_string(&valid_desktop)
                .unwrap()
                .contains("Hidden=true")
        );

        PcAnalyzer::set_xdg_startup_enabled_in_dir(&autostart, "xdg:nexus-helper.desktop", true)
            .unwrap();
        assert!(
            !std::fs::read_to_string(&valid_desktop)
                .unwrap()
                .contains("Hidden=true")
        );
    }

    #[tokio::test]
    async fn test_performance_lab_and_diagnostics_persisted() {
        let tmp = tempdir().unwrap();
        let db = Database::open(&tmp.path().join("bench.db")).unwrap();
        let analyzer = PcAnalyzer::with_storage(db, tmp.path().to_path_buf());

        let run = analyzer.run_benchmark("full", None).await.unwrap();
        assert!(run.cpu.as_ref().unwrap().multi_thread_mops > 0.0);
        assert!(run.memory.as_ref().unwrap().sequential_gb_per_sec > 0.0);
        assert!(run.storage.as_ref().unwrap().seq_write_mb_per_sec > 0.0);

        // Verify zero leftover temporary benchmark files
        let bench_dir = tmp.path().join("Benchmarks");
        let leftovers: Vec<_> = std::fs::read_dir(&bench_dir).unwrap().flatten().collect();
        assert!(
            leftovers.is_empty(),
            "Benchmark temp file must be cleaned up"
        );

        let history = analyzer.list_benchmarks().unwrap();
        assert_eq!(history.len(), 1);
        assert_eq!(history[0].id, run.id);

        let diag = analyzer.diagnose_system().unwrap();
        assert!(!diag.findings.is_empty());

        let dna = analyzer
            .export_dna_report("html", &tmp.path().join("Exports"))
            .unwrap();
        assert!(dna.content.contains("What is inside") && dna.content.contains("Speed test"));
        for n in &analyzer.snapshot().unwrap().networks {
            assert!(
                n.mac_address
                    .as_deref()
                    .is_none_or(|m| !dna.content.contains(m)),
                "no address of a network card"
            );
        }
        assert!(Path::new(&dna.output_path).is_file());
    }

    #[test]
    fn a_program_is_found_in_its_command_line() {
        let dir = tempdir().unwrap();
        let app = dir.path().join("My App").join("app.exe");
        std::fs::create_dir_all(app.parent().unwrap()).unwrap();
        std::fs::write(&app, b"x").unwrap();
        let path = app.to_string_lossy().into_owned();
        for command in [
            format!("\"{path}\" --hidden"),
            format!("{path} --hidden"),
            path.clone(),
        ] {
            assert_eq!(
                program_in(&command).as_deref(),
                Some(app.as_path()),
                "{command}"
            );
            assert!(!leads_nowhere(&command));
        }
        let apps = |name: &str| (name == "APPS").then(|| dir.path().display().to_string());
        assert!(!leads_nowhere_with("%APPS%/My App/app.exe -x", apps));
        assert!(leads_nowhere_with("\"%APPS%/Gone/app.exe\" -x", apps));
        assert!(!leads_nowhere_with("%OTHER%/Gone/app.exe", apps));
        // A name that stands for itself is read once, and one alone is only a sign.
        let itself = |_: &str| Some("%PATH%;C:".to_string());
        assert_eq!(opened("%PATH%/a.exe 100%", itself).as_deref(), Some("%PATH%;C:/a.exe 100%"));
        assert!(leads_nowhere(&format!(
            "{}/Gone App/app.exe /background",
            dir.path().display()
        )));
        // Without a full path nobody can tell.
        for unsure in [
            "rundll32.exe shell32.dll,Run",
            "nexus --start",
            "%NOT_SET_ANYWHERE%/x.exe",
            "",
        ] {
            assert!(!leads_nowhere(unsure), "{unsure}");
        }
    }

    #[test]
    fn a_laptop_with_two_cards() {
        use crate::gpu_counter::CardReading;
        let card =
            |model: &str, vendor: &str, integrated: bool, mb: Option<u64>| GpuAdapterDetail {
                index: 0,
                model: model.into(),
                vendor: vendor.into(),
                driver_version: None,
                driver_date: None,
                vram_total_mb: mb,
                vram_used_mb: None,
                usage_pct: None,
                temperature_celsius: Some(40.0),
                bus_info: None,
                integrated,
                shared_total_mb: None,
                shared_used_mb: None,
                engines: Vec::new(),
                programs: Vec::new(),
                processes: Vec::new(),
            };
        let mut gpu = GpuTelemetry::nothing("");
        gpu.adapters = vec![
            card(
                "NVIDIA GeForce RTX 5050 Laptop GPU",
                "NVIDIA",
                false,
                Some(8151),
            ),
            card(
                "Intel(R) UHD Graphics",
                "Intel Corporation",
                true,
                Some(128),
            ),
        ];
        let read = |name: &str, luid: u64, pct: f32, heat: Option<f32>| CardReading {
            luids: vec![luid],
            name: name.into(),
            usage_pct: Some(pct),
            temperature_celsius: heat,
            own_used_mb: Some(10),
            ..Default::default()
        };
        // Windows lists the Intel first, and the NVIDIA twice.
        join_readings(
            &mut gpu,
            vec![
                read("Intel(R) UHD Graphics", 1, 79.0, None),
                read("NVIDIA GeForce RTX 5050 Laptop GPU", 2, 0.0, Some(55.0)),
                read("NVIDIA GeForce RTX 5050 Laptop GPU", 3, 0.0, None),
            ],
        );
        assert_eq!(
            (gpu.usage_pct, gpu.temperature_celsius),
            (Some(0.0), Some(55.0)),
            "the RTX keeps its own numbers"
        );
        assert_eq!(gpu.adapters[1].usage_pct, Some(79.0));
        assert_eq!(
            gpu.adapters[1].temperature_celsius, None,
            "no heat of another card"
        );
        // Without names from the registry the cards of Windows are used.
        let mut bare = GpuTelemetry::nothing("Looking");
        join_readings(
            &mut bare,
            vec![
                read("Intel(R) UHD Graphics", 1, 79.0, None),
                read("NVIDIA GeForce RTX 5050 Laptop GPU", 2, 3.0, None),
            ],
        );
        assert_eq!(
            (bare.model.as_deref(), bare.usage_pct, bare.adapters.len()),
            (Some("NVIDIA GeForce RTX 5050 Laptop GPU"), Some(3.0), 2)
        );
        let names = std::collections::HashMap::from([
            (1, "dwm.exe".to_string()),
            (2, "game.exe".to_string()),
            (3, "game.exe".to_string()),
        ]);
        let list = programs_of(&[(1, 5.0), (2, 20.0), (3, 2.5), (9, 1.0)], &names);
        assert_eq!(
            list.iter()
                .map(|p| (p.kind.as_str(), p.pct))
                .collect::<Vec<_>>(),
            [("game", 22.5), ("dwm", 5.0)]
        );
    }

    #[test]
    fn the_health_check_names_what_needs_care() {
        let mut snap = PcAnalyzer::new().snapshot().unwrap();
        const GB: u64 = 1 << 30;
        let drive = |mount: &str, total: u64, free: u64, removable: bool| DriveInfo {
            name: mount.into(),
            mount_point: mount.into(),
            file_system: "NTFS".into(),
            media_type: "SSD".into(),
            total_bytes: total * GB,
            available_bytes: free * GB,
            used_bytes: (total - free) * GB,
            usage_pct: ((total - free) * 100 / total) as f32,
            is_removable: removable,
            health_status: None,
        };
        snap.memory = MemoryTelemetry {
            total_bytes: 16 * GB,
            available_bytes: 8 * GB,
            usage_pct: 50.0,
            ..snap.memory
        };
        snap.cpu.temperature_celsius = Some(50.0);
        snap.history.clear();
        snap.cpu.global_usage_pct = 5.0;
        snap.specs.uptime_secs = 3600;
        snap.battery.available = false;
        snap.drives = vec![drive("C:\\", 500, 200, false), drive("E:\\", 32, 0, true)];
        let mut own = crate::vitals::Vitals::default();
        let fine = PcAnalyzer::judge(&snap, 3, &own);
        assert_eq!(
            fine.overall_status, "Everything looks good",
            "{:?}",
            fine.findings
        );
        assert!(
            fine.findings.iter().all(|f| f.severity == "healthy"),
            "a full stick is nobody's illness"
        );

        snap.drives.push(drive("D:\\", 1000, 3, false));
        snap.memory.usage_pct = 95.0;
        let bad = PcAnalyzer::judge(&snap, 12, &own);
        assert_eq!(
            (bad.critical_count, bad.warning_count, bad.advisory_count),
            (1, 1, 1)
        );
        assert_eq!(bad.findings[0].title, "D: is full");
        assert!(
            bad.findings
                .iter()
                .filter(|f| f.severity != "healthy")
                .all(|f| !f.recommendation.is_empty())
        );

        // What the drives, the battery and the programs say of themselves.
        snap.drives.truncate(2);
        snap.memory.usage_pct = 50.0;
        let one = |model: &str, verdict: &'static str, left: Option<u8>| crate::vitals::Drive { model: model.into(), verdict, left_pct: left, why: if verdict == "good" { vec![] } else { vec!["Why.".into()] }, ..Default::default() };
        own.drives = vec![one("A", "good", Some(97)), one("B", "good", Some(80)), one("C", "unknown", None)];
        own.battery = Some(crate::vitals::Battery { health_pct: Some(86.9), ..Default::default() });
        snap.top_processes.iter_mut().for_each(|p| p.stuck = false);
        let fine = PcAnalyzer::judge(&snap, 3, &own);
        let said = |r: &SystemDiagnosticsReport, id: &str| r.findings.iter().find(|f| f.id == id).map(|f| (f.severity.clone(), f.evidence.clone()));
        assert_eq!(said(&fine, "drives"), Some(("healthy".into(), "at least 80% of their life left".into())));
        assert_eq!(said(&fine, "battery"), Some(("healthy".into(), "it holds 87% of what it held when it was new".into())));
        own.drives[1] = one("B", "bad", Some(80));
        own.battery = Some(crate::vitals::Battery { health_pct: Some(44.0), ..Default::default() });
        snap.top_processes = vec![ProcessSummary { pid: 7, name: "Editor".into(), cpu_pct: 0.0, memory_bytes: 1 << 20, count: 1, stuck: true }];
        let bad = PcAnalyzer::judge(&snap, 3, &own);
        assert_eq!((bad.critical_count, bad.warning_count, bad.advisory_count), (1, 1, 1), "{:?}", bad.findings);
        assert_eq!((bad.findings[0].title.as_str(), said(&bad, "drives")), ("B is failing", None));
        assert_eq!(said(&bad, "stuck:Editor").map(|f| f.0), Some("warning".into()));
    }
}
