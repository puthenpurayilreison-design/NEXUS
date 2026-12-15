import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArchiveRestore,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  FolderSearch,
  HardDrive,
  History,
  Info,
  Layers,
  Loader2,
  Lock,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
} from 'lucide-react';
import {
  CleanerCandidateItem,
  CleanerExecuteProgress,
  CleanerExecuteResult,
  CleanerMovedRecord,
  CleanerScanProgress,
  CleanerScanReport,
  CleanerSelectionCalcResult,
} from '../types/nexus';
import { nexusRpc } from '../api/client';
import {
  AnimatedTabViewport,
  Badge,
  EmptyStatePanel,
  GlassButton,
  GlassCard,
  GlassModal,
  SectionHeader,
  SegmentedGlassBar,
  StatusBadge,
  TelemetryCard,
} from '../components/GlassUI';

type CleanerTabId = 'cleanup' | 'xray' | 'duplicates' | 'history';
type RiskFilter = 'ALL' | 'GREEN' | 'YELLOW' | 'RED';
type ByteUnitStandard = 'IEC' | 'SI';

interface Props {
  notify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

function sanitizeTrashLabel(raw?: string | null): string {
  if (!raw) return 'System Trash / Recycle Bin';
  return raw
    .replace(/\s*\(SHFileOperationW[^)]*\)/gi, '')
    .replace(/\bSHFileOperationW\b/gi, '')
    .replace(/\bFOF_ALLOWUNDO\b/gi, '')
    .trim();
}

function formatBytesWithUnit(bytes: number, mode: ByteUnitStandard): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (mode === 'SI') {
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let v = bytes;
    let u = 0;
    while (v >= 1000 && u < units.length - 1) {
      v /= 1000;
      u += 1;
    }
    return `${u === 0 ? Math.round(v) : v.toFixed(v >= 100 ? 1 : 2)} ${units[u]}`;
  }
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  let v = bytes;
  let u = 0;
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024;
    u += 1;
  }
  return `${u === 0 ? Math.round(v) : v.toFixed(v >= 100 ? 1 : 2)} ${units[u]}`;
}

function formatPhaseHuman(phase?: string): string {
  switch (phase) {
    case 'discovering_roots':
      return 'Validating safe user & cache scan roots…';
    case 'scanning_filesystem':
      return 'Examining filesystem metadata safely (symlinks & OS roots guarded)…';
    case 'verifying_duplicates_sha256':
      return 'Computing streaming SHA-256 digests on equal-size candidates…';
    case 'cancelling':
      return 'Stopping worker cleanly and preserving partial verified results…';
    default:
      return 'Scanning storage safely…';
  }
}

function formatExecPhaseHuman(phase: string | undefined, destLabel: string): string {
  switch (phase) {
    case 'validating':
      return 'Checking paths & active application locks…';
    case 'moving_to_trash':
      return `Moving items reversibly to ${destLabel}…`;
    case 'committing_ledger':
      return 'Updating recovery ledger & reconciling storage totals…';
    case 'cancelling':
      return 'Stopping cleanly and keeping items moved so far…';
    default:
      return `Moving items reversibly to ${destLabel}…`;
  }
}

function riskBadgeTone(tier: string): 'green' | 'amber' | 'red' | 'neutral' {
  switch (tier.toUpperCase()) {
    case 'GREEN':
      return 'green';
    case 'YELLOW':
      return 'amber';
    case 'RED':
      return 'red';
    default:
      return 'neutral';
  }
}

interface SelectableCleanupTarget {
  path: string;
  name: string;
  logical_bytes: number;
  allocated_bytes: number;
  modified_unix_ms: number;
  risk_tier: string;
  category: string;
  rule_id: string;
  hardlink_key: string | null;
}

function normalizeClientPath(raw: string): string {
  const trimmed = raw.trim().replace(/[\\/]+/g, '/');
  if (trimmed.length > 1 && trimmed.endsWith('/')) {
    return trimmed.slice(0, -1);
  }
  return trimmed;
}

function pruneClientNestedPaths(rawPaths: string[]): { kept: string[]; pruned: string[] } {
  const entries: Array<{ raw: string; norm: string; depth: number }> = [];
  const seen = new Set<string>();
  for (const raw of rawPaths) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const norm = normalizeClientPath(trimmed);
    const key = norm.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    entries.push({ raw: trimmed, norm, depth: norm.split('/').length });
  }
  entries.sort((a, b) => a.depth - b.depth);

  const keptLower = new Set<string>();
  const kept: string[] = [];
  const pruned: string[] = [];

  for (const entry of entries) {
    let hasAncestor = false;
    let slashIdx = entry.norm.lastIndexOf('/');
    while (slashIdx > 0) {
      const anc = entry.norm.slice(0, slashIdx).toLowerCase();
      if (keptLower.has(anc)) {
        hasAncestor = true;
        break;
      }
      slashIdx = entry.norm.lastIndexOf('/', slashIdx - 1);
    }
    if (hasAncestor) {
      pruned.push(entry.raw);
    } else {
      keptLower.add(entry.norm.toLowerCase());
      kept.push(entry.raw);
    }
  }
  return { kept, pruned };
}

const CandidateRow = React.memo<{
  item: CleanerCandidateItem;
  selected: boolean;
  expanded: boolean;
  unitMode: ByteUnitStandard;
  onToggleSelect: (path: string) => void;
  onToggleExpand: (id: string) => void;
}>(({ item, selected, expanded, unitMode, onToggleSelect, onToggleExpand }) => {
  const isRed = item.risk_tier === 'RED' || !item.eligible_for_selection;

  return (
    <div
      data-testid={`cleaner-item-${item.risk_tier.toLowerCase()}`}
      className={`rounded-xl border bg-[var(--solid-card-bg)] transition ${
        selected
          ? 'border-[var(--nexus-accent)]'
          : 'border-[var(--solid-card-border)]'
      }`}
    >
      <div className="px-3.5 py-2.5 flex items-center gap-3">
        {isRed ? (
          <div
            data-testid="cleaner-item-locked-guard"
            title="Protected RED item — locked against selection"
            className="h-5 w-5 rounded-md bg-rose-500/15 border border-rose-500/35 flex items-center justify-center shrink-0 text-[var(--status-danger-text)]"
          >
            <Lock className="w-3 h-3" />
          </div>
        ) : (
          <input
            type="checkbox"
            data-testid="cleaner-item-checkbox"
            checked={selected}
            onChange={() => onToggleSelect(item.path)}
            aria-label={`Select ${item.name}`}
            className="h-4 w-4 rounded cursor-pointer accent-sky-500 shrink-0"
          />
        )}

        <button
          type="button"
          data-testid="cleaner-item-expand-btn"
          onClick={() => onToggleExpand(item.id)}
          className="flex-1 min-w-0 text-left flex items-center justify-between gap-3 group"
        >
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-[var(--text-primary)] truncate max-w-[320px]">
                {item.name}
              </span>
              <Badge tone={riskBadgeTone(item.risk_tier)}>
                {item.risk_tier === 'GREEN'
                  ? 'GREEN • Verified Safe'
                  : item.risk_tier === 'YELLOW'
                    ? 'YELLOW • Review'
                    : 'RED • Protected'}
              </Badge>
              <span className="text-[10.5px] px-2 py-0.5 rounded-md solid-surface-subtle text-[var(--text-secondary)] truncate max-w-[220px]">
                {item.subcategory}
              </span>
              {item.in_use && <StatusBadge label="In Use" tone="danger" pulse />}
              {item.is_symlink && <StatusBadge label="Reparse / Symlink" tone="danger" />}
              {item.hardlink_key && <Badge tone="cyan">Hard-Linked</Badge>}
              {item.last_error && <Badge tone="amber">Action Skipped / Failed</Badge>}
            </div>
            <div className="text-[11px] font-mono text-[var(--text-muted)] truncate mt-0.5">
              {item.path}
            </div>
            {item.last_error && (
              <div className="text-[11px] text-[var(--status-warning-text)] truncate mt-0.5">
                {item.last_error}
              </div>
            )}
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="text-right tabular-nums">
              <div className="text-xs font-bold text-[var(--text-primary)]">
                {item.is_dir && item.logical_bytes === 0
                  ? 'Boundary'
                  : formatBytesWithUnit(item.logical_bytes, unitMode)}
              </div>
              {item.allocated_bytes > 0 && item.allocated_bytes !== item.logical_bytes && (
                <div className="text-[10px] text-[var(--text-muted)]">
                  {formatBytesWithUnit(item.allocated_bytes, unitMode)} on disk
                </div>
              )}
            </div>
            {expanded ? (
              <ChevronDown className="w-4 h-4 text-[var(--text-muted)]" />
            ) : (
              <ChevronRight className="w-4 h-4 text-[var(--text-muted)]" />
            )}
          </div>
        </button>
      </div>

      {expanded && (
        <div
          data-testid="cleaner-item-explanation"
          className="px-4 pb-3.5 pt-2.5 border-t border-[var(--solid-card-border)] bg-[var(--solid-card-subtle)] rounded-b-xl grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs"
        >
          <div>
            <span className="font-semibold text-[var(--text-primary)]">1. What it is: </span>
            <span className="text-[var(--text-secondary)]">{item.explanation.what_it_is}</span>
          </div>
          <div>
            <span className="font-semibold text-[var(--text-primary)]">2. Why flagged: </span>
            <span className="text-[var(--text-secondary)]">{item.explanation.why_flagged}</span>
          </div>
          <div>
            <span className="font-semibold text-[var(--text-primary)]">3. Created by: </span>
            <span className="text-[var(--text-secondary)]">{item.explanation.created_by}</span>
          </div>
          <div>
            <span className="font-semibold text-[var(--text-primary)]">4. Recreation: </span>
            <span className="text-[var(--text-secondary)]">
              {item.explanation.recreation_behavior}
            </span>
          </div>
          <div>
            <span className="font-semibold text-[var(--text-primary)]">5. Cleanup impact: </span>
            <span className="text-[var(--text-secondary)]">{item.explanation.deletion_impact}</span>
          </div>
          <div>
            <span className="font-semibold text-[var(--text-primary)]">6. Risk reason: </span>
            <span className="text-[var(--text-secondary)]">{item.explanation.risk_reason}</span>
          </div>
          <div className="md:col-span-2 flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-[var(--border-subtle)]">
            <div>
              <span className="font-semibold text-[var(--nexus-accent-ink)]">
                7. Recommended action:{' '}
              </span>
              <span className="text-[var(--text-primary)] font-medium">
                {item.explanation.recommended_action}
              </span>
            </div>
            <span className="text-[10px] font-mono text-[var(--text-muted)]">
              State: {item.item_state || 'AwaitingReview'} • Rule: {item.rule_id} • Modified:{' '}
              {new Date(item.modified_iso).toLocaleString()}
            </span>
          </div>
        </div>
      )}
    </div>
  );
});

