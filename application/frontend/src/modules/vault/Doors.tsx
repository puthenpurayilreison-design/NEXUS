/**
 * The door of the vault: the dial of the gate grows into a round steel hatch in a wall. Opening, its rings turn against
 * each other, the bolts draw back, it comes loose, swings on its hinge, and you go through the opening. Locking is the
 * same thing backwards: what was inside is already gone when it starts. Only transforms and opacity move.
 */
import React, { useLayoutEffect, useRef } from 'react';
import '../../styles/vault-door.css';

/** Where the dial of the gate is, so that the hatch starts from it, or ends in it. */
export type DialPlace = { x: number; y: number; size: number };
export const dialPlace = (): DialPlace | null => {
  const r = document.querySelector('.vt-dial')?.getBoundingClientRect();
  return r && r.width ? { x: r.left + r.width / 2, y: r.top + r.height / 2, size: r.width } : null;
};

const BOLTS = Array.from({ length: 12 }, (_, i) => i * 30);
const STEPS = Array.from({ length: 48 }, (_, i) => i * 7.5);
const HATCH = 340;

export const Doors: React.FC<{ way: 'open' | 'shut'; from: DialPlace | null; onGone: () => void }> = ({ way, from, onGone }) => {
  const root = useRef<HTMLDivElement>(null), gone = useRef(onGone);
  gone.current = onGone;
  useLayoutEffect(() => {
    const el = root.current, at = from ?? dialPlace();
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (at) {
      el.style.setProperty('--dx', `${at.x - r.left - r.width / 2}px`);
      el.style.setProperty('--dy', `${at.y - r.top - Math.min(r.height, innerHeight - Math.max(0, r.top)) / 2}px`);
      el.style.setProperty('--dk', `${at.size / HATCH}`);
    }
    // The middle of what is seen, not of a page that is longer than the window.
    el.style.setProperty('--mid', `${Math.min(r.height, innerHeight - Math.max(0, r.top)) / 2}px`);
  }, [from]);
  return (
    <div ref={root} className="vd" data-way={way} aria-hidden="true" data-testid="vault-doors" onAnimationEnd={(e) => e.target === e.currentTarget && gone.current()}>
      <div className="vd-camera">
        <div className="vd-wall" />
        <u />
        <div className="vd-hinge">
          <div className="vd-hatch">
            {/* The thickness: discs behind the first, seen from the side when it swings. */}
            {[1, 2, 3, 4, 5, 6].map((n) => <i key={n} className="vd-disc" style={{ transform: `translateZ(${n * -6}px)` }} />)}
            {BOLTS.map((a, n) => <span key={a} className="vd-bolt" style={{ '--a': `${a}deg`, '--n': n } as React.CSSProperties}><b /></span>)}
            <svg className="vd-face" viewBox="0 0 340 340">
              <defs>
                <linearGradient id="vd-steel" x1="0" y1="0" x2="1" y2="1"><stop offset="0" className="vd-s1" /><stop offset="0.45" className="vd-s2" /><stop offset="1" className="vd-s3" /></linearGradient>
                <linearGradient id="vd-steel-2" x1="1" y1="0" x2="0" y2="1"><stop offset="0" className="vd-s1" /><stop offset="1" className="vd-s3" /></linearGradient>
              </defs>
              <circle cx="170" cy="170" r="168" fill="url(#vd-steel)" className="vd-rim" />
              <g className="vd-ring vd-ring-a">
                <circle cx="170" cy="170" r="142" fill="url(#vd-steel-2)" className="vd-rim" />
                {STEPS.map((a, n) => <path key={a} d={n % 4 ? 'M170 34v7' : 'M170 34v14'} transform={`rotate(${a} 170 170)`} className="vd-tick" />)}
              </g>
              <g className="vd-ring vd-ring-b">
                <circle cx="170" cy="170" r="108" fill="url(#vd-steel)" className="vd-rim" />
                {[0, 45, 90, 135, 180, 225, 270, 315].map((a) => <circle key={a} cx="170" cy="78" r="6" transform={`rotate(${a} 170 170)`} className="vd-rivet" />)}
              </g>
              <circle cx="170" cy="170" r="74" className="vd-well" />
              <circle cx="170" cy="170" r="74" pathLength="1" className="vd-light" />
              <g className="vd-ring vd-wheel">
                {[0, 72, 144, 216, 288].map((a) => <g key={a} transform={`rotate(${a} 170 170)`}><path d="M170 170V110" className="vd-arm" /><circle cx="170" cy="108" r="9" className="vd-grip" /></g>)}
                <circle cx="170" cy="170" r="19" className="vd-grip" />
                <circle cx="170" cy="170" r="8" className="vd-well" />
              </g>
            </svg>
          </div>
        </div>
      </div>
    </div>
  );
};
