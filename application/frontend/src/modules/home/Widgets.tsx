/**
 * Home, arranged as on an iPhone. Everything on it is a widget: the countdowns, the art, performance, the
 * vault, the files. Hold one, or press Arrange, and all of them shake: drag one to any place, also with
 * space around it; pull the corner for another size; minus takes it away, the gallery brings it back.
 * With the keyboard: arrows move, S changes the size, Delete takes away. Places are worked out in grid.ts.
 */
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { animate, AnimatePresence, motion, useMotionValue, type MotionValue } from 'framer-motion';
import { Check, Minus, Plus, Sparkles } from 'lucide-react';
import type { DashboardWidgetConfig, ModuleId } from '../../types/nexus';
import { nexusRpc } from '../../api/client';
import { GlassButton, GlassModal, SegmentedGlassBar } from '../../components/GlassUI';
import { handOff } from '../../utils/handoff';
import { isMotionDisabled } from '../../utils/motion';
import { said, type Notify } from '../files/JobList';
import { COUNTS_CHANGED, dayText, type Count, type HomeWidget, type PanelKind, type Prefs, type Shelf } from '../count/model';
import { COLS, FINE, flow, freePlace, level, move, settle, snap } from './grid';
import { comingOf, Face, KINDS, type Kind, type Size } from './widgetKinds';

const GAP = 14;
const SIZE_NAME: Record<Size, string> = { small: 'Small', medium: 'Medium', large: 'Large' };
const COUNT_BOX: Record<Size, { w: number; h: number }> = { small: { w: 1, h: FINE }, medium: { w: 2, h: FINE }, large: { w: 2, h: 2 * FINE } };
/** The blocks of NEXUS: their widths, in columns. How high they are, they say themselves. */
export const PANELS: Record<PanelKind, { label: string; text: string; widths: number[] }> = {
  art: { label: 'Living Art', text: 'The art with the rings of this computer, and the time', widths: [2, 3] },
  telemetry: { label: 'Performance', text: 'Processor, graphics, memory and storage', widths: [4, 6] },
  downloads: { label: 'In progress', text: 'What NEXUS is working on', widths: [3, 4, 6] },
  vault: { label: 'Private Vault', text: 'Whether it is locked, and what is inside', widths: [3, 2, 6] },
  quick_launch: { label: 'All pages', text: 'Every tool, one tap away', widths: [6, 4] },
  recent_files: { label: 'Recent files', text: 'What you made last', widths: [6, 4, 3] },
};
const isPanel = (k: HomeWidget['kind']): k is PanelKind => k in PANELS;
const kindOf = (k: Kind) => KINDS.find((x) => x.id === k)!;
const NONE: Count[] = [], NOTHING: HomeWidget[] = [];
const nameOf = (w: HomeWidget): string => (isPanel(w.kind) ? PANELS[w.kind].label : kindOf(w.kind).label);

/** The first time: the blocks as they stood before, in their order, with the art on its side. */
function firstPlaces(prefs: Prefs, blocks: DashboardWidgetConfig[], artLeft: boolean, coming: number): HomeWidget[] {
  const panel = (kind: PanelKind, x: number, y: number, w: number, h: number): HomeWidget => ({ id: kind, kind, size: 'medium', pick: null, x, y, w, h });
  const out: HomeWidget[] = [];
  let y = 0;
  // Nothing to wait for: no empty tile. One widget alone gets company, so that no hole is left beside it.
  const own = coming ? prefs.home.filter((v) => !isPanel(v.kind)) : [];
  if (own.length === 1 && own[0].size === 'medium') own.push({ ...own[0], id: 'first-company', kind: coming > 1 ? 'list' : 'ring', pick: null });
  const beside = own.length === 2 && own.every((v) => v.size === 'medium'), art = panel('art', artLeft ? 0 : 4, 0, 2, 60);
  for (const w of own) {
    const box = COUNT_BOX[w.size], at = freePlace(beside ? [...out, art] : out, box.w, box.h);
    out.push({ ...w, ...box, ...at });
    y = Math.max(y, at.y + box.h);
  }
  const shown = blocks.filter((b) => b.visible && b.id in PANELS).sort((a, b) => a.order - b.order).map((b) => b.id as PanelKind);
  const first = shown[0] && shown[0] !== 'quick_launch' && shown[0] !== 'recent_files' ? shown.shift()! : null;
  const top = beside ? 0 : y;
  out.push(panel('art', artLeft ? 0 : 4, top, 2, 20 + y - top));
  if (first) out.push(panel(first, artLeft ? 2 : 0, y, 4, 20));
  y += 20;
  while (shown.length) {
    const a = shown.shift()!, half = a === 'downloads' || a === 'vault', b = half && (shown[0] === 'downloads' || shown[0] === 'vault') ? shown.shift()! : null;
    out.push(panel(a, 0, y, b ? 3 : 6, 8));
    if (b) out.push(panel(b, 3, y, 3, 8));
    y += 8;
  }
  return out;
}

