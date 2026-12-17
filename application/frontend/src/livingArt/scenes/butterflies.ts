/**
 * Living Art — Butterflies (r40 hyperdetail edition).
 *
 * Auroral wing dancers: three species with prerendered wing textures (vein
 * networks, ringed spots, scalloped edges), perspective foreshortening on the
 * flap, iridescent wing shimmer, segmented bodies with curling antennae,
 * burst-and-glide locomotion with non-repeating noise trajectories, wingtip
 * trails, curiosity toward the pointer and sparkle dust at flap peaks.
 */
import type { LaScene, LaSceneId, LaFrameState } from '../laTypes';
import { TAU, clamp, lerp, mulberry32, noise1, rgba, stampGlow, paintBackdrop, particleBudget } from '../laUtils';
import { makeWingTexture } from './textureKit';

interface Species { membrane: { r: number; g: number; b: number }; membraneDark: { r: number; g: number; b: number }; spot: { r: number; g: number; b: number }; glow: string; tex: ReturnType<typeof makeWingTexture> | null; shimmerA: HTMLCanvasElement | null; shimmerB: HTMLCanvasElement | null }

/** Wing-alpha-masked tint silhouette — shimmer must never paint outside the wing shape. */
function makeSilhouette(src: HTMLCanvasElement, color: string): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = src.width;
  c.height = src.height;
  const cg = c.getContext('2d')!;
  cg.drawImage(src, 0, 0);
  cg.globalCompositeOperation = 'source-in';
  cg.fillStyle = color;
  cg.fillRect(0, 0, c.width, c.height);
  return c;
}
interface Fly { x: number; y: number; heading: number; spd: number; ph: number; ph2: number; burst: boolean; burstT: number; species: number; size: number }
interface Trail { x: number; y: number; life: number; max: number; r: number; species: number }
interface Dust { x: number; y: number; vx: number; vy: number; life: number; max: number; species: number }

const SPECIES_COUNT = 3;
const FLIES = 6;

function lerpAngle(a: number, b: number, t: number): number {
  let d = (b - a) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return a + d * clamp(t, 0, 1);
}

export class ButterfliesScene implements LaScene {
  readonly id: LaSceneId = 'butterflies';
  private species: Species[] = [];
  private flies: Fly[] = [];
  private trails: Trail[] = [];
  private dust: Dust[] = [];
  private t = 0;
  private rnd = mulberry32(0xb7ff7);

  init(s: LaFrameState): void {
    this.t = 0;
    const specs: { membrane: { r: number; g: number; b: number }; membraneDark: { r: number; g: number; b: number }; spot: { r: number; g: number; b: number }; glow: string }[] = [
      { membrane: { r: 92, g: 172, b: 255 }, membraneDark: { r: 28, g: 62, b: 132 }, spot: { r: 255, g: 238, b: 186 }, glow: '#7fd0ff' },
      { membrane: { r: 192, g: 140, b: 255 }, membraneDark: { r: 72, g: 40, b: 132 }, spot: { r: 150, g: 255, b: 236 }, glow: '#c79bff' },
      { membrane: { r: 255, g: 206, b: 120 }, membraneDark: { r: 148, g: 88, b: 30 }, spot: { r: 255, g: 124, b: 96 }, glow: '#ffd08a' },
    ];
    this.species = specs.map((sp, i) => {
      const tex = makeWingTexture(180, 0xc0fe + i * 997, sp.membrane, sp.membraneDark, sp.spot);
      return {
        ...sp,
        tex,
        shimmerA: makeSilhouette(tex.canvas, 'rgba(159,232,255,1)'),
        shimmerB: makeSilhouette(tex.canvas, 'rgba(224,179,255,1)'),
      };
    });
    this.rebuild(s);
  }

  resize(s: LaFrameState): void {
    this.rebuild(s);
  }

  private rebuild(s: LaFrameState): void {
    const { w, h } = s;
    const rnd = mulberry32(0xb7ff7); // same picture at every size
    if (this.flies.length === 0) {
      for (let i = 0; i < FLIES; i++) {
        this.flies.push({
          x: rnd() * w,
          y: rnd() * h,
          heading: rnd() * TAU,
          spd: 20,
          ph: rnd() * TAU,
          ph2: rnd() * 100,
          burst: rnd() > 0.5,
          burstT: rnd() * 1.5,
          species: i % SPECIES_COUNT,
          size: clamp(Math.min(w, h) * (0.075 + rnd() * 0.035), 26, 64),
        });
      }
    } else {
      for (const f of this.flies) {
        f.x = clamp(f.x, 10, w - 10);
        f.y = clamp(f.y, 10, h - 10);
        f.size = clamp(Math.min(w, h) * (0.075 + (f.ph2 % 1) * 0.035), 26, 64);
      }
    }
    this.trails.length = 0;
    this.dust.length = 0;
  }

