/** Types of everything the engine sends to the page. Keep them in step with the Rust structs. */
export type ModuleId =
  | 'home'
  | 'ai'
  | 'media'
  | 'transfers'
  | 'live'
  | 'downloads'
  | 'converter'
  | 'compressor'
  | 'images-pdf'
  | 'security'
  | 'imgworkshop'
  | 'qr'
  | 'vault'
  | 'count'
  | 'tempmail'
  | 'tempnumber'
  | 'analyzer'
  | 'cleaner'
  | 'settings';

export type CompressionPreset = 'high_quality' | 'balanced' | 'smallest_size';

export interface CompressionJob {
  id: string;
  source_name: string;
  /** The original, while it is still there. */
  source_path: string | null;
  category: 'pdf' | 'image' | 'video' | 'archive' | 'unpack' | string;
  /** What came out of an archive is a folder, not a file. */
  folder?: boolean;
  preset: CompressionPreset | string;
  original_bytes: number;
  compressed_bytes: number | null;
  saved_bytes: number | null;
  reduction_pct: number | null;
  output_path: string;
  status: 'queued' | 'compressing' | 'completed' | 'failed' | 'cancelled';
  /** Measured share of the work, 0 while nothing measures it. */
  progress_pct: number;
  duration_ms: number | null;
  sha256: string | null;
  error_msg: string | null;
  created_at: string;
  completed_at: string | null;
}

export interface ImagesToPdfResult {
  id: string;
  filename: string;
  output_path: string;
  page_count: number;
  total_input_bytes: number;
  output_pdf_bytes: number;
  saved_bytes: number;
  reduction_pct: number;
  page_size: string;
  orientation: string;
  margin_pt: number;
  compressed: boolean;
  created_at: string;
}

export type PdfStudioTabId =
  | 'write'
  | 'numbers'
  | 'lock'
  | 'compress'
  | 'images-to-pdf'
  | 'merge-split'
  | 'pdf-to-images'
  | 'searchable'
  | 'watermark-clean';

export interface PdfPageSummary {
  page_number: number;
  width_pt: number;
  height_pt: number;
  rotation_deg: number;
}

export interface PdfMetadataFields {
  title: string | null;
  author: string | null;
  subject: string | null;
  keywords: string | null;
  creator: string | null;
  producer: string | null;
  creation_date: string | null;
  mod_date: string | null;
  has_xmp_metadata: boolean;
  custom_keys: string[];
  total_populated_fields: number;
}

export interface PdfInspectResult {
  filename: string;
  staged_path: string;
  size_bytes: number;
  version: string;
  page_count: number;
  pages: PdfPageSummary[];
  metadata: PdfMetadataFields;
}

export interface PdfCompressDirectResult {
  id: string;
  filename: string;
  output_path: string;
  preset: CompressionPreset | string;
  page_count: number;
  original_bytes: number;
  compressed_bytes: number;
  saved_bytes: number;
  reduction_pct: number;
  duration_ms: number;
  created_at: string;
}

export interface PdfPagePlacement {
  source_path: string;
  page_number: number;
  extra_rotation_deg?: number;
}

export interface PdfOutputPart {
  label: string;
  filename: string;
  output_path: string;
  page_count: number;
  size_bytes: number;
}

export interface PdfMergeSplitResult {
  id: string;
  export_mode: string;
  primary_filename: string;
  primary_output_path: string;
  is_zip_bundle: boolean;
  total_pages_exported: number;
  primary_size_bytes: number;
  parts: PdfOutputPart[];
  created_at: string;
}

export interface RenderedPdfPageInput {
  page_number: number;
  staged_path: string;
  width_px: number;
  height_px: number;
}

export interface ExportedPdfImageItem {
  page_number: number;
  filename: string;
  output_path: string;
  width_px: number;
  height_px: number;
  size_bytes: number;
}

export interface PdfImagesExportResult {
  id: string;
  source_name: string;
  format: string;
  dpi: number;
  image_count: number;
  zip_filename: string;
  zip_output_path: string;
  zip_size_bytes: number;
  items: ExportedPdfImageItem[];
  created_at: string;
}

export interface PdfWatermarkCleanResult {
  id: string;
  filename: string;
  output_path: string;
  page_count: number;
  watermarked_pages: number;
  scrubbed_fields_count: number;
  input_bytes: number;
  output_bytes: number;
  metadata_after: PdfMetadataFields;
  created_at: string;
}

export interface PdfStudioHistoryItem {
  id: string;
  tool: string;
  filename: string;
  output_path: string;
  input_bytes: number;
  output_bytes: number;
  page_count: number;
  summary: string;
  created_at: string;
}

export interface DashboardWidgetConfig {
  id: string;
  title: string;
  visible: boolean;
  order: number;
}

export type ThemeId = 'nexus' | 'glassmorphism' | 'gold' | 'classic';
export type AppearanceMode = 'dark' | 'light';

export interface AppSettings {
  transfers_share_base: string;
  theme_id?: ThemeId;
  theme: AppearanceMode;
  accent_color: string;
  animation_intensity: 'fluid' | 'subtle' | 'none';
  reduced_motion: boolean;
  /** Messages and running work in the black pill above; off: as small cards below. */
  dynamic_island?: boolean;
  /** A paired phone on the same Wi-Fi can use NEXUS. */
  phone_access?: boolean;
  sidebar_collapsed: boolean;
  sidebar_altro_open: boolean;
  /** Your own order, names, subtitles and sections of the sidebar; null = as shipped. */
  sidebar_layout?: import('./sidebar').SidebarLayout | null;

