/** Widgets about this computer. Every number is from the last reading (state/overview.ts); what cannot be read says so. */
import React, { useEffect, useState } from 'react';
import { Activity, ArrowDown, ArrowUp, BatteryCharging, BatteryFull, Cpu, HardDrive, MemoryStick, MonitorCog, Sparkles, Wifi } from 'lucide-react';
import { formatBytes, formatSpeed, nexusRpc } from '../../../api/client';
import { ActivityRing } from '../../../components/ActivityRing';
import { Bits } from '../../../components/Bits';
import { useOverview, useReading } from '../../../state/overview';
import type { CleanerScanReport, TelemetryPoint } from '../../../types/nexus';
import { useCard } from '../../../state/graphics';
import { programName } from '../../../utils/hardware';
import { ago, driveName, metricsOf, type MetricId } from '../model';
import { Blank, Top, words, type FaceProps, type Icon } from './parts';

const PARTS: Record<MetricId, { label: string; icon: Icon }> = { cpu: { label: 'Processor', icon: Cpu }, gpu: { label: 'Graphics', icon: MonitorCog }, ram: { label: 'Memory', icon: MemoryStick }, disk: { label: 'Storage', icon: HardDrive } };
const COLOR: Record<MetricId, string> = { cpu: 'var(--viz-cpu)', gpu: 'var(--viz-gpu)', ram: 'var(--viz-ram)', disk: 'var(--viz-disk)' };

