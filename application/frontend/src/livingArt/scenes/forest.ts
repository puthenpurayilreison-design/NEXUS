/**
 * Living Art — Night forest.
 *
 * A clearing at night under a big moon: three rows of pines in mist, the far ones paler,
 * a deer in the meadow that grazes, lifts its head, looks round and flicks an ear, and
 * fireflies that drift and blink in their own rhythm. The pointer draws the fireflies
 * near; a click makes them all flash together, and the deer looks up.
 */
import type { LaScene, LaSceneId, LaFrameState } from '../laTypes';
import { TAU, mulberry32, noise1, particleBudget, stampGlow, makeStars, drawStars } from '../laUtils';

interface Fly { x: number; y: number; vx: number; vy: number; ph: number; rate: number }

export class ForestScene implements LaScene {
  readonly id: LaSceneId = 'forest';
  private flies: Fly[] = [];
  private stars: ReturnType<typeof makeStars> = [];
  private t = 0;
  private flash = 0;
  private flashAim = 0;
  private alert = 0;
  private rnd = mulberry32(0xf0e5);

  init(s: LaFrameState): void {
    this.t = 0;
    this.rebuild(s);
  }

  resize(s: LaFrameState): void {
    this.rebuild(s);
  }

  private rebuild(s: LaFrameState): void {
    const n = particleBudget(40, s.tier, s.intensity);
    this.flies = Array.from({ length: n }, () => ({ x: this.rnd() * s.w, y: s.h * (0.45 + 0.45 * this.rnd()), vx: 0, vy: 0, ph: this.rnd() * TAU, rate: 0.5 + this.rnd() * 0.9 }));
    this.stars = makeStars(particleBudget(60, s.tier, s.intensity), 0xf0e6, 9);
  }

  click(): void {
    this.flashAim = 1;
    this.alert = 1;
  }

  frame(s: LaFrameState): void {
    const { g, w, h, dt, theme, pointer } = s;
    this.t += dt;
    const t = this.t;
    const m = Math.min(w, h);
    const dark = theme.appearance === 'dark';
    // The flash swells in about a third of a second and dies slowly: no frame jumps.
    this.flashAim = Math.max(0, this.flashAim - dt * 0.9);
    this.flash += (this.flashAim - this.flash) * (1 - Math.exp(-dt * 7));
    this.alert = Math.max(0, this.alert - dt * 0.25);

    const sky = g.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, dark ? '#070d1f' : '#33447a');
    sky.addColorStop(0.6, dark ? '#13234a' : '#5d77b0');
    sky.addColorStop(1, dark ? '#1c2f52' : '#7d95c4');
    g.fillStyle = sky;
    g.fillRect(0, 0, w, h);
    drawStars(g, this.stars, w, h * 0.55, t, dark ? 0.8 : 0.45, '#ffffff');
    // Moon.
    const mx = w * 0.7, my = h * 0.24;
    stampGlow(g, '#dfe8ff', mx, my, m * 0.32, dark ? 0.35 : 0.25);
    g.fillStyle = '#f4f2e6';
    g.beginPath();
    g.arc(mx, my, m * 0.085, 0, TAU);
    g.fill();
    g.fillStyle = 'rgba(180, 180, 165, 0.35)';
    for (const [dx, dy, r] of [[-0.02, -0.02, 0.018], [0.025, 0.01, 0.012], [0.0, 0.035, 0.01]]) {
      g.beginPath();
      g.arc(mx + dx * m, my + dy * m, r * m, 0, TAU);
      g.fill();
    }

    // Three rows of pines, the far ones pale with mist.
    const rows: [number, number, string][] = [
      [0.58, 0.16, dark ? '#1d2c4a' : '#4a5f8c'],
      [0.66, 0.22, dark ? '#13203a' : '#34476f'],
      [0.74, 0.3, dark ? '#0a1426' : '#22324f'],
    ];
    rows.forEach(([base, tall, col], k) => {
      g.fillStyle = col;
      const step = m * (0.07 - k * 0.012);
      for (let x = -step + ((k * 37) % step); x < w + step; x += step) {
        const hh = h * tall * (0.6 + 0.5 * Math.abs(noise1(x * 0.05 + k * 13)));
        const y = h * base + Math.sin(x * 0.02 + k) * h * 0.01;
        this.pine(g, x, y, hh, step * 0.9);
      }
      g.fillRect(0, h * base, w, h);
      // Mist between rows.
      const mist = g.createLinearGradient(0, h * (base - 0.04), 0, h * (base + 0.05));
      mist.addColorStop(0, 'rgba(190, 205, 235, 0)');
      mist.addColorStop(0.5, `rgba(190, 205, 235, ${dark ? 0.1 : 0.16})`);
      mist.addColorStop(1, 'rgba(190, 205, 235, 0)');
      g.fillStyle = mist;
      g.fillRect(0, h * (base - 0.04), w, h * 0.09);
    });
    // Meadow.
    const meadow = g.createLinearGradient(0, h * 0.8, 0, h);
    meadow.addColorStop(0, dark ? '#0d1b22' : '#2c4a46');
    meadow.addColorStop(1, dark ? '#050b10' : '#1a2f2c');
    g.fillStyle = meadow;
    g.beginPath();
    g.moveTo(0, h * 0.82);
    for (let x = 0; x <= w; x += 12) g.lineTo(x, h * 0.81 + Math.sin(x * 0.015) * h * 0.012);
    g.lineTo(w, h);
    g.lineTo(0, h);
    g.fill();

    // The deer.
    this.deer(g, w * 0.36, h * 0.86, m * 0.24, t, dark);

