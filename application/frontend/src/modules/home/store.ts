/**
 * Home as it is now, for whoever draws a part of it. Kept while NEXUS is open, so coming back to Home shows it at
 * once; written to the engine a moment after the last change. Every change of the arrangement can be undone.
 */
import { useSyncExternalStore } from 'react';
import { nexusRpc } from '../../api/client';
import { COUNTS_CHANGED, type Count, type HomeWidget, type Shelf } from '../count/model';
import { comingOf } from './coming';
import { fromOld, item, page, STARTS, type HomePage, type HomeState, type Item, type Options, type Wall } from './board';

interface Store {
  home: HomeState | null;
  /** Where the pictures of Home are. */
  dir: string;
  error: string | null;
  past: number;
  future: number;
}
let now: Store = { home: null, dir: '', error: null, past: 0, future: 0 };
let past: HomeState[] = [], future: HomeState[] = [];
const readers = new Set<() => void>();
const show = (patch: Partial<Store>) => {
  now = { ...now, ...patch, past: past.length, future: future.length };
  readers.forEach((r) => r());
};
const watch = (r: () => void) => {
  readers.add(r);
  return () => void readers.delete(r);
};

/* ---------------------------------------------------------------- kept by the engine */

let timer = 0, failed: (m: string) => void = () => undefined;
const write = () => {
  window.clearTimeout(timer);
  timer = 0;
  if (now.home) nexusRpc('home_save', { ...now.home }).catch((e: unknown) => failed(e instanceof Error ? e.message : 'Home could not be kept.'));
};
const later = () => {
  window.clearTimeout(timer);
  timer = window.setTimeout(write, 350);
};
window.addEventListener('pagehide', () => timer && write());

/** The first Home: what lay on it before; or the everyday page, with what is coming if there is something. */
function first(old: HomeWidget[] | null, counts: Count[]): HomeState {
  const start = STARTS[0], items = old?.length ? fromOld(old) : start.items().filter((i) => i.kind !== 'next' || comingOf(counts).length > 0);
  const p: HomePage = { ...page('Home', start.icon, items), tidy: false };
  return { pages: [p], at: p.id };
}

let asking: Promise<void> | null = null, only = false;
/** `look`: only what is kept already, for the background. The first Home is made when Home is opened, with what there is by then. */
export function loadHome(look = false): Promise<void> {
  if (asking && only && !look) return asking.then(() => (now.home ? undefined : loadHome()));
  if (!asking) only = look;
  asking ??= Promise.all([nexusRpc<{ home: HomeState | null; old: HomeWidget[] | null; dir: string }>('home_get'), loadShelf()])
    .then(([r]) => {
      if (!r.home && look) return show({ dir: r.dir });
      const home = r.home ?? first(r.old, shelf.counts);
      past = [];
      future = [];
      show({ home, dir: r.dir, error: null });
      if (!r.home) later();
    })
    .catch((e: unknown) => show({ error: e instanceof Error ? e.message : 'Home could not be read.' }))
    .finally(() => (asking = null));
  return asking;
}
export const tellHome = (f: (m: string) => void): void => void (failed = f);

/* ---------------------------------------------------------------- changes */

/** `quiet`: words in a note, a tick on a list. They are kept, but undo is for the arrangement. */
export function change(make: (h: HomeState) => HomeState, quiet = false): void {
  const was = now.home;
  if (!was) return;
  const next = make(was);
  if (next === was) return;
  if (!quiet) {
    past = [...past.slice(-59), was];
    future = [];
  }
  show({ home: next });
  later();
}
const step = (from: 'past' | 'future') => {
  const list = from === 'past' ? past : future, to = list[list.length - 1];
  if (!to || !now.home) return;
  // What was written in the meantime stays written: only the arrangement goes back.
  const words = new Map(now.home.pages.flatMap((p) => p.items).map((i) => [i.id, i.options]));
  const back = { ...to, backs: now.home.backs, shelf: now.home.shelf, pages: to.pages.map((p) => ({ ...p, items: p.items.map((i) => (WRITTEN.has(i.kind) && words.has(i.id) ? { ...i, options: words.get(i.id)! } : i)) })) };
  if (from === 'past') {
    past = past.slice(0, -1);
    future = [...future, now.home];
  } else {
    future = future.slice(0, -1);
    past = [...past, now.home];
  }
  show({ home: back });
  later();
};
const WRITTEN = new Set(['note', 'todo']);
export const undo = (): void => step('past');
export const redo = (): void => step('future');

