use crate::db::Database;
use crate::error::{NexusError, NexusResult};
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
    pub l1_cache_kb: Option<u64>,
    pub l2_cache_kb: Option<u64>,
    pub l3_cache_kb: Option<u64>,
    pub stepping_info: Option<String>,
    pub instruction_sets: Vec<String>,
    pub global_usage_pct: f32,
    pub per_core_usage_pct: Vec<f32>,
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
    pub slots_populated: Option<String>,
    pub hardware_detail_note: String,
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
    pub cpu_pct: f32,
    pub memory_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TelemetryPoint {
    pub timestamp_ms: i64,
    pub cpu_pct: f32,
    pub ram_pct: f32,
    pub gpu_pct: Option<f32>,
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
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StorageEntrySummary {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub size_bytes: u64,
    pub pct_of_scanned: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StorageAnalysisReport {
    pub root_path: String,
    pub total_scanned_bytes: u64,
    pub file_count: u64,
    pub dir_count: u64,
    pub top_entries: Vec<StorageEntrySummary>,
    pub largest_files: Vec<StorageEntrySummary>,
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
    pub interpretive_tier: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MemoryBenchmarkResult {
    pub sequential_gb_per_sec: f64,
    pub random_latency_ns: f64,
    pub working_set_mb: u64,
    pub duration_ms: u64,
    pub interpretive_tier: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StorageBenchmarkResult {
    pub seq_write_mb_per_sec: f64,
    pub seq_read_mb_per_sec: f64,
    pub random_4k_iops: f64,
    pub test_file_mb: u64,
    pub target_mount: String,
    pub duration_ms: u64,
    pub interpretive_tier: String,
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
}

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
#[cfg(target_os = "windows")]
mod win32_ffi {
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

    #[repr(C)]
    struct ProcessEntry32W {
        dw_size: u32,
        cnt_usage: u32,
        th32_process_id: u32,
        th32_default_heap_id: usize,
        th32_module_id: u32,
        cnt_threads: u32,
        th32_parent_process_id: u32,
        pc_pri_class_base: i32,
        dw_flags: u32,
        sz_exe_file: [u16; 260],
    }

    #[repr(C)]
    struct ProcessMemoryCounters {
        cb: u32,
        page_fault_count: u32,
        peak_working_set_size: usize,
        working_set_size: usize,
        quota_peak_paged_pool_usage: usize,
        quota_paged_pool_usage: usize,
        quota_peak_non_paged_pool_usage: usize,
        quota_non_paged_pool_usage: usize,
        pagefile_usage: usize,
        peak_pagefile_usage: usize,
    }

    #[repr(C)]
    #[derive(Copy, Clone)]
    struct MibIfRow {
        wsz_name: [u16; 256],
        dw_index: u32,
        dw_type: u32,
        dw_mtu: u32,
        dw_speed: u32,
        dw_phys_addr_len: u32,
        b_phys_addr: [u8; 8],
        dw_admin_status: u32,
        dw_oper_status: u32,
        dw_last_change: u32,
        dw_in_octets: u32,
        dw_in_ucast_pkts: u32,
        dw_in_nucast_pkts: u32,
        dw_in_discards: u32,
        dw_in_errors: u32,
        dw_in_unknown_protos: u32,
        dw_out_octets: u32,
        dw_out_ucast_pkts: u32,
        dw_out_nucast_pkts: u32,
        dw_out_discards: u32,
        dw_out_errors: u32,
        dw_out_qlen: u32,
        dw_descr_len: u32,
        b_descr: [u8; 256],
    }

    #[link(name = "kernel32")]
    extern "system" {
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
        fn CreateToolhelp32Snapshot(dw_flags: u32, th32_process_id: u32) -> isize;
        fn Process32FirstW(h_snapshot: isize, lppe: *mut ProcessEntry32W) -> i32;
        fn Process32NextW(h_snapshot: isize, lppe: *mut ProcessEntry32W) -> i32;
        fn OpenProcess(dw_desired_access: u32, b_inherit_handle: i32, dw_process_id: u32) -> isize;
        fn CloseHandle(h_object: isize) -> i32;
        fn K32GetProcessMemoryInfo(
            process: isize,
            ppsmem_counters: *mut ProcessMemoryCounters,
            cb: u32,
        ) -> i32;
    }

    #[link(name = "ntdll")]
    extern "system" {
        fn NtQuerySystemInformation(
            system_information_class: u32,
            system_information: *mut core::ffi::c_void,
            system_information_length: u32,
            return_length: *mut u32,
        ) -> i32;
    }

    #[link(name = "iphlpapi")]
    extern "system" {
        fn GetIfTable(p_if_table: *mut u8, pdw_size: *mut u32, b_order: i32) -> u32;
    }

    #[link(name = "advapi32")]
    extern "system" {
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
                    hardware_detail_note: "Memory telemetry unavailable".into(),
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
                hardware_detail_note: "Live physical & pagefile counters via Win32 GlobalMemoryStatusEx; SMBIOS DIMM SPD clocks require elevated WMI access.".into(),
            }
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
                    format!("Local Disk ({}:)", letter)
                } else {
                    format!("{} ({}:)", s, letter)
                }
            } else {
                format!("Local Disk ({}:)", letter)
            };
            let fs_name = if ok_vol != 0 {
                let s = from_wide_nul(&fs_buf);
                if s.is_empty() {
                    "NTFS".into()
                } else {
                    s
                }
            } else {
                "NTFS".into()
            };
            let used = total.saturating_sub(avail);
            let pct = ((used as f64 / total as f64) * 1000.0).round() as f32 / 10.0;
            let media_type = match dtype {
                2 => "Removable",
                4 => "Network Share",
                _ => "Local Disk / SSD",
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

    pub fn read_networks(
        prev_totals: &mut HashMap<u32, (u64, u64)>,
        dt_secs: f64,
    ) -> (Vec<NetworkInterfaceStats>, u64, u64) {
        let mut stats = Vec::new();
        let mut total_rx_bps = 0u64;
        let mut total_tx_bps = 0u64;

        unsafe {
            let mut size = 0u32;
            let _ = GetIfTable(std::ptr::null_mut(), &mut size, 1);
            if size < 4 || size > 4 * 1024 * 1024 {
                return (stats, 0, 0);
            }
            let mut buf = vec![0u8; size as usize];
            if GetIfTable(buf.as_mut_ptr(), &mut size, 1) != 0 {
                return (stats, 0, 0);
            }

            let num_entries = u32::from_ne_bytes([buf[0], buf[1], buf[2], buf[3]]) as usize;
            let row_size = std::mem::size_of::<MibIfRow>();
            // MIB_IFTABLE has DWORD dwNumEntries followed by MIB_IFROW table[] (4-byte aligned)
            let rows_offset = 4usize;

            for i in 0..num_entries.min(64) {
                let start = rows_offset + i * row_size;
                if start + row_size > buf.len() {
                    break;
                }
                let row: MibIfRow =
                    std::ptr::read_unaligned(buf.as_ptr().add(start) as *const MibIfRow);

                // Skip loopback (MIB_IF_TYPE_LOOPBACK == 24)
                if row.dw_type == 24 {
                    continue;
                }
                let dlen = (row.dw_descr_len as usize).min(row.b_descr.len());
                let name = String::from_utf8_lossy(&row.b_descr[..dlen])
                    .trim_matches(char::from(0))
                    .trim()
                    .to_string();
                if name.is_empty() || name.to_lowercase().contains("loopback") {
                    continue;
                }

                let rx_total = row.dw_in_octets as u64;
                let tx_total = row.dw_out_octets as u64;
                if rx_total == 0 && tx_total == 0 && row.dw_oper_status < 4 {
                    continue;
                }

                let (rx_bps, tx_bps) =
                    if let Some(&(prev_rx, prev_tx)) = prev_totals.get(&row.dw_index) {
                        let drx = rx_total.wrapping_sub(prev_rx);
                        let dtx = tx_total.wrapping_sub(prev_tx);
                        ((drx as f64 / dt_secs) as u64, (dtx as f64 / dt_secs) as u64)
                    } else {
                        (0, 0)
                    };
                prev_totals.insert(row.dw_index, (rx_total, tx_total));
                total_rx_bps += rx_bps;
                total_tx_bps += tx_bps;

                let mac_len = (row.dw_phys_addr_len as usize).min(row.b_phys_addr.len());
                let mac_address =
                    if mac_len >= 6 && row.b_phys_addr[..mac_len].iter().any(|&b| b != 0) {
                        Some(
                            row.b_phys_addr[..mac_len]
                                .iter()
                                .map(|b| format!("{:02X}", b))
                                .collect::<Vec<_>>()
                                .join(":"),
                        )
                    } else {
                        None
                    };

                let interface_type = match row.dw_type {
                    6 => "Ethernet".into(),
                    71 => "Wi-Fi (802.11)".into(),
                    53 | 131 => "Virtual / Tunnel".into(),
                    _ => "Network Adapter".into(),
                };
                let oper_state = if row.dw_oper_status >= 4 {
                    "Up".into()
                } else {
                    "Down".into()
                };
                let link_speed_mbps = if row.dw_speed > 0 && row.dw_speed < u32::MAX {
                    Some((row.dw_speed as u64) / 1_000_000)
                } else {
                    None
                };
                let mtu = if row.dw_mtu > 0 {
                    Some(row.dw_mtu as u64)
                } else {
                    None
                };

                stats.push(NetworkInterfaceStats {
                    name,
                    interface_type,
                    oper_state,
                    mac_address,
                    ip_addresses: Vec::new(),
                    link_speed_mbps,
                    mtu,
                    is_loopback: false,
                    total_rx_bytes: rx_total,
                    total_tx_bytes: tx_total,
                    rx_bytes_per_sec: rx_bps,
                    tx_bytes_per_sec: tx_bps,
                });
            }
        }
        (stats, total_rx_bps, total_tx_bps)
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
                    note: "Desktop AC power (no battery pack installed)".into(),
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
                    "AC Connected".into()
                }),
                0 => Some("Discharging".into()),
                _ => Some("Unknown".into()),
            };
            Some(BatteryTelemetry {
                available: true,
                charge_pct: charge,
                status,
                health_pct: None,
                note: "Live Win32 Power Manager telemetry".into(),
            })
        }
    }

    pub fn read_top_processes() -> (Vec<ProcessSummary>, usize) {
        const TH32CS_SNAPPROCESS: u32 = 0x00000002;
        const PROCESS_QUERY_LIMITED_INFORMATION: u32 = 0x1000;
        let mut procs = Vec::new();
        let mut total_count = 0usize;
        unsafe {
            let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
            if snap == -1 || snap == 0 {
                return (procs, 0);
            }
            let mut entry: ProcessEntry32W = std::mem::zeroed();
            entry.dw_size = std::mem::size_of::<ProcessEntry32W>() as u32;
            if Process32FirstW(snap, &mut entry) != 0 {
                loop {
                    total_count += 1;
                    let pid = entry.th32_process_id;
                    if pid != 0 && pid != 4 {
                        let name = from_wide_nul(&entry.sz_exe_file);
                        let mut mem_bytes = 0u64;
                        let hproc = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
                        if hproc != 0 {
                            let mut pmc: ProcessMemoryCounters = std::mem::zeroed();
                            pmc.cb = std::mem::size_of::<ProcessMemoryCounters>() as u32;
                            if K32GetProcessMemoryInfo(hproc, &mut pmc, pmc.cb) != 0 {
                                mem_bytes = pmc.working_set_size as u64;
                            }
                            let _ = CloseHandle(hproc);
                        }
                        if !name.is_empty() {
                            procs.push(ProcessSummary {
                                pid,
                                name,
                                cpu_pct: 0.0,
                                memory_bytes: mem_bytes,
                            });
                        }
                    }
                    if Process32NextW(snap, &mut entry) == 0 {
                        break;
                    }
                }
            }
            let _ = CloseHandle(snap);
        }
        procs.sort_by(|a, b| b.memory_bytes.cmp(&a.memory_bytes));
        procs.truncate(12);
        (procs, total_count)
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
                    if s.is_empty() {
                        None
                    } else {
                        Some(s)
                    }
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

    pub fn enum_reg_string_values(full_key: &str) -> Vec<(String, String)> {
        let mut out = Vec::new();
        let Some((hive, subkey)) = split_hive(full_key) else {
            return out;
        };
        unsafe {
            let mut hkey: usize = 0;
            let sub_w = to_wide(subkey);
            if RegOpenKeyExW(hive, sub_w.as_ptr(), 0, KEY_READ, &mut hkey) != 0 {
                return out;
            }
            let mut idx = 0u32;
            loop {
                let mut name_buf = [0u16; 512];
                let mut name_len = name_buf.len() as u32;
                let mut vtype = 0u32;
                let mut data_buf = [0u8; 2048];
                let mut data_len = data_buf.len() as u32;
                let st = RegEnumValueW(
                    hkey,
                    idx,
                    name_buf.as_mut_ptr(),
                    &mut name_len,
                    std::ptr::null(),
                    &mut vtype,
                    data_buf.as_mut_ptr(),
                    &mut data_len,
                );
                if st != 0 {
                    break;
                }
                idx += 1;
                if vtype == REG_SZ || vtype == REG_EXPAND_SZ {
                    let name = OsString::from_wide(&name_buf[..name_len as usize])
                        .to_string_lossy()
                        .to_string();
                    let wslice = std::slice::from_raw_parts(
                        data_buf.as_ptr() as *const u16,
                        (data_len as usize) / 2,
                    );
                    let val = from_wide_nul(wslice);
                    if !name.is_empty() && !val.is_empty() {
                        out.push((name, val));
                    }
                }
            }
            let _ = RegCloseKey(hkey);
        }
        out
    }

    pub fn enum_reg_binary_first_byte(full_key: &str) -> HashMap<String, u8> {
        let mut map = HashMap::new();
        let Some((hive, subkey)) = split_hive(full_key) else {
            return map;
        };
        unsafe {
            let mut hkey: usize = 0;
            let sub_w = to_wide(subkey);
            if RegOpenKeyExW(hive, sub_w.as_ptr(), 0, KEY_READ, &mut hkey) != 0 {
                return map;
            }
            let mut idx = 0u32;
            loop {
                let mut name_buf = [0u16; 512];
                let mut name_len = name_buf.len() as u32;
                let mut vtype = 0u32;
                let mut data_buf = [0u8; 256];
                let mut data_len = data_buf.len() as u32;
                let st = RegEnumValueW(
                    hkey,
                    idx,
                    name_buf.as_mut_ptr(),
                    &mut name_len,
                    std::ptr::null(),
                    &mut vtype,
                    data_buf.as_mut_ptr(),
                    &mut data_len,
                );
                if st != 0 {
                    break;
                }
                idx += 1;
                if vtype == REG_BINARY && data_len >= 1 {
                    let name = OsString::from_wide(&name_buf[..name_len as usize])
                        .to_string_lossy()
                        .to_string();
                    map.insert(name, data_buf[0]);
                }
            }
            let _ = RegCloseKey(hkey);
        }
        map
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
        let firmware_mode = if secure_boot.is_some() {
            Some("UEFI".into())
        } else {
            Some("UEFI / Legacy BIOS".into())
        };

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
            note: "Read from Windows Hardware Description SMBIOS Registry.".into(),
        }
    }
}

