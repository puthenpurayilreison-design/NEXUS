/** Private Vault › DOCUMENTS: one document. Its pages, large and with zoom, and beside them what is written on it. */
import { Busy } from '../../components/sea';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, CalendarClock, ChevronLeft, CircleAlert, Copy, Download, Eye, EyeOff, FileImage, FlipHorizontal2, ImagePlus, Minus, Pencil, Plus, Replace, RotateCw, Star, Trash2 } from 'lucide-react';
import { ActionMenu, type MenuAction } from '../../components/ActionMenu';
import { GlassButton } from '../../components/GlassUI';
import { isMotionDisabled } from '../../utils/motion';
import { dayOf, expiryOf, usePicture, type Doc, type Page, type Side } from './docs';
import { LANG } from '../../utils/lang';

const nameOf = (p: Page, i: number) => (p.side === 'front' ? 'Front' : p.side === 'back' ? 'Back' : `Page ${i + 1}`);

const Thumb: React.FC<{ doc: string; page: Page }> = ({ doc, page }) => {
  const { url, wrong } = usePicture(doc, page.id, true);
  return url ? <img src={url} alt="" draggable={false} /> : wrong ? <CircleAlert className="w-4 h-4" /> : <i />;
};

const MOST = 8;
const Viewer: React.FC<{ doc: Doc; page: Page; at: number; onStep: (by: number) => void; onFlip: () => void }> = ({ doc, page, at, onStep, onFlip }) => {
  const { url, wrong } = usePicture(doc.id, page.id, false);
  const small = usePicture(doc.id, page.id, true);
  const stage = useRef<HTMLDivElement>(null);
  const view = useRef({ k: 1, x: 0, y: 0 });
  const [k, setK] = useState(1);
  /** Quarter turns: only how it is looked at, the picture stays as it is. */
  const [turn, setTurn] = useState(0);
  const turned = useRef(0);
  turned.current = turn;
  const hold = useRef(new Map<number, { x: number; y: number }>());

  const draw = useCallback((smooth = false) => {
    const el = stage.current, img = el?.querySelector<HTMLElement>('.dc-sheet');
    if (!el || !img) return;
    const v = view.current;
    // The page never leaves the window: half of what sticks out is as far as it goes.
    const across = turned.current % 2 !== 0;
    // On its side it has to fit again.
    const fit = across ? Math.min((el.clientWidth - 44) / img.offsetHeight, (el.clientHeight - 44) / img.offsetWidth) || 1 : 1;
    const w = (across ? img.offsetHeight : img.offsetWidth) * fit, h = (across ? img.offsetWidth : img.offsetHeight) * fit;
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
  }, [page.id, draw]);
  const first = useRef(true);
  useEffect(() => {
    view.current = { k: 1, x: 0, y: 0 };
    draw(true);
  }, [turn, draw]);
  // A card turns over between its two sides; other pages come in from the side they are on.
  const was = useRef({ side: page.side, at });
  useEffect(() => {
    const b = was.current;
    was.current = { side: page.side, at };
    if (first.current) {
      first.current = false;
      return;
    }
    const el = stage.current?.querySelector('.dc-turn');
    if (!el || isMotionDisabled()) return;
    const way = at >= b.at ? 1 : -1;
    if (b.side && page.side && b.side !== page.side) el.animate([{ transform: `rotateY(${way * -88}deg) scale(0.94)` }, { transform: 'none' }], { duration: 460, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
    else el.animate([{ transform: `translateX(${way * 46}px)`, opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 260, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
    // Only another page does this, not a new order of the same ones.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page.id]);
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
    const ro = new ResizeObserver(() => draw());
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
    } else {
      view.current.x += e.clientX - was.x;
      view.current.y += e.clientY - was.y;
      draw();
    }
    hold.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
  };
  const let_ = (e: React.PointerEvent) => hold.current.delete(e.pointerId);
  const key = (e: React.KeyboardEvent) => {
    const v = view.current;
    if (e.key === '+' || e.key === '=') zoom(v.k * 1.4, 0, 0, true);
    else if (e.key === '-') zoom(v.k / 1.4, 0, 0, true);
    else if (e.key === '0') zoom(1, 0, 0, true);
    else if (e.key.toLowerCase() === 'r') setTurn((n) => n + 1);
    else if (e.key.toLowerCase() === 'f') onFlip();
    else if (v.k > 1 && e.key.startsWith('Arrow')) {
      v.x += e.key === 'ArrowLeft' ? 60 : e.key === 'ArrowRight' ? -60 : 0;
      v.y += e.key === 'ArrowUp' ? 60 : e.key === 'ArrowDown' ? -60 : 0;
      draw(true);
    } else if (e.key === 'ArrowLeft') onStep(-1);
    else if (e.key === 'ArrowRight') onStep(1);
    else return;
    e.preventDefault();
  };
  const shown = url ?? small.url;
  return (
    <div className="dc-stage" data-zoomed={k > 1}>
      <div
        ref={stage}
        className="dc-pan"
        tabIndex={0}
        role="group"
        aria-label={`${nameOf(page, at)}. Plus and minus change the size.`}
        data-testid="doc-stage"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          hold.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        }}
        onPointerMove={move}
        onPointerUp={let_}
        onPointerCancel={let_}
        onDoubleClick={(e) => (k > 1 ? zoom(1, 0, 0, true) : zoom(2.6, ...from(e.clientX, e.clientY), true))}
        onKeyDown={key}
      >
        <div className="dc-turn">{shown ? <img className="dc-sheet" key={page.id} src={shown} alt={`${doc.facts.name}, ${nameOf(page, at)}`} draggable={false} onLoad={() => draw()} style={{ aspectRatio: `${page.width} / ${page.height}` }} /> : wrong ? <p className="vt-none">{wrong}</p> : <Busy size={24} />}</div>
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
  add: () => void;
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
}> = ({ doc, hidden, busy, jobs, onBack, onCopy, onEdit, onFavorite, onDelete, onCount }) => {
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
    { label: 'First name', value: f.first_name },
    { label: 'Last name', value: f.last_name },
    { label: 'Number', value: f.number, secret: true },
    { label: 'Born', value: f.born ? dayOf(f.born) : '', secret: true },
    { label: 'Issued by', value: f.issuer },
    { label: 'Issued', value: f.issued ? dayOf(f.issued) : '' },
    { label: 'Expires', value: f.expires ? dayOf(f.expires) : '' },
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
          {page ? <Viewer doc={doc} page={page} at={at} onStep={(by) => setPick(doc.pages[(at + by + n) % n].id)} onFlip={() => other && setPick(other.id)} /> : (
            <button type="button" className="dc-none" onClick={jobs.add} disabled={busy}><ImagePlus className="w-7 h-7" strokeWidth={1.5} /><strong>No picture yet</strong><span>Add photos of it, or a PDF.</span></button>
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
                  onClick={() => setPick(p.id)}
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
              <button type="button" onClick={jobs.add} disabled={busy || n >= 40} aria-label="Add pages" title="Add pages" data-testid="doc-add-pages">{busy ? <Busy size={20} /> : <Plus className="w-5 h-5" />}</button>
              {other && <button type="button" className="nx-icon-btn dc-flip" aria-label="Turn it over" title="Turn it over (F)" data-testid="doc-flip" onClick={() => setPick(other.id)}><FlipHorizontal2 className="w-4 h-4" /></button>}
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
                  <dd>{r.secret && !open ? '••••••••' : r.value}</dd>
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
