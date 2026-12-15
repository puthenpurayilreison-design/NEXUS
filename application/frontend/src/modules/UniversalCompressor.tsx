import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Download,
  FileArchive,
  FileImage,
  FileText,
  FileVideo,
  FolderArchive,
  Gauge,
  Loader2,
  Minimize2,
  RefreshCw,
  Sparkles,
  Trash2,
  UploadCloud,
  Zap,
} from 'lucide-react';
import {
  CompressionJob,
  CompressionPreset,
  ModuleId,
} from '../types/nexus';
import {
  formatBytes,
  nexusRpc,
  stageWorkspaceFile,
  triggerBrowserDownload,
} from '../api/client';
import {
  GlassButton,
  GlassCard,
  StatusBadge,
} from '../components/GlassUI';

interface StagedCompressEntry {
  uid: string;
  name: string;
  relativePath: string;
  stagedPath: string;
  sizeBytes: number;
  ext: string;
}

interface Props {
  onNavigate?: (mod: ModuleId) => void;
  notify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

const PRESET_OPTIONS: {
  id: CompressionPreset;
  title: string;
  badge: string;
  desc: string;
}[] = [
  {
    id: 'high_quality',
    title: 'High Quality',
    badge: 'Visually Lossless',
    desc: 'Preserves crisp detail & resolution (lossless PNG deflate, q84 JPEG/PDF, CRF 23 video).',
  },
  {
    id: 'balanced',
    title: 'Balanced',
    badge: 'Recommended',
    desc: 'Smart 50–75% size reduction with imperceptible visual difference (palette PNG, q68 JPEG/WebP, CRF 28).',
  },
  {
    id: 'smallest_size',
    title: 'Smallest Size',
    badge: 'Max Compression',
    desc: 'Aggressive email/upload optimization (compact PDF & image downsampling, CRF 34 video, level-9 ZIP).',
  },
];

function categoryIcon(cat: string) {
  switch (cat) {
    case 'pdf':
      return <FileText className="w-4 h-4 text-rose-400" />;
    case 'image':
      return <FileImage className="w-4 h-4 text-sky-400" />;
    case 'video':
      return <FileVideo className="w-4 h-4 text-violet-400" />;
    default:
      return <FileArchive className="w-4 h-4 text-amber-400" />;
  }
}

function presetLabel(p: string): string {
  if (p === 'high_quality') return 'High Quality';
  if (p === 'smallest_size') return 'Smallest Size';
  return 'Balanced';
}

export const UniversalCompressor: React.FC<Props> = ({ onNavigate, notify }) => {
  const [mode, setMode] = useState<'files' | 'zip_bundle'>('files');
  const [preset, setPreset] = useState<CompressionPreset>('balanced');
  const [staged, setStaged] = useState<StagedCompressEntry[]>([]);
  const [bundleName, setBundleName] = useState('NEXUS-Compressed-Archive');
  const [stagingBusy, setStagingBusy] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [jobs, setJobs] = useState<CompressionJob[]>([]);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  const refreshJobs = async () => {
    try {
      const list = await nexusRpc<CompressionJob[]>('compressor_list');
      setJobs(list);
    } catch {
      // ignore poll glitch
    }
  };

  useEffect(() => {
    refreshJobs();
  }, []);

  const hasActiveJobs = useMemo(
    () => jobs.some((j) => j.status === 'compressing'),
    [jobs]
  );

  useEffect(() => {
    const intervalMs = hasActiveJobs ? 650 : 3000;
    let inFlight = false;
    const poll = () => {
      if (document.hidden || inFlight) return;
      inFlight = true;
      Promise.resolve(refreshJobs()).finally(() => {
        inFlight = false;
      });
    };
    const timer = window.setInterval(poll, intervalMs);
    const onVis = () => {
      if (!document.hidden) poll();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [hasActiveJobs]);

  const completedStats = useMemo(() => {
    const done = jobs.filter(
      (j) => j.status === 'completed' && j.compressed_bytes !== null
    );
    const totalOrig = done.reduce((acc, j) => acc + j.original_bytes, 0);
    const totalComp = done.reduce((acc, j) => acc + (j.compressed_bytes || 0), 0);
    const totalSaved = Math.max(0, totalOrig - totalComp);
    const pct = totalOrig > 0 ? (totalSaved / totalOrig) * 100 : 0;
    return { count: done.length, totalOrig, totalComp, totalSaved, pct };
  }, [jobs]);

  const handleStageFiles = async (
    fileList: FileList | File[] | null,
    forceZipMode = false
  ) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    if (forceZipMode) {
      setMode('zip_bundle');
      // Derive folder name if webkitRelativePath is available
      const firstRel = (files[0] as File & { webkitRelativePath?: string })
        .webkitRelativePath;
      if (firstRel && firstRel.includes('/')) {
        setBundleName(firstRel.split('/')[0]);
      }
    }

    setStagingBusy(true);
    try {
      const added: StagedCompressEntry[] = [];
      for (const f of files) {
        const res = await stageWorkspaceFile(f);
        const ext = f.name.includes('.')
          ? f.name.split('.').pop()!.toLowerCase()
          : '';
        const rel =
          (f as File & { webkitRelativePath?: string }).webkitRelativePath ||
          f.name;
        added.push({
          uid: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          name: f.name,
          relativePath: rel,
          stagedPath: res.staged_path,
          sizeBytes: res.size_bytes,
          ext,
        });
      }
      setStaged((prev) => [...prev, ...added]);
      notify(`Staged ${added.length} file(s) for compression.`, 'info');
    } catch (e: unknown) {
      notify(e instanceof Error ? e.message : 'Failed to stage files', 'error');
    } finally {
      setStagingBusy(false);
    }
  };

  const handleRunCompression = async () => {
    if (staged.length === 0) {
      notify('Drop or select at least one file to compress.', 'error');
      return;
    }
    setSubmitting(true);
    try {
      if (mode === 'zip_bundle') {
        await nexusRpc<CompressionJob>('compressor_zip_bundle', {
          archive_name: bundleName.trim() || 'Compressed-Bundle',
          preset,
          items: staged.map((s) => ({
            staged_path: s.stagedPath,
            relative_path: s.relativePath,
          })),
        });
        notify(
          `Compressing ${staged.length} file(s) into "${bundleName.trim() || 'Compressed-Bundle'}.zip"…`,
          'success'
        );
      } else {
        await nexusRpc<CompressionJob[]>('compressor_batch_enqueue', {
          jobs: staged.map((s) => ({
            source_path: s.stagedPath,
            display_name: s.name,
            preset,
          })),
        });
        notify(
          `Started ${presetLabel(preset)} compression for ${staged.length} file(s).`,
          'success'
        );
      }
      setStaged([]);
      await refreshJobs();
    } catch (e: unknown) {
      notify(e instanceof Error ? e.message : 'Compression failed', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const clearHistory = async () => {
    await nexusRpc('compressor_clear_history');
    await refreshJobs();
    notify('Cleared compression history.', 'info');
  };

  const deleteJob = async (id: string) => {
    await nexusRpc('compressor_delete', { id });
    await refreshJobs();
  };

  const totalStagedBytes = staged.reduce((acc, s) => acc + s.sizeBytes, 0);

  return (
    <div className="space-y-5" data-testid="universal-compressor-module">
      {/* Header + Studio Tool Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="nexus-module-header-badge">
            <Minimize2 className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-2xl font-bold tracking-tight">
                Universal Compressor
              </h2>
              <StatusBadge label="Everything Compression" tone="accent" />
            </div>
            <p className="text-xs sm:text-sm text-[var(--text-muted)]">
              Compress PDFs, JPG/PNG/WebP images, MP4/MOV/WebM videos, and ZIP folders with instant before/after comparison
            </p>
          </div>
        </div>

        {onNavigate && (
          <div className="flex items-center gap-1 p-1 rounded-2xl liquid-segmented-strip">
            <button
              type="button"
              onClick={() => onNavigate('converter')}
              className="px-3 py-1.5 rounded-lg text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-all inline-flex items-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Format Converter
            </button>
            <button
              type="button"
              className="px-3 py-1.5 rounded-lg text-xs font-semibold accent-pill inline-flex items-center gap-1.5"
            >
              <Minimize2 className="w-3.5 h-3.5" /> Universal Compressor
            </button>
            <button
              type="button"
              onClick={() => onNavigate('images-pdf')}
              className="px-3 py-1.5 rounded-lg text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-all inline-flex items-center gap-1.5"
            >
              <FileText className="w-3.5 h-3.5" /> PDF Studio
            </button>
          </div>
        )}
      </div>

      {/* Mode Selector + Preset Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <GlassCard className="lg:col-span-4 space-y-3">
          <div className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            1. Compression Mode
          </div>
          <div className="grid grid-cols-1 gap-2">
            <button
              type="button"
              data-testid="compress-mode-files"
              onClick={() => setMode('files')}
              className={`p-3 rounded-xl border text-left transition-all ${
                mode === 'files'
                  ? 'border-[var(--accent-pill-border)] bg-[var(--accent-pill-bg)]'
                  : 'border-[var(--glass-border)] glass-hover'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-[var(--nexus-accent-ink)]" />
                  Individual / Batch Files
                </span>
                {mode === 'files' && <StatusBadge label="Active" tone="accent" />}
              </div>
              <p className="text-[11px] text-[var(--text-muted)] mt-1">
                Optimize each PDF, JPG, PNG, WebP, MP4, MOV, WebM, or ZIP in its native format.
              </p>
            </button>

            <button
              type="button"
              data-testid="compress-mode-folder-zip"
              onClick={() => setMode('zip_bundle')}
              className={`p-3 rounded-xl border text-left transition-all ${
                mode === 'zip_bundle'
                  ? 'border-[var(--accent-pill-border)] bg-[var(--accent-pill-bg)]'
                  : 'border-[var(--glass-border)] glass-hover'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold flex items-center gap-2">
                  <FolderArchive className="w-4 h-4 text-[var(--status-warning-text)]" />
                  Folder / Multi-File → ZIP
                </span>
                {mode === 'zip_bundle' && <StatusBadge label="Active" tone="accent" />}
              </div>
              <p className="text-[11px] text-[var(--text-muted)] mt-1">
                Pack an entire folder or file selection into a single ultra-compressed .ZIP archive.
              </p>
            </button>
          </div>
        </GlassCard>

        <GlassCard className="lg:col-span-8 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              2. Select Compression Preset
            </span>
            <span className="text-[11px] text-[var(--text-muted)] inline-flex items-center gap-1">
              <Gauge className="w-3.5 h-3.5 text-[var(--nexus-accent-ink)]" />
              Active: <strong className="text-[var(--text-primary)]">{presetLabel(preset)}</strong>
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {PRESET_OPTIONS.map((opt) => {
              const selected = preset === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  data-testid={`preset-${opt.id}`}
                  onClick={() => setPreset(opt.id)}
                  className={`p-3.5 rounded-xl border text-left transition-all flex flex-col justify-between gap-2 ${
                    selected
                      ? 'border-[var(--accent-pill-border)] bg-[var(--accent-pill-bg)] shadow-md'
                      : 'border-[var(--glass-border)] glass-hover'
                  }`}
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-sm font-bold">{opt.title}</span>
                      <StatusBadge
                        label={opt.badge}
                        tone={selected ? 'accent' : 'neutral'}
                      />
                    </div>
                    <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
                      {opt.desc}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </GlassCard>
      </div>

      {/* Dropzone + Staged Queue */}
      <GlassCard className="space-y-4">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragActive(false);
            handleStageFiles(e.dataTransfer.files);
          }}
          onClick={() => fileInputRef.current?.click()}
          data-testid="compressor-dropzone"
          className={`rounded-2xl border border-dashed px-6 py-5 text-center cursor-pointer transition-all ${
            dragActive
              ? 'border-[var(--accent-pill-border)] bg-[var(--accent-pill-bg)]'
              : 'liquid-glass-subtle border-[var(--glass-border-strong)] hover:border-[var(--accent-pill-border)]'
          }`}
        >
          <input
            ref={fileInputRef}
            data-testid="compressor-file-input"
            type="file"
            multiple
            accept={
              mode === 'files'
                ? '.pdf,.jpg,.jpeg,.png,.webp,.bmp,.gif,.tiff,.mp4,.mov,.webm,.mkv,.avi,.zip,.tar'
                : undefined
            }
            onChange={(e) => {
              handleStageFiles(e.target.files);
              e.target.value = '';
            }}
            className="hidden"
          />
          <input
            ref={folderInputRef}
            type="file"
            multiple
            // @ts-expect-error webkitdirectory is standard across Chromium/Edge/Firefox
            webkitdirectory=""
            onChange={(e) => {
              handleStageFiles(e.target.files, true);
              e.target.value = '';
            }}
            className="hidden"
          />

          <div className="w-12 h-12 rounded-2xl mx-auto mb-3 flex items-center justify-center accent-pill">
            {stagingBusy ? (
              <Loader2 className="w-6 h-6 animate-spin" />
            ) : (
              <UploadCloud className="w-6 h-6" />
            )}
          </div>
          <div className="text-sm font-bold">
            {stagingBusy
              ? 'Staging files in local workspace…'
              : mode === 'zip_bundle'
              ? 'Drop files here or select an entire folder to pack & compress into .ZIP'
              : 'Drop PDFs, Images (JPG, PNG, WebP), Videos (MP4, MOV, WebM), or ZIPs here'}
          </div>
          <p className="text-xs text-[var(--text-muted)] mt-1">
            100% local offline processing — files never leave your computer
          </p>

          <div
            className="flex flex-wrap items-center justify-center gap-2.5 mt-4"
            onClick={(e) => e.stopPropagation()}
          >
            <GlassButton
              size="sm"
              variant="primary"
              onClick={() => fileInputRef.current?.click()}
            >
              <UploadCloud className="w-3.5 h-3.5" /> Select Files
            </GlassButton>
            <GlassButton
              size="sm"
              variant="secondary"
              onClick={() => folderInputRef.current?.click()}
            >
              <FolderArchive className="w-3.5 h-3.5" /> Select Folder → ZIP
            </GlassButton>
          </div>
        </div>

        {/* Staged Files Ready to Compress */}
        {staged.length > 0 && (
          <div className="space-y-3 pt-2 border-t border-[var(--glass-border)]">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs font-semibold">
                Ready to Compress: <span className="text-[var(--nexus-accent-ink)]">{staged.length}</span> file(s) • Total{' '}
                <span className="font-mono">{formatBytes(totalStagedBytes)}</span>
              </div>

              {mode === 'zip_bundle' && (
                <div className="flex items-center gap-2">
                  <span className="text-xs text-[var(--text-muted)]">Output ZIP Name:</span>
                  <input
                    type="text"
                    value={bundleName}
                    onChange={(e) => setBundleName(e.target.value)}
                    placeholder="Archive-Name"
                    className="liquid-input rounded-lg px-2.5 py-1 text-xs w-52"
                  />
                </div>
              )}

              <div className="flex items-center gap-2">
                <GlassButton
                  size="sm"
                  variant="ghost"
                  onClick={() => setStaged([])}
                >
                  Clear Staged
                </GlassButton>
                <GlassButton
                  size="sm"
                  variant="primary"
                  onClick={handleRunCompression}
                  disabled={submitting}
                  testId="compressor-start-btn"
                >
                  {submitting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Zap className="w-3.5 h-3.5" />
                  )}
                  {mode === 'zip_bundle'
                    ? `Compress into .ZIP (${presetLabel(preset)})`
                    : `Compress ${staged.length} File${staged.length > 1 ? 's' : ''} (${presetLabel(preset)})`}
                </GlassButton>
              </div>
            </div>

            <div className="max-h-48 overflow-y-auto divide-y divide-[var(--glass-border)] rounded-xl liquid-glass-subtle px-3">
              {staged.map((item) => (
                <div
                  key={item.uid}
                  className="py-2 flex items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0 flex items-center gap-2">
                    <span className="uppercase px-1.5 py-0.5 rounded glass-track font-mono text-[10px]">
                      {item.ext || 'FILE'}
                    </span>
                    <span className="font-medium truncate">{item.relativePath}</span>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <span className="font-mono text-[var(--text-muted)]">
                      {formatBytes(item.sizeBytes)}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setStaged((prev) => prev.filter((x) => x.uid !== item.uid))
                      }
                      className="text-[var(--text-muted)] hover:text-rose-400"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </GlassCard>

      {/* Aggregate Savings Banner */}
      {completedStats.count > 0 && (
        <GlassCard className="grid grid-cols-2 sm:grid-cols-4 gap-4 items-center">
          <div>
            <div className="text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
              Files Compressed
            </div>
            <div className="text-xl font-extrabold mt-0.5 tabular-nums">
              {completedStats.count}
            </div>
          </div>
          <div>
            <div className="text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
              Original Total
            </div>
            <div className="text-lg font-bold mt-0.5 tabular-nums font-mono">
              {formatBytes(completedStats.totalOrig)}
            </div>
          </div>
          <div>
            <div className="text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
              Compressed Total
            </div>
            <div className="text-lg font-bold mt-0.5 tabular-nums font-mono text-[var(--nexus-accent-ink)]">
              {formatBytes(completedStats.totalComp)}
            </div>
          </div>
          <div>
            <div className="text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
              Total Space Saved
            </div>
            <div className="text-lg font-extrabold mt-0.5 tabular-nums text-[var(--status-success-text)]">
              {formatBytes(completedStats.totalSaved)} ({completedStats.pct.toFixed(1)}%)
            </div>
          </div>
        </GlassCard>
      )}

      {/* Before / After Results & Instant Download List */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold tracking-wide">
            Before / After Compression Results
          </h3>
          {jobs.length > 0 && (
            <GlassButton size="sm" variant="ghost" onClick={clearHistory}>
              <Trash2 className="w-3.5 h-3.5" /> Clear Finished
            </GlassButton>
          )}
        </div>

        {jobs.length === 0 ? (
          <div className="liquid-glass-subtle rounded-2xl px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="p-2 rounded-xl accent-pill shrink-0">
                <Gauge className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[var(--text-primary)]">
                  Compression Ledger Idle
                </div>
                <p className="text-xs text-[var(--text-muted)] truncate">
                  Stage files or a folder above to inspect byte-exact before/after ratios and download optimized outputs.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1.5 text-[10px] font-mono uppercase text-[var(--text-muted)]">
              <span className="px-2 py-0.5 rounded-md solid-surface-subtle">PDF</span>
              <span className="px-2 py-0.5 rounded-md solid-surface-subtle">JPG / PNG / WEBP</span>
              <span className="px-2 py-0.5 rounded-md solid-surface-subtle">MP4 / WEBM</span>
              <span className="px-2 py-0.5 rounded-md solid-surface-subtle">ZIP</span>
            </div>
          </div>
        ) : (
          <div className="space-y-2.5">
            {jobs.map((job) => {
              const compBytes = job.compressed_bytes ?? job.original_bytes;
              const ratioPct =
                job.original_bytes > 0
                  ? Math.min(100, Math.max(4, (compBytes / job.original_bytes) * 100))
                  : 100;
              const savedPct = job.reduction_pct ?? 0;
              const outFilename =
                job.output_path.split(/[\\/]/).pop() || job.source_name;

              return (
                <GlassCard
                  key={job.id}
                  testId="compression-job-card"
                  className="space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-xl liquid-glass-subtle flex items-center justify-center shrink-0">
                        {job.status === 'compressing' ? (
                          <Loader2 className="w-4 h-4 text-[var(--nexus-accent-ink)] animate-spin" />
                        ) : (
                          categoryIcon(job.category)
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-bold truncate">
                            {job.source_name}
                          </span>
                          <StatusBadge
                            label={job.category.toUpperCase()}
                            tone="neutral"
                          />
                          <StatusBadge
                            label={presetLabel(job.preset)}
                            tone="accent"
                          />
                        </div>

                        {job.status === 'completed' && (
                          <div className="flex flex-wrap items-center gap-2 text-xs mt-1 font-mono">
                            <span className="text-[var(--text-muted)]">
                              Before: <strong>{formatBytes(job.original_bytes)}</strong>
                            </span>
                            <ArrowRight className="w-3.5 h-3.5 text-[var(--nexus-accent-ink)]" />
                            <span className="text-[var(--text-primary)]">
                              After:{' '}
                              <strong className="text-emerald-400">
                                {formatBytes(compBytes)}
                              </strong>
                            </span>
                            {savedPct > 0 ? (
                              <span className="px-2 py-0.5 rounded-full tone-success-badge text-[11px] font-sans font-semibold">
                                -{savedPct.toFixed(1)}% ({formatBytes(job.saved_bytes ?? 0)} saved)
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded-full glass-track text-[11px] font-sans">
                                Already Optimal Size
                              </span>
                            )}
                            {job.duration_ms !== null && (
                              <span className="text-[11px] text-[var(--text-muted)] font-sans">
                                • {job.duration_ms} ms
                              </span>
                            )}
                          </div>
                        )}

                        {job.status === 'compressing' && (
                          <div className="text-xs text-[var(--nexus-accent-ink)] mt-1">
                            Optimizing streams ({presetLabel(job.preset)})… Original size:{' '}
                            {formatBytes(job.original_bytes)}
                          </div>
                        )}

                        {job.status === 'failed' && (
                          <div className="text-xs text-rose-400 mt-1">
                            {job.error_msg || 'Compression failed'}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {job.status === 'completed' && (
                        <GlassButton
                          size="sm"
                          variant="primary"
                          testId="compression-download-btn"
                          onClick={() =>
                            triggerBrowserDownload(job.output_path, outFilename)
                          }
                        >
                          <Download className="w-3.5 h-3.5" /> Download
                        </GlassButton>
                      )}
                      {job.status === 'completed' && (
                        <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                      )}
                      <button
                        type="button"
                        onClick={() => deleteJob(job.id)}
                        className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-rose-400"
                        title="Remove entry"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Visual Before vs. After Size Bar */}
                  {job.status === 'completed' && (
                    <div className="space-y-1">
                      <div className="h-2 w-full rounded-full glass-track overflow-hidden">
                        <div
                          className="h-full rounded-full transition-all duration-500"
                          style={{
                            width: `${ratioPct}%`,
                            background:
                              'linear-gradient(90deg, #10B981 0%, var(--nexus-accent) 100%)',
                          }}
                        />
                      </div>
                    </div>
                  )}
                </GlassCard>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
