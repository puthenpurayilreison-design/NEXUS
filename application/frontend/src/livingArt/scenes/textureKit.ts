/**
 * Living Art texture kit — procedurally generated, horizontally-wrapping
 * textures for celestial bodies and clouds. Everything is prerendered once
 * (lazy) and disposed with its scene; never downloaded, never shared between
 * scenes without explicit disposal.
 */
import { TAU, makeCanvas, mulberry32, rgba, hexToRgb, type Rgb } from '../laUtils';

/** Periodic value noise in [-1,1] — seamless horizontal wrap on the x axis. */
function pnoise(x: number, y: number, period: number, seed = 0): number {
  const P = period;
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const sx = xf * xf * (3 - 2 * xf);
  const sy = yf * yf * (3 - 2 * yf);
  const wrap = (i: number) => ((i % P) + P) % P;
  const v = (ix: number, iy: number) => {
    const px = wrap(ix);
    const py = wrap(iy);
    return (permAt(px, py, seed) / 127.5) - 1;
  };
  const u00 = v(xi, yi);
  const u10 = v(xi + 1, yi);
  const u01 = v(xi, yi + 1);
  const u11 = v(xi + 1, yi + 1);
  return (u00 + (u10 - u00) * sx) * (1 - sy) + (u01 + (u11 - u01) * sx) * sy;
}

function permAt(x: number, y: number, seed = 0): number {
  // deterministic lattice hash — no shared state, wrap-safe
  let h = (x * 374761393 + y * 668265263 + seed * 97531) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) % 255 + 1;
}

function pfbm(x: number, y: number, basePeriod: number, octaves: number, seed = 0): number {
  let sum = 0;
  let amp = 0.55;
  let freq = 1;
  for (let i = 0; i < octaves; i++) {
    sum += pnoise(x * freq, y * freq, basePeriod * freq, seed) * amp;
    freq *= 2;
    amp *= 0.5;
  }
  return Math.max(-1, Math.min(1, sum));
}

export interface TextureHandle {
  canvas: HTMLCanvasElement;
  w: number;
  h: number;
}

/**
 * Cratered rocky body texture (moon / rocky planets). Horizontal wrap-safe:
 * craters near the edges are stamped with ±w copies.
 */
export function makeCraterTexture(
  w: number,
  h: number,
  seed: number,
  base: Rgb,
  dark: Rgb,
  craterCount: number
): TextureHandle {
  const { canvas, ctx } = makeCanvas(w, h);
  const rnd = mulberry32(seed);

  // base gradient + mottling
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, rgba(base, 1));
  grad.addColorStop(1, rgba(dark, 1));
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);
  for (let i = 0; i < 260; i++) {
    const x = rnd() * w;
    const y = rnd() * h;
    const r = 2 + rnd() * 14;
    const a = 0.03 + rnd() * 0.05;
    ctx.fillStyle = rnd() > 0.5 ? rgba(base, a) : rgba(dark, a);
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.fill();
  }

  // maria-scale blotches
  for (let i = 0; i < 7; i++) {
    const x = rnd() * w;
    const y = rnd() * h;
    const rw = 30 + rnd() * 90;
    const rh = 20 + rnd() * 60;
    ctx.fillStyle = rgba(dark, 0.28);
    ctx.beginPath();
    ctx.ellipse(x, y, rw, rh, rnd() * TAU, 0, TAU);
    ctx.fill();
  }

  // craters — highlight rim + inner shadow, stamped 3× for wrap
  for (let i = 0; i < craterCount; i++) {
    const x = rnd() * w;
    const y = rnd() * h;
    const r = 2.5 + rnd() * rnd() * 16;
    for (const dx of [-w, 0, w]) {
      const cx = x + dx;
      ctx.fillStyle = rgba(dark, 0.52);
      ctx.beginPath();
      ctx.arc(cx, y, r, 0, TAU);
      ctx.fill();
      ctx.fillStyle = rgba({ r: 8, g: 12, b: 24 }, 0.22);
      ctx.beginPath();
      ctx.arc(cx + r * 0.1, y + r * 0.12, r * 0.82, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = rgba(base, 0.68);
      ctx.lineWidth = Math.max(1.2, r * 0.2);
      ctx.beginPath();
      ctx.arc(cx, y, r * 0.94, -Math.PI * 0.85, -Math.PI * 0.1);
      ctx.stroke();
      ctx.fillStyle = rgba(base, 0.30);
      ctx.beginPath();
      ctx.arc(cx - r * 0.24, y - r * 0.26, r * 0.42, 0, TAU);
      ctx.fill();
    }
  }

  // fine speckle
  for (let i = 0; i < 420; i++) {
    ctx.fillStyle = rnd() > 0.5 ? rgba(base, 0.08) : rgba(dark, 0.08);
    ctx.fillRect(rnd() * w, rnd() * h, 1.4, 1.4);
  }
  return { canvas, w, h };
}

