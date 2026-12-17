/**
 * Living Art — Aurora (r40 hyperdetail edition).
 *
 * Five polar light curtains rendered as prerendered gradient strips stamped
 * per column (no per-frame gradients): fbm-driven folds, flickering ray
 * striations with bright column highlights, twinkling star field, ground
 * glow and a click surge that energizes the whole sky.
 */
import type { LaScene, LaSceneId, LaFrameState } from '../laTypes';
import { stampGlow, paintBackdrop, particleBudget, makeStars, drawStars, fbm1 } from '../laUtils';
import { makeCurtainStrip, type TextureHandle } from './textureKit';

const HUES = [148, 172, 204, 274, 316];

export class AuroraScene implements LaScene {
  readonly id: LaSceneId = 'aurora';
  private strips: TextureHandle[] = [];
  private stars: ReturnType<typeof makeStars> = [];
  private t = 0;
  private energy = 0;
  private energyAim = 0;

  init(s: LaFrameState): void {
    this.t = 0;
    this.strips = HUES.map((hue, i) => makeCurtainStrip(48, 160, hue + i * 4));
    this.rebuild(s);
  }

  resize(s: LaFrameState): void {
    this.rebuild(s);
  }

  private rebuild(s: LaFrameState): void {
    this.stars = makeStars(particleBudget(110, s.tier, s.intensity), 0x0ddaa, 8);
  }

  click(_x: number, _y: number, _s: LaFrameState): void {
    this.energyAim = 1;
  }

  frame(s: LaFrameState): void {
    const { g, w, h, dt, theme, tier } = s;
    this.t += dt;
    const t = this.t;
    this.energyAim = Math.max(0, this.energyAim - dt * 0.55);
    this.energy += (this.energyAim - this.energy) * (1 - Math.exp(-5 * dt)); // swells, never pops
    const boost = 1 + this.energy * 0.9;
    const alphaK = theme.appearance === 'dark' ? 1 : 0.85;

    paintBackdrop(g, w, h, theme, 0.48, 0.10);
    drawStars(g, this.stars, w, h, t, (theme.appearance === 'dark' ? 0.8 : 0.4) * boost, theme.accentHex);

    const curtainCount = tier === 'low' ? 3 : tier === 'medium' ? 4 : 5;
    const step = tier === 'high' ? 8 : 12;

    for (let c = 0; c < curtainCount; c++) {
      const strip = this.strips[c];
      if (!strip) continue;
      const baseY = h * (0.10 + c * 0.075);
      const amp = h * (0.10 + 0.05 * (c % 3));
      const speed = 0.34 + c * 0.11;
      const ph = c * 13.7;
      const hue = HUES[c];
      for (let x = -step; x < w + step; x += step) {
        const n = fbm1(x * 0.006 + t * speed + ph);
        const y = baseY + n * amp;
        const colH = h * (0.16 + 0.12 * Math.max(0, fbm1(x * 0.013 - t * 0.42 + ph * 2)));
        const flick = 0.55 + 0.45 * Math.sin(x * 0.22 + t * (1.6 + c * 0.3) + ph * 2);
        const rayHi = Math.pow(0.5 + 0.5 * Math.sin(x * 0.11 + t * 2.2 + ph), 3);
        const a = Math.min(1, flick * (0.30 + 0.28 * (c === 0 ? 0.3 : 0)) * boost * alphaK + rayHi * 0.22 * boost);
        g.globalAlpha = Math.max(0.04, a);
        g.drawImage(strip.canvas, x, y, step + 1.5, colH);
      }
      // bright lower edge of each curtain
      g.globalAlpha = Math.min(1, 0.5 * boost * alphaK);
      g.strokeStyle = `hsla(${hue - 14}, 88%, 62%, 0.5)`;
      g.lineWidth = 1.4;
      g.beginPath();
      for (let x = 0; x <= w; x += 14) {
        const n = fbm1(x * 0.006 + t * speed + ph);
        const y = baseY + n * amp + h * (0.16 + 0.12 * Math.max(0, fbm1(x * 0.013 - t * 0.42 + ph * 2))) * 0.86;
        if (x === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.stroke();
    }
    g.globalAlpha = 1;

    // ground glow
    const gg = g.createRadialGradient(w * 0.5, h * 1.05, h * 0.1, w * 0.5, h * 1.05, h * 0.7);
    gg.addColorStop(0, `rgba(90,220,170,${(0.10 * boost * alphaK).toFixed(3)})`);
    gg.addColorStop(1, 'rgba(90,220,170,0)');
    g.fillStyle = gg;
    g.fillRect(0, h * 0.6, w, h * 0.4);

    // surge sparkles
    if (this.energy > 0.15) {
      g.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 8; i++) {
        const sx = ((i * 97 + t * 60) % w);
        const sy = h * (0.2 + 0.5 * Math.abs(Math.sin(t * 0.8 + i * 2.4)));
        stampGlow(g, '#a7f3d0', sx, sy, 5, this.energy * 0.5 * alphaK);
      }
      g.globalCompositeOperation = 'source-over';
    }
  }

  particleCount(): number {
    return this.stars.length;
  }

  dispose(): void {
    this.strips.length = 0;
    this.stars.length = 0;
  }
}
