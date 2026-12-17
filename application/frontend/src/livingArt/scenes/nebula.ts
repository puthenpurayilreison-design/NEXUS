/**
 * Living Art — Nebula (r40 hyperdetail edition).
 *
 * A stellar nursery: layered volumetric cloud sprites in screen blend, dark
 * dust lanes, a protostar with bipolar jets carrying flowing matter, newborn
 * stars that grow accretion glows and diffraction spikes, a twinkling star
 * field, shooting stars and a click-triggered supernova flash.
 */
import type { LaScene, LaSceneId, LaFrameState } from '../laTypes';
import { TAU, mulberry32, rgba, stampGlow, paintBackdrop, particleBudget, makeStars, drawStars } from '../laUtils';
import { makeCloudTexture } from './textureKit';

interface Puff { tex: ReturnType<typeof makeCloudTexture> | null; x: number; y: number; scale: number; rot: number; rotSp: number; alpha: number; drift: number; ph: number }
interface Newborn { x: number; y: number; age: number; life: number; r: number; rot: number; hue: number }
interface Shooter { x: number; y: number; vx: number; vy: number; life: number; max: number }

const JET_DOTS = 5;
const JETS = 2;

export class NebulaScene implements LaScene {
  readonly id: LaSceneId = 'nebula';
  private puffs: Puff[] = [];
  private dust: Puff[] = [];
  private stars: ReturnType<typeof makeStars> = [];
  private newborns: Newborn[] = [];
  private shooters: Shooter[] = [];
  private t = 0;
  private flash = 0;
  private flashAim = 0;
  private px = 0;
  private py = 0;
  private rnd = mulberry32(0x3bba5);

  init(s: LaFrameState): void {
    this.t = 0;
    const tints = [
      { r: 150, g: 92, b: 224 },
      { r: 72, g: 112, b: 226 },
      { r: 62, g: 192, b: 190 },
      { r: 232, g: 112, b: 172 },
      { r: 96, g: 82, b: 204 },
      { r: 120, g: 150, b: 235 },
      { r: 176, g: 96, b: 210 },
    ];
    const rnd = this.rnd;
    this.puffs = tints.map((tint, i) => ({
      tex: makeCloudTexture(200, 0x5010 + i * 331, tint, 5),
      x: rnd(),
      y: rnd(),
      scale: 0.42 + rnd() * 0.45,
      rot: rnd() * TAU,
      rotSp: (rnd() - 0.5) * 0.05,
      alpha: 0.14 + rnd() * 0.13,
      drift: 4 + rnd() * 10,
      ph: rnd() * TAU,
    }));
    this.dust = [0, 1, 2].map(() => ({
      tex: makeCloudTexture(180, 0xdead + Math.floor(rnd() * 999), { r: 13, g: 10, b: 26 }, 5),
      x: rnd(),
      y: rnd(),
      scale: 0.5 + rnd() * 0.4,
      rot: rnd() * TAU,
      rotSp: (rnd() - 0.5) * 0.03,
      alpha: 0.20 + rnd() * 0.12,
      drift: 3 + rnd() * 6,
      ph: rnd() * TAU,
    }));
    this.rebuild(s);
  }

  resize(s: LaFrameState): void {
    this.rebuild(s);
  }

  private rebuild(s: LaFrameState): void {
    const { w, h } = s;
    this.px = w * 0.38;
    this.py = h * 0.46;
    const rnd = mulberry32(0x3bba5); // same picture at every size
    this.stars = makeStars(particleBudget(120, s.tier, s.intensity), 0xf00d7, 7);
    const nbBudget = Math.max(6, Math.round(particleBudget(14, s.tier, s.intensity)));
    if (this.newborns.length === 0) {
      for (let i = 0; i < nbBudget; i++) {
        this.newborns.push({
          x: rnd() * w,
          y: rnd() * h,
          age: rnd() * 6,
          life: 7 + rnd() * 6,
          r: 1.6 + rnd() * 2.4,
          rot: rnd() * TAU,
          hue: 30 + rnd() * 40,
        });
      }
    } else {
      for (const nb of this.newborns) {
        nb.x = clamp01(nb.x / Math.max(1, this.lastW)) * w;
        nb.y = clamp01(nb.y / Math.max(1, this.lastH)) * h;
      }
    }
    this.lastW = w;
    this.lastH = h;
    this.shooters.length = 0;
  }

  private lastW = 0;
  private lastH = 0;

  click(x: number, y: number, _s: LaFrameState): void {
    this.flashAim = 1;
    for (let i = 0; i < 12; i++) {
      const ang = (i / 12) * TAU + Math.random() * 0.5;
      const sp = 60 + Math.random() * 90;
      this.shooters.push({ x, y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, life: 0.8, max: 0.8 });
    }
  }

