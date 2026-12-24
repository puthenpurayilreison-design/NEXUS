import { LANG } from '../utils/lang';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { clamp, easeOutCubic, isMotionDisabled, lerp } from '../utils/motion';
import { useFrameLoop } from './motionKit';

/**
 * Live chart of one or more measurements over time.
 *
 * What it does differently from the old one:
 *   - the axis is time, not "number of samples": one minute is one minute even
 *     when readings arrive irregularly (the old "1M" view showed 166 seconds);
 *   - it fills its box at any width (the old drawing was 680 px wide, centred,
 *     with the crosshair computed for the full width: they did not match);
 *   - it flows. New readings enter from the right at a steady pace and nothing
 *     jumps. The line is drawn once for each reading, a little longer than its
 *     window, and the graphics card slides it: as smooth as the screen, and the
 *     page does nothing. Under the pointer it stands still, so a value can be read;
 *   - a pause in the readings is a gap in the line, never a straight guess;
 *   - the curve never rises above or dips below the measured points.
 */
export interface LiveSeries {
  id: string;
  label: string;
  /** Any CSS colour, `var(--x)` included. */
  color: string;
  values: (number | null | undefined)[];
  fill?: boolean;
}

interface Run {
  t: number[];
  v: number[];
  /** Slope at every point, in value per millisecond. */
  m: number[];
}

interface Prepared {
  id: string;
  color: string;
  fill: boolean;
  runs: Run[];
}

const PAD_TOP = 10;
const PAD_BOTTOM = 24;
const PAD_RIGHT = 10;

/** Fritsch-Carlson slopes: smooth, and monotone between two points. */
function slopes(t: number[], v: number[]): number[] {
  const n = t.length;
  if (n < 2) return new Array(n).fill(0);
  const d: number[] = [];
  for (let i = 0; i < n - 1; i += 1) d.push((v[i + 1] - v[i]) / Math.max(1, t[i + 1] - t[i]));
  const m = new Array<number>(n);
  m[0] = d[0];
  m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i += 1) {
    m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  }
  for (let i = 0; i < n - 1; i += 1) {
    if (d[i] === 0) {
      m[i] = 0;
      m[i + 1] = 0;
      continue;
    }
    const a = m[i] / d[i];
    const b = m[i + 1] / d[i];
    const s = a * a + b * b;
    if (s > 9) {
      const k = 3 / Math.sqrt(s);
      m[i] = k * a * d[i];
      m[i + 1] = k * b * d[i];
    }
  }
  return m;
}

function valueAt(run: Run, t: number): number | null {
  const { t: ts, v, m } = run;
  if (t < ts[0] || t > ts[ts.length - 1]) return null;
  let lo = 0;
  let hi = ts.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (ts[mid] <= t) lo = mid;
    else hi = mid;
  }
  if (hi === lo) return v[lo];
  const h = ts[hi] - ts[lo];
  const x = (t - ts[lo]) / h;
  const x2 = x * x;
  const x3 = x2 * x;
  return (
    (2 * x3 - 3 * x2 + 1) * v[lo] +
    (x3 - 2 * x2 + x) * h * m[lo] +
    (-2 * x3 + 3 * x2) * v[hi] +
    (x3 - x2) * h * m[hi]
  );
}

function median(list: number[]): number {
  if (!list.length) return 2000;
  const s = [...list].sort((a, b) => a - b);
  return s[s.length >> 1];
}

/** 1, 2, 5 steps within each binary unit, so speeds read "20 MB/s", not "18.7". */
function niceCeil(v: number): number {
  const floor = 10 * 1024;
  if (!(v > floor)) return floor;
  const unit = 1024 ** Math.floor(Math.log(v) / Math.log(1024));
  for (const k of [1, 2, 5, 10, 20, 50, 100, 200, 500, 1024]) if (v <= k * unit) return k * unit;
  return v;
}

