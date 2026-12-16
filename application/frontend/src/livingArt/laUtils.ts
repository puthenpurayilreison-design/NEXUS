/**
 * Living Art shared procedural utilities — seeded RNG, value noise, glow
 * sprites, starfields and theme-aware backdrop painting. Everything here is
 * allocation-disciplined: sprites and gradients are cached, never per-frame.
 */
import type { LaThemeSnapshot } from './laTypes';

export const TAU = Math.PI * 2;

export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smoothstep = (t: number) => t * t * (3 - 2 * t);

/** Deterministic PRNG (mulberry32) — scenes stay reproducible across reloads. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ------------------------------------------------------------------ noise */

const PERM_SIZE = 512;
const perm = new Uint8Array(PERM_SIZE);
{
  const rnd = mulberry32(0x4e455855); // "NEXU"
  const base = new Uint8Array(256);
  for (let i = 0; i < 256; i++) base[i] = i;
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    const t = base[i];
    base[i] = base[j];
    base[j] = t;
  }
  for (let i = 0; i < PERM_SIZE; i++) perm[i] = base[i & 255];
}

const fade = (t: number) => t * t * (3 - 2 * t);
const grad1 = (hash: number, x: number) => ((hash & 1) === 0 ? x : -x);

/** 1D gradient noise in [-1, 1]. */
export function noise1(x: number): number {
  const xi = Math.floor(x);
  const xf = x - xi;
  const h0 = perm[(xi & 255) as number] as number;
  const h1 = perm[((xi + 1) & 255) as number] as number;
  const a = grad1(h0, xf);
  const b = grad1(h1, xf - 1);
  return lerp(a, b, fade(xf)) * 0.5;
}

/** 2D value noise in [-1, 1] (cheap, smooth enough for plasma/clouds). */
export function noise2(x: number, y: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = fade(x - xi);
  const yf = fade(y - yi);
  const idx = (ix: number, iy: number) => perm[(perm[ix & 255] + (iy & 255)) & 255] / 127.5 - 1;
  const v00 = idx(xi, yi);
  const v10 = idx(xi + 1, yi);
  const v01 = idx(xi, yi + 1);
  const v11 = idx(xi + 1, yi + 1);
  return lerp(lerp(v00, v10, xf), lerp(v01, v11, xf), yf);
}

export function fbm1(x: number, octaves = 3): number {
  let sum = 0;
  let amp = 0.55;
  let freq = 1;
  for (let i = 0; i < octaves; i++) {
    sum += noise1(x * freq) * amp;
    freq *= 2.13;
    amp *= 0.5;
  }
  return clamp(sum, -1, 1);
}

export function fbm2(x: number, y: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.55;
  let freq = 1;
  for (let i = 0; i < octaves; i++) {
    sum += noise2(x * freq, y * freq) * amp;
    freq *= 2.07;
    amp *= 0.5;
  }
  return clamp(sum, -1, 1);
}

/* ------------------------------------------------------------------ color */

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

