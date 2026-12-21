/**
 * Living Art — Humpback.
 *
 * Open ocean from the side: light falls from the surface in moving rays, plankton
 * drifts, small bubbles rise. A humpback whale and her calf cross slowly, the body
 * waving from head to fluke, the long pectoral fins rowing. The pointer is a diver: the
 * whale turns its eye a little toward it. A click is her song: rings go out from her head
 * and the plankton lights up.
 */
import type { LaScene, LaSceneId, LaFrameState } from '../laTypes';
import { TAU, mulberry32, stampGlow, particleBudget } from '../laUtils';

interface Mote { x: number; y: number; z: number; ph: number }
interface Bubble { x: number; y: number; r: number; v: number }

export class WhaleScene implements LaScene {
  readonly id: LaSceneId = 'whale';
  private motes: Mote[] = [];
  private bubbles: Bubble[] = [];
  private t = 0;
  private song = 0;
  private rnd = mulberry32(0x3a1e);

  init(s: LaFrameState): void {
    this.t = 0;
    this.rebuild(s);
  }

  resize(s: LaFrameState): void {
    this.rebuild(s);
  }

  private rebuild(s: LaFrameState): void {
    const n = particleBudget(90, s.tier, s.intensity);
    this.motes = Array.from({ length: n }, () => ({ x: this.rnd() * s.w, y: this.rnd() * s.h, z: 0.3 + this.rnd() * 0.7, ph: this.rnd() * TAU }));
    this.bubbles = [];
  }

  click(): void {
    this.song = 1;
  }

