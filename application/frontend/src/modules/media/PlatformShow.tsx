import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { SupportedPlatformLogoId } from '../../utils/platformDetect';
import { useFrameLoop } from '../../components/motionKit';
import { open3d, type Stage3d, type WorldId } from './stage3d';

/* One world per platform, drawn behind the link. The logo lands after
   LANDING seconds and sets it in motion; then it calms down and goes on
   quietly. Everything is drawn: no picture is loaded and nothing here says
   anything about the link. */
export const LANDING = 0.44;
export type ShowId = SupportedPlatformLogoId | 'site' | 'idle';

interface View { c: CanvasRenderingContext2D; w: number; h: number; x: number; y: number; light: boolean; gold: boolean }
type Scene = (v: View, t: number, busy: number) => void;

const TAU = Math.PI * 2;
const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const out = (v: number) => 1 - (1 - clamp(v)) ** 3;
/** The same "random" number for the same place, so a scene never jumps. */
const at = (n: number) => { const s = Math.sin(n * 127.1 + 11.7) * 43758.5453; return s - Math.floor(s); };
const round = (c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) => { c.beginPath(); c.roundRect(x, y, w, h, r); };
/** Fast at the landing, calm afterwards. `busy` is added while a link is read. */
const travel = (t: number, push: number, calm: number, busy: number) => push * (1 - Math.exp(-2.4 * t)) + calm * t + busy;

/* YouTube: a corridor of videos. */
const youtube: Scene = ({ c, w, h, x, y, light }, t, busy) => {
  const way = travel(t, 4.6, 0.26, busy * 1.5); const deep = 8; const f = h * 0.62;
  const cards: { z: number; s: number; r: number; n: number }[] = [];
  for (let s = -1; s <= 1; s += 2) for (let r = -1; r <= 1; r++) for (let k = 0; k < 8; k++) {
    const n = k + (r + 1) * 8 + (s + 1) * 12; const z = ((((k + (r & 1) * 0.5) * (deep / 8) - way) % deep) + deep) % deep + 0.55;
    cards.push({ z, s, r, n });
  }
  cards.sort((a, b) => b.z - a.z);
  const p = (X: number, Y: number, Z: number): [number, number] => [x + (X / Z) * f * 1.5, y + (Y / Z) * f];
  for (const { z, s, r, n } of cards) {
    const show = clamp((deep - z) / 2.4) * clamp((z - 0.6) / 0.5) * out(t / 0.5); if (show <= 0.01) continue;
    const X = s * 1.55; const Y = r * 0.94; const a = p(X, Y - 0.38, z), b = p(X, Y - 0.38, z + 0.74), d = p(X, Y + 0.38, z + 0.74), e = p(X, Y + 0.38, z);
    const tint = at(n);
    c.globalAlpha = show * (light ? 0.62 : 0.8);
    c.beginPath(); c.moveTo(...a); c.lineTo(...b); c.lineTo(...d); c.lineTo(...e); c.closePath(); c.lineJoin = 'round';
    c.fillStyle = light ? `hsl(${355 + tint * 14} 70% ${88 - tint * 8}%)` : `hsl(${352 + tint * 16} ${46 + tint * 20}% ${12 + tint * 11}%)`; c.fill();
    c.lineWidth = 1.2; c.strokeStyle = light ? 'rgba(200,30,40,0.28)' : 'rgba(255,110,110,0.34)'; c.stroke();
    const m = p(X, Y, z + 0.37); const u = (f / (z + 0.37)) * 0.13;
    c.fillStyle = light ? 'rgba(200,24,32,0.75)' : 'rgba(255,255,255,0.8)'; c.beginPath(); c.moveTo(m[0] - u * 0.6, m[1] - u); c.lineTo(m[0] + u * 0.8, m[1]); c.lineTo(m[0] - u * 0.6, m[1] + u); c.closePath(); c.fill();
    const q = 0.2 + tint * 0.7; const l0 = s < 0 ? z : z + 0.74, l1 = s < 0 ? z + 0.74 * q : z + 0.74 * (1 - q); const g = p(X, Y + 0.35, l0), k2 = p(X, Y + 0.35, l1);
    c.strokeStyle = '#ff2d35'; c.lineWidth = clamp((f / z) * 0.035, 1, 5); c.beginPath(); c.moveTo(...g); c.lineTo(...k2); c.stroke();
  }
  // The line of a player runs once through the whole stage.
  const run = out(t / 0.95); if (run < 1) { c.globalAlpha = 1 - run * run; c.strokeStyle = '#ff2d35'; c.lineWidth = 3; c.beginPath(); c.moveTo(0, h - 1.5); c.lineTo(w * run, h - 1.5); c.stroke(); }
};

