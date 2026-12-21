/**
 * Living Art — Koi pond.
 *
 * Seen from above: deep green water with moving caustic light, lily pads with a pink
 * lotus, and five koi (kohaku, showa, ogon, asagi, tancho) that swim on slow noise paths.
 * Each fish is a spine of points that follows its head, so the body bends and the tail
 * beats as it turns. The pointer is where food falls: fish come to it. A click drops food:
 * rings spread, and the nearest koi hurry over.
 */
import type { LaScene, LaSceneId, LaFrameState } from '../laTypes';
import { TAU, clamp, mulberry32, noise1, stampGlow, particleBudget } from '../laUtils';

interface Koi { pts: { x: number; y: number }[]; heading: number; speed: number; seed: number; size: number; kind: number }
interface Ring { x: number; y: number; age: number }
interface Pad { x: number; y: number; r: number; turn: number; notch: number; flower: boolean }

const SEG = 14;
/** body, then up to three patches: [colour, along body 0..1, side -1..1, size] */
const KINDS: { body: string; spots: [string, number, number, number][]; fin: string }[] = [
  { body: '#f7f3ec', spots: [['#e2482c', 0.18, 0.1, 0.32], ['#e85a2e', 0.5, -0.2, 0.3], ['#d8401f', 0.72, 0.15, 0.22]], fin: 'rgba(255,255,255,0.55)' }, // kohaku
  { body: '#1c1b1f', spots: [['#ec5a2a', 0.25, 0.0, 0.34], ['#f4f1ea', 0.6, 0.25, 0.26], ['#ec5a2a', 0.78, -0.2, 0.2]], fin: 'rgba(40,40,46,0.7)' }, // showa
  { body: '#f1c14b', spots: [['#ffd978', 0.3, 0.0, 0.4]], fin: 'rgba(255,220,130,0.6)' }, // ogon
  { body: '#7d97b4', spots: [['#e0703c', 0.62, 0.32, 0.28], ['#e0703c', 0.62, -0.32, 0.28]], fin: 'rgba(230,120,70,0.55)' }, // asagi
  { body: '#f6f4ef', spots: [['#d9301f', 0.1, 0.0, 0.22]], fin: 'rgba(255,255,255,0.55)' }, // tancho
];

export class KoiScene implements LaScene {
  readonly id: LaSceneId = 'koi';
  private fish: Koi[] = [];
  private rings: Ring[] = [];
  private pads: Pad[] = [];
  private food: { x: number; y: number; life: number } | null = null;
  private t = 0;

  init(s: LaFrameState): void {
    this.t = 0;
    this.rebuild(s);
  }

  resize(s: LaFrameState): void {
    this.rebuild(s);
  }

  private rebuild(s: LaFrameState): void {
    const { w, h } = s;
    const rnd = mulberry32(0x6b01);
    const m = Math.min(w, h);
    this.fish = KINDS.map((_, i) => {
      const x = w * (0.25 + 0.5 * rnd()), y = h * (0.25 + 0.5 * rnd());
      const size = m * (0.2 + 0.05 * rnd());
      return { pts: Array.from({ length: SEG }, (_, j) => ({ x: x - j * size / SEG, y })), heading: rnd() * TAU, speed: m * (0.07 + 0.03 * rnd()), seed: rnd() * 100, size, kind: i };
    });
    this.pads = [
      { x: w * 0.2, y: h * 0.25, r: m * 0.11, turn: 0.4, notch: 0.4, flower: true },
      { x: w * 0.78, y: h * 0.7, r: m * 0.13, turn: 2.2, notch: 0.35, flower: false },
      { x: w * 0.32, y: h * 0.82, r: m * 0.08, turn: 4.1, notch: 0.45, flower: false },
      { x: w * 0.84, y: h * 0.22, r: m * 0.07, turn: 5.3, notch: 0.4, flower: true },
    ];
    this.rings = [];
  }