  download_dir: string;
  max_simultaneous_downloads: number;
  speed_limit_kbps: number;
  auto_organize_folders: boolean;

  default_conversion_quality: 'lossless' | 'high' | 'balanced' | 'compact';
  preserve_metadata: boolean;
  conversion_output_dir: string;

  vault_auto_lock_minutes: number;
  clipboard_auto_clear_secs: number;
  redact_previews: boolean;

  backup_dir: string;
  auto_backup_enabled: boolean;

  notifications_enabled: boolean;
  /** A code that arrives by mail or message is copied by itself. */
  code_copy: boolean;
  /** And told by the system when NEXUS is not in front. */
  code_system: boolean;
  launch_on_startup: boolean;
  start_minimized: boolean;
  minimize_to_tray?: boolean;
  /** The keys that open NEXUS from any program, "Ctrl+Alt+N"; empty when there are none. */
  hotkey?: string;
  send_to?: boolean;
  clipboard_offers?: boolean;
  keep_awake?: boolean;
  play_aside?: boolean;
  play_downloads_wait?: boolean;
  copy_every?: 'never' | 'day' | 'week' | 'month';
  copy_keep?: number;
  update_channel: 'stable' | 'beta';
  auto_check_updates: boolean;

  dashboard_widgets: DashboardWidgetConfig[];
}

export interface AppNotification {
  id: string;
  level: string;
  title: string;
  message: string;
  module: string;
  read: boolean;
  created_at: string;
}

export interface LogEntry {
  timestamp: string;
  level: string;
  module: string;
  message: string;
}

export interface CpuTelemetry {
  model: string;
  vendor: string;
  architecture?: string;
  physical_cores: number | null;
  logical_cores: number;
  frequency_mhz: number;
  max_frequency_mhz?: number | null;
  base_frequency_mhz?: number | null;
  l1_cache_kb?: number | null;
  l2_cache_kb?: number | null;
  l3_cache_kb?: number | null;
  stepping_info?: string | null;
  instruction_sets?: string[];
  global_usage_pct: number;
  per_core_usage_pct: number[];
  /** For every logical processor: is its core an economical one? Empty when all are alike. */
  efficient?: boolean[];
  temperature_celsius: number | null;
}

export interface GpuAdapterDetail {
  index: number;
  model: string;
  vendor: string;
  driver_version: string | null;
  driver_date: string | null;
  vram_total_mb: number | null;
  vram_used_mb: number | null;
  usage_pct: number | null;
  temperature_celsius: number | null;
  bus_info: string | null;
  integrated?: boolean;
  shared_total_mb?: number | null;
  shared_used_mb?: number | null;
  /** Kinds of work: 3D, Compute, Copy, Video decode... */
  engines?: { kind: string; pct: number }[];
  /** Programs that use it now. */
  programs?: { kind: string; pct: number }[];
}

export interface GpuTelemetry {
  detected: boolean;
  model: string | null;
  vendor: string | null;
  driver_version?: string | null;
  driver_date?: string | null;
  usage_pct: number | null;
  temperature_celsius: number | null;
  vram_total_mb: number | null;
  vram_used_mb: number | null;
  adapters?: GpuAdapterDetail[];
  note: string;
}

export interface MemoryTelemetry {
  total_bytes: number;
  used_bytes: number;
  available_bytes: number;
  cached_bytes?: number | null;
  usage_pct: number;
  swap_total_bytes: number;
  swap_used_bytes: number;
  swap_free_bytes?: number;
  memory_type?: string | null;
  speed_mts?: number | null;
  /** "2 of 4" */
  slots_populated?: string | null;
  modules?: MemoryModule[];
}

export interface MemoryModule {
  slot: string;
  bytes: number;
  kind: string | null;
  speed_mts: number | null;
  maker: string | null;
}

export interface DriveInfo {
  name: string;
  mount_point: string;
  file_system: string;
  media_type: string;
  total_bytes: number;
  available_bytes: number;
  used_bytes: number;
  usage_pct: number;
  is_removable: boolean;
  health_status: string | null;
}

export interface MotherboardTelemetry {
  board_vendor: string | null;
  board_model: string | null;
  board_version: string | null;
  system_vendor: string | null;
  system_product: string | null;
  chassis_type: string | null;
  bios_vendor: string | null;
  bios_version: string | null;
  bios_release_date: string | null;
  firmware_mode: string | null;
  secure_boot: string | null;
  note: string;
}

export interface NetworkInterfaceStats {
  name: string;
  interface_type?: string;
  model?: string | null;
  oper_state?: string;
  mac_address?: string | null;
  ip_addresses?: string[];
  link_speed_mbps?: number | null;
  mtu?: number | null;
  is_loopback?: boolean;
  total_rx_bytes: number;
  total_tx_bytes: number;
  rx_bytes_per_sec: number;
  tx_bytes_per_sec: number;
}

export interface BatteryTelemetry {
  available: boolean;
  charge_pct: number | null;
  status: string | null;
  health_pct: number | null;
  note: string;
}

export interface SystemSpecs {
  os_name: string;
  os_version: string;
  long_os_version: string;
  kernel_version: string;
  hostname: string;
  arch: string;
  uptime_secs: number;
  boot_time_utc?: string | null;
  timezone?: string;
  logical_cpus?: number;
  process_count?: number;
}

export interface ProcessSummary {
  pid: number;
  name: string;
  cpu_pct: number;
  memory_bytes: number;
  count?: number;
  /** Its window does not answer any more. */
  stuck?: boolean;
}

