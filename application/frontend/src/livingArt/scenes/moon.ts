/**
 * Living Art — Moon (r40 hyperdetail edition).
 *
 * Fully-shaded lunar body: prerendered regolith map with 3D craters (offset
 * floors, lit far walls, bright rims, central peaks and young ejecta ray
 * systems), slow rotation scroll, dynamic terminator with limb darkening,
 * earthshine fill, thin blue atmosphere limb and orbiting dust that passes
 * behind and in front of the disc.
 */
import type { LaScene, LaSceneId, LaFrameState } from '../laTypes';
import { TAU, mulberry32, rgba, stampGlow, paintBackdrop, particleBudget, paintSphereShade, makeStars, drawStars } from '../laUtils';
import { makeMoonTexture } from './textureKit';

interface Dust { a: number; rx: number; ry: number; sp: number; r: number; tilt: number; al: number; x: number; y: number; front: boolean }
interface Pulse { x: number; y: number; r: number; life: number; max: number }

export class MoonScene implements LaScene {
  readonly id: LaSceneId = 'moon';
  private tex: ReturnType<typeof makeMoonTexture> | null = null;
  private dust: Dust[] = [];
  private stars: ReturnType<typeof makeStars> = [];
  private pulses: Pulse[] = [];
  private t = 0;
  private cx = 0;
  private cy = 0;
  private R = 110;

  init(s: LaFrameState): void {
    this.t = 0;
    this.tex = makeMoonTexture(512, 0x1d02a);
    this.rebuild(s);
  }

  resize(s: LaFrameState): void {
    this.rebuild(s);
  }

  private rebuild(s: LaFrameState): void {
    const { w, h } = s;
    this.cx = w * 0.5;
    this.cy = h * 0.5;
    this.R = Math.max(36, Math.min(w, h) * 0.41); // as large as the 3D one
    const rnd = mulberry32(0x707a); // same picture at every size
    this.dust.length = 0;
    const budget = particleBudget(40, s.tier, s.intensity);
    for (let i = 0; i < budget; i++) {
      const rx = this.R * (1.18 + rnd() * 0.8);
      this.dust.push({
        a: rnd() * TAU,
        rx,
        ry: rx * (0.2 + rnd() * 0.1),
        sp: (0.12 + rnd() * 0.3) * (rnd() > 0.5 ? 1 : -1),
        r: 0.7 + rnd() * 1.6,
        tilt: -0.16 + rnd() * 0.32,
        al: 0.35 + rnd() * 0.5,
        x: 0,
        y: 0,
        front: false,
      });
    }
    this.stars = makeStars(particleBudget(120, s.tier, s.intensity), 0xb00b5, 8);
    this.pulses.length = 0;
  }

  click(x: number, y: number, _s: LaFrameState): void {
    this.pulses.push({ x, y, r: 4, life: 0.8, max: 0.8 });
    if (this.pulses.length > 5) this.pulses.splice(0, this.pulses.length - 5);
  }

