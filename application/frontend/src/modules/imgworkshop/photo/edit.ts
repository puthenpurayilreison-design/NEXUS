/** Image Editor › Photo: what can be changed, the filters, and how it is told to the engine. The page keeps whole numbers from -100 to 100. */
export interface Tones { exposure: number; contrast: number; highlights: number; shadows: number; whites: number; blacks: number; temperature: number; tint: number; saturation: number; vibrance: number; clarity: number; sharpen: number; vignette: number; grain: number; fade: number }
export type Tone = keyof Tones;
/** Middle and size of the crop, as shares of the photo once it is turned. */
export type Crop = [number, number, number, number];
export interface Edit extends Tones { turn: number; flipX: boolean; flipY: boolean; angle: number; crop: Crop | null; /** The crop before it was made smaller to stay in a photo set straight: turned back, it grows to this again. */ wish: Crop | null; ratio: string; filter: string; strength: number }
/** What the graphics card and the engine work with: from -1 to 1, the filter already mixed in. */
export interface Full extends Tones { turn: number; flip_x: boolean; flip_y: boolean; angle: number; crop: Crop | null; mono: [number, number, number, number]; low: [number, number, number, number]; high: [number, number, number, number] }

const ZERO: Tones = { exposure: 0, contrast: 0, highlights: 0, shadows: 0, whites: 0, blacks: 0, temperature: 0, tint: 0, saturation: 0, vibrance: 0, clarity: 0, sharpen: 0, vignette: 0, grain: 0, fade: 0 };
export const TONES = Object.keys(ZERO) as Tone[];
export const PLAIN: Edit = { ...ZERO, turn: 0, flipX: false, flipY: false, angle: 0, crop: null, wish: null, ratio: 'free', filter: '', strength: 100 };
/** Those that only go one way. */
export const ONE_WAY: Tone[] = ['sharpen', 'grain', 'fade'];

export interface Filter { id: string; name: string; tones: Partial<Tones>; mono?: [number, number, number]; low?: [string, number]; high?: [string, number] }
export const FILTERS: Filter[] = [
  { id: 'vivid', name: 'Vivid', tones: { contrast: 18, vibrance: 45, saturation: 8, clarity: 12, blacks: -8 } },
  { id: 'pier', name: 'Pier', tones: { temperature: 22, contrast: 8, highlights: -18, shadows: 12, vibrance: 14, fade: 16 }, high: ['#ffb870', 30] },
  { id: 'dawn', name: 'Dawn', tones: { exposure: 6, temperature: 12, tint: 22, contrast: -8, shadows: 18, fade: 20 }, low: ['#c07cc0', 26], high: ['#ffc7a0', 30] },
  { id: 'sea', name: 'Sea', tones: { temperature: -20, tint: -6, contrast: 10, vibrance: 20, clarity: 8 }, low: ['#1c8fa6', 34], high: ['#d8f3ff', 14] },
  { id: 'forest', name: 'Forest', tones: { saturation: -16, vibrance: 14, contrast: 12, shadows: 10, tint: -16, fade: 12 }, low: ['#3f7a52', 28] },
  { id: 'cinema', name: 'Cinema', tones: { contrast: 20, highlights: -20, shadows: 6, saturation: -8, vibrance: 12, vignette: -26 }, low: ['#16808c', 46], high: ['#ffab66', 40] },
  { id: 'film', name: 'Film', tones: { contrast: 12, saturation: -14, highlights: -14, fade: 34, grain: 30, temperature: 8 }, low: ['#5a6fae', 18], high: ['#ffd9a0', 24] },
  { id: 'sand', name: 'Sand', tones: { saturation: -34, temperature: 16, contrast: -6, shadows: 14, fade: 24 }, high: ['#ffe2b8', 26] },
  { id: 'night', name: 'Night', tones: { exposure: -12, temperature: -28, contrast: 18, saturation: -10, vignette: -34 }, low: ['#28407e', 44] },
  { id: 'faded', name: 'Faded', tones: { contrast: -22, saturation: -22, fade: 60, shadows: 16 } },
  { id: 'paper', name: 'Paper', tones: { contrast: 6, clarity: 8, fade: 18, grain: 14 }, mono: [0.3, 0.55, 0.15] },
  { id: 'coal', name: 'Coal', tones: { contrast: 42, clarity: 26, blacks: -26, whites: 12, grain: 18 }, mono: [0.48, 0.42, 0.1] },
];
const rgb = (h: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number];

