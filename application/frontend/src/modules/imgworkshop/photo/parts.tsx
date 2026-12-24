/** Image Editor › Photo: the slider that starts in its middle, the curve of the light, the small pictures of the filters. */
import React, { useEffect, useRef, useState } from 'react';
import type { Painter } from './gl';
import { FILTERS, full, ONE_WAY, PLAIN, type Edit, type Tone } from './edit';

/** While it is pulled only the picture follows; the page learns the end. A double click puts it back. */
export const Pull: React.FC<{ label: string; tone: Tone | 'angle' | 'strength'; value: number; min?: number; max?: number; step?: number; unit?: string; onLive: (v: number) => void; onDone: (v: number) => void }> = ({ label, tone, value, min, max = 100, step = 1, unit = '', onLive, onDone }) => {
  const lo = min ?? (tone === 'strength' || ONE_WAY.includes(tone as Tone) ? 0 : -100), rest = tone === 'strength' ? 100 : 0;
  const [now, setNow] = useState(value), held = useRef(false), last = useRef(value);
  useEffect(() => { if (!held.current) { setNow(value); last.current = value; } }, [value]);
  const at = (v: number) => ((v - lo) / (max - lo)) * 100, a = at(Math.min(now, lo < 0 ? 0 : lo)), b = at(Math.max(now, lo < 0 ? 0 : lo));
  const end = () => { held.current = false; if (last.current !== value) onDone(last.current); };
  const put = (v: number) => { last.current = v; setNow(v); onLive(v); };
  return (
    <label className="ph-pull" data-tone={tone} data-moved={now !== rest || undefined}>
      <span>{label}</span><b>{now > 0 && lo < 0 ? '+' : ''}{step < 1 ? now.toFixed(1) : now}{unit}</b>
      <input type="range" min={lo} max={max} step={step} value={now} aria-label={label} data-testid={`photo-${tone}`} style={{ '--a': `${a}%`, '--b': `${b}%` } as React.CSSProperties} onPointerDown={() => { held.current = true; }} onChange={(e) => { held.current = true; put(Number(e.target.value)); }} onPointerUp={end} onKeyUp={end} onBlur={end} onDoubleClick={() => { put(rest); held.current = false; onDone(rest); }} />
    </label>
  );
};

/** How many dark, middle and light points there are, for each colour. */
export const Curve: React.FC<{ data: ImageData | null }> = ({ data }) => {
  const paths = (() => {
    if (!data) return null;
    const bins = [0, 1, 2].map(() => new Float32Array(64)), d = data.data;
    for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 8) for (let c = 0; c < 3; c += 1) bins[c][d[i + c] >> 2] += 1;
    const sorted = bins.flatMap((b) => [...b.slice(1, 63)]).sort((a, b) => a - b), top = Math.max(1, sorted[Math.floor(sorted.length * 0.985)] ?? 1);
    return bins.map((b) => `M0 40${[...b].map((v, i) => `L${((i / 63) * 100).toFixed(1)} ${(40 - Math.min(1, v / top) * 38).toFixed(1)}`).join('')}L100 40Z`);
  })();
  return <svg className="ph-curve" viewBox="0 0 100 40" preserveAspectRatio="none" role="img" aria-label="How light and dark are spread">{paths?.map((p, i) => <path key={i} d={p} data-c={i} />)}</svg>;
};

const SIDE = 96;
/** The same photo through every filter, drawn by the same shader. */
export const Filters: React.FC<{ painter: Painter | null; ready: unknown; edit: Edit; shape: string; onPick: (id: string) => void }> = ({ painter, ready, edit, shape, onPick }) => {
  const box = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (!painter || !ready) return undefined;
    // One after the other in the gaps between pictures: thirteen at once would be felt.
    const all = [...(box.current?.querySelectorAll('canvas') ?? [])]; let i = 0, raf = 0;
    const next = () => {
      const c = all[i];
      if (!c) return;
      const f = full({ ...PLAIN, turn: edit.turn, flipX: edit.flipX, flipY: edit.flipY, angle: edit.angle, crop: edit.crop, filter: c.dataset.filter ?? '' });
      const r = painter.read({ full: f, view: square(painter, edit) }, SIDE, SIDE);
      if (r) c.getContext('2d')?.putImageData(r, 0, 0);
      i += 1; raf = requestAnimationFrame(next);
    };
    raf = requestAnimationFrame(next);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [painter, ready, shape]);
  return (
    <ul ref={box} className="ph-filters" role="radiogroup" aria-label="Filter">
      {[{ id: '', name: 'None' }, ...FILTERS].map((f) => <li key={f.id}><button type="button" role="radio" aria-checked={edit.filter === f.id} data-testid={`photo-filter-${f.id || 'none'}`} onClick={() => onPick(f.id)}><canvas width={SIDE} height={SIDE} data-filter={f.id} /><span>{f.name}</span></button></li>)}
    </ul>
  );
};
/** The middle of the crop, as a square. */
function square(p: Painter, e: Edit): [number, number, number, number] {
  const s = p.size, [w, h] = e.turn % 2 ? [s[1], s[0]] : s, cw = (e.crop?.[2] ?? 1) * w, ch = (e.crop?.[3] ?? 1) * h;
  return cw > ch ? [(1 - ch / cw) / 2, 0, ch / cw, 1] : [0, (1 - cw / ch) / 2, 1, cw / ch];
}