export interface TelemetryPoint {
  timestamp_ms: number;
  cpu_pct: number;
  ram_pct: number;
  gpu_pct: number | null;
  /** Every card, in the order of `gpu.adapters`. */
  gpus?: (number | null)[];
  rx_bps: number;
  tx_bps: number;
}

export interface FullSystemSnapshot {
  captured_at: string;
  cpu: CpuTelemetry;
  gpu: GpuTelemetry;
  memory: MemoryTelemetry;
  drives: DriveInfo[];
  motherboard?: MotherboardTelemetry;
  networks: NetworkInterfaceStats[];
  total_rx_bps: number;
  total_tx_bps: number;
  battery: BatteryTelemetry;
  specs: SystemSpecs;
  top_processes: ProcessSummary[];
  history: TelemetryPoint[];
}

export interface CpuBenchmarkResult {
  single_thread_mops: number;
  multi_thread_mops: number;
  sha256_mb_per_sec: number;
  scaling_ratio: number;
  threads_used: number;
  duration_ms: number;
}

export interface MemoryBenchmarkResult {
  sequential_gb_per_sec: number;
  random_latency_ns: number;
  working_set_mb: number;
  duration_ms: number;
}

export interface StorageBenchmarkResult {
  seq_write_mb_per_sec: number;
  seq_read_mb_per_sec: number;
  random_4k_iops: number;
  test_file_mb: number;
  target_mount: string;
  duration_ms: number;
}

export interface GpuBenchmarkResult {
  supported: boolean;
  renderer: string | null;
  vendor: string | null;
  is_software_rasterizer: boolean;
  shader_mpixels_per_sec: number | null;
  duration_ms: number | null;
  note: string;
}

export interface BenchmarkRunRecord {
  id: string;
  suite_mode: string;
  created_at: string;
  hostname: string;
  os_summary: string;
  cpu_model: string;
  logical_cores: number;
  total_ram_bytes: number;
  cpu: CpuBenchmarkResult | null;
  memory: MemoryBenchmarkResult | null;
  storage: StorageBenchmarkResult | null;
  gpu: GpuBenchmarkResult | null;
  total_duration_ms: number;
}

export interface SystemDiagnosticFinding {
  id: string;
  category: string;
  severity: 'healthy' | 'info' | 'advisory' | 'warning' | 'critical' | string;
  title: string;
  evidence: string;
  explanation: string;
  recommendation: string;
}

export interface SystemDiagnosticsReport {
  generated_at: string;
  overall_status: string;
  healthy_count: number;
  advisory_count: number;
  warning_count: number;
  critical_count: number;
  findings: SystemDiagnosticFinding[];
}

export interface DnaReportExportResult {
  filename: string;
  output_path: string;
  format: string;
  size_bytes: number;
  content: string;
  generated_at: string;
}

export interface StartupAppEntry {
  id: string;
  name: string;
  command: string;
  location: string;
  enabled: boolean;
  user_modifiable: boolean;
  missing: boolean;
}

export interface DownloadItem {
  id: string;
  url: string;
  filename: string;
  destination_dir: string;
  final_path: string;
  category: string;
  total_bytes: number | null;
  downloaded_bytes: number;
  status: 'queued' | 'scheduled' | 'downloading' | 'paused' | 'completed' | 'failed' | 'cancelled';
  speed_bps: number;
  eta_secs: number | null;
  resumable: boolean;
  sha256: string | null;
  error_msg: string | null;
  scheduled_at: string | null;
  created_at: string;
  completed_at: string | null;
  /** The line broke: it goes on by itself at `scheduled_at`, or as soon as the line is back. */
  waiting?: boolean;
}

export interface SpeedSample {
  timestamp_ms: number;
  speed_bps: number;
  active_count: number;
}

export interface DownloadOverview {
  items: DownloadItem[];
  aggregate_speed_bps: number;
  active_count: number;
  queued_count: number;
  completed_count: number;
  speed_history: SpeedSample[];
}

export interface MediaFormatOption {
  id: string;
  label: string;
  quality: string;
  container: string;
  direct_url: string | null;
  filesize_bytes: number | null;
  is_audio_only: boolean;
  is_image: boolean;
  requires_ytdlp: boolean;
  /** Read from the source. `null` when it does not say. */
  width?: number | null;
  height?: number | null;
  fps?: number | null;
  vcodec?: string | null;
  hdr?: boolean;
  /** `filesize_bytes` is an estimate, not the exact size. */
  size_is_estimate?: boolean;
}

export interface MediaCollectionItem {
  index: number;
  title: string;
  media_url: string;
  media_type: string;
  thumbnail_url: string | null;
  duration_secs?: number | null;
  author?: string | null;
  requires_ytdlp?: boolean;
}

export interface MediaMetadata {
  platform: string;
  source_url: string;
  title: string;
  author: string | null;
  duration_secs: number | null;
  thumbnail_url: string | null;
  formats: MediaFormatOption[];
  collection_items: MediaCollectionItem[];
  is_playlist: boolean;
  drm_protected: boolean;
  restriction_notice: string | null;
  ytdlp_available: boolean;
  /** Real length of a list; `collection_items` is capped. */
  collection_total?: number | null;
  is_live?: boolean;
  subtitles?: { lang: string; name: string; /** Written by a machine from what is said. */ auto: boolean }[];
  chapters?: { title: string; start: number; end: number }[];
}

