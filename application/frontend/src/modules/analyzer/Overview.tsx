/** PC Analyzer, Overview: the computer drawn, the loads and the programs behind them. */
import React, { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronRight } from 'lucide-react';
import type { FullSystemSnapshot, ModuleId, ProcessSummary } from '../../types/nexus';
import { formatBytes } from '../../api/client';
import { LiveChart, type LiveSeries } from '../../components/LiveChart';
import { isMotionDisabled } from '../../utils/motion';
import { gigahertz, longFor, programName, shortCard, tidyMaker, tidyModel } from '../../utils/hardware';
import { cardsOf } from '../../state/graphics';
import { SegmentedGlassBar } from '../../components/GlassUI';
import { Board, storageLoad, type PartId } from './Board';
import { CoreHeat } from './CoreHeat';
import { Dial } from './Dial';
import { MemoryMap } from './MemoryMap';
import { Stuck } from './ProgramSheet';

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
const Programs: React.FC<{ list: ProcessSummary[]; by: 'cpu' | 'gpu'; onProgram: (name: string) => void }> = ({ list, by, onProgram }) => {
  const of = (p: ProcessSummary) => p.cpu_pct;
  const top = [...list].sort((a, b) => of(b) - of(a)).filter((p) => of(p) > 0).slice(0, 5);
  if (!top.length) return <p className="pc-quiet">No program asks for much right now.</p>;
  return (
    <div className="pc-programs" data-testid="analyzer-programs">
      <h4>{by === 'cpu' ? 'Busiest programs' : 'Programs that use it'}</h4>
      <ul>
        {top.map((p) => (
          <li key={p.name}>
            <button type="button" title={`${p.name}: close or end it`} onClick={() => onProgram(p.name)}>
              <span>{programName(p.name)}</span>
              {p.stuck ? <Stuck /> : (p.count ?? 1) > 1 && <small>{p.count} processes</small>}
            </button>
            <i aria-hidden="true">
              <b style={{ transform: `scaleX(${of(p) / Math.max(of(top[0]), 0.001)})` }} />
            </i>
            <em>{pct(p.cpu_pct)}</em>
          </li>
        ))}
      </ul>
    </div>
  );
};

