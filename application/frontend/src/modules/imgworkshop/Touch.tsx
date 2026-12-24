/** Image Editor › BG Remover: what the model got wrong is put right by hand, with a brush that brings back or takes away. */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Brush, Eraser, Undo2 } from 'lucide-react';
import { GlassButton, SegmentedGlassBar } from '../../components/GlassUI';
import type { Notify } from '../files/JobList';

type Way = 'back' | 'away';
interface Stroke { way: Way; size: number; at: [number, number][] }

export const Touch: React.FC<{ before: Blob; url: string; after: Blob; name: string; notify: Notify; onDone: (b: Blob | null) => void }> = ({ before, url, after, name, notify, onDone }) => {
  const stage = useRef<HTMLDivElement>(null), paper = useRef<HTMLCanvasElement>(null), ring = useRef<HTMLSpanElement>(null), pics = useRef<{ a: ImageBitmap; paint: CanvasPattern } | null>(null);
  const strokes = useRef<Stroke[]>([]), [count, setCount] = useState(0), [way, setWayNow] = useState<Way>('back'), [size, setSize] = useState(48), [ready, setReady] = useState(false), [busy, setBusy] = useState(false);
  const [look, setLook] = useState({ k: 1, x: 0, y: 0 }), lookNow = useRef(look);
  lookNow.current = look;
  // The brush counts from the moment it is chosen, also for a stroke that begins before the page was drawn again.
  const brush = useRef<Way>('back'), setWay = useCallback((w: Way) => { brush.current = w; setWayNow(w); }, []);

  const paint = useCallback((s: Stroke, from = 0) => {
    const g = paper.current?.getContext('2d'), p = pics.current;
    if (!g || !p) return;
    g.save();
    g.globalCompositeOperation = s.way === 'away' ? 'destination-out' : 'source-over';
    g.strokeStyle = s.way === 'away' ? '#000' : p.paint; g.fillStyle = g.strokeStyle;
    g.lineWidth = s.size; g.lineCap = 'round'; g.lineJoin = 'round';
    g.beginPath();
    if (s.at.length === 1) { g.arc(s.at[0][0], s.at[0][1], s.size / 2, 0, Math.PI * 2); g.fill(); }
    else { const l = s.at.slice(Math.max(0, from - 1)); g.moveTo(...l[0]); l.slice(1).forEach((q) => g.lineTo(...q)); g.stroke(); }
    g.restore();
  }, []);
  const fresh = useCallback(() => { const c = paper.current, p = pics.current; if (!c || !p) return; const g = c.getContext('2d')!; g.clearRect(0, 0, c.width, c.height); g.drawImage(p.a, 0, 0); strokes.current.forEach((s) => paint(s)); }, [paint]);
  useEffect(() => {
    let off = false;
    void (async () => {
      try {
        const [b, a] = await Promise.all([before, after].map((x) => createImageBitmap(x)));
        const c = paper.current;
        if (off || !c) return;
        c.width = a.width; c.height = a.height;
        const g = c.getContext('2d')!, pat = g.createPattern(b, 'no-repeat')!;
        pat.setTransform(new DOMMatrix().scale(a.width / b.width, a.height / b.height));
        pics.current = { a, paint: pat };
        fresh(); setReady(true);
      } catch { notify('This picture could not be opened for touching up.', 'error'); onDone(null); }
    })();
    return () => { off = true; pics.current?.a.close(); pics.current = null; };
  }, [before, after]); // eslint-disable-line react-hooks/exhaustive-deps
  const undo = useCallback(() => { strokes.current.pop(); setCount(strokes.current.length); fresh(); }, [fresh]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input:not([type="range"]), textarea')) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.stopPropagation(); undo(); }
      else if (e.key.toLowerCase() === 'x' && !e.ctrlKey && !e.metaKey) setWay(brush.current === 'back' ? 'away' : 'back');
      else if (e.key === '[' || e.key === ']') setSize((s) => Math.min(200, Math.max(6, Math.round(s * (e.key === ']' ? 1.2 : 1 / 1.2)))));
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [undo, setWay]);

  /** From the screen to the picture, whatever part of it is shown. */
  const spot = (x: number, y: number): [number, number] => { const c = paper.current!, r = c.getBoundingClientRect(); return [((x - r.left) / r.width) * c.width, ((y - r.top) / r.height) * c.height]; };
  const down = (e: React.PointerEvent) => {
    if (!ready || busy) return;
    e.preventDefault();
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    if (e.button === 1 || e.button === 2) {
      const from = lookNow.current, x0 = e.clientX, y0 = e.clientY;
      const go = (m: PointerEvent) => setLook({ ...from, x: from.x + m.clientX - x0, y: from.y + m.clientY - y0 }), end = () => { el.removeEventListener('pointermove', go); el.removeEventListener('pointerup', end); };
      el.addEventListener('pointermove', go); el.addEventListener('pointerup', end);
      return;
    }
    if (e.button) return;
    const c = paper.current!, s: Stroke = { way: brush.current, size: size * (c.width / c.getBoundingClientRect().width), at: [spot(e.clientX, e.clientY)] };
    strokes.current.push(s); paint(s);
    const go = (m: PointerEvent) => { const n = s.at.length; (m.getCoalescedEvents?.() ?? [m]).forEach((q) => s.at.push(spot(q.clientX, q.clientY))); paint(s, n); };
    const end = () => { el.removeEventListener('pointermove', go); el.removeEventListener('pointerup', end); el.removeEventListener('pointercancel', end); setCount(strokes.current.length); };
    el.addEventListener('pointermove', go); el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  };
  const follow = (e: React.PointerEvent) => { const r = stage.current!.getBoundingClientRect(); if (ring.current) ring.current.style.transform = `translate(${e.clientX - r.left}px, ${e.clientY - r.top}px)`; };
  useEffect(() => {
    const el = stage.current;
    if (!el) return undefined;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect(), px = e.clientX - r.left - r.width / 2, py = e.clientY - r.top - r.height / 2;
      setLook((l) => { const k = Math.min(10, Math.max(1, l.k * Math.exp(-e.deltaY * 0.0016))); return k === 1 ? { k, x: 0, y: 0 } : { k, x: px - ((px - l.x) * k) / l.k, y: py - ((py - l.y) * k) / l.k }; });
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);
  const done = async () => { setBusy(true); const b = await new Promise<Blob | null>((ok) => paper.current!.toBlob(ok, 'image/png')); if (b) onDone(b); else { notify('It could not be kept. Try again.', 'error'); setBusy(false); } };

  return (
    <div className="iw-touch" data-testid="imgw-touch">
      <div ref={stage} className="iw-touch-stage" onPointerDown={down} onPointerMove={follow} onContextMenu={(e) => e.preventDefault()} data-way={way}>
        <div style={{ transform: `translate(${look.x}px, ${look.y}px) scale(${look.k})` }}><img src={url} alt="" draggable={false} /><canvas ref={paper} data-testid="imgw-touch-canvas" data-strokes={count} data-ready={ready || undefined} role="img" aria-label={name} /></div>
        <span ref={ring} style={{ width: size, height: size, margin: -size / 2 }} aria-hidden="true" />
      </div>
      <div className="iw-bar">
        <SegmentedGlassBar<Way> size="sm" ariaLabel="Brush" value={way} onChange={setWay} options={[{ id: 'back', label: 'Bring back', icon: <Brush className="w-3.5 h-3.5" />, testId: 'imgw-touch-back' }, { id: 'away', label: 'Take away', icon: <Eraser className="w-3.5 h-3.5" />, testId: 'imgw-touch-away' }]} />
        <label className="iw-slider iw-touch-size"><span>Size</span><input type="range" min={6} max={200} value={size} aria-label="Size of the brush" style={{ '--p': `${((size - 6) / 194) * 100}%` } as React.CSSProperties} onChange={(e) => setSize(Number(e.target.value))} /></label>
        <button type="button" className="nx-icon-btn" title="Undo (Ctrl+Z)" aria-label="Undo" data-testid="imgw-touch-undo" disabled={!count} onClick={undo}><Undo2 size={17} /></button>
        <div className="sx-grow" />
        <GlassButton size="sm" variant="ghost" onClick={() => onDone(null)}>Cancel</GlassButton>
        <GlassButton size="sm" variant="primary" testId="imgw-touch-done" disabled={!count || busy} loading={busy} onClick={() => void done()}>Done</GlassButton>
      </div>
      <p className="iw-hint">Turn the wheel to look closer, drag with the right button to move. X changes the brush, [ and ] its size.</p>
    </div>
  );
};
