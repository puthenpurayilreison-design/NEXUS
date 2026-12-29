/** NEXUS ImgWorkshop › Poster Studio: a canvas like Canva's, in the look of a Mac app.
 *  Text that keeps its effects while you edit it, pictures, shapes, guides that snap, layers,
 *  undo, sizes for posts, stories, thumbnails and A4, export as PNG, JPG or PDF, and a
 *  typography studio that asks NEXUS AI for a style. */
import { Busy } from '../../components/sea';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, Circle, FabricImage, FabricObject, Rect, Shadow, type TPointerEventInfo } from 'fabric';
import {
  AlignCenter, AlignLeft, AlignRight, ArrowDown, ArrowUp, Bold, Circle as CircleIcon, Copy, Eraser, Eye, EyeOff, FileDown, ImagePlus,
  Italic, LayoutTemplate, Layers3, Lock, LockOpen, Maximize, Redo2, Sparkles, Square, Trash2, Type, Undo2, Wand2,
} from 'lucide-react';
import { nexusRpc, openOutputFile, revealOutputFile, stageWorkspaceFile } from '../../api/client';
import { GlassButton } from '../../components/GlassUI';
import { said } from '../files/JobList';
import { applyStyle, EFFECTS, FxText, linear, PRESETS, type Effect, type TextStyle } from './fx';
import { ensureFont, fontByName, FONTS, KINDS } from './fonts';
import { cutout } from './cutout';
import { keep, last } from './draft';
import { frameIn, placeOf, Slot, type Framed, type Look } from './frame';
import { BG, build, fontsOf, type Named, type Template } from './templates';
import { Templates } from './TemplateSheet';
import { isPicture, openable, upright, PICTURES } from '../../utils/upright';
import { stamp } from '../../utils/lang';

type Notify = (message: string, tone?: 'info' | 'error' | 'success') => void;

export const SIZES = [
  { id: 'post', label: '1:1 Post', w: 1080, h: 1080 },
  { id: 'portrait', label: '4:5 Portrait', w: 1080, h: 1350 },
  { id: 'story', label: '9:16 Story', w: 1080, h: 1920 },
  { id: 'thumb', label: '16:9 Thumbnail', w: 1920, h: 1080 },
  { id: 'a4', label: 'A4 Poster', w: 2480, h: 3508 },
  { id: 'custom', label: 'Custom', w: 1600, h: 1000 },
] as const;
type SizeId = (typeof SIZES)[number]['id'];

const look = (o: FabricObject) =>
  o.set({ transparentCorners: false, cornerColor: '#ffffff', cornerStrokeColor: '#0a84ff', borderColor: '#0a84ff', cornerStyle: 'circle', cornerSize: 12, touchCornerSize: 28, padding: 6, borderScaleFactor: 1.6 });
const isBg = (o: FabricObject) => (o as Named).layerName === BG;
const nameOf = (o: FabricObject) => (o as Named).layerName || (o instanceof FxText ? `“${o.text.slice(0, 22)}”` : o instanceof FabricImage ? 'Picture' : 'Shape');

/** The backgrounds that are ready: a name for who does not see them, one colour or a few that go into each other. */
const BACKS = [['White', '#ffffff'], ['Black', '#0b0b0f'], ['Paper', '#f4efe6'], ['Sunset', '#1a1446', '#5b2bd6', '#ff5fa2'], ['Deep water', '#0f2027', '#2c5364'], ['Rose', '#ff9a9e', '#fecfef'], ['Sun', '#ffd60a', '#ff7a00'], ['Sky', '#00c6ff', '#0072ff'], ['Meadow', '#11998e', '#38ef7d']];

