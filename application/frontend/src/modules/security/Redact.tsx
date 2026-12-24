/** NEXUS Security › Hide: blur, pixelate or cover what is private in pictures and PDFs,
 *  add arrows and notes, then copy or save. What is hidden is really gone: the picture is
 *  made smaller before it is blurred, and a PDF comes back as flat pages without text. */
import { Busy } from '../../components/sea';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Showcase } from '../../components/Showcase';
import { BlurScene, FindScene, FlatScene } from '../../components/showcaseTools';
import { ArrowUpRight, ChevronLeft, ChevronRight, Copy, Droplets, FolderOpen, Grid3x3, MousePointer2, Redo2, Save, ScanSearch, Search, Square, Trash2, Type, Undo2, X } from 'lucide-react';
import { nexusRpc, openOutputFile, revealOutputFile, stageWorkspaceFile } from '../../api/client';
import { GlassButton } from '../../components/GlassUI';
import { DropCard } from '../files/DropCard';
import { asList, filesIn, NOT_PAGE, usePageDrop, type Incoming } from '../files/bench';
import { said } from '../files/JobList';
import { loadPdfDocument, renderPdfPageHighDpi } from '../../utils/pdfRenderer';
import { readText } from '../../utils/ocr';
import { openable, PICTURES } from '../../utils/upright';

type Notify = (message: string, tone?: 'info' | 'error' | 'success') => void;
type Tool = 'select' | 'blur' | 'pixel' | 'black' | 'arrow' | 'text';
type Cover = 'blur' | 'pixel' | 'black';
export interface Mark { id: number; kind: Cover | 'arrow' | 'text'; x: number; y: number; w: number; h: number; text?: string; color?: string; power: 1 | 2 | 3 }
/** `pt`: how large the page is on paper, for a PDF. */
interface Page { base: HTMLCanvasElement; marks: Mark[]; pt?: [number, number] }
interface Doc { name: string; kind: 'image' | 'pdf'; ext: string; pages: Page[] }

const TOOLS: { id: Tool; label: string; key: string; icon: React.ReactNode }[] = [
  { id: 'select', label: 'Move', key: 'V', icon: <MousePointer2 size={16} /> },
  { id: 'blur', label: 'Blur', key: 'B', icon: <Droplets size={16} /> },
  { id: 'pixel', label: 'Pixelate', key: 'P', icon: <Grid3x3 size={16} /> },
  { id: 'black', label: 'Black out', key: 'X', icon: <Square size={16} fill="currentColor" /> },
  { id: 'arrow', label: 'Arrow', key: 'A', icon: <ArrowUpRight size={16} /> },
  { id: 'text', label: 'Note', key: 'T', icon: <Type size={16} /> },
];
const COLORS = ['#ff3b30', '#ff9f0a', '#ffd60a', '#30d158', '#0a84ff', '#bf5af2', '#ffffff', '#1c1c1e'];
const PICTURE = /^(png|jpe?g|jfif|webp|bmp|gif|avif|hei[cf]|tiff?)$/;

let ids = 0;
const isCover = (k: Mark['kind']): k is Cover => k === 'blur' || k === 'pixel' || k === 'black';

/** Rectangle of a mark with positive width and height. */
const box = (m: Mark) => ({ x: Math.min(m.x, m.x + m.w), y: Math.min(m.y, m.y + m.h), w: Math.abs(m.w), h: Math.abs(m.h) });

function textBox(ctx: CanvasRenderingContext2D, m: Mark, size: number) {
  ctx.font = `600 ${size}px -apple-system, "SF Pro Text", "Segoe UI", system-ui, sans-serif`;
  const pad = size * 0.55;
  const lines = (m.text ?? '').split('\n');
  const w = Math.max(...lines.map((l) => ctx.measureText(l).width)) + pad * 2;
  const h = lines.length * size * 1.25 + pad * 1.4;
  return { w, h, pad, lines };
}

