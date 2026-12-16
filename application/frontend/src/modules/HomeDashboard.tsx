import React, { useMemo, useState } from 'react';
import {
  Activity,
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Bot,
  CheckCircle2,
  Clock,
  Cpu,
  Download,
  ExternalLink,
  FileArchive,
  FileImage,
  FileOutput,
  FileText,
  FileVideo,
  FolderOpen,
  HardDrive,
  Layers,
  Lock,
  LockOpen,
  MemoryStick,
  Minimize2,
  MonitorSpeaker,
  Network,
  QrCode,
  RefreshCw,
  Server,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Thermometer,
  Video,
} from 'lucide-react';
import {
  AppSettings,
  DashboardOverview,
  DashboardWidgetConfig,
  ModuleId,
  RecentFileEntry,
} from '../types/nexus';
import {
  formatBytes,
  formatDuration,
  formatSpeed,
  nexusRpc,
  triggerBrowserDownload,
} from '../api/client';
import { LivingArtStage } from '../livingArt/LivingArtStage';
import { useLaSettings } from '../livingArt/laSettings';
import {
  AreaSparkline,
  EmptyStatePanel,
  GlassButton,
  GlassCard,
  GlassModal,
  MultiSeriesTelemetryChart,
  RadialGaugeRing,
  StatusBadge,
  TelemetryCard,
  TelemetryChartSeries,
  TelemetryTimeRange,
} from '../components/GlassUI';