/** What can be asked beside the quality (engine: media_extras.rs). */
export interface MediaExtras {
  from?: number;
  to?: number;
  subtitles?: string[];
  beside?: boolean;
  chapters?: boolean;
}

export interface MediaEngineStatus {
  gallery_available: boolean;
  gallery_version: string | null;
  gallery_installable: boolean;
  ytdlp_available: boolean;
  ytdlp_path: string | null;
  ytdlp_version: string | null;
  ytdlp_age_days: number | null;
  ytdlp_managed: boolean;
  ffmpeg_available: boolean;
  ffmpeg_version: string | null;
  ffmpeg_installable: boolean;
  js_runtime: 'deno' | 'node' | null;
  js_runtime_version: string | null;
  installing: {
    component: 'yt-dlp' | 'deno' | 'ffmpeg' | 'gallery-dl';
    phase: 'downloading' | 'verifying' | 'unpacking';
    downloaded_bytes: number;
    total_bytes: number | null;
  } | null;
}

export interface MediaHistoryEntry {
  id: string;
  platform: string;
  source_url: string;
  title: string;
  author: string | null;
  thumbnail_url: string | null;
  quality: string;
  audio_only: boolean;
  output_path: string | null;
  status: string;
  error_msg: string | null;
  created_at: string;
  progress_pct?: number;
  speed_text?: string | null;
  eta_text?: string | null;
  /** r34 progress engine — real backend measurements. */
  downloaded_bytes?: number | null;
  total_bytes?: number | null;
  speed_bps?: number | null;
  eta_secs?: number | null;
  phase?: string | null;
  detail?: string | null;
  size_bytes?: number | null;
  completed_at?: string | null;
  format_id?: string | null;
  audio_format?: string | null;
  cover_path?: string | null;
  /** What was really saved: "1920 × 1080, H.264, 30 fps". */
  stream_info?: string | null;
  sponsor_summary?: string | null;
  extras?: MediaExtras;
  extras_said?: string | null;
  duration_secs?: number | null;
  /** Finished, but the file was moved or deleted outside NEXUS. */
  file_missing?: boolean;
}

export interface SupportedFormatsMatrix {
  video: string[];
  audio: string[];
  image: string[];
  document: string[];
  archive: string[];
  /** What can be written. The lists above are what can be opened. */
  outputs: Record<'video' | 'audio' | 'image' | 'document' | 'archive', string[]>;
  ffmpeg_available: boolean;
  ffmpeg_version: string | null;
}

export interface ConversionJob {
  id: string;
  source_path: string;
  source_name: string;
  source_format: string;
  target_format: string;
  category: string;
  quality_preset: string;
  preserve_metadata: boolean;
  output_path: string;
  output_bytes: number | null;
  status: 'queued' | 'converting' | 'completed' | 'failed' | 'cancelled';
  progress_pct: number;
  error_msg: string | null;
  created_at: string;
  completed_at: string | null;
  /** What was changed on the way (modules/files/edit.ts). */
  edit?: import('../modules/files/edit').Edit & { join?: { path: string; from?: number; to?: number }[] };
}

export interface QrSafetyReport {
  status: 'safe' | 'caution' | 'warning';
  is_url: boolean;
  destination: string | null;
  warnings: string[];
}

export interface QrValidationReport {
  status: 'verified' | 'warning' | 'failed';
  decoded_ok: boolean;
  payload_match: boolean;
  contrast_ratio: number;
  quiet_zone_units: number;
  finder_intact: boolean;
  logo_obstruction_pct: number | null;
  width_px: number;
  notes: string[];
}

export interface QrExportVerification {
  status: 'verified' | 'warning' | 'failed' | 'not_raster_tested';
  notes: string[];
}

export interface QrGenerateRequest {
  qr_type: 'url' | 'text' | 'wifi' | 'email' | 'contact' | 'phone' | 'geo' | 'event' | 'sms' | 'whatsapp' | 'pay' | 'barcode';
  label?: string;
  payload_override?: string;
  url?: string;
  text?: string;
  wifi_ssid?: string;
  wifi_password?: string;
  wifi_encryption?: string;
  wifi_hidden?: boolean;
  email_to?: string;
  email_subject?: string;
  email_body?: string;
  contact_name?: string;
  contact_org?: string;
  contact_phone?: string;
  contact_email?: string;
  contact_url?: string;
  phone?: string;
  geo_lat?: number;
  geo_lng?: number;
  fg_gradient_to?: string | null;
  quiet_zone?: number | null;
  logo_scale_pct?: number | null;
  logo_padding_units?: number | null;
  transparent_bg?: boolean | null;
  fg_color: string;
  bg_color: string;
  style: 'square' | 'rounded' | 'dots';
  size_px?: number;
  logo_data_url?: string | null;
  save_to_history: boolean;
}

export interface QrGenerateRequestAdvanced {
  fg_gradient_to?: string | null;
  quiet_zone?: number | null;
  logo_scale_pct?: number | null;
  logo_padding_units?: number | null;
  transparent_bg?: boolean | null;
}

export interface QrGenerateResponse {
  history_id: string | null;
  payload: string;
  png_data_url: string;
  svg_markup: string;
  verified_scannable: boolean;
  contrast_ratio: number;
  safety: QrSafetyReport;
  validation: QrValidationReport;
}

export interface QrHistoryItem {
  id: string;
  qr_type: string;
  payload: string;
  label: string;
  fg_color: string;
  bg_color: string;
  style: string;
  has_logo: boolean;
  favorite: boolean;
  safety_status: string;
  created_at: string;
}

