/** Image Editor › BG Remover: the pictures on the bench. One after the other loses its background, also while another tool is open. */
import { useSyncExternalStore } from 'react';
import { finish } from '../../utils/finish';
import { openable } from '../../utils/upright';
import { said } from '../files/JobList';
import { cutout } from './cutout';

/** Left, top, width and height of what is left of the picture, as shares of it. */
export type Part = [number, number, number, number];
export interface Cut { url: string; blob: Blob; w: number; h: number; part: Part }

export interface Piece { id: string; file: File; name: string; url: string; state: 'waiting' | 'working' | 'done' | 'failed'; why: string; out: Cut | null; /** It is no picture: there is nothing to show, and trying again is of no use. */ empty?: boolean }
export interface Bench { list: Piece[]; open: string | null; what: string; part: number; took: number }
export type Shape = 'whole' | 'close' | 'square';

let now: Bench = { list: [], open: null, what: '', part: 0, took: 0 };
const ears = new Set<() => void>();
export const put = (p: Partial<Bench>): void => { now = { ...now, ...p }; ears.forEach((f) => f()); };
export const useBench = (): Bench => useSyncExternalStore((f) => { ears.add(f); return () => ears.delete(f); }, () => now);
const change = (id: string, p: Partial<Piece>): void => put({ list: now.list.map((x) => (x.id === id ? { ...x, ...p } : x)) });
const letGo = (p: Piece): void => { URL.revokeObjectURL(p.url); if (p.out) URL.revokeObjectURL(p.out.url); };

/** Where there is something left: read on a small copy, a frame around it needs no more. */
export async function asCut(blob: Blob): Promise<Cut> {
  const b = await createImageBitmap(blob), k = Math.min(1, 480 / Math.max(b.width, b.height)), w = Math.max(1, Math.round(b.width * k)), h = Math.max(1, Math.round(b.height * k)), size = { w: b.width, h: b.height };
  const x = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true })!;
  x.drawImage(b, 0, 0, w, h);
  b.close();
  const d = x.getImageData(0, 0, w, h).data;
  let l = w, t = h, r = 0, u = 0;
  for (let j = 0; j < h; j += 1) for (let i = 0; i < w; i += 1) if (d[(j * w + i) * 4 + 3] > 24) { l = Math.min(l, i); r = Math.max(r, i + 1); t = Math.min(t, j); u = Math.max(u, j + 1); }
  return { url: URL.createObjectURL(blob), blob, ...size, part: r > l ? [l / w, t / h, (r - l) / w, (u - t) / h] : [0, 0, 1, 1] };
}
/** The part of the picture that is saved, in its points. A square one has a margin and may reach over the edge. */
export function viewOf(c: Cut, shape: Shape): Part {
  if (shape === 'whole') return [0, 0, c.w, c.h];
  const [l, t, w, h] = [c.part[0] * c.w, c.part[1] * c.h, c.part[2] * c.w, c.part[3] * c.h];
  if (shape === 'close') { const m = Math.round(Math.max(w, h) * 0.02), x = Math.max(0, Math.round(l - m)), y = Math.max(0, Math.round(t - m)); return [x, y, Math.min(c.w, Math.round(l + w + m)) - x, Math.min(c.h, Math.round(t + h + m)) - y]; }
  const s = Math.round(Math.max(w, h) * 1.16);
  return [Math.round(l + w / 2 - s / 2), Math.round(t + h / 2 - s / 2), s, s];
}
/** The cutout as it is wanted: with a colour behind it or none, whole, close or square. */
export async function dressed(c: Cut, shape: Shape, colour: string | null): Promise<Blob> {
  if (shape === 'whole' && !colour) return c.blob;
  const [x, y, w, h] = viewOf(c, shape), b = await createImageBitmap(c.blob), v = new OffscreenCanvas(w, h), g = v.getContext('2d')!;
  if (colour) { g.fillStyle = colour; g.fillRect(0, 0, w, h); }
  g.drawImage(b, -x, -y);
  b.close();
  return v.convertToBlob({ type: 'image/png' });
}

let working = false;
async function work(): Promise<void> {
  if (working) return;
  working = true;
  const began = performance.now(), names: string[] = [];
  for (;;) {
    const p = now.list.find((x) => x.state === 'waiting');
    if (!p) break;
    change(p.id, { state: 'working' });
    put({ what: 'Getting ready', part: 0 });
    try {
      const up = await openable(p.file).catch((e: unknown) => { change(p.id, { empty: true }); throw e; });
      if (up !== p.file) { URL.revokeObjectURL(p.url); p.file = up; change(p.id, { file: p.file, url: URL.createObjectURL(p.file) }); }
      // Looked at before the work begins: a file that is no picture would stay there as an empty frame.
      await createImageBitmap(p.file).then((b) => b.close(), () => { change(p.id, { empty: true }); throw new Error('It is damaged, or it is not a picture.'); });
      const out = await asCut(await cutout(p.file, (part, what) => put({ what, part })));
      if (now.list.some((x) => x.id === p.id)) { change(p.id, { state: 'done', out }); names.push(p.name); } else URL.revokeObjectURL(out.url);
    } catch (e) { change(p.id, { state: 'failed', why: said(e, 'The background could not be removed.') }); }
  }
  working = false;
  put({ what: '', part: 0, took: performance.now() - began });
  if (names.length) finish({ kind: 'image', title: names.length === 1 ? 'Background removed' : `${names.length} backgrounds removed`, text: names[0] });
}
export function add(files: File[]): void {
  const fresh = files.map((file, i): Piece => ({ id: `${Date.now()}_${i}_${Math.random().toString(36).slice(2, 6)}`, file, name: file.name, url: URL.createObjectURL(file), state: 'waiting', why: '', out: null }));
  const list = [...now.list, ...fresh];
  put({ list, open: list.length === 1 ? list[0].id : null });
  void work();
}
export const again = (id: string): void => { const p = now.list.find((x) => x.id === id); if (p?.out) URL.revokeObjectURL(p.out.url); change(id, { state: 'waiting', out: null, why: '' }); void work(); };
export async function touched(id: string, blob: Blob): Promise<void> { const out = await asCut(blob), p = now.list.find((x) => x.id === id); if (p?.out) URL.revokeObjectURL(p.out.url); change(id, { out }); }
export function drop(id: string): void { const p = now.list.find((x) => x.id === id); if (p) letGo(p); const list = now.list.filter((x) => x.id !== id); put({ list, open: now.open === id ? null : now.open }); }
/** What waits goes; the one in the works ends by itself. */
export const stop = (): void => { now.list.filter((x) => x.state === 'waiting').forEach(letGo); put({ list: now.list.filter((x) => x.state !== 'waiting') }); };
export function clear(): void { now.list.forEach(letGo); put({ list: [], open: null }); }