  click(x: number, y: number): void {
    this.rings.push({ x, y, age: 0 });
    this.food = { x, y, life: 5 };
  }

  frame(s: LaFrameState): void {
    const { g, w, h, dt, theme, pointer, intensity } = s;
    this.t += dt;
    const t = this.t;
    const m = Math.min(w, h);
    const dark = theme.appearance === 'dark';

    // Water.
    const wg = g.createRadialGradient(w * 0.45, h * 0.4, m * 0.05, w * 0.5, h * 0.5, m * 0.75);
    wg.addColorStop(0, dark ? '#1f5a52' : '#3f8f80');
    wg.addColorStop(0.6, dark ? '#0f3a38' : '#2a6f66');
    wg.addColorStop(1, dark ? '#06201f' : '#1b4f4b');
    g.fillStyle = wg;
    g.fillRect(0, 0, w, h);
    // Caustics: thin bright lines that move like light through ripples.
    g.globalCompositeOperation = 'lighter';
    g.strokeStyle = 'rgba(170, 255, 230, 0.05)';
    g.lineWidth = Math.max(1, m * 0.004);
    for (let k = 0; k < 9; k += 1) {
      g.beginPath();
      for (let x = 0; x <= w; x += 8) {
        const y = (k + 0.5) * (h / 9) + Math.sin(x * 0.03 + t * 0.9 + k * 1.7) * h * 0.02 + noise1(x * 0.02 + k * 9 + t * 0.4) * h * 0.03;
        if (x === 0) g.moveTo(x, y); else g.lineTo(x, y);
      }
      g.stroke();
    }
    g.globalCompositeOperation = 'source-over';

    // Food and rings.
    if (this.food) {
      this.food.life -= dt;
      if (this.food.life <= 0) this.food = null;
    }
    for (const r of this.rings) r.age += dt;
    this.rings = this.rings.filter((r) => r.age < 2.4);
    for (const r of this.rings) {
      for (let k = 0; k < 3; k += 1) {
        const a = r.age - k * 0.35;
        if (a <= 0) continue;
        g.strokeStyle = `rgba(220, 255, 245, ${(0.35 * (1 - a / 2.4)).toFixed(3)})`;
        g.lineWidth = 1.2;
        g.beginPath();
        g.arc(r.x, r.y, a * m * 0.12, 0, TAU);
        g.stroke();
      }
    }
    if (this.food) for (let k = 0; k < 6; k += 1) stampGlow(g, '#ffd58a', this.food.x + Math.cos(k * 2.1 + t) * 6, this.food.y + Math.sin(k * 1.7 + t) * 6, 3, 0.8);

    // Koi: under the pads, so draw them first.
    const goal = this.food ?? (pointer.inside ? { x: pointer.x, y: pointer.y } : null);
    for (const f of this.fish) {
      const head = f.pts[0];
      let want = f.heading + noise1(t * 0.25 + f.seed) * 1.6 * dt * 2;
      // Back toward the middle near the edge.
      const cx = w / 2 - head.x, cy = h / 2 - head.y;
      if (Math.hypot(cx, cy) > m * 0.36) want = Math.atan2(cy, cx);
      let rush = 1;
      if (goal) {
        const d = Math.hypot(goal.x - head.x, goal.y - head.y);
        if (d < m * (this.food ? 0.9 : 0.35)) {
          want = Math.atan2(goal.y - head.y, goal.x - head.x);
          rush = this.food ? 1.9 : 1.2;
        }
      }
      let d = (want - f.heading) % TAU;
      if (d > Math.PI) d -= TAU;
      if (d < -Math.PI) d += TAU;
      f.heading += clamp(d, -2.2 * dt, 2.2 * dt);
      const sp = f.speed * rush * (0.85 + 0.3 * intensity * 0.5);
      head.x += Math.cos(f.heading) * sp * dt;
      head.y += Math.sin(f.heading) * sp * dt;
      const link = f.size / SEG;
      for (let j = 1; j < SEG; j += 1) {
        const a = f.pts[j - 1], b = f.pts[j];
        const ang = Math.atan2(b.y - a.y, b.x - a.x);
        b.x = a.x + Math.cos(ang) * link;
        b.y = a.y + Math.sin(ang) * link;
      }
      this.drawKoi(g, f, t, rush);
    }

    // Lily pads and lotus over the fish.
    for (const p of this.pads) {
      const bob = Math.sin(t * 0.6 + p.turn) * 0.02;
      g.save();
      g.translate(p.x, p.y);
      g.rotate(p.turn + bob);
      g.fillStyle = 'rgba(0, 0, 0, 0.22)';
      g.beginPath();
      g.ellipse(p.r * 0.08, p.r * 0.1, p.r, p.r * 0.96, 0, p.notch / 2, TAU - p.notch / 2);
      g.lineTo(p.r * 0.08, p.r * 0.1);
      g.fill();
      const pg = g.createRadialGradient(-p.r * 0.3, -p.r * 0.3, p.r * 0.1, 0, 0, p.r);
      pg.addColorStop(0, dark ? '#5fae5a' : '#79c66d');
      pg.addColorStop(1, dark ? '#2f6e35' : '#3f8a3f');
      g.fillStyle = pg;
      g.beginPath();
      g.moveTo(0, 0);
      g.arc(0, 0, p.r, p.notch / 2, TAU - p.notch / 2);
      g.closePath();
      g.fill();
      g.strokeStyle = 'rgba(200, 255, 190, 0.18)';
      g.lineWidth = 1;
      for (let k = 1; k < 7; k += 1) {
        const a = p.notch / 2 + (k / 7) * (TAU - p.notch);
        g.beginPath();
        g.moveTo(0, 0);
        g.lineTo(Math.cos(a) * p.r * 0.92, Math.sin(a) * p.r * 0.92);
        g.stroke();
      }
      if (p.flower) {
        for (let k = 0; k < 10; k += 1) {
          const a = (k / 10) * TAU + (k % 2) * 0.3 + t * 0.05;
          const len = p.r * (k % 2 ? 0.42 : 0.55);
          g.fillStyle = k % 2 ? '#ffd1e2' : '#ff9fc4';
          g.beginPath();
          g.ellipse(Math.cos(a) * len * 0.5, Math.sin(a) * len * 0.5, len * 0.5, len * 0.2, a, 0, TAU);
          g.fill();
        }
        g.fillStyle = '#ffe27a';
        g.beginPath();
        g.arc(0, 0, p.r * 0.12, 0, TAU);
        g.fill();
      }
      g.restore();
    }

    // Light on the surface.
    if (s.tier !== 'low') {
      g.globalCompositeOperation = 'lighter';
      const n = particleBudget(10, s.tier, intensity);
      for (let i = 0; i < n; i += 1) {
        const x = ((i * 137.5 + t * 6) % w), y = ((i * 71.3 + Math.sin(t * 0.3 + i) * 10) % h);
        stampGlow(g, '#bff7e8', x, y, m * 0.012, 0.18 + 0.12 * Math.sin(t * 2 + i));
      }
      g.globalCompositeOperation = 'source-over';
    }
  }

