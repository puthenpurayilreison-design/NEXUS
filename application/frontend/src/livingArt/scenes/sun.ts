/**
 * Living Art — Sun (r40 hyperdetail edition).
 *
 * A living star: scrolled plasma photosphere under a granulation cell layer,
 * drifting sunspot groups with penumbra/umbra, chromosphere rim, breathing
 * corona with striated streamers, limb prominences with life cycles and
 * coronal magnetic loops carrying flowing plasma packets. Click triggers a
 * flare with a shock ring and ejecta.
 */
import type { LaScene, LaSceneId, LaFrameState } from '../laTypes';
import { TAU, mulberry32, stampGlow, paintBackdrop, particleBudget, makeStars, drawStars } from '../laUtils';
import { makePlasmaTexture, makeGranulation } from './textureKit';

interface Shock { x: number; y: number; r: number; life: number; max: number }
interface Prom { ang: number; span: number; phase: number; speed: number; size: number }
interface Spot { lon: number; lat: number; r: number; drift: number }
interface Spark { x: number; y: number; vx: number; vy: number; life: number; max: number; r: number }

const LOOPS = 4;
const LOOP_DOTS = 3;

export class SunScene implements LaScene {
  readonly id: LaSceneId = 'sun';
  private tex: ReturnType<typeof makePlasmaTexture> | null = null;
  private gran: ReturnType<typeof makeGranulation> | null = null;
  private rings: Shock[] = [];
  private proms: Prom[] = [];
  private spots: Spot[] = [];
  private sparks: Spark[] = [];
  private stars: ReturnType<typeof makeStars> = [];
  private t = 0;
  private cx = 0;
  private cy = 0;
  private R = 90;
  private flare = 0;
  private flareAim = 0;

  init(s: LaFrameState): void {
    this.t = 0;
    this.tex = makePlasmaTexture(256, 0x5e3b1a, { r: 233, g: 130, b: 44 }, { r: 255, g: 240, b: 205 });
    this.gran = makeGranulation(256, 0x91a2, { r: 176, g: 74, b: 20 }, { r: 255, g: 214, b: 150 });
    this.rebuild(s);
  }

  resize(s: LaFrameState): void {
    this.rebuild(s);
  }

  private rebuild(s: LaFrameState): void {
    const { w, h } = s;
    this.cx = w * 0.5;
    this.cy = h * 0.48;
    this.R = Math.max(30, Math.min(w, h) * 0.23);
    const rnd = mulberry32(0x51e0); // same picture at every size
    this.proms.length = 0;
    const promBudget = Math.round(particleBudget(9, s.tier, s.intensity) / 1.1);
    for (let i = 0; i < Math.max(4, promBudget); i++) {
      this.proms.push({
        ang: -2.6 + rnd() * 5.2,
        span: 0.22 + rnd() * 0.3,
        phase: rnd(),
        speed: 0.10 + rnd() * 0.1,
        size: 0.6 + rnd() * 0.7,
      });
    }
    this.spots.length = 0;
    for (let i = 0; i < 5; i++) {
      this.spots.push({
        lon: rnd() * TAU,
        lat: (rnd() - 0.5) * 0.9,
        r: (2.2 + rnd() * 3.4) / 64,
        drift: 0.05 + rnd() * 0.045,
      });
    }
    this.rings.length = 0;
    this.sparks.length = 0;
    this.stars = makeStars(particleBudget(110, s.tier, s.intensity), 0xa11ce, 9);
  }

  click(x: number, y: number, _s: LaFrameState): void {
    this.flareAim = 1;
    this.rings.push({ x, y, r: 6, life: 1.0, max: 1.0 });
    if (this.rings.length > 6) this.rings.splice(0, this.rings.length - 6);
    for (let i = 0; i < 14; i++) {
      const ang = (i / 14) * TAU + Math.random() * 0.4;
      const sp = 50 + Math.random() * 70;
      this.sparks.push({
        x, y,
        vx: Math.cos(ang) * sp,
        vy: Math.sin(ang) * sp,
        life: 0.7 + Math.random() * 0.5,
        max: 1.2,
        r: 1.2 + Math.random() * 2,
      });
    }
    if (this.sparks.length > 70) this.sparks.splice(0, this.sparks.length - 70);
  }

