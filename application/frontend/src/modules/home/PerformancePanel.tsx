import React, { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronRight } from 'lucide-react';
import type { FullSystemSnapshot, ModuleId } from '../../types/nexus';
import { formatBytes, formatSpeed } from '../../api/client';
import { SegmentedGlassBar } from '../../components/GlassUI';
import { LiveChart, LiveSeries } from '../../components/LiveChart';
import { AnimatedNumber } from '../../components/motionKit';
import { ActivityRing } from '../../components/ActivityRing';
import { cardsOf } from '../../state/graphics';
import { shortCard, tidyModel } from '../../utils/hardware';
import { isMotionDisabled } from '../../utils/motion';
import type { Metric, MetricId } from './model';
import { driveName } from './model';

type Mode = 'system' | 'network';
type Span = '1' | '2' | '4';

const CARD_ID: Record<MetricId, string> = {
  cpu: 'home-cpu-card',
  gpu: 'home-gpu-card',
  ram: 'home-ram-card',
  disk: 'home-storage-card',
};

const Parts: React.FC<{
  total: number;
  parts: { label: string; value: number; color: string; text: string }[];
}> = ({ total, parts }) => (
  <div className="home-parts">
    <div className="home-parts-bar" aria-hidden="true">
      {parts.map((p) => (
        <span key={p.label} style={{ width: `${(p.value / Math.max(total, 1)) * 100}%`, background: p.color }} />
      ))}
    </div>
    <ul className="home-facts">
      {parts.map((p) => (
        <li key={p.label}>
          <i style={{ background: p.color }} />
          {p.label} <strong>{p.text}</strong>
        </li>
      ))}
    </ul>
  </div>
);

const CoreBars: React.FC<{ values: number[] }> = ({ values }) => (
  <div className="home-cores" style={{ ['--n' as string]: values.length }} role="img" aria-label={`Load of ${values.length} logical cores`}>
    {values.map((v, i) => (
      <span key={i} title={`Core ${i + 1}: ${Math.round(v)}%`}>
        <i style={{ transform: `scaleY(${Math.max(0.03, Math.min(1, v / 100))})` }} />
      </span>
    ))}
  </div>
);