export const pageNow = (h: HomeState | null): HomePage | null => h?.pages.find((p) => p.id === h.at) ?? h?.pages[0] ?? null;
export function changePage(make: (p: HomePage) => HomePage, quiet = false): void {
  change((h) => {
    const p = pageNow(h);
    if (!p) return h;
    const next = make(p);
    return next === p ? h : { ...h, pages: h.pages.map((v) => (v.id === p.id ? next : v)) };
  }, quiet);
}
/** The size of a widget wherever it lies; what is around it makes room by itself. */
let owed = false;
/** Something changed its size away from Home: when Home opens it closes the holes, once. */
export const orderOwed = (): boolean => owed && ((owed = false), true);
export const sizeAll = (kind: string, [w, h]: [number, number]): void => {
  owed = true;
  change((s) => ({ ...s, pages: s.pages.map((p) => ({ ...p, items: p.items.map((i) => (i.kind === kind ? { ...i, w, h, own_w: w, own_h: h, x: Math.min(i.x, 12 - w) } : i)) })) }));
};

/* ---------------------------------------------------------------- the background of every tool */

const PLAIN: Wall = { back: '', photo: null, veil: 20, blur: false };
/** What lies behind a tool: its own, or the one of the whole app. */
export const wallOf = (h: HomeState | null, id: string): Wall => (h?.backs?.[id]?.back ? h.backs[id] : h?.backs?.all ?? PLAIN);
export const ownWall = (h: HomeState | null, id: string): Wall | null => h?.backs?.[id] ?? null;
export function setWall(id: string, patch: Partial<Wall> | null): void {
  change((h) => {
    const backs = { ...h.backs };
    if (patch) backs[id] = { ...PLAIN, ...backs[id], ...patch };
    else delete backs[id];
    return { ...h, backs };
  }, true);
}
export const oneWall = (): void => change((h) => ({ ...h, backs: Object.fromEntries(Object.entries(h.backs ?? {}).filter(([k]) => k === 'all')) }), true);
export const keepPictures = (p: NonNullable<HomeState['shelf']>): void => change((h) => ({ ...h, shelf: [...p, ...(h.shelf ?? [])].slice(0, 40) }), true);
export function dropPicture(name: string): void {
  change((h) => ({ ...h, shelf: h.shelf?.filter((p) => p.name !== name), backs: Object.fromEntries(Object.entries(h.backs ?? {}).filter(([, w]) => !(w.back === 'photo' && w.photo?.name === name))) }), true);
}

export const setItems = (items: Item[], quiet = false): void => changePage((p) => ({ ...p, items }), quiet);
/** What a widget keeps for itself. It can be on any page. */
export function setOptions(id: string, patch: Options, quiet = true): void {
  change((h) => ({ ...h, pages: h.pages.map((p) => (p.items.some((i) => i.id === id) ? { ...p, items: p.items.map((i) => (i.id === id ? { ...i, options: { ...i.options, ...patch } } : i)) } : p)) }), quiet);
}
export function goTo(id: string): void {
  change((h) => (h.at === id || !h.pages.some((p) => p.id === id) ? h : { ...h, at: id }), true);
}

/* ---------------------------------------------------------------- reading it */

export const homeNow = (): Store => now;
export function useHomeStore<T>(pick: (s: Store) => T): T {
  const read = () => pick(now);
  return useSyncExternalStore(watch, read, read);
}
export { item };

/* ---------------------------------------------------------------- the countdowns, for the widgets that show them */

let shelf: { counts: Count[]; dir: string } = { counts: [], dir: '' }, turn = 0;
const lookers = new Set<() => void>();
export function loadShelf(): Promise<void> {
  return nexusRpc<Shelf>('count_list').then(
    (s) => {
      shelf = { counts: s.counts, dir: s.dir };
      lookers.forEach((l) => l());
      // When a moment is over, the next one takes its place.
      const next = comingOf(s.counts)[0];
      window.clearTimeout(turn);
      if (next) turn = window.setTimeout(() => void loadShelf(), Math.min(6 * 3_600_000, next.until_ms - Date.now() + 500));
    },
    () => undefined
  );
}
window.addEventListener(COUNTS_CHANGED, () => void loadShelf());
export function useShelf(): { counts: Count[]; dir: string } {
  const read = () => shelf;
  return useSyncExternalStore((l) => (lookers.add(l), () => void lookers.delete(l)), read, read);
}
