import React, { useEffect, useRef, useState } from 'react';
import { SPRING } from '../../utils/motion';
import { motion } from 'framer-motion';
import { isMotionDisabled } from '../../utils/motion';

const TICKS = Array.from({ length: 60 }, (_, i) => i);

/**
 * The lock of the vault. Every character typed turns the dial once, left and
 * right in turn like on a real safe; the shackle opens when the password fits.
 */
export const Dial: React.FC<{ typed: number; state: 'closed' | 'wrong' | 'open'; busy?: boolean }> = ({ typed, state, busy }) => {
  const still = isMotionDisabled();
  const [turn, setTurn] = useState(0);
  const before = useRef(typed);
  useEffect(() => {
    const step = typed - before.current;
    before.current = typed;
    if (!step) return;
    setTurn((t) => (typed === 0 ? Math.round(t / 360) * 360 : t + (typed % 2 ? 1 : -1) * (36 + (typed % 5) * 12)));
  }, [typed]);

  return (
    <motion.div
      className="vt-dial"
      data-state={state}
      data-busy={busy || undefined}
      animate={!still && state === 'wrong' ? { x: [0, -9, 8, -6, 4, 0] } : { x: 0 }}
      transition={{ duration: 0.42 }}
      aria-hidden="true"
    >
      <svg viewBox="0 0 200 200">
        <defs>
          <linearGradient id="vt-metal" x1="0" y1="0" x2="1" y2="1"><stop offset="0" className="vt-m1" /><stop offset="0.5" className="vt-m2" /><stop offset="1" className="vt-m1" /></linearGradient>
          <radialGradient id="vt-face" cx="0.5" cy="0.28" r="0.8"><stop offset="0" className="vt-f1" /><stop offset="1" className="vt-f2" /></radialGradient>
          <linearGradient id="vt-lock" x1="0" y1="0" x2="0" y2="1"><stop offset="0" className="vt-l1" /><stop offset="1" className="vt-l2" /></linearGradient>
        </defs>
        <circle cx="100" cy="100" r="96" className="vt-dial-rim" />
        {/* A light for every character, up to a full turn; it runs round while the vault opens. */}
        <circle cx="100" cy="100" r="96" pathLength={100} className="vt-dial-light" style={{ strokeDasharray: state === 'open' ? '100 0' : busy ? '26 74' : `${Math.min(100, typed * 5)} 100` }} />
        <motion.g animate={{ rotate: state === 'open' ? turn + 180 : turn }} transition={still ? { duration: 0 } : { type: 'spring', ...SPRING.move }} style={{ transformBox: 'view-box', originX: '100px', originY: '100px' }}>
          <circle cx="100" cy="100" r="84" className="vt-dial-disc" />
          {TICKS.map((i) => (
            <line key={i} x1="100" x2="100" y1="20" y2={i % 5 ? 26 : 31} transform={`rotate(${i * 6} 100 100)`} className={i % 5 ? 'vt-tick' : 'vt-tick vt-tick-long'} />
          ))}
          <circle cx="100" cy="42" r="3.6" className="vt-dial-dot" />
        </motion.g>
        {/* The marks that are lit stay where they are while the dial turns. */}
        {Array.from({ length: 20 }, (_, i) => <line key={i} x1="100" x2="100" y1="8" y2="13" transform={`rotate(${i * 18 + 9} 100 100)`} className="vt-mark" data-lit={state === 'open' || i < typed || undefined} />)}
        {typed > 0 && state === 'closed' && !busy && <circle key={`r${typed}`} cx="100" cy="100" r="96" className="vt-ripple" />}
        <path d="M93 3h14l-7 12z" className="vt-dial-mark" />
        <g key={`l${typed}`} className={typed && !still ? 'vt-lock' : undefined}>
        <motion.path
          d="M83 94V80a17 17 0 0 1 34 0v14"
          className="vt-shackle"
          animate={{ y: state === 'open' ? -9 : 0 }}
          transition={still ? { duration: 0 } : { type: 'spring', ...SPRING.pop }}
        />
        <rect x="74" y="92" width="52" height="42" rx="11" className="vt-body" />
        <path d="M100 107v10" className="vt-keyhole" style={{ '--full': Math.min(1, typed / 12) } as React.CSSProperties} />
        <path d="M100 107v10" className="vt-hole" />
        </g>
      </svg>
    </motion.div>
  );
};

/** Five steps that fill up while a password gets better. */
export const StrengthBar: React.FC<{ score: number; label: string }> = ({ score, label }) => (
  <div className="vt-strength" data-score={label ? score : undefined} role="status">
    <i />
    <i />
    <i />
    <i />
    <i />
    <span>{label || 'Longer is better'}</span>
  </div>
);