const Detail: React.FC<{ id: MetricId; s: FullSystemSnapshot; card: number; onCard: (i: number) => void; onNavigate: (m: ModuleId) => void }> = ({ id, s, card, onCard, onNavigate }) => {
  const more = (label: string, module: ModuleId, testId?: string) => (
    <button type="button" className="home-more" data-testid={testId} onClick={() => onNavigate(module)}>
      {label}
      <ChevronRight className="w-3.5 h-3.5" />
    </button>
  );
  if (id === 'cpu') {
    return (
      <>
        <div className="home-detail-head">
          <span className="home-detail-name" title={s.cpu.model}>{tidyModel(s.cpu.model)}</span>
          {s.cpu.temperature_celsius !== null && <span>{Math.round(s.cpu.temperature_celsius)} °C</span>}
          {more('PC Analyzer', 'analyzer')}
        </div>
        <CoreBars values={s.cpu.per_core_usage_pct} />
      </>
    );
  }
  if (id === 'ram') {
    const m = s.memory;
    const cached = Math.min(m.cached_bytes ?? 0, m.available_bytes);
    return (
      <>
        <div className="home-detail-head">
          <span className="home-detail-name">
            {formatBytes(m.total_bytes, 0)} installed{m.memory_type ? `, ${m.memory_type}` : ''}
          </span>
          {m.swap_total_bytes > 0 && <span>Page file {formatBytes(m.swap_used_bytes)} in use</span>}
          {more('See what uses it', 'analyzer')}
        </div>
        <Parts
          total={m.total_bytes}
          parts={[
            { label: 'In use', value: m.used_bytes, color: 'var(--viz-ram)', text: formatBytes(m.used_bytes) },
            ...(cached > 0
              ? [{ label: 'Kept ready', value: cached, color: 'color-mix(in srgb, var(--viz-ram) 42%, var(--nx-track))', text: formatBytes(cached) }]
              : []),
            { label: 'Free', value: Math.max(0, m.available_bytes - cached), color: 'var(--nx-track)', text: formatBytes(Math.max(0, m.available_bytes - cached)) },
          ]}
        />
      </>
    );
  }
  if (id === 'gpu') {
    const g = s.gpu;
    const cards = cardsOf(s);
    if (cards.length > 1) {
      return (
        <>
          <div className="home-detail-head">
            <span className="home-detail-name">{cards.length} graphics cards</span>
            {more('PC Analyzer', 'analyzer')}
          </div>
          <div className="home-cards" role="radiogroup" aria-label="Card shown on Home" data-testid="home-cards">
            {cards.slice(0, 3).map((c, i) => (
              <button key={c.model} type="button" role="radio" aria-checked={i === card} title={c.model} onClick={() => onCard(i)}>
                <span className="home-drive-name">{shortCard(c.model)}</span>
                <span className="home-drive-bar" aria-hidden="true">
                  <i style={{ transform: `scaleX(${Math.min(1, (c.usage_pct ?? 0) / 100)})`, background: `var(--viz-gpu${c.integrated ? '2' : ''})` }} />
                </span>
                <span className="home-drive-text">{c.usage_pct === null ? 'no reading' : `${Math.round(c.usage_pct)}%`}</span>
              </button>
            ))}
          </div>
        </>
      );
    }
    return (
      <>
        <div className="home-detail-head">
          <span className="home-detail-name" title={g.model ?? g.note}>{g.model ? tidyModel(g.model) : 'No graphics card reported'}</span>
          {g.temperature_celsius !== null && <span>{Math.round(g.temperature_celsius)} °C</span>}
          {more('PC Analyzer', 'analyzer')}
        </div>
        {g.vram_total_mb && g.vram_used_mb !== null ? (
          <Parts
            total={g.vram_total_mb}
            parts={[
              { label: 'Video memory in use', value: g.vram_used_mb, color: 'var(--viz-gpu)', text: formatBytes(g.vram_used_mb * 1048576) },
              { label: 'Free', value: Math.max(0, g.vram_total_mb - g.vram_used_mb), color: 'var(--nx-track)', text: formatBytes(Math.max(0, g.vram_total_mb - g.vram_used_mb) * 1048576) },
            ]}
          />
        ) : (
          <p className="home-detail-text">
            {g.vram_total_mb ? `${formatBytes(g.vram_total_mb * 1048576, 0)} of video memory. ` : ''}
            {g.usage_pct === null
              ? 'This card does not publish its load, so NEXUS shows none.'
              : `Driver ${g.driver_version ?? 'version not reported'}.`}
          </p>
        )}
      </>
    );
  }
  return (
    <>
      <div className="home-detail-head">
        <span className="home-detail-name">
          {s.drives.length === 1 ? 'One drive' : `${s.drives.length} drives`}
        </span>
        {more('Free up space', 'cleaner')}
      </div>
      <ul className="home-drives">
        {s.drives.slice(0, 4).map((d) => (
          <li key={`${d.mount_point}${d.name}`}>
            <span className="home-drive-name" title={`${d.name}, ${d.file_system}`}>{driveName(d)}</span>
            <span className="home-drive-bar" aria-hidden="true">
              <i style={{ transform: `scaleX(${Math.min(1, d.usage_pct / 100)})` }} />
            </span>
            <span className="home-drive-text">
              {formatBytes(d.available_bytes, 0)} free of {formatBytes(d.total_bytes, 0)}
            </span>
          </li>
        ))}
      </ul>
    </>
  );
};