  frame(s: LaFrameState): void {
    const { g, w, h, dt, theme } = s;
    this.t += dt;
    const t = this.t;
    const R = this.R;
    const cx = this.cx + Math.sin(t * 0.043) * w * 0.015;
    const cy = this.cy + Math.cos(t * 0.037) * h * 0.012;
    const light = theme.appearance === 'dark';
    const alphaK = light ? 1 : 0.9;

    paintBackdrop(g, w, h, theme, 0.55, 0.06);
    drawStars(g, this.stars, w, h, t, light ? 0.85 : 0.45, theme.accentHex);

    // ambient halo behind the disc
    stampGlow(g, '#7fb4ff', cx, cy, R * 2.3, 0.10 * alphaK);
    stampGlow(g, theme.accentHex, cx, cy, R * 1.7, 0.07 * alphaK);

    // orbiting dust — far half (behind the disc)
    for (const d of this.dust) {
      d.a += d.sp * dt;
      d.x = cx + Math.cos(d.a) * d.rx;
      d.y = cy + Math.sin(d.a) * d.ry + Math.sin(d.tilt) * d.rx * 0.12;
      d.front = Math.sin(d.a) > 0;
    }
    for (const d of this.dust) {
      if (d.front) continue;
      this.drawDust(g, d, t, alphaK);
    }

    // lunar disc — scrolled texture inside the clip
    g.save();
    g.beginPath();
    g.arc(cx, cy, R, 0, TAU);
    g.clip();
    const tw = R * 2.16;
    const scroll = (t * 2.4) % tw;
    if (this.tex) {
      g.drawImage(this.tex.canvas, cx - R - scroll, cy - R * 1.08, tw, tw);
      g.drawImage(this.tex.canvas, cx - R - scroll + tw, cy - R * 1.08, tw, tw);
    }
    // earthshine — faint fill on the night side
    const la = -2.35 + 0.12 * Math.sin(t * 0.05);
    const earth = g.createRadialGradient(cx - Math.cos(la) * R, cy - Math.sin(la) * R, R * 0.1, cx - Math.cos(la) * R, cy - Math.sin(la) * R, R * 1.4);
    earth.addColorStop(0, `rgba(110,145,205,${(0.10 * alphaK).toFixed(3)})`);
    earth.addColorStop(1, 'rgba(110,145,205,0)');
    g.fillStyle = earth;
    g.fillRect(cx - R, cy - R, R * 2, R * 2);

    // 3D shading pass — terminator, limb darkening, lit rim
    paintSphereShade(g, cx, cy, R, la, {
      hiAlpha: 0.15,
      darkAlpha: 0.64,
      rimHex: '#9db8d8',
      rimAlpha: 0.30,
      dark: { r: 3, g: 7, b: 17 },
    });
    g.restore();

    // thin blue atmosphere limb
    g.strokeStyle = `rgba(140,180,255,${(0.26 * alphaK).toFixed(3)})`;
    g.lineWidth = 2;
    g.beginPath();
    g.arc(cx, cy, R * 1.012, 0, TAU);
    g.stroke();
    g.strokeStyle = `rgba(120,170,255,${(0.12 * alphaK).toFixed(3)})`;
    g.lineWidth = 5;
    g.beginPath();
    g.arc(cx, cy, R * 1.03, la - 1.4, la + 1.4);
    g.stroke();

    // orbiting dust — near half
    for (const d of this.dust) {
      if (!d.front) continue;
      this.drawDust(g, d, t, alphaK);
    }

    // click pulse rings
    for (let i = this.pulses.length - 1; i >= 0; i--) {
      const p = this.pulses[i];
      p.life -= dt;
      p.r += dt * 150;
      if (p.life <= 0) {
        this.pulses.splice(i, 1);
        continue;
      }
      g.strokeStyle = rgba({ r: 170, g: 205, b: 255 }, (p.life / p.max) * 0.4);
      g.lineWidth = 2;
      g.beginPath();
      g.arc(p.x, p.y, p.r, 0, TAU);
      g.stroke();
    }
  }

  private drawDust(g: CanvasRenderingContext2D, d: Dust, t: number, alphaK: number): void {
    const tw = 0.6 + 0.4 * Math.sin(t * 2.2 + d.a * 3);
    stampGlow(g, '#bcd8ff', d.x, d.y, d.r * 2.6, d.al * tw * alphaK * 0.7);
    g.fillStyle = rgba({ r: 205, g: 224, b: 255 }, d.al * tw * alphaK);
    g.beginPath();
    g.arc(d.x, d.y, d.r, 0, TAU);
    g.fill();
  }

  particleCount(): number {
    return this.dust.length;
  }

  dispose(): void {
    this.tex = null;
    this.dust.length = 0;
    this.stars.length = 0;
    this.pulses.length = 0;
  }
}