/* TikTok: the beat, seen twice, a little apart. */
const tiktok: Scene = ({ c, w, h, x, y, light }, t, busy) => {
  const step = 15; const n = Math.ceil(w / step / 2); const beat = ((t * 1.9 + busy * 2) % 1 + 1) % 1; const kick = Math.exp(-4.2 * beat); const first = Math.exp(-2.2 * t);
  const part = (dx: number, colour: string, alpha: number) => {
    c.fillStyle = colour;
    for (let i = -n; i <= n; i++) {
      const far = Math.abs(i) / n; const grow = out((t - far * 0.42) / 0.4); if (grow <= 0) continue;
      const wave = 0.5 + 0.5 * Math.sin(i * 0.62 + t * 2.1) * Math.cos(i * 0.23 - t * 1.3); const tall = h * grow * (0.07 + wave * (0.16 + kick * 0.2 * (1 - far * 0.5)) + first * 0.34 * (1 - far));
      c.globalAlpha = alpha * (0.35 + 0.65 * far);
      round(c, x + i * step - 3 + dx, h * 0.5 - tall, 6, tall * 2, 3); c.fill();
    }
  };
  const gap = 3 + kick * 4 + first * 22;
  c.globalCompositeOperation = light ? 'multiply' : 'lighter';
  part(-gap, light ? '#3fe0da' : '#14b8b3', 0.62); part(gap, light ? '#ff6f8b' : '#d61f45', 0.62);
  for (let k = 0; k < 3; k++) { const q = t / 0.9 - k * 0.16; if (q > 0 && q < 1) { const r = 46 + out(q) * w * 0.36; c.globalAlpha = (1 - q) * 0.75; c.lineWidth = 3 * (1 - q) + 0.5; c.strokeStyle = k % 2 ? '#fe2c55' : '#25f4ee'; c.beginPath(); c.arc(x + (k % 2 ? 5 : -5), y, r, 0, TAU); c.stroke(); } }
  c.globalCompositeOperation = 'source-over';
};

/* Instagram: an iris opens, then stories go round. */
const WARM = ['#feda75', '#fa7e1e', '#d62976', '#962fbf', '#4f5bd5'];
const heart = (c: CanvasRenderingContext2D, x: number, y: number, s: number) => { c.beginPath(); c.moveTo(x, y + s * 0.9); c.bezierCurveTo(x - s * 1.5, y - s * 0.1, x - s * 0.8, y - s * 1.1, x, y - s * 0.35); c.bezierCurveTo(x + s * 0.8, y - s * 1.1, x + s * 1.5, y - s * 0.1, x, y + s * 0.9); c.fill(); };
const instagram: Scene = ({ c, w, h, x, y, light }, t, busy) => {
  const open = t / 1.05;
  if (open < 1) {
    const r = 40 + out(open) * w * 0.62; c.save(); c.translate(x, y); c.rotate(-0.9 + out(open) * 1.3); c.globalAlpha = (1 - open) ** 1.4 * (light ? 0.42 : 0.6);
    for (let k = 0; k < 10; k++) { c.rotate(TAU / 10); c.fillStyle = WARM[k % 5]; c.beginPath(); c.moveTo(r * 0.16, 0); c.quadraticCurveTo(r * 0.7, -r * 0.34, r, r * 0.16); c.quadraticCurveTo(r * 0.5, r * 0.02, r * 0.16, 0); c.fill(); }
    c.restore();
  }
  const turn = travel(t, 1.5, 0.055, busy * 0.5);
  for (let i = 0; i < 13; i++) {
    const come = out((t - 0.1 - i * 0.045) / 0.7); if (come <= 0) continue;
    const lane = i % 3; const a = turn * (1 + lane * 0.14) * (lane === 1 ? -1 : 1) + (i / 13) * TAU; const rx = w * (0.28 + lane * 0.1) * come, ry = h * (0.36 + lane * 0.09) * come;
    const px = x + Math.cos(a) * rx, py = h * 0.5 + Math.sin(a) * ry; const size = (19 + at(i) * 19) * come; const depth = 0.55 + 0.45 * Math.sin(a);
    const g = c.createLinearGradient(px - size, py + size, px + size, py - size); WARM.forEach((k, j) => g.addColorStop(j / 4, k));
    c.globalAlpha = (0.3 + 0.55 * depth) * come; c.fillStyle = g; c.beginPath(); c.arc(px, py, size * 0.76, 0, TAU); c.globalAlpha *= 0.42; c.fill(); c.globalAlpha = (0.35 + 0.6 * depth) * come;
    c.strokeStyle = g; c.lineWidth = 2.4; c.lineCap = 'round'; const seen = ((t * 0.16 + busy * 0.3 + at(i + 40)) % 1); c.beginPath(); c.arc(px, py, size, -Math.PI / 2, -Math.PI / 2 + TAU * Math.max(0.04, seen)); c.stroke(); c.globalAlpha *= 0.28; c.beginPath(); c.arc(px, py, size, 0, TAU); c.stroke();
  }
  c.fillStyle = '#ff4f7b';
  for (let i = 0; i < 9; i++) { const q = t / 1.5 - i * 0.05; if (q <= 0 || q >= 1) continue; const s = at(i + 9) - 0.5; c.globalAlpha = Math.sin(q * Math.PI) * 0.85; heart(c, x + s * w * 0.5 * out(q * 1.4) + Math.sin(q * 7 + i) * 7, y + 30 - out(q) * h * (0.3 + at(i) * 0.35), 6 + at(i + 3) * 7); }
};