export interface QrScanResult {
  payload: string;
  qr_type: string;
  safety: QrSafetyReport;
  all_payloads?: string[];
  /** "QR code", "EAN-13", "Aztec"… */
  format?: string;
  /** What the number of a bar code says: [label, words]. */
  facts?: [string, string][];
}

export interface VaultStatus {
  initialized: boolean;
  unlocked: boolean;
  item_count: number;
  /** Entries that could not be opened the last time the list was read. */
  damaged_count?: number;
  auto_lock_minutes: number;
  idle_seconds: number | null;
  categories: string[];
  folders: string[];
  /** NEX-6: 'password' | 'email_password' | 'pin_password' | 'access_key' */
  auth_method: string;
  profile_email: string | null;
}

export interface VaultSecretPayload {
  title: string;
  username: string;
  email: string;
  password: string;
  url: string;
  notes: string;
  custom_fields: Record<string, string>;
  /** NEX-6 corrected: kind of access saved INSIDE the vault (unlock stays password-only).
   *  '' generic · 'email_password' · 'code_password' · 'access_key' */
  credential_type?: string;
  /** The 2FA key, as an otpauth:// link. Left out, the engine keeps the one it has; empty text takes it away. */
  otp?: string;
  /** Written by the engine: when the password was last changed, the ones before it, and how often it is in the list of known leaks (0: looked for, not there). */
  password_at?: string;
  before?: { password: string; until: string }[];
  leaked?: { times: number; at: string };
}

export interface VaultItem {
  id: string;
  category: string;
  folder: string;
  favorite: boolean;
  tags: string[];
  data: VaultSecretPayload;
  created_at: string;
  updated_at: string;
}

export interface VaultInitResponse {
  recovery_key: string;
  status: VaultStatus;
}

export interface GeneratedPassword {
  password: string;
  entropy_bits: number;
  strength: string;
}

export interface RecentFileEntry {
  name: string;
  path: string;
  source_module: string;
  size_bytes: number | null;
  completed_at: string;
  exists: boolean;
  cover_path?: string | null;
}

export interface DashboardOverview {
  system: FullSystemSnapshot;
  downloads: {
    active_count: number;
    queued_count: number;
    completed_count: number;
    aggregate_speed_bps: number;
    speed_history: SpeedSample[];
  };
  vault: VaultStatus;
  recent_files: RecentFileEntry[];
  widgets: DashboardWidgetConfig[];
}

export interface GlobalSearchHit {
  id: string;
  title: string;
  subtitle: string;
  module: ModuleId;
  kind: string;
  target_id?: string | null;
}

export interface AppInfo {
  name: string;
  tagline: string;
  version: string;
  portable_mode: boolean;
  data_dir: string;
  os: string;
  arch: string;
  ffmpeg_available: boolean;
  ffmpeg_version: string | null;
  security: {
    kdf: string;
    cipher: string;
  };
}

// ============================================================================
// NEXUS AI — Local Qwen 3.5 / Ollama Types
// ============================================================================

export interface OmniSecondaryProvider {
  id: string;
  name: string;
  kind?: string;
  base_url: string;
  api_key: string;
  default_model: string;
  supports_vision: boolean;
  enabled: boolean;
  cost_per_1k_input_usd?: number;
  cost_per_1k_output_usd?: number;
}

export interface AiMemoryItem {
  id: string;
  scope: string;
  category: string;
  key: string;
  content: string;
  approved: boolean;
  pinned: boolean;
  created_at: string;
  updated_at: string;
}

export interface OmniToolTrace {
  tool: string;
  title: string;
  summary: string;
  duration_ms: number;
  verified: boolean;
}

export interface OmniToolOutput {
  tool: string;
  title: string;
  ok: boolean;
  verified: boolean;
  duration_ms: number;
  summary: string;
  markdown_block: string;
  structured: Record<string, unknown>;
}

export interface OmniToolDefinition {
  name: string;
  title: string;
  category: string;
  description: string;
  deterministic: boolean;
  timeout_ms: number;
  permission_scope: string;
}

export interface OmniVerificationReport {
  status: 'verified' | 'self_corrected' | 'advisory' | 'model_only' | string;
  checks_run: number;
  checks_passed: number;
  confirmed_errors: string[];
  suggestions: string[];
  evidence: string[];
  dual_method_verified?: boolean;
  execution_honesty_verified?: boolean;
  epistemic_mode?: string;
}

export interface OmniMessageMetadata {
  execution_mode?: 'FAST' | 'DEEP' | 'VISION' | 'CODE' | 'TOOL' | 'RESEARCH' | string;
  provider_used?: string;
  /** The service's name, for answers from your AI services. */
  provider_name?: string | null;
  model_used?: string;
  escalated_from?: string | null;
  ttft_ms?: number;
  latency_ms?: number;
  estimated_cost_usd?: number;
  tools?: OmniToolTrace[];
  verification?: OmniVerificationReport;
  /** Senior second reading of a technical answer. */
  review?: { status: 'passed' | 'corrected' | 'not reviewed' | string; field?: string; issues?: string[] } | null;
}

export interface AiTelemetrySummary {
  total_requests: number;
  successful_requests: number;
  verified_requests: number;
  escalated_requests: number;
  avg_ttft_ms: number;
  avg_latency_ms: number;
  total_estimated_cost_usd: number;
}

