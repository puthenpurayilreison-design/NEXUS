import React, { useCallback, useEffect, useRef, useState } from 'react';
import { coreLog } from '../modules/analyzer/coreLog';

/**
 * Every core as its own little history, like the CPU History window of Activity Monitor:
 * one cell per core, the last `span` milliseconds as thin bars that rise from the bottom,
 * the newest on the right, and the reading of now written in the corner.
 *
 * One canvas for all of them, drawn only when a reading arrives or the size changes,
 * so forty-eight cores cost the same as two.
 */
export const CoreGraph: React.FC<{
  values: number[];
  /** Columns of cells; the rows follow. */
  columns: number;
  /** Which cores to show, in this order (all when left out). */
  only?: number[];
  span?: number;
  /** Pixels; left out, the graph fills the height of its box. */
  height?: number;
  className?: string;
  label?: string;
}> = ({ values, columns, only, span = 60_000, height: fixed, className, label }) => {
  const box = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(120);
  const height = fixed ?? fit;
  const canvas = useRef<HTMLCanvasElement>(null);
  const [tip, setTip] = useState<{ i: number; x: number; y: number } | null>(null);
  const cores = only ?? values.map((_, i) => i);
  const rows = Math.max(1, Math.ceil(cores.length / Math.max(1, columns)));
  const GAP = cores.length > 16 ? 3 : 5;

  const cell = useCallback(
    (k: number, w: number) => {
      const cw = (w - GAP * (columns - 1)) / columns;
      const ch = (height - GAP * (rows - 1)) / rows;
      return { x: (k % columns) * (cw + GAP), y: Math.floor(k / columns) * (ch + GAP), w: cw, h: ch };
    },
    [GAP, columns, height, rows],
  );

  const paint = useCallback(() => {
    const c = canvas.current;
    const el = box.current;
    const g = c?.getContext('2d');
    if (!c || !el || !g) return;
    const w = el.clientWidth;
    if (w < 10) return;
    const dpr = window.devicePixelRatio || 1;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(height * dpr)) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(height * dpr);
    }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, height);
    const css = getComputedStyle(el);
    const color = css.getPropertyValue('--viz-cpu').trim() || '#338ced';
    const hot = css.getPropertyValue('--viz-gpu').trim() || '#e76624';
    const track = css.getPropertyValue('--nx-track').trim() || 'rgba(255,255,255,0.06)';
    const ink = css.getPropertyValue('--text-primary').trim() || '#fff';
    const muted = css.getPropertyValue('--text-muted').trim() || '#999';
    const log = coreLog();
    const end = log[log.length - 1]?.t ?? Date.now();

    cores.forEach((core, k) => {
      const r = cell(k, w);
      const radius = Math.min(7, r.h / 5);
      // The cell.
      g.save();
      g.beginPath();
      g.roundRect(r.x, r.y, r.w, r.h, radius);
      g.fillStyle = track;
      g.fill();
      g.clip();
      // Faint lines at a quarter, half and three quarters, as on a scope.
      g.strokeStyle = muted;
      g.globalAlpha = 0.12;
      g.lineWidth = 1;
      for (const q of [0.25, 0.5, 0.75]) {
        const y = Math.round(r.y + r.h * q) + 0.5;
        g.beginPath();
        g.moveTo(r.x, y);
        g.lineTo(r.x + r.w, y);
        g.stroke();
      }
      g.globalAlpha = 1;
      // The history: one bar for each reading, from the bottom.
      const grad = g.createLinearGradient(0, r.y + r.h, 0, r.y);
      grad.addColorStop(0, color);
      grad.addColorStop(0.72, color);
      grad.addColorStop(1, hot);
      g.fillStyle = grad;
      const X = (t: number) => r.x + r.w - ((end - t) / span) * r.w;
      for (let j = 0; j < log.length; j += 1) {
        const m = log[j];
        const x1 = X(m.t);
        if (x1 < r.x) continue;
        // A pause in the readings stays empty.
        const x0 = Math.max(r.x, X(Math.max(j ? log[j - 1].t : m.t - 1500, m.t - 4000)));
        const v = Math.min(1, Math.max(0, (m.v[core] ?? 0) / 100));
        const bh = v * r.h;
        if (bh < 0.5) continue;
        g.globalAlpha = 0.55 + 0.45 * (1 - (end - m.t) / span);
        g.fillRect(x0 + 0.5, r.y + r.h - bh, Math.max(1, x1 - x0 - 1), bh);
      }
      g.globalAlpha = 1;
      g.restore();
      // The reading of now, on the left where the old readings are: the new ones are on the right.
      if (r.h >= 26 && r.w >= 34) {
        const now = Math.round(values[core] ?? 0);
        const text = r.w >= 64 ? `${core + 1}  ${now}%` : `${now}%`;
        g.font = `600 ${r.h >= 50 ? 11 : 10}px ui-monospace, "SF Mono", "Cascadia Code", monospace`;
        g.textAlign = 'left';
        g.textBaseline = 'top';
        g.shadowColor = 'rgba(0, 0, 0, 0.45)';
        g.shadowBlur = 3;
        g.fillStyle = ink;
        g.globalAlpha = 0.9;
        g.fillText(text, r.x + 6, r.y + 5);
        g.shadowBlur = 0;
        g.globalAlpha = 1;
      }
    });
  }, [cell, cores, height, span, values]);

  useEffect(paint, [paint]);
  useEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(() => {
      if (fixed === undefined) setFit(Math.max(40, Math.round(el.clientHeight)));
      paint();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [paint, fixed]);

  const pick = (e: React.PointerEvent) => {
    const el = box.current;
    if (!el) return;
    const b = el.getBoundingClientRect();
    const x = e.clientX - b.left;
    const y = e.clientY - b.top;
    const k = cores.findIndex((_, n) => {
      const r = cell(n, b.width);
      return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
    });
    setTip(k < 0 ? null : { i: cores[k], x, y });
  };

  return (
    <div
      ref={box}
      className={`nx-coregraph ${className ?? ''}`}
      data-fill={fixed === undefined || undefined}
      style={fixed === undefined ? undefined : { height }}
      role="img"
      aria-label={label ?? `Load of ${cores.length} logical cores over the last ${Math.round(span / 1000)} seconds`}
      onPointerMove={pick}
      onPointerLeave={() => setTip(null)}
    >
      <canvas ref={canvas} style={fixed === undefined ? { position: 'absolute', inset: 0, width: '100%', height: '100%' } : { width: '100%', height }} />
      {tip ? (
        <span className="nx-coregraph-tip" style={{ left: tip.x, top: tip.y }}>
          Core {tip.i + 1} <b>{Math.round(values[tip.i] ?? 0)}%</b>
        </span>
      ) : null}
    </div>
  );
};
