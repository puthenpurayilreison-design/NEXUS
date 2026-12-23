import type { DashboardOverview, DriveInfo, FullSystemSnapshot, ModuleId } from '../../types/nexus';
import { formatBytes } from '../../api/client';
import type { ActivityItem } from '../../state/activity';
import { phaseLabel } from '../../state/activity';
import { shortCard } from '../../utils/hardware';
import { LANG } from '../../utils/lang';

export type MetricId = 'cpu' | 'gpu' | 'ram' | 'disk';

export interface Metric {
  id: MetricId;
  label: string;
  /** Percent, or `null` when this computer offers no reading. */
  value: number | null;
  color: string;
  note: string;
}

export function systemDrive(drives: DriveInfo[]): DriveInfo | undefined {
  return (
    drives.find((d) => d.mount_point.toUpperCase().startsWith('C:')) ||
    drives.find((d) => d.mount_point === '/') ||
    drives[0]
  );
}

export const driveName = (d: DriveInfo): string =>
  d.mount_point.replace(/[\\/]+$/, '') || d.mount_point;

export function cpuClock(mhz: number): string | null {
  if (!(mhz > 0)) return null;
  return mhz >= 1000 ? `${(mhz / 1000).toFixed(1)} GHz` : `${mhz} MHz`;
}

export function metricsOf(s: FullSystemSnapshot): Metric[] {
  const disk = systemDrive(s.drives);
  const cores = s.cpu.physical_cores || s.cpu.logical_cores;
  return [
    {
      id: 'cpu',
      label: 'Processor',
      value: s.cpu.global_usage_pct,
      color: 'var(--viz-cpu)',
      note: [`${cores} ${cores === 1 ? 'core' : 'cores'}`, cpuClock(s.cpu.frequency_mhz)]
        .filter(Boolean)
        .join(', '),
    },
    {
      id: 'gpu',
      label: 'Graphics',
      value: s.gpu.usage_pct,
      color: 'var(--viz-gpu)',
      note:
        s.gpu.usage_pct === null
          ? /^(Detecting|Looking)/.test(s.gpu.note)
            ? 'Looking for it'
            : 'No load sensor here'
          : [shortCard(s.gpu.model), s.gpu.temperature_celsius !== null ? `${Math.round(s.gpu.temperature_celsius)} °C` : ''].filter(Boolean).join(', ') || 'Live load',
    },
    {
      id: 'ram',
      label: 'Memory',
      value: s.memory.usage_pct,
      color: 'var(--viz-ram)',
      note: `${formatBytes(s.memory.available_bytes)} free`,
    },
    {
      id: 'disk',
      label: 'Storage',
      value: disk ? disk.usage_pct : null,
      color: 'var(--viz-disk)',
      note: disk ? `${formatBytes(disk.available_bytes, 0)} free` : 'No drive reported',
    },
  ];
}

export interface Insight {
  tone: 'calm' | 'busy' | 'warn';
  title: string;
  detail: string;
  action?: { label: string; module: ModuleId };
}

const average = (v: number[]): number => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0);

/**
 * The sentence at the top of Home. It states one measured fact, the most
 * pressing one, and offers the page that deals with it. Loads are averages over
 * the last minute: a short peak is not news.
 */
export function insightOf(ov: DashboardOverview, active: ActivityItem[]): Insight {
  const s = ov.system;
  const since = (s.history[s.history.length - 1]?.timestamp_ms ?? 0) - 60_000;
  const minute = s.history.filter((h) => h.timestamp_ms >= since);
  const cpu = average(minute.map((h) => h.cpu_pct));
  const ram = average(minute.map((h) => h.ram_pct));
  const enough = minute.length >= 8;
  const disk = systemDrive(s.drives);

  if (disk && disk.total_bytes > 0 && disk.usage_pct >= 92) {
    return {
      tone: 'warn',
      title: `${driveName(disk) === '/' ? 'The system drive' : `Drive ${driveName(disk)}`} is almost full.`,
      detail: `${formatBytes(disk.available_bytes)} left of ${formatBytes(disk.total_bytes, 0)}.`,
      action: { label: 'Free up space', module: 'cleaner' },
    };
  }
  if (enough && ram >= 90) {
    return {
      tone: 'warn',
      title: 'Memory is almost full.',
      detail: `${formatBytes(s.memory.available_bytes)} left of ${formatBytes(s.memory.total_bytes, 0)}. Closing a large program helps.`,
      action: { label: 'See what uses it', module: 'analyzer' },
    };
  }
  if (s.cpu.temperature_celsius !== null && s.cpu.temperature_celsius >= 90) {
    return {
      tone: 'warn',
      title: 'The processor is very hot.',
      detail: `${Math.round(s.cpu.temperature_celsius)} °C right now. Check that the air vents are free.`,
      action: { label: 'Open PC Analyzer', module: 'analyzer' },
    };
  }
  if (enough && cpu >= 85) {
    return {
      tone: 'warn',
      title: 'The processor is working hard.',
      detail: `${Math.round(cpu)}% on average over the last minute.`,
      action: { label: 'See what uses it', module: 'analyzer' },
    };
  }
  const battery = s.battery;
  if (
    battery.available &&
    battery.charge_pct !== null &&
    battery.charge_pct <= 15 &&
    !/charg|full/i.test(battery.status?.replace(/dis-?charg|not charg/i, '') ?? '')
  ) {
    return {
      tone: 'warn',
      title: 'The battery is low.',
      detail: `${Math.round(battery.charge_pct)}% left.`,
    };
  }
  if (active.length) {
    const first = active[0];
    return {
      tone: 'busy',
      title: active.length === 1 ? 'One job is running.' : `${active.length} jobs are running.`,
      detail: `${first.title}: ${phaseLabel(first.phase).toLowerCase()}${
        first.progress_pct !== null ? `, ${Math.round(first.progress_pct)}%` : ''
      }.`,
    };
  }
  return {
    tone: 'calm',
    title: 'Everything is running smoothly.',
    detail: enough
      ? `Processor at ${Math.round(cpu)}% on average over the last minute, ${formatBytes(s.memory.available_bytes)} of memory free.`
      : `${formatBytes(s.memory.available_bytes)} of memory free.`,
  };
}

export function greeting(d = new Date()): string {
  const h = d.getHours();
  if (h < 5) return 'Good night.';
  if (h < 12) return 'Good morning.';
  if (h < 18) return 'Good afternoon.';
  return 'Good evening.';
}

export function uptime(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d > 0) return `${d} d ${h} h`;
  if (h > 0) return `${h} h ${m} min`;
  return `${Math.max(1, m)} min`;
}

export function ago(iso: string): string {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return '';
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return 'Just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 172800) return 'Yesterday';
  return new Date(t).toLocaleDateString(LANG, { day: 'numeric', month: 'short' });
}
