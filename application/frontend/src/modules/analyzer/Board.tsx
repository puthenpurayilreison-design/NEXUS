import React from 'react';
import type { FullSystemSnapshot } from '../../types/nexus';
import { AnimatedNumber } from '../../components/motionKit';

export type PartId = 'cpu' | 'gpu' | 'ram' | 'disk';
export const PART_IDS: PartId[] = ['cpu', 'ram', 'gpu', 'disk'];

/** Drives that belong to the computer, the fullest first only where there are too many. */
export const mainDrives = (s: FullSystemSnapshot) => {
  const own = s.drives.filter((d) => !d.is_removable && d.media_type !== 'Network');
  return own.length ? own : s.drives;
};

export const storageLoad = (s: FullSystemSnapshot): number | null => {
  const d = mainDrives(s);
  const total = d.reduce((n, x) => n + x.total_bytes, 0);
  return total ? (d.reduce((n, x) => n + x.used_bytes, 0) / total) * 100 : null;
};

const driveLetter = (mount: string) => mount.replace(/\\$/, '') || mount;

/** Rows and columns as close to a square as the number of cores allows. */
function cellColumns(n: number): number {
  for (let c = Math.ceil(Math.sqrt(n)); c <= n; c += 1) if (n % c === 0 && c / (n / c) <= 2) return c;
  return Math.ceil(Math.sqrt(n));
}

const Head: React.FC<{ label: string; value: number | null; none?: string }> = ({ label, value, none }) => (
  <span className="pc-head">
    <span>{label}</span>
    {value === null ? <small>{none}</small> : <AnimatedNumber value={value} format={(v) => `${Math.round(v)}%`} />}
  </span>
);

/**
 * The computer as a drawing: every core is a cell, every memory stick a stick,
 * every drive a drive. What you see lit is a reading, nothing is decoration.
 */
export const Board: React.FC<{ s: FullSystemSnapshot; part: PartId; onPart: (p: PartId) => void }> = ({ s, part, onPart }) => {
  const cores = s.cpu.per_core_usage_pct;
  const places = Number(/of (\d+)/.exec(s.memory.slots_populated ?? '')?.[1] ?? 0);
  const sticks = Math.max(1, s.memory.modules?.length ?? 0);
  const empty = Math.max(0, Math.min(8, places) - sticks);
  const drives = mainDrives(s).slice(0, 4);
  const disk = storageLoad(s);
  const tab = (id: PartId, load: number | null) => ({
    type: 'button' as const,
    role: 'tab',
    id: `pc-tab-${id}`,
    'aria-selected': part === id,
    'aria-controls': 'pc-part',
    tabIndex: part === id ? 0 : -1,
    'data-testid': `analyzer-${id === 'disk' ? 'storage' : id}-panel`,
    style: { '--c': `var(--viz-${id})`, '--l': (load ?? 0) / 100 } as React.CSSProperties,
    onClick: () => onPart(id),
  });
  const onKey = (e: React.KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const next = PART_IDS[(PART_IDS.indexOf(part) + step + PART_IDS.length) % PART_IDS.length];
    onPart(next);
    document.getElementById(`pc-tab-${next}`)?.focus();
  };
  return (
    <div className="pc-board" role="tablist" aria-label="Parts of this computer" data-part={part} onKeyDown={onKey}>
      <button {...tab('cpu', s.cpu.global_usage_pct)} className="pc-part pc-cpu">
        <Head label="Processor" value={s.cpu.global_usage_pct} />
        <span className="pc-cells" style={{ ['--n' as string]: cellColumns(cores.length) }} role="img" aria-label={`Load of ${cores.length} cores`}>
          {cores.map((v, i) => (
            <i key={i} title={`Core ${i + 1}: ${Math.round(v)}%`} style={{ ['--v' as string]: Math.min(1, v / 100) }} />
          ))}
        </span>
      </button>

      <button {...tab('ram', s.memory.usage_pct)} className="pc-part pc-ram">
        <Head label="Memory" value={s.memory.usage_pct} />
        <span className="pc-sticks" aria-hidden="true">
          {Array.from({ length: sticks }, (_, i) => (
            <i key={i}>
              <b />
            </i>
          ))}
          {Array.from({ length: empty }, (_, i) => (
            <i key={`e${i}`} data-empty="true" />
          ))}
        </span>
      </button>

      <button {...tab('gpu', s.gpu.usage_pct)} className="pc-part pc-gpu">
        <Head label="Graphics" value={s.gpu.usage_pct} none={s.gpu.model ? 'load not reported' : 'none reported'} />
        <span className="pc-card" aria-hidden="true">
          <b />
          <i />
          <i />
        </span>
      </button>

      <button {...tab('disk', disk)} className="pc-part pc-disk">
        <Head label="Storage" value={disk} none="no drive" />
        <span className="pc-drives">
          {drives.map((d) => (
            <span key={d.mount_point} title={`${d.name}: ${Math.round(d.usage_pct)}% used`}>
              <em>{driveLetter(d.mount_point)}</em>
              <em data-full={d.usage_pct >= 90} style={{ clipPath: `inset(0 ${100 - Math.min(100, d.usage_pct)}% 0 0)` }} aria-hidden="true">
                {driveLetter(d.mount_point)}
              </em>
            </span>
          ))}
        </span>
      </button>
    </div>
  );
};
