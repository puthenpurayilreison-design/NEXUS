/**
 * The page of Home on which the widgets lie. Hold one, or press Customize, and all of them shake as on an iPhone:
 * drag one to any place, also with space around it; pull its right edge, its lower edge or its corner to any size;
 * minus takes it away. With the keyboard: arrows move, Shift with the arrows resizes, S goes to the next size, Enter
 * opens what can be chosen, Delete takes away. Places are worked out in grid.ts, putting in order in tidy.ts.
 */
import React, { startTransition, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, usePresence } from 'framer-motion';
import { Minus, SlidersHorizontal } from 'lucide-react';
import type { ModuleId } from '../../types/nexus';
import { useActivity } from '../../state/activity';
import { whenThere } from '../../utils/there';
import { isMotionDisabled, NX_SPRING } from '../../utils/motion';
import { count, item, known, learn, lookOf, MOST_ITEMS, usedOf, type HomePage, type Item, type Options } from './board';
import type { FaceProps } from './faces/parts';
import { COLS, FINE, flow, freePlace, level, move, settle, snap } from './grid';
import { kindOf, widthsOf, type Kind } from './kinds';
import { changePage, setItems, setOptions } from './store';
import { tidy, type Piece, type Way } from './tidy';

const GAPS = { tight: 8, normal: 14, airy: 22 } as const, HIGH = { small: 0.84, normal: 1, large: 1.18 } as const;
const MOVE = { type: 'spring' as const, stiffness: 380, damping: 36 };

export interface GridApi {
  organize: (way: Way) => void;
  add: (kind: string, box?: [number, number], options?: Options) => string | null;
  /** From the gallery straight into the hand. */
  take: (kind: string, box: [number, number], e: { clientX: number; clientY: number }) => void;
  resize: (id: string, w: number, h: number) => void;
  remove: (id: string) => void;
  bring: (id: string) => void;
}

/** A block of NEXUS in its place. It fills the place, and says how high it would be by itself. */
const Panel: React.FC<{ id: string; height: number; onHeight: (id: string, px: number) => void; children: React.ReactNode }> = ({ id, height, onHeight, children }) => {
  const box = useRef<HTMLDivElement>(null), wide = useRef(-1), high = useRef(height);
  high.current = height;
  const read = useCallback(() => {
    const el = box.current?.firstElementChild as HTMLElement | null;
    if (!el) return;
    el.style.minHeight = '';
    const own = el.offsetHeight;
    el.style.minHeight = `${high.current}px`;
    onHeight(id, own);
  }, [id, onHeight]);
  // Another place, another height: it is filled. Nothing in it is another one, so nothing is measured.
  useLayoutEffect(() => {
    const el = box.current?.firstElementChild as HTMLElement | null;
    if (el) el.style.minHeight = `${height}px`;
  }, [height]);
  // Measured when something in it changes size, not at every new reading of the computer.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const ro = new ResizeObserver((seen) => {
      // Higher or lower itself, and as wide as before: that came from here.
      if (seen.every((s) => s.target === el && Math.abs(s.contentRect.width - wide.current) < 0.5)) return;
      for (const s of seen) if (s.target === el) wide.current = s.contentRect.width;
      read();
    });
    // The block itself can be another one a moment later (its picture of "loading", then the real one).
    const mo = new MutationObserver(() => all());
    const all = () => {
      const card = el.firstElementChild;
      if (!card) return;
      mo.observe(card, { childList: true });
      for (const c of card.children) ro.observe(c);
    };
    ro.observe(el);
    mo.observe(el, { childList: true });
    all();
    return () => {
      ro.disconnect();
      mo.disconnect();
    };
  }, [read]);
  return <div className="hw-panel" ref={box}>{children}</div>;
};

interface Box { x: number; y: number; width: number; height: number }
type Side = 'r' | 'b' | 'rb';
/** What a hand or a key does to a widget. Kept in one place that never changes, so that a widget is drawn again only for what changes in it. */
interface Hands {
  down(w: Item, e: React.PointerEvent<HTMLElement>): void;
  tap(w: Item, e: React.MouseEvent<HTMLElement>): void;
  keys(w: Item, e: React.KeyboardEvent<HTMLElement>): void;
  menu(w: Item, e: React.MouseEvent<HTMLElement>): void;
  take(w: Item): void;
  pull(w: Item, side: Side, e: React.PointerEvent<HTMLElement>): void;
  next(w: Item): void;
  edit(w: Item): void;
  go(m: ModuleId): void;
  notify: FaceProps['notify'];
}
/** How whoever holds a widget moves it: straight to the element, once for each picture of the screen. */
interface Grip { at: () => Box; move: (x: number, y: number) => void; size: (w: number, h: number) => void }
type Places = Map<string, Grip>;
interface TileProps { w: Item; at: number; box: Box; held: '' | 'move' | 'pull'; chosen: boolean; editing: boolean; flying: boolean; fresh: boolean; skin: string; panel: (id: string) => React.ReactNode; onHeight: (id: string, px: number) => void; hands: React.RefObject<Hands>; places: React.RefObject<Places> }

