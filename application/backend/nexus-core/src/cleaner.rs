use std::cmp::Ordering;
use std::collections::{BTreeMap, BinaryHeap, HashMap, HashSet};
use std::fs::{self, File, Metadata, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering as AtomicOrdering};
use std::sync::{Arc, Mutex};
use std::time::{Instant, SystemTime, UNIX_EPOCH};

use chrono::{Local, Utc};
use rusqlite::params;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
#[cfg(not(target_os = "windows"))]
use sysinfo::Disks;
use uuid::Uuid;

use crate::db::Database;
use crate::error::{NexusError, NexusResult};
use crate::logging::StructuredLogger;

const MAX_WALK_ENTRIES: usize = 300_000;
const MAX_CANDIDATE_ITEMS: usize = 10_000;
const MAX_LARGEST_FILES: usize = 120;
const MAX_LARGEST_FOLDERS: usize = 60;
const MAX_HIDDEN_CONSUMERS: usize = 60;
const MAX_DUPLICATE_GROUPS: usize = 100;
const MIN_DUPLICATE_BYTES: u64 = 32 * 1024; // 32 KiB floor avoids tiny config noise
const MIN_LARGE_DOWNLOAD_BYTES: u64 = 25 * 1024 * 1024; // 25 MiB
const MIN_LARGE_MEDIA_BYTES: u64 = 64 * 1024 * 1024; // 64 MiB

/// Mandatory 7-part plain-language safety & provenance explanation per flagged item.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CleanerItemExplanation {
    pub what_it_is: String,
    pub why_flagged: String,
    pub created_by: String,
    pub recreation_behavior: String,
    pub deletion_impact: String,
    pub risk_reason: String,
    pub recommended_action: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CleanerCandidateItem {
    pub id: String,
    pub name: String,
    pub path: String,
    pub parent_dir: String,
    pub is_dir: bool,
    pub is_symlink: bool,
    pub is_hidden: bool,
    pub in_use: bool,
    pub logical_bytes: u64,
    pub allocated_bytes: u64,
    pub modified_unix_ms: u64,
    pub modified_iso: String,
    pub risk_tier: String, // "GREEN" | "YELLOW" | "RED"
    pub category: String,
    pub subcategory: String,
    pub rule_id: String,
    pub recoverable_via_trash: bool,
    pub eligible_for_selection: bool,
    pub default_selected: bool,
    pub duplicate_group_id: Option<String>,
    pub hardlink_key: Option<String>,
    #[serde(default = "default_item_state_awaiting")]
    pub item_state: String,
    #[serde(default)]
    pub last_error: Option<String>,
    pub explanation: CleanerItemExplanation,
}

