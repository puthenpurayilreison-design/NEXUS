/**
 * Living Art — Lifeforms (r40 hyperdetail edition).
 *
 * Two original bioluminescent organisms with distinct personalities.
 * LUMEN SERPENT: a 22-segment chain with scale plates, a traveling bio-pulse
 * wave, alternating glow spots, a dorsal fin ribbon, blinking eyes with glint
 * and whiskers. AURELIA BLOOM: a respiring polyp with a breathing membrane,
 * a crown of individually waving cilia, expanding inner rings, iridescent rim
 * and orbiting spores. Plankton motes drift through both habitats.
 */
import type { LaScene, LaSceneId, LaFrameState } from '../laTypes';
import { TAU, clamp, mulberry32, noise1, rgba, hsla, stampGlow, paintBackdrop, particleBudget } from '../laUtils';

export const SEGMENTS = 22;
const CILIA = 14;
const BLOOM_RINGS = 3;

interface Mote { x: number; y: number; z: number; r: number; ph: number; sp: number }
interface Spore { a: number; rr: number; sp: number; r: number; ph: number }
interface Serpent {
  pts: { x: number; y: number }[];
  heading: number;
  hueShift: number;
  blink: number;
}

export class LifeformsScene implements LaScene {
  readonly id: LaSceneId = 'lifeforms';
  private serpent: Serpent | null = null;
  private spores: Spore[] = [];
  private motes: Mote[] = [];
  private t = 0;
  private segDist = 10;
  private maxR = 12;
  private bloom = { x: 0, y: 0, R: 40 };

  init(s: LaFrameState): void {
    this.t = 0;
    this.rebuild(s);
  }

  resize(s: LaFrameState): void {
    this.rebuild(s);
  }

  private rebuild(s: LaFrameState): void {
    const { w, h } = s;
    const rnd = mulberry32(0x11fe2a); // same picture at every size
    this.segDist = clamp(Math.min(w, h) * 0.026, 8, 14);
    this.maxR = clamp(Math.min(w, h) * 0.032, 9, 16);
    if (!this.serpent) {
      const pts: { x: number; y: number }[] = [];
      const hx = w * 0.34;
      const hy = h * 0.44;
      for (let i = 0; i < SEGMENTS; i++) pts.push({ x: hx - i * this.segDist, y: hy });
      this.serpent = { pts, heading: 0, hueShift: 0, blink: 0 };
    } else {
      const p0 = this.serpent.pts[0];
      p0.x = clamp(p0.x, w * 0.12, w * 0.55);
      p0.y = clamp(p0.y, h * 0.15, h * 0.85);
    }
    this.bloom = { x: w * 0.72, y: h * 0.56, R: clamp(Math.min(w, h) * 0.14, 26, 64) };
    this.spores.length = 0;
    const sporeBudget = particleBudget(24, s.tier, s.intensity);
    for (let i = 0; i < sporeBudget; i++) {
      this.spores.push({
        a: rnd() * TAU,
        rr: this.bloom.R * (0.5 + rnd() * 1.5),
        sp: (0.2 + rnd() * 0.5) * (rnd() > 0.5 ? 1 : -1),
        r: 0.8 + rnd() * 1.8,
        ph: rnd() * TAU,
      });
    }
    this.motes.length = 0;
    const budget = particleBudget(34, s.tier, s.intensity);
    for (let i = 0; i < budget; i++) {
      this.motes.push({
        x: rnd() * w,
        y: rnd() * h,
        z: 0.3 + rnd() * 0.7,
        r: 0.6 + rnd() * 1.5,
        ph: rnd() * TAU,
        sp: (rnd() - 0.5) * 0.6,
      });
    }
  }

  click(x: number, y: number, _s: LaFrameState): void {
    if (!this.serpent) return;
    // both creatures flinch away from the touch
    const h0 = this.serpent.pts[0];
    const d = Math.hypot(h0.x - x, h0.y - y);
    if (d < 160) this.serpent.heading = Math.atan2(h0.y - y, h0.x - x);
    this.startle = 1;
  }

  private startle = 0;

