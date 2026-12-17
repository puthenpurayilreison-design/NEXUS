import React, { useEffect, useRef } from 'react';
import type { Act } from './CreditsShow';
import { useFrameLoop } from './motionKit';

/* For computers without WebGL: the film of CreditsShow with fewer points.
   A few thousand points of light that belong to the whole film: they write the
   name, part into two streams, meet, and end as a quiet sky. */
const N = 3600;
const TAU = Math.PI * 2;
const at = (n: number) => { const s = Math.sin(n * 91.7 + 3.1) * 47453.5453; return s - Math.floor(s); };

/** Places on the letters of a word, measured by drawing it once. */
function wordPoints(word: string, w: number, h: number): Float32Array {
  const c = document.createElement('canvas');
  c.width = Math.round(w); c.height = Math.round(h);
  const x = c.getContext('2d', { willReadFrequently: true })!;
  const size = Math.min(w * 0.19, h * 0.3);
  x.font = `800 ${size}px 'Inter Variable', 'Segoe UI', system-ui, sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle';
  (x as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${size * 0.12}px`;
  x.fillText(word, w / 2 + size * 0.06, h * 0.46);
  const d = x.getImageData(0, 0, c.width, c.height).data; const hits: number[] = [];
  for (let py = 0; py < c.height; py += 2) for (let px = 0; px < c.width; px += 2) if (d[(py * c.width + px) * 4 + 3] > 120) hits.push(px, py);
  const out = new Float32Array(N * 2); const n = hits.length / 2;
  for (let i = 0; i < N; i++) { const k = n ? Math.floor(at(i + 0.5) * n) * 2 : 0; out[i * 2] = n ? hits[k] + at(i) * 2 : w / 2; out[i * 2 + 1] = n ? hits[k + 1] + at(i + 9) * 2 : h / 2; }
  return out;
}

export const CreditsDots: React.FC<{ act: Act; gold: boolean }> = ({ act, gold }) => {
  const canvas = useRef<HTMLCanvasElement>(null);
  const s = useRef({ x: new Float32Array(N), y: new Float32Array(N), vx: new Float32Array(N), vy: new Float32Array(N), word: null as Float32Array | null, w: 0, h: 0, act: 'name' as Act, since: 0, last: 0, met: false });
  const want = useRef(act);
  want.current = act;
  useEffect(() => { s.current.since = 0; }, []);
  useFrameLoop(
    canvas,
    (now) => {
      const el = canvas.current; const c = el?.getContext('2d'); const q = s.current; if (!el || !c) return;
      const w = el.clientWidth, h = el.clientHeight; if (!w || !h) return; const d = Math.min(1.5, window.devicePixelRatio || 1);
      if (q.w !== w || q.h !== h) {
        el.width = Math.round(w * d); el.height = Math.round(h * d); q.word = wordPoints('NEXUS', w, h);
        if (!q.w) for (let i = 0; i < N; i++) { const a = at(i) * TAU, r = Math.max(w, h) * (0.5 + at(i + 5) * 0.5); q.x[i] = w / 2 + Math.cos(a) * r; q.y[i] = h / 2 + Math.sin(a) * r; }
        q.w = w; q.h = h;
      }
      if (!q.since || q.act !== want.current) { q.act = want.current; q.since = now; q.met = false; }
      const t = (now - q.since) / 1000; const dt = Math.min(0.034, q.last ? (now - q.last) / 1000 : 0.016); q.last = now; const cx = w / 2, cy = h * (q.act === 'cast' ? 0.25 : 0.42);
      if (q.act === 'pair' && t > 1.5 && !q.met) { q.met = true; for (let i = 0; i < N; i++) { const a = at(i + 77) * TAU, f = 260 + at(i + 31) * 900; q.vx[i] += Math.cos(a) * f; q.vy[i] += Math.sin(a) * f; } }
      c.setTransform(d, 0, 0, d, 0, 0); c.globalCompositeOperation = 'source-over'; c.clearRect(0, 0, w, h); c.globalCompositeOperation = 'lighter';
      const wide = Math.min(w * 0.3, 270), tall = Math.min(h * 0.2, 92);
      for (let i = 0; i < N; i++) {
        const left = i % 2 === 0; const a = at(i) * TAU, b = at(i + 1000); let tx: number, ty: number, pull = 34, drag = 7.5, alpha = 0.85, big = 0;
        if (q.act === 'name') {
          const late = at(i + 3) * 0.7; pull = t < late ? 3 : 40; tx = q.word![i * 2] + Math.sin(now * 0.0012 + i) * 0.8; ty = q.word![i * 2 + 1] + Math.cos(now * 0.0011 + i) * 0.8; alpha = 1.15; big = 0.9 + 0.5 * Math.sin(now * 0.002 - q.word![i * 2] * 0.012);
        } else if (q.act === 'pair' && t < 1.5) {
          // Two clouds around the two marks, coming nearer.
          const near = Math.min(1, t / 1.5) ** 2; const ox = cx + (left ? -1 : 1) * Math.min(w * 0.27, 250) * (1 - near * 0.5); const r = 50 + b * 62; const u = a + now * 0.0016 * (left ? 1 : -1); tx = ox + Math.cos(u) * r; ty = cy + Math.sin(u) * r * 0.9; pull = 26;
        } else if (q.act === 'pair') {
          // One endless path for both.
          const u = a + now * 0.00058 * (0.8 + b * 0.5); const k = 1 + Math.sin(u) ** 2; const off = (b - 0.5) * 26; tx = cx + (Math.cos(u) / k) * wide * 1.28 + off * 0.4; ty = cy + ((Math.sin(u) * Math.cos(u)) / k) * tall * 2.2 + off; pull = t < 2.1 ? 3 : 17; drag = t < 2.1 ? 2.4 : 6; alpha = 0.78;
        } else {
          tx = (((at(i + 21) + now * 0.0000065 * (0.4 + b)) % 1) * 1.1 - 0.05) * w; ty = (at(i + 55) * 1.04 - 0.02) * h + Math.sin(now * 0.0005 + i) * 10; pull = 4.4; drag = 3.6; alpha = 0.1 + 0.32 * (0.5 + 0.5 * Math.sin(now * 0.0013 + i * 1.7)) * b;
        }
        q.vx[i] += ((tx - q.x[i]) * pull - q.vx[i] * drag) * dt; q.vy[i] += ((ty - q.y[i]) * pull - q.vy[i] * drag) * dt; q.x[i] += q.vx[i] * dt; q.y[i] += q.vy[i] * dt;
        const v = Math.min(1, Math.hypot(q.vx[i], q.vy[i]) / 900); const size = 1.1 + b * 1.1 + v * 1.4 + big;
        c.globalAlpha = Math.min(1, alpha * (0.45 + 0.55 * b) + v * 0.15);
        c.fillStyle = gold ? (left ? '#e9c877' : '#b98a34') : left ? (b > 0.5 ? '#7cc7ff' : '#3f7dff') : b > 0.5 ? '#ffb48a' : '#c58bff';
        c.fillRect(q.x[i] - size / 2, q.y[i] - size / 2, size, size);
      }
    },
    { fps: 60 }
  );
  return <canvas ref={canvas} className="cr-sky" aria-hidden="true" />;
};
