/** Pictures inside NEXUS AI answers. The model writes a fenced block with a reserved
 *  language (```nexus-chart, nexus-steps, nexus-compare, nexus-stat, nexus-formula,
 *  nexus-timeline, nexus-circuit, nexus-molecule) and JSON inside. The JSON is checked
 *  against a small schema; anything wrong falls back to a normal code block, never a
 *  blank page. Numbers that also appear in a verified tool result get a "checked" mark. */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CircleCheck, Table as TableIcon } from 'lucide-react';
import { isMotionDisabled } from '../utils/motion';
import { LANG } from '../utils/lang';

export const WIDGET_LANGS = ['nexus-chart', 'nexus-steps', 'nexus-compare', 'nexus-stat', 'nexus-formula', 'nexus-timeline', 'nexus-circuit', 'nexus-molecule'] as const;
export type WidgetLang = (typeof WIDGET_LANGS)[number];
export const isWidget = (lang: string): lang is WidgetLang => (WIDGET_LANGS as readonly string[]).includes(lang.toLowerCase());

// ───────────────────────────── tiny schema checks ─────────────────────────────

type J = Record<string, unknown>;
const obj = (v: unknown): v is J => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown, max = 400): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;
const optStr = (v: unknown, max = 400) => v === undefined || str(v, max);
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const arr = <T,>(v: unknown, each: (x: unknown) => x is T, min: number, max: number): v is T[] =>
  Array.isArray(v) && v.length >= min && v.length <= max && v.every(each);

interface Series { name: string; values?: number[]; points?: [number, number][] }
interface Chart { type: 'line' | 'bar' | 'scatter'; title?: string; x: { label: string; unit?: string; values?: (number | string)[] }; y: { label: string; unit?: string }; series: Series[] }
interface Steps { title?: string; steps: { title: string; body: string; formula?: string }[]; result?: string }
interface Compare { title?: string; items: string[]; rows: { label: string; values: string[] }[] }
interface Stat { items: { label: string; value: number | string; unit?: string; note?: string }[] }
interface Formula { name?: string; formula: string; symbols: { symbol: string; meaning: string; unit?: string }[] }
interface Timeline { title?: string; events: { date: string; title: string; text?: string }[] }
interface Circuit { kind: 'series' | 'parallel'; resistors: number[]; source_v?: number }
interface Molecule { name?: string; atoms: { id: string; el: string; x: number; y: number }[]; bonds: { a: string; b: string; order?: number }[] }

const isSeries = (v: unknown): v is Series =>
  obj(v) && str(v.name, 60) && (arr(v.values, num, 1, 500) || arr(v.points, (p): p is [number, number] => Array.isArray(p) && p.length === 2 && num(p[0]) && num(p[1]), 1, 500));