export function useHome(notify: Notify, blocks: DashboardWidgetConfig[], artLeft: boolean) {
  const [shelf, setShelf] = useState<Shelf | null>(null);
  const [gallery, setGallery] = useState(false), [editing, setEditing] = useState(false);
  const prefs = useRef<Prefs | null>(null), first = useRef({ blocks, artLeft });
  first.current = { blocks, artLeft };
  const load = useCallback(() => {
    nexusRpc<Shelf>('count_list').then((s) => {
      const placed = s.prefs.home_placed ? s.prefs.home : firstPlaces(s.prefs, first.current.blocks, first.current.artLeft, comingOf(s.counts, Date.now()).length);
      prefs.current = { ...s.prefs, home: placed };
      setShelf({ ...s, prefs: prefs.current });
    }, () => undefined);
  }, []);
  useEffect(() => {
    load();
    window.addEventListener(COUNTS_CHANGED, load);
    return () => window.removeEventListener(COUNTS_CHANGED, load);
  }, [load]);
  // When a moment is over, the next one takes its place.
  useEffect(() => {
    if (!shelf) return undefined;
    const now = Date.now(), next = comingOf(shelf.counts, now)[0];
    if (!next) return undefined;
    const t = window.setTimeout(load, Math.min(6 * 3_600_000, next.until_ms - now + 500));
    return () => window.clearTimeout(t);
  }, [shelf, load]);
  const save = useCallback((home: HomeWidget[]) => {
    if (!prefs.current) return;
    prefs.current = { ...prefs.current, home, home_placed: true };
    setShelf((s) => (s ? { ...s, prefs: prefs.current! } : s));
    nexusRpc('count_prefs', { ...prefs.current }).catch((e: unknown) => notify(said(e, 'Home could not be kept.'), 'error'));
  }, [notify]);
  return { shelf, save, gallery, setGallery, editing, setEditing };
}
type Api = ReturnType<typeof useHome>;

