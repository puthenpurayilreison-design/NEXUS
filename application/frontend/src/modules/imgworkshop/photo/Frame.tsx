/** Image Editor › Photo: the frame of the crop. It stays upright, the photo turns behind it, and it never shows more than there is. */
import React, { useRef } from 'react';
import { inside, type Crop } from './edit';

export interface Place { scale: number; w: number; h: number; stageW: number; stageH: number }
const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as const;

export const Frame: React.FC<{ crop: Crop; angle: number; ratio: number | null; at: Place; onLive: (c: Crop) => void; onDone: (c: Crop) => void }> = ({ crop, angle, ratio, at, onLive, onDone }) => {
  const box = useRef<HTMLDivElement>(null), a = (angle * Math.PI) / 180, s = Math.sin(a), k = Math.cos(a);
  /** Between shares of the photo and points of the upright frame around the middle of the photo. */
  const up = (c: Crop) => { const x = (c[0] - 0.5) * at.w, y = (c[1] - 0.5) * at.h; return { x: x * k + y * s, y: -x * s + y * k, w: c[2] * at.w, h: c[3] * at.h }; };
  const down = (r: { x: number; y: number; w: number; h: number }): Crop => [(r.x * k - r.y * s) / at.w + 0.5, (r.x * s + r.y * k) / at.h + 0.5, r.w / at.w, r.h / at.h];
  const now = up(crop);
  const show = (r: typeof now) => { const b = box.current; if (b) Object.assign(b.style, { left: `${at.stageW / 2 + (r.x - r.w / 2) * at.scale}px`, top: `${at.stageH / 2 + (r.y - r.h / 2) * at.scale}px`, width: `${r.w * at.scale}px`, height: `${r.h * at.scale}px` }); };
  const hold = (e: React.PointerEvent, how: string) => {
    if (e.button) return;
    e.preventDefault(); e.stopPropagation();
    const x0 = e.clientX, y0 = e.clientY, from = now, least = Math.max(16 / at.scale, Math.max(at.w, at.h) * 0.02);
    let last = crop;
    const go = (v: PointerEvent) => {
      const dx = (v.clientX - x0) / at.scale, dy = (v.clientY - y0) / at.scale;
      const wish = (t: number): typeof now => {
        if (how === 'move') return { ...from, x: from.x + dx * t, y: from.y + dy * t };
        let l = from.x - from.w / 2, r = from.x + from.w / 2, o = from.y - from.h / 2, u = from.y + from.h / 2;
        if (how.includes('w')) l = Math.min(l + dx * t, r - least); if (how.includes('e')) r = Math.max(r + dx * t, l + least);
        if (how.includes('n')) o = Math.min(o + dy * t, u - least); if (how.includes('s')) u = Math.max(u + dy * t, o + least);
        if (ratio) {
          const w = r - l, h = u - o;
          if (how === 'n' || how === 's') { const nw = h * ratio; l = from.x - nw / 2; r = from.x + nw / 2; }
          else if (how === 'e' || how === 'w') { const nh = w / ratio; o = from.y - nh / 2; u = from.y + nh / 2; }
          else { const nw = Math.max(w, h * ratio), nh = nw / ratio; if (how.includes('w')) l = r - nw; else r = l + nw; if (how.includes('n')) o = u - nh; else u = o + nh; }
        }
        return { x: (l + r) / 2, y: (o + u) / 2, w: r - l, h: u - o };
      };
      const ok = (t: number) => inside(down(wish(t)), angle, at.w, at.h);
      // As far towards the hand as the photo reaches.
      let t = 1;
      if (!ok(1)) { let lo = 0, hi = 1; for (let i = 0; i < 14; i += 1) { t = (lo + hi) / 2; if (ok(t)) lo = t; else hi = t; } t = lo; }
      const r = wish(t); last = down(r); show(r); onLive(last);
    };
    const end = () => { window.removeEventListener('pointermove', go); window.removeEventListener('pointerup', end); window.removeEventListener('pointercancel', end); if (last !== crop) onDone(last); };
    window.addEventListener('pointermove', go); window.addEventListener('pointerup', end); window.addEventListener('pointercancel', end);
  };
  const key = (e: React.KeyboardEvent) => {
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!d) return;
    e.preventDefault(); e.stopPropagation();
    const by = (Math.max(at.w, at.h) / 200) * (e.shiftKey ? 5 : 1), c = down({ ...now, x: now.x + d[0] * by, y: now.y + d[1] * by });
    if (inside(c, angle, at.w, at.h)) onDone(c);
  };
  return (
    <div ref={box} className="ph-frame" role="group" tabIndex={0} aria-label="Frame of the crop" data-testid="photo-frame" onPointerDown={(e) => hold(e, 'move')} onKeyDown={key} style={{ left: at.stageW / 2 + (now.x - now.w / 2) * at.scale, top: at.stageH / 2 + (now.y - now.h / 2) * at.scale, width: now.w * at.scale, height: now.h * at.scale }}>
      <i /><i />
      {HANDLES.map((h) => <b key={h} data-h={h} data-testid={`photo-frame-${h}`} onPointerDown={(e) => hold(e, h)} />)}
    </div>
  );
};
