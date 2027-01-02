/**
 * The button that puts Home in order. It tries many arrangements and keeps the best one: no holes, edges that
 * line up, what matters most at the top left, and every widget near the width it looks best in.
 *
 * How: the lowest free stretch is always filled first. For each arrangement begun so far, some of the widgets
 * still to place are tried there in every width they can have; the cheapest arrangements go on, the others are
 * dropped (a beam search on the skyline). At the end the small steps left between neighbours are closed by
 * making widgets a little taller. Only numbers here, and the same input always gives the same arrangement.
 */
import { COLS } from './grid';

export type Way = 'best' | 'used' | 'small' | 'topic';
export interface Piece {
  id: string;
  /** Widths it can have, in columns, and the one it looks best in. */
  widths: number[];
  like: number;
  /** Rows it needs at a width, and how many more it can take without looking empty. */
  high: (w: number) => number;
  give: number;
  /** How much it matters (0–100), how often it is used (0–100), and what it is about (0, 1, 2…). */
  weight: number;
  used: number;
  topic: number;
}
export interface Placed { id: string; x: number; y: number; w: number; h: number }

interface Part { i: number; x: number; y: number; w: number; h: number }
interface Try { sky: number[]; left: number[]; parts: Part[]; lines: number; cost: number }

/** A step between neighbours this small is closed at the end. */
const STEP = 6;
const COST = { hole: 5, step: 0.45, width: 7, line: 5, turn: 0.55, low: 0.02, high: 6, ragged: 1.6, topic: 26 };

/** The lowest stretch of the skyline: where it begins, how wide it is, and how high its two neighbours are. */
function lowest(sky: number[], cols: number): { x: number; y: number; w: number; wall: number } {
  let x = 0;
  for (let c = 1; c < cols; c += 1) if (sky[c] < sky[x]) x = c;
  let w = 1;
  while (x + w < cols && sky[x + w] === sky[x]) w += 1;
  const wall = Math.min(x > 0 ? sky[x - 1] : Infinity, x + w < cols ? sky[x + w] : Infinity);
  return { x, y: sky[x], w, wall };
}

/** How much of the page is empty above its end, from 0 to 1. */
const empty = (out: Placed[], cols: number): number => 1 - out.reduce((a, b) => a + b.w * b.h, 0) / (cols * Math.max(1, ...out.map((b) => b.y + b.h)));
/** More than this is a hole that is seen. */
const SEEN = 0.02;

export function tidy(pieces: Piece[], way: Way = 'best', cols = COLS): Placed[] {
  if (!pieces.length) return [];
  const first = arrange(pieces, way, cols, false);
  if (empty(first, cols) <= SEEN) return first;
  // With some heights a hole was left: looked for again in every width and among more arrangements, and the fuller page is kept.
  let out = first;
  for (const w of way === 'small' ? [way, 'best' as Way] : [way]) {
    const again = arrange(pieces, w, cols, true);
    if (empty(again, cols) < empty(out, cols)) out = again;
    if (empty(out, cols) <= SEEN) break;
  }
  return out;
}

