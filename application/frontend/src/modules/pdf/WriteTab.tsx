/** PDF Studio, Sign and write: fill in a form, write anywhere, tick, sign, mark and cover, and save it as a new PDF. */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CalendarDays, Check, ChevronLeft, ChevronRight, Circle, Copy, Highlighter, ImagePlus, Layers, Minus, MousePointer2, PenLine, Plus, Redo2, Signature, Square, Trash2, Type, Undo2, X } from 'lucide-react';
import { nexusRpc, stageWorkspaceFile } from '../../api/client';
import { GlassButton } from '../../components/GlassUI';
import { SwitchRow } from '../../components/Rows';
import { AddMore, DropCard } from '../files/DropCard';
import { said } from '../files/JobList';
import { openable, PICTURES } from '../../utils/upright';
import { isPdf, openPdf, pagesSaid, type PdfDoc } from './doc';
import { Paper } from './PageGrid';
import { ResultBar, type Made } from './ResultBar';
import { InkScene } from './InkScene';
import type { TabProps } from './types';
import { CROSS, dOf, ellipse, ink, sizeOf, TICK, trimmed, type Point, type Seg } from './write/ink';
import { boxOf, cover, FACE, forEngine, LEAD, newId, type Item, type Shape, type Words } from './write/model';
import { PageCanvas } from './write/PageCanvas';
import { SignPad, type Sign } from './write/SignPad';
import '../../styles/pdf-write.css';

interface Field { id: string; page: number; x: number; y: number; w: number; h: number; name: string; label: string; kind: 'text' | 'check' | 'radio' | 'choice' | 'sign'; value: string; options: [string, string][]; group: string; lines: boolean; most: number | null; comb: boolean; locked: boolean; size: number }
type Tool = 'pick' | 'text' | 'tick' | 'cross' | 'circle' | 'pen' | 'marker' | 'cover';
interface Desk { doc: PdfDoc | null; fields: Field[]; sealed: boolean; items: Item[]; past: Item[][]; next: Item[][]; values: Record<string, string>; n: number; open: boolean }
const EMPTY: Desk = { doc: null, fields: [], sealed: false, items: [], past: [], next: [], values: {}, n: 1, open: false };
/** What is on the desk stays there while other tools are open. */
let kept: Desk = EMPTY;

const COLOURS = ['#101828', '#1d4ed8', '#b91c1c', '#15803d'];
const NAMES: Record<string, string> = { '#101828': 'Black', '#1d4ed8': 'Blue', '#b91c1c': 'Red', '#15803d': 'Green' };
const TOOLS: { id: Tool; label: string; hint: string; icon: React.FC<{ size?: number }> }[] = [
  { id: 'pick', label: 'Move', hint: 'Move and change what you have put on the page', icon: MousePointer2 },
  { id: 'text', label: 'Text', hint: 'Click where you want to write', icon: Type },
  { id: 'tick', label: 'Tick', hint: 'Click in the box to tick', icon: Check },
  { id: 'cross', label: 'Cross', hint: 'Click in the box to cross', icon: X },
  { id: 'circle', label: 'Circle', hint: 'Drag around what you choose', icon: Circle },
  { id: 'pen', label: 'Pen', hint: 'Draw by hand', icon: PenLine },
  { id: 'marker', label: 'Highlight', hint: 'Drag over the words', icon: Highlighter },
  { id: 'cover', label: 'Cover', hint: 'Drag over what should not be seen', icon: Square },
];

