/**
 * Living Art — Planets (r40 hyperdetail edition).
 *
 * A miniature cosmic system: banded gas giant with a swirling storm oval and a
 * Cassini-divided ring system drawn in true front/back halves, a cratered
 * rocky world with drifting clouds and night-side city lights, a glinting ice
 * world, shaded moons on elliptical orbits, parallax starfields and shooting
 * stars. Every body gets a real 3D shading pass.
 */
import type { LaScene, LaSceneId, LaFrameState } from '../laTypes';
import {
  TAU, mulberry32, rgba, stampGlow, paintBackdrop, particleBudget, paintSphereShade,
  makeStars, drawStars,
} from '../laUtils';
import { makeBandTexture, makeRingStrip, makeCraterTexture, makeCityLights, makeCloudTexture } from './textureKit';

interface Moon { body: 0 | 1; R: number; orbR: number; ryK: number; sp: number; a: number; tilt: number; x: number; y: number; front: boolean }
interface Ring { x: number; y: number; r: number; life: number; max: number }
interface Shooter { x: number; y: number; vx: number; vy: number; life: number; max: number }

export class PlanetsScene implements LaScene {
  readonly id: LaSceneId = 'planets';
  private bandTex: ReturnType<typeof makeBandTexture> | null = null;
  private ringTex: ReturnType<typeof makeRingStrip> | null = null;
  private rockTex: ReturnType<typeof makeCraterTexture> | null = null;
  private cityTex: ReturnType<typeof makeCityLights> | null = null;
  private cloudTex: ReturnType<typeof makeCloudTexture> | null = null;
  private iceTex: ReturnType<typeof makeBandTexture> | null = null;
  private moons: Moon[] = [];
  private rings: Ring[] = [];
  private shooters: Shooter[] = [];
  private starsA: ReturnType<typeof makeStars> = [];
  private starsB: ReturnType<typeof makeStars> = [];
  private starsC: ReturnType<typeof makeStars> = [];
  private t = 0;
  private gas = { x: 0, y: 0, R: 60 };
  private rock = { x: 0, y: 0, R: 40 };
  private ice = { x: 0, y: 0, R: 34 };

  init(s: LaFrameState): void {
    this.t = 0;
    this.bandTex = makeBandTexture(360, 140, 0x63a17, [
      { r: 214, g: 178, b: 128 },
      { r: 176, g: 128, b: 84 },
      { r: 235, g: 214, b: 176 },
      { r: 150, g: 104, b: 70 },
      { r: 198, g: 156, b: 110 },
    ]);
    this.ringTex = makeRingStrip(260, 36, 0x7712, { r: 224, g: 204, b: 168 }, { r: 168, g: 142, b: 110 });
    this.rockTex = makeCraterTexture(256, 256, 0x5133d, { r: 148, g: 122, b: 96 }, { r: 88, g: 70, b: 54 }, 42);
    this.cityTex = makeCityLights(256, 0x9821, { r: 255, g: 196, b: 120 });
    this.cloudTex = makeCloudTexture(180, 0x44c2, { r: 235, g: 240, b: 250 }, 4);
    this.iceTex = makeBandTexture(300, 140, 0x2211f, [
      { r: 196, g: 220, b: 244 },
      { r: 148, g: 186, b: 226 },
      { r: 226, g: 240, b: 252 },
      { r: 120, g: 160, b: 210 },
      { r: 178, g: 208, b: 238 },
    ]);
    this.rebuild(s);
  }

  resize(s: LaFrameState): void {
    this.rebuild(s);
  }

  private rebuild(s: LaFrameState): void {
    const { w, h } = s;
    const m = Math.min(w, h);
    this.gas = { x: w * 0.34, y: h * 0.52, R: m * 0.21 };
    this.rock = { x: w * 0.72, y: h * 0.28, R: m * 0.115 };
    this.ice = { x: w * 0.80, y: h * 0.74, R: m * 0.092 };
    const rnd = mulberry32(0x915a7); // same picture at every size
    this.moons.length = 0;
    const specs: { body: 0 | 1; R: number; orbR: number; ryK: number; sp: number }[] = [
      { body: 0, R: this.gas.R * 0.12, orbR: this.gas.R * 1.9, ryK: 0.32, sp: 0.35 },
      { body: 1, R: this.rock.R * 0.26, orbR: this.rock.R * 2.3, ryK: 0.4, sp: 0.7 },
      { body: 1, R: this.rock.R * 0.20, orbR: this.rock.R * 3.1, ryK: 0.36, sp: 0.45 },
    ];
    for (const sp of specs) {
      this.moons.push({ ...sp, a: rnd() * TAU, tilt: -0.2 + rnd() * 0.4, x: 0, y: 0, front: false });
    }
    this.rings.length = 0;
    this.shooters.length = 0;
    this.starsA = makeStars(particleBudget(90, s.tier, s.intensity), 0xc0de1, 10);
    this.starsB = makeStars(particleBudget(60, s.tier, s.intensity), 0xd02e2, 7);
    this.starsC = makeStars(particleBudget(34, s.tier, s.intensity), 0xe03e3, 5);
  }

