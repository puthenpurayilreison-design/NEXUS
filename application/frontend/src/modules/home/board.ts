/**
 * Home: what it is made of. Pages, the widgets on each one, how a page looks, the arrangements it can begin
 * with, and what is counted to know what you use most. The engine keeps it (nexus-core/src/home.rs).
 */
import type { HomeWidget } from '../count/model';
import { COLS, FINE } from './grid';
import type { Way } from './tidy';

export type Options = Record<string, unknown>;
export interface Item {
  id: string;
  kind: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** The size chosen by hand (0: the one of its kind). Putting in order may stretch it, and comes back to this. */
  own_w: number;
  own_h: number;
  /** '' takes the material of the page. */
  skin: Skin | '';
  tint: string;
  options: Options;
}
export type Skin = 'solid' | 'clear' | 'color' | 'bare';
export interface Look {
  /** A background made of colours, or 'photo'; '' leaves the one of the theme. */
  back: string;
  photo: { name: string; soft: string; light: number } | null;
  /** How dark (or light) a veil lies over the picture, 0–80, and whether it is blurred. */
  veil: number;
  blur: boolean;
  gap: 'tight' | 'normal' | 'airy';
  corners: 'square' | 'normal' | 'round';
  skin: Skin;
  /** How high a small widget is. */
  size: 'small' | 'normal' | 'large';
  wide: boolean;
  greeting: boolean;
  link: boolean;
}
export interface HomePage {
  id: string;
  name: string;
  icon: string;
  items: Item[];
  tidy: boolean;
  way: Way;
  look: Partial<Look>;
}
export type Wall = Pick<Look, 'back' | 'photo' | 'veil' | 'blur'>;
export interface HomeState {
  pages: HomePage[];
  at: string;
  /** The background of every tool, by its name; `all` is the one of the whole app. And the pictures to choose from. */
  backs?: Record<string, Wall>;
  shelf?: NonNullable<Look['photo']>[];
}

export const LOOK: Look = { back: '', photo: null, veil: 34, blur: false, gap: 'normal', corners: 'normal', skin: 'solid', size: 'normal', wide: false, greeting: true, link: true };
export const lookOf = (p: HomePage): Look => ({ ...LOOK, ...p.look });
export const MOST_PAGES = 9;
export const MOST_ITEMS = 48;

/** Colours for a widget. The names are kept, the colours themselves are in home-widgets.css. */
export const TINTS = ['', 'sky', 'violet', 'rose', 'ember', 'sun', 'leaf', 'teal', 'ink'] as const;
/** Backgrounds made of colours only: nothing to load, nothing that moves. */
export const GLASS = ['w-dusk', 'w-lagoon', 'w-copper', 'w-steel'] as const;
export const BACKS = ['', ...GLASS, 'dawn', 'dusk', 'deep', 'mist', 'pine', 'ember', 'graphite'] as const;

export const newId = (): string => (crypto.randomUUID ? crypto.randomUUID() : `w${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`);
export const item = (kind: string, x: number, y: number, w: number, h: number, options: Options = {}, more: Partial<Item> = {}): Item => ({ id: newId(), kind, x, y, w, h, own_w: 0, own_h: 0, skin: '', tint: '', options, ...more });
export const page = (name: string, icon: string, items: Item[], look: Partial<Look> = {}): HomePage => ({ id: newId(), name, icon, items, tidy: false, way: 'best', look });

/** The Home of the versions before: the same places, on twice as many columns. */
export function fromOld(old: HomeWidget[]): Item[] {
  return old.map((w) => item(w.kind, w.x * 2, w.y, w.w * 2, w.h, w.pick ? { pick: w.pick } : {}, { id: w.id, own_w: w.w * 2, own_h: ['next', 'ring', 'list'].includes(w.kind) ? w.h : 0 }));
}

/* ---------------------------------------------------------------- what a page can begin with */