export function hexToRgb(hex: string): Rgb {
  let h = hex.trim().replace('#', '');
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  const n = parseInt(h.slice(0, 6), 16);
  if (Number.isNaN(n)) return { r: 56, g: 189, b: 248 };
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

export const rgba = (c: Rgb, a: number) =>
  `rgba(${Math.round(c.r)},${Math.round(c.g)},${Math.round(c.b)},${a.toFixed(3)})`;

export const mixRgb = (a: Rgb, b: Rgb, t: number): Rgb => ({
  r: lerp(a.r, b.r, t),
  g: lerp(a.g, b.g, t),
  b: lerp(a.b, b.b, t),
});

/* ------------------------------------------------------- glow sprite cache */

const spriteCache = new Map<string, HTMLCanvasElement>();

/**
 * Soft radial glow sprite (white-core → color → transparent), prerendered
 * once per color+size key and stamped with 'lighter'. This replaces
 * ctx.shadowBlur (per-draw rasterization cost) with cheap blits.
 */
export function glowSprite(colorHex: string, radius = 32): HTMLCanvasElement {
  const key = `${colorHex}@${radius}`;
  const hit = spriteCache.get(key);
  if (hit) return hit;
  const size = Math.ceil(radius * 2);
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d')!;
  const { r, g: gr, b } = hexToRgb(colorHex);
  const grad = g.createRadialGradient(radius, radius, 0, radius, radius, radius);
  grad.addColorStop(0, `rgba(255,255,255,0.85)`);
  grad.addColorStop(0.25, rgba({ r, g: gr, b }, 0.55));
  grad.addColorStop(0.6, rgba({ r, g: gr, b }, 0.16));
  grad.addColorStop(1, rgba({ r, g: gr, b }, 0));
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  if (spriteCache.size > 96) spriteCache.clear();
  spriteCache.set(key, c);
  return c;
}

export function stampGlow(
  g: CanvasRenderingContext2D,
  colorHex: string,
  x: number,
  y: number,
  radius: number,
  alpha = 1
): void {
  const sprite = glowSprite(colorHex, 32);
  g.globalAlpha = alpha;
  g.drawImage(sprite, x - radius, y - radius, radius * 2, radius * 2);
  g.globalAlpha = 1;
}

export function makeCanvas(w: number, h: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(2, Math.ceil(w));
  canvas.height = Math.max(2, Math.ceil(h));
  return { canvas, ctx: canvas.getContext('2d')! };
}

/* ------------------------------------------------------------------ stars */

export interface Star {
  x: number;
  y: number;
  r: number;
  phase: number;
  speed: number;
  bright: boolean;
}

export function makeStars(n: number, seed: number, brightEvery = 11): Star[] {
  const rnd = mulberry32(seed);
  const stars: Star[] = [];
  for (let i = 0; i < n; i++) {
    stars.push({
      x: rnd(),
      y: rnd(),
      r: 0.5 + rnd() * 1.15,
      phase: rnd() * TAU,
      speed: 0.4 + rnd() * 1.3,
      bright: i % brightEvery === 0,
    });
  }
  return stars;
}

export function drawStars(
  g: CanvasRenderingContext2D,
  stars: Star[],
  w: number,
  h: number,
  time: number,
  alpha: number,
  accentHex: string
): void {
  for (const st of stars) {
    const tw = 0.55 + 0.45 * Math.sin(time * st.speed + st.phase);
    const a = alpha * tw * (st.bright ? 1 : 0.7);
    const x = st.x * w;
    const y = st.y * h;
    g.globalAlpha = a;
    g.fillStyle = st.bright ? '#eaf4ff' : accentHex;
    if (st.bright) {
      stampGlow(g, '#bfe0ff', x, y, st.r * 6, a * 0.9);
    }
    g.beginPath();
    g.arc(x, y, st.r, 0, TAU);
    g.fill();
  }
  g.globalAlpha = 1;
}

/* --------------------------------------------------------------- backdrop */

const gradCache = new Map<string, CanvasGradient>();

function cachedLinear(
  key: string,
  build: () => CanvasGradient
): CanvasGradient {
  const hit = gradCache.get(key);
  if (hit) return hit;
  const grad = build();
  if (gradCache.size > 24) gradCache.clear();
  gradCache.set(key, grad);
  return grad;
}

const DARK_TOP: Rgb = { r: 3, g: 7, b: 18 };
const DARK_BOT: Rgb = { r: 8, g: 14, b: 34 };
const LIGHT_TOP: Rgb = { r: 219, g: 233, b: 250 };
const LIGHT_BOT: Rgb = { r: 244, g: 249, b: 255 };

/**
 * Theme-aware cosmic backdrop. Dark themes get a deep space wash tinted by
 * the accent; light themes get a pale dawn-sky wash so glowing objects keep
 * contrast without fighting the page. Gold stays matte (no blur anywhere).
 */
export function paintBackdrop(
  g: CanvasRenderingContext2D,
  w: number,
  h: number,
  theme: LaThemeSnapshot,
  vignetteAlpha: number,
  extraTint = 0
): void {
  const key = `bg|${w}x${h}|${theme.appearance}|${theme.themeId}|${theme.accentHex}|${vignetteAlpha}|${extraTint}`;
  const grad = cachedLinear(key, () => {
    const ac = hexToRgb(theme.accentHex);
    const top = theme.appearance === 'dark' ? mixRgb(DARK_TOP, ac, 0.05 + extraTint) : mixRgb(LIGHT_TOP, ac, 0.05 + extraTint);
    const bot = theme.appearance === 'dark' ? mixRgb(DARK_BOT, ac, 0.09 + extraTint) : mixRgb(LIGHT_BOT, ac, 0.08 + extraTint);
    const lg = g.createLinearGradient(0, 0, 0, h);
    lg.addColorStop(0, rgba(top, 1));
    lg.addColorStop(1, rgba(bot, 1));
    return lg;
  });
  g.fillStyle = grad;
  g.fillRect(0, 0, w, h);

  // vignette — precomputed radial gradient, cheap depth cue
  const vKey = `vig|${w}x${h}|${vignetteAlpha}|${theme.appearance}`;
  const vig = cachedLinear(vKey, () => {
    const vg = g.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.35, w / 2, h / 2, Math.max(w, h) * 0.72);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, theme.appearance === 'dark' ? `rgba(0,0,4,${vignetteAlpha})` : `rgba(30,45,80,${vignetteAlpha * 0.55})`);
    return vg;
  });
  g.fillStyle = vig;
  g.fillRect(0, 0, w, h);
}

/* ------------------------------------------------------------------ misc */

