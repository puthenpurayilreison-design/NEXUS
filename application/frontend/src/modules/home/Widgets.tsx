/**
 * Widgets in Home, as on an iPhone. Hold one, and all of them can be moved: drag to another place, pull
 * the corner for another size, minus to take one away, a tap to choose what it shows. With the keyboard:
 * arrows move, S changes the size, Delete takes away. They are kept with the settings of NX COUNT.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, Minus, Plus, Sparkles } from 'lucide-react';
import type { ModuleId } from '../../types/nexus';
import { nexusRpc } from '../../api/client';
import { GlassButton, GlassModal, SegmentedGlassBar } from '../../components/GlassUI';
import { handOff } from '../../utils/handoff';
import { isMotionDisabled } from '../../utils/motion';
import { said, type Notify } from '../files/JobList';
import { COUNTS_CHANGED, dayText, type Count, type HomeWidget, type Prefs, type Shelf } from '../count/model';
import { comingOf, Face, KINDS, type Kind, type Size } from './widgetKinds';

const SIZE_NAME: Record<Size, string> = { small: 'Small', medium: 'Medium', large: 'Large' };
const kindOf = (k: Kind) => KINDS.find((x) => x.id === k)!;

export function useHomeWidgets(notify: Notify) {
  const [shelf, setShelf] = useState<Shelf | null>(null);
  const [gallery, setGallery] = useState(false);
  const prefs = useRef<Prefs | null>(null);
  const load = useCallback(() => {
    nexusRpc<Shelf>('count_list').then((s) => {
      prefs.current = s.prefs;
      setShelf(s);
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
    prefs.current = { ...prefs.current, home };
    setShelf((s) => (s ? { ...s, prefs: { ...s.prefs, home } } : s));
    nexusRpc('count_prefs', { ...prefs.current }).catch((e: unknown) => notify(said(e, 'The widgets could not be kept.'), 'error'));
  }, [notify]);
  return { shelf, save, gallery, setGallery };
}
type Api = ReturnType<typeof useHomeWidgets>;

interface Lift { w: HomeWidget; x: number; y: number; dx: number; dy: number; width: number; height: number; home?: { left: number; top: number } }

export const Widgets: React.FC<{ api: Api; onNavigate: (m: ModuleId) => void }> = ({ api, onNavigate }) => {
  const { shelf, save, gallery, setGallery } = api;
  const [editing, setEditing] = useState(false), [lift, setLift] = useState<Lift | null>(null), [about, setAbout] = useState<string | null>(null);
  const list = shelf?.prefs.home ?? [], order = useRef(list);
  const [own, setOwn] = useState<HomeWidget[] | null>(null);
  const shown = own ?? list;
  order.current = shown;
  const grid = useRef<HTMLDivElement>(null), still = isMotionDisabled(), press = useRef<{ timer: number; x: number; y: number; held: boolean } | null>(null);
  const counts = shelf?.counts ?? [], dir = shelf?.dir ?? '';
  const put = (next: HomeWidget[]) => {
    setOwn(null);
    save(next);
  };

  useEffect(() => {
    if (!editing) return undefined;
    const key = (e: KeyboardEvent) => e.key === 'Escape' && !about && !gallery && setEditing(false);
    const out = (e: PointerEvent) => !(e.target as HTMLElement).closest('.hw, [role="dialog"]') && setEditing(false);
    window.addEventListener('keydown', key);
    window.addEventListener('pointerdown', out);
    return () => {
      window.removeEventListener('keydown', key);
      window.removeEventListener('pointerdown', out);
    };
  }, [editing, about, gallery]);
  useEffect(() => {
    if (!shown.length) setEditing(false);
  }, [shown.length]);

  /** Lifted: a copy follows the hand, and the others make room. */
  const raise = (w: HomeWidget, el: HTMLElement, x: number, y: number) => {
    const r = el.getBoundingClientRect();
    let last = 0, later = 0;
    setLift({ w, x: r.left, y: r.top, dx: x - r.left, dy: y - r.top, width: r.width, height: r.height });
    /** Which place the hand is over. Where the others will lie counts, not where they are on their way. */
    const look = (px: number, py: number) => {
      const g = grid.current;
      if (!g) return;
      const b = g.getBoundingClientRect(), gx = px - b.left, gy = py - b.top;
      const over = [...g.querySelectorAll<HTMLElement>('[data-widget]')].find((t) => gx >= t.offsetLeft && gx <= t.offsetLeft + t.offsetWidth && gy >= t.offsetTop && gy <= t.offsetTop + t.offsetHeight);
      if (!over || over.dataset.widget === w.id) return;
      last = performance.now();
      const now = order.current, next = now.filter((v) => v.id !== w.id), mine = now.find((v) => v.id === w.id);
      if (!mine) return;
      next.splice(now.findIndex((v) => v.id === over.dataset.widget), 0, mine);
      order.current = next;
      setOwn(next);
    };
    const move = (e: PointerEvent) => {
      setLift((l) => l && { ...l, x: e.clientX - l.dx, y: e.clientY - l.dy });
      window.clearTimeout(later);
      const wait = 150 - (performance.now() - last);
      if (wait <= 0) look(e.clientX, e.clientY);
      else later = window.setTimeout(() => look(e.clientX, e.clientY), wait);
    };
    const drop = (e: PointerEvent) => {
      window.clearTimeout(later);
      if (e.type === 'pointerup') look(e.clientX, e.clientY);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', drop);
      window.removeEventListener('pointercancel', drop);
      put(order.current);
      // Once the others lie in their places, it is known where this one goes.
      requestAnimationFrame(() => {
        const g = grid.current, el2 = g?.querySelector<HTMLElement>(`[data-widget="${w.id}"]`), b = g?.getBoundingClientRect();
        setLift((l) => l && { ...l, home: el2 && b ? { left: b.left + el2.offsetLeft, top: b.top + el2.offsetTop } : { left: l.x, top: l.y } });
      });
      window.setTimeout(() => setLift(null), still ? 0 : 280);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', drop);
    window.addEventListener('pointercancel', drop);
  };
  const down = (w: HomeWidget) => (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('[data-hw-do]')) return;
    const el = e.currentTarget, x = e.clientX, y = e.clientY, p = { timer: 0, x, y, held: false };
    press.current = p;
    const go = () => {
      window.clearTimeout(p.timer);
      p.held = true;
      setEditing(true);
      raise(w, el, x, y);
    };
    p.timer = window.setTimeout(go, 460);
    const watch = (m: PointerEvent) => {
      if (Math.hypot(m.clientX - x, m.clientY - y) < 6 || p.held) return;
      // While they can be moved a drag begins at once; before, only holding still begins it.
      if (editing) go();
      else window.clearTimeout(p.timer);
      stop();
    };
    const stop = () => {
      window.removeEventListener('pointermove', watch);
      window.removeEventListener('pointerup', end);
    };
    const end = () => {
      window.clearTimeout(p.timer);
      stop();
    };
    window.addEventListener('pointermove', watch);
    window.addEventListener('pointerup', end);
  };
  const open = (c: Count) => {
    handOff({ module: 'count', intent: `show:${c.id}` });
    onNavigate('count');
  };
  const tap = (w: HomeWidget) => (e: React.MouseEvent<HTMLElement>) => {
    if (press.current?.held) {
      press.current = null;
      return;
    }
    if (editing) {
      if (kindOf(w.kind).picks) setAbout(w.id);
      return;
    }
    const id = (e.currentTarget as HTMLElement).querySelector<HTMLElement>('[data-hw-count]:last-of-type')?.dataset.hwCount, c = counts.find((x) => x.id === id);
    if (c && w.kind !== 'list') open(c);
    else onNavigate('count');
  };
  const resize = (w: HomeWidget, size?: Size) => {
    const all = kindOf(w.kind).sizes, next = size ?? all[(all.indexOf(w.size) + 1) % all.length];
    if (next !== w.size && all.includes(next)) put(order.current.map((v) => (v.id === w.id ? { ...v, size: next } : v)));
  };
  /** The corner: a pull chooses the size, a tap the next one. */
  const pull = (w: HomeWidget) => (e: React.PointerEvent<HTMLElement>) => {
    e.stopPropagation();
    const x = e.clientX, y = e.clientY;
    const end = (u: PointerEvent) => {
      window.removeEventListener('pointerup', end);
      const mx = u.clientX - x, my = u.clientY - y;
      if (Math.hypot(mx, my) < 14) return resize(w);
      const all = kindOf(w.kind).sizes, at = all.indexOf(w.size);
      return resize(w, all[Math.max(0, Math.min(all.length - 1, at + Math.sign(mx + my) * (Math.hypot(mx, my) > 260 ? 2 : 1)))]);
    };
    window.addEventListener('pointerup', end);
  };
  const keys = (w: HomeWidget) => (e: React.KeyboardEvent) => {
    const at = shown.findIndex((v) => v.id === w.id), step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      e.currentTarget.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    } else if (editing && step && shown[at + step]) {
      e.preventDefault();
      const next = [...shown];
      [next[at], next[at + step]] = [next[at + step], next[at]];
      put(next);
    } else if (editing && e.key.toLowerCase() === 's') resize(w);
    else if (editing && e.key === 'Delete') put(shown.filter((v) => v.id !== w.id));
  };
  const add = (kind: Kind, size: Size) => {
    put([...shown, { id: crypto.randomUUID(), kind, size, pick: null }]);
    setGallery(false);
    requestAnimationFrame(() => window.setTimeout(() => grid.current?.lastElementChild?.scrollIntoView({ block: 'nearest', behavior: still ? 'auto' : 'smooth' }), 60));
  };
  const asked = shown.find((w) => w.id === about) ?? null, spring = still ? { duration: 0 } : { type: 'spring' as const, stiffness: 420, damping: 36 };

  return (
    <>
      {shelf && shown.length > 0 && (
        <section className="hw" data-editing={editing || undefined} data-testid="home-widgets" aria-label="Widgets">
          <div className="hw-grid" ref={grid}>
            <AnimatePresence initial={false}>
              {shown.map((w, i) => (
                <motion.article
                  key={w.id}
                  layout={!still}
                  transition={spring}
                  initial={still ? false : { opacity: 0, scale: 0.7 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={still ? undefined : { opacity: 0, scale: 0.5, transition: { duration: 0.18 } }}
                  className="hw-tile"
                  data-widget={w.id}
                  data-kind={w.kind}
                  data-size={w.size}
                  data-lifted={lift?.w.id === w.id || undefined}
                  data-testid={`home-widget-${w.kind}`}
                >
                  <div
                    className="hw-body"
                    style={{ '--turn': i % 2 ? 1 : -1, '--late': `${(i % 5) * -0.07}s` } as React.CSSProperties}
                    role="button"
                    tabIndex={0}
                    aria-label={`${kindOf(w.kind).label} widget${editing ? ', arrows move it, S changes its size, Delete takes it away' : ''}`}
                    onPointerDown={down(w)}
                    onClick={tap(w)}
                    onKeyDown={keys(w)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setEditing(true);
                    }}
                  >
                    <div className="hw-card"><Face kind={w.kind} size={w.size} pick={w.pick} counts={counts} dir={dir} onOpen={editing ? undefined : open} /></div>
                    {editing && (
                      <>
                        <button type="button" data-hw-do className="hw-minus" aria-label="Take it away" data-testid="widget-remove" onClick={(e) => { e.stopPropagation(); put(shown.filter((v) => v.id !== w.id)); }}><Minus size={16} strokeWidth={2.6} /></button>
                        <button type="button" data-hw-do className="hw-corner" aria-label={`Size: ${SIZE_NAME[w.size]}`} title="Pull or tap for another size" data-testid="widget-size" onPointerDown={pull(w)} onClick={(e) => { e.stopPropagation(); if (e.detail === 0) resize(w); }} />
                      </>
                    )}
                  </div>
                </motion.article>
              ))}
            </AnimatePresence>
          </div>
          {editing && (
            <motion.footer initial={still ? false : { opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }}>
              <GlassButton size="sm" onClick={() => setGallery(true)} testId="widget-add"><Plus className="w-4 h-4" /> Add a widget</GlassButton>
              <GlassButton size="sm" variant="primary" onClick={() => setEditing(false)} testId="widget-done">Done</GlassButton>
            </motion.footer>
          )}
        </section>
      )}

      {lift && createPortal(
        <motion.div
          className="hw-lift"
          data-kind={lift.w.kind}
          data-size={lift.w.size}
          style={{ width: lift.width, height: lift.height }}
          initial={{ x: lift.x, y: lift.y, scale: 1 }}
          animate={lift.home ? { x: lift.home.left, y: lift.home.top, scale: 1 } : { x: lift.x, y: lift.y, scale: 1.06 }}
          transition={lift.home ? { type: 'spring', stiffness: 480, damping: 38 } : { x: { duration: 0 }, y: { duration: 0 }, scale: { duration: still ? 0 : 0.18 } }}
        >
          <div className="hw-card"><Face kind={lift.w.kind} size={lift.w.size} pick={lift.w.pick} counts={counts} dir={dir} /></div>
        </motion.div>,
        document.body
      )}

      <Gallery open={gallery} counts={counts} dir={dir} full={shown.length >= 12} onAdd={add} onClose={() => setGallery(false)} onArrange={shown.length ? () => (setGallery(false), setEditing(true)) : undefined} />

      <GlassModal open={asked !== null} title={asked ? `${kindOf(asked.kind).label} shows` : ''} onClose={() => setAbout(null)} testId="widget-options" unsaved={false}>
        <ul className="hw-pick">
          {[null, ...comingOf(counts)].map((c) => (
            <li key={c?.id ?? 'auto'}>
              <button
                type="button"
                aria-pressed={(asked?.pick ?? null) === (c?.id ?? null)}
                data-cat={c?.category}
                data-testid={c ? 'widget-pick' : 'widget-pick-auto'}
                onClick={() => {
                  if (asked) put(shown.map((v) => (v.id === asked.id ? { ...v, pick: c?.id ?? null } : v)));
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

/** What there is to add, shown with your own countdowns. */
const Gallery: React.FC<{ open: boolean; counts: Count[]; dir: string; full: boolean; onAdd: (k: Kind, s: Size) => void; onClose: () => void; onArrange?: () => void }> = ({ open, counts, dir, full, onAdd, onClose, onArrange }) => {
  const [kind, setKind] = useState<Kind>('next'), [size, setSize] = useState<Size>('medium');
  const k = kindOf(kind), s = k.sizes.includes(size) ? size : k.first;
  return (
    <GlassModal open={open} title="Widgets" subtitle="For Home, from NX COUNT" onClose={onClose} maxWidth="max-w-2xl" testId="widget-gallery" unsaved={false}>
      <div className="hw-gallery">
        <SegmentedGlassBar<Kind> layoutId="hw-kind" size="sm" ariaLabel="Which widget" value={kind} onChange={(n) => (setKind(n), setSize(kindOf(n).first))} options={KINDS.map((x) => ({ id: x.id, label: x.label, testId: `widget-kind-${x.id}` }))} />
        <div className="hw-stage"><motion.div layout={!isMotionDisabled()} transition={{ type: 'spring', stiffness: 380, damping: 34 }} className="hw-tile" data-kind={kind} data-size={s}><div className="hw-card"><Face key={`${kind}${s}`} kind={kind} size={s} pick={null} counts={counts} dir={dir} /></div></motion.div></div>
        <p>{k.text}</p>
        <footer>
          <SegmentedGlassBar<Size> layoutId="hw-size" size="sm" ariaLabel="Size" value={s} onChange={setSize} options={k.sizes.map((x) => ({ id: x, label: SIZE_NAME[x], testId: `widget-size-${x}` }))} />
          <span />
          {onArrange && <GlassButton variant="ghost" onClick={onArrange} testId="widget-arrange">Move the ones I have</GlassButton>}
          <GlassButton variant="primary" disabled={full} onClick={() => onAdd(kind, s)} testId="widget-add-confirm"><Plus className="w-4 h-4" /> Add</GlassButton>
        </footer>
      </div>
    </GlassModal>
  );
};