  click(x: number, y: number, _s: LaFrameState): void {
    this.rings.push({ x, y, r: 4, life: 0.9, max: 0.9 });
    if (this.rings.length > 5) this.rings.splice(0, this.rings.length - 5);
  }

  frame(s: LaFrameState): void {
    const { g, w, h, dt, theme } = s;
    this.t += dt;
    const t = this.t;
    const dark = theme.appearance === 'dark';
    const alphaK = dark ? 1 : 0.92;

    paintBackdrop(g, w, h, theme, 0.55, 0.08);

    // parallax star layers
    for (let layer = 0; layer < 3; layer++) {
      const speed = [1.6, 3.2, 5.4][layer];
      const stars = [this.starsA, this.starsB, this.starsC][layer];
      const alpha = [0.55, 0.75, 0.95][layer];
      const xoff = -((t * speed) % w);
      g.save();
      g.translate(xoff, 0);
      drawStars(g, stars, w, h, t, alpha * alphaK, theme.accentHex);
      g.translate(w, 0);
      drawStars(g, stars, w, h, t, alpha * alphaK, theme.accentHex);
      g.restore();
    }

    // occasional shooting star
    if (this.shooters.length < 2 && Math.random() < dt * 0.12) {
      const sx = Math.random() * w * 0.8 + w * 0.1;
      const sy = Math.random() * h * 0.4;
      const ang = 2.4 + Math.random() * 0.5;
      const sp = 260 + Math.random() * 180;
      this.shooters.push({ x: sx, y: sy, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, life: 0.7, max: 0.7 });
    }
    for (let i = this.shooters.length - 1; i >= 0; i--) {
      const sh = this.shooters[i];
      sh.life -= dt;
      sh.x += sh.vx * dt;
      sh.y += sh.vy * dt;
      if (sh.life <= 0) {
        this.shooters.splice(i, 1);
        continue;
      }
      const q = sh.life / sh.max;
      g.strokeStyle = rgba({ r: 220, g: 235, b: 255 }, q * 0.75 * alphaK);
      g.lineWidth = 1.6;
      g.beginPath();
      g.moveTo(sh.x, sh.y);
      g.lineTo(sh.x - sh.vx * 0.09, sh.y - sh.vy * 0.09);
      g.stroke();
      stampGlow(g, '#cfe4ff', sh.x, sh.y, 5, q * 0.7);
    }

    // moons — far half first
    for (const mo of this.moons) {
      mo.a += mo.sp * dt;
      const c = mo.body === 0 ? this.gas : this.rock;
      mo.x = c.x + Math.cos(mo.a) * mo.orbR;
      mo.y = c.y + Math.sin(mo.a) * mo.orbR * mo.ryK + Math.sin(mo.tilt) * mo.orbR * 0.18;
      mo.front = Math.sin(mo.a) > 0;
      // faint orbit trace
      g.strokeStyle = rgba({ r: 150, g: 190, b: 240 }, 0.10 * alphaK);
      g.lineWidth = 1;
      g.beginPath();
      g.ellipse(c.x, c.y, mo.orbR, mo.orbR * mo.ryK, 0, 0, TAU);
      g.stroke();
    }
    for (const mo of this.moons) {
      if (!mo.front) this.drawMoon(g, mo, t, alphaK);
    }

    this.drawGasGiant(g, t, alphaK);
    this.drawRockyWorld(g, t, alphaK, dark);
    this.drawIceWorld(g, t, alphaK);

    for (const mo of this.moons) {
      if (mo.front) this.drawMoon(g, mo, t, alphaK);
    }

    // click pulse rings
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.life -= dt;
      r.r += dt * 190;
      if (r.life <= 0) {
        this.rings.splice(i, 1);
        continue;
      }
      g.strokeStyle = rgba({ r: 190, g: 215, b: 255 }, (r.life / r.max) * 0.42 * alphaK);
      g.lineWidth = 2;
      g.beginPath();
      g.arc(r.x, r.y, r.r, 0, TAU);
      g.stroke();
    }
  }

  private drawGasGiant(g: CanvasRenderingContext2D, t: number, alphaK: number): void {
    const { x: gx, y: gy, R } = this.gas;
    // back half of the rings
    this.drawRingHalf(g, gx, gy, R, t, alphaK, true);

    g.save();
    g.beginPath();
    g.arc(gx, gy, R, 0, TAU);
    g.clip();
    const tw = R * 2.1;
    const off = (t * 7) % tw;
    if (this.bandTex) {
      g.drawImage(this.bandTex.canvas, gx - R - off, gy - R * 1.05, tw, R * 2.1);
      g.drawImage(this.bandTex.canvas, gx - R - off + tw, gy - R * 1.05, tw, R * 2.1);
    }
    // polar darkening
    const pol = g.createLinearGradient(0, gy - R, 0, gy + R);
    pol.addColorStop(0, 'rgba(60,30,10,0.35)');
    pol.addColorStop(0.25, 'rgba(60,30,10,0)');
    pol.addColorStop(0.75, 'rgba(60,30,10,0)');
    pol.addColorStop(1, 'rgba(50,26,8,0.38)');
    g.fillStyle = pol;
    g.fillRect(gx - R, gy - R, R * 2, R * 2);

    // great storm oval with rotating swirl, projected with the rotation
    const lon = t * 0.10 % TAU;
    const cl = Math.cos(lon);
    if (cl > 0.05) {
      const sx = gx + Math.sin(lon) * R * 0.88;
      const sy = gy + R * 0.34;
      const sr = R * 0.22 * (0.4 + 0.6 * cl);
      g.fillStyle = `rgba(226,116,72,${(0.6 * cl).toFixed(3)})`;
      g.beginPath();
      g.ellipse(sx, sy, sr, sr * 0.55, 0, 0, TAU);
      g.fill();
      g.strokeStyle = `rgba(245,205,160,${(0.5 * cl).toFixed(3)})`;
      g.lineWidth = 1.4;
      for (let k = 0; k < 2; k++) {
        const a0 = t * (1.1 + k * 0.4) + k * 2;
        g.beginPath();
        g.ellipse(sx, sy, sr * (0.55 + k * 0.28), sr * (0.30 + k * 0.16), a0 * 0.3, a0, a0 + 2.1);
        g.stroke();
      }
    }

    // ring shadow band across the disc
    g.save();
    g.translate(gx, gy);
    g.rotate(-0.30);
    g.fillStyle = 'rgba(40,20,8,0.30)';
    g.fillRect(-R, -R * 0.16, R * 2, R * 0.10);
    g.fillRect(-R, R * 0.06, R * 2, R * 0.05);
    g.restore();

    paintSphereShade(g, gx, gy, R, -2.3, {
      hiAlpha: 0.30,
      darkAlpha: 0.58,
      rimHex: '#ffd9a8',
      rimAlpha: 0.42,
      dark: { r: 22, g: 12, b: 6 },
    });
    g.restore();
    // front half of the rings
    this.drawRingHalf(g, gx, gy, R, t, alphaK, false);
    stampGlow(g, '#f2c98c', gx, gy, R * 1.9, 0.10 * alphaK);
  }

  private drawRingHalf(g: CanvasRenderingContext2D, gx: number, gy: number, R: number, t: number, alphaK: number, back: boolean): void {
    if (!this.ringTex) return;
    const Rr = R * 1.85;
    g.save();
    g.translate(gx, gy);
    g.rotate(-0.30);
    g.scale(1, 0.30);
    g.beginPath();
    if (back) g.rect(-Rr * 1.2, -Rr * 1.2, Rr * 2.4, Rr * 1.2);
    else g.rect(-Rr * 1.2, 0, Rr * 2.4, Rr * 1.2);
    g.clip();
    g.globalAlpha = alphaK * (back ? 0.75 : 0.95);
    g.drawImage(this.ringTex.canvas, -Rr, -Rr * 0.5, Rr * 2, Rr);
    if (!back) {
      // sheen highlight on the front arc
      g.globalCompositeOperation = 'lighter';
      g.globalAlpha = alphaK * 0.22 + 0.08 * Math.sin(t * 0.8);
      g.drawImage(this.ringTex.canvas, -Rr, -Rr * 0.5, Rr * 2, Rr);
      g.globalCompositeOperation = 'source-over';
    }
    g.restore();
    g.globalAlpha = 1;
  }

  private drawRockyWorld(g: CanvasRenderingContext2D, t: number, alphaK: number, dark: boolean): void {
    const { x: rx, y: ry, R } = this.rock;
    g.save();
    g.beginPath();
    g.arc(rx, ry, R, 0, TAU);
    g.clip();
    const tw = R * 2.1;
    const off = (t * 5) % tw;
    if (this.rockTex) {
      g.drawImage(this.rockTex.canvas, rx - R - off, ry - R * 1.05, tw, tw);
      g.drawImage(this.rockTex.canvas, rx - R - off + tw, ry - R * 1.05, tw, tw);
    }
    if (this.cloudTex) {
      g.globalCompositeOperation = 'screen';
      g.globalAlpha = 0.34;
      const off2 = (t * 11) % (R * 2.3);
      g.drawImage(this.cloudTex.canvas, rx - R - off2, ry - R * 1.1, R * 2.3, R * 2.3);
      g.drawImage(this.cloudTex.canvas, rx - R - off2 + R * 2.3, ry - R * 1.1, R * 2.3, R * 2.3);
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'source-over';
    }
    // night-side city lights — drawn before the shade dims the lit half
    if (this.cityTex) {
      g.globalCompositeOperation = 'lighter';
      g.globalAlpha = 0.85 * alphaK * (dark ? 1 : 0.6);
      const off3 = (t * 5) % tw;
      g.drawImage(this.cityTex.canvas, rx - R - off3, ry - R * 1.05, tw, tw);
      g.drawImage(this.cityTex.canvas, rx - R - off3 + tw, ry - R * 1.05, tw, tw);
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'source-over';
    }
    paintSphereShade(g, rx, ry, R, -2.2 + 0.08 * Math.sin(t * 0.07), {
      hiAlpha: 0.16,
      darkAlpha: 0.70,
      rimHex: '#e8d2b0',
      rimAlpha: 0.34,
      dark: { r: 8, g: 6, b: 4 },
    });
    g.restore();
    stampGlow(g, '#caa27a', rx, ry, R * 1.9, 0.07 * alphaK);
  }

  private drawIceWorld(g: CanvasRenderingContext2D, t: number, alphaK: number): void {
    const { x: ix, y: iy, R } = this.ice;
    g.save();
    g.beginPath();
    g.arc(ix, iy, R, 0, TAU);
    g.clip();
    const tw = R * 2.1;
    const off = (t * 6) % tw;
    if (this.iceTex) {
      g.drawImage(this.iceTex.canvas, ix - R - off, iy - R * 1.05, tw, R * 2.1);
      g.drawImage(this.iceTex.canvas, ix - R - off + tw, iy - R * 1.05, tw, R * 2.1);
    }
    paintSphereShade(g, ix, iy, R, -2.0 + 0.1 * Math.sin(t * 0.09), {
      hiAlpha: 0.52,
      darkAlpha: 0.55,
      rimHex: '#dfeeff',
      rimAlpha: 0.55,
      dark: { r: 6, g: 14, b: 30 },
    });
    // glinting specular
    g.globalCompositeOperation = 'screen';
    const gl = g.createRadialGradient(ix - R * 0.42, iy - R * 0.42, 0, ix - R * 0.42, iy - R * 0.42, R * 0.5);
    gl.addColorStop(0, `rgba(255,255,255,${(0.42 + 0.1 * Math.sin(t * 1.3)).toFixed(3)})`);
    gl.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gl;
    g.fillRect(ix - R, iy - R, R * 2, R * 2);
    g.globalCompositeOperation = 'source-over';
    g.restore();
    stampGlow(g, '#bfe0ff', ix, iy, R * 1.8, 0.12 * alphaK);
  }

  private drawMoon(g: CanvasRenderingContext2D, mo: Moon, t: number, alphaK: number): void {
    const R = mo.R;
    g.save();
    g.beginPath();
    g.arc(mo.x, mo.y, R, 0, TAU);
    g.clip();
    const base = mo.body === 0 ? { r: 172, g: 158, b: 138 } : { r: 150, g: 140, b: 126 };
    g.fillStyle = rgba(base, 1);
    g.fillRect(mo.x - R, mo.y - R, R * 2, R * 2);
    g.fillStyle = rgba({ r: base.r - 60, g: base.g - 55, b: base.b - 48 }, 0.7);
    g.beginPath();
    g.arc(mo.x + R * 0.3, mo.y + R * 0.3, R * 0.75, 0, TAU);
    g.fill();
    g.fillStyle = rgba({ r: base.r + 40, g: base.g + 40, b: base.b + 36 }, 0.5);
    g.beginPath();
    g.arc(mo.x - R * 0.2, mo.y - R * 0.3, R * 0.4, 0, TAU);
    g.fill();
    paintSphereShade(g, mo.x, mo.y, R, -2.3, { hiAlpha: 0.24, darkAlpha: 0.5, rimHex: '#cfd8e6', rimAlpha: 0.3 });
    g.restore();
    stampGlow(g, '#c9d6ea', mo.x, mo.y, R * 1.7, 0.10 * alphaK * (0.8 + 0.2 * Math.sin(t * 1.4 + mo.a)));
  }

  particleCount(): number {
    return this.moons.length + this.rings.length + this.shooters.length;
  }

  dispose(): void {
    this.bandTex = null;
    this.ringTex = null;
    this.rockTex = null;
    this.cityTex = null;
    this.cloudTex = null;
    this.iceTex = null;
    this.moons.length = 0;
    this.rings.length = 0;
    this.shooters.length = 0;
    this.starsA.length = 0;
    this.starsB.length = 0;
    this.starsC.length = 0;
  }
}
