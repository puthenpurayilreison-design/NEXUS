/**
 * The door of the vault. Once the password fits: the wheel turns, the six bolts draw back into the
 * door, light comes through the gap, and the two heavy leaves swing open towards you.
 * Only transforms and opacity move, so it stays smooth while the entries are drawn behind it.
 */
import React from 'react';
import { motion } from 'framer-motion';

const OUT = [0.16, 1, 0.3, 1] as const;
const BOLTS = [-1, 0, 1];

export const Doors: React.FC<{ onGone: () => void }> = ({ onGone }) => (
  <motion.div className="vt-doors" aria-hidden="true" data-testid="vault-doors" initial={{ opacity: 1 }} animate={{ opacity: 0 }} transition={{ duration: 0.3, delay: 1.35 }} onAnimationComplete={onGone}>
    <motion.u initial={{ opacity: 0, scaleX: 0.02 }} animate={{ opacity: [0, 1, 1, 0], scaleX: [0.02, 0.05, 1, 1.5] }} transition={{ duration: 1.25, delay: 0.3, times: [0, 0.2, 0.62, 1], ease: 'easeOut' }} />
    {([-1, 1] as const).map((side) => (
      <motion.i
        key={side}
        data-side={side < 0 ? 'left' : 'right'}
        initial={{ x: 0, rotateY: 0 }}
        animate={{ x: [0, side * 5, `${side * 104}%`], rotateY: [0, side * 2, side * -52] }}
        transition={{ duration: 1.05, delay: 0.42, times: [0, 0.16, 1], ease: [0.6, 0, 0.18, 1] }}
      >
        {BOLTS.map((b) => (
          <motion.s key={b} style={{ top: `calc(50% + ${b * 64}px - 7px)` }} initial={{ x: 0 }} animate={{ x: side * 30 }} transition={{ duration: 0.26, delay: 0.16 + Math.abs(b) * 0.05, ease: [0.5, 0, 0.2, 1] }} />
        ))}
        <em><motion.svg viewBox="0 0 200 200" initial={{ rotate: 0 }} animate={{ rotate: 150 }} transition={{ duration: 0.5, ease: OUT }}>
          <circle cx="100" cy="100" r="92" className="vt-wheel-rim" />
          <circle cx="100" cy="100" r="78" className="vt-wheel-face" />
          {[0, 60, 120, 180, 240, 300].map((a) => <g key={a} transform={`rotate(${a} 100 100)`}><path d="M100 100V34" className="vt-wheel-arm" /><circle cx="100" cy="34" r="9" className="vt-wheel-grip" /></g>)}
          <circle cx="100" cy="100" r="22" className="vt-wheel-hub" />
        </motion.svg></em>
      </motion.i>
    ))}
  </motion.div>
);
