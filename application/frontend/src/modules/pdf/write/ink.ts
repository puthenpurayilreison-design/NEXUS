/** Sign and write: lines drawn by hand, and the small signs of a form, as shapes that look the same on the screen and in the PDF. */
import { openable } from '../../../utils/upright';

export type Seg = [cmd: 'M' | 'L' | 'Q' | 'C' | 'Z', ...n: number[]];
export interface Point { x: number; y: number; /** 0 to 1, of a pen that feels it; 0.5 of a mouse. */ p: number }
/** A drawing with a size of its own, from its corner. */
export interface Drawing { w: number; h: number; segs: Seg[] }

const r2 = (v: number) => Math.round(v * 100) / 100;
export const dOf = (segs: Seg[]): string => segs.map(([c, ...n]) => c + n.map(r2).join(' ')).join('');
/** Moved to `x`, `y` and stretched. */
export const placed = (segs: Seg[], x: number, y: number, kx = 1, ky = kx): Seg[] => segs.map(([c, ...n]) => [c, ...n.map((v, i) => (i % 2 ? y + v * ky : x + v * kx))] as Seg);
export function sizeOf(segs: Seg[]): { x: number; y: number; w: number; h: number } {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [, ...n] of segs) for (let i = 0; i < n.length; i += 2) { x0 = Math.min(x0, n[i]); x1 = Math.max(x1, n[i]); y0 = Math.min(y0, n[i + 1]); y1 = Math.max(y1, n[i + 1]); }
  return x0 === Infinity ? { x: 0, y: 0, w: 0, h: 0 } : { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
/** Without the empty paper around it. */
export function trimmed(segs: Seg[]): Drawing { const b = sizeOf(segs); return { w: b.w, h: b.h, segs: placed(segs, -b.x, -b.y) }; }

const K = 0.5523;
const round = (x: number, y: number, rx: number, ry = rx): Seg[] => [['M', x + rx, y], ['C', x + rx, y + ry * K, x + rx * K, y + ry, x, y + ry], ['C', x - rx * K, y + ry, x - rx, y + ry * K, x - rx, y], ['C', x - rx, y - ry * K, x - rx * K, y - ry, x, y - ry], ['C', x + rx * K, y - ry, x + rx, y - ry * K, x + rx, y], ['Z']];
export const ellipse = (w: number, h: number): Seg[] => round(w / 2, h / 2, w / 2, h / 2);
export const box = (w: number, h: number): Seg[] => [['M', 0, 0], ['L', w, 0], ['L', w, h], ['L', 0, h], ['Z']];
export const TICK: Seg[] = [['M', 0.08, 0.56], ['L', 0.38, 0.86], ['L', 0.94, 0.14]];
export const CROSS: Seg[] = [['M', 0.12, 0.12], ['L', 0.88, 0.88], ['M', 0.88, 0.12], ['L', 0.12, 0.88]];

/**
 * One stroke of ink: thinner where the hand is fast, thicker where it rests or presses, round at its ends. The answer is
 * the edge of the ink, to be filled.
 */
export function ink(raw: Point[], width: number): Seg[] {
  if (!raw.length) return [];
  const pts: Point[] = [raw[0]];
  let at = raw[0];
  for (const p of raw.slice(1)) {
    // The hand trembles, the line does not.
    at = { x: at.x + (p.x - at.x) * 0.58, y: at.y + (p.y - at.y) * 0.58, p: p.p };
    const b = pts[pts.length - 1];
    if (Math.hypot(at.x - b.x, at.y - b.y) > Math.max(0.3, width * 0.12)) pts.push(at);
  }
  const end = raw[raw.length - 1], tip = pts[pts.length - 1];
  if (Math.hypot(end.x - tip.x, end.y - tip.y) > 0.3) pts.push(end);
  let long = 0;
  for (let i = 1; i < pts.length; i += 1) long += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  if (pts.length < 2 || long < width * 0.5) return round(raw[0].x, raw[0].y, width * 0.62);
  const feels = raw.some((p) => Math.abs(p.p - 0.5) > 0.02 && p.p > 0);
  let r = width * 0.42, gone = 0;
  const left: [number, number][] = [], right: [number, number][] = [];
  pts.forEach((p, i) => {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)], d = i ? Math.hypot(p.x - a.x, p.y - a.y) : 0;
    gone += d;
    const want = feels ? width * (0.2 + p.p * 0.6) : (width / 2) * (1.14 - 0.62 * Math.min(1, d / (width * 2.4)));
    r += (want - r) * 0.3;
    // It begins and ends in a point, like a pen that lands and leaves.
    const k = Math.min(1, 0.42 + Math.min(gone, long - gone) / (width * 3)), n = Math.hypot(b.x - a.x, b.y - a.y) || 1, nx = -(b.y - a.y) / n, ny = (b.x - a.x) / n;
    left.push([p.x + nx * r * k, p.y + ny * r * k]);
    right.push([p.x - nx * r * k, p.y - ny * r * k]);
  });
  const cap = (p: Point, from: [number, number], way: number): [number, number][] => [1, 2, 3].map((i) => { const a = Math.atan2(from[1] - p.y, from[0] - p.x) + (way * i * Math.PI) / 4, q = Math.hypot(from[0] - p.x, from[1] - p.y); return [p.x + Math.cos(a) * q, p.y + Math.sin(a) * q]; });
  const last = pts.length - 1, edge = [...left, ...cap(pts[last], left[last], -1), ...right.reverse(), ...cap(pts[0], right[right.length - 1], -1)];
  const mid = (a: [number, number], b: [number, number]): [number, number] => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const out: Seg[] = [['M', ...mid(edge[edge.length - 1], edge[0])]];
  edge.forEach((p, i) => out.push(['Q', ...p, ...mid(p, edge[(i + 1) % edge.length])]));
  out.push(['Z']);
  return out;
}