  frame(s: LaFrameState): void {
    const { g, w, h, dt, theme } = s;
    this.t += dt;
    const t = this.t;
    const R = this.R;
    const cx = this.cx + Math.sin(t * 0.05) * w * 0.01;
    const cy = this.cy + Math.sin(t * 0.041 + 1.3) * h * 0.012;
    this.flareAim = Math.max(0, this.flareAim - dt * 0.7);
    this.flare += (this.flareAim - this.flare) * (1 - Math.exp(-5 * dt)); // swells, never pops

    paintBackdrop(g, w, h, theme, 0.5, 0.14);
    drawStars(g, this.stars, w, h, t, theme.appearance === 'dark' ? 0.75 : 0.4, theme.accentHex);

    // breathing corona + striated streamers
    const corA = 0.34 + 0.10 * Math.sin(t * 0.9) + this.flare * 0.30;
    const cor = g.createRadialGradient(cx, cy, R * 0.9, cx, cy, R * 2.5);
    cor.addColorStop(0, `rgba(255,170,80,${(corA * 0.5).toFixed(3)})`);
    cor.addColorStop(0.35, `rgba(255,120,50,${(corA * 0.22).toFixed(3)})`);
    cor.addColorStop(1, 'rgba(255,90,40,0)');
    g.fillStyle = cor;
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 10; i++) {
      const ang = (i / 10) * TAU + Math.sin(t * 0.35 + i) * 0.05;
      const len = R * (1.6 + 0.5 * Math.sin(t * 0.6 + i * 1.7)) + this.flare * R * 0.5;
      const a = (0.05 + 0.045 * Math.sin(t * 0.5 + i * 1.3)) * (1 + this.flare * 0.8);
      g.save();
      g.translate(cx, cy);
      g.rotate(ang);
      const sg = g.createLinearGradient(0, R, 0, len);
      sg.addColorStop(0, `rgba(255,190,110,${a.toFixed(3)})`);
      sg.addColorStop(1, 'rgba(255,150,70,0)');
      g.fillStyle = sg;
      g.beginPath();
      g.moveTo(-R * 0.16, R * 0.92);
      g.lineTo(R * 0.16, R * 0.92);
      g.lineTo(0, len);
      g.closePath();
      g.fill();
      g.restore();
    }

    // photosphere: plasma + granulation scrolled inside the disc
    g.save();
    g.beginPath();
    g.arc(cx, cy, R, 0, TAU);
    g.clip();
    const tw = R * 2;
    const off = (t * 9) % tw;
    const off2 = (t * 15) % tw;
    if (this.tex) {
      g.drawImage(this.tex.canvas, cx - R - off, cy - R, tw, tw);
      g.drawImage(this.tex.canvas, cx - R - off + tw, cy - R, tw, tw);
    }
    if (this.gran) {
      g.globalCompositeOperation = 'overlay';
      g.globalAlpha = 0.55;
      g.drawImage(this.gran.canvas, cx - R - off2, cy - R, tw, tw);
      g.drawImage(this.gran.canvas, cx - R - off2 + tw, cy - R, tw, tw);
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'source-over';
    }

    // sunspots — projected with foreshortening, differential drift
    for (const sp of this.spots) {
      const lon = sp.lon + t * sp.drift * (1 - Math.abs(sp.lat) * 0.55);
      const cl = Math.cos(lon);
      if (cl <= 0.06) continue;
      const x = cx + Math.sin(lon) * R * 0.93 * Math.cos(sp.lat);
      const y = cy + Math.sin(sp.lat) * R * 0.93;
      const rr = sp.r * R * cl;
      g.fillStyle = `rgba(96,38,14,${(0.55 * cl).toFixed(3)})`;
      g.beginPath();
      g.ellipse(x, y, rr * 1.7, rr * 1.4, 0, 0, TAU);
      g.fill();
      g.fillStyle = `rgba(26,10,6,${(0.85 * cl).toFixed(3)})`;
      g.beginPath();
      g.ellipse(x, y, rr, rr * 0.82, 0, 0, TAU);
      g.fill();
      g.strokeStyle = `rgba(255,200,140,${(0.25 * cl).toFixed(3)})`;
      g.lineWidth = 1;
      g.beginPath();
      g.ellipse(x, y, rr * 1.75, rr * 1.45, 0, 0, TAU);
      g.stroke();
    }

    // limb darkening
    const limb = g.createRadialGradient(cx, cy, R * 0.55, cx, cy, R);
    limb.addColorStop(0, 'rgba(180,60,15,0)');
    limb.addColorStop(0.82, 'rgba(190,64,18,0.24)');
    limb.addColorStop(1, 'rgba(210,70,20,0.58)');
    g.fillStyle = limb;
    g.fillRect(cx - R, cy - R, R * 2, R * 2);
    g.restore();

    // chromosphere rim
    g.strokeStyle = 'rgba(255,120,70,0.55)';
    g.lineWidth = 2.4;
    g.beginPath();
    g.arc(cx, cy, R * 1.008, 0, TAU);
    g.stroke();
    g.strokeStyle = 'rgba(255,150,90,0.22)';
    g.lineWidth = 5;
    g.beginPath();
    g.arc(cx, cy, R * 1.02, 0, TAU);
    g.stroke();