fn default_item_state_awaiting() -> String {
    "AwaitingReview".into()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CleanerCategorySummary {
    pub category: String,
    pub label: String,
    pub item_count: usize,
    pub green_bytes: u64,
    pub yellow_bytes: u64,
    pub red_bytes: u64,
    pub total_dedup_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StorageLargeFileEntry {
    pub name: String,
    pub path: String,
    pub extension: String,
    pub type_group: String,
    pub logical_bytes: u64,
    pub allocated_bytes: u64,
    pub modified_iso: String,
    pub risk_tier: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StorageFolderRollup {
    pub name: String,
    pub path: String,
    pub logical_bytes: u64,
    pub file_count: usize,
    pub is_hidden: bool,
    pub share_pct: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StorageTypeBreakdown {
    pub group: String,
    pub file_count: usize,
    pub logical_bytes: u64,
    pub allocated_bytes: u64,
    pub share_pct: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DuplicateFileMember {
    pub path: String,
    pub name: String,
    pub modified_unix_ms: u64,
    pub modified_iso: String,
    pub keep_primary: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DuplicateFileGroup {
    pub group_id: String,
    pub sha256: String,
    pub each_bytes: u64,
    pub redundant_bytes: u64,
    pub count: usize,
    pub files: Vec<DuplicateFileMember>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DriveSpaceSnapshot {
    pub mount_point: String,
    pub fs_type: String,
    pub total_bytes: u64,
    pub used_bytes: u64,
    pub available_bytes: u64,
    pub used_pct: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CleanerScanProgress {
    pub scan_generation: u64,
    pub scanning: bool,
    pub phase: String,
    pub files_discovered: usize,
    pub files_scanned: usize,
    pub files_skipped: usize,
    pub files_inaccessible: usize,
    pub files_hashed: usize,
    pub duplicates_identified: usize,
    pub dirs_scanned: usize,
    pub symlinks_skipped: usize,
    pub protected_skipped: usize,
    pub bytes_walked: u64,
    pub current_path: String,
    pub cancelled: bool,
    pub elapsed_ms: u64,
}

impl Default for CleanerScanProgress {
    fn default() -> Self {
        Self {
            scan_generation: 0,
            scanning: false,
            phase: "idle".into(),
            files_discovered: 0,
            files_scanned: 0,
            files_skipped: 0,
            files_inaccessible: 0,
            files_hashed: 0,
            duplicates_identified: 0,
            dirs_scanned: 0,
            symlinks_skipped: 0,
            protected_skipped: 0,
            bytes_walked: 0,
            current_path: String::new(),
            cancelled: false,
            elapsed_ms: 0,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CleanerScanRequest {
    #[serde(default)]
    pub custom_roots: Vec<String>,
    #[serde(default = "default_true")]
    pub include_system_temp_and_caches: bool,
    #[serde(default = "default_true")]
    pub include_downloads_review: bool,
    #[serde(default = "default_true")]
    pub include_duplicates: bool,
    #[serde(default)]
    pub min_large_file_mb: Option<u64>,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CleanerScanReport {
    pub scan_id: String,
    #[serde(default)]
    pub scan_generation: u64,
    pub scanned_at: String,
    pub duration_ms: u64,
    pub cancelled: bool,
    pub truncated_at_cap: bool,
    pub scanned_roots: Vec<String>,
    pub trash_available: bool,
    pub trash_backend_label: String,
    pub files_scanned: usize,
    #[serde(default)]
    pub files_skipped: usize,
    #[serde(default)]
    pub files_inaccessible: usize,
    #[serde(default)]
    pub files_hashed: usize,
    pub dirs_scanned: usize,
    pub symlinks_skipped: usize,
    pub protected_boundaries_honored: usize,
    #[serde(default)]
    pub hardlinks_deduplicated: usize,
    pub total_logical_bytes_walked: u64,
    pub total_allocated_bytes_walked: u64,
    pub safe_green_reclaimable_bytes: u64,
    pub review_yellow_bytes: u64,
    pub protected_red_bytes: u64,
    pub categories: Vec<CleanerCategorySummary>,
    pub candidates: Vec<CleanerCandidateItem>,
    pub drives: Vec<DriveSpaceSnapshot>,
    pub largest_files: Vec<StorageLargeFileEntry>,
    pub largest_folders: Vec<StorageFolderRollup>,
    pub hidden_consumers: Vec<StorageFolderRollup>,
    pub type_breakdown: Vec<StorageTypeBreakdown>,
    pub duplicate_groups: Vec<DuplicateFileGroup>,
    pub duplicate_reclaimable_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CleanerExecuteItemInput {
    pub path: String,
    pub expected_size_bytes: u64,
    pub expected_modified_unix_ms: u64,
    pub risk_tier: String,
    pub category: String,
    pub rule_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CleanerExecuteRequest {
    pub confirmed_by_user: bool,
    pub allow_yellow_items: bool,
    #[serde(default)]
    pub operation_id: Option<String>,
    pub items: Vec<CleanerExecuteItemInput>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CleanerMovedRecord {
    pub id: String,
    pub batch_id: String,
    pub item_name: String,
    pub original_path: String,
    pub trash_path: String,
    pub is_dir: bool,
    pub size_bytes: u64,
    pub risk_tier: String,
    pub category: String,
    pub rule_id: String,
    pub status: String, // "trashed" | "restored" | "skipped" | "failed" | "no_longer_present"
    #[serde(default = "default_verified_state")]
    pub item_state: String,
    pub error_msg: Option<String>,
    pub created_at: String,
    pub restored_at: Option<String>,
}

fn default_verified_state() -> String {
    "Verified".into()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CleanerExecuteResult {
    pub batch_id: String,
    pub operation_id: String,
    pub trash_backend: String,
    pub space_disposition: String,
    pub space_note: String,
    pub started_at: String,
    pub finished_at: String,
    pub duration_ms: u64,
    pub requested_count: usize,
    pub deduplicated_count: usize,
    pub moved_count: usize,
    pub verified_count: usize,
    pub failed_count: usize,
    pub skipped_count: usize,
    pub no_longer_present_count: usize,
    pub reclaimed_bytes: u64,
    pub records: Vec<CleanerMovedRecord>,
    pub updated_report: Option<CleanerScanReport>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct CleanerExecuteProgress {
    pub running: bool,
    pub cancelled: bool,
    pub phase: String,
    pub total_items: usize,
    pub processed_items: usize,
    pub moved_count: usize,
    pub skipped_count: usize,
    pub failed_count: usize,
    pub total_bytes: u64,
    pub reclaimed_bytes: u64,
    pub percent: f32,
    pub current_item: String,
    pub elapsed_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CleanerSelectionCalcResult {
    pub selected_count: usize,
    pub effective_deduplicated_count: usize,
    pub logical_reclaimable_bytes: u64,
    pub allocated_reclaimable_bytes: u64,
    pub green_count: usize,
    pub yellow_count: usize,
    pub blocked_red_count: usize,
    pub pruned_nested_paths: Vec<String>,
}

#[derive(Clone)]
pub struct CleanerManager {
    db: Database,
    logger: StructuredLogger,
    nexus_data_dir: PathBuf,
    cancel_flag: Arc<AtomicBool>,
    exec_cancel_flag: Arc<AtomicBool>,
    scan_gen_counter: Arc<AtomicU64>,
    progress: Arc<Mutex<CleanerScanProgress>>,
    exec_progress: Arc<Mutex<CleanerExecuteProgress>>,
    last_report: Arc<Mutex<Option<CleanerScanReport>>>,
}

#[derive(Clone)]
struct SizedFileHeapEntry {
    bytes: u64,
    entry: StorageLargeFileEntry,
}

impl PartialEq for SizedFileHeapEntry {
    fn eq(&self, other: &Self) -> bool {
        self.bytes == other.bytes && self.entry.path == other.entry.path
    }
}
impl Eq for SizedFileHeapEntry {}
impl PartialOrd for SizedFileHeapEntry {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}
impl Ord for SizedFileHeapEntry {
    fn cmp(&self, other: &Self) -> Ordering {
        other
            .bytes
            .cmp(&self.bytes)
            .then_with(|| other.entry.path.cmp(&self.entry.path))
    }
}

struct ValidatedTrashCandidate {
    rec_id: String,
    item_name: String,
    canon_path: PathBuf,
    is_dir: bool,
    actual_bytes: u64,
    risk_tier: String,
    category: String,
    rule_id: String,
}

impl CleanerManager {
    pub fn new(db: Database, logger: StructuredLogger, nexus_data_dir: PathBuf) -> Self {
        Self {
            db,
            logger,
            nexus_data_dir,
            cancel_flag: Arc::new(AtomicBool::new(false)),
            exec_cancel_flag: Arc::new(AtomicBool::new(false)),
            scan_gen_counter: Arc::new(AtomicU64::new(0)),
            progress: Arc::new(Mutex::new(CleanerScanProgress::default())),
            exec_progress: Arc::new(Mutex::new(CleanerExecuteProgress::default())),
            last_report: Arc::new(Mutex::new(None)),
        }
    }

    pub fn is_busy(&self) -> bool {
        let scanning = self.progress.lock().map(|p| p.scanning).unwrap_or(false);
        let executing = self.exec_progress.lock().map(|p| p.running).unwrap_or(false);
        scanning || executing
    }

    pub fn cancel_scan(&self) -> ValueJson {
        self.cancel_flag.store(true, AtomicOrdering::SeqCst);
        if let Ok(mut p) = self.progress.lock() {
            if p.scanning {
                p.cancelled = true;
                p.phase = "cancelling".into();
            }
        }
        serde_json::json!({ "cancelled": true })
    }

    pub fn cancel_execute(&self) -> ValueJson {
        self.exec_cancel_flag.store(true, AtomicOrdering::SeqCst);
        if let Ok(mut p) = self.exec_progress.lock() {
            if p.running {
                p.cancelled = true;
                p.phase = "cancelling".into();
            }
        }
        serde_json::json!({ "cancelled": true })
    }

    pub fn scan_progress(&self) -> CleanerScanProgress {
        self.progress
            .lock()
            .map(|g| g.clone())
            .unwrap_or_default()
    }

    pub fn execute_progress(&self) -> CleanerExecuteProgress {
        self.exec_progress
            .lock()
            .map(|g| g.clone())
            .unwrap_or_default()
    }

    /// Returns the latest report after reconciling candidate existence on disk so deleted/moved ghosts never linger.
    pub fn latest_report(&self) -> Option<CleanerScanReport> {
        let mut guard = self.last_report.lock().ok()?;
        let rep = guard.as_mut()?;
        reconcile_report_against_filesystem(rep);
        Some(rep.clone())
    }

    pub async fn run_scan(&self, req: CleanerScanRequest) -> NexusResult<CleanerScanReport> {
        let mgr = self.clone();
        tokio::task::spawn_blocking(move || mgr.run_scan_blocking(req))
            .await
            .map_err(|e| NexusError::Internal(format!("Cleaner scan worker panicked: {}", e)))?
    }

    pub async fn execute_trash_cleanup_async(
        &self,
        req: CleanerExecuteRequest,
    ) -> NexusResult<CleanerExecuteResult> {
        let mgr = self.clone();
        tokio::task::spawn_blocking(move || mgr.execute_trash_cleanup(req))
            .await
            .map_err(|e| NexusError::Internal(format!("Cleaner execution worker panicked: {}", e)))?
    }

    pub fn run_scan_blocking(&self, req: CleanerScanRequest) -> NexusResult<CleanerScanReport> {
        let started = Instant::now();
        let scan_gen = self.scan_gen_counter.fetch_add(1, AtomicOrdering::SeqCst) + 1;
        self.cancel_flag.store(false, AtomicOrdering::SeqCst);

        if let Ok(mut p) = self.progress.lock() {
            *p = CleanerScanProgress {
                scan_generation: scan_gen,
                scanning: true,
                phase: "discovering_roots".into(),
                ..Default::default()
            };
        }

        let (trash_available, trash_backend_label, trash_dir_opt) =
            resolve_platform_trash_info(&self.nexus_data_dir);

        // Recover staging leftovers from cancelled/crashed recycle batches (>24h old)
        // so they stop resurfacing in every scan; recent containers are in-flight and stay.
        let _stale_purged = purge_stale_recycle_batches(
            &std::env::temp_dir().join("NEXUS_Recycle_Batches"),
            std::time::Duration::from_secs(24 * 3600),
        );

        let open_paths = snapshot_open_process_files();

        let mut roots_to_walk: Vec<(PathBuf, RootContext)> = Vec::new();
        let mut seen_canon_roots: HashSet<PathBuf> = HashSet::new();

        for raw in &req.custom_roots {
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                continue;
            }
            let pb = PathBuf::from(trimmed);
            if !pb.exists() {
                continue;
            }
            if let Ok(meta) = fs::symlink_metadata(&pb) {
                if is_symlink_or_reparse(&meta) {
                    continue;
                }
            }
            let canon = strip_win_verbatim_prefix(&pb.canonicalize().unwrap_or(pb));
            if is_internal_trash_or_staging_dir(&canon) {
                continue;
            }
            if is_critical_os_root(&canon) {
                if let Ok(mut p) = self.progress.lock() {
                    if p.scan_generation == scan_gen {
                        p.scanning = false;
                        p.phase = "idle".into();
                    }
                }
                return Err(NexusError::Validation(format!(
                    "Protected system directory `{}` cannot be scanned as a cleanup target. Choose a user folder, Downloads, or cache directory.",
                    canon.display()
                )));
            }
            if seen_canon_roots.insert(canon.clone()) {
                let ctx = infer_root_context(&canon, &self.nexus_data_dir);
                roots_to_walk.push((canon, ctx));
            }
        }

        if roots_to_walk.is_empty() {
            for (cand, ctx) in discover_default_safe_roots(&self.nexus_data_dir, &req) {
                if !cand.exists() {
                    continue;
                }
                if let Ok(meta) = fs::symlink_metadata(&cand) {
                    if is_symlink_or_reparse(&meta) {
                        continue;
                    }
                }
                let canon = strip_win_verbatim_prefix(&cand.canonicalize().unwrap_or(cand));
                if !is_critical_os_root(&canon) && seen_canon_roots.insert(canon.clone()) {
                    roots_to_walk.push((canon, ctx));
                }
            }
        }

        let trash_canon = trash_dir_opt
            .as_ref()
            .map(|p| strip_win_verbatim_prefix(&p.canonicalize().unwrap_or_else(|_| p.clone())));

        let min_large_bytes = req
            .min_large_file_mb
            .map(|m| m.saturating_mul(1024 * 1024))
            .unwrap_or(MIN_LARGE_DOWNLOAD_BYTES);

        let mut files_discovered = 0usize;
        let mut files_scanned = 0usize;
        let mut files_skipped = 0usize;
        let mut files_inaccessible = 0usize;
        let mut files_hashed = 0usize;
        let mut dirs_scanned = 0usize;
        let mut symlinks_skipped = 0usize;
        let mut protected_honored = 0usize;
        let mut hardlinks_deduplicated = 0usize;
        let mut total_logical_walked = 0u64;
        let mut total_alloc_walked = 0u64;
        let mut truncated_at_cap = false;

        let mut seen_hardlinks_global: HashSet<(u64, u64)> = HashSet::new();
        let mut candidates: Vec<CleanerCandidateItem> = Vec::new();
        let mut top_files_heap: BinaryHeap<SizedFileHeapEntry> =
            BinaryHeap::with_capacity(MAX_LARGEST_FILES + 2);
        let mut folder_rollups: HashMap<PathBuf, (u64, usize, bool)> = HashMap::new();
        let mut type_buckets: BTreeMap<String, (usize, u64, u64)> = BTreeMap::new();
        let mut size_buckets: HashMap<u64, Vec<(PathBuf, u64)>> = HashMap::new();

        let update_live_progress = |phase: &str,
                                    curr_path: &Path,
                                    f_disc: usize,
                                    f_scan: usize,
                                    f_skip: usize,
                                    f_inacc: usize,
                                    f_hash: usize,
                                    dup_cnt: usize,
                                    d_scan: usize,
                                    sym_skip: usize,
                                    prot_skip: usize,
                                    bytes: u64| {
            if let Ok(mut p) = self.progress.lock() {
                if p.scan_generation == scan_gen {
                    p.phase = phase.to_string();
                    p.files_discovered = f_disc;
                    p.files_scanned = f_scan;
                    p.files_skipped = f_skip;
                    p.files_inaccessible = f_inacc;
                    p.files_hashed = f_hash;
                    p.duplicates_identified = dup_cnt;
                    p.dirs_scanned = d_scan;
                    p.symlinks_skipped = sym_skip;
                    p.protected_skipped = prot_skip;
                    p.bytes_walked = bytes;
                    p.current_path = abbreviate_path_middle(&curr_path.to_string_lossy(), 76);
                    p.elapsed_ms = started.elapsed().as_millis() as u64;
                }
            }
        };

        'root_loop: for (root_path, root_ctx) in &roots_to_walk {
            let mut stack: Vec<(PathBuf, usize)> = vec![(root_path.clone(), 0)];

            while let Some((curr_dir, depth)) = stack.pop() {
                if self.cancel_flag.load(AtomicOrdering::Relaxed)
                    || self.scan_gen_counter.load(AtomicOrdering::Relaxed) != scan_gen
                {
                    break 'root_loop;
                }
                if files_scanned + dirs_scanned >= MAX_WALK_ENTRIES {
                    truncated_at_cap = true;
                    break 'root_loop;
                }

                if let Some(ref tc) = trash_canon {
                    if curr_dir.starts_with(tc) {
                        continue;
                    }
                }

                if depth > 0 {
                    if let Some(red_dir_item) =
                        classify_protected_directory(&curr_dir, &self.nexus_data_dir)
                    {
                        protected_honored += 1;
                        if candidates.len() < MAX_CANDIDATE_ITEMS {
                            candidates.push(red_dir_item);
                        }
                        continue;
                    }
                }

                dirs_scanned += 1;
                if (dirs_scanned & 15) == 1 {
                    update_live_progress(
                        "scanning_filesystem",
                        &curr_dir,
                        files_discovered,
                        files_scanned,
                        files_skipped,
                        files_inaccessible,
                        files_hashed,
                        0,
                        dirs_scanned,
                        symlinks_skipped,
                        protected_honored,
                        total_logical_walked,
                    );
                }

                let read_dir = match fs::read_dir(&curr_dir) {
                    Ok(rd) => rd,
                    Err(_) => {
                        files_inaccessible += 1;
                        continue;
                    }
                };

                for entry_res in read_dir {
                    if self.cancel_flag.load(AtomicOrdering::Relaxed)
                        || self.scan_gen_counter.load(AtomicOrdering::Relaxed) != scan_gen
                    {
                        break 'root_loop;
                    }
                    let entry = match entry_res {
                        Ok(e) => e,
                        Err(_) => {
                            files_inaccessible += 1;
                            continue;
                        }
                    };
                    files_discovered += 1;
                    let path = entry.path();
                    if let Some(ref tc) = trash_canon {
                        if path.starts_with(tc) {
                            files_skipped += 1;
                            continue;
                        }
                    }

                    // Always inspect via non-following `symlink_metadata` (`lstat` / `GetFileAttributesExW`)
                    let lmeta = match fs::symlink_metadata(&path) {
                        Ok(m) => m,
                        Err(_) => {
                            files_inaccessible += 1;
                            continue;
                        }
                    };

                    if is_symlink_or_reparse(&lmeta) {
                        symlinks_skipped += 1;
                        protected_honored += 1;
                        if candidates.len() < MAX_CANDIDATE_ITEMS {
                            candidates.push(build_symlink_red_item(&path, &lmeta));
                        }
                        continue;
                    }

                    if lmeta.is_dir() {
                        if is_internal_trash_or_staging_dir(&path) {
                            files_skipped += 1;
                            continue;
                        }
                        if depth < 18 {
                            stack.push((path, depth + 1));
                        } else {
                            files_skipped += 1;
                        }
                        continue;
                    }

                    if !lmeta.is_file() {
                        files_skipped += 1;
                        continue;
                    }

                    files_scanned += 1;
                    if (files_scanned & 127) == 0 {
                        update_live_progress(
                            "scanning_filesystem",
                            &path,
                            files_discovered,
                            files_scanned,
                            files_skipped,
                            files_inaccessible,
                            files_hashed,
                            0,
                            dirs_scanned,
                            symlinks_skipped,
                            protected_honored,
                            total_logical_walked,
                        );
                    }

                    let logical_bytes = lmeta.len();
                    let alloc_bytes = physical_allocated_bytes(&path, &lmeta);
                    let skip_win_hardlink_probe = cfg!(target_os = "windows")
                        && logical_bytes < 32 * 1024
                        && matches!(
                            *root_ctx,
                            RootContext::VerifiedSystemTemp | RootContext::VerifiedBrowserOrPkgCache
                        );
                    let hl_id = if skip_win_hardlink_probe {
                        None
                    } else {
                        hardlink_identity(&path, &lmeta)
                    };
                    let is_first_hardlink = hl_id
                        .map(|id| seen_hardlinks_global.insert(id))
                        .unwrap_or(true);
                    if !is_first_hardlink {
                        hardlinks_deduplicated += 1;
                    }

                    if is_first_hardlink {
                        total_logical_walked = total_logical_walked.saturating_add(logical_bytes);
                        total_alloc_walked = total_alloc_walked.saturating_add(alloc_bytes);

                        if let Some(rollup_dir) = top_rollup_folder(root_path, &path) {
                            let hidden = is_hidden_path_or_meta(&rollup_dir, None);
                            let ent = folder_rollups
                                .entry(rollup_dir)
                                .or_insert((0u64, 0usize, hidden));
                            ent.0 = ent.0.saturating_add(logical_bytes);
                            ent.1 += 1;
                        }
                        if let Some(hidden_anc) = nearest_hidden_dir(root_path, &path) {
                            let ent = folder_rollups
                                .entry(hidden_anc)
                                .or_insert((0u64, 0usize, true));
                            ent.0 = ent.0.saturating_add(logical_bytes);
                            ent.1 += 1;
                        }

                        let tgroup = classify_file_type_group(&path);
                        let tb = type_buckets.entry(tgroup).or_insert((0, 0, 0));
                        tb.0 += 1;
                        tb.1 = tb.1.saturating_add(logical_bytes);
                        tb.2 = tb.2.saturating_add(alloc_bytes);
                    }

                    let mtime_ms = metadata_modified_ms(&lmeta);
                    let mtime_iso = unix_ms_to_iso(mtime_ms);

                    // Fast rule classification FIRST; only probe OS open-file handle on matched candidates!
                    let mut classified_opt = evaluate_file_candidate(
                        &path,
                        &lmeta,
                        logical_bytes,
                        alloc_bytes,
                        mtime_ms,
                        &mtime_iso,
                        false,
                        *root_ctx,
                        &self.nexus_data_dir,
                        trash_available,
                        min_large_bytes,
                        hl_id,
                    );

                    if let Some(ref cand_pre) = classified_opt {
                        if cand_pre.risk_tier != "RED"
                            && is_file_open_or_locked(&path, &open_paths)
                        {
                            classified_opt = evaluate_file_candidate(
                                &path,
                                &lmeta,
                                logical_bytes,
                                alloc_bytes,
                                mtime_ms,
                                &mtime_iso,
                                true,
                                *root_ctx,
                                &self.nexus_data_dir,
                                trash_available,
                                min_large_bytes,
                                hl_id,
                            );
                        }
                    }

                    let item_risk = classified_opt
                        .as_ref()
                        .map(|c| c.risk_tier.clone())
                        .unwrap_or_else(|| "NONE".into());
                    let item_in_use = classified_opt.as_ref().map(|c| c.in_use).unwrap_or(false);

                    if is_first_hardlink && logical_bytes >= 64 * 1024 {
                        let ext = path
                            .extension()
                            .and_then(|s| s.to_str())
                            .unwrap_or("")
                            .to_ascii_lowercase();
                        let lf = StorageLargeFileEntry {
                            name: file_name_str(&path),
                            path: path.to_string_lossy().to_string(),
                            extension: ext,
                            type_group: classify_file_type_group(&path),
                            logical_bytes,
                            allocated_bytes: alloc_bytes,
                            modified_iso: mtime_iso.clone(),
                            risk_tier: if item_risk == "NONE" {
                                "YELLOW".into()
                            } else {
                                item_risk.clone()
                            },
                        };
                        if top_files_heap.len() < MAX_LARGEST_FILES {
                            top_files_heap.push(SizedFileHeapEntry {
                                bytes: logical_bytes,
                                entry: lf,
                            });
                        } else if let Some(smallest) = top_files_heap.peek() {
                            if logical_bytes > smallest.bytes {
                                top_files_heap.pop();
                                top_files_heap.push(SizedFileHeapEntry {
                                    bytes: logical_bytes,
                                    entry: lf,
                                });
                            }
                        }
                    }

                    if req.include_duplicates
                        && is_first_hardlink
                        && !item_in_use
                        && item_risk != "RED"
                        && logical_bytes >= MIN_DUPLICATE_BYTES
                        && size_buckets.len() < 35_000
                    {
                        size_buckets
                            .entry(logical_bytes)
                            .or_default()
                            .push((path.clone(), mtime_ms));
                    }

                    if let Some(cand) = classified_opt {
                        if cand.risk_tier == "RED" {
                            protected_honored += 1;
                        }
                        if candidates.len() < MAX_CANDIDATE_ITEMS {
                            candidates.push(cand);
                        } else {
                            truncated_at_cap = true;
                        }
                    }
                }
            }
        }

        // Phase 2: Byte-verified SHA-256 Duplicate X-Ray (size -> 16 KiB head+tail pre-hash -> streaming 64 KiB SHA-256)
        let mut duplicate_groups: Vec<DuplicateFileGroup> = Vec::new();
        let mut duplicate_reclaimable_bytes = 0u64;
        let existing_candidate_paths: HashSet<String> =
            candidates.iter().map(|c| c.path.clone()).collect();

        if req.include_duplicates
            && !self.cancel_flag.load(AtomicOrdering::Relaxed)
            && self.scan_gen_counter.load(AtomicOrdering::Relaxed) == scan_gen
        {
            update_live_progress(
                "verifying_duplicates_sha256",
                Path::new("Grouping equal-size files for SHA-256 verification"),
                files_discovered,
                files_scanned,
                files_skipped,
                files_inaccessible,
                files_hashed,
                0,
                dirs_scanned,
                symlinks_skipped,
                protected_honored,
                total_logical_walked,
            );

            let mut same_size_sets: Vec<(u64, Vec<(PathBuf, u64)>)> = size_buckets
                .into_iter()
                .filter(|(_, list)| list.len() >= 2)
                .collect();
            same_size_sets.sort_by(|a, b| {
                (b.0.saturating_mul(b.1.len() as u64)).cmp(&(a.0.saturating_mul(a.1.len() as u64)))
            });

            for (sz, paths) in same_size_sets.into_iter().take(500) {
                if self.cancel_flag.load(AtomicOrdering::Relaxed)
                    || duplicate_groups.len() >= MAX_DUPLICATE_GROUPS
                {
                    break;
                }
                // r34: bounded parallel edge-hashing, order-preserving — the
                // grouping below behaves exactly like the sequential version.
                let cancel = &self.cancel_flag;
                let hashed: Vec<Option<([u8; 32], PathBuf, u64)>> = parallel_map_bounded(
                    paths,
                    cancel,
                    dup_hash_workers(),
                    |item| hash_file_edges(&item.0, sz).ok().map(|qh| (qh, item.0.clone(), item.1)),
                );
                let mut quick_map: HashMap<[u8; 32], Vec<(PathBuf, u64)>> = HashMap::new();
                for r in hashed.into_iter().flatten() {
                    quick_map.entry(r.0).or_default().push((r.1, r.2));
                }
                for (_, qlist) in quick_map.into_iter().filter(|(_, v)| v.len() >= 2) {
                    if self.cancel_flag.load(AtomicOrdering::Relaxed) {
                        break;
                    }
                    // r34: bounded parallel full SHA-256, order-preserving.
                    // Progress is updated once per group with REAL counters
                    // (same totals as the sequential loop, coarser cadence).
                    let cancel = &self.cancel_flag;
                    let rep_path = qlist
                        .first()
                        .map(|(p, _)| p.clone())
                        .unwrap_or_default();
                    let hashed: Vec<Option<(String, PathBuf, u64)>> = parallel_map_bounded(
                        qlist,
                        cancel,
                        dup_hash_workers(),
                        |item| {
                            hash_file_full_sha256(&item.0, cancel)
                                .ok()
                                .map(|fh| (fh, item.0.clone(), item.1))
                        },
                    );
                    files_hashed += hashed.iter().filter(|r| r.is_some()).count();
                    update_live_progress(
                        "verifying_duplicates_sha256",
                        &rep_path,
                        files_discovered,
                        files_scanned,
                        files_skipped,
                        files_inaccessible,
                        files_hashed,
                        duplicate_groups.len(),
                        dirs_scanned,
                        symlinks_skipped,
                        protected_honored,
                        total_logical_walked,
                    );
                    let mut full_map: HashMap<String, Vec<(PathBuf, u64)>> = HashMap::new();
                    for r in hashed.into_iter().flatten() {
                        full_map.entry(r.0).or_default().push((r.1, r.2));
                    }
                    for (sha_hex, mut flist) in full_map.into_iter().filter(|(_, v)| v.len() >= 2)
                    {
                        if duplicate_groups.len() >= MAX_DUPLICATE_GROUPS {
                            break;
                        }
                        flist.sort_by(|a, b| {
                            a.1.cmp(&b.1)
                                .then_with(|| a.0.as_os_str().len().cmp(&b.0.as_os_str().len()))
                        });
                        let group_id = format!("dup_{}", &sha_hex[..12]);
                        let redundant = sz.saturating_mul((flist.len() - 1) as u64);
                        duplicate_reclaimable_bytes =
                            duplicate_reclaimable_bytes.saturating_add(redundant);

                        let mut members = Vec::with_capacity(flist.len());
                        for (idx, (dp, mt)) in flist.into_iter().enumerate() {
                            let is_primary = idx == 0;
                            let path_str = dp.to_string_lossy().to_string();
                            let iso = unix_ms_to_iso(mt);
                            let name = file_name_str(&dp);
                            members.push(DuplicateFileMember {
                                path: path_str.clone(),
                                name: name.clone(),
                                modified_unix_ms: mt,
                                modified_iso: iso.clone(),
                                keep_primary: is_primary,
                            });

                            if !is_primary
                                && !existing_candidate_paths.contains(&path_str)
                                && candidates.len() < MAX_CANDIDATE_ITEMS + 2_000
                            {
                                let alloc = fs::symlink_metadata(&dp)
                                    .map(|m| physical_allocated_bytes(&dp, &m))
                                    .unwrap_or_else(|_| ((sz + 4095) / 4096) * 4096);
                                let locked = is_file_open_or_locked(&dp, &open_paths);
                                let selectable = trash_available && !locked;
                                candidates.push(CleanerCandidateItem {
                                    id: Uuid::new_v4().to_string(),
                                    name,
                                    path: path_str,
                                    parent_dir: dp
                                        .parent()
                                        .map(|p| p.to_string_lossy().to_string())
                                        .unwrap_or_default(),
                                    is_dir: false,
                                    is_symlink: false,
                                    is_hidden: is_hidden_path_or_meta(&dp, None),
                                    in_use: locked,
                                    logical_bytes: sz,
                                    allocated_bytes: alloc,
                                    modified_unix_ms: mt,
                                    modified_iso: iso,
                                    risk_tier: if locked { "RED".into() } else { "YELLOW".into() },
                                    category: "duplicates".into(),
                                    subcategory: "Independent Duplicate Copy (SHA-256 Verified)".into(),
                                    rule_id: "YELLOW_SHA256_DUPLICATE_COPY".into(),
                                    recoverable_via_trash: selectable,
                                    eligible_for_selection: selectable,
                                    default_selected: false,
                                    duplicate_group_id: Some(group_id.clone()),
                                    hardlink_key: None,
                                    item_state: "AwaitingReview".into(),
                                    last_error: None,
                                    explanation: CleanerItemExplanation {
                                        what_it_is: format!(
                                            "Independently stored duplicate file verified by full SHA-256 (`{}`…; not a hard link).",
                                            &sha_hex[..12]
                                        ),
                                        why_flagged:
                                            "Matches an older primary file byte-for-byte via full cryptographic SHA-256 after hard-link exclusion."
                                                .into(),
                                        created_by: "Repeated download, copy, or export".into(),
                                        recreation_behavior:
                                            "Will not recreate automatically; the oldest primary copy remains kept on disk."
                                                .into(),
                                        deletion_impact:
                                            "Moves only this independent duplicate copy to Recycle Bin / Trash while preserving the primary copy."
                                                .into(),
                                        risk_reason:
                                            "Classified YELLOW because separate project folders may intentionally keep independent copies."
                                                .into(),
                                        recommended_action:
                                            "Verify folder context before moving redundant copy to Recycle Bin / Trash.".into(),
                                    },
                                });
                            }
                        }

                        duplicate_groups.push(DuplicateFileGroup {
                            group_id,
                            sha256: sha_hex,
                            each_bytes: sz,
                            redundant_bytes: redundant,
                            count: members.len(),
                            files: members,
                        });
                    }
                }
            }
        }

        candidates.sort_by(|a, b| {
            risk_rank(&a.risk_tier)
                .cmp(&risk_rank(&b.risk_tier))
                .then_with(|| b.logical_bytes.cmp(&a.logical_bytes))
                .then_with(|| a.path.cmp(&b.path))
        });

        let (safe_green_bytes, review_yellow_bytes, protected_red_bytes, categories) =
            compute_deduplicated_tier_and_category_totals(&candidates);

        let mut largest_files: Vec<StorageLargeFileEntry> =
            top_files_heap.into_iter().map(|x| x.entry).collect();
        largest_files.sort_by(|a, b| b.logical_bytes.cmp(&a.logical_bytes));

        let denom = (total_logical_walked as f64).max(1.0);
        let mut all_folders: Vec<StorageFolderRollup> = folder_rollups
            .into_iter()
            .filter(|(_, (b, _, _))| *b > 0)
            .map(|(p, (bytes, cnt, hidden))| StorageFolderRollup {
                name: file_name_str(&p),
                path: p.to_string_lossy().to_string(),
                logical_bytes: bytes,
                file_count: cnt,
                is_hidden: hidden,
                share_pct: ((bytes as f64 / denom) * 10000.0).round() / 100.0,
            })
            .collect();
        all_folders.sort_by(|a, b| b.logical_bytes.cmp(&a.logical_bytes));

        let hidden_consumers: Vec<StorageFolderRollup> = all_folders
            .iter()
            .filter(|f| f.is_hidden)
            .take(MAX_HIDDEN_CONSUMERS)
            .cloned()
            .collect();
        let largest_folders: Vec<StorageFolderRollup> =
            all_folders.into_iter().take(MAX_LARGEST_FOLDERS).collect();

        let mut type_breakdown: Vec<StorageTypeBreakdown> = type_buckets
            .into_iter()
            .map(|(grp, (cnt, lb, ab))| StorageTypeBreakdown {
                group: grp,
                file_count: cnt,
                logical_bytes: lb,
                allocated_bytes: ab,
                share_pct: ((lb as f64 / denom) * 10000.0).round() / 100.0,
            })
            .collect();
        type_breakdown.sort_by(|a, b| b.logical_bytes.cmp(&a.logical_bytes));

        let drives = collect_drive_snapshots();
        let cancelled = self.cancel_flag.load(AtomicOrdering::SeqCst);
        let duration_ms = started.elapsed().as_millis() as u64;

        if let Ok(mut p) = self.progress.lock() {
            if p.scan_generation == scan_gen {
                p.scanning = false;
                p.phase = if cancelled { "cancelled" } else { "completed" }.into();
                p.files_discovered = files_discovered;
                p.files_scanned = files_scanned;
                p.files_skipped = files_skipped;
                p.files_inaccessible = files_inaccessible;
                p.files_hashed = files_hashed;
                p.duplicates_identified = duplicate_groups.len();
                p.dirs_scanned = dirs_scanned;
                p.symlinks_skipped = symlinks_skipped;
                p.protected_skipped = protected_honored;
                p.bytes_walked = total_logical_walked;
                p.current_path.clear();
                p.cancelled = cancelled;
                p.elapsed_ms = duration_ms;
            }
        }

        let report = CleanerScanReport {
            scan_id: Uuid::new_v4().to_string(),
            scan_generation: scan_gen,
            scanned_at: Utc::now().to_rfc3339(),
            duration_ms,
            cancelled,
            truncated_at_cap,
            scanned_roots: roots_to_walk
                .iter()
                .map(|(p, _)| p.to_string_lossy().to_string())
                .collect(),
            trash_available,
            trash_backend_label,
            files_scanned,
            files_skipped,
            files_inaccessible,
            files_hashed,
            dirs_scanned,
            symlinks_skipped,
            protected_boundaries_honored: protected_honored,
            hardlinks_deduplicated,
            total_logical_bytes_walked: total_logical_walked,
            total_allocated_bytes_walked: total_alloc_walked,
            safe_green_reclaimable_bytes: safe_green_bytes,
            review_yellow_bytes: review_yellow_bytes,
            protected_red_bytes: protected_red_bytes,
            categories,
            candidates,
            drives,
            largest_files,
            largest_folders,
            hidden_consumers,
            type_breakdown,
            duplicate_groups,
            duplicate_reclaimable_bytes,
        };

        // Only update `last_report` if a newer scan generation did not supersede this scan
        if self.scan_gen_counter.load(AtomicOrdering::SeqCst) == scan_gen {
            if let Ok(mut lr) = self.last_report.lock() {
                *lr = Some(report.clone());
            }
        }

        self.logger.info(
            "system_cleaner",
            &format!(
                "Completed Storage X-Ray & Cleaner scan (gen {}) in {}ms ({} files examined, {} GREEN B, {} YELLOW B)",
                scan_gen, duration_ms, files_scanned, safe_green_bytes, review_yellow_bytes
            ),
        );
        Ok(report)
    }

    pub fn calculate_selection(&self, selected_paths: &[String]) -> CleanerSelectionCalcResult {
        let cached = self.last_report.lock().ok().and_then(|g| g.clone());
        let by_path: HashMap<String, &CleanerCandidateItem> = cached
            .as_ref()
            .map(|r| r.candidates.iter().map(|c| (c.path.clone(), c)).collect())
            .unwrap_or_default();

        let (kept_paths, pruned) = prune_nested_descendant_paths(selected_paths);
        let mut seen_hl: HashSet<String> = HashSet::new();
        let mut logical_sum = 0u64;
        let mut alloc_sum = 0u64;
        let mut green_cnt = 0usize;
        let mut yellow_cnt = 0usize;
        let mut red_cnt = 0usize;
        let mut eff_cnt = 0usize;

        for p in &kept_paths {
            if let Some(item) = by_path.get(p) {
                if item.risk_tier == "RED" || !item.eligible_for_selection {
                    red_cnt += 1;
                    continue;
                }
                if let Some(ref hk) = item.hardlink_key {
                    if !seen_hl.insert(hk.clone()) {
                        continue;
                    }
                }
                eff_cnt += 1;
                if item.risk_tier == "GREEN" {
                    green_cnt += 1;
                } else {
                    yellow_cnt += 1;
                }
                logical_sum = logical_sum.saturating_add(item.logical_bytes);
                alloc_sum = alloc_sum.saturating_add(item.allocated_bytes);
            } else {
                let pb = PathBuf::from(p);
                if let Ok(m) = fs::symlink_metadata(&pb) {
                    if is_symlink_or_reparse(&m) {
                        red_cnt += 1;
                        continue;
                    }
                    eff_cnt += 1;
                    logical_sum = logical_sum.saturating_add(m.len());
                    alloc_sum = alloc_sum.saturating_add(physical_allocated_bytes(&pb, &m));
                }
            }
        }

        CleanerSelectionCalcResult {
            selected_count: selected_paths.len(),
            effective_deduplicated_count: eff_cnt,
            logical_reclaimable_bytes: logical_sum,
            allocated_reclaimable_bytes: alloc_sum,
            green_count: green_cnt,
            yellow_count: yellow_cnt,
            blocked_red_count: red_cnt,
            pruned_nested_paths: pruned,
        }
    }

    /// Executes user-confirmed Move-to-Recycle-Bin / Trash workflow:
    /// CONFIRM -> IDEMPOTENCY CHECK -> PRUNE NESTED -> REVALIDATE -> BATCHED MOVE TO TRASH -> VERIFY -> ATOMIC DB COMMIT -> RECONCILE UI/REPORT.
    /// NEVER performs permanent deletion under any circumstances.
    pub fn execute_trash_cleanup(
        &self,
        req: CleanerExecuteRequest,
    ) -> NexusResult<CleanerExecuteResult> {
        if !req.confirmed_by_user {
            return Err(NexusError::Validation(
                "Explicit user confirmation is required before moving any item to Recycle Bin / Trash.".into(),
            ));
        }
        if req.items.is_empty() {
            return Err(NexusError::Validation(
                "No cleanup items were selected.".into(),
            ));
        }

        let op_id = req
            .operation_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(String::from)
            .unwrap_or_else(|| Uuid::new_v4().to_string());

        // Idempotency guard: if this exact `operation_id` already committed, return its recorded summary cleanly!
        if let Some(existing) = self.lookup_existing_batch_by_operation_id(&op_id)? {
            return Ok(existing);
        }

        let (trash_ok, trash_label, trash_root_opt) =
            resolve_platform_trash_info(&self.nexus_data_dir);
        if !trash_ok {
            return Err(NexusError::Validation(
                "Recycle Bin / System Trash is unavailable on this volume. NEXUS refuses to fall back to permanent deletion.".into(),
            ));
        }

        let started_instant = Instant::now();
        let started_iso = Utc::now().to_rfc3339();
        let batch_id = Uuid::new_v4().to_string();

        let raw_paths: Vec<String> = req.items.iter().map(|i| i.path.clone()).collect();
        let (kept_vec, _) = prune_nested_descendant_paths(&raw_paths);
        let kept_set: HashSet<String> = kept_vec.into_iter().collect();

        let total_effective_items = req
            .items
            .iter()
            .filter(|i| kept_set.contains(&i.path))
            .count();
        let total_expected_bytes: u64 = req
            .items
            .iter()
            .filter(|i| kept_set.contains(&i.path))
            .map(|i| i.expected_size_bytes)
            .fold(0u64, u64::saturating_add);

        self.exec_cancel_flag.store(false, AtomicOrdering::SeqCst);
        if let Ok(mut ep) = self.exec_progress.lock() {
            *ep = CleanerExecuteProgress {
                running: true,
                cancelled: false,
                phase: "validating".into(),
                total_items: total_effective_items.max(1),
                processed_items: 0,
                moved_count: 0,
                skipped_count: 0,
                failed_count: 0,
                total_bytes: total_expected_bytes,
                reclaimed_bytes: 0,
                percent: 2.0,
                current_item: String::new(),
                elapsed_ms: 0,
            };
        }

        let open_paths = snapshot_open_process_files();
        let mut parent_cache: HashMap<PathBuf, Result<PathBuf, RevalidateOutcome>> =
            HashMap::with_capacity(256);
        let mut records_with_sidecar: Vec<(CleanerMovedRecord, Option<String>)> =
            Vec::with_capacity(total_effective_items);
        let mut validated_batch: Vec<ValidatedTrashCandidate> =
            Vec::with_capacity(total_effective_items);
        let mut seen_canon_targets: HashSet<PathBuf> =
            HashSet::with_capacity(total_effective_items);

        let mut moved_count = 0usize;
        let mut verified_count = 0usize;
        let mut failed_count = 0usize;
        let mut skipped_count = 0usize;
        let mut no_longer_present_count = 0usize;
        let mut reclaimed_bytes = 0u64;
        let mut validated_idx = 0usize;

        for item in &req.items {
            if !kept_set.contains(&item.path) {
                continue;
            }
            if self.exec_cancel_flag.load(AtomicOrdering::Relaxed) {
                break;
            }
            validated_idx += 1;
            let target_pb = PathBuf::from(&item.path);
            let item_name = file_name_str(&target_pb);
            let rec_id = Uuid::new_v4().to_string();

            if validated_idx & 63 == 0 || validated_idx == total_effective_items {
                if let Ok(mut ep) = self.exec_progress.lock() {
                    ep.phase = "validating".into();
                    ep.current_item = item_name.clone();
                    ep.skipped_count = skipped_count;
                    ep.elapsed_ms = started_instant.elapsed().as_millis() as u64;
                    let frac = validated_idx as f32 / (total_effective_items.max(1) as f32);
                    ep.percent = (2.0 + frac * 16.0).min(18.0);
                }
            }

            if item.risk_tier.eq_ignore_ascii_case("RED") {
                skipped_count += 1;
                records_with_sidecar.push((
                    CleanerMovedRecord {
                        id: rec_id,
                        batch_id: batch_id.clone(),
                        item_name,
                        original_path: item.path.clone(),
                        trash_path: String::new(),
                        is_dir: false,
                        size_bytes: item.expected_size_bytes,
                        risk_tier: "RED".into(),
                        category: item.category.clone(),
                        rule_id: item.rule_id.clone(),
                        status: "skipped".into(),
                        item_state: "Skipped".into(),
                        error_msg: Some(
                            "Protected item: critical system, repository, or credential files are never removed."
                                .into(),
                        ),
                        created_at: started_iso.clone(),
                        restored_at: None,
                    },
                    None,
                ));
                continue;
            }

            if item.risk_tier.eq_ignore_ascii_case("YELLOW") && !req.allow_yellow_items {
                skipped_count += 1;
                records_with_sidecar.push((
                    CleanerMovedRecord {
                        id: rec_id,
                        batch_id: batch_id.clone(),
                        item_name,
                        original_path: item.path.clone(),
                        trash_path: String::new(),
                        is_dir: false,
                        size_bytes: item.expected_size_bytes,
                        risk_tier: "YELLOW".into(),
                        category: item.category.clone(),
                        rule_id: item.rule_id.clone(),
                        status: "skipped".into(),
                        item_state: "Skipped".into(),
                        error_msg: Some(
                            "Review confirmation checkbox was not enabled for YELLOW review items."
                                .into(),
                        ),
                        created_at: started_iso.clone(),
                        restored_at: None,
                    },
                    None,
                ));
                continue;
            }

            match revalidate_target_fast(
                &target_pb,
                item.expected_size_bytes,
                item.expected_modified_unix_ms,
                &item.risk_tier,
                &self.nexus_data_dir,
                &open_paths,
                &mut parent_cache,
            ) {
                Err(RevalidateOutcome::NoLongerPresent(msg)) => {
                    no_longer_present_count += 1;
                    records_with_sidecar.push((
                        CleanerMovedRecord {
                            id: rec_id,
                            batch_id: batch_id.clone(),
                            item_name,
                            original_path: item.path.clone(),
                            trash_path: String::new(),
                            is_dir: false,
                            size_bytes: item.expected_size_bytes,
                            risk_tier: item.risk_tier.clone(),
                            category: item.category.clone(),
                            rule_id: item.rule_id.clone(),
                            status: "no_longer_present".into(),
                            item_state: "NoLongerPresent".into(),
                            error_msg: Some(msg),
                            created_at: started_iso.clone(),
                            restored_at: None,
                        },
                        None,
                    ));
                }
                Err(RevalidateOutcome::LockedInUse(reason)) => {
                    skipped_count += 1;
                    records_with_sidecar.push((
                        CleanerMovedRecord {
                            id: rec_id,
                            batch_id: batch_id.clone(),
                            item_name,
                            original_path: item.path.clone(),
                            trash_path: String::new(),
                            is_dir: false,
                            size_bytes: item.expected_size_bytes,
                            risk_tier: item.risk_tier.clone(),
                            category: item.category.clone(),
                            rule_id: item.rule_id.clone(),
                            status: "skipped".into(),
                            item_state: "InUseSkipped".into(),
                            error_msg: Some(reason),
                            created_at: started_iso.clone(),
                            restored_at: None,
                        },
                        None,
                    ));
                }
                Err(RevalidateOutcome::Blocked(reason)) => {
                    skipped_count += 1;
                    records_with_sidecar.push((
                        CleanerMovedRecord {
                            id: rec_id,
                            batch_id: batch_id.clone(),
                            item_name,
                            original_path: item.path.clone(),
                            trash_path: String::new(),
                            is_dir: false,
                            size_bytes: item.expected_size_bytes,
                            risk_tier: item.risk_tier.clone(),
                            category: item.category.clone(),
                            rule_id: item.rule_id.clone(),
                            status: "skipped".into(),
                            item_state: "Skipped".into(),
                            error_msg: Some(reason),
                            created_at: started_iso.clone(),
                            restored_at: None,
                        },
                        None,
                    ));
                }
                Ok((canon_path, live_meta)) => {
                    if !seen_canon_targets.insert(canon_path.clone()) {
                        continue;
                    }
                    let is_dir = live_meta.is_dir();
                    let actual_bytes = if is_dir {
                        item.expected_size_bytes
                    } else {
                        live_meta.len()
                    };
                    validated_batch.push(ValidatedTrashCandidate {
                        rec_id,
                        item_name,
                        canon_path,
                        is_dir,
                        actual_bytes,
                        risk_tier: item.risk_tier.clone(),
                        category: item.category.clone(),
                        rule_id: item.rule_id.clone(),
                    });
                }
            }
        }

        let validated_total = validated_batch.len().max(1);
        let pre_processed = skipped_count + no_longer_present_count;
        let batch_short_tag: String = batch_id.chars().take(8).collect();
        let deletion_date_iso = Local::now().format("%Y-%m-%dT%H:%M:%S").to_string();

        if let Ok(mut ep) = self.exec_progress.lock() {
            ep.phase = "moving_to_trash".into();
            ep.processed_items = pre_processed;
            ep.skipped_count = skipped_count;
            ep.percent = 18.0;
            ep.elapsed_ms = started_instant.elapsed().as_millis() as u64;
        }

        // Execute platform Trash move:
        // - Directory Trash (Linux XDG Trash, macOS ~/.Trash, or isolated test vault): pre-created dirs + O(1) collision naming
        // - Native Windows Recycle Bin: ultra-fast same-volume staging container (`fs::rename` + 1 `SHFileOperationW`) for bulk batches (> 24 items),
        //   or direct `SHFileOperationW` with binary-split isolation for small selections (<= 24 items)!
        if let Some(ref trash_root) = trash_root_opt {
            let files_dir = if trash_root.ends_with(".Trash") {
                trash_root.to_path_buf()
            } else {
                trash_root.join("files")
            };
            let info_dir_opt = if trash_root.ends_with(".Trash") {
                None
            } else {
                Some(trash_root.join("info"))
            };
            let _ = fs::create_dir_all(&files_dir);
            if let Some(ref idir) = info_dir_opt {
                let _ = fs::create_dir_all(idir);
            }

            let worker_count = if validated_total <= 16 {
                1usize
            } else {
                validated_total.min(8)
            };
            let next_idx = std::sync::atomic::AtomicUsize::new(0);
            let done_cnt = std::sync::atomic::AtomicUsize::new(0);
            let moved_cnt = std::sync::atomic::AtomicUsize::new(0);
            let skipped_cnt = std::sync::atomic::AtomicUsize::new(0);
            let failed_cnt = std::sync::atomic::AtomicUsize::new(0);
            let absent_cnt = std::sync::atomic::AtomicUsize::new(0);
            let bytes_acc = std::sync::atomic::AtomicU64::new(0);

            let batch_ref = &validated_batch;
            let files_dir_ref = &files_dir;
            let info_dir_ref = info_dir_opt.as_deref();
            let short_tag_ref = batch_short_tag.as_str();
            let del_date_ref = deletion_date_iso.as_str();
            let batch_id_ref = batch_id.as_str();
            let started_iso_ref = started_iso.as_str();
            let cancel_ref = &self.exec_cancel_flag;
            let prog_ref = &self.exec_progress;

            let worker_outputs: Vec<Vec<(usize, (CleanerMovedRecord, Option<String>))>> =
                std::thread::scope(|s| {
                    let mut handles = Vec::with_capacity(worker_count);
                    for _ in 0..worker_count {
                        handles.push(s.spawn(|| {
                            let mut local_out = Vec::new();
                            loop {
                                if cancel_ref.load(AtomicOrdering::Relaxed) {
                                    break;
                                }
                                let idx = next_idx.fetch_add(1, AtomicOrdering::Relaxed);
                                if idx >= batch_ref.len() {
                                    break;
                                }
                                let vc = &batch_ref[idx];
                                let entry = match move_item_to_directory_trash_fast(
                                    &vc.canon_path,
                                    files_dir_ref,
                                    info_dir_ref,
                                    short_tag_ref,
                                    idx,
                                    del_date_ref,
                                ) {
                                    Ok((trash_payload_path, trash_info_path, _used_fast_rename)) => {
                                        moved_cnt.fetch_add(1, AtomicOrdering::Relaxed);
                                        bytes_acc.fetch_add(vc.actual_bytes, AtomicOrdering::Relaxed);
                                        (
                                            CleanerMovedRecord {
                                                id: vc.rec_id.clone(),
                                                batch_id: batch_id_ref.to_string(),
                                                item_name: vc.item_name.clone(),
                                                original_path: vc
                                                    .canon_path
                                                    .to_string_lossy()
                                                    .to_string(),
                                                trash_path: trash_payload_path,
                                                is_dir: vc.is_dir,
                                                size_bytes: vc.actual_bytes,
                                                risk_tier: vc.risk_tier.clone(),
                                                category: vc.category.clone(),
                                                rule_id: vc.rule_id.clone(),
                                                status: "trashed".into(),
                                                item_state: "Verified".into(),
                                                error_msg: None,
                                                created_at: started_iso_ref.to_string(),
                                                restored_at: None,
                                            },
                                            trash_info_path,
                                        )
                                    }
                                    Err(MoveToDirOutcome::AlreadyAbsent) => {
                                        absent_cnt.fetch_add(1, AtomicOrdering::Relaxed);
                                        (
                                            CleanerMovedRecord {
                                                id: vc.rec_id.clone(),
                                                batch_id: batch_id_ref.to_string(),
                                                item_name: vc.item_name.clone(),
                                                original_path: vc
                                                    .canon_path
                                                    .to_string_lossy()
                                                    .to_string(),
                                                trash_path: String::new(),
                                                is_dir: vc.is_dir,
                                                size_bytes: vc.actual_bytes,
                                                risk_tier: vc.risk_tier.clone(),
                                                category: vc.category.clone(),
                                                rule_id: vc.rule_id.clone(),
                                                status: "no_longer_present".into(),
                                                item_state: "NoLongerPresent".into(),
                                                error_msg: Some(
                                                    "File was already removed before Trash move completed."
                                                        .into(),
                                                ),
                                                created_at: started_iso_ref.to_string(),
                                                restored_at: None,
                                            },
                                            None,
                                        )
                                    }
                                    Err(MoveToDirOutcome::LockedOrDenied(msg)) => {
                                        skipped_cnt.fetch_add(1, AtomicOrdering::Relaxed);
                                        (
                                            CleanerMovedRecord {
                                                id: vc.rec_id.clone(),
                                                batch_id: batch_id_ref.to_string(),
                                                item_name: vc.item_name.clone(),
                                                original_path: vc
                                                    .canon_path
                                                    .to_string_lossy()
                                                    .to_string(),
                                                trash_path: String::new(),
                                                is_dir: vc.is_dir,
                                                size_bytes: vc.actual_bytes,
                                                risk_tier: vc.risk_tier.clone(),
                                                category: vc.category.clone(),
                                                rule_id: vc.rule_id.clone(),
                                                status: "skipped".into(),
                                                item_state: "InUseSkipped".into(),
                                                error_msg: Some(msg),
                                                created_at: started_iso_ref.to_string(),
                                                restored_at: None,
                                            },
                                            None,
                                        )
                                    }
                                    Err(MoveToDirOutcome::Error(err_msg)) => {
                                        failed_cnt.fetch_add(1, AtomicOrdering::Relaxed);
                                        (
                                            CleanerMovedRecord {
                                                id: vc.rec_id.clone(),
                                                batch_id: batch_id_ref.to_string(),
                                                item_name: vc.item_name.clone(),
                                                original_path: vc
                                                    .canon_path
                                                    .to_string_lossy()
                                                    .to_string(),
                                                trash_path: String::new(),
                                                is_dir: vc.is_dir,
                                                size_bytes: vc.actual_bytes,
                                                risk_tier: vc.risk_tier.clone(),
                                                category: vc.category.clone(),
                                                rule_id: vc.rule_id.clone(),
                                                status: "failed".into(),
                                                item_state: "Failed".into(),
                                                error_msg: Some(err_msg),
                                                created_at: started_iso_ref.to_string(),
                                                restored_at: None,
                                            },
                                            None,
                                        )
                                    }
                                };

                                local_out.push((idx, entry));
                                let done_now = done_cnt.fetch_add(1, AtomicOrdering::Relaxed) + 1;
                                if (done_now & 15) == 0 || done_now == validated_total {
                                    if let Ok(mut ep) = prog_ref.try_lock() {
                                        ep.processed_items = pre_processed + done_now;
                                        ep.moved_count = moved_cnt.load(AtomicOrdering::Relaxed);
                                        ep.skipped_count =
                                            skipped_cnt.load(AtomicOrdering::Relaxed)
                                                + skipped_count;
                                        ep.failed_count =
                                            failed_cnt.load(AtomicOrdering::Relaxed) + failed_count;
                                        ep.reclaimed_bytes =
                                            bytes_acc.load(AtomicOrdering::Relaxed);
                                        ep.current_item = vc.item_name.clone();
                                        ep.elapsed_ms = started_instant.elapsed().as_millis() as u64;
                                        let frac = (done_now as f32) / (validated_total.max(1) as f32);
                                        ep.percent = (18.0 + frac * 72.0).min(90.0);
                                    }
                                }
                            }
                            local_out
                        }));
                    }
                    handles
                        .into_iter()
                        .filter_map(|h| h.join().ok())
                        .collect()
                });

            let m_add = moved_cnt.load(AtomicOrdering::Relaxed);
            moved_count += m_add;
            verified_count += m_add;
            skipped_count += skipped_cnt.load(AtomicOrdering::Relaxed);
            failed_count += failed_cnt.load(AtomicOrdering::Relaxed);
            no_longer_present_count += absent_cnt.load(AtomicOrdering::Relaxed);
            reclaimed_bytes =
                reclaimed_bytes.saturating_add(bytes_acc.load(AtomicOrdering::Relaxed));

            let mut indexed_records: Vec<(usize, (CleanerMovedRecord, Option<String>))> =
                worker_outputs.into_iter().flatten().collect();
            indexed_records.sort_unstable_by_key(|(i, _)| *i);
            for (_, rec_pair) in indexed_records {
                records_with_sidecar.push(rec_pair);
            }
        } else {
            let _ = (&batch_short_tag, &deletion_date_iso, validated_total, pre_processed);
            #[cfg(target_os = "windows")]
            {
                let _com_guard = WindowsComStaGuard::init();
                windows_execute_recycle_bin_fast(
                    validated_batch,
                    &batch_id,
                    &started_iso,
                    &started_instant,
                    pre_processed,
                    validated_total,
                    &self.exec_cancel_flag,
                    &self.exec_progress,
                    &self.logger,
                    &mut moved_count,
                    &mut verified_count,
                    &mut failed_count,
                    &mut skipped_count,
                    &mut no_longer_present_count,
                    &mut reclaimed_bytes,
                    &mut records_with_sidecar,
                );
            }

            #[cfg(not(target_os = "windows"))]
            {
                for vc in validated_batch {
                    failed_count += 1;
                    records_with_sidecar.push((
                        CleanerMovedRecord {
                            id: vc.rec_id,
                            batch_id: batch_id.clone(),
                            item_name: vc.item_name,
                            original_path: vc.canon_path.to_string_lossy().to_string(),
                            trash_path: String::new(),
                            is_dir: vc.is_dir,
                            size_bytes: vc.actual_bytes,
                            risk_tier: vc.risk_tier,
                            category: vc.category,
                            rule_id: vc.rule_id,
                            status: "failed".into(),
                            item_state: "Failed".into(),
                            error_msg: Some(
                                "System Trash directory unavailable — refusing permanent deletion."
                                    .into(),
                            ),
                            created_at: started_iso.clone(),
                            restored_at: None,
                        },
                        None,
                    ));
                }
            }
        }

        if let Ok(mut ep) = self.exec_progress.lock() {
            ep.phase = "committing_ledger".into();
            ep.moved_count = moved_count;
            ep.skipped_count = skipped_count;
            ep.failed_count = failed_count;
            ep.reclaimed_bytes = reclaimed_bytes;
            ep.percent = 94.0;
            ep.elapsed_ms = started_instant.elapsed().as_millis() as u64;
        }

        let finished_iso = Utc::now().to_rfc3339();
        let duration_ms = started_instant.elapsed().as_millis() as u64;
        let deduplicated_count = records_with_sidecar.len();
        let total_not_moved = skipped_count + failed_count + no_longer_present_count;
        let batch_status = if moved_count > 0 && failed_count == 0 {
            "completed"
        } else if moved_count > 0 {
            "partial_success"
        } else {
            "no_items_moved"
        };

        // Single atomic SQLite transaction (cap detailed per-item ledger rows at 2,500 on giant browser-cache sweeps so DB stays lean & < 10ms)
        const MAX_DB_HISTORY_ROWS_PER_BATCH: usize = 2_500;
        self.db.with_conn(|conn| {
            let tx = conn.unchecked_transaction()?;
            {
                let mut hist_stmt = tx.prepare(
                    "INSERT INTO cleaner_history (
                        id, batch_id, item_name, original_path, trash_path, trash_info_path,
                        is_dir, size_bytes, risk_tier, category, rule_id, sha256_prefix,
                        status, item_state, error_msg, created_at, restored_at
                    ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, NULL, ?12, ?13, ?14, ?15, NULL)",
                )?;
                let persist_all = records_with_sidecar.len() <= MAX_DB_HISTORY_ROWS_PER_BATCH;
                let mut written = 0usize;
                for (rec, info_opt) in &records_with_sidecar {
                    // Always persist any item with a restorable local trash_info sidecar or non-trashed diagnostic,
                    // plus up to MAX_DB_HISTORY_ROWS_PER_BATCH total rows per batch.
                    let must_persist = persist_all || info_opt.is_some() || rec.status != "trashed";
                    if !must_persist && written >= MAX_DB_HISTORY_ROWS_PER_BATCH {
                        continue;
                    }
                    hist_stmt.execute(params![
                        rec.id,
                        rec.batch_id,
                        rec.item_name,
                        rec.original_path,
                        rec.trash_path,
                        info_opt.as_deref(),
                        if rec.is_dir { 1 } else { 0 },
                        rec.size_bytes as i64,
                        rec.risk_tier,
                        rec.category,
                        rec.rule_id,
                        rec.status,
                        rec.item_state,
                        rec.error_msg.as_deref(),
                        rec.created_at,
                    ])?;
                    written += 1;
                }
            }
            tx.execute(
                "INSERT INTO cleaner_batches (
                    id, operation_id, item_count, moved_count, skipped_count, failed_count,
                    verified_count, reclaimed_bytes, trash_backend, status, created_at, finished_at, duration_ms
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
                params![
                    batch_id,
                    op_id,
                    deduplicated_count as i64,
                    moved_count as i64,
                    total_not_moved as i64,
                    failed_count as i64,
                    verified_count as i64,
                    reclaimed_bytes as i64,
                    trash_label,
                    batch_status,
                    started_iso,
                    finished_iso,
                    duration_ms as i64,
                ],
            )?;
            tx.commit()?;
            Ok(())
        })?;

        let all_records: Vec<CleanerMovedRecord> = records_with_sidecar
            .into_iter()
            .map(|(r, _)| r)
            .collect();

        // O(N) zero-syscall in-memory report reconciliation (< 1ms for 15,000+ items!)
        let updated_report = {
            let mut guard = self.last_report.lock().ok();
            if let Some(Some(ref mut rep)) = guard.as_deref_mut() {
                reconcile_report_with_batch_records(rep, &all_records);
                Some(rep.clone())
            } else {
                None
            }
        };

        // Keep JSON response lean on massive 10,000+ cache cleanups while preserving full records up to 2,000 items
        const MAX_INLINE_RESULT_RECORDS: usize = 2_000;
        let records = if all_records.len() <= MAX_INLINE_RESULT_RECORDS {
            all_records
        } else {
            let mut compact: Vec<CleanerMovedRecord> =
                Vec::with_capacity(MAX_INLINE_RESULT_RECORDS);
            for r in &all_records {
                if r.status != "trashed" && compact.len() < MAX_INLINE_RESULT_RECORDS {
                    compact.push(r.clone());
                }
            }
            for r in all_records {
                if compact.len() >= MAX_INLINE_RESULT_RECORDS {
                    break;
                }
                if r.status == "trashed" {
                    compact.push(r);
                }
            }
            compact
        };

        if moved_count > 0 {
            let _ = self.db.push_notification(
                "success",
                "cleaner",
                "System Cleaner — Moved to Recycle Bin / Trash",
                &format!(
                    "Moved {} verified item(s) ({}) out of original folders into {}. Disk space is freed permanently when you empty Recycle Bin / Trash.",
                    moved_count,
                    format_bytes_decimal(reclaimed_bytes),
                    trash_label
                ),
            );
        }

        if let Ok(mut ep) = self.exec_progress.lock() {
            ep.running = false;
            ep.phase = "completed".into();
            ep.processed_items = deduplicated_count;
            ep.moved_count = moved_count;
            ep.skipped_count = skipped_count;
            ep.failed_count = failed_count;
            ep.reclaimed_bytes = reclaimed_bytes;
            ep.percent = 100.0;
            ep.elapsed_ms = duration_ms;
        }

        Ok(CleanerExecuteResult {
            batch_id,
            operation_id: op_id,
            trash_backend: trash_label.clone(),
            space_disposition: "moved_to_recycle_bin_recoverable".into(),
            space_note: format!(
                "Removed from original locations and stored reversibly in {}. Items continue occupying disk space inside {} until you empty it.",
                trash_label, trash_label
            ),
            started_at: started_iso,
            finished_at: finished_iso,
            duration_ms,
            requested_count: req.items.len(),
            deduplicated_count,
            moved_count,
            verified_count,
            failed_count,
            skipped_count,
            no_longer_present_count,
            reclaimed_bytes,
            records,
            updated_report,
        })
    }

    fn lookup_existing_batch_by_operation_id(
        &self,
        operation_id: &str,
    ) -> NexusResult<Option<CleanerExecuteResult>> {
        let batch_opt = self.db.with_conn(|conn| {
            let mut stmt = conn.prepare(
                "SELECT id, item_count, moved_count, skipped_count, COALESCE(failed_count, 0),
                        COALESCE(verified_count, moved_count), reclaimed_bytes, trash_backend,
                        created_at, COALESCE(finished_at, created_at), COALESCE(duration_ms, 0)
                 FROM cleaner_batches
                 WHERE operation_id = ?1
                 LIMIT 1",
            )?;
            let mut rows = stmt.query(params![operation_id])?;
            if let Some(r) = rows.next()? {
                Ok(Some((
                    r.get::<_, String>(0)?,
                    r.get::<_, i64>(1)?.max(0) as usize,
                    r.get::<_, i64>(2)?.max(0) as usize,
                    r.get::<_, i64>(3)?.max(0) as usize,
                    r.get::<_, i64>(4)?.max(0) as usize,
                    r.get::<_, i64>(5)?.max(0) as usize,
                    r.get::<_, i64>(6)?.max(0) as u64,
                    r.get::<_, String>(7)?,
                    r.get::<_, String>(8)?,
                    r.get::<_, String>(9)?,
                    r.get::<_, i64>(10)?.max(0) as u64,
                )))
            } else {
                Ok(None)
            }
        })?;

        let Some((
            b_id,
            dedup_cnt,
            moved_cnt,
            not_moved_cnt,
            failed_cnt,
            ver_cnt,
            rec_bytes,
            t_label,
            s_at,
            f_at,
            dur_ms,
        )) = batch_opt
        else {
            return Ok(None);
        };

        let records = self.db.with_conn(|conn| {
            let mut stmt = conn.prepare(
                "SELECT id, batch_id, item_name, original_path, trash_path, is_dir, size_bytes,
                        risk_tier, category, rule_id, status, COALESCE(item_state, 'Verified'),
                        error_msg, created_at, restored_at
                 FROM cleaner_history
                 WHERE batch_id = ?1
                 ORDER BY rowid ASC",
            )?;
            let mapped = stmt.query_map(params![&b_id], |r| {
                Ok(CleanerMovedRecord {
                    id: r.get(0)?,
                    batch_id: r.get(1)?,
                    item_name: r.get(2)?,
                    original_path: r.get(3)?,
                    trash_path: r.get(4)?,
                    is_dir: r.get::<_, i64>(5)? != 0,
                    size_bytes: r.get::<_, i64>(6)?.max(0) as u64,
                    risk_tier: r.get(7)?,
                    category: r.get(8)?,
                    rule_id: r.get(9)?,
                    status: r.get(10)?,
                    item_state: r.get(11)?,
                    error_msg: r.get(12)?,
                    created_at: r.get(13)?,
                    restored_at: r.get(14)?,
                })
            })?;
            let mut out = Vec::new();
            for item in mapped {
                out.push(item?);
            }
            Ok(out)
        })?;

        let nlp_cnt = records
            .iter()
            .filter(|r| r.status == "no_longer_present")
            .count();
        let skip_only = not_moved_cnt.saturating_sub(failed_cnt + nlp_cnt);

        Ok(Some(CleanerExecuteResult {
            batch_id: b_id,
            operation_id: operation_id.to_string(),
            trash_backend: t_label.clone(),
            space_disposition: "moved_to_recycle_bin_recoverable".into(),
            space_note: format!(
                "Idempotent replay of completed operation — items reside in {}.",
                t_label
            ),
            started_at: s_at,
            finished_at: f_at,
            duration_ms: dur_ms,
            requested_count: dedup_cnt,
            deduplicated_count: dedup_cnt,
            moved_count: moved_cnt,
            verified_count: ver_cnt,
            failed_count: failed_cnt,
            skipped_count: skip_only,
            no_longer_present_count: nlp_cnt,
            reclaimed_bytes: rec_bytes,
            records,
            updated_report: self.latest_report(),
        }))
    }

    pub fn list_history(&self, limit: usize) -> NexusResult<Vec<CleanerMovedRecord>> {
        self.db.with_conn(|conn| {
            let mut stmt = conn.prepare(
                "SELECT id, batch_id, item_name, original_path, trash_path, is_dir, size_bytes,
                        risk_tier, category, rule_id, status, COALESCE(item_state, 'Verified'),
                        error_msg, created_at, restored_at
                 FROM cleaner_history
                 ORDER BY created_at DESC, rowid DESC
                 LIMIT ?1",
            )?;
            let rows = stmt.query_map(params![limit as i64], |r| {
                Ok(CleanerMovedRecord {
                    id: r.get(0)?,
                    batch_id: r.get(1)?,
                    item_name: r.get(2)?,
                    original_path: r.get(3)?,
                    trash_path: r.get(4)?,
                    is_dir: r.get::<_, i64>(5)? != 0,
                    size_bytes: r.get::<_, i64>(6)?.max(0) as u64,
                    risk_tier: r.get(7)?,
                    category: r.get(8)?,
                    rule_id: r.get(9)?,
                    status: r.get(10)?,
                    item_state: r.get(11)?,
                    error_msg: r.get(12)?,
                    created_at: r.get(13)?,
                    restored_at: r.get(14)?,
                })
            })?;
            let mut out = Vec::new();
            for row in rows {
                out.push(row?);
            }
            Ok(out)
        })
    }

    /// Restores a trashed item back to its original path (verifying existence, non-overwrite, and byte integrity).
    pub fn restore_item(&self, history_id: &str) -> NexusResult<CleanerMovedRecord> {
        let (mut rec, info_path_opt): (CleanerMovedRecord, Option<String>) =
            self.db.with_conn(|conn| {
                conn.query_row(
                    "SELECT id, batch_id, item_name, original_path, trash_path, is_dir, size_bytes,
                            risk_tier, category, rule_id, status, COALESCE(item_state, 'Verified'),
                            error_msg, created_at, restored_at, trash_info_path
                     FROM cleaner_history WHERE id = ?1",
                    params![history_id],
                    |r| {
                        Ok((
                            CleanerMovedRecord {
                                id: r.get(0)?,
                                batch_id: r.get(1)?,
                                item_name: r.get(2)?,
                                original_path: r.get(3)?,
                                trash_path: r.get(4)?,
                                is_dir: r.get::<_, i64>(5)? != 0,
                                size_bytes: r.get::<_, i64>(6)?.max(0) as u64,
                                risk_tier: r.get(7)?,
                                category: r.get(8)?,
                                rule_id: r.get(9)?,
                                status: r.get(10)?,
                                item_state: r.get(11)?,
                                error_msg: r.get(12)?,
                                created_at: r.get(13)?,
                                restored_at: r.get(14)?,
                            },
                            r.get::<_, Option<String>>(15)?,
                        ))
                    },
                )
                .map_err(|_| NexusError::NotFound(format!("Cleaner history entry `{}` not found.", history_id)))
            })?;

        if rec.status == "restored" {
            return Err(NexusError::Validation(
                "This item has already been restored.".into(),
            ));
        }
        if rec.trash_path == "WINDOWS_RECYCLE_BIN_NATIVE" || rec.trash_path.is_empty() {
            return Err(NexusError::Validation(
                "This item is stored in Windows Recycle Bin. Open Recycle Bin on your desktop and click Restore to return it to its original folder.".into(),
            ));
        }

        let trash_pb = PathBuf::from(&rec.trash_path);
        if !trash_pb.exists() {
            return Err(NexusError::NotFound(format!(
                "Trash item `{}` is no longer present (the Trash may have been emptied externally).",
                rec.item_name
            )));
        }

        let orig_pb = PathBuf::from(&rec.original_path);
        if orig_pb.exists() {
            return Err(NexusError::Validation(format!(
                "Cannot overwrite existing file at `{}` — move or rename the newer file first.",
                orig_pb.display()
            )));
        }
        if let Some(parent) = orig_pb.parent() {
            fs::create_dir_all(parent)?;
        }

        move_path_preserving_bytes(&trash_pb, &orig_pb)?;

        let restored_meta = fs::symlink_metadata(&orig_pb)?;
        if !rec.is_dir && restored_meta.len() != rec.size_bytes {
            return Err(NexusError::Internal(
                "Restored file byte length mismatch.".into(),
            ));
        }

        if let Some(info_str) = info_path_opt {
            if !info_str.is_empty() {
                let _ = fs::remove_file(info_str);
            }
        }

        let restored_iso = Utc::now().to_rfc3339();
        self.db.with_conn(|conn| {
            conn.execute(
                "UPDATE cleaner_history SET status = 'restored', item_state = 'Restored', restored_at = ?1 WHERE id = ?2",
                params![restored_iso, history_id],
            )?;
            Ok(())
        })?;

        rec.status = "restored".into();
        rec.item_state = "Restored".into();
        rec.restored_at = Some(restored_iso);
        let _ = self.db.push_notification(
            "info",
            "cleaner",
            "System Cleaner — Item Restored",
            &format!("Restored `{}` to `{}`.", rec.item_name, rec.original_path),
        );
        Ok(rec)
    }
}

type ValueJson = serde_json::Value;

// ============================================================================
// RECONCILIATION ENGINE (FILESYSTEM + BATCH RECORDS -> REPORT CONSISTENCY)
// ============================================================================

fn normalize_cmp_path(p: &str) -> String {
    let stripped = p.trim_start_matches(r"\\?\");
    #[cfg(target_os = "windows")]
    {
        stripped.replace('/', "\\").to_ascii_lowercase()
    }
    #[cfg(not(target_os = "windows"))]
    {
        stripped.to_string()
    }
}

fn format_bytes_decimal(bytes: u64) -> String {
    if bytes == 0 {
        return "0 B".into();
    }
    const UNITS: [&str; 5] = ["B", "KB", "MB", "GB", "TB"];
    let mut v = bytes as f64;
    let mut u = 0usize;
    while v >= 1000.0 && u + 1 < UNITS.len() {
        v /= 1000.0;
        u += 1;
    }
    if u == 0 {
        format!("{} B", bytes)
    } else if v >= 100.0 {
        format!("{:.1} {}", v, UNITS[u])
    } else {
        format!("{:.2} {}", v, UNITS[u])
    }
}

fn reconcile_report_with_batch_records(rep: &mut CleanerScanReport, records: &[CleanerMovedRecord]) {
    let mut removed_keys: HashSet<String> = HashSet::with_capacity(records.len());
    let mut in_use_keys: HashSet<String> = HashSet::new();
    let mut error_by_key: HashMap<String, (String, String)> = HashMap::new();

    for rec in records {
        let key = normalize_cmp_path(&rec.original_path);
        if rec.status == "trashed" || rec.status == "no_longer_present" {
            removed_keys.insert(key);
        } else if rec.item_state == "InUseSkipped" {
            in_use_keys.insert(key);
        } else if let Some(ref em) = rec.error_msg {
            error_by_key.insert(key, (rec.item_state.clone(), em.clone()));
        }
    }

    rep.candidates.retain_mut(|cand| {
        let key = normalize_cmp_path(&cand.path);
        if removed_keys.contains(&key) {
            return false;
        }
        if in_use_keys.contains(&key) {
            cand.in_use = true;
            cand.eligible_for_selection = false;
            cand.item_state = "InUseSkipped".into();
            cand.last_error = None;
        } else if let Some((st, msg)) = error_by_key.get(&key) {
            cand.item_state = st.clone();
            cand.last_error = Some(msg.clone());
        }
        true
    });

    recompute_report_derived_totals_with_removed(rep, Some(&removed_keys));
}

fn reconcile_report_against_filesystem(rep: &mut CleanerScanReport) {
    if rep.candidates.len() > 1_500 {
        return;
    }
    let before_len = rep.candidates.len();
    rep.candidates
        .retain(|cand| fs::symlink_metadata(&cand.path).is_ok());
    if rep.candidates.len() != before_len {
        recompute_report_derived_totals_with_removed(rep, None);
    }
}

fn recompute_report_derived_totals_with_removed(
    rep: &mut CleanerScanReport,
    removed_keys_opt: Option<&HashSet<String>>,
) {
    let (green_b, yellow_b, red_b, cats) =
        compute_deduplicated_tier_and_category_totals(&rep.candidates);
    rep.safe_green_reclaimable_bytes = green_b;
    rep.review_yellow_bytes = yellow_b;
    rep.protected_red_bytes = red_b;
    rep.categories = cats;

    let mut new_dup_bytes = 0u64;
    rep.duplicate_groups.retain_mut(|grp| {
        grp.files.retain(|m| {
            if let Some(rem) = removed_keys_opt {
                !rem.contains(&normalize_cmp_path(&m.path))
            } else {
                fs::symlink_metadata(&m.path).is_ok()
            }
        });
        if grp.files.len() < 2 {
            return false;
        }
        if !grp.files.iter().any(|m| m.keep_primary) {
            grp.files[0].keep_primary = true;
        }
        grp.count = grp.files.len();
        grp.redundant_bytes = grp.each_bytes.saturating_mul((grp.count - 1) as u64);
        new_dup_bytes = new_dup_bytes.saturating_add(grp.redundant_bytes);
        true
    });
    rep.duplicate_reclaimable_bytes = new_dup_bytes;

    rep.largest_files.retain(|lf| {
        if let Some(rem) = removed_keys_opt {
            !rem.contains(&normalize_cmp_path(&lf.path))
        } else {
            fs::symlink_metadata(&lf.path).is_ok()
        }
    });
}

// ============================================================================
// SAFETY ENGINE, CLASSIFICATION RULES & PLATFORM TRASH IMPLEMENTATION
// ============================================================================

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum RootContext {
    VerifiedSystemTemp,
    VerifiedBrowserOrPkgCache,
    UserDownloads,
    GeneralUserScope,
}

#[derive(Clone)]
enum RevalidateOutcome {
    NoLongerPresent(String),
    LockedInUse(String),
    Blocked(String),
}

fn strip_win_verbatim_prefix(p: &Path) -> PathBuf {
    let s = p.to_string_lossy();
    if let Some(rest) = s.strip_prefix(r"\\?\UNC\") {
        PathBuf::from(format!(r"\\{}", rest))
    } else if let Some(rest) = s.strip_prefix(r"\\?\") {
        PathBuf::from(rest)
    } else {
        p.to_path_buf()
    }
}

fn abbreviate_path_middle(raw: &str, max_chars: usize) -> String {
    let chars: Vec<char> = raw.chars().collect();
    if chars.len() <= max_chars || max_chars < 16 {
        return raw.to_string();
    }
    let head = (max_chars - 3) / 2;
    let tail = max_chars - 3 - head;
    let prefix: String = chars[..head].iter().collect();
    let suffix: String = chars[chars.len() - tail..].iter().collect();
    format!("{}…{}", prefix, suffix)
}

fn infer_root_context(canon: &Path, nexus_data_dir: &Path) -> RootContext {
    let s = normalize_slashes(canon);
    let low = s.to_ascii_lowercase();
    let sys_tmp = normalize_slashes(&strip_win_verbatim_prefix(&std::env::temp_dir()))
        .trim_end_matches('/')
        .to_ascii_lowercase();
    if (!sys_tmp.is_empty() && (low == sys_tmp || low.starts_with(&format!("{}/", sys_tmp))))
        || low.ends_with("/staged_uploads")
        || canon.starts_with(nexus_data_dir.join("staged_uploads"))
    {
        return RootContext::VerifiedSystemTemp;
    }
    if is_verified_ephemeral_cache_path(&low) {
        return RootContext::VerifiedBrowserOrPkgCache;
    }
    if low.ends_with("/downloads") || low.contains("/downloads/") {
        return RootContext::UserDownloads;
    }
    RootContext::GeneralUserScope
}

fn discover_default_safe_roots(
    nexus_data_dir: &Path,
    req: &CleanerScanRequest,
) -> Vec<(PathBuf, RootContext)> {
    let mut out = Vec::new();
    if req.include_system_temp_and_caches {
        let staged = nexus_data_dir.join("staged_uploads");
        if staged.exists() {
            out.push((staged, RootContext::VerifiedSystemTemp));
        }

        if let Some(cache_root) = dirs::cache_dir() {
            let candidates = [
                cache_root.join("thumbnails"),
                cache_root.join("pip").join("http-v2"),
                cache_root.join("pip").join("http"),
                cache_root.join("google-chrome").join("Default").join("Cache"),
                cache_root.join("google-chrome").join("Default").join("Code Cache"),
                cache_root.join("chromium").join("Default").join("Cache"),
                cache_root
                    .join("BraveSoftware")
                    .join("Brave-Browser")
                    .join("Default")
                    .join("Cache"),
                cache_root.join("mozilla").join("firefox"),
            ];
            for c in candidates {
                if c.exists() {
                    out.push((c, RootContext::VerifiedBrowserOrPkgCache));
                }
            }
        }

        if let Some(local_data) = dirs::data_local_dir() {
            let win_mac_caches = [
                local_data.join("Temp"),
                local_data
                    .join("Google")
                    .join("Chrome")
                    .join("User Data")
                    .join("Default")
                    .join("Cache")
                    .join("Cache_Data"),
                local_data
                    .join("Google")
                    .join("Chrome")
                    .join("User Data")
                    .join("Default")
                    .join("Code Cache"),
                local_data
                    .join("Microsoft")
                    .join("Edge")
                    .join("User Data")
                    .join("Default")
                    .join("Cache")
                    .join("Cache_Data"),
                local_data
                    .join("Microsoft")
                    .join("Edge")
                    .join("User Data")
                    .join("Default")
                    .join("Code Cache"),
                local_data.join("CrashDumps"),
                local_data.join("npm-cache").join("_cacache"),
            ];
            for c in win_mac_caches {
                if c.exists() {
                    let ctx = if c.ends_with("Temp") {
                        RootContext::VerifiedSystemTemp
                    } else {
                        RootContext::VerifiedBrowserOrPkgCache
                    };
                    out.push((c, ctx));
                }
            }
        }

        if let Some(home) = dirs::home_dir() {
            let npm_cacache = home.join(".npm").join("_cacache");
            if npm_cacache.exists() {
                out.push((npm_cacache, RootContext::VerifiedBrowserOrPkgCache));
            }
        }
    }

    if req.include_downloads_review {
        if let Some(dl) = dirs::download_dir() {
            if dl.exists() {
                out.push((dl, RootContext::UserDownloads));
            }
        }
    }
    out
}

/// Blocks scanning or deleting critical OS roots (`C:\Windows`, `/etc`, `/usr`, `/proc`, `/System`, etc.).
pub fn is_critical_os_root(path: &Path) -> bool {
    let norm = normalize_slashes(&strip_win_verbatim_prefix(path));
    let low = norm.trim_end_matches('/').to_ascii_lowercase();
    if low.is_empty() || low == "/" || low == "c:" || low == "d:" || low == "e:" {
        return true;
    }

    if low == "/tmp"
        || low.starts_with("/tmp/")
        || low == "/var/tmp"
        || low.starts_with("/var/tmp/")
    {
        return false;
    }

    let unix_blocked = [
        "/bin", "/sbin", "/usr", "/lib", "/lib64", "/etc", "/boot", "/proc", "/sys", "/dev",
        "/run", "/var/lib", "/var/log", "/var/db", "/system", "/library",
    ];
    for b in unix_blocked {
        if low == b || low.starts_with(&format!("{}/", b)) {
            return true;
        }
    }

    let win_blocked = [
        "c:/windows",
        "c:/program files",
        "c:/program files (x86)",
        "c:/programdata/microsoft",
        "c:/recovery",
        "c:/$recycle.bin",
        "c:/system volume information",
    ];
    for b in win_blocked {
        if low == b || low.starts_with(&format!("{}/", b)) {
            return true;
        }
    }
    false
}

fn classify_protected_directory(dir: &Path, nexus_data_dir: &Path) -> Option<CleanerCandidateItem> {
    let name = file_name_str(dir);
    let low_name = name.to_ascii_lowercase();
    let norm = normalize_slashes(dir).to_ascii_lowercase();

    // Never descend into NEXUS's own AppWindowProfile while NEXUS is running
    if norm.contains("/nexus/appwindowprofile") {
        return Some(make_protected_dir_item(
            dir,
            name,
            "Active NEXUS desktop shell runtime profile.",
        ));
    }

    let is_protected = matches!(
        low_name.as_str(),
        ".git" | ".ssh" | ".gnupg" | ".aws" | ".kube" | "keychains" | "gnupg" | "$recycle.bin" | "system volume information"
    ) || is_critical_os_root(dir)
        || dir == nexus_data_dir;

    if !is_protected && !norm.ends_with("/local storage") && !norm.ends_with("/indexeddb") {
        return None;
    }

    Some(make_protected_dir_item(
        dir,
        name,
        "Protected security, version-control, browser-storage, or system directory.",
    ))
}

fn make_protected_dir_item(dir: &Path, name: String, desc: &str) -> CleanerCandidateItem {
    CleanerCandidateItem {
        id: Uuid::new_v4().to_string(),
        name,
        path: dir.to_string_lossy().to_string(),
        parent_dir: dir
            .parent()
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_default(),
        is_dir: true,
        is_symlink: false,
        is_hidden: is_hidden_path_or_meta(dir, None),
        in_use: false,
        logical_bytes: 0,
        allocated_bytes: 0,
        modified_unix_ms: 0,
        modified_iso: Utc::now().to_rfc3339(),
        risk_tier: "RED".into(),
        category: "protected_system".into(),
        subcategory: "Protected Credential / Repository / OS Boundary".into(),
        rule_id: "RED_PROTECTED_DIRECTORY_BOUNDARY".into(),
        recoverable_via_trash: false,
        eligible_for_selection: false,
        default_selected: false,
        duplicate_group_id: None,
        hardlink_key: None,
        item_state: "Classified".into(),
        last_error: None,
        explanation: CleanerItemExplanation {
            what_it_is: desc.into(),
            why_flagged: "Matched NEXUS Protected Directory Guard before traversal.".into(),
            created_by: "Operating system, cryptographic toolchain, browser storage, or Git".into(),
            recreation_behavior: "Will NOT automatically restore lost keys, commits, or local app state.".into(),
            deletion_impact: "Severe risk of credential loss, repository corruption, or application failure.".into(),
            risk_reason: "Strictly classified RED and locked against selection or traversal.".into(),
            recommended_action: "Protected — keep on disk (locked).".into(),
        },
    }
}

fn is_symlink_or_reparse(meta: &Metadata) -> bool {
    if meta.file_type().is_symlink() {
        return true;
    }
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0400;
        if (meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT) != 0 {
            return true;
        }
    }
    false
}

fn build_symlink_red_item(path: &Path, meta: &Metadata) -> CleanerCandidateItem {
    let mtime = metadata_modified_ms(meta);
    CleanerCandidateItem {
        id: Uuid::new_v4().to_string(),
        name: file_name_str(path),
        path: path.to_string_lossy().to_string(),
        parent_dir: path
            .parent()
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_default(),
        is_dir: false,
        is_symlink: true,
        is_hidden: is_hidden_path_or_meta(path, Some(meta)),
        in_use: false,
        logical_bytes: 0,
        allocated_bytes: 0,
        modified_unix_ms: mtime,
        modified_iso: unix_ms_to_iso(mtime),
        risk_tier: "RED".into(),
        category: "protected_system".into(),
        subcategory: "Symbolic Link / Reparse Point".into(),
        rule_id: "RED_SYMLINK_REPARSE_BOUNDARY".into(),
        recoverable_via_trash: false,
        eligible_for_selection: false,
        default_selected: false,
        duplicate_group_id: None,
        hardlink_key: None,
        item_state: "Classified".into(),
        last_error: None,
        explanation: CleanerItemExplanation {
            what_it_is: "Filesystem symbolic link, shortcut target pointer, or NTFS junction/reparse point.".into(),
            why_flagged: "Detected via non-following metadata inspection (`lstat` / reparse attribute).".into(),
            created_by: "User, package manager, cloud sync engine, or OS layout".into(),
            recreation_behavior: "Cannot be safely assumed regenerable.".into(),
            deletion_impact: "Following or removing reparse links can break external targets or cross volume boundaries.".into(),
            risk_reason: "Classified RED by NEXUS Symlink & Junction Safety Rule — never traversed or removed.".into(),
            recommended_action: "Protected — keep on disk (locked).".into(),
        },
    }
}

fn is_verified_ephemeral_cache_path(low_norm_path: &str) -> bool {
    let forbidden_browser_tokens = [
        "/cookies",
        "/login data",
        "/web data",
        "/history",
        "/bookmarks",
        "/favicons",
        "/places.sqlite",
        "/key4.db",
        "/logins.json",
        "/local storage/",
        "/indexeddb/",
        "/session storage/",
        "/extensions/",
    ];
    if forbidden_browser_tokens
        .iter()
        .any(|tok| low_norm_path.contains(tok))
    {
        return false;
    }

    low_norm_path.contains("/cache/cache_data")
        || low_norm_path.contains("/code cache/")
        || low_norm_path.contains("/gpucache/")
        || low_norm_path.contains("/shadercache/")
        || low_norm_path.contains("/cache2/entries")
        || low_norm_path.contains("/.cache/thumbnails")
        || low_norm_path.contains("/.npm/_cacache")
        || low_norm_path.contains("/npm-cache/_cacache")
        || low_norm_path.contains("/.cache/pip/http")
        || low_norm_path.contains("/crashdumps/")
}

#[allow(clippy::too_many_arguments)]
fn evaluate_file_candidate(
    path: &Path,
    meta: &Metadata,
    logical_bytes: u64,
    allocated_bytes: u64,
    mtime_ms: u64,
    mtime_iso: &str,
    in_use: bool,
    root_ctx: RootContext,
    nexus_data_dir: &Path,
    trash_available: bool,
    min_large_bytes: u64,
    hl_id: Option<(u64, u64)>,
) -> Option<CleanerCandidateItem> {
    let name = file_name_str(path);
    let low_name = name.to_ascii_lowercase();
    let ext = path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let norm = normalize_slashes(path);
    let low_norm = norm.to_ascii_lowercase();
    let hl_str = hl_id.map(|(d, i)| format!("{}:{}", d, i));
    let hidden = is_hidden_path_or_meta(path, Some(meta));

    let make_item = |tier: &str,
                     cat: &str,
                     subcat: &str,
                     rule: &str,
                     default_sel: bool,
                     exp: CleanerItemExplanation| {
        let selectable = tier != "RED" && !in_use && trash_available;
        CleanerCandidateItem {
            id: Uuid::new_v4().to_string(),
            name: name.clone(),
            path: path.to_string_lossy().to_string(),
            parent_dir: path
                .parent()
                .map(|p| p.to_string_lossy().to_string())
                .unwrap_or_default(),
            is_dir: false,
            is_symlink: false,
            is_hidden: hidden,
            in_use,
            logical_bytes,
            allocated_bytes,
            modified_unix_ms: mtime_ms,
            modified_iso: mtime_iso.to_string(),
            risk_tier: tier.into(),
            category: cat.into(),
            subcategory: subcat.into(),
            rule_id: rule.into(),
            recoverable_via_trash: selectable,
            eligible_for_selection: selectable,
            default_selected: default_sel && selectable,
            duplicate_group_id: None,
            hardlink_key: hl_str.clone(),
            item_state: if tier == "RED" {
                "Classified".into()
            } else {
                "AwaitingReview".into()
            },
            last_error: None,
            explanation: exp,
        }
    };

    if in_use {
        return Some(make_item(
            "RED",
            "protected_system",
            "Active In-Use File",
            "RED_ACTIVE_OPEN_FILE_HANDLE",
            false,
            CleanerItemExplanation {
                what_it_is: "File currently held open or locked by a running application.".into(),
                why_flagged: "Detected an active process file handle or exclusive OS lock.".into(),
                created_by: "Active running application or background service".into(),
                recreation_behavior: "Modifying or removing while open can disrupt live app state.".into(),
                deletion_impact: "Could interrupt the owning program or corrupt unsaved work.".into(),
                risk_reason: "Classified RED because active in-use files are strictly untouchable.".into(),
                recommended_action: "Protected — close the owning application before re-scanning if disposable.".into(),
            },
        ));
    }

    let is_nexus_core_file = path.starts_with(nexus_data_dir)
        && !path.starts_with(nexus_data_dir.join("staged_uploads"));
    let is_sensitive_ext = matches!(
        ext.as_str(),
        "sqlite"
            | "sqlite3"
            | "db"
            | "wal"
            | "shm"
            | "pem"
            | "key"
            | "pfx"
            | "p12"
            | "kdbx"
            | "keystore"
    );
    let is_sensitive_name = matches!(
        low_name.as_str(),
        ".env"
            | "id_rsa"
            | "id_ed25519"
            | "known_hosts"
            | "authorized_keys"
            | "cookies"
            | "login data"
            | "web data"
            | "places.sqlite"
            | "key4.db"
            | "logins.json"
            | "portable.marker"
    );

    if is_nexus_core_file || is_sensitive_ext || is_sensitive_name || is_critical_os_root(path) {
        return Some(make_item(
            "RED",
            "protected_system",
            "Protected Database / Credential / Config",
            "RED_SENSITIVE_DB_OR_CREDENTIAL",
            false,
            CleanerItemExplanation {
                what_it_is: "Database, cryptographic key, environment secret, or application state file.".into(),
                why_flagged: "Matched NEXUS Sensitive File & Database Protection Guard.".into(),
                created_by: "NEXUS, browser credential store, database engine, or security tool".into(),
                recreation_behavior: "Will NOT recover user data, credentials, or encrypted vault records.".into(),
                deletion_impact: "Permanent loss of local database state, logins, or keys if removed.".into(),
                risk_reason: "Classified RED — strictly protected against cleanup.".into(),
                recommended_action: "Protected — keep on disk (locked).".into(),
            },
        ));
    }

    if (root_ctx == RootContext::VerifiedBrowserOrPkgCache
        || is_verified_ephemeral_cache_path(&low_norm))
        && trash_available
    {
        let (subcat, creator) = if low_norm.contains("chrome")
            || low_norm.contains("brave")
            || low_norm.contains("edge")
            || low_norm.contains("firefox")
            || low_norm.contains("chromium")
        {
            (
                "Browser HTTP / Code / Shader Cache",
                "Web browser ephemeral network & shader cache (logins/cookies excluded)",
            )
        } else if low_norm.contains("_cacache") || low_norm.contains("/pip/") {
            (
                "Package Manager Download Cache",
                "npm / pip wheel & tarball HTTP cache",
            )
        } else if low_norm.contains("crashdumps") || ext == "dmp" {
            ("Diagnostic Crash Dump", "OS / application crash minidump writer")
        } else {
            (
                "Thumbnail & Ephemeral App Cache",
                "Desktop environment thumbnailer / cache subsystem",
            )
        };

        return Some(make_item(
            "GREEN",
            "verified_cache",
            subcat,
            "GREEN_VERIFIED_EPHEMERAL_CACHE",
            true,
            CleanerItemExplanation {
                what_it_is: format!("{} entry (`{}`).", subcat, name),
                why_flagged: "Resides inside a verified ephemeral cache hierarchy and passed open-handle & credential exclusion checks.".into(),
                created_by: creator.into(),
                recreation_behavior: "Automatically regenerated on demand the next time the app needs it.".into(),
                deletion_impact: "Moves cache file to Recycle Bin / Trash; logins, cookies, and settings remain untouched.".into(),
                risk_reason: "Classified GREEN: verified disposable cache, not in use, and reversible via Recycle Bin / Trash.".into(),
                recommended_action: "Safe to move to Recycle Bin / Trash.".into(),
            },
        ));
    }

    if root_ctx == RootContext::VerifiedSystemTemp && trash_available {
        let now_ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        let age_ms = now_ms.saturating_sub(mtime_ms);
        let is_temp_ext = matches!(
            ext.as_str(),
            "tmp" | "temp" | "part" | "crdownload" | "dmp" | "log"
        );
        if is_temp_ext || age_ms >= 15 * 60 * 1000 {
            return Some(make_item(
                "GREEN",
                "system_temp",
                "Verified Temporary Staging File",
                "GREEN_VERIFIED_TEMP_ROOT_FILE",
                true,
                CleanerItemExplanation {
                    what_it_is: format!(
                        "Temporary staging file `{}` inside a verified temp directory.",
                        name
                    ),
                    why_flagged: "Located inside a verified temporary staging root, closed by all processes, and past active write grace window.".into(),
                    created_by: "Operating system or application temporary workspace".into(),
                    recreation_behavior: "Recreated automatically if a future session needs temporary scratch storage.".into(),
                    deletion_impact: "Moves scratch file to Recycle Bin / Trash cleanly without affecting user documents.".into(),
                    risk_reason: "Classified GREEN: verified temp root provenance + closed handle + Trash recovery.".into(),
                    recommended_action: "Safe to move to Recycle Bin / Trash.".into(),
                },
            ));
        }
    }

    let is_installer = matches!(
        ext.as_str(),
        "msi" | "dmg" | "pkg" | "deb" | "rpm" | "appimage"
    ) || (ext == "exe" && root_ctx == RootContext::UserDownloads);
    if is_installer {
        return Some(make_item(
            "YELLOW",
            "downloads_installers",
            "Downloaded Installer Package",
            "YELLOW_DOWNLOADED_INSTALLER",
            false,
            CleanerItemExplanation {
                what_it_is: format!("Standalone software installer package (`{}`).", name),
                why_flagged: "Installer package located in user Downloads scope.".into(),
                created_by: "Web browser or download manager".into(),
                recreation_behavior: "Not recreated automatically; re-download from vendor if needed later.".into(),
                deletion_impact: "Does NOT uninstall installed software — only moves the setup installer to Recycle Bin / Trash.".into(),
                risk_reason: "Classified YELLOW: safe if software is already installed, keep if archiving offline installers.".into(),
                recommended_action: "Review version and move to Recycle Bin / Trash if already installed.".into(),
            },
        ));
    }

    let is_archive = matches!(
        ext.as_str(),
        "zip" | "7z" | "rar" | "tar" | "gz" | "tgz" | "bz2" | "xz" | "iso"
    );
    if is_archive && (root_ctx == RootContext::UserDownloads || logical_bytes >= 10 * 1024 * 1024)
    {
        return Some(make_item(
            "YELLOW",
            "archives_backups",
            "Compressed Archive / Disk Image",
            "YELLOW_ARCHIVE_OR_ISO",
            false,
            CleanerItemExplanation {
                what_it_is: format!("Compressed archive or disk image (`{}`).", name),
                why_flagged: "Large archive or downloaded bundle consuming storage.".into(),
                created_by: "Browser download, backup utility, or archive tool".into(),
                recreation_behavior: "Will NOT regenerate automatically.".into(),
                deletion_impact: "Moves archive to Recycle Bin / Trash; verify contents were extracted first.".into(),
                risk_reason: "Classified YELLOW: archives may contain either already-extracted downloads or unique backups.".into(),
                recommended_action: "Inspect contents before moving to Recycle Bin / Trash.".into(),
            },
        ));
    }

    if matches!(ext.as_str(), "bak" | "old" | "orig" | "swp") {
        return Some(make_item(
            "YELLOW",
            "archives_backups",
            "Backup / Editor Snapshot File",
            "YELLOW_BACKUP_SNAPSHOT_EXT",
            false,
            CleanerItemExplanation {
                what_it_is: format!("Backup or editor recovery snapshot (`{}`).", name),
                why_flagged: "File carries a backup/snapshot extension (`.bak`, `.old`, `.orig`, `.swp`).".into(),
                created_by: "Text editor, configuration updater, or manual backup".into(),
                recreation_behavior: "Will not regenerate unless a new backup is created.".into(),
                deletion_impact: "Moves rollback snapshot to Recycle Bin / Trash.".into(),
                risk_reason: "Classified YELLOW: confirm primary file is healthy first.".into(),
                recommended_action: "Verify primary file before moving to Recycle Bin / Trash.".into(),
            },
        ));
    }

    if low_norm.contains("/__pycache__/")
        || low_norm.contains("/.pytest_cache/")
        || low_norm.contains("/node_modules/")
        || low_norm.contains("/target/debug/")
        || low_norm.contains("/target/release/")
    {
        return Some(make_item(
            "YELLOW",
            "dev_build_artifacts",
            "Developer Build / Dependency Artifact",
            "YELLOW_DEV_BUILD_ARTIFACT",
            false,
            CleanerItemExplanation {
                what_it_is: format!("Compiled build artifact or cached package file (`{}`).", name),
                why_flagged: "Located inside a developer build/dependency output directory (`node_modules`, `target`, `__pycache__`).".into(),
                created_by: "Compiler, interpreter, or package manager (`npm`, `cargo`, `python`)".into(),
                recreation_behavior: "Regenerable by re-running `npm install` or project build.".into(),
                deletion_impact: "Safe for source code, but requires rebuilding or reinstalling project dependencies.".into(),
                risk_reason: "Classified YELLOW so active development builds are never silently disrupted.".into(),
                recommended_action: "Clean only on inactive/archived project folders.".into(),
            },
        ));
    }

    if logical_bytes >= min_large_bytes
        && (root_ctx == RootContext::UserDownloads || logical_bytes >= MIN_LARGE_MEDIA_BYTES)
    {
        return Some(make_item(
            "YELLOW",
            "large_files",
            "Large Storage Consumer",
            "YELLOW_LARGE_USER_FILE",
            false,
            CleanerItemExplanation {
                what_it_is: format!("Large file (`{}`) occupying significant disk capacity.", name),
                why_flagged: "Exceeds the Storage X-Ray large-file review threshold.".into(),
                created_by: "User workflow, media recording, or download".into(),
                recreation_behavior: "Will NOT regenerate automatically.".into(),
                deletion_impact: "Moves the file to Recycle Bin / Trash; review carefully to ensure it is no longer needed.".into(),
                risk_reason: "Classified YELLOW: size alone never proves a file is disposable.".into(),
                recommended_action: "Review file purpose before moving to Recycle Bin / Trash.".into(),
            },
        ));
    }

    None
}

fn risk_rank(tier: &str) -> u8 {
    match tier {
        "GREEN" => 0,
        "YELLOW" => 1,
        _ => 2,
    }
}

fn compute_deduplicated_tier_and_category_totals(
    candidates: &[CleanerCandidateItem],
) -> (u64, u64, u64, Vec<CleanerCategorySummary>) {
    let dir_paths: Vec<PathBuf> = candidates
        .iter()
        .filter(|c| c.is_dir)
        .map(|c| PathBuf::from(&c.path))
        .collect();

    let mut seen_hl: HashSet<String> = HashSet::new();
    let mut green_total = 0u64;
    let mut yellow_total = 0u64;
    let mut red_total = 0u64;
    let mut cat_map: BTreeMap<String, CleanerCategorySummary> = BTreeMap::new();

    for c in candidates {
        let pb = PathBuf::from(&c.path);
        let nested_in_dir_cand = dir_paths.iter().any(|dp| dp != &pb && pb.starts_with(dp));
        if nested_in_dir_cand {
            continue;
        }
        let count_bytes = if let Some(ref hk) = c.hardlink_key {
            if seen_hl.insert(hk.clone()) {
                c.logical_bytes
            } else {
                0
            }
        } else {
            c.logical_bytes
        };

        match c.risk_tier.as_str() {
            "GREEN" => green_total = green_total.saturating_add(count_bytes),
            "YELLOW" => yellow_total = yellow_total.saturating_add(count_bytes),
            _ => red_total = red_total.saturating_add(count_bytes),
        }

        let entry = cat_map
            .entry(c.category.clone())
            .or_insert_with(|| CleanerCategorySummary {
                category: c.category.clone(),
                label: category_human_label(&c.category),
                item_count: 0,
                green_bytes: 0,
                yellow_bytes: 0,
                red_bytes: 0,
                total_dedup_bytes: 0,
            });
        entry.item_count += 1;
        match c.risk_tier.as_str() {
            "GREEN" => entry.green_bytes = entry.green_bytes.saturating_add(count_bytes),
            "YELLOW" => entry.yellow_bytes = entry.yellow_bytes.saturating_add(count_bytes),
            _ => entry.red_bytes = entry.red_bytes.saturating_add(count_bytes),
        }
        entry.total_dedup_bytes = entry.total_dedup_bytes.saturating_add(count_bytes);
    }

    let mut cats: Vec<CleanerCategorySummary> = cat_map.into_values().collect();
    cats.sort_by(|a, b| b.total_dedup_bytes.cmp(&a.total_dedup_bytes));
    (green_total, yellow_total, red_total, cats)
}

fn category_human_label(cat: &str) -> String {
    match cat {
        "verified_cache" => "Verified Browser & App Caches".into(),
        "system_temp" => "Verified Temporary Staging Files".into(),
        "downloads_installers" => "Downloaded Setup & Installer Packages".into(),
        "archives_backups" => "Archives, Disk Images & Backups".into(),
        "duplicates" => "Independent SHA-256 Duplicate Copies".into(),
        "dev_build_artifacts" => "Developer Build & Package Artifacts".into(),
        "large_files" => "Large Storage Consumers".into(),
        "protected_system" => "Protected OS, DB & Security Guardrails".into(),
        other => other.replace('_', " "),
    }
}

fn normalize_cross_platform_lexical_key(raw: &str) -> (String, usize) {
    let trimmed = raw.trim();
    let looks_windows = cfg!(windows)
        || trimmed.starts_with(r"\\")
        || (trimmed.len() >= 3
            && trimmed.as_bytes()[0].is_ascii_alphabetic()
            && trimmed.as_bytes()[1] == b':'
            && (trimmed.as_bytes()[2] == b'\\' || trimmed.as_bytes()[2] == b'/'));

    let unified = if looks_windows {
        trimmed.replace('\\', "/")
    } else {
        trimmed.to_string()
    };

    let is_unc = looks_windows && unified.starts_with("//");
    let leading_slash = !looks_windows && unified.starts_with('/');

    let mut stack: Vec<&str> = Vec::new();
    for part in unified.split('/') {
        if part.is_empty() || part == "." {
            continue;
        }
        if part == ".." {
            if stack.len() > 1 || (stack.len() == 1 && !looks_windows) {
                stack.pop();
            }
            continue;
        }
        stack.push(part);
    }

    let depth = stack.len();
    let joined = stack.join("/");
    let prefix = if is_unc {
        "//"
    } else if leading_slash {
        "/"
    } else {
        ""
    };
    let full = format!("{}{}", prefix, joined);
    let key = if looks_windows {
        full.to_ascii_lowercase()
    } else {
        full
    };
    (key, depth)
}

pub fn prune_nested_descendant_paths(raw_paths: &[String]) -> (Vec<String>, Vec<String>) {
    let mut unique: Vec<(String, String, usize)> = Vec::with_capacity(raw_paths.len());
    let mut seen: HashSet<String> = HashSet::with_capacity(raw_paths.len());
    for raw in raw_paths {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            continue;
        }
        let (key, depth) = normalize_cross_platform_lexical_key(trimmed);
        if key.is_empty() {
            continue;
        }
        if seen.insert(key.clone()) {
            unique.push((trimmed.to_string(), key, depth));
        }
    }
    unique.sort_by_key(|(_, _, depth)| *depth);

    let mut kept_set: HashSet<String> = HashSet::with_capacity(unique.len());
    let mut kept_raw: Vec<String> = Vec::with_capacity(unique.len());
    let mut pruned: Vec<String> = Vec::new();

    for (raw, key, _) in unique {
        let mut has_kept_ancestor = false;
        let mut search_end = key.len();
        while let Some(slash_idx) = key[..search_end].rfind('/') {
            if slash_idx == 0 {
                if kept_set.contains("/") {
                    has_kept_ancestor = true;
                }
                break;
            }
            let anc = &key[..slash_idx];
            if !anc.is_empty() && kept_set.contains(anc) {
                has_kept_ancestor = true;
                break;
            }
            search_end = slash_idx;
        }
        if has_kept_ancestor {
            pruned.push(raw);
        } else {
            kept_set.insert(key);
            kept_raw.push(raw);
        }
    }
    (kept_raw, pruned)
}

fn validate_and_canonicalize_parent(
    parent: &Path,
    nexus_data_dir: &Path,
    cache: &mut HashMap<PathBuf, Result<PathBuf, RevalidateOutcome>>,
) -> Result<PathBuf, RevalidateOutcome> {
    if let Some(cached) = cache.get(parent) {
        return cached.clone();
    }

    let result = (|| -> Result<PathBuf, RevalidateOutcome> {
        let mut prefix = PathBuf::new();
        for comp in parent.components() {
            prefix.push(comp.as_os_str());
            if matches!(comp, Component::RootDir | Component::Prefix(_)) {
                continue;
            }
            let meta = match fs::symlink_metadata(&prefix) {
                Ok(m) => m,
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                    return Err(RevalidateOutcome::NoLongerPresent(
                        "Parent folder was already removed from disk.".into(),
                    ));
                }
                Err(_) => {
                    return Err(RevalidateOutcome::Blocked(
                        "Unable to verify parent directory permissions before cleanup.".into(),
                    ));
                }
            };
            if is_symlink_or_reparse(&meta) {
                return Err(RevalidateOutcome::Blocked(format!(
                    "TOCTOU Symlink Guard: `{}` is a symbolic link or NTFS junction — refusing operation.",
                    prefix.display()
                )));
            }
        }

        let raw_canon = parent.canonicalize().map_err(|e| {
            if e.kind() == std::io::ErrorKind::NotFound {
                RevalidateOutcome::NoLongerPresent(
                    "Parent folder is no longer present on disk.".into(),
                )
            } else {
                RevalidateOutcome::Blocked("Failed to resolve canonical parent directory.".into())
            }
        })?;
        let canon_parent = strip_win_verbatim_prefix(&raw_canon);

        if canon_parent.starts_with(nexus_data_dir)
            && !canon_parent.starts_with(nexus_data_dir.join("staged_uploads"))
        {
            return Err(RevalidateOutcome::Blocked(
                "Protected NEXUS database & Vault directory guard blocked path.".into(),
            ));
        }

        Ok(canon_parent)
    })();

    cache.insert(parent.to_path_buf(), result.clone());
    result
}

fn revalidate_target_fast(
    target: &Path,
    expected_size: u64,
    expected_mtime_ms: u64,
    risk_tier: &str,
    nexus_data_dir: &Path,
    open_paths: &HashSet<PathBuf>,
    parent_cache: &mut HashMap<PathBuf, Result<PathBuf, RevalidateOutcome>>,
) -> Result<(PathBuf, Metadata), RevalidateOutcome> {
    if !target.is_absolute() {
        return Err(RevalidateOutcome::Blocked(
            "Rejected relative path: full absolute path is required.".into(),
        ));
    }
    if target
        .components()
        .any(|c| matches!(c, Component::ParentDir))
    {
        return Err(RevalidateOutcome::Blocked(
            "Rejected path containing `..` parent traversal segment.".into(),
        ));
    }

    let Some(parent) = target.parent() else {
        return Err(RevalidateOutcome::Blocked(
            "Refusing cleanup on filesystem root.".into(),
        ));
    };
    let Some(leaf_name) = target.file_name() else {
        return Err(RevalidateOutcome::Blocked(
            "Refusing cleanup on path without terminal filename.".into(),
        ));
    };

    let canon_parent = validate_and_canonicalize_parent(parent, nexus_data_dir, parent_cache)?;

    let live_meta = match fs::symlink_metadata(target) {
        Ok(m) => m,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            return Err(RevalidateOutcome::NoLongerPresent(
                "Item is no longer present at its original location.".into(),
            ));
        }
        Err(_) => {
            return Err(RevalidateOutcome::LockedInUse(
                "Skipped — item is currently locked or inaccessible.".into(),
            ));
        }
    };
    if is_symlink_or_reparse(&live_meta) {
        return Err(RevalidateOutcome::Blocked(
            "TOCTOU Symlink Guard: Target is a symbolic link or NTFS reparse point — refusing operation.".into(),
        ));
    }

    let canon = canon_parent.join(leaf_name);

    if is_critical_os_root(&canon) {
        return Err(RevalidateOutcome::Blocked(format!(
            "Protected system directory guard blocked `{}`.",
            canon.display()
        )));
    }
    if canon.starts_with(nexus_data_dir) && !canon.starts_with(nexus_data_dir.join("staged_uploads"))
    {
        return Err(RevalidateOutcome::Blocked(
            "Protected NEXUS database & Vault directory guard blocked path.".into(),
        ));
    }

    if is_file_open_or_locked(&canon, open_paths) {
        return Err(RevalidateOutcome::LockedInUse(
            "Skipped — file is currently in use by a running application.".into(),
        ));
    }

    // Strict mtime/size freeze applies to YELLOW review items (user files, duplicates, downloads);
    // GREEN disposable cache/temp files may grow/update timestamps while apps run without blocking cleanup.
    if live_meta.is_file() && !risk_tier.eq_ignore_ascii_case("GREEN") {
        let live_size = live_meta.len();
        let live_mtime = metadata_modified_ms(&live_meta);
        if live_size != expected_size {
            return Err(RevalidateOutcome::Blocked(format!(
                "TOCTOU Guard: File size changed after scan (expected {} B, found {} B). Re-scan to verify.",
                expected_size, live_size
            )));
        }
        if expected_mtime_ms > 0 && live_mtime.abs_diff(expected_mtime_ms) > 1500 {
            return Err(RevalidateOutcome::Blocked(
                "TOCTOU Guard: File was modified after scan — re-scan before moving to Trash.".into(),
            ));
        }
    }

    Ok((canon, live_meta))
}

fn resolve_platform_trash_info(_nexus_data_dir: &Path) -> (bool, String, Option<PathBuf>) {
    if let Ok(custom_trash) = std::env::var("NEXUS_TRASH_DIR") {
        let trimmed = custom_trash.trim();
        if trimmed == "DISABLED_FOR_TEST" {
            return (false, "Trash Unavailable".into(), None);
        }
        if !trimmed.is_empty() {
            let pb = PathBuf::from(trimmed);
            if fs::create_dir_all(pb.join("files")).is_ok()
                && fs::create_dir_all(pb.join("info")).is_ok()
            {
                return (true, "Isolated Recovery Trash".into(), Some(pb));
            }
        }
    }

    #[cfg(target_os = "windows")]
    {
        return (true, "Windows Recycle Bin".into(), None);
    }

    #[cfg(target_os = "macos")]
    {
        if let Some(home) = dirs::home_dir() {
            let trash = home.join(".Trash");
            if fs::create_dir_all(&trash).is_ok() {
                return (true, "macOS Trash".into(), Some(trash));
            }
        }
        return (false, "macOS Trash Unavailable".into(), None);
    }

    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    {
        let base = dirs::data_local_dir()
            .or_else(|| dirs::home_dir().map(|h| h.join(".local").join("share")));
        if let Some(data_dir) = base {
            let trash = data_dir.join("Trash");
            if fs::create_dir_all(trash.join("files")).is_ok()
                && fs::create_dir_all(trash.join("info")).is_ok()
            {
                return (
                    true,
                    "System Trash (~/.local/share/Trash)".into(),
                    Some(trash),
                );
            }
        }
        (false, "System Trash Unavailable".into(), None)
    }
}

/// Moves one finished file to the recycle bin. It never deletes for good: where
/// the system has no bin, the file stays where it is and the caller says so.
pub(crate) fn recycle_file(
    path: &Path,
    nexus_data_dir: &Path,
    logger: &StructuredLogger,
) -> NexusResult<()> {
    let (available, _, dir) = resolve_platform_trash_info(nexus_data_dir);
    if !available {
        return Err(NexusError::Io(
            "This system has no recycle bin NEXUS can use, so the file was kept.".into(),
        ));
    }
    let Some(root) = dir else {
        #[cfg(target_os = "windows")]
        {
            let _com = WindowsComStaGuard::init();
            return windows_move_batch_to_recycle_bin(&[path.to_path_buf()], logger)
                .map_err(NexusError::Io);
        }
        #[cfg(not(target_os = "windows"))]
        {
            let _ = logger;
            return Err(NexusError::Io("The recycle bin was not found.".into()));
        }
    };
    let info = root.join("info");
    let has_info = info.is_dir();
    let files = if has_info { root.join("files") } else { root };
    let date = Local::now().format("%Y-%m-%dT%H:%M:%S").to_string();
    match move_item_to_directory_trash_fast(
        path,
        &files,
        has_info.then_some(info.as_path()),
        "nexus",
        1,
        &date,
    ) {
        Ok(_) => Ok(()),
        Err(MoveToDirOutcome::AlreadyAbsent) => {
            Err(NexusError::NotFound("The file is not there any more.".into()))
        }
        Err(MoveToDirOutcome::LockedOrDenied(m) | MoveToDirOutcome::Error(m)) => {
            Err(NexusError::Io(m))
        }
    }
}

enum MoveToDirOutcome {
    AlreadyAbsent,
    LockedOrDenied(String),
    Error(String),
}

/// System trash & NEXUS recycle-staging internals must NEVER be re-scanned as
/// cleanup findings. On Windows `resolve_platform_trash_info` cannot know the
/// per-drive `$Recycle.Bin` path, so without this guard a custom-root scan
/// re-lists every trashed file inside it — the user then trashes them again
/// (no-op inside the bin) and they "resurrect" after every scan. Staging
/// leftovers (cancel / crash mid-batch) would loop the same way via
/// `NEXUS_Recycle_Batches` / `.nexus_recycle_batches`.
fn is_internal_trash_or_staging_dir(path: &Path) -> bool {
    let Some(name) = path.file_name() else {
        return false;
    };
    let low = name.to_string_lossy().to_ascii_lowercase();
    matches!(
        low.as_str(),
        "$recycle.bin"
            | "system volume information"
            | "nexus_recycle_batches"
            | ".nexus_recycle_batches"
            | ".trash"
            | "lost+found"
    ) || low.starts_with(".trash-")
}

/// Removes recycle-batch staging containers older than `max_age` (cancel /
/// crash leftovers that would otherwise be re-found by scans forever).
/// Returns the number of containers purged. Recent containers are never
/// touched (they may be mid-operation).
fn purge_stale_recycle_batches(base: &Path, max_age: std::time::Duration) -> usize {
    purge_stale_recycle_batches_at(base, max_age, std::time::SystemTime::now())
}

fn purge_stale_recycle_batches_at(
    base: &Path,
    max_age: std::time::Duration,
    now: std::time::SystemTime,
) -> usize {
    let Ok(entries) = fs::read_dir(base) else {
        return 0;
    };
    let mut purged = 0usize;
    for entry in entries.flatten() {
        let p = entry.path();
        if !p.is_dir() {
            continue;
        }
        let stale = entry
            .metadata()
            .and_then(|m| m.modified())
            .ok()
            .and_then(|m| now.duration_since(m).ok())
            .map(|age| age >= max_age)
            .unwrap_or(false);
        if stale && fs::remove_dir_all(&p).is_ok() {
            purged += 1;
        }
    }
    purged
}

fn move_item_to_directory_trash_fast(
    canon_source: &Path,
    files_dir: &Path,
    info_dir_opt: Option<&Path>,
    batch_tag: &str,
    seq: usize,
    deletion_date: &str,
) -> Result<(String, Option<String>, bool), MoveToDirOutcome> {
    let orig_name = file_name_str(canon_source);
    let mut attempt = 0u32;
    loop {
        let candidate_name = if attempt == 0 {
            orig_name.clone()
        } else if attempt == 1 {
            format!("{}.{}_{}", orig_name, batch_tag, seq)
        } else {
            format!("{}.{}_{}_{}", orig_name, batch_tag, seq, attempt)
        };
        let dest_payload = files_dir.join(&candidate_name);
        if dest_payload.exists() {
            attempt += 1;
            if attempt > 64 {
                return Err(MoveToDirOutcome::Error(
                    "Unable to allocate unique Trash filename.".into(),
                ));
            }
            continue;
        }

        if let Some(idir) = info_dir_opt {
            let info_path = idir.join(format!("{}.trashinfo", candidate_name));
            let mut f = match OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&info_path)
            {
                Ok(file) => file,
                Err(_) => {
                    attempt += 1;
                    if attempt > 64 {
                        return Err(MoveToDirOutcome::Error(
                            "Unable to create recovery metadata file.".into(),
                        ));
                    }
                    continue;
                }
            };
            let encoded_orig = percent_encode_trash_path(canon_source);
            let info_body = format!(
                "[Trash Info]\nPath={}\nDeletionDate={}\n",
                encoded_orig, deletion_date
            );
            if f.write_all(info_body.as_bytes()).is_err() {
                let _ = fs::remove_file(&info_path);
                return Err(MoveToDirOutcome::Error(
                    "Could not write recovery metadata — original file kept intact.".into(),
                ));
            }
            drop(f);

            // Fast path: atomic same-filesystem rename (O(1) pointer move, zero byte copy!)
            match fs::rename(canon_source, &dest_payload) {
                Ok(()) => {
                    return Ok((
                        dest_payload.to_string_lossy().to_string(),
                        Some(info_path.to_string_lossy().to_string()),
                        true,
                    ));
                }
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                    let _ = fs::remove_file(&info_path);
                    return Err(MoveToDirOutcome::AlreadyAbsent);
                }
                Err(e) if e.kind() == std::io::ErrorKind::PermissionDenied => {
                    let _ = fs::remove_file(&info_path);
                    return Err(MoveToDirOutcome::LockedOrDenied(
                        "Skipped — item is currently locked or protected by OS permissions.".into(),
                    ));
                }
                Err(_) => {
                    if let Err(move_err) = move_path_preserving_bytes(canon_source, &dest_payload) {
                        let _ = fs::remove_file(&info_path);
                        return Err(MoveToDirOutcome::Error(format!(
                            "Could not move item to Trash (original file kept untouched): {}",
                            move_err
                        )));
                    }
                    return Ok((
                        dest_payload.to_string_lossy().to_string(),
                        Some(info_path.to_string_lossy().to_string()),
                        false,
                    ));
                }
            }
        } else {
            match fs::rename(canon_source, &dest_payload) {
                Ok(()) => {
                    return Ok((dest_payload.to_string_lossy().to_string(), None, true));
                }
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                    return Err(MoveToDirOutcome::AlreadyAbsent);
                }
                Err(e) if e.kind() == std::io::ErrorKind::PermissionDenied => {
                    return Err(MoveToDirOutcome::LockedOrDenied(
                        "Skipped — item is currently locked or protected by OS permissions.".into(),
                    ));
                }
                Err(_) => {
                    move_path_preserving_bytes(canon_source, &dest_payload).map_err(|e| {
                        MoveToDirOutcome::Error(format!(
                            "Could not move item to Trash (original file kept untouched): {}",
                            e
                        ))
                    })?;
                    return Ok((dest_payload.to_string_lossy().to_string(), None, false));
                }
            }
        }
    }
}

#[cfg(target_os = "windows")]
fn clear_windows_readonly_if_set(path: &Path) {
    if let Ok(meta) = fs::symlink_metadata(path) {
        let mut perms = meta.permissions();
        if perms.readonly() {
            perms.set_readonly(false);
            let _ = fs::set_permissions(path, perms);
        }
    }
}

#[cfg(target_os = "windows")]
fn windows_volume_root(path: &Path) -> Option<PathBuf> {
    if let Some(Component::Prefix(pref)) = path.components().next() {
        match pref.kind() {
            std::path::Prefix::Disk(d) | std::path::Prefix::VerbatimDisk(d) => {
                let ch = (d.to_ascii_uppercase()) as char;
                return Some(PathBuf::from(format!("{}:\\", ch)));
            }
            _ => {}
        }
    }
    None
}

#[cfg(target_os = "windows")]
#[allow(clippy::too_many_arguments)]
fn windows_move_slice_with_split(
    items: &[ValidatedTrashCandidate],
    batch_id: &str,
    started_iso: &str,
    logger: &StructuredLogger,
    moved_count: &mut usize,
    verified_count: &mut usize,
    failed_count: &mut usize,
    skipped_count: &mut usize,
    no_longer_present_count: &mut usize,
    reclaimed_bytes: &mut u64,
    records_with_sidecar: &mut Vec<(CleanerMovedRecord, Option<String>)>,
) {
    if items.is_empty() {
        return;
    }
    for vc in items {
        if vc.risk_tier.eq_ignore_ascii_case("GREEN") {
            clear_windows_readonly_if_set(&vc.canon_path);
        }
    }
    let paths: Vec<PathBuf> = items.iter().map(|c| c.canon_path.clone()).collect();
    let batch_res = windows_move_batch_to_recycle_bin(&paths, logger);

    if batch_res.is_ok() {
        let mut leftovers: Vec<ValidatedTrashCandidate> = Vec::new();
        for vc in items {
            if fs::symlink_metadata(&vc.canon_path).is_err() {
                *moved_count += 1;
                *verified_count += 1;
                *reclaimed_bytes = reclaimed_bytes.saturating_add(vc.actual_bytes);
                records_with_sidecar.push((
                    CleanerMovedRecord {
                        id: vc.rec_id.clone(),
                        batch_id: batch_id.to_string(),
                        item_name: vc.item_name.clone(),
                        original_path: vc.canon_path.to_string_lossy().to_string(),
                        trash_path: "WINDOWS_RECYCLE_BIN_NATIVE".into(),
                        is_dir: vc.is_dir,
                        size_bytes: vc.actual_bytes,
                        risk_tier: vc.risk_tier.clone(),
                        category: vc.category.clone(),
                        rule_id: vc.rule_id.clone(),
                        status: "trashed".into(),
                        item_state: "Verified".into(),
                        error_msg: None,
                        created_at: started_iso.to_string(),
                        restored_at: None,
                    },
                    None,
                ));
            } else {
                leftovers.push(ValidatedTrashCandidate {
                    rec_id: vc.rec_id.clone(),
                    item_name: vc.item_name.clone(),
                    canon_path: vc.canon_path.clone(),
                    is_dir: vc.is_dir,
                    actual_bytes: vc.actual_bytes,
                    risk_tier: vc.risk_tier.clone(),
                    category: vc.category.clone(),
                    rule_id: vc.rule_id.clone(),
                });
            }
        }
        if leftovers.is_empty() {
            return;
        }
        if leftovers.len() == items.len() && items.len() == 1 {
            let vc = &leftovers[0];
            *skipped_count += 1;
            records_with_sidecar.push((
                CleanerMovedRecord {
                    id: vc.rec_id.clone(),
                    batch_id: batch_id.to_string(),
                    item_name: vc.item_name.clone(),
                    original_path: vc.canon_path.to_string_lossy().to_string(),
                    trash_path: String::new(),
                    is_dir: vc.is_dir,
                    size_bytes: vc.actual_bytes,
                    risk_tier: vc.risk_tier.clone(),
                    category: vc.category.clone(),
                    rule_id: vc.rule_id.clone(),
                    status: "skipped".into(),
                    item_state: "InUseSkipped".into(),
                    error_msg: Some(
                        "Skipped — file is currently in use by a running application.".into(),
                    ),
                    created_at: started_iso.to_string(),
                    restored_at: None,
                },
                None,
            ));
            return;
        }
        let mid = leftovers.len() / 2;
        if mid == 0 {
            windows_move_slice_with_split(
                &leftovers,
                batch_id,
                started_iso,
                logger,
                moved_count,
                verified_count,
                failed_count,
                skipped_count,
                no_longer_present_count,
                reclaimed_bytes,
                records_with_sidecar,
            );
        } else {
            windows_move_slice_with_split(
                &leftovers[..mid],
                batch_id,
                started_iso,
                logger,
                moved_count,
                verified_count,
                failed_count,
                skipped_count,
                no_longer_present_count,
                reclaimed_bytes,
                records_with_sidecar,
            );
            windows_move_slice_with_split(
                &leftovers[mid..],
                batch_id,
                started_iso,
                logger,
                moved_count,
                verified_count,
                failed_count,
                skipped_count,
                no_longer_present_count,
                reclaimed_bytes,
                records_with_sidecar,
            );
        }
        return;
    }

    if items.len() == 1 {
        let vc = &items[0];
        if fs::symlink_metadata(&vc.canon_path).is_err() {
            *no_longer_present_count += 1;
            records_with_sidecar.push((
                CleanerMovedRecord {
                    id: vc.rec_id.clone(),
                    batch_id: batch_id.to_string(),
                    item_name: vc.item_name.clone(),
                    original_path: vc.canon_path.to_string_lossy().to_string(),
                    trash_path: String::new(),
                    is_dir: vc.is_dir,
                    size_bytes: vc.actual_bytes,
                    risk_tier: vc.risk_tier.clone(),
                    category: vc.category.clone(),
                    rule_id: vc.rule_id.clone(),
                    status: "no_longer_present".into(),
                    item_state: "NoLongerPresent".into(),
                    error_msg: Some("File was already removed from disk.".into()),
                    created_at: started_iso.to_string(),
                    restored_at: None,
                },
                None,
            ));
        } else {
            *skipped_count += 1;
            records_with_sidecar.push((
                CleanerMovedRecord {
                    id: vc.rec_id.clone(),
                    batch_id: batch_id.to_string(),
                    item_name: vc.item_name.clone(),
                    original_path: vc.canon_path.to_string_lossy().to_string(),
                    trash_path: String::new(),
                    is_dir: vc.is_dir,
                    size_bytes: vc.actual_bytes,
                    risk_tier: vc.risk_tier.clone(),
                    category: vc.category.clone(),
                    rule_id: vc.rule_id.clone(),
                    status: "skipped".into(),
                    item_state: "InUseSkipped".into(),
                    error_msg: Some(
                        batch_res
                            .err()
                            .unwrap_or_else(|| "Skipped — item is currently locked.".into()),
                    ),
                    created_at: started_iso.to_string(),
                    restored_at: None,
                },
                None,
            ));
        }
        return;
    }

    let mid = items.len() / 2;
    windows_move_slice_with_split(
        &items[..mid],
        batch_id,
        started_iso,
        logger,
        moved_count,
        verified_count,
        failed_count,
        skipped_count,
        no_longer_present_count,
        reclaimed_bytes,
        records_with_sidecar,
    );
    windows_move_slice_with_split(
        &items[mid..],
        batch_id,
        started_iso,
        logger,
        moved_count,
        verified_count,
        failed_count,
        skipped_count,
        no_longer_present_count,
        reclaimed_bytes,
        records_with_sidecar,
    );
}

#[cfg(target_os = "windows")]
#[allow(clippy::too_many_arguments)]
fn windows_execute_recycle_bin_fast(
    validated_batch: Vec<ValidatedTrashCandidate>,
    batch_id: &str,
    started_iso: &str,
    started_instant: &Instant,
    pre_processed: usize,
    validated_total: usize,
    cancel_flag: &AtomicBool,
    exec_progress: &Mutex<CleanerExecuteProgress>,
    logger: &StructuredLogger,
    moved_count: &mut usize,
    verified_count: &mut usize,
    failed_count: &mut usize,
    skipped_count: &mut usize,
    no_longer_present_count: &mut usize,
    reclaimed_bytes: &mut u64,
    records_with_sidecar: &mut Vec<(CleanerMovedRecord, Option<String>)>,
) {
    let mut by_volume: HashMap<Option<PathBuf>, Vec<ValidatedTrashCandidate>> = HashMap::new();
    for vc in validated_batch {
        let vol = windows_volume_root(&vc.canon_path);
        by_volume.entry(vol).or_default().push(vc);
    }

    let temp_dir = std::env::temp_dir();
    let temp_vol = windows_volume_root(&temp_dir);
    let stamp = Local::now().format("%Y%m%d_%H%M%S").to_string();
    let short_id: String = batch_id.chars().take(8).collect();
    let mut processed_so_far = 0usize;

    for (vol_opt, group) in by_volume {
        if cancel_flag.load(AtomicOrdering::Relaxed) {
            break;
        }

        // Fast bulk staging container on the SAME volume when moving > 24 items:
        // Renames all unlocked files in ~0.15s via instant NTFS metadata renames, writes RESTORE_MANIFEST.txt,
        // and calls SHFileOperationW(FO_DELETE | FOF_ALLOWUNDO) ONCE so Windows Recycle Bin completes in < 0.5s!
        if let Some(ref vol_root) = vol_opt {
            if group.len() > 24 {
                let stage_base = if temp_vol.as_ref() == Some(vol_root) {
                    temp_dir.join("NEXUS_Recycle_Batches")
                } else {
                    vol_root.join(".nexus_recycle_batches")
                };
                // Purge stale leftovers on this volume before creating a new container
                let _ = purge_stale_recycle_batches(&stage_base, std::time::Duration::from_secs(24 * 3600));
                let stage_container =
                    stage_base.join(format!("NEXUS_Cleanup_{}_{}", stamp, short_id));

                if fs::create_dir_all(&stage_container).is_ok() {
                    let mut created_dirs: HashSet<PathBuf> = HashSet::with_capacity(256);
                    let mut staged_ok: Vec<(ValidatedTrashCandidate, PathBuf)> =
                        Vec::with_capacity(group.len());
                    let mut manifest_lines = String::from(
                        "# NEXUS Reversible Cleanup Batch — Original File Paths\r\n",
                    );

                    for vc in group {
                        if cancel_flag.load(AtomicOrdering::Relaxed) {
                            break;
                        }
                        processed_so_far += 1;

                        let rel = vc
                            .canon_path
                            .strip_prefix(vol_root)
                            .unwrap_or(vc.canon_path.as_path());
                        let mut dest = stage_container.join(rel);
                        if dest.exists() {
                            dest = stage_container.join(format!(
                                "{}_{}",
                                processed_so_far, vc.item_name
                            ));
                        }
                        if let Some(pdir) = dest.parent() {
                            if !created_dirs.contains(pdir) {
                                let _ = fs::create_dir_all(pdir);
                                created_dirs.insert(pdir.to_path_buf());
                            }
                        }

                        let mut rename_res = fs::rename(&vc.canon_path, &dest);
                        if rename_res.is_err() && vc.risk_tier.eq_ignore_ascii_case("GREEN") {
                            clear_windows_readonly_if_set(&vc.canon_path);
                            rename_res = fs::rename(&vc.canon_path, &dest);
                        }

                        match rename_res {
                            Ok(()) => {
                                manifest_lines.push_str(&format!(
                                    "{}\r\n",
                                    vc.canon_path.to_string_lossy()
                                ));
                                staged_ok.push((vc, dest));
                            }
                            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                                *no_longer_present_count += 1;
                                records_with_sidecar.push((
                                    CleanerMovedRecord {
                                        id: vc.rec_id,
                                        batch_id: batch_id.to_string(),
                                        item_name: vc.item_name.clone(),
                                        original_path: vc.canon_path.to_string_lossy().to_string(),
                                        trash_path: String::new(),
                                        is_dir: vc.is_dir,
                                        size_bytes: vc.actual_bytes,
                                        risk_tier: vc.risk_tier,
                                        category: vc.category,
                                        rule_id: vc.rule_id,
                                        status: "no_longer_present".into(),
                                        item_state: "NoLongerPresent".into(),
                                        error_msg: Some(
                                            "File was already removed before cleanup completed."
                                                .into(),
                                        ),
                                        created_at: started_iso.to_string(),
                                        restored_at: None,
                                    },
                                    None,
                                ));
                            }
                            Err(_) => {
                                *skipped_count += 1;
                                records_with_sidecar.push((
                                    CleanerMovedRecord {
                                        id: vc.rec_id,
                                        batch_id: batch_id.to_string(),
                                        item_name: vc.item_name.clone(),
                                        original_path: vc.canon_path.to_string_lossy().to_string(),
                                        trash_path: String::new(),
                                        is_dir: vc.is_dir,
                                        size_bytes: vc.actual_bytes,
                                        risk_tier: vc.risk_tier,
                                        category: vc.category,
                                        rule_id: vc.rule_id,
                                        status: "skipped".into(),
                                        item_state: "InUseSkipped".into(),
                                        error_msg: Some(
                                            "Skipped — file is currently in use by a running application."
                                                .into(),
                                        ),
                                        created_at: started_iso.to_string(),
                                        restored_at: None,
                                    },
                                    None,
                                ));
                            }
                        }

                        if (processed_so_far & 63) == 0 || processed_so_far == validated_total {
                            if let Ok(mut ep) = exec_progress.lock() {
                                ep.processed_items = pre_processed + processed_so_far;
                                ep.moved_count = *moved_count + staged_ok.len();
                                ep.skipped_count = *skipped_count;
                                ep.failed_count = *failed_count;
                                ep.elapsed_ms = started_instant.elapsed().as_millis() as u64;
                                let frac = processed_so_far as f32 / (validated_total as f32);
                                ep.percent = (18.0 + frac * 68.0).min(86.0);
                            }
                        }
                    }

                    if staged_ok.is_empty() {
                        let _ = fs::remove_dir_all(&stage_container);
                        continue;
                    }

                    let _ = fs::write(
                        stage_container.join("RESTORE_MANIFEST.txt"),
                        manifest_lines.as_bytes(),
                    );
                    if let Ok(mut ep) = exec_progress.lock() {
                        ep.current_item = "Sending batch container to Windows Recycle Bin…".into();
                        ep.percent = 89.0;
                    }

                    let send_res = windows_move_batch_to_recycle_bin(
                        std::slice::from_ref(&stage_container),
                        logger,
                    );
                    if send_res.is_ok() && fs::symlink_metadata(&stage_container).is_err() {
                        for (vc, _) in staged_ok {
                            *moved_count += 1;
                            *verified_count += 1;
                            *reclaimed_bytes = reclaimed_bytes.saturating_add(vc.actual_bytes);
                            records_with_sidecar.push((
                                CleanerMovedRecord {
                                    id: vc.rec_id,
                                    batch_id: batch_id.to_string(),
                                    item_name: vc.item_name,
                                    original_path: vc.canon_path.to_string_lossy().to_string(),
                                    trash_path: "WINDOWS_RECYCLE_BIN_NATIVE".into(),
                                    is_dir: vc.is_dir,
                                    size_bytes: vc.actual_bytes,
                                    risk_tier: vc.risk_tier,
                                    category: vc.category,
                                    rule_id: vc.rule_id,
                                    status: "trashed".into(),
                                    item_state: "Verified".into(),
                                    error_msg: None,
                                    created_at: started_iso.to_string(),
                                    restored_at: None,
                                },
                                None,
                            ));
                        }
                        continue;
                    }

                    // Safety rollback if Recycle Bin rejected container: restore staged files to original paths and use chunked fallback
                    let mut fallback_items: Vec<ValidatedTrashCandidate> =
                        Vec::with_capacity(staged_ok.len());
                    let mut rollback_failures: usize = 0;
                    for (vc, staged_path) in staged_ok {
                        if fs::rename(&staged_path, &vc.canon_path).is_ok() {
                            fallback_items.push(vc);
                        } else {
                            // Restore failed: keep the staged copy alive (never delete it)
                            // and report the item as failed — silent data loss is not acceptable.
                            rollback_failures += 1;
                            *failed_count += 1;
                            logger.warn(
                                "cleaner.recycle.rollback",
                                &format!(
                                    "Rollback rename failed for '{}' — staged copy preserved at '{}'.",
                                    vc.item_name,
                                    staged_path.display()
                                ),
                            );
                        }
                    }
                    if rollback_failures == 0 {
                        let _ = fs::remove_dir_all(&stage_container);
                    } else {
                        logger.warn(
                            "cleaner.recycle.rollback",
                            &format!(
                                "Stage container '{}' kept for manual recovery ({rollback_failures} item(s) could not be restored).",
                                stage_container.display()
                            ),
                        );
                    }
                    for chunk in fallback_items.chunks(256) {
                        if cancel_flag.load(AtomicOrdering::Relaxed) {
                            break;
                        }
                        windows_move_slice_with_split(
                            chunk,
                            batch_id,
                            started_iso,
                            logger,
                            moved_count,
                            verified_count,
                            failed_count,
                            skipped_count,
                            no_longer_present_count,
                            reclaimed_bytes,
                            records_with_sidecar,
                        );
                    }
                    continue;
                }
            }
        }

        // Small selection (<= 24 items) or UNC/fallback: fast chunked SHFileOperationW with binary-split isolation
        for chunk in group.chunks(256) {
            if cancel_flag.load(AtomicOrdering::Relaxed) {
                break;
            }
            windows_move_slice_with_split(
                chunk,
                batch_id,
                started_iso,
                logger,
                moved_count,
                verified_count,
                failed_count,
                skipped_count,
                no_longer_present_count,
                reclaimed_bytes,
                records_with_sidecar,
            );
            processed_so_far += chunk.len();
            if let Ok(mut ep) = exec_progress.lock() {
                ep.processed_items = pre_processed + processed_so_far;
                ep.moved_count = *moved_count;
                ep.skipped_count = *skipped_count;
                ep.failed_count = *failed_count;
                ep.reclaimed_bytes = *reclaimed_bytes;
                ep.elapsed_ms = started_instant.elapsed().as_millis() as u64;
                let frac = processed_so_far as f32 / (validated_total as f32);
                ep.percent = (18.0 + frac * 72.0).min(90.0);
            }
        }
    }
}

#[cfg(target_os = "windows")]
struct WindowsComStaGuard {
    should_uninit: bool,
}

#[cfg(target_os = "windows")]
impl WindowsComStaGuard {
    fn init() -> Self {
        #[link(name = "ole32")]
        extern "system" {
            fn CoInitializeEx(pv_reserved: *const std::ffi::c_void, dw_co_init: u32) -> i32;
        }
        // COINIT_APARTMENTTHREADED (0x2) | COINIT_DISABLE_OLE1DDE (0x4) — required by MSDN for SHFileOperationW Recycle Bin Shell handler!
        let hr = unsafe { CoInitializeEx(std::ptr::null(), 0x2 | 0x4) };
        // S_OK == 0, S_FALSE == 1 both require balanced CoUninitialize()
        Self {
            should_uninit: hr == 0 || hr == 1,
        }
    }
}

#[cfg(target_os = "windows")]
impl Drop for WindowsComStaGuard {
    fn drop(&mut self) {
        if self.should_uninit {
            #[link(name = "ole32")]
            extern "system" {
                fn CoUninitialize();
            }
            unsafe {
                CoUninitialize();
            }
        }
    }
}

#[cfg(target_os = "windows")]
fn windows_move_batch_to_recycle_bin(
    paths: &[PathBuf],
    logger: &StructuredLogger,
) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;

    if paths.is_empty() {
        return Ok(());
    }

    #[repr(C)]
    struct SHFILEOPSTRUCTW {
        hwnd: isize,
        w_func: u32,
        p_from: *const u16,
        p_to: *const u16,
        f_flags: u16,
        f_any_operations_aborted: i32,
        h_name_mappings: isize,
        lpsz_progress_title: *const u16,
    }

    #[link(name = "shell32")]
    extern "system" {
        fn SHFileOperationW(lp_file_op: *mut SHFILEOPSTRUCTW) -> i32;
    }

    const FO_DELETE: u32 = 0x0003;
    const FOF_SILENT: u16 = 0x0004;
    const FOF_NOCONFIRMATION: u16 = 0x0010;
    const FOF_ALLOWUNDO: u16 = 0x0040;
    const FOF_NOERRORUI: u16 = 0x0400;

    // Build single-NUL-separated, double-NUL-terminated standard Win32 backslash path list
    let mut wide_list: Vec<u16> = Vec::with_capacity(paths.len() * 64 + 2);
    for p in paths {
        let stripped = strip_win_verbatim_prefix(p);
        let mut s = stripped.to_string_lossy().replace('/', "\\");
        if s.len() > 3 && s.ends_with('\\') {
            s.pop();
        }
        wide_list.extend(std::ffi::OsStr::new(&s).encode_wide());
        wide_list.push(0);
    }
    wide_list.push(0);

    let mut op = SHFILEOPSTRUCTW {
        hwnd: 0,
        w_func: FO_DELETE,
        p_from: wide_list.as_ptr(),
        p_to: std::ptr::null(),
        f_flags: FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_NOERRORUI | FOF_SILENT,
        f_any_operations_aborted: 0,
        h_name_mappings: 0,
        lpsz_progress_title: std::ptr::null(),
    };

    let code = unsafe { SHFileOperationW(&mut op as *mut SHFILEOPSTRUCTW) };
    if code != 0 || op.f_any_operations_aborted != 0 {
        logger.warn(
            "system_cleaner",
            &format!(
                "Windows Recycle Bin batch op returned code={} aborted={} for {} item(s)",
                code,
                op.f_any_operations_aborted,
                paths.len()
            ),
        );
        let friendly = match code {
            0x20 => "File is currently open in another application — close the program and retry.",
            0x05 | 0x78 => "Permission denied by Windows — administrator or file-owner access is required.",
            0x7C => "Path could not be resolved by Windows Recycle Bin.",
            _ => "Windows Recycle Bin could not move this item (it may be locked by a running process or protected). Original file was preserved untouched.",
        };
        return Err(friendly.into());
    }
    Ok(())
}

fn move_path_preserving_bytes(src: &Path, dst: &Path) -> NexusResult<()> {
    if fs::rename(src, dst).is_ok() {
        return Ok(());
    }

    let meta = fs::symlink_metadata(src)?;
    if is_symlink_or_reparse(&meta) {
        return Err(NexusError::Validation(
            "Refusing cross-device move of symbolic link.".into(),
        ));
    }
    if meta.is_file() {
        let cancel_never = AtomicBool::new(false);
        let src_hash = hash_file_full_sha256(src, &cancel_never)?;
        if let Err(e) = fs::copy(src, dst) {
            let _ = fs::remove_file(dst);
            return Err(NexusError::Io(e.to_string()));
        }
        let dst_hash = match hash_file_full_sha256(dst, &cancel_never) {
            Ok(h) => h,
            Err(e) => {
                let _ = fs::remove_file(dst);
                return Err(e);
            }
        };
        if src_hash != dst_hash {
            let _ = fs::remove_file(dst);
            return Err(NexusError::Internal(
                "Cross-device Trash copy SHA-256 verification failed — original preserved untouched."
                    .into(),
            ));
        }
        fs::remove_file(src)?;
        Ok(())
    } else {
        Err(NexusError::Validation(
            "Cross-mount directory Trash move requires same-volume Trash.".into(),
        ))
    }
}

fn percent_encode_trash_path(p: &Path) -> String {
    let raw = p.to_string_lossy();
    let mut out = String::with_capacity(raw.len() + 8);
    for b in raw.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'/' | b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{:02X}", b));
        }
    }
    out
}

fn snapshot_open_process_files() -> HashSet<PathBuf> {
    #[allow(unused_mut)]
    let mut open_set: HashSet<PathBuf> = HashSet::new();
    #[cfg(target_os = "linux")]
    {
        if let Ok(proc_rd) = fs::read_dir("/proc") {
            for ent in proc_rd.flatten() {
                let fname = ent.file_name();
                let s = fname.to_string_lossy();
                if !s.bytes().all(|b| b.is_ascii_digit()) {
                    continue;
                }
                let fd_dir = ent.path().join("fd");
                if let Ok(fds) = fs::read_dir(fd_dir) {
                    for fd_ent in fds.flatten().take(256) {
                        if let Ok(target) = fs::read_link(fd_ent.path()) {
                            if target.is_absolute() {
                                open_set.insert(target);
                            }
                        }
                    }
                }
            }
        }
    }
    open_set
}

fn is_file_open_or_locked(path: &Path, open_paths: &HashSet<PathBuf>) -> bool {
    if !open_paths.is_empty() {
        if open_paths.contains(path) {
            return true;
        }
        if let Ok(canon) = path.canonicalize() {
            if open_paths.contains(&canon) {
                return true;
            }
        }
    }
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::ffi::OsStrExt;
        #[link(name = "kernel32")]
        extern "system" {
            fn CreateFileW(
                lp_file_name: *const u16,
                dw_desired_access: u32,
                dw_share_mode: u32,
                lp_security_attributes: *const std::ffi::c_void,
                dw_creation_disposition: u32,
                dw_flags_and_attributes: u32,
                h_template_file: isize,
            ) -> isize;
            fn CloseHandle(h_object: isize) -> i32;
        }
        // Probe with DELETE | FILE_READ_ATTRIBUTES (0x00010080) and FILE_SHARE_READ | WRITE | DELETE (0x07):
        // - Zero file-content read -> Windows Defender MpFilter never scans file contents!
        // - Respects FILE_SHARE_DELETE so browser cache files opened with delete-sharing can be moved cleanly,
        //   while genuinely locked files (without FILE_SHARE_DELETE) return ERROR_SHARING_VIOLATION (32)!
        const PROBE_ACCESS: u32 = 0x0001_0080;
        const SHARE_ALL: u32 = 0x0000_0007;
        const OPEN_EXISTING: u32 = 3;
        const FLAGS_REPARSE_SAFE: u32 = 0x0020_0080;
        const INVALID_HANDLE_VALUE: isize = -1;

        let mut wide: Vec<u16> = path.as_os_str().encode_wide().collect();
        wide.push(0);
        let handle = unsafe {
            CreateFileW(
                wide.as_ptr(),
                PROBE_ACCESS,
                SHARE_ALL,
                std::ptr::null(),
                OPEN_EXISTING,
                FLAGS_REPARSE_SAFE,
                0,
            )
        };
        if handle == INVALID_HANDLE_VALUE {
            if let Some(32 | 33) = std::io::Error::last_os_error().raw_os_error() {
                return true;
            }
        } else {
            unsafe {
                CloseHandle(handle);
            }
        }
    }
    false
}

/// r34: max worker threads for duplicate hashing — bounded so a huge
/// duplicate set never oversubscribes the machine (I/O + SHA-256 bound).
fn dup_hash_workers() -> usize {
    crate::converter::bounded_worker_count(4)
}

/// r34: bounded parallel map that PRESERVES INPUT ORDER and always returns
/// exactly `items.len()` aligned results (None = failure or cancelled).
/// Chunks the input across at most `max_workers` scoped threads.
fn parallel_map_bounded<I, T, F>(items: Vec<I>, cancel: &AtomicBool, max_workers: usize, f: F) -> Vec<Option<T>>
where
    I: Send + Sync,
    T: Send,
    F: Fn(&I) -> Option<T> + Sync,
{
    let n = items.len();
    if n == 0 {
        return Vec::new();
    }
    // r34: for small batches a scoped-thread pool costs more (spawn overhead)
    // than it saves — take the sequential path, same aligned semantics.
    if n < 8 || max_workers <= 1 {
        let mut out = Vec::with_capacity(n);
        for item in &items {
            if cancel.load(AtomicOrdering::Relaxed) {
                out.push(None);
                continue;
            }
            out.push(f(item));
        }
        return out;
    }
    let workers = max_workers.max(1).min(n);
    let chunk = n.div_ceil(workers);
    let n_chunks = n.div_ceil(chunk);
    let mut slots: Vec<Option<Vec<Option<T>>>> = (0..n_chunks).map(|_| None).collect();

    std::thread::scope(|scope| {
        let fref = &f;
        let mut handles = Vec::with_capacity(n_chunks);
        for (ci, start) in (0..n).step_by(chunk).enumerate() {
            let end = (start + chunk).min(n);
            let slice = &items[start..end];
            handles.push((ci, scope.spawn(move || {
                let mut out: Vec<Option<T>> = Vec::with_capacity(slice.len());
                for item in slice {
                    if cancel.load(AtomicOrdering::Relaxed) {
                        out.push(None);
                        continue;
                    }
                    out.push(fref(item));
                }
                (ci, out)
            })));
        }
        for (_ci, handle) in handles {
            if let Ok((c, out)) = handle.join() {
                slots[c] = Some(out);
            }
        }
    });

    let mut flat = Vec::with_capacity(n);
    for slot in slots {
        if let Some(part) = slot {
            flat.extend(part);
        }
    }
    while flat.len() < n {
        flat.push(None);
    }
    flat
}

fn hash_file_edges(path: &Path, total_len: u64) -> NexusResult<[u8; 32]> {
    let mut f = File::open(path)?;
    let mut hasher = Sha256::new();
    hasher.update(total_len.to_le_bytes());
    let mut buf = [0u8; 8192];
    let n1 = f.read(&mut buf)?;
    hasher.update(&buf[..n1]);
    if total_len > 16384 {
        f.seek(SeekFrom::End(-8192))?;
        let n2 = f.read(&mut buf)?;
        hasher.update(&buf[..n2]);
    }
    let digest = hasher.finalize();
    let mut arr = [0u8; 32];
    arr.copy_from_slice(&digest);
    Ok(arr)
}

fn hash_file_full_sha256(path: &Path, cancel_flag: &AtomicBool) -> NexusResult<String> {
    let mut f = File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; 64 * 1024];
    loop {
        if cancel_flag.load(AtomicOrdering::Relaxed) {
            return Err(NexusError::Cancelled);
        }
        let n = f.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hex::encode(hasher.finalize()))
}

fn physical_allocated_bytes(path: &Path, meta: &Metadata) -> u64 {
    #[cfg(unix)]
    {
        let _ = path;
        use std::os::unix::fs::MetadataExt;
        let blk_bytes = meta.blocks().saturating_mul(512);
        if blk_bytes > 0 || meta.len() == 0 {
            return blk_bytes;
        }
    }
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::ffi::OsStrExt;
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_SPARSE_FILE: u32 = 0x0200;
        const FILE_ATTRIBUTE_COMPRESSED: u32 = 0x0800;
        if (meta.file_attributes() & (FILE_ATTRIBUTE_SPARSE_FILE | FILE_ATTRIBUTE_COMPRESSED)) != 0
        {
            #[link(name = "kernel32")]
            extern "system" {
                fn GetCompressedFileSizeW(
                    lp_file_name: *const u16,
                    lp_file_size_high: *mut u32,
                ) -> u32;
            }
            let mut wide: Vec<u16> = path.as_os_str().encode_wide().collect();
            wide.push(0);
            let mut high = 0u32;
            let low = unsafe { GetCompressedFileSizeW(wide.as_ptr(), &mut high) };
            if low != 0xFFFF_FFFF || std::io::Error::last_os_error().raw_os_error() == Some(0) {
                return ((high as u64) << 32) | (low as u64);
            }
        }
    }
    #[cfg(not(any(unix, target_os = "windows")))]
    let _ = path;

    let len = meta.len();
    if len == 0 {
        0
    } else {
        ((len + 4095) / 4096) * 4096
    }
}

fn hardlink_identity(path: &Path, meta: &Metadata) -> Option<(u64, u64)> {
    #[cfg(unix)]
    {
        let _ = path;
        use std::os::unix::fs::MetadataExt;
        if meta.nlink() > 1 {
            return Some((meta.dev(), meta.ino()));
        }
        None
    }
    #[cfg(target_os = "windows")]
    {
        let _ = meta;
        use std::os::windows::ffi::OsStrExt;

        #[repr(C)]
        struct FILETIME {
            low: u32,
            high: u32,
        }

        #[repr(C)]
        struct BY_HANDLE_FILE_INFORMATION {
            dw_file_attributes: u32,
            ft_creation_time: FILETIME,
            ft_last_access_time: FILETIME,
            ft_last_write_time: FILETIME,
            dw_volume_serial_number: u32,
            n_file_size_high: u32,
            n_file_size_low: u32,
            n_number_of_links: u32,
            n_file_index_high: u32,
            n_file_index_low: u32,
        }

        #[link(name = "kernel32")]
        extern "system" {
            fn CreateFileW(
                lp_file_name: *const u16,
                dw_desired_access: u32,
                dw_share_mode: u32,
                lp_security_attributes: *const std::ffi::c_void,
                dw_creation_disposition: u32,
                dw_flags_and_attributes: u32,
                h_template_file: isize,
            ) -> isize;
            fn GetFileInformationByHandle(
                h_file: isize,
                lp_file_information: *mut BY_HANDLE_FILE_INFORMATION,
            ) -> i32;
            fn CloseHandle(h_object: isize) -> i32;
        }

        // Open with 0 desired access (metadata-only, zero AV trigger!) and full share mode (7)
        let mut wide: Vec<u16> = path.as_os_str().encode_wide().collect();
        wide.push(0);
        let h = unsafe {
            CreateFileW(
                wide.as_ptr(),
                0x80, // FILE_READ_ATTRIBUTES
                0x07, // FILE_SHARE_READ | WRITE | DELETE
                std::ptr::null(),
                3,          // OPEN_EXISTING
                0x00200080, // FILE_FLAG_OPEN_REPARSE_POINT | NORMAL
                0,
            )
        };
        if h == -1 {
            return None;
        }
        let mut info = BY_HANDLE_FILE_INFORMATION {
            dw_file_attributes: 0,
            ft_creation_time: FILETIME { low: 0, high: 0 },
            ft_last_access_time: FILETIME { low: 0, high: 0 },
            ft_last_write_time: FILETIME { low: 0, high: 0 },
            dw_volume_serial_number: 0,
            n_file_size_high: 0,
            n_file_size_low: 0,
            n_number_of_links: 0,
            n_file_index_high: 0,
            n_file_index_low: 0,
        };
        let ok = unsafe { GetFileInformationByHandle(h, &mut info) };
        unsafe {
            CloseHandle(h);
        }
        if ok != 0 && info.n_number_of_links > 1 {
            let idx = ((info.n_file_index_high as u64) << 32) | (info.n_file_index_low as u64);
            return Some((info.dw_volume_serial_number as u64, idx));
        }
        None
    }
    #[cfg(not(any(unix, target_os = "windows")))]
    {
        let _ = (path, meta);
        None
    }
}

fn metadata_modified_ms(meta: &Metadata) -> u64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn unix_ms_to_iso(ms: u64) -> String {
    chrono::DateTime::<Utc>::from_timestamp_millis(ms as i64)
        .map(|dt| dt.to_rfc3339())
        .unwrap_or_else(|| Utc::now().to_rfc3339())
}

fn file_name_str(p: &Path) -> String {
    p.file_name()
        .and_then(|s| s.to_str())
        .map(String::from)
        .unwrap_or_else(|| p.to_string_lossy().to_string())
}

fn normalize_slashes(p: &Path) -> String {
    p.to_string_lossy().replace('\\', "/")
}

fn is_hidden_path_or_meta(p: &Path, meta: Option<&Metadata>) -> bool {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_HIDDEN: u32 = 0x0002;
        if let Some(m) = meta {
            if (m.file_attributes() & FILE_ATTRIBUTE_HIDDEN) != 0 {
                return true;
            }
        }
    }
    #[cfg(not(target_os = "windows"))]
    let _ = meta;

    p.components().any(|c| {
        c.as_os_str()
            .to_str()
            .map(|s| s.starts_with('.') && s.len() > 1)
            .unwrap_or(false)
    })
}

fn top_rollup_folder(root: &Path, file_path: &Path) -> Option<PathBuf> {
    let rel = file_path.strip_prefix(root).ok()?;
    let mut comps = rel.components();
    let first = comps.next()?;
    if comps.next().is_some() {
        Some(root.join(first.as_os_str()))
    } else {
        Some(root.to_path_buf())
    }
}

fn nearest_hidden_dir(root: &Path, file_path: &Path) -> Option<PathBuf> {
    let rel = file_path.strip_prefix(root).ok()?;
    let mut acc = root.to_path_buf();
    for comp in rel.components() {
        let s = comp.as_os_str().to_str().unwrap_or("");
        let next = acc.join(comp.as_os_str());
        if next == file_path {
            break;
        }
        if s.starts_with('.') && s.len() > 1 {
            return Some(next);
        }
        acc = next;
    }
    if is_hidden_path_or_meta(root, None) {
        Some(root.to_path_buf())
    } else {
        None
    }
}

fn classify_file_type_group(p: &Path) -> String {
    let ext = p
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    match ext.as_str() {
        "mp4" | "mkv" | "mov" | "webm" | "avi" | "flv" | "m4v" => "Videos".into(),
        "mp3" | "wav" | "flac" | "m4a" | "ogg" | "aac" | "opus" => "Audio".into(),
        "png" | "jpg" | "jpeg" | "webp" | "gif" | "bmp" | "svg" | "tiff" | "ico" | "psd" => {
            "Images & Graphics".into()
        }
        "zip" | "7z" | "rar" | "tar" | "gz" | "tgz" | "xz" | "iso" | "exe" | "msi" | "dmg"
        | "deb" | "rpm" => "Archives & Installers".into(),
        "pdf" | "doc" | "docx" | "xls" | "xlsx" | "ppt" | "pptx" | "txt" | "md" | "csv" => {
            "Documents".into()
        }
        "rs" | "ts" | "tsx" | "js" | "py" | "go" | "c" | "cpp" | "h" | "json" | "toml"
        | "yaml" | "yml" | "wasm" | "rlib" | "o" => "Code & Build Artifacts".into(),
        "tmp" | "temp" | "cache" | "dmp" | "log" | "part" => "Temp, Logs & Dumps".into(),
        "db" | "sqlite" | "sqlite3" | "wal" => "Databases".into(),
        _ => "Other Files".into(),
    }
}

fn collect_drive_snapshots() -> Vec<DriveSpaceSnapshot> {
    let mut out = Vec::new();
    #[cfg(not(target_os = "windows"))]
    {
        let disks = Disks::new_with_refreshed_list();
        let mut seen = HashSet::new();
        for d in disks.list() {
            let total = d.total_space();
            if total == 0 {
                continue;
            }
            let mp = d.mount_point().to_string_lossy().to_string();
            if !seen.insert((mp.clone(), total)) {
                continue;
            }
            let avail = d.available_space();
            let used = total.saturating_sub(avail);
            let pct = ((used as f64 / total as f64) * 1000.0).round() / 10.0;
            out.push(DriveSpaceSnapshot {
                mount_point: mp,
                fs_type: d.file_system().to_string_lossy().to_string(),
                total_bytes: total,
                used_bytes: used,
                available_bytes: avail,
                used_pct: pct,
            });
        }
    }
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::ffi::OsStrExt;
        #[link(name = "kernel32")]
        extern "system" {
            fn GetLogicalDrives() -> u32;
            fn GetDiskFreeSpaceExW(
                lp_directory_name: *const u16,
                lp_free_bytes_available: *mut u64,
                lp_total_number_of_bytes: *mut u64,
                lp_total_number_of_free_bytes: *mut u64,
            ) -> i32;
        }
        let mask = unsafe { GetLogicalDrives() };
        for bit in 0..26u32 {
            if (mask & (1 << bit)) == 0 {
                continue;
            }
            let letter = (b'A' + bit as u8) as char;
            let root = format!("{}:\\", letter);
            let mut wide: Vec<u16> = std::ffi::OsStr::new(&root).encode_wide().collect();
            wide.push(0);
            let mut avail = 0u64;
            let mut total = 0u64;
            let mut free = 0u64;
            let ok =
                unsafe { GetDiskFreeSpaceExW(wide.as_ptr(), &mut avail, &mut total, &mut free) };
            if ok != 0 && total > 0 {
                let used = total.saturating_sub(free);
                out.push(DriveSpaceSnapshot {
                    mount_point: root,
                    fs_type: "NTFS".into(),
                    total_bytes: total,
                    used_bytes: used,
                    available_bytes: avail,
                    used_pct: ((used as f64 / total as f64) * 1000.0).round() / 10.0,
                });
            }
        }
    }
    out
}