const checks: Record<WidgetLang, (v: unknown) => boolean> = {
  'nexus-chart': (v) =>
    obj(v) && ['line', 'bar', 'scatter'].includes(v.type as string) && optStr(v.title, 120) && obj(v.x) && str(v.x.label, 60) && optStr(v.x.unit, 20) && obj(v.y) && str(v.y.label, 60) && optStr(v.y.unit, 20) &&
    arr(v.series, isSeries, 1, 4) &&
    (v.type === 'scatter' ? (v.series as Series[]).every((s) => s.points) : arr(v.x.values, (x): x is number | string => num(x) || str(x, 30), 1, 500) && (v.series as Series[]).every((s) => s.values?.length === ((v.x as J).values as unknown[]).length)),
  'nexus-steps': (v) => obj(v) && optStr(v.title, 120) && arr(v.steps, (s): s is Steps['steps'][number] => obj(s) && str(s.title, 80) && str(s.body, 600) && optStr(s.formula, 200), 1, 12) && optStr(v.result, 200),
  'nexus-compare': (v) => obj(v) && optStr(v.title, 120) && arr(v.items, (s): s is string => str(s, 40), 2, 4) && arr(v.rows, (r): r is Compare['rows'][number] => obj(r) && str(r.label, 60) && arr(r.values, (s): s is string => str(s, 120), 2, 4), 1, 14) && (v.rows as Compare['rows']).every((r) => r.values.length === (v.items as string[]).length),
  'nexus-stat': (v) => obj(v) && arr(v.items, (s): s is Stat['items'][number] => obj(s) && str(s.label, 50) && (num(s.value) || str(s.value, 24)) && optStr(s.unit, 16) && optStr(s.note, 80), 1, 4),
  'nexus-formula': (v) => obj(v) && optStr(v.name, 80) && str(v.formula, 160) && arr(v.symbols, (s): s is Formula['symbols'][number] => obj(s) && str(s.symbol, 12) && str(s.meaning, 80) && optStr(s.unit, 16), 1, 10),
  'nexus-timeline': (v) => obj(v) && optStr(v.title, 120) && arr(v.events, (e): e is Timeline['events'][number] => obj(e) && str(e.date, 30) && str(e.title, 80) && optStr(e.text, 240), 2, 16),
  'nexus-circuit': (v) => obj(v) && (v.kind === 'series' || v.kind === 'parallel') && arr(v.resistors, (r): r is number => num(r) && r > 0, 1, 6) && (v.source_v === undefined || num(v.source_v)),
  'nexus-molecule': (v) => {
    if (!obj(v) || !optStr(v.name, 60) || !arr(v.atoms, (a): a is Molecule['atoms'][number] => obj(a) && str(a.id, 8) && /^[A-Z][a-z]?$/.test(String(a.el)) && num(a.x) && num(a.y), 1, 40)) return false;
    const ids = new Set((v.atoms as Molecule['atoms']).map((a) => a.id));
    return arr(v.bonds, (b): b is Molecule['bonds'][number] => obj(b) && ids.has(String(b.a)) && ids.has(String(b.b)) && (b.order === undefined || [1, 2, 3].includes(b.order as number)), 0, 60);
  },
};

/** The parsed widget, or null when the JSON or its shape is wrong. */
export function parseWidget(lang: string, code: string): unknown | null {
  const l = lang.toLowerCase();
  if (!isWidget(l)) return null;
  try {
    const v: unknown = JSON.parse(code);
    return checks[l](v) ? v : null;
  } catch {
    return null;
  }
}

// ───────────────────────────── shared pieces ─────────────────────────────

const fmt = (v: number) => (Math.abs(v) >= 1e5 || (Math.abs(v) < 1e-3 && v !== 0) ? v.toExponential(2) : Number(v.toPrecision(6)).toLocaleString(LANG));
/** A number is "checked" when a verified tool result says the same number: that one, whole. A 4 is not checked by a result of 40. */
export const checkedBy = (verified: string[], v: number | string) => {
  const plain = (typeof v === 'number' ? fmt(v) : v).replace(/\s/g, ''); if (!plain) return false;
  const whole = new RegExp(`(?<![\\p{L}\\d]|\\d[.,])${plain.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&')}(?![\\p{L}\\d]|[.,]\\d)`, 'u');
  // Without its spaces "I = 2 A" becomes "I=2A": the unit after a number does not make it another one.
  return verified.some((t) => whole.test(t) || whole.test(t.replace(/\s/g, '')) || (/\d$/.test(plain) && whole.test(t.replace(/(\d)\s*(\p{L})/gu, '$1 $2'))));
};

const Card: React.FC<{ kind: string; title?: string; children: React.ReactNode; extra?: React.ReactNode }> = ({ kind, title, children, extra }) => (
  <figure className="aw" data-widget={kind} data-testid={`ai-widget-${kind}`} data-motion={isMotionDisabled() ? 'off' : 'on'}>
    {(title || extra) && (
      <figcaption className="aw-head">
        {title && <strong>{title}</strong>}
        {extra}
      </figcaption>
    )}
    {children}
  </figure>
);

