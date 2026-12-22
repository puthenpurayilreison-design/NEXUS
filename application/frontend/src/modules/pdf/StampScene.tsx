import React, { useEffect, useState } from 'react';
import { SPRING } from '../../utils/motion';
import { motion } from 'framer-motion';
import { isMotionDisabled } from '../../utils/motion';

/** A sheet that gets its stamp. */
export const StampScene: React.FC<{ active: boolean }> = ({ active }) => {
  const still = isMotionDisabled();
  const [on, setOn] = useState(true);
  useEffect(() => {
    if (!active || still) return undefined;
    const id = window.setInterval(() => !document.hidden && setOn((v) => !v), 1900);
    return () => window.clearInterval(id);
  }, [active, still]);
  return (
    <div className="fw-scene" aria-hidden="true">
      <div className="fw-sheet">
        <span className="fw-face" data-kind="document">
          <i />
          <i />
          <i />
          <b>PDF</b>
        </span>
        <motion.span
          className="pd-stamp"
          initial={false}
          animate={on ? { scale: 1, opacity: 1, rotate: -18 } : { scale: 1.9, opacity: 0, rotate: -4 }}
          transition={still ? { duration: 0 } : on ? { type: 'spring', ...SPRING.pop } : { duration: 0.35 }}
        >
          DRAFT
        </motion.span>
      </div>
    </div>
  );
};