export function full(e: Edit): Full {
  const f = FILTERS.find((x) => x.id === e.filter), k = e.strength / 100, out = { ...ZERO };
  for (const t of TONES) out[t] = Math.max(ONE_WAY.includes(t) ? 0 : -1, Math.min(1, (e[t] + (f?.tones[t] ?? 0) * k) / 100));
  const tint = (t?: [string, number]): [number, number, number, number] => (t ? [...rgb(t[0]), (t[1] / 100) * k] : [0.5, 0.5, 0.5, 0]);
  return { ...out, turn: e.turn, flip_x: e.flipX, flip_y: e.flipY, angle: e.angle, crop: e.crop, mono: f?.mono ? [...f.mono, k] : [0, 0, 0, 0], low: tint(f?.low), high: tint(f?.high) };
}
export const same = (a: Edit, b: Edit): boolean => JSON.stringify(a) === JSON.stringify(b);
/** The look without the shape: what one photo gives to another. */
export const lookOf = (e: Edit): Partial<Edit> => ({ ...Object.fromEntries(TONES.map((t) => [t, e[t]])), filter: e.filter, strength: e.strength });
export const changed = (e: Edit): boolean => !same(e, { ...PLAIN, ratio: e.ratio, strength: e.filter ? e.strength : 100 }) || Boolean(e.filter);

/* ---- shape ---- */

/** The photo after its quarter turns. */
export const sideways = (e: Pick<Edit, 'turn'>): boolean => e.turn % 2 === 1;
export const sizeOf = (w: number, h: number, e: Pick<Edit, 'turn'>): [number, number] => (sideways(e) ? [h, w] : [w, h]);
export const RATIOS: { id: string; label: string; r: number | null }[] = [
  { id: 'free', label: 'Free', r: null }, { id: 'same', label: 'Original', r: 0 }, { id: '1:1', label: '1:1', r: 1 }, { id: '4:5', label: '4:5', r: 4 / 5 }, { id: '9:16', label: '9:16', r: 9 / 16 },
  { id: '3:2', label: '3:2', r: 3 / 2 }, { id: '4:3', label: '4:3', r: 4 / 3 }, { id: '16:9', label: '16:9', r: 16 / 9 }, { id: 'a4', label: 'A4', r: 210 / 297 },
];
/** The corners of a crop in the photo, in shares. A photo set straight has its crop lying at an angle. */
export function corners(c: Crop, angle: number, w: number, h: number): [number, number][] {
  const a = (angle * Math.PI) / 180, s = Math.sin(a), k = Math.cos(a);
  return ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([x, y]) => { const dx = (x * c[2] * w) / 2, dy = (y * c[3] * h) / 2; return [c[0] + (dx * k - dy * s) / w, c[1] + (dx * s + dy * k) / h]; });
}
export const inside = (c: Crop, angle: number, w: number, h: number): boolean => corners(c, angle, w, h).every(([x, y]) => x >= -1e-4 && x <= 1.0001 && y >= -1e-4 && y <= 1.0001);
/** Made smaller around its middle until no corner looks out of the photo. */
export function fitted(c: Crop, angle: number, w: number, h: number): Crop {
  if (inside(c, angle, w, h)) return c;
  let k = 1;
  for (const [x, y] of corners(c, angle, w, h)) {
    const dx = x - c[0], dy = y - c[1];
    if (dx > 1e-9) k = Math.min(k, (1 - c[0]) / dx); if (dx < -1e-9) k = Math.min(k, c[0] / -dx);
    if (dy > 1e-9) k = Math.min(k, (1 - c[1]) / dy); if (dy < -1e-9) k = Math.min(k, c[1] / -dy);
  }
  k = Math.max(0.02, k);
  return [c[0], c[1], c[2] * k, c[3] * k];
}
/** The largest crop of this ratio, in the middle. */
export function largest(r: number | null, angle: number, w: number, h: number): Crop {
  if (r === null) return fitted([0.5, 0.5, 1, 1], angle, w, h);
  const q = (r || w / h) / (w / h);
  return fitted([0.5, 0.5, Math.min(1, q), Math.min(1, 1 / q)], angle, w, h);
}
const WHOLE: Crop = [0.5, 0.5, 1, 1];
/** Set straight by this much, around the crop that is wanted. */
export function straight(e: Edit, angle: number, w: number, h: number): Edit {
  const crop = fitted(e.wish ?? WHOLE, angle, w, h);
  return { ...e, angle, crop: !angle && !e.wish ? null : crop };
}
/** What was framed stays framed: the middle and the sides go round, or over to the other side, with the photo. */
export function turned(e: Edit, by: 1 | 3): Edit {
  const go = (c: Crop | null): Crop | null => c && (by === 1 ? [1 - c[1], c[0], c[3], c[2]] : [c[1], 1 - c[0], c[3], c[2]]);
  return { ...e, turn: (e.turn + by) % 4, flipX: e.flipY, flipY: e.flipX, crop: go(e.crop), wish: go(e.wish), ratio: e.ratio === '1:1' ? '1:1' : 'free' };
}
export function mirrored(e: Edit, way: 'flipX' | 'flipY'): Edit {
  const go = (c: Crop | null): Crop | null => c && (way === 'flipX' ? [1 - c[0], c[1], c[2], c[3]] : [c[0], 1 - c[1], c[2], c[3]]);
  return { ...e, [way]: !e[way], angle: -e.angle, crop: go(e.crop), wish: go(e.wish) };
}