/** A block of NEXUS in its place. It fills the place, and says how high it would be by itself. */
const Panel: React.FC<{ id: string; height: number; onHeight: (id: string, px: number) => void; children: React.ReactNode }> = ({ id, height, onHeight, children }) => {
  const box = useRef<HTMLDivElement>(null);
  const read = useCallback(() => {
    const el = box.current?.firstElementChild as HTMLElement | null;
    if (!el) return;
    el.style.minHeight = '';
    const own = el.offsetHeight;
    el.style.minHeight = `${height}px`;
    onHeight(id, own);
  }, [id, height, onHeight]);
  // Measured when something in it changes size, not at every new reading of the computer: with six blocks that
  // was six layouts of the whole page every two seconds, to find out that nothing had changed.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(read);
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
/** What a hand or a key does to a widget. Kept in one place that never changes, so that a widget is drawn again only for what changes in it. */
interface Hands {
  down(w: HomeWidget, e: React.PointerEvent<HTMLElement>): void;
  tap(w: HomeWidget, e: React.MouseEvent<HTMLElement>): void;
  keys(w: HomeWidget, e: React.KeyboardEvent<HTMLElement>): void;
  take(w: HomeWidget): void;
  pull(w: HomeWidget, e: React.PointerEvent<HTMLElement>): void;
  resize(w: HomeWidget): void;
  open(c: Count): void;
  arrange(): void;
}
type Places = Map<string, { x: MotionValue<number>; y: MotionValue<number> }>;
interface TileProps { w: HomeWidget; at: number; box: Box; held: boolean; editing: boolean; counts: Count[]; dir: string; panel: (id: PanelKind) => React.ReactNode; onHeight: (id: string, px: number) => void; hands: React.RefObject<Hands>; places: React.RefObject<Places> }
const MOVE = { type: 'spring' as const, stiffness: 380, damping: 36 };

/**
 * One widget. Where it is, it holds itself (`x`, `y`): in the hand it follows the pointer without the page being drawn
 * again, and let go it springs to its place with the speed it had.
 */
const Tile = React.memo<TileProps>(({ w, at, box, held, editing, counts, dir, panel, onHeight, hands, places }) => {
  const x = useMotionValue(box.x), y = useMotionValue(box.y), still = isMotionDisabled(), panelTile = isPanel(w.kind);
  useLayoutEffect(() => {
    const all = places.current, mine = { x, y };
    all.set(w.id, mine);
    return () => void (all.get(w.id) === mine && all.delete(w.id));
  }, [places, w.id, x, y]);
  useEffect(() => {
    if (held) return undefined;
    const a = animate(x, box.x, still ? { duration: 0 } : MOVE), b = animate(y, box.y, still ? { duration: 0 } : MOVE);
    return () => {
      a.stop();
      b.stop();
    };
  }, [held, box.x, box.y, still, x, y]);
  const own = editing || !(panelTile || w.kind === 'list');
  return (
    <motion.article
      style={{ x, y }}
      initial={still ? false : { width: box.width, height: box.height, opacity: 0, scale: 0.7 }}
      animate={{ width: box.width, height: box.height, opacity: 1, scale: held ? (panelTile ? 1.02 : 1.07) : 1 }}
      exit={still ? undefined : { opacity: 0, scale: 0.5, transition: { duration: 0.18 } }}
      transition={still ? { duration: 0 } : MOVE}
      className="hw-tile"
      data-widget={w.id}
      data-kind={w.kind}
      data-size={panelTile ? undefined : w.size}
      data-panel={panelTile || undefined}
      data-lifted={held || undefined}
      data-testid={`home-widget-${w.kind}`}
    >
      <div
        className="hw-body"
        style={{ '--turn': at % 2 ? 1 : -1, '--late': `${-((at * 53) % 260)}ms`, '--by': `${Math.max(0.16, Math.min(1.1, 170 / box.width)).toFixed(2)}deg` } as React.CSSProperties}
        // What has buttons of its own is a group, and only while it is moved one thing.
        role={own ? 'button' : 'group'}
        tabIndex={own ? 0 : -1}
        // A widget that is one button is called by what it says: the title, the day, how long.
        aria-label={editing ? `${nameOf(w)}, arrows move it, S changes its size, Delete takes it away` : panelTile || w.kind === 'list' ? nameOf(w) : undefined}
        onPointerDown={(e) => hands.current.down(w, e)}
        onClickCapture={(e) => hands.current.tap(w, e)}
        onKeyDown={(e) => hands.current.keys(w, e)}
        onContextMenu={(e) => {
          if (panelTile && !editing) return;
          e.preventDefault();
          hands.current.arrange();
        }}
      >
        <div className="hw-inner" inert={editing}>
          {isPanel(w.kind)
            ? <Panel id={w.id} height={box.height} onHeight={onHeight}>{panel(w.kind)}</Panel>
            : <div className="hw-card"><Face kind={w.kind} size={w.size} pick={w.pick} counts={counts} dir={dir} onOpen={editing ? undefined : (c) => hands.current.open(c)} /></div>}
        </div>
        {editing && (
          <>
            <button type="button" data-hw-do className="hw-minus" aria-label={`Take ${nameOf(w)} away`} data-testid="widget-remove" onClickCapture={(e) => { e.stopPropagation(); hands.current.take(w); }}><Minus size={16} strokeWidth={2.6} /></button>
            <button type="button" data-hw-do className="hw-corner" aria-label={`Size of ${nameOf(w)}`} title="Pull or tap for another size" data-testid="widget-size" onPointerDown={(e) => hands.current.pull(w, e)} onClickCapture={(e) => { e.stopPropagation(); if (e.detail === 0) hands.current.resize(w); }} />
          </>
        )}
      </div>
    </motion.article>
  );
}, (a, b) =>
  a.box.x === b.box.x && a.box.y === b.box.y && a.box.width === b.box.width && a.box.height === b.box.height && a.held === b.held && a.editing === b.editing && a.at === b.at &&
  a.w.id === b.w.id && a.w.kind === b.w.kind && a.w.size === b.w.size && a.w.pick === b.w.pick && a.counts === b.counts && a.dir === b.dir && a.panel === b.panel && a.onHeight === b.onHeight);

export const HomeGrid: React.FC<{ api: Api; panel: (id: PanelKind) => React.ReactNode; onNavigate: (m: ModuleId) => void }> = ({ api, panel, onNavigate }) => {
  const { shelf, save, gallery, setGallery, editing, setEditing } = api;
  const [lift, setLift] = useState<string | null>(null), [about, setAbout] = useState<string | null>(null);
  const [own, setOwn] = useState<HomeWidget[] | null>(null), [heights, setHeights] = useState<Record<string, number>>({}), [width, setWidth] = useState(0);
  const grid = useRef<HTMLDivElement>(null), press = useRef<{ held: boolean } | null>(null), /* A pull that ends on empty space is not a click on it. */ bare = useRef(false), still = isMotionDisabled();
  const counts = shelf?.counts ?? NONE, dir = shelf?.dir ?? '', list = own ?? shelf?.prefs.home ?? NOTHING;
  const places = useRef<Places>(new Map());

  const cols = width >= 860 ? COLS : width >= 560 ? 4 : 2, wide = cols === COLS;
  const col = width ? (width - GAP * (cols - 1)) / cols : 0, cell = Math.max(146, Math.min(wide ? 190 : 210, col)), row = (cell + GAP) / FINE;
  const fine = useMemo(() => {
    const out: Record<string, number> = {};
    for (const w of list) if (isPanel(w.kind) && heights[w.id]) out[w.id] = Math.ceil((heights[w.id] + GAP) / row);
    return out;
  }, [list, heights, row]);
  const placed = useMemo(() => level(wide ? settle(list, fine) : flow(list, cols, fine), (b) => isPanel(b.kind) && b.kind !== 'art'), [list, fine, wide, cols]);
  const now = useRef({ placed, col, row, wide });
  now.current = { placed, col, row, wide };
  const px = (b: { x: number; y: number; w: number; h: number }) => ({ x: b.x * (col + GAP), y: b.y * row, width: b.w * col + (b.w - 1) * GAP, height: b.h * row - GAP });
  const onHeight = useCallback((id: string, h: number) => setHeights((o) => (o[id] === h ? o : { ...o, [id]: h })), []);
  const put = (next: HomeWidget[]) => {
    setOwn(null);
    save(next);
  };

  useLayoutEffect(() => {
    const el = grid.current;
    if (!el) return undefined;
    setWidth(el.clientWidth);
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, [Boolean(shelf)]);
  useEffect(() => {
    if (!editing) return undefined;
    const key = (e: KeyboardEvent) => e.key === 'Escape' && !about && !gallery && setEditing(false);
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [editing, about, gallery, setEditing]);
  useEffect(() => () => setEditing(false), [setEditing]);

  /**
   * Lifted: it follows the hand, its next place is shown, and the others make room. Once for each picture of the screen,
   * however often the mouse speaks; the page is drawn again only when the place under the hand is another one.
   */
  const raise = (w: HomeWidget, el: HTMLElement, x: number, y: number) => {
    const r = el.getBoundingClientRect(), dx = x - r.left, dy = y - r.top, from = now.current.placed, scroller = el.closest<HTMLElement>('.nx-main');
    let mx = x, my = y, raf = 0, at = '', last = from;
    const look = (left: number, top: number, px0: number, py0: number) => {
      const s = now.current;
      if (!s.col) return;
      if (s.wide) {
        const me = from.find((v) => v.id === w.id)!, others = from.filter((v) => v.id !== w.id);
        const to = { x: Math.max(0, Math.min(COLS - me.w, Math.round(left / (s.col + GAP)))), y: snap(top / s.row, me.h, others) };
        if (at === `${to.x} ${to.y}`) return;
        at = `${to.x} ${to.y}`;
        // Always from how it was at the start: what made room goes back when the hand moves on.
        last = move(from, w.id, to);
      } else {
        const over = s.placed.find((v) => v.id !== w.id && px0 > v.x * (s.col + GAP) && px0 < (v.x + v.w) * (s.col + GAP) && py0 > v.y * s.row && py0 < (v.y + v.h) * s.row);
        if (!over || at === over.id) return;
        at = over.id;
        const order = last.filter((v) => v.id !== w.id), mine = last.find((v) => v.id === w.id)!, i = last.findIndex((v) => v.id === over.id);
        order.splice(i, 0, mine);
        // The order counts here; on a wide page it becomes places again.
        last = order.map((v, n) => ({ ...v, x: 0, y: n * 400 }));
      }
      setOwn(last);
    };
    const step = () => {
      raf = requestAnimationFrame(step);
      if (scroller) {
        const b = scroller.getBoundingClientRect(), near = my < b.top + 90 ? my - b.top - 90 : my > b.bottom - 70 ? my - b.bottom + 70 : 0;
        if (near) scroller.scrollTop += Math.max(-16, Math.min(16, near * 0.2));
      }
      const g = grid.current?.getBoundingClientRect(), place = places.current.get(w.id);
      if (!g || !place) return;
      const left = mx - dx - g.left, top = my - dy - g.top;
      if (place.x.get() !== left) place.x.set(left);
      if (place.y.get() !== top) place.y.set(top);
      look(left, top, mx - g.left, my - g.top);
    };
    setLift(w.id);
    raf = requestAnimationFrame(step);
    const go = (e: PointerEvent) => {
      mx = e.clientX;
      my = e.clientY;
    };
    const drop = () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('pointermove', go);
      window.removeEventListener('pointerup', drop);
      window.removeEventListener('pointercancel', drop);
      put(now.current.wide ? last : flow(last, COLS, {}));
      setLift(null);
    };
    window.addEventListener('pointermove', go);
    window.addEventListener('pointerup', drop);
    window.addEventListener('pointercancel', drop);
  };
  const down = (w: HomeWidget, e: React.PointerEvent<HTMLElement>) => {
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
    timer = window.setTimeout(begin, editing ? 260 : 480);
    window.addEventListener('pointermove', watch);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
  };
  const open = (c: Count) => {
    handOff({ module: 'count', intent: `show:${c.id}` });
    onNavigate('count');
  };
  const tap = (w: HomeWidget, e: React.MouseEvent<HTMLElement>) => {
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
      if (!isPanel(w.kind) && kindOf(w.kind).picks) setAbout(w.id);
      return;
    }
    if (isPanel(w.kind) || (e.target as HTMLElement).closest('.hw-list button')) return;
    const id = e.currentTarget.querySelector<HTMLElement>('[data-hw-count]:last-of-type')?.dataset.hwCount, c = counts.find((v) => v.id === id);
    if (c && w.kind !== 'list') open(c);
    else onNavigate('count');
  };
  const resize = (w: HomeWidget, way = 0) => {
    const base = wide ? placed : list, one = base.find((v) => v.id === w.id)!;
    if (isPanel(w.kind)) {
      const all = [...PANELS[w.kind].widths].sort((a, b) => a - b), i = Math.max(0, all.indexOf(one.w)), next = way ? all[Math.max(0, Math.min(all.length - 1, i + way))] : all[(i + 1) % all.length];
      if (next !== one.w) put(move(base, w.id, { w: next }));
    } else {
      const all = kindOf(w.kind).sizes, i = all.indexOf(w.size), next = way ? all[Math.max(0, Math.min(all.length - 1, i + way))] : all[(i + 1) % all.length];
      if (next !== w.size) put(move(base.map((v) => (v.id === w.id ? { ...v, size: next } : v)), w.id, COUNT_BOX[next]));
    }
  };
  /** The corner: a pull chooses the size, a tap the next one. */
  const pull = (w: HomeWidget, e: React.PointerEvent<HTMLElement>) => {
    e.stopPropagation();
    const x = e.clientX, y = e.clientY;
    const end = (u: PointerEvent) => {
      window.removeEventListener('pointerup', end);
      const mx = u.clientX - x, my = u.clientY - y, d = Math.hypot(mx, my);
      resize(w, d < 14 ? 0 : Math.sign(mx + my) * (d > 300 ? 2 : 1));
    };
    window.addEventListener('pointerup', end);
  };
  const keys = (w: HomeWidget, e: React.KeyboardEvent<HTMLElement>) => {
    if (e.target !== e.currentTarget) return;
    const b = placed.find((v) => v.id === w.id), to = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, FINE / 2], ArrowUp: [0, -FINE / 2] }[e.key];
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      e.currentTarget.click();
    } else if (editing && to && b && wide) {
      e.preventDefault();
      put(move(placed, w.id, { x: b.x + to[0], y: b.y + to[1] }));
    } else if (editing && e.key.toLowerCase() === 's') resize(w);
    else if (editing && (e.key === 'Delete' || e.key === 'Backspace')) take(w);
  };
  const take = (w: HomeWidget) => put((wide ? placed : list).filter((v) => v.id !== w.id));
  const add = (kind: HomeWidget['kind'], size: Size) => {
    const base = wide ? placed : list, box = isPanel(kind) ? { w: PANELS[kind].widths[0], h: fine[kind] ?? 16 } : COUNT_BOX[size];
    const id = isPanel(kind) ? kind : crypto.randomUUID();
    put([...base, { id, kind, size, pick: null, ...box, ...freePlace(base, box.w, box.h) }]);
    setGallery(false);
    setEditing(true);
    window.setTimeout(() => grid.current?.querySelector(`[data-widget="${id}"]`)?.scrollIntoView({ block: 'nearest', behavior: still ? 'auto' : 'smooth' }), 90);
  };
  const hands = useRef<Hands>(null!);
  hands.current = { down, tap, keys, take, pull, resize, open, arrange: () => setEditing(true) };
  const asked = list.find((w) => w.id === about) ?? null, bottom = Math.max(0, ...placed.map((b) => b.y + b.h)) * row;
  const spring = still ? { duration: 0 } : MOVE;

  return (
    <>
      <section className="hw" data-editing={editing || undefined} data-testid="home-widgets" aria-label="Home">
        <div className="hw-grid" ref={grid} style={{ height: Math.max(0, bottom - GAP) + (editing ? 2 * cell : 0) }} onPointerDown={(e) => void (bare.current = e.target === e.currentTarget)} onClick={(e) => editing && bare.current && e.target === e.currentTarget && setEditing(false)}>
          {/* While nothing moves, the page draws no lines: they show where things can lie only when it helps. */}
          {editing && wide && <div className="hw-cols" aria-hidden="true" style={{ gap: GAP }}>{Array.from({ length: COLS }, (_, i) => <i key={i} />)}</div>}
          {lift && (() => {
            const b = placed.find((v) => v.id === lift);
            return b && <motion.div className="hw-hole" aria-hidden="true" initial={false} animate={px(b)} transition={spring} />;
          })()}
          <AnimatePresence initial={false}>
            {width > 0 && placed.map((b, i) => (
              <Tile key={b.id} w={b} at={i} box={px(b)} held={lift === b.id} editing={editing} counts={counts} dir={dir} panel={panel} onHeight={onHeight} hands={hands} places={places} />
            ))}
          </AnimatePresence>
        </div>
      </section>

      {editing && createPortal(
        <motion.div className="hw-bar nx-menu" initial={still ? false : { opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} transition={spring} role="toolbar" aria-label="Arrange Home">
          <GlassButton size="sm" onClick={() => setGallery(true)} testId="widget-add"><Plus className="w-4 h-4" /> Add a widget</GlassButton>
          <GlassButton size="sm" variant="primary" onClick={() => setEditing(false)} testId="widget-done">Done</GlassButton>
        </motion.div>,
        document.body
      )}
      <Gallery open={gallery} counts={counts} dir={dir} full={list.length >= 24} missing={(Object.keys(PANELS) as PanelKind[]).filter((k) => !list.some((w) => w.kind === k))} onAdd={add} onClose={() => setGallery(false)} />

      <GlassModal open={asked !== null} title={asked ? `${nameOf(asked)} shows` : ''} onClose={() => setAbout(null)} testId="widget-options" unsaved={false}>
        <ul className="hw-pick">
          {[null, ...comingOf(counts)].map((c) => (
            <li key={c?.id ?? 'auto'}>
              <button
                type="button"
                aria-pressed={(asked?.pick ?? null) === (c?.id ?? null)}
                data-testid={c ? 'widget-pick' : 'widget-pick-auto'}
                onClick={() => {
                  if (asked) put(list.map((v) => (v.id === asked.id ? { ...v, pick: c?.id ?? null } : v)));
                  setAbout(null);
                }}
              >
                {c ? <span><strong>{c.title}</strong><small>{dayText(c)}</small></span> : <><Sparkles size={18} /><span><strong>The next one, by itself</strong><small>When one is over, the one after it takes its place</small></span></>}
                {(asked?.pick ?? null) === (c?.id ?? null) && <Check size={18} />}
              </button>
            </li>
          ))}
        </ul>
      </GlassModal>
    </>
  );
};

