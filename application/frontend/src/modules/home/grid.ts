/** The grid of Home: where everything lies, what makes room, and nothing on top of anything else. Only numbers here. */
export const COLS = 12;
/** Rows in the height of a small widget with the gap under it. */
export const FINE = 8;
export interface Box { id: string; x: number; y: number; w: number; h: number }

const beside = (a: Box, b: Box): boolean => a.x < b.x + b.w && b.x < a.x + a.w;
export const hits = (a: Box, b: Box): boolean => a.id !== b.id && beside(a, b) && a.y < b.y + b.h && b.y < a.y + a.h;
const byPlace = (a: Box, b: Box): number => a.y - b.y || a.x - b.x;

/** The first row at or below `b.y` where it lies on nothing. */
function drop<T extends Box>(b: T, on: Box[]): T {
  const out = { ...b };
  for (let guard = 0; guard < 400; guard += 1) {
    const under = on.filter((o) => hits(out, o));
    if (!under.length) break;
    out.y = Math.min(...under.map((o) => o.y + o.h));
  }
  return out;
}

/**
 * The kept places with the heights things have now. When a block has grown or shrunk, what lay below it
 * goes with its lower edge, so a gap you left stays the same gap.
 */
export function settle<T extends Box>(kept: T[], heights: Record<string, number>): T[] {
  const out: T[] = [], was = new Map(kept.map((k) => [k.id, k]));
  for (const k of [...kept].sort(byPlace)) {
    const above = out.filter((o) => beside(o, k) && was.get(o.id)!.y + was.get(o.id)!.h <= k.y);
    const low = Math.max(0, ...above.map((o) => was.get(o.id)!.y + was.get(o.id)!.h));
    const shifts = above.filter((o) => was.get(o.id)!.y + was.get(o.id)!.h === low).map((o) => o.y + o.h - low);
    out.push(drop({ ...k, y: Math.max(0, k.y + (shifts.length ? Math.max(...shifts) : 0)), h: heights[k.id] ?? k.h }, out));
  }
  return out;
}

/** Blocks that begin on the same row and are nearly as high as each other end on the same row, too. */
export function level<T extends Box>(list: T[], able: (b: T) => boolean): T[] {
  return list.map((b) => {
    if (!able(b)) return b;
    const h = Math.max(b.h, ...list.filter((o) => o.id !== b.id && able(o) && o.y === b.y && o.h - b.h <= 4).map((o) => o.h)), high = { ...b, h };
    return h > b.h && !list.some((o) => hits(high, o)) ? high : b;
  });
}

/** One goes to a place of your choice. What was there takes the old place if it fits, otherwise it moves down. */
export function move<T extends Box>(list: T[], id: string, to: Partial<Box>): T[] {
  const me = list.find((b) => b.id === id);
  if (!me) return list;
  const w = Math.min(COLS, to.w ?? me.w), mine = { ...me, ...to, w, x: Math.max(0, Math.min(COLS - w, to.x ?? me.x)), y: Math.max(0, to.y ?? me.y) };
  const rest = list.filter((b) => b.id !== id).sort(byPlace), free = rest.filter((b) => !hits(mine, b)), out: T[] = [mine];
  for (const b of rest) {
    if (!hits(mine, b)) {
      out.push(drop(b, out));
      continue;
    }
    const swap = { ...b, x: Math.max(0, Math.min(COLS - b.w, me.x)), y: me.y };
    out.push(!hits(swap, mine) && ![...free, ...out].some((o) => hits(swap, o)) ? swap : drop(b, out));
  }
  const top = Math.min(...out.map((b) => b.y));
  return out.map((b) => ({ ...b, y: b.y - top })).sort(byPlace);
}

/** A row near an edge of another thing, or near a whole row of widgets, goes exactly there. */
export function snap(y: number, h: number, others: Box[]): number {
  let best = Math.round(y), far = 1.6;
  // The upper edges first: a lower edge only counts where no upper one is near.
  for (const lines of [[0, ...others.flatMap((o) => [o.y, o.y + o.h])], others.map((o) => o.y + o.h - h)]) {
    for (const l of lines) if (l >= 0 && Math.abs(l - y) < far) [best, far] = [l, Math.abs(l - y)];
    if (far < 1.6) break;
  }
  return Math.max(0, best);
}

/** The first free place for something new, looking from the top. */
export function freePlace(list: Box[], w: number, h: number): { x: number; y: number } {
  const end = Math.max(0, ...list.map((b) => b.y + b.h));
  for (let y = 0; y <= end; y += 1) for (let x = 0; x + w <= COLS; x += 1) if (!list.some((b) => hits({ id: '', x, y, w, h }, b))) return { x, y };
  return { x: 0, y: end };
}

/** On a narrow page: the same order, in fewer columns. */
export function flow<T extends Box>(list: T[], cols: number, heights: Record<string, number>): T[] {
  const out: T[] = [];
  for (const b of [...list].sort(byPlace)) {
    const w = b.w > COLS / 2 - 1 ? cols : Math.min(cols, b.w), h = heights[b.id] ?? b.h, end = Math.max(0, ...out.map((o) => o.y + o.h));
    let at = { x: 0, y: end };
    search: for (let y = 0; y <= end; y += 1) for (let x = 0; x + w <= cols; x += 1) if (!out.some((o) => hits({ id: b.id, x, y, w, h }, o))) { at = { x, y }; break search; }
    out.push({ ...b, ...at, w, h });
  }
  return out;
}
