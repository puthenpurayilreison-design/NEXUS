/**
 * Where a watermark goes. The same numbers as in `pdf_studio.rs`, so the page
 * on the screen is the page that gets saved. Sizes are in points, with the
 * corner at the top left as a browser draws it.
 */
export type Place = 'center' | 'tiled' | 'header' | 'footer';

export interface Stamp {
  x: number;
  y: number;
  /** Font size, or width and height of a logo. */
  size: number;
  w: number;
  h: number;
  turn: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function stampsOf(pw: number, ph: number, place: Place, scale: number, turn: number, logoRatio: number | null): Stamp[] {
  const short = Math.min(pw, ph);
  if (logoRatio !== null) {
    const w = clamp(short * 0.34 * scale, 24, pw * 0.92);
    const h = w / logoRatio;
    const at = (x: number, y: number, k: number, t: number): Stamp => ({ x, y, size: 0, w: w * k, h: h * k, turn: t });
    if (place === 'tiled') {
      return [0, 1, 2].flatMap((r) => [0, 1].map((c) => at((pw * (c + 0.5)) / 2, (ph * (r + 0.5)) / 3, 0.52, turn)));
    }
    if (place === 'header') return [at(pw / 2, h * 0.5 * 0.8 + 18, 0.5, 0)];
    if (place === 'footer') return [at(pw / 2, ph - h * 0.5 * 0.8 - 18, 0.5, 0)];
    return [at(pw / 2, ph / 2, 1, turn)];
  }
  const base = clamp(short * 0.095 * scale, 10, 180);
  const at = (x: number, y: number, size: number, t: number): Stamp => ({ x, y, size, w: 0, h: 0, turn: t });
  if (place === 'tiled') {
    const s = clamp(base * 0.52, 9, 72);
    return [0, 1, 2, 3].flatMap((r) => [0, 1, 2].map((c) => at((pw * (c + 0.5)) / 3, (ph * (r + 0.5)) / 4, s, turn)));
  }
  const edge = clamp(base * 0.45, 9, 48);
  if (place === 'header') return [at(pw / 2, Math.max(28, edge * 1.35), edge, 0)];
  if (place === 'footer') return [at(pw / 2, ph - Math.max(24, edge * 1.15), edge, 0)];
  return [at(pw / 2, ph / 2, base, turn)];
}