// ───────────────────────────── chart ─────────────────────────────

/** The drawing is as wide as its card, so 11 px text stays 11 px on a phone. */
function useWidth(): [React.RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(640);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(260, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

const ChartView: React.FC<{ c: Chart }> = ({ c }) => {
  const [table, setTable] = useState(false);
  const [hover, setHover] = useState<number | null>(null);
  const [box, width] = useWidth();
  const W = width, H = Math.round(Math.min(300, Math.max(200, width * 0.55))), L = 52, R = 12, T = 16, B = 44;
  const scatter = c.type === 'scatter';
  const xs: (number | string)[] = scatter ? [] : (c.x.values ?? []);
  const all = c.series.flatMap((s) => (scatter ? s.points!.map((p) => p[1]) : s.values!));
  const xsNum = scatter ? c.series.flatMap((s) => s.points!.map((p) => p[0])) : [];
  let lo = Math.min(...all), hi = Math.max(...all);
  if (c.type === 'bar') lo = Math.min(0, lo);
  if (lo === hi) { lo -= 1; hi += 1; }
  const pad = (hi - lo) * 0.08;
  const y0 = c.type === 'bar' && lo >= 0 ? 0 : lo - pad, y1 = hi + pad;
  const [x0, x1] = scatter ? [Math.min(...xsNum), Math.max(...xsNum) === Math.min(...xsNum) ? Math.min(...xsNum) + 1 : Math.max(...xsNum)] : [0, Math.max(1, xs.length - 1)];
  const sx = (v: number) => L + ((v - x0) / (x1 - x0 || 1)) * (W - L - R);
  const sy = (v: number) => T + (1 - (v - y0) / (y1 - y0)) * (H - T - B);
  const ticks = Array.from({ length: 5 }, (_, i) => y0 + ((y1 - y0) * i) / 4);
  const band = (W - L - R) / Math.max(1, xs.length);
  const barW = Math.max(4, Math.min(36, (band - 8) / c.series.length - 2));
  const unit = (u?: string) => (u ? ` (${u})` : '');
  return (
    <Card kind="chart" title={c.title} extra={<button type="button" className="aw-tablebtn" aria-pressed={table} onClick={() => setTable((t) => !t)} data-testid="ai-widget-chart-table"><TableIcon size={14} /> {table ? 'Chart' : 'Values'}</button>}>
      {table ? (
        <div className="aw-table">
          <table>
            <thead><tr><th>{c.x.label}{unit(c.x.unit)}</th>{c.series.map((s) => <th key={s.name}>{s.name}{unit(c.y.unit)}</th>)}</tr></thead>
            <tbody>
              {scatter
                ? c.series.flatMap((s) => s.points!.map((p, i) => <tr key={`${s.name}${i}`}><td>{fmt(p[0])}</td>{c.series.map((t) => <td key={t.name}>{t === s ? fmt(p[1]) : ''}</td>)}</tr>))
                : xs.map((x, i) => <tr key={i}><td>{String(x)}</td>{c.series.map((s) => <td key={s.name}>{fmt(s.values![i])}</td>)}</tr>)}
            </tbody>
          </table>
        </div>
      ) : (
        <div ref={box}>
          <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-label={`${c.title ?? 'Chart'}: ${c.y.label} by ${c.x.label}`} onMouseLeave={() => setHover(null)}>
            {ticks.map((t) => (
              <g key={t} className="aw-grid">
                <line x1={L} x2={W - R} y1={sy(t)} y2={sy(t)} />
                <text x={L - 8} y={sy(t)} dy="0.32em" textAnchor="end">{fmt(t)}</text>
              </g>
            ))}
            <text className="aw-axis" x={L} y={10}>{c.y.label}{unit(c.y.unit)}</text>
            <text className="aw-axis" x={W - R} y={H - 6} textAnchor="end">{c.x.label}{unit(c.x.unit)}</text>
            {!scatter && xs.map((x, i) => (xs.length <= Math.floor(W / 56) || i % Math.ceil(xs.length / Math.floor(W / 56)) === 0) && (
              <text key={i} className="aw-xtick" x={c.type === 'bar' ? L + band * (i + 0.5) : sx(i)} y={H - B + 18} textAnchor="middle">{String(x)}</text>
            ))}
            {c.series.map((s, si) => {
              const color = `var(--aw-${si + 1})`;
              if (c.type === 'bar') {
                return s.values!.map((v, i) => {
                  const x = L + band * i + (band - (barW + 2) * c.series.length) / 2 + si * (barW + 2);
                  const top = sy(Math.max(v, 0)), base = sy(Math.max(Math.min(0, y1), y0));
                  return <rect key={`${si}-${i}`} className="aw-bar" style={{ animationDelay: `${i * 30}ms`, fill: color }} x={x} y={Math.min(top, base)} width={barW} height={Math.max(1, Math.abs(base - top))} rx={3} onMouseEnter={() => setHover(i)} />;
                });
              }
              if (scatter) return s.points!.map((p, i) => <circle key={`${si}-${i}`} className="aw-dot" cx={sx(p[0])} cy={sy(p[1])} r={4.5} style={{ fill: color }} />);
              const d = s.values!.map((v, i) => `${i ? 'L' : 'M'}${sx(i).toFixed(1)},${sy(v).toFixed(1)}`).join('');
              return (
                <g key={si}>
                  <path className="aw-line" d={d} style={{ stroke: color }} />
                  {hover !== null && <circle cx={sx(hover)} cy={sy(s.values![hover])} r={5} style={{ fill: color }} className="aw-dot" />}
                </g>
              );
            })}
            {!scatter && c.type === 'line' && xs.map((_, i) => <rect key={`hit${i}`} x={sx(i) - band / 2} y={T} width={Math.max(band, 8)} height={H - T - B} fill="transparent" onMouseEnter={() => setHover(i)} />)}
            {hover !== null && !scatter && c.type === 'line' && <line className="aw-cross" x1={sx(hover)} x2={sx(hover)} y1={T} y2={H - B} />}
          </svg>
          {hover !== null && !scatter && (
            <div className="aw-tip" role="status">
              <b>{String(xs[hover])}</b>
              {c.series.map((s, si) => <span key={s.name}><i style={{ background: `var(--aw-${si + 1})` }} />{s.name}: {fmt(s.values![hover])}{c.y.unit ? ` ${c.y.unit}` : ''}</span>)}
            </div>
          )}
          {c.series.length > 1 && (
            <div className="aw-legend">{c.series.map((s, si) => <span key={s.name}><i style={{ background: `var(--aw-${si + 1})` }} />{s.name}</span>)}</div>
          )}
        </div>
      )}
    </Card>
  );
};

// ───────────────────────────── the others ─────────────────────────────

const StepsView: React.FC<{ s: Steps }> = ({ s }) => (
  <Card kind="steps" title={s.title}>
    <ol className="aw-steps">
      {s.steps.map((st, i) => (
        <li key={i} style={{ animationDelay: `${i * 60}ms` }}>
          <b>{st.title}</b>
          <span>{st.body}</span>
          {st.formula && <code>{st.formula}</code>}
        </li>
      ))}
    </ol>
    {s.result && <p className="aw-result">{s.result}</p>}
  </Card>
);

const CompareView: React.FC<{ c: Compare }> = ({ c }) => (
  <Card kind="compare" title={c.title}>
    <div className="aw-table">
      <table>
        <thead><tr><th />{c.items.map((i) => <th key={i}>{i}</th>)}</tr></thead>
        <tbody>{c.rows.map((r) => <tr key={r.label}><th scope="row">{r.label}</th>{r.values.map((v, i) => <td key={i}>{v}</td>)}</tr>)}</tbody>
      </table>
    </div>
  </Card>
);

const StatView: React.FC<{ s: Stat; verified: string[] }> = ({ s, verified }) => (
  <Card kind="stat">
    <div className="aw-stats" style={{ gridTemplateColumns: `repeat(${s.items.length}, minmax(0, 1fr))` }}>
      {s.items.map((it, i) => {
        const ok = checkedBy(verified, it.value);
        return (
          <div key={i} className="aw-stat" style={{ animationDelay: `${i * 70}ms` }}>
            <span>{it.label}</span>
            <strong>{typeof it.value === 'number' ? fmt(it.value) : it.value}{it.unit && <small> {it.unit}</small>}</strong>
            {ok && <em className="aw-checked" title="The same number came out of an exact tool"><CircleCheck size={12} /> checked</em>}
            {it.note && <small>{it.note}</small>}
          </div>
        );
      })}
    </div>
  </Card>
);

const FormulaView: React.FC<{ f: Formula }> = ({ f }) => (
  <Card kind="formula" title={f.name}>
    <p className="aw-formula">{f.formula}</p>
    <dl className="aw-symbols">
      {f.symbols.map((s) => (
        <React.Fragment key={s.symbol}>
          <dt>{s.symbol}</dt>
          <dd>{s.meaning}{s.unit && <small> [{s.unit}]</small>}</dd>
        </React.Fragment>
      ))}
    </dl>
  </Card>
);

const TimelineView: React.FC<{ t: Timeline }> = ({ t }) => (
  <Card kind="timeline" title={t.title}>
    <ol className="aw-timeline">
      {t.events.map((e, i) => (
        <li key={i} style={{ animationDelay: `${i * 60}ms` }}>
          <time>{e.date}</time>
          <b>{e.title}</b>
          {e.text && <span>{e.text}</span>}
        </li>
      ))}
    </ol>
  </Card>
);

const zig = (x: number, y: number, w: number) => {
  const step = w / 8;
  let d = `M${x},${y}`;
  for (let i = 1; i <= 7; i++) d += ` L${x + step * i},${y + (i % 2 ? -7 : 7)}`;
  return `${d} L${x + w},${y}`;
};

const CircuitView: React.FC<{ c: Circuit }> = ({ c }) => {
  const total = c.kind === 'series' ? c.resistors.reduce((a, b) => a + b, 0) : 1 / c.resistors.reduce((a, b) => a + 1 / b, 0);
  const n = c.resistors.length;
  const W = 520, H = c.kind === 'series' ? 150 : 70 + n * 46;
  const label = (r: number) => (r >= 1e6 ? `${fmt(r / 1e6)} MΩ` : r >= 1e3 ? `${fmt(r / 1e3)} kΩ` : `${fmt(r)} Ω`);
  return (
    <Card kind="circuit" title={`${c.kind === 'series' ? 'Series' : 'Parallel'}: ${label(total)}${c.source_v ? ` · I = ${fmt(c.source_v / total)} A` : ''}`}>
      <svg viewBox={`0 0 ${W} ${H}`} className="aw-circuit" role="img" aria-label={`${n} resistors in ${c.kind}, total ${label(total)}`}>
        {c.kind === 'series' ? (
          <>
            <path d={`M30,60 L${30 + 20},60`} />
            {c.resistors.map((r, i) => {
              const x = 50 + i * ((W - 100) / n);
              const w = (W - 100) / n;
              return (
                <g key={i}>
                  <path d={zig(x + 10, 60, w - 20)} className="aw-r" />
                  <path d={`M${x},60 L${x + 10},60 M${x + w - 10},60 L${x + w},60`} />
                  <text x={x + w / 2} y={36} textAnchor="middle">{label(r)}</text>
                </g>
              );
            })}
            <path d={`M${W - 50},60 L${W - 30},60 L${W - 30},120 L30,120 L30,60`} />
          </>
        ) : (
          <>
            <path d={`M40,30 L40,${H - 30} M${W - 40},30 L${W - 40},${H - 30}`} />
            {c.resistors.map((r, i) => {
              const y = 40 + i * 46;
              return (
                <g key={i}>
                  <path d={`M40,${y} L170,${y} M350,${y} L${W - 40},${y}`} />
                  <path d={zig(170, y, 180)} className="aw-r" />
                  <text x={260} y={y - 13} textAnchor="middle">{label(r)}</text>
                </g>
              );
            })}
          </>
        )}
        {c.source_v !== undefined && <text x={16} y={H - 8} className="aw-axis">{`${fmt(c.source_v)} V`}</text>}
      </svg>
    </Card>
  );
};

const EL_COLOR: Record<string, string> = { C: '#3c4048', H: '#8e96a3', O: '#e0473c', N: '#3a6ff0', S: '#d4a514', Cl: '#28a745', P: '#ef7d2b', F: '#2bb3a1', Br: '#a14a2a', Na: '#8a5cf5' };

const MoleculeView: React.FC<{ m: Molecule }> = ({ m }) => {
  const xs = m.atoms.map((a) => a.x), ys = m.atoms.map((a) => a.y);
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const span = Math.max(maxX - minX, maxY - minY, 1);
  const S = 300 / span;
  const P = (a: { x: number; y: number }) => [40 + (a.x - minX) * S, 40 + (a.y - minY) * S];
  const W = 80 + (maxX - minX) * S, H = 80 + (maxY - minY) * S;
  const at = new Map(m.atoms.map((a) => [a.id, a]));
  return (
    <Card kind="molecule" title={m.name}>
      <svg viewBox={`0 0 ${W} ${H}`} className="aw-molecule" role="img" aria-label={`Structure of ${m.name ?? 'the molecule'}`}>
        {m.bonds.map((bd, i) => {
          const [x1, y1] = P(at.get(bd.a)!), [x2, y2] = P(at.get(bd.b)!);
          const len = Math.hypot(x2 - x1, y2 - y1) || 1;
          const [nx, ny] = [(-(y2 - y1) / len) * 4, ((x2 - x1) / len) * 4];
          const order = bd.order ?? 1;
          const offs = order === 1 ? [0] : order === 2 ? [-1, 1] : [-1.6, 0, 1.6];
          return offs.map((o, k) => <line key={`${i}-${k}`} x1={x1 + nx * o} y1={y1 + ny * o} x2={x2 + nx * o} y2={y2 + ny * o} />);
        })}
        {m.atoms.map((a) => {
          const [x, y] = P(a);
          return (
            <g key={a.id}>
              <circle cx={x} cy={y} r={13} style={{ fill: 'var(--aw-surface)' }} />
              <text x={x} y={y} dy="0.35em" textAnchor="middle" style={{ fill: EL_COLOR[a.el] ?? 'var(--text-primary)' }}>{a.el}</text>
            </g>
          );
        })}
      </svg>
    </Card>
  );
};

/** One widget, already checked by parseWidget. */
export const AiWidget: React.FC<{ lang: WidgetLang; value: unknown; verified?: string[] }> = ({ lang, value, verified = [] }) => {
  const v = value as never;
  const view = useMemo(() => {
    switch (lang) {
      case 'nexus-chart': return <ChartView c={v} />;
      case 'nexus-steps': return <StepsView s={v} />;
      case 'nexus-compare': return <CompareView c={v} />;
      case 'nexus-stat': return <StatView s={v} verified={verified} />;
      case 'nexus-formula': return <FormulaView f={v} />;
      case 'nexus-timeline': return <TimelineView t={v} />;
      case 'nexus-circuit': return <CircuitView c={v} />;
      default: return <MoleculeView m={v} />;
    }
  }, [lang, v, verified]);
  return view;
};
