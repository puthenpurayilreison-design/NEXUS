/** Image Editor › Photo: light, colour, filters and crop of one photo or many, seen while the slider moves, saved by the engine from the original. */
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Contrast, Copy, Eraser, FlipHorizontal2, FlipVertical2, ImageDown, LayoutTemplate, Plus, Redo2, RotateCcw, RotateCw, Undo2, WandSparkles, X } from 'lucide-react';
import { formatBytes, getFileUrl, nexusRpc, openOutputFile, revealOutputFile, stageWorkspaceFile } from '../../../api/client';
import { GlassButton, SegmentedGlassBar } from '../../../components/GlassUI';
import { Pick, Row, SwitchRow } from '../../../components/Rows';
import { finish } from '../../../utils/finish';
import { DropCard } from '../../files/DropCard';
import { asList, filesIn, usePageDrop } from '../../files/bench';
import { said, type Notify } from '../../files/JobList';
import { changed, full, largest, lookOf, mirrored, PLAIN, RATIOS, same, sizeOf, straight, turned, type Edit, type Tone, type Tones } from './edit';
import { Frame } from './Frame';
import { Painter, type Source } from './gl';
import { Curve, Filters, Pull } from './parts';
import '../../../styles/photo.css';

interface Item { id: string; name: string; path: string; w: number; h: number; url: string; clear: boolean; around: Source['around']; auto: Partial<Tones>; details: boolean; edit: Edit; past: Edit[]; next: Edit[] }
interface Made { name: string; path: string; width: number; height: number; bytes: number }
interface Job { running: boolean; done: number; total: number; now: string; made: Made[]; failed: [string, string][] }
type Tab = 'adjust' | 'filter' | 'crop' | 'save';
const PICTURE = /\.(png|jpe?g|jfif|webp|bmp|gif|avif|heic|heif|tiff?|svg)$/i;
const LIGHT: [Tone, string][] = [['exposure', 'Exposure'], ['contrast', 'Contrast'], ['highlights', 'Highlights'], ['shadows', 'Shadows'], ['whites', 'Whites'], ['blacks', 'Blacks']];
const COLOUR: [Tone, string][] = [['temperature', 'Warmth'], ['tint', 'Tint'], ['vibrance', 'Vibrance'], ['saturation', 'Saturation']];
const DETAIL: [Tone, string][] = [['clarity', 'Clarity'], ['sharpen', 'Sharpness'], ['vignette', 'Vignette'], ['grain', 'Grain'], ['fade', 'Fade']];
const SIZES = [{ id: '', label: 'As large as it is' }, { id: '3840', label: '3840, 4K' }, { id: '2048', label: '2048, web' }, { id: '1350', label: '1350, Instagram' }, { id: '1080', label: '1080, stories' }];
/** The photos stay on the desk while other tools are open. */
let kept: { items: Item[]; at: string | null } = { items: [], at: null };
/** Decoded pictures weigh ten megabytes each: only the last few are held. */
const ready = new Map<string, Source>();
const sourceOf = async (i: Item): Promise<Source> => {
  const have = ready.get(i.id);
  if (have) { ready.delete(i.id); ready.set(i.id, have); return have; }
  const r = await fetch(getFileUrl(i.url, true));
  if (!r.ok) throw new Error('This photo is not on the desk any more. Open it again.');
  const s: Source = { image: await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }), around: i.around, w: i.w, h: i.h };
  ready.set(i.id, s);
  for (const [k, old] of ready) { if (ready.size <= 4) break; ready.delete(k); old.image.close(); }
  return s;
};