    // Fireflies.
    g.globalCompositeOperation = 'lighter';
    for (const f of this.flies) {
      let ax = noise1(t * 0.3 + f.ph * 5) * 30, ay = noise1(t * 0.27 + f.ph * 9 + 50) * 30;
      if (pointer.inside) {
        const dx = pointer.x - f.x, dy = pointer.y - f.y, d = Math.hypot(dx, dy);
        if (d < m * 0.4) { ax += (dx / (d + 1)) * 40; ay += (dy / (d + 1)) * 40; }
      }
      f.vx = (f.vx + ax * dt) * 0.97;
      f.vy = (f.vy + ay * dt) * 0.97;
      f.x += f.vx * dt;
      f.y += f.vy * dt;
      if (f.x < 0) f.x += w; if (f.x > w) f.x -= w;
      if (f.y < h * 0.4) f.vy += 20 * dt; if (f.y > h * 0.98) f.vy -= 20 * dt;
      const blink = Math.max(0, Math.sin(t * f.rate * 2.2 + f.ph)) ** 6;
      const a = Math.min(1, blink + this.flash);
      if (a < 0.02) continue;
      stampGlow(g, '#d9ff7a', f.x, f.y, m * (0.02 + 0.02 * a), a * 0.85);
    }
    g.globalCompositeOperation = 'source-over';
  }

  private pine(g: CanvasRenderingContext2D, x: number, base: number, tall: number, wide: number): void {
    g.beginPath();
    g.moveTo(x, base - tall);
    for (let k = 1; k <= 4; k += 1) {
      const y = base - tall + (tall * k) / 4;
      const half = (wide * k) / 8 + wide * 0.08;
      g.lineTo(x + half, y);
      g.lineTo(x + half * 0.45, y);
    }
    for (let k = 4; k >= 1; k -= 1) {
      const y = base - tall + (tall * k) / 4;
      const half = (wide * k) / 8 + wide * 0.08;
      g.lineTo(x - half * 0.45, y);
      g.lineTo(x - half, y);
    }
    g.closePath();
    g.fill();
  }

  /** A deer seen from the side: grazes, then lifts its head and looks round. */
  private deer(g: CanvasRenderingContext2D, x: number, y: number, s: number, t: number, dark: boolean): void {
    const cycle = (t % 14) / 14;
    let up = cycle < 0.55 ? 0 : cycle < 0.62 ? (cycle - 0.55) / 0.07 : cycle < 0.92 ? 1 : 1 - (cycle - 0.92) / 0.08;
    up = Math.max(up, this.alert);
    const ease = up * up * (3 - 2 * up);
    const ear = Math.max(0, Math.sin(t * 7)) > 0.97 ? 0.4 : 0;
    g.save();
    g.translate(x, y);
    g.fillStyle = dark ? '#05090f' : '#14202a';
    g.strokeStyle = g.fillStyle;
    g.lineCap = 'round';
    // Legs.
    g.lineWidth = s * 0.035;
    for (const [lx, sw] of [[-0.3, 0.02], [-0.22, -0.02], [0.22, 0.02], [0.3, -0.02]]) {
      g.beginPath();
      g.moveTo(lx * s, -s * 0.38);
      g.lineTo((lx + sw) * s, 0);
      g.stroke();
    }
    // Body.
    g.beginPath();
    g.ellipse(0, -s * 0.47, s * 0.38, s * 0.14, 0, 0, TAU);
    g.fill();
    // Tail.
    g.beginPath();
    g.ellipse(-s * 0.39, -s * 0.54, s * 0.05, s * 0.025, -0.6, 0, TAU);
    g.fill();
    // Neck and head: down to the grass, or up and turned a little.
    const neckA = -0.35 - ease * 1.25;
    const nx = s * 0.3, ny = -s * 0.52;
    const hx = nx + Math.cos(neckA) * s * 0.36, hy = ny + Math.sin(neckA) * s * 0.36 + (1 - ease) * s * 0.36;
    g.lineWidth = s * 0.09;
    g.beginPath();
    g.moveTo(nx, ny);
    g.quadraticCurveTo(nx + s * 0.1, (ny + hy) / 2, hx, hy);
    g.stroke();
    const look = ease * Math.sin(t * 0.6) * 0.25;
    g.save();
    g.translate(hx, hy);
    g.rotate((1 - ease) * 1.1 + look);
    g.beginPath();
    g.ellipse(s * 0.06, 0, s * 0.09, s * 0.045, 0.2, 0, TAU);
    g.fill();
    // Ears and antlers.
    g.beginPath();
    g.ellipse(-s * 0.01, -s * 0.05, s * 0.05, s * 0.018, -1.1 - ear, 0, TAU);
    g.fill();
    g.lineWidth = s * 0.014;
    g.beginPath();
    g.moveTo(0, -s * 0.03);
    g.lineTo(-s * 0.03, -s * 0.18);
    g.lineTo(-s * 0.08, -s * 0.24);
    g.moveTo(-s * 0.03, -s * 0.18);
    g.lineTo(s * 0.02, -s * 0.26);
    g.moveTo(-s * 0.015, -s * 0.1);
    g.lineTo(s * 0.04, -s * 0.15);
    g.stroke();
    g.restore();
    // Moonlight on the back.
    g.strokeStyle = 'rgba(210, 225, 255, 0.28)';
    g.lineWidth = s * 0.012;
    g.beginPath();
    g.ellipse(0, -s * 0.47, s * 0.37, s * 0.13, 0, Math.PI * 1.15, Math.PI * 1.85);
    g.stroke();
    g.restore();
  }

  particleCount(): number {
    return this.flies.length + this.stars.length;
  }

  dispose(): void {
    this.flies = [];
    this.stars = [];
  }
}
