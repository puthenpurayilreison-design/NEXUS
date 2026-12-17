/**
 * Living Art — Stardust ambient companion field (r40 hyperdetail edition).
 *
 * Three parallax depth layers of twinkling motes with occasional meteor
 * streaks. Runs under the main stage in its own frame; capped at medium tier
 * by the engine so it never competes with the centerpiece.
 */
import type { LaScene, LaSceneId, LaFrameState } from '../laTypes';
import { TAU, mulberry32, rgba, stampGlow, paintBackdrop, particleBudget } from '../laUtils';

interface Mote { x: number; y: number; z: number; r: number; ph: number; vx: number }
interface Streak { x: number; y: number; vx: number; vy: number; life: number; max: number }

export class StardustScene implements LaScene {
  readonly id: LaSceneId = 'stardust';
  private motes: Mote[] = [];
  private streaks: Streak[] = [];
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
    const rnd = mulberry32(0x57ad05); // same picture at every size
    this.motes.length = 0;
    const budget = particleBudget(26, 'medium', s.intensity);
    for (let i = 0; i < budget; i++) {
      this.motes.push({
        x: rnd() * w,
        y: rnd() * h,
        z: 0.3 + rnd() * 0.7,
        r: 0.5 + rnd() * 1.6,
        ph: rnd() * TAU,
        vx: (rnd() - 0.5) * 14,
      });
    }
    this.streaks.length = 0;
  }

  click(_x: number, _y: number, _s: LaFrameState): void {
    /* ambient field stays calm on click */
  }

  frame(s: LaFrameState): void {
    const { g, w, h, dt, theme } = s;
    this.t += dt;
    const t = this.t;
    const alphaK = theme.appearance === 'dark' ? 0.9 : 0.7;

    paintBackdrop(g, w, h, theme, 0.42, 0.05);

    for (const m of this.motes) {
      m.x += m.vx * m.z * dt;
      m.y += Math.sin(t * 0.4 + m.ph) * 2.4 * dt;
      if (m.x > w + 6) m.x = -6;
      if (m.x < -6) m.x = w + 6;
      if (m.y > h + 6) m.y = -6;
      if (m.y < -6) m.y = h + 6;
      const tw = 0.5 + 0.5 * Math.sin(t * (1.4 + m.z) + m.ph);
      const a = (0.18 + 0.5 * m.z) * tw * alphaK;
      if (m.z > 0.75) stampGlow(g, '#cfe6ff', m.x, m.y, m.r * 3.4, a * 0.5);
      g.fillStyle = rgba({ r: 214, g: 232, b: 255 }, a);
      g.beginPath();
      g.arc(m.x, m.y, m.r * m.z, 0, TAU);
      g.fill();
    }

    // rare meteor streaks
    if (this.streaks.length < 2 && Math.random() < dt * 0.06) {
      const ang = 2.5 + Math.random() * 0.4;
      const sp = 200 + Math.random() * 120;
      this.streaks.push({
        x: Math.random() * w,
        y: Math.random() * h * 0.6,
        vx: Math.cos(ang) * sp,
        vy: Math.sin(ang) * sp,
        life: 0.6,
        max: 0.6,
      });
    }
    for (let i = this.streaks.length - 1; i >= 0; i--) {
      const st = this.streaks[i];
      st.life -= dt;
      st.x += st.vx * dt;
      st.y += st.vy * dt;
      if (st.life <= 0) {
        this.streaks.splice(i, 1);
        continue;
      }
      const q = st.life / st.max;
      g.strokeStyle = rgba({ r: 220, g: 236, b: 255 }, q * 0.6 * alphaK);
      g.lineWidth = 1.3;
      g.beginPath();
      g.moveTo(st.x, st.y);
      g.lineTo(st.x - st.vx * 0.07, st.y - st.vy * 0.07);
      g.stroke();
      stampGlow(g, '#d8ecff', st.x, st.y, 4, q * 0.6 * alphaK);
    }
  }

  particleCount(): number {
    return this.motes.length + this.streaks.length;
  }

  dispose(): void {
    this.motes.length = 0;
    this.streaks.length = 0;
  }
}
