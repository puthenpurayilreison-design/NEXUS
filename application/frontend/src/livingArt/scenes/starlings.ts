/**
 * Living Art — Starlings.
 *
 * A murmuration at sunset: a warm sky, a low sun, three ridges of hills in haze, and a
 * flock of starlings that flies as one. Each bird follows its neighbours (boids: keep
 * apart, fly the same way, stay together) and a slow leader that draws large loops,
 * so the flock folds, thins and thickens like smoke. The pointer is a falcon: the flock
 * opens round it. A click startles them all at once.
 */
import type { LaScene, LaSceneId, LaFrameState } from '../laTypes';
import { TAU, mulberry32, particleBudget, stampGlow } from '../laUtils';

interface Bird { x: number; y: number; vx: number; vy: number; ph: number }

export class StarlingsScene implements LaScene {
  readonly id: LaSceneId = 'starlings';
  private birds: Bird[] = [];
  private t = 0;
  private scare = 0;
  private rnd = mulberry32(0x57a2);
  private grid = new Map<number, number[]>();

  init(s: LaFrameState): void {
    this.t = 0;
    this.rebuild(s);
  }

  resize(s: LaFrameState): void {
    this.rebuild(s);
  }

  private rebuild(s: LaFrameState): void {
    const n = particleBudget(260, s.tier, s.intensity);
    this.birds = Array.from({ length: n }, () => {
      const a = this.rnd() * TAU;
      // Already a flock when it opens (and in the still picture): a bent, thinning cloud, not a box.
      const u = (this.rnd() + this.rnd() + this.rnd()) / 1.5 - 1;
      const off = ((this.rnd() + this.rnd() + this.rnd()) / 1.5 - 1) * (1.15 - Math.abs(u));
      return { x: s.w * (0.5 + 0.3 * u), y: s.h * (0.38 + 0.07 * Math.sin(u * 3.1 + 0.5) + 0.12 * off), vx: Math.cos(a) * 40, vy: Math.sin(a) * 40, ph: this.rnd() * TAU };
    });
  }

  click(): void {
    this.scare = 1;
  }

  frame(s: LaFrameState): void {
    const { g, w, h, dt, theme, pointer } = s;
    this.t += dt;
    const t = this.t;
    const m = Math.min(w, h);
    const dark = theme.appearance === 'dark';
    this.scare = Math.max(0, this.scare - dt * 0.8);

    // Sky.
    const sky = g.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, dark ? '#2a1f4a' : '#6f7fcf');
    sky.addColorStop(0.45, dark ? '#b2486b' : '#f2a07b');
    sky.addColorStop(0.72, dark ? '#f08a4b' : '#ffd29a');
    sky.addColorStop(1, dark ? '#fbd38a' : '#fff0c9');
    g.fillStyle = sky;
    g.fillRect(0, 0, w, h);
    // Sun, low.
    const sx = w * 0.62, sy = h * 0.72;
    stampGlow(g, '#ffd27a', sx, sy, m * 0.4, 0.55);
    g.fillStyle = '#fff1c2';
    g.beginPath();
    g.arc(sx, sy, m * 0.07, 0, TAU);
    g.fill();
    // Hills in three hazes.
    const hills: [string, string, number, number][] = [
      [dark ? '#7a3c5c' : '#c47a86', 'a', 0.74, 0.05],
      [dark ? '#4a2546' : '#8f5677', 'b', 0.8, 0.07],
      [dark ? '#1f1230' : '#4d2f52', 'c', 0.87, 0.09],
    ];
    hills.forEach(([col, , base, amp], k) => {
      g.fillStyle = col;
      g.beginPath();
      g.moveTo(0, h);
      for (let x = 0; x <= w; x += 10) {
        const y = h * base - Math.sin(x * (0.006 + k * 0.003) + k * 2) * h * amp - Math.sin(x * 0.019 + k) * h * amp * 0.35;
        g.lineTo(x, y);
      }
      g.lineTo(w, h);
      g.fill();
    });