function arrange(pieces: Piece[], way: Way, cols: number, more: boolean): Placed[] {
  const small = way === 'small', worth = (p: Piece) => (way === 'used' ? p.used * 4 + p.weight * 0.25 : p.weight + p.used * 0.35);
  const list = pieces
    .map((p) => {
      const able = [...new Set(p.widths.map((w) => Math.min(cols, w)))].sort((a, b) => a - b);
      // Compact is made of the least: the narrow widths, and nothing wider than it must be.
      const like = small ? able[0] : Math.min(cols, p.like);
      return { p, like, able: small && !more ? able.slice(0, Math.max(1, Math.ceil(able.length / 2))) : able, worth: worth(p) };
    })
    .sort((a, b) => (way === 'topic' ? a.p.topic - b.p.topic : 0) || b.worth - a.worth || (a.p.id < b.p.id ? -1 : 1));
  const many = list.length > 24, most = (many ? 22 : 44) * (more && !many ? 2 : 1), reach = Math.min(list.length, many ? 5 : more ? 8 : 7);
  let beam: Try[] = [{ sky: Array<number>(cols).fill(0), left: list.map((_, i) => i), parts: [], lines: 1, cost: 0 }];
  const ended: Try[] = [];

  for (let guard = 0; beam.length && guard < pieces.length * 14 + 40; guard += 1) {
    const next = new Map<string, Try>();
    const keep = (t: Try) => {
      const key = `${t.sky.join()}|${t.left.join()}`, was = next.get(key);
      if (!was || t.cost < was.cost) next.set(key, t);
    };
    for (const t of beam) {
      if (!t.left.length) {
        ended.push(t);
        continue;
      }
      const at = lowest(t.sky, cols);
      let fits = false;
      for (let r = 0; r < Math.min(reach, t.left.length); r += 1) {
        const i = t.left[r], one = list[i];
        for (const w of one.able) {
          if (w > at.w) continue;
          fits = true;
          const h = Math.max(1, Math.round(one.p.high(w))), sky = t.sky.slice(), rest = at.w - w;
          for (let c = at.x; c < at.x + w; c += 1) sky[c] = at.y + h;
          // Turning the order round costs by how much more the ones left waiting matter.
          let cost = t.cost + Math.abs(w - one.like) * COST.width + one.worth * at.y * COST.low;
          for (let q = 0; q < r; q += 1) {
            const o = list[t.left[q]];
            cost += way === 'topic' && o.p.topic !== one.p.topic ? COST.topic * (1 + one.p.topic - o.p.topic) : Math.max(0, o.worth - one.worth) * COST.turn;
          }
          if (!(t.lines & (1 << at.x))) cost += COST.line;
          // A stretch left beside it that nothing can fill is a hole already.
          if (rest > 0 && !t.left.some((o) => o !== i && list[o].able[0] <= rest)) cost += COST.hole * rest * Math.min(h, 12);
          // Ending where a neighbour ends makes one line.
          const beside = [at.x > 0 ? t.sky[at.x - 1] : -1, at.x + w < cols ? t.sky[at.x + w] : -1];
          if (beside.some((b) => b > at.y && b !== at.y + h && Math.abs(b - at.y - h) > STEP)) cost += 4;
          keep({ sky, left: t.left.filter((o) => o !== i), parts: [...t.parts, { i, x: at.x, y: at.y, w, h }], lines: t.lines | (1 << at.x), cost });
        }
      }
      // Or it is left free, up to the lower neighbour: a small step is closed later, a large one stays a hole.
      if (at.wall < Infinity) {
        const d = at.wall - at.y, sky = t.sky.slice();
        const above = t.parts.filter((b) => b.x < at.x + at.w && at.x < b.x + b.w && b.y + b.h === at.y);
        const closed = d <= STEP && above.length > 0 && above.every((b) => list[b.i].p.give >= d);
        if (closed || !fits || d <= 2) {
          for (let c = at.x; c < at.x + at.w; c += 1) sky[c] = at.wall;
          keep({ ...t, sky, cost: t.cost + at.w * d * (closed ? COST.step : COST.hole) });
        }
      }
    }
    beam = [...next.values()].sort((a, b) => a.cost - b.cost).slice(0, most);
  }

  const total = (t: Try): number => {
    const end = Math.max(...t.sky);
    return t.cost + end * (small ? COST.high * 3 : COST.high) + t.sky.reduce((a, y) => a + Math.max(0, end - y - 1), 0) * COST.ragged;
  };
  const best = ended.reduce((a, b) => (total(b) < total(a) ? b : a));
  return close(best.parts.map((b) => ({ id: list[b.i].p.id, x: b.x, y: b.y, w: b.w, h: b.h })), new Map(pieces.map((p) => [p.id, p])), cols);
}

/** The last touch: what has free room below it, above it or at its right takes it, if it can, so that the edges meet. */
export function close(out: Placed[], pieces: Map<string, Piece>, cols = COLS): Placed[] {
  const beside = (a: Placed, b: Placed): boolean => a.id !== b.id && a.x < b.x + b.w && b.x < a.x + a.w;
  const over = (a: Placed, b: Placed): boolean => beside(a, b) && a.y < b.y + b.h && b.y < a.y + a.h;
  const each = (work: (b: Placed, p: Piece) => void) => [...out].sort((p, q) => p.y - q.y || p.x - q.x).forEach((b) => work(b, pieces.get(b.id)!));
  // Down to the next thing, or to the end of the page.
  const down = () => each((b, p) => {
    const end = Math.max(...out.map((o) => o.y + o.h)), free = Math.min(end, ...out.filter((o) => beside(o, b) && o.y >= b.y + b.h).map((o) => o.y)) - b.y - b.h;
    if (free > 0 && free <= p.give) b.h += free;
  });
  down();
  // Nothing hangs under a hole.
  each((b, p) => {
    const free = b.y - Math.max(0, ...out.filter((o) => beside(o, b) && o.y + o.h <= b.y).map((o) => o.y + o.h));
    b.y -= free;
    if (free <= p.give) b.h += free;
  });
  // To the right: only a width it can have, and only as far as the next thing or the edge.
  each((b, p) => {
    for (const w of [...p.widths].filter((v) => v > b.w && b.x + v <= cols).sort((x, y) => y - x)) {
      const wide = { ...b, w, h: Math.max(b.h, Math.round(p.high(w))) };
      if (out.some((o) => over(wide, o))) continue;
      if (b.x + w === cols || out.some((o) => o.id !== b.id && o.x === b.x + w && o.y < b.y + b.h && b.y < o.y + o.h)) Object.assign(b, wide);
      break;
    }
  });
  down();
  return out.sort((a, b) => a.y - b.y || a.x - b.x);
}

