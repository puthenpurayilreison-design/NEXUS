import React, { useEffect, useRef } from 'react';
import { isMotionDisabled } from '../../utils/motion';
import { Pacer } from '../../utils/pace';

/** Dust drawn into the middle for as long as files are really being taken away. */
const Vortex: React.FC = () => {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const el = canvas.current, g = el?.getContext('2d');
    if (!el || !g || isMotionDisabled()) return undefined;
    const S = 300, d = Math.min(1.5, window.devicePixelRatio || 1);
    el.width = el.height = S * d;
    const ink = getComputedStyle(el).color;
    const bits = Array.from({ length: 130 }, () => ({ r: 20 + Math.random() * 100, a: Math.random() * 6.283, v: 0.7 + Math.random() * 0.6, s: 0.7 + Math.random() * 1.3 }));
    const pacer = new Pacer();
    let raf = 0, last = performance.now();
    const step = (now: number): void => {
      raf = requestAnimationFrame(step);
      if (!pacer.turn(now)) return;
      const from = performance.now(), dt = Math.min(0.05, Math.max(0, now - last) / 1000);
      last = now;
      g.setTransform(d, 0, 0, d, (S * d) / 2, (S * d) / 2);
      g.clearRect(-S / 2, -S / 2, S, S);
      g.strokeStyle = ink;
      g.lineCap = 'round';
      for (const b of bits) {
        const turn = (56 / (b.r + 16)) * b.v;
        b.a += turn * dt * 2;
        b.r -= (16 + 460 / (b.r + 12)) * b.v * dt;
        if (b.r < 46) Object.assign(b, { r: 112 + Math.random() * 8, a: Math.random() * 6.283 });
        g.globalAlpha = Math.min(1, (120 - b.r) / 22) * Math.min(1, (b.r - 46) / 24) * 0.75;
        g.lineWidth = b.s;
        g.beginPath();
        g.arc(0, 0, b.r, b.a - turn * 0.09, b.a);
        g.stroke();
      }
      pacer.drew(performance.now() - from, null);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, []);
  return <canvas ref={canvas} className="cl-vortex" aria-hidden="true" />;
};

const R = 124;
const C = 2 * Math.PI * R;
const TICKS = Array.from({ length: 72 }, (_, i) => i);

export interface Slice {
  id: string;
  value: number;
  /** The part of it that is chosen. */
  chosen: number;
  color: string;
}

/**
 * What was found, as one ring. The chosen part of every slice is a broad band,
 * the rest a thin line, so the ring answers each tick in the list below it. While the
 * engine looks, an arm sweeps over the empty scale.
 */
export const Ring: React.FC<{ slices: Slice[]; looking: boolean; progress?: number | null; children: React.ReactNode }> = ({ slices, looking, progress = null, children }) => {
  const sum = slices.reduce((s, x) => s + x.value, 0);
  const gap = slices.filter((s) => s.value > 0).length > 1 ? 5 : 0;
  let at = 0;
  return (
    <div className="cl-ring" data-looking={looking}>
      <svg viewBox="0 0 300 300" aria-hidden="true">
        <g className="cl-ticks">
          {TICKS.map((i) => (
            <line key={i} x1="150" x2="150" y1="5" y2={i % 6 ? 9 : 13} transform={`rotate(${i * 5} 150 150)`} />
          ))}
        </g>
        <circle cx="150" cy="150" r={R} className="cl-track" />
        {progress !== null ? (
          <circle cx="150" cy="150" r={R} className="cl-slice" stroke="var(--nexus-accent)" strokeLinecap="round" strokeDasharray={`${(C * Math.min(100, progress)) / 100} ${C}`} transform="rotate(-90 150 150)" />
        ) : (
          !looking &&
          sum > 0 &&
          slices.map((s) => {
            const len = Math.max(0, (s.value / sum) * C - gap);
            const start = at;
            at += (s.value / sum) * C;
            const lit = s.value ? len * Math.min(1, s.chosen / s.value) : 0;
            return (
              <g key={s.id} transform="rotate(-90 150 150)">
                <circle cx="150" cy="150" r={R} className="cl-slice" data-found="true" stroke={s.color} strokeDasharray={`${len} ${C}`} strokeDashoffset={-start} />
                <circle cx="150" cy="150" r={R} className="cl-slice" stroke={s.color} strokeDasharray={`${lit} ${C}`} strokeDashoffset={-start} />
              </g>
            );
          })
        )}
      </svg>
      {looking && <i className="cl-arm" />}
      {progress !== null && <Vortex />}
      <div className="cl-ring-in">{children}</div>
    </div>
  );
};