interface Props {
  overview: DashboardOverview | null;
  settings: AppSettings;
  onNavigate: (mod: ModuleId) => void;
  onSettingsUpdated: (next: AppSettings) => void;
  onRefresh: () => void;
  notify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

interface QuickToolItem {
  id: ModuleId;
  label: string;
  sub: string;
  group: 'AI & Security' | 'Media & Transfers' | 'Document & File Studio' | 'Hardware & System';
  icon: React.FC<{ className?: string }>;
}

const QUICK_TOOLS: QuickToolItem[] = [
  {
    id: 'ai',
    label: 'NEXUS AI',
    sub: 'Local Qwen 3.5 • Vision & Code',
    group: 'AI & Security',
    icon: Bot,
  },
  {
    id: 'vault',
    label: 'Private Vault',
    sub: 'Argon2id + XChaCha20-Poly1305',
    group: 'AI & Security',
    icon: ShieldCheck,
  },
  {
    id: 'media',
    label: 'Media Downloader',
    sub: 'HD Video, Playlists & Audio',
    group: 'Media & Transfers',
    icon: Video,
  },
  {
    id: 'downloads',
    label: 'Download Manager',
    sub: 'Multi-Stream Pause & Resume',
    group: 'Media & Transfers',
    icon: Download,
  },
  {
    id: 'images-pdf',
    label: 'PDF Studio',
    sub: 'Compress • Merge • Clean',
    group: 'Document & File Studio',
    icon: Layers,
  },
  {
    id: 'converter',
    label: 'File Converter',
    sub: '26 Video, Audio, Image & Doc Formats',
    group: 'Document & File Studio',
    icon: FileOutput,
  },
  {
    id: 'compressor',
    label: 'Compressor',
    sub: 'Smart PDF, Media & ZIP Shrink',
    group: 'Document & File Studio',
    icon: Minimize2,
  },
  {
    id: 'qr',
    label: 'QR Studio',
    sub: 'Styled Vector QR & Safety Scanner',
    group: 'Document & File Studio',
    icon: QrCode,
  },
  {
    id: 'analyzer',
    label: 'PC Analyzer',
    sub: '10-Category Hardware & Benchmarks',
    group: 'Hardware & System',
    icon: Cpu,
  },
  {
    id: 'cleaner',
    label: 'System Cleaner',
    sub: 'Storage X-Ray & Safe Trash',
    group: 'Hardware & System',
    icon: Sparkles,
  },
  {
    id: 'settings',
    label: 'Settings',
    sub: 'Appearance, Limits & Backups',
    group: 'Hardware & System',
    icon: Settings,
  },
];

function formatRecentTimestamp(iso: string): string {
  if (!iso) return 'Recently';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso.slice(0, 16).replace('T', ' ');
  const diffSec = Math.floor((Date.now() - parsed.getTime()) / 1000);
  if (diffSec >= 0 && diffSec < 60) return 'Just now';
  if (diffSec >= 60 && diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec >= 3600 && diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return parsed.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function recentFileIcon(name: string) {
  const ext = (name.split('.').pop() || '').toLowerCase();
  if (ext === 'pdf') return <FileText className="w-4 h-4 text-rose-400" />;
  if (['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif', 'svg'].includes(ext)) {
    return <FileImage className="w-4 h-4 text-sky-400" />;
  }
  if (['mp4', 'mkv', 'webm', 'mov', 'avi', 'mp3', 'wav', 'flac', 'm4a'].includes(ext)) {
    return <FileVideo className="w-4 h-4 text-indigo-400" />;
  }
  if (['zip', 'tar', 'gz', '7z'].includes(ext)) {
    return <FileArchive className="w-4 h-4 text-amber-400" />;
  }
  return <FileOutput className="w-4 h-4 text-[var(--nexus-accent-ink)]" />;
}

export const HomeDashboard: React.FC<Props> = ({
  overview,
  settings,
  onNavigate,
  onSettingsUpdated,
  onRefresh,
  notify,
}) => {
  const [la] = useLaSettings();
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [perfRange, setPerfRange] = useState<TelemetryTimeRange>('1m');
  const [draftWidgets, setDraftWidgets] = useState<DashboardWidgetConfig[]>(
    settings.dashboard_widgets
  );

  const openCustomizer = () => {
    setDraftWidgets(
      [...settings.dashboard_widgets].sort((a, b) => a.order - b.order)
    );
    setCustomizeOpen(true);
  };

  const moveWidget = (idx: number, dir: -1 | 1) => {
    const next = [...draftWidgets];
    const swapIdx = idx + dir;
    if (swapIdx < 0 || swapIdx >= next.length) return;
    [next[idx], next[swapIdx]] = [next[swapIdx], next[idx]];
    setDraftWidgets(next.map((w, i) => ({ ...w, order: i })));
  };

  const toggleWidget = (id: string) => {
    setDraftWidgets((prev) =>
      prev.map((w) => (w.id === id ? { ...w, visible: !w.visible } : w))
    );
  };

  const saveWidgets = async () => {
    try {
      const updated = await nexusRpc<AppSettings>('settings_save', {
        ...settings,
        dashboard_widgets: draftWidgets,
      });
      onSettingsUpdated(updated);
      setCustomizeOpen(false);
      notify('Dashboard layout saved.', 'success');
    } catch (e: unknown) {
      notify(e instanceof Error ? e.message : 'Failed to save layout', 'error');
    }
  };

  const lockVaultQuick = async () => {
    try {
      await nexusRpc('vault_lock');
      onRefresh();
      notify('Private Vault locked.', 'info');
    } catch (e: unknown) {
      notify(e instanceof Error ? e.message : 'Unable to lock vault', 'error');
    }
  };

  const revealInFolder = async (rf: RecentFileEntry) => {
    try {
      await nexusRpc('open_in_file_explorer', { path: rf.path });
    } catch {
      triggerBrowserDownload(rf.path, rf.name);
    }
  };

  const perfSeries = useMemo<TelemetryChartSeries[]>(() => {
    if (!overview) return [];
    const hist = overview.system.history;
    const base: TelemetryChartSeries[] = [
      {
        id: 'cpu',
        label: 'CPU',
        color: 'var(--nexus-accent)',
        values: hist.map((h) => h.cpu_pct),
        fill: true,
      },
      {
        id: 'ram',
        label: 'Memory',
        color: '#34d399',
        values: hist.map((h) => h.ram_pct),
        fill: false,
      },
    ];
    if (hist.some((h) => h.gpu_pct !== null)) {
      base.push({
        id: 'gpu',
        label: 'GPU',
        color: '#818cf8',
        values: hist.map((h) => h.gpu_pct),
        fill: false,
      });
    }
    return base;
  }, [overview]);

  if (!overview) {
    return (
      <div className="space-y-5">
        <div className="solid-surface rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full accent-pill text-[11px] font-semibold">
              <Sparkles className="w-3.5 h-3.5" /> NEXUS Command Center
            </div>
            <h2 className="nexus-heading-lg">Synchronizing Host Telemetry…</h2>
            <p className="text-xs text-[var(--text-muted)]">
              Connecting to native hardware sensors, transfer queue, and encrypted Private Vault state.
            </p>
          </div>
          <GlassButton size="sm" variant="secondary" onClick={onRefresh}>
            <RefreshCw className="w-3.5 h-3.5" /> Refresh Telemetry
          </GlassButton>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          {QUICK_TOOLS.map((item) => {
            const Icon = item.icon;
            return (
              <GlassCard
                key={item.id}
                interactive
                onClick={() => onNavigate(item.id)}
                className="p-4 flex items-center gap-3"
              >
                <div className="w-9 h-9 rounded-xl accent-pill flex items-center justify-center shrink-0">
                  <Icon className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-semibold truncate">{item.label}</div>
                  <div className="text-[11px] text-[var(--text-muted)] truncate">
                    {item.sub}
                  </div>
                </div>
              </GlassCard>
            );
          })}
        </div>
      </div>
    );
  }

  const { system, downloads, vault, recent_files } = overview;
  const primaryDrive =
    system.drives.find(
      (d) => d.mount_point === '/' || d.mount_point.toUpperCase().startsWith('C:')
    ) || system.drives[0];

  const orderedWidgets = [...settings.dashboard_widgets]
    .filter((w) => w.visible)
    .sort((a, b) => a.order - b.order);

  const renderDownloadsCard = () => (
    <GlassCard key="downloads" testId="home-downloads-widget" className="flex flex-col justify-between">
      <div>
        <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl accent-pill flex items-center justify-center shrink-0">
              <Download className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="nexus-heading-md">Transfer & Download Engine</h3>
                {downloads.active_count > 0 && (
                  <StatusBadge label={`${downloads.active_count} Active`} tone="accent" />
                )}
              </div>
              <p className="text-xs text-[var(--text-muted)] mt-0.5">
                Multi-connection HTTP Range scheduler & live network throughput
              </p>
            </div>
          </div>
          <GlassButton size="sm" variant="tinted" onClick={() => onNavigate('downloads')}>
            Open Manager <ArrowUpRight className="w-3.5 h-3.5" />
          </GlassButton>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 mb-4">
          <div className="solid-surface-subtle rounded-xl p-3">
            <div className="text-[11px] text-[var(--text-muted)] font-medium">Active</div>
            <div className="text-lg font-bold tabular-nums mt-0.5">
              {downloads.active_count}
            </div>
          </div>
          <div className="solid-surface-subtle rounded-xl p-3">
            <div className="text-[11px] text-[var(--text-muted)] font-medium">Queued</div>
            <div className="text-lg font-bold tabular-nums mt-0.5">
              {downloads.queued_count}
            </div>
          </div>
          <div className="solid-surface-subtle rounded-xl p-3">
            <div className="text-[11px] text-[var(--text-muted)] font-medium">Completed</div>
            <div className="text-lg font-bold tabular-nums mt-0.5 text-emerald-400">
              {downloads.completed_count}
            </div>
          </div>
          <div className="solid-surface-subtle rounded-xl p-3">
            <div className="text-[11px] text-[var(--text-muted)] font-medium">Queue Rate</div>
            <div className="text-lg font-bold tabular-nums mt-0.5 text-[var(--nexus-accent-ink)] truncate">
              {formatSpeed(downloads.aggregate_speed_bps)}
            </div>
          </div>
        </div>
      </div>

      <div className="space-y-2.5">
        <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)] tabular-nums">
          <span className="inline-flex items-center gap-1.5">
            <Network className="w-3.5 h-3.5 text-[var(--nexus-accent-ink)]" />
            Host Network Stream
          </span>
          <span className="inline-flex items-center gap-3 font-medium">
            <span className="text-[var(--nexus-accent-ink)]">
              ↓ {formatSpeed(system.total_rx_bps)}
            </span>
            <span className="text-indigo-400">
              ↑ {formatSpeed(system.total_tx_bps)}
            </span>
          </span>
        </div>
        <AreaSparkline
          values={
            downloads.speed_history.some((s) => s.speed_bps > 0)
              ? downloads.speed_history.map((s) => s.speed_bps)
              : system.history.map((h) => h.rx_bps)
          }
          height={56}
          color="#34d399"
          idSuffix="home_dl"
        />
      </div>
    </GlassCard>
  );

  const renderVaultCard = () => (
    <GlassCard key="vault" testId="home-vault-widget" className="flex flex-col justify-between">
      <div>
        <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
          <div className="flex items-center gap-3">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                !vault.initialized
                  ? 'solid-surface-subtle text-[var(--text-secondary)]'
                  : vault.unlocked
                    ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                    : 'bg-amber-500/15 text-amber-400 border border-amber-500/30'
              }`}
            >
              {vault.unlocked ? (
                <LockOpen className="w-5 h-5" />
              ) : (
                <Lock className="w-5 h-5" />
              )}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="nexus-heading-md">Private Vault Security</h3>
                <StatusBadge
                  label={
                    !vault.initialized
                      ? 'Not Initialized'
                      : vault.unlocked
                        ? 'Unlocked'
                        : 'Locked & Encrypted'
                  }
                  tone={!vault.initialized ? 'neutral' : vault.unlocked ? 'success' : 'warning'}
                />
              </div>
              <p className="text-xs text-[var(--text-muted)] mt-0.5">
                Zero-plaintext local secret storage • Memory zeroized on lock
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {vault.unlocked && (
              <GlassButton size="sm" variant="secondary" onClick={lockVaultQuick}>
                <Lock className="w-3.5 h-3.5" /> Lock Now
              </GlassButton>
            )}
            <GlassButton
              size="sm"
              variant="tinted"
              onClick={() => onNavigate('vault')}
            >
              {!vault.initialized
                ? 'Setup Vault'
                : vault.unlocked
                  ? 'Open Vault'
                  : 'Unlock Vault'}{' '}
              <ArrowUpRight className="w-3.5 h-3.5" />
            </GlassButton>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2.5 mb-3">
          <div className="solid-surface-subtle rounded-xl p-3">
            <div className="text-[11px] text-[var(--text-muted)] font-medium">
              Encrypted Records
            </div>
            <div className="text-lg font-bold tabular-nums mt-0.5">
              {vault.item_count}
            </div>
          </div>
          <div className="solid-surface-subtle rounded-xl p-3">
            <div className="text-[11px] text-[var(--text-muted)] font-medium">
              Auto-Lock Policy
            </div>
            <div className="text-lg font-bold tabular-nums mt-0.5">
              {vault.auto_lock_minutes} min
            </div>
          </div>
          <div className="solid-surface-subtle rounded-xl p-3">
            <div className="text-[11px] text-[var(--text-muted)] font-medium">
              Session State
            </div>
            <div className="text-sm font-semibold tabular-nums mt-1 truncate">
              {!vault.initialized
                ? 'Awaiting Setup'
                : vault.unlocked
                  ? vault.idle_seconds !== null
                    ? `Idle ${vault.idle_seconds}s`
                    : 'Active Session'
                  : 'Keys Purged'}
            </div>
          </div>
        </div>
      </div>

      <div className="solid-surface-subtle rounded-xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <span className="inline-flex items-center gap-1.5 text-[var(--text-secondary)] font-medium">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          KDF: <span className="font-mono">Argon2id (64 MiB)</span>
        </span>
        <span className="font-mono text-[var(--text-muted)]">
          AEAD: XChaCha20-Poly1305 (256-bit)
        </span>
      </div>
    </GlassCard>
  );

  const renderSection = (widgetId: string) => {
    switch (widgetId) {
      case 'telemetry': {
        const cpuFreqLabel =
          system.cpu.frequency_mhz > 0
            ? system.cpu.frequency_mhz >= 1000
              ? `${(system.cpu.frequency_mhz / 1000).toFixed(2)} GHz`
              : `${system.cpu.frequency_mhz} MHz`
            : 'Dynamic Clock';
        const coreTopology = system.cpu.physical_cores
          ? `${system.cpu.physical_cores}C / ${system.cpu.logical_cores}T`
          : `${system.cpu.logical_cores} Logical Cores`;

        return (
          <div key="telemetry" className="space-y-4">
            {/* B. Live System Overview — 4 Precision Hardware Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
              {/* 1. CPU Card */}
              <TelemetryCard
                interactive
                onClick={() => onNavigate('analyzer')}
                testId="home-cpu-card"
                title={`${system.cpu.model} • Click to inspect in PC Analyzer`}
                className="flex flex-col justify-between gap-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <Cpu className="w-3.5 h-3.5 text-[var(--nexus-accent-ink)] shrink-0" />
                      <span className="nexus-eyebrow">Processor (CPU)</span>
                    </div>
                    <div className="nexus-metric-xl mt-1.5">
                      {system.cpu.global_usage_pct.toFixed(1)}%
                    </div>
                    <p
                      className="text-xs text-[var(--text-secondary)] font-medium truncate mt-1"
                      title={system.cpu.model}
                    >
                      {system.cpu.model}
                    </p>
                  </div>
                  <RadialGaugeRing
                    value={system.cpu.global_usage_pct}
                    size={58}
                    strokeWidth={5.5}
                    color="var(--nexus-accent)"
                  />
                </div>

                <div className="pt-2.5 border-t border-[var(--solid-card-border)] flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)] tabular-nums">
                  <span>{coreTopology}</span>
                  <span className="inline-flex items-center gap-2">
                    <span>{cpuFreqLabel}</span>
                    {system.cpu.temperature_celsius !== null && (
                      <span className="inline-flex items-center gap-0.5 text-amber-400 font-semibold">
                        <Thermometer className="w-3 h-3" />
                        {system.cpu.temperature_celsius.toFixed(0)}°C
                      </span>
                    )}
                  </span>
                </div>
              </TelemetryCard>

              {/* 2. GPU Card */}
              <TelemetryCard
                interactive
                onClick={() => onNavigate('analyzer')}
                testId="home-gpu-card"
                title={`${system.gpu.model || system.gpu.note} • Click to inspect in PC Analyzer`}
                className="flex flex-col justify-between gap-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <MonitorSpeaker className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                      <span className="nexus-eyebrow">Graphics (GPU)</span>
                    </div>
                    {system.gpu.usage_pct !== null ? (
                      <div className="nexus-metric-xl mt-1.5">
                        {system.gpu.usage_pct.toFixed(1)}%
                      </div>
                    ) : (
                      <div className="mt-2">
                        <StatusBadge
                          label={
                            system.gpu.detected
                              ? 'Counter Unavailable'
                              : 'Sensor Unavailable'
                          }
                          tone="neutral"
                        />
                      </div>
                    )}
                    <p
                      className="text-xs text-[var(--text-secondary)] font-medium truncate mt-1.5"
                      title={system.gpu.model || system.gpu.note}
                    >
                      {system.gpu.model || 'No Dedicated GPU Counter'}
                    </p>
                  </div>
                  <RadialGaugeRing
                    value={system.gpu.usage_pct}
                    size={58}
                    strokeWidth={5.5}
                    color="#818cf8"
                    label={
                      system.gpu.usage_pct !== null
                        ? `${Math.round(system.gpu.usage_pct)}%`
                        : 'N/A'
                    }
                  />
                </div>

                <div className="pt-2.5 border-t border-[var(--solid-card-border)] flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)] tabular-nums">
                  <span className="truncate">
                    {system.gpu.vram_total_mb !== null
                      ? system.gpu.vram_used_mb !== null
                        ? `VRAM ${system.gpu.vram_used_mb} / ${system.gpu.vram_total_mb} MB`
                        : `VRAM ${system.gpu.vram_total_mb} MB`
                      : system.gpu.vendor || 'Live Counter Honest Mode'}
                  </span>
                  {system.gpu.temperature_celsius !== null ? (
                    <span className="text-amber-400 font-semibold shrink-0">
                      {system.gpu.temperature_celsius.toFixed(0)}°C
                    </span>
                  ) : (
                    <span className="shrink-0">Inspect →</span>
                  )}
                </div>
              </TelemetryCard>

              {/* 3. RAM Card */}
              <TelemetryCard
                interactive
                onClick={() => onNavigate('analyzer')}
                testId="home-ram-card"
                title="Physical Memory & Swap • Click to inspect in PC Analyzer"
                className="flex flex-col justify-between gap-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <MemoryStick className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      <span className="nexus-eyebrow">Memory (RAM)</span>
                    </div>
                    <div className="nexus-metric-xl mt-1.5">
                      {system.memory.usage_pct.toFixed(1)}%
                    </div>
                    <p className="text-xs text-[var(--text-secondary)] font-medium tabular-nums mt-1">
                      {formatBytes(system.memory.used_bytes)} /{' '}
                      {formatBytes(system.memory.total_bytes)}
                    </p>
                  </div>
                  <RadialGaugeRing
                    value={system.memory.usage_pct}
                    size={58}
                    strokeWidth={5.5}
                    color="#34d399"
                  />
                </div>

                <div className="pt-2.5 border-t border-[var(--solid-card-border)] flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)] tabular-nums">
                  <span>{formatBytes(system.memory.available_bytes)} available</span>
                  <span>
                    Swap:{' '}
                    {system.memory.swap_total_bytes > 0
                      ? `${formatBytes(system.memory.swap_used_bytes)}`
                      : 'None'}
                  </span>
                </div>
              </TelemetryCard>

              {/* 4. Primary Storage Card */}
              <TelemetryCard
                interactive
                onClick={() => onNavigate('cleaner')}
                testId="home-storage-card"
                title={
                  primaryDrive
                    ? `${primaryDrive.name} (${primaryDrive.mount_point}) • Click to open Cleaner & Storage X-Ray`
                    : 'Open Cleaner & Storage X-Ray'
                }
                className="flex flex-col justify-between gap-3"
              >
                {primaryDrive ? (
                  <>
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <HardDrive className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                          <span className="nexus-eyebrow">Primary Storage</span>
                        </div>
                        <div className="nexus-metric-xl mt-1.5">
                          {primaryDrive.usage_pct.toFixed(1)}%
                        </div>
                        <p className="text-xs text-[var(--text-secondary)] font-medium tabular-nums truncate mt-1">
                          {formatBytes(primaryDrive.available_bytes)} free of{' '}
                          {formatBytes(primaryDrive.total_bytes)}
                        </p>
                      </div>
                      <RadialGaugeRing
                        value={primaryDrive.usage_pct}
                        size={58}
                        strokeWidth={5.5}
                        color="#fbbf24"
                      />
                    </div>

                    <div className="pt-2.5 border-t border-[var(--solid-card-border)] flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)] tabular-nums">
                      <span className="truncate font-mono">
                        {primaryDrive.mount_point} • {primaryDrive.file_system}
                      </span>
                      <span className="shrink-0 font-semibold text-[var(--nexus-accent-ink)]">
                        X-Ray & Clean →
                      </span>
                    </div>
                  </>
                ) : (
                  <div className="py-4 text-xs text-[var(--text-muted)]">
                    No mounted storage volumes reported by OS.
                  </div>
                )}
              </TelemetryCard>
            </div>

            {/* C. Real-Time System Performance Multi-Series Chart */}
            <TelemetryCard className="p-5" testId="home-performance-chart">
              <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
                <div>
                  <div className="flex items-center gap-2">
                    <Activity className="w-4 h-4 text-[var(--nexus-accent-ink)]" />
                    <h3 className="nexus-heading-md">Real-Time System Performance</h3>
                  </div>
                  <p className="text-xs text-[var(--text-muted)] mt-0.5">
                    Live host sensor stream (CPU, Memory{perfSeries.length > 2 ? ' & GPU' : ''}) — hover chart to inspect exact historical samples
                  </p>
                </div>

                <div className="flex items-center gap-3 text-xs tabular-nums solid-surface-subtle px-3 py-1.5 rounded-xl">
                  <span className="text-[var(--text-muted)]">Network:</span>
                  <span className="text-[var(--nexus-accent-ink)] font-semibold">
                    ↓ {formatSpeed(system.total_rx_bps)}
                  </span>
                  <span className="text-indigo-400 font-semibold">
                    ↑ {formatSpeed(system.total_tx_bps)}
                  </span>
                </div>
              </div>

              <MultiSeriesTelemetryChart
                timestampsMs={system.history.map((h) => h.timestamp_ms)}
                series={perfSeries}
                max={100}
                unit="%"
                height={178}
                timeRange={perfRange}
                onTimeRangeChange={setPerfRange}
                sampleIntervalSec={2}
                idSuffix="home_perf"
              />
            </TelemetryCard>
          </div>
        );
      }

      case 'downloads':
        return renderDownloadsCard();

      case 'vault':
        return renderVaultCard();

      case 'quick_launch': {
        const groups: QuickToolItem['group'][] = [
          'AI & Security',
          'Media & Transfers',
          'Document & File Studio',
          'Hardware & System',
        ];
        return (
          <GlassCard key="quick_launch" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="nexus-heading-md">Application Quick Access</h3>
                <p className="text-xs text-[var(--text-muted)] mt-0.5">
                  Direct launch into every native NEXUS desktop engine
                </p>
              </div>
              <StatusBadge label="11 Integrated Engines" tone="accent" />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
              {groups.map((grp) => {
                const items = QUICK_TOOLS.filter((t) => t.group === grp);
                return (
                  <div
                    key={grp}
                    className="solid-surface-subtle rounded-2xl p-3.5 space-y-2.5"
                  >
                    <div className="nexus-eyebrow px-1">{grp}</div>
                    <div className="space-y-2">
                      {items.map((m) => {
                        const Icon = m.icon;
                        return (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => onNavigate(m.id)}
                            className="w-full solid-surface solid-surface-interactive rounded-xl p-3 flex items-center justify-between gap-3 text-left group"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <div className="w-9 h-9 rounded-xl accent-pill flex items-center justify-center shrink-0">
                                <Icon className="w-4 h-4" />
                              </div>
                              <div className="min-w-0">
                                <div className="text-xs font-semibold text-[var(--text-primary)] truncate">
                                  {m.label}
                                </div>
                                <div className="text-[11px] text-[var(--text-muted)] truncate mt-0.5">
                                  {m.sub}
                                </div>
                              </div>
                            </div>
                            <ArrowUpRight className="w-3.5 h-3.5 text-[var(--text-muted)] group-hover:text-[var(--nexus-accent-ink)] shrink-0 transition-colors" />
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </GlassCard>
        );
      }

      case 'recent_files':
        return (
          <GlassCard key="recent_files">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="nexus-heading-md">Recent Processed & Downloaded Files</h3>
                  {recent_files.length > 0 && (
                    <StatusBadge label={`${recent_files.length} Verified`} tone="success" />
                  )}
                </div>
                <p className="text-xs text-[var(--text-muted)] mt-0.5">
                  Completed outputs across Download Manager, File Converter, Compressor & PDF Studio
                </p>
              </div>
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            </div>

            {recent_files.length === 0 ? (
              <EmptyStatePanel
                icon={<FolderOpen className="w-5 h-5" />}
                title="No Processed or Downloaded Outputs Yet"
                description="Completed downloads, format conversions, compressed archives, and exported PDFs appear here automatically with instant Save and Reveal actions."
                action={
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <GlassButton
                      size="sm"
                      variant="primary"
                      onClick={() => onNavigate('downloads')}
                    >
                      <Download className="w-3.5 h-3.5" /> New Download
                    </GlassButton>
                    <GlassButton
                      size="sm"
                      variant="secondary"
                      onClick={() => onNavigate('converter')}
                    >
                      <FileOutput className="w-3.5 h-3.5" /> Convert File
                    </GlassButton>
                    <GlassButton
                      size="sm"
                      variant="secondary"
                      onClick={() => onNavigate('images-pdf')}
                    >
                      <Layers className="w-3.5 h-3.5" /> PDF Studio
                    </GlassButton>
                  </div>
                }
              />
            ) : (
              <div className="divide-y divide-[var(--solid-card-border)]">
                {recent_files.map((rf, idx) => (
                  <div
                    key={`${rf.path}_${idx}`}
                    className="py-3 flex flex-wrap items-center justify-between gap-3 text-sm"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-xl solid-surface-subtle flex items-center justify-center shrink-0">
                        {recentFileIcon(rf.name)}
                      </div>
                      <div className="min-w-0">
                        <div className="font-semibold text-xs sm:text-sm truncate text-[var(--text-primary)]">
                          {rf.name}
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)] flex flex-wrap items-center gap-2 mt-0.5">
                          <span className="font-medium text-[var(--text-secondary)]">
                            {rf.source_module}
                          </span>
                          <span>•</span>
                          <span className="tabular-nums">{formatBytes(rf.size_bytes)}</span>
                          <span>•</span>
                          <span className="tabular-nums">
                            {formatRecentTimestamp(rf.completed_at)}
                          </span>
                        </div>
                      </div>
                    </div>

                    {rf.exists && (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <GlassButton
                          size="sm"
                          variant="ghost"
                          title="Reveal in File Explorer"
                          onClick={() => revealInFolder(rf)}
                        >
                          <FolderOpen className="w-3.5 h-3.5" /> Reveal
                        </GlassButton>
                        <GlassButton
                          size="sm"
                          variant="tinted"
                          onClick={() => triggerBrowserDownload(rf.path, rf.name)}
                        >
                          <ExternalLink className="w-3.5 h-3.5" /> Save
                        </GlassButton>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </GlassCard>
        );

      default:
        return null;
    }
  };

  // Pair adjacent 'downloads' and 'vault' widgets into a balanced 2-column Command Row
  const renderedBlocks: React.ReactNode[] = [];
  // r42: the FIRST widget block shares a two-sided row with the compact Living
  // Art artwork (side is a Settings choice — artwork and widgets exchange sides)
  for (let i = 0; i < orderedWidgets.length; i++) {
    const cur = orderedWidgets[i];
    const nxt = orderedWidgets[i + 1];
    if (
      (cur.id === 'downloads' && nxt?.id === 'vault') ||
      (cur.id === 'vault' && nxt?.id === 'downloads')
    ) {
      renderedBlocks.push(
        <div
          key={`pair_${cur.id}_${nxt.id}`}
          className="grid grid-cols-1 xl:grid-cols-2 gap-4"
        >
          {renderSection(cur.id)}
          {renderSection(nxt.id)}
        </div>
      );
      i += 1;
    } else {
      renderedBlocks.push(renderSection(cur.id));
    }
  }

  return (
    <div className="space-y-5">
      {/* A. System Identity Command Header */}
      <div className="solid-surface rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-2 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full accent-pill text-[11px] font-semibold">
              <Sparkles className="w-3.5 h-3.5" /> NEXUS Command Center
            </span>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-500/12 border border-emerald-500/25 text-emerald-400 text-[11px] font-semibold">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
              Live Sensors Active
            </span>
          </div>

          <h2 className="nexus-heading-lg">System & Workspace Overview</h2>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-[var(--text-muted)]">
            <span className="inline-flex items-center gap-1.5 font-medium text-[var(--text-secondary)]">
              <Server className="w-3.5 h-3.5 text-[var(--nexus-accent-ink)]" />
              {system.specs.long_os_version}
            </span>
            <span>•</span>
            <span>
              Host <strong className="text-[var(--text-primary)] font-semibold">{system.specs.hostname}</strong> ({system.specs.arch})
            </span>
            <span>•</span>
            <span className="font-mono text-[11px]">
              Kernel/Build {system.specs.kernel_version}
            </span>
            <span>•</span>
            <span className="inline-flex items-center gap-1 tabular-nums">
              <Clock className="w-3.5 h-3.5 text-emerald-400" />
              Uptime {formatDuration(system.specs.uptime_secs)}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <GlassButton
            size="sm"
            variant="ghost"
            onClick={onRefresh}
            title="Refresh live telemetry snapshot"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </GlassButton>
          <GlassButton
            size="md"
            variant="primary"
            onClick={() => onNavigate('cleaner')}
            testId="home-launch-cleaner-btn"
          >
            <Sparkles className="w-4 h-4" /> Cleaner & X-Ray
          </GlassButton>
          <GlassButton
            size="md"
            variant="secondary"
            onClick={openCustomizer}
            testId="customize-dashboard-btn"
          >
            <SlidersHorizontal className="w-4 h-4" /> Customize Dashboard
          </GlassButton>
        </div>
      </div>

      {/* r42 two-sided composition: compact Living Art signature on one side,
          the primary widget block on the other (Settings → Placement swaps them). */}
      <div
        className={`home-duo la-side-${la.side}${renderedBlocks.length === 0 ? ' home-duo-solo' : ''}`}
        data-testid="home-duo-row"
        data-la-side={la.side}
      >
        {la.enabled && (
          <div className="home-duo-art" data-testid="home-duo-art">
            <LivingArtStage settings={settings} />
          </div>
        )}
        {renderedBlocks.length > 0 && (
          <div className="home-duo-widgets" data-testid="home-duo-widgets">
            {renderedBlocks[0]}
          </div>
        )}
      </div>

      {renderedBlocks.slice(1)}

      <GlassModal
        open={customizeOpen}
        title="Customize Home Command Center"
        subtitle="Toggle widget visibility and reorder sections. Preferences persist in SQLite."
        onClose={() => setCustomizeOpen(false)}
      >
        <div className="space-y-2.5">
          {draftWidgets.map((w, idx) => (
            <div
              key={w.id}
              className="liquid-glass-subtle rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-3"
            >
              <label className="flex items-center gap-3 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={w.visible}
                  onChange={() => toggleWidget(w.id)}
                  className="rounded accent-[var(--nexus-accent)] w-4 h-4"
                />
                <span className="text-sm font-medium">{w.title}</span>
              </label>
              <div className="flex items-center gap-1">
                <GlassButton
                  size="sm"
                  variant="ghost"
                  disabled={idx === 0}
                  onClick={() => moveWidget(idx, -1)}
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                </GlassButton>
                <GlassButton
                  size="sm"
                  variant="ghost"
                  disabled={idx === draftWidgets.length - 1}
                  onClick={() => moveWidget(idx, 1)}
                >
                  <ArrowDown className="w-3.5 h-3.5" />
                </GlassButton>
              </div>
            </div>
          ))}
          <div className="flex justify-end gap-2 pt-3">
            <GlassButton variant="ghost" onClick={() => setCustomizeOpen(false)}>
              Cancel
            </GlassButton>
            <GlassButton
              variant="primary"
              onClick={saveWidgets}
              testId="save-dashboard-widgets-btn"
            >
              Save Layout
            </GlassButton>
          </div>
        </div>
      </GlassModal>
    </div>
  );
};