  private drawKoi(g: CanvasRenderingContext2D, f: Koi, t: number, rush: number): void {
    const k = KINDS[f.kind];
    const P = f.pts;
    const wid = (j: number) => f.size * 0.13 * Math.sin(Math.min(1, (j + 1.2) / SEG) * Math.PI) ** 0.75 * (j < 3 ? 1 : 1 - (j - 3) / (SEG * 1.25));
    const side = (j: number, s: number) => {
      const a = P[Math.max(0, j - 1)], b = P[Math.min(SEG - 1, j + 1)];
      const ang = Math.atan2(b.y - a.y, b.x - a.x) + Math.PI / 2;
      return { x: P[j].x + Math.cos(ang) * wid(j) * s, y: P[j].y + Math.sin(ang) * wid(j) * s };
    };
    // Shadow on the bottom.
    g.save();
    g.translate(f.size * 0.05, f.size * 0.08);
    g.fillStyle = 'rgba(0, 0, 0, 0.18)';
    this.body(g, side);
    g.restore();
    // Fins.
    const beat = Math.sin(t * (6 + rush * 4) + f.seed) * 0.5;
    for (const s2 of [-1, 1]) {
      const at = side(3, s2);
      const a = Math.atan2(P[2].y - P[4].y, P[2].x - P[4].x);
      g.fillStyle = k.fin;
      g.beginPath();
      g.ellipse(at.x, at.y, f.size * 0.09, f.size * 0.035, a + s2 * (1.9 + beat * 0.3), 0, TAU);
      g.fill();
    }
    // Tail.
    const tail = P[SEG - 1], pre = P[SEG - 3];
    const ta = Math.atan2(tail.y - pre.y, tail.x - pre.x) + beat * 0.5;
    g.fillStyle = k.fin;
    g.beginPath();
    g.moveTo(tail.x, tail.y);
    g.quadraticCurveTo(tail.x + Math.cos(ta + 0.5) * f.size * 0.2, tail.y + Math.sin(ta + 0.5) * f.size * 0.2, tail.x + Math.cos(ta + 0.25) * f.size * 0.18, tail.y + Math.sin(ta + 0.25) * f.size * 0.18);
    g.lineTo(tail.x + Math.cos(ta) * f.size * 0.08, tail.y + Math.sin(ta) * f.size * 0.08);
    g.lineTo(tail.x + Math.cos(ta - 0.25) * f.size * 0.18, tail.y + Math.sin(ta - 0.25) * f.size * 0.18);
    g.quadraticCurveTo(tail.x + Math.cos(ta - 0.5) * f.size * 0.2, tail.y + Math.sin(ta - 0.5) * f.size * 0.2, tail.x, tail.y);
    g.fill();
    // Body and its patches, kept inside the body.
    g.save();
    g.fillStyle = k.body;
    this.body(g, side);
    g.clip();
    for (const [col, along, sd, sz] of k.spots) {
      const j = Math.round(along * (SEG - 1));
      const c = side(j, sd);
      g.fillStyle = col;
      g.beginPath();
      g.ellipse(c.x, c.y, f.size * sz * 0.5, f.size * sz * 0.28, Math.atan2(P[j].y - P[Math.min(SEG - 1, j + 1)].y, P[j].x - P[Math.min(SEG - 1, j + 1)].x), 0, TAU);
      g.fill();
    }
    // A sheen down the back.
    g.strokeStyle = 'rgba(255, 255, 255, 0.22)';
    g.lineWidth = f.size * 0.02;
    g.beginPath();
    for (let j = 1; j < SEG - 3; j += 1) (j === 1 ? g.moveTo : g.lineTo).call(g, P[j].x, P[j].y);
    g.stroke();
    g.restore();
    // Eyes.
    for (const s2 of [-1, 1]) {
      const e = side(1, s2 * 0.6);
      g.fillStyle = '#111';
      g.beginPath();
      g.arc(e.x, e.y, f.size * 0.012, 0, TAU);
      g.fill();
    }
  }

  private body(g: CanvasRenderingContext2D, side: (j: number, s: number) => { x: number; y: number }): void {
    g.beginPath();
    for (let j = 0; j < SEG; j += 1) {
      const p = side(j, 1);
      if (j === 0) g.moveTo(p.x, p.y); else g.lineTo(p.x, p.y);
    }
    for (let j = SEG - 1; j >= 0; j -= 1) {
      const p = side(j, -1);
      g.lineTo(p.x, p.y);
    }
    g.closePath();
    g.fill();
  }

  particleCount(): number {
    return this.fish.length * SEG + this.rings.length;
  }

  dispose(): void {
    this.fish = [];
    this.rings = [];
    this.pads = [];
  }
}