/** What the widget shows. Drawn again only when something of it changes, not when it is moved. */
const Shown = React.memo<{ w: Item; cols: number; rows: number; live: boolean; hands: React.RefObject<Hands> }>(({ w, cols, rows, live, hands }) => {
  const F = kindOf(w.kind)?.face, set = useCallback((patch: Options) => setOptions(w.id, patch), [w.id]);
  const go = useCallback((m: ModuleId) => hands.current.go(m), [hands]), notify = useCallback<FaceProps['notify']>((t, tone) => hands.current.notify(t, tone), [hands]);
  const me = useRef(w);
  me.current = w;
  const edit = useCallback(() => hands.current.edit(me.current), [hands]);
  return F ? <div className="hw-card"><F id={w.id} options={w.options} set={set} live={live} w={cols} h={rows} go={go} edit={edit} notify={notify} /></div> : null;
}, (a, b) => a.w.id === b.w.id && a.w.options === b.w.options && a.cols === b.cols && a.rows === b.rows && a.live === b.live);

/**
 * One widget. It takes its new place and size at once, so that what is in it is laid out only once, and is seen going
 * there: the graphics card moves and stretches the picture it already has. In the hand it follows the pointer.
 */
const Tile = React.memo<TileProps>(({ w, at, box, held, chosen, editing, flying, fresh, skin, panel, onHeight, hands, places }) => {
  const still = isMotionDisabled(), k = kindOf(w.kind)!, el = useRef<HTMLElement>(null), here = useRef<Box | null>(null), run = useRef<{ a: Animation; from: Box } | null>(null);
  const leaving = useRef(0), leaveGen = useRef(0), [there, gone] = usePresence(), [isNew] = useState(fresh);
  /** Where it is seen now, also in the middle of a movement: worked out, not asked of the page, which would have to be laid out for every widget. */
  const seen = (): Box => {
    const to = here.current ?? box, r = run.current;
    if (r?.a.playState !== 'running') return to;
    const p = r.a.effect?.getComputedTiming().progress ?? 0, on = (k: keyof Box) => r.from[k] + (to[k] - r.from[k]) * p;
    return { x: on('x'), y: on('y'), width: on('width'), height: on('height') };
  };
  const place = (b: Box) => {
    const was = here.current, st = el.current?.style;
    here.current = b;
    if (!st) return;
    st.transform = `translate3d(${b.x}px, ${b.y}px, 0)`;
    if (was?.width !== b.width) st.width = `${b.width}px`;
    if (was?.height !== b.height) st.height = `${b.height}px`;
  };
  useLayoutEffect(() => {
    const all = places.current, mine: Grip = { at: seen, move: (x, y) => place({ ...here.current!, x, y }), size: (width, height) => place({ ...here.current!, width, height }) };
    all.set(w.id, mine);
    return () => void (all.get(w.id) === mine && all.delete(w.id));
  }, [places, w.id]);
  useLayoutEffect(() => {
    const e = el.current, from = here.current ? seen() : null;
    run.current?.a.cancel();
    run.current = null;
    if (!e) return;
    // While it is held only what the hand does not change follows the page.
    if (held && here.current) return place(held === 'move' ? { ...from!, width: box.width, height: box.height } : { ...from!, x: box.x, y: box.y });
    place(box);
    if (!from || still || (Math.abs(from.x - box.x) < 0.5 && Math.abs(from.y - box.y) < 0.5 && Math.abs(from.width - box.width) < 0.5 && Math.abs(from.height - box.height) < 0.5)) return;
    const a = e.animate([{ transform: `translate3d(${from.x}px, ${from.y}px, 0) scale(${from.width / box.width}, ${from.height / box.height})` }, { transform: `translate3d(${box.x}px, ${box.y}px, 0) scale(1, 1)` }], { duration: flying ? 720 : 480, delay: flying ? Math.min(130, at * 11) : 0, easing: NX_SPRING, fill: 'backwards' });
    run.current = { a, from };
    a.onfinish = () => { a.cancel(); if (run.current?.a === a) run.current = null; };
  }, [held, box.x, box.y, box.width, box.height]);
  // Taken away: it fades where it was.
  useEffect(() => {
    if (there) {
      // Back while it was still going (undone at once, or drawn again): it is there again, whole.
      const own = el.current?.querySelector<HTMLElement>('.hw-body');
      own?.getAnimations().forEach((x) => x.id === 't-widget-away' && x.cancel());
      own?.style.removeProperty('transform-origin');
      el.current?.querySelector('.hw-puff')?.remove();
      window.clearTimeout(leaving.current);
      leaveGen.current += 1;
      return;
    }
    if (still || !el.current) return gone();
    // t-widget-away: pulled into its own minus, and a little dust is left. t-widget-puff
    const body = el.current.querySelector<HTMLElement>('.hw-body')!, dust = document.createElement('span');
    dust.className = 'hw-puff';
    dust.append(...Array.from({ length: 7 }, (_, i) => { const d = document.createElement('i'); d.style.setProperty('--a', `${i * 51}deg`); return d; }));
    el.current.append(dust);
    body.style.transformOrigin = '0 0';
    const away = body.animate([{ transform: 'none', opacity: 1 }, { transform: 'scale(1.03)', opacity: 1, offset: 0.2 }, { transform: 'scale(0.06) rotate(-10deg)', opacity: 0 }], { duration: 300, easing: 'cubic-bezier(0.5, 0, 0.7, 0.4)', fill: 'forwards', id: 't-widget-away' });
    /* Gone when the movement has really finished, not 430 ms of wall clock:
       on a slow computer no picture may be drawn in those 430 ms, and the
       dust (130 ms delay) was taken away before it ever began. 20 s is only
       the safety net for a movement that never comes; undoing the removal
       (above) makes this one stale, so it cannot take the widget away. */
    const gen = ++leaveGen.current;
    const finish = () => { if (gen === leaveGen.current) gone(); };
    leaving.current = window.setTimeout(finish, 20000);
    const dustMoves = [...dust.querySelectorAll('i')].flatMap((d) => d.getAnimations());
    void Promise.allSettled([away.finished, ...dustMoves.map((a) => a.finished)]).then(() => { if (gen === leaveGen.current) window.clearTimeout(leaving.current); finish(); });
  }, [there]);
  const own = Boolean(k.own), alone = editing;
  return (
    <article
      ref={el}
      className="hw-tile"
      data-widget={w.id}
      data-kind={w.kind}
      data-size={w.w >= 4 && w.h >= 14 ? 'large' : w.w < 3 ? 'small' : 'medium'}
      data-panel={own || undefined}
      data-full={k.full || undefined}
      data-skin={w.skin || skin}
      data-tint={w.tint || undefined}
      data-lifted={held || undefined}
      data-chosen={chosen || undefined}
      data-fresh={isNew || undefined}
      data-testid={`home-widget-${w.kind}`}
    >
      <div
        className="hw-body"
        style={{ '--turn': at % 2 ? 1 : -1, '--late': `${-((at * 53) % 260)}ms`, '--by': `${Math.max(0.14, Math.min(1.1, 170 / box.width)).toFixed(2)}deg` } as React.CSSProperties}
        // While Home is arranged it is one thing that can be moved; otherwise what is in it counts.
        role={alone ? 'button' : 'group'}
        tabIndex={alone ? 0 : -1}
        aria-label={editing ? `${k.label}: arrows move it, Shift with the arrows changes its size, Enter opens its options, Delete takes it away` : k.label}
        onPointerDown={(e) => hands.current.down(w, e)}
        onClickCapture={(e) => hands.current.tap(w, e)}
        onKeyDown={(e) => hands.current.keys(w, e)}
        onContextMenu={(e) => hands.current.menu(w, e)}
      >
        <div className="hw-inner" inert={editing}>
          {own ? <Panel id={w.id} height={box.height} onHeight={onHeight}>{panel(w.kind)}</Panel> : <Shown w={w} cols={w.w} rows={w.h} live={!editing} hands={hands} />}
        </div>
        {editing && (
          <>
            <button type="button" data-hw-do className="hw-minus" aria-label={`Take ${k.label} away`} data-testid="widget-remove" onClickCapture={(e) => { e.stopPropagation(); hands.current.take(w); }}><Minus size={15} strokeWidth={2.8} /></button>
            {!w.kind.startsWith('_') && <button type="button" data-hw-do className="hw-more-btn" aria-label={`Options of ${k.label}`} data-testid="widget-edit" onClickCapture={(e) => { e.stopPropagation(); hands.current.edit(w); }}><SlidersHorizontal size={14} /></button>}
            {(['r', 'b', 'rb'] as const).map((side) => <span key={side} data-hw-do className="hw-edge" data-side={side} data-testid={side === 'rb' ? 'widget-size' : undefined} title="Pull to any size" onPointerDown={(e) => hands.current.pull(w, side, e)} />)}
          </>
        )}
      </div>
    </article>
  );
}, (a, b) =>
  a.box.x === b.box.x && a.box.y === b.box.y && a.box.width === b.box.width && a.box.height === b.box.height && a.held === b.held && a.chosen === b.chosen && a.editing === b.editing && a.at === b.at && a.skin === b.skin &&
  a.w.id === b.w.id && a.w.w === b.w.w && a.w.h === b.w.h && a.w.options === b.w.options && a.w.skin === b.w.skin && a.w.tint === b.w.tint && a.panel === b.panel && a.onHeight === b.onHeight);