/* Facebook: people find each other. */
const facebook: Scene = ({ c, w, h, x, y, light }, t, busy) => {
  const many = Math.round(clamp(w / 26, 18, 40)); const p: { x: number; y: number; on: number; big: boolean }[] = [];
  for (let i = 0; i < many; i++) {
    const a = i * 2.39996; const r = Math.sqrt((i + 0.8) / many); const far = r; const on = out((t - far * 0.62) / 0.5);
    p.push({ x: x + (Math.cos(a) * w * 0.53 * r + Math.sin(t * 0.34 + i) * 9) * (0.35 + 0.65 * on), y: h * 0.48 + (Math.sin(a) * h * 0.56 * r + Math.cos(t * 0.29 + i * 1.7) * 8) * (0.35 + 0.65 * on), on, big: i % 4 === 1 });
  }
  const ink = light ? '29,98,220' : '110,168,255'; c.lineWidth = 1.2;
  for (let i = 0; i < many; i++) for (const j of [i + 5, i + 8]) {
    if (j >= many) continue; const a = p[i], b = p[j]; const on = Math.min(a.on, b.on); if (on <= 0.02) continue; const part = out((t - 0.2 - (i / many) * 0.5) / 0.55); if (part <= 0) continue;
    c.globalAlpha = on * (light ? 0.34 : 0.4); c.strokeStyle = `rgb(${ink})`; c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(a.x + (b.x - a.x) * part, a.y + (b.y - a.y) * part); c.stroke();
    if ((i * 7 + j) % 5 === 0) { const q = (t * 0.42 + busy * 1.2 + at(i + j)) % 1; c.globalAlpha = on * Math.sin(q * Math.PI); c.fillStyle = light ? '#1b5fd6' : '#dbeaff'; c.beginPath(); c.arc(a.x + (b.x - a.x) * q, a.y + (b.y - a.y) * q, 2.4, 0, TAU); c.fill(); }
  }
  for (const [i, q] of p.entries()) {
    if (q.on <= 0.02 || Math.hypot((q.x - x) / 190, (q.y - h * 0.42) / 92) < 1) continue; const r = (q.big ? 14 : 4 + at(i) * 3) * (q.on + 0.35 * Math.sin(Math.PI * q.on)); c.globalAlpha = q.on * 0.92; c.fillStyle = q.big ? (light ? '#2b74ea' : '#1f62d6') : `rgb(${ink})`; c.beginPath(); c.arc(q.x, q.y, r, 0, TAU); c.fill();
    if (q.big) { c.save(); c.clip(); c.fillStyle = 'rgba(255,255,255,0.9)'; c.beginPath(); c.arc(q.x, q.y - r * 0.22, r * 0.34, 0, TAU); c.fill(); c.beginPath(); c.arc(q.x, q.y + r * 0.92, r * 0.66, 0, TAU); c.fill(); c.restore(); }
  }
  for (let k = 0; k < 2; k++) { const q = t / 0.9 - k * 0.2; if (q > 0 && q < 1) { c.globalAlpha = (1 - q) * 0.6; c.strokeStyle = '#5b9bff'; c.lineWidth = 2; c.beginPath(); c.arc(x, y, 44 + out(q) * w * 0.4, 0, TAU); c.stroke(); } }
};

