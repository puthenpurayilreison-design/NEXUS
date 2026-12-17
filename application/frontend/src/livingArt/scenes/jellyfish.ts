/**
 * Living Art — Jellyfish (r40 hyperdetail edition).
 *
 * Bioluminescent deep-sea dancer: translucent bell with radial canals carrying
 * glowing pulse packets, specular highlight, scalloped margin with lappets,
 * caustic shimmer inside the mesoglea, twelve physically-swaying tentacle
 * chains with glow beads, ciliated oral arms, marine snow with depth parallax,
 * rising micro-bubbles and god-rays. Every cache is bounded and disposed.
 */
import type { LaScene, LaSceneId, LaFrameState } from '../laTypes';
import {
  TAU, lerp, mulberry32, rgba, hexToRgb, mixRgb, stampGlow, paintBackdrop, particleBudget,
} from '../laUtils';

const TENTACLES = 12;
const ARMS = 4;
const LAPPETS = 12;
const CANALS = 8;

interface Chain {
  ang: number;
  pts: { x: number; y: number }[];
  phase: number;
  sway: number;
  seg: number;
}
interface Mote { x: number; y: number; z: number; r: number; ph: number; sp: number }
interface Bub { x: number; y: number; r: number; vy: number; ph: number }
interface Spark { x: number; y: number; vx: number; vy: number; life: number; max: number; r: number }
interface Pulse { x: number; y: number; r: number; life: number; max: number }

export class JellyfishScene implements LaScene {
  readonly id: LaSceneId = 'jellyfish';
  private chains: Chain[] = [];
  private motes: Mote[] = [];
  private bubbles: Bub[] = [];
  private sparks: Spark[] = [];
  private pulses: Pulse[] = [];
  private t = 0;
  private cx = 0;
  private cy = 0;
  private R = 90;
  private startle = 0;
  private swim = 0;
  private dark = true;
  private accent = { r: 56, g: 189, b: 248 };

  init(s: LaFrameState): void {
    this.t = 0;
    this.rebuild(s);
  }

  resize(s: LaFrameState): void {
    this.rebuild(s);
  }

  private rebuild(s: LaFrameState): void {
    const { w, h } = s;
    this.cx = w * 0.5;
    this.cy = h * 0.42;
    this.R = Math.max(34, Math.min(w, h) * 0.165);
    this.accent = hexToRgb(s.theme.accentHex);
    this.dark = s.theme.appearance === 'dark';
    const rnd = mulberry32(0x4a3319); // same picture at every size
    this.chains.length = 0;
    for (let i = 0; i < TENTACLES; i++) {
      const u = i / (TENTACLES - 1);
      const ang = lerp(-1.25, 1.25, u);
      const n = 16;
      const pts: { x: number; y: number }[] = [];
      const ax = this.cx + Math.sin(ang) * this.R * 0.9;
      const ay = this.cy + this.R * 0.34;
      for (let k = 0; k < n; k++) pts.push({ x: ax, y: ay + k * this.R * 0.14 });
      this.chains.push({
        ang,
        pts,
        phase: rnd() * TAU,
        sway: 0.5 + rnd() * 0.9,
        seg: this.R * (0.11 + rnd() * 0.05),
      });
    }
    this.motes.length = 0;
    const budget = particleBudget(46, s.tier, s.intensity);
    for (let i = 0; i < budget; i++) {
      this.motes.push({
        x: rnd() * w,
        y: rnd() * h,
        z: 0.25 + rnd() * 0.75,
        r: 0.6 + rnd() * 1.7,
        ph: rnd() * TAU,
        sp: (0.2 + rnd() * 0.5) * (rnd() > 0.5 ? 1 : -1),
      });
    }
    this.bubbles.length = 0;
    this.pulses.length = 0;
    this.startle = 0;
  }