/** Cheap bounded particle budget for the active tier/intensity. */
export function particleBudget(base: number, tier: string, intensity: number): number {
  const tierK = tier === 'high' ? 1 : tier === 'medium' ? 0.6 : 0.35;
  return Math.max(4, Math.round(base * tierK * (0.75 + 0.35 * intensity)));
}

/* ======================= r40 hyperdetail additions ======================= */

/** hsl color helper for iridescence ramps and hue-shifted glows. */
export function hsla(h: number, s: number, l: number, a: number): string {
  const hh = ((h % 360) + 360) % 360;
  return `hsla(${hh.toFixed(1)},${clamp(s, 0, 100)}%,${clamp(l, 0, 100)}%,${clamp(a, 0, 1)})`;
}

/** Rotation-aware sprite stamp (transform + alpha in one save/restore). */
export function stampRot(
  g: CanvasRenderingContext2D,
  sprite: HTMLCanvasElement,
  x: number,
  y: number,
  w: number,
  h: number,
  ang: number,
  alpha = 1
): void {
  g.save();
  g.translate(x, y);
  g.rotate(ang);
  g.globalAlpha = alpha;
  g.drawImage(sprite, -w / 2, -h / 2, w, h);
  g.restore();
  g.globalAlpha = 1;
}

export interface SphereShadeOpts {
  /** specular highlight strength on the lit side (default 0.4) */
  hiAlpha?: number;
  /** night-side darkening strength (default 0.55) */
  darkAlpha?: number;
  /** rim light color on the lit limb (default cool white) */
  rimHex?: string;
  /** rim light strength (default 0.45) */
  rimAlpha?: number;
  /** shadow tint (default deep navy) */
  dark?: Rgb;
}

/**
 * 3D sphere shading pass — offset specular, smooth terminator with limb
 * darkening and a lit-side rim stroke, all clipped to the disc. Gradients are
 * cached by radius+angle keys; the context is translated first so cached
 * gradients never bake world positions.
 */
export function paintSphereShade(
  g: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  lightAng: number,
  o: SphereShadeOpts = {}
): void {
  const ri = Math.max(2, Math.round(r));
  const dark = o.dark ?? { r: 4, g: 8, b: 20 };
  const darkKey = `${dark.r},${dark.g},${dark.b}`;
  const key = `${ri}|${lightAng.toFixed(2)}`;
  const hiA = o.hiAlpha ?? 0.4;
  const dkA = o.darkAlpha ?? 0.55;
  const lx = Math.cos(lightAng);
  const ly = Math.sin(lightAng);

  g.save();
  g.translate(cx, cy);

  g.beginPath();
  g.arc(0, 0, r, 0, TAU);
  g.clip();

  // night side + limb darkening — one radial from the lit point outward
  const dk = cachedLinear(`sphD|${key}|${dkA}|${darkKey}`, () => {
    const gr = g.createRadialGradient(lx * r * 0.55, ly * r * 0.55, r * 0.16, lx * r * 0.55, ly * r * 0.55, r * 1.95);
    gr.addColorStop(0, rgba(dark, 0));
    gr.addColorStop(0.42, rgba(dark, 0));
    gr.addColorStop(0.6, rgba(dark, dkA * 0.42));
    gr.addColorStop(0.78, rgba(dark, dkA * 0.82));
    gr.addColorStop(1, rgba(dark, Math.min(1, dkA * 1.05)));
    return gr;
  });
  g.fillStyle = dk;
  g.fillRect(-r, -r, r * 2, r * 2);

  // offset specular highlight on the lit hemisphere
  const hi = cachedLinear(`sphH|${key}|${hiA}`, () => {
    const gr = g.createRadialGradient(lx * r * 0.42, ly * r * 0.42, r * 0.04, lx * r * 0.42, ly * r * 0.42, r * 1.12);
    gr.addColorStop(0, `rgba(255,255,255,${hiA})`);
    gr.addColorStop(0.4, `rgba(255,255,255,${hiA * 0.16})`);
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    return gr;
  });
  g.globalCompositeOperation = 'screen';
  g.fillStyle = hi;
  g.fillRect(-r, -r, r * 2, r * 2);
  g.globalCompositeOperation = 'source-over';
  g.restore();

  // rim light stroke on the lit limb (outside the clip so it reads crisply)
  const rimA = o.rimAlpha ?? 0.45;
  g.save();
  g.translate(cx, cy);
  g.globalAlpha = rimA;
  g.strokeStyle = o.rimHex ?? '#cfe6ff';
  g.lineWidth = Math.max(1, r * 0.045);
  g.beginPath();
  g.arc(0, 0, r * 0.988, lightAng - 1.55, lightAng + 1.55);
  g.stroke();
  g.globalAlpha = rimA * 0.5;
  g.lineWidth = Math.max(1, r * 0.1);
  g.beginPath();
  g.arc(0, 0, r * 0.968, lightAng - 1.05, lightAng + 1.05);
  g.stroke();
  g.globalAlpha = 1;
  g.restore();
}
