/**
 * Living Art — Crystal.
 *
 * Shapes of glass in three dimensions: an icosahedron, a stellated octahedron and a
 * torus, each made of flat facets lit by a key light and a rim light, drawn back to front
 * with their edges shining. Small cubes go round them on tilted orbits. The pointer
 * turns the shape; a click makes it fold into the next one.
 */
import type { LaScene, LaSceneId, LaFrameState } from '../laTypes';
import { TAU, hexToRgb, makeStars, drawStars, particleBudget, stampGlow } from '../laUtils';

type V3 = [number, number, number];
interface Mesh { v: V3[]; f: number[][] }

const norm = (p: V3): V3 => { const l = Math.hypot(p[0], p[1], p[2]) || 1; return [p[0] / l, p[1] / l, p[2] / l]; };
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

function icosahedron(): Mesh {
  const p = (1 + Math.sqrt(5)) / 2;
  const v = ([[-1, p, 0], [1, p, 0], [-1, -p, 0], [1, -p, 0], [0, -1, p], [0, 1, p], [0, -1, -p], [0, 1, -p], [p, 0, -1], [p, 0, 1], [-p, 0, -1], [-p, 0, 1]] as V3[]).map(norm);
  const f = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
  return { v, f };
}

/** Two tetrahedra through each other: the star of Kepler. */
function stella(): Mesh {
  const a: V3[] = [[1, 1, 1], [-1, -1, 1], [-1, 1, -1], [1, -1, -1]];
  const b: V3[] = a.map((p) => [-p[0], -p[1], -p[2]] as V3);
  const tf = [[0, 1, 2], [0, 3, 1], [0, 2, 3], [1, 3, 2]];
  const k = 0.62;
  return { v: [...a, ...b].map((p) => [p[0] * k, p[1] * k, p[2] * k] as V3), f: [...tf, ...tf.map((t) => t.map((i) => i + 4).reverse())] };
}

function torus(): Mesh {
  const v: V3[] = [];
  const f: number[][] = [];
  const U = 18, W = 8, R = 0.62, r = 0.26;
  for (let i = 0; i < U; i += 1) for (let j = 0; j < W; j += 1) {
    const a = (i / U) * TAU, b = (j / W) * TAU;
    v.push([(R + r * Math.cos(b)) * Math.cos(a), r * Math.sin(b), (R + r * Math.cos(b)) * Math.sin(a)]);
  }
  for (let i = 0; i < U; i += 1) for (let j = 0; j < W; j += 1) {
    const a = i * W + j, b = ((i + 1) % U) * W + j, c = ((i + 1) % U) * W + ((j + 1) % W), d = i * W + ((j + 1) % W);
    f.push([a, d, c, b]);
  }
  return { v, f };
}

const SHAPES = [icosahedron(), stella(), torus()];

export class CrystalScene implements LaScene {
  readonly id: LaSceneId = 'crystal';
  private stars: ReturnType<typeof makeStars> = [];
  private t = 0;
  private shape = 0;
  private was = 0;
  private fold = 1;
  private turnX = 0;
  private pitch = 0.4;

  init(s: LaFrameState): void {
    this.t = 0;
    this.rebuild(s);
  }

  resize(s: LaFrameState): void {
    this.rebuild(s);
  }

  private rebuild(s: LaFrameState): void {
    this.stars = makeStars(particleBudget(70, s.tier, s.intensity), 0xc457, 10);
  }

  click(): void {
    if (this.fold < 1) return; // already folding: one change at a time, never a jump
    this.was = this.shape;
    this.shape = (this.shape + 1) % SHAPES.length;
    this.fold = 0;
  }

  frame(s: LaFrameState): void {
    const { g, w, h, dt, theme, pointer } = s;
    this.t += dt;
    const t = this.t;
    const m = Math.min(w, h);
    const dark = theme.appearance === 'dark';
    const accent = hexToRgb(theme.accentHex);
    this.fold = Math.min(1, this.fold + dt * 0.65); // about a second and a half, so no frame jumps

    const bg = g.createRadialGradient(w / 2, h * 0.45, m * 0.05, w / 2, h / 2, m * 0.8);
    bg.addColorStop(0, dark ? '#1c1a3c' : '#e7ecfb');
    bg.addColorStop(1, dark ? '#05060f' : '#b9c5e8');
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);
    drawStars(g, this.stars, w, h, t, dark ? 0.7 : 0.25, theme.accentHex);