/** Draws a page with its marks; `sel` adds the outline of the chosen mark (screen only). */
export function paint(ctx: CanvasRenderingContext2D, page: Page, sel: number | null = null): void {
  const { base } = page;
  const W = base.width, H = base.height, unit = Math.max(W, H);
  ctx.save();
  ctx.clearRect(0, 0, W, H);
  ctx.drawImage(base, 0, 0);
  for (const m of page.marks) {
    if (isCover(m.kind)) {
      const b = box(m);
      const x = Math.max(0, Math.floor(b.x)), y = Math.max(0, Math.floor(b.y));
      const w = Math.min(W - x, Math.ceil(b.w)), h = Math.min(H - y, Math.ceil(b.h));
      if (w < 2 || h < 2) continue;
      if (m.kind === 'black') {
        ctx.fillStyle = '#000';
        ctx.fillRect(x, y, w, h);
        continue;
      }
      // Few big blocks first: what was there cannot be computed back from what is left.
      const block = Math.max(4, Math.round(unit * [0.008, 0.014, 0.024][m.power - 1] * (m.kind === 'blur' ? 1.4 : 1)));
      const sw = Math.max(1, Math.ceil(w / block)), sh = Math.max(1, Math.ceil(h / block));
      const small = document.createElement('canvas');
      small.width = sw;
      small.height = sh;
      const s = small.getContext('2d')!;
      s.imageSmoothingEnabled = true;
      s.imageSmoothingQuality = 'high';
      s.drawImage(ctx.canvas, x, y, w, h, 0, 0, sw, sh);
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, w, h);
      ctx.clip();
      if (m.kind === 'pixel') {
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(small, 0, 0, sw, sh, x, y, sw * block, sh * block);
      } else {
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        if ('filter' in ctx) ctx.filter = `blur(${Math.round(block * 0.7)}px)`;
        // Drawn a little larger than the area, so the edge is blurred too.
        ctx.drawImage(small, 0, 0, sw, sh, x - block, y - block, w + block * 2, h + block * 2);
        if ('filter' in ctx) ctx.filter = 'none';
      }
      ctx.restore();
    } else if (m.kind === 'arrow') {
      const lw = Math.max(3, unit * 0.005);
      const x2 = m.x + m.w, y2 = m.y + m.h, a = Math.atan2(m.h, m.w), head = lw * 4.2;
      const shape = () => {
        ctx.beginPath();
        ctx.moveTo(m.x, m.y);
        ctx.lineTo(x2 - Math.cos(a) * head * 0.6, y2 - Math.sin(a) * head * 0.6);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(x2, y2);
        ctx.lineTo(x2 - head * Math.cos(a - 0.45), y2 - head * Math.sin(a - 0.45));
        ctx.lineTo(x2 - head * Math.cos(a + 0.45), y2 - head * Math.sin(a + 0.45));
        ctx.closePath();
        ctx.fill();
      };
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.shadowColor = 'rgba(0,0,0,0.35)';
      ctx.shadowBlur = lw * 1.5;
      ctx.strokeStyle = ctx.fillStyle = m.color ?? COLORS[0];
      ctx.lineWidth = lw;
      shape();
      ctx.shadowBlur = 0;
    } else if (m.kind === 'text' && m.text) {
      const size = Math.max(14, unit * 0.02) * (0.8 + m.power * 0.2);
      const t = textBox(ctx, m, size);
      const color = m.color ?? COLORS[0];
      ctx.shadowColor = 'rgba(0,0,0,0.3)';
      ctx.shadowBlur = size * 0.6;
      ctx.shadowOffsetY = size * 0.12;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.roundRect(m.x, m.y, t.w, t.h, size * 0.5);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;
      ctx.fillStyle = color === '#ffffff' || color === '#ffd60a' ? '#1c1c1e' : '#fff';
      ctx.textBaseline = 'top';
      t.lines.forEach((l, i) => ctx.fillText(l, m.x + t.pad, m.y + t.pad * 0.7 + i * size * 1.25));
    }
  }
  const chosen = page.marks.find((m) => m.id === sel);
  if (chosen) {
    let b = box(chosen);
    if (chosen.kind === 'text') {
      const t = textBox(ctx, chosen, Math.max(14, unit * 0.02) * (0.8 + chosen.power * 0.2));
      b = { x: chosen.x, y: chosen.y, w: t.w, h: t.h };
    }
    const lw = Math.max(2, unit * 0.0025);
    ctx.lineWidth = lw;
    ctx.setLineDash([lw * 4, lw * 3]);
    ctx.strokeStyle = '#0a84ff';
    ctx.strokeRect(b.x - lw * 2, b.y - lw * 2, b.w + lw * 4, b.h + lw * 4);
    ctx.setLineDash([]);
    if (chosen.kind !== 'text' && chosen.kind !== 'arrow') {
      ctx.fillStyle = '#fff';
      ctx.strokeStyle = '#0a84ff';
      ctx.beginPath();
      ctx.arc(b.x + b.w, b.y + b.h, lw * 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  }
  ctx.restore();
}

/** Private details in the words of a page: e-mails, phone and card numbers, IBANs, Italian tax codes. */
export function privateWords(words: { t: string; b: [number, number, number, number] }[]): [number, number, number, number][] {
  const tests = [
    (s: string) => /^[\w.+-]+@[\w-]+\.[\w.-]{2,}$/.test(s),
    (s: string) => /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(s.toUpperCase().replace(/[^A-Z0-9]/gi, '')),
    (s: string) => /^\+?\d{9,19}$/.test(s.replace(/[\s.\-/()]/g, '')),
    (s: string) => /^[A-Z]{6}\d{2}[A-Z]\d{2}[A-Z]\d{3}[A-Z]$/i.test(s.replace(/[^A-Z0-9]/gi, '')),
  ];
  const out: [number, number, number, number][] = [];
  for (let i = 0; i < words.length; i++) {
    for (let len = Math.min(6, words.length - i); len >= 1; len--) {
      const part = words.slice(i, i + len);
      // Words of one detail stand on one line.
      if (part.some((w) => Math.abs(w.b[1] - part[0].b[1]) > (part[0].b[3] - part[0].b[1]) * 0.6)) continue;
      const joined = part.map((w) => w.t).join(len > 1 ? '' : ' ').replace(/^[(\[«"']+|[)\]»"',.;:]+$/g, '');
      if (tests.some((t) => t(joined))) {
        out.push([Math.min(...part.map((w) => w.b[0])), Math.min(...part.map((w) => w.b[1])), Math.max(...part.map((w) => w.b[2])), Math.max(...part.map((w) => w.b[3]))]);
        i += len - 1;
        break;
      }
    }
  }
  return out;
}

async function pictureOf(given: File): Promise<HTMLCanvasElement> {
  const file = await openable(given);
  const bmp = await createImageBitmap(file).catch(() => null);
  const c = document.createElement('canvas');
  if (bmp) {
    c.width = bmp.width;
    c.height = bmp.height;
    c.getContext('2d')!.drawImage(bmp, 0, 0);
    bmp.close();
    return c;
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    c.getContext('2d')!.drawImage(img, 0, 0);
    return c;
  } finally {
    URL.revokeObjectURL(url);
  }
}

const blobOf = (c: HTMLCanvasElement, type: string, q?: number) => new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('The picture could not be made.'))), type, q));

export const Redact: React.FC<{ notify: Notify; active: boolean; given?: File[] | null }> = ({ notify, active, given }) => {
  const [doc, setDoc] = useState<Doc | null>(null);
  const [at, setAt] = useState(0);
  const [tool, setTool] = useState<Tool>('blur');
  const [power, setPower] = useState<1 | 2 | 3>(2);
  const [color, setColor] = useState(COLORS[0]);
  const [sel, setSel] = useState<number | null>(null);
  const [over, setOver] = useState<string[] | null>(null);
  const [busy, setBusy] = useState('');
  const [word, setWord] = useState('');
  const [note, setNote] = useState<{ x: number; y: number; sx: number; sy: number } | null>(null);
  const [noteText, setNoteText] = useState('');
  const [saved, setSaved] = useState<{ path: string; name: string } | null>(null);
  const [, redraw] = useState(0);
  const past = useRef<Mark[][][]>([]);
  const future = useRef<Mark[][][]>([]);
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ mode: 'new' | 'move' | 'size'; id: number; sx: number; sy: number; ox: number; oy: number; ow: number; oh: number } | null>(null);
  const page = doc?.pages[at];

  const draw = useCallback(() => {
    const c = canvas.current;
    if (!c || !page) return;
    if (c.width !== page.base.width || c.height !== page.base.height) {
      c.width = page.base.width;
      c.height = page.base.height;
    }
    paint(c.getContext('2d')!, page, sel);
  }, [page, sel]);
  useEffect(draw);

  const snapshot = () => doc!.pages.map((p) => p.marks.map((m) => ({ ...m })));
  const remember = () => {
    if (!doc) return;
    past.current.push(snapshot());
    if (past.current.length > 80) past.current.shift();
    future.current = [];
  };
  const restore = (from: React.MutableRefObject<Mark[][][]>, to: React.MutableRefObject<Mark[][][]>) => {
    const s = from.current.pop();
    if (!s || !doc) return;
    to.current.push(snapshot());
    doc.pages.forEach((p, i) => (p.marks = s[i] ?? []));
    setSel(null);
    redraw((n) => n + 1);
  };
  const undo = () => restore(past, future);
  const redo = () => restore(future, past);

  const open = useCallback(async (list: Incoming[]) => {
    const file = list.find((i) => /\.pdf$/i.test(i.file.name) || PICTURE.test(i.file.name.split('.').pop()?.toLowerCase() ?? ''))?.file;
    if (!file) {
      const odd = list.some((i) => /^image\//.test(i.file.type));
      notify(odd ? 'This kind of picture does not open here. File Converter makes a PNG of it.' : 'Choose a picture or a PDF.', 'error');
      return;
    }
    setBusy('Opening');
    setSaved(null);
    try {
      const ext = file.name.split('.').pop()?.toLowerCase() ?? 'png';
      if (ext === 'pdf') {
        const pdf = await loadPdfDocument(file);
        const n = Math.min(pdf.numPages, 60);
        const pages: Page[] = [];
        for (let i = 1; i <= n; i++) {
          setBusy(`Opening page ${i} of ${n}`);
          const r = await renderPdfPageHighDpi(pdf, i, 160, 'png');
          pages.push({ base: await pictureOf(new File([r.blob], 'p.png', { type: 'image/png' })), marks: [], pt: r.pt });
        }
        if (pdf.numPages > n) notify(`Only the first ${n} pages were opened.`, 'info');
        setDoc({ name: file.name, kind: 'pdf', ext, pages });
      } else {
        setDoc({ name: file.name, kind: 'image', ext, pages: [{ base: await pictureOf(file), marks: [] }] });
      }
      past.current = [];
      future.current = [];
      setAt(0);
      setSel(null);
    } catch (e) {
      notify(said(e, 'This file could not be opened.'), 'error');
    } finally {
      setBusy('');
    }
  }, [notify]);
  useEffect(() => { if (given) void open(asList(given)); }, [given]);
  usePageDrop((dt) => { if (active) void filesIn(dt).then(({ list }) => open(list)); }, (t) => active && setOver(t), NOT_PAGE);

  const point = (e: React.PointerEvent | PointerEvent) => {
    const c = canvas.current!;
    const r = c.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * c.width, y: ((e.clientY - r.top) / r.height) * c.height, sx: e.clientX - r.left, sy: e.clientY - r.top };
  };
  const hit = (x: number, y: number) => {
    if (!page) return null;
    const ctx = canvas.current!.getContext('2d')!;
    const unit = Math.max(page.base.width, page.base.height);
    for (const m of [...page.marks].reverse()) {
      let b = box(m);
      if (m.kind === 'text') {
        const t = textBox(ctx, m, Math.max(14, unit * 0.02) * (0.8 + m.power * 0.2));
        b = { x: m.x, y: m.y, w: t.w, h: t.h };
      }
      const pad = unit * 0.008;
      if (x >= b.x - pad && x <= b.x + b.w + pad && y >= b.y - pad && y <= b.y + b.h + pad) {
        const corner = isCover(m.kind) && Math.hypot(x - (b.x + b.w), y - (b.y + b.h)) < unit * 0.015;
        return { m, corner };
      }
    }
    return null;
  };

  const down = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!page || e.button !== 0) return;
    const p = point(e);
    if (tool === 'text') {
      setNote({ x: p.x, y: p.y, sx: p.sx, sy: p.sy });
      setNoteText('');
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    const h = hit(p.x, p.y);
    if (tool === 'select' || (h && h.m.id === sel)) {
      if (!h) {
        setSel(null);
        return;
      }
      remember();
      setSel(h.m.id);
      drag.current = { mode: h.corner ? 'size' : 'move', id: h.m.id, sx: p.x, sy: p.y, ox: h.m.x, oy: h.m.y, ow: h.m.w, oh: h.m.h };
      return;
    }
    remember();
    const m: Mark = { id: ++ids, kind: tool as Mark['kind'], x: p.x, y: p.y, w: 0, h: 0, power, color };
    page.marks.push(m);
    setSel(m.id);
    drag.current = { mode: 'new', id: m.id, sx: p.x, sy: p.y, ox: p.x, oy: p.y, ow: 0, oh: 0 };
  };
  const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const d = drag.current;
    if (!d || !page) {
      if (tool === 'select' && page) {
        const p = point(e);
        const h = hit(p.x, p.y);
        e.currentTarget.style.cursor = h ? (h.corner ? 'nwse-resize' : 'move') : 'default';
      }
      return;
    }
    const p = point(e);
    const m = page.marks.find((x) => x.id === d.id);
    if (!m) return;
    if (d.mode === 'new' || d.mode === 'size') {
      m.w = d.mode === 'new' ? p.x - d.sx : d.ow + (p.x - d.sx);
      m.h = d.mode === 'new' ? p.y - d.sy : d.oh + (p.y - d.sy);
    } else {
      m.x = d.ox + (p.x - d.sx);
      m.y = d.oy + (p.y - d.sy);
    }
    draw();
  };
  const up = () => {
    const d = drag.current;
    drag.current = null;
    if (!d || !page || d.mode !== 'new') return;
    const m = page.marks.find((x) => x.id === d.id);
    // A click without a drag makes a sensible size instead of nothing.
    if (m && Math.abs(m.w) < 6 && Math.abs(m.h) < 6) {
      const u = Math.max(page.base.width, page.base.height);
      if (m.kind === 'arrow') { m.w = u * 0.08; m.h = -u * 0.05; } else { m.x -= u * 0.06; m.y -= u * 0.02; m.w = u * 0.12; m.h = u * 0.04; }
    }
    redraw((n) => n + 1);
  };

  const addNote = () => {
    if (!note || !page || !noteText.trim()) {
      setNote(null);
      return;
    }
    remember();
    const m: Mark = { id: ++ids, kind: 'text', x: note.x, y: note.y, w: 0, h: 0, text: noteText.trim(), color, power };
    page.marks.push(m);
    setSel(m.id);
    setNote(null);
    redraw((n) => n + 1);
  };

  const removeSel = () => {
    if (!page || sel === null) return;
    remember();
    page.marks = page.marks.filter((m) => m.id !== sel);
    setSel(null);
    redraw((n) => n + 1);
  };

  const coverBoxes = (boxes: [number, number, number, number][], pageIndex: number) => {
    const kind: Cover = isCover(tool as Mark['kind']) ? (tool as Cover) : 'black';
    const p = doc!.pages[pageIndex];
    const pad = Math.max(p.base.width, p.base.height) * 0.003;
    for (const [x0, y0, x1, y1] of boxes) p.marks.push({ id: ++ids, kind, x: x0 - pad, y: y0 - pad, w: x1 - x0 + pad * 2, h: y1 - y0 + pad * 2, power: Math.max(power, 2) as 2 | 3 });
  };

  /** Reads every page and covers the details found (or the word asked for). */
  const find = async (what: 'private' | 'word') => {
    if (!doc || busy) return;
    const q = word.trim().toLowerCase();
    if (what === 'word' && !q) return;
    remember();
    let count = 0;
    try {
      for (const [i, p] of doc.pages.entries()) {
        setBusy(doc.pages.length > 1 ? `Reading page ${i + 1} of ${doc.pages.length}` : 'Reading the page');
        const r = await readText(p.base, 'auto');
        const boxes = what === 'private' ? privateWords(r.words) : r.words.filter((w) => w.t.toLowerCase().includes(q)).map((w) => w.b);
        coverBoxes(boxes, i);
        count += boxes.length;
      }
      notify(count ? `${count} hidden. Check every page before you save.` : what === 'private' ? 'No e-mail, phone, card, IBAN or tax code found.' : `“${word.trim()}” was not found.`, count ? 'success' : 'info');
    } catch (e) {
      notify(said(e, 'The text could not be read.'), 'error');
    } finally {
      setBusy('');
      redraw((n) => n + 1);
    }
  };

  const flat = (p: Page) => {
    const c = document.createElement('canvas');
    c.width = p.base.width;
    c.height = p.base.height;
    paint(c.getContext('2d')!, p);
    return c;
  };
  const stem = doc ? doc.name.replace(/\.[^.]+$/, '') : '';

  const copy = async () => {
    if (!page) return;
    try {
      const blob = await blobOf(flat(page), 'image/png');
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      notify('Copied. Paste it anywhere.', 'success');
    } catch {
      notify('The picture could not be copied here. Save it instead.', 'error');
    }
  };

  const save = async () => {
    if (!doc || busy) return;
    setSaved(null);
    try {
      let path: string, name: string;
      if (doc.kind === 'image') {
        setBusy('Saving');
        const jpg = /^(jpe?g|jfif|hei[cf])$/.test(doc.ext);
        const blob = await blobOf(flat(doc.pages[0]), jpg ? 'image/jpeg' : 'image/png', 0.93);
        name = `${stem} (hidden).${jpg ? 'jpg' : 'png'}`;
        const st = await stageWorkspaceFile(new File([blob], name, { type: blob.type }));
        ({ path, name } = await nexusRpc<{ path: string; name: string }>('security_keep', { staged_path: st.staged_path, name }));
      } else {
        const images: { path: string; rotation_deg: number; page_pt?: [number, number] }[] = [];
        for (const [i, p] of doc.pages.entries()) {
          setBusy(`Flattening page ${i + 1} of ${doc.pages.length}`);
          const blob = await blobOf(flat(p), 'image/jpeg', 0.92);
          const st = await stageWorkspaceFile(new File([blob], `page-${i + 1}.jpg`, { type: 'image/jpeg' }));
          images.push({ path: st.staged_path, rotation_deg: 0, page_pt: p.pt });
        }
        setBusy('Making the PDF');
        const r = await nexusRpc<{ output_path: string; filename: string }>('pdf_images_merge', {
          images,
          output_filename: `${stem} (hidden)`,
          page_size: 'fit',
          orientation: 'auto',
          margin_pt: 0,
          compress: false,
          compression_preset: null,
          draft: true,
        });
        ({ path, name } = await nexusRpc<{ path: string; name: string }>('security_keep', { staged_path: r.output_path, name: `${stem} (hidden).pdf` }));
      }
      setSaved({ path, name });
    } catch (e) {
      notify(said(e, 'It could not be saved.'), 'error');
    } finally {
      setBusy('');
    }
  };

  // Keys like in Preview and Flameshot.
  useEffect(() => {
    if (!active || !doc) return undefined;
    const key = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('input, textarea, [contenteditable]')) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
      if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
      if (mod && e.key.toLowerCase() === 'c') { e.preventDefault(); void copy(); return; }
      if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); void save(); return; }
      if (e.key === 'Delete' || e.key === 'Backspace') { removeSel(); return; }
      if (e.key === 'Escape') { setSel(null); return; }
      const t2 = TOOLS.find((x) => x.key.toLowerCase() === e.key.toLowerCase());
      if (t2 && !mod) setTool(t2.id);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

  // Changing the strength or colour changes the chosen mark too, like an inspector.
  const setPowerAll = (p: 1 | 2 | 3) => {
    setPower(p);
    const m = page?.marks.find((x) => x.id === sel);
    if (m) { remember(); m.power = p; redraw((n) => n + 1); }
  };
  const setColorAll = (c: string) => {
    setColor(c);
    const m = page?.marks.find((x) => x.id === sel);
    if (m && (m.kind === 'arrow' || m.kind === 'text')) { remember(); m.color = c; redraw((n) => n + 1); }
  };
  const total = useMemo(() => doc?.pages.reduce((a, p) => a + p.marks.length, 0) ?? 0, [doc, at, sel, busy]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!doc) {
    const pick = () => document.querySelector<HTMLInputElement>('[data-testid="security-hide-drop-input"]')?.click();
    return (
      <>
        <DropCard
          scene={<HideScene />}
          title={busy ? `${busy}…` : 'Drop a picture or a PDF'}
          text="Blur, pixelate or black out names, faces, numbers and addresses. Add arrows and notes, then copy or save. What you hide is really gone: nobody can undo it from the file."
          over={over !== null}
          onFiles={(l) => void open(l)}
          accept={`${PICTURES},.pdf`}
          button="Choose a picture or PDF"
          testId="security-hide-drop"
        />
        <Showcase
          label="What Hide does"
          testId="security-showcase"
          items={[
            { id: 'blur', title: 'Blur that cannot be undone', text: 'The area is made coarse first: no tool can sharpen it back.', scene: <BlurScene />, run: pick },
            { id: 'find', title: 'Finds private details', text: 'E-mails, phone and card numbers, IBANs and tax codes, read here.', scene: <FindScene />, run: pick },
            { id: 'flat', title: 'PDFs come back flat', text: 'Every page becomes a picture: hidden text cannot be copied.', scene: <FlatScene />, run: pick },
          ]}
        />
      </>
    );
  }

  const covers = page?.marks.filter((m) => isCover(m.kind)).length ?? 0;
  return (
    <section className="nx-card sx-editor" data-testid="security-editor">
      <div className="sx-toolbar" role="toolbar" aria-label="Tools">
        <div className="sx-seg">
          {TOOLS.map((t) => (
            <button key={t.id} type="button" className="sx-tool" data-testid={`sx-tool-${t.id}`} aria-pressed={tool === t.id} title={`${t.label} (${t.key})`} onClick={() => setTool(t.id)}>
              {t.icon}<span>{t.label}</span>
            </button>
          ))}
        </div>
        <div className="sx-sep" />
        <div className="sx-power" role="radiogroup" aria-label="Strength">
          {([1, 2, 3] as const).map((p) => (
            <button key={p} type="button" role="radio" aria-checked={power === p} title={['Light', 'Medium', 'Strong'][p - 1]} onClick={() => setPowerAll(p)}><i style={{ '--p': p } as React.CSSProperties} /></button>
          ))}
        </div>
        {(tool === 'arrow' || tool === 'text' || (sel !== null && page?.marks.find((m) => m.id === sel && !isCover(m.kind)))) && (
          <div className="sx-colors" role="radiogroup" aria-label="Colour">
            {COLORS.map((c) => <button key={c} type="button" role="radio" aria-checked={color === c} aria-label={c} style={{ background: c }} onClick={() => setColorAll(c)} />)}
          </div>
        )}
        <div className="sx-grow" />
        <button type="button" className="nx-icon-btn" title="Undo (Ctrl+Z)" aria-label="Undo" onClick={undo} disabled={!past.current.length}><Undo2 size={17} /></button>
        <button type="button" className="nx-icon-btn" title="Redo (Ctrl+Shift+Z)" aria-label="Redo" onClick={redo} disabled={!future.current.length}><Redo2 size={17} /></button>
        <button type="button" className="nx-icon-btn" title="Delete (⌫)" aria-label="Delete the chosen mark" onClick={removeSel} disabled={sel === null}><Trash2 size={17} /></button>
        <button type="button" className="nx-icon-btn" title="Close" aria-label="Close this file" data-testid="sx-close" onClick={() => { setDoc(null); setSaved(null); }}><X size={17} /></button>
      </div>

      <div className="sx-find">
        <GlassButton size="sm" variant="secondary" testId="sx-find-private" disabled={!!busy} onClick={() => void find('private')}>
          <ScanSearch className="w-4 h-4" /> Find private details
        </GlassButton>
        <form className="sx-word" onSubmit={(e) => { e.preventDefault(); void find('word'); }}>
          <Search size={15} aria-hidden />
          <input data-testid="sx-word" placeholder="Hide a word everywhere" aria-label="Hide a word everywhere" value={word} onChange={(e) => setWord(e.target.value)} />
        </form>
        {busy && <span className="sx-busy" role="status"><Busy size={15} />{busy}…</span>}
      </div>

      <div className="sx-stage" data-tool={tool}>
        <canvas
          ref={canvas}
          className="sx-canvas"
          data-testid="sx-canvas"
          data-marks={total}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
        />
        {busy && <span className="sx-beam" aria-hidden="true" />}
        {note && (
          <form className="sx-note" style={{ left: note.sx, top: note.sy }} onSubmit={(e) => { e.preventDefault(); addNote(); }}>
            <input autoFocus data-testid="sx-note" placeholder="Write a note" value={noteText} onChange={(e) => setNoteText(e.target.value)} onBlur={addNote} onKeyDown={(e) => e.key === 'Escape' && setNote(null)} />
          </form>
        )}
      </div>

      {doc.pages.length > 1 && (
        <div className="sx-pages">
          <button type="button" className="nx-icon-btn" aria-label="Previous page" disabled={at === 0} onClick={() => { setAt(at - 1); setSel(null); }}><ChevronLeft size={17} /></button>
          <span>Page {at + 1} of {doc.pages.length}</span>
          <button type="button" className="nx-icon-btn" aria-label="Next page" disabled={at === doc.pages.length - 1} onClick={() => { setAt(at + 1); setSel(null); }}><ChevronRight size={17} /></button>
        </div>
      )}

      <footer className="sx-foot">
        <span className="sx-count">{covers ? `${covers} hidden on this ${doc.kind === 'pdf' ? 'page' : 'picture'}` : 'Drag over what you want to hide'}</span>
        {doc.kind === 'image' && <GlassButton variant="secondary" testId="sx-copy" onClick={() => void copy()}><Copy className="w-4 h-4" /> Copy</GlassButton>}
        <GlassButton variant="primary" testId="sx-save" disabled={!!busy} onClick={() => void save()}><Save className="w-4 h-4" /> {doc.kind === 'pdf' ? 'Save flat PDF' : 'Save'}</GlassButton>
      </footer>
      {saved && (
        <div className="sx-done" data-testid="sx-result" data-path={saved.path} role="status">
          <b>Saved as {saved.name}</b>
          <GlassButton size="sm" variant="secondary" onClick={() => void openOutputFile(saved.path)}>Open</GlassButton>
          <GlassButton size="sm" variant="ghost" onClick={() => void revealOutputFile(saved.path)}><FolderOpen className="w-4 h-4" /> Show in folder</GlassButton>
        </div>
      )}
    </section>
  );
};

/** A page whose lines are swept away under a blur, as on the empty bench of the other tools. */
const HideScene: React.FC = () => (
  <div className="fw-scene sx-scene" aria-hidden="true">
    <svg viewBox="0 0 220 200" width="220" height="200">
      <rect x="52" y="18" width="116" height="152" rx="14" className="sx-paper" />
      <rect x="52" y="18" width="116" height="8" rx="4" fill="#5fd0a4" />
      {[46, 62, 78].map((y, i) => <rect key={y} x="68" y={y} width={[84, 70, 78][i]} height="6" rx="3" className="sx-ink" />)}
      <rect x="64" y="96" width="92" height="26" rx="7" className="sx-veil" />
      {[132, 148].map((y, i) => <rect key={y} x="68" y={y} width={[64, 80][i]} height="6" rx="3" className="sx-ink" />)}
      <circle cx="160" cy="160" r="22" fill="#0f8f6a" />
      <path d="M151 160l6 6 12-13" fill="none" stroke="#fff" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" className="sx-tick" />
    </svg>
  </div>
);