/** What there is to add: the countdowns, shown with your own, and the blocks that are not on Home now. */
const Gallery: React.FC<{ open: boolean; counts: Count[]; dir: string; full: boolean; missing: PanelKind[]; onAdd: (k: HomeWidget['kind'], s: Size) => void; onClose: () => void }> = ({ open, counts, dir, full, missing, onAdd, onClose }) => {
  const [kind, setKind] = useState<Kind>('next'), [size, setSize] = useState<Size>('medium');
  const k = kindOf(kind), s = k.sizes.includes(size) ? size : k.first;
  return (
    <GlassModal open={open} title="Widgets" subtitle="Choose one, then put it where you like" onClose={onClose} maxWidth="max-w-2xl" testId="widget-gallery" unsaved={false}>
      <div className="hw-gallery">
        <SegmentedGlassBar<Kind> layoutId="hw-kind" size="sm" ariaLabel="Which widget" value={kind} onChange={(n) => (setKind(n), setSize(kindOf(n).first))} options={KINDS.map((x) => ({ id: x.id, label: x.label, testId: `widget-kind-${x.id}` }))} />
        <div className="hw-stage"><motion.div layout={!isMotionDisabled()} transition={{ type: 'spring', stiffness: 380, damping: 34 }} className="hw-tile" data-kind={kind} data-size={s}><div className="hw-card"><Face key={`${kind}${s}`} kind={kind} size={s} pick={null} counts={counts} dir={dir} /></div></motion.div></div>
        <p>{k.text}</p>
        <footer>
          <SegmentedGlassBar<Size> layoutId="hw-size" size="sm" ariaLabel="Size" value={s} onChange={setSize} options={k.sizes.map((x) => ({ id: x, label: SIZE_NAME[x], testId: `widget-size-${x}` }))} />
          <span />
          <GlassButton variant="primary" disabled={full} onClick={() => onAdd(kind, s)} testId="widget-add-confirm"><Plus className="w-4 h-4" /> Add</GlassButton>
        </footer>
        {missing.length > 0 && (
          <ul className="hw-pick hw-more">
            {missing.map((m) => (
              <li key={m}><button type="button" onClick={() => onAdd(m, 'medium')} data-testid={`widget-panel-${m}`}><span><strong>{PANELS[m].label}</strong><small>{PANELS[m].text}</small></span><Plus size={18} /></button></li>
            ))}
          </ul>
        )}
      </div>
    </GlassModal>
  );
};
