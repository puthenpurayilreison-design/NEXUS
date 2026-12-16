import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  FileArchive,
  FileAudio,
  FileImage,
  FileText,
  FileVideo,
  FolderPlus,
  Loader2,
  Minimize2,
  Play,
  RefreshCw,
  Sparkles,
  Trash2,
  UploadCloud,
  XCircle,
} from 'lucide-react';
import {
  AppSettings,
  ConversionJob,
  ModuleId,
  SupportedFormatsMatrix,
} from '../types/nexus';
import {
  formatBytes,
  getFileUrl,
  nexusRpc,
  stageWorkspaceFile,
  triggerBrowserDownload,
} from '../api/client';
import {
  GlassButton,
  GlassCard,
  SegmentedGlassBar,
  GlassModal,
  StatusBadge,
} from '../components/GlassUI';
import { MediaTransport } from '../components/MediaTransport';

interface StagedItem {
  uid: string;
  name: string;
  stagedPath: string;
  sizeBytes: number;
  ext: string;
  targetFormat: string;
}

interface Props {
  settings: AppSettings;
  onNavigate?: (mod: ModuleId) => void;
  notify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

function getAllowedTargets(ext: string, matrix: SupportedFormatsMatrix | null): string[] {
  if (!matrix) return ['zip', '7z', 'tar'];
  const e = ext.toLowerCase();
  if (matrix.video.includes(e)) {
    return [...matrix.video.filter((f) => f !== e), ...matrix.audio, ...matrix.archive];
  }
  if (matrix.audio.includes(e)) {
    return [...matrix.audio.filter((f) => f !== e), ...matrix.archive];
  }
  if (matrix.image.includes(e)) {
    return [...matrix.image.filter((f) => f !== e), ...matrix.archive];
  }
  if (matrix.document.includes(e)) {
    return [...matrix.document.filter((f) => f !== e), ...matrix.archive];
  }
  if (matrix.archive.includes(e)) {
    return matrix.archive.filter((f) => f !== e);
  }
  return matrix.archive;
}

export const FileConverter: React.FC<Props> = ({ settings, onNavigate, notify }) => {
  const [matrix, setMatrix] = useState<SupportedFormatsMatrix | null>(null);
  const [jobs, setJobs] = useState<ConversionJob[]>([]);
  const [staged, setStaged] = useState<StagedItem[]>([]);
  const [stagingBusy, setStagingBusy] = useState(false);
  const [dragActive, setDragActive] = useState(false);

  const [qualityPreset, setQualityPreset] = useState<string>(
    settings.default_conversion_quality
  );
  const [preserveMetadata, setPreserveMetadata] = useState<boolean>(
    settings.preserve_metadata
  );
  const [manualPath, setManualPath] = useState('');

  const [previewJob, setPreviewJob] = useState<ConversionJob | null>(null);
  const [previewText, setPreviewText] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const refresh = async () => {
    try {
      const list = await nexusRpc<ConversionJob[]>('converter_list');
      setJobs(list);
    } catch {
      // ignore poll error
    }
  };

  useEffect(() => {
    setQualityPreset(settings.default_conversion_quality);
    setPreserveMetadata(settings.preserve_metadata);
  }, [settings.default_conversion_quality, settings.preserve_metadata]);

  useEffect(() => {
    if (!matrix) return;
    setStaged((prev) =>
      prev.map((item) => {
        const allowed = getAllowedTargets(item.ext, matrix);
        if (allowed.length > 0 && !allowed.includes(item.targetFormat)) {
          return { ...item, targetFormat: allowed[0] };
        }
        return item;
      })
    );
  }, [matrix]);

  useEffect(() => {
    nexusRpc<SupportedFormatsMatrix>('converter_formats')
      .then(setMatrix)
      .catch(() => {});
    refresh();
  }, []);

  const hasActiveConversions = jobs.some(
    (j) => j.status === 'queued' || j.status === 'converting'
  );

  useEffect(() => {
    const intervalMs = hasActiveConversions ? 800 : 3500;
    let inFlight = false;
    const poll = () => {
      if (inFlight || (typeof document !== 'undefined' && document.visibilityState === 'hidden')) {
        return;
      }
      inFlight = true;
      Promise.resolve(refresh()).finally(() => {
        inFlight = false;
      });
    };
    const timer = window.setInterval(poll, intervalMs);
    const onVis = () => {
      if (document.visibilityState === 'visible') poll();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [hasActiveConversions]);

  const handleFilesSelected = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setStagingBusy(true);
    try {
      const added: StagedItem[] = [];
      for (const f of Array.from(files)) {
        const res = await stageWorkspaceFile(f);
        const ext = (f.name.split('.').pop() || '').toLowerCase();
        const targets = getAllowedTargets(ext, matrix);
        added.push({
          uid: `${Date.now()}_${Math.random()}`,
          name: f.name,
          stagedPath: res.staged_path,
          sizeBytes: res.size_bytes,
          ext,
          targetFormat: targets[0] || 'zip',
        });
      }
      setStaged((prev) => [...prev, ...added]);
      notify(`Staged ${added.length} file(s) for conversion.`, 'info');
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Failed to stage file', 'error');
    } finally {
      setStagingBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const addManualPath = () => {
    const p = manualPath.trim();
    if (!p) return;
    const fname = p.split(/[/\\]/).pop() || 'file';
    const ext = (fname.split('.').pop() || '').toLowerCase();
    const targets = getAllowedTargets(ext, matrix);
    setStaged((prev) => [
      ...prev,
      {
        uid: `${Date.now()}_${Math.random()}`,
        name: fname,
        stagedPath: p,
        sizeBytes: 0,
        ext,
        targetFormat: targets[0] || 'zip',
      },
    ]);
    setManualPath('');
  };

  const startBatchConversion = async () => {
    if (staged.length === 0) return;
    try {
      const payload = staged.map((s) => ({
        source_path: s.stagedPath,
        target_format: s.targetFormat,
        quality_preset: qualityPreset,
        preserve_metadata: preserveMetadata,
        output_dir: null,
      }));
      const started = await nexusRpc<ConversionJob[]>('converter_batch_enqueue', {
        jobs: payload,
      });
      setStaged([]);
      await refresh();
      notify(`Started ${started.length} conversion job(s).`, 'success');
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Failed to start conversion', 'error');
    }
  };

  const openPreview = async (job: ConversionJob) => {
    setPreviewJob(job);
    setPreviewText(null);
    if (job.target_format === 'txt' || job.target_format === 'csv' || job.target_format === 'svg') {
      try {
        const res = await nexusRpc<{ content: string }>('file_preview_text', {
          path: job.output_path,
        });
        setPreviewText(res.content);
      } catch {
        setPreviewText('Preview unavailable.');
      }
    }
  };

  const cancelJob = async (id: string) => {
    try {
      await nexusRpc('converter_cancel', { id });
      await refresh();
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Failed to cancel job', 'error');
    }
  };

  const deleteJob = async (id: string) => {
    try {
      await nexusRpc('converter_delete', { id });
      await refresh();
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Failed to remove job', 'error');
    }
  };

  const clearHistory = async () => {
    try {
      const res = await nexusRpc<{ removed: number }>('converter_clear_history');
      await refresh();
      notify(`Removed ${res.removed} completed/cancelled jobs.`, 'info');
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Failed to clear history', 'error');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="nexus-module-header-badge">
            <RefreshCw className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-2xl font-bold tracking-tight">Universal File Converter</h2>
            <p className="text-xs sm:text-sm text-[var(--text-muted)]">
              26 native & FFmpeg formats across Video, Audio, Images, Documents & Archives
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {onNavigate && (
            <SegmentedGlassBar<'converter' | 'compressor' | 'images-pdf'>
              layoutId="converter-nav-seg"
              size="sm"
              ariaLabel="File tools navigation"
              value="converter"
              onChange={(next) => onNavigate(next)}
              options={[
                {
                  id: 'converter',
                  label: 'Format Converter',
                  icon: <RefreshCw className="w-3.5 h-3.5" />,
                  testId: 'converter-nav-self',
                  accent: '#0D9488',
                },
                {
                  id: 'compressor',
                  label: 'Universal Compressor',
                  icon: <Minimize2 className="w-3.5 h-3.5" />,
                  testId: 'converter-nav-compressor',
                  accent: '#0EA5E9',
                },
                {
                  id: 'images-pdf',
                  label: 'PDF Studio',
                  icon: <FileText className="w-3.5 h-3.5" />,
                  testId: 'converter-nav-pdf',
                  accent: '#7C3AED',
                },
              ]}
            />
          )}
          <StatusBadge
            label={matrix?.ffmpeg_available ? 'FFmpeg Engine Ready' : 'Native Rust Codecs Only'}
            tone={matrix?.ffmpeg_available ? 'success' : 'warning'}
          />
          {jobs.length > 0 && (
            <GlassButton size="sm" variant="ghost" onClick={clearHistory}>
              <Trash2 className="w-3.5 h-3.5" /> Clear History
            </GlassButton>
          )}
        </div>
      </div>

      {/* Format Matrix Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
        {[
          { label: 'Video', list: 'MP4, MKV, MOV, AVI, WEBM', icon: FileVideo },
          { label: 'Audio', list: 'MP3, WAV, FLAC, AAC, OGG, M4A', icon: FileAudio },
          { label: 'Images', list: 'PNG, JPG, WEBP, AVIF, BMP, TIFF, SVG', icon: FileImage },
          { label: 'Documents', list: 'PDF, DOCX, TXT, CSV', icon: FileText },
          { label: 'Archives', list: 'ZIP, 7Z, TAR', icon: FileArchive },
        ].map((cat) => {
          const Icon = cat.icon;
          return (
            <div key={cat.label} className="nexus-card-standard rounded-xl p-3">
              <div className="flex items-center gap-2 text-xs font-semibold">
                <Icon className="w-4 h-4 text-[var(--nexus-accent-ink)]" />
                <span>{cat.label}</span>
              </div>
              <div className="text-[11px] text-[var(--text-muted)] mt-1 leading-snug">
                {cat.list}
              </div>
            </div>
          );
        })}
      </div>

      {/* r21: Conversion quality — real sliding segmented control (always visible) */}
      <GlassCard className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Conversion Quality
          </span>
          <span className="text-[11px] text-[var(--text-muted)]" data-testid="converter-quality-desc">
            {qualityPreset === 'lossless'
              ? 'Maximum fidelity — no perceptible loss, larger files.'
              : qualityPreset === 'high'
                ? 'High quality — near-source results with moderate savings.'
                : qualityPreset === 'balanced'
                  ? 'Balanced — the recommended everyday trade-off.'
                  : 'Compact — smallest files, visible quality reduction on media.'}
          </span>
        </div>
        <SegmentedGlassBar<'lossless' | 'high' | 'balanced' | 'compact'>
          layoutId="converter-quality-slider"
          fullWidth
          fusion
          value={qualityPreset as 'lossless' | 'high' | 'balanced' | 'compact'}
          onChange={(next) => setQualityPreset(next)}
          options={[
            { id: 'lossless', label: 'Lossless', accent: '#1D4ED8', testId: 'converter-quality-lossless' },
            { id: 'high', label: 'High', accent: '#0EA5E9', testId: 'converter-quality-high' },
            { id: 'balanced', label: 'Balanced', accent: '#0D9488', testId: 'converter-quality-balanced' },
            { id: 'compact', label: 'Compact', accent: '#7C3AED', testId: 'converter-quality-compact' },
          ]}
        />
      </GlassCard>

      {/* Dropzone & Staging */}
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
            handleFilesSelected(e.dataTransfer.files);
          }}
          onClick={() => fileInputRef.current?.click()}
          className={`rounded-2xl border border-dashed px-6 py-6 text-center cursor-pointer transition-all ${
            dragActive
              ? 'border-[var(--accent-pill-border)] bg-[var(--accent-pill-bg)]'
              : 'liquid-glass-subtle border-[var(--glass-border-strong)] hover:border-[var(--accent-pill-border)]'
          }`}
          data-testid="converter-dropzone"
        >
          <input
            ref={fileInputRef}
            data-testid="converter-file-input"
            type="file"
            multiple
            className="hidden"
            onChange={(e) => handleFilesSelected(e.target.files)}
          />
          {stagingBusy ? (
            <Loader2 className="w-8 h-8 text-[var(--nexus-accent-ink)] animate-spin mx-auto mb-2" />
          ) : (
            <UploadCloud className="w-9 h-9 text-[var(--nexus-accent-ink)] mx-auto mb-2" />
          )}
          <div className="text-sm font-semibold">
            Drop files here or click to browse for batch conversion
          </div>
          <p className="text-xs text-[var(--text-muted)] mt-1">
            Supports video, audio, images, PDF/DOCX/TXT/CSV documents, and ZIP/7Z/TAR archives
          </p>
        </div>

        {/* Optional direct local path input (great for large local files on desktop) */}
        <div className="flex gap-2">
          <input
            data-testid="converter-path-input"
            type="text"
            value={manualPath}
            onChange={(e) => setManualPath(e.target.value)}
            placeholder="Or enter an absolute local file path directly (e.g. C:\Media\clip.mp4)..."
            className="liquid-input flex-1 rounded-xl px-3.5 py-2 text-xs font-mono"
          />
          <GlassButton size="sm" variant="secondary" onClick={addManualPath}>
            <FolderPlus className="w-3.5 h-3.5" /> Add Path
          </GlassButton>
        </div>

        {staged.length > 0 && (
          <div className="space-y-3 pt-2 border-t border-[var(--glass-border)]">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Staged Batch ({staged.length})
              </span>
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-[11px] text-[var(--text-muted)] inline-flex items-center gap-1.5">
                  Quality: <strong className="text-[var(--text-primary)] capitalize">{qualityPreset}</strong>
                </span>
                <label className="flex items-center gap-1.5 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={preserveMetadata}
                    onChange={(e) => setPreserveMetadata(e.target.checked)}
                    className="rounded accent-[var(--nexus-accent)]"
                  />
                  Preserve Metadata
                </label>
              </div>
            </div>

            <div className="space-y-2">
              {staged.map((item) => {
                const allowed = getAllowedTargets(item.ext, matrix);
                return (
                  <div
                    key={item.uid}
                    className="liquid-glass-subtle rounded-xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-medium truncate">{item.name}</div>
                      {item.sizeBytes > 0 && (
                        <div className="text-xs text-[var(--text-muted)] tabular-nums">
                          {formatBytes(item.sizeBytes)}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-[var(--text-muted)]">Convert to:</span>
                      <select
                        data-testid="converter-target-select"
                        value={item.targetFormat}
                        onChange={(e) =>
                          setStaged((prev) =>
                            prev.map((p) =>
                              p.uid === item.uid
                                ? { ...p, targetFormat: e.target.value }
                                : p
                            )
                          )
                        }
                        className="liquid-input rounded-lg px-2.5 py-1 text-xs uppercase font-semibold"
                      >
                        {allowed.map((fmt) => (
                          <option key={fmt} value={fmt}>
                            .{fmt.toUpperCase()}
                          </option>
                        ))}
                      </select>
                      <GlassButton
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          setStaged((prev) => prev.filter((p) => p.uid !== item.uid))
                        }
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </GlassButton>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="flex justify-end">
              <GlassButton
                variant="primary"
                onClick={startBatchConversion}
                testId="converter-start-btn"
              >
                <Sparkles className="w-4 h-4" /> Convert {staged.length} File(s)
              </GlassButton>
            </div>
          </div>
        )}
      </GlassCard>

      {/* Conversion Queue & History */}
      <div className="space-y-3" data-testid="converter-jobs-list">
        {jobs.map((job) => (
          <GlassCard key={job.id} className="p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold truncate">{job.source_name}</span>
                  <span className="text-xs font-mono text-[var(--nexus-accent-ink)]">
                    .{job.source_format.toUpperCase()} → .{job.target_format.toUpperCase()}
                  </span>
                  <StatusBadge
                    label={job.status.toUpperCase()}
                    tone={
                      job.status === 'completed'
                        ? 'success'
                        : job.status === 'failed'
                        ? 'danger'
                        : job.status === 'converting'
                        ? 'accent'
                        : 'neutral'
                    }
                  />
                </div>
                <div className="text-xs text-[var(--text-muted)] mt-0.5 tabular-nums">
                  Preset: {job.quality_preset}
                  {job.output_bytes ? ` • Output: ${formatBytes(job.output_bytes)}` : ''}
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                {(job.status === 'queued' || job.status === 'converting') && (
                  <GlassButton size="sm" variant="ghost" onClick={() => cancelJob(job.id)}>
                    <XCircle className="w-4 h-4 text-rose-400" /> Cancel
                  </GlassButton>
                )}
                {job.status === 'completed' && (
                  <>
                    <GlassButton
                      size="sm"
                      variant="ghost"
                      onClick={() => openPreview(job)}
                    >
                      <Eye className="w-3.5 h-3.5" /> Preview
                    </GlassButton>
                    <GlassButton
                      size="sm"
                      variant="primary"
                      onClick={() =>
                        triggerBrowserDownload(
                          job.output_path,
                          job.output_path.split(/[/\\]/).pop()
                        )
                      }
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" /> Save Output
                    </GlassButton>
                  </>
                )}
                <GlassButton size="sm" variant="ghost" onClick={() => deleteJob(job.id)}>
                  <Trash2 className="w-3.5 h-3.5" />
                </GlassButton>
              </div>
            </div>

            <div className="h-1.5 rounded-full glass-track overflow-hidden">
              <div
                className="h-full rounded-full transition-all duration-300"
                style={{
                  width: `${job.progress_pct.toFixed(1)}%`,
                  backgroundColor:
                    job.status === 'completed'
                      ? '#34d399'
                      : job.status === 'failed'
                      ? '#fb7185'
                      : 'var(--nexus-accent)',
                }}
              />
            </div>

            {job.error_msg && (
              <div className="text-xs text-rose-400">{job.error_msg}</div>
            )}
          </GlassCard>
        ))}
      </div>

      {/* Rich Output Preview Modal */}
      <GlassModal
        open={Boolean(previewJob)}
        title={previewJob ? `Preview — .${previewJob.target_format.toUpperCase()}` : 'Preview'}
        subtitle={previewJob?.output_path}
        onClose={() => setPreviewJob(null)}
        maxWidth="max-w-2xl"
      >
        {previewJob && (
          <div className="space-y-4">
            {['png', 'jpg', 'jpeg', 'webp', 'bmp', 'svg'].includes(
              previewJob.target_format
            ) && (
              <img
                src={getFileUrl(previewJob.output_path, true)}
                alt="Converted preview"
                className="max-h-96 mx-auto rounded-xl border border-[var(--glass-border)]"
              />
            )}
            {['mp4', 'webm', 'mov'].includes(previewJob.target_format) && (
              <MediaTransport
                kind="video"
                src={getFileUrl(previewJob.output_path, true)}
                testIdPrefix="converter-preview"
              />
            )}
            {['mp3', 'wav', 'flac', 'ogg', 'm4a', 'aac'].includes(
              previewJob.target_format
            ) && (
              <div className="py-4 flex flex-col items-center gap-3">
                <Play className="w-8 h-8 text-[var(--nexus-accent-ink)]" />
                <MediaTransport
                  kind="audio"
                  src={getFileUrl(previewJob.output_path, true)}
                  testIdPrefix="converter-preview"
                />
              </div>
            )}
            {previewText !== null && (
              <pre className="liquid-glass-subtle rounded-xl p-4 text-xs font-mono overflow-auto max-h-80 whitespace-pre-wrap">
                {previewText}
              </pre>
            )}
            {['pdf', 'docx', 'zip', '7z', 'tar', 'mkv', 'avi', 'avif', 'tiff'].includes(
              previewJob.target_format
            ) && (
              <div className="text-center py-6 text-xs text-[var(--text-secondary)]">
                Verified output size: {formatBytes(previewJob.output_bytes)}. Click "Save Output" to open in your native viewer.
              </div>
            )}
          </div>
        )}
      </GlassModal>
    </div>
  );
};