/**
 * High-speed viewport virtualizer for large candidate lists (1,499 to 10,000+ items).
 * For small lists (<= 60 items), renders directly with natural DOM flow; for large lists,
 * mounts only the visible viewport slice + overscan so scrolling & selection stay at 60fps.
 */
const VirtualizedCandidateList: React.FC<{
  items: CleanerCandidateItem[];
  selectedPaths: Set<string>;
  expandedIds: Set<string>;
  unitMode: ByteUnitStandard;
  onToggleSelect: (path: string) => void;
  onToggleExpand: (id: string) => void;
}> = ({ items, selectedPaths, expandedIds, unitMode, onToggleSelect, onToggleExpand }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const VIEWPORT_HEIGHT = 460;
  const OVERSCAN = 6;

  // Reset scroll offset when filter shrinks list below current scroll
  useEffect(() => {
    if (containerRef.current && items.length < 20) {
      containerRef.current.scrollTop = 0;
      setScrollTop(0);
    }
  }, [items.length]);

  const layout = useMemo(() => {
    if (items.length <= 60) return null;
    const offsets = new Array<number>(items.length);
    const heights = new Array<number>(items.length);
    let acc = 0;
    for (let i = 0; i < items.length; i++) {
      offsets[i] = acc;
      const it = items[i];
      const h = expandedIds.has(it.id) ? 238 : it.last_error ? 86 : 68;
      heights[i] = h;
      acc += h;
    }
    return { offsets, heights, totalHeight: acc };
  }, [items, expandedIds]);

  if (!layout) {
    return (
      <div className="space-y-2 max-h-[460px] overflow-y-auto pr-1">
        {items.map((item) => (
          <CandidateRow
            key={item.id}
            item={item}
            selected={selectedPaths.has(item.path)}
            expanded={expandedIds.has(item.id)}
            unitMode={unitMode}
            onToggleSelect={onToggleSelect}
            onToggleExpand={onToggleExpand}
          />
        ))}
      </div>
    );
  }

  // Binary search start index from scrollTop
  let lo = 0;
  let hi = items.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (layout.offsets[mid] <= scrollTop) lo = mid;
    else hi = mid - 1;
  }
  const startIdx = Math.max(0, lo - OVERSCAN);
  let endIdx = lo;
  const maxVisibleBottom = scrollTop + VIEWPORT_HEIGHT;
  while (endIdx < items.length && layout.offsets[endIdx] < maxVisibleBottom) {
    endIdx += 1;
  }
  endIdx = Math.min(items.length, endIdx + OVERSCAN);

  const visibleSlice = items.slice(startIdx, endIdx);
  const topPad = layout.offsets[startIdx] || 0;
  const bottomPad = Math.max(
    0,
    layout.totalHeight -
      (endIdx < items.length
        ? layout.offsets[endIdx]
        : layout.totalHeight)
  );

  return (
    <div
      ref={containerRef}
      data-testid="cleaner-virtual-viewport"
      onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
      className="max-h-[460px] overflow-y-auto pr-1"
    >
      <div style={{ paddingTop: topPad, paddingBottom: bottomPad }} className="space-y-2">
        {visibleSlice.map((item) => (
          <CandidateRow
            key={item.id}
            item={item}
            selected={selectedPaths.has(item.path)}
            expanded={expandedIds.has(item.id)}
            unitMode={unitMode}
            onToggleSelect={onToggleSelect}
            onToggleExpand={onToggleExpand}
          />
        ))}
      </div>
    </div>
  );
};