/* X: two cuts of light, then speed. */
const xcom: Scene = ({ c, w, h, x, y, light }, t, busy) => {
  const ink = light ? '15,20,30' : '240,245,255'; const way = travel(t, 3.2, 0.16, busy * 1.4); const tail = 0.055 + 0.62 * Math.exp(-2.1 * t) + (busy > 0 ? 0.05 : 0);
  c.lineCap = 'round';
  for (let i = 0; i < 150; i++) {
    const a = at(i) * TAU; const r = 0.12 + at(i + 300) * 0.95; const z = ((at(i + 600) * 2.4 - way) % 2.4 + 2.4) % 2.4 + 0.12; const z2 = z + tail; const X = Math.cos(a) * r * w * 0.42, Y = Math.sin(a) * r * h * 0.62;
    const px = x + X / z, py = y + Y / z; if (px < -40 || px > w + 40 || py < -40 || py > h + 40) continue;
    c.globalAlpha = clamp((2.5 - z) / 1.2) * out(t / 0.3) * (light ? 0.55 : 0.85); c.strokeStyle = `rgb(${ink})`; c.lineWidth = clamp(1.5 / z, 0.7, 3.2); c.beginPath(); c.moveTo(px, py); c.lineTo(x + X / z2, y + Y / z2 + 0.01); c.stroke();
  }
  for (const s of [-1, 1]) {
    const q = t - (s > 0 ? 0.09 : 0); if (q <= 0 || q > 1.1) continue; const head = out(q / 0.34), end = out((q - 0.16) / 0.6); const L = Math.hypot(w, h) * 0.62; const dx = 0.82 * s, dy = 0.57;
    const p = (k: number): [number, number] => [x + dx * L * (k * 2 - 1), y + dy * L * (k * 2 - 1)]; const a = p(end), b = p(head); const g = c.createLinearGradient(...a, ...b); g.addColorStop(0, `rgba(${ink},0)`); g.addColorStop(1, `rgba(${ink},1)`);
    c.globalAlpha = 1 - q / 1.1; c.strokeStyle = g; c.lineWidth = 7 * (1 - q / 1.1) + 1; c.beginPath(); c.moveTo(...a); c.lineTo(...b); c.stroke();
  }
};

/* Any other site: a globe that turns, with calls going out. */
const site: Scene = ({ c, w, h, x, y, light }, t, busy) => {
  const R = Math.min(w * 0.4, h * 0.82) * (0.7 + 0.3 * out(t / 0.8)); const turn = travel(t, 1.6, 0.14, busy * 0.8); const Y0 = y + h * 0.1; const ink = light ? '30,95,204' : '120,180,255';
  c.fillStyle = `rgb(${ink})`;
  for (let i = 0; i < 620; i++) {
    const v = 1 - (2 * (i + 0.5)) / 620; const r = Math.sqrt(1 - v * v); const a = i * 2.39996 + turn; const X = Math.cos(a) * r, Z = Math.sin(a) * r; const near = (Z + 1) / 2; const s = 0.7 + near * 1.5;
    c.globalAlpha = out(t / 0.6 - i / 1400) * (0.1 + near * 0.6); c.fillRect(x + X * R * 1.55, Y0 + v * R * 0.8, s, s);
  }
  c.lineWidth = 1.6; c.strokeStyle = `rgb(${ink})`;
  for (let i = 0; i < 6; i++) { const q = ((t * 0.3 + busy * 0.9 + i / 6) % 1); const a = i * 1.1 + turn * 0.4; const ex = x + Math.cos(a) * R * 1.5, ey = Y0 + Math.sin(a) * R * 0.5; const n = 18; c.globalAlpha = Math.sin(q * Math.PI) * 0.75 * out(t / 0.8); c.beginPath(); for (let k = 0; k <= n; k++) { const u = clamp(q * 1.4 - 0.4 + (k / n) * 0.4); const px = x + (ex - x) * u, py = y + (ey - y) * u - Math.sin(u * Math.PI) * 60; if (k) c.lineTo(px, py); else c.moveTo(px, py); } c.stroke(); }
};