export const HomeGrid: React.FC<{
  page: HomePage;
  editing: boolean;
  chosen: string | null;
  setEditing: (on: boolean) => void;
  onEdit: (id: string) => void;
  onMenu: (id: string, x: number, y: number) => void;
  panel: (id: string) => React.ReactNode;
  go: (m: ModuleId) => void;
  notify: FaceProps['notify'];
  api: React.Ref<GridApi>;
}> = ({ page, editing, chosen, setEditing, onEdit, onMenu, panel, go, notify, api }) => {
  const look = lookOf(page), GAP = GAPS[look.gap];
  const [lift, setLift] = useState<{ id: string; how: 'move' | 'pull' } | null>(null), [own, setOwn] = useState<Item[] | null>(null), [said, setSaid] = useState('');
  const [heights, setHeights] = useState<Record<string, number>>({}), [width, setWidth] = useState(0), [flying, setFlying] = useState(false);
  const grid = useRef<HTMLDivElement>(null), press = useRef<{ held: boolean } | null>(null), /* A pull that ends on empty space is not a click on it. */ bare = useRef(false), still = isMotionDisabled();
  const items = useMemo(() => (own ?? page.items).filter((i) => kindOf(i.kind)), [own, page.items]);
  const places = useRef<Places>(new Map()), begun = useRef(false), { items: work } = useActivity();
  

  const cols = width >= 860 ? COLS : width >= 560 ? 8 : 4, wide = cols === COLS;
  const col = width ? (width - GAP * (cols - 1)) / cols : 0, square = 2 * col + GAP;
  const cell = Math.max(140, Math.min((wide ? 190 : 210) * HIGH[look.size], square * HIGH[look.size])), row = (cell + GAP) / FINE;
  const rowsOf = useCallback((px: number) => Math.ceil((px + GAP) / row), [GAP, row]);
  /** The rows a block of NEXUS takes: what is in it, or a little more if that makes it meet its neighbour, or what you gave it. */
  const needs = useMemo(() => {
    const out: Record<string, number> = {};
    for (const w of items) {
      const k = kindOf(w.kind)!;
      if (!k.own) continue;
      const px = heights[w.id] ?? known(w.kind, w.w), least = px ? rowsOf(px) : w.h;
      out[w.id] = w.own_h > least ? w.own_h : w.h > least && w.h - least <= k.give ? w.h : least;
    }
    return out;
  }, [items, heights, rowsOf]);
  const placed = useMemo(() => (wide ? level(settle(items, needs), (b) => Boolean(kindOf(b.kind)?.own) || b.kind === 'art') : flow(items, cols, needs)), [items, needs, wide, cols]);
  const now = useRef({ placed, col, row, wide, GAP, editing, page });
  now.current = { placed, col, row, wide, GAP, editing, page };
  const px = (b: { x: number; y: number; w: number; h: number }): Box => ({ x: b.x * (col + GAP), y: b.y * row, width: b.w * col + (b.w - 1) * GAP, height: b.h * row - GAP });
  const put = (next: Item[], quiet = false) => {
    setOwn(null);
    setItems(next, quiet);
  };

  /* ------------------------------------------------------------ in order */

  const second = useRef<{ way: Way; until: number } | null>(null);
  const arranged = (base: Item[], way: Way): Item[] => {
    const used = usedOf(base.map((i) => `w:${i.kind}`)), s = now.current;
    const pieces = base.map((i, n): Piece => {
      const k = kindOf(i.kind)!, like = i.own_w || k.first[0], rows = (w: number) => Math.ceil(((known(i.kind, w) ?? 0) + s.GAP) / s.row);
      return {
        id: i.id,
        // The size you chose for the art is kept: made narrow to fill a hole, it would be a strip.
        widths: i.kind === 'art' ? (i.own_w ? [i.own_w] : [4, 5, 6]) : widthsOf(k).includes(like) ? widthsOf(k) : [...widthsOf(k), like].sort((a, b) => a - b),
        like,
        high: (w) => (k.own ? Math.max(i.own_h, known(i.kind, w) ? rows(w) : k.first[1]) : i.own_h || k.first[1]),
        give: k.give,
        // What is working now matters now.
        weight: i.kind === 'downloads' && work.length ? 90 : k.weight,
        used: used[n],
        topic: k.topic,
      };
    });
    const at = new Map(tidy(pieces, way).map((b) => [b.id, b]));
    return base.map((i) => ({ ...i, ...at.get(i.id)! })).sort((a, b) => a.y - b.y || a.x - b.x);
  };
  const fly = () => {
    setFlying(true);
    // t-widget-shuffle: put in order, each is lifted a little, leans, and is laid down where it goes.
    if (!still) grid.current?.querySelectorAll<HTMLElement>('.hw-inner').forEach((e, i) => e.animate([{ transform: 'none' }, { transform: `scale(0.93) rotate(${i % 2 ? 1.6 : -1.6}deg)`, offset: 0.35 }, { transform: 'none' }], { duration: 660, delay: Math.min(130, i * 11), easing: 'ease-in-out', id: 't-widget-shuffle' }));
    window.setTimeout(() => setFlying(false), 900);
  };
  const organize = (way: Way) => {
    if (!items.length) return;
    fly();
    second.current = { way, until: performance.now() + 1400 };
    const next = arranged(wide ? placed : items, way);
    changePage((p) => ({ ...p, items: next, way }));
    setSaid('Everything is in order');
  };
  // A block in another width has another height, known only once it has been drawn: then the last holes are closed.
  useEffect(() => {
    const s = second.current;
    if (!s || performance.now() > s.until || lift) return;
    const next = arranged(page.items.filter((i) => kindOf(i.kind)), s.way);
    if (next.some((n) => { const o = page.items.find((i) => i.id === n.id); return !o || o.x !== n.x || o.y !== n.y || o.w !== n.w || o.h !== n.h; })) setItems(next, true);
  }, [heights]);
  /** Something came, went or changed size: with "keeps itself in order" the rest follows. */
  const after = (next: Item[]) => {
    if (!page.tidy) return put(next);
    fly();
    second.current = { way: page.way, until: performance.now() + 1400 };
    put(arranged(next, page.way));
  };

  const kinds = useRef(new Map<string, string>());
  kinds.current = new Map(items.map((i) => [i.id, `${i.kind}/${i.w}`]));
  const onHeight = useCallback((id: string, h: number) => {
    const [kind, w] = (kinds.current.get(id) ?? '/').split('/');
    if (kind) learn(kind, Number(w), h);
    setHeights((o) => (o[id] === h ? o : { ...o, [id]: h }));
  }, []);

  useLayoutEffect(() => {
    const el = grid.current;
    if (!el) return undefined;
    setWidth(el.clientWidth);
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  /* ------------------------------------------------------------ in the hand */

  /**
   * Lifted: it follows the hand, its next place is shown, and the others make room. Once for each picture of the screen,
   * however often the mouse speaks; the page is drawn again only when the place under the hand is another one.
   */
  const raise = (w: Item, el: HTMLElement, x: number, y: number, from = now.current.placed, fresh = false) => {
    const r = el.getBoundingClientRect(), dx = fresh ? r.width / 2 : x - r.left, dy = fresh ? Math.min(r.height / 2, 60) : y - r.top, scroller = el.closest<HTMLElement>('.nx-main') ?? document.querySelector<HTMLElement>('.nx-main');
    let mx = x, my = y, raf = 0, at = '', last = from, moved = fresh;
    // Where the page lies is asked once; from then on only how far it has been scrolled. Asked at every picture, it would be laid out twice.
    const g = grid.current!.getBoundingClientRect(), view = scroller?.getBoundingClientRect() ?? { top: 0, bottom: window.innerHeight }, first = scroller?.scrollTop ?? 0;
    let scrolled = first;
    const onScroll = () => void (scrolled = scroller?.scrollTop ?? first);
    scroller?.addEventListener('scroll', onScroll, { passive: true });
    // t-widget-tilt: held at one point, it hangs from it: moved quickly it lags behind, and swings back when the hand stops.
    let lean = 0, lastX = Number.NaN;
    const held = () => grid.current?.querySelector<HTMLElement>(`[data-widget="${w.id}"] .hw-body`);
    const hang = (left: number) => {
      const b = still ? null : held();
      if (!b) return;
      const v = Number.isNaN(lastX) ? 0 : left - lastX, was = lean;
      lastX = left;
      lean += (Math.max(-7, Math.min(7, v * 0.42)) - lean) * 0.16;
      if (Math.abs(lean) < 0.02) lean = 0;
      if (lean !== was) {
        b.style.transformOrigin = `${dx}px ${dy}px`;
        b.style.rotate = `${lean.toFixed(2)}deg`;
      }
    };
    const seek = (left: number, top: number, px0: number, py0: number) => {
      const s = now.current;
      if (!s.col) return;
      if (s.wide) {
        const me = from.find((v) => v.id === w.id)!, others = from.filter((v) => v.id !== w.id);
        const to = { x: Math.max(0, Math.min(COLS - me.w, Math.round(left / (s.col + s.GAP)))), y: snap(top / s.row, me.h, others) };
        if (at === `${to.x} ${to.y}`) return;
        at = `${to.x} ${to.y}`;
        // Always from how it was at the start: what made room goes back when the hand moves on.
        last = move(from, w.id, to);
      } else {
        const over = s.placed.find((v) => v.id !== w.id && px0 > v.x * (s.col + s.GAP) && px0 < (v.x + v.w) * (s.col + s.GAP) && py0 > v.y * s.row && py0 < (v.y + v.h) * s.row);
        if (!over || at === over.id) return;
        at = over.id;
        const order = last.filter((v) => v.id !== w.id), mine = last.find((v) => v.id === w.id)!, i = last.findIndex((v) => v.id === over.id);
        order.splice(i, 0, mine);
        // The order counts here; on a wide page it becomes places again.
        last = order.map((v, n) => ({ ...v, x: 0, y: n * 400 }));
      }
      moved = true;
      setOwn(last);
    };
    const step = () => {
      raf = requestAnimationFrame(step);
      const near = my < view.top + 90 ? my - view.top - 90 : my > view.bottom - 70 ? my - view.bottom + 70 : 0, place = places.current.get(w.id), above = g.top - (scrolled - first);
      if (near && scroller) scroller.scrollBy(0, Math.max(-16, Math.min(16, near * 0.2)));
      if (!place) return;
      const left = mx - dx - g.left, top = my - dy - above, is = place.at();
      if (is.x !== left || is.y !== top) place.move(left, top);
      hang(left);
      seek(left, top, mx - g.left, my - above);
    };
    setLift({ id: w.id, how: 'move' });
    raf = requestAnimationFrame(step);
    const go_ = (e: PointerEvent) => {
      mx = e.clientX;
      my = e.clientY;
    };
    const stop = () => {
      cancelAnimationFrame(raf);
      scroller?.removeEventListener('scroll', onScroll);
      window.removeEventListener('pointermove', go_);
      window.removeEventListener('pointerup', drop);
      window.removeEventListener('pointercancel', drop);
      window.removeEventListener('keydown', back, true);
      const b = held();
      if (b) b.style.rotate = '';
      setLift(null);
    };
    const drop = () => {
      stop();
      if (!moved) return setOwn(null);
      const next = now.current.wide ? last : flow(last, COLS, {});
      setOwn(null);
      // Put somewhere by hand: from now on the page stays as you leave it.
      changePage((p) => ({ ...p, items: next, tidy: false }), fresh);
      land(w.id, 'land');
    };
    // Escape puts it back where it was; something new goes away again.
    const back = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      stop();
      setOwn(null);
      if (fresh) setItems(from.filter((v) => v.id !== w.id), true);
    };
    window.addEventListener('pointermove', go_);
    window.addEventListener('pointerup', drop);
    window.addEventListener('pointercancel', drop);
    window.addEventListener('keydown', back, true);
  };
  /** t-widget-land, t-widget-ripple: it is put down with its weight, and the ones around feel it, the near ones first. */
  const land = (id: string, how: 'land' | 'jelly') => {
    if (still) return;
    window.requestAnimationFrame(() => {
      const s = now.current, me = s.placed.find((v) => v.id === id);
      if (!me || !s.col) return;
      const mid = (b: Item) => [(b.x + b.w / 2) * (s.col + s.GAP), (b.y + b.h / 2) * s.row], [cx, cy] = mid(me), inner = (v: string) => grid.current?.querySelector<HTMLElement>(`[data-widget="${v}"] .hw-inner`);
      inner(id)?.animate(how === 'land'
        ? [{ transform: 'scale(1.035)' }, { transform: 'scale(1.022, 0.962)', offset: 0.36 }, { transform: 'scale(0.992, 1.014)', offset: 0.66 }, { transform: 'none' }]
        : [{ transform: 'none' }, { transform: 'scale(1.026, 0.97)', offset: 0.24 }, { transform: 'scale(0.984, 1.022)', offset: 0.5 }, { transform: 'scale(1.007, 0.993)', offset: 0.76 }, { transform: 'none' }], { duration: how === 'land' ? 460 : 620, easing: 'ease-out', id: `t-widget-${how}` });
      if (how === 'jelly') return;
      for (const v of s.placed) {
        const [x, y] = mid(v), far = Math.hypot(x - cx, y - cy);
        if (v.id === id || far > 760 || !far) continue;
        const by = 8 * (1 - far / 760);
        inner(v.id)?.animate([{ transform: 'none' }, { transform: `translate3d(${((x - cx) / far) * by}px, ${((y - cy) / far) * by}px, 0) scale(0.988)`, offset: 0.4 }, { transform: 'none' }], { duration: 440, delay: 70 + far * 0.24, easing: 'ease-in-out', id: 't-widget-ripple' });
      }
    });
  };
  const down = (w: Item, e: React.PointerEvent<HTMLElement>) => {
    const t = e.target as HTMLElement;
    if (e.button !== 0 || t.closest('[data-hw-do]') || (!editing && t.closest('input, textarea, select, [role="slider"], [contenteditable]'))) return;
    const el = e.currentTarget, x = e.clientX, y = e.clientY, p = { held: false };
    press.current = p;
    let timer = 0;
    const stop = () => {
      window.clearTimeout(timer);
      window.removeEventListener('pointermove', watch);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
    };
    const begin = () => {
      stop();
      p.held = true;
      setEditing(true);
      raise(w, el, x, y);
    };
    // While they shake a drag begins at once; before, only holding still begins it.
    const watch = (m: PointerEvent) => {
      if (Math.hypot(m.clientX - x, m.clientY - y) < 6) return;
      if (editing) begin();
      else stop();
    };
    timer = window.setTimeout(begin, editing ? 260 : 520);
    window.addEventListener('pointermove', watch);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
  };
  const tap = (w: Item, e: React.MouseEvent<HTMLElement>) => {
    if ((e.target as HTMLElement).closest('[data-hw-do]')) return;
    // The end of a hold or of a drag is not a click on what lies below.
    if (press.current?.held) {
      press.current = null;
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (editing) {
      e.stopPropagation();
      onEdit(w.id);
      return;
    }
    if ((e.target as HTMLElement).closest('button, a, input, textarea, [role="button"], [role="tab"]')) count(`w:${w.kind}`);
  };

  /* ------------------------------------------------------------ its size */

  /** The size within what this kind can have. A block of NEXUS is never lower than what is in it. */
  const fit = (w: Item, cw: number, ch: number): { w: number; h: number } => {
    const k = kindOf(w.kind)!, most = Math.min(COLS, k.most[0]), wd = Math.max(Math.min(k.least[0], COLS), Math.min(most, cw)), high = known(w.kind, wd);
    return { w: wd, h: Math.max(k.own && high ? rowsOf(high) : k.least[1], Math.min(k.most[1], ch)) };
  };
  const sized = (base: Item[], id: string, box: { w: number; h: number }): Item[] => move(base.map((v) => (v.id === id ? { ...v, own_w: box.w, own_h: box.h } : v)), id, box);
  /** An edge or the corner is pulled: it follows the hand, and what lies around makes room. */
  const pull = (w: Item, side: Side, e: React.PointerEvent<HTMLElement>) => {
    e.stopPropagation();
    e.preventDefault();
    if (e.button !== 0) return;
    const s = now.current, x0 = e.clientX, y0 = e.clientY, from = s.placed, me = from.find((v) => v.id === w.id)!, start = px(me), k = kindOf(w.kind)!;
    if (!s.wide) return next(w);
    let mx = x0, my = y0, raf = 0, last = from, at = '';
    const lw = k.least[0] * (s.col + s.GAP) - s.GAP, mw = Math.min(COLS - me.x, k.most[0]) * (s.col + s.GAP) - s.GAP, lh = k.least[1] * s.row - s.GAP;
    const step = () => {
      raf = requestAnimationFrame(step);
      const place = places.current.get(w.id);
      if (!place) return;
      // Past its limits it gives way a little, like something elastic.
      const soft = (v: number, lo: number, hi: number) => (v < lo ? lo - (lo - v) * 0.22 : v > hi ? hi + (v - hi) * 0.22 : v);
      const wd = side === 'b' ? start.width : soft(start.width + mx - x0, lw, mw), hg = side === 'r' ? start.height : soft(start.height + my - y0, lh, 4000);
      place.size(wd, hg);
      const to = fit(me, Math.min(COLS - me.x, Math.round((wd + s.GAP) / (s.col + s.GAP))), side === 'r' && !k.own ? me.h : side === 'r' ? 1 : Math.round((hg + s.GAP) / s.row));
      if (at === `${to.w} ${to.h}`) return;
      at = `${to.w} ${to.h}`;
      last = sized(from, w.id, to);
      setOwn(last);
    };
    setLift({ id: w.id, how: 'pull' });
    raf = requestAnimationFrame(step);
    const go_ = (m: PointerEvent) => {
      mx = m.clientX;
      my = m.clientY;
    };
    const end = (u: PointerEvent) => {
      cancelAnimationFrame(raf);
      window.removeEventListener('pointermove', go_);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      setLift(null);
      setOwn(null);
      // A tap on the corner is the next size.
      if (Math.hypot(u.clientX - x0, u.clientY - y0) < 5) return next(w);
      if (last !== from) after(last);
      land(w.id, 'jelly');
    };
    window.addEventListener('pointermove', go_);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  };
  const resize = (id: string, cw: number, ch: number) => {
    const base = wide ? placed : items, one = base.find((v) => v.id === id);
    if (!one) return;
    const box = fit(one, cw, ch);
    if (box.w !== one.w || box.h !== one.h) after(sized(base, id, box));
  };
  const next = (w: Item) => {
    const one = (wide ? placed : items).find((v) => v.id === w.id), k = kindOf(w.kind)!;
    if (!one) return;
    const i = k.sizes.findIndex(([a, b]) => a === one.w && (k.own || b === one.h)), to = k.sizes[(i + 1) % k.sizes.length];
    resize(w.id, to[0], k.own ? 1 : to[1]);
  };
  const remove = (id: string) => {
    const base = wide ? placed : items, w = base.find((v) => v.id === id);
    if (!w) return;
    after(base.filter((v) => v.id !== id));
    setSaid(`${kindOf(w.kind)!.label} taken away`);
  };
  const keys = (w: Item, e: React.KeyboardEvent<HTMLElement>) => {
    if (e.target !== e.currentTarget || !editing) return;
    const b = placed.find((v) => v.id === w.id), to = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] }[e.key];
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onEdit(w.id);
    } else if (to && b && wide) {
      e.preventDefault();
      if (e.shiftKey) resize(w.id, b.w + to[0], b.h + to[1] * 2);
      else {
        const list = move(placed, w.id, { x: b.x + to[0], y: b.y + to[1] * (FINE / 2) }), me = list.find((v) => v.id === w.id)!;
        changePage((p) => ({ ...p, items: list, tidy: false }));
        setSaid(`Column ${me.x + 1}, row ${Math.round(me.y / FINE) + 1}`);
      }
    } else if (e.key.toLowerCase() === 's' && !e.ctrlKey && !e.metaKey) next(w);
    else if (e.key === 'Delete' || e.key === 'Backspace') remove(w.id);
  };

  /* ------------------------------------------------------------ something new */

  const make = (kind: string, box: [number, number], options: Options): { list: Item[]; one: Item } | null => {
    const k = kindOf(kind);
    if (!k || items.length >= MOST_ITEMS) {
      notify(k ? `A page holds ${MOST_ITEMS} widgets.` : 'This widget is not known here.', 'info');
      return null;
    }
    const base = wide ? placed : items, high = k.own ? known(kind, box[0]) : null, h = high ? rowsOf(high) : box[1], at = freePlace(base, box[0], h);
    const one = item(kind, at.x, at.y, box[0], h, options, { own_w: box[0], own_h: k.own ? 0 : h });
    return { list: [...base, one], one };
  };
  const bring = (id: string) => window.setTimeout(() => whenThere(() => grid.current?.querySelector(`[data-widget="${id}"]`), (e) => e.scrollIntoView({ block: 'nearest', behavior: still ? 'auto' : 'smooth' })), 90);
  const add = (kind: string, box?: [number, number], options: Options = {}): string | null => {
    const m = make(kind, box ?? kindOf(kind)?.first ?? [2, FINE], options);
    if (!m) return null;
    after(m.list);
    bring(m.one.id);
    return m.one.id;
  };
  const take = (kind: string, box: [number, number], e: { clientX: number; clientY: number }) => {
    const m = make(kind, box, {});
    if (!m) return;
    put(m.list);
    let tries = 0;
    const wait = () => {
      const el = grid.current?.querySelector<HTMLElement>(`[data-widget="${m.one.id}"]`);
      if (el) raise(m.one, el, e.clientX, e.clientY, m.list, true);
      else if ((tries += 1) < 20) requestAnimationFrame(wait);
    };
    requestAnimationFrame(wait);
  };

  const hands = useRef<Hands>(null!);
  hands.current = {
    down, tap, keys, pull, next, go, notify,
    take: (w) => remove(w.id),
    edit: (w) => onEdit(w.id),
    menu: (w, e) => {
      // A field keeps the menu of the browser: there it cuts, copies and pastes.
      if (!editing && (e.target as HTMLElement).closest('input, textarea')) return;
      e.preventDefault();
      onMenu(w.id, e.clientX, e.clientY);
    },
  };
  useImperativeHandle(api, () => ({ organize, add, take, resize, remove, bring }));

  // What is seen first is drawn first; the rest of a long page a moment later, so that Home opens at once.
  const [whole, setWhole] = useState(false);
  useEffect(() => {
    if (!width || whole) return undefined;
    const t = window.setTimeout(() => startTransition(() => setWhole(true)), 60);
    return () => window.clearTimeout(t);
  }, [width, whole]);
  useEffect(() => { begun.current = whole; }, [whole]);
  // One that has been drawn stays: moved further down by the real height of its neighbour, it was taken away and brought back.
  const once = useRef(new Set<string>());
  const drawn = whole ? placed : placed.filter((b) => once.current.has(b.id) || (b.y * row < window.innerHeight - 120 && Boolean(once.current.add(b.id))));

  const bottom = Math.max(0, ...placed.map((b) => b.y + b.h)) * row, spring = still ? { duration: 0 } : MOVE;
  return (
    <section className="hw" data-editing={editing || undefined} data-corners={look.corners} data-testid="home-widgets" aria-label={page.name}>
      <div
        className="hw-grid"
        ref={grid}
        style={{ height: Math.max(0, bottom - GAP) + (editing ? 2 * cell : 0) }}
        onPointerDown={(e) => void (bare.current = e.target === e.currentTarget)}
        onClick={(e) => editing && bare.current && e.target === e.currentTarget && setEditing(false)}
      >
        {/* While nothing moves, the page draws no lines: they show where things can lie only when it helps. */}
        {editing && wide && <div className="hw-cols" aria-hidden="true" style={{ '--col': `${col}px`, '--gap': `${GAP}px` } as React.CSSProperties} />}
        {lift && (() => {
          const b = placed.find((v) => v.id === lift.id);
          return b && <motion.div className="hw-hole" aria-hidden="true" initial={false} animate={{ ...px(b) }} transition={spring} />;
        })()}
        <AnimatePresence initial={false}>
          {width > 0 && drawn.map((b, i) => (
            <Tile key={b.id} w={b} at={i} box={px(b)} held={lift?.id === b.id ? lift.how : ''} chosen={chosen === b.id} editing={editing} flying={flying} fresh={begun.current} skin={look.skin} panel={panel} onHeight={onHeight} hands={hands} places={places} />
          ))}
        </AnimatePresence>
      </div>
      <p className="sr-only" aria-live="polite">{said}</p>
    </section>
  );
};
export type { Kind };