export const PosterStudio: React.FC<{ notify: Notify; active: boolean; incoming: { blob: Blob; name: string; n: number } | null }> = ({ notify, active, incoming }) => {
  const el = useRef<HTMLCanvasElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const cv = useRef<Canvas | null>(null);
  const [size, setSize] = useState<{ id: SizeId; w: number; h: number }>({ id: 'post', w: 1080, h: 1080 });
  const sizeRef = useRef(size);
  sizeRef.current = size;
  const [ver, tick] = useState(0);
  const refresh = useCallback(() => tick((n) => n + 1), []);
  const past = useRef<string[]>([]);
  const future = useRef<string[]>([]);
  const loading = useRef(false);
  const saveTimer = useRef(0);
  const [busy, setBusy] = useState('');
  const [prompt, setPrompt] = useState('');
  const [why, setWhy] = useState('');
  const [withBg, setWithBg] = useState(true);
  const [saved, setSaved] = useState<string | null>(null);
  const guides = useRef<{ x: number[]; y: number[] }>({ x: [], y: [] });
  const fileInput = useRef<HTMLInputElement>(null);
  const [sheet, setSheet] = useState(false);
  /** The place on the poster the next chosen photo is for. */
  const target = useRef<Slot | Framed | null>(null);

  const c = () => cv.current!;
  const bg = () => cv.current?.getObjects().find(isBg) as Rect | undefined;
  const sel = cv.current?.getActiveObject() as FabricObject | undefined;
  const text = sel instanceof FxText ? sel : null;
  const framed = sel instanceof FabricImage && (sel as Framed).frame ? (sel as Framed) : null;

  // ---- the poster waits while other tools are open ----
  /** The pictures on the poster by their address: undo and the kept poster need them, so they go only with the page. */
  const pictures = useRef(new Map<string, Blob>());
  const held = (blob: Blob): string => {
    const url = URL.createObjectURL(blob);
    pictures.current.set(url, blob);
    return url;
  };
  const keepTimer = useRef(0);
  const keepNow = () => {
    window.clearTimeout(keepTimer.current);
    const state = past.current[past.current.length - 1];
    if (state) void keep({ state, id: sizeRef.current.id, w: sizeRef.current.w, h: sizeRef.current.h, pictures: [...pictures.current].filter(([url]) => state.includes(url)).map(([url, blob]) => ({ url, blob })) });
  };

  // ---- history ----
  const snapshot = () => JSON.stringify(c().toObject(['fx']));
  /** One step of undo. Sliders and typing wait a moment so a drag is one step; the rest is one step at once. */
  const remember = useCallback((now = false) => {
    if (loading.current || !cv.current) return;
    window.clearTimeout(saveTimer.current);
    const commit = () => {
      let s = "";
      try { s = snapshot(); } catch (err) { console.error("snapshot failed", err); return; }
      if (past.current[past.current.length - 1] === s) return;
      past.current.push(s);
      if (past.current.length > 60) past.current.shift();
      future.current = [];
      window.clearTimeout(keepTimer.current);
      keepTimer.current = window.setTimeout(keepNow, 700);
      refresh();
    };
    if (now) commit();
    else saveTimer.current = window.setTimeout(commit, 250);
  }, [refresh]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Puts a kept state on the canvas, in the size it was made for. */
  const show = async (state: string) => {
    loading.current = true;
    await c().loadFromJSON(JSON.parse(state));
    if (!cv.current) return;
    c().getObjects().forEach((o) => { look(o); if (isBg(o)) o.set({ selectable: false, evented: false, hoverCursor: 'default' }); });
    const b = bg(), now = sizeRef.current;
    if (b && (b.width !== now.w || b.height !== now.h)) sizeTo(SIZES.find((x) => x.w === b.width && x.h === b.height)?.id ?? 'custom', b.width, b.height);
    c().requestRenderAll();
    loading.current = false;
    refresh();
  };
  const sizeTo = (id: SizeId, w: number, h: number) => { sizeRef.current = { id, w, h }; setSize(sizeRef.current); fit(); };
  const restore = async (from: React.MutableRefObject<string[]>, to: React.MutableRefObject<string[]>) => {
    if (from === past && past.current.length < 2) return;
    if (from === future && !future.current.length) return;
    loading.current = true;
    if (from === past) to.current.push(past.current.pop()!);
    else past.current.push(future.current.pop()!);
    await show(past.current[past.current.length - 1]);
    keepTimer.current = window.setTimeout(keepNow, 700);
  };
  const undo = () => void restore(past, future);
  const redo = () => void restore(future, past);

  // ---- canvas ----
  const fit = useCallback(() => {
    const k = cv.current, w = wrap.current;
    if (!k || !w) return;
    // Hidden (the other tab is open): measured again when it shows.
    if (w.clientWidth < 80 || w.clientHeight < 80) return;
    const { w: W, h: H } = sizeRef.current;
    const z = Math.min((w.clientWidth - 48) / W, (w.clientHeight - 48) / H, 1);
    k.setDimensions({ width: Math.round(W * z), height: Math.round(H * z) });
    k.setZoom(z);
    k.requestRenderAll();
  }, []);

  useEffect(() => {
    const k = new Canvas(el.current!, { preserveObjectStacking: true, controlsAboveOverlay: true, selectionColor: 'rgba(10,132,255,0.12)', selectionBorderColor: '#0a84ff', selectionLineWidth: 1.5, fireRightClick: false, stopContextMenu: true });
    cv.current = k;
    const back = new Rect({ left: 540, top: 540, width: 1080, height: 1080, fill: linear(['#1a1446', '#5b2bd6', '#ff5fa2'], 145), selectable: false, evented: false, hoverCursor: 'default' }) as Named;
    back.layerName = BG;
    k.add(back);
    const title = new FxText('Your title', { left: 540, top: 440, width: 900, fontSize: 132, fontFamily: 'Montserrat Variable', fontWeight: 800, fill: '#ffffff', textAlign: 'center', layerName: 'Title' });
    const sub = new FxText('Write something here', { left: 540, top: 620, width: 800, fontSize: 48, fontFamily: 'Outfit Variable', fontWeight: 400, fill: 'rgba(255,255,255,0.85)', textAlign: 'center', charSpacing: 60, layerName: 'Subtitle' });
    [title, sub].forEach((o) => { look(o); k.add(o); });
    void Promise.all([ensureFont(fontByName('Montserrat'), 800), ensureFont(fontByName('Outfit'))]).then(() => { title.initDimensions(); sub.initDimensions(); k.requestRenderAll(); });

    const changed = () => { remember(true); refresh(); };
    k.on('object:added', (e) => { look(e.target); changed(); });
    k.on('object:removed', changed);
    k.on('object:modified', changed);
    k.on('text:changed', () => { remember(); refresh(); });
    k.on('selection:created', refresh);
    k.on('selection:updated', refresh);
    k.on('selection:cleared', refresh);

    // Guides that snap to the poster's edges and middle, and to the other layers.
    k.on('object:moving', (e) => {
      const o = e.target;
      const z = k.getZoom();
      const near = 7 / z;
      const { w: W, h: H } = sizeRef.current;
      const r = o.getBoundingRect();
      const xs = [0, W / 2, W], ys = [0, H / 2, H];
      for (const other of k.getObjects()) {
        if (other === o || isBg(other) || !other.visible) continue;
        const b = other.getBoundingRect();
        xs.push(b.left, b.left + b.width / 2, b.left + b.width);
        ys.push(b.top, b.top + b.height / 2, b.top + b.height);
      }
      const snap = (edges: number[], lines: number[]) => {
        let best: { d: number; at: number } | null = null;
        for (const e2 of edges) for (const l of lines) { const d = l - e2; if (Math.abs(d) < near && (!best || Math.abs(d) < Math.abs(best.d))) best = { d, at: l }; }
        return best;
      };
      const sx = snap([r.left, r.left + r.width / 2, r.left + r.width], xs);
      const sy = snap([r.top, r.top + r.height / 2, r.top + r.height], ys);
      if (sx) o.set('left', o.left + sx.d);
      if (sy) o.set('top', o.top + sy.d);
      guides.current = { x: sx ? [sx.at] : [], y: sy ? [sy.at] : [] };
    });
    const clearGuides = () => { if (guides.current.x.length || guides.current.y.length) { guides.current = { x: [], y: [] }; k.requestRenderAll(); } };
    k.on('mouse:up', clearGuides);
    k.on('after:render', ({ ctx }) => {
      const g = guides.current;
      if (!g.x.length && !g.y.length) return;
      const v = k.viewportTransform;
      const { w: W, h: H } = sizeRef.current;
      ctx.save();
      ctx.transform(v[0], v[1], v[2], v[3], v[4], v[5]);
      ctx.strokeStyle = '#ff2d78';
      ctx.lineWidth = 1 / k.getZoom();
      ctx.beginPath();
      g.x.forEach((x) => { ctx.moveTo(x, 0); ctx.lineTo(x, H); });
      g.y.forEach((y) => { ctx.moveTo(0, y); ctx.lineTo(W, y); });
      ctx.stroke();
      ctx.restore();
    });
    k.on('mouse:dblclick', (e: TPointerEventInfo) => {
      if (e.target instanceof FxText) { e.target.enterEditing(); e.target.selectAll(); }
      if (e.target instanceof Slot) choosePhoto(e.target);
    });

    past.current = [];
    loading.current = true;
    void last().then(async (d) => {
      if (!cv.current) return;
      if (d) {
        // The pictures get a new address each time NEXUS is opened.
        const state = d.pictures.reduce((s, x) => s.replaceAll(x.url, held(x.blob)), d.state);
        await show(state).catch(() => undefined);
      }
      loading.current = false;
      if (cv.current) { past.current = [snapshot()]; refresh(); }
    });
    const ro = new ResizeObserver(() => fit());
    ro.observe(wrap.current!);
    fit();
    return () => { ro.disconnect(); window.clearTimeout(saveTimer.current); if (past.current.length > 1) keepNow(); void k.dispose(); cv.current = null; pictures.current.forEach((_, u) => URL.revokeObjectURL(u)); pictures.current = new Map(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- adding ----
  const place = (o: FabricObject, name?: string) => {
    const { w: W, h: H } = sizeRef.current;
    if (name) (o as Named).layerName = name;
    o.set({ left: W / 2, top: H / 2 });
    look(o);
    c().add(o);
    c().setActiveObject(o);
    c().requestRenderAll();
  };
  const addText = () => {
    const { w: W } = sizeRef.current;
    const t = new FxText('New text', { width: W * 0.7, fontSize: Math.round(W * 0.07), fontFamily: 'Montserrat Variable', fontWeight: 700, fill: '#ffffff', textAlign: 'center' });
    place(t);
  };
  const addShape = (kind: 'rect' | 'circle') => {
    const { w: W } = sizeRef.current;
    place(kind === 'rect' ? new Rect({ width: W * 0.4, height: W * 0.25, rx: W * 0.02, ry: W * 0.02, fill: '#ffffff' }) : new Circle({ radius: W * 0.14, fill: '#ffd60a' }), kind === 'rect' ? 'Rectangle' : 'Circle');
  };
  const choosePhoto = (o: Slot | Framed) => { target.current = o; fileInput.current?.click(); };
  /** A new layer in the place of an old one, as high up as that was. */
  const swap = (from: FabricObject, to: FabricObject) => {
    const k = c(), at = k.getObjects().indexOf(from);
    look(to);
    loading.current = true;
    k.remove(from);
    k.insertAt(at, to);
    loading.current = false;
    k.setActiveObject(to);
    k.requestRenderAll();
    remember(true);
    refresh();
  };
  const addPicture = useCallback(async (blob: Blob, name: string, into?: Slot | Framed | null) => {
    const file = await (blob instanceof File ? openable(blob) : upright(blob)).catch((e: unknown) => { notify(`${name || 'This file'}: ${said(e, 'it could not be opened.')}`, 'error'); return null; });
    if (!file) return false;
    const img = await FabricImage.fromURL(held(file)).catch(() => null);
    if (!img?.width || !img.height) {
      notify(`${name || 'This file'} is damaged, or it is not a picture.`, 'error');
      return false;
    }
    const { w: W, h: H } = sizeRef.current;
    // A place that waits for a photo gets it, cut to its shape.
    const there = into && c().getObjects().includes(into) ? into : c().getObjects().find((o) => o instanceof Slot && o.visible) as Slot | undefined;
    if (there) {
      const f = placeOf(there);
      frameIn(img as Framed, there instanceof Slot ? f : { ...f, x: 0.5, y: 0.35, near: 1 });
      img.set({ left: there.left, top: there.top, angle: there.angle, opacity: there.opacity });
      (img as Named).layerName = name.slice(0, 40) || 'Picture';
      swap(there, img);
      return true;
    }
    img.scale(Math.min((W * 0.7) / img.width, (H * 0.7) / img.height, 1));
    place(img, name.slice(0, 40) || 'Picture');
    return true;
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (incoming && cv.current) void addPicture(incoming.blob, incoming.name).then((there) => there && notify('It is on the poster.', 'success'));
  }, [incoming, addPicture]); // eslint-disable-line react-hooks/exhaustive-deps

  // Pictures dropped on the canvas or pasted come in as layers.
  useEffect(() => {
    if (!active) return undefined;
    const paste = (e: ClipboardEvent) => {
      if ((e.target as HTMLElement)?.closest?.('input, textarea')) return;
      const f = [...(e.clipboardData?.files ?? [])].find((x) => x.type.startsWith('image/'));
      if (f) { e.preventDefault(); void addPicture(f, 'Pasted picture'); }
    };
    window.addEventListener('paste', paste);
    return () => window.removeEventListener('paste', paste);
  }, [active, addPicture]);

  // ---- size ----
  const resize = (id: SizeId, w?: number, h?: number) => {
    const preset = SIZES.find((s) => s.id === id)!;
    const W = Math.round(Math.min(8000, Math.max(200, w ?? (id === 'custom' ? size.w : preset.w))));
    const H = Math.round(Math.min(8000, Math.max(200, h ?? (id === 'custom' ? size.h : preset.h))));
    const k = c(), sx = W / size.w, sy = H / size.h, s = Math.min(sx, sy);
    for (const o of k.getObjects()) {
      if (isBg(o)) o.set({ left: W / 2, top: H / 2, width: W, height: H });
      else o.set({ left: o.left * sx, top: o.top * sy, scaleX: o.scaleX * s, scaleY: o.scaleY * s });
      o.setCoords();
    }
    sizeTo(id, W, H);
    remember(true);
  };
  const start = async (t: Template) => {
    setSheet(false);
    const to = SIZES.find((x) => x.id === t.size)!, k = c();
    await fontsOf(t);
    if (!cv.current) return;
    k.discardActiveObject();
    loading.current = true;
    k.remove(...k.getObjects());
    sizeTo(to.id, to.w, to.h);
    build(t, to.w, to.h).forEach((o) => { look(o); k.add(o); });
    loading.current = false;
    k.requestRenderAll();
    remember(true);
    refresh();
  };

  // ---- the chosen layer ----
  const set = (p: Record<string, unknown>) => {
    if (!sel) return;
    sel.set(p);
    if (sel instanceof FxText) sel.initDimensions();
    sel.setCoords();
    c().requestRenderAll();
    remember();
    refresh();
  };
  const setFx = (p: Partial<FxText['fx']>) => {
    if (!text) return;
    text.fx = { ...text.fx, ...p };
    c().requestRenderAll();
    remember();
    refresh();
  };
  /** Another part of the photo in the same place, nearer or rounder. */
  const reframe = (p: Partial<Look>) => { if (!framed) return; frameIn(framed, { ...placeOf(framed), ...p }); c().requestRenderAll(); remember(); refresh(); };
  const setFont = async (name: string) => {
    if (!text) return;
    const f = fontByName(name);
    await ensureFont(f, Number(text.fontWeight) || 400);
    set({ fontFamily: f.family, fontWeight: f.variable ? text.fontWeight : 400 });
  };
  const order = (how: 'up' | 'down') => {
    if (!sel) return;
    const k = c();
    if (how === 'up') k.bringObjectForward(sel);
    else if (k.getObjects().indexOf(sel) > 1) k.sendObjectBackwards(sel);
    k.requestRenderAll();
    remember(true);
    refresh();
  };
  const remove = () => {
    const k = c();
    k.getActiveObjects().filter((o) => !isBg(o)).forEach((o) => k.remove(o));
    k.discardActiveObject();
    k.requestRenderAll();
  };
  const duplicate = async () => {
    if (!sel) return;
    const copy = await sel.clone(['fx', 'layerName']);
    copy.set({ left: sel.left + 30, top: sel.top + 30 });
    look(copy);
    c().add(copy);
    c().setActiveObject(copy);
  };
  const toggleLock = (o: FabricObject) => {
    const locked = !o.lockMovementX;
    o.set({ lockMovementX: locked, lockMovementY: locked, lockScalingX: locked, lockScalingY: locked, lockRotation: locked, hasControls: !locked });
    c().requestRenderAll();
    remember(true);
    refresh();
  };
  const alignTo = (where: 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom') => {
    if (!sel) return;
    const { w: W, h: H } = sizeRef.current;
    const r = sel.getBoundingRect();
    const dx = where === 'left' ? -r.left : where === 'right' ? W - (r.left + r.width) : where === 'center' ? W / 2 - (r.left + r.width / 2) : 0;
    const dy = where === 'top' ? -r.top : where === 'bottom' ? H - (r.top + r.height) : where === 'middle' ? H / 2 - (r.top + r.height / 2) : 0;
    set({ left: sel.left + dx, top: sel.top + dy });
  };

  // ---- background ----
  const setBackground = (fill: string | string[] | null) => {
    const b = bg();
    if (!b) return;
    b.set({ fill: fill === null ? 'transparent' : Array.isArray(fill) ? (fill.length > 1 ? linear(fill, 145) : fill[0]) : fill });
    c().requestRenderAll();
    remember(true);
    refresh();
  };

  // ---- typography studio ----
  const styleWith = async (st: TextStyle, bgColors?: string[]) => {
    let t = text;
    if (!t) {
      addText();
      t = c().getActiveObject() as FxText;
    }
    const r = await applyStyle(t, st);
    if (withBg) {
      if (bgColors) setBackground(bgColors);
      else if (r.background?.type && r.background.type !== 'none' && r.background.colors?.length) setBackground(r.background.type === 'solid' ? [r.background.colors[0]] : r.background.colors.slice(0, 4));
    }
    c().requestRenderAll();
    remember(true);
    refresh();
  };
  const askAi = async () => {
    if (!prompt.trim() || busy) return;
    setBusy('NEXUS AI is designing the style');
    setWhy('');
    try {
      const st = await nexusRpc<TextStyle>('ai_style', { prompt: prompt.trim(), text: text?.text ?? '', fonts: FONTS.map((f) => f.name) });
      await styleWith(st);
      setWhy(st.why ?? '');
    } catch (e) {
      notify(said(e, 'NEXUS AI could not make a style.'), 'error');
    } finally {
      setBusy('');
    }
  };
  /** The styled text as a picture layer: keeps every effect, background already transparent. */
  const toGraphic = async () => {
    if (!text) return;
    const shadow = text.shadow;
    const pad = text.fontSize * (text.fx.effect === 'neon' ? 1 : 0.6);
    // A wide invisible shadow makes room for the glow and the depth around the letters.
    text.shadow = new Shadow({ color: 'rgba(0,0,0,0)', blur: pad });
    const canvasEl = text.toCanvasElement({ multiplier: 2 });
    text.shadow = shadow;
    const blob = await new Promise<Blob | null>((ok) => canvasEl.toBlob(ok, 'image/png')), img = blob && await FabricImage.fromURL(held(blob)).catch(() => null);
    if (!img || !cv.current) { notify('This text could not become a picture.', 'error'); return; }
    img.set({ left: text.left, top: text.top, angle: text.angle, scaleX: text.scaleX / 2, scaleY: text.scaleY / 2 });
    (img as Named).layerName = `Graphic “${text.text.slice(0, 18)}”`;
    swap(text, img);
    notify('Now a picture layer, with every effect kept.', 'success');
  };
  const cutSelected = async () => {
    if (!(sel instanceof FabricImage) || busy) return;
    setBusy('Removing the background');
    try {
      const src = sel.getElement() as HTMLImageElement | HTMLCanvasElement;
      const tmp = document.createElement('canvas');
      tmp.width = 'naturalWidth' in src ? src.naturalWidth : src.width;
      tmp.height = 'naturalHeight' in src ? src.naturalHeight : src.height;
      tmp.getContext('2d')!.drawImage(src, 0, 0);
      const blob = await new Promise<Blob>((ok, no) => tmp.toBlob((b) => (b ? ok(b) : no(new Error('No picture'))), 'image/png'));
      const out = await cutout(blob);
      const img = await FabricImage.fromURL(held(out));
      img.set({ left: sel.left, top: sel.top, angle: sel.angle, scaleX: sel.scaleX, scaleY: sel.scaleY, flipX: sel.flipX, flipY: sel.flipY, opacity: sel.opacity });
      if ((sel as Framed).frame) frameIn(img as Framed, placeOf(sel as Framed));
      (img as Named).layerName = `${nameOf(sel)} (cutout)`;
      swap(sel, img);
    } catch (e) {
      notify(said(e, 'The background could not be removed.'), 'error');
    } finally {
      setBusy('');
    }
  };

  // ---- export ----
  const render = (format: 'png' | 'jpeg') => {
    const k = c();
    k.discardActiveObject();
    const b = bg();
    const transparent = b?.fill === 'transparent';
    if (format === 'jpeg' && transparent) b!.set({ fill: '#ffffff' });
    // Full size, straight from the canvas: no data: address (the app's policy refuses those). A place still without a photo says nothing.
    Slot.quiet = true;
    k.getObjects().forEach((o) => { if (o instanceof Slot) o.dirty = true; });
    const out = k.toCanvasElement(1 / k.getZoom());
    Slot.quiet = false;
    k.getObjects().forEach((o) => { if (o instanceof Slot) o.dirty = true; });
    if (format === 'jpeg' && transparent) b!.set({ fill: 'transparent' });
    k.requestRenderAll();
    refresh();
    return new Promise<Blob>((ok, no) => out.toBlob((bl) => (bl ? ok(bl) : no(new Error('The poster could not be made.'))), `image/${format}`, 0.95));
  };
  const exportAs = async (kind: 'png' | 'jpg' | 'pdf') => {
    if (busy) return;
    setBusy(`Exporting ${kind.toUpperCase()}`);
    setSaved(null);
    try {
      const stem = `Poster ${stamp().replace(':', '.')}`;
      const blob = await render(kind === 'jpg' ? 'jpeg' : 'png');
      let staged = (await stageWorkspaceFile(new File([blob], `${stem}.${kind === 'jpg' ? 'jpg' : 'png'}`, { type: blob.type }))).staged_path;
      if (kind === 'pdf') {
        const r = await nexusRpc<{ output_path: string }>('pdf_images_merge', {
          images: [{ path: staged, rotation_deg: 0 }],
          output_filename: stem,
          page_size: size.id === 'a4' ? 'a4' : 'fit',
          orientation: 'auto',
          margin_pt: 0,
          compress: false,
          compression_preset: null,
          draft: true,
        });
        staged = r.output_path;
      }
      const r = await nexusRpc<{ path: string; name: string }>('security_keep', { staged_path: staged, name: `${stem}.${kind}`, place: 'imgworkshop' });
      setSaved(r.path);
      notify(`Saved as ${r.name}.`, 'success');
    } catch (e) {
      notify(said(e, 'The poster could not be exported.'), 'error');
    } finally {
      setBusy('');
    }
  };
  const copyPoster = async () => {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': await render('png') })]);
      notify('Poster copied.', 'success');
    } catch {
      notify('It could not be copied here. Export it instead.', 'error');
    }
  };

  // ---- keys, as in Keynote and Canva ----
  useEffect(() => {
    if (!active) return undefined;
    const key = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      const k = cv.current;
      if (!k || t.closest('input, textarea, select, [contenteditable]')) return;
      const a = k.getActiveObject();
      if (a instanceof FxText && a.isEditing) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
      if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
      if (mod && e.key.toLowerCase() === 'd') { e.preventDefault(); void duplicate(); return; }
      if (!mod && !e.altKey && e.key.toLowerCase() === 't') { e.preventDefault(); addText(); return; } // its button says so
      if (!a) return;
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); remove(); return; }
      const step = e.shiftKey ? 10 : 1;
      const d: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
      if (d[e.key]) { e.preventDefault(); a.set({ left: a.left + d[e.key][0], top: a.top + d[e.key][1] }); a.setCoords(); k.requestRenderAll(); remember(); }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

  const layers = useMemo(() => (cv.current ? [...cv.current.getObjects()].reverse() : []), [ver, sel]); // eslint-disable-line react-hooks/exhaustive-deps
  const fillOf = (o: FabricObject) => (typeof o.fill === 'string' ? o.fill : '#ffffff');
  const curFont = text ? FONTS.find((f) => f.family === text.fontFamily) ?? FONTS[0] : null;
  const back = bg();
  const backMode = !back || back.fill === 'transparent' ? 'none' : typeof back.fill === 'string' ? 'solid' : 'linear';
  const backOf = !back?.fill ? '' : typeof back.fill === 'string' ? back.fill : ((back.fill as { colorStops?: { color: string }[] }).colorStops ?? []).map((x) => x.color).join();

  return (
    <div className="iw-studio" data-testid="imgw-poster">
      <div className="iw-top" role="toolbar" aria-label="Poster">
        <GlassButton size="sm" testId="iw-templates-open" onClick={() => setSheet(true)}><LayoutTemplate className="w-4 h-4" /> Templates</GlassButton>
        <div className="iw-seg">
          <button type="button" className="iw-tb" data-testid="iw-add-text" onClick={addText} title="Text (T)"><Type size={16} /><span>Text</span></button>
          <button type="button" className="iw-tb" data-testid="iw-add-image" onClick={() => { target.current = null; fileInput.current?.click(); }} title="Picture"><ImagePlus size={16} /><span>Picture</span></button>
          <button type="button" className="iw-tb" onClick={() => addShape('rect')} title="Rectangle"><Square size={16} /><span>Shape</span></button>
          <button type="button" className="iw-tb" onClick={() => addShape('circle')} title="Circle"><CircleIcon size={16} /></button>
        </div>
        <input ref={fileInput} type="file" accept={PICTURES} multiple hidden data-testid="iw-image-input" onChange={(e) => { const fs = [...(e.target.files ?? [])], into = target.current; e.target.value = ''; target.current = null; void (async () => { for (const [i, f] of fs.entries()) await addPicture(f, f.name.replace(/\.[^.]+$/, ''), i ? null : into); })(); }} />
        <select className="iw-pick" aria-label="Size" data-testid="iw-size" value={size.id} onChange={(e) => resize(e.target.value as SizeId)}>
          {SIZES.map((s) => <option key={s.id} value={s.id}>{s.label}{s.id !== 'custom' ? ` · ${s.w}×${s.h}` : ''}</option>)}
        </select>
        {size.id === 'custom' && (
          <span className="iw-wh">
            <input type="number" aria-label="Width" min={200} max={8000} value={size.w} onChange={(e) => resize('custom', Number(e.target.value) || size.w, size.h)} />×
            <input type="number" aria-label="Height" min={200} max={8000} value={size.h} onChange={(e) => resize('custom', size.w, Number(e.target.value) || size.h)} />
          </span>
        )}
        <div className="sx-grow" />
        <button type="button" className="nx-icon-btn" title="Undo (Ctrl+Z)" aria-label="Undo" data-testid="iw-undo" disabled={past.current.length < 2} onClick={undo}><Undo2 size={17} /></button>
        <button type="button" className="nx-icon-btn" title="Redo (Ctrl+Shift+Z)" aria-label="Redo" disabled={!future.current.length} onClick={redo}><Redo2 size={17} /></button>
        <button type="button" className="nx-icon-btn" title="Fit" aria-label="Fit the poster" onClick={fit}><Maximize size={16} /></button>
        <GlassButton size="sm" variant="ghost" onClick={() => void copyPoster()}><Copy className="w-4 h-4" /> Copy</GlassButton>
        <div className="iw-export">
          {(['png', 'jpg', 'pdf'] as const).map((k) => (
            <button key={k} type="button" data-testid={`iw-export-${k}`} aria-label={`Export ${k.toUpperCase()}`} disabled={!!busy} onClick={() => void exportAs(k)}><FileDown size={14} />{k.toUpperCase()}</button>
          ))}
        </div>
      </div>

      <Templates open={sheet} sizes={SIZES} onClose={() => setSheet(false)} onPick={(t) => void start(t)} />
      <div className="iw-body">
        <div ref={wrap} className="iw-stage" data-transparent={backMode === 'none' || undefined}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            e.stopPropagation();
            const all = [...e.dataTransfer.files], pics = all.filter(isPicture);
            if (all.length && !pics.length) notify('Only pictures fit on a poster.', 'error');
            const under = c().findTarget(e.nativeEvent as unknown as Parameters<Canvas['findTarget']>[0]) as unknown as { target?: FabricObject } | FabricObject | undefined, hit = under instanceof FabricObject ? under : under?.target;
            const into = hit instanceof Slot || (hit instanceof FabricImage && (hit as Framed).frame) ? (hit as Slot | Framed) : null;
            void (async () => { for (const [i, f] of pics.entries()) await addPicture(f, f.name.replace(/\.[^.]+$/, ''), i ? null : into); })();
          }}
        >
          <div className="iw-paper"><canvas ref={el} data-testid="iw-canvas" data-layers={layers.length} data-history={past.current.length} /></div>
          {busy && <div className="iw-chip" role="status"><Busy size={15} /> {busy}…</div>}
        </div>

        <aside className="iw-inspector" aria-label="Inspector">
          {/* Typography studio: always here, it styles the chosen text or makes a new one. */}
          <section className="iw-card iw-ai">
            <h4><Sparkles size={15} /> Typography studio</h4>
            <form onSubmit={(e) => { e.preventDefault(); void askAi(); }}>
              <textarea data-testid="iw-ai-prompt" rows={2} placeholder="bold 3D neon synthwave title…" value={prompt} onChange={(e) => setPrompt(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void askAi(); } }} />
              <div className="iw-row">
                <label className="iw-check"><input type="checkbox" checked={withBg} onChange={(e) => setWithBg(e.target.checked)} /> Background too</label>
                <GlassButton size="sm" variant="primary" type="submit" testId="iw-ai-go" disabled={!prompt.trim() || !!busy}><Wand2 className="w-4 h-4" /> Style with NEXUS AI</GlassButton>
              </div>
            </form>
            {why && <p className="iw-why">{why}</p>}
            <div className="iw-presets">
              {PRESETS.map((p) => (
                <button key={p.name} type="button" data-testid={`iw-preset-${p.name.toLowerCase().replace(/\s/g, '')}`} style={{ fontFamily: `"${fontByName(p.style.font ?? '').family}"` }} onClick={() => void styleWith(p.style, p.bg)}>{p.name}</button>
              ))}
            </div>
          </section>

          {text && (
            <section className="iw-card" data-testid="iw-text-panel">
              <h4><Type size={15} /> Text</h4>
              <select className="iw-pick iw-font" aria-label="Font" data-testid="iw-font" value={curFont?.name} style={{ fontFamily: `"${curFont?.family}"` }} onChange={(e) => void setFont(e.target.value)}>
                {KINDS.map((k) => <optgroup key={k} label={k}>{FONTS.filter((f) => f.kind === k).map((f) => <option key={f.name} value={f.name}>{f.name}</option>)}</optgroup>)}
              </select>
              <div className="iw-row">
                <label className="iw-num"><span>Size</span><input type="number" min={6} max={1200} value={Math.round(text.fontSize)} onChange={(e) => set({ fontSize: Number(e.target.value) || text.fontSize })} /></label>
                <div className="iw-btns">
                  <button type="button" aria-pressed={Number(text.fontWeight) >= 700} title="Bold" onClick={() => set({ fontWeight: Number(text.fontWeight) >= 700 ? 400 : 800 })}><Bold size={15} /></button>
                  <button type="button" aria-pressed={text.fontStyle === 'italic'} title="Italic" onClick={() => set({ fontStyle: text.fontStyle === 'italic' ? 'normal' : 'italic' })}><Italic size={15} /></button>
                  {(['left', 'center', 'right'] as const).map((a) => <button key={a} type="button" aria-pressed={text.textAlign === a} title={a} onClick={() => set({ textAlign: a })}>{a === 'left' ? <AlignLeft size={15} /> : a === 'center' ? <AlignCenter size={15} /> : <AlignRight size={15} />}</button>)}
                </div>
              </div>
              {curFont?.variable && <Slider label="Weight" min={100} max={900} step={100} value={Number(text.fontWeight) || 400} onChange={(v) => set({ fontWeight: v })} />}
              <Slider label="Spacing" min={-50} max={600} step={10} value={text.charSpacing} onChange={(v) => set({ charSpacing: v })} />
              <Slider label="Line height" min={0.7} max={2} step={0.05} value={text.lineHeight} onChange={(v) => set({ lineHeight: v })} />
              <div className="iw-row">
                <label className="iw-color"><span>Fill</span><input type="color" value={fillOf(text).startsWith('#') ? fillOf(text) : '#ffffff'} onChange={(e) => set({ fill: e.target.value })} /></label>
                <label className="iw-color"><span>Outline</span><input type="color" value={typeof text.stroke === 'string' && text.stroke ? text.stroke : '#000000'} onChange={(e) => set({ stroke: e.target.value, strokeWidth: text.strokeWidth || text.fontSize * 0.03, paintFirst: 'stroke' })} /></label>
                <button type="button" className="iw-mini" onClick={() => set({ text: text.text === text.text.toUpperCase() ? text.text.toLowerCase() : text.text.toUpperCase() })}>Aa</button>
              </div>
              {text.strokeWidth > 0 && <Slider label="Outline width" min={0} max={Math.round(text.fontSize * 0.15)} step={1} value={text.strokeWidth} onChange={(v) => set({ strokeWidth: v, stroke: v ? text.stroke || '#000000' : null })} />}
              <label className="iw-line"><span>Effect</span>
                <select className="iw-pick" data-testid="iw-effect" value={text.fx.effect} onChange={(e) => setFx({ effect: e.target.value as Effect })}>
                  {EFFECTS.map((x) => <option key={x} value={x}>{x === 'none' ? 'None' : x[0].toUpperCase() + x.slice(1)}</option>)}
                </select>
                {text.fx.effect !== 'none' && <input type="color" aria-label="Effect colour" value={text.fx.color} onChange={(e) => setFx({ color: e.target.value })} />}
              </label>
              {(text.fx.effect === 'extrude' || text.fx.effect === 'retro') && <Slider label="Depth" min={0.02} max={0.4} step={0.01} value={text.fx.depth} onChange={(v) => setFx({ depth: v })} />}
              <GlassButton size="sm" variant="secondary" testId="iw-to-graphic" onClick={() => void toGraphic()}><Layers3 className="w-4 h-4" /> Make it a graphic layer</GlassButton>
            </section>
          )}

          {sel && !isBg(sel) && (
            <section className="iw-card">
              <h4>{nameOf(sel)}</h4>
              {(sel instanceof Slot || framed) && <GlassButton size="sm" variant={framed ? 'secondary' : 'primary'} testId="iw-slot-photo" onClick={() => choosePhoto((framed ?? sel) as Slot | Framed)}><ImagePlus className="w-4 h-4" /> {framed ? 'Another photo' : 'Choose the photo'}</GlassButton>}
              {framed && <>
                <Slider label="Nearer" min={1} max={4} step={0.02} value={framed.frame!.near} onChange={(near) => reframe({ near })} />
                <Slider label="Across" min={0} max={1} step={0.01} value={framed.frame!.x} onChange={(x) => reframe({ x })} />
                <Slider label="Up, down" min={0} max={1} step={0.01} value={framed.frame!.y} onChange={(y) => reframe({ y })} />
                <Slider label="Corners" min={0} max={Math.round(Math.min(framed.getScaledWidth(), framed.getScaledHeight()) / 2)} step={1} value={placeOf(framed).r} onChange={(v) => reframe({ r: v })} />
              </>}
              {sel instanceof FabricImage && <GlassButton size="sm" variant="secondary" testId="iw-cut-selected" disabled={!!busy} onClick={() => void cutSelected()}><Eraser className="w-4 h-4" /> Remove its background</GlassButton>}
              {!(sel instanceof FxText) && !(sel instanceof FabricImage) && (
                <label className="iw-color"><span>Colour</span><input type="color" value={fillOf(sel).startsWith('#') ? fillOf(sel) : '#ffffff'} onChange={(e) => set({ fill: e.target.value })} /></label>
              )}
              {sel instanceof Rect && <Slider label="Corners" min={0} max={Math.round(Math.min(sel.width, sel.height) / 2)} step={1} value={sel.rx ?? 0} onChange={(v) => set({ rx: v, ry: v })} />}
              <Slider label="Opacity" min={0} max={1} step={0.01} value={sel.opacity} onChange={(v) => set({ opacity: v })} />
              <Slider label="Rotation" min={-180} max={180} step={1} value={Math.round(((sel.angle + 180) % 360) - 180)} onChange={(v) => set({ angle: v })} />
              <div className="iw-btns iw-align">
                {(['left', 'center', 'right', 'top', 'middle', 'bottom'] as const).map((a) => <button key={a} type="button" title={`Align ${a}`} onClick={() => alignTo(a)}><i data-a={a} /></button>)}
              </div>
              <div className="iw-btns">
                <button type="button" title="Bring forward" aria-label="Bring forward" onClick={() => order('up')}><ArrowUp size={15} /></button>
                <button type="button" title="Send backward" aria-label="Send backward" onClick={() => order('down')}><ArrowDown size={15} /></button>
                <button type="button" title="Duplicate (Ctrl+D)" aria-label="Duplicate" onClick={() => void duplicate()}><Copy size={15} /></button>
                <button type="button" title="Delete" aria-label="Delete" data-testid="iw-delete" onClick={remove}><Trash2 size={15} /></button>
              </div>
            </section>
          )}

          {!sel && (
            <section className="iw-card">
              <h4>Poster background</h4>
              <div className="iw-swatches" role="radiogroup" aria-label="Background">
                <button type="button" role="radio" aria-checked={backMode === 'none'} data-none title="Transparent" aria-label="Transparent" onClick={() => setBackground(null)} />
                {BACKS.map(([name, ...cs]) => (
                  <button key={name} type="button" role="radio" aria-checked={cs.join() === backOf} title={name} aria-label={name} style={{ background: cs.length > 1 ? `linear-gradient(145deg, ${cs.join(',')})` : cs[0] }} onClick={() => setBackground(cs)} />
                ))}
                <input type="color" aria-label="A colour" onChange={(e) => setBackground([e.target.value])} />
              </div>
            </section>
          )}

          <section className="iw-card iw-layers" data-testid="iw-layers">
            <h4><Layers3 size={15} /> Layers</h4>
            <ul>
              {layers.map((o) => (
                <li key={(o as unknown as { __uid?: number }).__uid ?? layers.indexOf(o)} data-on={o === sel || undefined} data-bg={isBg(o) || undefined}>
                  <button type="button" className="iw-layer" onClick={() => { if (!isBg(o)) { c().setActiveObject(o); c().requestRenderAll(); refresh(); } }}>
                    <i className="iw-kind">{o instanceof FxText ? <Type size={13} /> : o instanceof FabricImage ? <ImagePlus size={13} /> : <Square size={13} />}</i>
                    <span>{isBg(o) ? 'Background' : nameOf(o)}</span>
                  </button>
                  {!isBg(o) && (
                    <>
                      <button type="button" className="iw-ico" aria-label={o.lockMovementX ? 'Unlock' : 'Lock'} onClick={() => toggleLock(o)}>{o.lockMovementX ? <Lock size={13} /> : <LockOpen size={13} />}</button>
                      <button type="button" className="iw-ico" aria-label={o.visible ? 'Hide' : 'Show'} onClick={() => { o.set({ visible: !o.visible }); c().requestRenderAll(); remember(); refresh(); }}>{o.visible ? <Eye size={13} /> : <EyeOff size={13} />}</button>
                    </>
                  )}
                </li>
              ))}
            </ul>
          </section>
          {saved && (
            <div className="sx-done" role="status" data-testid="iw-saved">
              <b>Saved in NEXUS ImgWorkshop</b>
              <GlassButton size="sm" variant="secondary" onClick={() => void openOutputFile(saved)}>Open</GlassButton>
              <GlassButton size="sm" variant="ghost" onClick={() => void revealOutputFile(saved)}>Show</GlassButton>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
};

const Slider: React.FC<{ label: string; min: number; max: number; step: number; value: number; onChange: (v: number) => void }> = ({ label, min, max, step, value, onChange }) => (
  <label className="iw-slider">
    <span>{label}</span>
    <input type="range" min={min} max={max} step={step} value={value} style={{ '--p': `${((value - min) / (max - min)) * 100}%` } as React.CSSProperties} onChange={(e) => onChange(Number(e.target.value))} />
    <b>{step < 1 ? value.toFixed(2) : Math.round(value)}</b>
  </label>
);
