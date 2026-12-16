import React, { useMemo } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronRight } from 'lucide-react';
import type { FullSystemSnapshot, ModuleId, ProcessSummary } from '../../types/nexus';
import { formatBytes } from '../../api/client';
import { LiveChart, type LiveSeries } from '../../components/LiveChart';
import { isMotionDisabled } from '../../utils/motion';
import { gigahertz, longFor, programName, tidyMaker, tidyModel } from '../../utils/hardware';
import { Board, storageLoad, type PartId } from './Board';

const pct = (v: number) => `${v < 9.95 ? v.toFixed(1) : Math.round(v)}%`;

const Facts: React.FC<{ items: [string, React.ReactNode, string?][] }> = ({ items }) => (
  <dl className="pc-facts">
    {items.map(([k, v, id]) => (
      <div key={k}>
        <dt>{k}</dt>
        <dd data-testid={id}>{v}</dd>
      </div>
    ))}
  </dl>
);

/** The programs behind the number. The bar compares them with each other. */
const Programs: React.FC<{ list: ProcessSummary[]; by: 'cpu' | 'ram' }> = ({ list, by }) => {
  const of = (p: ProcessSummary) => (by === 'cpu' ? p.cpu_pct : p.memory_bytes);
  const top = [...list].sort((a, b) => of(b) - of(a)).filter((p) => of(p) > 0).slice(0, 5);
  if (!top.length) return <p className="pc-quiet">{by === 'cpu' ? 'No program asks for much right now.' : 'No program reported its memory.'}</p>;
  return (
    <div className="pc-programs" data-testid="analyzer-programs">
      <h4>{by === 'cpu' ? 'Busiest programs' : 'Programs with the most memory'}</h4>
      <ul>
        {top.map((p) => (
          <li key={p.name}>
            <span title={p.name}>
              {programName(p.name)}
              {(p.count ?? 1) > 1 && <small>{p.count} processes</small>}
            </span>
            <i aria-hidden="true">
              <b style={{ transform: `scaleX(${of(p) / Math.max(of(top[0]), 0.001)})` }} />
            </i>
            <em>{by === 'cpu' ? pct(p.cpu_pct) : formatBytes(p.memory_bytes)}</em>
          </li>
        ))}
      </ul>
    </div>
  );
};

const Part: React.FC<{ part: PartId; s: FullSystemSnapshot; onNavigate: (m: ModuleId) => void }> = ({ part, s, onNavigate }) => {
  if (part === 'cpu') {
    const c = s.cpu;
    return (
      <>
        <h3 title={c.model}>{tidyModel(c.model)}</h3>
        <Facts
          items={[
            ['Load', pct(c.global_usage_pct), 'analyzer-cpu-utilization'],
            ...(c.frequency_mhz ? ([['Speed', gigahertz(c.frequency_mhz)]] as [string, string][]) : []),
            ...(c.temperature_celsius !== null ? ([['Temperature', `${Math.round(c.temperature_celsius)} °C`]] as [string, string][]) : []),
            ['Cores', c.physical_cores && c.physical_cores !== c.logical_cores ? `${c.physical_cores} (${c.logical_cores} threads)` : String(c.logical_cores)],
          ]}
        />
      </>
    );
  }
  if (part === 'ram') {
    const m = s.memory;
    return (
      <>
        <h3>
          {formatBytes(m.total_bytes, 0)}
          {m.memory_type ? ` ${m.memory_type}` : ' of memory'}
        </h3>
        <Facts
          items={[
            ['In use', formatBytes(m.used_bytes), 'analyzer-ram-utilization'],
            ['Free', formatBytes(m.available_bytes)],
            ...(m.speed_mts ? ([['Speed', `${m.speed_mts} MT/s`]] as [string, string][]) : []),
            ...(m.swap_used_bytes > 0 ? ([['Moved to the disk', formatBytes(m.swap_used_bytes)]] as [string, string][]) : []),
          ]}
        />
      </>
    );
  }
  if (part === 'gpu') {
    const g = s.gpu;
    if (!g.model) {
      return (
        <>
          <h3>{g.note || 'No graphics card reported'}</h3>
          <p className="pc-quiet">The system names no card. Pictures are drawn by the processor, or the driver is missing.</p>
        </>
      );
    }
    const mb = (v: number) => formatBytes(v * 1048576, v >= 10240 ? 0 : 1);
    return (
      <>
        <h3 title={g.model}>{tidyModel(g.model)}</h3>
        <Facts
          items={[
            ['Load', g.usage_pct === null ? 'not reported' : pct(g.usage_pct), 'analyzer-gpu-utilization'],
            ...(g.vram_total_mb ? ([['Own memory', g.vram_used_mb !== null ? `${mb(g.vram_used_mb)} of ${mb(g.vram_total_mb)}` : mb(g.vram_total_mb)]] as [string, string][]) : []),
            ...(g.temperature_celsius !== null ? ([['Temperature', `${Math.round(g.temperature_celsius)} °C`]] as [string, string][]) : []),
            ...(g.driver_version ? ([['Driver', g.driver_version]] as [string, string][]) : []),
          ]}
        />
        {g.vram_total_mb && g.vram_used_mb !== null ? (
          <i className="pc-meter" aria-hidden="true">
            <b style={{ transform: `scaleX(${Math.min(1, g.vram_used_mb / g.vram_total_mb)})` }} />
          </i>
        ) : null}
        {(g.adapters?.length ?? 0) > 1 && <p className="pc-quiet">Also inside: {g.adapters?.slice(1).map((a) => tidyModel(a.model)).join(', ')}</p>}
      </>
    );
  }
  const used = storageLoad(s);
  return (
    <>
      <h3>{s.drives.length === 1 ? 'One drive' : `${s.drives.length} drives`}</h3>
      <Facts
        items={[
          ['In use', used === null ? 'not reported' : pct(used), 'analyzer-storage-utilization'],
          ['Free', formatBytes(s.drives.reduce((n, d) => n + d.available_bytes, 0))],
        ]}
      />
      <ul className="pc-volumes">
        {s.drives.map((d) => (
          <li key={d.mount_point}>
            <span>
              <strong>{d.name === d.mount_point ? d.mount_point : `${d.name} (${d.mount_point.replace(/\\$/, '')})`}</strong>
              <small>{[d.media_type, d.file_system].filter(Boolean).join(', ')}</small>
            </span>
            <i aria-hidden="true">
              <b data-full={d.usage_pct >= 90} style={{ transform: `scaleX(${Math.min(1, d.usage_pct / 100)})` }} />
            </i>
            <em>
              {formatBytes(d.available_bytes)} free of {formatBytes(d.total_bytes)}
            </em>
          </li>
        ))}
      </ul>
      <button type="button" className="home-more" onClick={() => onNavigate('cleaner')} data-testid="analyzer-open-cleaner">
        See what takes the space
        <ChevronRight className="w-3.5 h-3.5" />
      </button>
    </>
  );
};

