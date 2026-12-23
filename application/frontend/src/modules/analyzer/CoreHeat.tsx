import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { FullSystemSnapshot } from '../../types/nexus';
import { coreLog } from './coreLog';
import { LANG } from '../../utils/lang';

const SPAN = 120_000;
const ROW = 11;
const LABELS = 78;

/**
 * Every core over the last two minutes: one line for each, darker where it had
 * more to do. Shows at a glance whether one program keeps one core busy or the
 * work is spread. A moment without a reading stays empty.
 */
export const CoreHeat: React.FC<{ s: FullSystemSnapshot }> = ({ s }) => {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [tip, setTip] = useState<{ core: number; pct: number; t: number; x: number; y: number } | null>(null);
  const n = s.cpu.per_core_usage_pct.length;
  const slow = s.cpu.efficient ?? [];
  const split = slow.findIndex(Boolean);
  const gapAt = split > 0 ? split : -1;
  const top = useCallback((i: number) => i * ROW + (gapAt >= 0 && i >= gapAt ? 8 : 0), [gapAt]);
  const height = top(n - 1) + ROW;

  const paint = useCallback(() => {
    const c = canvas.current;
    const el = box.current;
    const g = c?.getContext('2d');
    if (!c || !el || !g) return;
    const w = el.clientWidth - LABELS;
    if (w < 40) return;
    const dpr = window.devicePixelRatio || 1;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(height * dpr)) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(height * dpr);
    }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, height);
    const css = getComputedStyle(el);
    const log = coreLog();
    const end = log[log.length - 1]?.t ?? Date.now();
    const X = (t: number) => w - ((end - t) / SPAN) * w;
    g.fillStyle = css.getPropertyValue('--viz-cpu').trim();
    for (let k = 0; k < log.length; k += 1) {
      const from = k ? log[k - 1].t : log[k].t - 1500;
      // A pause in the readings is a hole, not a long bar.
      const x0 = X(Math.max(from, log[k].t - 4000));
      const x1 = X(log[k].t);
      if (x1 < 0) continue;
      for (let i = 0; i < n; i += 1) {
        g.globalAlpha = 0.07 + 0.93 * Math.min(1, (log[k].v[i] ?? 0) / 100);
        g.fillRect(Math.round(x0), top(i) + 1, Math.max(1, Math.round(x1) - Math.round(x0)), ROW - 2);
      }
    }
    g.globalAlpha = 1;
  }, [height, n, top]);

  useEffect(paint, [paint, s]);
  useEffect(() => {
    const ro = new ResizeObserver(paint);
    if (box.current) ro.observe(box.current);
    const mo = new MutationObserver(paint);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-nexus-theme'] });
    return () => {
      ro.disconnect();
      mo.disconnect();
    };
  }, [paint]);

  const point = (e: React.PointerEvent) => {
    const r = canvas.current?.getBoundingClientRect();
    const log = coreLog();
    if (!r || !log.length) return;
    const y = e.clientY - r.top;
    const core = Array.from({ length: n }, (_, i) => i).findIndex((i) => y >= top(i) && y < top(i) + ROW);
    const t = log[log.length - 1].t - (1 - (e.clientX - r.left) / r.width) * SPAN;
    const at = log.find((m) => m.t >= t);
    if (core < 0 || !at || t < log[0].t - 1500) return setTip(null);
    setTip({ core, pct: at.v[core], t: at.t, x: e.clientX - r.left, y: top(core) });
  };

  return (
    <div className="pc-heat" ref={box} data-testid="analyzer-core-heat" role="img" aria-label={`Load of ${n} threads over the last two minutes`}>
      <div className="pc-heat-names" style={{ width: LABELS }} aria-hidden="true">
        <span style={{ top: 0 }}>{gapAt > 0 ? 'Fast' : 'Cores'}</span>
        {gapAt > 0 && <span style={{ top: top(gapAt) }}>Economical</span>}
      </div>
      <canvas ref={canvas} style={{ height, marginLeft: LABELS }} onPointerMove={point} onPointerLeave={() => setTip(null)} />
      <div className="pc-heat-time" style={{ marginLeft: LABELS }} aria-hidden="true">
        <span>2 min ago</span>
        <span>now</span>
      </div>
      {tip && (
        <output className="pc-heat-tip" style={{ left: LABELS + tip.x, top: tip.y }}>
          Core {tip.core + 1}, <strong>{Math.round(tip.pct)}%</strong>
          <small>{new Date(tip.t).toLocaleTimeString(LANG)}</small>
        </output>
      )}
    </div>
  );
};