export interface AiRuntimeConfig {
  endpoint_url: string;
  selected_model: string;
  temperature: number;
  num_ctx: number;
  keep_alive: string;
  thinking_enabled: boolean;
  system_prompt: string;
  routing_mode?: 'auto' | 'manual';
  detail_level?: 'concise' | 'standard' | 'detailed';
  memory_enabled?: boolean;
  verification_enabled?: boolean;
  fallback_providers?: OmniSecondaryProvider[];
}

export interface AiModelCapabilities {
  supports_text: boolean;
  supports_vision: boolean;
  supports_thinking: boolean;
  supports_tools: boolean;
  raw_capabilities: string[];
  inspected_via_show: boolean;
}

export interface AiModelInfo {
  name: string;
  digest: string;
  size_bytes: number;
  parameter_size: string;
  quantization_level: string;
  family: string;
  families: string[];
  context_length: number | null;
  capabilities: AiModelCapabilities;
  loaded: boolean;
  vram_bytes: number | null;
  expires_at: string | null;
  modified_at: string;
}

export type OllamaStateCode =
  | 'ready'
  | 'no_qwen35_models'
  | 'ollama_not_installed'
  | 'service_not_running'
  | 'endpoint_unreachable';

export interface OllamaConnectionStatus {
  state: OllamaStateCode;
  connected: boolean;
  endpoint_url: string;
  ollama_version: string | null;
  ollama_binary_detected: boolean;
  total_installed_models: number;
  models: AiModelInfo[];
  selected_model: string;
  message: string;
  hint: string;
}

export interface AiAttachment {
  id: string;
  kind: 'image' | 'file';
  filename: string;
  mime_type: string;
  size_bytes: number;
  stored_path?: string;
  preview_data_url?: string;
  width?: number;
  height?: number;
  extracted_text?: string;
  truncated?: boolean;
  char_count?: number;
}

export interface AiGenerationStats {
  tokens_per_sec: number | null;
  eval_count: number | null;
  prompt_eval_count: number | null;
  total_duration_ms: number | null;
  load_duration_ms: number | null;
}

export interface AiChatMessage {
  id: string;
  conversation_id: string;
  seq: number;
  role: 'system' | 'user' | 'assistant';
  content: string;
  thinking: string;
  model: string;
  attachments: AiAttachment[];
  stats?: AiGenerationStats | null;
  metadata?: OmniMessageMetadata | null;
  status: 'completed' | 'generating' | 'cancelled' | 'error' | 'interrupted';
  error_msg?: string | null;
  created_at: string;
}

export interface AiConversationSummary {
  id: string;
  title: string;
  model: string;
  pinned: boolean;
  message_count: number;
  preview: string;
  created_at: string;
  updated_at: string;
}

export interface AiConversationDetail {
  id: string;
  title: string;
  model: string;
  system_prompt: string;
  pinned: boolean;
  created_at: string;
  updated_at: string;
  messages: AiChatMessage[];
}

export type CleanerRiskTier = 'GREEN' | 'YELLOW' | 'RED';

export interface CleanerCandidateItem {
  id: string;
  name: string;
  path: string;
  parent_dir: string;
  is_dir: boolean;
  is_symlink: boolean;
  is_hidden: boolean;
  in_use: boolean;
  logical_bytes: number;
  allocated_bytes: number;
  modified_unix_ms: number;
  modified_iso: string;
  risk_tier: CleanerRiskTier | string;
  category: string;
  subcategory: string;
  rule_id: string;
  recoverable_via_trash: boolean;
  eligible_for_selection: boolean;
  default_selected: boolean;
  duplicate_group_id: string | null;
  hardlink_key: string | null;
  item_state?: string;
  last_error?: string | null;
}

export interface CleanerCategorySummary {
  category: string;
  label: string;
  item_count: number;
  green_bytes: number;
  yellow_bytes: number;
  red_bytes: number;
  total_dedup_bytes: number;
}

export interface StorageLargeFileEntry {
  name: string;
  path: string;
  extension: string;
  type_group: string;
  logical_bytes: number;
  allocated_bytes: number;
  modified_iso: string;
  risk_tier: string;
}

export interface StorageFolderRollup {
  name: string;
  path: string;
  logical_bytes: number;
  file_count: number;
  is_hidden: boolean;
  share_pct: number;
}

export interface StorageTypeBreakdown {
  group: string;
  file_count: number;
  logical_bytes: number;
  allocated_bytes: number;
  share_pct: number;
}

export interface DuplicateFileMember {
  path: string;
  name: string;
  modified_unix_ms: number;
  modified_iso: string;
  keep_primary: boolean;
}

export interface DuplicateFileGroup {
  group_id: string;
  sha256: string;
  each_bytes: number;
  redundant_bytes: number;
  count: number;
  files: DuplicateFileMember[];
}

export interface DriveSpaceSnapshot {
  mount_point: string;
  fs_type: string;
  total_bytes: number;
  used_bytes: number;
  available_bytes: number;
  used_pct: number;
}

export interface CleanerScanProgress {
  scan_generation?: number;
  scanning: boolean;
  phase: string;
  files_discovered?: number;
  files_scanned: number;
  files_skipped?: number;
  files_inaccessible?: number;
  files_hashed?: number;
  duplicates_identified?: number;
  dirs_scanned: number;
  symlinks_skipped: number;
  protected_skipped: number;
  bytes_walked: number;
  current_path: string;
  cancelled: boolean;
  elapsed_ms: number;
}

export interface CleanerExecuteProgress {
  running: boolean;
  cancelled: boolean;
  phase: string;
  total_items: number;
  processed_items: number;
  moved_count: number;
  skipped_count: number;
  failed_count: number;
  total_bytes: number;
  reclaimed_bytes: number;
  percent: number;
  current_item: string;
  elapsed_ms: number;
}