export const Photo: React.FC<{ notify: Notify; active: boolean; given?: File[] | null; onCut: (f: File) => void; onPoster: (f: File) => void }> = ({ notify, active, given, onCut, onPoster }) => {
  const [items, setItemsNow] = useState<Item[]>(kept.items), [at, setAt] = useState<string | null>(kept.at), [coming, setComing] = useState(0), [over, setOver] = useState(false);
  const setItems = useCallback((f: (l: Item[]) => Item[]) => setItemsNow((l) => (kept.items = f(l))), []);
  const item = items.find((i) => i.id === at) ?? null, e = item?.edit ?? PLAIN;
  const [tab, setTab] = useState<Tab>('adjust'), [curve, setCurve] = useState<ImageData | null>(null), [here, setHere] = useState<string | null>(null), [wrong, setWrong] = useState(''), [compare, setCompare] = useState(false);
  const [zoom, setZoom] = useState<{ k: number; x: number; y: number }>({ k: 1, x: 0, y: 0 }), [box, setBox] = useState({ w: 0, h: 0 });
  const [out, setOut] = useState({ format: 'jpg', quality: 'high', size: '', details: false }), [job, setJob] = useState<Job | null>(null);
  const stage = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null), painter = useRef<Painter | null>(null), live = useRef<Edit>(e), raf = useRef(0), lit = useRef(0);
  kept.at = at; live.current = e;

  /* ---- bringing photos in ---- */
  const take = useCallback(async (files: File[]) => {
    const list = files.filter((f) => PICTURE.test(f.name) || f.type.startsWith('image/')).slice(0, 60);
    if (!list.length) { if (files.length) notify('Choose photos: JPG, PNG, HEIC, WebP, TIFF…', 'error'); return; }
    setComing((n) => n + list.length);
    let first = true;
    for (const f of list) {
      try {
        const up = await stageWorkspaceFile(f), o = await nexusRpc<{ width: number; height: number; shown: string; clear: boolean; around: { w: number; h: number; data: string }; auto: Record<string, number>; details: boolean }>('photo_open', { staged_path: up.staged_path });
        const raw = Uint8Array.from(atob(o.around.data), (c) => c.charCodeAt(0)), id = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        const one: Item = { id, name: f.name, path: up.staged_path, w: o.width, h: o.height, url: o.shown, clear: o.clear, around: { w: o.around.w, h: o.around.h, data: new Float32Array(raw.buffer) }, auto: Object.fromEntries(Object.entries(o.auto).map(([k, v]) => [k, Math.round(v * 100)])), details: o.details, edit: PLAIN, past: [], next: [] };
        setItems((l) => [...l, one]);
        if (first) { setAt(id); setZoom({ k: 1, x: 0, y: 0 }); first = false; }
      } catch (x) { notify(`${f.name}: ${said(x, 'this photo could not be opened.')}`, 'error'); }
      setComing((n) => n - 1);
    }
  }, [notify, setItems]);
  useEffect(() => { if (given) void take(asList(given).map((i) => i.file)); }, [given, take]);
  usePageDrop((dt) => { if (active) void filesIn(dt).then(({ list }) => take(list.map((i) => i.file))); }, (t) => active && setOver(t !== null));
  useEffect(() => {
    if (!active) return undefined;
    const paste = (v: ClipboardEvent) => { if ((v.target as HTMLElement)?.closest?.('input, textarea')) return; const f = [...(v.clipboardData?.files ?? [])].filter((x) => x.type.startsWith('image/')); if (f.length) { v.preventDefault(); void take(f.map((x) => new File([x], x.name || 'pasted.png', { type: x.type }))); } };
    window.addEventListener('paste', paste);
    return () => window.removeEventListener('paste', paste);
  }, [active, take]);
  const drop = (id: string) => { const i = items.findIndex((x) => x.id === id); setItems((l) => l.filter((x) => x.id !== id)); if (id === at) setAt(items[i + 1]?.id ?? items[i - 1]?.id ?? null); };

  /* ---- drawing ---- */
  const shape = item ? sizeOf(item.w, item.h, e) : ([1, 1] as [number, number]), cropping = tab === 'crop';
  /** As large as the stage allows, for the crop that is on now. */
  const place = useCallback((x: Edit) => {
    if (!item || box.w < 40) return null;
    const [w, h] = sizeOf(item.w, item.h, x), dpr = Math.min(2.5, window.devicePixelRatio || 1);
    if (cropping) { const scale = Math.min((box.w - 56) / w, (box.h - 56) / h); return { css: [box.w, box.h] as const, px: [Math.round(box.w * dpr), Math.round(box.h * dpr)] as const, view: [0, 0, box.w / scale, box.h / scale] as [number, number, number, number], scale }; }
    const cw = (x.crop?.[2] ?? 1) * w, ch = (x.crop?.[3] ?? 1) * h, k = Math.min((box.w - 32) / cw, (box.h - 32) / ch), css = [Math.max(1, cw * k), Math.max(1, ch * k)] as const;
    return { css, px: [Math.max(1, Math.round(css[0] * dpr)), Math.max(1, Math.round(css[1] * dpr))] as const, view: [zoom.x, zoom.y, 1 / zoom.k, 1 / zoom.k] as [number, number, number, number], scale: k };
  }, [item, box, cropping, zoom]);
  const draw = useCallback((x: Edit, plain = false) => {
    cancelAnimationFrame(raf.current);
    raf.current = requestAnimationFrame(() => {
      const p = painter.current, c = canvas.current, where = place(x);
      if (!p || !c || !where || !item || !ready.has(item.id)) return;
      p.load(ready.get(item.id)!);
      const f = full(x);
      c.style.width = `${where.css[0]}px`; c.style.height = `${where.css[1]}px`;
      p.draw({ full: f, plain, frame: cropping, view: where.view }, where.px[0], where.px[1]);
      // The curve follows a few times a second: it is looked at after the photo.
      window.clearTimeout(lit.current);
      lit.current = window.setTimeout(() => { const [w, h] = sizeOf(item.w, item.h, x), k = Math.min(1, 128 / Math.max(w, h)); setCurve(p.read({ full: f, plain }, Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)))); }, 90);
    });
  }, [item, place, cropping]);
  useLayoutEffect(() => {
    if (!canvas.current || painter.current) return undefined;
    try { painter.current = new Painter(canvas.current); } catch (x) { setWrong(said(x, 'The preview cannot be drawn on this computer.')); }
    return undefined;
  }, [item !== null]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { painter.current?.close(); painter.current = null; cancelAnimationFrame(raf.current); window.clearTimeout(lit.current); }, []);
  useEffect(() => { if (!item) { painter.current?.close(); painter.current = null; } }, [item]);
  useEffect(() => {
    if (!item) return undefined;
    let off = false;
    setWrong('');
    sourceOf(item).then(() => { if (!off) setHere(item.id); }, (x: unknown) => { if (!off) setWrong(said(x, 'This photo could not be shown.')); });
    return () => { off = true; };
  }, [item?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const el = stage.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(() => setBox((b) => (Math.abs(b.w - el.clientWidth) + Math.abs(b.h - el.clientHeight) < 2 ? b : { w: el.clientWidth, h: el.clientHeight })));
    ro.observe(el);
    return () => ro.disconnect();
  }, [item !== null]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (here === at) draw(e, compare); }, [e, here, at, draw, compare, box, tab, zoom]);

  /* ---- changing ---- */
  const put = useCallback((p: Partial<Edit> | ((x: Edit) => Partial<Edit>)) => setItems((l) => l.map((i) => { if (i.id !== at) return i; const n = { ...i.edit, ...(typeof p === 'function' ? p(i.edit) : p) }; return same(n, i.edit) ? i : { ...i, edit: n, past: [...i.past.slice(-99), i.edit], next: [] }; })), [at, setItems]);
  const undo = useCallback(() => setItems((l) => l.map((i) => (i.id === at && i.past.length ? { ...i, edit: i.past[i.past.length - 1], past: i.past.slice(0, -1), next: [i.edit, ...i.next] } : i))), [at, setItems]);
  const redo = useCallback(() => setItems((l) => l.map((i) => (i.id === at && i.next.length ? { ...i, edit: i.next[0], next: i.next.slice(1), past: [...i.past, i.edit] } : i))), [at, setItems]);
  const pull = (t: Tone, label: string) => <Pull key={t} tone={t} label={label} value={e[t]} onLive={(v) => draw({ ...live.current, [t]: v })} onDone={(v) => put({ [t]: v })} />;
  const turn = (by: 1 | 3) => put((x) => turned(x, by));
  const flip = (k: 'flipX' | 'flipY') => put((x) => mirrored(x, k));
  const ratio = (id: string) => put((x) => { const q = RATIOS.find((y) => y.id === id)!.r; return q === null ? { ratio: id } : { ...straight({ ...x, wish: largest(q, 0, shape[0], shape[1]) }, x.angle, shape[0], shape[1]), ratio: id }; });
  const all = (p: (i: Item) => Partial<Edit>) => setItems((l) => l.map((i) => { const n = { ...i.edit, ...p(i) }; return same(n, i.edit) ? i : { ...i, edit: n, past: [...i.past, i.edit], next: [] }; }));

  useEffect(() => {
    if (!active || !item) return undefined;
    const key = (v: KeyboardEvent) => {
      const el = v.target as HTMLElement;
      if (el.closest('input:not([type="range"]), textarea, select') || document.querySelector('[role="dialog"], [role="menu"]')) return;
      const k = v.key.toLowerCase();
      if ((v.ctrlKey || v.metaKey) && (k === 'z' || k === 'y')) { v.preventDefault(); if (k === 'y' || v.shiftKey) redo(); else undo(); return; }
      if (v.ctrlKey || v.metaKey || v.altKey) return;
      if (k === 'b' && !v.repeat) setCompare(true);
      else if ((k === 'arrowleft' || k === 'arrowright') && !el.closest('input, [role="tab"], [role="radio"], .ph-frame')) { const i = items.findIndex((x) => x.id === at) + (k === 'arrowleft' ? -1 : 1); if (items[i]) { v.preventDefault(); setAt(items[i].id); setZoom({ k: 1, x: 0, y: 0 }); } }
    };
    const up = (v: KeyboardEvent) => { if (v.key.toLowerCase() === 'b') setCompare(false); };
    window.addEventListener('keydown', key); window.addEventListener('keyup', up);
    return () => { window.removeEventListener('keydown', key); window.removeEventListener('keyup', up); };
  }, [active, item, items, at, undo, redo]);

  /* ---- looking closer ---- */
  const near = (k: number, px: number, py: number) => setZoom((z) => { const n = Math.min(12, Math.max(1, k)), x = z.x + px * (1 / z.k - 1 / n), y = z.y + py * (1 / z.k - 1 / n), most = 1 - 1 / n; return { k: n, x: Math.min(most, Math.max(0, x)), y: Math.min(most, Math.max(0, y)) }; });
  useEffect(() => {
    const el = stage.current;
    if (!el || cropping) return undefined;
    const wheel = (v: WheelEvent) => { const c = canvas.current?.getBoundingClientRect(); if (!c) return; v.preventDefault(); near(zoom.k * Math.exp(-v.deltaY * 0.0016), Math.min(1, Math.max(0, (v.clientX - c.left) / c.width)), Math.min(1, Math.max(0, (v.clientY - c.top) / c.height))); };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [cropping, zoom.k, item !== null]); // eslint-disable-line react-hooks/exhaustive-deps
  const pan = (v: React.PointerEvent) => {
    if (cropping || zoom.k <= 1 || v.button) return;
    const c = canvas.current!.getBoundingClientRect(), from = zoom, x0 = v.clientX, y0 = v.clientY, most = 1 - 1 / from.k;
    const go = (m: PointerEvent) => setZoom({ k: from.k, x: Math.min(most, Math.max(0, from.x - (m.clientX - x0) / c.width / from.k)), y: Math.min(most, Math.max(0, from.y - (m.clientY - y0) / c.height / from.k)) });
    const end = () => { window.removeEventListener('pointermove', go); window.removeEventListener('pointerup', end); };
    window.addEventListener('pointermove', go); window.addEventListener('pointerup', end);
  };

  /* ---- saving ---- */
  const save = async (which: Item[]) => {
    try {
      setJob(await nexusRpc<Job>('photo_save', { items: which.map((i) => ({ path: i.path, name: i.name, edit: full(i.edit) })), format: out.format, quality: out.quality, size: out.size ? { how: 'long', value: Number(out.size) } : {}, details: out.details }));
    } catch (x) { notify(said(x, 'It could not be saved.'), 'error'); }
  };
  useEffect(() => {
    if (!job?.running) return undefined;
    const t = window.setInterval(() => void nexusRpc<Job>('photo_job').then((j) => {
      setJob(j);
      if (j.running) return;
      if (j.failed.length) notify(`${j.failed[0][0]}: ${j.failed[0][1]}`, 'error');
      if (j.done) finish({ kind: 'image', title: j.done === 1 ? 'Photo saved' : `${j.done} photos saved`, text: j.made[0].name });
    }).catch(() => undefined), 200);
    return () => window.clearInterval(t);
  }, [job?.running, notify]);
  useEffect(() => setJob((j) => (j?.running ? j : null)), [e, at, out]);
  /** The photo as it is now, made whole by the engine, for another part of the editor. */
  const [passing, setPassing] = useState(false);
  const passOn = async (to: (f: File) => void) => {
    if (!item || passing || job?.running) return;
    setPassing(true);
    try {
      const format = item.clear ? 'png' : 'jpg';
      let j = await nexusRpc<Job>('photo_save', { items: [{ path: item.path, name: item.name, edit: full(item.edit) }], format, quality: 'lossless', pass: true });
      while (j.running) { await new Promise((ok) => setTimeout(ok, 120)); j = await nexusRpc<Job>('photo_job'); }
      if (!j.made.length) throw new Error(j.failed[0]?.[1] ?? 'This photo could not be passed on.');
      const f = await fetch(getFileUrl(j.made[0].path, true));
      if (!f.ok) throw new Error('This photo could not be passed on.');
      to(new File([await f.blob()], `${item.name.replace(/\.[^.]+$/, '')}.${format}`, { type: format === 'png' ? 'image/png' : 'image/jpeg' }));
    } catch (x) { notify(said(x, 'This photo could not be passed on.'), 'error'); } finally { setPassing(false); }
  };

  const thumbs = useMemo(() => items.map((i) => ({ id: i.id, name: i.name, url: getFileUrl(i.url, true), touched: changed(i.edit) })), [items]);
  if (!item) {
    return (
      <DropCard scene={<LightScene />} title={coming ? 'Opening…' : 'Drop a photo, or many'} text="Light, colours, filters and crop, seen while you move the slider. The original stays as it is. JPG, PNG, WebP, HEIC and TIFF; paste with Ctrl+V works too." over={over} onFiles={(l) => void take(l.map((i) => i.file))} accept="image/*,.heic,.heif,.tif,.tiff" button="Choose photos" testId="photo-drop" inputTestId="photo-input" />
    );
  }
  const where = place(e), r = RATIOS.find((q) => q.id === e.ratio)?.r ?? null, group = (title: string, l: [Tone, string][]) => <section><h4>{title}</h4>{l.map(([t, n]) => pull(t, n))}</section>;
  const cw = Math.round((e.crop?.[2] ?? 1) * shape[0]), ch = Math.round((e.crop?.[3] ?? 1) * shape[1]), long = Number(out.size) || 0, k = long && long < Math.max(cw, ch) ? long / Math.max(cw, ch) : 1;
  return (
    <div className="ph nx-card" data-testid="photo-desk" data-over={over || undefined}>
      <div className="ph-main">
        <header>
          <span title={item.name}><strong>{item.name}</strong><small>{item.w} × {item.h}</small></span>
          <button type="button" className="nx-icon-btn" aria-label="Undo" title="Undo (Ctrl+Z)" data-testid="photo-undo" disabled={!item.past.length} onClick={undo}><Undo2 size={17} /></button>
          <button type="button" className="nx-icon-btn" aria-label="Redo" title="Redo (Ctrl+Y)" data-testid="photo-redo" disabled={!item.next.length} onClick={redo}><Redo2 size={17} /></button>
          <button type="button" className="nx-icon-btn" aria-label="Show the original while pressed" title="The original, while pressed (B)" data-testid="photo-compare" aria-pressed={compare} onPointerDown={() => setCompare(true)} onPointerUp={() => setCompare(false)} onPointerLeave={() => setCompare(false)}><Contrast size={17} /></button>
          <button type="button" className="nx-icon-btn" aria-label="Back to the original" title="Back to the original" data-testid="photo-reset" disabled={!changed(e) && !e.crop && !e.turn} onClick={() => put({ ...PLAIN })}><RotateCcw size={17} /></button>
        </header>
        <div ref={stage} className="ph-stage" data-crop={cropping || undefined} data-near={zoom.k > 1 || undefined} onPointerDown={pan} onDoubleClick={(v) => { if (cropping) return; const c = canvas.current!.getBoundingClientRect(); near(zoom.k > 1 ? 1 : Math.max(2, 1 / (where?.scale ?? 1)), (v.clientX - c.left) / c.width, (v.clientY - c.top) / c.height); }}>
          <canvas ref={canvas} data-testid="photo-canvas" data-photo={here === at ? at : undefined} aria-label={item.name} role="img" />
          {cropping && where && <Frame crop={e.crop ?? largest(r, e.angle, shape[0], shape[1])} angle={e.angle} ratio={r === null ? null : r || shape[0] / shape[1]} at={{ scale: where.scale, w: shape[0], h: shape[1], stageW: box.w, stageH: box.h }} onLive={(c) => { live.current = { ...live.current, crop: c }; draw(live.current); }} onDone={(crop) => put({ crop, wish: crop })} />}
          {compare && <em>Original</em>}
          {zoom.k > 1 && !cropping && <em>{Math.round(zoom.k * (where?.scale ?? 1) * 100)}%</em>}
          {wrong && <p role="alert">{wrong}</p>}
        </div>
        <ul className="ph-strip" aria-label="Photos">
          {thumbs.map((i) => <li key={i.id} data-on={i.id === at || undefined}><button type="button" aria-label={i.name} title={i.name} aria-current={i.id === at || undefined} data-testid="photo-thumb" onClick={() => { setAt(i.id); setZoom({ k: 1, x: 0, y: 0 }); }}><img src={i.url} alt="" loading="lazy" decoding="async" draggable={false} />{i.touched && <i title="Changed" />}</button><button type="button" aria-label={`Take ${i.name} off the desk`} onClick={() => drop(i.id)}><X size={12} /></button></li>)}
          {Array.from({ length: coming }, (_, i) => <li key={`c${i}`} className="ph-wait" aria-label="Opening" />)}
          <li><label className="ph-add" title="More photos"><Plus size={20} /><input type="file" hidden multiple accept="image/*,.heic,.heif,.tif,.tiff" data-testid="photo-input" aria-label="More photos" onChange={(v) => { const l = [...(v.target.files ?? [])]; v.target.value = ''; void take(l); }} /></label></li>
        </ul>
      </div>
      <aside>
        <SegmentedGlassBar<Tab> size="sm" fullWidth ariaLabel="What to change" value={tab} onChange={setTab} options={[{ id: 'adjust', label: 'Adjust', testId: 'photo-tab-adjust' }, { id: 'filter', label: 'Filters', testId: 'photo-tab-filter' }, { id: 'crop', label: 'Crop', testId: 'photo-tab-crop' }, { id: 'save', label: 'Save', testId: 'photo-tab-save' }]} />
        {tab === 'adjust' && <div className="ph-side"><Curve data={curve} /><GlassButton size="sm" testId="photo-auto" onClick={() => put({ ...item.auto })}><WandSparkles className="w-4 h-4" /> Improve by itself</GlassButton>{group('Light', LIGHT)}{group('Colour', COLOUR)}{group('Detail', DETAIL)}</div>}
        {tab === 'filter' && <div className="ph-side"><Filters painter={painter.current} ready={here === at && at} edit={e} shape={JSON.stringify([e.turn, e.flipX, e.flipY, e.angle, e.crop])} onPick={(filter) => put({ filter, strength: 100 })} />{e.filter && <Pull tone="strength" label="Strength" value={e.strength} unit="%" onLive={(strength) => draw({ ...live.current, strength })} onDone={(strength) => put({ strength })} />}</div>}
        {tab === 'crop' && (
          <div className="ph-side">
            <div className="ph-ratios" role="radiogroup" aria-label="Shape">{RATIOS.map((q) => <button key={q.id} type="button" role="radio" aria-checked={e.ratio === q.id} data-testid={`photo-ratio-${q.id}`} onClick={() => ratio(q.id)}>{q.label}</button>)}</div>
            <Pull tone="angle" label="Straighten" min={-45} max={45} step={0.1} unit="°" value={e.angle} onLive={(v) => { live.current = straight(live.current, v, shape[0], shape[1]); draw(live.current); }} onDone={(v) => put((x) => straight(x, v, shape[0], shape[1]))} />
            <div className="ph-turns"><button type="button" title="A quarter to the left" aria-label="Turn left" data-testid="photo-left" onClick={() => turn(3)}><RotateCcw size={18} /></button><button type="button" title="A quarter to the right" aria-label="Turn right" data-testid="photo-right" onClick={() => turn(1)}><RotateCw size={18} /></button><button type="button" title="Mirror" aria-label="Mirror" aria-pressed={e.flipX} data-testid="photo-mirror" onClick={() => flip('flipX')}><FlipHorizontal2 size={18} /></button><button type="button" title="Upside down" aria-label="Upside down" aria-pressed={e.flipY} onClick={() => flip('flipY')}><FlipVertical2 size={18} /></button></div>
            <p>{cw} × {ch}</p>
            {(e.crop || e.angle !== 0) && <GlassButton size="sm" variant="ghost" onClick={() => put({ crop: null, wish: null, angle: 0, ratio: 'free' })}>The whole photo again</GlassButton>}
          </div>
        )}
        {tab === 'save' && (
          <div className="ph-side">
            <div className="pn-rows">
              <Row title="As"><Pick value={out.format} aria-label="Format" testId="photo-format" onChange={(v) => setOut({ ...out, format: v.target.value })}><option value="jpg">JPG</option><option value="png">PNG</option><option value="webp">WebP</option><option value="avif">AVIF</option><option value="tiff">TIFF</option></Pick></Row>
              {['jpg', 'webp', 'avif'].includes(out.format) && <Row title="Quality"><Pick value={out.quality} aria-label="Quality" onChange={(v) => setOut({ ...out, quality: v.target.value })}><option value="lossless">Best</option><option value="high">High</option><option value="balanced">Medium</option><option value="compact">Small file</option></Pick></Row>}
              <Row title="Longer side"><Pick value={out.size} aria-label="Longer side" testId="photo-size" onChange={(v) => setOut({ ...out, size: v.target.value })}>{SIZES.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</Pick></Row>
              {items.some((i) => i.details) && <SwitchRow title="Keep date, camera and place" note={out.details ? 'Who gets the file can read them.' : 'The new file says nothing about you.'} on={out.details} onChange={(details) => setOut({ ...out, details })} />}
            </div>
            <p>{Math.round(cw * k)} × {Math.round(ch * k)}</p>
            <GlassButton variant="primary" size="lg" testId="photo-save" disabled={job?.running || passing} loading={job?.running && job.total === 1} onClick={() => void save([item])}><ImageDown className="w-4 h-4" /> Save this photo</GlassButton>
            {items.length > 1 && <GlassButton testId="photo-save-all" disabled={job?.running || passing} onClick={() => void save(items)}>{job?.running && job.total > 1 ? `${job.done + job.failed.length} of ${job.total}` : `Save all ${items.length}`}</GlassButton>}
            {job?.running && job.total > 1 && <GlassButton size="sm" variant="ghost" onClick={() => void nexusRpc('photo_stop')}>Stop</GlassButton>}
            {job && !job.running && job.made.length > 0 && <div className="sx-done" role="status" data-testid="photo-saved"><b>{job.made.length === 1 ? `${job.made[0].name}, ${formatBytes(job.made[0].bytes)}` : `${job.made.length} photos saved`}</b>{job.made.length === 1 && <GlassButton size="sm" onClick={() => void openOutputFile(job.made[0].path)}>Open</GlassButton>}<GlassButton size="sm" variant="ghost" onClick={() => void revealOutputFile(job.made[0].path)}>Show in folder</GlassButton></div>}
          </div>
        )}
        <footer>
          {items.length > 1 && tab !== 'save' && <><button type="button" className="vt-link" data-testid="photo-look-all" onClick={() => { all(() => lookOf(e)); notify(`The same look on all ${items.length} photos.`, 'success'); }}><Copy size={14} /> This look on all {items.length}</button><button type="button" className="vt-link" data-testid="photo-auto-all" onClick={() => { all((i) => i.auto); notify('Each photo was improved on its own.', 'success'); }}><WandSparkles size={14} /> Improve all</button></>}
          <button type="button" className="vt-link" data-testid="photo-to-cut" disabled={passing} onClick={() => void passOn(onCut)}><Eraser size={14} /> Remove its background</button>
          <button type="button" className="vt-link" data-testid="photo-to-poster" disabled={passing} onClick={() => void passOn(onPoster)}><LayoutTemplate size={14} /> Put it on a poster</button>
        </footer>
      </aside>
    </div>
  );
};

/** A photo that gets its light: what this part is for. */
const LightScene: React.FC = () => (
  <div className="fw-scene ph-scene" aria-hidden="true">
    <svg viewBox="0 0 220 180" width="220" height="180">
      <defs><clipPath id="ph-clip"><rect x="24" y="22" width="172" height="116" rx="14" /></clipPath><linearGradient id="ph-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#5aa7ff" /><stop offset="1" stopColor="#ffd9a8" /></linearGradient></defs>
      <g clipPath="url(#ph-clip)"><rect x="24" y="22" width="172" height="116" fill="url(#ph-sky)" /><circle className="ph-sun" cx="146" cy="70" r="17" fill="#fff3c9" /><path d="M24 112L76 66L112 100L138 82L196 120V138H24Z" fill="#3a6fb8" /><path d="M24 126Q90 98 196 128V138H24Z" fill="#1f4478" /><rect className="ph-dim" x="24" y="22" width="172" height="116" fill="#0a1226" /></g>
      <rect x="24" y="22" width="172" height="116" rx="14" fill="none" stroke="#fff" strokeWidth="5" />
      <rect x="40" y="156" width="140" height="6" rx="3" className="ph-track" /><rect x="40" y="156" width="70" height="6" rx="3" className="ph-fill" /><circle className="ph-knob" cx="110" cy="159" r="10" fill="#fff" />
    </svg>
  </div>
);