export interface Start {
  id: string;
  name: string;
  icon: string;
  text: string;
  items: () => Item[];
  look?: Partial<Look>;
}
const S = FINE;
/** The places are only a beginning: the page is put in order as soon as it is made. */
export const STARTS: Start[] = [
  { id: 'everyday', name: 'Everyday', icon: 'house', text: 'The day, this computer and your tools', items: () => [item('art', 0, 0, 4, 20), item('telemetry', 4, 0, 8, 20), item('next', 0, 20, 4, S), item('weather', 4, 20, 4, S), item('clock', 8, 20, 2, S), item('focus', 10, 20, 2, S), item('downloads', 0, 28, 6, 8), item('vault', 6, 28, 6, 8), item('quick_launch', 0, 36, 12, 7), item('recent_files', 0, 43, 12, 9)] },
  { id: 'school', name: 'School', icon: 'school', text: 'Timetable, homework, study timer and what is coming', items: () => [item('timetable', 0, 0, 4, 2 * S), item('todo', 4, 0, 4, 2 * S, { title: 'Homework' }), item('month', 8, 0, 4, 12), item('focus', 0, 16, 2, S), item('list', 8, 12, 4, 12), item('study', 2, 16, 2, S), item('note', 4, 16, 4, S), item('ask', 0, 24, 6, 5), item('tools', 6, 24, 6, 5, { tools: ['ai', 'images-pdf', 'converter', 'count'] })] },
  { id: 'computer', name: 'This computer', icon: 'cpu', text: 'Load, memory, drives, network and what is running', items: () => [item('telemetry', 0, 0, 8, 20), item('metric', 8, 0, 2, S, { part: 'cpu' }), item('metric', 10, 0, 2, S, { part: 'ram' }), item('metric', 8, 8, 2, S, { part: 'gpu' }), item('battery', 10, 8, 2, S), item('processes', 0, 20, 4, 12), item('storage', 4, 20, 4, 12), item('network', 8, 20, 4, S), item('cleaner', 8, 28, 4, S)] },
  { id: 'files', name: 'Files and media', icon: 'folder', text: 'What NEXUS is working on, and what you made last', items: () => [item('downloads', 0, 0, 6, 8), item('tools', 6, 0, 6, 8, { tools: ['media', 'downloads', 'converter', 'compressor', 'images-pdf', 'imgworkshop', 'transfers', 'qr'] }), item('recent_files', 0, 8, 12, 9), item('storage', 0, 17, 4, 10), item('network', 4, 17, 4, S), item('cleaner', 8, 17, 4, S)] },
  { id: 'calm', name: 'Calm', icon: 'moon', text: 'A clock, the weather and one thing to look forward to', items: () => [item('clock', 0, 0, 4, 2 * S, { face: 'dial' }), item('next', 4, 0, 4, 2 * S), item('weather', 8, 0, 4, 2 * S)], look: { greeting: true, link: false, gap: 'airy', back: 'dusk' } },
  { id: 'empty', name: 'Empty', icon: 'square-dashed', text: 'Nothing on it yet: you choose', items: () => [] },
];

/* ---------------------------------------------------------------- what you use most */

const USED = 'nexus.home.used.v1';
const HALF_LIFE = 14 * 86_400_000;
type Used = Record<string, [number, number]>;
const read = (): Used => {
  try {
    return JSON.parse(localStorage.getItem(USED) ?? '{}') as Used;
  } catch {
    return {};
  }
};
const now = (u: [number, number] | undefined, t: number): number => (u ? u[0] * 0.5 ** ((t - u[1]) / HALF_LIFE) : 0);
/** One more use of a widget or of a tool. Kept on this computer only; what is old counts less and less. */
export function count(key: string): void {
  try {
    const all = read(), t = Date.now();
    all[key] = [Math.round((now(all[key], t) + 1) * 1000) / 1000, t];
    localStorage.setItem(USED, JSON.stringify(all));
  } catch {
    /* a private window: nothing is counted */
  }
}
/** From 0 to 100, against the one used most. */
export function usedOf(keys: string[]): number[] {
  const all = read(), t = Date.now(), v = keys.map((k) => now(all[k], t)), most = Math.max(...v, 0);
  return v.map((x) => (most > 0.5 ? Math.round((x / most) * 100) : 0));
}

/* ---------------------------------------------------------------- how high a block was at a width */

const HIGH = 'nexus.home.high.v1';
let high: Record<string, number> | null = null;
const heights = (): Record<string, number> => {
  if (!high) {
    try {
      high = JSON.parse(localStorage.getItem(HIGH) ?? '{}') as Record<string, number>;
    } catch {
      high = {};
    }
  }
  return high;
};
/** The blocks of NEXUS are as high as what is in them: to arrange them well, their height at other widths has to be known. */
export function learn(kind: string, w: number, px: number): void {
  const all = heights(), key = `${kind}/${w}`;
  if (Math.abs((all[key] ?? 0) - px) < 4) return;
  all[key] = px;
  try {
    localStorage.setItem(HIGH, JSON.stringify(all));
  } catch {
    /* a private window */
  }
}
/** The height at this width: the one seen, or the one of the nearest width seen, or none. */
export function known(kind: string, w: number): number | null {
  const all = heights();
  let best: number | null = null, far = Infinity;
  for (let v = 1; v <= COLS; v += 1) {
    const px = all[`${kind}/${v}`];
    if (px && Math.abs(v - w) < far) [best, far] = [px, Math.abs(v - w)];
  }
  return best;
}