/** Gas-giant band texture with turbulent row offsets (horizontal wrap-safe). */
export function makeBandTexture(w: number, h: number, seed: number, palette: Rgb[]): TextureHandle {
  const { canvas, ctx } = makeCanvas(w, h);
  const rnd = mulberry32(seed);
  const bandH = Math.max(3, Math.round(h / 16));
  for (let y = 0; y < h; y += 1) {
    const bandIdx = Math.floor(y / bandH);
    const cA = palette[bandIdx % palette.length];
    const cB = palette[(bandIdx + 1) % palette.length];
    const mixT = (y % bandH) / bandH;
    const r = cA.r + (cB.r - cA.r) * mixT;
    const g = cA.g + (cB.g - cA.g) * mixT;
    const b = cA.b + (cB.b - cA.b) * mixT;
    const turbulence = pfbm((y / h) * 9, seed % 7, 9, 3) * 5.5;
    for (let x = 0; x < w; x += 2) {
      const n = pfbm((x / w) * 8 + turbulence * 0.22, (y / h) * 22, 8, 2, seed) * 0.5 + 0.5;
      ctx.fillStyle = `rgba(${Math.round(r * (0.86 + n * 0.28))},${Math.round(g * (0.86 + n * 0.26))},${Math.round(b * (0.86 + n * 0.24))},1)`;
      ctx.fillRect(x, y, 2, 1);
    }
  }
  // storm ovals
  for (let i = 0; i < 4; i++) {
    const x = rnd() * w;
    const y = bandH * (2 + Math.floor(rnd() * 10));
    const rw = 12 + rnd() * 26;
    ctx.fillStyle = rgba(palette[1], 0.30);
    ctx.beginPath();
    ctx.ellipse(x, y, rw, rw * 0.42, 0, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = rgba(palette[2], 0.5);
    ctx.lineWidth = 2;
    ctx.stroke();
  }
  return { canvas, w, h };
}

/** Soft fbm cloud texture (nebula layers, aurora haze) — alpha-mapped tint. */
export function makeCloudTexture(size: number, seed: number, tint: Rgb, octaves = 5): TextureHandle {
  const { canvas, ctx } = makeCanvas(size, size);
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const period = 16;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const n = pfbm((x / size) * period, (y / size) * period, period, octaves, seed) * 0.5 + 0.5;
      const shaped = Math.max(0, n * 1.35 - 0.25);
      const a = Math.min(1, shaped * 1.5);
      const i = (y * size + x) * 4;
      data[i] = tint.r;
      data[i + 1] = tint.g;
      data[i + 2] = tint.b;
      data[i + 3] = Math.round(a * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  // soften blocky lattice edges
  ctx.globalCompositeOperation = 'destination-in';
  const fade = ctx.createRadialGradient(size / 2, size / 2, size * 0.12, size / 2, size / 2, size * 0.52);
  fade.addColorStop(0, 'rgba(0,0,0,1)');
  fade.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = fade;
  ctx.fillRect(0, 0, size, size);
  ctx.globalCompositeOperation = 'source-over';
  return { canvas, w: size, h: size };
}

/** Plasma tile for the living sun — fbm mapped onto a warm colormap. */
export function makePlasmaTexture(size: number, seed: number, cool: Rgb, hot: Rgb): TextureHandle {
  const { canvas, ctx } = makeCanvas(size, size);
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const period = 12;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const n = pfbm((x / size) * period, (y / size) * period, period, 4, seed) * 0.5 + 0.5;
      const t = Math.min(1, Math.max(0, n * 1.25 - 0.12));
      const c: Rgb = {
        r: cool.r + (hot.r - cool.r) * t,
        g: cool.g + (hot.g - cool.g) * t,
        b: cool.b + (hot.b - cool.b) * t,
      };
      const i = (y * size + x) * 4;
      data[i] = c.r;
      data[i + 1] = c.g;
      data[i + 2] = c.b;
      data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return { canvas, w: size, h: size };
}

export const tintFromHex = (hex: string): Rgb => hexToRgb(hex);

/* ======================= r40 hyperdetail additions ======================= */

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/**
 * Solar granulation — convective cell texture with dark intergranular lanes.
 * Prerendered once; the sun scrolls it under a clip for living-surface motion.
 */
export function makeGranulation(size: number, seed: number, lane: Rgb, cell: Rgb): TextureHandle {
  const { canvas, ctx } = makeCanvas(size, size);
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const period = 28;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x / size) * period;
      const v = (y / size) * period;
      const n = pfbm(u, v, period, 3, seed);
      const t = clamp01(1 - Math.abs(n) * 2.1);
      const glow = clamp01(pfbm(u * 0.25 + 9, v * 0.25 + 4, period * 0.25, 2, seed + 31) * 0.5 + 0.72);
      const i = (y * size + x) * 4;
      data[i] = Math.round((lane.r + (cell.r - lane.r) * t) * glow);
      data[i + 1] = Math.round((lane.g + (cell.g - lane.g) * t) * glow);
      data[i + 2] = Math.round((lane.b + (cell.b - lane.b) * t) * glow);
      data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return { canvas, w: size, h: size };
}

/**
 * Fully-shaded moon surface map — fbm regolith mottling, dark maria, 3D
 * craters (offset floor shadow, lit far wall, bright outer rim, central peaks)
 * and bright ejecta ray systems on young craters. Wrap-safe horizontally.
 */
export function makeMoonTexture(size: number, seed: number): TextureHandle {
  const { canvas, ctx } = makeCanvas(size, size);
  const rnd = mulberry32(seed);
  const dark: Rgb = { r: 102, g: 108, b: 124 };
  const bright: Rgb = { r: 228, g: 232, b: 240 };

  // regolith mottle
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const period = 12;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const n = pfbm((x / size) * period, (y / size) * period, period, 4, seed) * 0.5 + 0.5;
      const t = clamp01(n * 1.25 - 0.12);
      const i = (y * size + x) * 4;
      data[i] = Math.round(dark.r + (bright.r - dark.r) * t);
      data[i + 1] = Math.round(dark.g + (bright.g - dark.g) * t);
      data[i + 2] = Math.round(dark.b + (bright.b - dark.b) * t);
      data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  // maria blotches (multi-lobed, wrap-safe)
  for (let i = 0; i < 9; i++) {
    const mx = rnd() * size;
    const my = size * (0.12 + rnd() * 0.76);
    const lobes = 3 + Math.floor(rnd() * 3);
    for (let l = 0; l < lobes; l++) {
      const lx = mx + (rnd() - 0.5) * size * 0.22;
      const ly = my + (rnd() - 0.5) * size * 0.16;
      const lr = size * (0.06 + rnd() * 0.11);
      ctx.fillStyle = rgba(dark, 0.30);
      for (const dx of [-size, 0, size]) {
        ctx.beginPath();
        ctx.ellipse(lx + dx, ly, lr, lr * (0.62 + rnd() * 0.3), rnd() * TAU, 0, TAU);
        ctx.fill();
      }
    }
  }

  // 3D craters — light comes from the upper-left of the map
  const craters = 64;
  for (let i = 0; i < craters; i++) {
    const cx = rnd() * size;
    const cy = rnd() * size;
    const r = 3 + rnd() * rnd() * size * 0.055;
    const young = r > size * 0.03 && rnd() > 0.45;
    for (const dx of [-size, 0, size]) {
      const x = cx + dx;
      // ejecta ray system for young craters
      if (young) {
        const rays = 7 + Math.floor(rnd() * 5);
        for (let k = 0; k < rays; k++) {
          const ang = rnd() * TAU;
          const len = r * (1.8 + rnd() * 2.4);
          ctx.strokeStyle = rgba(bright, 0.10 + rnd() * 0.08);
          ctx.lineWidth = Math.max(1, r * 0.16);
          ctx.beginPath();
          ctx.moveTo(x + Math.cos(ang) * r * 0.6, cy + Math.sin(ang) * r * 0.6);
          ctx.lineTo(x + Math.cos(ang) * len, cy + Math.sin(ang) * len);
          ctx.stroke();
        }
      }
      // floor shadow (offset away from light)
      ctx.fillStyle = rgba({ r: 58, g: 62, b: 74 }, 0.5);
      ctx.beginPath();
      ctx.arc(x + r * 0.14, cy + r * 0.16, r * 0.88, 0, TAU);
      ctx.fill();
      // bowl inner gradient: lit far wall (lower-right), shadowed near wall
      const bowl = ctx.createRadialGradient(x - r * 0.3, cy - r * 0.3, r * 0.1, x, cy, r);
      bowl.addColorStop(0, rgba({ r: 40, g: 44, b: 54 }, 0.42));
      bowl.addColorStop(0.75, rgba({ r: 120, g: 126, b: 140 }, 0.14));
      bowl.addColorStop(1, rgba({ r: 150, g: 155, b: 168 }, 0.3));
      ctx.fillStyle = bowl;
      ctx.beginPath();
      ctx.arc(x, cy, r * 0.86, 0, TAU);
      ctx.fill();
      // bright inner far wall
      ctx.strokeStyle = rgba(bright, 0.5);
      ctx.lineWidth = Math.max(1, r * 0.16);
      ctx.beginPath();
      ctx.arc(x, cy, r * 0.68, Math.PI * 0.15, Math.PI * 0.95);
      ctx.stroke();
      // bright outer rim (lit side)
      ctx.strokeStyle = rgba(bright, 0.66);
      ctx.lineWidth = Math.max(1, r * 0.2);
      ctx.beginPath();
      ctx.arc(x, cy, r * 0.96, Math.PI * 0.85, Math.PI * 1.85);
      ctx.stroke();
      // central peak for the largest
      if (r > size * 0.042) {
        ctx.fillStyle = rgba(bright, 0.5);
        ctx.beginPath();
        ctx.arc(x - r * 0.06, cy - r * 0.06, r * 0.16, 0, TAU);
        ctx.fill();
      }
    }
  }

  // fine regolith speckle
  for (let i = 0; i < 700; i++) {
    ctx.fillStyle = rnd() > 0.5 ? rgba(bright, 0.07) : rgba(dark, 0.09);
    ctx.fillRect(rnd() * size, rnd() * size, 1.3, 1.3);
  }
  return { canvas, w: size, h: size };
}

/**
 * Planetary ring strip — x axis maps to orbit radius. Band structure, radial
 * striations, Cassini division and a thin inner gap; drawn by scenes with an
 * ellipse transform and front/back clipping.
 */
export function makeRingStrip(w: number, h: number, seed: number, tintA: Rgb, tintB: Rgb): TextureHandle {
  const { canvas, ctx } = makeCanvas(w, h);
  const img = ctx.createImageData(w, h);
  const data = img.data;
  for (let x = 0; x < w; x++) {
    const t = x / w;
    let a = 0.42 + 0.5 * (pfbm(t * 16, 0.5, 16, 3, seed) * 0.5 + 0.5);
    a *= 0.72 + 0.28 * Math.sin(t * 150 + seed % 13);
    if (t < 0.07) a *= t / 0.07;
    if (t > 0.965) a *= (1 - t) / 0.035;
    if (t > 0.6 && t < 0.665) a *= 0.1; // Cassini division
    if (t > 0.415 && t < 0.435) a *= 0.32;
    const mix = pfbm(t * 7 + 3, 0.5, 7, 2, seed + 77) * 0.5 + 0.5;
    const r = Math.round(tintA.r + (tintB.r - tintA.r) * mix);
    const g = Math.round(tintA.g + (tintB.g - tintA.g) * mix);
    const b = Math.round(tintA.b + (tintB.b - tintA.b) * mix);
    for (let y = 0; y < h; y++) {
      const vEdge = 1 - Math.abs(y / h - 0.5) * 2;
      const i = (y * w + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = Math.round(clamp01(a) * (0.45 + 0.55 * vEdge) * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  return { canvas, w, h };
}

/**
 * Butterfly half-wing texture — membrane gradient, fanning vein network with
 * cross veins, ringed spots and a scalloped outer edge. Drawn mirrored and
 * foreshortened by the scene for the flap.
 */
export function makeWingTexture(size: number, seed: number, membrane: Rgb, membraneDark: Rgb, spot: Rgb): TextureHandle {
  const { canvas, ctx } = makeCanvas(size, size);
  const rnd = mulberry32(seed);
  const bx = size * 0.06;
  const by = size * 0.62;
  const tipX = size * 0.92;
  const tipY = size * 0.14;

  // wing silhouette: leading edge → tip → scalloped trailing edge → base
  ctx.beginPath();
  ctx.moveTo(bx, by);
  ctx.quadraticCurveTo(size * 0.4, size * 0.1, tipX, tipY);
  const scallops = 5;
  for (let k = 1; k <= scallops; k++) {
    const t = k / scallops;
    const ex = tipX - (tipX - bx) * t * 0.86;
    const ey = tipY + (size * 0.88 - tipY) * t;
    const cx1 = ex + (rnd() - 0.5) * size * 0.05;
    const cy1 = ey - size * 0.09;
    ctx.quadraticCurveTo(cx1, cy1, ex, ey);
  }
  ctx.quadraticCurveTo(bx + size * 0.05, size * 0.9, bx, by);
  ctx.closePath();

  const wingGrad = ctx.createRadialGradient(bx, by, size * 0.05, size * 0.5, size * 0.5, size * 0.72);
  wingGrad.addColorStop(0, rgba(membrane, 0.95));
  wingGrad.addColorStop(0.62, rgba(mixT(membrane, membraneDark, 0.45), 0.92));
  wingGrad.addColorStop(1, rgba(membraneDark, 0.88));
  ctx.fillStyle = wingGrad;
  ctx.fill();

  // vein network
  const veins = 6;
  for (let i = 0; i < veins; i++) {
    const t = i / (veins - 1);
    const ex = bx + (tipX - bx) * (0.55 + 0.45 * t) - size * 0.18 * (1 - t);
    const ey = by + (size * 0.85 - by) * (0.2 + 0.72 * t) - size * 0.18;
    ctx.strokeStyle = rgba(membraneDark, 0.6);
    ctx.lineWidth = Math.max(1.2, size * 0.014 * (1 - t * 0.5));
    ctx.beginPath();
    ctx.moveTo(bx, by);
    ctx.quadraticCurveTo(bx + (ex - bx) * 0.5, by + (ey - by) * 0.5 - size * 0.07, ex, ey);
    ctx.stroke();
  }
  // cross veins
  for (let i = 0; i < 9; i++) {
    const x0 = bx + (tipX - bx) * (0.25 + rnd() * 0.6);
    const y0 = by + (size * 0.8 - by) * rnd();
    ctx.strokeStyle = rgba(membraneDark, 0.22);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.quadraticCurveTo(x0 + size * 0.05, y0 - size * 0.06, x0 + size * 0.1, y0 - size * 0.02);
    ctx.stroke();
  }

  // ringed spots
  for (let i = 0; i < 2; i++) {
    const sx = size * (0.42 + i * 0.24);
    const sy = size * (0.3 + i * 0.2);
    const sr = size * (0.075 - i * 0.02);
    ctx.strokeStyle = rgba(spot, 0.9);
    ctx.lineWidth = Math.max(1.5, sr * 0.3);
    ctx.beginPath();
    ctx.arc(sx, sy, sr, 0, TAU);
    ctx.stroke();
    ctx.fillStyle = rgba(membraneDark, 0.85);
    ctx.beginPath();
    ctx.arc(sx, sy, sr * 0.55, 0, TAU);
    ctx.fill();
    ctx.fillStyle = rgba({ r: 255, g: 250, b: 235 }, 0.85);
    ctx.beginPath();
    ctx.arc(sx - sr * 0.15, sy - sr * 0.15, sr * 0.18, 0, TAU);
    ctx.fill();
  }

  // scalloped edge shading
  ctx.strokeStyle = rgba(membraneDark, 0.5);
  ctx.lineWidth = Math.max(1.5, size * 0.012);
  ctx.stroke();
  return { canvas, w: size, h: size };
}

function mixT(a: Rgb, b: Rgb, t: number): Rgb {
  return { r: a.r + (b.r - a.r) * t, g: a.g + (b.g - a.g) * t, b: a.b + (b.b - a.b) * t };
}

/**
 * Night-side city lights — warm dot clusters clustered by an fbm mask so they
 * read as coastlines/population. Drawn with 'lighter' under the terminator.
 */
export function makeCityLights(size: number, seed: number, warm: Rgb): TextureHandle {
  const { canvas, ctx } = makeCanvas(size, size);
  const rnd = mulberry32(seed);
  const period = 10;
  for (let c = 0; c < 10; c++) {
    const cx = rnd() * size;
    const cy = rnd() * size;
    const density = pfbm((cx / size) * period, (cy / size) * period, period, 3, seed + c) * 0.5 + 0.5;
    if (density < 0.42) continue;
    const dots = 16 + Math.floor(rnd() * 36);
    for (let i = 0; i < dots; i++) {
      const ang = rnd() * TAU;
      const dist = Math.pow(rnd(), 0.6) * size * 0.12;
      const x = cx + Math.cos(ang) * dist;
      const y = cy + Math.sin(ang) * dist * 0.8;
      const a = 0.35 + rnd() * 0.55;
      ctx.fillStyle = rgba(warm, a);
      ctx.beginPath();
      ctx.arc(x, y, 0.5 + rnd() * 1.3, 0, TAU);
      ctx.fill();
      if (rnd() > 0.88) {
        const glow = ctx.createRadialGradient(x, y, 0, x, y, 5 + rnd() * 6);
        glow.addColorStop(0, rgba(warm, 0.3));
        glow.addColorStop(1, rgba(warm, 0));
        ctx.fillStyle = glow;
        ctx.fillRect(x - 12, y - 12, 24, 24);
      }
    }
  }
  return { canvas, w: size, h: size };
}

/**
 * Aurora curtain strip sprite — one vertical gradient band with a bright lower
 * edge. Scenes stamp it per column (cheap drawImage) instead of building
 * hundreds of gradients per frame.
 */
export function makeCurtainStrip(w: number, h: number, hue: number): TextureHandle {
  const { canvas, ctx } = makeCanvas(w, h);
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, hslaCss(hue + 60, 70, 62, 0));
  grad.addColorStop(0.28, hslaCss(hue + 40, 78, 60, 0.28));
  grad.addColorStop(0.62, hslaCss(hue + 18, 82, 55, 0.5));
  grad.addColorStop(0.86, hslaCss(hue, 85, 52, 0.78));
  grad.addColorStop(0.965, hslaCss(hue - 10, 90, 62, 0.92));
  grad.addColorStop(1, hslaCss(hue - 18, 85, 66, 0));
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);
  // horizontal soft fade at both edges so neighbouring columns blend —
  // kills the venetian-blind banding of hard-edged column stamps
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  const fadeW = Math.max(2, Math.floor(w * 0.42));
  for (let x = 0; x < w; x++) {
    let k = 1;
    if (x < fadeW) k = 0.5 - 0.5 * Math.cos((x / fadeW) * Math.PI);
    else if (x > w - fadeW) k = 0.5 - 0.5 * Math.cos(((w - 1 - x) / fadeW) * Math.PI);
    if (k >= 1) continue;
    for (let y = 0; y < h; y++) {
      d[(y * w + x) * 4 + 3] = Math.round(d[(y * w + x) * 4 + 3] * k);
    }
  }
  ctx.putImageData(img, 0, 0);
  return { canvas, w, h };
}

function hslaCss(h: number, s: number, l: number, a: number): string {
  const hh = ((h % 360) + 360) % 360;
  return `hsla(${hh.toFixed(1)},${s}%,${l}%,${a.toFixed(3)})`;
}