export interface CleanerScanReport {
  scan_id: string;
  scan_generation?: number;
  scanned_at: string;
  duration_ms: number;
  cancelled: boolean;
  truncated_at_cap: boolean;
  scanned_roots: string[];
  trash_available: boolean;
  trash_backend_label: string;
  files_scanned: number;
  files_skipped?: number;
  files_inaccessible?: number;
  files_hashed?: number;
  dirs_scanned: number;
  symlinks_skipped: number;
  protected_boundaries_honored: number;
  hardlinks_deduplicated?: number;
  total_logical_bytes_walked: number;
  total_allocated_bytes_walked: number;
  safe_green_reclaimable_bytes: number;
  review_yellow_bytes: number;
  protected_red_bytes: number;
  categories: CleanerCategorySummary[];
  candidates: CleanerCandidateItem[];
  drives: DriveSpaceSnapshot[];
  largest_files: StorageLargeFileEntry[];
  largest_folders: StorageFolderRollup[];
  hidden_consumers: StorageFolderRollup[];
  type_breakdown: StorageTypeBreakdown[];
  duplicate_groups: DuplicateFileGroup[];
  duplicate_reclaimable_bytes: number;
}

export interface CleanerMovedRecord {
  id: string;
  batch_id: string;
  item_name: string;
  original_path: string;
  trash_path: string;
  is_dir: boolean;
  size_bytes: number;
  risk_tier: string;
  category: string;
  rule_id: string;
  status: 'trashed' | 'restored' | 'skipped' | 'failed' | 'no_longer_present' | string;
  item_state?: string;
  error_msg: string | null;
  created_at: string;
  restored_at: string | null;
  /** It still lies in the bin. */
  restorable: boolean;
}

export interface CleanerBatch {
  id: string;
  created_at: string;
  count: number;
  bytes: number;
  restored: number;
  items: CleanerMovedRecord[];
}

export interface CleanerExecuteResult {
  batch_id: string;
  operation_id?: string;
  trash_backend: string;
  space_disposition?: string;
  space_note?: string;
  started_at?: string;
  finished_at?: string;
  duration_ms?: number;
  requested_count: number;
  deduplicated_count: number;
  moved_count: number;
  verified_count?: number;
  failed_count?: number;
  skipped_count: number;
  no_longer_present_count?: number;
  reclaimed_bytes: number;
  records: CleanerMovedRecord[];
  updated_report?: CleanerScanReport | null;
  deleted_count?: number;
  deleted_bytes?: number;
  came_back?: number;
  open_programs?: string[];
}

export interface CleanerSelectionCalcResult {
  selected_count: number;
  effective_deduplicated_count: number;
  logical_reclaimable_bytes: number;
  allocated_reclaimable_bytes: number;
  green_count: number;
  yellow_count: number;
  blocked_red_count: number;
  pruned_nested_paths: string[];
}

// ============================================================================
// TEMP MAIL (Multi-Provider Disposable Inboxes + Private Catch-All IMAP)
// ============================================================================

export interface TempMailProviderCapabilities {
  supports_custom_username: boolean;
  supports_domain_selection: boolean;
  supports_attachments: boolean;
  supports_remote_delete_message: boolean;
  supports_remote_delete_mailbox: boolean;
  supports_realtime_push: boolean;
  supports_session_recovery: boolean;
  is_public_inbox: boolean;
  retention_summary: string;
  attribution_label: string | null;
  attribution_url: string | null;
  /** Documented retention & lifetime facts, sourced from the provider's own docs. */
  retention_details: string;
  retention_source_url: string | null;
  /** True only when the provider officially documents a lifetime-extension mechanism. */
  supports_official_extension: boolean;
  extension_note: string | null;
}

export interface TempMailDomainOption {
  id: string;
  domain: string;
  provider_id: string;
  provider_name: string;
  supports_custom_username: boolean;
  is_private_domain: boolean;
  is_public_inbox: boolean;
  /** Blocklist Radar advisory: true when the domain is on public disposable lists. */
  radar_listed: boolean;
  /** Provider-documented domain expiry (DropMail rotating domains); null = permanent/unknown. */
  expires_at: string | null;
}

export interface TempMailProviderHealth {
  provider_id: string;
  display_name: string;
  tier: string;
  circuit_state: 'closed' | 'open' | 'half_open' | string;
  healthy: boolean;
  latency_ms: number | null;
  consecutive_failures: number;
  cooldown_remaining_secs: number;
  last_error: string | null;
  domains: TempMailDomainOption[];
  capabilities: TempMailProviderCapabilities;
  /** Blocklist Radar aggregate for this provider: clean | partial | listed | unknown. */
  radar_status: 'clean' | 'partial' | 'listed' | 'unknown' | string;
  radar_clean_domains: number;
  radar_listed_domains: number;
}

export interface TempMailMailbox {
  id: string;
  address: string;
  local_part: string;
  domain: string;
  provider_id: string;
  provider_name: string;
  created_at: string;
  last_activity_at: string;
  expires_at: string | null;
  retention_label: string;
  message_count: number;
  unread_count: number;
  status: 'active' | 'degraded' | 'expired' | string;
  status_reason: string | null;
  realtime_mode: 'mercure_sse' | 'imap_idle' | 'adaptive_poll' | string;
  capabilities: TempMailProviderCapabilities;
  is_active: boolean;
  is_private_domain: boolean;
  /** The last ones who wrote to it, up to three. */
  used_for?: string[];
}

