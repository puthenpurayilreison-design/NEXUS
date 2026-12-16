import React, { useEffect, useState } from 'react';
import {
  CalendarClock,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FolderOpen,
  Gauge,
  Globe,
  Pause,
  Play,
  Plus,
  RotateCcw,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react';
import { AppSettings, DownloadItem, DownloadOverview } from '../types/nexus';
import {
  copyTextToClipboard,
  formatBytes,
  formatEta,
  formatSpeed,
  nexusRpc,
  revealOutputFile,
  saveOutputFile,
} from '../api/client';
import {
  AreaSparkline,
  GlassButton,
  GlassCard,
  GlassModal,
  StatusBadge,
} from '../components/GlassUI';

interface Props {
  settings: AppSettings;
  onSettingsUpdated: (s: AppSettings) => void;
  notify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

export const DownloadManager: React.FC<Props> = ({
  settings,
  onSettingsUpdated,
  notify,
}) => {
  const [overview, setOverview] = useState<DownloadOverview | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>('All');
  const [categoryFilter, setCategoryFilter] = useState<string>('All');

  const [newOpen, setNewOpen] = useState(false);
  const [newUrl, setNewUrl] = useState('');
  const [newFilename, setNewFilename] = useState('');
  const [newCategory, setNewCategory] = useState('');
  const [newSchedule, setNewSchedule] = useState('');

  const [browserModalOpen, setBrowserModalOpen] = useState(false);
  const [shaItem, setShaItem] = useState<DownloadItem | null>(null);

  const refresh = async () => {
    try {
      const data = await nexusRpc<DownloadOverview>('downloads_overview');
      setOverview(data);
    } catch {
      // ignore transient poll error
    }
  };

  useEffect(() => {
    refresh();
  }, []);

  const hasActiveDownloads = Boolean(
    overview && (overview.active_count > 0 || overview.queued_count > 0)
  );

  useEffect(() => {
    const intervalMs = hasActiveDownloads ? 800 : 3500;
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
    const id = window.setInterval(poll, intervalMs);
    const onVis = () => {
      if (document.visibilityState === 'visible') poll();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [hasActiveDownloads]);

  const handleEnqueue = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newUrl.trim()) return;
    try {
      const scheduledIso = newSchedule
        ? new Date(newSchedule).toISOString()
        : null;
      await nexusRpc('downloads_enqueue', {
        url: newUrl.trim(),
        filename: newFilename.trim() || null,
        category: newCategory || null,
        destination_dir: null,
        scheduled_at: scheduledIso,
      });
      setNewUrl('');
      setNewFilename('');
      setNewCategory('');
      setNewSchedule('');
      setNewOpen(false);
      await refresh();
      notify(
        scheduledIso ? 'Download scheduled in queue.' : 'Download added to queue.',
        'success'
      );
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Failed to enqueue download', 'error');
    }
  };

  const controlAction = async (
    cmd: 'downloads_pause' | 'downloads_resume' | 'downloads_cancel',
    id: string
  ) => {
    try {
      await nexusRpc(cmd, { id });
      await refresh();
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Action failed', 'error');
    }
  };

  const removeDownload = async (id: string, deleteFile: boolean) => {
    try {
      await nexusRpc('downloads_delete', { id, delete_file: deleteFile });
      await refresh();
      notify('Download entry removed.', 'info');
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Delete failed', 'error');
    }
  };

  const clearCompleted = async () => {
    try {
      const res = await nexusRpc<{ removed: number }>('downloads_clear_completed');
      await refresh();
      notify(`Cleared ${res.removed} finished entries.`, 'info');
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Clear failed', 'error');
    }
  };

  const updateSpeedLimit = async (kbps: number) => {
    try {
      const saved = await nexusRpc<AppSettings>('settings_save', {
        ...settings,
        speed_limit_kbps: kbps,
      });
      onSettingsUpdated(saved);
      notify(
        kbps === 0 ? 'Speed limit set to Unlimited.' : `Speed cap set to ${kbps} KB/s.`,
        'info'
      );
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Failed to update speed limit', 'error');
    }
  };

  const items = overview?.items ?? [];
  const filteredItems = items.filter((item) => {
    if (statusFilter !== 'All' && item.status !== statusFilter.toLowerCase()) {
      return false;
    }
    if (categoryFilter !== 'All' && item.category !== categoryFilter) {
      return false;
    }
    return true;
  });

  const hostOrigin =
    typeof window !== 'undefined' && window.location.origin.startsWith('http')
      ? window.location.origin
      : 'http://127.0.0.1:4173';
  const bookmarkletCode = `javascript:(()=>{fetch('${hostOrigin}/api/browser-capture',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({url:location.href})}).then(()=>alert('Sent to NEXUS Download Manager!')).catch(()=>alert('Ensure NEXUS Host is running.'));})();`;
  const speedPresetValues = [0, 512, 2048, 5120, 10240];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="nexus-module-header-badge">
            <Download className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-2xl font-bold tracking-tight">Advanced Download Manager</h2>
            <p className="text-xs text-[var(--text-muted)]">
              Multi-connection transfers, byte-range pause/resume, throttling & SHA-256 verification
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <GlassButton
            size="sm"
            variant="secondary"
            onClick={() => setBrowserModalOpen(true)}
            testId="dl-browser-integration-btn"
          >
            <Globe className="w-3.5 h-3.5" /> Browser Integration
          </GlassButton>
          <GlassButton
            size="sm"
            variant="primary"
            onClick={() => setNewOpen(true)}
            testId="dl-new-btn"
          >
            <Plus className="w-4 h-4" /> New Download
          </GlassButton>
        </div>
      </div>

      {/* Live Throughput & Throttle Header */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <GlassCard className="lg:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div>
              <div className="text-xs uppercase tracking-wider text-[var(--text-muted)]">
                Live Aggregate Throughput
              </div>
              <div className="text-2xl font-bold tabular-nums text-[var(--nexus-accent-ink)]">
                {formatSpeed(overview?.aggregate_speed_bps ?? 0)}
              </div>
            </div>
            <div className="flex items-center gap-4 text-xs tabular-nums">
              <span>Active: {overview?.active_count ?? 0}</span>
              <span>Queued: {overview?.queued_count ?? 0}</span>
              <span>Completed: {overview?.completed_count ?? 0}</span>
            </div>
          </div>
          <AreaSparkline
            values={(overview?.speed_history ?? []).map((s) => s.speed_bps)}
            height={76}
            idSuffix="dl_main_graph"
          />
        </GlassCard>

        <GlassCard className="flex flex-col justify-between space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Bandwidth & Queue Control
            </span>
            <Gauge className="w-4 h-4 text-[var(--nexus-accent-ink)]" />
          </div>
          <div>
            <label className="block text-xs text-[var(--text-muted)] mb-1">
              Global Speed Limit
            </label>
            <select
              value={settings.speed_limit_kbps}
              onChange={(e) => updateSpeedLimit(Number(e.target.value))}
              className="liquid-input w-full rounded-xl px-3 py-2 text-xs"
              data-testid="dl-speed-limit-select"
            >
              <option value={0}>Unlimited Bandwidth</option>
              {!speedPresetValues.includes(settings.speed_limit_kbps) && (
                <option value={settings.speed_limit_kbps}>
                  Custom ({settings.speed_limit_kbps.toLocaleString()} KB/s)
                </option>
              )}
              <option value={512}>512 KB/s</option>
              <option value={2048}>2 MB/s (2,048 KB/s)</option>
              <option value={5120}>5 MB/s (5,120 KB/s)</option>
              <option value={10240}>10 MB/s (10,240 KB/s)</option>
            </select>
          </div>
          <div className="flex items-center justify-between text-xs text-[var(--text-muted)] pt-1">
            <span>Max Simultaneous: {settings.max_simultaneous_downloads}</span>
            <GlassButton size="sm" variant="ghost" onClick={clearCompleted}>
              Clear Finished
            </GlassButton>
          </div>
        </GlassCard>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {['All', 'Downloading', 'Queued', 'Scheduled', 'Paused', 'Completed', 'Failed'].map(
            (st) => (
              <GlassButton
                key={st}
                size="sm"
                variant={statusFilter === st ? 'primary' : 'secondary'}
                onClick={() => setStatusFilter(st)}
              >
                {st}
              </GlassButton>
            )
          )}
        </div>
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="liquid-input rounded-xl px-3 py-1.5 text-xs"
        >
          {['All', 'Video', 'Audio', 'Images', 'Documents', 'Archives', 'Software', 'Other'].map(
            (cat) => (
              <option key={cat} value={cat}>
                Category: {cat}
              </option>
            )
          )}
        </select>
      </div>

      {/* Queue List */}
      <div className="space-y-3" data-testid="dl-items-list">
        {filteredItems.length === 0 ? (
          <div className="liquid-glass-subtle rounded-2xl px-5 py-6 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="p-2.5 rounded-xl accent-pill shrink-0">
                <Download className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-semibold text-[var(--text-primary)]">
                  No transfers in {statusFilter === 'All' ? 'active queue' : `${statusFilter.toLowerCase()} filter`}
                </div>
                <p className="text-xs text-[var(--text-muted)] mt-0.5">
                  Add a direct HTTP/HTTPS URL, schedule a timed transfer, or dispatch streams from Media Downloader.
                </p>
              </div>
            </div>
            <GlassButton size="sm" variant="primary" onClick={() => setNewOpen(true)}>
              <Plus className="w-3.5 h-3.5" /> New Download
            </GlassButton>
          </div>
        ) : (
          filteredItems.map((item) => {
            const pct =
              item.total_bytes && item.total_bytes > 0
                ? Math.min(100, (item.downloaded_bytes / item.total_bytes) * 100)
                : item.status === 'completed'
                ? 100
                : 0;

            const tone =
              item.status === 'completed'
                ? 'success'
                : item.status === 'downloading'
                ? 'accent'
                : item.status === 'failed'
                ? 'danger'
                : item.status === 'paused' || item.status === 'scheduled'
                ? 'warning'
                : 'neutral';

            return (
              <GlassCard key={item.id} className="p-4 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-sm truncate">{item.filename}</span>
                      <StatusBadge label={item.status.toUpperCase()} tone={tone} />
                      <StatusBadge label={item.category} tone="neutral" />
                      {item.resumable && item.status !== 'completed' && (
                        <StatusBadge label="Byte-Range Resumable" tone="neutral" />
                      )}
                    </div>
                    <div className="text-xs text-[var(--text-muted)] truncate mt-1">
                      {item.url}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {item.status === 'downloading' && (
                      <GlassButton
                        size="sm"
                        variant="secondary"
                        onClick={() => controlAction('downloads_pause', item.id)}
                        title="Pause transfer"
                      >
                        <Pause className="w-3.5 h-3.5" /> Pause
                      </GlassButton>
                    )}
                    {(item.status === 'paused' || item.status === 'scheduled') && (
                      <GlassButton
                        size="sm"
                        variant="primary"
                        onClick={() => controlAction('downloads_resume', item.id)}
                        title="Resume transfer"
                      >
                        <Play className="w-3.5 h-3.5" /> Start / Resume
                      </GlassButton>
                    )}
                    {item.status === 'failed' && (
                      <GlassButton
                        size="sm"
                        variant="primary"
                        onClick={() => controlAction('downloads_resume', item.id)}
                      >
                        <RotateCcw className="w-3.5 h-3.5" /> Retry
                      </GlassButton>
                    )}
                    {(item.status === 'downloading' || item.status === 'queued') && (
                      <GlassButton
                        size="sm"
                        variant="ghost"
                        onClick={() => controlAction('downloads_cancel', item.id)}
                        title="Cancel"
                      >
                        <XCircle className="w-4 h-4 text-rose-400" />
                      </GlassButton>
                    )}
                    {item.status === 'completed' && (
                      <>
                        {item.sha256 && (
                          <GlassButton
                            size="sm"
                            variant="ghost"
                            onClick={() => setShaItem(item)}
                            title="Inspect SHA-256 Checksum"
                          >
                            <ShieldCheck className="w-4 h-4 text-emerald-400" /> SHA-256
                          </GlassButton>
                        )}
                        <GlassButton
                          size="sm"
                          variant="ghost"
                          onClick={async () => {
                            const ok = await revealOutputFile(item.final_path);
                            if (!ok) notify('Could not open the containing folder.', 'error');
                          }}
                        >
                          <FolderOpen className="w-4 h-4" /> View in Folder
                        </GlassButton>
                        <GlassButton
                          size="sm"
                          variant="secondary"
                          onClick={async () => {
                            const ok = await saveOutputFile(item.final_path, item.filename);
                            if (!ok) notify('File unavailable on disk — it may have been moved or deleted.', 'error');
                          }}
                        >
                          <ExternalLink className="w-3.5 h-3.5" /> Save File
                        </GlassButton>
                      </>
                    )}
                    <GlassButton
                      size="sm"
                      variant="ghost"
                      onClick={() => removeDownload(item.id, false)}
                      title="Remove from list"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </GlassButton>
                  </div>
                </div>

                {/* Progress Bar */}
                <div className="h-2 rounded-full glass-track overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all duration-300"
                    style={{
                      width: `${pct.toFixed(1)}%`,
                      backgroundColor:
                        item.status === 'completed'
                          ? '#34d399'
                          : item.status === 'failed'
                          ? '#fb7185'
                          : 'var(--nexus-accent)',
                    }}
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)] tabular-nums">
                  <span>
                    {formatBytes(item.downloaded_bytes)}
                    {item.total_bytes ? ` / ${formatBytes(item.total_bytes)} (${pct.toFixed(1)}%)` : ''}
                  </span>
                  <div className="flex items-center gap-4">
                    {item.scheduled_at && item.status === 'scheduled' && (
                      <span className="inline-flex items-center gap-1 tone-warning-text">
                        <CalendarClock className="w-3.5 h-3.5" />
                        Scheduled: {new Date(item.scheduled_at).toLocaleString()}
                      </span>
                    )}
                    {item.status === 'downloading' && (
                      <>
                        <span className="text-[var(--nexus-accent-ink)] font-medium">
                          {formatSpeed(item.speed_bps)}
                        </span>
                        <span>ETA: {formatEta(item.eta_secs)}</span>
                      </>
                    )}
                    {item.error_msg && (
                      <span className="text-rose-400">{item.error_msg}</span>
                    )}
                  </div>
                </div>
              </GlassCard>
            );
          })
        )}
      </div>

      {/* Add Download Modal */}
      <GlassModal
        open={newOpen}
        title="Add New Download"
        subtitle="Supports HTTP/HTTPS direct files, automatic category routing, byte-range resumption & scheduling."
        onClose={() => setNewOpen(false)}
      >
        <form onSubmit={handleEnqueue} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
              Download URL *
            </label>
            <input
              data-testid="dl-modal-url-input"
              type="url"
              required
              value={newUrl}
              onChange={(e) => setNewUrl(e.target.value)}
              placeholder="https://example.com/archive.zip"
              className="liquid-input w-full rounded-xl px-3.5 py-2.5 text-sm"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                Custom Filename (Optional)
              </label>
              <input
                data-testid="dl-modal-filename-input"
                type="text"
                value={newFilename}
                onChange={(e) => setNewFilename(e.target.value)}
                placeholder="Auto-detected from URL/headers"
                className="liquid-input w-full rounded-xl px-3.5 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                Category
              </label>
              <select
                value={newCategory}
                onChange={(e) => setNewCategory(e.target.value)}
                className="liquid-input w-full rounded-xl px-3 py-2 text-sm"
              >
                <option value="">Auto-Detect</option>
                <option value="Video">Video</option>
                <option value="Audio">Audio</option>
                <option value="Images">Images</option>
                <option value="Documents">Documents</option>
                <option value="Archives">Archives</option>
                <option value="Software">Software</option>
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
              Schedule Start Time (Optional — leave blank to start immediately)
            </label>
            <input
              type="datetime-local"
              value={newSchedule}
              onChange={(e) => setNewSchedule(e.target.value)}
              className="liquid-input w-full rounded-xl px-3.5 py-2 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <GlassButton variant="ghost" onClick={() => setNewOpen(false)}>
              Cancel
            </GlassButton>
            <GlassButton type="submit" variant="primary" testId="dl-modal-submit-btn">
              <Download className="w-4 h-4" /> Enqueue Transfer
            </GlassButton>
          </div>
        </form>
      </GlassModal>

      {/* SHA-256 Verification Modal */}
      <GlassModal
        open={Boolean(shaItem)}
        title="Verified File Integrity (SHA-256)"
        onClose={() => setShaItem(null)}
      >
        {shaItem && (
          <div className="space-y-3 text-sm">
            <div className="flex items-center gap-2 text-emerald-400 font-medium">
              <CheckCircle2 className="w-4 h-4" /> Complete file verified on disk
            </div>
            <div>
              <div className="text-xs text-[var(--text-muted)]">Destination Path</div>
              <div className="font-mono text-xs break-all mt-0.5">{shaItem.final_path}</div>
            </div>
            <div>
              <div className="text-xs text-[var(--text-muted)]">SHA-256 Digest</div>
              <div className="liquid-glass-subtle rounded-xl p-3 font-mono text-xs break-all mt-1">
                {shaItem.sha256}
              </div>
            </div>
            <div className="flex justify-end">
              <GlassButton
                size="sm"
                variant="secondary"
                onClick={async () => {
                  const ok = await copyTextToClipboard(shaItem.sha256 || '');
                  notify(
                    ok ? 'SHA-256 hash copied.' : 'Clipboard unavailable in this browser context.',
                    ok ? 'info' : 'error'
                  );
                }}
              >
                <Copy className="w-3.5 h-3.5" /> Copy Hash
              </GlassButton>
            </div>
          </div>
        )}
      </GlassModal>

      {/* Browser Integration Modal */}
      <GlassModal
        open={browserModalOpen}
        title="Browser Capture Integration"
        subtitle="Send download links directly from Edge, Chrome, Brave, or Firefox into NEXUS."
        onClose={() => setBrowserModalOpen(false)}
      >
        <div className="space-y-4 text-xs">
          <p className="text-[var(--text-secondary)] leading-relaxed">
            NEXUS exposes a local capture endpoint (<code className="font-mono">POST /api/browser-capture</code>) so browser extensions or bookmarklets can hand off URLs straight into your NEXUS download queue.
          </p>
          <div>
            <div className="font-semibold mb-1 text-[var(--text-primary)]">
              1-Click Browser Bookmarklet
            </div>
            <div className="liquid-glass-subtle rounded-xl p-3 font-mono break-all text-[11px]">
              {bookmarkletCode}
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <GlassButton
              size="sm"
              variant="primary"
              onClick={async () => {
                const ok = await copyTextToClipboard(bookmarkletCode);
                notify(
                  ok ? 'Bookmarklet copied to clipboard.' : 'Clipboard unavailable in this browser context.',
                  ok ? 'success' : 'error'
                );
              }}
            >
              <Copy className="w-3.5 h-3.5" /> Copy Bookmarklet
            </GlassButton>
          </div>
        </div>
      </GlassModal>
    </div>
  );
};
