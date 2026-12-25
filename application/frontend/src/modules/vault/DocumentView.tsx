/** Private Vault › DOCUMENTS: one document. Its pages, large and with zoom, and beside them what is written on it. */
import { Busy } from '../../components/sea';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, CalendarClock, ChevronLeft, ChevronRight, CircleAlert, Copy, Download, Eye, EyeOff, FileImage, FlipHorizontal2, ImagePlus, Minus, Pencil, Plus, Replace, RotateCw, Star, Trash2 } from 'lucide-react';
import { ActionMenu, type MenuAction } from '../../components/ActionMenu';
import { GlassButton } from '../../components/GlassUI';
import { isMotionDisabled } from '../../utils/motion';
import { dayOf, expiryOf, kindOf, usePicture, wordFor, type Doc, type Page, type Side } from './docs';
import { LANG } from '../../utils/lang';

const nameOf = (p: Page, i: number) => (p.side === 'front' ? 'Front' : p.side === 'back' ? 'Back' : `Page ${i + 1}`);

const Thumb: React.FC<{ doc: string; page: Page }> = ({ doc, page }) => {
  const { url, wrong } = usePicture(doc, page.id, true);
  return url ? <img src={url} alt="" draggable={false} /> : wrong ? <CircleAlert className="w-4 h-4" /> : <i />;
};

/** One side of what is on the table: the small picture at once, the whole one as soon as it is there. */
const Face: React.FC<{ doc: Doc; page: Page | undefined; at: number; back: boolean; now: boolean; onReady: () => void }> = ({ doc, page, at, back, now, onReady }) => {
  const { url, wrong } = usePicture(doc.id, page?.id, false);
  const small = usePicture(doc.id, page?.id, true);
  const shown = url ?? small.url;
  return (
    <div className="dc-side" data-back={back || undefined} data-now={now || undefined} aria-hidden={!now}>
      {page && (shown ? <img className="dc-sheet" key={page.id} src={shown} alt={now ? `${doc.facts.name}, ${nameOf(page, at)}` : ''} draggable={false} onLoad={onReady} style={{ aspectRatio: `${page.width} / ${page.height}` }} /> : wrong ? <p className="vt-none">{wrong}</p> : <span className="dc-ghost" style={{ aspectRatio: `${page.width} / ${page.height}` }} aria-label="Opening" />)}
      <span className="dc-shine-box" aria-hidden="true"><i className="dc-shine" /></span>
    </div>
  );
};

