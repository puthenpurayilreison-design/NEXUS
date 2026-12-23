import React, { useEffect, useRef } from 'react';
import type { FullSystemSnapshot } from '../../types/nexus';
import { AnimatedNumber } from '../../components/motionKit';
import { cardsOf } from '../../state/graphics';
import { shortCard } from '../../utils/hardware';
import { isCalm, isMotionDisabled } from '../../utils/motion';
import { CoreGraph } from '../../components/CoreGraph';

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

const Cells: React.FC<{ cores: { v: number; i: number }[]; columns: number; all: number[] }> = ({ cores, columns, all }) => (
  <CoreGraph className="pc-cells" values={all} only={cores.map((c) => c.i)} columns={columns} label={`Load of ${cores.length} threads over the last minute`} />
);

/** Like on a real card: the fan stands still until there is work, then turns faster the more there is. It rests when nobody looks. */
const Fan: React.FC<{ load: number | null }> = ({ load }) => {
  const el = useRef<HTMLElement>(null);
  const spin = useRef<Animation | null>(null);
  const turns = useRef(false);
  useEffect(() => {
    if (isMotionDisabled() || !el.current?.animate) return undefined;
    spin.current = el.current.animate([{ rotate: '0deg' }, { rotate: '360deg' }], { duration: 2400, iterations: Infinity, id: 'fan' });
    spin.current.pause();
    const rest = () => (!turns.current || isCalm() || document.hidden ? spin.current?.pause() : spin.current?.play());
    const t = window.setInterval(rest, 1000);
    return () => {
      window.clearInterval(t);
      spin.current?.cancel();
      spin.current = null;
    };
  }, []);
  useEffect(() => {
    turns.current = (load ?? 0) >= (turns.current ? 25 : 35);
    spin.current?.updatePlaybackRate(load === null ? 0 : 0.12 + (load / 100) * 3.2);
  }, [load]);
  return <i ref={el} />;
};

/** A card has fans; the graphics inside the processor is a chip. */
const Card: React.FC<{ integrated?: boolean; load: number | null }> = ({ integrated, load }) => (
  <span className={integrated ? 'pc-card pc-chip' : 'pc-card'} aria-hidden="true">
    <b />
    {integrated ? (
      <em />
    ) : (
      <>
        <Fan load={load} />
        <Fan load={load} />
      </>
    )}
  </span>
);

/**
 * The computer as a drawing: every core is a cell, every memory stick a stick,
 * every drive a drive. What you see lit is a reading, nothing is decoration.
 */
export const Board: React.FC<{ s: FullSystemSnapshot; part: PartId; onPart: (p: PartId) => void; card: number; onCard: (i: number) => void }> = ({ s, part, onPart, card, onCard }) => {
  const cards = cardsOf(s).slice(0, 3);
  const slow = s.cpu.efficient ?? [];
  const cores = s.cpu.per_core_usage_pct;
  const places = Number(/of (\d+)/.exec(s.memory.slots_populated ?? '')?.[1] ?? 0);
  const sticks = Math.max(1, s.memory.modules?.length ?? 0);
  const empty = Math.max(0, Math.min(8, places) - sticks);
  const drives = mainDrives(s).slice(0, 4);
  const disk = storageLoad(s);
  // Two cards are two parts: the arrow keys go through both.
  const stops: { id: PartId; card?: number }[] = PART_IDS.flatMap((id) => (id === 'gpu' && cards.length > 1 ? cards.map((_, i) => ({ id, card: i })) : [{ id }]));
  const here = (t: { id: PartId; card?: number }) => part === t.id && (t.card === undefined || t.card === card);
  const go = (t: { id: PartId; card?: number }) => {
    if (t.card !== undefined) onCard(t.card);
    onPart(t.id);
  };
  const tab = (id: PartId, load: number | null, nth?: number) => ({
    type: 'button' as const,
    role: 'tab',
    id: `pc-tab-${id}${nth ? nth : ''}`,
    'aria-selected': here({ id, card: nth }),
    'aria-controls': 'pc-part',
    tabIndex: here({ id, card: nth }) ? 0 : -1,
    'data-testid': `analyzer-${id === 'disk' ? 'storage' : id}${nth ? `-${nth}` : ''}-panel`,
    style: { '--c': `var(--viz-${id}${nth !== undefined && cards[nth]?.integrated ? '2' : ''})`, '--l': (load ?? 0) / 100 } as React.CSSProperties,
    onClick: () => go({ id, card: nth }),
  });
  const onKey = (e: React.KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const next = stops[(stops.findIndex(here) + step + stops.length) % stops.length];
    go(next);
    document.getElementById(`pc-tab-${next.id}${next.card || ''}`)?.focus();
  };
  return (
    <div className="pc-board" role="tablist" aria-label="Parts of this computer" data-part={part} onKeyDown={onKey}>
      <button {...tab('cpu', s.cpu.global_usage_pct)} className="pc-part pc-cpu"><i className="pc-wire" data-side aria-hidden="true" /><i className="pc-wire" aria-hidden="true" />
        <Head label="Processor" value={s.cpu.global_usage_pct} />
        {slow.some(Boolean) ? (
          <span className="pc-kinds">
            {[false, true].map((kind) => {
              const mine = cores.map((v, i) => ({ v, i })).filter(({ i }) => Boolean(slow[i]) === kind);
              return (
                <span key={String(kind)} data-slow={kind} style={{ flexGrow: Math.ceil(mine.length / 4) * (kind ? 0.72 : 1), '--rows': Math.ceil(mine.length / 4) } as React.CSSProperties}>
                  <small>{kind ? 'Economical cores' : 'Fast cores'}</small>
                  <Cells cores={mine} all={cores} columns={Math.min(4, mine.length)} />
                </span>
              );
            })}
          </span>
        ) : (
          <Cells cores={cores.map((v, i) => ({ v, i }))} all={cores} columns={cellColumns(cores.length)} />
        )}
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

      {cards.length > 1 ? (
        <div className="pc-gpus" role="presentation">
          {cards.map((c, i) => (
            <button key={c.model} {...tab('gpu', c.usage_pct, i)} className="pc-part pc-gpu" data-integrated={c.integrated} title={c.model}><i className="pc-wire" aria-hidden="true" />
              <Head label={shortCard(c.model)} value={c.usage_pct} none="no reading" />
              <Card integrated={c.integrated} load={c.usage_pct} />
            </button>
          ))}
        </div>
      ) : (
        <button {...tab('gpu', s.gpu.usage_pct)} className="pc-part pc-gpu"><i className="pc-wire" aria-hidden="true" />
          <Head label={s.gpu.model ? shortCard(s.gpu.model) : 'Graphics'} value={s.gpu.usage_pct} none={s.gpu.model ? 'load not reported' : 'none reported'} />
          <Card integrated={cards[0]?.integrated} load={s.gpu.usage_pct} />
        </button>
      )}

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
