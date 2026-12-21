/**
 * Living Art — Stardust.
 *
 * A spiral galaxy made of dust: two arms of thousands of grains that turn round a warm
 * core (inner ones faster, as in a real galaxy), blue young stars along the arms, dark
 * lanes of dust between them, a field of distant stars and now and then a falling star.
 * The galaxy is seen a little tilted, so it has depth. The pointer pulls the dust toward
 * it like gravity; a click lights a supernova that flares and fades.
 */
import type { LaScene, LaSceneId, LaFrameState } from '../laTypes';
import { TAU, mulberry32, stampGlow, particleBudget, makeStars, drawStars } from '../laUtils';

interface Grain { r: number; a: number; z: number; size: number; hue: number; bright: number }
interface Streak { x: number; y: number; vx: number; vy: number; life: number }
interface Nova { x: number; y: number; age: number }

const ARMS = 2;

export class StardustScene implements LaScene {
  readonly id: LaSceneId = 'stardust';
  private grains: Grain[] = [];
  private stars: ReturnType<typeof makeStars> = [];
  private streaks: Streak[] = [];
  private novas: Nova[] = [];
  private pull = { x: 0, y: 0, k: 0 };
  private t = 0;
  private rnd = mulberry32(0x57ad05);

  init(s: LaFrameState): void {
    this.t = 0;
    this.rebuild(s);
  }

  resize(s: LaFrameState): void {
    this.rebuild(s);
  }

  private rebuild(s: LaFrameState): void {
    const rnd = mulberry32(0x57ad05); // the same galaxy at every size
    const n = particleBudget(2600, s.tier, s.intensity);
    this.grains = [];
    for (let i = 0; i < n; i += 1) {
      // Most grains on the arms, thick near the core; the rest a soft haze between them.
      const onArm = rnd() < 0.62;
      const r = 0.04 + Math.pow(rnd(), 0.7) * 0.96;
      const arm = Math.floor(rnd() * ARMS);
      const g1 = rnd() + rnd() + rnd() - 1.5; // bell-shaped spread across the arm
      const spread = (onArm ? 1.3 : 3.2) * (0.3 + r * 0.7) * g1 * 0.5;
      const a = arm * (TAU / ARMS) + Math.log(r * 9 + 1) * 2.3 + spread;
      const kind = rnd();
      const young = onArm && r > 0.22 && kind < 0.16; // blue young stars
      const nebula = onArm && r > 0.3 && kind > 0.985; // pink star-forming knots
      this.grains.push({
        r,
        a,
        z: (rnd() - 0.5) * 0.07 * (1 - r * 0.6),
        size: nebula ? 2.4 + rnd() * 1.6 : young ? 1.3 + rnd() * 1.1 : 0.6 + rnd() * 0.9,
        hue: nebula ? 335 + rnd() * 15 : young ? 205 + rnd() * 20 : r < 0.22 ? 34 + rnd() * 12 : 210 + rnd() * 30,
        bright: nebula ? 0.75 : young ? 0.95 : onArm ? 0.4 + rnd() * 0.45 : 0.3 + rnd() * 0.35,
      });
    }
    this.stars = makeStars(particleBudget(90, s.tier, s.intensity), 0x5a11, 9);
    this.streaks = [];
    this.novas = [];
  }

  click(x: number, y: number): void {
    this.novas.push({ x, y, age: 0 });
  }

  frame(s: LaFrameState): void {
    const { g, w, h, dt, theme, pointer } = s;
    this.t += dt;
    const t = this.t;
    const m = Math.min(w, h);
    const dark = theme.appearance === 'dark';
    const cx = w / 2, cy = h / 2;
    const R = m * 0.46;
    const tilt = 0.76 + Math.sin(t * 0.05) * 0.04; // seen a little from above
    const spin = 0.11 + Math.sin(t * 0.03) * 0.01;

    // Deep space.
    const bg = g.createRadialGradient(cx, cy, m * 0.02, cx, cy, m * 0.75);
    bg.addColorStop(0, dark ? '#1d1630' : '#2b2650');
    bg.addColorStop(0.5, dark ? '#0b0b1d' : '#17173a');
    bg.addColorStop(1, dark ? '#03040b' : '#0d0e26');
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);
    drawStars(g, this.stars, w, h, t, 0.75, '#ffffff');

    // The pointer pulls, gently, and lets go gently.
    const aim = pointer.inside ? 1 : 0;
    this.pull.k += (aim - this.pull.k) * (1 - Math.exp(-dt * 2.5));
    if (pointer.inside) {
      this.pull.x += (pointer.x - this.pull.x) * (1 - Math.exp(-dt * 6));
      this.pull.y += (pointer.y - this.pull.y) * (1 - Math.exp(-dt * 6));
    }

