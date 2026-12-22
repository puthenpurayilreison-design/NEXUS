import React, { useEffect, useState } from 'react';
import { SPRING } from '../../utils/motion';
import { motion } from 'framer-motion';
import { isMotionDisabled } from '../../utils/motion';

const KINDS = ['document', 'image', 'audio', 'archive'];

/** Four pages that change places: what this tab is for. */
export const StackScene: React.FC<{ active: boolean }> = ({ active }) => {
  const still = isMotionDisabled();
  const [order, setOrder] = useState([0, 1, 2, 3]);
  useEffect(() => {
    if (!active || still) return undefined;
    const id = window.setInterval(() => {
      if (document.hidden) return;
      setOrder((o) => {
        // One page at a time goes somewhere else, never back at once.
        const from = (o[0] + 1) % 4;
        const next = o.filter((_, i) => i !== from);
        next.splice((from + 2) % 4, 0, o[from]);
        return next;
      });
    }, 1700);
    return () => window.clearInterval(id);
  }, [active, still]);
  return (
    <div className="fw-scene pd-stack" aria-hidden="true">
      <div>
        {order.map((n) => (
          <motion.span key={n} layout={still ? false : 'position'} transition={{ type: 'spring', ...SPRING.move }} className="fw-face" data-kind={KINDS[n]}>
            <i />
            <i />
            <i />
            <b>{n + 1}</b>
          </motion.span>
        ))}
      </div>
    </div>
  );
};