  frame(s: LaFrameState): void {
    const { g, w, h, dt, theme } = s;
    this.t += dt;
    const t = this.t;
    this.startle = Math.max(0, this.startle - dt * 1.4);
    const alphaK = theme.appearance === 'dark' ? 1 : 0.9;

    paintBackdrop(g, w, h, theme, 0.52, 0.10);

    // plankton motes
    for (const m of this.motes) {
      m.y += m.sp * dt * 4;
      m.x += Math.sin(t * 0.5 + m.ph) * 2.2 * dt;
      if (m.y > h + 4) m.y = -4;
      if (m.y < -4) m.y = h + 4;
      const a = (0.16 + 0.34 * m.z) * (0.6 + 0.4 * Math.sin(t * 2 + m.ph)) * alphaK;
      g.fillStyle = rgba({ r: 190, g: 226, b: 255 }, a);
      g.beginPath();
      g.arc(m.x, m.y, m.r * m.z, 0, TAU);
      g.fill();
    }

    if (this.serpent) this.drawSerpent(g, w, h, dt, alphaK);
    this.drawBloom(g, dt, alphaK);
  }

  private drawSerpent(g: CanvasRenderingContext2D, w: number, h: number, dt: number, alphaK: number): void {
    const ser = this.serpent!;
    const t = this.t;
    const pts = ser.pts;
    const head = pts[0];

    // wander steering — smooth noise heading + soft boundary steering
    const desired = noise1(t * 0.14 + 3.7) * 2.3;
    ser.heading += (desired - ser.heading) * dt * 0.6;
    const margin = Math.min(w, h) * 0.16;
    if (head.x < margin || head.x > w * 0.55 || head.y < margin || head.y > h - margin) {
      ser.heading = lerpAngleTo(ser.heading, Math.atan2(h * 0.45 - head.y, w * 0.34 - head.x), dt * 2.2);
    }
    const speed = 44 + this.startle * 60;
    head.x += Math.cos(ser.heading) * speed * dt;
    head.y += Math.sin(ser.heading) * speed * dt;
    head.x = clamp(head.x, 14, w * 0.62);
    head.y = clamp(head.y, 14, h - 14);

    // chain follow with organic sway
    for (let k = 1; k < pts.length; k++) {
      const q = pts[k - 1];
      const p = pts[k];
      let dx = p.x - q.x;
      let dy = p.y - q.y;
      const sway = Math.sin(t * 1.5 + k * 0.42) * 0.5;
      dx += Math.sin(t * 1.2 + k * 0.3) * sway * 1.6;
      dy += Math.cos(t * 1.0 + k * 0.34) * sway * 1.6;
      const d = Math.hypot(dx, dy) || 1;
      p.x = q.x + (dx / d) * this.segDist;
      p.y = q.y + (dy / d) * this.segDist;
    }

    // aura under the body
    stampGlow(g, '#3ee6c8', head.x, head.y, this.maxR * 6, (0.10 + 0.05 * Math.sin(t * 0.9)) * alphaK);

    // body tail → head
    const n = pts.length;
    for (let i = n - 1; i >= 0; i--) {
      const p = pts[i];
      const u = i / (n - 1);
      const prof = 0.32 + 0.68 * Math.pow(Math.sin((1 - u) * Math.PI), 0.75);
      const pw = Math.sin(t * 2.3 - i * 0.55);
      const rr = this.maxR * prof * (1 + 0.10 * pw);
      const hue = 164 + 38 * Math.sin(i * 0.32 + t * 0.4) + ser.hueShift;
      g.fillStyle = hsla(hue, 70, 50, 0.92 * alphaK);
      g.beginPath();
      g.arc(p.x, p.y, rr, 0, TAU);
      g.fill();
      // scale plate rim
      g.strokeStyle = hsla(hue, 72, 28, 0.55 * alphaK);
      g.lineWidth = 1.2;
      g.beginPath();
      g.arc(p.x, p.y, rr * 0.8, Math.PI * (0.15 + pw * 0.1), Math.PI * (1.05 + pw * 0.1));
      g.stroke();
      // alternating bioluminescent spots with the traveling pulse
      if (i % 3 === 0) {
        const color = (i / 3) % 2 === 0 ? '#7ff3ff' : '#b48cff';
        stampGlow(g, color, p.x, p.y, rr * 1.7, (0.30 + 0.38 * Math.sin(t * 2.5 - i * 0.62)) * alphaK);
      }
    }

    // dorsal fin ribbon
    g.strokeStyle = hsla(190, 82, 62, 0.35 * alphaK);
    g.lineWidth = Math.max(1.5, this.maxR * 0.24);
    g.beginPath();
    for (let i = 0; i < n; i++) {
      const p = pts[i];
      const q = pts[Math.min(i + 1, n - 1)];
      const ang = Math.atan2(q.y - p.y, q.x - p.x) + Math.PI / 2;
      const off = this.maxR * (0.5 + 0.5 * Math.sin(i / (n - 1) * Math.PI)) + Math.sin(t * 2 - i * 0.5) * 2;
      const fx = p.x + Math.cos(ang) * off;
      const fy = p.y + Math.sin(ang) * off;
      if (i === 0) g.moveTo(fx, fy);
      else g.lineTo(fx, fy);
    }
    g.stroke();

    // head details — eyes with blink + glint, whiskers
    const blinkPhase = t % 4.2;
    const blink = blinkPhase < 0.14 ? 0.12 : 1;
    const hx = head.x;
    const hy = head.y;
    for (const side of [1, -1]) {
      const perp = ser.heading + Math.PI / 2;
      const ex = hx + Math.cos(perp) * side * this.maxR * 0.5 + Math.cos(ser.heading) * this.maxR * 0.35;
      const ey = hy + Math.sin(perp) * side * this.maxR * 0.5 + Math.sin(ser.heading) * this.maxR * 0.35;
      g.save();
      g.translate(ex, ey);
      g.scale(1, blink);
      g.fillStyle = `rgba(235,250,255,${0.9 * alphaK})`;
      g.beginPath();
      g.arc(0, 0, this.maxR * 0.20, 0, TAU);
      g.fill();
      g.fillStyle = 'rgba(10,18,30,0.95)';
      g.beginPath();
      g.arc(Math.cos(ser.heading) * this.maxR * 0.05, Math.sin(ser.heading) * this.maxR * 0.05, this.maxR * 0.10, 0, TAU);
      g.fill();
      g.fillStyle = `rgba(255,255,255,${0.9 * alphaK})`;
      g.beginPath();
      g.arc(-this.maxR * 0.05, -this.maxR * 0.06, this.maxR * 0.045, 0, TAU);
      g.fill();
      g.restore();
      // whiskers
      g.strokeStyle = `rgba(120,230,220,${0.4 * alphaK})`;
      g.lineWidth = 1;
      const wig = Math.sin(t * 2.8 + side) * this.maxR * 0.2;
      g.beginPath();
      g.moveTo(hx + Math.cos(ser.heading + side * 0.5) * this.maxR * 0.7, hy + Math.sin(ser.heading + side * 0.5) * this.maxR * 0.7);
      g.quadraticCurveTo(
        hx + Math.cos(ser.heading + side * 0.9) * this.maxR * 1.4 + wig,
        hy + Math.sin(ser.heading + side * 0.9) * this.maxR * 1.4,
        hx + Math.cos(ser.heading + side * 1.15) * this.maxR * 1.9 + wig,
        hy + Math.sin(ser.heading + side * 1.15) * this.maxR * 1.9
      );
      g.stroke();
    }
  }