  click(x: number, y: number, _s: LaFrameState): void {
    this.startle = 1;
    this.pulses.push({ x, y, r: 4, life: 0.9, max: 0.9 });
    for (let i = 0; i < 10; i++) {
      const ang = (i / 10) * TAU + Math.random() * 0.5;
      const sp = 40 + Math.random() * 60;
      this.sparks.push({
        x, y,
        vx: Math.cos(ang) * sp,
        vy: Math.sin(ang) * sp - 14,
        life: 0.8 + Math.random() * 0.6,
        max: 1.4,
        r: 1.2 + Math.random() * 2.2,
      });
    }
    if (this.sparks.length > 90) this.sparks.splice(0, this.sparks.length - 90);
  }

  frame(s: LaFrameState): void {
    const { g, w, h, dt, theme } = s;
    this.t += dt;
    const t = this.t;
    const R = this.R;
    this.startle = Math.max(0, this.startle - dt * 1.6);

    paintBackdrop(g, w, h, theme, 0.52, 0.10);

    // slow independent drift — organic, never snaps
    const jx = this.cx + Math.sin(t * 0.10) * w * 0.045;
    const jy = this.cy + Math.sin(t * 0.073) * h * 0.035 + Math.sin(t * 0.31) * 3;
    const pulse = Math.sin((this.swim += dt * (2.6 + this.startle * 2.2)));
    const sq = pulse * pulse;
    const bw = R * (0.98 + 0.10 * pulse);
    const bh = R * (1.04 - 0.13 * pulse);
    const top = jy - bh * 0.95;
    const margY = jy + bh * 0.30;
    const left = jx - bw;
    const right = jx + bw;

    const glowC = mixRgb({ r: 57, g: 198, b: 255 }, this.accent, 0.22);
    const rimC = mixRgb({ r: 191, g: 234, b: 255 }, this.accent, 0.16);
    const alphaK = this.dark ? 1 : 0.9;

    // god-rays from above
    for (let i = 0; i < 3; i++) {
      const a = (0.05 + 0.04 * Math.sin(t * 0.4 + i * 2.1)) * alphaK;
      g.save();
      g.translate(jx + (i - 1) * R * 1.1, 0);
      g.rotate(-0.22 + i * 0.1);
      const lg = g.createLinearGradient(0, 0, 0, h);
      lg.addColorStop(0, rgba(rimC, a));
      lg.addColorStop(1, rgba(rimC, 0));
      g.fillStyle = lg;
      g.fillRect(-R * 0.22, 0, R * 0.44, h * 0.96);
      g.restore();
    }

    // marine snow — far layer
    this.drawSnow(g, t, dt, w, h, false);

    // tentacle chains — behind the bell
    g.save();
    for (const c of this.chains) {
      const ax = jx + Math.sin(c.ang) * bw * 0.92;
      const ay = jy + Math.cos(c.ang) * bh * 0.30 * (1 + 0.1 * pulse) + bh * 0.16;
      c.pts[0].x = ax;
      c.pts[0].y = ay;
      for (let k = 1; k < c.pts.length; k++) {
        const q = c.pts[k - 1];
        const p = c.pts[k];
        let dx = p.x - q.x;
        let dy = p.y - q.y;
        const sway = Math.sin(t * 1.6 + k * 0.4 + c.phase) * c.sway;
        dx += Math.sin(t * 1.1 + c.phase + k * 0.22) * sway * 2.4;
        dy += Math.cos(t * 0.9 + k * 0.3 + c.phase) * sway * 1.3;
        const d = Math.hypot(dx, dy) || 1;
        p.x = q.x + (dx / d) * c.seg;
        p.y = q.y + (dy / d) * c.seg;
      }
      // translucent tube + glow beads
      g.lineCap = 'round';
      for (let k = 1; k < c.pts.length; k++) {
        const f = k / c.pts.length;
        g.strokeStyle = rgba(glowC, (0.42 - f * 0.26) * alphaK);
        g.lineWidth = Math.max(0.8, 1.9 * (1 - f * 0.55));
        g.beginPath();
        g.moveTo(c.pts[k - 1].x, c.pts[k - 1].y);
        g.lineTo(c.pts[k].x, c.pts[k].y);
        g.stroke();
        if (k % 3 === 0) {
          stampGlow(g, '#8fe3ff', c.pts[k].x, c.pts[k].y, Math.max(1.6, R * 0.035 * (1 - f * 0.5)), (0.30 - f * 0.16) * alphaK);
        }
      }
      stampGlow(g, '#9fe9ff', c.pts[c.pts.length - 1].x, c.pts[c.pts.length - 1].y, R * 0.05, 0.28 * alphaK);
    }
    g.restore();

    // oral arms with cilia fringe
    for (let i = 0; i < ARMS; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const off = (0.12 + Math.floor(i / 2) * 0.16) * bw;
      const bx0 = jx + side * off;
      const by0 = jy + bh * 0.10;
      g.strokeStyle = rgba(rimC, 0.30 * alphaK);
      g.lineWidth = Math.max(1, R * 0.05);
      g.beginPath();
      g.moveTo(bx0, by0);
      const segs = 7;
      let px = bx0;
      let py = by0;
      for (let k = 1; k <= segs; k++) {
        px = bx0 + side * Math.sin(t * 1.15 + k * 0.85 + i * 1.7) * R * 0.10 * (k / segs);
        py = by0 + k * R * 0.15;
        g.lineTo(px, py);
      }
      g.stroke();
      // cilia
      g.lineWidth = 1;
      g.strokeStyle = rgba(rimC, 0.32 * alphaK);
      for (let k = 1; k <= segs; k++) {
        const cxp = bx0 + side * Math.sin(t * 1.15 + k * 0.85 + i * 1.7) * R * 0.10 * (k / segs);
        const cyp = by0 + k * R * 0.15;
        const wig = Math.sin(t * 3.1 + k * 1.2 + i) * R * 0.05;
        g.beginPath();
        g.moveTo(cxp, cyp);
        g.lineTo(cxp - side * R * 0.05 + wig, cyp + R * 0.05);
        g.stroke();
        g.beginPath();
        g.moveTo(cxp, cyp);
        g.lineTo(cxp + R * 0.04 + wig * 0.6, cyp + R * 0.05);
        g.stroke();
      }
      stampGlow(g, '#a5ecff', px, py, R * 0.06, 0.3 * alphaK);
    }

    // bell envelope with scalloped margin
    g.save();
    g.beginPath();
    g.moveTo(left, margY);
    g.bezierCurveTo(left - bw * 0.10, jy - bh * 0.45, jx - bw * 0.55, top, jx, top);
    g.bezierCurveTo(jx + bw * 0.55, top, right + bw * 0.10, jy - bh * 0.45, right, margY);
    for (let i = 0; i < LAPPETS; i++) {
      const u0 = i / LAPPETS;
      const u1 = (i + 1) / LAPPETS;
      const x0 = right + (left - right) * u0;
      const x1 = right + (left - right) * u1;
      const bump = Math.sin((u0 + 0.5) * Math.PI) * bh * 0.10;
      g.quadraticCurveTo((x0 + x1) / 2, margY + bump, x1, margY);
    }
    g.closePath();
    const bellGrad = g.createRadialGradient(jx, top + bh * 0.35, R * 0.1, jx, jy, bw * 1.25);
    bellGrad.addColorStop(0, rgba(rimC, 0.10 * alphaK));
    bellGrad.addColorStop(0.55, rgba(glowC, 0.16 * alphaK));
    bellGrad.addColorStop(1, rgba(glowC, 0.34 * alphaK));
    g.fillStyle = bellGrad;
    g.fill();
    g.strokeStyle = rgba(rimC, 0.5 * alphaK);
    g.lineWidth = 1.6;
    g.stroke();

    // inner mesoglea dome
    g.save();
    g.translate(jx, jy);
    g.scale(0.8, 0.76);
    g.translate(-jx, -jy);
    g.beginPath();
    g.moveTo(left, margY);
    g.bezierCurveTo(left - bw * 0.1, jy - bh * 0.45, jx - bw * 0.55, top, jx, top);
    g.bezierCurveTo(jx + bw * 0.55, top, right + bw * 0.1, jy - bh * 0.45, right, margY);
    g.quadraticCurveTo(jx, margY + bh * 0.16, left, margY);
    g.closePath();
    const inner = g.createRadialGradient(jx, top + bh * 0.3, R * 0.05, jx, jy, bw);
    inner.addColorStop(0, rgba({ r: 235, g: 250, b: 255 }, 0.10 * alphaK));
    inner.addColorStop(1, rgba(glowC, 0.05 * alphaK));
    g.fillStyle = inner;
    g.fill();
    g.restore();

    // radial canals + travelling pulse packets
    for (let i = 0; i < CANALS; i++) {
      const ang = lerp(-1.15, 1.15, i / (CANALS - 1));
      const ex = jx + Math.sin(ang) * bw * 0.86;
      const ey = margY - bh * 0.10 + Math.cos(ang) * bh * 0.14;
      const mx = (jx + ex) / 2 + Math.sin(ang) * bw * 0.10;
      const my = (top + ey) / 2 - bh * 0.05;
      g.strokeStyle = rgba(rimC, (0.24 + 0.22 * sq) * alphaK);
      g.lineWidth = 1.5;
      g.beginPath();
      g.moveTo(jx, top + bh * 0.10);
      g.quadraticCurveTo(mx, my, ex, ey);
      g.stroke();
      for (let k = 0; k < 2; k++) {
        const pp = (t * 0.33 + i * 0.137 + k * 0.5) % 1;
        const u = 1 - (1 - pp) * (1 - pp);
        const px = (1 - u) * (1 - u) * jx + 2 * (1 - u) * u * mx + u * u * ex;
        const py = (1 - u) * (1 - u) * (top + bh * 0.10) + 2 * (1 - u) * u * my + u * u * ey;
        stampGlow(g, '#bdf2ff', px, py, R * 0.075, (1 - pp) * 0.75 * alphaK);
      }
    }

    // caustic shimmer inside the bell
    g.save();
    g.beginPath();
    g.arc(jx, jy - bh * 0.12, bw * 0.86, 0, TAU);
    g.clip();
    g.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 3; i++) {
      const rr = bw * (0.42 + i * 0.16);
      const a0 = t * (0.5 + i * 0.23) + i * 2.1;
      g.strokeStyle = rgba(rimC, (0.05 + 0.05 * Math.sin(t * 1.7 + i * 1.9)) * alphaK);
      g.lineWidth = Math.max(2, R * 0.09);
      g.beginPath();
      g.arc(jx, jy - bh * 0.12, rr, a0, a0 + 1.1);
      g.stroke();
    }
    g.globalCompositeOperation = 'source-over';
    g.restore();