export interface TempMailOtpCandidate {
  code: string;
  confidence: 'high' | 'medium' | 'ambiguous' | string;
  score: number;
  source: 'subject' | 'body' | string;
  label: string;
  context_snippet: string;
}

export interface TempMailExtractedLink {
  url: string;
  destination_domain: string;
  anchor_text: string;
  is_verification: boolean;
  scheme: string;
  is_unencrypted_http: boolean;
  warning: string | null;
}

export interface TempMailAttachmentMeta {
  id: string;
  filename: string;
  mime_type: string;
  size_bytes: number;
  is_dangerous_executable: boolean;
  cached_locally: boolean;
}

export interface TempMailSecurityReport {
  had_html: boolean;
  stripped_scripts_count: number;
  stripped_event_handlers_count: number;
  stripped_forms_and_frames_count: number;
  blocked_dangerous_urls_count: number;
  blocked_remote_images_count: number;
  blocked_trackers_count: number;
}

export interface TempMailMessageSummary {
  id: string;
  mailbox_id: string;
  remote_id: string;
  from_name: string;
  from_address: string;
  to_address: string;
  subject: string;
  preview: string;
  received_at: string;
  size_bytes: number;
  is_read: boolean;
  has_attachments: boolean;
  attachment_count: number;
  top_otp: TempMailOtpCandidate | null;
  has_verification_link: boolean;
  blocked_trackers_count: number;
}

export interface TempMailMessageDetail {
  summary: TempMailMessageSummary;
  text_body: string;
  sanitized_html_blocked: string;
  sanitized_html_images_allowed: string;
  raw_headers: string;
  otp_candidates: TempMailOtpCandidate[];
  verification_links: TempMailExtractedLink[];
  all_links: TempMailExtractedLink[];
  attachments: TempMailAttachmentMeta[];
  security_report: TempMailSecurityReport;
}

export interface TempMailStateSnapshot {
  active_mailbox: TempMailMailbox | null;
  mailboxes: TempMailMailbox[];
  messages: TempMailMessageSummary[];
  providers: TempMailProviderHealth[];
  domains: TempMailDomainOption[];
  secret_storage_backend: string;
}



// ── TEMP NUMBER (free public-SMS aggregator) ────────────────────────────────
// All inboxes are PUBLIC and SHARED. No rentals, no purchases, no API keys.

export interface TempNumberSourceStatus {
  source_id: string;
  display_name: string;
  homepage: string;
  terms_url: string;
  access_mode: string;
  notes: string;
  enabled: boolean;
  health: 'healthy' | 'degraded' | 'unreachable' | 'unknown';
  last_check: string | null;
  last_success: string | null;
  last_error: string | null;
  /** r17: real measured round-trip latency of the last successful operation. */
  last_latency_ms?: number | null;
  countries_cached: number;
  numbers_cached: number;
}

export interface TempNumberCountry {
  source_id: string;
  code: string;
  name: string;
  dial_code: string;
  flag: string;
  numbers_count: number;
  listing_path: string;
  /** r17: active restriction kind on this source/country ("account_gate", …).
   * While set, numbers_count honestly reads 0 — the country is not anonymously
   * accessible on this source until the backend clears the restriction. */
  restriction?: string | null;
}

/** r17: one active per-source country restriction (honest availability). */
export interface TempNumberSourceRestriction {
  source_id: string;
  country_code: string;
  kind: string;
  message: string;
  detected_at: string;
  last_checked_at: string;
}

export interface TempNumberPublicNumber {
  source_id: string;
  e164: string;
  country_code: string;
  display: string;
  ref_path: string;
  last_activity: string | null;
}

export interface TempNumberOtpCandidate {
  code: string;
  confidence: string;
  score: number;
  source: string;
  label: string;
  context_snippet: string;
}

export interface TempNumberLink {
  url: string;
  destination_domain: string;
  anchor_text: string;
  is_verification: boolean;
  scheme: string;
  warning: string | null;
}

export interface TempNumberSms {
  id: string;
  source_id: string;
  e164: string;
  sender: string;
  body: string;
  received_rel: string | null;
  received_at_approx: string | null;
  fetched_at: string;
  otp_candidates: TempNumberOtpCandidate[];
  links: TempNumberLink[];
}

export interface TempNumberFavorite {
  e164: string;
  country_code: string;
  country_name: string;
  label: string;
  added_at: string;
}

export interface TempNumberHistoryEntry {
  e164: string;
  country_code: string;
  country_name: string;
  last_viewed: string;
  view_count: number;
}

export interface TempNumberStateSnapshot {
  sources: TempNumberSourceStatus[];
  favorites: TempNumberFavorite[];
  history: TempNumberHistoryEntry[];
  cached_messages: number;
  polling_interval_secs: number;
  public_inbox_notice: string;
  /** r17: active per-source country restrictions (honest availability). */
  restrictions?: TempNumberSourceRestriction[];
}

export interface TempNumberAutoSignal {
  signal: string;
  points: number;
  detail: string;
  verified: boolean;
}

export interface TempNumberAutoPickDecision {
  picked: {
    e164: string;
    source_id: string;
    country_code: string;
    country_name: string;
  };
  score: number;
  headline: string;
  signals: TempNumberAutoSignal[];
  considered: number;
  disclaimer: string;
  generated_at: string;
}

export interface TempNumberMessagesResponse {
  e164: string;
  source_used: string;
  from_cache: boolean;
  notice: string | null;
  favorited: boolean;
  messages: TempNumberSms[];
}