const MOST = 8;
/** The picture that lies on the table now, once it is really there. */
const leafOf = (stage: HTMLElement | null): HTMLImageElement | null => {
  const i = stage?.querySelector<HTMLImageElement>('.dc-side[data-now] .dc-sheet');
  return i?.complete && i.naturalWidth ? i : null;
};
const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
/** `other`: the side behind this one. `blank`: the empty back of a card that has only a front. `from`: where the card was in the list. */
const Viewer: React.FC<{ doc: Doc; page: Page; at: number; other?: Page; canBlank: boolean; blank: boolean; from: DOMRect | null; busy: boolean; onStep: (by: number) => void; onFlip: () => void; onAddBack: () => void }> = ({ doc, page, at, other, canBlank, blank, from: came, busy, onStep, onFlip, onAddBack }) => {
  const turns = Boolean(other) || canBlank;
  const behind = blank || page.side === 'back';
  // The two sides are both on the table, back to back: only the angle changes. A page that is no side lies on the front.
  const frontPage = page.side === 'back' ? other : page, backPage = page.side === 'back' ? page : other;
  const stage = useRef<HTMLDivElement>(null);
  const view = useRef({ k: 1, x: 0, y: 0 });
  const [k, setK] = useState(1);
  /** Quarter turns: only how it is looked at, the picture stays as it is. */
  const [turn, setTurn] = useState(0);
  const turned = useRef(0);
  turned.current = turn;
  const hold = useRef(new Map<number, { x: number; y: number }>());

  const draw = useCallback((smooth = false) => {
    const el = stage.current, img = el?.querySelector<HTMLElement>('.dc-side[data-now] .dc-sheet');
    if (!el) return;
    const v = view.current;
    // The side behind lies flat, as it was put down.
    for (const x of el.querySelectorAll<HTMLElement>('.dc-side:not([data-now]) .dc-sheet')) x.style.transform = 'none';
    if (!img) {
      setK(v.k);
      return;
    }
    // The page never leaves the window: half of what sticks out is as far as it goes.
    const across = turned.current % 2 !== 0;
    // Its size to the fraction of a point: half a point, eight times as large, was a gap one could see.
    const css = getComputedStyle(img), iw = parseFloat(css.width) || img.offsetWidth, ih = parseFloat(css.height) || img.offsetHeight;
    // On its side it has to fit again.
    const fit = across ? Math.min((el.clientWidth - 44) / ih, (el.clientHeight - 44) / iw) || 1 : 1;
    const w = (across ? ih : iw) * fit, h = (across ? iw : ih) * fit;
    const mx = Math.max(0, (w * v.k - el.clientWidth) / 2), my = Math.max(0, (h * v.k - el.clientHeight) / 2);
    v.x = Math.min(mx, Math.max(-mx, v.x));
    v.y = Math.min(my, Math.max(-my, v.y));
    img.style.transition = smooth && !isMotionDisabled() ? 'transform 260ms var(--e-out)' : 'none';
    img.style.transform = `translate(${v.x}px, ${v.y}px) scale(${v.k * fit}) rotate(${turned.current * 90}deg)`;
    setK(v.k);
  }, []);
  /** Zooms so that the point under the pointer stays where it is. */
  const zoom = useCallback((to: number, cx = 0, cy = 0, smooth = false) => {
    const v = view.current;
    const next = Math.min(MOST, Math.max(1, to));
    v.x = cx - ((cx - v.x) * next) / v.k;
    v.y = cy - ((cy - v.y) * next) / v.k;
    v.k = next;
    draw(smooth);
  }, [draw]);
  useEffect(() => {
    view.current = { k: 1, x: 0, y: 0 };
    turned.current = 0;
    setTurn(0);
    draw();
  }, [page.id, blank, draw]);
  const first = useRef(true);
  useEffect(() => {
    view.current = { k: 1, x: 0, y: 0 };
    draw(true);
  }, [turn, draw]);
  const back = useRef<(() => void) | null>(null);
  /** A picture as large as the page that lies there, on top of it. */
  const paperOf = (img?: HTMLImageElement) => {
    const el = document.createElement('div');
    el.className = 'dc-leaf';
    el.style.cssText = `width:${sheetSize.current.w}px;height:${sheetSize.current.h}px`;
    if (img) {
      img.className = '';
      img.removeAttribute('style');
      el.append(img);
    }
    return el;
  };
  /** t-doc-leaf, t-doc-leaf-back: a page of a book turns on its left edge and shows its empty back; going back it comes over again. */
  const leaf = (way: 1 | -1, img?: HTMLImageElement, under?: HTMLElement) => {
    back.current = null;
    const el = lift.current;
    if (!el || !img) return under?.remove();
    const box = paperOf(), page = paperOf(img), ms = way > 0 ? 640 : 580, ease = 'cubic-bezier(0.45, 0.05, 0.25, 1)';
    page.append(document.createElement('i'), document.createElement('b'));
    page.className = 'dc-leaf-page';
    box.append(page);
    el.append(box);
    const from_ = 'perspective(1900px) rotateY(0deg)', over = 'perspective(1900px) rotateY(-172deg)';
    page.animate([{ transform: way > 0 ? from_ : over }, { transform: way > 0 ? over : from_ }], { duration: ms, easing: ease, fill: 'both', id: way > 0 ? 't-doc-leaf' : 't-doc-leaf-back' });
    page.lastElementChild!.animate([{ opacity: 0 }, { opacity: 0.42, offset: 0.4 }, { opacity: 0 }], { duration: ms, id: 't-doc-leaf-dark' });
    // It fades as a whole, outside of what turns: a see-through page would show its picture from behind.
    moving.current = box.animate(way > 0 ? [{ opacity: 1 }, { opacity: 1, offset: 0.62 }, { opacity: 0 }] : [{ opacity: 0 }, { opacity: 1, offset: 0.3 }, { opacity: 1 }], { duration: ms });
    const away = () => (box.remove(), under?.remove());
    moving.current.onfinish = away;
    moving.current.oncancel = away;
    return undefined;
  };
  // Other pages come in from the side they are on. The turn itself is a transition of the angle (documents.css): pressed
  // again half-way, it goes back from where it is. The card comes a little off the table while it turns.
  const was = useRef({ side: page.side, at, blank });
  const lift = useRef<HTMLDivElement>(null);
  const moving = useRef<Animation | null>(null);
  const flat = was.current.at !== at && !(was.current.side && page.side && was.current.side !== page.side);
  /** Half turns, counted: pressed on its left it turns that way, and never the long way round. */
  const half = useRef(behind ? 1 : 0), side = useRef<1 | -1>(1), turnRef = useRef<HTMLDivElement>(null);
  if ((((half.current % 2) + 2) % 2 === 1) !== behind) half.current = flat ? (behind ? 1 : 0) : half.current + side.current;
  const angle = `rotateY(${half.current * 180}deg)`;
  /** The picture that was on the table: a page that is turned is really this one. */
  const sheet = useRef<HTMLImageElement | null>(null);
  useEffect(() => {
    const b = was.current;
    was.current = { side: page.side, at, blank };
    if (first.current) {
      first.current = false;
      return;
    }
    const el = lift.current;
    if (!el || isMotionDisabled()) return;
    const way = at >= b.at ? 1 : -1, turned = b.blank !== blank || (b.side && page.side && b.side !== page.side);
    moving.current?.cancel();
    const old = sheet.current;
    if (turned) {
      // t-doc-lift: it leaves the table, leans the way it goes, and is put down again. t-doc-shade: its shadow, and t-doc-shine: the light that runs over it.
      const w = side.current;
      moving.current = el.animate([{ transform: 'none' }, { transform: `translate3d(0, -16px, 0) scale(0.93) rotateX(9deg) rotateZ(${w * -1.6}deg)`, offset: 0.42 }, { transform: 'translate3d(0, 2px, 0) scale(1.004)', offset: 0.86 }, { transform: 'none' }], { duration: 760, easing: 'cubic-bezier(0.4, 0, 0.3, 1)', id: 't-doc-lift' });
      stage.current?.querySelector('.dc-shade')?.animate([{ transform: 'none', opacity: 1 }, { transform: 'translateY(26px) scale(0.5, 0.8)', opacity: 0.5, offset: 0.42 }, { transform: 'none', opacity: 1 }], { duration: 760, easing: 'ease-in-out', id: 't-doc-shade' });
      for (const s of el.querySelectorAll('.dc-shine')) s.animate([{ transform: `translateX(${w * -120}%)`, opacity: 0 }, { opacity: 0.9, offset: 0.5 }, { transform: `translateX(${w * 120}%)`, opacity: 0 }], { duration: 760, easing: 'ease-in-out', id: 't-doc-shine' });
    } else if (old && !old.isConnected && old.complete && old.naturalWidth) {
      if (way > 0) leaf(1, old);
      else {
        // Going back, the page that is left stays on the table until the other one covers it.
        const under = paperOf(old);
        el.append(under);
        const done = window.setTimeout(() => under.remove(), 2500);
        back.current = () => { window.clearTimeout(done); leaf(-1, leafOf(stage.current)?.cloneNode() as HTMLImageElement | undefined, under); };
        if (leafOf(stage.current)) back.current();
      }
    } else moving.current = el.animate([{ transform: `translateX(${way * 46}px)`, opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 280, easing: EASE });
    // Only another page does this, not a new order of the same ones.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page.id, blank]);
  // Remembered for the next turn: the picture and how large it lies there.
  const sheetSize = useRef({ w: 0, h: 0 });
  const remember = () => {
    const img = stage.current?.querySelector<HTMLImageElement>('.dc-side[data-now] img.dc-sheet');
    if (!img) return;
    sheet.current = img;
    const w = img.offsetWidth, h = img.offsetHeight;
    if (w) sheetSize.current = { w, h };
    // Its thickness, its shadow and the light on it are as large as it is.
    lift.current?.parentElement?.style.setProperty('--cw', `${w}px`);
    lift.current?.parentElement?.style.setProperty('--ch', `${h}px`);
  };
  // The card that was pressed in the list grows into this one.
  const grown = useRef(false);
  const landed = () => {
    draw();
    if (back.current && leafOf(stage.current)) back.current();
    remember();
    const el = lift.current, img = stage.current?.querySelector<HTMLElement>('.dc-side[data-now] .dc-sheet');
    if (grown.current || !el || !img) return;
    grown.current = true;
    if (!came || isMotionDisabled()) return;
    const r = img.getBoundingClientRect(), s = stage.current!.getBoundingClientRect();
    if (!r.width || !came.width) return;
    const x = came.left + came.width / 2 - (s.left + s.width / 2), y = came.top + came.height / 2 - (s.top + s.height / 2), k = Math.min(came.width / r.width, came.height / r.height);
    moving.current = el.animate([{ transform: `translate3d(${x}px, ${y}px, 0) scale(${k}) rotateX(0deg)` }, { transform: `translate3d(${x * 0.3}px, ${y * 0.3 - 14}px, 0) scale(${k + (1 - k) * 0.74}) rotateX(13deg) rotateY(${x > 0 ? -9 : 9}deg)`, offset: 0.46 }, { transform: 'none' }], { duration: 560, easing: EASE, id: 't-doc-open' });
  };
  const from = (x: number, y: number) => {
    const r = stage.current!.getBoundingClientRect();
    return [x - r.left - r.width / 2, y - r.top - r.height / 2] as const;
  };
  useEffect(() => {
    const el = stage.current;
    if (!el) return undefined;
    // React listens to the wheel passively: the page behind would scroll.
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoom(view.current.k * Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0022)), e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2);
    };
    el.addEventListener('wheel', wheel, { passive: false });
    const ro = new ResizeObserver(() => { draw(); remember(); });
    ro.observe(el);
    return () => {
      el.removeEventListener('wheel', wheel);
      ro.disconnect();
    };
  }, [draw, zoom]);
  const move = (e: React.PointerEvent) => {
    const was = hold.current.get(e.pointerId);
    if (!was) return;
    const other = [...hold.current].find(([id]) => id !== e.pointerId)?.[1];
    if (other) {
      const d0 = Math.hypot(was.x - other.x, was.y - other.y), d1 = Math.hypot(e.clientX - other.x, e.clientY - other.y);
      if (d0 > 0) zoom((view.current.k * d1) / d0, ...from((e.clientX + other.x) / 2, (e.clientY + other.y) / 2));
    } else if (turns && view.current.k === 1 && press.current && !isMotionDisabled()) {
      // t-doc-hand: whole on the table, it turns in the hand.
      const by = e.clientX - press.current.x, el = turnRef.current;
      if (el && (dragged.current || Math.abs(by) > 6)) {
        dragged.current = true;
        moving.current?.cancel();
        el.style.transition = 'none';
        el.style.transform = `rotateY(${half.current * 180 + Math.max(-176, Math.min(176, by * 0.52))}deg)`;
      }
    } else {
      view.current.x += e.clientX - was.x;
      view.current.y += e.clientY - was.y;
      draw();
    }
    hold.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
  };
  /** A press that did not move turns the card over, when it lies whole on the table. */
  const press = useRef<{ x: number; y: number; t: number } | null>(null);
  const dragged = useRef(false);
  const let_ = (e: React.PointerEvent) => {
    hold.current.delete(e.pointerId);
    const p = press.current;
    press.current = null;
    if (dragged.current) {
      dragged.current = false;
      const el = turnRef.current, by = p ? e.clientX - p.x : 0, speed = p ? by / Math.max(40, performance.now() - p.t) : 0;
      if (el) {
        void el.offsetWidth;
        el.style.transition = '';
        el.style.transform = angle;
      }
      // Far enough, or thrown: it goes over. Otherwise it falls back.
      if (e.type === 'pointerup' && (Math.abs(by) > 170 || (Math.abs(speed) > 0.55 && Math.abs(by) > 40))) {
        side.current = by > 0 ? 1 : -1;
        onFlip();
      }
      return;
    }
    if (e.type === 'pointerup' && p && turns && view.current.k === 1 && !(e.target as HTMLElement).closest('button') && Math.hypot(e.clientX - p.x, e.clientY - p.y) < 6 && performance.now() - p.t < 500) {
      side.current = from(e.clientX, 0)[0] < 0 ? -1 : 1;
      onFlip();
    }
  };
  const key = (e: React.KeyboardEvent) => {
    const v = view.current;
    if (e.key === '+' || e.key === '=') zoom(v.k * 1.4, 0, 0, true);
    else if (e.key === '-') zoom(v.k / 1.4, 0, 0, true);
    else if (e.key === '0') zoom(1, 0, 0, true);
    else if (e.key.toLowerCase() === 'r') setTurn((n) => n + 1);
    else if (e.key.toLowerCase() === 'f' || ((e.key === 'Enter' || e.key === ' ') && turns && e.target === e.currentTarget)) onFlip();
    else if (v.k > 1 && e.key.startsWith('Arrow')) {
      v.x += e.key === 'ArrowLeft' ? 60 : e.key === 'ArrowRight' ? -60 : 0;
      v.y += e.key === 'ArrowUp' ? 60 : e.key === 'ArrowDown' ? -60 : 0;
      draw(true);
    } else if (e.key === 'ArrowLeft') onStep(-1);
    else if (e.key === 'ArrowRight') onStep(1);
    else return;
    e.preventDefault();
  };
  const n = doc.pages.length, where = blank ? 'Back' : nameOf(page, at);
  return (
    <div className="dc-stage" data-zoomed={k > 1} data-turns={turns || undefined}>
      <div
        ref={stage}
        className="dc-pan"
        tabIndex={0}
        role="group"
        aria-label={`${where}. ${turns ? 'Enter turns it over. ' : ''}Plus and minus change the size.`}
        data-testid="doc-stage"
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest('button')) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          press.current = hold.current.size ? null : { x: e.clientX, y: e.clientY, t: performance.now() };
          hold.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        }}
        onPointerMove={move}
        onPointerUp={let_}
        onPointerCancel={let_}
        onDoubleClick={(e) => (turns && k === 1 ? undefined : k > 1 ? zoom(1, 0, 0, true) : zoom(2.6, ...from(e.clientX, e.clientY), true))}
        onKeyDown={key}
      >
        <span className="dc-shade" aria-hidden="true" />
        <div ref={lift} className="dc-lift">
          <div ref={turnRef} className="dc-turn" style={turns ? { transform: angle } : undefined} data-over={behind || undefined} data-flat={flat || undefined} data-testid="doc-card-3d">
            {turns && [0, 1, 2].map((n) => <i key={n} className="dc-core" style={{ transform: `translateZ(${(n - 1) * 1.4}px)` }} aria-hidden="true" />)}
            <Face doc={doc} page={frontPage} at={frontPage ? doc.pages.indexOf(frontPage) : 0} back={false} now={!behind} onReady={landed} />
            {(backPage || canBlank) && (backPage ? <Face doc={doc} page={backPage} at={doc.pages.indexOf(backPage)} back now={behind} onReady={landed} /> : (
              <div className="dc-side" data-back data-now={behind || undefined} aria-hidden={!behind}><button type="button" className="dc-missing" style={{ aspectRatio: `${page.width} / ${page.height}` }} tabIndex={behind ? 0 : -1} disabled={busy} onClick={onAddBack} data-testid="doc-add-back"><ImagePlus className="w-7 h-7" strokeWidth={1.5} /><strong>No picture of the back</strong><span>Add it</span></button></div>
            ))}
          </div>
        </div>
      </div>
      <div className="dc-where" role="group" aria-label="What is shown">
        {turns ? (
          <>
            <button type="button" aria-pressed={!behind} onClick={() => behind && onFlip()} data-testid="doc-show-front">Front</button>
            <button type="button" aria-pressed={behind} onClick={() => !behind && onFlip()} data-testid="doc-show-back">Back</button>
          </>
        ) : null}
        {n > (turns ? 2 : 1) && (
          <>
            <button type="button" aria-label="Page before" title="Page before (←)" onClick={() => onStep(-1)}><ChevronLeft size={16} /></button>
            <span aria-hidden="true">{at + 1} of {n}</span>
            <button type="button" aria-label="Next page" title="Next page (→)" onClick={() => onStep(1)} data-testid="doc-next-page"><ChevronRight size={16} /></button>
          </>
        )}
        <output className="sr-only" aria-live="polite">{where}{n > 1 ? `, ${at + 1} of ${n}` : ''}</output>
      </div>
      <div className="dc-zoom">
        <button type="button" aria-label="Turn it" title="Turn it (R)" data-testid="doc-turn" onClick={() => setTurn((n) => n + 1)}><RotateCw size={15} /></button>
        <button type="button" aria-label="Smaller" title="Smaller" disabled={k <= 1} onClick={() => zoom(view.current.k / 1.5, 0, 0, true)}><Minus size={16} /></button>
        <button type="button" aria-label="Fit" title="Fit" onClick={() => zoom(1, 0, 0, true)}>{Math.round(k * 100)}%</button>
        <button type="button" aria-label="Larger" title="Larger" data-testid="doc-zoom-in" disabled={k >= MOST} onClick={() => zoom(view.current.k * 1.5, 0, 0, true)}><Plus size={16} /></button>
      </div>
    </div>
  );
};