/** Tiles, chart and detail of one resource. The tiles are the chart's legend. */
export const PerformancePanel: React.FC<{
  system: FullSystemSnapshot;
  metrics: Metric[];
  focus: MetricId | null;
  pointed: MetricId | null;
  onFocus: (id: MetricId) => void;
  card: number;
  onCard: (i: number) => void;
  onPoint: (id: MetricId | null) => void;
  onNavigate: (m: ModuleId) => void;
}> = ({ system, metrics, focus, pointed, onFocus, card, onCard, onPoint, onNavigate }) => {
  const [mode, setMode] = useState<Mode>('system');
  const [span, setSpan] = useState<Span>('2');
  const still = isMotionDisabled();

  const stamps = useMemo(() => system.history.map((h) => h.timestamp_ms), [system.history]);
  const hasGpu = system.history.some((h) => h.gpu_pct !== null);
  const series = useMemo<LiveSeries[]>(() => {
    const h = system.history;
    if (mode === 'network') {
      return [
        { id: 'down', label: 'Received', color: 'var(--viz-down)', values: h.map((p) => p.rx_bps), fill: true },
        { id: 'up', label: 'Sent', color: 'var(--viz-up)', values: h.map((p) => p.tx_bps) },
      ];
    }
    return [
      { id: 'cpu', label: 'Processor', color: 'var(--viz-cpu)', values: h.map((p) => p.cpu_pct), fill: true },
      ...(hasGpu ? [{ id: 'gpu', label: 'Graphics', color: 'var(--viz-gpu)', values: h.map((p) => p.gpu_pct) }] : []),
      { id: 'ram', label: 'Memory', color: 'var(--viz-ram)', values: h.map((p) => p.ram_pct) },
    ];
  }, [system.history, mode, hasGpu]);

  // Storage hardly changes within minutes, so it has no line to bring forward.
  const wanted = pointed ?? null;
  const emphasis = mode === 'system' && wanted && series.some((s) => s.id === wanted) ? wanted : null;

  return (
    <section className="nx-card home-perf" data-testid="home-performance-chart" aria-label="Performance of this computer">
      <div className="home-tiles" role="tablist" aria-label="Resources" onPointerLeave={() => onPoint(null)}>
        {metrics.map((m) => (
          <button
            key={m.id}
            type="button"
            role="tab"
            id={`tile-${m.id}`}
            aria-selected={focus === m.id}
            aria-controls="home-detail"
            data-testid={CARD_ID[m.id]}
            data-front={pointed === null || pointed === m.id}
            className="home-tile"
            style={{ ['--c' as string]: m.color }}
            onPointerEnter={() => onPoint(m.id)}
            onFocus={() => onPoint(m.id)}
            onBlur={() => onPoint(null)}
            onClick={() => onFocus(m.id)}
          >
            <span className="home-tile-label">
              <i />
              {m.label}
            </span>
            <span className="home-tile-ring"><ActivityRing value={m.value} color={m.color} /></span>
            <AnimatedNumber value={m.value} format={(v) => `${Math.round(v)}%`} className="home-tile-value" />
            <span className="home-tile-note">{m.note}</span>
            <span className="home-tile-meter" aria-hidden="true">
              <i style={{ transform: `scaleX(${(m.value ?? 0) / 100})` }} />
            </span>
          </button>
        ))}
      </div>

      <div className="home-chart-bar">
        <SegmentedGlassBar<Mode>
          size="sm"
          layoutId="home-chart-mode"
          ariaLabel="What the chart shows"
          value={mode}
          onChange={setMode}
          options={[
            { id: 'system', label: 'Load' },
            { id: 'network', label: 'Network' },
          ]}
        />
        {mode === 'network' && (
          <ul className="home-facts home-net">
            <li>
              <i style={{ background: 'var(--viz-down)' }} />
              Received <strong>{formatSpeed(system.total_rx_bps)}</strong>
            </li>
            <li>
              <i style={{ background: 'var(--viz-up)' }} />
              Sent <strong>{formatSpeed(system.total_tx_bps)}</strong>
            </li>
          </ul>
        )}
        <span className="home-chart-space" />
        <SegmentedGlassBar<Span>
          size="sm"
          layoutId="home-chart-span"
          ariaLabel="Time span"
          value={span}
          onChange={setSpan}
          options={[
            { id: '1', label: '1 min' },
            { id: '2', label: '2 min' },
            { id: '4', label: '4 min' },
          ]}
        />
      </div>

      <LiveChart
        timestamps={stamps}
        series={series}
        windowMs={Number(span) * 60_000}
        max={mode === 'system' ? 100 : undefined}
        format={mode === 'system' ? (v) => `${v.toFixed(v < 10 ? 1 : 0)}%` : formatSpeed}
        formatAxis={mode === 'system' ? (v) => `${Math.round(v)}%` : (v) => formatSpeed(v).replace('.0 ', ' ')}
        height={212}
        emphasis={emphasis}
        label={mode === 'system' ? 'Load of processor, graphics and memory' : 'Network traffic'}
        testId="home-live-chart"
      />

      <div className="home-detail" id="home-detail" role="tabpanel" aria-labelledby={focus ? `tile-${focus}` : undefined}>
        <AnimatePresence mode="wait" initial={false}>
          {focus && (
            <motion.div
              key={focus}
              className="home-detail-in"
              initial={still ? false : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={still ? { opacity: 0 } : { opacity: 0, y: -6 }}
              transition={{ duration: still ? 0 : 0.16, ease: [0.22, 1, 0.36, 1] }}
            >
              <Detail id={focus} s={system} card={card} onCard={onCard} onNavigate={onNavigate} />
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </section>
  );
};