    // It turns slowly on its own; the pointer adds a turn of its own, eased, never a jump.
    const aimX = pointer.inside ? ((pointer.x / w) - 0.5) * 1.6 : 0;
    const aimPitch = pointer.inside ? 0.4 + ((pointer.y / h) - 0.5) * 1.2 : 0.4 + Math.sin(t * 0.3) * 0.25;
    this.turnX += (aimX - this.turnX) * (1 - Math.exp(-dt * 2.2));
    this.pitch += (aimPitch - this.pitch) * (1 - Math.exp(-dt * 2.2));
    const yaw = t * 0.35 + this.turnX;
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    const rot = (p: V3): V3 => {
      const x = p[0] * cy + p[2] * sy, z = -p[0] * sy + p[2] * cy;
      return [x, p[1] * cp - z * sp, p[1] * sp + z * cp];
    };
    // A click: the old shape fades and shrinks a little while the new one grows on a spring.
    const f = this.fold * this.fold * (3 - 2 * this.fold); // eased in and out
    const grow = f >= 1 ? 1 : 0.85 + 0.15 * f;
    const base = m * 0.3 * (1 + Math.sin(t * 1.2) * 0.015);
    const cxs = w / 2, cys = h / 2 + Math.sin(t * 0.8) * m * 0.015;
    const projAt = (size: number) => (p: V3): [number, number, number] => {
      const k = 3.2 / (3.2 - p[2]);
      return [cxs + p[0] * size * k, cys - p[1] * size * k, p[2]];
    };
    const proj = projAt(base * grow);
    // Glow under the shape.
    stampGlow(g, theme.accentHex, cxs, cys, m * 0.42, dark ? 0.35 : 0.22);

    const key = norm([-0.4, 0.8, 0.6]);
    const draw = (mesh: Mesh, pr: (p: V3) => [number, number, number], alpha: number) => {
      const V = mesh.v.map(rot);
      const P = V.map(pr);
      const faces = mesh.f.map((fc) => {
        const n = norm(cross(sub(V[fc[1]], V[fc[0]]), sub(V[fc[2]], V[fc[0]])));
        const z = fc.reduce((a, i) => a + V[i][2], 0) / fc.length;
        return { fc, n, z };
      }).sort((a, b) => a.z - b.z);
      g.lineJoin = 'round';
      for (const { fc, n } of faces) {
        const facing = n[2];
        const lit = Math.max(0, dot(n, key));
        const rim = Math.pow(1 - Math.abs(facing), 2);
        const back = facing < 0;
        const r = Math.round(accent.r * 0.35 + 120 * lit + 90 * rim + (dark ? 20 : 60));
        const gg = Math.round(accent.g * 0.35 + 125 * lit + 95 * rim + (dark ? 25 : 65));
        const b = Math.round(accent.b * 0.45 + 140 * lit + 110 * rim + (dark ? 45 : 80));
        g.fillStyle = `rgba(${Math.min(255, r)}, ${Math.min(255, gg)}, ${Math.min(255, b)}, ${(back ? 0.16 : 0.62) * alpha})`;
        g.strokeStyle = `rgba(255, 255, 255, ${(back ? 0.12 : 0.55 + 0.4 * lit) * alpha})`;
        g.lineWidth = back ? 0.6 : 1.1;
        g.beginPath();
        fc.forEach((i, k) => (k ? g.lineTo(P[i][0], P[i][1]) : g.moveTo(P[i][0], P[i][1])));
        g.closePath();
        g.fill();
        g.stroke();
      }
      return { V, P };
    };
    if (f < 1) draw(SHAPES[this.was], projAt(base * (1 - 0.25 * f)), 1 - f);
    const { V, P } = draw(SHAPES[this.shape], proj, f < 1 ? f : 1);
    // Light caught on the corners that face us.
    g.globalCompositeOperation = 'lighter';
    V.forEach((v, i) => {
      if (v[2] > 0.35 && i % 2 === 0) stampGlow(g, '#ffffff', P[i][0], P[i][1], m * 0.018, (v[2] - 0.35) * 0.9 * f);
    });
    g.globalCompositeOperation = 'source-over';

    // Small cubes on tilted orbits.
    const cubes = s.tier === 'low' ? 4 : 7;
    for (let i = 0; i < cubes; i += 1) {
      const a = t * (0.5 + 0.08 * i) + (i * TAU) / cubes;
      const tilt = 0.5 + 0.25 * Math.sin(i * 2.3);
      const p = rot([Math.cos(a) * 1.45, Math.sin(a) * tilt * 1.45, Math.sin(a) * 1.45 * Math.cos(tilt)]);
      const q = proj(p);
      const sz = m * 0.022 * (3.2 / (3.2 - p[2]));
      g.save();
      g.translate(q[0], q[1]);
      g.rotate(a * 1.7);
      g.fillStyle = p[2] > 0 ? 'rgba(255, 255, 255, 0.85)' : `rgba(${accent.r}, ${accent.g}, ${accent.b}, 0.45)`;
      g.fillRect(-sz / 2, -sz / 2, sz, sz);
      g.restore();
    }
  }

  particleCount(): number {
    return this.stars.length;
  }

  dispose(): void {
    this.stars = [];
  }
}