let probe: CanvasRenderingContext2D | null = null;
function toRgb(color: string): string {
  probe = probe ?? document.createElement('canvas').getContext('2d');
  if (!probe) return '56,140,237';
  probe.fillStyle = '#338ced';
  probe.fillStyle = color;
  const c = String(probe.fillStyle);
  if (c.startsWith('#')) {
    const n = parseInt(c.slice(1, 7), 16);
    return `${(n >> 16) & 255},${(n >> 8) & 255},${n & 255}`;
  }
  const parts = c.match(/[\d.]+/g);
  return parts ? parts.slice(0, 3).join(',') : '56,140,237';
}

function readColor(el: Element, color: string): string {
  const m = /^var\((--[\w-]+)(?:,\s*([^)]+))?\)$/.exec(color.trim());
  if (!m) return color;
  return getComputedStyle(el).getPropertyValue(m[1]).trim() || m[2] || '#338ced';
}

// Making one takes far longer than using it a thousand times: each is made when it is first needed, and kept.
const clocks: [Intl.DateTimeFormat?, Intl.DateTimeFormat?] = [];
const clock = (t: number, seconds: boolean): string => (clocks[seconds ? 1 : 0] ??= new Intl.DateTimeFormat(LANG, { hour: '2-digit', minute: '2-digit', ...(seconds ? { second: '2-digit' } : {}) })).format(t);

