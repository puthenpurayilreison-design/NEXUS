// Answers the analyzer's questions the way a Windows gaming PC would. For pictures only.
const GB = 1024 ** 3;
let t0 = Date.now() - 150 * 1500;
const wave = (t, a, b, c) => Math.max(0.5, Math.min(98, a + b * Math.sin(t / 9000) + c * Math.sin(t / 2300 + 1) + (Math.sin(t / 700) * c) / 3));
const point = (t) => { const rtx = wave(t, 38, 16, 6); const intel = wave(t + 5000, 14, 6, 5); return { timestamp_ms: t, cpu_pct: wave(t, 24, 9, 7), ram_pct: 64 + 2 * Math.sin(t / 20000), gpu_pct: rtx, gpus: [rtx, intel], rx_bps: 1.4e6 + 9e5 * Math.sin(t / 4000), tx_bps: 2e5 + 8e4 * Math.sin(t / 3000) }; };
export function snapshot() {
  const now = Date.now(); const history = []; for (let t = Math.max(t0, now - 150 * 1500); t <= now; t += 1500) history.push(point(t)); const p = history.at(-1);
  const cores = Array.from({ length: 16 }, (_, i) => Math.max(1, Math.min(100, p.cpu_pct * (0.4 + 1.4 * Math.abs(Math.sin(i * 2.1 + Math.floor(now / 1500) / 3))))));
  const drive = (name, m, kind, total, used, fs = 'NTFS', rem = false) => ({ name, mount_point: `${m}:\\`, file_system: fs, media_type: kind, total_bytes: total * GB, available_bytes: (total - used) * GB, used_bytes: used * GB, usage_pct: (used / total) * 100, is_removable: rem, health_status: null });
  return {
    captured_at: new Date().toISOString(),
    cpu: { model: '13th Gen Intel(R) Core(TM) i5-13450HX', vendor: 'GenuineIntel', architecture: 'x86_64', physical_cores: 10, logical_cores: 16, efficient: Array.from({ length: 16 }, (_, i) => i >= 12), frequency_mhz: Math.round(4080 + 260 * Math.sin(now / 5000)), max_frequency_mhz: null, base_frequency_mhz: 2400, l1_cache_kb: 512, l2_cache_kb: 4096, l3_cache_kb: 32768, stepping_info: null, instruction_sets: ['SSE4.2', 'AVX', 'AVX2', 'AES', 'SHA'], global_usage_pct: p.cpu_pct, per_core_usage_pct: cores, temperature_celsius: null },
    gpu: { detected: true, model: 'NVIDIA GeForce RTX 5050 Laptop GPU', vendor: 'NVIDIA', driver_version: '592.10', driver_date: '11-20-2026', usage_pct: p.gpu_pct, temperature_celsius: 55, vram_total_mb: 8151, vram_used_mb: 2310, note: '', adapters: [
      { index: 0, model: 'NVIDIA GeForce RTX 5050 Laptop GPU', vendor: 'NVIDIA', driver_version: '592.10', driver_date: '11-20-2026', vram_total_mb: 8151, vram_used_mb: 2310, usage_pct: p.gpu_pct, temperature_celsius: 55, bus_info: null, integrated: false, shared_total_mb: 8036, shared_used_mb: 140, engines: [['3D', p.gpu_pct], ['Compute', 6], ['Copy', 3.2], ['Video decode', 0], ['Video encode', 12]].map(([kind, pct]) => ({ kind, pct })), programs: [['game', p.gpu_pct * 0.86], ['obs64', 4.1], ['dwm', 1.2]].map(([kind, pct]) => ({ kind, pct })) },
      { index: 1, model: 'Intel(R) UHD Graphics', vendor: 'Intel Corporation', driver_version: '32.0.101.7026', driver_date: '9-2-2026', vram_total_mb: 128, vram_used_mb: 0, usage_pct: p.gpus[1], temperature_celsius: null, bus_info: null, integrated: true, shared_total_mb: 8036, shared_used_mb: 1180, engines: [['3D', p.gpus[1]], ['Copy', 0.4], ['Video decode', 8], ['Video processing', 2]].map(([kind, pct]) => ({ kind, pct })), programs: [['dwm', p.gpus[1] * 0.5], ['msedgewebview2', p.gpus[1] * 0.3], ['firefox', p.gpus[1] * 0.2]].map(([kind, pct]) => ({ kind, pct })) }] },
    memory: { total_bytes: 32 * GB, used_bytes: (p.ram_pct / 100) * 32 * GB, available_bytes: (1 - p.ram_pct / 100) * 32 * GB, cached_bytes: null, usage_pct: p.ram_pct, swap_total_bytes: 4.8 * GB, swap_used_bytes: 0.3 * GB, swap_free_bytes: 4.5 * GB, memory_type: 'DDR4', speed_mts: 3600, slots_populated: '2 of 4', modules: [{ slot: 'DIMM_A2', bytes: 16 * GB, kind: 'DDR4', speed_mts: 3600, maker: 'Corsair' }, { slot: 'DIMM_B2', bytes: 16 * GB, kind: 'DDR4', speed_mts: 3600, maker: 'Corsair' }] },
    drives: [drive('Windows', 'C', 'SSD', 931, 604), drive('Games', 'D', 'SSD', 1863, 1402), drive('Archive', 'E', 'Hard disk', 3726, 3480)],
    motherboard: { board_vendor: 'ASUSTeK COMPUTER INC.', board_model: 'TUF GAMING B550-PLUS', board_version: null, system_vendor: 'System manufacturer', system_product: 'System Product Name', chassis_type: null, bios_vendor: 'American Megatrends', bios_version: '3607', bios_release_date: '03/22/2024', firmware_mode: 'UEFI', secure_boot: 'Enabled', note: '' },
    networks: [{ name: 'Ethernet', interface_type: 'Ethernet', model: 'Realtek Gaming 2.5GbE Family Controller', oper_state: 'Up', mac_address: '02:00:00:AB:CD:EF', ip_addresses: ['192.168.1.20'], link_speed_mbps: 2500, mtu: 1500, is_loopback: false, total_rx_bytes: 18.4 * GB, total_tx_bytes: 2.1 * GB, rx_bytes_per_sec: p.rx_bps, tx_bytes_per_sec: p.tx_bps }],
    total_rx_bps: p.rx_bps, total_tx_bps: p.tx_bps,
    battery: { available: false, charge_pct: null, status: null, health_pct: null, note: '' },
    specs: { os_name: 'Windows', os_version: '26100', long_os_version: 'Windows 11 Pro 24H2 (Build 26100)', kernel_version: 'NT Build 26100', hostname: 'MY-COMPUTER', arch: 'x86_64', uptime_secs: 15840, boot_time_utc: null, timezone: 'CET', logical_cpus: 16, process_count: 241 },
    top_processes: [['game-launcher', 11.2, 2.9, 4], ['chrome', 6.4, 2.35, 31], ['discord', 1.8, 0.62, 7], ['dwm', 1.1, 0.21, 1], ['nexus', 0.6, 0.19, 1], ['svchost', 0.5, 0.94, 83], ['MsMpEng', 0.3, 0.31, 1], ['spotify', 0.2, 0.44, 6], ['explorer', 0.1, 0.23, 2]].map(([name, cpu, mem, count], i) => ({ pid: 1000 + i, name, cpu_pct: cpu, memory_bytes: mem * GB, count })),
    history,
  };
}
export const startup = [
  ['hkcu_run:OneDrive', 'OneDrive', '"C:\\Program Files\\Microsoft OneDrive\\OneDrive.exe" /background', true, true], ['hkcu_run:Discord', 'Discord', 'C:\\Users\\me\\AppData\\Local\\Discord\\Update.exe --processStart Discord.exe', true, true],
  ['hkcu_run:Spotify', 'Spotify', 'C:\\Users\\me\\AppData\\Roaming\\Spotify\\Spotify.exe --autostart --minimized', true, false], ['hkcu_run:Steam', 'Steam', '"C:\\Program Files (x86)\\Steam\\steam.exe" -silent', true, false],
  ['hkcu_run:PrinterTool', 'PrinterTool', 'C:\\Program Files\\OldPrinter\\tray.exe', true, true, true], ['hklm_run:SecurityHealth', 'SecurityHealth', '%windir%\\system32\\SecurityHealthSystray.exe', false, true], ['hklm_run:RtkAudUService', 'RtkAudUService', '"C:\\Windows\\System32\\RtkAudUService64.exe" -background', false, true],
].map(([id, name, command, mine, enabled, missing]) => ({ id, name, command, location: '', enabled, user_modifiable: mine, missing: !!missing }));
const run = (days, k) => ({ id: `r${days}`, suite_mode: 'full', created_at: new Date(Date.now() - days * 864e5 - 3.1e6).toISOString(), hostname: '', os_summary: '', cpu_model: '', logical_cores: 16, total_ram_bytes: 32 * GB, cpu: { single_thread_mops: 742 * k, multi_thread_mops: 6890 * k, sha256_mb_per_sec: 1900, scaling_ratio: 9.2, threads_used: 16, duration_ms: 1900 }, memory: { sequential_gb_per_sec: 38.4 * (2 - k), random_latency_ns: 78.2 / k, working_set_mb: 64, duration_ms: 900 }, storage: { seq_write_mb_per_sec: 2610 * k * k, seq_read_mb_per_sec: 3240 * k, random_4k_iops: 14800 * k, test_file_mb: 256, target_mount: 'C:\\', duration_ms: 1500 }, gpu: { supported: true, renderer: 'NVIDIA', vendor: 'NVIDIA', is_software_rasterizer: false, shader_mpixels_per_sec: 21800 * k, duration_ms: 400, note: '' }, total_duration_ms: 9000, method: 2 });
export const runs = [run(0, 1), run(6, 0.93), run(21, 1.02), run(48, 0.97)];
const f = (id, category, severity, title, evidence, explanation = '', recommendation = '') => ({ id, category, severity, title, evidence, explanation, recommendation });
export const health = { generated_at: new Date().toISOString(), overall_status: 'Good, with a hint', healthy_count: 4, advisory_count: 1, warning_count: 0, critical_count: 0, findings: [f('storage:E:', 'Storage', 'advisory', 'E: is filling up', '246 GB of 3.64 TB free', 'SSDs get slower when little is free.', 'Open the System Cleaner to see what can go.'), f('cpu_load', 'Processor', 'healthy', 'The processor has room', '24 % busy on average while NEXUS was watching'), f('memory', 'Memory', 'healthy', 'There is enough memory', '17.2 GB of 32 GB free'), f('startup', 'Start-up', 'healthy', 'Few programs start by themselves', '5 programs start with the computer')] };
export async function fake(page) {
  await page.route('**/api/rpc', async (route) => {
    const body = route.request().postDataJSON(); const c = body?.cmd; const give = (data) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, data }) });
    if (c === 'analyzer_snapshot') return give(snapshot());
    if (c === 'dashboard_overview') { const j = await (await route.fetch()).json(); return give({ ...j.data, system: snapshot() }); }
    if (c === 'analyzer_startup_apps') return give(startup);
    if (c === 'analyzer_list_benchmarks') return give(runs);
    if (c === 'analyzer_diagnostics') return give({ ...health, generated_at: new Date().toISOString() });
    return route.continue();
  });
}