    // specular highlight + margin lappet tips
    g.strokeStyle = rgba({ r: 255, g: 255, b: 255 }, 0.30 * alphaK);
    g.lineWidth = 2.4;
    g.beginPath();
    g.arc(jx, jy - bh * 0.18, bw * 0.72, -2.6, -1.7);
    g.stroke();
    g.strokeStyle = rgba({ r: 255, g: 255, b: 255 }, 0.12 * alphaK);
    g.lineWidth = 5;
    g.beginPath();
    g.arc(jx, jy - bh * 0.18, bw * 0.72, -2.7, -1.6);
    g.stroke();
    for (let i = 0; i < LAPPETS; i++) {
      const u = (i + 0.5) / LAPPETS;
      const lx = right + (left - right) * u;
      const bump = Math.sin(u * Math.PI) * bh * 0.10;
      const ly = margY + bump + bh * 0.02;
      stampGlow(g, '#8fe3ff', lx, ly, R * 0.045, (0.20 + 0.18 * Math.sin(t * 2.6 - i * 0.5)) * alphaK);
    }

    // luminous core + nucleus
    stampGlow(g, '#39c6ff', jx, jy - bh * 0.22, R * 0.55, (0.40 + 0.28 * sq) * alphaK);
    stampGlow(g, '#eaffff', jx, jy - bh * 0.22, R * 0.16, 0.85 * alphaK);
    g.restore();

