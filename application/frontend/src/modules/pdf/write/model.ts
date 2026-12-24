/** Sign and write: what can lie on a page, in points from its top left corner, and how it is told to the engine. */
import { box, dOf, placed, type Seg } from './ink';

interface Base { id: number; page: number; x: number; y: number }
export interface Words extends Base { kind: 'text'; text: string; size: number; colour: string; bold: boolean }
/** `w`, `h` are its size on the page; `segs` lie in a box of `ow` by `oh`. `line` 0 is a filled shape. */
export interface Shape extends Base { kind: 'shape'; w: number; h: number; ow: number; oh: number; segs: Seg[]; line: number; colour: string; opacity: number; marker?: boolean; sign?: boolean; keep?: boolean }
export interface Pic extends Base { kind: 'picture'; w: number; h: number; url: string; path: string; sign?: boolean }
export type Item = Words | Shape | Pic;

export const FACE = "Arial, 'Liberation Sans', Helvetica, sans-serif";
/** From one line to the next, and from the top of a line to where the letters stand: as the browser draws Arial. */
export const LEAD = 1.25, STAND = 0.9715;

let pen: CanvasRenderingContext2D | null = null;
/** How large the words are, in points. */
export function wordsBox(t: Pick<Words, 'text' | 'size' | 'bold'>): { w: number; h: number } {
  pen ??= document.createElement('canvas').getContext('2d');
  if (!pen) return { w: 40, h: t.size * LEAD };
  pen.font = `${t.bold ? 700 : 400} 100px ${FACE}`;
  const lines = t.text.split('\n');
  return { w: Math.max(t.size * 0.6, ...lines.map((l) => (pen!.measureText(l).width / 100) * t.size)) + 2, h: lines.length * t.size * LEAD };
}
export const boxOf = (i: Item): { w: number; h: number } => (i.kind === 'text' ? wordsBox(i) : { w: i.w, h: i.h });
const r = (v: number) => Math.round(v * 100) / 100;

export function forEngine(list: Item[]): Record<string, unknown>[] {
  return list.filter((i) => i.kind !== 'text' || i.text.trim()).map((i) => {
    if (i.kind === 'text') return { kind: 'text', page: i.page, x: r(i.x + 1), y: r(i.y + i.size * STAND), size: r(i.size), lead: r(i.size * LEAD), lines: i.text.split('\n').map((l) => l.replace(/\t/g, '    ')), colour: i.colour, bold: i.bold };
    if (i.kind === 'picture') return { kind: 'picture', page: i.page, x: r(i.x), y: r(i.y), w: r(i.w), h: r(i.h), path: i.path };
    // A cover reaches half a point further than on the screen: nothing of a letter looks out at its edge.
    const more = i.colour === '#ffffff' ? 0.5 : 0, kx = (i.w + 2 * more) / (i.ow || 1), ky = (i.h + 2 * more) / (i.oh || 1);
    return { kind: 'path', page: i.page, d: dOf(placed(i.segs, i.x - more, i.y - more, kx, ky)), colour: i.colour, width: r(i.line * (i.keep ? 1 : Math.sqrt(kx * ky))), opacity: i.opacity, marker: Boolean(i.marker) };
  });
}
export const cover = (w: number, h: number): Pick<Shape, 'segs' | 'ow' | 'oh'> => ({ segs: box(w, h), ow: w, oh: h });
let last = Date.now();
export const newId = (): number => (last += 1);
