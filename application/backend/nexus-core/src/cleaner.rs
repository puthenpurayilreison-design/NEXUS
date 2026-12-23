//! System Cleaner: finds caches, leftovers, duplicates and big folders, moves them to the
//! Recycle Bin and can bring them back.

use std::cmp::Ordering;
use std::collections::{BTreeMap, BinaryHeap, HashMap, HashSet};
use std::fs::{self, File, Metadata, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering as AtomicOrdering};
use std::sync::{Arc, Mutex};
use std::time::{Instant, UNIX_EPOCH};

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
/// Temporary files rest for a day before they count as left behind.
const TEMP_REST_MS: u64 = 24 * 3600 * 1000;

/// One file the cleaner has an opinion on. What its kind is, who writes such
/// files and what happens without them is explained once per kind in the window.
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
    /// What programs make again is deleted for good, at once. Everything else still goes to the bin.
    #[serde(default)]
    pub for_good: bool,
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
    /// It still lies in the bin. Filled in when the list is read.
    #[serde(default)]
    pub restorable: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CleanerBatch {
    pub id: String,
    pub created_at: String,
    /// Still away, as far as NEXUS knows.
    pub count: usize,
    pub bytes: u64,
    pub restored: usize,
    /// The largest forty.
    pub items: Vec<CleanerMovedRecord>,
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
    /// Deleted for good; part of `moved_count`.
    #[serde(default)]
    pub deleted_count: usize,
    #[serde(default)]
    pub deleted_bytes: u64,
    /// Written again by a running program before this answer was given.
    #[serde(default)]
    pub came_back: usize,
    /// Running programs that hold files or write them again. Closing them makes the difference.
    #[serde(default)]
    pub open_programs: Vec<String>,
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
        let executing = self
            .exec_progress
            .lock()
            .map(|p| p.running)
            .unwrap_or(false);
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
        self.progress.lock().map(|g| g.clone()).unwrap_or_default()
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
            .map_err(|e| {
                NexusError::Internal(format!("Cleaner execution worker panicked: {}", e))
            })?
    }

    fn stop_progress(&self, scan_gen: u64) {
        if let Ok(mut p) = self.progress.lock() {
            if p.scan_generation == scan_gen {
                p.scanning = false;
                p.phase = "idle".into();
            }
        }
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

        #[cfg(target_os = "windows")]
        if !self.execute_progress().running {
            bring_back_all_left_batches();
        }

        let open_paths = snapshot_open_process_files();

        let mut roots_to_walk: Vec<(PathBuf, RootContext)> = Vec::new();
        let mut seen_canon_roots: HashSet<PathBuf> = HashSet::new();

        for raw in &req.custom_roots {
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                continue;
            }
            let pb = PathBuf::from(trimmed);
            if !pb.is_dir() {
                // It used to look at the standard places instead, without a word.
                self.stop_progress(scan_gen);
                return Err(NexusError::Validation(format!(
                    "There is no folder {trimmed}."
                )));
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
                self.stop_progress(scan_gen);
                return Err(NexusError::Validation(format!(
                    "{} belongs to the system. Choose one of your own folders.",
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
                            RootContext::VerifiedSystemTemp
                                | RootContext::VerifiedBrowserOrPkgCache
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

                        let top = top_rollup_folder(root_path, &path);
                        if let Some(rollup_dir) = top.clone() {
                            let hidden = is_hidden_path_or_meta(&rollup_dir, None);
                            let ent = folder_rollups
                                .entry(rollup_dir)
                                .or_insert((0u64, 0usize, hidden));
                            ent.0 = ent.0.saturating_add(logical_bytes);
                            ent.1 += 1;
                        }
                        // A hidden folder right below the root is the same one.
                        if let Some(hidden_anc) =
                            nearest_hidden_dir(root_path, &path).filter(|h| Some(h) != top.as_ref())
                        {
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
                        if cand_pre.risk_tier != "RED" && is_file_open_or_locked(&path, &open_paths)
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
                let hashed: Vec<Option<([u8; 32], PathBuf, u64)>> =
                    parallel_map_bounded(paths, cancel, dup_hash_workers(), |item| {
                        hash_file_edges(&item.0, sz)
                            .ok()
                            .map(|qh| (qh, item.0.clone(), item.1))
                    });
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
                    let rep_path = qlist.first().map(|(p, _)| p.clone()).unwrap_or_default();
                    // Said before the work: two copies of a film of 50 GB take minutes.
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
                    let hashed: Vec<Option<(String, PathBuf, u64)>> =
                        parallel_map_bounded(qlist, cancel, dup_hash_workers(), |item| {
                            hash_file_full_sha256(&item.0, cancel)
                                .ok()
                                .map(|fh| (fh, item.0.clone(), item.1))
                        });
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
                    for (sha_hex, mut flist) in full_map.into_iter().filter(|(_, v)| v.len() >= 2) {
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
                                    risk_tier: if locked {
                                        "RED".into()
                                    } else {
                                        "YELLOW".into()
                                    },
                                    category: "duplicates".into(),
                                    subcategory: "duplicates".into(),
                                    rule_id: "YELLOW_SHA256_DUPLICATE_COPY".into(),
                                    recoverable_via_trash: selectable,
                                    eligible_for_selection: selectable,
                                    default_selected: false,
                                    duplicate_group_id: Some(group_id.clone()),
                                    hardlink_key: None,
                                    item_state: "AwaitingReview".into(),
                                    last_error: None,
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
    /// Permanent deletion only with `for_good`, and only of what the last look found safe (GREEN).
    pub fn execute_trash_cleanup(
        &self,
        req: CleanerExecuteRequest,
    ) -> NexusResult<CleanerExecuteResult> {
        if !req.confirmed_by_user {
            return Err(NexusError::Validation(
                "Confirm first what should be moved.".into(),
            ));
        }
        if req.items.is_empty() {
            return Err(NexusError::Validation("Nothing is chosen.".into()));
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
        // Only what the last look found to be safe may go for good: the page cannot decide that.
        let for_good: HashSet<String> = if req.for_good {
            self.last_report
                .lock()
                .ok()
                .and_then(|g| {
                    g.as_ref().map(|r| {
                        r.candidates
                            .iter()
                            .filter(|c| c.risk_tier == "GREEN" && !c.is_dir)
                            .map(|c| normalize_cmp_path(&c.path))
                            .collect()
                    })
                })
                .unwrap_or_default()
        } else {
            HashSet::new()
        };
        let all_for_good = req
            .items
            .iter()
            .all(|i| for_good.contains(&normalize_cmp_path(&i.path)));
        if !trash_ok && !all_for_good {
            return Err(NexusError::Validation(
                "There is no Recycle Bin here. NEXUS does not delete for good, so nothing was touched.".into(),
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
        let mut deleted: Vec<PathBuf> = Vec::new();
        let mut deleted_bytes = 0u64;
        let mut held_paths: Vec<PathBuf> = Vec::new();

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
                        restorable: false,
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
                        restorable: false,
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
                            restorable: false,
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
                            restorable: false,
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
                            restorable: false,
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

        let (safe, validated_batch): (Vec<_>, Vec<_>) =
            validated_batch.into_iter().partition(|v| {
                !v.is_dir && for_good.contains(&normalize_cmp_path(&v.canon_path.to_string_lossy()))
            });
        if !safe.is_empty() {
            let total = safe.len();
            let cursor = std::sync::atomic::AtomicUsize::new(0);
            let freed = std::sync::atomic::AtomicU64::new(0);
            let outcomes: Vec<(usize, Option<std::io::Result<()>>)> = std::thread::scope(|scope| {
                let workers: Vec<_> = (0..total.min(8))
                    .map(|_| {
                        scope.spawn(|| {
                            let mut out = Vec::new();
                            while !self.exec_cancel_flag.load(AtomicOrdering::Relaxed) {
                                let i = cursor.fetch_add(1, AtomicOrdering::Relaxed);
                                let Some(v) = safe.get(i) else { break };
                                let result = delete_for_good(&v.canon_path);
                                if result.is_ok() {
                                    freed.fetch_add(v.actual_bytes, AtomicOrdering::Relaxed);
                                }
                                out.push((i, Some(result)));
                                if i % 32 == 0
                                    && let Ok(mut ep) = self.exec_progress.try_lock()
                                {
                                    ep.phase = "deleting".into();
                                    ep.processed_items = i;
                                    ep.current_item = v.item_name.clone();
                                    ep.reclaimed_bytes = freed.load(AtomicOrdering::Relaxed);
                                    ep.percent = 18.0 + 72.0 * i as f32 / total as f32;
                                    ep.elapsed_ms = started_instant.elapsed().as_millis() as u64;
                                }
                            }
                            out
                        })
                    })
                    .collect();
                workers
                    .into_iter()
                    .filter_map(|w| w.join().ok())
                    .flatten()
                    .collect()
            });
            for (i, outcome) in outcomes {
                let v = &safe[i];
                let (status, state, error) = match outcome {
                    Some(Ok(())) => {
                        moved_count += 1;
                        verified_count += 1;
                        reclaimed_bytes = reclaimed_bytes.saturating_add(v.actual_bytes);
                        deleted_bytes = deleted_bytes.saturating_add(v.actual_bytes);
                        deleted.push(v.canon_path.clone());
                        ("deleted", "Verified", None)
                    }
                    Some(Err(e)) if e.kind() == std::io::ErrorKind::NotFound => {
                        no_longer_present_count += 1;
                        ("no_longer_present", "NoLongerPresent", None)
                    }
                    _ => {
                        skipped_count += 1;
                        held_paths.push(v.canon_path.clone());
                        (
                            "skipped",
                            "InUseSkipped",
                            Some("A program is using it.".to_string()),
                        )
                    }
                };
                records_with_sidecar.push((
                    CleanerMovedRecord {
                        id: v.rec_id.clone(),
                        batch_id: batch_id.clone(),
                        item_name: v.item_name.clone(),
                        original_path: v.canon_path.to_string_lossy().to_string(),
                        trash_path: String::new(),
                        is_dir: false,
                        size_bytes: v.actual_bytes,
                        risk_tier: v.risk_tier.clone(),
                        category: v.category.clone(),
                        rule_id: v.rule_id.clone(),
                        status: status.into(),
                        item_state: state.into(),
                        error_msg: error,
                        created_at: started_iso.clone(),
                        restored_at: None,
                        restorable: false,
                    },
                    None,
                ));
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
                                                restorable: false,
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
                                                restorable: false,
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
                                                restorable: false,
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
                                                restorable: false,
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
                    handles.into_iter().filter_map(|h| h.join().ok()).collect()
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
            let _ = (
                &batch_short_tag,
                &deletion_date_iso,
                validated_total,
                pre_processed,
            );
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
                            restorable: false,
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
                    let must_persist = persist_all || info_opt.is_some() || !matches!(rec.status.as_str(), "trashed" | "deleted");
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

        let all_records: Vec<CleanerMovedRecord> =
            records_with_sidecar.into_iter().map(|(r, _)| r).collect();

        // O(N) zero-syscall in-memory report reconciliation (< 1ms for 15,000+ items!)
        let updated_report = {
            let mut guard = self.last_report.lock().ok();
            if let Some(Some(rep)) = guard.as_deref_mut() {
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
                if !matches!(r.status.as_str(), "trashed" | "deleted")
                    && compact.len() < MAX_INLINE_RESULT_RECORDS
                {
                    compact.push(r.clone());
                }
            }
            for r in all_records {
                if compact.len() >= MAX_INLINE_RESULT_RECORDS {
                    break;
                }
                if matches!(r.status.as_str(), "trashed" | "deleted") {
                    compact.push(r);
                }
            }
            compact
        };

        // Some programs write their files again at once. That is said, not hidden.
        for (rec, why) in records
            .iter()
            .filter(|r| r.status == "skipped")
            .map(|r| (r, r.item_state.as_str()))
        {
            if why == "InUseSkipped" {
                held_paths.push(PathBuf::from(&rec.original_path));
            }
        }
        let mut came_back = 0;
        if !deleted.is_empty() {
            std::thread::sleep(std::time::Duration::from_millis(600));
            for p in &deleted {
                if fs::symlink_metadata(p).is_ok() {
                    came_back += 1;
                    held_paths.push(p.clone());
                }
            }
        }
        let open_programs = programs_behind(&held_paths);

        if !deleted.is_empty() {
            let _ = self.db.push_notification(
                "success",
                "cleaner",
                "Cleaned up",
                &format!(
                    "{} are free again. {} files are deleted for good.",
                    format_bytes_decimal(deleted_bytes),
                    deleted.len()
                ),
            );
        }
        if moved_count > deleted.len() {
            let _ = self.db.push_notification(
                "success",
                "cleaner",
                "System Cleaner — Moved to Recycle Bin / Trash",
                &format!(
                    "Moved {} verified item(s) ({}) out of original folders into {}. Disk space is freed permanently when you empty Recycle Bin / Trash.",
                    moved_count - deleted.len(),
                    format_bytes_decimal(reclaimed_bytes.saturating_sub(deleted_bytes)),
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
            deleted_count: deleted.len(),
            deleted_bytes,
            came_back,
            open_programs,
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
                    restorable: false,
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
            deleted_count: 0,
            deleted_bytes: 0,
            came_back: 0,
            open_programs: Vec::new(),
        }))
    }

    pub fn list_history(&self, limit: usize) -> NexusResult<Vec<CleanerMovedRecord>> {
        self.db
            .with_conn(|conn| {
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
                        restorable: false,
                    })
                })?;
                let mut out = Vec::new();
                for row in rows {
                    out.push(row?);
                }
                Ok(out)
            })
            .map(|mut list: Vec<CleanerMovedRecord>| {
                self.mark_restorable(&mut list);
                list
            })
    }

    /// Marks what can still be brought back.
    fn mark_restorable(&self, list: &mut [CleanerMovedRecord]) {
        #[cfg(target_os = "windows")]
        let mut bins: HashMap<PathBuf, Vec<BinEntry>> = HashMap::new();
        for r in list.iter_mut().filter(|r| r.status == "trashed") {
            let in_windows_bin = r.trash_path == "WINDOWS_RECYCLE_BIN_NATIVE";
            #[cfg(target_os = "windows")]
            if in_windows_bin {
                let home = PathBuf::from(&r.original_path);
                if let Some(volume) = windows_volume_root(&home) {
                    let bin = bins
                        .entry(volume.clone())
                        .or_insert_with(|| bin_entries(&volume));
                    r.restorable =
                        find_in_bin(bin, &volume, &home, (!r.is_dir).then_some(r.size_bytes))
                            .is_some();
                }
                continue;
            }
            r.restorable =
                !in_windows_bin && !r.trash_path.is_empty() && Path::new(&r.trash_path).exists();
        }
    }

    fn records_where(
        &self,
        filter: &str,
        value: &str,
    ) -> NexusResult<Vec<(CleanerMovedRecord, Option<String>)>> {
        self.db.with_conn(|conn| {
            let mut stmt = conn.prepare(&format!(
                "SELECT id, batch_id, item_name, original_path, trash_path, is_dir, size_bytes,
                        risk_tier, category, rule_id, status, COALESCE(item_state, 'Verified'),
                        error_msg, created_at, restored_at, trash_info_path
                 FROM cleaner_history WHERE {filter}"
            ))?;
            let rows = stmt.query_map(params![value], |r| {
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
                        restorable: false,
                    },
                    r.get::<_, Option<String>>(15)?,
                ))
            })?;
            Ok(rows.collect::<Result<_, _>>()?)
        })
    }

    /// The last clean-ups: when, how much, and whether they can be undone.
    pub fn list_batches(&self, limit: usize) -> NexusResult<Vec<CleanerBatch>> {
        let mut list: Vec<CleanerBatch> = self.db.with_conn(|conn| {
            let mut stmt = conn.prepare(
                "SELECT b.id, b.created_at,
                        (SELECT COUNT(*) FROM cleaner_history h WHERE h.batch_id = b.id AND h.status IN ('trashed', 'deleted')),
                        (SELECT COALESCE(SUM(size_bytes), 0) FROM cleaner_history h WHERE h.batch_id = b.id AND h.status IN ('trashed', 'deleted')),
                        (SELECT COUNT(*) FROM cleaner_history h WHERE h.batch_id = b.id AND h.status = 'restored')
                 FROM cleaner_batches b WHERE b.moved_count > 0 ORDER BY b.created_at DESC LIMIT ?1",
            )?;
            let rows = stmt.query_map(params![limit as i64], |r| {
                Ok(CleanerBatch {
                    id: r.get(0)?,
                    created_at: r.get(1)?,
                    count: r.get::<_, i64>(2)?.max(0) as usize,
                    bytes: r.get::<_, i64>(3)?.max(0) as u64,
                    restored: r.get::<_, i64>(4)?.max(0) as usize,
                    items: Vec::new(),
                })
            })?;
            Ok(rows.collect::<Result<_, _>>()?)
        })?;
        for b in &mut list {
            b.items = self
                .records_where("batch_id = ?1 AND status IN ('trashed', 'deleted', 'restored') ORDER BY size_bytes DESC LIMIT 40", &b.id)?
                .into_iter()
                .map(|(r, _)| r)
                .collect();
            self.mark_restorable(&mut b.items);
        }
        Ok(list)
    }

    /// The folders people keep their things in, for a look inside.
    pub fn places() -> Vec<(&'static str, String)> {
        [
            ("Downloads", dirs::download_dir()),
            ("Documents", dirs::document_dir()),
            ("Desktop", dirs::desktop_dir()),
            ("Pictures", dirs::picture_dir()),
            ("Videos", dirs::video_dir()),
            ("Music", dirs::audio_dir()),
            ("Everything of yours", dirs::home_dir()),
        ]
        .into_iter()
        .filter_map(|(name, dir)| {
            dir.filter(|d| d.is_dir())
                .map(|d| (name, d.to_string_lossy().into_owned()))
        })
        .collect()
    }

    /// A file or folder of the last scan, which may be shown in its place.
    pub fn knows(&self, path: &str) -> bool {
        self.last_report.lock().ok().and_then(|g| {
            g.as_ref().map(|r| {
                r.candidates.iter().any(|c| c.path == path)
                    || r.largest_files.iter().any(|f| f.path == path)
                    || r.largest_folders.iter().any(|f| f.path == path)
                    || r.duplicate_groups
                        .iter()
                        .any(|g| g.files.iter().any(|f| f.path == path))
            })
        }) == Some(true)
    }

    /// Brings one file back to where it was.
    pub fn restore_item(&self, history_id: &str) -> NexusResult<CleanerMovedRecord> {
        let (rec, info) = self
            .records_where("id = ?1", history_id)?
            .pop()
            .ok_or_else(|| {
                NexusError::NotFound("This entry is not in the list any more.".into())
            })?;
        if rec.status == "restored" {
            return Err(NexusError::Validation("It is already back.".into()));
        }
        let rec = self.restore_record(rec, info, &mut HashMap::new())?;
        let _ = self.db.push_notification(
            "info",
            "cleaner",
            "Brought back",
            &format!("{} is back in its place.", rec.item_name),
        );
        Ok(rec)
    }

    /// Undoes a whole clean-up. Gives back how many files returned and how many
    /// could not: their place was taken, or the bin was emptied.
    pub fn restore_batch(&self, batch_id: &str) -> NexusResult<(usize, usize)> {
        let (mut back, mut left) = (0, 0);
        let mut bins = HashMap::new();
        for (rec, info) in self.records_where("batch_id = ?1", batch_id)? {
            if rec.status != "trashed" {
                continue;
            }
            match self.restore_record(rec, info, &mut bins) {
                Ok(_) => back += 1,
                Err(e) => {
                    self.logger
                        .warn("system_cleaner", &format!("Not brought back: {e}"));
                    left += 1;
                }
            }
        }
        if back + left == 0 {
            return Err(NexusError::NotFound(
                "There is nothing left to bring back.".into(),
            ));
        }
        Ok((back, left))
    }

    fn restore_record(
        &self,
        mut rec: CleanerMovedRecord,
        info: Option<String>,
        bins: &mut HashMap<PathBuf, Vec<BinList>>,
    ) -> NexusResult<CleanerMovedRecord> {
        let home = PathBuf::from(&rec.original_path);
        if home.exists() {
            return Err(NexusError::Validation(format!(
                "There is already a file called {} in the old place. Rename that one first.",
                rec.item_name
            )));
        }
        if rec.trash_path == "WINDOWS_RECYCLE_BIN_NATIVE" || rec.trash_path.is_empty() {
            restore_native(&home, (!rec.is_dir).then_some(rec.size_bytes), bins)?;
        } else {
            let lies = PathBuf::from(&rec.trash_path);
            if !lies.exists() {
                return Err(NexusError::NotFound(format!(
                    "{} is not in the Recycle Bin any more.",
                    rec.item_name
                )));
            }
            put_back(&lies, &home)?;
            if let Some(i) = info.filter(|i| !i.is_empty()) {
                let _ = fs::remove_file(i);
            }
        }
        let now = Utc::now().to_rfc3339();
        self.db.with_conn(|conn| {
            conn.execute(
                "UPDATE cleaner_history SET status = 'restored', item_state = 'Restored', restored_at = ?1 WHERE id = ?2",
                params![now, rec.id],
            )?;
            Ok(())
        })?;
        rec.status = "restored".into();
        rec.item_state = "Restored".into();
        rec.restored_at = Some(now);
        Ok(rec)
    }

    /// How much lies in the bin. `None` where it cannot be asked.
    pub fn bin_size(&self) -> Option<(u64, u64)> {
        let (ok, _, dir) = resolve_platform_trash_info(&self.nexus_data_dir);
        if !ok {
            return None;
        }
        match dir {
            Some(root) => {
                let files = if root.join("files").is_dir() {
                    root.join("files")
                } else {
                    root
                };
                let things = fs::read_dir(&files).into_iter().flatten().flatten().count() as u64;
                Some((things, tree_bytes(&files)))
            }
            None => native_bin_size(),
        }
    }

    /// Empties the bin, after the person has said so. Only now is the space free.
    pub fn empty_bin(&self, confirmed: bool) -> NexusResult<u64> {
        if !confirmed {
            return Err(NexusError::Validation(
                "Confirm first that the Recycle Bin may be emptied.".into(),
            ));
        }
        let before = self.bin_size().map_or(0, |b| b.1);
        let (_, _, dir) = resolve_platform_trash_info(&self.nexus_data_dir);
        match dir {
            Some(root) => {
                let parts = if root.join("files").is_dir() {
                    vec![root.join("files"), root.join("info")]
                } else {
                    vec![root]
                };
                for entry in parts
                    .iter()
                    .flat_map(|p| fs::read_dir(p).into_iter().flatten().flatten())
                {
                    let path = entry.path();
                    let is_dir = entry.file_type().is_ok_and(|t| t.is_dir());
                    let _ = if is_dir {
                        fs::remove_dir_all(&path)
                    } else {
                        fs::remove_file(&path)
                    };
                }
            }
            None => native_empty_bin()?,
        }
        let after = self.bin_size().map_or(0, |b| b.1);
        self.logger.info(
            "system_cleaner",
            &format!(
                "The Recycle Bin was emptied, {} bytes are free again.",
                before.saturating_sub(after)
            ),
        );
        Ok(before.saturating_sub(after))
    }
}

/// Deletes one file and looks that it is gone. A file marked read-only goes too; one that a program
/// has only just let go of gets a second chance.
fn delete_for_good(path: &Path) -> std::io::Result<()> {
    let mut last = Ok(());
    for wait in [0u64, 40, 160] {
        std::thread::sleep(std::time::Duration::from_millis(wait));
        last = fs::remove_file(path);
        match &last {
            Ok(()) => break,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return last,
            #[cfg(target_os = "windows")]
            Err(e) if e.kind() == std::io::ErrorKind::PermissionDenied => {
                if let Ok(m) = fs::metadata(path) {
                    let mut p = m.permissions();
                    if p.readonly() {
                        #[allow(clippy::permissions_set_readonly_false)]
                        p.set_readonly(false);
                        let _ = fs::set_permissions(path, p);
                    }
                }
            }
            Err(_) => {}
        }
    }
    last?;
    if fs::symlink_metadata(path).is_ok() {
        return Err(std::io::Error::other("still there"));
    }
    Ok(())
}

/// Part of the path, name of the program, name of its process.
const WRITERS: &[(&str, &str, &str)] = &[
    ("google/chrome", "Chrome", "chrome"),
    ("google-chrome", "Chrome", "chrome"),
    ("microsoft/edge", "Edge", "msedge"),
    ("bravesoftware", "Brave", "brave"),
    ("vivaldi", "Vivaldi", "vivaldi"),
    ("opera software", "Opera", "opera"),
    ("mozilla", "Firefox", "firefox"),
    ("discord", "Discord", "discord"),
    ("slack", "Slack", "slack"),
    ("microsoft/teams", "Teams", "teams"),
    ("code/", "VS Code", "code"),
    ("spotify", "Spotify", "spotify"),
    ("steam", "Steam", "steam"),
];

/// The names of the running programs, small and without ".exe".
fn running_programs() -> HashSet<String> {
    // sysinfo is not part of the Windows build: there the engine asks Windows itself.
    #[cfg(target_os = "windows")]
    let names: Vec<String> = crate::readings::processes()
        .into_iter()
        .map(|(_, name, ..)| name)
        .collect();
    #[cfg(not(target_os = "windows"))]
    let names: Vec<String> = sysinfo::System::new_all()
        .map(|sys| {
            sys.processes()
                .values()
                .map(|p| p.name().to_string_lossy().into_owned())
                .collect()
        })
        .unwrap_or_default();
    names
        .into_iter()
        .map(|n| n.to_lowercase().trim_end_matches(".exe").to_string())
        .collect()
}

/// Which running programs these files belong to.
fn programs_behind(paths: &[PathBuf]) -> Vec<String> {
    if paths.is_empty() {
        return Vec::new();
    }
    let mut suspects: Vec<(&str, &str)> = Vec::new();
    for p in paths {
        let low = p.to_string_lossy().replace('\\', "/").to_lowercase();
        for (part, name, process) in WRITERS {
            if low.contains(part) && !suspects.contains(&(*name, *process)) {
                suspects.push((name, process));
            }
        }
    }
    if suspects.is_empty() {
        return Vec::new();
    }
    let running = running_programs();
    suspects
        .into_iter()
        .filter(|(_, process)| running.contains(*process))
        .map(|(name, _)| name.to_string())
        .collect()
}

/// On other systems no list of the Windows bin exists.
#[cfg(target_os = "windows")]
type BinList = BinEntry;
#[cfg(not(target_os = "windows"))]
type BinList = std::convert::Infallible;

#[cfg(target_os = "windows")]
fn restore_native(
    home: &Path,
    size: Option<u64>,
    bins: &mut HashMap<PathBuf, Vec<BinList>>,
) -> NexusResult<()> {
    let volume = windows_volume_root(home).ok_or_else(|| {
        NexusError::Validation(
            "Open the Recycle Bin on the desktop to bring this file back.".into(),
        )
    })?;
    // Perhaps its folder was taken out of the bin by hand.
    if bins.is_empty() {
        bring_back_all_left_batches();
        if home.exists() {
            return Ok(());
        }
    }
    let bin = bins
        .entry(volume.clone())
        .or_insert_with(|| bin_entries(&volume));
    restore_from_bin(bin, &volume, home, size)
}

#[cfg(not(target_os = "windows"))]
fn restore_native(
    _: &Path,
    _: Option<u64>,
    _: &mut HashMap<PathBuf, Vec<BinList>>,
) -> NexusResult<()> {
    Err(NexusError::NotFound(
        "It is not in the Recycle Bin any more.".into(),
    ))
}

#[cfg(target_os = "windows")]
#[repr(C)]
struct ShQueryRbInfo {
    size: u32,
    bytes: i64,
    items: i64,
}

#[cfg(target_os = "windows")]
#[link(name = "shell32")]
unsafe extern "system" {
    fn SHQueryRecycleBinW(root: *const u16, info: *mut ShQueryRbInfo) -> i32;
    fn SHEmptyRecycleBinW(window: isize, root: *const u16, flags: u32) -> i32;
}

#[cfg(target_os = "windows")]
fn native_bin_size() -> Option<(u64, u64)> {
    let mut info = ShQueryRbInfo {
        size: std::mem::size_of::<ShQueryRbInfo>() as u32,
        bytes: 0,
        items: 0,
    };
    let ok = unsafe { SHQueryRecycleBinW(std::ptr::null(), &mut info) } == 0;
    ok.then_some((info.items.max(0) as u64, info.bytes.max(0) as u64))
}

#[cfg(not(target_os = "windows"))]
fn native_bin_size() -> Option<(u64, u64)> {
    None
}

#[cfg(target_os = "windows")]
fn native_empty_bin() -> NexusResult<()> {
    if native_bin_size().is_some_and(|b| b.0 == 0) {
        return Ok(());
    }
    let _com = WindowsComStaGuard::init();
    // Without Windows' own question, window and sound: NEXUS has asked.
    match unsafe { SHEmptyRecycleBinW(0, std::ptr::null(), 0x1 | 0x2 | 0x4) } {
        0 => Ok(()),
        code => Err(NexusError::Io(format!(
            "Windows did not empty the Recycle Bin (code {code:#x})."
        ))),
    }
}

#[cfg(not(target_os = "windows"))]
fn native_empty_bin() -> NexusResult<()> {
    Err(NexusError::Io(
        "This system has no bin NEXUS can empty.".into(),
    ))
}

fn tree_bytes(dir: &Path) -> u64 {
    let mut open = vec![dir.to_path_buf()];
    let mut sum = 0u64;
    while let Some(d) = open.pop() {
        for entry in fs::read_dir(&d).into_iter().flatten().flatten() {
            match fs::symlink_metadata(entry.path()) {
                Ok(m) if m.is_dir() && !is_symlink_or_reparse(&m) => open.push(entry.path()),
                Ok(m) => sum = sum.saturating_add(m.len()),
                Err(_) => {}
            }
        }
    }
    sum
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

fn reconcile_report_with_batch_records(
    rep: &mut CleanerScanReport,
    records: &[CleanerMovedRecord],
) {
    let mut removed_keys: HashSet<String> = HashSet::with_capacity(records.len());
    let mut in_use_keys: HashSet<String> = HashSet::new();
    let mut error_by_key: HashMap<String, (String, String)> = HashMap::new();

    for rec in records {
        let key = normalize_cmp_path(&rec.original_path);
        if matches!(
            rec.status.as_str(),
            "trashed" | "deleted" | "no_longer_present"
        ) {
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

/// The temporary folder as it is really called. With a space or a long word in the name of the
/// user, Windows writes it short (`C:\Users\MARIOR~1\…`): compared as it was, no file of it was
/// recognised as temporary.
fn system_temp() -> &'static Path {
    static AT: std::sync::LazyLock<PathBuf> = std::sync::LazyLock::new(|| {
        let raw = std::env::temp_dir();
        strip_win_verbatim_prefix(&fs::canonicalize(&raw).unwrap_or(raw))
    });
    &AT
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
    let sys_tmp = normalize_slashes(system_temp())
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

/// What a program built on Chromium writes only to be faster.
const CHROMIUM_PARTS: [&str; 5] = [
    "Cache",
    "Code Cache",
    "GPUCache",
    "DawnGraphiteCache",
    "DawnWebGPUCache",
];

/// The caches of every profile of a browser. Only the first profile used to be
/// looked at.
fn chromium_caches(browser: &Path, out: &mut Vec<PathBuf>) {
    for entry in fs::read_dir(browser).into_iter().flatten().flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if name == "Default" || name == "Guest Profile" || name.starts_with("Profile ") {
            out.extend(CHROMIUM_PARTS.iter().map(|p| entry.path().join(p)));
        }
    }
    out.extend(
        [
            "ShaderCache",
            "GrShaderCache",
            "GraphiteDawnCache",
            "Cache",
            "GPUCache",
        ]
        .iter()
        .map(|p| browser.join(p)),
    );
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

        let mut caches: Vec<PathBuf> = Vec::new();
        if let Some(c) = dirs::cache_dir() {
            caches.push(c.join("thumbnails"));
            caches.push(c.join("pip").join("http-v2"));
            caches.push(c.join("pip").join("http"));
            caches.push(c.join("pip").join("cache").join("http-v2"));
            caches.push(c.join("mozilla").join("firefox"));
            for browser in [
                "google-chrome",
                "chromium",
                "BraveSoftware/Brave-Browser",
                "microsoft-edge",
                "vivaldi",
            ] {
                chromium_caches(&c.join(browser), &mut caches);
            }
        }
        if let Some(local) = dirs::data_local_dir() {
            let temp = local.join("Temp");
            if cfg!(target_os = "windows") && temp.is_dir() {
                out.push((temp, RootContext::VerifiedSystemTemp));
            }
            for browser in [
                "Google/Chrome/User Data",
                "Microsoft/Edge/User Data",
                "BraveSoftware/Brave-Browser/User Data",
                "Vivaldi/User Data",
                "Chromium/User Data",
                "Opera Software/Opera Stable",
                "Opera Software/Opera GX Stable",
            ] {
                chromium_caches(&local.join(browser), &mut caches);
            }
            for dir in [
                "CrashDumps",
                "npm-cache/_cacache",
                "D3DSCache",
                "NVIDIA/DXCache",
                "NVIDIA/GLCache",
                "AMD/DxCache",
                "AMD/DxcCache",
                "AMD/GLCache",
                "AMD/VkCache",
                "Intel/ShaderCache",
            ] {
                caches.push(local.join(dir));
            }
        }
        if let Some(roaming) = dirs::config_dir() {
            for program in ["discord", "Slack", "Code"] {
                for part in CHROMIUM_PARTS {
                    caches.push(roaming.join(program).join(part));
                }
            }
        }
        if let Some(home) = dirs::home_dir() {
            caches.push(home.join(".npm").join("_cacache"));
        }
        out.extend(
            caches
                .into_iter()
                .filter(|c| c.is_dir())
                .map(|c| (c, RootContext::VerifiedBrowserOrPkgCache)),
        );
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
    // A whole drive is too much to look through as one folder.
    if low.is_empty() || low == "/" || (low.len() == 2 && low.ends_with(':')) {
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

    // Windows can live on any drive.
    let below = match low.as_bytes() {
        [letter, b':', ..] if letter.is_ascii_alphabetic() => &low[2..],
        _ => return false,
    };
    let env_dir = |name: &str| {
        std::env::var(name).ok().map(|v| {
            v.replace('\\', "/")
                .trim_end_matches('/')
                .to_ascii_lowercase()
        })
    };
    let own = ["SystemRoot", "ProgramFiles", "ProgramFiles(x86)"]
        .iter()
        .filter_map(|n| env_dir(n))
        .any(|d| low == d || low.starts_with(&format!("{d}/")));
    own || [
        "/windows",
        "/program files",
        "/program files (x86)",
        "/programdata/microsoft",
        "/recovery",
        "/$recycle.bin",
        "/system volume information",
    ]
    .iter()
    .any(|b| below == *b || below.starts_with(&format!("{b}/")))
}

fn classify_protected_directory(dir: &Path, nexus_data_dir: &Path) -> Option<CleanerCandidateItem> {
    let name = file_name_str(dir);
    let low_name = name.to_ascii_lowercase();
    let norm = normalize_slashes(dir).to_ascii_lowercase();

    // Never descend into NEXUS's own AppWindowProfile while NEXUS is running
    if norm.contains("/nexus/appwindowprofile") {
        return Some(make_protected_dir_item(dir, name, "NEXUS itself"));
    }

    let is_protected = matches!(
        low_name.as_str(),
        ".git"
            | ".ssh"
            | ".gnupg"
            | ".aws"
            | ".kube"
            | "keychains"
            | "gnupg"
            | "$recycle.bin"
            | "system volume information"
    ) || is_critical_os_root(dir)
        || dir == nexus_data_dir;

    if !is_protected && !norm.ends_with("/local storage") && !norm.ends_with("/indexeddb") {
        return None;
    }

    Some(make_protected_dir_item(
        dir,
        name,
        "Keys, projects and system folders",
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
        subcategory: desc.into(),
        rule_id: "RED_PROTECTED_DIRECTORY_BOUNDARY".into(),
        recoverable_via_trash: false,
        eligible_for_selection: false,
        default_selected: false,
        duplicate_group_id: None,
        hardlink_key: None,
        item_state: "Classified".into(),
        last_error: None,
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

    let make_item = |tier: &str, cat: &str, subcat: &str, rule: &str, default_sel: bool| {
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
        }
    };

    if in_use {
        return Some(make_item(
            "RED",
            "protected_system",
            "Open in a program",
            "RED_ACTIVE_OPEN_FILE_HANDLE",
            false,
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
            | "nxvault"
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
            "Passwords, keys and databases",
            "RED_SENSITIVE_DB_OR_CREDENTIAL",
            false,
        ));
    }

    if (root_ctx == RootContext::VerifiedBrowserOrPkgCache
        || is_verified_ephemeral_cache_path(&low_norm))
        && trash_available
    {
        let has = |words: &[&str]| words.iter().any(|w| low_norm.contains(w));
        // Games build their graphics cache again, but the first start stutters,
        // so it is offered and not chosen.
        let graphics = has(&[
            "/d3dscache/",
            "/dxcache/",
            "/dxccache/",
            "/glcache/",
            "/vkcache/",
            "/intel/shadercache/",
        ]);
        let kind = if graphics {
            "graphics"
        } else if has(&[
            "/google/chrome/",
            "/google-chrome/",
            "bravesoftware",
            "/microsoft/edge/",
            "firefox",
            "chromium",
            "/vivaldi/",
            "opera software",
        ]) {
            "browsers"
        } else if has(&["_cacache", "/pip/"]) {
            "packages"
        } else if has(&["/crashdumps/"]) || ext == "dmp" {
            "crashes"
        } else if has(&["thumbnails"]) {
            "previews"
        } else {
            "programs"
        };
        return Some(make_item(
            "GREEN",
            "verified_cache",
            kind,
            "GREEN_VERIFIED_EPHEMERAL_CACHE",
            !graphics,
        ));
    }

    if root_ctx == RootContext::VerifiedSystemTemp && trash_available {
        let age = (Utc::now().timestamp_millis().max(0) as u64).saturating_sub(mtime_ms);
        // An installer that waits for a restart keeps its files here for hours,
        // and nothing holds them open. A quarter of an hour was not enough.
        if age >= TEMP_REST_MS {
            return Some(make_item(
                "GREEN",
                "system_temp",
                "temp",
                "GREEN_VERIFIED_TEMP_ROOT_FILE",
                true,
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
            "installers",
            "YELLOW_DOWNLOADED_INSTALLER",
            false,
        ));
    }

    let is_archive = matches!(
        ext.as_str(),
        "zip" | "7z" | "rar" | "tar" | "gz" | "tgz" | "bz2" | "xz" | "iso"
    );
    if is_archive && (root_ctx == RootContext::UserDownloads || logical_bytes >= 10 * 1024 * 1024) {
        return Some(make_item(
            "YELLOW",
            "archives_backups",
            "archives",
            "YELLOW_ARCHIVE_OR_ISO",
            false,
        ));
    }

    if matches!(ext.as_str(), "bak" | "old" | "orig" | "swp") {
        return Some(make_item(
            "YELLOW",
            "archives_backups",
            "backups",
            "YELLOW_BACKUP_SNAPSHOT_EXT",
            false,
        ));
    }

    if [
        "/__pycache__/",
        "/.pytest_cache/",
        "/node_modules/",
        "/target/debug/",
        "/target/release/",
    ]
    .iter()
    .any(|d| low_norm.contains(d))
    {
        return Some(make_item(
            "YELLOW",
            "dev_build_artifacts",
            "developer",
            "YELLOW_DEV_BUILD_ARTIFACT",
            false,
        ));
    }

    if logical_bytes >= min_large_bytes
        && (root_ctx == RootContext::UserDownloads || logical_bytes >= MIN_LARGE_MEDIA_BYTES)
    {
        return Some(make_item(
            "YELLOW",
            "large_files",
            "large",
            "YELLOW_LARGE_USER_FILE",
            false,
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
        "verified_cache" => "Caches".into(),
        "system_temp" => "Temporary files".into(),
        "downloads_installers" => "Installers".into(),
        "archives_backups" => "Archives and backups".into(),
        "duplicates" => "Duplicates".into(),
        "dev_build_artifacts" => "Developer folders".into(),
        "large_files" => "Large files".into(),
        "protected_system" => "Protected".into(),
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
                        "It was already gone.".into(),
                    ));
                }
                Err(_) => {
                    return Err(RevalidateOutcome::Blocked(
                        "NEXUS may not look into its folder.".into(),
                    ));
                }
            };
            if is_symlink_or_reparse(&meta) {
                return Err(RevalidateOutcome::Blocked(format!(
                    "{} is a link to another place and was not followed.",
                    prefix.display()
                )));
            }
        }

        let raw_canon = parent.canonicalize().map_err(|e| {
            if e.kind() == std::io::ErrorKind::NotFound {
                RevalidateOutcome::NoLongerPresent("It was already gone.".into())
            } else {
                RevalidateOutcome::Blocked("Its folder could not be read.".into())
            }
        })?;
        let canon_parent = strip_win_verbatim_prefix(&raw_canon);

        if canon_parent.starts_with(nexus_data_dir)
            && !canon_parent.starts_with(nexus_data_dir.join("staged_uploads"))
        {
            return Err(RevalidateOutcome::Blocked(
                "It belongs to NEXUS itself.".into(),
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
            "The path is not complete.".into(),
        ));
    }
    if target
        .components()
        .any(|c| matches!(c, Component::ParentDir))
    {
        return Err(RevalidateOutcome::Blocked(
            "The path goes through \"..\" and was not followed.".into(),
        ));
    }

    let Some(parent) = target.parent() else {
        return Err(RevalidateOutcome::Blocked("This is a whole drive.".into()));
    };
    let Some(leaf_name) = target.file_name() else {
        return Err(RevalidateOutcome::Blocked("The path names no file.".into()));
    };

    let canon_parent = validate_and_canonicalize_parent(parent, nexus_data_dir, parent_cache)?;

    let live_meta = match fs::symlink_metadata(target) {
        Ok(m) => m,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            return Err(RevalidateOutcome::NoLongerPresent(
                "It was already gone.".into(),
            ));
        }
        Err(_) => {
            return Err(RevalidateOutcome::LockedInUse(
                "A program is using it.".into(),
            ));
        }
    };
    if is_symlink_or_reparse(&live_meta) {
        return Err(RevalidateOutcome::Blocked(
            "It is a link to another place and was left alone.".into(),
        ));
    }

    let canon = canon_parent.join(leaf_name);

    if is_critical_os_root(&canon) {
        return Err(RevalidateOutcome::Blocked(
            "It belongs to the system.".to_string(),
        ));
    }
    if canon.starts_with(nexus_data_dir)
        && !canon.starts_with(nexus_data_dir.join("staged_uploads"))
    {
        return Err(RevalidateOutcome::Blocked(
            "It belongs to NEXUS itself.".into(),
        ));
    }

    if is_file_open_or_locked(&canon, open_paths) {
        return Err(RevalidateOutcome::LockedInUse(
            "A program is using it.".into(),
        ));
    }

    // Strict mtime/size freeze applies to YELLOW review items (user files, duplicates, downloads);
    // GREEN disposable cache/temp files may grow/update timestamps while apps run without blocking cleanup.
    if live_meta.is_file() && !risk_tier.eq_ignore_ascii_case("GREEN") {
        let live_size = live_meta.len();
        let live_mtime = metadata_modified_ms(&live_meta);
        if live_size != expected_size {
            return Err(RevalidateOutcome::Blocked(
                "It changed after the scan, so it was left alone. Scan again.".to_string(),
            ));
        }
        if expected_mtime_ms > 0 && live_mtime.abs_diff(expected_mtime_ms) > 1500 {
            return Err(RevalidateOutcome::Blocked(
                "It changed after the scan, so it was left alone. Scan again.".into(),
            ));
        }
    }

    Ok((canon, live_meta))
}

fn resolve_platform_trash_info(_nexus_data_dir: &Path) -> (bool, String, Option<PathBuf>) {
    // Every test has a bin of its own. They shared one through the environment
    // and took each other's files.
    #[cfg(test)]
    if let Some(own) = _nexus_data_dir
        .parent()
        .map(|p| p.join("isolated_trash"))
        .filter(|p| p.is_dir())
    {
        return (true, "Isolated Recovery Trash".into(), Some(own));
    }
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
        Err(MoveToDirOutcome::AlreadyAbsent) => Err(NexusError::NotFound(
            "The file is not there any more.".into(),
        )),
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

#[cfg(any(target_os = "windows", test))]
const BATCH_LIST: &str = "RESTORE_MANIFEST.txt";

/// Many files travel to the Recycle Bin together, in one folder that repeats
/// their places below the drive. Such a folder lies on the disk when NEXUS was
/// closed on the way, or when somebody took it out of the bin by hand. Its
/// files go back to where they came from.
///
/// These folders used to be deleted for good after a day, with everything that
/// had just been rescued from the bin.
#[cfg(any(target_os = "windows", test))]
fn bring_back_left_batches(base: &Path, volume: &Path) -> usize {
    let mut back = 0;
    for batch in fs::read_dir(base).into_iter().flatten().flatten() {
        let batch = batch.path();
        if !batch.is_dir() {
            continue;
        }
        let mut open = vec![batch.clone()];
        while let Some(dir) = open.pop() {
            for entry in fs::read_dir(&dir).into_iter().flatten().flatten() {
                let path = entry.path();
                let Ok(meta) = fs::symlink_metadata(&path) else {
                    continue;
                };
                if meta.is_dir() && !is_symlink_or_reparse(&meta) {
                    open.push(path);
                } else if let Ok(rel) = path.strip_prefix(&batch) {
                    let home = volume.join(rel);
                    if rel != Path::new(BATCH_LIST)
                        && !home.exists()
                        && put_back(&path, &home).is_ok()
                    {
                        back += 1;
                    }
                }
            }
        }
        // A file whose old place is taken stays here: it may be the only copy.
        if !holds_files(&batch) {
            let _ = fs::remove_dir_all(&batch);
        }
    }
    back
}

#[cfg(target_os = "windows")]
fn bring_back_all_left_batches() {
    let temp = std::env::temp_dir();
    if let Some(volume) = windows_volume_root(&temp) {
        bring_back_left_batches(&temp.join("NEXUS_Recycle_Batches"), &volume);
    }
    for drive in collect_drive_snapshots() {
        let volume = PathBuf::from(&drive.mount_point);
        bring_back_left_batches(&volume.join(".nexus_recycle_batches"), &volume);
    }
}

#[cfg(any(target_os = "windows", test))]
fn holds_files(dir: &Path) -> bool {
    let mut open = vec![dir.to_path_buf()];
    while let Some(d) = open.pop() {
        let Ok(list) = fs::read_dir(&d) else {
            return true;
        };
        for entry in list.flatten() {
            let path = entry.path();
            match fs::symlink_metadata(&path) {
                Ok(m) if m.is_dir() && !is_symlink_or_reparse(&m) => open.push(path),
                Ok(_) if path == dir.join(BATCH_LIST) => {}
                _ => return true,
            }
        }
    }
    false
}

fn put_back(from: &Path, home: &Path) -> NexusResult<()> {
    if let Some(parent) = home.parent() {
        fs::create_dir_all(parent)?;
    }
    move_path_preserving_bytes(from, home)
}

/// One thing in the Windows Recycle Bin: `$I…` says where it was, `$R…` is it.
#[cfg(any(target_os = "windows", test))]
struct BinEntry {
    info: PathBuf,
    content: PathBuf,
    original: String,
    deleted: u64,
}

/// Reads an `$I…` file: version, size, time, then the old path.
#[cfg(any(target_os = "windows", test))]
fn parse_bin_info(bytes: &[u8]) -> Option<(String, u64)> {
    let number = |at: usize| Some(u64::from_le_bytes(bytes.get(at..at + 8)?.try_into().ok()?));
    let text = match number(0)? {
        1 => bytes.get(24..)?,
        2 => {
            let chars = u32::from_le_bytes(bytes.get(24..28)?.try_into().ok()?) as usize;
            bytes.get(28..28 + chars.checked_mul(2)?)?
        }
        _ => return None,
    };
    let units: Vec<u16> = text
        .chunks_exact(2)
        .map(|c| u16::from_le_bytes([c[0], c[1]]))
        .take_while(|u| *u != 0)
        .collect();
    Some((String::from_utf16_lossy(&units), number(16)?))
}

/// What lies in the Recycle Bin of a drive, newest first. Windows shows every
/// person only the own folder.
#[cfg(any(target_os = "windows", test))]
fn bin_entries(volume: &Path) -> Vec<BinEntry> {
    let mut all = Vec::new();
    for person in fs::read_dir(volume.join("$Recycle.Bin"))
        .into_iter()
        .flatten()
        .flatten()
    {
        for entry in fs::read_dir(person.path()).into_iter().flatten().flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            let Some(rest) = name.strip_prefix("$I") else {
                continue;
            };
            let content = person.path().join(format!("$R{rest}"));
            let Some((original, deleted)) =
                fs::read(entry.path()).ok().and_then(|b| parse_bin_info(&b))
            else {
                continue;
            };
            if fs::symlink_metadata(&content).is_ok() {
                all.push(BinEntry {
                    info: entry.path(),
                    content,
                    original,
                    deleted,
                });
            }
        }
    }
    all.sort_by_key(|e| std::cmp::Reverse(e.deleted));
    all
}

/// Where a file that was removed lies in the bin: by itself, or inside the
/// folder it travelled in.
#[cfg(any(target_os = "windows", test))]
fn find_in_bin(
    bin: &[BinEntry],
    volume: &Path,
    original: &Path,
    size: Option<u64>,
) -> Option<(usize, PathBuf)> {
    let want = normalize_cmp_path(&original.to_string_lossy());
    let rel = original.strip_prefix(volume).ok()?;
    let fits = |p: &Path| {
        fs::symlink_metadata(p).is_ok_and(|m| m.is_dir() || size.is_none_or(|s| m.len() == s))
    };
    bin.iter().enumerate().find_map(|(i, e)| {
        let inside = e.content.join(rel);
        if normalize_cmp_path(&e.original) == want && fits(&e.content) {
            Some((i, e.content.clone()))
        } else if e.original.contains("NEXUS_Cleanup_") && fits(&inside) {
            Some((i, inside))
        } else {
            None
        }
    })
}

/// Takes a file out of the bin and puts it back where it was.
#[cfg(any(target_os = "windows", test))]
fn restore_from_bin(
    bin: &[BinEntry],
    volume: &Path,
    original: &Path,
    size: Option<u64>,
) -> NexusResult<()> {
    let (i, lies) = find_in_bin(bin, volume, original, size)
        .ok_or_else(|| NexusError::NotFound("It is not in the Recycle Bin any more.".into()))?;
    put_back(&lies, original)?;
    let e = &bin[i];
    if lies == e.content {
        let _ = fs::remove_file(&e.info);
    } else if !holds_files(&e.content) {
        // The last file of its folder: the bin forgets the empty folder.
        let _ = fs::remove_dir_all(&e.content);
        let _ = fs::remove_file(&e.info);
    }
    Ok(())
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
                        "A program is using it, or it is protected.".into(),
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
                        "A program is using it, or it is protected.".into(),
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
                        restorable: false,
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
                    error_msg: Some("A program is using it.".into()),
                    created_at: started_iso.to_string(),
                    restored_at: None,
                    restorable: false,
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
                    error_msg: Some("It was already gone.".into()),
                    created_at: started_iso.to_string(),
                    restored_at: None,
                    restorable: false,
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
                            .unwrap_or_else(|| "A program is using it.".into()),
                    ),
                    created_at: started_iso.to_string(),
                    restored_at: None,
                    restorable: false,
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
                let stage_container =
                    stage_base.join(format!("NEXUS_Cleanup_{}_{}", stamp, short_id));

                if fs::create_dir_all(&stage_container).is_ok() {
                    let mut created_dirs: HashSet<PathBuf> = HashSet::with_capacity(256);
                    let mut staged_ok: Vec<(ValidatedTrashCandidate, PathBuf)> =
                        Vec::with_capacity(group.len());
                    let mut manifest_lines = String::from(
                        "The files in this folder came from the places below.\r\nIf you restore the folder, open the System Cleaner: NEXUS puts every file back.\r\n\r\n",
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
                            dest = stage_container
                                .join(format!("{}_{}", processed_so_far, vc.item_name));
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
                                manifest_lines
                                    .push_str(&format!("{}\r\n", vc.canon_path.to_string_lossy()));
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
                                        restorable: false,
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
                                        error_msg: Some("A program is using it.".into()),
                                        created_at: started_iso.to_string(),
                                        restored_at: None,
                                        restorable: false,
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

                    let _ = fs::write(stage_container.join(BATCH_LIST), manifest_lines.as_bytes());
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
                                    restorable: false,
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
        unsafe extern "system" {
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
            unsafe extern "system" {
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
    unsafe extern "system" {
        fn SHFileOperationW(lp_file_op: *mut SHFILEOPSTRUCTW) -> i32;
    }

    const FO_DELETE: u32 = 0x0003;
    const FOF_SILENT: u16 = 0x0004;
    const FOF_NOCONFIRMATION: u16 = 0x0010;
    const FOF_ALLOWUNDO: u16 = 0x0040;
    const FOF_NOERRORUI: u16 = 0x0400;
    // Too large for the bin, or a USB stick that has none: without this flag
    // Windows deletes such a file for good and says nothing. Now it asks.
    const FOF_WANTNUKEWARNING: u16 = 0x4000;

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
        f_flags: FOF_ALLOWUNDO
            | FOF_NOCONFIRMATION
            | FOF_NOERRORUI
            | FOF_SILENT
            | FOF_WANTNUKEWARNING,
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
            0x20 => "A program is using it.",
            0x05 | 0x78 => "Windows does not allow it for this account.",
            0x7C => "Windows could not find it.",
            _ => "Windows did not move it. The file was left as it was.",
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
        unsafe extern "system" {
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
fn parallel_map_bounded<I, T, F>(
    items: Vec<I>,
    cancel: &AtomicBool,
    max_workers: usize,
    f: F,
) -> Vec<Option<T>>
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
            handles.push((
                ci,
                scope.spawn(move || {
                    let mut out: Vec<Option<T>> = Vec::with_capacity(slice.len());
                    for item in slice {
                        if cancel.load(AtomicOrdering::Relaxed) {
                            out.push(None);
                            continue;
                        }
                        out.push(fref(item));
                    }
                    (ci, out)
                }),
            ));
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
            unsafe extern "system" {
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
        unsafe extern "system" {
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
        "rs" | "ts" | "tsx" | "js" | "py" | "go" | "c" | "cpp" | "h" | "json" | "toml" | "yaml"
        | "yml" | "wasm" | "rlib" | "o" => "Code & Build Artifacts".into(),
        "tmp" | "temp" | "cache" | "dmp" | "log" | "part" => "Temp, Logs & Dumps".into(),
        "db" | "sqlite" | "sqlite3" | "wal" => "Databases".into(),
        _ => "Other Files".into(),
    }
}

fn collect_drive_snapshots() -> Vec<DriveSpaceSnapshot> {
    let mut out = Vec::new();
    #[cfg(not(target_os = "windows"))]
    {
        let Ok(disks) = Disks::new_with_refreshed_list() else {
            return out;
        };
        let mut seen = HashSet::new();
        for d in disks.iter() {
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
        unsafe extern "system" {
            fn GetLogicalDrives() -> u32;
            fn GetVolumeInformationW(
                root: *const u16,
                name: *mut u16,
                name_len: u32,
                serial: *mut u32,
                max_component: *mut u32,
                flags: *mut u32,
                fs_name: *mut u16,
                fs_name_len: u32,
            ) -> i32;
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
                let mut fs_name = [0u16; 32];
                let (none, zero) = (std::ptr::null_mut::<u16>(), std::ptr::null_mut::<u32>());
                let known = unsafe {
                    GetVolumeInformationW(
                        wide.as_ptr(),
                        none,
                        0,
                        zero,
                        zero,
                        zero,
                        fs_name.as_mut_ptr(),
                        32,
                    )
                } != 0;
                let end = fs_name.iter().position(|c| *c == 0).unwrap_or(0);
                out.push(DriveSpaceSnapshot {
                    mount_point: root,
                    // It said NTFS for every drive, USB sticks included.
                    fs_type: if known {
                        String::from_utf16_lossy(&fs_name[..end])
                    } else {
                        String::new()
                    },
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
        // FIXME: Audit that the environment access only happens in single-threaded code.
        unsafe { std::env::set_var("NEXUS_TRASH_DIR", &trash_dir) };

        let ws = tmp.path().join("user_workspace");
        fs::create_dir_all(ws.join(".git").join("objects")).unwrap();
        fs::write(ws.join(".git").join("HEAD"), b"ref: refs/heads/main\n").unwrap();
        fs::write(ws.join(".env"), b"SECRET_KEY=do_not_touch\n").unwrap();
        fs::write(ws.join("accounts.sqlite"), b"SQLite format 3\0").unwrap();
        fs::write(ws.join("Q4_temp_financial_model.xlsx"), vec![b'A'; 4096]).unwrap();
        fs::write(ws.join("cache_architecture_design.md"), vec![b'B'; 4096]).unwrap();

        let chrome_prof = ws.join("Google/Chrome/User Data/Default");
        fs::create_dir_all(chrome_prof.join("Cache/Cache_Data")).unwrap();
        fs::write(
            chrome_prof.join("Cache/Cache_Data/f_0001a"),
            vec![b'C'; 16384],
        )
        .unwrap();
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

        assert!(
            !report
                .candidates
                .iter()
                .any(|c| c.name.contains("Q4_temp_financial_model") && c.risk_tier == "GREEN")
        );
        assert!(
            !report
                .candidates
                .iter()
                .any(|c| c.name.contains("cache_architecture_design") && c.risk_tier == "GREEN")
        );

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
        // FIXME: Audit that the environment access only happens in single-threaded code.
        unsafe { std::env::set_var("NEXUS_TRASH_DIR", &trash_dir) };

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
                    for_good: false,
                    items: vec![CleanerExecuteItemInput {
                        path: scan_root
                            .join("sneaky_symlink.tmp")
                            .to_string_lossy()
                            .to_string(),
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
                for_good: false,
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
        assert!(
            toctou_exec.records[0]
                .error_msg
                .as_deref()
                .unwrap_or("")
                .contains("changed after the scan")
        );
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
                for_good: false,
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
        let reconciled = clean_exec
            .updated_report
            .as_ref()
            .expect("reconciled report");
        assert!(
            !reconciled
                .candidates
                .iter()
                .any(|c| c.name == "tarball_cache.bin")
        );

        let moved_rec = &clean_exec.records[0];
        let restored = mgr.restore_item(&moved_rec.id).unwrap();
        assert_eq!(restored.status, "restored");
        assert!(cache_file.exists());
        assert_eq!(fs::metadata(&cache_file).unwrap().len(), 65_536);
    }

    #[test]
    fn test_open_in_use_file_blocking_path_traversal_and_cancel() {
        let (tmp, mgr, trash_dir) = make_test_cleaner();
        // FIXME: Audit that the environment access only happens in single-threaded code.
        unsafe { std::env::set_var("NEXUS_TRASH_DIR", &trash_dir) };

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
                for_good: false,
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
        assert!(
            trav.records[0]
                .error_msg
                .as_deref()
                .unwrap_or("")
                .contains("..")
        );
    }

    #[test]
    fn test_large_1499_item_batch_scan_reconcile_idempotency_and_partial_failure() {
        let (tmp, mgr, trash_dir) = make_test_cleaner();
        // FIXME: Audit that the environment access only happens in single-threaded code.
        unsafe { std::env::set_var("NEXUS_TRASH_DIR", &trash_dir) };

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
                for_good: false,
                items: exec_inputs.clone(),
            })
            .unwrap();
        let exec_elapsed = exec_t0.elapsed();
        // The time counts only where this road is the real one. These tests move files to a
        // made-up folder; on Windows NEXUS uses the Recycle Bin instead, another road.
        assert!(
            cfg!(windows) || exec_elapsed.as_secs() < 5,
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
                for_good: false,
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
            // Room for a slow, busy computer: comparing every path with every other would take many seconds.
            elapsed.as_millis() < 1500,
            "prune_nested_descendant_paths on 10,005 paths took {:?} (expected < 1500ms)",
            elapsed
        );
    }

    #[test]
    fn test_5000_firefox_cache_cleanup_speed_progress_and_live_green_drift() {
        let (tmp, mgr, trash_dir) = make_test_cleaner();
        // FIXME: Audit that the environment access only happens in single-threaded code.
        unsafe { std::env::set_var("NEXUS_TRASH_DIR", &trash_dir) };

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
                for_good: false,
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
        // The time counts only where this road is the real one. These tests move files to a
        // made-up folder; on Windows NEXUS uses the Recycle Bin instead, another road.
        assert!(
            cfg!(windows) || elapsed.as_secs() < 4,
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
        // FIXME: Audit that the environment access only happens in single-threaded code.
        unsafe { std::env::set_var("NEXUS_TRASH_DIR", &trash_dir) };

        let scan_root = tmp.path().join("resurrect_box");
        let real_cache = scan_root.join(".npm/_cacache/content-v2");
        fs::create_dir_all(&real_cache).unwrap();
        let real_file = real_cache.join("real_cache_entry.bin");
        fs::write(&real_file, vec![0x5Bu8; 65_536]).unwrap();

        // Simulated system recycle bin + staging internals inside the custom root
        let recycle = scan_root.join("$Recycle.Bin").join("S-1-5-18");
        fs::create_dir_all(&recycle).unwrap();
        fs::write(recycle.join("$R7A2QK1_resurrected.tmp"), vec![0x11u8; 4096]).unwrap();
        let staging = scan_root
            .join(".nexus_recycle_batches")
            .join("NEXUS_Cleanup_x_1");
        fs::create_dir_all(&staging).unwrap();
        fs::write(staging.join("staged_leftover.tmp"), vec![0x22u8; 4096]).unwrap();
        let win_staging = scan_root
            .join("NEXUS_Recycle_Batches")
            .join("NEXUS_Cleanup_y_2");
        fs::create_dir_all(&win_staging).unwrap();
        fs::write(
            win_staging.join("staged_leftover_2.tmp"),
            vec![0x33u8; 4096],
        )
        .unwrap();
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

        assert_eq!(
            report.candidates.len(),
            1,
            "only the real cache file may be found"
        );
        let real_file = strip_win_verbatim_prefix(&fs::canonicalize(&real_file).unwrap());
        assert_eq!(Path::new(&report.candidates[0].path), real_file);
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
    }

    #[test]
    fn what_is_safe_goes_for_good_and_the_rest_to_the_bin() {
        let (tmp, mgr, trash_dir) = make_test_cleaner();
        // SAFETY: the tests of the cleaner run one after the other.
        unsafe { std::env::set_var("NEXUS_TRASH_DIR", &trash_dir) };
        let root = tmp.path().join("box");
        let cache = root.join(".npm/_cacache/content-v2");
        fs::create_dir_all(&cache).unwrap();
        for i in 0..40 {
            fs::write(cache.join(format!("{i}.bin")), vec![i as u8; 4096]).unwrap();
        }
        let own = root.join("holiday.bak");
        fs::write(&own, vec![7u8; 9000]).unwrap();
        let report = mgr
            .run_scan_blocking(CleanerScanRequest {
                custom_roots: vec![root.to_string_lossy().to_string()],
                include_system_temp_and_caches: false,
                include_downloads_review: false,
                include_duplicates: false,
                min_large_file_mb: Some(100),
            })
            .unwrap();
        let item = |path: String, tier: &str, size: u64, at: u64| CleanerExecuteItemInput {
            path,
            expected_size_bytes: size,
            expected_modified_unix_ms: at,
            risk_tier: tier.into(),
            category: "x".into(),
            rule_id: "x".into(),
        };
        let mut items: Vec<_> = report
            .candidates
            .iter()
            .filter(|c| c.risk_tier == "GREEN")
            .map(|c| item(c.path.clone(), "GREEN", c.logical_bytes, c.modified_unix_ms))
            .collect();
        assert_eq!(items.len(), 40);
        // The page says this one is safe. The engine knows better.
        let at = fs::metadata(&own)
            .unwrap()
            .modified()
            .unwrap()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_millis() as u64;
        items.push(item(own.to_string_lossy().to_string(), "GREEN", 9000, at));
        let r = mgr
            .execute_trash_cleanup(CleanerExecuteRequest {
                confirmed_by_user: true,
                allow_yellow_items: true,
                operation_id: None,
                for_good: true,
                items,
            })
            .unwrap();
        assert_eq!((r.deleted_count, r.came_back), (40, 0));
        assert_eq!(r.deleted_bytes, 40 * 4096);
        assert_eq!(r.moved_count, 41);
        assert_eq!(fs::read_dir(&cache).unwrap().count(), 0, "gone at once");
        assert!(!own.exists());
        let kept: Vec<_> = r.records.iter().filter(|x| x.status == "trashed").collect();
        assert_eq!(kept.len(), 1, "only the person's own file lies in the bin");
        assert_eq!(kept[0].item_name, "holiday.bak");
        let batch = &mgr.list_batches(5).unwrap()[0];
        assert_eq!(batch.count, 41);
    }

    /// The `$I…` file Windows 10 writes for a removed file.
    fn bin_info(original: &str, size: u64, time: u64) -> Vec<u8> {
        let name: Vec<u16> = original.encode_utf16().chain([0]).collect();
        let mut b = Vec::new();
        b.extend(2u64.to_le_bytes());
        b.extend(size.to_le_bytes());
        b.extend(time.to_le_bytes());
        b.extend((name.len() as u32).to_le_bytes());
        b.extend(name.iter().flat_map(|u| u.to_le_bytes()));
        b
    }

    #[test]
    fn the_windows_bin_is_read_and_gives_files_back() {
        assert_eq!(
            parse_bin_info(&bin_info("C:\\Users\\Zoë\\a b.txt", 7, 99)).unwrap(),
            ("C:\\Users\\Zoë\\a b.txt".into(), 99)
        );
        assert!(parse_bin_info(&[2, 0, 0]).is_none());
        assert!(
            parse_bin_info(&bin_info("x", 1, 1)[..29]).is_none(),
            "a cut file is refused"
        );

        let tmp = TempDir::new().unwrap();
        let volume = tmp.path();
        let bin = volume.join("$Recycle.Bin").join("S-1-5-21-1");
        fs::create_dir_all(&bin).unwrap();
        let put = |code: &str, original: &Path, text: &str, time: u64| {
            fs::write(
                bin.join(format!("$I{code}")),
                bin_info(&original.to_string_lossy(), text.len() as u64, time),
            )
            .unwrap();
            fs::write(bin.join(format!("$R{code}")), text).unwrap();
        };
        // The same file was removed twice: the newer one comes back.
        let letter = volume.join("Users/anna/lettera.txt");
        put("AAAAAA.txt", &letter, "vecchia", 10);
        put("BBBBBB.txt", &letter, "nuova!!", 20);
        // Three files travelled in one folder.
        let batch = volume.join("Temp/NEXUS_Recycle_Batches/NEXUS_Cleanup_20261216_1");
        fs::write(
            bin.join("$ICCCCCC"),
            bin_info(&batch.to_string_lossy(), 0, 30),
        )
        .unwrap();
        for (rel, text) in [
            ("Users/anna/a.log", "uno"),
            ("Users/anna/deep/b.log", "due"),
            (BATCH_LIST, "list"),
        ] {
            let p = bin.join("$RCCCCCC").join(rel);
            fs::create_dir_all(p.parent().unwrap()).unwrap();
            fs::write(p, text).unwrap();
        }

        let list = bin_entries(volume);
        assert_eq!(list.len(), 3);
        restore_from_bin(&list, volume, &letter, Some(7)).unwrap();
        assert_eq!(fs::read_to_string(&letter).unwrap(), "nuova!!");
        assert!(!bin.join("$IBBBBBB.txt").exists() && bin.join("$IAAAAAA.txt").exists());

        let (a, b) = (
            volume.join("Users/anna/a.log"),
            volume.join("Users/anna/deep/b.log"),
        );
        restore_from_bin(&list, volume, &a, Some(3)).unwrap();
        assert!(bin.join("$ICCCCCC").exists(), "one file is still inside");
        restore_from_bin(&list, volume, &b, Some(3)).unwrap();
        assert_eq!(
            (
                fs::read_to_string(&a).unwrap(),
                fs::read_to_string(&b).unwrap()
            ),
            ("uno".into(), "due".into())
        );
        assert!(!bin.join("$ICCCCCC").exists() && !bin.join("$RCCCCCC").exists());
        assert!(restore_from_bin(&bin_entries(volume), volume, &b, Some(3)).is_err());
    }

    #[test]
    fn files_on_their_way_to_the_bin_are_never_deleted() {
        let tmp = TempDir::new().unwrap();
        let volume = tmp.path();
        let base = volume.join("Temp/NEXUS_Recycle_Batches");
        let batch = base.join("NEXUS_Cleanup_old_1");
        fs::create_dir_all(batch.join("Users/anna")).unwrap();
        fs::write(batch.join("Users/anna/tesi.docx"), b"una tesi").unwrap();
        fs::write(batch.join("Users/anna/nota.txt"), b"vecchia").unwrap();
        fs::write(batch.join(BATCH_LIST), b"list").unwrap();
        // In the meantime somebody wrote a new note.
        fs::create_dir_all(volume.join("Users/anna")).unwrap();
        fs::write(volume.join("Users/anna/nota.txt"), b"nuova").unwrap();

        assert_eq!(bring_back_left_batches(&base, volume), 1);
        assert_eq!(
            fs::read(volume.join("Users/anna/tesi.docx")).unwrap(),
            b"una tesi"
        );
        assert_eq!(
            fs::read(volume.join("Users/anna/nota.txt")).unwrap(),
            b"nuova"
        );
        assert_eq!(
            fs::read(batch.join("Users/anna/nota.txt")).unwrap(),
            b"vecchia",
            "the other copy stays"
        );
        fs::remove_file(batch.join("Users/anna/nota.txt")).unwrap();
        assert_eq!(bring_back_left_batches(&base, volume), 0);
        assert!(!batch.exists(), "an empty one goes away");
        assert_eq!(bring_back_left_batches(&volume.join("nowhere"), volume), 0);
    }

    #[test]
    fn system_folders_are_safe_on_every_drive() {
        for p in [
            "F:\\",
            "D:\\Windows\\System32",
            "e:/Program Files (x86)/x",
            "G:\\$Recycle.Bin\\S-1",
            "C:\\ProgramData\\Microsoft\\x",
        ] {
            assert!(is_critical_os_root(Path::new(p)), "{p}");
        }
        for p in [
            "D:\\Foto",
            "C:\\Users\\anna\\Downloads",
            "E:\\Windows foto",
            "C:\\ProgramData\\Gioco",
        ] {
            assert!(!is_critical_os_root(Path::new(p)), "{p}");
        }
    }

    #[test]
    fn fresh_temporary_files_wait_and_a_wrong_folder_is_told() {
        let (tmp, mgr, trash_dir) = make_test_cleaner();
        // FIXME: Audit that the environment access only happens in single-threaded code.
        unsafe { std::env::set_var("NEXUS_TRASH_DIR", &trash_dir) };
        let ask = |dir: &Path| {
            mgr.run_scan_blocking(CleanerScanRequest {
                custom_roots: vec![dir.to_string_lossy().to_string()],
                include_system_temp_and_caches: true,
                include_downloads_review: true,
                include_duplicates: false,
                min_large_file_mb: None,
            })
        };
        let wrong = ask(&tmp.path().join("non-esiste")).unwrap_err().to_string();
        assert!(
            wrong.contains("There is no folder") && wrong.contains("non-esiste"),
            "{wrong}"
        );
        assert!(!mgr.scan_progress().scanning);

        // Below the temp folder of the system: one file of today, one of last week.
        let dir = tmp.path().join("setup");
        fs::create_dir_all(dir.join(".nascosta")).unwrap();
        for (name, days) in [("oggi.tmp", 0), ("vecchio.tmp", 7), (".nascosta/v.dat", 7)] {
            let f = File::create(dir.join(name)).unwrap();
            f.set_len(1000).unwrap();
            f.set_modified(
                std::time::SystemTime::now() - std::time::Duration::from_secs(days * 86_400),
            )
            .unwrap();
        }
        let report = ask(&dir).unwrap();
        let names: Vec<_> = report
            .candidates
            .iter()
            .filter(|c| c.risk_tier == "GREEN")
            .map(|c| c.name.clone())
            .collect();
        assert!(
            names.contains(&"vecchio.tmp".to_string()) && !names.contains(&"oggi.tmp".to_string()),
            "{names:?}"
        );
        let hidden = report
            .largest_folders
            .iter()
            .find(|f| f.name == ".nascosta")
            .unwrap();
        assert_eq!(
            (hidden.logical_bytes, hidden.file_count),
            (1000, 1),
            "counted once"
        );
    }

    #[test]
    fn a_whole_clean_up_can_be_undone_and_the_bin_emptied() {
        let (tmp, mgr, trash_dir) = make_test_cleaner();
        // FIXME: Audit that the environment access only happens in single-threaded code.
        unsafe { std::env::set_var("NEXUS_TRASH_DIR", &trash_dir) };
        let dir = tmp.path().join("lavoro");
        fs::create_dir_all(&dir).unwrap();
        let item = |name: &str| {
            fs::write(dir.join(name), vec![b'x'; 500]).unwrap();
            CleanerExecuteItemInput {
                path: dir.join(name).to_string_lossy().to_string(),
                expected_size_bytes: 500,
                expected_modified_unix_ms: 0,
                risk_tier: "YELLOW".into(),
                category: "large_files".into(),
                rule_id: "TEST".into(),
            }
        };
        let clean = |names: &[&str]| {
            mgr.execute_trash_cleanup(CleanerExecuteRequest {
                confirmed_by_user: true,
                allow_yellow_items: true,
                operation_id: None,
                for_good: false,
                items: names.iter().map(|n| item(n)).collect(),
            })
            .unwrap()
        };
        let done = clean(&["a", "b", "c"]);
        assert_eq!(done.moved_count, 3);
        assert_eq!(mgr.bin_size().unwrap(), (3, 1500));
        assert!(mgr.list_history(10).unwrap().iter().all(|r| r.restorable));
        let log = mgr.list_batches(5).unwrap();
        assert_eq!(
            (log.len(), log[0].count, log[0].bytes, log[0].items.len()),
            (1, 3, 1500, 3)
        );
        fs::write(dir.join("b"), b"neu").unwrap();
        assert_eq!(
            mgr.restore_batch(&done.batch_id).unwrap(),
            (2, 1),
            "a taken place stays as it is"
        );
        assert_eq!(fs::read(dir.join("b")).unwrap(), b"neu");
        assert_eq!(fs::read(dir.join("a")).unwrap().len(), 500);

        assert!(mgr.empty_bin(false).is_err());
        assert_eq!(mgr.empty_bin(true).unwrap(), 500);
        assert_eq!(mgr.bin_size().unwrap(), (0, 0));
        assert!(mgr.list_history(10).unwrap().iter().all(|r| !r.restorable));
        assert!(mgr.restore_batch(&done.batch_id).is_ok_and(|r| r == (0, 1)));
    }
}