export const LiveChart: React.FC<{
  timestamps: number[];
  series: LiveSeries[];
  /** Visible span. Leave out to show everything there is. */
  windowMs?: number;
  /** Fixed top of the scale. Leave out to follow the data. */
  max?: number;
  format: (v: number) => string;
  /** Shorter form for the scale, when `format` is long. */
  formatAxis?: (v: number) => string;
  height?: number;
  /** Series brought to the front; the others step back. */
  emphasis?: string | null;
  label: string;
  testId?: string;
}> = ({ timestamps, series, windowMs, max, format, formatAxis, height = 220, emphasis = null, label, testId }) => {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  /** What slides: the lines in their window, the clock labels in theirs, and the dots at the end of the lines. */
  const linesRef = useRef<HTMLCanvasElement>(null);
  const timesRef = useRef<HTMLCanvasElement>(null);
  const dotsRef = useRef<HTMLDivElement>(null);
  // Kept as a time, not as a position: the list moves on while it is read.
  const [hoverT, setHoverT] = useState<number | null>(null);
  const hoverAt = hoverT === null ? -1 : timestamps.indexOf(hoverT);
  const hover = hoverAt < 0 ? null : hoverAt;
  const [tip, setTip] = useState({ x: 0, flip: false });

  const step = useMemo(() => {
    const gaps: number[] = [];
    for (let i = Math.max(1, timestamps.length - 40); i < timestamps.length; i += 1) {
      gaps.push(timestamps[i] - timestamps[i - 1]);
    }
    return clamp(median(gaps), 400, 15000);
  }, [timestamps]);

  const prepared = useMemo<Prepared[]>(() => {
    const gap = Math.max(step * 3.2, 7000);
    return series.map((s) => {
      const runs: Run[] = [];
      let cur: { t: number[]; v: number[] } | null = null;
      for (let i = 0; i < timestamps.length; i += 1) {
        const v = s.values[i];
        const t = timestamps[i];
        if (v === null || v === undefined || !Number.isFinite(v)) {
          cur = null;
          continue;
        }
        if (!cur || t - cur.t[cur.t.length - 1] > gap) {
          cur = { t: [], v: [] };
          runs.push(cur as Run);
        }
        if (cur.t.length && t <= cur.t[cur.t.length - 1]) continue;
        cur.t.push(t);
        cur.v.push(v);
      }
      for (const r of runs) r.m = slopes(r.t, r.v);
      return { id: s.id, color: s.color, fill: s.fill === true, runs };
    });
  }, [timestamps, series, step]);

  // Everything the painter needs, outside React.
  const live = useRef({
    lags: [] as number[],
    frozenAt: null as number | null,
    release: null as { from: number; at: number } | null,
    top: max ?? 0,
    alphas: new Map<string, number>(),
    born: 0,
    last: 0,
    stir: 0,
    colors: new Map<string, { css: string; rgb: string }>(),
    grid: '',
    axis: '',
    surface: '',
    font: '',
    fontOn: '',
    w: 0,
    h: 0,
    left: 0,
    start: 0,
    end: 0,
    /** Since when it slides, and until when there is something drawn to slide. 0: it stands, everything is on one canvas. */
    slid: 0,
    enough: 0,
    moves: [] as Animation[],
  });

  useEffect(() => {
    if (!timestamps.length) return;
    const l = live.current;
    l.lags = [...l.lags.slice(-7), Date.now() - timestamps[timestamps.length - 1]];
  }, [timestamps]);

  const readTheme = useCallback(() => {
    const el = wrapRef.current;
    if (!el) return;
    const l = live.current;
    const cs = getComputedStyle(el);
    l.grid = cs.getPropertyValue('--chart-grid').trim() || 'rgba(148,163,184,.14)';
    l.axis = cs.getPropertyValue('--chart-axis').trim() || '#94a3b8';
    l.surface = cs.getPropertyValue('--solid-card-bg').trim() || '#0b1326';
    l.font = cs.fontFamily;
    l.colors.clear();
    l.fontOn = '';
    for (const s of series) {
      const css = readColor(el, s.color);
      l.colors.set(s.id, { css, rgb: toRgb(css) });
    }
    // The same lines with new readings are the same colours: asking for them again at every reading, for every
    // chart, made the browser work out the look of the whole page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [series.map((s) => `${s.id}:${s.color}`).join('|')]);

  const span = windowMs ?? Math.max(30_000, (timestamps[timestamps.length - 1] ?? 0) - (timestamps[0] ?? 0));

  const paint = useCallback(
    (now: number, slide = false) => {
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      const l = live.current;
      if (!canvas || !ctx || l.w < 40) return;
      for (const m of l.moves.splice(0)) m.cancel();
      const dt = l.last ? Math.min(100, now - l.last) : 16;
      l.last = now;
      const still = isMotionDisabled();
      const newest = timestamps[timestamps.length - 1] ?? Date.now();

      // Where "now" is. The view runs one reading behind the clock, so the line
      // always reaches the right edge and every new point slides in.
      const lag = l.lags.length ? Math.min(...l.lags) : 0;
      const flowing = !still && lag < 30_000;
      const liveEnd = flowing ? Date.now() - Math.max(0, lag) - step - 250 : newest;
      let end = liveEnd;
      if (l.frozenAt !== null) end = l.frozenAt;
      else if (l.release) {
        const k = easeOutCubic(clamp((now - l.release.at) / 520, 0, 1));
        end = lerp(l.release.from, liveEnd, k);
        if (k >= 1) l.release = null;
      }
      const start = end - span;
      l.start = start;
      l.end = end;

      const dpr = window.devicePixelRatio || 1;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, l.w, l.h);
      const font = `500 11px ${l.font}`;
      // Naming a font makes the browser look the page's style up: once, not at every picture.
      if (l.fontOn !== font) {
        ctx.font = font;
        ctx.fontKerning = 'normal';
        l.fontOn = font;
      }

      // Scale.
      let target = max ?? 0;
      if (max === undefined) {
        let peak = 0;
        for (const s of prepared) {
          for (const r of s.runs) {
            for (let i = 0; i < r.t.length; i += 1) {
              if (r.t[i] >= start - step && r.t[i] <= end + step && r.v[i] > peak) peak = r.v[i];
            }
          }
        }
        target = niceCeil(peak * 1.08);
      }
      l.top = still || !l.top ? target : lerp(l.top, target, 1 - Math.exp(-dt / 160));
      if (Math.abs(l.top - target) < target * 0.002) l.top = target;
      else l.stir = now;
      const top = Math.max(l.top, 1e-6);

      const axisText = formatAxis ?? format;
      const marks = [0, 0.5, 1].map((f) => ({ f, text: axisText(target * f) }));
      const gutter = Math.ceil(Math.max(...marks.map((m) => ctx.measureText(m.text).width))) + 10;
      l.left = l.left ? lerp(l.left, gutter, still ? 1 : 0.2) : gutter;
      const left = Math.round(l.left);
      const right = l.w - PAD_RIGHT;
      const bottom = l.h - PAD_BOTTOM;
      const plotH = bottom - PAD_TOP;
      const plotW = right - left;
      // No room for a line beside its numbers, as in a window that is being made narrow. Going on, the times below the
      // line would look for a step that fits and never find one: the whole page stood still for good.
      if (plotW < 24) return;
      const X = (t: number) => left + ((t - start) / span) * plotW;
      const Y = (v: number) => bottom - (clamp(v, 0, top) / top) * plotH;

      ctx.lineWidth = 1;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'right';
      for (const m of marks) {
        const y = Math.round(Y(target * m.f)) + 0.5;
        ctx.strokeStyle = l.grid;
        ctx.beginPath();
        ctx.moveTo(left, y);
        ctx.lineTo(right, y);
        ctx.stroke();
        ctx.fillStyle = l.axis;
        ctx.fillText(m.text, left - 8, clamp(y, 8, l.h - 8));
      }

      // Drawn ahead of now, for the time until the next reading and a little more.
      const ahead = slide && flowing && l.frozenAt === null && !l.release ? Math.max(3200, step * 2.4) : 0;
      const lead = Math.round((ahead / span) * plotW);
      l.slid = lead > 0 ? now : 0;
      l.enough = now + ahead * 0.8;
      canvas.parentElement!.dataset.slide = String(lead > 0);
      /** A canvas in its window, wide enough for what comes, cleared. */
      const sheet = (el: HTMLCanvasElement | null, x: number, w: number, y: number, h: number): CanvasRenderingContext2D | null => {
        const g = el?.getContext('2d');
        if (!el || !g) return null;
        const box = el.parentElement!.style;
        Object.assign(box, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });
        const wide = w + lead;
        if (el.width !== Math.round(wide * dpr) || el.height !== Math.round(h * dpr)) {
          el.width = Math.round(wide * dpr);
          el.height = Math.round(h * dpr);
          Object.assign(el.style, { width: `${wide}px`, height: `${h}px` });
        }
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        g.clearRect(0, 0, wide, h);
        g.translate(-x, -y);
        return g;
      };
      const tc = lead ? sheet(timesRef.current, left - 6, l.w - left + 6, bottom, PAD_BOTTOM) ?? ctx : ctx;
      const lc = lead ? sheet(linesRef.current, left, plotW, 0, bottom + 2) ?? ctx : ctx;
      if (tc !== ctx) {
        tc.font = font;
        tc.fontKerning = 'normal';
        tc.textBaseline = 'middle';
      }

      // Clock labels travel with the line.
      const seconds = span <= 150_000;
      let every = span <= 45_000 ? 10_000 : span <= 90_000 ? 15_000 : span <= 180_000 ? 30_000 : 60_000;
      const labelW = ctx.measureText(clock(end, seconds)).width + 26;
      while (every < span && (every / span) * plotW < labelW) every *= 2;
      tc.textAlign = 'center';
      tc.fillStyle = l.axis;
      for (let t = Math.ceil(start / every) * every; t <= end + (lead ? ahead + every : 0); t += every) {
        const x = X(t);
        const text = clock(t, seconds);
        const half = ctx.measureText(text).width / 2;
        // Fades out before the edge would cut it; what slides fades under the mask of its window.
        tc.globalAlpha = lead ? 1 : clamp(Math.min(x - left - 6, l.w - x - half) / 26, 0, 1);
        if (tc.globalAlpha > 0.02) tc.fillText(text, x, l.h - 9);
      }
      tc.globalAlpha = 1;

      // The first drawing runs in from the left, once.
      if (!l.born) l.born = now;
      const reveal = still ? 1 : easeOutCubic(clamp((now - l.born) / 900, 0, 1));
      lc.save();
      if (lc === ctx) {
        ctx.beginPath();
        ctx.rect(left, 0, plotW * reveal + 0.5, l.h);
        ctx.clip();
      }

      const order = [...prepared].sort((a, b) => Number(a.id === emphasis) - Number(b.id === emphasis));
      for (const s of order) {
        const col = l.colors.get(s.id);
        if (!col) continue;
        const front = emphasis === null || emphasis === s.id;
        const want = front ? 1 : 0.26;
        const was = l.alphas.get(s.id) ?? want;
        const alpha = still ? want : lerp(was, want, 1 - Math.exp(-dt / 90));
        l.alphas.set(s.id, alpha);
        const filled = emphasis === null ? s.fill : emphasis === s.id;
        for (const r of s.runs) {
          const n = r.t.length;
          if (r.t[n - 1] < start || r.t[0] > end + ahead) continue;
          const path = new Path2D();
          let first = 0;
          while (first < n - 1 && r.t[first + 1] < start) first += 1;
          path.moveTo(X(r.t[first]), Y(r.v[first]));
          let i = first;
          for (; i < n - 1 && r.t[i] <= end + ahead; i += 1) {
            const h = (r.t[i + 1] - r.t[i]) / 3;
            path.bezierCurveTo(
              X(r.t[i] + h),
              Y(r.v[i] + r.m[i] * h),
              X(r.t[i + 1] - h),
              Y(r.v[i + 1] - r.m[i + 1] * h),
              X(r.t[i + 1]),
              Y(r.v[i + 1])
            );
          }
          if (filled) {
            const area = new Path2D(path);
            area.lineTo(X(r.t[i]), bottom);
            area.lineTo(X(r.t[first]), bottom);
            area.closePath();
            const g = lc.createLinearGradient(0, PAD_TOP, 0, bottom);
            g.addColorStop(0, `rgba(${col.rgb},${0.26 * alpha})`);
            g.addColorStop(1, `rgba(${col.rgb},0)`);
            lc.fillStyle = g;
            lc.fill(area);
          }
          lc.strokeStyle = `rgba(${col.rgb},${alpha})`;
          lc.lineWidth = front && emphasis !== null ? 2.4 : 2;
          lc.lineJoin = 'round';
          lc.lineCap = 'round';
          lc.stroke(path);
        }
      }
      lc.restore();

      const dot = (x: number, y: number, rgb: string, r: number, a: number) => {
        ctx.globalAlpha = a;
        ctx.fillStyle = l.surface;
        ctx.beginPath();
        ctx.arc(x, y, r + 2, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = `rgb(${rgb})`;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
      };

      if (lead) {
        // The way each dot goes up and down is known: the view runs one reading behind.
        const turns = Math.ceil(ahead / 200);
        for (const el of dotsRef.current?.children ?? []) {
          const s = prepared.find((v) => v.id === (el as HTMLElement).dataset.dot), run = s?.runs[s.runs.length - 1], col = s && l.colors.get(s.id);
          const stop = run?.t[run.t.length - 1] ?? 0, there = Boolean(run && col && stop >= end - step * 1.5);
          const st = (el as HTMLElement).style;
          st.opacity = there ? String(l.alphas.get(s!.id) ?? 1) : '0';
          if (!there) continue;
          st.left = `${right}px`;
          st.background = `rgb(${col!.rgb})`;
          const ways = Array.from({ length: turns + 1 }, (_, i) => ({ transform: `translate3d(0, ${Y(valueAt(run!, clamp(end + (ahead * i) / turns, run!.t[0], stop)) ?? 0).toFixed(2)}px, 0)` }));
          l.moves.push(el.animate(ways, { duration: ahead, fill: 'both' }));
        }
        for (const el of [linesRef.current, timesRef.current]) if (el) l.moves.push(el.animate([{ transform: 'translate3d(0, 0, 0)' }, { transform: `translate3d(${(-ahead / span) * plotW}px, 0, 0)` }], { duration: ahead, fill: 'both' }));
        // From this very moment, not from when the browser gets to it: a new drawing goes on where the last one was.
        for (const m of l.moves) m.startTime = now;
      } else if (hover !== null && timestamps[hover] !== undefined) {
        const t = timestamps[hover];
        const x = X(t);
        if (x >= left - 1 && x <= right + 1) {
          ctx.strokeStyle = l.axis;
          ctx.globalAlpha = 0.5;
          ctx.beginPath();
          ctx.moveTo(Math.round(x) + 0.5, PAD_TOP);
          ctx.lineTo(Math.round(x) + 0.5, bottom);
          ctx.stroke();
          ctx.globalAlpha = 1;
          for (const s of series) {
            const v = s.values[hover];
            const col = l.colors.get(s.id);
            if (v !== null && v !== undefined && Number.isFinite(v) && col) dot(x, Y(v), col.rgb, 4, 1);
          }
        }
      } else if (reveal > 0.98) {
        for (const s of order) {
          const col = l.colors.get(s.id);
          const run = s.runs[s.runs.length - 1];
          const v = run ? valueAt(run, Math.min(end, run.t[run.t.length - 1])) : null;
          if (v !== null && col && run.t[run.t.length - 1] >= end - step * 1.5) {
            dot(right, Y(v), col.rgb, 3.4, l.alphas.get(s.id) ?? 1);
          }
        }
      }
    },
    [timestamps, prepared, series, span, step, max, format, formatAxis, emphasis, hover]
  );

  const paintRef = useRef(paint);
  paintRef.current = paint;
  /** A change of scale or of focus, the first run and the way back to now are drawn picture by picture; the rest slides. */
  const busy = useCallback(() => {
    const l = live.current, now = performance.now();
    return now - l.born < 1000 || l.release !== null || l.frozenAt !== null || now - l.stir < 700;
  }, []);
  const refresh = useCallback(() => paintRef.current(performance.now(), !busy()), [busy]);
  useFrameLoop(
    wrapRef,
    () => {
      const l = live.current;
      if (busy() || !l.slid || performance.now() > l.enough) refresh();
    },
    { fps: useCallback(() => (busy() ? Infinity : 5), [busy]) }
  );
  useEffect(() => {
    live.current.stir = performance.now();
  }, [emphasis, hover, prepared.length, span]);

  // Outside the loop: after new data, a theme change or a resize.
  useEffect(readTheme, [readTheme]);
  useEffect(refresh, [paint, readTheme, refresh]);
  useEffect(() => () => live.current.moves.forEach((m) => m.cancel()), []);

  useEffect(() => {
    const mo = new MutationObserver(() => {
      readTheme();
      refresh();
    });
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-nexus-theme', 'style'] });
    return () => mo.disconnect();
  }, [readTheme, refresh]);

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return undefined;
    const ro = new ResizeObserver(([e]) => {
      const l = live.current;
      const dpr = window.devicePixelRatio || 1;
      l.w = e.contentRect.width;
      l.h = e.contentRect.height;
      l.fontOn = ''; // a canvas of a new size forgets its font
      canvas.width = Math.max(1, Math.round(l.w * dpr));
      canvas.height = Math.max(1, Math.round(l.h * dpr));
      refresh();
    });
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [refresh]);

  /** What the window shows now: it has gone on since it was drawn. */
  const catchUp = useCallback(() => {
    const l = live.current;
    if (!l.slid) return;
    const now = performance.now(), gone = now - l.slid;
    l.start += gone;
    l.end += gone;
    l.slid = now;
  }, []);

  const place = useCallback(
    (index: number | null) => {
      const l = live.current;
      if (index === null) {
        if (l.frozenAt !== null) l.release = { from: l.frozenAt, at: performance.now() };
        l.frozenAt = null;
        setHoverT(null);
        return;
      }
      if (l.frozenAt === null) {
        catchUp();
        l.frozenAt = l.end;
        l.release = null;
      }
      const x = l.left + ((timestamps[index] - l.start) / span) * (l.w - PAD_RIGHT - l.left);
      setTip({ x, flip: x > l.w * 0.58 });
      setHoverT(timestamps[index]);
    },
    [timestamps, span, catchUp]
  );

  const nearest = (clientX: number): number | null => {
    const wrap = wrapRef.current;
    const l = live.current;
    if (!wrap || !timestamps.length) return null;
    catchUp();
    const x = clientX - wrap.getBoundingClientRect().left;
    const t = l.start + ((x - l.left) / Math.max(1, l.w - PAD_RIGHT - l.left)) * span;
    let best: number | null = null;
    let dist = Infinity;
    for (let i = timestamps.length - 1; i >= 0; i -= 1) {
      if (timestamps[i] > l.end || timestamps[i] < l.start) continue;
      const d = Math.abs(timestamps[i] - t);
      if (d < dist) {
        dist = d;
        best = i;
      } else break;
    }
    return best;
  };

  const onKey = (e: React.KeyboardEvent) => {
    const l = live.current;
    const inside = timestamps
      .map((t, i) => ({ t, i }))
      .filter((p) => p.t >= l.start && p.t <= l.end)
      .map((p) => p.i);
    if (!inside.length) return;
    const at = hover === null ? inside.length : inside.indexOf(hover);
    let next: number | null = null;
    if (e.key === 'ArrowLeft') next = inside[Math.max(0, at - 1)];
    else if (e.key === 'ArrowRight') next = inside[Math.min(inside.length - 1, at + 1)];
    else if (e.key === 'Home') [next] = inside;
    else if (e.key === 'End') next = inside[inside.length - 1];
    else if (e.key === 'Escape' && hover !== null) {
      place(null);
      return;
    } else return;
    e.preventDefault();
    place(next);
  };

  const summary = series.map((s) => {
    const v = s.values.filter((x): x is number => typeof x === 'number' && Number.isFinite(x));
    if (!v.length) return `${s.label}: no reading available.`;
    return `${s.label}: now ${format(v[v.length - 1])}, average ${format(v.reduce((a, b) => a + b, 0) / v.length)}, highest ${format(Math.max(...v))}.`;
  });

  return (
    <div
      ref={wrapRef}
      className="nx-chart"
      style={{ height }}
      data-testid={testId}
      tabIndex={0}
      role="group"
      aria-label={`${label}. Use the arrow keys to read single values.`}
      onPointerMove={(e) => place(nearest(e.clientX))}
      onPointerDown={(e) => place(nearest(e.clientX))}
      onPointerLeave={() => place(null)}
      onBlur={() => place(null)}
      onKeyDown={onKey}
    >
      <canvas ref={canvasRef} aria-hidden="true" />
      <div className="nx-chart-lines" aria-hidden="true"><canvas ref={linesRef} /></div>
      <div className="nx-chart-times" aria-hidden="true"><canvas ref={timesRef} /></div>
      <div className="nx-chart-dots" ref={dotsRef} aria-hidden="true">{series.map((s) => <i key={s.id} data-dot={s.id} />)}</div>
      <ul className="sr-only">
        {summary.map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ul>
      {hover !== null && timestamps[hover] !== undefined && (
        <div
          className="nx-tip"
          data-flip={tip.flip ? 'true' : 'false'}
          style={{ transform: `translate(${tip.x}px, ${PAD_TOP}px)` }}
          role="status"
        >
          <div className="nx-tip-card">
            <div className="nx-tip-time">{clock(timestamps[hover], true)}</div>
            {series.map((s) => {
              const v = s.values[hover];
              return (
                <div key={s.id} className="nx-tip-row" data-dim={emphasis !== null && emphasis !== s.id}>
                  <span className="nx-tip-key" style={{ background: s.color }} />
                  <span>{s.label}</span>
                  <strong>{v === null || v === undefined ? 'no reading' : format(v)}</strong>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