const Part: React.FC<{ part: PartId; s: FullSystemSnapshot; card: number; onNavigate: (m: ModuleId) => void }> = ({ part, s, card, onNavigate }) => {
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
            ...(c.base_frequency_mhz && Math.abs(c.base_frequency_mhz - c.frequency_mhz) > 60 ? ([['Base speed', gigahertz(c.base_frequency_mhz)]] as [string, string][]) : []),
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
    const a = cardsOf(s)[card];
    const shared = a?.integrated ? a.shared_used_mb ?? null : null;
    const mb = (v: number) => formatBytes(v * 1048576, v >= 10240 ? 0 : 1);
    return (
      <>
        <h3 title={g.model}>{tidyModel(g.model)}</h3>
        <Facts
          items={[
            ['Load', g.usage_pct === null ? 'not reported' : pct(g.usage_pct), 'analyzer-gpu-utilization'],
            ...(shared !== null && a?.shared_total_mb ? ([['Borrowed memory', `${mb(shared)} of ${mb(a.shared_total_mb)}`]] as [string, string][]) : []),
            ...(g.vram_total_mb && !a?.integrated ? ([['Own memory', g.vram_used_mb !== null ? `${mb(g.vram_used_mb)} of ${mb(g.vram_total_mb)}` : mb(g.vram_total_mb)]] as [string, string][]) : []),
            ...(g.temperature_celsius !== null ? ([['Temperature', `${Math.round(g.temperature_celsius)} °C`]] as [string, string][]) : []),
            ...(g.driver_version ? ([['Driver', g.driver_version]] as [string, string][]) : []),
          ]}
        />
        {(a?.engines?.length ?? 0) > 0 && (
          <ul className="pc-dials" data-testid="analyzer-engines" aria-label="Kinds of work">
            {a?.engines?.map((e) => <Dial key={e.kind} value={e.pct} label={e.kind} />)}
            {!a?.integrated && g.vram_total_mb && g.vram_used_mb !== null ? <Dial value={(g.vram_used_mb / g.vram_total_mb) * 100} label="Own memory" /> : null}
          </ul>
        )}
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
      <ul className="pc-dials" aria-label="How full every drive is">
        {s.drives.slice(0, 5).map((d) => (
          <Dial key={d.mount_point} value={d.usage_pct} label={d.mount_point.replace(/\\$/, '')} note={formatBytes(d.total_bytes, 0)} size={96} full={d.usage_pct >= 90} />
        ))}
      </ul>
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
  card: number;
  onCard: (i: number) => void;
  onNavigate: (m: ModuleId) => void;
  onDetails: () => void;
  onProgram: (name: string) => void;
}> = ({ s, part, onPart, card, onCard, onNavigate, onDetails, onProgram }) => {
  const [view, setView] = useState<'line' | 'cores'>('line');
  const cards = cardsOf(s);
  const still = isMotionDisabled();
  const stamps = useMemo(() => s.history.map((h) => h.timestamp_ms), [s.history]);
  const series = useMemo<LiveSeries[]>(() => {
    const h = s.history;
    if (part === 'cpu') return [{ id: 'cpu', label: 'Processor', color: 'var(--viz-cpu)', values: h.map((p) => p.cpu_pct), fill: true }];
    if (part === 'ram') return [{ id: 'ram', label: 'Memory', color: 'var(--viz-ram)', values: h.map((p) => p.ram_pct), fill: true }];
    // Both cards in one picture, the chosen one in front: which of them does the work?
    const names = cardsOf(s);
    if (names.length < 2) return [{ id: 'gpu', label: 'Graphics', color: 'var(--viz-gpu)', values: h.map((p) => p.gpu_pct), fill: true }];
    return names.slice(0, 3).map((c, i) => ({ id: `gpu${i}`, label: shortCard(c.model), color: `var(--viz-gpu${c.integrated ? '2' : ''})`, values: h.map((p) => p.gpus?.[i] ?? null), fill: i === card }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.history, part, card]);
  const drawn = part === 'cpu' || part === 'ram' || (part === 'gpu' && s.history.some((h) => h.gpu_pct !== null || h.gpus?.some((v) => v !== null)));
  const b = s.motherboard;
  const named = (x?: string | null) => (x && !/system (manufacturer|product)|to be filled|default string/i.test(x) ? x : '');
  const machine = [tidyMaker(named(b?.system_vendor)), named(b?.system_product)].filter(Boolean).join(' ');
  const tall = part === 'gpu' ? 190 : 184;
  const tint = part === 'gpu' && cards[card]?.integrated ? 'gpu2' : part;

  return (
    <div className="pc-overview" data-testid="analyzer-essential-overview">
      <div className="pc-main">
        <section className="nx-card pc-drawing">
          <Board s={s} part={part} onPart={onPart} card={card} onCard={onCard} />
        </section>
        <section className="nx-card pc-detail" id="pc-part" role="tabpanel" aria-labelledby={`pc-tab-${part}${part === 'gpu' && card ? card : ''}`}>
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={`${part}${part === 'gpu' ? card : ''}`}
              className="pc-detail-in"
              style={{ ['--c' as string]: `var(--viz-${tint})` }}
              initial={still ? false : { opacity: 0, x: 10 }}
              animate={{ opacity: 1, x: 0 }}
              exit={still ? { opacity: 0 } : { opacity: 0, x: -8 }}
              transition={{ duration: still ? 0 : 0.17, ease: [0.22, 1, 0.36, 1] }}
            >
              <Part part={part} s={s} card={card} onNavigate={onNavigate} />
              {part === 'cpu' && (
                <div className="pc-view">
                  <SegmentedGlassBar<'line' | 'cores'>
                    size="sm"
                    layoutId="analyzer-cpu-view"
                    ariaLabel="How the load is drawn"
                    value={view}
                    onChange={setView}
                    options={[
                      { id: 'line', label: 'All together', testId: 'analyzer-view-line' },
                      { id: 'cores', label: 'Core by core', testId: 'analyzer-view-cores' },
                    ]}
                  />
                </div>
              )}
              {part === 'gpu' && cards.length > 1 && (
                <ul className="home-facts pc-legend">
                  {series.map((x) => (
                    <li key={x.id}>
                      <i style={{ background: x.color }} />
                      {x.label}
                    </li>
                  ))}
                </ul>
              )}
              {part === 'cpu' && view === 'cores' ? (
                <CoreHeat s={s} />
              ) : drawn && (
                <LiveChart
                  timestamps={stamps}
                  series={series}
                  windowMs={120_000}
                  max={100}
                  format={pct}
                  formatAxis={(v) => `${Math.round(v)}%`}
                  height={tall}
                  label={`${series.map((x) => x.label).join(' and ')} over the last two minutes`}
                  testId="analyzer-live-chart"
                />
              )}
              {part === 'cpu' && <Programs list={s.top_processes} by="cpu" onProgram={onProgram} />}
              {part === 'ram' && <MemoryMap s={s} onProgram={onProgram} />}
              {part === 'gpu' && (cards[card]?.programs?.length ?? 0) > 0 && (
                <Programs list={(cards[card].programs ?? []).map((p, i) => ({ pid: i, name: p.kind, cpu_pct: p.pct, memory_bytes: 0 }))} by="gpu" onProgram={onProgram} />
              )}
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