/** A photo of a signature on paper: the paper goes away, also with a shadow on it, and only the ink stays. */
export async function inkOfPhoto(given: Blob): Promise<{ url: string; w: number; h: number; blob: Blob }> {
  const file = given instanceof File ? await openable(given) : given;
  const bmp = await createImageBitmap(file), k = Math.min(1, 1500 / Math.max(bmp.width, bmp.height)), w = Math.max(1, Math.round(bmp.width * k)), h = Math.max(1, Math.round(bmp.height * k));
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  const img = g.getImageData(0, 0, w, h), d = img.data, light = new Float32Array(w * h);
  let clear = 0;
  for (let i = 0; i < light.length; i += 1) { light[i] = 0.3 * d[i * 4] + 0.59 * d[i * 4 + 1] + 0.11 * d[i * 4 + 2]; if (d[i * 4 + 3] < 128) clear += 1; }
  // A picture that is already without its paper stays as it is.
  if (clear < w * h * 0.05) {
    // How light the paper is, place by place: the ninth lightest of ten in each square.
    const S = 24, gw = Math.ceil(w / S), gh = Math.ceil(h / S), paper = new Float32Array(gw * gh);
    for (let y = 0; y < gh; y += 1) for (let x = 0; x < gw; x += 1) {
      const v: number[] = [];
      for (let b = y * S; b < Math.min(h, (y + 1) * S); b += 3) for (let a = x * S; a < Math.min(w, (x + 1) * S); a += 3) v.push(light[b * w + a]);
      v.sort((p, q) => p - q);
      paper[y * gw + x] = v[Math.floor(v.length * 0.9)] ?? 255;
    }
    // A square full of ink takes the light of its neighbours.
    const top = [...paper].sort((p, q) => p - q)[Math.floor(paper.length * 0.6)];
    for (let i = 0; i < paper.length; i += 1) paper[i] = Math.max(paper[i], top * 0.72);
    const at = (x: number, y: number) => { const fx = Math.min(gw - 1, Math.max(0, x / S - 0.5)), fy = Math.min(gh - 1, Math.max(0, y / S - 0.5)), a = Math.floor(fx), b = Math.floor(fy), u = fx - a, v = fy - b, q = (i: number, j: number) => paper[Math.min(gh - 1, j) * gw + Math.min(gw - 1, i)]; return (q(a, b) * (1 - u) + q(a + 1, b) * u) * (1 - v) + (q(a, b + 1) * (1 - u) + q(a + 1, b + 1) * u) * v; };
    for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
      const i = y * w + x, dark = 1 - light[i] / Math.max(1, at(x, y));
      d[i * 4 + 3] = Math.round(255 * Math.min(1, Math.max(0, (dark - 0.16) / 0.26)));
    }
  }
  let [x0, y0, x1, y1] = [w, h, -1, -1];
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) if (d[(y * w + x) * 4 + 3] > 60) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  if (x1 < x0) throw new Error('No ink was found in this photo.');
  g.putImageData(img, 0, 0);
  const p = 4, sx = Math.max(0, x0 - p), sy = Math.max(0, y0 - p), sw = Math.min(w, x1 + p) - sx, sh = Math.min(h, y1 + p) - sy, o = document.createElement('canvas');
  o.width = sw; o.height = sh;
  o.getContext('2d')!.drawImage(c, sx, sy, sw, sh, 0, 0, sw, sh);
  const blob = await new Promise<Blob>((ok, no) => o.toBlob((b) => (b ? ok(b) : no(new Error('This picture could not be used.'))), 'image/png'));
  return { url: o.toDataURL('image/png'), w: sw, h: sh, blob };
}
/** A name in one of the handwritten letters of NEXUS. */
export async function inkOfName(name: string, family: string, colour: string): Promise<{ url: string; w: number; h: number; blob: Blob }> {
  await document.fonts.load(`120px "${family}"`, name).catch(() => undefined);
  const c = document.createElement('canvas'), g = c.getContext('2d')!;
  g.font = `150px "${family}"`;
  const m = g.measureText(name), up = Math.ceil(m.actualBoundingBoxAscent) + 8, down = Math.ceil(m.actualBoundingBoxDescent) + 8, left = Math.ceil(m.actualBoundingBoxLeft) + 8;
  c.width = Math.max(2, left + Math.ceil(m.actualBoundingBoxRight) + 8); c.height = Math.max(2, up + down);
  g.font = `150px "${family}"`;
  g.fillStyle = colour;
  g.fillText(name, left, up);
  const blob = await new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('This name could not be written.'))), 'image/png'));
  return { url: c.toDataURL('image/png'), w: c.width, h: c.height, blob };
}