  frame(s: LaFrameState): void {
    const { g, w, h, dt, theme } = s;
    this.t += dt;
    const t = this.t;
    this.flashAim = Math.max(0, this.flashAim - dt * 1.1);
    this.flash += (this.flashAim - this.flash) * (1 - Math.exp(-5 * dt)); // swells, never pops
    const alphaK = theme.appearance === 'dark' ? 1 : 0.85;
    const md = Math.min(w, h);

    paintBackdrop(g, w, h, theme, 0.5, 0.12);
    drawStars(g, this.stars, w, h, t, (theme.appearance === 'dark' ? 0.85 : 0.45) * alphaK, theme.accentHex);

    // volumetric cloud layers — screen blend, slow independent drift/rotation
    g.globalCompositeOperation = 'screen';
    for (const p of this.puffs) {
      if (!p.tex) continue;
      p.rot += p.rotSp * dt;
      const px = p.x * w + Math.sin(t * 0.06 + p.ph) * p.drift;
      const py = p.y * h + Math.cos(t * 0.05 + p.ph * 1.3) * p.drift * 0.7;
      const size = md * p.scale * 2;
      g.save();
      g.translate(px, py);
      g.rotate(p.rot);
      g.globalAlpha = p.alpha * alphaK * (1 + this.flash * 0.7);
      g.drawImage(p.tex.canvas, -size / 2, -size / 2, size, size);
      g.restore();
    }
    // dark dust lanes
    g.globalCompositeOperation = 'source-over';
    for (const p of this.dust) {
      if (!p.tex) continue;
      p.rot += p.rotSp * dt;
      const px = p.x * w + Math.sin(t * 0.05 + p.ph) * p.drift;
      const py = p.y * h + Math.cos(t * 0.04 + p.ph) * p.drift * 0.6;
      const size = md * p.scale * 2;
      g.save();
      g.translate(px, py);
      g.rotate(p.rot);
      g.globalAlpha = p.alpha * alphaK;
      g.drawImage(p.tex.canvas, -size / 2, -size / 2, size, size);
      g.restore();
    }
    g.globalAlpha = 1;

    // protostar with bipolar jets
    const pulse = 0.5 + 0.5 * Math.sin(t * 1.4);
    stampGlow(g, '#9fd4ff', this.px, this.py, md * 0.10, (0.20 + 0.10 * pulse) * alphaK);
    stampGlow(g, '#eaf6ff', this.px, this.py, md * 0.035, (0.75 + 0.2 * pulse) * alphaK);
    g.globalCompositeOperation = 'lighter';
    for (let j = 0; j < JETS; j++) {
      const dir = j === 0 ? -1 : 1;
      const jetLen = md * (0.30 + 0.06 * Math.sin(t * 0.7 + j));
      for (let k = 0; k < JET_DOTS; k++) {
        const q = (t * 0.36 + k / JET_DOTS + j * 0.37) % 1;
        const dist = q * jetLen;
        const wob = Math.sin(q * 7 + t * 2.2) * md * 0.02 * q;
        const jx = this.px + wob;
        const jy = this.py + dir * dist;
        stampGlow(g, j === 0 ? '#8fd8ff' : '#ffb98a', jx, jy, 4.5, (1 - q) * 0.75 * alphaK);
      }
    }

    // newborn stars — accretion glow + growing diffraction spikes
    for (const nb of this.newborns) {
      nb.age += dt;
      if (nb.age > nb.life) {
        nb.age = 0;
        nb.x = Math.random() * w;
        nb.y = Math.random() * h;
        nb.life = 7 + Math.random() * 6;
        nb.r = 1.6 + Math.random() * 2.4;
        nb.rot = Math.random() * TAU;
        nb.hue = 30 + Math.random() * 40;
      }
      const q = Math.min(1, nb.age / 2);
      const fade = Math.min(1, (nb.life - nb.age) / 1.5);
      const r = nb.r * (0.5 + 0.5 * q);
      stampGlow(g, `hsl(${nb.hue}, 90%, 72%)`, nb.x, nb.y, r * 4.4, (0.35 + 0.3 * q) * fade * alphaK);
      g.fillStyle = rgba({ r: 255, g: 244, b: 224 }, fade * alphaK);
      g.beginPath();
      g.arc(nb.x, nb.y, r, 0, TAU);
      g.fill();
      const spike = r * (2.4 + 2.2 * q);
      g.strokeStyle = rgba({ r: 255, g: 240, b: 214 }, 0.5 * fade * alphaK);
      g.lineWidth = 1;
      const a0 = nb.rot + t * 0.18;
      for (let k = 0; k < 4; k++) {
        const a = a0 + (k * Math.PI) / 2;
        g.beginPath();
        g.moveTo(nb.x + Math.cos(a) * r * 1.2, nb.y + Math.sin(a) * r * 1.2);
        g.lineTo(nb.x + Math.cos(a) * spike, nb.y + Math.sin(a) * spike);
        g.stroke();
      }
    }

    // shooting stars + click ejecta
    if (this.shooters.length < 2 && Math.random() < dt * 0.1) {
      const ang = 2.2 + Math.random() * 0.6;
      const sp = 240 + Math.random() * 160;
      this.shooters.push({ x: Math.random() * w, y: Math.random() * h * 0.5, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, life: 0.7, max: 0.7 });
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
      g.strokeStyle = rgba({ r: 226, g: 238, b: 255 }, q * 0.8 * alphaK);
      g.lineWidth = 1.6;
      g.beginPath();
      g.moveTo(sh.x, sh.y);
      g.lineTo(sh.x - sh.vx * 0.08, sh.y - sh.vy * 0.08);
      g.stroke();
      stampGlow(g, '#d8ecff', sh.x, sh.y, 5, q * 0.75);
    }

    // supernova flash
    if (this.flash > 0.01) {
      const fg = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, md * 0.8);
      fg.addColorStop(0, `rgba(255,244,224,${(this.flash * 0.22).toFixed(3)})`);
      fg.addColorStop(1, 'rgba(255,244,224,0)');
      g.fillStyle = fg;
      g.fillRect(0, 0, w, h);
    }
    g.globalCompositeOperation = 'source-over';
  }

  particleCount(): number {
    return this.stars.length + this.newborns.length + this.shooters.length + JETS * JET_DOTS;
  }

  dispose(): void {
    for (const p of this.puffs) p.tex = null;
    for (const p of this.dust) p.tex = null;
    this.puffs = [];
    this.dust = [];
    this.stars.length = 0;
    this.newborns.length = 0;
    this.shooters.length = 0;
  }
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}