export interface PageJobs {
  /** new pages; `back`: what is chosen is the back of the card */
  add: (back?: boolean) => void;
  replace: (page: string) => void;
  arrange: (pages: [string, Side][]) => void;
  remove: (page: Page, name: string) => void;
  exportOne: (page: string | null) => void;
}

export const DocumentView: React.FC<{
  doc: Doc;
  hidden: boolean;
  busy: boolean;
  jobs: PageJobs;
  onBack: () => void;
  onCopy: (text: string, label: string) => void;
  onEdit: () => void;
  onFavorite: () => void;
  onDelete: () => void;
  onCount: () => void;
  /** where its card was in the list */
  from: DOMRect | null;
}> = ({ doc, hidden, busy, jobs, from, onBack, onCopy, onEdit, onFavorite, onDelete, onCount }) => {
  const f = doc.facts;
  const [pick, setPick] = useState(doc.pages[0]?.id ?? '');
  const [open, setOpen] = useState(!hidden);
  const [held, setHeld] = useState<string | null>(null);
  const n = doc.pages.length;
  const before = useRef(doc.pages);
  // A picture put in the place of another stays chosen; one that is removed gives way to its neighbour.
  useEffect(() => {
    const was = before.current.findIndex((p) => p.id === pick);
    before.current = doc.pages;
    if (!doc.pages.some((p) => p.id === pick)) setPick(doc.pages[Math.min(Math.max(0, was), n - 1)]?.id ?? '');
  }, [doc.pages, pick, n]);
  const at = Math.max(0, doc.pages.findIndex((p) => p.id === pick));
  const page = doc.pages[at];
  const expiry = expiryOf(f);
  const other = page?.side ? doc.pages.find((p) => p.side && p.side !== page.side) : undefined;

  // A card that has a front and nothing behind it can be turned over all the same: there the back is asked for.
  const canBlank = Boolean(page) && !other && page.side === 'front' && Boolean(kindOf(f.category).card);
  const [empty, setEmpty] = useState(false);
  const blank = canBlank && empty;
  const choose = (id: string) => (setEmpty(false), setPick(id));
  const flip = () => (other ? choose(other.id) : canBlank && setEmpty((x) => !x));

  const order = (list: Page[]) => jobs.arrange(list.map((p) => [p.id, p.side]));
  const shift = (from: number, to: number) => {
    if (from === to || from < 0 || to < 0 || to >= n) return;
    const l = [...doc.pages];
    l.splice(to, 0, l.splice(from, 1)[0]);
    order(l);
  };
  const side = (s: Side) => order(doc.pages.map((p, i) => (i === at ? { ...p, side: s } : p)));
  const pageMenu: MenuAction[] = page ? [
    ...(page.side !== 'front' ? [{ id: 'front', label: 'This is the front', icon: FileImage, run: () => side('front') }] : []),
    ...(page.side !== 'back' ? [{ id: 'back', label: 'This is the back', icon: FlipHorizontal2, run: () => side('back') }] : []),
    ...(page.side ? [{ id: 'page', label: 'Just a page', icon: FileImage, run: () => side('') }] : []),
    ...(at > 0 ? [{ id: 'left', label: 'Move earlier', icon: ArrowLeft, apart: true, run: () => shift(at, at - 1) }] : []),
    ...(at < n - 1 ? [{ id: 'right', label: 'Move later', icon: ArrowRight, run: () => shift(at, at + 1) }] : []),
    { id: 'replace', label: 'Another picture here', icon: Replace, apart: true, run: () => jobs.replace(page.id) },
    { id: 'export', label: 'Export this page', icon: Download, run: () => jobs.exportOne(page.id) },
    { id: 'remove', label: 'Remove this page', icon: Trash2, danger: true, apart: true, run: () => jobs.remove(page, nameOf(page, at)) },
  ] : [];

  const facts: { label: string; value: string; secret?: boolean }[] = [
    { label: 'Whose', value: f.holder },
    { label: wordFor(f.category, 'first_name'), value: f.first_name },
    { label: wordFor(f.category, 'last_name'), value: f.last_name },
    { label: wordFor(f.category, 'number'), value: f.number, secret: true },
    { label: wordFor(f.category, 'born'), value: f.born ? dayOf(f.born) : '', secret: true },
    { label: wordFor(f.category, 'issuer'), value: f.issuer },
    { label: wordFor(f.category, 'issued'), value: f.issued ? dayOf(f.issued) : '' },
    { label: wordFor(f.category, 'expires'), value: f.expires ? dayOf(f.expires) : '' },
    ...f.fields.map(([label, value]) => ({ label: label || 'Fact', value, secret: true })),
  ].filter((r) => r.value);

  return (
    <article className="dc-view" data-testid="doc-view">
      <header>
        <button type="button" className="nx-icon-btn" onClick={onBack} aria-label="Back to the documents" data-testid="doc-back"><ChevronLeft className="w-5 h-5" /></button>
        <div><h3>{f.name}</h3><p>{f.category}</p></div>
        <button type="button" className="nx-icon-btn" aria-pressed={f.favorite} aria-label={f.favorite ? 'Not a favourite any more' : 'Make it a favourite'} title="Favourite" onClick={onFavorite}><Star className={`w-[18px] h-[18px] ${f.favorite ? 'fill-[var(--tone-amber)] text-[var(--tone-amber)]' : ''}`} /></button>
        <GlassButton size="sm" onClick={onEdit} testId="doc-edit"><Pencil className="w-4 h-4" /> Edit</GlassButton>
        <ActionMenu
          label={`More for ${f.name}`}
          testId="doc-more"
          actions={[
            ...(n ? [{ id: 'export', label: 'Export the pictures', icon: Download, run: () => jobs.exportOne(null) }] : []),
            { id: 'delete', label: 'Delete', icon: Trash2, danger: true, run: onDelete },
          ]}
        />
      </header>
      <div className="dc-both">
        <div className="dc-pages">
          {page ? <Viewer doc={doc} page={page} at={at} other={other} canBlank={canBlank} blank={blank} from={from} busy={busy} onStep={(by) => n > 1 && choose(doc.pages[(at + by + n) % n].id)} onFlip={flip} onAddBack={() => jobs.add(true)} /> : (
            <button type="button" className="dc-none" onClick={() => jobs.add()} disabled={busy}><ImagePlus className="w-7 h-7" strokeWidth={1.5} /><strong>No picture yet</strong><span>Add photos of it, or a PDF.</span></button>
          )}
          {n > 0 && (
            <div className="dc-strip">
              {doc.pages.map((p, i) => (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={i === at}
                  aria-label={nameOf(p, i)}
                  data-held={held === p.id || undefined}
                  data-testid="doc-page"
                  draggable={n > 1}
                  onClick={() => choose(p.id)}
                  onDragStart={(e) => (e.dataTransfer.setData('text/plain', nameOf(p, i)), setHeld(p.id))}
                  onDragEnd={() => setHeld(null)}
                  onDragOver={(e) => held && e.preventDefault()}
                  onDrop={(e) => {
                    if (!held) return;
                    e.preventDefault();
                    shift(doc.pages.findIndex((x) => x.id === held), i);
                    setHeld(null);
                  }}
                >
                  <Thumb doc={doc.id} page={p} />
                  <span>{nameOf(p, i)}</span>
                </button>
              ))}
              <button type="button" onClick={() => jobs.add()} disabled={busy || n >= 40} aria-label="Add pages" title="Add pages" data-testid="doc-add-pages">{busy ? <Busy size={20} /> : <Plus className="w-5 h-5" />}</button>
              {(other || canBlank) && <button type="button" className="nx-icon-btn dc-flip" aria-label="Turn it over" title="Turn it over (F)" data-testid="doc-flip" onClick={flip}><FlipHorizontal2 className="w-4 h-4" /></button>}
              {page && <ActionMenu label={`More for ${nameOf(page, at)}`} actions={pageMenu} testId="doc-page-more" />}
            </div>
          )}
        </div>
        <div className="vt-detail dc-facts">
          {expiry.state !== 'none' && (
            <div className="dc-expiry" data-state={expiry.state}>
              <CalendarClock className="w-5 h-5" />
              <span><strong>{expiry.text}</strong>{doc.count_id && <small>There is a countdown in NX COUNT.</small>}</span>
              <button type="button" className="vt-link" onClick={onCount} data-testid="doc-count">{doc.count_id ? 'Remove it' : 'Add to NX COUNT'}</button>
            </div>
          )}
          {facts.length > 0 && (
            <dl>
              {facts.map((r, i) => (
                <div key={i}>
                  <dt>{r.label}</dt>
                  <dd key={r.secret ? String(open) : 'v'} data-shown={(r.secret && open) || undefined}>{r.secret && !open ? '••••••••' : r.value}</dd>
                  <button type="button" className="nx-icon-btn" aria-label={`Copy: ${r.label}`} title="Copy" onClick={() => onCopy(r.value, r.label)}><Copy className="w-4 h-4" /></button>
                </div>
              ))}
            </dl>
          )}
          {facts.some((r) => r.secret) && <button type="button" className="vt-link justify-self-start" aria-pressed={open} onClick={() => setOpen(!open)} data-testid="doc-reveal">{open ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}{open ? 'Hide the private facts' : 'Show the private facts'}</button>}
          {f.note && <section><h4>Note</h4><p className="vt-notes">{f.note}</p></section>}
          {facts.length === 0 && !f.note && <p className="vt-none">Nothing written yet. <button type="button" className="vt-link" onClick={onEdit}>Write the number and the dates</button></p>}
          <footer>Changed on {new Date(doc.updated_at).toLocaleDateString(LANG, { day: 'numeric', month: 'long', year: 'numeric' })}</footer>
        </div>
      </div>
    </article>
  );
};