export const SystemCleaner: React.FC<Props> = ({ notify }) => {
  const [activeTab, setActiveTab] = useState<CleanerTabId>(() => {
    if (typeof window !== 'undefined') {
      const h = window.location.hash.toLowerCase();
      if (h.includes('xray')) return 'xray';
    }
    return 'cleanup';
  });
  const [unitMode, setUnitMode] = useState<ByteUnitStandard>('SI');
  const [report, setReport] = useState<CleanerScanReport | null>(null);
  const [scanning, setScanning] = useState(false);
  const [progress, setProgress] = useState<CleanerScanProgress | null>(null);
  const [customScopePath, setCustomScopePath] = useState('');
  const [includeSystemCaches, setIncludeSystemCaches] = useState(true);
  const [includeDownloads, setIncludeDownloads] = useState(true);
  const [includeDuplicates, setIncludeDuplicates] = useState(true);

  const [riskFilter, setRiskFilter] = useState<RiskFilter>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [selectionCalc, setSelectionCalc] = useState<CleanerSelectionCalcResult | null>(null);

  const [confirmModalOpen, setConfirmModalOpen] = useState(false);
  const [pendingOperationId, setPendingOperationId] = useState<string>('');
  const [ackYellowReview, setAckYellowReview] = useState(false);
  const [executingTrash, setExecutingTrash] = useState(false);
  const [execProgress, setExecProgress] = useState<CleanerExecuteProgress | null>(null);
  const [lastExecResult, setLastExecResult] = useState<CleanerExecuteResult | null>(null);
  const [showBatchDetails, setShowBatchDetails] = useState(false);

  const [history, setHistory] = useState<CleanerMovedRecord[]>([]);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [selectedDriveIdx, setSelectedDriveIdx] = useState(0);
  const [showXrayTechDetails, setShowXrayTechDetails] = useState(false);

  const pollTimerRef = useRef<number | null>(null);
  const execPollTimerRef = useRef<number | null>(null);
  const activeClientScanSeqRef = useRef<number>(0);
  const maxSeenBackendGenRef = useRef<number>(0);

  const loadHistory = useCallback(async () => {
    try {
      const rows = await nexusRpc<CleanerMovedRecord[]>('cleaner_history', { limit: 150 });
      setHistory(rows);
    } catch {
      // ignore transient init errors
    }
  }, []);

  const applyDefaultGreenSelection = useCallback((rep: CleanerScanReport) => {
    const greenDefaults = new Set<string>();
    for (const c of rep.candidates) {
      if (c.risk_tier === 'GREEN' && c.eligible_for_selection) {
        greenDefaults.add(c.path);
      }
    }
    setSelectedPaths(greenDefaults);
    return greenDefaults.size;
  }, []);

  const runScan = useCallback(
    async (overrideRoots?: string[]) => {
      const mySeq = activeClientScanSeqRef.current + 1;
      activeClientScanSeqRef.current = mySeq;
      setScanning(true);
      setProgress(null);

      if (pollTimerRef.current) {
        window.clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }

      pollTimerRef.current = window.setInterval(async () => {
        if (activeClientScanSeqRef.current !== mySeq) return;
        try {
          const p = await nexusRpc<CleanerScanProgress>('cleaner_scan_progress');
          if (activeClientScanSeqRef.current !== mySeq) return;
          const bGen = p.scan_generation || 0;
          if (bGen >= maxSeenBackendGenRef.current) {
            maxSeenBackendGenRef.current = bGen;
            setProgress(p);
          }
        } catch {
          // ignore transient poll error
        }
      }, 180);

      try {
        const roots =
          overrideRoots !== undefined
            ? overrideRoots
            : customScopePath.trim()
              ? [customScopePath.trim()]
              : [];
        const res = await nexusRpc<CleanerScanReport>('cleaner_scan', {
          custom_roots: roots,
          include_system_temp_and_caches: includeSystemCaches,
          include_downloads_review: includeDownloads,
          include_duplicates: includeDuplicates,
        });
        if (activeClientScanSeqRef.current !== mySeq) return;
        if (res.scan_generation && res.scan_generation > maxSeenBackendGenRef.current) {
          maxSeenBackendGenRef.current = res.scan_generation;
        }
        setReport(res);
        applyDefaultGreenSelection(res);
        if (res.cancelled) {
          notify('Scan stopped cleanly — showing verified items examined so far.', 'info');
        } else {
          notify(
            `Examined ${res.files_scanned.toLocaleString()} files across ${res.dirs_scanned.toLocaleString()} folders in ${res.duration_ms}ms.`,
            'success'
          );
        }
      } catch (e: unknown) {
        if (activeClientScanSeqRef.current === mySeq) {
          notify(e instanceof Error ? e.message : String(e), 'error');
        }
      } finally {
        if (activeClientScanSeqRef.current === mySeq) {
          if (pollTimerRef.current) {
            window.clearInterval(pollTimerRef.current);
            pollTimerRef.current = null;
          }
          setScanning(false);
          setProgress(null);
          loadHistory();
        }
      }
    },
    [
      customScopePath,
      includeSystemCaches,
      includeDownloads,
      includeDuplicates,
      applyDefaultGreenSelection,
      loadHistory,
      notify,
    ]
  );

  useEffect(() => {
    let active = true;
    (async () => {
      await loadHistory();
      try {
        const cached = await nexusRpc<CleanerScanReport | null>('cleaner_latest_report');
        if (!active) return;
        if (cached) {
          setReport(cached);
          applyDefaultGreenSelection(cached);
        } else {
          runScan([]);
        }
      } catch {
        // ignore
      }
    })();
    return () => {
      active = false;
      if (pollTimerRef.current) window.clearInterval(pollTimerRef.current);
      if (execPollTimerRef.current) window.clearInterval(execPollTimerRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Unified O(1) lookup across Smart Cleanup candidates, Duplicate Finder copies, and Storage X-Ray largest files
  const selectableByPath = useMemo(() => {
    const map = new Map<string, SelectableCleanupTarget>();
    if (!report || !report.trash_available) return map;

    for (const c of report.candidates) {
      if (c.risk_tier !== 'RED' && c.eligible_for_selection) {
        map.set(c.path, {
          path: c.path,
          name: c.name,
          logical_bytes: c.logical_bytes,
          allocated_bytes: c.allocated_bytes,
          modified_unix_ms: c.modified_unix_ms,
          risk_tier: c.risk_tier,
          category: c.category,
          rule_id: c.rule_id,
          hardlink_key: c.hardlink_key,
        });
      }
    }

    for (const grp of report.duplicate_groups) {
      for (const f of grp.files) {
        if (!f.keep_primary && !map.has(f.path)) {
          const approxAlloc = Math.ceil(grp.each_bytes / 4096) * 4096;
          map.set(f.path, {
            path: f.path,
            name: f.name,
            logical_bytes: grp.each_bytes,
            allocated_bytes: approxAlloc,
            modified_unix_ms: f.modified_unix_ms,
            risk_tier: 'YELLOW',
            category: 'duplicates',
            rule_id: 'YELLOW_SHA256_DUPLICATE_COPY',
            hardlink_key: null,
          });
        }
      }
    }

    for (const lf of report.largest_files) {
      if (lf.risk_tier !== 'RED' && !map.has(lf.path)) {
        map.set(lf.path, {
          path: lf.path,
          name: lf.name,
          logical_bytes: lf.logical_bytes,
          allocated_bytes: lf.allocated_bytes,
          modified_unix_ms: 0,
          risk_tier: lf.risk_tier === 'GREEN' ? 'GREEN' : 'YELLOW',
          category: 'xray_large_file',
          rule_id:
            lf.risk_tier === 'GREEN'
              ? 'GREEN_VERIFIED_EPHEMERAL_CACHE'
              : 'YELLOW_XRAY_LARGE_FILE_REVIEW',
          hardlink_key: null,
        });
      }
    }

    return map;
  }, [report]);

  const greenSelectableCount = useMemo(() => {
    if (!report) return 0;
    let count = 0;
    for (const c of report.candidates) {
      if (c.risk_tier === 'GREEN' && c.eligible_for_selection) count += 1;
    }
    return count;
  }, [report]);

  // Synchronous O(N * depth) client-side deduplicated selection summary (< 2ms for 10,000+ items!)
  const localSelectionSummary = useMemo(() => {
    if (selectedPaths.size === 0 || selectableByPath.size === 0) {
      return {
        calc: {
          selected_count: 0,
          effective_deduplicated_count: 0,
          logical_reclaimable_bytes: 0,
          allocated_reclaimable_bytes: 0,
          green_count: 0,
          yellow_count: 0,
          blocked_red_count: 0,
          pruned_nested_paths: [],
        } as CleanerSelectionCalcResult,
        items: [] as SelectableCleanupTarget[],
      };
    }

    const validSelected: string[] = [];
    for (const p of selectedPaths) {
      if (selectableByPath.has(p)) validSelected.push(p);
    }

    const { kept, pruned } = pruneClientNestedPaths(validSelected);
    const seenHardlinks = new Set<string>();
    const items: SelectableCleanupTarget[] = [];
    let logicalBytes = 0;
    let allocatedBytes = 0;
    let greenCount = 0;
    let yellowCount = 0;

    for (const p of kept) {
      const target = selectableByPath.get(p);
      if (!target) continue;
      items.push(target);
      if (target.risk_tier === 'GREEN') greenCount += 1;
      else yellowCount += 1;

      if (target.hardlink_key) {
        if (!seenHardlinks.has(target.hardlink_key)) {
          seenHardlinks.add(target.hardlink_key);
          logicalBytes += target.logical_bytes;
          allocatedBytes += target.allocated_bytes;
        }
      } else {
        logicalBytes += target.logical_bytes;
        allocatedBytes += target.allocated_bytes;
      }
    }

    return {
      calc: {
        selected_count: selectedPaths.size,
        effective_deduplicated_count: items.length,
        logical_reclaimable_bytes: logicalBytes,
        allocated_reclaimable_bytes: allocatedBytes,
        green_count: greenCount,
        yellow_count: yellowCount,
        blocked_red_count: 0,
        pruned_nested_paths: pruned,
      } as CleanerSelectionCalcResult,
      items,
    };
  }, [selectedPaths, selectableByPath]);

  // Keep `selectionCalc` synced immediately with `localSelectionSummary`, and optionally refine via RPC only for small unknown sets
  useEffect(() => {
    setSelectionCalc(localSelectionSummary.calc);
    const arr = Array.from(selectedPaths);
    if (arr.length === 0) return;
    const hasUnknownPath = arr.some((p) => !selectableByPath.has(p));
    if (!hasUnknownPath) return;

    let cancelled = false;
    const timer = window.setTimeout(() => {
      nexusRpc<CleanerSelectionCalcResult>('cleaner_calculate_selection', { paths: arr })
        .then((calc) => {
          if (!cancelled && calc.effective_deduplicated_count > 0) {
            setSelectionCalc(calc);
          }
        })
        .catch(() => {});
    }, 35);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [selectedPaths, selectableByPath, localSelectionSummary]);

  const handleToggleSelect = useCallback((path: string) => {
    setSelectedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }, []);

  const handleToggleExpand = useCallback((id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const filteredCandidates = useMemo(() => {
    if (!report) return [];
    const q = searchQuery.trim().toLowerCase();
    return report.candidates.filter((c) => {
      if (riskFilter !== 'ALL' && c.risk_tier !== riskFilter) return false;
      if (categoryFilter !== 'ALL' && c.category !== categoryFilter) return false;
      if (
        q &&
        !c.name.toLowerCase().includes(q) &&
        !c.path.toLowerCase().includes(q) &&
        !c.subcategory.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [report, riskFilter, categoryFilter, searchQuery]);

  const selectedItemsList = localSelectionSummary.items;
  const effectiveCalc = selectionCalc ?? localSelectionSummary.calc;

  const hasSelectedYellow = useMemo(
    () => selectedItemsList.some((c) => c.risk_tier === 'YELLOW'),
    [selectedItemsList]
  );

  const openConfirmModal = useCallback(() => {
    setAckYellowReview(false);
    setPendingOperationId(
      `op_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`
    );
    setConfirmModalOpen(true);
  }, []);

  const handleReviewAndMoveClick = useCallback(() => {
    if (!report?.trash_available) {
      notify('Recycle Bin / System Trash is unavailable on this drive.', 'error');
      return;
    }
    if (localSelectionSummary.items.length > 0) {
      openConfirmModal();
      return;
    }
    if (greenSelectableCount > 0) {
      const count = applyDefaultGreenSelection(report);
      if (count > 0) {
        notify(
          `Selected ${count.toLocaleString()} verified safe GREEN item(s) for review.`,
          'info'
        );
        openConfirmModal();
        return;
      }
    }
    notify(
      'Check one or more items in the list first, then click Review & Move to Trash.',
      'info'
    );
  }, [
    report,
    localSelectionSummary.items.length,
    greenSelectableCount,
    applyDefaultGreenSelection,
    openConfirmModal,
    notify,
  ]);

  const handleSelectVisibleFiltered = useCallback(() => {
    setSelectedPaths((prev) => {
      const next = new Set(prev);
      for (const c of filteredCandidates) {
        if (c.risk_tier !== 'RED' && c.eligible_for_selection) {
          next.add(c.path);
        }
      }
      return next;
    });
  }, [filteredCandidates]);

  const handleSelectAllDuplicates = useCallback(() => {
    if (!report) return;
    let added = 0;
    setSelectedPaths((prev) => {
      const next = new Set(prev);
      for (const grp of report.duplicate_groups) {
        for (const f of grp.files) {
          if (!f.keep_primary && selectableByPath.has(f.path)) {
            if (!next.has(f.path)) added += 1;
            next.add(f.path);
          }
        }
      }
      return next;
    });
    if (added > 0) {
      notify(`Added ${added.toLocaleString()} redundant duplicate file(s) to selection.`, 'info');
    }
  }, [report, selectableByPath, notify]);

  const runTrashBatchItems = async (
    batchItems: SelectableCleanupTarget[],
    allowYellow: boolean,
    operationId?: string
  ) => {
    if (batchItems.length === 0) return;
    const totalBytes = batchItems.reduce((acc, c) => acc + c.logical_bytes, 0);
    setExecutingTrash(true);
    setExecProgress({
      running: true,
      cancelled: false,
      phase: 'validating',
      total_items: batchItems.length,
      processed_items: 0,
      moved_count: 0,
      skipped_count: 0,
      failed_count: 0,
      total_bytes: totalBytes,
      reclaimed_bytes: 0,
      percent: 3,
      current_item: '',
      elapsed_ms: 0,
    });

    if (execPollTimerRef.current) {
      window.clearInterval(execPollTimerRef.current);
      execPollTimerRef.current = null;
    }
    execPollTimerRef.current = window.setInterval(async () => {
      try {
        const ep = await nexusRpc<CleanerExecuteProgress>('cleaner_execute_progress');
        if (ep && (ep.running || ep.total_items > 0)) {
          setExecProgress(ep);
        }
      } catch {
        // ignore transient poll error
      }
    }, 80);

    const attemptedSet = new Set(batchItems.map((c) => c.path));

    try {
      const res = await nexusRpc<CleanerExecuteResult>('cleaner_execute_trash', {
        confirmed_by_user: true,
        allow_yellow_items: allowYellow,
        operation_id: operationId || `op_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
        items: batchItems.map((c) => ({
          path: c.path,
          expected_size_bytes: c.logical_bytes,
          expected_modified_unix_ms: c.modified_unix_ms,
          risk_tier: c.risk_tier,
          category: c.category,
          rule_id: c.rule_id,
        })),
      });

      setConfirmModalOpen(false);
      setAckYellowReview(false);
      setLastExecResult(res);
      setShowBatchDetails((res.failed_count || 0) > 0);

      // O(N) zero-latency reconciliation from verified backend report
      if (res.updated_report) {
        setReport(res.updated_report);
        const stillSelectable = new Set<string>();
        for (const c of res.updated_report.candidates) {
          if (c.eligible_for_selection && c.risk_tier !== 'RED') {
            stillSelectable.add(c.path);
          }
        }
        for (const grp of res.updated_report.duplicate_groups) {
          for (const f of grp.files) {
            if (!f.keep_primary) stillSelectable.add(f.path);
          }
        }
        for (const lf of res.updated_report.largest_files) {
          if (lf.risk_tier !== 'RED') stillSelectable.add(lf.path);
        }
        setSelectedPaths((prev) => {
          const next = new Set<string>();
          for (const p of prev) {
            if (!attemptedSet.has(p) && stillSelectable.has(p)) {
              next.add(p);
            }
          }
          return next;
        });
      } else {
        const refreshed = await nexusRpc<CleanerScanReport | null>('cleaner_latest_report');
        if (refreshed) {
          setReport(refreshed);
          applyDefaultGreenSelection(refreshed);
        }
      }

      const destLabel = sanitizeTrashLabel(res.trash_backend);
      const secStr =
        res.duration_ms !== undefined ? ` in ${(res.duration_ms / 1000).toFixed(2)}s` : '';
      if (res.moved_count > 0 && (res.failed_count || 0) === 0) {
        notify(
          `Moved ${res.moved_count.toLocaleString()} item(s) (${formatBytesWithUnit(
            res.reclaimed_bytes,
            unitMode
          )}) to ${destLabel}${secStr}${
            res.skipped_count > 0 ? ` • ${res.skipped_count} active in-use skipped` : ''
          }.`,
          'success'
        );
      } else if (res.moved_count > 0) {
        notify(
          `Moved ${res.moved_count.toLocaleString()} item(s) (${formatBytesWithUnit(
            res.reclaimed_bytes,
            unitMode
          )}) to ${destLabel}; ${res.failed_count || 0} failed, ${res.skipped_count} skipped.`,
          'info'
        );
      } else if ((res.failed_count || 0) === 0 && res.skipped_count > 0) {
        notify(
          `Remaining ${res.skipped_count.toLocaleString()} selected item(s) are currently in use by a running application.`,
          'info'
        );
      } else {
        notify(
          `No items were moved (${res.failed_count || 0} failed, ${res.skipped_count} skipped).`,
          'error'
        );
      }

      await loadHistory();
    } catch (e: unknown) {
      notify(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      if (execPollTimerRef.current) {
        window.clearInterval(execPollTimerRef.current);
        execPollTimerRef.current = null;
      }
      setExecutingTrash(false);
      setExecProgress(null);
    }
  };

  const handleExecuteMoveToTrash = async () => {
    if (selectedItemsList.length === 0) return;
    if (hasSelectedYellow && !ackYellowReview) {
      notify('Confirm review of YELLOW items before moving to Recycle Bin / Trash.', 'error');
      return;
    }
    await runTrashBatchItems(
      selectedItemsList,
      hasSelectedYellow && ackYellowReview,
      pendingOperationId || undefined
    );
  };

  const handleQuickCleanSafeGreen = async () => {
    if (!report || executingTrash) return;
    const greenTargets: SelectableCleanupTarget[] = [];
    for (const c of report.candidates) {
      if (c.risk_tier === 'GREEN' && c.eligible_for_selection) {
        const t = selectableByPath.get(c.path);
        if (t) greenTargets.push(t);
      }
    }
    if (greenTargets.length === 0) return;
    await runTrashBatchItems(greenTargets, false);
  };

  const handleRestoreItem = async (id: string) => {
    setRestoringId(id);
    try {
      const rec = await nexusRpc<CleanerMovedRecord>('cleaner_restore', { id });
      notify(`Restored ${rec.item_name} to ${rec.original_path}.`, 'success');
      await loadHistory();
      await runScan();
    } catch (e: unknown) {
      notify(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setRestoringId(null);
    }
  };

  const cleanTrashDestination = sanitizeTrashLabel(report?.trash_backend_label);
  const selectedEffCount = effectiveCalc.effective_deduplicated_count;
  const canReviewTrash = Boolean(report?.trash_available && selectableByPath.size > 0);

  return (
    <div data-testid="module-system-cleaner" className="space-y-4 pb-6">
      <SectionHeader
        title="System Cleaner & Storage X-Ray"
        subtitle="Clear storage overview, verified duplicate detection & reversible cleanup"
        icon={<Sparkles className="w-5 h-5" />}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {/* Unit Standard Toggle (Decimal SI MB/GB Default vs Binary IEC MiB/GiB) */}
            <div
              className="liquid-segmented-strip inline-flex items-center p-0.5 rounded-xl text-[11px]"
              role="group"
              aria-label="Storage byte unit standard"
            >
              {(['SI', 'IEC'] as ByteUnitStandard[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  data-testid={`cleaner-unit-${m.toLowerCase()}`}
                  onClick={() => setUnitMode(m)}
                  title={
                    m === 'SI'
                      ? 'Decimal units (1 MB = 1,000 KB, 1 GB = 1,000 MB)'
                      : 'Binary IEC units (1 MiB = 1,024 KiB, 1 GiB = 1,024 MiB)'
                  }
                  className={`px-2.5 py-1 rounded-lg font-semibold transition ${
                    unitMode === m
                      ? 'liquid-active-pill text-[var(--text-primary)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {m === 'SI' ? 'MB / GB' : 'MiB / GiB'}
                </button>
              ))}
            </div>

            {scanning ? (
              <GlassButton
                variant="danger"
                size="sm"
                testId="cleaner-cancel-scan-btn"
                icon={<Square className="w-3.5 h-3.5 fill-current" />}
                onClick={() => nexusRpc('cleaner_cancel_scan').catch(() => {})}
              >
                Stop Scan
              </GlassButton>
            ) : (
              <GlassButton
                variant="primary"
                size="sm"
                testId="cleaner-run-scan-btn"
                icon={<RefreshCw className="w-3.5 h-3.5" />}
                onClick={() => runScan()}
              >
                Scan Storage
              </GlassButton>
            )}
          </div>
        }
      />

      {/* Concise Scope & Reversible Protection Bar */}
      <GlassCard surface="glass" padding="p-4" testId="cleaner-workflow-banner">
        <div className="flex flex-wrap items-center justify-between gap-2.5 text-xs">
          <div className="flex items-center gap-2 min-w-0">
            <ShieldCheck className="w-4 h-4 text-[var(--status-success-text)] shrink-0" />
            <span className="text-[var(--text-secondary)]">
              Cleanup moves selected items reversibly to{' '}
              <strong className="text-[var(--text-primary)]">{cleanTrashDestination}</strong>
            </span>
          </div>

          {report && !scanning && (
            <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
              {report.files_scanned.toLocaleString()} files scanned across{' '}
              {report.dirs_scanned.toLocaleString()} folders
            </span>
          )}
        </div>

        {/* Scope & Scan Options Strip */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!scanning) runScan();
          }}
          className="mt-3 pt-3 border-t border-[var(--border-subtle)] flex flex-wrap items-center gap-3"
        >
          <div className="relative flex-1 min-w-[240px]">
            <FolderSearch className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              data-testid="cleaner-custom-root-input"
              value={customScopePath}
              onChange={(e) => setCustomScopePath(e.target.value)}
              placeholder="Default safe scopes (Verified Caches, System Temp, Downloads) — or enter a folder path to X-Ray…"
              className="liquid-input w-full rounded-xl pl-9 pr-3 py-1.5 text-xs"
            />
          </div>
          <label className="inline-flex items-center gap-1.5 text-xs text-[var(--text-secondary)] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={includeSystemCaches}
              onChange={(e) => setIncludeSystemCaches(e.target.checked)}
              className="rounded accent-sky-500"
            />
            <span>Temp & Caches</span>
          </label>
          <label className="inline-flex items-center gap-1.5 text-xs text-[var(--text-secondary)] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={includeDownloads}
              onChange={(e) => setIncludeDownloads(e.target.checked)}
              className="rounded accent-sky-500"
            />
            <span>Downloads</span>
          </label>
          <label className="inline-flex items-center gap-1.5 text-xs text-[var(--text-secondary)] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={includeDuplicates}
              onChange={(e) => setIncludeDuplicates(e.target.checked)}
              className="rounded accent-sky-500"
            />
            <span>SHA-256 Duplicates</span>
          </label>
        </form>

        {/* Honest Backend-Driven Live Scan Progress Panel (Zero Fabricated Percentages!) */}
        {scanning && (
          <div
            data-testid="cleaner-live-progress"
            className="mt-3 p-3 rounded-xl solid-surface-subtle space-y-2 text-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Loader2 className="w-4 h-4 text-[var(--nexus-accent-ink)] animate-spin shrink-0" />
                <span className="font-semibold text-[var(--text-primary)]">
                  {formatPhaseHuman(progress?.phase)}
                </span>
              </div>
              <span className="font-mono text-[11px] text-[var(--text-secondary)] tabular-nums">
                Elapsed: {((progress?.elapsed_ms || 0) / 1000).toFixed(1)}s
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-[11px] tabular-nums">
              <div className="px-2.5 py-1.5 rounded-lg bg-[var(--solid-card-bg)] border border-[var(--solid-card-border)]">
                <div className="text-[var(--text-muted)]">Discovered</div>
                <div className="font-bold text-[var(--text-primary)]">
                  {(progress?.files_discovered ?? progress?.files_scanned ?? 0).toLocaleString()}
                </div>
              </div>
              <div className="px-2.5 py-1.5 rounded-lg bg-[var(--solid-card-bg)] border border-[var(--solid-card-border)]">
                <div className="text-[var(--text-muted)]">Examined</div>
                <div className="font-bold text-[var(--text-primary)]">
                  {(progress?.files_scanned || 0).toLocaleString()}
                </div>
              </div>
              <div className="px-2.5 py-1.5 rounded-lg bg-[var(--solid-card-bg)] border border-[var(--solid-card-border)]">
                <div className="text-[var(--text-muted)]">Bytes Walked</div>
                <div className="font-bold text-[var(--nexus-accent-ink)]">
                  {formatBytesWithUnit(progress?.bytes_walked || 0, unitMode)}
                </div>
              </div>
              <div className="px-2.5 py-1.5 rounded-lg bg-[var(--solid-card-bg)] border border-[var(--solid-card-border)]">
                <div className="text-[var(--text-muted)]">SHA-256 Hashed</div>
                <div className="font-bold text-[var(--text-primary)]">
                  {(progress?.files_hashed || 0).toLocaleString()}
                </div>
              </div>
              <div className="px-2.5 py-1.5 rounded-lg bg-[var(--solid-card-bg)] border border-[var(--solid-card-border)]">
                <div className="text-[var(--text-muted)]">Duplicates</div>
                <div className="font-bold text-[var(--text-primary)]">
                  {(progress?.duplicates_identified || 0).toLocaleString()}
                </div>
              </div>
              <div className="px-2.5 py-1.5 rounded-lg bg-[var(--solid-card-bg)] border border-[var(--solid-card-border)]">
                <div className="text-[var(--text-muted)]">Skipped / Inacc.</div>
                <div className="font-bold text-[var(--text-secondary)]">
                  {(
                    (progress?.files_skipped || 0) +
                    (progress?.files_inaccessible || 0) +
                    (progress?.symlinks_skipped || 0)
                  ).toLocaleString()}
                </div>
              </div>
            </div>

            {progress?.current_path && (
              <div className="font-mono text-[11px] text-[var(--text-muted)] truncate">
                Current: {progress.current_path}
              </div>
            )}
          </div>
        )}
      </GlassCard>

      <AnimatedTabViewport activeKey={activeTab} className="space-y-4">
      {/* Cleanup Tier Summary Cards (shown on Smart Cleanup tab only so Storage X-Ray stays clean) */}
      {activeTab === 'cleanup' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
          <TelemetryCard
            interactive
            testId="cleaner-kpi-green"
            onClick={() => {
              setActiveTab('cleanup');
              setRiskFilter('GREEN');
            }}
          >
            <div className="flex items-center justify-between">
              <span className="nexus-eyebrow">GREEN • Verified Safe</span>
              <ShieldCheck className="w-4 h-4 text-[var(--status-success-text)]" />
            </div>
            <div className="nexus-metric-lg text-[var(--status-success-text)] mt-1.5">
              {formatBytesWithUnit(report?.safe_green_reclaimable_bytes || 0, unitMode)}
            </div>
            <p className="text-[11px] text-[var(--text-muted)] mt-1">
              Verified caches & temp files
            </p>
          </TelemetryCard>

          <TelemetryCard
            interactive
            testId="cleaner-kpi-yellow"
            onClick={() => {
              setActiveTab('cleanup');
              setRiskFilter('YELLOW');
            }}
          >
            <div className="flex items-center justify-between">
              <span className="nexus-eyebrow">YELLOW • Review</span>
              <AlertTriangle className="w-4 h-4 text-[var(--status-warning-text)]" />
            </div>
            <div className="nexus-metric-lg text-[var(--status-warning-text)] mt-1.5">
              {formatBytesWithUnit(report?.review_yellow_bytes || 0, unitMode)}
            </div>
            <p className="text-[11px] text-[var(--text-muted)] mt-1">
              Installers, archives & manual review items
            </p>
          </TelemetryCard>

          <TelemetryCard
            interactive
            testId="cleaner-kpi-duplicates"
            onClick={() => setActiveTab('duplicates')}
          >
            <div className="flex items-center justify-between">
              <span className="nexus-eyebrow">Verified Duplicates</span>
              <Copy className="w-4 h-4 text-[var(--nexus-accent-ink)]" />
            </div>
            <div className="nexus-metric-lg text-[var(--text-primary)] mt-1.5">
              {formatBytesWithUnit(report?.duplicate_reclaimable_bytes || 0, unitMode)}
            </div>
            <p className="text-[11px] text-[var(--text-muted)] mt-1">
              {report?.duplicate_groups.length || 0} content-verified group(s)
            </p>
          </TelemetryCard>

          <TelemetryCard
            interactive
            testId="cleaner-kpi-protected"
            onClick={() => {
              setActiveTab('cleanup');
              setRiskFilter('RED');
            }}
          >
            <div className="flex items-center justify-between">
              <span className="nexus-eyebrow">RED • Protected</span>
              <Lock className="w-4 h-4 text-[var(--status-danger-text)]" />
            </div>
            <div className="nexus-metric-lg text-[var(--text-primary)] mt-1.5">
              {(report?.protected_boundaries_honored || 0).toLocaleString()} Locked
            </div>
            <p className="text-[11px] text-[var(--text-muted)] mt-1">
              Active & system-critical items protected
            </p>
          </TelemetryCard>
        </div>
      )}

      {/* Segmented Workspace Navigation + Immediate Action CTA */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedGlassBar<CleanerTabId>
          layoutId="cleaner-tabs"
          value={activeTab}
          onChange={setActiveTab}
          options={[
            {
              id: 'cleanup',
              label: 'Smart Cleanup',
              icon: <Sparkles className="w-3.5 h-3.5" />,
              badge: report?.candidates.length || 0,
              testId: 'cleaner-tab-cleanup',
            },
            {
              id: 'xray',
              label: 'Storage X-Ray',
              icon: <Layers className="w-3.5 h-3.5" />,
              badge: report?.largest_files.length || 0,
              testId: 'cleaner-tab-xray',
            },
            {
              id: 'duplicates',
              label: 'Duplicate Finder',
              icon: <Copy className="w-3.5 h-3.5" />,
              badge: report?.duplicate_groups.length || 0,
              testId: 'cleaner-tab-duplicates',
            },
            {
              id: 'history',
              label: 'Trash & Recovery',
              icon: <History className="w-3.5 h-3.5" />,
              badge: history.filter((h) => h.status === 'trashed').length,
              testId: 'cleaner-tab-history',
            },
          ]}
        />

        {report && (
          <div className="flex flex-wrap items-center gap-2">
            {activeTab === 'cleanup' && (
              <>
                <GlassButton
                  size="sm"
                  variant="secondary"
                  testId="cleaner-select-green-btn"
                  onClick={() => applyDefaultGreenSelection(report)}
                >
                  Select Safe (GREEN)
                </GlassButton>
                <GlassButton
                  size="sm"
                  variant="ghost"
                  testId="cleaner-select-visible-btn"
                  onClick={handleSelectVisibleFiltered}
                >
                  Select Visible
                </GlassButton>
                <GlassButton
                  size="sm"
                  variant="ghost"
                  testId="cleaner-clear-selection-btn"
                  onClick={() => setSelectedPaths(new Set())}
                >
                  Clear
                </GlassButton>
              </>
            )}
            {activeTab === 'cleanup' && greenSelectableCount > 0 && report.trash_available && (
              <GlassButton
                size="sm"
                variant="secondary"
                testId="cleaner-quick-clean-green-btn"
                loading={executingTrash && !confirmModalOpen}
                disabled={executingTrash}
                icon={<Sparkles className="w-3.5 h-3.5" />}
                onClick={handleQuickCleanSafeGreen}
                title="Immediately move all verified safe GREEN cache & temp files to Recycle Bin / Trash"
              >
                Quick Clean Safe (
                {formatBytesWithUnit(report.safe_green_reclaimable_bytes, unitMode)})
              </GlassButton>
            )}
            {(selectedEffCount > 0 || (activeTab !== 'history' && greenSelectableCount > 0)) && (
              <GlassButton
                size="sm"
                variant="primary"
                testId="cleaner-top-move-trash-btn"
                disabled={!canReviewTrash || executingTrash}
                icon={<Trash2 className="w-3.5 h-3.5" />}
                onClick={handleReviewAndMoveClick}
              >
                {selectedEffCount > 0
                  ? `Move ${selectedEffCount.toLocaleString()} Selected (${formatBytesWithUnit(
                      effectiveCalc.logical_reclaimable_bytes,
                      unitMode
                    )})`
                  : `Review & Move Safe (${formatBytesWithUnit(
                      report.safe_green_reclaimable_bytes,
                      unitMode
                    )})`}
              </GlassButton>
            )}
          </div>
        )}
      </div>

      {/* Inline Real-Time Cleanup Progress Bar (when running Quick Clean Safe) */}
      {executingTrash && !confirmModalOpen && execProgress && (
        <GlassCard padding="p-4" testId="cleaner-inline-exec-progress" className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <Loader2 className="w-4 h-4 text-[var(--nexus-accent-ink)] animate-spin shrink-0" />
              <span className="font-semibold text-[var(--text-primary)]">
                {formatExecPhaseHuman(execProgress.phase, cleanTrashDestination)}
              </span>
            </div>
            <div className="flex items-center gap-2.5 tabular-nums">
              <span className="font-bold text-[var(--nexus-accent-ink)]">
                {Math.round(execProgress.percent)}%
              </span>
              <span className="font-mono text-[11px] text-[var(--text-muted)]">
                {(execProgress.elapsed_ms / 1000).toFixed(1)}s
              </span>
              <GlassButton
                size="sm"
                variant="danger"
                icon={<Square className="w-3 h-3 fill-current" />}
                onClick={() => nexusRpc('cleaner_cancel_execute').catch(() => {})}
              >
                Stop
              </GlassButton>
            </div>
          </div>
          <div className="w-full h-2.5 rounded-full bg-[var(--solid-card-subtle)] border border-[var(--solid-card-border)] overflow-hidden">
            <div
              data-testid="cleaner-exec-progress-bar"
              className="h-full rounded-full transition-all duration-150 ease-out"
              style={{
                width: `${Math.max(3, Math.min(100, execProgress.percent))}%`,
                background: 'var(--cta-gradient)',
              }}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-secondary)] tabular-nums">
            <span>
              <strong>{execProgress.processed_items.toLocaleString()}</strong> /{' '}
              {execProgress.total_items.toLocaleString()} item(s) •{' '}
              <strong>{formatBytesWithUnit(execProgress.reclaimed_bytes, unitMode)}</strong> /{' '}
              {formatBytesWithUnit(execProgress.total_bytes, unitMode)}
              {execProgress.skipped_count > 0
                ? ` • ${execProgress.skipped_count} active in-use skipped`
                : ''}
            </span>
            {execProgress.current_item && (
              <span className="font-mono text-[var(--text-muted)] truncate max-w-[320px]">
                {execProgress.current_item}
              </span>
            )}
          </div>
        </GlassCard>
      )}

      {/* Verified Batch Execution Audit Banner (Honest Space Disposition + Per-Item Breakdown) */}
      {lastExecResult && (
        <GlassCard padding="p-4" testId="cleaner-exec-result-banner" className="space-y-2.5">
          <div className="flex flex-wrap items-start justify-between gap-3 text-xs">
            <div className="flex items-start gap-2.5 min-w-0">
              {lastExecResult.moved_count > 0 ? (
                <CheckCircle2 className="w-4 h-4 text-[var(--status-success-text)] shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-[var(--status-warning-text)] shrink-0 mt-0.5" />
              )}
              <div className="space-y-1 min-w-0">
                <div>
                  <span className="font-semibold text-[var(--text-primary)]">
                    Cleanup Verification Summary:{' '}
                  </span>
                  <span className="text-[var(--text-secondary)]">
                    Requested <strong>{lastExecResult.requested_count.toLocaleString()}</strong> •
                    Moved & Verified{' '}
                    <strong className="text-[var(--status-success-text)]">
                      {lastExecResult.moved_count.toLocaleString()}
                    </strong>{' '}
                    (
                    <strong>
                      {formatBytesWithUnit(lastExecResult.reclaimed_bytes, unitMode)}
                    </strong>
                    ) to <strong>{sanitizeTrashLabel(lastExecResult.trash_backend)}</strong>
                    {(lastExecResult.failed_count || 0) > 0
                      ? ` • ${lastExecResult.failed_count} failed`
                      : ''}
                    {lastExecResult.skipped_count > 0
                      ? ` • ${lastExecResult.skipped_count} skipped`
                      : ''}
                    {(lastExecResult.no_longer_present_count || 0) > 0
                      ? ` • ${lastExecResult.no_longer_present_count} already absent`
                      : ''}
                    {lastExecResult.duration_ms !== undefined
                      ? lastExecResult.duration_ms >= 1000
                        ? ` (${(lastExecResult.duration_ms / 1000).toFixed(2)}s)`
                        : ` (${lastExecResult.duration_ms}ms)`
                      : ''}
                    .
                  </span>
                </div>
                <p className="text-[11px] text-[var(--text-muted)]">
                  <strong>Disk Space Note:</strong> Moved items were removed from their original
                  folders and placed reversibly in{' '}
                  {sanitizeTrashLabel(lastExecResult.trash_backend)}. They continue occupying disk
                  space inside the Recycle Bin / Trash until you empty it.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {lastExecResult.records.some((r) => r.status !== 'trashed') && (
                <GlassButton
                  size="sm"
                  variant="ghost"
                  onClick={() => setShowBatchDetails((v) => !v)}
                >
                  {showBatchDetails ? 'Hide Item Diagnostics' : 'Inspect Skipped / Failed'}
                </GlassButton>
              )}
              <GlassButton
                size="sm"
                variant="secondary"
                onClick={() => setActiveTab('history')}
                icon={<ArchiveRestore className="w-3.5 h-3.5" />}
              >
                Recovery Ledger
              </GlassButton>
            </div>
          </div>

          {showBatchDetails && (
            <div className="pt-2 border-t border-[var(--border-subtle)] space-y-1.5 max-h-40 overflow-y-auto text-[11px]">
              {lastExecResult.records
                .filter((r) => r.status !== 'trashed')
                .slice(0, 50)
                .map((rec) => (
                  <div
                    key={rec.id}
                    className="px-2.5 py-1.5 rounded-lg solid-surface-subtle flex flex-wrap items-center justify-between gap-2"
                  >
                    <span className="font-mono truncate max-w-[420px] text-[var(--text-primary)]">
                      {rec.original_path}
                    </span>
                    <span className="text-[var(--status-warning-text)]">
                      [{rec.status.toUpperCase()}] {rec.error_msg || 'Skipped by safety rule'}
                    </span>
                  </div>
                ))}
            </div>
          )}
        </GlassCard>
      )}

      {/* TAB 1: SMART CLEANUP */}
      {activeTab === 'cleanup' && (
        <div className="space-y-4">
          <GlassCard padding="p-4" className="space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-1.5">
                {(['ALL', 'GREEN', 'YELLOW', 'RED'] as RiskFilter[]).map((rf) => (
                  <button
                    key={rf}
                    type="button"
                    data-testid={`cleaner-filter-${rf.toLowerCase()}`}
                    onClick={() => setRiskFilter(rf)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition ${
                      riskFilter === rf
                        ? 'liquid-active-pill text-[var(--text-primary)]'
                        : 'liquid-glass-subtle glass-hover text-[var(--text-secondary)]'
                    }`}
                  >
                    {rf === 'ALL' ? 'All Tiers' : rf}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                  aria-label="Filter cleanup category"
                  className="liquid-input rounded-xl px-3 py-1.5 text-xs"
                >
                  <option value="ALL">All Categories</option>
                  {(report?.categories || []).map((cat) => (
                    <option key={cat.category} value={cat.category}>
                      {cat.label} ({cat.item_count.toLocaleString()})
                    </option>
                  ))}
                </select>

                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter items or paths…"
                    aria-label="Filter items or paths"
                    className="liquid-input rounded-xl pl-8 pr-3 py-1.5 text-xs w-52"
                  />
                </div>
              </div>
            </div>

            {filteredCandidates.length === 0 ? (
              <EmptyStatePanel
                icon={<ShieldCheck className="w-7 h-7" />}
                title={
                  scanning
                    ? 'Scanning storage safely…'
                    : 'No cleanup items in the current filter'
                }
                description="All verified cache items in this view are clean, or switch tier filters / scan a custom directory to inspect detailed 7-part item provenance."
              />
            ) : (
              <VirtualizedCandidateList
                items={filteredCandidates}
                selectedPaths={selectedPaths}
                expandedIds={expandedIds}
                unitMode={unitMode}
                onToggleSelect={handleToggleSelect}
                onToggleExpand={handleToggleExpand}
              />
            )}

            {/* Zero-Double-Counting Live Selection & Action Footer */}
            <div
              data-testid="cleaner-selection-bar"
              className="pt-3 border-t border-[var(--solid-card-border)] flex flex-wrap items-center justify-between gap-3"
            >
              <div className="space-y-0.5">
                <div className="text-xs font-semibold text-[var(--text-primary)] tabular-nums">
                  Selected:{' '}
                  <span data-testid="cleaner-selected-count">
                    {selectedEffCount.toLocaleString()}
                  </span>{' '}
                  deduplicated item(s) •{' '}
                  <span
                    data-testid="cleaner-selected-bytes"
                    className="text-[var(--nexus-accent-ink)]"
                  >
                    {formatBytesWithUnit(effectiveCalc.logical_reclaimable_bytes, unitMode)}
                  </span>{' '}
                  logical (
                  {formatBytesWithUnit(effectiveCalc.allocated_reclaimable_bytes, unitMode)}{' '}
                  physical disk allocation)
                </div>
                <div className="text-[11px] text-[var(--text-muted)]">
                  {selectedEffCount === 0 && greenSelectableCount > 0 ? (
                    <span>
                      {greenSelectableCount.toLocaleString()} verified safe GREEN item(s) ready (
                      {formatBytesWithUnit(report?.safe_green_reclaimable_bytes || 0, unitMode)}) —
                      click <strong>Review &amp; Move to Trash</strong> or check items above
                    </span>
                  ) : (
                    <>
                      {effectiveCalc.green_count.toLocaleString()} GREEN safe •{' '}
                      {effectiveCalc.yellow_count.toLocaleString()} YELLOW review • 0 RED allowed
                      (hardlinks &amp; parent/child paths deduplicated)
                    </>
                  )}
                </div>
              </div>

              <GlassButton
                variant="primary"
                size="md"
                testId="cleaner-review-trash-btn"
                disabled={!canReviewTrash}
                icon={<Trash2 className="w-4 h-4" />}
                onClick={handleReviewAndMoveClick}
              >
                Review &amp; Move to Trash
              </GlassButton>
            </div>
          </GlassCard>
        </div>
      )}

      {/* TAB 2: STORAGE X-RAY — CLEAR STORAGE OVERVIEW */}
      {activeTab === 'xray' && (
        <div data-testid="cleaner-xray-view" className="space-y-4">
          {!report ? (
            <EmptyStatePanel
              icon={<HardDrive className="w-7 h-7" />}
              title={scanning ? 'Scanning storage…' : 'Ready to inspect storage'}
              description="Run a storage scan to view drive capacity, space usage by category, largest files and folders, and content-verified duplicates."
              action={
                !scanning ? (
                  <GlassButton
                    size="sm"
                    variant="primary"
                    onClick={() => runScan()}
                    icon={<RefreshCw className="w-3.5 h-3.5" />}
                  >
                    Scan Storage Now
                  </GlassButton>
                ) : undefined
              }
            />
          ) : (
            <>
              {/* 1. Clear Drive Capacity Overview: Total, Used, Available */}
              {report.drives.length > 0 && (() => {
                const safeIdx = Math.min(selectedDriveIdx, report.drives.length - 1);
                const activeDrive = report.drives[safeIdx] || report.drives[0];
                const clampedPct = Math.max(0, Math.min(100, activeDrive.used_pct));
                return (
                  <GlassCard
                    padding="p-5"
                    testId="xray-capacity-summary"
                    className="space-y-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                        <HardDrive className="w-4 h-4 text-[var(--nexus-accent-ink)]" />
                        <span>Drive Capacity — {activeDrive.mount_point}</span>
                      </div>
                      {report.drives.length > 1 && (
                        <div className="liquid-segmented-strip inline-flex items-center p-0.5 rounded-xl text-[11px]">
                          {report.drives.slice(0, 6).map((drv, idx) => (
                            <button
                              key={drv.mount_point}
                              type="button"
                              onClick={() => setSelectedDriveIdx(idx)}
                              className={`px-2.5 py-1 rounded-lg font-semibold transition ${
                                idx === safeIdx
                                  ? 'liquid-active-pill text-[var(--text-primary)]'
                                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                              }`}
                            >
                              {drv.mount_point}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 tabular-nums">
                      <div className="rounded-xl solid-surface-subtle px-4 py-3">
                        <div className="text-xs text-[var(--text-muted)]">Total Capacity</div>
                        <div
                          data-testid="xray-total-capacity"
                          className="text-lg font-bold text-[var(--text-primary)] mt-0.5"
                        >
                          {formatBytesWithUnit(activeDrive.total_bytes, unitMode)}
                        </div>
                      </div>
                      <div className="rounded-xl solid-surface-subtle px-4 py-3">
                        <div className="text-xs text-[var(--text-muted)]">Used Space</div>
                        <div
                          data-testid="xray-used-space"
                          className="text-lg font-bold text-[var(--text-primary)] mt-0.5"
                        >
                          {formatBytesWithUnit(activeDrive.used_bytes, unitMode)}
                        </div>
                      </div>
                      <div className="rounded-xl solid-surface-subtle px-4 py-3">
                        <div className="text-xs text-[var(--text-muted)]">Available Space</div>
                        <div
                          data-testid="xray-available-space"
                          className="text-lg font-bold text-[var(--nexus-accent-ink)] mt-0.5"
                        >
                          {formatBytesWithUnit(activeDrive.available_bytes, unitMode)}
                        </div>
                      </div>
                    </div>

                    <div className="h-2 rounded-full glass-track overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{
                          width: `${clampedPct}%`,
                          backgroundColor:
                            clampedPct > 88
                              ? '#f43f5e'
                              : clampedPct > 75
                                ? '#f59e0b'
                                : 'var(--nexus-accent)',
                        }}
                      />
                    </div>
                  </GlassCard>
                );
              })()}

              {/* 2. Single Concise Breakdown by Meaningful Categories */}
              <GlassCard
                padding="p-5"
                testId="xray-usage-breakdown"
                className="space-y-3.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="nexus-heading-md">Scanned Space by Category</h3>
                  <span className="text-xs text-[var(--text-muted)] tabular-nums">
                    {formatBytesWithUnit(report.total_logical_bytes_walked, unitMode)} scanned
                  </span>
                </div>

                {report.type_breakdown.length === 0 ? (
                  <p className="text-xs text-[var(--text-muted)]">
                    No files indexed in the selected scan scope.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {report.type_breakdown.map((tb) => (
                      <div key={tb.group} className="space-y-1">
                        <div className="flex items-center justify-between text-xs tabular-nums">
                          <span className="font-medium text-[var(--text-primary)]">
                            {tb.group}
                          </span>
                          <span className="text-[var(--text-secondary)]">
                            {formatBytesWithUnit(tb.logical_bytes, unitMode)} ({tb.share_pct}%)
                          </span>
                        </div>
                        <div className="h-1.5 rounded-full glass-track overflow-hidden">
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${Math.max(2, Math.min(100, tb.share_pct))}%`,
                              backgroundColor: 'var(--nexus-accent)',
                            }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </GlassCard>

              {/* 3. Largest Folders and Largest Files */}
              <div
                data-testid="xray-largest-items"
                className="grid grid-cols-1 lg:grid-cols-2 gap-4"
              >
                <GlassCard
                  padding="p-5"
                  testId="xray-largest-folders"
                  className="space-y-3"
                >
                  <h3 className="nexus-heading-md">Largest Folders</h3>
                  {report.largest_folders.length === 0 ? (
                    <p className="text-xs text-[var(--text-muted)]">
                      No folders recorded in current scope.
                    </p>
                  ) : (
                    <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                      {report.largest_folders.slice(0, 10).map((fld) => (
                        <div
                          key={fld.path}
                          className="px-3 py-2 rounded-xl solid-surface-subtle flex items-center justify-between gap-3 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="font-semibold text-[var(--text-primary)] truncate">
                              {fld.name}
                            </div>
                            <div className="text-[11px] font-mono text-[var(--text-muted)] truncate">
                              {fld.path}
                            </div>
                          </div>
                          <div className="font-semibold text-[var(--text-primary)] tabular-nums shrink-0">
                            {formatBytesWithUnit(fld.logical_bytes, unitMode)}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </GlassCard>

                <GlassCard
                  padding="p-5"
                  testId="xray-largest-files"
                  className="space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="nexus-heading-md">Largest Files</h3>
                    <span className="text-[11px] text-[var(--text-muted)]">
                      Check files to queue for Trash
                    </span>
                  </div>
                  {report.largest_files.length === 0 ? (
                    <p className="text-xs text-[var(--text-muted)]">
                      No large files (≥ {formatBytesWithUnit(65536, unitMode)}) in current scope.
                    </p>
                  ) : (
                    <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                      {report.largest_files.slice(0, 10).map((lf) => {
                        const isSelectable = lf.risk_tier !== 'RED' && selectableByPath.has(lf.path);
                        const isChecked = selectedPaths.has(lf.path);
                        return (
                          <div
                            key={lf.path}
                            className={`px-3 py-2 rounded-xl border transition flex items-center justify-between gap-3 text-xs ${
                              isChecked
                                ? 'border-[var(--nexus-accent)] solid-surface-subtle'
                                : 'border-transparent solid-surface-subtle'
                            }`}
                          >
                            <div className="flex items-center gap-2.5 min-w-0 flex-1">
                              {isSelectable ? (
                                <input
                                  type="checkbox"
                                  data-testid="xray-large-file-checkbox"
                                  checked={isChecked}
                                  onChange={() => handleToggleSelect(lf.path)}
                                  aria-label={`Select ${lf.name}`}
                                  className="h-4 w-4 rounded accent-sky-500 cursor-pointer shrink-0"
                                />
                              ) : (
                                <div
                                  title="Protected system or active file"
                                  className="h-5 w-5 rounded-md bg-rose-500/15 border border-rose-500/35 flex items-center justify-center shrink-0 text-[var(--status-danger-text)]"
                                >
                                  <Lock className="w-3 h-3" />
                                </div>
                              )}
                              <div className="min-w-0">
                                <div className="font-semibold text-[var(--text-primary)] truncate">
                                  {lf.name}
                                </div>
                                <div className="text-[11px] font-mono text-[var(--text-muted)] truncate">
                                  {lf.path}
                                </div>
                              </div>
                            </div>
                            <div className="font-semibold text-[var(--text-primary)] tabular-nums shrink-0">
                              {formatBytesWithUnit(lf.logical_bytes, unitMode)}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </GlassCard>
              </div>

              {/* 4. Verified Duplicate Files (shown when relevant) */}
              {report.duplicate_groups.length > 0 && (
                <GlassCard
                  padding="p-5"
                  testId="xray-verified-duplicates"
                  className="space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="nexus-heading-md">Verified Duplicate Files</h3>
                      <p className="text-xs text-[var(--text-muted)] mt-0.5 tabular-nums">
                        {report.duplicate_groups.length} content-verified SHA-256 group(s) •{' '}
                        <strong className="text-[var(--text-primary)]">
                          {formatBytesWithUnit(report.duplicate_reclaimable_bytes, unitMode)}
                        </strong>{' '}
                        recoverable while keeping one primary copy
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <GlassButton
                        size="sm"
                        variant="ghost"
                        testId="xray-select-duplicates-btn"
                        onClick={handleSelectAllDuplicates}
                      >
                        Select Redundant Copies
                      </GlassButton>
                      <GlassButton
                        size="sm"
                        variant="secondary"
                        testId="xray-open-duplicates-btn"
                        onClick={() => setActiveTab('duplicates')}
                        icon={<Copy className="w-3.5 h-3.5" />}
                      >
                        Review Duplicates
                      </GlassButton>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    {report.duplicate_groups.slice(0, 5).map((grp) => (
                      <div
                        key={grp.group_id}
                        className="px-3 py-2 rounded-xl solid-surface-subtle flex items-center justify-between gap-3 text-xs tabular-nums"
                      >
                        <div className="min-w-0">
                          <span className="font-semibold text-[var(--text-primary)] truncate">
                            {grp.files[0]?.name || 'Duplicate file'}
                          </span>
                          <span className="text-[var(--text-muted)]">
                            {' '}
                            • {grp.count} identical copies
                          </span>
                        </div>
                        <span className="font-semibold text-[var(--status-warning-text)] shrink-0">
                          {formatBytesWithUnit(grp.redundant_bytes, unitMode)} redundant
                        </span>
                      </div>
                    ))}
                  </div>
                </GlassCard>
              )}

              {/* Storage X-Ray Direct Review & Move to Trash Bar */}
              <GlassCard
                padding="p-4"
                testId="xray-selection-bar"
                className="flex flex-wrap items-center justify-between gap-3"
              >
                <div className="space-y-0.5 text-xs">
                  <div className="font-semibold text-[var(--text-primary)] tabular-nums">
                    Selected for Cleanup:{' '}
                    <span>{selectedEffCount.toLocaleString()}</span> deduplicated item(s) •{' '}
                    <span className="text-[var(--nexus-accent-ink)]">
                      {formatBytesWithUnit(effectiveCalc.logical_reclaimable_bytes, unitMode)}
                    </span>
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    {selectedEffCount === 0 && greenSelectableCount > 0
                      ? `${greenSelectableCount.toLocaleString()} verified safe GREEN cache item(s) (${formatBytesWithUnit(
                          report.safe_green_reclaimable_bytes,
                          unitMode
                        )}) ready — click Review & Move to Trash or select files above`
                      : `Moves selected items reversibly to ${cleanTrashDestination}`}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {selectedEffCount > 0 && (
                    <GlassButton
                      size="sm"
                      variant="ghost"
                      onClick={() => setSelectedPaths(new Set())}
                    >
                      Clear
                    </GlassButton>
                  )}
                  <GlassButton
                    variant="primary"
                    size="md"
                    testId="xray-review-trash-btn"
                    disabled={!canReviewTrash}
                    icon={<Trash2 className="w-4 h-4" />}
                    onClick={handleReviewAndMoveClick}
                  >
                    Review &amp; Move to Trash
                  </GlassButton>
                </div>
              </GlassCard>

              {/* 5. Optional Secondary Technical Details */}
              <div className="pt-1">
                <button
                  type="button"
                  data-testid="xray-technical-details-toggle"
                  onClick={() => setShowXrayTechDetails((v) => !v)}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] transition"
                >
                  {showXrayTechDetails ? (
                    <ChevronDown className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {showXrayTechDetails
                      ? 'Hide Technical Storage Details'
                      : 'Show Technical Storage Details'}
                  </span>
                </button>

                {showXrayTechDetails && (
                  <GlassCard
                    padding="p-4"
                    testId="xray-technical-details"
                    className="mt-2.5 space-y-2 text-xs tabular-nums"
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                      <div>
                        <div className="text-[var(--text-muted)]">Logical Size Walked</div>
                        <div className="font-semibold text-[var(--text-primary)] mt-0.5">
                          {formatBytesWithUnit(report.total_logical_bytes_walked, unitMode)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[var(--text-muted)]">Physical Disk Allocation</div>
                        <div className="font-semibold text-[var(--text-primary)] mt-0.5">
                          {formatBytesWithUnit(report.total_allocated_bytes_walked, unitMode)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[var(--text-muted)]">Hardlinks Deduplicated</div>
                        <div className="font-semibold text-[var(--text-primary)] mt-0.5">
                          {(report.hardlinks_deduplicated || 0).toLocaleString()}
                        </div>
                      </div>
                      <div>
                        <div className="text-[var(--text-muted)]">Protected / Skipped</div>
                        <div className="font-semibold text-[var(--text-primary)] mt-0.5">
                          {report.protected_boundaries_honored.toLocaleString()} protected •{' '}
                          {((report.files_inaccessible || 0) + report.symlinks_skipped).toLocaleString()}{' '}
                          skipped
                        </div>
                      </div>
                    </div>
                    <p className="text-[11px] text-[var(--text-muted)] pt-2 border-t border-[var(--border-subtle)]">
                      Hardlinks sharing the same physical file index are counted once and excluded
                      from duplicate groups. Items moved to {cleanTrashDestination} continue
                      occupying disk space until the Trash / Recycle Bin is emptied.
                    </p>
                  </GlassCard>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* TAB 3: CRYPTOGRAPHIC SHA-256 DUPLICATE FINDER */}
      {activeTab === 'duplicates' && (
        <GlassCard padding="p-4" testId="cleaner-duplicates-view" className="space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="nexus-heading-md">
                Independently Stored SHA-256 Duplicate Groups
              </h3>
              <p className="text-xs text-[var(--text-muted)]">
                Hard-linked paths sharing the same physical inode/file-index are excluded so only
                genuinely independent copies verified by full SHA-256 are shown. The oldest primary
                copy is locked against auto-selection.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {report && report.duplicate_groups.length > 0 && (
                <GlassButton
                  size="sm"
                  variant="secondary"
                  testId="duplicates-select-all-btn"
                  onClick={handleSelectAllDuplicates}
                >
                  Select All Redundant Copies
                </GlassButton>
              )}
              <Badge tone="amber">
                Independent Redundant:{' '}
                {formatBytesWithUnit(report?.duplicate_reclaimable_bytes || 0, unitMode)}
              </Badge>
            </div>
          </div>

          {!report || report.duplicate_groups.length === 0 ? (
            <EmptyStatePanel
              icon={<Copy className="w-7 h-7" />}
              title="No Independent Duplicate Files Detected"
              description={`Files ≥ ${formatBytesWithUnit(
                32768,
                unitMode
              )} in the scanned scope had unique cryptographic SHA-256 digests (hard-links are never double-counted as duplicates).`}
            />
          ) : (
            <>
              <div className="space-y-3 max-h-[480px] overflow-y-auto pr-1">
                {report.duplicate_groups.map((grp) => (
                  <div
                    key={grp.group_id}
                    data-testid="cleaner-duplicate-group"
                    className="rounded-xl border border-[var(--solid-card-border)] bg-[var(--solid-card-subtle)] p-3.5 space-y-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2">
                        <Badge tone="cyan">SHA-256 {grp.sha256.slice(0, 12)}…</Badge>
                        <span className="font-semibold text-[var(--text-primary)]">
                          {grp.count} independent copies ×{' '}
                          {formatBytesWithUnit(grp.each_bytes, unitMode)} each
                        </span>
                      </div>
                      <span className="font-bold text-[var(--status-warning-text)] tabular-nums">
                        {formatBytesWithUnit(grp.redundant_bytes, unitMode)} redundant
                      </span>
                    </div>

                    <div className="space-y-1.5">
                      {grp.files.map((f) => (
                        <div
                          key={f.path}
                          className="px-3 py-2 rounded-lg bg-[var(--solid-card-bg)] border border-[var(--solid-card-border)] flex items-center justify-between gap-3 text-xs"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            {f.keep_primary ? (
                              <Badge tone="green">PRIMARY • KEPT</Badge>
                            ) : (
                              <input
                                type="checkbox"
                                checked={selectedPaths.has(f.path)}
                                onChange={() => handleToggleSelect(f.path)}
                                aria-label={`Select duplicate ${f.name}`}
                                className="h-4 w-4 rounded accent-sky-500 cursor-pointer"
                              />
                            )}
                            <div className="min-w-0">
                              <div className="font-medium text-[var(--text-primary)] truncate">
                                {f.name}
                              </div>
                              <div className="text-[11px] font-mono text-[var(--text-muted)] truncate">
                                {f.path}
                              </div>
                            </div>
                          </div>
                          <span className="text-[11px] text-[var(--text-muted)] shrink-0">
                            {new Date(f.modified_iso).toLocaleDateString()}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>

              <div className="pt-3 border-t border-[var(--solid-card-border)] flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs text-[var(--text-secondary)] tabular-nums">
                  Selected: <strong className="text-[var(--text-primary)]">{selectedEffCount.toLocaleString()}</strong> item(s) •{' '}
                  <strong className="text-[var(--nexus-accent-ink)]">
                    {formatBytesWithUnit(effectiveCalc.logical_reclaimable_bytes, unitMode)}
                  </strong>
                </div>
                <GlassButton
                  variant="primary"
                  size="md"
                  testId="duplicates-review-trash-btn"
                  disabled={!canReviewTrash}
                  icon={<Trash2 className="w-4 h-4" />}
                  onClick={handleReviewAndMoveClick}
                >
                  Review &amp; Move to Trash
                </GlassButton>
              </div>
            </>
          )}
        </GlassCard>
      )}

      {/* TAB 4: TRASH & RECOVERY HISTORY */}
      {activeTab === 'history' && (
        <GlassCard padding="p-4" testId="cleaner-history-view" className="space-y-3.5">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="nexus-heading-md">Recycle Bin & One-Click Recovery Ledger</h3>
              <p className="text-xs text-[var(--text-muted)]">
                Every cleanup action is persisted atomically in SQLite with source path, byte size,
                verification state, and restoration tracking.
              </p>
            </div>
            <GlassButton
              size="sm"
              variant="ghost"
              icon={<RefreshCw className="w-3.5 h-3.5" />}
              onClick={loadHistory}
            >
              Refresh Ledger
            </GlassButton>
          </div>

          {history.length === 0 ? (
            <EmptyStatePanel
              icon={<ArchiveRestore className="w-7 h-7" />}
              title="No Cleanup Actions Recorded Yet"
              description="Items moved to Recycle Bin / Trash appear here with full audit provenance and restoration controls."
            />
          ) : (
            <div className="space-y-2 max-h-[480px] overflow-y-auto pr-1">
              {history.map((rec) => (
                <div
                  key={rec.id}
                  data-testid={`cleaner-history-row-${rec.status}`}
                  className="px-3.5 py-2.5 rounded-xl border border-[var(--solid-card-border)] bg-[var(--solid-card-bg)] flex flex-wrap items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-[var(--text-primary)]">
                        {rec.item_name}
                      </span>
                      <Badge
                        tone={
                          rec.status === 'trashed'
                            ? 'amber'
                            : rec.status === 'restored'
                              ? 'green'
                              : rec.status === 'failed'
                                ? 'red'
                                : 'neutral'
                        }
                      >
                        {rec.status === 'trashed'
                          ? 'MOVED TO TRASH • VERIFIED'
                          : rec.status.toUpperCase()}
                      </Badge>
                      <span className="text-[var(--text-muted)] tabular-nums">
                        {formatBytesWithUnit(rec.size_bytes, unitMode)}
                      </span>
                    </div>
                    <div className="text-[11px] font-mono text-[var(--text-muted)] truncate">
                      Original: {rec.original_path}
                    </div>
                    {rec.error_msg && (
                      <div className="text-[11px] text-[var(--status-warning-text)]">
                        {rec.error_msg}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {rec.status === 'trashed' &&
                      rec.trash_path &&
                      rec.trash_path !== 'WINDOWS_RECYCLE_BIN_NATIVE' && (
                        <GlassButton
                          size="sm"
                          variant="secondary"
                          testId="cleaner-restore-btn"
                          loading={restoringId === rec.id}
                          icon={<ArchiveRestore className="w-3.5 h-3.5" />}
                          onClick={() => handleRestoreItem(rec.id)}
                        >
                          Restore to Original Path
                        </GlassButton>
                      )}
                    {rec.status === 'trashed' &&
                      rec.trash_path === 'WINDOWS_RECYCLE_BIN_NATIVE' && (
                        <span className="text-[11px] text-[var(--text-muted)]">
                          In Windows Recycle Bin (Right-click → Restore)
                        </span>
                      )}
                    {rec.status === 'restored' && (
                      <span className="inline-flex items-center gap-1 text-[var(--status-success-text)] font-semibold text-[11px]">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Restored
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </GlassCard>
      )}
      </AnimatedTabViewport>

      {/* EXPLICIT PRE-TRASH CONFIRMATION MODAL */}
      <GlassModal
        open={confirmModalOpen}
        title="Confirm Move to Recycle Bin / Trash"
        subtitle="Each selected item is revalidated for timestamps, reparse links, and open handles immediately before moving"
        onClose={() => !executingTrash && setConfirmModalOpen(false)}
        maxWidth="max-w-lg"
      >
        <div data-testid="cleaner-confirm-modal" className="space-y-4 text-xs">
          <div className="p-3.5 rounded-xl solid-surface-subtle space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[var(--text-secondary)]">Deduplicated Items to Move:</span>
              <strong className="text-[var(--text-primary)] tabular-nums">
                {selectedEffCount.toLocaleString()} item(s)
              </strong>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[var(--text-secondary)]">Logical Size / Disk Allocation:</span>
              <strong className="text-[var(--nexus-accent-ink)] tabular-nums">
                {formatBytesWithUnit(effectiveCalc.logical_reclaimable_bytes, unitMode)} /{' '}
                {formatBytesWithUnit(effectiveCalc.allocated_reclaimable_bytes, unitMode)}
              </strong>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[var(--text-secondary)]">Reversible Destination:</span>
              <strong className="text-[var(--status-success-text)]">
                {cleanTrashDestination}
              </strong>
            </div>
          </div>

          <div className="flex items-start gap-2.5 p-3 rounded-xl tone-info-badge">
            <Info className="w-4 h-4 shrink-0 mt-0.5" />
            <p className="leading-relaxed">
              NEXUS <strong>never permanently deletes files</strong>. Confirmed items are moved
              reversibly to <strong>{cleanTrashDestination}</strong>; disk space remains occupied
              inside the Recycle Bin / Trash until you explicitly empty it.
            </p>
          </div>

          {hasSelectedYellow && (
            <label
              data-testid="cleaner-ack-yellow-checkbox"
              className="flex items-start gap-2.5 p-3 rounded-xl tone-warning-badge cursor-pointer select-none"
            >
              <input
                type="checkbox"
                checked={ackYellowReview}
                onChange={(e) => setAckYellowReview(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded accent-amber-500 shrink-0"
              />
              <span className="leading-relaxed">
                <strong>Review Confirmation Required:</strong> Selection includes{' '}
                <strong>
                  {effectiveCalc.yellow_count.toLocaleString()} YELLOW review-required
                  item(s)
                </strong>{' '}
                (installers, archives, build outputs, or duplicate copies). I have inspected these
                paths and want to move them to {cleanTrashDestination}.
              </span>
            </label>
          )}

          {executingTrash && execProgress && (
            <div
              data-testid="cleaner-exec-progress"
              className="p-3.5 rounded-xl solid-surface-subtle space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Loader2 className="w-4 h-4 text-[var(--nexus-accent-ink)] animate-spin shrink-0" />
                  <span className="font-semibold text-[var(--text-primary)] truncate">
                    {formatExecPhaseHuman(execProgress.phase, cleanTrashDestination)}
                  </span>
                </div>
                <span className="font-bold text-[var(--nexus-accent-ink)] tabular-nums shrink-0">
                  {Math.round(execProgress.percent)}% • {(execProgress.elapsed_ms / 1000).toFixed(1)}s
                </span>
              </div>

              <div className="w-full h-2.5 rounded-full bg-[var(--solid-card-bg)] border border-[var(--solid-card-border)] overflow-hidden">
                <div
                  data-testid="cleaner-exec-progress-bar"
                  className="h-full rounded-full transition-all duration-150 ease-out"
                  style={{
                    width: `${Math.max(3, Math.min(100, execProgress.percent))}%`,
                    background: 'var(--cta-gradient)',
                  }}
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-secondary)] tabular-nums">
                <span>
                  <strong>{execProgress.processed_items.toLocaleString()}</strong> /{' '}
                  {execProgress.total_items.toLocaleString()} item(s) •{' '}
                  <strong>{formatBytesWithUnit(execProgress.reclaimed_bytes, unitMode)}</strong> /{' '}
                  {formatBytesWithUnit(execProgress.total_bytes, unitMode)}
                  {execProgress.skipped_count > 0
                    ? ` • ${execProgress.skipped_count} active in-use skipped`
                    : ''}
                </span>
                {execProgress.current_item && (
                  <span className="font-mono text-[var(--text-muted)] truncate max-w-[220px]">
                    {execProgress.current_item}
                  </span>
                )}
              </div>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            {executingTrash ? (
              <GlassButton
                variant="danger"
                size="sm"
                className="shrink-0 whitespace-nowrap"
                icon={<Square className="w-3 h-3 fill-current" />}
                onClick={() => nexusRpc('cleaner_cancel_execute').catch(() => {})}
              >
                Stop
              </GlassButton>
            ) : (
              <GlassButton
                variant="ghost"
                disabled={executingTrash}
                onClick={() => setConfirmModalOpen(false)}
              >
                Cancel
              </GlassButton>
            )}
            <GlassButton
              variant="primary"
              testId="cleaner-confirm-execute-btn"
              className="whitespace-nowrap"
              loading={executingTrash}
              disabled={(hasSelectedYellow && !ackYellowReview) || executingTrash}
              icon={<Trash2 className="w-3.5 h-3.5" />}
              onClick={handleExecuteMoveToTrash}
            >
              {executingTrash
                ? `Moving ${selectedEffCount.toLocaleString()} item(s)…`
                : `Move ${selectedEffCount.toLocaleString()} Item(s) to Trash`}
            </GlassButton>
          </div>
        </div>
      </GlassModal>
    </div>
  );
};