  frame(s: LaFrameState): void {
    const { g, w, h, dt, theme, pointer } = s;
    this.t += dt;
    const t = this.t;
    const m = Math.min(w, h);
    const dark = theme.appearance === 'dark';
    this.song = Math.max(0, this.song - dt * 0.35);

    // Water, lighter near the surface.
    const bg = g.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, dark ? '#1b6a9a' : '#4aa6d4');
    bg.addColorStop(0.45, dark ? '#0c3d66' : '#2277b0');
    bg.addColorStop(1, dark ? '#03142b' : '#0e3f6e');
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);
    // Rays from the surface.
    g.globalCompositeOperation = 'lighter';
    for (let k = 0; k < 7; k += 1) {
      const x = w * (k / 6) + Math.sin(t * 0.2 + k * 1.3) * w * 0.05;
      const ray = g.createLinearGradient(0, 0, 0, h * 0.9);
      ray.addColorStop(0, `rgba(190, 235, 255, ${(0.11 + 0.05 * Math.sin(t * 0.7 + k * 2)).toFixed(3)})`);
      ray.addColorStop(1, 'rgba(190, 235, 255, 0)');
      g.fillStyle = ray;
      g.beginPath();
      g.moveTo(x - w * 0.03, 0);
      g.lineTo(x + w * 0.03, 0);
      g.lineTo(x + w * 0.16, h * 0.9);
      g.lineTo(x - w * 0.02, h * 0.9);
      g.closePath();
      g.fill();
    }
    // The surface seen from below.
    g.strokeStyle = 'rgba(220, 245, 255, 0.25)';
    g.lineWidth = 1.5;
    g.beginPath();
    for (let x = 0; x <= w; x += 6) {
      const y = h * 0.03 + Math.sin(x * 0.04 + t * 1.4) * 2 + Math.sin(x * 0.11 - t * 2) * 1.2;
      if (x === 0) g.moveTo(x, y); else g.lineTo(x, y);
    }
    g.stroke();
    g.globalCompositeOperation = 'source-over';

    // Plankton far behind.
    g.globalCompositeOperation = 'lighter';
    for (const p of this.motes) {
      p.x -= (6 + 10 * p.z) * dt;
      p.y += Math.sin(t * 0.5 + p.ph) * 3 * dt;
      if (p.x < -4) p.x = w + 4;
      const lit = 0.12 + 0.18 * p.z + this.song * 0.6 * Math.max(0, Math.sin(t * 6 + p.ph));
      stampGlow(g, this.song > 0.05 ? '#9ff6ff' : '#d8f6ff', p.x, p.y, 1.2 + 2.2 * p.z, lit);
    }
    g.globalCompositeOperation = 'source-over';

    // The two whales cross the stage, then come back from the other side.
    // She starts already in view, a little left of the middle.
    const lap = 46;
    const tt = t + lap * 0.3;
    const u = (tt % lap) / lap;
    const dir = Math.floor(tt / lap) % 2 ? -1 : 1;
    const bx = dir > 0 ? -0.45 * w + u * 1.9 * w : 1.45 * w - u * 1.9 * w;
    const by = h * 0.56 + Math.sin(t * 0.18) * h * 0.06;
    const look = pointer.inside ? Math.max(-0.12, Math.min(0.12, (pointer.y - by) / h)) : 0;
    this.drawWhale(g, bx, by, m * 0.62, t, dir, look, dark);
    this.drawWhale(g, bx - dir * m * 0.42, by + m * 0.13, m * 0.3, t + 1.3, dir, 0, dark);

    // Song rings from the head.
    if (this.song > 0.02) {
      const hx = bx + dir * m * 0.3;
      for (let k = 0; k < 3; k += 1) {
        const a = ((1 - this.song) * 3 + k * 0.33) % 1;
        g.strokeStyle = `rgba(170, 245, 255, ${(0.4 * (1 - a) * this.song).toFixed(3)})`;
        g.lineWidth = 2;
        g.beginPath();
        g.arc(hx, by - m * 0.02, a * m * 0.5, 0, TAU);
        g.stroke();
      }
    }

    // Bubbles from the blowhole now and then, and from the floor.
    if (this.rnd() < dt * 2.2) this.bubbles.push({ x: bx + dir * m * 0.18, y: by - m * 0.07, r: 1.5 + this.rnd() * 3, v: 30 + this.rnd() * 40 });
    if (this.rnd() < dt * 1.4) this.bubbles.push({ x: this.rnd() * w, y: h + 4, r: 1 + this.rnd() * 2.5, v: 25 + this.rnd() * 30 });
    for (const b of this.bubbles) {
      b.y -= b.v * dt;
      b.x += Math.sin(t * 3 + b.r * 5) * 8 * dt;
    }
    this.bubbles = this.bubbles.filter((b) => b.y > -6).slice(-60);
    g.strokeStyle = 'rgba(230, 250, 255, 0.55)';
    g.lineWidth = 1;
    for (const b of this.bubbles) {
      g.beginPath();
      g.arc(b.x, b.y, b.r, 0, TAU);
      g.stroke();
    }
  }

  /** A humpback, facing `dir`, head at the front of a body of length `len`. */
  private drawWhale(g: CanvasRenderingContext2D, cx: number, cy: number, len: number, t: number, dir: number, look: number, dark: boolean): void {
    const N = 20;
    const top: { x: number; y: number }[] = [];
    const bot: { x: number; y: number }[] = [];
    const spine = (i: number) => {
      const u = i / (N - 1); // 0 head .. 1 tail
      const wave = Math.sin(t * 1.1 - u * 3.4) * len * 0.035 * u * u;
      return { x: cx + dir * (0.5 - u) * len, y: cy + wave + look * len * 0.2 * (1 - u) };
    };
    for (let i = 0; i < N; i += 1) {
      const u = i / (N - 1);
      const p = spine(i);
      // Round head, full belly, a long thin tail stock.
      const thick = len * (0.012 + 0.13 * Math.sin(Math.PI * Math.min(1, (u + 0.06) / 0.86)) ** 0.62 * (1 - 0.55 * Math.max(0, u - 0.55) / 0.45));
      top.push({ x: p.x, y: p.y - thick * 0.78 });
      bot.push({ x: p.x, y: p.y + thick * (u < 0.55 ? 1.12 : 0.92) });
    }
    const tail = spine(N - 1);
    const flap = Math.sin(t * 1.1 - 3.4) * 0.35;
    const back = dark ? '#2a3d55' : '#33506e';
    const belly = dark ? '#7f93a8' : '#a9bccd';

    // The far pectoral fin, behind the body.
    this.fin(g, spine(5), len, dir, t, -1, back);
    // Fluke.
    g.fillStyle = back;
    g.save();
    g.translate(tail.x, tail.y);
    g.rotate(flap * dir);
    g.beginPath();
    g.moveTo(0, 0);
    g.quadraticCurveTo(-dir * len * 0.06, -len * 0.1, -dir * len * 0.13, -len * 0.12);
    g.quadraticCurveTo(-dir * len * 0.08, -len * 0.02, -dir * len * 0.1, 0);
    g.quadraticCurveTo(-dir * len * 0.08, len * 0.02, -dir * len * 0.13, len * 0.12);
    g.quadraticCurveTo(-dir * len * 0.06, len * 0.1, 0, 0);
    g.fill();
    g.restore();
    // Body: dark back, pale throat with grooves.
    const body = new Path2D();
    body.moveTo(top[0].x, top[0].y);
    for (let i = 1; i < N; i += 1) body.lineTo(top[i].x, top[i].y);
    for (let i = N - 1; i >= 0; i -= 1) body.lineTo(bot[i].x, bot[i].y);
    body.closePath();
    const bg = g.createLinearGradient(0, cy - len * 0.16, 0, cy + len * 0.18);
    bg.addColorStop(0, back);
    bg.addColorStop(0.55, back);
    bg.addColorStop(0.72, belly);
    bg.addColorStop(1, belly);
    g.fillStyle = bg;
    g.fill(body);
    g.save();
    g.clip(body);
    g.strokeStyle = 'rgba(30, 45, 65, 0.16)';
    g.lineWidth = Math.max(0.8, len * 0.0028);
    for (let k = 0; k < 5; k += 1) {
      g.beginPath();
      for (let i = 1; i < 10; i += 1) {
        const p = bot[i];
        const y = p.y - len * 0.012 * (k + 1);
        if (i === 1) g.moveTo(p.x, y); else g.lineTo(p.x, y);
      }
      g.stroke();
    }
    // Light from above on the back.
    const lg = g.createLinearGradient(0, cy - len * 0.16, 0, cy);
    lg.addColorStop(0, 'rgba(200, 235, 255, 0.28)');
    lg.addColorStop(1, 'rgba(200, 235, 255, 0)');
    g.fillStyle = lg;
    g.fillRect(cx - len, cy - len * 0.2, len * 2, len * 0.2);
    // Knobs on the head.
    g.fillStyle = 'rgba(15, 25, 40, 0.4)';
    for (let k = 0; k < 5; k += 1) {
      const p = top[Math.min(3, k)];
      g.beginPath();
      g.arc(p.x + dir * (k * len * 0.012), p.y + len * 0.02, len * 0.006, 0, TAU);
      g.fill();
    }
    g.restore();
    // Eye.
    const eye = spine(3);
    g.fillStyle = '#0b1018';
    g.beginPath();
    g.arc(eye.x, eye.y + len * 0.03, Math.max(1.2, len * 0.009), 0, TAU);
    g.fill();
    // The near pectoral fin, long and white-edged, rowing.
    this.fin(g, spine(5), len, dir, t, 1, belly);
  }

  private fin(g: CanvasRenderingContext2D, at: { x: number; y: number }, len: number, dir: number, t: number, near: number, col: string): void {
    const row = Math.sin(t * 0.9) * 0.25 + (near > 0 ? 0.55 : 0.35);
    g.save();
    g.translate(at.x, at.y + len * 0.06);
    g.rotate(dir * row);
    g.fillStyle = col;
    g.globalAlpha = near > 0 ? 1 : 0.75;
    g.beginPath();
    g.moveTo(0, 0);
    g.quadraticCurveTo(-dir * len * 0.08, len * 0.06, -dir * len * 0.3, len * 0.07);
    g.quadraticCurveTo(-dir * len * 0.1, len * 0.015, 0, -len * 0.015);
    g.fill();
    g.restore();
  }

  particleCount(): number {
    return this.motes.length + this.bubbles.length;
  }

  dispose(): void {
    this.motes = [];
    this.bubbles = [];
  }
}