export const WriteTab: React.FC<TabProps> = ({ active, incoming, over, look, onMade, notify }) => {
  const [desk, setDeskNow] = useState<Desk>(kept);
  const setDesk = useCallback((f: (d: Desk) => Desk) => setDeskNow((d) => (kept = f(d))), []);
  const { doc, items, values, fields, n } = desk;
  const [tool, setTool] = useState<Tool>('pick'), [colour, setColour] = useState(COLOURS[0]), [size, setSize] = useState(12);
  const [on, setOn] = useState<number | null>(null), [typing, setTyping] = useState<number | null>(null);
  const [zoom, setZoom] = useState<number | null>(null), [room, setRoom] = useState(700);
  const [reading, setReading] = useState(''), [busy, setBusy] = useState(false), [made, setMade] = useState<Made | null>(null), [signing, setSigning] = useState(false);
  const view = useRef<HTMLDivElement>(null), page = useRef<HTMLDivElement>(null), wet = useRef<SVGPathElement>(null), picture = useRef<HTMLInputElement>(null);

  /** Every change to what lies on the pages can be taken back. */
  const change = useCallback((f: (l: Item[]) => Item[]) => { setMade(null); setDesk((d) => { const next = f(d.items); return next === d.items ? d : { ...d, items: next, past: [...d.past.slice(-99), d.items], next: [] }; }); }, [setDesk]);
  const undo = useCallback(() => { setOn(null); setTyping(null); setDesk((d) => (d.past.length ? { ...d, items: d.past[d.past.length - 1], past: d.past.slice(0, -1), next: [d.items, ...d.next] } : d)); }, [setDesk]);
  const redo = useCallback(() => { setOn(null); setTyping(null); setDesk((d) => (d.next.length ? { ...d, items: d.next[0], next: d.next.slice(1), past: [...d.past, d.items] } : d)); }, [setDesk]);
  /** Of a text one is writing the whole writing is one step, not every letter. */
  const writing = useRef<{ id: number; fresh: boolean } | null>(null);
  const write = useCallback((id: number, text: string) => { setMade(null); setDesk((d) => { const first = writing.current?.id !== id; if (first) writing.current = { id, fresh: false }; return { ...d, items: d.items.map((x) => (x.id === id ? ({ ...x, text } as Words) : x)), ...(first ? { past: [...d.past.slice(-99), d.items], next: [] } : {}) }; }); }, [setDesk]);
  const written = useCallback((id: number) => {
    const fresh = writing.current?.id === id && writing.current.fresh;
    writing.current = null;
    setTyping((x) => (x === id ? null : x));
    setDesk((d) => { const t = d.items.find((x) => x.id === id); return t?.kind === 'text' && !t.text.trim() ? { ...d, items: d.items.filter((x) => x.id !== id), past: fresh ? d.past.slice(0, -1) : d.past } : d; });
  }, [setDesk]);
  const patch = useCallback((id: number, p: Partial<Item>) => change((l) => l.map((i) => (i.id === id ? ({ ...i, ...p } as Item) : i))), [change]);

  const turn = useRef(0);
  const take = useCallback((files: File[]) => {
    const file = files.find(isPdf);
    if (!file) { if (files.length) notify('Only a PDF file fits here.', 'error'); return; }
    const mine = (turn.current += 1), late = () => mine !== turn.current;
    setReading(file.name);
    openPdf(file)
      .then(async (d) => {
        const f = await nexusRpc<{ fields: Field[]; sealed: boolean }>('pdf_fields', { source_path: d.path }).catch(() => ({ fields: [], sealed: false }));
        if (late()) return d.art.close(); // another PDF was given meanwhile
        kept.doc?.art.close();
        setDesk(() => ({ ...EMPTY, doc: d, fields: f.fields, sealed: f.sealed, values: Object.fromEntries(f.fields.map((x) => [x.id, x.value])) }));
        setOn(null); setMade(null); setTool('pick'); setZoom(null);
        return undefined;
      })
      .catch((e: unknown) => { if (!late()) notify(said(e, 'This PDF could not be read.'), 'error'); })
      .finally(() => { if (!late()) setReading(''); });
  }, [notify, setDesk]);
  useEffect(() => { if (incoming) take(incoming.files); }, [incoming, take]);

  // As wide as there is room for it.
  useEffect(() => {
    const el = view.current;
    if (!el || !active) return undefined;
    const ro = new ResizeObserver(() => setRoom(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, [active, doc]);
  const info = doc?.info.pages[n - 1], side = info ? info.rotation_deg % 180 !== 0 : false;
  const pw = info ? (side ? info.height_pt : info.width_pt) : 595, ph = info ? (side ? info.width_pt : info.height_pt) : 842;
  const fit = Math.max(0.3, Math.min(1.7, (room - 34) / pw)), k = zoom ?? fit;
  const mine = useMemo(() => items.filter((i) => i.page === n), [items, n]), chosen = items.find((i) => i.id === on) ?? null;
  const go = useCallback((to: number) => { setOn(null); setTyping(null); setDesk((d) => ({ ...d, n: Math.max(1, Math.min(d.doc?.info.page_count ?? 1, to)) })); view.current?.scrollTo({ top: 0 }); }, [setDesk]);

  /** Where a new thing goes: in the middle of what is seen of the page. */
  const middle = (w: number, h: number) => {
    const v = view.current?.getBoundingClientRect(), p = page.current?.getBoundingClientRect();
    const y = v && p ? (Math.max(v.top, p.top) + Math.min(v.bottom, p.bottom, window.innerHeight)) / 2 - p.top : (ph * k) / 2;
    return { x: Math.max(4, (pw - w) / 2), y: Math.max(4, Math.min(ph - h - 4, y / k - h / 2)) };
  };
  const put = (i: Item) => { change((l) => [...l, i]); setOn(i.id); };
  const place = async (s: Sign) => {
    setSigning(false);
    // A line for the signature that is still empty is where it belongs.
    const line = fields.find((f) => f.kind === 'sign' && f.page === n && !items.some((i) => i.page === n && Math.abs(i.x - f.x) < f.w && Math.abs(i.y - f.y) < f.h * 2));
    const w = line ? Math.min(line.w - 4, ((line.h - 2) * s.w) / s.h) : Math.min(150, pw * 0.34), h = (w * s.h) / s.w, at = line ? { x: line.x + (line.w - w) / 2, y: line.y + (line.h - h) / 2 } : middle(w, h);
    setTool('pick');
    if (s.segs) { put({ id: newId(), page: n, kind: 'shape', ...at, w, h, ow: s.w, oh: s.h, segs: s.segs, line: 0, colour: s.colour, opacity: 1, sign: true }); return; }
    try {
      const bin = atob(s.url!.split(',')[1]), file = new File([Uint8Array.from(bin, (c) => c.charCodeAt(0))], 'signature.png', { type: 'image/png' });
      put({ id: newId(), page: n, kind: 'picture', ...at, w, h, url: s.url!, path: (await stageWorkspaceFile(file)).staged_path, sign: true });
    } catch (e) { notify(said(e, 'The signature could not be put on the page.'), 'error'); }
  };
  const addPicture = async (given: File | undefined) => {
    if (!given) return;
    try {
      const f = await openable(given);
      const [up, url] = await Promise.all([stageWorkspaceFile(f), new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => no(new Error('This picture could not be read.')); r.readAsDataURL(f); })]);
      const img = new Image();
      img.src = url;
      await img.decode();
      const w = Math.min(pw * 0.4, img.naturalWidth * 0.75), h = (w * img.naturalHeight) / img.naturalWidth;
      setTool('pick');
      put({ id: newId(), page: n, kind: 'picture', ...middle(w, h), w, h, url, path: up.staged_path });
    } catch (e) { notify(said(e, 'This picture could not be used.'), 'error'); }
  };
  const today = () => { const t = new Date().toLocaleDateString(undefined, { day: '2-digit', month: '2-digit', year: 'numeric' }), b = { text: t, size, bold: false }; setTool('pick'); put({ id: newId(), page: n, kind: 'text', ...middle(70, size), colour, ...b }); };

  /* ---- the hand on the page ---- */
  const at = (e: { clientX: number; clientY: number }) => { const b = page.current!.getBoundingClientRect(); return { x: (e.clientX - b.left) / k, y: (e.clientY - b.top) / k }; };
  const draw = useRef<{ from: { x: number; y: number }; line: Point[] } | null>(null);
  const shapeOf = (from: { x: number; y: number }, to: { x: number; y: number }): Omit<Shape, 'id' | 'page'> | null => {
    const x = Math.min(from.x, to.x), y = Math.min(from.y, to.y), w = Math.abs(from.x - to.x), h = Math.abs(from.y - to.y);
    if (tool === 'marker') {
      // Along the words: nearly straight becomes straight.
      const flat = h < Math.max(9, w * 0.18), b = flat ? { y0: from.y, y1: from.y } : { y0: from.y, y1: to.y };
      if (w + h < 4) return null;
      const segs: Seg[] = [['M', from.x - x, b.y0 - Math.min(b.y0, b.y1)], ['L', to.x - x, b.y1 - Math.min(b.y0, b.y1)]], own = { w: w || 1, h: Math.abs(b.y1 - b.y0) || 1 };
      return { kind: 'shape', x, y: Math.min(b.y0, b.y1), ...own, ow: own.w, oh: own.h, segs, line: 13, colour: '#ffe14d', opacity: 0.75, marker: true, keep: true };
    }
    if (w < 3 || h < 3) return null;
    if (tool === 'circle') return { kind: 'shape', x, y, w, h, ow: w, oh: h, segs: ellipse(w, h), line: 1.6, colour, opacity: 1, keep: true };
    return { kind: 'shape', x, y, w, h, ...cover(w, h), line: 0, colour: '#ffffff', opacity: 1 };
  };
  const down = (e: React.PointerEvent) => {
    if (e.button || !page.current) return;
    if ((e.target as Element).closest('.pw-item, .pw-field, button')) return;
    setTyping(null);
    if (tool === 'pick') { setOn(null); return; }
    e.preventDefault();
    (document.activeElement as HTMLElement | null)?.blur?.();
    const p = at(e);
    if (tool === 'text') { const id = newId(); change((l) => [...l, { id, page: n, kind: 'text', x: p.x - 1, y: p.y - size * 0.62, text: '', size, colour, bold: false }]); writing.current = { id, fresh: true }; setOn(id); setTyping(id); setTool('pick'); return; }
    if (tool === 'tick' || tool === 'cross') { const s = Math.max(8, size * 1.05); change((l) => [...l, { id: newId(), page: n, kind: 'shape', x: p.x - s / 2, y: p.y - s / 2, w: s, h: s, ow: 1, oh: 1, segs: tool === 'tick' ? TICK : CROSS, line: 0.13, colour, opacity: 1 }]); setOn(null); return; }
    page.current.setPointerCapture(e.pointerId);
    draw.current = { from: p, line: [{ ...p, p: e.pointerType === 'pen' ? e.pressure : 0.5 }] };
  };
  const move = (e: React.PointerEvent) => {
    const d = draw.current;
    if (!d || !wet.current) return;
    if (tool === 'pen') {
      const all = e.nativeEvent.getCoalescedEvents?.() ?? [];
      for (const x of all.length ? all : [e.nativeEvent]) d.line.push({ ...at(x), p: x.pointerType === 'pen' ? x.pressure : 0.5 });
      wet.current.setAttribute('d', dOf(ink(d.line, 2)));
      wet.current.setAttribute('style', `fill:${colour};stroke:none`);
      return;
    }
    const s = shapeOf(d.from, at(e));
    wet.current.setAttribute('d', s ? dOf(s.segs.map(([c, ...v]) => [c, ...v.map((q, i) => q + (i % 2 ? s.y : s.x))] as Seg)) : '');
    if (s) wet.current.setAttribute('style', s.line ? `fill:none;stroke:${s.colour};stroke-width:${s.line};opacity:${s.opacity}` : `fill:${s.colour};stroke:rgba(80,100,140,.5);stroke-width:.6`);
  };
  const up = (e: React.PointerEvent) => {
    const d = draw.current;
    draw.current = null;
    wet.current?.setAttribute('d', '');
    if (!d) return;
    if (tool === 'pen') { const segs = ink(d.line, 2), b = sizeOf(segs), t = trimmed(segs); change((l) => [...l, { id: newId(), page: n, kind: 'shape', x: b.x, y: b.y, w: t.w, h: t.h, ow: t.w, oh: t.h, segs: t.segs, line: 0, colour, opacity: 1 }]); return; }
    const s = shapeOf(d.from, at(e));
    if (s) change((l) => [...l, { ...s, id: newId(), page: n }]);
  };
  /** Moving and stretching happen on the element itself; the list learns of it when the hand lets go. */
  const hold = (e: React.PointerEvent, i: Item, corner: boolean) => {
    if (e.button || typing === i.id) return;
    e.stopPropagation(); e.preventDefault();
    (document.activeElement as HTMLElement | null)?.blur?.();
    const was = on === i.id, el = (e.currentTarget as Element).closest<HTMLElement>('.pw-item')!, x0 = e.clientX, y0 = e.clientY, b = boxOf(i);
    setOn(i.id); setTool('pick');
    let far = false, d = { x: 0, y: 0 }, f = 1;
    const go = (v: PointerEvent) => {
      const dx = (v.clientX - x0) / k, dy = (v.clientY - y0) / k;
      if (!far && Math.hypot(dx, dy) * k < 3) return;
      far = true;
      if (corner) { f = Math.max(0.12, Math.min(20, ((b.w + dx) * b.w + (b.h + dy) * b.h) / (b.w * b.w + b.h * b.h))); el.style.transform = `scale(${f})`; }
      else { d = { x: Math.max(-i.x - b.w + 8, Math.min(pw - i.x - 8, dx)), y: Math.max(-i.y - b.h + 8, Math.min(ph - i.y - 8, dy)) }; el.style.transform = `translate(${d.x * k}px, ${d.y * k}px)`; }
    };
    const end = () => {
      window.removeEventListener('pointermove', go); window.removeEventListener('pointerup', end); window.removeEventListener('pointercancel', end);
      el.style.transform = '';
      if (!far) { if (was && i.kind === 'text' && !corner) setTyping(i.id); return; }
      if (!corner) patch(i.id, { x: i.x + d.x, y: i.y + d.y });
      else if (i.kind === 'text') patch(i.id, { size: Math.max(5, Math.min(200, Math.round(i.size * f * 2) / 2)) });
      else patch(i.id, { w: i.w * f, h: i.h * f });
    };
    window.addEventListener('pointermove', go); window.addEventListener('pointerup', end); window.addEventListener('pointercancel', end);
  };
  const remove = useCallback((id: number) => { change((l) => l.filter((i) => i.id !== id)); setOn(null); setTyping(null); }, [change]);
  const double = (i: Item) => { const c = { ...i, id: newId(), x: i.x + 12, y: i.y + 12 }; change((l) => [...l, c]); setOn(c.id); };
  /** The same place on every page: as far from the nearer edges as here, also where a page has another size. */
  const everywhere = (i: Item) => {
    const b = boxOf(i);
    change((l) => [...l, ...doc!.info.pages.filter((p) => p.page_number !== i.page).map((p) => {
      const turned = p.rotation_deg % 180 !== 0, w = turned ? p.height_pt : p.width_pt, h = turned ? p.width_pt : p.height_pt;
      return { ...i, id: newId(), page: p.page_number, x: Math.max(0, i.x + b.w / 2 > pw / 2 ? w - (pw - i.x) : i.x), y: Math.max(0, i.y + b.h / 2 > ph / 2 ? h - (ph - i.y) : i.y) };
    })]);
  };

  useEffect(() => {
    if (!active || !doc) return undefined;
    const key = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      // A window that is on its way out no longer counts.
      if ([...document.querySelectorAll('[role="dialog"], [role="menu"]')].some((d) => !d.closest('[aria-hidden="true"]'))) return;
      const inText = Boolean(el.closest('input, textarea, select'));
      if ((e.ctrlKey || e.metaKey) && !inText && (e.key === 'z' || e.key === 'Z' || e.key === 'y')) { e.preventDefault(); if (e.key === 'y' || e.shiftKey) redo(); else undo(); return; }
      if (e.key === 'Escape' && (typing !== null || on !== null || tool !== 'pick')) { (document.activeElement as HTMLElement | null)?.blur?.(); setTyping(null); setOn(null); setTool('pick'); e.stopPropagation(); return; }
      if (inText || on === null) return;
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); remove(on); return; }
      const by = e.shiftKey ? 10 : 1, way = { ArrowLeft: [-by, 0], ArrowRight: [by, 0], ArrowUp: [0, -by], ArrowDown: [0, by] }[e.key];
      if (way) { e.preventDefault(); change((l) => l.map((i) => (i.id === on ? { ...i, x: i.x + way[0], y: i.y + way[1] } : i))); }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [active, doc, on, typing, tool, change, remove, undo, redo]);

  if (!doc) {
    return (
      <DropCard
        scene={<InkScene kind="sign" active={active && over === null} />}
        title={reading ? `Reading ${reading}` : 'Drop a PDF to sign it or fill it in'}
        text="Write in the boxes of a form or anywhere on the page, tick, sign and highlight. The original stays as it is."
        over={over !== null}
        onFiles={(l) => take(l.map((i) => i.file))}
        testId="pdf-write-dropzone"
        inputTestId="pdf-write-file-input"
        accept=".pdf,application/pdf"
        button="Choose a PDF"
      />
    );
  }

  const changed = fields.filter((f) => (values[f.id] ?? '') !== f.value);
  const can = items.some((i) => i.kind !== 'text' || i.text.trim()) || changed.length > 0;
  const save = async () => {
    setBusy(true); setTyping(null);
    try {
      const word = items.some((i) => 'sign' in i && i.sign) ? 'signed' : changed.length ? 'filled in' : 'written';
      const r = await nexusRpc<{ filename: string; output_path: string; output_bytes: number; summary: string; note: string | null }>('pdf_write', { source_path: doc.path, display_name: doc.name, items: forEngine(items), signed: fields.filter((f) => f.kind === 'sign' && items.some((i) => { const b = boxOf(i), x = i.x + b.w / 2, y = i.y + b.h / 2; return i.page === f.page && x > f.x && x < f.x + f.w && y > f.y && y < f.y + f.h; })).map((f) => f.id), fields: changed.map((f) => ({ id: f.id, value: values[f.id] ?? '' })), open: desk.open, word });
      setMade({ path: r.output_path, name: r.filename, size: r.output_bytes, note: r.summary });
      if (r.note) notify(r.note, 'info');
      onMade();
    } catch (e) { notify(said(e, 'It could not be saved.'), 'error'); }
    setBusy(false);
  };
  const set = (f: Field, v: string) => { setMade(null); setDesk((d) => ({ ...d, values: { ...d.values, ...(f.kind === 'radio' ? Object.fromEntries(d.fields.filter((x) => x.group === f.group).map((x) => [x.id, ''])) : {}), ...(f.kind === 'text' || f.kind === 'choice' ? Object.fromEntries(d.fields.filter((x) => x.group === f.group).map((x) => [x.id, v])) : { [f.id]: v }) } })); };
  const total = doc.info.page_count, painted = tool !== 'pick' || chosen?.kind === 'text' || (chosen?.kind === 'shape' && !chosen.marker && chosen.colour !== '#ffffff');
  const setInk = (c: string) => { setColour(c); if (chosen && chosen.kind !== 'picture') patch(chosen.id, { colour: c }); };
  const letters = chosen?.kind === 'text' ? chosen.size : size, setLetters = (v: number) => { const s = Math.max(5, Math.min(96, v)); setSize(s); if (chosen?.kind === 'text') patch(chosen.id, { size: s }); };

  return (
    <div className="pw nx-card" data-over={over !== null || undefined}>
      <div className="fw-bench-head">
        <h3>{pagesSaid(total)}<small title={doc.name}>{reading ? `Reading ${reading}` : doc.name}</small></h3>
        <AddMore onFiles={(l) => take(l.map((i) => i.file))} testId="pdf-write-file-input" accept=".pdf,application/pdf" label="Another PDF" multiple={false} />
      </div>
      {desk.sealed && <p className="md-notice" role="note"><Signature size={16} /><span>This PDF has a digital signature. The new copy will no longer have a valid one.</span></p>}
      {items.some((i) => i.kind === 'shape' && i.colour === '#ffffff') && <p className="md-notice" role="note" data-testid="write-covered"><Square size={16} /><span>What is covered cannot be seen, but it can still be copied out of the file. Security, Hide takes it out for good.</span></p>}
      <div className="pw-tools" role="toolbar" aria-label="What to put on the page">
        <GlassButton size="sm" variant="primary" testId="write-sign" onClick={() => setSigning(true)}><Signature size={16} /> Sign</GlassButton>
        <div role="radiogroup" aria-label="Tool">{TOOLS.map((t) => <button key={t.id} type="button" role="radio" aria-checked={tool === t.id} data-testid={`write-${t.id}`} title={t.hint} aria-label={t.label} onClick={() => { setTool(t.id); if (t.id !== 'pick') setOn(null); }}><t.icon size={17} /></button>)}</div>
        <button type="button" className="nx-icon-btn" aria-label="Today's date" title="Today's date" data-testid="write-date" onClick={today}><CalendarDays size={17} /></button>
        <button type="button" className="nx-icon-btn" aria-label="A picture" title="A picture" onClick={() => picture.current?.click()}><ImagePlus size={17} /></button>
        <input ref={picture} type="file" hidden accept={PICTURES} data-testid="write-picture" onChange={(e) => { void addPicture(e.target.files?.[0]); e.target.value = ''; }} />
        <span className="pw-looks" data-off={!painted || undefined}>
          <span role="radiogroup" aria-label="Colour">{COLOURS.map((c) => <button key={c} type="button" role="radio" aria-checked={(chosen && chosen.kind !== 'picture' ? chosen.colour : colour) === c} aria-label={NAMES[c]} title={NAMES[c]} onClick={() => setInk(c)}><i style={{ background: c }} /></button>)}</span>
          <span className="pw-size"><button type="button" aria-label="Smaller" onClick={() => setLetters(letters - 1)}><Minus size={13} /></button><b title="Size of the letters">{Math.round(letters * 10) / 10}</b><button type="button" aria-label="Larger" onClick={() => setLetters(letters + 1)}><Plus size={13} /></button></span>
        </span>
        <i />
        <button type="button" className="nx-icon-btn" aria-label="Undo" title="Undo (Ctrl+Z)" data-testid="write-undo" disabled={!desk.past.length} onClick={undo}><Undo2 size={17} /></button>
        <button type="button" className="nx-icon-btn" aria-label="Redo" title="Redo (Ctrl+Y)" data-testid="write-redo" disabled={!desk.next.length} onClick={redo}><Redo2 size={17} /></button>
      </div>
      <div className="pw-desk" data-pages={total > 1 || undefined}>
        {total > 1 && (
          <ol className="pw-strip" aria-label="Pages">
            {doc.info.pages.map((p) => <li key={p.page_number}><button type="button" aria-label={`Page ${p.page_number}`} aria-current={p.page_number === n ? 'page' : undefined} onClick={() => go(p.page_number)}><Paper doc={doc} n={p.page_number} side={180} /><span>{p.page_number}{(items.some((i) => i.page === p.page_number) || changed.some((f) => f.page === p.page_number)) && <i title="Something is on it" />}</span></button></li>)}
          </ol>
        )}
        <div ref={view} className="pw-view" data-testid="write-view">
          <div ref={page} className="pw-page" data-paper data-tool={tool} data-testid="write-page" style={{ width: pw * k, height: ph * k }} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { draw.current = null; wet.current?.setAttribute('d', ''); }}>
            <PageCanvas doc={doc} n={n} width={pw * k} onFail={(e) => notify(said(e, 'This page could not be drawn.'), 'error')} />
            {fields.filter((f) => f.page === n && f.kind !== 'sign').map((f) => {
              const v = values[f.id] ?? '', box = { left: f.x * k, top: f.y * k, width: f.w * k, height: f.h * k }, name = f.label || f.name || 'Box of the form';
              const type = { fontSize: (f.size || (f.lines ? 10 : Math.max(4, Math.min(12, f.h * 0.66)))) * k };
              if (f.kind === 'check' || f.kind === 'radio') return <button key={f.id} type="button" role={f.kind === 'check' ? 'checkbox' : 'radio'} aria-checked={v === 'on'} aria-label={name} title={name} disabled={f.locked} className="pw-field pw-box" data-round={f.kind === 'radio' || undefined} data-testid="write-field" style={box} onClick={() => set(f, v === 'on' && f.kind === 'check' ? '' : 'on')}>{v === 'on' && (f.kind === 'check' ? <Check strokeWidth={3.4} /> : <i />)}</button>;
              if (f.kind === 'choice') return <select key={f.id} aria-label={name} title={name} disabled={f.locked} className="pw-field" data-testid="write-field" style={{ ...box, ...type }} value={v} onChange={(e) => set(f, e.target.value)}>{!f.options.some((o) => o[0] === v) && <option value={v}>{v}</option>}{f.options.map((o) => <option key={o[0]} value={o[0]}>{o[1]}</option>)}</select>;
              if (f.lines) return <textarea key={f.id} aria-label={name} title={name} disabled={f.locked} maxLength={f.most ?? undefined} className="pw-field" data-testid="write-field" style={{ ...box, ...type }} value={v} onChange={(e) => set(f, e.target.value)} />;
              return <input key={f.id} aria-label={name} title={name} disabled={f.locked} maxLength={f.most ?? undefined} className="pw-field" data-testid="write-field" data-comb={f.comb || undefined} spellCheck={false} style={{ ...box, ...type, ...(f.comb && f.most ? { letterSpacing: `calc(${(f.w * k) / f.most}px - 1ch)`, paddingLeft: `calc(${(f.w * k) / f.most / 2}px - 0.5ch)` } : {}) }} value={v} onChange={(e) => set(f, e.target.value)} />;
            })}
            {mine.map((i) => {
              const b = boxOf(i), sel = i.id === on, edit = typing === i.id;
              return (
                <div key={i.id} className="pw-item" data-kind={i.kind} data-on={sel || undefined} data-marker={(i.kind === 'shape' && i.marker) || undefined} data-testid="write-item" style={{ left: i.x * k, top: i.y * k, width: b.w * k, height: b.h * k }} onPointerDown={(e) => hold(e, i, false)}>
                  {i.kind === 'text' ? <TextBox t={i} k={k} edit={edit} onText={(text) => write(i.id, text)} onEnd={() => written(i.id)} />
                    : i.kind === 'picture' ? <img src={i.url} alt="" draggable={false} />
                    : <svg viewBox={`0 0 ${i.ow || 1} ${i.oh || 1}`} preserveAspectRatio="none" aria-hidden="true"><path d={dOf(i.segs)} vectorEffect={i.keep ? 'non-scaling-stroke' : undefined} style={i.line ? { fill: 'none', stroke: i.colour, strokeWidth: i.keep ? i.line * k : i.line, opacity: i.opacity } : { fill: i.colour, opacity: i.opacity }} /></svg>}
                  {sel && !edit && (
                    <>
                      <span className="pw-grip" data-testid="write-grip" onPointerDown={(e) => hold(e, i, true)} />
                      <span className="pw-do" style={i.y * k < 46 ? { top: '100%', bottom: 'auto', marginTop: 8 } : undefined} onPointerDown={(e) => e.stopPropagation()}>
                        <button type="button" aria-label="Another one" title="Another one" onClick={() => double(i)}><Copy size={14} /></button>
                        {total > 1 && <button type="button" aria-label="On every page" title="On every page" data-testid="write-everywhere" onClick={() => everywhere(i)}><Layers size={14} /></button>}
                        <button type="button" aria-label="Delete" title="Delete" data-testid="write-delete" onClick={() => remove(i.id)}><Trash2 size={14} /></button>
                      </span>
                    </>
                  )}
                </div>
              );
            })}
            <svg className="pw-wet" viewBox={`0 0 ${pw} ${ph}`} aria-hidden="true"><path ref={wet} strokeLinecap="round" /></svg>
          </div>
        </div>
      </div>
      <footer className="pw-foot">
        <div className="pd-turner">
          {total > 1 && <><button type="button" className="nx-icon-btn" aria-label="Page before" disabled={n === 1} onClick={() => go(n - 1)}><ChevronLeft size={16} /></button><span>Page {n} of {total}</span><button type="button" className="nx-icon-btn" aria-label="Next page" disabled={n === total} onClick={() => go(n + 1)}><ChevronRight size={16} /></button></>}
          <button type="button" className="nx-icon-btn" aria-label="Smaller" title="Smaller" onClick={() => setZoom(Math.max(0.3, k / 1.2))}><Minus size={15} /></button>
          <button type="button" className="pw-zoom" title="As wide as there is room" onClick={() => setZoom(null)}>{Math.round(k * 100)}%</button>
          <button type="button" className="nx-icon-btn" aria-label="Larger" title="Larger" onClick={() => setZoom(Math.min(4, k * 1.2))}><Plus size={15} /></button>
        </div>
        {fields.some((f) => f.kind !== 'sign') && <SwitchRow title="The form can still be changed" note="Off: what you wrote becomes part of the page." on={desk.open} onChange={(open) => setDesk((d) => ({ ...d, open }))} testId="write-open" />}
        <GlassButton variant="primary" size="lg" testId="write-save" disabled={!can || busy} loading={busy} onClick={() => void save()}>Save a new PDF</GlassButton>
      </footer>
      {made && <ResultBar made={made} look={look} notify={notify} testId="write-result" openTestId="write-result-open" />}
      <SignPad open={signing} onClose={() => setSigning(false)} onUse={(s) => void place(s)} notify={notify} />
    </div>
  );
};

/** Words on the page: the box is as large as they are. */
const TextBox: React.FC<{ t: Words; k: number; edit: boolean; onText: (t: string) => void; onEnd: () => void }> = ({ t, k, edit, onText, onEnd }) => {
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { const el = box.current; if (edit && el) { el.focus({ preventScroll: true }); el.setSelectionRange(el.value.length, el.value.length); } }, [edit]);
  return <textarea ref={box} readOnly={!edit} tabIndex={edit ? 0 : -1} wrap="off" spellCheck={false} aria-label="Text on the page" data-testid="write-text-box" value={t.text} placeholder={edit ? 'Text' : ''} style={{ fontFamily: FACE, fontSize: t.size * k, lineHeight: LEAD, fontWeight: t.bold ? 700 : 400, color: t.colour }} onChange={(e) => onText(e.target.value)} onBlur={() => edit && onEnd()} />;
};