#[cfg(target_os = "windows")]
struct AnalyzerState {
    prev_cpu_idle: u64,
    prev_cpu_total: u64,
    prev_per_core: Vec<(u64, u64)>,
    prev_net_totals: HashMap<u32, (u64, u64)>,
    last_net_sample: Instant,
    history: VecDeque<TelemetryPoint>,
    cached_gpu: Option<(Instant, GpuTelemetry)>,
    last_overview: Option<(Instant, FullSystemSnapshot)>,
    cpu_model: String,
    cpu_vendor: String,
    cpu_mhz: u64,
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
    db: Option<Database>,
    data_dir: PathBuf,
}

impl Default for PcAnalyzer {
    fn default() -> Self {
        Self::new()
    }
}

/// RAII cleanup guard ensuring temporary storage benchmark files are always deleted
struct TempBenchFileGuard(PathBuf);

impl Drop for TempBenchFileGuard {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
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
                last_net_sample: Instant::now(),
                history: VecDeque::with_capacity(MAX_HISTORY_SAMPLES),
                cached_gpu: None,
                last_overview: None,
                cpu_model,
                cpu_vendor,
                cpu_mhz,
                cpu_stepping,
                cpu_flags: detect_cpu_instruction_sets(),
                logical_cores: cores,
                motherboard: win32_ffi::probe_windows_motherboard(),
                os_specs,
            })),
            gpu_probe_running: Default::default(),
            db: None,
            data_dir: std::env::temp_dir(),
        }
    }

    #[cfg(not(target_os = "windows"))]
    pub fn new() -> Self {
        let mut sys = System::new_all();
        sys.refresh_cpu_all();
        let disks = Disks::new_with_refreshed_list();
        let networks = Networks::new_with_refreshed_list();
        let components = Components::new_with_refreshed_list();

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
            db: None,
            data_dir: std::env::temp_dir(),
        }
    }

    fn resolve_gpu_cached(&self, overview_mode: bool) -> NexusResult<GpuTelemetry> {
        let cached = self
            .state
            .lock()
            .map_err(|_| NexusError::Internal("Analyzer mutex poisoned".into()))?
            .cached_gpu
            .clone();
        let fresh = cached.as_ref().is_some_and(|(ts, g)| {
            let ttl = if g.usage_pct.is_none() {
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
            // The overview answers at once. Asking the driver takes up to a
            // second or two, and the first page used to wait for it.
            other if overview_mode => {
                self.refresh_gpu_in_background();
                other.map(|(_, g)| g).unwrap_or_else(|| GpuTelemetry {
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
                    note: "Detecting graphics hardware".into(),
                })
            }
            _ => {
                // Outside the state mutex, so other readers are not blocked.
                let probed = Self::probe_gpu();
                if let Ok(mut guard) = self.state.lock() {
                    guard.cached_gpu = Some((Instant::now(), probed.clone()));
                }
                probed
            }
        };
        if let Some(load) = crate::gpu_counter::sample() {
            gpu.usage_pct = Some(load.usage_pct);
            gpu.vram_used_mb = load.vram_used_mb.or(gpu.vram_used_mb);
            if let Some(first) = gpu.adapters.first_mut() {
                first.usage_pct = gpu.usage_pct;
                first.vram_used_mb = gpu.vram_used_mb;
            }
            if gpu.detected && gpu.note.contains("requires vendor SMI") {
                gpu.note = "Live load from the Windows GPU counters".into();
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
        self.snapshot_inner(true)
    }

    #[cfg(target_os = "windows")]
    fn snapshot_inner(&self, include_processes: bool) -> NexusResult<FullSystemSnapshot> {
        let gpu = self.resolve_gpu_cached(!include_processes)?;
        let mut guard = self
            .state
            .lock()
            .map_err(|_| NexusError::Internal("Analyzer mutex poisoned".into()))?;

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
            physical_cores: None,
            logical_cores: guard.logical_cores,
            frequency_mhz: guard.cpu_mhz,
            max_frequency_mhz: if guard.cpu_mhz > 0 {
                Some(guard.cpu_mhz)
            } else {
                None
            },
            l1_cache_kb: None,
            l2_cache_kb: None,
            l3_cache_kb: None,
            stepping_info: guard.cpu_stepping.clone(),
            instruction_sets: guard.cpu_flags.clone(),
            global_usage_pct: global_cpu,
            per_core_usage_pct,
            temperature_celsius: None,
        };

        let memory = win32_ffi::read_memory();
        let ram_pct = memory.usage_pct;
        let drives = win32_ffi::read_drives();
        let (net_stats, total_rx_bps, total_tx_bps) =
            win32_ffi::read_networks(&mut guard.prev_net_totals, dt_secs);

        let battery = win32_ffi::read_battery_fast().unwrap_or_else(Self::probe_battery);
        let (procs, proc_count) = if include_processes {
            win32_ffi::read_top_processes()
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
            .map_err(|_| NexusError::Internal("Analyzer mutex poisoned".into()))?;

        let dt_secs = guard.last_net_sample.elapsed().as_secs_f64().max(0.2);
        guard.sys.refresh_cpu_all();
        guard.sys.refresh_memory();
        if include_processes {
            guard.sys.refresh_processes(sysinfo::ProcessesToUpdate::All);
        }
        guard.disks.refresh_list();
        guard.networks.refresh();
        guard.components.refresh();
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
            .map(|c| (c.cpu_usage() * 10.0).round() / 10.0)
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
            .map(|c| c.temperature())
            .filter(|t| t.is_finite() && *t > 0.0 && *t < 150.0);

        let cpu = CpuTelemetry {
            model: cpu_model,
            vendor: cpu_vendor,
            architecture: std::env::consts::ARCH.to_string(),
            physical_cores: guard.sys.physical_core_count(),
            logical_cores: logical_cpus_len,
            frequency_mhz: freq_mhz,
            max_frequency_mhz: guard.static_cpu.max_frequency_mhz,
            l1_cache_kb: guard.static_cpu.l1_cache_kb,
            l2_cache_kb: guard.static_cpu.l2_cache_kb,
            l3_cache_kb: guard.static_cpu.l3_cache_kb,
            stepping_info: guard.static_cpu.stepping_info.clone(),
            instruction_sets: guard.static_cpu.instruction_sets.clone(),
            global_usage_pct: global_cpu,
            per_core_usage_pct: per_core,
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
        let memory = MemoryTelemetry {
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
            hardware_detail_note: "Live /proc/meminfo physical, buffer/cache & swap counters; physical DIMM SPD table requires root dmidecode.".into(),
        };

        // Drives
        let mut drives = Vec::new();
        for d in guard.disks.list() {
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
                    DiskKind::HDD => "HDD".to_string(),
                    DiskKind::Unknown(_) => "Virtual / Volume".to_string(),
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
            let lower = iface.to_lowercase();
            let is_loopback = iface == "lo" || lower.contains("loopback");
            if is_loopback {
                continue;
            }
            let rx_bps = (data.received() as f64 / dt_secs) as u64;
            let tx_bps = (data.transmitted() as f64 / dt_secs) as u64;
            total_rx_bps += rx_bps;
            total_tx_bps += tx_bps;

            let sys_net = Path::new("/sys/class/net").join(iface);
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
                "Wi-Fi (802.11)".into()
            } else if lower.starts_with("en") || lower.starts_with("eth") {
                "Ethernet".into()
            } else if lower.starts_with("docker")
                || lower.starts_with("veth")
                || lower.starts_with("br-")
                || lower.starts_with("tun")
                || lower.starts_with("wg")
            {
                "Virtual / Bridge".into()
            } else {
                "Network Interface".into()
            };

            net_stats.push(NetworkInterfaceStats {
                name: iface.clone(),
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
        let all_procs = guard.sys.processes();
        let process_count = all_procs.len();
        let boot_secs = System::boot_time();
        let boot_time_utc = if boot_secs > 0 {
            Utc.timestamp_opt(boot_secs as i64, 0)
                .single()
                .map(|dt: DateTime<Utc>| dt.to_rfc3339())
        } else {
            None
        };

        let specs = SystemSpecs {
            os_name: System::name().unwrap_or_else(|| std::env::consts::OS.to_string()),
            os_version: System::os_version().unwrap_or_else(|| "Unknown".into()),
            long_os_version: System::long_os_version()
                .unwrap_or_else(|| std::env::consts::OS.to_string()),
            kernel_version: System::kernel_version().unwrap_or_else(|| "Unknown".into()),
            hostname: System::host_name().unwrap_or_else(|| "localhost".into()),
            arch: std::env::consts::ARCH.to_string(),
            uptime_secs: System::uptime(),
            boot_time_utc,
            timezone: Local::now().format("%Z (UTC%:z)").to_string(),
            logical_cpus: logical_cpus_len,
            process_count,
        };

        let mut procs: Vec<ProcessSummary> = if include_processes {
            all_procs
                .values()
                .map(|p| ProcessSummary {
                    pid: p.pid().as_u32(),
                    name: p.name().to_string_lossy().into_owned(),
                    cpu_pct: (p.cpu_usage() * 10.0).round() / 10.0,
                    memory_bytes: p.memory(),
                })
                .collect()
        } else {
            Vec::new()
        };
        procs.sort_by(|a, b| {
            b.memory_bytes.cmp(&a.memory_bytes).then_with(|| {
                b.cpu_pct
                    .partial_cmp(&a.cpu_pct)
                    .unwrap_or(std::cmp::Ordering::Equal)
            })
        });
        procs.truncate(12);

        let pt = TelemetryPoint {
            timestamp_ms: Utc::now().timestamp_millis(),
            cpu_pct: global_cpu,
            ram_pct,
            gpu_pct: gpu.usage_pct,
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

    fn probe_gpu() -> GpuTelemetry {
        // 1. Try nvidia-smi (cross-platform on Windows & Linux for NVIDIA GPUs)
        if let Ok(out) = crate::std_cmd_no_window("nvidia-smi")
            .args([
                "--query-gpu=name,utilization.gpu,temperature.gpu,memory.total,memory.used,driver_version",
                "--format=csv,noheader,nounits",
            ])
            .output()
        {
            if out.status.success() {
                let s = String::from_utf8_lossy(&out.stdout);
                let mut adapters = Vec::new();
                for (idx, line) in s.lines().enumerate() {
                    let cols: Vec<&str> = line.split(',').map(|v| v.trim()).collect();
                    if cols.len() >= 5 && !cols[0].is_empty() {
                        let drv = cols
                            .get(5)
                            .map(|v| v.to_string())
                            .filter(|v| !v.is_empty());
                        adapters.push(GpuAdapterDetail {
                            index: idx,
                            model: cols[0].to_string(),
                            vendor: "NVIDIA".into(),
                            driver_version: drv,
                            driver_date: None,
                            vram_total_mb: cols[3].parse::<u64>().ok(),
                            vram_used_mb: cols[4].parse::<u64>().ok(),
                            usage_pct: cols[1].parse::<f32>().ok(),
                            temperature_celsius: cols[2].parse::<f32>().ok(),
                            bus_info: None,
                        });
                    }
                }
                if let Some(primary) = adapters.first().cloned() {
                    return GpuTelemetry {
                        detected: true,
                        model: Some(primary.model),
                        vendor: Some(primary.vendor),
                        driver_version: primary.driver_version,
                        driver_date: None,
                        usage_pct: primary.usage_pct,
                        temperature_celsius: primary.temperature_celsius,
                        vram_total_mb: primary.vram_total_mb,
                        vram_used_mb: primary.vram_used_mb,
                        adapters,
                        note: "Live NVIDIA SMI hardware telemetry".into(),
                    };
                }
            }
        }

        // 2. Windows Display Class Registry (0000..0003)
        #[cfg(target_os = "windows")]
        {
            let mut adapters = Vec::new();
            for slot in 0..4usize {
                let disp_class = format!(
                    r"HKLM\SYSTEM\CurrentControlSet\Control\Class\{{4d36e968-e325-11ce-bfc1-08002be10318}}\{:04}",
                    slot
                );
                if let Some(desc) = win32_ffi::query_reg_value(&disp_class, "DriverDesc") {
                    let vendor = win32_ffi::query_reg_value(&disp_class, "ProviderName")
                        .unwrap_or_else(|| "Display Vendor".into());
                    let driver_version = win32_ffi::query_reg_value(&disp_class, "DriverVersion");
                    let driver_date = win32_ffi::query_reg_value(&disp_class, "DriverDate");
                    let vram_total_mb =
                        win32_ffi::query_reg_value(&disp_class, "HardwareInformation.qwMemorySize")
                            .or_else(|| {
                                win32_ffi::query_reg_value(
                                    &disp_class,
                                    "HardwareInformation.MemorySize",
                                )
                            })
                            .and_then(|s| s.parse::<u64>().ok())
                            .filter(|&b| b > 0)
                            .map(|b| b / (1024 * 1024));

                    adapters.push(GpuAdapterDetail {
                        index: adapters.len(),
                        model: desc,
                        vendor,
                        driver_version,
                        driver_date,
                        vram_total_mb,
                        vram_used_mb: None,
                        usage_pct: None,
                        temperature_celsius: None,
                        bus_info: Some(format!("Display Class {:04}", slot)),
                    });
                }
            }

            if let Some(primary) = adapters.first().cloned() {
                return GpuTelemetry {
                    detected: true,
                    model: Some(primary.model),
                    vendor: Some(primary.vendor),
                    driver_version: primary.driver_version,
                    driver_date: primary.driver_date,
                    usage_pct: None,
                    temperature_celsius: None,
                    vram_total_mb: primary.vram_total_mb,
                    vram_used_mb: None,
                    adapters,
                    note: "Adapter & driver inspected via Windows Display Class Registry; live utilization counter requires vendor SMI.".into(),
                };
            }
        }

        // 3. Linux /sys/class/drm inspection
        #[cfg(target_os = "linux")]
        {
            if let Ok(entries) = std::fs::read_dir("/sys/class/drm") {
                let mut adapters = Vec::new();
                for ent in entries.flatten() {
                    let name = ent.file_name().to_string_lossy().into_owned();
                    if name.starts_with("card") && !name.contains('-') {
                        let dev_dir = ent.path().join("device");
                        let usage = std::fs::read_to_string(dev_dir.join("gpu_busy_percent"))
                            .ok()
                            .and_then(|s| s.trim().parse::<f32>().ok());
                        let vram_total_mb =
                            std::fs::read_to_string(dev_dir.join("mem_info_vram_total"))
                                .ok()
                                .and_then(|s| s.trim().parse::<u64>().ok())
                                .map(|b| b / (1024 * 1024));
                        let vram_used_mb =
                            std::fs::read_to_string(dev_dir.join("mem_info_vram_used"))
                                .ok()
                                .and_then(|s| s.trim().parse::<u64>().ok())
                                .map(|b| b / (1024 * 1024));

                        let vendor_hex = std::fs::read_to_string(dev_dir.join("vendor"))
                            .ok()
                            .map(|s| s.trim().to_lowercase());
                        let vendor = match vendor_hex.as_deref() {
                            Some("0x10de") => "NVIDIA".to_string(),
                            Some("0x1002") | Some("0x1022") => "AMD".to_string(),
                            Some("0x8086") => "Intel".to_string(),
                            Some("0x1af4") => "VirtIO GPU".to_string(),
                            Some("0x15ad") => "VMware SVGA".to_string(),
                            Some(other) => format!("PCI Vendor {}", other),
                            None => "Linux DRM".to_string(),
                        };

                        let mut driver_name = None;
                        let mut pci_slot = None;
                        if let Ok(uevent) = std::fs::read_to_string(dev_dir.join("uevent")) {
                            for line in uevent.lines() {
                                if let Some(drv) = line.strip_prefix("DRIVER=") {
                                    driver_name = Some(drv.trim().to_string());
                                } else if let Some(slot) = line.strip_prefix("PCI_SLOT_NAME=") {
                                    pci_slot = Some(slot.trim().to_string());
                                }
                            }
                        }

                        let driver_version = driver_name.as_ref().and_then(|drv| {
                            std::fs::read_to_string(
                                Path::new("/sys/module").join(drv).join("version"),
                            )
                            .ok()
                            .map(|v| format!("{} {}", drv, v.trim()))
                            .or_else(|| Some(format!("{} (in-tree kernel module)", drv)))
                        });

                        let model = match (&driver_name, &pci_slot) {
                            (Some(drv), Some(slot)) => {
                                format!("{} Graphics ({} • {})", vendor, drv, slot)
                            }
                            _ => format!("{} DRM Adapter ({})", vendor, name),
                        };

                        adapters.push(GpuAdapterDetail {
                            index: adapters.len(),
                            model,
                            vendor,
                            driver_version,
                            driver_date: None,
                            vram_total_mb,
                            vram_used_mb,
                            usage_pct: usage,
                            temperature_celsius: None,
                            bus_info: pci_slot,
                        });
                    }
                }
                if let Some(primary) = adapters.first().cloned() {
                    return GpuTelemetry {
                        detected: true,
                        model: Some(primary.model),
                        vendor: Some(primary.vendor),
                        driver_version: primary.driver_version,
                        driver_date: None,
                        usage_pct: primary.usage_pct,
                        temperature_celsius: None,
                        vram_total_mb: primary.vram_total_mb,
                        vram_used_mb: primary.vram_used_mb,
                        adapters,
                        note: if primary.usage_pct.is_some() {
                            "Live Linux DRM sysfs utilization".into()
                        } else {
                            "DRM adapter detected; live utilization counter not exposed by kernel driver.".into()
                        },
                    };
                }
            }
        }

        GpuTelemetry {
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
            note: "No dedicated GPU telemetry interface exposed on this host.".into(),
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
                            note: format!("Battery sensor ({})", fname),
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
            note: "No battery hardware detected (Desktop / AC powered host).".into(),
        }
    }

    /// Lists startup applications on Windows (Registry Run + Startup Folder) or Linux (XDG autostart).
    pub fn list_startup_apps() -> NexusResult<Vec<StartupAppEntry>> {
        let mut items = Vec::new();

        #[cfg(target_os = "windows")]
        {
            let run_key = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";
            let approved_key =
                r"HKCU\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run";
            let approved_map = win32_ffi::enum_reg_binary_first_byte(approved_key);
            for (name, cmd) in win32_ffi::enum_reg_string_values(run_key) {
                let enabled = match approved_map.get(&name) {
                    Some(&b) => (b & 1) == 0,
                    None => true,
                };
                items.push(StartupAppEntry {
                    id: format!("hkcu_run:{}", name),
                    name,
                    command: cmd,
                    location: "Registry (HKCU\\...\\Run)".into(),
                    enabled,
                    user_modifiable: true,
                });
            }

            let hklm_run = r"HKLM\Software\Microsoft\Windows\CurrentVersion\Run";
            for (name, cmd) in win32_ffi::enum_reg_string_values(hklm_run) {
                items.push(StartupAppEntry {
                    id: format!("hklm_run:{}", name),
                    name,
                    command: cmd,
                    location: "System Registry (HKLM\\...\\Run)".into(),
                    enabled: true,
                    user_modifiable: false,
                });
            }

            if let Ok(appdata) = std::env::var("APPDATA") {
                let startup_dir =
                    PathBuf::from(appdata).join(r"Microsoft\Windows\Start Menu\Programs\Startup");
                if let Ok(entries) = std::fs::read_dir(&startup_dir) {
                    for ent in entries.flatten() {
                        let path = ent.path();
                        let fname = ent.file_name().to_string_lossy().into_owned();
                        if fname.eq_ignore_ascii_case("desktop.ini") {
                            continue;
                        }
                        let enabled = !fname.ends_with(".nexus_disabled");
                        let clean_name = fname
                            .trim_end_matches(".nexus_disabled")
                            .trim_end_matches(".lnk")
                            .to_string();
                        items.push(StartupAppEntry {
                            id: format!("folder:{}", fname),
                            name: clean_name,
                            command: path.to_string_lossy().into_owned(),
                            location: "Windows Startup Folder".into(),
                            enabled,
                            user_modifiable: true,
                        });
                    }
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
                                    name,
                                    command: exec,
                                    location: "XDG Autostart (~/.config/autostart)".into(),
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
                "Invalid startup entry filename.".into(),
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
                        "Invalid Registry value name.".into(),
                    ));
                }
                let approved_key =
                    r"HKCU\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run";
                let hex_data = if enabled {
                    "020000000000000000000000"
                } else {
                    "030000000000000000000000"
                };
                let status = crate::std_cmd_no_window("reg")
                    .args([
                        "add",
                        approved_key,
                        "/v",
                        name,
                        "/t",
                        "REG_BINARY",
                        "/d",
                        hex_data,
                        "/f",
                    ])
                    .status()?;
                if !status.success() {
                    return Err(NexusError::Io(
                        "Failed to update Windows StartupApproved registry key".into(),
                    ));
                }
                return Ok(());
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
                    .ok_or_else(|| NexusError::Validation("Invalid startup filename.".into()))?;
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

                if enabled && fname.ends_with(".nexus_disabled") {
                    let restored = canon_startup.join(fname.trim_end_matches(".nexus_disabled"));
                    std::fs::rename(&canon_file, restored)?;
                } else if !enabled && !fname.ends_with(".nexus_disabled") {
                    let disabled_path = canon_startup.join(format!("{}.nexus_disabled", fname));
                    std::fs::rename(&canon_file, disabled_path)?;
                }
                return Ok(());
            }
            Err(NexusError::Validation(
                "System-wide HKLM startup entries require Administrator elevation to modify."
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
                .ok_or_else(|| NexusError::Validation("Invalid desktop entry path.".into()))?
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

    /// Scans a directory up to bounded depth/entry count to identify space hogs & largest files.
    pub fn analyze_directory(root: &Path) -> NexusResult<StorageAnalysisReport> {
        Self::analyze_directory_bounded(root, 40_000)
    }

    pub fn analyze_directory_bounded(
        root: &Path,
        max_files: usize,
    ) -> NexusResult<StorageAnalysisReport> {
        if !root.exists() {
            return Err(NexusError::Validation(format!(
                "Path does not exist: {}",
                root.display()
            )));
        }

        let mut total_bytes = 0u64;
        let mut file_count = 0u64;
        let mut dir_count = 0u64;
        let mut top_map: Vec<(String, PathBuf, bool, u64)> = Vec::new();
        let mut largest_files: Vec<StorageEntrySummary> = Vec::new();
        let mut remaining_budget = max_files.clamp(500, 100_000);

        if root.is_file() {
            let sz = root.metadata().map(|m| m.len()).unwrap_or(0);
            let name = root
                .file_name()
                .map(|s| s.to_string_lossy().into_owned())
                .unwrap_or_else(|| root.to_string_lossy().into_owned());
            let entry = StorageEntrySummary {
                name,
                path: root.to_string_lossy().into_owned(),
                is_dir: false,
                size_bytes: sz,
                pct_of_scanned: 100.0,
            };
            return Ok(StorageAnalysisReport {
                root_path: root.to_string_lossy().into_owned(),
                total_scanned_bytes: sz,
                file_count: 1,
                dir_count: 0,
                top_entries: vec![entry.clone()],
                largest_files: vec![entry],
            });
        }

        for ent in std::fs::read_dir(root)?.flatten() {
            if remaining_budget == 0 {
                break;
            }
            let p = ent.path();
            let name = ent.file_name().to_string_lossy().into_owned();
            let Ok(meta) = ent.metadata() else {
                continue;
            };
            if meta.is_symlink() {
                continue;
            }
            if meta.is_file() {
                let sz = meta.len();
                total_bytes += sz;
                file_count += 1;
                remaining_budget = remaining_budget.saturating_sub(1);
                top_map.push((name.clone(), p.clone(), false, sz));
                largest_files.push(StorageEntrySummary {
                    name,
                    path: p.to_string_lossy().into_owned(),
                    is_dir: false,
                    size_bytes: sz,
                    pct_of_scanned: 0.0,
                });
            } else if meta.is_dir() {
                dir_count += 1;
                let (sub_sz, sub_f, sub_d) =
                    Self::walk_dir_bounded(&p, 5, &mut remaining_budget, &mut largest_files);
                total_bytes += sub_sz;
                file_count += sub_f;
                dir_count += sub_d;
                top_map.push((name, p, true, sub_sz));
            }
        }

        top_map.sort_by_key(|a| std::cmp::Reverse(a.3));
        let top_entries = top_map
            .into_iter()
            .take(12)
            .map(|(name, p, is_dir, sz)| StorageEntrySummary {
                name,
                path: p.to_string_lossy().into_owned(),
                is_dir,
                size_bytes: sz,
                pct_of_scanned: if total_bytes > 0 {
                    ((sz as f64 / total_bytes as f64) * 1000.0).round() as f32 / 10.0
                } else {
                    0.0
                },
            })
            .collect();

        largest_files.sort_by_key(|a| std::cmp::Reverse(a.size_bytes));
        largest_files.truncate(15);
        for f in &mut largest_files {
            f.pct_of_scanned = if total_bytes > 0 {
                ((f.size_bytes as f64 / total_bytes as f64) * 1000.0).round() as f32 / 10.0
            } else {
                0.0
            };
        }

        Ok(StorageAnalysisReport {
            root_path: root.to_string_lossy().into_owned(),
            total_scanned_bytes: total_bytes,
            file_count,
            dir_count,
            top_entries,
            largest_files,
        })
    }

    fn walk_dir_bounded(
        dir: &Path,
        depth_left: usize,
        budget: &mut usize,
        largest_files: &mut Vec<StorageEntrySummary>,
    ) -> (u64, u64, u64) {
        if depth_left == 0 || *budget == 0 {
            return (0, 0, 0);
        }
        let Ok(rd) = std::fs::read_dir(dir) else {
            return (0, 0, 0);
        };
        let mut bytes = 0u64;
        let mut files = 0u64;
        let mut dirs = 0u64;

        for ent in rd.flatten() {
            if *budget == 0 {
                break;
            }
            let Ok(meta) = ent.metadata() else {
                continue;
            };
            if meta.is_symlink() {
                continue;
            }
            let p = ent.path();
            if meta.is_file() {
                let sz = meta.len();
                bytes += sz;
                files += 1;
                *budget = budget.saturating_sub(1);
                largest_files.push(StorageEntrySummary {
                    name: ent.file_name().to_string_lossy().into_owned(),
                    path: p.to_string_lossy().into_owned(),
                    is_dir: false,
                    size_bytes: sz,
                    pct_of_scanned: 0.0,
                });
                if largest_files.len() > 60 {
                    largest_files.sort_by_key(|a| std::cmp::Reverse(a.size_bytes));
                    largest_files.truncate(20);
                }
            } else if meta.is_dir() {
                dirs += 1;
                let (b, f, d) = Self::walk_dir_bounded(&p, depth_left - 1, budget, largest_files);
                bytes += b;
                files += f;
                dirs += d;
            }
        }
        (bytes, files, dirs)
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

    fn measure_cpu_benchmark(logical_cores: usize) -> CpuBenchmarkResult {
        let t0 = Instant::now();
        let chunk_ops = 250_000u64;

        // 1. Single-thread compute loop (~140ms target window)
        let single_start = Instant::now();
        let mut single_ops = 0u64;
        let mut sink = 0u64;
        while single_start.elapsed().as_millis() < 140 {
            sink ^= Self::cpu_kernel_chunk(single_ops, chunk_ops);
            single_ops += chunk_ops;
        }
        std::hint::black_box(sink);
        let single_secs = single_start.elapsed().as_secs_f64().max(1e-6);
        let single_mops = ((single_ops as f64 / single_secs) / 1_000_000.0 * 10.0).round() / 10.0;

        // 2. Cryptographic SHA-256 throughput (~90ms target window)
        let hash_block = vec![0x5Au8; 64 * 1024];
        let hash_start = Instant::now();
        let mut hashed_bytes = 0u64;
        let mut digest_sink = 0u8;
        while hash_start.elapsed().as_millis() < 90 {
            let mut hasher = Sha256::new();
            hasher.update(&hash_block);
            let out = hasher.finalize();
            digest_sink ^= out[0];
            hashed_bytes += hash_block.len() as u64;
        }
        std::hint::black_box(digest_sink);
        let hash_secs = hash_start.elapsed().as_secs_f64().max(1e-6);
        let sha256_mb_per_sec =
            (((hashed_bytes as f64 / (1024.0 * 1024.0)) / hash_secs) * 10.0).round() / 10.0;

        // 3. Multi-thread parallel scaling (~160ms target window across logical cores)
        let threads = logical_cores.clamp(1, 128);
        let multi_start = Instant::now();
        let total_multi_ops: u64 = std::thread::scope(|s| {
            let mut handles = Vec::with_capacity(threads);
            for tid in 0..threads {
                handles.push(s.spawn(move || {
                    let worker_start = Instant::now();
                    let mut ops = 0u64;
                    let mut local_sink = 0u64;
                    while worker_start.elapsed().as_millis() < 160 {
                        local_sink ^= Self::cpu_kernel_chunk((tid as u64) << 32 | ops, chunk_ops);
                        ops += chunk_ops;
                    }
                    std::hint::black_box(local_sink);
                    ops
                }));
            }
            handles
                .into_iter()
                .map(|h| h.join().unwrap_or(0))
                .sum::<u64>()
        });
        let multi_secs = multi_start.elapsed().as_secs_f64().max(1e-6);
        let multi_mops =
            ((total_multi_ops as f64 / multi_secs) / 1_000_000.0 * 10.0).round() / 10.0;
        let scaling_ratio = if single_mops > 0.0 {
            ((multi_mops / single_mops) * 100.0).round() / 100.0
        } else {
            1.0
        };

        let interpretive_tier = if multi_mops >= 2200.0 {
            "Workstation / High-Core Desktop (Interpretive)".into()
        } else if multi_mops >= 900.0 {
            "Performance Desktop / Modern Multi-Core (Interpretive)".into()
        } else {
            "Standard / Compact Compute Profile (Interpretive)".into()
        };

        CpuBenchmarkResult {
            single_thread_mops: single_mops,
            multi_thread_mops: multi_mops,
            sha256_mb_per_sec,
            scaling_ratio,
            threads_used: threads,
            duration_ms: t0.elapsed().as_millis() as u64,
            interpretive_tier,
        }
    }

    fn measure_memory_benchmark() -> MemoryBenchmarkResult {
        let t0 = Instant::now();
        // 32 MiB source + 32 MiB destination = 64 MiB working set (exceeds typical L3 cache)
        let len_u64 = (32 * 1024 * 1024) / 8;
        let src: Vec<u64> = (0..len_u64)
            .map(|i| (i as u64).wrapping_mul(0x517C_C1B7_2722_0A95))
            .collect();
        let mut dst = vec![0u64; len_u64];

        let bw_start = Instant::now();
        let mut bytes_transferred = 0u64;
        let mut passes = 0u64;
        while bw_start.elapsed().as_millis() < 150 || passes < 2 {
            for (d, &s) in dst.iter_mut().zip(src.iter()) {
                *d = s.wrapping_add(passes);
            }
            std::hint::black_box(&dst);
            // Read + write = 2 * 32 MiB
            bytes_transferred += (len_u64 as u64) * 8 * 2;
            passes += 1;
        }
        let bw_secs = bw_start.elapsed().as_secs_f64().max(1e-6);
        let sequential_gb_per_sec =
            (((bytes_transferred as f64) / (1024.0 * 1024.0 * 1024.0) / bw_secs) * 100.0).round()
                / 100.0;

        // Pointer-chasing pseudo-random latency across 16 MiB ring (2,097,152 u64 slots)
        let ring_len = 2 * 1024 * 1024usize; // 16 MiB
        let mask = ring_len - 1;
        let mut ring = vec![0usize; ring_len];
        for (i, slot) in ring.iter_mut().enumerate() {
            // Prime-step permutation to defeat trivial linear prefetchers
            *slot = i.wrapping_mul(1_315_423_911).wrapping_add(97_531) & mask;
        }

        let steps = 2_000_000usize;
        let lat_start = Instant::now();
        let mut idx = 17usize;
        for _ in 0..steps {
            idx = ring[idx];
        }
        std::hint::black_box(idx);
        let lat_ns = ((lat_start.elapsed().as_nanos() as f64 / steps as f64) * 10.0).round() / 10.0;

        let interpretive_tier = if sequential_gb_per_sec >= 22.0 {
            "High-Bandwidth Dual/Quad-Channel Profile (Interpretive)".into()
        } else if sequential_gb_per_sec >= 10.0 {
            "Balanced Mainstream Memory Profile (Interpretive)".into()
        } else {
            "Standard / Virtualized Memory Bus (Interpretive)".into()
        };

        MemoryBenchmarkResult {
            sequential_gb_per_sec,
            random_latency_ns: lat_ns,
            working_set_mb: 64,
            duration_ms: t0.elapsed().as_millis() as u64,
            interpretive_tier,
        }
    }

    fn measure_storage_benchmark(bench_dir: &Path) -> NexusResult<StorageBenchmarkResult> {
        let t0 = Instant::now();
        std::fs::create_dir_all(bench_dir)?;
        let temp_path = bench_dir.join(format!(".nexus_perf_{}.tmp", Uuid::new_v4()));
        let _cleanup = TempBenchFileGuard(temp_path.clone());

        let total_mb = 16u64;
        let chunk_size = 256 * 1024usize; // 256 KiB blocks
        let chunks = ((total_mb * 1024 * 1024) as usize) / chunk_size;

        // Pseudo-random incompressible buffer so filesystem compression cannot fake GB/s
        let mut block = vec![0u8; chunk_size];
        let mut state = 0xA5A5_5A5A_F0F0_0F0Fu64;
        for b in block.iter_mut() {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            *b = (state & 0xFF) as u8;
        }

        // 1. Sequential Write + fsync (`sync_all`)
        let write_start = Instant::now();
        {
            let mut f = std::fs::File::create(&temp_path)?;
            for c in 0..chunks {
                block[0] = (c & 0xFF) as u8;
                f.write_all(&block)?;
            }
            f.sync_all()?;
        }
        let write_secs = write_start.elapsed().as_secs_f64().max(1e-6);
        let seq_write_mb_per_sec = (((total_mb as f64) / write_secs) * 10.0).round() / 10.0;

        // 2. Sequential Read
        let read_start = Instant::now();
        let mut read_sink = 0u8;
        {
            let mut f = std::fs::File::open(&temp_path)?;
            let mut rbuf = vec![0u8; chunk_size];
            loop {
                let n = f.read(&mut rbuf)?;
                if n == 0 {
                    break;
                }
                read_sink ^= rbuf[0];
            }
        }
        std::hint::black_box(read_sink);
        let read_secs = read_start.elapsed().as_secs_f64().max(1e-6);
        let seq_read_mb_per_sec = (((total_mb as f64) / read_secs) * 10.0).round() / 10.0;

        // 3. Random 4 KiB Block Read/Write IOPS
        let total_4k_blocks = (total_mb * 1024 * 1024) / 4096;
        let io_ops = 512u64;
        let iops_start = Instant::now();
        {
            let mut f = std::fs::OpenOptions::new()
                .read(true)
                .write(true)
                .open(&temp_path)?;
            let mut buf4k = [0x3Cu8; 4096];
            let mut rng = 0x1234_5678_9ABC_DEF0u64;
            for i in 0..io_ops {
                rng = rng.wrapping_mul(6364136223846793005).wrapping_add(1);
                let blk_idx = (rng >> 16) % total_4k_blocks.max(1);
                f.seek(SeekFrom::Start(blk_idx * 4096))?;
                if i % 4 == 0 {
                    buf4k[0] = (i & 0xFF) as u8;
                    f.write_all(&buf4k)?;
                } else {
                    f.read_exact(&mut buf4k)?;
                    read_sink ^= buf4k[0];
                }
            }
            f.sync_data()?;
        }
        std::hint::black_box(read_sink);
        let iops_secs = iops_start.elapsed().as_secs_f64().max(1e-6);
        let random_4k_iops = (((io_ops as f64) / iops_secs) * 10.0).round() / 10.0;

        let interpretive_tier = if seq_write_mb_per_sec >= 900.0 {
            "NVMe PCIe Solid-State Tier (Interpretive)".into()
        } else if seq_write_mb_per_sec >= 250.0 {
            "SATA / Standard SSD Tier (Interpretive)".into()
        } else {
            "Standard / Shared Volume Tier (Interpretive)".into()
        };

        Ok(StorageBenchmarkResult {
            seq_write_mb_per_sec,
            seq_read_mb_per_sec,
            random_4k_iops,
            test_file_mb: total_mb,
            target_mount: bench_dir.to_string_lossy().into_owned(),
            duration_ms: t0.elapsed().as_millis() as u64,
            interpretive_tier,
        })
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
                ))
            }
        };

        let snap = self.snapshot()?;
        let logical_cores = snap.cpu.logical_cores.max(1);
        let bench_dir = self.data_dir.join("Benchmarks");

        let mode_clone = mode.clone();
        let (cpu_res, mem_res, storage_res, elapsed_ms) =
            tokio::task::spawn_blocking(move || -> NexusResult<_> {
                let start = Instant::now();
                let cpu = if mode_clone == "full" || mode_clone == "cpu" {
                    Some(Self::measure_cpu_benchmark(logical_cores))
                } else {
                    None
                };
                let mem = if mode_clone == "full" || mode_clone == "memory" {
                    Some(Self::measure_memory_benchmark())
                } else {
                    None
                };
                let storage = if mode_clone == "full" || mode_clone == "storage" {
                    Some(Self::measure_storage_benchmark(&bench_dir)?)
                } else {
                    None
                };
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
                    list.push(rec);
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

    pub fn diagnose_system(&self) -> NexusResult<SystemDiagnosticsReport> {
        let snap = self.snapshot()?;
        let startups = Self::list_startup_apps().unwrap_or_default();
        let benchmarks = self.list_benchmarks().unwrap_or_default();
        let mut findings = Vec::new();

        // 1. Processor Load & Thermal Inspection
        let avg_cpu = if snap.history.is_empty() {
            snap.cpu.global_usage_pct
        } else {
            snap.history.iter().map(|p| p.cpu_pct).sum::<f32>() / snap.history.len() as f32
        };
        let temp_ev = snap
            .cpu
            .temperature_celsius
            .map(|t| format!("Package temp: {:.1}°C", t))
            .unwrap_or_else(|| "Thermal sensor: Unavailable on host".into());

        if let Some(temp) = snap.cpu.temperature_celsius {
            if temp >= 88.0 {
                findings.push(SystemDiagnosticFinding {
                    id: "cpu_thermal_high".into(),
                    category: "Processor".into(),
                    severity: "warning".into(),
                    title: "Elevated Processor Package Temperature".into(),
                    evidence: format!(
                        "CPU usage {:.1}% (rolling avg {:.1}%) • {}",
                        snap.cpu.global_usage_pct, avg_cpu, temp_ev
                    ),
                    explanation: "Sustained package temperatures above 88°C can trigger frequency throttling under heavy multi-core workloads.".into(),
                    recommendation: "Verify fan curves, heatsink airflow clearance, and background CPU-intensive processes in the Processor tab.".into(),
                });
            }
        }

        if avg_cpu >= 85.0 {
            findings.push(SystemDiagnosticFinding {
                id: "cpu_sustained_load".into(),
                category: "Processor".into(),
                severity: "advisory".into(),
                title: "High Sustained Processor Utilization".into(),
                evidence: format!(
                    "Current CPU {:.1}% • Rolling average {:.1}% across {} logical threads ({})",
                    snap.cpu.global_usage_pct, avg_cpu, snap.cpu.logical_cores, temp_ev
                ),
                explanation: "More than 85% of logical processor capacity is actively saturated across recent telemetry samples.".into(),
                recommendation: "Inspect Top Processes in the Overview/Processor view to confirm whether a background job or transcode is consuming CPU.".into(),
            });
        } else {
            findings.push(SystemDiagnosticFinding {
                id: "cpu_headroom_ok".into(),
                category: "Processor".into(),
                severity: "healthy".into(),
                title: "Healthy Processor Compute Headroom".into(),
                evidence: format!(
                    "{} • Current {:.1}% (avg {:.1}%) • {} threads • {}",
                    snap.cpu.model, snap.cpu.global_usage_pct, avg_cpu, snap.cpu.logical_cores, temp_ev
                ),
                explanation: "Processor utilization is well within responsive desktop operating bounds with ample headroom for media conversion, PDF rendering, or local AI.".into(),
                recommendation: "No action needed.".into(),
            });
        }

        // 2. Physical Memory & Swap Pressure
        let avail_gb = snap.memory.available_bytes as f64 / (1024.0 * 1024.0 * 1024.0);
        let total_gb = snap.memory.total_bytes as f64 / (1024.0 * 1024.0 * 1024.0);
        let swap_used_mb = snap.memory.swap_used_bytes / (1024 * 1024);

        if snap.memory.usage_pct >= 90.0 || avail_gb < 1.0 {
            findings.push(SystemDiagnosticFinding {
                id: "memory_pressure_high".into(),
                category: "Memory".into(),
                severity: "warning".into(),
                title: "High Physical Memory Pressure".into(),
                evidence: format!(
                    "RAM usage {:.1}% ({:.2} GiB available of {:.2} GiB) • Swap used: {} MiB",
                    snap.memory.usage_pct, avail_gb, total_gb, swap_used_mb
                ),
                explanation: "Low available physical RAM forces OS page reclamation and swap activity, increasing latency for large PDFs or local LLM inference.".into(),
                recommendation: "Close high-memory background processes or unload idle Ollama models in NEXUS AI when not in use.".into(),
            });
        } else if snap.memory.usage_pct >= 78.0 {
            findings.push(SystemDiagnosticFinding {
                id: "memory_pressure_moderate".into(),
                category: "Memory".into(),
                severity: "advisory".into(),
                title: "Moderate Memory Utilization".into(),
                evidence: format!(
                    "RAM usage {:.1}% ({:.2} GiB available of {:.2} GiB) • Swap used: {} MiB",
                    snap.memory.usage_pct, avail_gb, total_gb, swap_used_mb
                ),
                explanation:
                    "System memory is moderately utilized while still maintaining working headroom."
                        .into(),
                recommendation:
                    "Monitor memory headroom before loading >8B parameter local AI models.".into(),
            });
        } else {
            findings.push(SystemDiagnosticFinding {
                id: "memory_pressure_healthy".into(),
                category: "Memory".into(),
                severity: "healthy".into(),
                title: "Balanced Physical Memory & Swap State".into(),
                evidence: format!(
                    "RAM usage {:.1}% ({:.2} GiB free of {:.2} GiB) • Swap used: {} MiB",
                    snap.memory.usage_pct, avail_gb, total_gb, swap_used_mb
                ),
                explanation:
                    "Ample physical memory is immediately available without swap thrashing.".into(),
                recommendation: "No action needed.".into(),
            });
        }

        // 3. Storage Capacity Inspection Across Mounted Volumes
        if snap.drives.is_empty() {
            findings.push(SystemDiagnosticFinding {
                id: "storage_none".into(),
                category: "Storage".into(),
                severity: "info".into(),
                title: "No Standard Block Volumes Enumerated".into(),
                evidence: "0 mounted block volumes returned by OS volume table".into(),
                explanation: "Containerized or virtualized filesystems may hide raw block mount tables.".into(),
                recommendation: "Use the Directory Space Analyzer in the Storage tab to inspect workspace folder consumption directly.".into(),
            });
        } else {
            let mut worst_drive: Option<&DriveInfo> = None;
            for d in &snap.drives {
                if worst_drive
                    .map(|w| d.usage_pct > w.usage_pct)
                    .unwrap_or(true)
                {
                    worst_drive = Some(d);
                }
            }
            if let Some(d) = worst_drive {
                let free_gb = d.available_bytes as f64 / (1024.0 * 1024.0 * 1024.0);
                if d.usage_pct >= 92.0 || free_gb < 5.0 {
                    findings.push(SystemDiagnosticFinding {
                        id: "storage_critical".into(),
                        category: "Storage".into(),
                        severity: "critical".into(),
                        title: format!("Low Free Disk Space on {}", d.mount_point),
                        evidence: format!(
                            "Volume {} ({}) is {:.1}% full — only {:.2} GiB free",
                            d.mount_point, d.file_system, d.usage_pct, free_gb
                        ),
                        explanation: "SSDs and OS virtual memory degrade significantly when free space drops below 8%, and large media conversions may fail.".into(),
                        recommendation: "Run the Directory Space Analyzer in Category 5 (Storage) to locate and archive large files.".into(),
                    });
                } else if d.usage_pct >= 82.0 {
                    findings.push(SystemDiagnosticFinding {
                        id: "storage_advisory".into(),
                        category: "Storage".into(),
                        severity: "advisory".into(),
                        title: format!("Volume {} Approaching High Utilization", d.mount_point),
                        evidence: format!(
                            "Volume {} ({}) is {:.1}% used ({:.2} GiB free)",
                            d.mount_point, d.file_system, d.usage_pct, free_gb
                        ),
                        explanation: "Over four-fifths of volume capacity is allocated.".into(),
                        recommendation: "Consider compressing cold archives with Universal Compressor or pruning unused downloads.".into(),
                    });
                } else {
                    findings.push(SystemDiagnosticFinding {
                        id: "storage_healthy".into(),
                        category: "Storage".into(),
                        severity: "healthy".into(),
                        title: "Healthy Storage Volume Capacity".into(),
                        evidence: format!(
                            "Highest volume {} is {:.1}% used ({:.2} GiB free across {} volume(s))",
                            d.mount_point,
                            d.usage_pct,
                            free_gb,
                            snap.drives.len()
                        ),
                        explanation: "All mounted volumes maintain healthy free-space margins for optimal SSD wear-leveling and staging throughput.".into(),
                        recommendation: "No action needed.".into(),
                    });
                }
            }
        }

        // 4. Graphics Adapter & Sensor Transparency
        if snap.gpu.detected {
            findings.push(SystemDiagnosticFinding {
                id: "gpu_status".into(),
                category: "Graphics".into(),
                severity: if snap.gpu.usage_pct.is_some() {
                    "healthy".into()
                } else {
                    "info".into()
                },
                title: if snap.gpu.usage_pct.is_some() {
                    "Graphics Adapter & Live Telemetry Active".into()
                } else {
                    "Graphics Adapter Detected (Live Load Counter Not Exposed)".into()
                },
                evidence: format!(
                    "Adapter: {} • Driver: {} • Live Load: {}",
                    snap.gpu.model.clone().unwrap_or_else(|| "Detected".into()),
                    snap.gpu
                        .driver_version
                        .clone()
                        .unwrap_or_else(|| "OS Default".into()),
                    snap.gpu
                        .usage_pct
                        .map(|u| format!("{:.1}%", u))
                        .unwrap_or_else(|| "Unavailable".into())
                ),
                explanation: snap.gpu.note.clone(),
                recommendation: "Use Category 3 (Graphics) to inspect adapter details or Category 9 (Performance Lab) to test WebGL2 compute.".into(),
            });
        } else {
            findings.push(SystemDiagnosticFinding {
                id: "gpu_none".into(),
                category: "Graphics".into(),
                severity: "info".into(),
                title: "No Dedicated Hardware GPU Counter Exposed".into(),
                evidence: snap.gpu.note.clone(),
                explanation: "This host runs without a dedicated vendor GPU telemetry node (common on headless, integrated, or virtualized systems). NEXUS never fabricates GPU percentages.".into(),
                recommendation: "CPU-optimized threads will automatically handle media, PDF, and QR workloads.".into(),
            });
        }

        // 5. Network Interface Readiness
        let active_nics: Vec<&NetworkInterfaceStats> = snap
            .networks
            .iter()
            .filter(|n| n.oper_state.eq_ignore_ascii_case("up") || n.total_rx_bytes > 0)
            .collect();
        if active_nics.is_empty() {
            findings.push(SystemDiagnosticFinding {
                id: "network_offline".into(),
                category: "Network".into(),
                severity: "warning".into(),
                title: "No Active External Network Interfaces Detected".into(),
                evidence: format!("{} non-loopback interfaces enumerated", snap.networks.len()),
                explanation: "Offline state prevents remote media downloads, though all local converters, PDF Studio, QR Studio, and Private Vault remain 100% functional.".into(),
                recommendation: "Verify physical Ethernet or Wi-Fi adapter state in Category 7 (Network).".into(),
            });
        } else {
            let primary_nic = active_nics[0];
            let speed_note = primary_nic
                .link_speed_mbps
                .map(|m| format!("{} Mbps link", m))
                .unwrap_or_else(|| "Link speed counter unavailable".into());
            findings.push(SystemDiagnosticFinding {
                id: "network_ready".into(),
                category: "Network".into(),
                severity: "healthy".into(),
                title: "Network Interfaces Operational".into(),
                evidence: format!(
                    "{} active adapter(s) • Primary: {} ({}, {})",
                    active_nics.len(),
                    primary_nic.name,
                    primary_nic.interface_type,
                    speed_note
                ),
                explanation:
                    "Active network transport is ready for multi-connection HTTP Range downloads."
                        .into(),
                recommendation: "No action needed.".into(),
            });
        }

        // 6. Startup Hygiene
        let enabled_startups = startups.iter().filter(|s| s.enabled).count();
        if enabled_startups >= 8 {
            findings.push(SystemDiagnosticFinding {
                id: "startup_heavy".into(),
                category: "Operating System".into(),
                severity: "advisory".into(),
                title: "Elevated Login Startup Item Count".into(),
                evidence: format!(
                    "{} enabled startup entries ({} total registered)",
                    enabled_startups,
                    startups.len()
                ),
                explanation: "Launching many background agents at login increases desktop boot latency and baseline RAM usage.".into(),
                recommendation: "Review and toggle non-essential login apps in Category 8 (Operating System).".into(),
            });
        } else {
            findings.push(SystemDiagnosticFinding {
                id: "startup_clean".into(),
                category: "Operating System".into(),
                severity: "healthy".into(),
                title: "Clean Login Startup Footprint".into(),
                evidence: format!(
                    "{} enabled startup item(s) ({} total inspected)",
                    enabled_startups,
                    startups.len()
                ),
                explanation:
                    "Minimal auto-start overhead keeps OS login fast and background memory clean."
                        .into(),
                recommendation: "No action needed.".into(),
            });
        }

        // 7. Performance Lab Baseline Calibration
        if let Some(latest) = benchmarks.first() {
            let mut parts = Vec::new();
            if let Some(c) = &latest.cpu {
                parts.push(format!(
                    "CPU Multi {:.1} MOps/s ({:.2}x)",
                    c.multi_thread_mops, c.scaling_ratio
                ));
            }
            if let Some(m) = &latest.memory {
                parts.push(format!(
                    "RAM {:.2} GB/s ({:.1} ns)",
                    m.sequential_gb_per_sec, m.random_latency_ns
                ));
            }
            if let Some(s) = &latest.storage {
                parts.push(format!(
                    "Disk R/W {:.0}/{:.0} MB/s",
                    s.seq_read_mb_per_sec, s.seq_write_mb_per_sec
                ));
            }
            findings.push(SystemDiagnosticFinding {
                id: "perf_baseline_recorded".into(),
                category: "Performance Lab".into(),
                severity: "healthy".into(),
                title: "Measured Hardware Benchmark Baseline Recorded".into(),
                evidence: if parts.is_empty() {
                    format!("Run {} recorded on {}", &latest.id[..8], latest.created_at)
                } else {
                    parts.join(" • ")
                },
                explanation: "Measured subsystem baselines are stored in SQLite for before-and-after regression comparisons.".into(),
                recommendation: "Re-run Performance Lab after driver, BIOS, or storage changes to compare exact deltas.".into(),
            });
        } else {
            findings.push(SystemDiagnosticFinding {
                id: "perf_baseline_missing".into(),
                category: "Performance Lab".into(),
                severity: "info".into(),
                title: "No Measured Benchmark Baseline Recorded Yet".into(),
                evidence: "0 benchmark runs stored in analyzer_benchmarks".into(),
                explanation: "Running a quick measured benchmark establishes reference CPU, Memory, and Storage figures for this PC.".into(),
                recommendation: "Open Category 9 (Performance Lab) and click Run Full Benchmark Suite.".into(),
            });
        }

        let healthy_count = findings.iter().filter(|f| f.severity == "healthy").count();
        let advisory_count = findings
            .iter()
            .filter(|f| f.severity == "advisory" || f.severity == "info")
            .count();
        let warning_count = findings.iter().filter(|f| f.severity == "warning").count();
        let critical_count = findings.iter().filter(|f| f.severity == "critical").count();

        let overall_status = if critical_count > 0 {
            "Action Required".into()
        } else if warning_count > 0 {
            "Attention Advised".into()
        } else {
            "Optimal System Health".into()
        };

        Ok(SystemDiagnosticsReport {
            generated_at: Utc::now().to_rfc3339(),
            overall_status,
            healthy_count,
            advisory_count,
            warning_count,
            critical_count,
            findings,
        })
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
        let snap = self.snapshot()?;
        let diag = self.diagnose_system()?;
        let benchmarks = self.list_benchmarks().unwrap_or_default();
        let latest_bench = benchmarks.first().cloned();
        let generated_at = Utc::now().to_rfc3339();
        let stamp = Utc::now().format("%Y%m%d-%H%M%S");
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
                "report": "NEXUS PC DNA Report",
                "version": env!("CARGO_PKG_VERSION"),
                "generated_at": generated_at,
                "snapshot": snap,
                "diagnostics": diag,
                "latest_benchmark": latest_bench,
            });
            (
                format!("NEXUS-PC-DNA-{}-{}.json", safe_host, stamp),
                serde_json::to_string_pretty(&payload)?,
            )
        } else {
            let html = Self::render_branded_dna_html(&snap, &diag, latest_bench.as_ref());
            (format!("NEXUS-PC-DNA-{}-{}.html", safe_host, stamp), html)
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

    fn render_branded_dna_html(
        snap: &FullSystemSnapshot,
        diag: &SystemDiagnosticsReport,
        bench: Option<&BenchmarkRunRecord>,
    ) -> String {
        let esc = Self::html_escape;
        let drives_rows: String = snap
            .drives
            .iter()
            .map(|d| {
                format!(
                    "<tr><td>{}</td><td><code>{}</code></td><td>{}</td><td>{}</td><td>{} / {} ({:.1}%)</td></tr>",
                    esc(&d.name),
                    esc(&d.mount_point),
                    esc(&d.file_system),
                    esc(&d.media_type),
                    Self::fmt_bytes_human(d.used_bytes),
                    Self::fmt_bytes_human(d.total_bytes),
                    d.usage_pct
                )
            })
            .collect();

        let net_rows: String = snap
            .networks
            .iter()
            .map(|n| {
                format!(
                    "<tr><td><strong>{}</strong></td><td>{}</td><td>{}</td><td><code>{}</code></td><td>{}</td></tr>",
                    esc(&n.name),
                    esc(&n.interface_type),
                    esc(&n.oper_state),
                    esc(n.mac_address.as_deref().unwrap_or("Unavailable")),
                    n.link_speed_mbps
                        .map(|m| format!("{} Mbps", m))
                        .unwrap_or_else(|| "Unavailable".into())
                )
            })
            .collect();

        let diag_rows: String = diag
            .findings
            .iter()
            .map(|f| {
                format!(
                    "<div class=\"diag-item\">
                        <div class=\"diag-head\"><span class=\"badge sev-{sev}\">{sev_up}</span> <strong>{title}</strong> <span class=\"muted\">({cat})</span></div>
                        <div class=\"evidence\">Evidence: <code>{ev}</code></div>
                        <div class=\"desc\">{exp}</div>
                        <div class=\"rec\">Recommendation: {rec}</div>
                    </div>",
                    sev = esc(&f.severity),
                    sev_up = esc(&f.severity.to_uppercase()),
                    title = esc(&f.title),
                    cat = esc(&f.category),
                    ev = esc(&f.evidence),
                    exp = esc(&f.explanation),
                    rec = esc(&f.recommendation),
                )
            })
            .collect();

        let bench_section = if let Some(b) = bench {
            format!(
                "<div class=\"grid\">
                    <div class=\"kv\"><span>Benchmark Timestamp</span><strong>{}</strong></div>
                    <div class=\"kv\"><span>CPU Single / Multi (Measured)</span><strong>{}</strong></div>
                    <div class=\"kv\"><span>Memory Bandwidth / Latency (Measured)</span><strong>{}</strong></div>
                    <div class=\"kv\"><span>Storage Seq Read / Write (Measured)</span><strong>{}</strong></div>
                </div>",
                esc(&b.created_at),
                b.cpu
                    .as_ref()
                    .map(|c| format!(
                        "{:.1} MOps/s • {:.1} MOps/s ({:.2}x across {}T)",
                        c.single_thread_mops, c.multi_thread_mops, c.scaling_ratio, c.threads_used
                    ))
                    .unwrap_or_else(|| "Not run".into()),
                b.memory
                    .as_ref()
                    .map(|m| format!("{:.2} GB/s • {:.1} ns", m.sequential_gb_per_sec, m.random_latency_ns))
                    .unwrap_or_else(|| "Not run".into()),
                b.storage
                    .as_ref()
                    .map(|s| format!(
                        "{:.1} MB/s Read • {:.1} MB/s Write • {:.0} IOPS",
                        s.seq_read_mb_per_sec, s.seq_write_mb_per_sec, s.random_4k_iops
                    ))
                    .unwrap_or_else(|| "Not run".into()),
            )
        } else {
            "<p class=\"muted\">No Performance Lab benchmark run recorded at export time.</p>"
                .to_string()
        };

        format!(
            r#"<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>NEXUS PC DNA Report — {host}</title>
<style>
  body {{ font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif; background:#050b18; color:#f8fafc; margin:0; padding:32px; line-height:1.5; }}
  .wrap {{ max-width:1040px; margin:0 auto; }}
  .hero {{ background:linear-gradient(135deg,#0d1b3a 0%,#091226 100%); border:1px solid rgba(56,189,248,0.32); border-radius:20px; padding:24px 28px; margin-bottom:20px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:16px; }}
  .brand {{ font-size:12px; letter-spacing:0.2em; text-transform:uppercase; color:#38bdf8; font-weight:800; }}
  h1 {{ margin:4px 0; font-size:24px; letter-spacing:-0.02em; }}
  h2 {{ font-size:14px; text-transform:uppercase; letter-spacing:0.08em; color:#38bdf8; margin:0 0 12px 0; }}
  .card {{ background:#0b1326; border:1px solid rgba(148,163,184,0.18); border-radius:16px; padding:20px; margin-bottom:16px; }}
  .grid {{ display:grid; grid-template-columns:repeat(auto-fit,minmax(220px,1fr)); gap:12px; }}
  .kv {{ background:#080f1f; border:1px solid rgba(148,163,184,0.14); border-radius:12px; padding:10px 14px; }}
  .kv span {{ display:block; font-size:11px; color:#94a3b8; }}
  .kv strong {{ font-size:13px; color:#f8fafc; word-break:break-word; }}
  table {{ width:100%; border-collapse:collapse; font-size:12.5px; }}
  th, td {{ text-align:left; padding:9px 10px; border-bottom:1px solid rgba(148,163,184,0.14); }}
  th {{ color:#94a3b8; font-weight:600; font-size:11px; text-transform:uppercase; }}
  code {{ font-family:ui-monospace, SFMono-Regular, Consolas, monospace; color:#7dd3fc; font-size:12px; }}
  .muted {{ color:#94a3b8; font-size:12px; }}
  .diag-item {{ background:#080f1f; border:1px solid rgba(148,163,184,0.14); border-radius:12px; padding:12px 14px; margin-bottom:10px; font-size:12.5px; }}
  .diag-head {{ margin-bottom:4px; }}
  .evidence {{ margin:4px 0; color:#cbd5e1; }}
  .rec {{ margin-top:4px; color:#38bdf8; font-weight:600; }}
  .badge {{ display:inline-block; padding:2px 8px; border-radius:99px; font-size:10px; font-weight:700; margin-right:6px; }}
  .sev-healthy {{ background:rgba(52,211,153,0.16); color:#34d399; }}
  .sev-info, .sev-advisory {{ background:rgba(56,189,248,0.16); color:#38bdf8; }}
  .sev-warning {{ background:rgba(251,191,36,0.18); color:#fbbf24; }}
  .sev-critical {{ background:rgba(251,113,133,0.18); color:#fb7185; }}
</style>
</head>
<body>
<div class="wrap">
  <div class="hero">
    <div>
      <div class="brand">NEXUS • Hardware Intelligence DNA Report</div>
      <h1>{host} — {os}</h1>
      <div class="muted">Captured {captured} • Architecture: {arch} • Status: <strong>{status}</strong></div>
    </div>
  </div>

  <div class="card">
    <h2>Processor &amp; Graphics Identity</h2>
    <div class="grid">
      <div class="kv"><span>Processor</span><strong>{cpu_model}</strong></div>
      <div class="kv"><span>Topology &amp; Clock</span><strong>{cores} Logical Threads • {freq} MHz</strong></div>
      <div class="kv"><span>Instruction Sets</span><strong>{isa}</strong></div>
      <div class="kv"><span>Graphics Adapter</span><strong>{gpu_model}</strong></div>
      <div class="kv"><span>Graphics Driver</span><strong>{gpu_drv}</strong></div>
      <div class="kv"><span>Motherboard / BIOS</span><strong>{mobo}</strong></div>
    </div>
  </div>

  <div class="card">
    <h2>Memory Subsystem</h2>
    <div class="grid">
      <div class="kv"><span>Total Physical RAM</span><strong>{ram_total}</strong></div>
      <div class="kv"><span>Used / Available</span><strong>{ram_used} ({ram_pct:.1}%) / {ram_avail}</strong></div>
      <div class="kv"><span>Virtual Swap</span><strong>{swap_used} / {swap_total}</strong></div>
    </div>
  </div>

  <div class="card">
    <h2>Storage Volumes</h2>
    <table>
      <thead><tr><th>Volume</th><th>Mount</th><th>Filesystem</th><th>Media</th><th>Allocation</th></tr></thead>
      <tbody>{drives_rows}</tbody>
    </table>
  </div>

  <div class="card">
    <h2>Network Interfaces</h2>
    <table>
      <thead><tr><th>Adapter</th><th>Type</th><th>State</th><th>MAC Address</th><th>Link Speed</th></tr></thead>
      <tbody>{net_rows}</tbody>
    </table>
  </div>

  <div class="card">
    <h2>Performance Lab — Measured Baselines</h2>
    {bench_section}
  </div>

  <div class="card">
    <h2>System Intelligence Diagnostics</h2>
    {diag_rows}
  </div>
</div>
</body>
</html>"#,
            host = esc(&snap.specs.hostname),
            os = esc(&snap.specs.long_os_version),
            captured = esc(&snap.captured_at),
            arch = esc(&snap.specs.arch),
            status = esc(&diag.overall_status),
            cpu_model = esc(&snap.cpu.model),
            cores = snap.cpu.logical_cores,
            freq = snap.cpu.frequency_mhz,
            isa = esc(&if snap.cpu.instruction_sets.is_empty() {
                "Standard ISA".into()
            } else {
                snap.cpu.instruction_sets.join(", ")
            }),
            gpu_model = esc(snap.gpu.model.as_deref().unwrap_or("Unavailable")),
            gpu_drv = esc(snap.gpu.driver_version.as_deref().unwrap_or("Unavailable")),
            mobo = esc(&format!(
                "{} {} (BIOS {})",
                snap.motherboard
                    .board_vendor
                    .as_deref()
                    .unwrap_or("Unavailable"),
                snap.motherboard.board_model.as_deref().unwrap_or(""),
                snap.motherboard
                    .bios_version
                    .as_deref()
                    .unwrap_or("Unavailable")
            )),
            ram_total = Self::fmt_bytes_human(snap.memory.total_bytes),
            ram_used = Self::fmt_bytes_human(snap.memory.used_bytes),
            ram_pct = snap.memory.usage_pct,
            ram_avail = Self::fmt_bytes_human(snap.memory.available_bytes),
            swap_used = Self::fmt_bytes_human(snap.memory.swap_used_bytes),
            swap_total = Self::fmt_bytes_human(snap.memory.swap_total_bytes),
            drives_rows = drives_rows,
            net_rows = net_rows,
            bench_section = bench_section,
            diag_rows = diag_rows,
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn test_live_snapshot_and_storage_analyzer() {
        let analyzer = PcAnalyzer::new();
        let snap = analyzer.snapshot().unwrap();
        assert!(snap.cpu.logical_cores >= 1);
        assert!(snap.memory.total_bytes > 0);
        assert!(!snap.specs.arch.is_empty());

        let tmp = tempdir().unwrap();
        std::fs::write(tmp.path().join("alpha.bin"), vec![7u8; 4096]).unwrap();
        let sub = tmp.path().join("nested");
        std::fs::create_dir_all(&sub).unwrap();
        std::fs::write(sub.join("beta.bin"), vec![9u8; 8192]).unwrap();

        let report = PcAnalyzer::analyze_directory_bounded(tmp.path(), 5000).unwrap();
        assert_eq!(report.file_count, 2);
        assert_eq!(report.total_scanned_bytes, 12288);
        assert_eq!(report.largest_files[0].name, "beta.bin");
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
        assert!(std::fs::read_to_string(&valid_desktop)
            .unwrap()
            .contains("Hidden=true"));

        PcAnalyzer::set_xdg_startup_enabled_in_dir(&autostart, "xdg:nexus-helper.desktop", true)
            .unwrap();
        assert!(!std::fs::read_to_string(&valid_desktop)
            .unwrap()
            .contains("Hidden=true"));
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
        assert!(dna
            .content
            .contains("NEXUS • Hardware Intelligence DNA Report"));
        assert!(Path::new(&dna.output_path).is_file());
    }
}