    // The flock.
    const leader = { x: w * 0.5 + Math.sin(t * 0.21) * w * 0.2 + Math.sin(t * 0.47) * w * 0.05, y: h * 0.4 + Math.sin(t * 0.33 + 1) * h * 0.12 };
    const R = m * 0.06, R2 = R * R;
    const cell = R;
    this.grid.clear();
    const key = (x: number, y: number) => Math.floor(x / cell) * 10007 + Math.floor(y / cell);
    this.birds.forEach((b, i) => {
      const k = key(b.x, b.y);
      const list = this.grid.get(k);
      if (list) list.push(i); else this.grid.set(k, [i]);
    });
    const speed = m * (0.42 + this.scare * 0.5);
    for (const b of this.birds) {
      let ax = 0, ay = 0, cx = 0, cy = 0, vx = 0, vy = 0, n = 0;
      const gx = Math.floor(b.x / cell), gy = Math.floor(b.y / cell);
      for (let dx = -1; dx <= 1; dx += 1) for (let dy = -1; dy <= 1; dy += 1) {
        const list = this.grid.get((gx + dx) * 10007 + gy + dy);
        if (!list) continue;
        for (const j of list) {
          const o = this.birds[j];
          if (o === b) continue;
          const ddx = o.x - b.x, ddy = o.y - b.y, d2 = ddx * ddx + ddy * ddy;
          if (d2 > R2) continue;
          n += 1;
          cx += o.x; cy += o.y; vx += o.vx; vy += o.vy;
          if (d2 < R2 * 0.12) { ax -= ddx / (d2 + 1) * 60; ay -= ddy / (d2 + 1) * 60; }
        }
      }
      if (n) {
        ax += (cx / n - b.x) * 1.6 + (vx / n - b.vx) * 1.8;
        ay += (cy / n - b.y) * 1.6 + (vy / n - b.vy) * 1.8;
      }
      ax += (leader.x - b.x) * 1.1;
      ay += (leader.y - b.y) * 1.1;
      // The round window: back toward the middle near its edge.
      const ox = b.x - w / 2, oy = b.y - h / 2, od = Math.hypot(ox, oy);
      if (od > m * 0.36) { ax -= (ox / od) * 900 * (od / m - 0.36); ay -= (oy / od) * 900 * (od / m - 0.36); }
      if (pointer.inside) {
        const fx = b.x - pointer.x, fy = b.y - pointer.y, d = Math.hypot(fx, fy);
        if (d < m * 0.2) { ax += (fx / (d + 1)) * 900; ay += (fy / (d + 1)) * 900; }
      }
      if (this.scare > 0) { ax += Math.cos(b.ph) * 700 * this.scare; ay += Math.sin(b.ph) * 700 * this.scare; }
      b.vx += ax * dt;
      b.vy += ay * dt;
      const v = Math.hypot(b.vx, b.vy) || 1;
      const k = Math.min(1, speed / v) * (v < speed * 0.45 ? 1.4 : 1);
      b.vx *= k; b.vy *= k;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      if (b.y > h * 0.78) b.vy -= 400 * dt;
    }
    // Birds: a dark V that beats its wings.
    g.fillStyle = dark ? 'rgba(18, 10, 24, 0.9)' : 'rgba(40, 24, 44, 0.85)';
    const size = Math.max(1.6, m * 0.011);
    for (const b of this.birds) {
      const a = Math.atan2(b.vy, b.vx);
      const flap = Math.sin(t * 16 + b.ph);
      const c = Math.cos(a), sn = Math.sin(a);
      const wing = size * (0.6 + 0.4 * flap);
      g.beginPath();
      g.moveTo(b.x + c * size, b.y + sn * size);
      g.lineTo(b.x - sn * wing - c * size * 0.4, b.y + c * wing - sn * size * 0.4);
      g.lineTo(b.x - c * size * 0.3, b.y - sn * size * 0.3);
      g.lineTo(b.x + sn * wing - c * size * 0.4, b.y - c * wing - sn * size * 0.4);
      g.closePath();
      g.fill();
    }
  }

  particleCount(): number {
    return this.birds.length;
  }

  dispose(): void {
    this.birds = [];
    this.grid.clear();
  }
}
