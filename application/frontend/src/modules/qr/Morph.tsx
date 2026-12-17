/** QR Studio: the code on screen, changing square by square while you write. */
import React, { useEffect, useRef, useState } from 'react';
import { isMotionDisabled } from '../../utils/motion';

const CELLS = 29;
const LASTS = 760;

const picture = (src: string) => new Promise<HTMLImageElement>((done, fail) => {
  const i = new Image();
  i.onload = () => done(i);
  i.onerror = () => fail(new Error('picture'));
  i.src = src;
});

/**
 * The finished code. When it changes, its squares turn over one after the other,
 * from the middle outwards, until the new one lies there. The picture below is
 * always the real file; what moves is only drawn on top of it.
 */
export const Morph: React.FC<{ src: string; checked: boolean }> = ({ src, checked }) => {
  const canvas = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const last = useRef<string | null>(null);
  const [turning, setTurning] = useState(false);

  useEffect(() => {
    const from = last.current;
    last.current = src;
    const el = canvas.current;
    if (!el || from === src || isMotionDisabled()) return undefined;
    let raf = 0;
    let here = true;
    void Promise.all([from ? picture(from) : null, picture(src)]).then(([a, b]) => {
      const c = el.getContext('2d', { willReadFrequently: true });
      if (!here || !c || !b) return;
      const side = Math.round(el.clientWidth * Math.min(2, window.devicePixelRatio || 1));
      el.width = side;
      el.height = side;
      const cell = side / CELLS;
      // The paper shows between two squares that turn, not what lies behind the window.
      c.drawImage(b, 0, 0, b.naturalWidth, b.naturalHeight, 0, 0, side, side);
      const [pr, pg, pb, pa] = c.getImageData(Math.round(side * 0.5), 3, 1, 1).data;
      const paper = pa > 200 ? `rgb(${pr},${pg},${pb})` : null;
      const begin = performance.now();
      setTurning(true);
      const draw = (now: number) => {
        const t = now - begin;
        c.clearRect(0, 0, side, side);
        if (paper) { c.fillStyle = paper; c.fillRect(0, 0, side, side); }
        for (let y = 0; y < CELLS; y += 1) for (let x = 0; x < CELLS; x += 1) {
          const far = Math.hypot(x - CELLS / 2 + 0.5, y - CELLS / 2 + 0.5) / (CELLS * 0.7);
          const k = Math.min(1, Math.max(0, (t - far * (LASTS - 300)) / 300));
          const shown = k < 0.5 ? a : b;
          if (!shown) continue;
          // A card that turns over: thin in the middle of the turn.
          const thin = Math.abs(Math.cos(k * Math.PI));
          const grow = 1 + Math.sin(k * Math.PI) * 0.16;
          const w = cell * Math.max(0.02, thin) * grow + (k === 0 || k === 1 ? 0.6 : 0);
          const h = cell * grow + (k === 0 || k === 1 ? 0.6 : 0);
          const s = shown.naturalWidth / CELLS;
          c.drawImage(shown, x * s, y * s, s, s, (x + 0.5) * cell - w / 2, (y + 0.5) * cell - h / 2, w, h);
        }
        if (t < LASTS) raf = requestAnimationFrame(draw);
        else setTurning(false);
      };
      raf = requestAnimationFrame(draw);
    }).catch(() => setTurning(false));
    return () => { here = false; cancelAnimationFrame(raf); setTurning(false); };
  }, [src]);

  // It leans towards the hand, like something that can be picked up.
  const lean = (e: React.PointerEvent) => {
    const el = box.current;
    if (!el || isMotionDisabled()) return;
    const r = el.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width - 0.5;
    const y = (e.clientY - r.top) / r.height - 0.5;
    el.style.transform = `perspective(900px) rotateX(${(-y * 11).toFixed(2)}deg) rotateY(${(x * 13).toFixed(2)}deg) scale(1.015)`;
    el.style.setProperty('--gx', `${(x + 0.5) * 100}%`);
    el.style.setProperty('--gy', `${(y + 0.5) * 100}%`);
  };
  return (
    <div ref={box} className="qr-sheet" data-checked={(checked && !turning) || undefined} onPointerMove={lean} onPointerLeave={() => { if (box.current) box.current.style.transform = ''; }}>
      <img data-testid="qr-preview-img" src={src} alt="Your code" draggable={false} style={turning ? { opacity: 0 } : undefined} />
      <canvas ref={canvas} aria-hidden="true" data-on={turning || undefined} />
    </div>
  );
};