    // marine snow — near layer
    this.drawSnow(g, t, dt, w, h, true);

    // micro-bubbles
    if (this.bubbles.length < 8 && Math.random() < dt * 0.5) {
      this.bubbles.push({
        x: jx + (Math.random() - 0.5) * bw * 2.4,
        y: h + 12,
        r: 1 + Math.random() * 2.2,
        vy: 18 + Math.random() * 26,
        ph: Math.random() * TAU,
      });
    }
    for (let i = this.bubbles.length - 1; i >= 0; i--) {
      const b = this.bubbles[i];
      b.y -= b.vy * dt;
      b.x += Math.sin(t * 3 + b.ph) * 9 * dt;
      if (b.y < h * 0.08) {
        this.bubbles.splice(i, 1);
        continue;
      }
      g.strokeStyle = rgba(rimC, 0.42 * alphaK);
      g.lineWidth = 1;
      g.beginPath();
      g.arc(b.x, b.y, b.r, 0, TAU);
      g.stroke();
      g.fillStyle = rgba({ r: 255, g: 255, b: 255 }, 0.5 * alphaK);
      g.beginPath();
      g.arc(b.x - b.r * 0.35, b.y - b.r * 0.35, b.r * 0.28, 0, TAU);
      g.fill();
    }

    // click pulses + sparks
    g.globalCompositeOperation = 'lighter';
    for (let i = this.pulses.length - 1; i >= 0; i--) {
      const p = this.pulses[i];
      p.life -= dt;
      p.r += dt * 170;
      if (p.life <= 0) {
        this.pulses.splice(i, 1);
        continue;
      }
      const a = (p.life / p.max) * 0.45;
      g.strokeStyle = rgba(glowC, a);
      g.lineWidth = 2;
      g.beginPath();
      g.arc(p.x, p.y, p.r, 0, TAU);
      g.stroke();
    }
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const sp = this.sparks[i];
      sp.life -= dt;
      if (sp.life <= 0) {
        this.sparks.splice(i, 1);
        continue;
      }
      sp.x += sp.vx * dt;
      sp.y += sp.vy * dt;
      sp.vx *= 1 - dt * 1.4;
      sp.vy = sp.vy * (1 - dt * 1.4) + 14 * dt;
      stampGlow(g, '#bff1ff', sp.x, sp.y, sp.r * 3.2, (sp.life / sp.max) * 0.9);
    }
    g.globalCompositeOperation = 'source-over';
  }

  private drawSnow(g: CanvasRenderingContext2D, t: number, dt: number, w: number, h: number, near: boolean): void {
    const alphaK = this.dark ? 1 : 0.85;
    for (const m of this.motes) {
      if (near !== m.z >= 0.5) continue;
      m.y += m.sp * dt * 5 * m.z;
      m.x += Math.sin(t * 0.5 + m.ph) * 2.4 * dt;
      if (m.y > h + 4) m.y = -4;
      if (m.y < -4) m.y = h + 4;
      if (m.x > w + 4) m.x = -4;
      if (m.x < -4) m.x = w + 4;
      const a = (0.20 + 0.42 * m.z) * (0.62 + 0.38 * Math.sin(t * 2 + m.ph)) * alphaK;
      g.fillStyle = rgba(mixRgb({ r: 205, g: 235, b: 255 }, this.accent, 0.14), a);
      g.beginPath();
      g.arc(m.x, m.y, m.r * m.z, 0, TAU);
      g.fill();
    }
  }

  particleCount(): number {
    return this.motes.length + this.sparks.length + this.bubbles.length;
  }

  dispose(): void {
    this.chains.length = 0;
    this.motes.length = 0;
    this.bubbles.length = 0;
    this.sparks.length = 0;
    this.pulses.length = 0;
  }
}
