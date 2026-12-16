import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { isMotionDisabled } from '../../utils/motion';

const TICKS = Array.from({ length: 60 }, (_, i) => i);

/**
 * The lock of the vault. Every character typed turns the dial once, left and
 * right in turn like on a real safe; the shackle opens when the password fits.
 */
export const Dial: React.FC<{ typed: number; state: 'closed' | 'wrong' | 'open' }> = ({ typed, state }) => {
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
      animate={!still && state === 'wrong' ? { x: [0, -9, 8, -6, 4, 0] } : { x: 0 }}
      transition={{ duration: 0.42 }}
      aria-hidden="true"
    >
      <svg viewBox="0 0 200 200">
        <circle cx="100" cy="100" r="96" className="vt-dial-rim" />
        <motion.g animate={{ rotate: state === 'open' ? turn + 180 : turn }} transition={still ? { duration: 0 } : { type: 'spring', stiffness: 170, damping: 19 }} style={{ originX: '100px', originY: '100px' }}>
          <circle cx="100" cy="100" r="84" className="vt-dial-disc" />
          {TICKS.map((i) => (
            <line key={i} x1="100" x2="100" y1="20" y2={i % 5 ? 26 : 31} transform={`rotate(${i * 6} 100 100)`} className={i % 5 ? 'vt-tick' : 'vt-tick vt-tick-long'} />
          ))}
          <circle cx="100" cy="42" r="3.6" className="vt-dial-dot" />
        </motion.g>
        <path d="M93 3h14l-7 12z" className="vt-dial-mark" />
        <motion.path
          d="M83 94V80a17 17 0 0 1 34 0v14"
          className="vt-shackle"
          animate={{ y: state === 'open' ? -9 : 0 }}
          transition={still ? { duration: 0 } : { type: 'spring', stiffness: 340, damping: 17 }}
        />
        <rect x="74" y="92" width="52" height="42" rx="11" className="vt-body" />
        <path d="M100 107v10" className="vt-hole" />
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