  private drawBloom(g: CanvasRenderingContext2D, dt: number, alphaK: number): void {
    const t = this.t;
    const bx = this.bloom.x + Math.sin(t * 0.09) * 14;
    const by = this.bloom.y + Math.cos(t * 0.07) * 10;
    const R = this.bloom.R;
    const breathe = 0.5 + 0.5 * Math.sin(t * 0.9);
    const memR = R * (0.94 + 0.10 * breathe);

    // aura
    stampGlow(g, '#c78bff', bx, by, R * 2.6, (0.10 + 0.06 * breathe) * alphaK);

    // breathing membrane with iridescent rim
    const mem = g.createRadialGradient(bx, by, R * 0.1, bx, by, memR);
    mem.addColorStop(0, hsla(212 + 30 * Math.sin(t * 0.22), 74, 62, 0.30 * alphaK));
    mem.addColorStop(0.7, hsla(258 + 30 * Math.sin(t * 0.18), 70, 60, 0.20 * alphaK));
    mem.addColorStop(1, hsla(285, 70, 60, 0.02 * alphaK));
    g.fillStyle = mem;
    g.beginPath();
    g.arc(bx, by, memR, 0, TAU);
    g.fill();
    g.strokeStyle = hsla(268 + 40 * Math.sin(t * 0.3), 78, 64, 0.5 * alphaK);
    g.lineWidth = 1.6;
    g.beginPath();
    g.arc(bx, by, memR, 0, TAU);
    g.stroke();

    // crown of cilia — each strand waves independently
    for (let i = 0; i < CILIA; i++) {
      const a = (i / CILIA) * TAU + Math.sin(t * 0.4 + i) * 0.06;
      const wave = Math.sin(t * 1.6 + i * 1.05);
      const base = memR * 0.94;
      const len = R * (0.42 + 0.16 * wave);
      const x0 = bx + Math.cos(a) * base;
      const y0 = by + Math.sin(a) * base;
      const cx1 = bx + Math.cos(a) * (base + len * 0.55) + Math.cos(a + Math.PI / 2) * wave * len * 0.3;
      const cy1 = by + Math.sin(a) * (base + len * 0.55) + Math.sin(a + Math.PI / 2) * wave * len * 0.3;
      const x1 = bx + Math.cos(a + wave * 0.14) * (base + len);
      const y1 = by + Math.sin(a + wave * 0.14) * (base + len);
      g.strokeStyle = hsla(285 + 25 * Math.sin(i * 0.7 + t * 0.5), 72, 66, 0.52 * alphaK);
      g.lineWidth = 1.6;
      g.beginPath();
      g.moveTo(x0, y0);
      g.quadraticCurveTo(cx1, cy1, x1, y1);
      g.stroke();
      stampGlow(g, '#d9a6ff', x1, y1, R * 0.10, (0.30 + 0.30 * Math.sin(t * 2.2 + i * 0.8)) * alphaK);
    }

    // expanding inner rings
    for (let i = 0; i < BLOOM_RINGS; i++) {
      const q = (t * 0.42 + i / BLOOM_RINGS) % 1;
      const rr = R * (0.18 + q * 0.72);
      g.strokeStyle = hsla(280, 76, 68, (1 - q) * 0.34 * alphaK);
      g.lineWidth = 1.4;
      g.beginPath();
      g.arc(bx, by, rr, 0, TAU);
      g.stroke();
    }

    // nucleus
    stampGlow(g, '#f1e3ff', bx, by, R * 0.34, (0.55 + 0.30 * breathe) * alphaK);
    stampGlow(g, '#b48cff', bx, by, R * 0.6, 0.28 * alphaK);

    // orbiting spores
    for (const sp of this.spores) {
      sp.a += sp.sp * dt;
      const wob = Math.sin(t * 0.6 + sp.ph) * R * 0.16;
      const x = bx + Math.cos(sp.a) * (sp.rr + wob);
      const y = by + Math.sin(sp.a) * (sp.rr + wob) * 0.82;
      const tw = 0.6 + 0.4 * Math.sin(t * 2.4 + sp.ph);
      stampGlow(g, '#d9a6ff', x, y, sp.r * 2.6, 0.4 * tw * alphaK);
      g.fillStyle = rgba({ r: 226, g: 198, b: 255 }, 0.85 * tw * alphaK);
      g.beginPath();
      g.arc(x, y, sp.r, 0, TAU);
      g.fill();
    }
  }

  particleCount(): number {
    return this.motes.length + this.spores.length + SEGMENTS;
  }

  dispose(): void {
    this.serpent = null;
    this.spores.length = 0;
    this.motes.length = 0;
  }
}

function lerpAngleTo(a: number, b: number, t: number): number {
  let d = (b - a) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return a + d * clamp(t, 0, 1);
}