/* Nothing typed yet: the light of every site runs down into the field. */
const IDLE = ['#ff2d35', '#25c9c4', '#d62976', '#2f7df6', '#8d99b3'];
const idle: Scene = ({ c, w, h, x, light }, t) => {
  const rest = 1 - 0.72 * clamp((t - 11) / 4); const top = h * 0.4, floor = h * 0.745;
  c.lineCap = 'round';
  for (let k = 0; k < 5; k++) for (let n = 0; n < 9; n++) {
    const i = k * 9 + n; const x0 = x + (k - 2) * 46; const spread = (at(i) - 0.5) * 2; const x1 = x + (k - 2) * w * 0.17 + spread * w * 0.15;
    const p = (u: number): [number, number] => { const v = 1 - u; const my = top + (floor - top) * 0.62; return [v * v * v * x0 + 3 * v * v * u * x0 + 3 * v * u * u * x1 + u * u * u * x1, v * v * v * top + 3 * v * v * u * my + 3 * v * u * u * (my - 26) + u * u * u * floor]; };
    const grow = out((t - k * 0.09 - n * 0.03) / 1.3); if (grow <= 0) continue;
    c.strokeStyle = IDLE[k]; c.lineWidth = 1; c.globalAlpha = (light ? 0.15 : 0.2) * (0.4 + 0.6 * at(i + 70)); // They come out below the words, not through them.
    c.beginPath(); c.moveTo(...p(0.46 * grow)); for (let s = 1; s <= 12; s++) c.lineTo(...p((0.46 + (s / 12) * 0.54) * grow)); c.stroke();
    // A bright piece travels along every thread, each in its own time.
    const q = (t * (0.2 + at(i + 20) * 0.16) + at(i + 40)) % 1; if (q > grow) continue; const tail = 0.1 + at(i + 9) * 0.07;
    for (let s = 0; s < 7; s++) { const a = Math.max(0, q - tail * (1 - s / 7)), b = Math.max(0, q - tail * (1 - (s + 1) / 7)); if (b <= 0.46) continue; c.globalAlpha = clamp((b - 0.46) / 0.16) * Math.sin(q * Math.PI) * ((s + 1) / 7) ** 2 * (light ? 0.72 : 0.9) * rest; c.lineWidth = 1 + (s / 6) * 1.7; c.beginPath(); c.moveTo(...p(a)); c.lineTo(...p(b)); c.stroke(); }
  }
};

const SCENES: Record<ShowId, Scene> = { idle, youtube, tiktok, instagram, facebook, x: xcom, site };

interface ShowProps { id: ShowId; reading: boolean; light: boolean; gold: boolean; quiet: boolean; delay?: number }

/** The world in three dimensions; the flat drawing above where the computer cannot keep up. */
export const PlatformShow: React.FC<ShowProps> = (p) => {
  const [flat, setFlat] = useState(false);
  const give = useCallback(() => setFlat(true), []);
  return p.id === 'idle' || flat ? <Flat {...p} /> : <Deep {...p} id={p.id} onSlow={give} />;
};