    // Halo and core.
    stampGlow(g, '#ffb36b', cx, cy, R * 0.9, 0.28);
    stampGlow(g, '#ffe2b0', cx, cy, R * 0.32, 0.75);

    // The grains: inner ones turn faster.
    g.globalCompositeOperation = 'lighter';
    const ca = Math.cos(0.4), sa = Math.sin(0.4); // the galaxy's own slant on the screen
    for (const p of this.grains) {
      const a = p.a + t * spin / (0.25 + p.r);
      let x = Math.cos(a) * p.r * R;
      let y = Math.sin(a) * p.r * R * tilt + p.z * R;
      const sx = x * ca - y * sa, sy = x * sa + y * ca;
      x = cx + sx;
      y = cy + sy;
      if (this.pull.k > 0.01) {
        const dx = this.pull.x - x, dy = this.pull.y - y, d = Math.hypot(dx, dy) + 1;
        const f = (this.pull.k * m * 0.06) / (1 + (d / (m * 0.18)) ** 2);
        x += (dx / d) * f;
        y += (dy / d) * f;
      }
      const tw = 0.75 + 0.25 * Math.sin(t * 2 + p.a * 13);
      const light = 50 + 30 * p.bright;
      g.fillStyle = `hsla(${p.hue.toFixed(0)}, ${p.hue > 300 ? 75 : p.hue > 180 ? (p.bright > 0.9 ? 90 : 35) : 65}%, ${light.toFixed(0)}%, ${(p.bright * tw * 0.55).toFixed(3)})`;
      g.fillRect(x - p.size / 2, y - p.size / 2, p.size, p.size);
      if (p.size > 2.3 && s.tier !== 'low') stampGlow(g, p.hue > 300 ? '#ff7fb6' : '#9cc8ff', x, y, p.size * 2.6, 0.16 * tw);
    }
    g.globalCompositeOperation = 'source-over';

    // Falling stars, rarely.
    if (this.streaks.length < 2 && this.rnd() < dt * 0.12) {
      const ang = 2.4 + this.rnd() * 0.5;
      const sp = m * (0.9 + this.rnd() * 0.5);
      this.streaks.push({ x: this.rnd() * w, y: this.rnd() * h * 0.5, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, life: 0.7 });
    }
    for (const st of this.streaks) {
      st.life -= dt;
      st.x += st.vx * dt;
      st.y += st.vy * dt;
      const q = Math.max(0, st.life / 0.7);
      const tail = g.createLinearGradient(st.x, st.y, st.x - st.vx * 0.12, st.y - st.vy * 0.12);
      tail.addColorStop(0, `rgba(235, 245, 255, ${(0.85 * q).toFixed(3)})`);
      tail.addColorStop(1, 'rgba(235, 245, 255, 0)');
      g.strokeStyle = tail;
      g.lineWidth = 1.4;
      g.beginPath();
      g.moveTo(st.x, st.y);
      g.lineTo(st.x - st.vx * 0.12, st.y - st.vy * 0.12);
      g.stroke();
    }
    this.streaks = this.streaks.filter((st) => st.life > 0);

    // Supernovae: a flare that swells and fades with a ring.
    for (const n of this.novas) n.age += dt;
    this.novas = this.novas.filter((n) => n.age < 2.6);
    g.globalCompositeOperation = 'lighter';
    for (const n of this.novas) {
      const up = Math.min(1, n.age / 0.35);
      const fade = 1 - Math.max(0, (n.age - 0.35) / 2.25);
      stampGlow(g, '#fff2d6', n.x, n.y, m * (0.05 + 0.12 * up), up * fade * 0.9);
      stampGlow(g, '#8fd0ff', n.x, n.y, m * (0.1 + 0.25 * up), up * fade * 0.4);
      g.strokeStyle = `rgba(190, 225, 255, ${(0.5 * fade).toFixed(3)})`;
      g.lineWidth = 1.2;
      g.beginPath();
      g.arc(n.x, n.y, m * 0.04 + n.age * m * 0.12, 0, TAU);
      g.stroke();
    }
    g.globalCompositeOperation = 'source-over';
  }

  particleCount(): number {
    return this.grains.length + this.stars.length + this.streaks.length;
  }

  dispose(): void {
    this.grains = [];
    this.stars = [];
    this.streaks = [];
    this.novas = [];
  }
}