// ============================================================================
// COMPREHENSIVE SECURITY, ACCOUNTING, RECONCILIATION & 1,499-BATCH TEST SUITE
// ============================================================================

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    fn make_test_cleaner() -> (TempDir, CleanerManager, PathBuf) {
        let tmp = TempDir::new().expect("tempdir");
        let data_dir = tmp.path().join("nexus_data");
        fs::create_dir_all(&data_dir).unwrap();
        let db = Database::open(&data_dir.join("nexus.db")).unwrap();
        let logger = StructuredLogger::new();
        let trash_dir = tmp.path().join("isolated_trash");
        fs::create_dir_all(trash_dir.join("files")).unwrap();
        fs::create_dir_all(trash_dir.join("info")).unwrap();
        (tmp, CleanerManager::new(db, logger, data_dir), trash_dir)
    }

    #[test]
    fn test_protected_os_roots_false_green_prevention_and_clean_labels() {
        assert!(is_critical_os_root(Path::new("/")));
        assert!(is_critical_os_root(Path::new("/etc/passwd")));
        assert!(is_critical_os_root(Path::new("/usr/bin")));
        assert!(is_critical_os_root(Path::new("C:\\Windows\\System32")));
        assert!(is_critical_os_root(Path::new("C:\\Program Files\\App")));

        let (tmp, mgr, trash_dir) = make_test_cleaner();
        std::env::set_var("NEXUS_TRASH_DIR", &trash_dir);

        let ws = tmp.path().join("user_workspace");
        fs::create_dir_all(ws.join(".git").join("objects")).unwrap();
        fs::write(ws.join(".git").join("HEAD"), b"ref: refs/heads/main\n").unwrap();
        fs::write(ws.join(".env"), b"SECRET_KEY=do_not_touch\n").unwrap();
        fs::write(ws.join("accounts.sqlite"), b"SQLite format 3\0").unwrap();
        fs::write(ws.join("Q4_temp_financial_model.xlsx"), vec![b'A'; 4096]).unwrap();
        fs::write(ws.join("cache_architecture_design.md"), vec![b'B'; 4096]).unwrap();

        let chrome_prof = ws.join("Google/Chrome/User Data/Default");
        fs::create_dir_all(chrome_prof.join("Cache/Cache_Data")).unwrap();
        fs::write(chrome_prof.join("Cache/Cache_Data/f_0001a"), vec![b'C'; 16384]).unwrap();
        fs::write(chrome_prof.join("Cookies"), vec![b'S'; 8192]).unwrap();

        let report = mgr
            .run_scan_blocking(CleanerScanRequest {
                custom_roots: vec![ws.to_string_lossy().to_string()],
                include_system_temp_and_caches: false,
                include_downloads_review: false,
                include_duplicates: false,
                min_large_file_mb: Some(50),
            })
            .unwrap();

        // Ensure zero raw Win32 FFI symbols leak into UI-facing labels
        assert!(!report.trash_backend_label.contains("SHFileOperationW"));
        assert!(!report.trash_backend_label.contains("FOF_ALLOWUNDO"));

        assert!(!report
            .candidates
            .iter()
            .any(|c| c.name.contains("Q4_temp_financial_model") && c.risk_tier == "GREEN"));
        assert!(!report
            .candidates
            .iter()
            .any(|c| c.name.contains("cache_architecture_design") && c.risk_tier == "GREEN"));

        for protected_name in [".git", ".env", "accounts.sqlite", "Cookies"] {
            let item = report
                .candidates
                .iter()
                .find(|c| c.name == protected_name)
                .unwrap_or_else(|| panic!("Expected {} in RED guard list", protected_name));
            assert_eq!(item.risk_tier, "RED");
            assert!(!item.eligible_for_selection);
        }

        let cache_item = report
            .candidates
            .iter()
            .find(|c| c.name == "f_0001a")
            .expect("Chrome Cache_Data entry must be identified");
        assert_eq!(cache_item.risk_tier, "GREEN");
        assert_eq!(cache_item.logical_bytes, 16384);
    }

    #[test]
    fn test_symlink_guard_zero_double_counting_duplicates_toctou_and_trash_restore() {
        let (tmp, mgr, trash_dir) = make_test_cleaner();
        std::env::set_var("NEXUS_TRASH_DIR", &trash_dir);

        let (kept, pruned) = prune_nested_descendant_paths(&[
            "/home/u/cache".into(),
            "/home/u/cache/sub/entry.bin".into(),
            "/home/u/cache".into(),
        ]);
        assert_eq!(kept, vec!["/home/u/cache".to_string()]);
        assert_eq!(pruned, vec!["/home/u/cache/sub/entry.bin".to_string()]);

        let outside_secret = tmp.path().join("outside_secret_vault.txt");
        fs::write(&outside_secret, b"DO NOT DELETE OUTSIDE TARGET").unwrap();

        let scan_root = tmp.path().join("scan_box");
        let cache_dir = scan_root.join(".npm/_cacache/content-v2");
        fs::create_dir_all(&cache_dir).unwrap();
        let cache_file = cache_dir.join("tarball_cache.bin");
        fs::write(&cache_file, vec![0x5Au8; 65_536]).unwrap();

        let dup_payload = vec![0xA5u8; 49_152];
        let dup_a = scan_root.join("report_original.pdf");
        let dup_b = scan_root.join("report_copy_1.pdf");
        fs::write(&dup_a, &dup_payload).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(15));
        fs::write(&dup_b, &dup_payload).unwrap();

        #[cfg(unix)]
        {
            let sym_path = scan_root.join("sneaky_symlink.tmp");
            std::os::unix::fs::symlink(&outside_secret, &sym_path).unwrap();
            let hl_path = cache_dir.join("tarball_cache_hardlink.bin");
            fs::hard_link(&cache_file, &hl_path).unwrap();
        }

        let report = mgr
            .run_scan_blocking(CleanerScanRequest {
                custom_roots: vec![scan_root.to_string_lossy().to_string()],
                include_system_temp_and_caches: false,
                include_downloads_review: false,
                include_duplicates: true,
                min_large_file_mb: Some(100),
            })
            .unwrap();

        assert_eq!(report.safe_green_reclaimable_bytes, 65_536);
        assert_eq!(report.duplicate_groups.len(), 1);
        assert_eq!(report.duplicate_reclaimable_bytes, 49_152);
        assert!(report.duplicate_groups[0].files[0].keep_primary);
        assert!(!report.duplicate_groups[0].files[1].keep_primary);

        #[cfg(unix)]
        {
            assert_eq!(report.symlinks_skipped, 1);
            let sym_exec = mgr
                .execute_trash_cleanup(CleanerExecuteRequest {
                    confirmed_by_user: true,
                    allow_yellow_items: true,
                    operation_id: None,
                    items: vec![CleanerExecuteItemInput {
                        path: scan_root.join("sneaky_symlink.tmp").to_string_lossy().to_string(),
                        expected_size_bytes: 0,
                        expected_modified_unix_ms: 0,
                        risk_tier: "GREEN".into(),
                        category: "system_temp".into(),
                        rule_id: "TEST".into(),
                    }],
                })
                .unwrap();
            assert_eq!(sym_exec.moved_count, 0);
            assert_eq!(sym_exec.skipped_count, 1);
            assert!(outside_secret.exists());
        }

        let dup_b_cand = report
            .candidates
            .iter()
            .find(|c| c.name == "report_copy_1.pdf")
            .expect("duplicate candidate");
        fs::write(&dup_b, b"USER APPENDED NEW WORK AFTER SCAN").unwrap();

        let toctou_exec = mgr
            .execute_trash_cleanup(CleanerExecuteRequest {
                confirmed_by_user: true,
                allow_yellow_items: true,
                operation_id: None,
                items: vec![CleanerExecuteItemInput {
                    path: dup_b_cand.path.clone(),
                    expected_size_bytes: dup_b_cand.logical_bytes,
                    expected_modified_unix_ms: dup_b_cand.modified_unix_ms,
                    risk_tier: "YELLOW".into(),
                    category: "duplicates".into(),
                    rule_id: dup_b_cand.rule_id.clone(),
                }],
            })
            .unwrap();
        assert_eq!(toctou_exec.moved_count, 0);
        assert!(toctou_exec.records[0]
            .error_msg
            .as_deref()
            .unwrap_or("")
            .contains("TOCTOU Guard"));
        assert!(dup_b.exists());

        let green_cand = report
            .candidates
            .iter()
            .find(|c| c.name == "tarball_cache.bin")
            .expect("green cache candidate");
        let clean_exec = mgr
            .execute_trash_cleanup(CleanerExecuteRequest {
                confirmed_by_user: true,
                allow_yellow_items: false,
                operation_id: Some("op-single-green-1".into()),
                items: vec![CleanerExecuteItemInput {
                    path: green_cand.path.clone(),
                    expected_size_bytes: green_cand.logical_bytes,
                    expected_modified_unix_ms: green_cand.modified_unix_ms,
                    risk_tier: "GREEN".into(),
                    category: green_cand.category.clone(),
                    rule_id: green_cand.rule_id.clone(),
                }],
            })
            .unwrap();
        assert_eq!(clean_exec.moved_count, 1);
        assert_eq!(clean_exec.verified_count, 1);
        assert!(!cache_file.exists());

        // Reconciled report must immediately omit `tarball_cache.bin`!
        let reconciled = clean_exec.updated_report.as_ref().expect("reconciled report");
        assert!(!reconciled
            .candidates
            .iter()
            .any(|c| c.name == "tarball_cache.bin"));

        let moved_rec = &clean_exec.records[0];
        let restored = mgr.restore_item(&moved_rec.id).unwrap();
        assert_eq!(restored.status, "restored");
        assert!(cache_file.exists());
        assert_eq!(fs::metadata(&cache_file).unwrap().len(), 65_536);
    }

    #[test]
    fn test_open_in_use_file_blocking_path_traversal_and_cancel() {
        let (tmp, mgr, trash_dir) = make_test_cleaner();
        std::env::set_var("NEXUS_TRASH_DIR", &trash_dir);

        let cache_dir = tmp.path().join("app_box/.cache/thumbnails");
        fs::create_dir_all(&cache_dir).unwrap();
        let active_file = cache_dir.join("live_open_thumb.png");
        fs::write(&active_file, vec![0x77u8; 8192]).unwrap();

        let _open_handle = File::open(&active_file).unwrap();

        #[cfg(target_os = "linux")]
        {
            let rep = mgr
                .run_scan_blocking(CleanerScanRequest {
                    custom_roots: vec![cache_dir.to_string_lossy().to_string()],
                    include_system_temp_and_caches: false,
                    include_downloads_review: false,
                    include_duplicates: false,
                    min_large_file_mb: None,
                })
                .unwrap();
            let found = rep
                .candidates
                .iter()
                .find(|c| c.name == "live_open_thumb.png")
                .expect("open file must be classified");
            assert!(found.in_use);
            assert_eq!(found.risk_tier, "RED");
            assert!(!found.eligible_for_selection);
        }

        let trav = mgr
            .execute_trash_cleanup(CleanerExecuteRequest {
                confirmed_by_user: true,
                allow_yellow_items: true,
                operation_id: None,
                items: vec![CleanerExecuteItemInput {
                    path: format!("{}/../../outside.txt", cache_dir.display()),
                    expected_size_bytes: 10,
                    expected_modified_unix_ms: 0,
                    risk_tier: "GREEN".into(),
                    category: "system_temp".into(),
                    rule_id: "TEST".into(),
                }],
            })
            .unwrap();
        assert_eq!(trav.moved_count, 0);
        assert!(trav.records[0]
            .error_msg
            .as_deref()
            .unwrap_or("")
            .contains(".."));
    }

    #[test]
    fn test_large_1499_item_batch_scan_reconcile_idempotency_and_partial_failure() {
        let (tmp, mgr, trash_dir) = make_test_cleaner();
        std::env::set_var("NEXUS_TRASH_DIR", &trash_dir);

        let batch_root = tmp.path().join("massive_cache_scope");
        let chrome_cache = batch_root.join("Google/Chrome/User Data/Default/Cache/Cache_Data");
        fs::create_dir_all(&chrome_cache).unwrap();

        // Protected file that must remain RED and untouched
        fs::write(batch_root.join(".env"), b"PROTECTED_TOKEN=1\n").unwrap();

        // Create exactly 1,499 verified cache files!
        for idx in 0..1_499usize {
            let fp = chrome_cache.join(format!("f_{:05x}", idx));
            fs::write(&fp, format!("cache_payload_block_{:05}", idx).as_bytes()).unwrap();
        }

        let scan_t0 = Instant::now();
        let rep = mgr
            .run_scan_blocking(CleanerScanRequest {
                custom_roots: vec![batch_root.to_string_lossy().to_string()],
                include_system_temp_and_caches: false,
                include_downloads_review: false,
                include_duplicates: false,
                min_large_file_mb: Some(100),
            })
            .unwrap();
        let scan_elapsed = scan_t0.elapsed();
        assert!(
            scan_elapsed.as_secs() < 5,
            "1,499-file scan should be fast, took {:?}",
            scan_elapsed
        );

        let prog = mgr.scan_progress();
        assert!(!prog.scanning);
        assert_eq!(prog.phase, "completed");
        assert_eq!(rep.files_scanned, 1_500);

        let green_items: Vec<&CleanerCandidateItem> = rep
            .candidates
            .iter()
            .filter(|c| c.risk_tier == "GREEN")
            .collect();
        assert_eq!(green_items.len(), 1_499);

        // Simulate 1 file vanishing externally before cleanup executes -> partial batch reconciliation!
        let vanished_path = PathBuf::from(&green_items[0].path);
        fs::remove_file(&vanished_path).unwrap();

        let exec_inputs: Vec<CleanerExecuteItemInput> = green_items
            .iter()
            .map(|c| CleanerExecuteItemInput {
                path: c.path.clone(),
                expected_size_bytes: c.logical_bytes,
                expected_modified_unix_ms: c.modified_unix_ms,
                risk_tier: c.risk_tier.clone(),
                category: c.category.clone(),
                rule_id: c.rule_id.clone(),
            })
            .collect();

        let exec_t0 = Instant::now();
        let res = mgr
            .execute_trash_cleanup(CleanerExecuteRequest {
                confirmed_by_user: true,
                allow_yellow_items: false,
                operation_id: Some("op-batch-1499".into()),
                items: exec_inputs.clone(),
            })
            .unwrap();
        let exec_elapsed = exec_t0.elapsed();
        assert!(
            exec_elapsed.as_secs() < 5,
            "1,499-item atomic batch move + SQLite tx took {:?}",
            exec_elapsed
        );

        assert_eq!(res.requested_count, 1_499);
        assert_eq!(res.moved_count, 1_498);
        assert_eq!(res.verified_count, 1_498);
        assert_eq!(res.no_longer_present_count, 1);
        assert_eq!(res.failed_count, 0);

        // Verify reconciled report has 0 GREEN items left and still preserves the 1 RED `.env` item!
        let updated = res.updated_report.expect("updated_report must be returned");
        assert_eq!(
            updated
                .candidates
                .iter()
                .filter(|c| c.risk_tier == "GREEN")
                .count(),
            0
        );
        assert_eq!(updated.safe_green_reclaimable_bytes, 0);
        assert_eq!(updated.candidates.len(), 1);
        assert_eq!(updated.candidates[0].name, ".env");

        // Verify idempotent replay of the same `operation_id` returns identical result without error!
        let replay = mgr
            .execute_trash_cleanup(CleanerExecuteRequest {
                confirmed_by_user: true,
                allow_yellow_items: false,
                operation_id: Some("op-batch-1499".into()),
                items: exec_inputs,
            })
            .unwrap();
        assert_eq!(replay.batch_id, res.batch_id);
        assert_eq!(replay.moved_count, 1_498);
    }

    #[test]
    fn test_prune_nested_descendant_paths_10000_fast() {
        let mut paths: Vec<String> = (0..10_000)
            .map(|i| {
                format!(
                    r"C:\Users\nexus\AppData\Local\Mozilla\Firefox\Profiles\abc.default-release\cache2\entries\ENTRY_{:08X}",
                    i
                )
            })
            .collect();
        // Add Windows parent dir + nested children AND POSIX parent dir + nested child
        paths.push(r"C:\Users\nexus\AppData\Local\Temp\nexus-cache".to_string());
        paths.push(r"C:\Users\nexus\AppData\Local\Temp\nexus-cache\sub\a.tmp".to_string());
        paths.push(r"C:\Users\nexus\AppData\Local\Temp\nexus-cache\sub\b.tmp".to_string());
        paths.push("/tmp/nexus-posix-cache".to_string());
        paths.push("/tmp/nexus-posix-cache/nested/c.tmp".to_string());

        let t0 = Instant::now();
        let (kept, pruned) = prune_nested_descendant_paths(&paths);
        let elapsed = t0.elapsed();

        assert_eq!(kept.len(), 10_002);
        assert_eq!(pruned.len(), 3);
        assert!(
            elapsed.as_millis() < 250,
            "prune_nested_descendant_paths on 10,005 paths took {:?} (expected < 250ms)",
            elapsed
        );
    }

    #[test]
    fn test_5000_firefox_cache_cleanup_speed_progress_and_live_green_drift() {
        let (tmp, mgr, trash_dir) = make_test_cleaner();
        std::env::set_var("NEXUS_TRASH_DIR", &trash_dir);

        let ff_cache = tmp
            .path()
            .join("AppData/Local/Mozilla/Firefox/Profiles/EGqFWOke.Profile 1/cache2/entries");
        fs::create_dir_all(&ff_cache).unwrap();

        let mut items = Vec::with_capacity(5_000);
        for idx in 0..5_000usize {
            let fp = ff_cache.join(format!("ENTRY_{:08X}", idx));
            fs::write(&fp, b"cached_http_entry_payload").unwrap();
            items.push(CleanerExecuteItemInput {
                path: fp.to_string_lossy().to_string(),
                // Simulate slight size/mtime drift on idx == 0 (GREEN cache updated by browser after scan)
                expected_size_bytes: if idx == 0 { 4 } else { 25 },
                expected_modified_unix_ms: if idx == 0 { 1_000 } else { 0 },
                risk_tier: "GREEN".into(),
                category: "browser_cache".into(),
                rule_id: "GREEN_VERIFIED_BROWSER_CACHE".into(),
            });
        }

        let t0 = Instant::now();
        let res = mgr
            .execute_trash_cleanup(CleanerExecuteRequest {
                confirmed_by_user: true,
                allow_yellow_items: false,
                operation_id: Some("op-ff-5000".into()),
                items,
            })
            .unwrap();
        let elapsed = t0.elapsed();

        assert_eq!(res.moved_count, 5_000);
        assert_eq!(res.failed_count, 0);
        assert_eq!(res.skipped_count, 0);
        // Inline records capped cleanly at MAX_INLINE_RESULT_RECORDS (2,000) so giant sweeps never bloat IPC JSON
        assert_eq!(res.records.len(), 2_000);

        let ep = mgr.execute_progress();
        assert!(!ep.running);
        assert_eq!(ep.phase, "completed");
        assert_eq!(ep.moved_count, 5_000);
        assert!((ep.percent - 100.0).abs() < 0.01);
        assert!(
            elapsed.as_secs() < 4,
            "5,000-item cache cleanup should complete in < 4s, took {:?}",
            elapsed
        );
    }

    /// Trash & staging internals must never resurface as scan findings:
    /// `$Recycle.Bin` / `System Volume Information` / `.Trash-*` / staging
    /// containers are skipped by directory name on every volume, and custom
    /// roots pointing INTO them are rejected — otherwise trashed files
    /// "resurrect" after every scan and get re-trashed in an endless loop.
    #[test]
    fn test_scan_never_resurrects_trash_or_recycle_staging_internals() {
        let (tmp, mgr, trash_dir) = make_test_cleaner();
        std::env::set_var("NEXUS_TRASH_DIR", &trash_dir);

        let scan_root = tmp.path().join("resurrect_box");
        let real_cache = scan_root.join(".npm/_cacache/content-v2");
        fs::create_dir_all(&real_cache).unwrap();
        let real_file = real_cache.join("real_cache_entry.bin");
        fs::write(&real_file, vec![0x5Bu8; 65_536]).unwrap();

        // Simulated system recycle bin + staging internals inside the custom root
        let recycle = scan_root.join("$Recycle.Bin").join("S-1-5-18");
        fs::create_dir_all(&recycle).unwrap();
        fs::write(recycle.join("$R7A2QK1_resurrected.tmp"), vec![0x11u8; 4096]).unwrap();
        let staging = scan_root.join(".nexus_recycle_batches").join("NEXUS_Cleanup_x_1");
        fs::create_dir_all(&staging).unwrap();
        fs::write(staging.join("staged_leftover.tmp"), vec![0x22u8; 4096]).unwrap();
        let win_staging = scan_root.join("NEXUS_Recycle_Batches").join("NEXUS_Cleanup_y_2");
        fs::create_dir_all(&win_staging).unwrap();
        fs::write(win_staging.join("staged_leftover_2.tmp"), vec![0x33u8; 4096]).unwrap();
        let svi = scan_root.join("System Volume Information");
        fs::create_dir_all(&svi).unwrap();
        fs::write(svi.join("tracking.log"), vec![0x44u8; 4096]).unwrap();
        let uid_trash = scan_root.join(".Trash-1000").join("files");
        fs::create_dir_all(&uid_trash).unwrap();
        fs::write(uid_trash.join("trashed.log"), vec![0x55u8; 4096]).unwrap();

        let report = mgr
            .run_scan_blocking(CleanerScanRequest {
                custom_roots: vec![scan_root.to_string_lossy().to_string()],
                include_system_temp_and_caches: false,
                include_downloads_review: false,
                include_duplicates: false,
                min_large_file_mb: Some(100),
            })
            .unwrap();

        assert_eq!(report.candidates.len(), 1, "only the real cache file may be found");
        assert_eq!(report.candidates[0].path, real_file);
        assert_eq!(report.safe_green_reclaimable_bytes, 65_536);

        // A custom root pointing straight into the recycle bin is rejected, never walked
        let bin_report = mgr.run_scan_blocking(CleanerScanRequest {
            custom_roots: vec![scan_root.join("$Recycle.Bin").to_string_lossy().to_string()],
            include_system_temp_and_caches: false,
            include_downloads_review: false,
            include_duplicates: false,
            min_large_file_mb: Some(100),
        });
        assert!(
            bin_report.is_err() || bin_report.unwrap().candidates.is_empty(),
            "recycle bin root must never produce findings"
        );

        // Stale staging recovery: containers older than 24h are purged, recent stay.
        // Deterministic via injected `now` (25h in the future → every container is stale).
        let stale_base = tmp.path().join("stale_batches");
        let stale_one = stale_base.join("NEXUS_Cleanup_old_1");
        let fresh_one = stale_base.join("NEXUS_Cleanup_new_1");
        fs::create_dir_all(&stale_one).unwrap();
        fs::create_dir_all(&fresh_one).unwrap();
        fs::write(stale_one.join("a.tmp"), b"x").unwrap();
        fs::write(fresh_one.join("b.tmp"), b"y").unwrap();

        // With the real clock, freshly created containers are never purged
        assert_eq!(
            purge_stale_recycle_batches(&stale_base, std::time::Duration::from_secs(24 * 3600)),
            0
        );
        assert!(stale_one.exists() && fresh_one.exists());

        // Simulated 25h later: both leftovers are purged (cancel/crash recovery)
        let future_now =
            std::time::SystemTime::now() + std::time::Duration::from_secs(25 * 3600);
        assert_eq!(
            purge_stale_recycle_batches_at(
                &stale_base,
                std::time::Duration::from_secs(24 * 3600),
                future_now
            ),
            2
        );
        assert!(!stale_one.exists() && !fresh_one.exists());

        // A missing base is a clean no-op
        assert_eq!(
            purge_stale_recycle_batches(
                &tmp.path().join("does_not_exist_batches"),
                std::time::Duration::from_secs(60)
            ),
            0
        );
    }
}