    // prominences — filament arcs with life cycles
    g.globalCompositeOperation = 'lighter';
    for (const p of this.proms) {
      const life = (t * p.speed + p.phase) % 1;
      const grow = Math.sin(life * Math.PI);
      const wobble = Math.sin(life * 6.28 + p.phase * 9) * 0.03;
      const a0 = p.ang - p.span / 2 + wobble;
      const a1 = p.ang + p.span / 2 + wobble;
      const f1x = cx + Math.cos(a0) * R * 0.99;
      const f1y = cy + Math.sin(a0) * R * 0.99;
      const f2x = cx + Math.cos(a1) * R * 0.99;
      const f2y = cy + Math.sin(a1) * R * 0.99;
      const mid = (a0 + a1) / 2;
      const apexR = R * (1.18 + 0.18 * grow) * p.size;
      const ax = cx + Math.cos(mid) * apexR;
      const ay = cy + Math.sin(mid) * apexR;
      const alpha = grow * 0.75;
      g.strokeStyle = `rgba(255,165,70,${alpha.toFixed(3)})`;
      g.lineWidth = 3;
      g.beginPath();
      g.moveTo(f1x, f1y);
      g.quadraticCurveTo(ax, ay, f2x, f2y);
      g.stroke();
      g.strokeStyle = `rgba(255,220,150,${(alpha * 0.6).toFixed(3)})`;
      g.lineWidth = 1.4;
      g.stroke();
      stampGlow(g, '#ff9c46', ax, ay, R * 0.16 * p.size, alpha * 0.7);
    }

    // coronal magnetic loops with flowing plasma packets
    for (let i = 0; i < LOOPS; i++) {
      const base = 0.6 + (i / LOOPS) * 1.9;
      const spread = 0.28 + (i % 2) * 0.1;
      const a0 = base - spread;
      const a1 = base + spread;
      const f1x = cx + Math.cos(a0) * R * 0.985;
      const f1y = cy + Math.sin(a0) * R * 0.985;
      const f2x = cx + Math.cos(a1) * R * 0.985;
      const f2y = cy + Math.sin(a1) * R * 0.985;
      const mid = (a0 + a1) / 2;
      const ax = cx + Math.cos(mid) * R * (1.32 + 0.08 * Math.sin(t * 1.1 + i));
      const ay = cy + Math.sin(mid) * R * (1.32 + 0.08 * Math.sin(t * 1.1 + i));
      g.strokeStyle = `rgba(255,205,140,${(0.30 + 0.12 * Math.sin(t * 1.4 + i)).toFixed(3)})`;
      g.lineWidth = 1.8;
      g.beginPath();
      g.moveTo(f1x, f1y);
      g.quadraticCurveTo(ax, ay, f2x, f2y);
      g.stroke();
      for (let k = 0; k < LOOP_DOTS; k++) {
        const q = (t * 0.32 + k / LOOP_DOTS + i * 0.21) % 1;
        const px = (1 - q) * (1 - q) * f1x + 2 * (1 - q) * q * ax + q * q * f2x;
        const py = (1 - q) * (1 - q) * f1y + 2 * (1 - q) * q * ay + q * q * f2y;
        stampGlow(g, '#ffd9a0', px, py, 5, Math.sin(q * Math.PI) * 0.85);
      }
    }

    // flare shock rings + ejecta
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.life -= dt;
      r.r += dt * 260;
      if (r.life <= 0) {
        this.rings.splice(i, 1);
        continue;
      }
      const a = (r.life / r.max) * 0.5;
      g.strokeStyle = `rgba(255,190,110,${a.toFixed(3)})`;
      g.lineWidth = 2.6;
      g.beginPath();
      g.arc(r.x, r.y, r.r, 0, TAU);
      g.stroke();
    }
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const sp = this.sparks[i];
      sp.life -= dt;
      if (sp.life <= 0) {
        this.sparks.splice(i, 1);
        continue;
      }
      sp.x += sp.vx * dt;
      sp.y += sp.vy * dt;
      sp.vx *= 1 - dt * 1.2;
      sp.vy *= 1 - dt * 1.2;
      stampGlow(g, '#ffd9a0', sp.x, sp.y, sp.r * 3, (sp.life / sp.max) * 0.85);
    }

    // core brighten (flare feedback)
    stampGlow(g, '#fff3d0', cx, cy, R * 0.7, 0.18 + this.flare * 0.4);
    g.globalCompositeOperation = 'source-over';
  }

  particleCount(): number {
    return this.rings.length + this.proms.length + this.spots.length + LOOPS * LOOP_DOTS;
  }

  dispose(): void {
    this.tex = null;
    this.gran = null;
    this.rings.length = 0;
    this.proms.length = 0;
    this.spots.length = 0;
    this.sparks.length = 0;
    this.stars.length = 0;
  }
}
