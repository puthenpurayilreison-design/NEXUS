import React, { useRef, useState } from 'react';
import { ChevronsLeftRight, ZoomIn, ZoomOut } from 'lucide-react';
import { clamp } from '../../utils/motion';

/**
 * The original and the smaller picture in one frame. The line between them
 * follows the pointer; "look closer" shows the real dots, where a difference
 * would be.
 */
export const CompareView: React.FC<{ before: string; after: string; beforeNote: string; afterNote: string }> = ({ before, after, beforeNote, afterNote }) => {
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; px: number; py: number; line: boolean } | null>(null);
  const [at, setAt] = useState(50);
  const [near, setNear] = useState(false);
  const [pan, setPan] = useState({ x: 50, y: 50 });
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [failed, setFailed] = useState(false);

  const shown = box.current?.clientWidth ?? 0;
  const zoom = size.w && shown ? Math.max(1, size.w / shown / Math.min(2, window.devicePixelRatio || 1)) : 1;
  const scale = near ? Math.max(zoom, 1.6) : 1;

  const line = (clientX: number) => {
    const r = box.current?.getBoundingClientRect();
    if (r) setAt(clamp(((clientX - r.left) / r.width) * 100, 0, 100));
  };
  const down = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const r = e.currentTarget.getBoundingClientRect();
    const onLine = Math.abs(e.clientX - (r.left + (r.width * at) / 100)) < 26;
    const isLine = !near || onLine;
    drag.current = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y, line: isLine };
    if (isLine) line(e.clientX);
  };
  const move = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    const r = box.current?.getBoundingClientRect();
    if (!d || !r) return;
    if (d.line) line(e.clientX);
    else {
      setPan({
        x: clamp(d.px - ((e.clientX - d.x) / (r.width * (scale - 1))) * 100, 0, 100),
        y: clamp(d.py - ((e.clientY - d.y) / (r.height * (scale - 1))) * 100, 0, 100),
      });
    }
  };
  const up = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.type === 'pointerup') move(e); // a quick release must not lose the last step
    drag.current = null;
  };
  const picture = { transform: `scale(${scale})`, transformOrigin: `${pan.x}% ${pan.y}%` };

  if (failed) return <p className="text-sm text-[var(--text-secondary)]">One of the two pictures is not there any more.</p>;
  return (
    <div className="fw-compare-wrap">
      <div
        ref={box}
        className="fw-compare"
        data-near={near}
        data-testid="compare-view"
        style={size.w ? { aspectRatio: `${size.w} / ${size.h}`, maxWidth: `min(100%, calc(62dvh * ${size.w / size.h}))` } : undefined}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
      >
        <div className="fw-compare-layer">
          <img src={after} alt="" draggable={false} style={picture} onError={() => setFailed(true)} />
        </div>
        <div className="fw-compare-layer" style={{ clipPath: `inset(0 ${100 - at}% 0 0)` }}>
          <img
            src={before}
            alt=""
            draggable={false}
            style={picture}
            onLoad={(e) => setSize({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
            onError={() => setFailed(true)}
          />
        </div>
        <span className="fw-compare-note" data-side="left" data-faded={at < 24}>
          {beforeNote}
        </span>
        <span className="fw-compare-note" data-side="right" data-faded={at > 76}>
          {afterNote}
        </span>
        <span className="fw-compare-line" style={{ left: `${at}%` }}>
          <input
            type="range"
            min={0}
            max={100}
            step={1}
            value={Math.round(at)}
            aria-label="Move the line between the original and the smaller picture"
            onChange={(e) => setAt(Number(e.target.value))}
          />
          <i>
            <ChevronsLeftRight className="w-4 h-4" strokeWidth={2.2} />
          </i>
        </span>
      </div>
      <button type="button" className="md-link fw-compare-zoom" onClick={() => setNear((n) => !n)} aria-pressed={near}>
        {near ? <ZoomOut className="w-4 h-4" /> : <ZoomIn className="w-4 h-4" />}
        {near ? 'Whole picture' : 'Look closer'}
      </button>
    </div>
  );
};