const Deep: React.FC<ShowProps & { id: WorldId; onSlow: () => void }> = ({ id, reading, light, quiet, delay = LANDING, onSlow }) => {
  const canvas = useRef<HTMLCanvasElement>(null);
  const stage = useRef<Stage3d | null>(null);
  const s = useRef({ start: 0, last: 0, sum: 0, rate: 0, x: 0, y: 0, on: 0, wx: 0, wy: 0, won: 0, moved: 0, slow: 0, seen: 0 });
  useLayoutEffect(() => { Object.assign(s.current, { start: performance.now() + delay * 1000, sum: 0, rate: 0, last: 0, slow: 0, seen: 0 }); }, [id, delay]);
  useEffect(() => {
    const el = canvas.current;
    if (!el) return undefined;
    stage.current = open3d(el);
    if (!stage.current) { onSlow(); return undefined; }
    const box = el.parentElement ?? el;
    const move = (e: PointerEvent) => { const r = el.getBoundingClientRect(); Object.assign(s.current, { wx: ((e.clientX - r.left) / r.width) * 2 - 1, wy: ((e.clientY - r.top) / r.height) * 2 - 1, won: 1, moved: performance.now() }); };
    const leave = () => Object.assign(s.current, { wx: 0, wy: 0, won: 0, moved: performance.now() });
    const lost = (e: Event) => { e.preventDefault(); onSlow(); };
    box.addEventListener('pointermove', move, { passive: true });
    box.addEventListener('pointerleave', leave);
    el.addEventListener('webglcontextlost', lost);
    return () => {
      box.removeEventListener('pointermove', move);
      box.removeEventListener('pointerleave', leave);
      el.removeEventListener('webglcontextlost', lost);
      stage.current?.end();
      stage.current = null;
    };
  }, [onSlow]);
  useFrameLoop(
    canvas,
    (now) => {
      const el = canvas.current;
      const q = s.current;
      if (!el || !stage.current || !el.clientWidth) return;
      const gap = q.last ? (now - q.last) / 1000 : 0;
      const dt = Math.min(0.05, gap);
      q.last = now;
      const t = (now - q.start) / 1000;
      if (t <= 0) return;
      // Twenty-five slow pictures in the first seconds: this computer is better off with the flat one.
      if (t < 5 && !document.hidden) { q.seen += 1; if (gap > 0.055) q.slow += 1; if (q.slow > 25 && q.slow > q.seen * 0.5) { onSlow(); return; } }
      q.rate += ((reading ? 1 : 0) - q.rate) * Math.min(1, dt * 4);
      q.sum += q.rate * dt;
      const k = 1 - Math.exp(-7 * dt);
      q.x += (q.wx - q.x) * k; q.y += (q.wy - q.y) * k; q.on += (q.won - q.on) * k;
      stage.current.draw({ id, w: el.clientWidth, h: el.clientHeight, dpr: Math.min(1.5, window.devicePixelRatio || 1), t, busy: q.sum, light, hand: { x: q.x, y: q.y, on: q.on } });
    },
    { fps: () => (reading || performance.now() - s.current.start < 6000 || performance.now() - s.current.moved < 2500 ? 60 : 30), enabled: !quiet }
  );
  return <canvas ref={canvas} className="md-show" data-quiet={quiet || undefined} aria-hidden="true" />;
};

const Flat: React.FC<ShowProps> = ({ id, reading, light, gold, quiet, delay = LANDING }) => {
  const canvas = useRef<HTMLCanvasElement>(null);
  const start = useRef(0);
  const busy = useRef({ sum: 0, rate: 0, last: 0 });
  useLayoutEffect(() => { start.current = performance.now() + delay * 1000; busy.current = { sum: 0, rate: 0, last: 0 }; }, [id, delay]);
  useFrameLoop(
    canvas,
    (now) => {
      const el = canvas.current; const c = el?.getContext('2d'); if (!el || !c) return;
      const w = el.clientWidth, h = el.clientHeight; if (!w || !h) return;
      const d = Math.min(1.5, window.devicePixelRatio || 1); if (el.width !== Math.round(w * d) || el.height !== Math.round(h * d)) { el.width = Math.round(w * d); el.height = Math.round(h * d); }
      const b = busy.current; const step = b.last ? Math.min(0.05, (now - b.last) / 1000) : 0; b.last = now; b.rate += ((reading ? 1 : 0) - b.rate) * Math.min(1, step * 4); b.sum += b.rate * step;
      c.setTransform(d, 0, 0, d, 0, 0); c.globalAlpha = 1; c.clearRect(0, 0, w, h);
      const t = (now - start.current) / 1000; if (t <= 0) return;
      c.save(); SCENES[id]({ c, w, h, x: w / 2, y: h * 0.31, light, gold }, t, b.sum); c.restore();
    },
    // After the landing the world only breathes; half the drawings are enough for that.
    { fps: () => (id === 'idle' ? (performance.now() - start.current < 16000 ? 30 : 0.5) : reading || performance.now() - start.current < 6000 ? 60 : 30), enabled: !quiet }
  );
  return <canvas ref={canvas} className="md-show" data-quiet={quiet || undefined} aria-hidden="true" />;
};