  click(x: number, y: number, _s: LaFrameState): void {
    // butterflies scatter gently away from the click, then re-curious
    for (const f of this.flies) {
      const d = Math.hypot(f.x - x, f.y - y);
      if (d < 140) {
        f.heading = Math.atan2(f.y - y, f.x - x) + (Math.random() - 0.5) * 0.8;
        f.burst = true;
        f.burstT = 0.7 + Math.random() * 0.6;
      }
    }
    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * TAU + Math.random() * 0.6;
      this.dust.push({
        x, y,
        vx: Math.cos(ang) * 46,
        vy: Math.sin(ang) * 46,
        life: 0.6 + Math.random() * 0.3,
        max: 0.9,
        species: i % SPECIES_COUNT,
      });
    }
    if (this.dust.length > 60) this.dust.splice(0, this.dust.length - 60);
  }

  frame(s: LaFrameState): void {
    const { g, w, h, dt, theme, pointer } = s;
    this.t += dt;
    const t = this.t;

    paintBackdrop(g, w, h, theme, 0.5, 0.08);
    const alphaK = theme.appearance === 'dark' ? 1 : 0.92;

    // flight update — burst & glide, non-repeating noise heading, curiosity
    for (const f of this.flies) {
      f.burstT -= dt;
      if (f.burstT <= 0) {
        f.burst = !f.burst;
        f.burstT = f.burst ? 1.0 + this.rnd() * 1.6 : 0.7 + this.rnd() * 1.3;
      }
      f.heading += noise1(t * 0.55 + f.ph2) * 2.1 * dt;
      const targetSpd = f.burst ? 84 : 26;
      f.spd = lerp(f.spd, targetSpd, dt * 3.2);
      if (pointer.inside) {
        const d = Math.hypot(pointer.x - f.x, pointer.y - f.y);
        if (d < 240 && d > 26) {
          f.heading = lerpAngle(f.heading, Math.atan2(pointer.y - f.y, pointer.x - f.x), dt * 1.1);
        } else if (d <= 26) {
          f.heading = lerpAngle(f.heading, Math.atan2(f.y - pointer.y, f.x - pointer.x), dt * 2.4);
        }
      }
      // soft steering back inside bounds — never teleports
      const m = 26;
      if (f.x < m || f.x > w - m || f.y < m || f.y > h - m) {
        f.heading = lerpAngle(f.heading, Math.atan2(h / 2 - f.y, w / 2 - f.x), dt * 3.2);
      }
      f.x += Math.cos(f.heading) * f.spd * dt;
      f.y += Math.sin(f.heading) * f.spd * dt;
      f.x = clamp(f.x, 8, w - 8);
      f.y = clamp(f.y, 8, h - 8);
      f.ph += dt * (f.burst ? 13.5 : 4.6);
    }

    // wingtip trails — burst only
    const trailBudget = particleBudget(60, s.tier, s.intensity);
    for (const f of this.flies) {
      if (f.burst && this.trails.length < trailBudget) {
        const px = f.x - Math.cos(f.heading) * f.size * 0.55;
        const py = f.y - Math.sin(f.heading) * f.size * 0.55;
        this.trails.push({ x: px, y: py, life: 0.9, max: 0.9, r: f.size * 0.09, species: f.species });
      }
    }
    if (this.trails.length > trailBudget) this.trails.splice(0, this.trails.length - trailBudget);

    // trails behind bodies
    g.globalCompositeOperation = 'lighter';
    for (let i = this.trails.length - 1; i >= 0; i--) {
      const tr = this.trails[i];
      tr.life -= dt;
      if (tr.life <= 0) {
        this.trails.splice(i, 1);
        continue;
      }
      const q = tr.life / tr.max;
      stampGlow(g, this.species[tr.species].glow, tr.x, tr.y, tr.r * (2.2 - q), q * 0.35 * alphaK);
    }

    // butterflies
    for (const f of this.flies) {
      const flap = Math.cos(f.ph);
      const fore = 0.24 + 0.76 * Math.abs(flap);
      const lift = 0.30 + 0.34 * flap;
      const peak = Math.max(0, Math.abs(flap) - 0.86) / 0.14;
      const sp = this.species[f.species];

      // aura
      stampGlow(g, sp.glow, f.x, f.y, f.size * 1.7, (0.13 + peak * 0.14) * alphaK);

      g.save();
      g.translate(f.x, f.y);
      g.rotate(f.heading);

      // wings — foreshortened along the flap axis, mirrored pair
      const wingH = f.size * 0.78;
      for (const side of [1, -1]) {
        g.save();
        g.rotate(side * Math.PI * 0.5);
        g.scale(fore, 1);
        g.rotate(-side * lift);
        g.globalAlpha = alphaK * (0.92 - 0.1 * fore);
        if (sp.tex) g.drawImage(sp.tex.canvas, -f.size * 0.08, -wingH / 2, f.size * 1.16, wingH);
        // iridescent shimmer — alpha-masked silhouette, never a bare rect
        const sil = side > 0 ? sp.shimmerA : sp.shimmerB;
        if (sil) {
          g.globalCompositeOperation = 'screen';
          g.globalAlpha = alphaK * (0.12 + 0.14 * Math.sin(t * 2.2 + f.ph2 + side));
          g.drawImage(sil, -f.size * 0.08, -wingH / 2, f.size * 1.16, wingH);
          g.globalCompositeOperation = 'source-over';
          g.globalAlpha = 1;
        }
        g.restore();
      }

      // segmented body
      g.fillStyle = 'rgba(24,32,50,0.95)';
      g.beginPath();
      g.ellipse(0, 0, f.size * 0.34, f.size * 0.10, 0, 0, TAU);
      g.fill();
      g.fillStyle = 'rgba(70,96,140,0.6)';
      for (let k = -2; k <= 2; k++) {
        g.beginPath();
        g.ellipse(k * f.size * 0.12, 0, f.size * 0.05, f.size * 0.075, 0, 0, TAU);
        g.fill();
      }
      g.fillStyle = 'rgba(30,42,66,0.95)';
      g.beginPath();
      g.arc(f.size * 0.36, 0, f.size * 0.09, 0, TAU);
      g.fill();

      // curling antennae
      g.strokeStyle = 'rgba(40,54,82,0.9)';
      g.lineWidth = 1.2;
      for (const side of [1, -1]) {
        const curl = Math.sin(t * 3.1 + f.ph2 + side) * 0.5;
        g.beginPath();
        g.moveTo(f.size * 0.42, side * f.size * 0.03);
        g.quadraticCurveTo(f.size * 0.62, side * (0.14 + curl * 0.05) * f.size, f.size * 0.78, side * (0.06 + curl * 0.12) * f.size);
        g.stroke();
        g.fillStyle = rgba({ r: 255, g: 250, b: 235 }, 0.8 * alphaK);
        g.beginPath();
        g.arc(f.size * 0.78, side * (0.06 + curl * 0.12) * f.size, 1.4, 0, TAU);
        g.fill();
      }
      g.restore();

      // sparkle dust at flap peaks
      if (peak > 0.5 && this.dust.length < 44 && Math.random() < dt * 18) {
        const perp = f.heading + Math.PI / 2;
        this.dust.push({
          x: f.x + Math.cos(perp) * f.size * 0.42 * (Math.random() > 0.5 ? 1 : -1),
          y: f.y + Math.sin(perp) * f.size * 0.42 * (Math.random() > 0.5 ? 1 : -1),
          vx: (Math.random() - 0.5) * 22,
          vy: (Math.random() - 0.5) * 22 - 8,
          life: 0.5 + Math.random() * 0.4,
          max: 0.9,
          species: f.species,
        });
      }
    }

    // sparkle dust
    for (let i = this.dust.length - 1; i >= 0; i--) {
      const d = this.dust[i];
      d.life -= dt;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.vy += 8 * dt;
      if (d.life <= 0) {
        this.dust.splice(i, 1);
        continue;
      }
      const q = d.life / d.max;
      stampGlow(g, this.species[d.species].glow, d.x, d.y, 3.4, q * 0.75 * alphaK);
    }
    g.globalCompositeOperation = 'source-over';
  }

  particleCount(): number {
    return this.flies.length + this.trails.length + this.dust.length;
  }

  dispose(): void {
    for (const sp of this.species) {
      sp.tex = null;
      sp.shimmerA = null;
      sp.shimmerB = null;
    }
    this.species = [];
    this.flies.length = 0;
    this.trails.length = 0;
    this.dust.length = 0;
  }
}