/** The last two minutes as one line. Drawn once for each reading. */
const Spark: React.FC<{ points: (number | null)[]; top?: number; color: string }> = ({ points, top = 100, color }) => {
  const seen = points.filter((p): p is number => p !== null);
  if (seen.length < 2) return <div className="hx-spark" />;
  const max = Math.max(top, 1), at = points.map((p, i) => [(i / (points.length - 1)) * 100, 38 - (Math.min(max, p ?? 0) / max) * 34]);
  const line = at.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(2)} ${y.toFixed(2)}`).join('');
  return <svg className="hx-spark" viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true" style={{ '--c': color } as React.CSSProperties}><path d={`${line}L100 40L0 40Z`} /><path d={line} /></svg>;
};
const lately = (h: TelemetryPoint[]): TelemetryPoint[] => h.slice(-60);

export const MetricFace: React.FC<FaceProps> = ({ options, w, h, go }) => {
  const part = (words(options.part) || 'cpu') as MetricId, { s } = useCard(useReading()?.system ?? null);
  const m = s ? metricsOf(s).find((x) => x.id === part) : undefined;
  if (!s || !m) return <div className="hx" />;
  const line = part === 'disk' ? null : lately(s.history).map((p) => (part === 'cpu' ? p.cpu_pct : part === 'ram' ? p.ram_pct : p.gpu_pct)), wide = w >= 3 || h >= 12;
  return (
    <button type="button" className="hx hx-metric" data-wide={wide || undefined} onClick={() => go('analyzer')}>
      <Top icon={PARTS[part].icon}>{PARTS[part].label}</Top>
      {!wide && <span className="hx-gauge"><ActivityRing value={m.value} color={COLOR[part]} size={86} thickness={9} /><b>{m.value === null ? '–' : Math.round(m.value)}<small>{m.value === null ? '' : '%'}</small></b></span>}
      {wide && <b className="hx-big">{m.value === null ? '–' : `${Math.round(m.value)}%`}</b>}
      <Bits as="small" className="hx-note" by=", " of={m.note.split(', ')} />
      {wide && line && <Spark points={line} color={COLOR[part]} />}
      {wide && !line && <i className="hx-bar" style={{ '--c': COLOR[part] } as React.CSSProperties}><em style={{ transform: `scaleX(${(m.value ?? 0) / 100})` }} /></i>}
    </button>
  );
};

export const NetworkFace: React.FC<FaceProps> = ({ go }) => {
  const s = useReading()?.system ?? null;
  if (!s) return <div className="hx" />;
  const points = lately(s.history), top = Math.max(...points.map((p) => Math.max(p.rx_bps, p.tx_bps)), 64_000);
  return (
    <button type="button" className="hx hx-net" onClick={() => go('analyzer')}>
      <Top icon={Wifi}>Network</Top>
      <span className="hx-pair"><span><ArrowDown size={15} /><b>{formatSpeed(s.total_rx_bps)}</b></span><span><ArrowUp size={15} /><b>{formatSpeed(s.total_tx_bps)}</b></span></span>
      <span className="hx-layers"><Spark points={points.map((p) => p.rx_bps)} top={top} color="var(--viz-cpu)" /><Spark points={points.map((p) => p.tx_bps)} top={top} color="var(--viz-ram)" /></span>
    </button>
  );
};

export const StorageFace: React.FC<FaceProps> = ({ go }) => {
  const drives = useOverview((o) => o?.system.drives ?? null);
  if (!drives) return <div className="hx" />;
  return (
    <button type="button" className="hx hx-drives" onClick={() => go('cleaner')}>
      <Top icon={HardDrive}>Storage</Top>
      {/* As many as there is room for (.hx-fit): the ones that are nearly full come first, they are the ones to know about. */}
      <ul className="hx-fit">
        {[...drives].sort((a, b) => Number(b.usage_pct >= 90) - Number(a.usage_pct >= 90)).map((d) => (
          <li key={d.mount_point} data-full={d.usage_pct >= 90 || undefined}>
            <span><strong>{driveName(d) === '/' ? 'This computer' : driveName(d)}</strong><small>{formatBytes(d.available_bytes, 0)} free<span> of {formatBytes(d.total_bytes, 0)}</span></small></span>
            <i className="hx-bar" style={{ '--c': 'var(--viz-disk)' } as React.CSSProperties}><em style={{ transform: `scaleX(${d.usage_pct / 100})` }} /></i>
          </li>
        ))}
      </ul>
    </button>
  );
};

export const BatteryFace: React.FC<FaceProps> = ({ w }) => {
  const b = useOverview((o) => o?.system.battery ?? null);
  if (!b) return <div className="hx" />;
  if (!b.available || b.charge_pct === null) return <Blank icon={BatteryFull} title="No battery" text="This computer runs on the socket" />;
  const v = Math.round(b.charge_pct), fills = /charg/i.test(b.status ?? '') && !/dis-?charg|not charg/i.test(b.status ?? ''), low = v <= 20 && !fills;
  return (
    <div className="hx hx-battery" data-low={low || undefined} data-fills={fills || undefined}>
      <Top icon={fills ? BatteryCharging : BatteryFull}>Battery</Top>
      <b className="hx-big">{v}%</b>
      <span className="hx-cell"><i style={{ transform: `scaleX(${v / 100})` }} /></span>
      <small className="hx-note">{b.status ?? ''}{w > 2 && b.health_pct !== null ? `, health ${Math.round(b.health_pct)}%` : ''}</small>
    </div>
  );
};

export const ProcessesFace: React.FC<FaceProps> = ({ options, go }) => {
  const by = words(options.by) === 'memory' ? 'memory' : 'cpu', all = useOverview((o) => o?.system.top_processes ?? null);
  if (!all) return <div className="hx" />;
  const rows = [...all].sort((a, b) => (by === 'cpu' ? b.cpu_pct - a.cpu_pct : b.memory_bytes - a.memory_bytes)).slice(0, 16), top = Math.max(...rows.map((p) => (by === 'cpu' ? p.cpu_pct : p.memory_bytes)), 1);
  return (
    <button type="button" className="hx hx-apps" onClick={() => go('analyzer')}>
      <Top icon={Activity}>{by === 'cpu' ? 'Working the most' : 'Most memory'}</Top>
      <ul className="hx-fit">
        {rows.map((p) => <li key={p.pid}><i style={{ transform: `scaleX(${(by === 'cpu' ? p.cpu_pct : p.memory_bytes) / top})` }} /><strong>{programName(p.name.replace(/\.exe$/i, ''))}</strong><b>{by === 'cpu' ? `${p.cpu_pct.toFixed(p.cpu_pct < 10 ? 1 : 0)}%` : formatBytes(p.memory_bytes, 0)}</b></li>)}
      </ul>
    </button>
  );
};

export const CleanerFace: React.FC<FaceProps> = ({ go }) => {
  const [r, setR] = useState<CleanerScanReport | null | undefined>(undefined);
  useEffect(() => {
    let here = true;
    nexusRpc<CleanerScanReport | null>('cleaner_latest_report').then((v) => here && setR(v), () => here && setR(null));
    return () => void (here = false);
  }, []);
  if (r === undefined) return <div className="hx" />;
  if (!r) return <Blank icon={Sparkles} title="Not looked yet" text="See what can go without risk" act="Look now" onAct={() => go('cleaner')} />;
  return (
    <button type="button" className="hx hx-clean" onClick={() => go('cleaner')}>
      <Top icon={Sparkles}>Safe to clear</Top>
      <b className="hx-big">{formatBytes(r.safe_green_reclaimable_bytes, r.safe_green_reclaimable_bytes > 1e9 ? 1 : 0)}</b>
      <small className="hx-note">{r.review_yellow_bytes ? `${formatBytes(r.review_yellow_bytes, 0)} more to check. ` : ''}Seen {ago(r.scanned_at).toLowerCase()}</small>
    </button>
  );
};