export const Overview: React.FC<{
  s: FullSystemSnapshot;
  part: PartId;
  onPart: (p: PartId) => void;
  onNavigate: (m: ModuleId) => void;
  onDetails: () => void;
}> = ({ s, part, onPart, onNavigate, onDetails }) => {
  const still = isMotionDisabled();
  const stamps = useMemo(() => s.history.map((h) => h.timestamp_ms), [s.history]);
  const series = useMemo<LiveSeries[]>(() => {
    const h = s.history;
    if (part === 'cpu') return [{ id: 'cpu', label: 'Processor', color: 'var(--viz-cpu)', values: h.map((p) => p.cpu_pct), fill: true }];
    if (part === 'ram') return [{ id: 'ram', label: 'Memory', color: 'var(--viz-ram)', values: h.map((p) => p.ram_pct), fill: true }];
    return [{ id: 'gpu', label: 'Graphics', color: 'var(--viz-gpu)', values: h.map((p) => p.gpu_pct), fill: true }];
  }, [s.history, part]);
  const drawn = part === 'cpu' || part === 'ram' || (part === 'gpu' && s.history.some((h) => h.gpu_pct !== null));
  const b = s.motherboard;
  const named = (x?: string | null) => (x && !/system (manufacturer|product)|to be filled|default string/i.test(x) ? x : '');
  const machine = [tidyMaker(named(b?.system_vendor)), named(b?.system_product)].filter(Boolean).join(' ');
  // Graphics has no list of programs below its line, so the line gets the room.
  const tall = part === 'gpu' ? 300 : 184;

  return (
    <div className="pc-overview" data-testid="analyzer-essential-overview">
      <div className="pc-main">
        <section className="nx-card pc-drawing">
          <Board s={s} part={part} onPart={onPart} />
        </section>
        <section className="nx-card pc-detail" id="pc-part" role="tabpanel" aria-labelledby={`pc-tab-${part}`}>
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={part}
              className="pc-detail-in"
              style={{ ['--c' as string]: `var(--viz-${part})` }}
              initial={still ? false : { opacity: 0, x: 10 }}
              animate={{ opacity: 1, x: 0 }}
              exit={still ? { opacity: 0 } : { opacity: 0, x: -8 }}
              transition={{ duration: still ? 0 : 0.17, ease: [0.22, 1, 0.36, 1] }}
            >
              <Part part={part} s={s} onNavigate={onNavigate} />
              {drawn && (
                <LiveChart
                  timestamps={stamps}
                  series={series}
                  windowMs={120_000}
                  max={100}
                  format={pct}
                  formatAxis={(v) => `${Math.round(v)}%`}
                  height={tall}
                  label={`${series[0].label} over the last two minutes`}
                  testId="analyzer-live-chart"
                />
              )}
              {(part === 'cpu' || part === 'ram') && <Programs list={s.top_processes} by={part} />}
            </motion.div>
          </AnimatePresence>
        </section>
      </div>

      <section className="nx-card pc-system" data-testid="analyzer-system-panel" aria-label="System">
        <dl>
          <div>
            <dt>This computer</dt>
            <dd>{s.specs.hostname}</dd>
          </div>
          {machine && (
            <div>
              <dt>Model</dt>
              <dd>{machine}</dd>
            </div>
          )}
          <div>
            <dt>System</dt>
            <dd>{s.specs.long_os_version}</dd>
          </div>
          <div>
            <dt>On for</dt>
            <dd>{longFor(s.specs.uptime_secs)}</dd>
          </div>
        </dl>
        <button type="button" className="home-more" onClick={onDetails}>
          All details
          <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </section>
    </div>
  );
};
