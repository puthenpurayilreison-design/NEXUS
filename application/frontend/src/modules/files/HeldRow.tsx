import React from 'react';
import { SPRING } from '../../utils/motion';
import { motion } from 'framer-motion';
import { X } from 'lucide-react';
import { formatBytes } from '../../api/client';
import { ProgressRing } from '../../components/motionKit';
import { isMotionDisabled } from '../../utils/motion';
import type { Held } from './bench';
import { FileThumb } from './FileThumb';
import type { Kind } from './formats';

/** A chosen file before the work starts. */
export const HeldRow: React.FC<{ item: Held; kind: Kind; note?: string; problem?: string; onRemove: () => void; children?: React.ReactNode; before?: React.ReactNode }> = ({
  item,
  before,
  kind,
  note,
  problem,
  onRemove,
  children,
}) => {
  const still = isMotionDisabled();
  const reading = !item.path && !item.error;
  const bad = item.error ?? problem;
  return (
    <motion.li
      layout={still ? false : 'position'}
      initial={still ? false : { opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      exit={still ? undefined : { opacity: 0, scale: 0.97, transition: { duration: 0.14 } }}
      transition={still ? { duration: 0 } : { type: 'spring', ...SPRING.move }}
      className="dl-row fw-held"
      data-bad={Boolean(bad)}
      data-testid="held-file"
    >
      {before}
      <FileThumb kind={kind} ext={item.ext} src={item.preview}>
        {reading && (
          <span className="fw-thumb-ring">
            <ProgressRing value={item.share > 0 ? item.share * 100 : null} size={28} stroke={3} color="#fff" label={`Reading ${item.name}`} />
          </span>
        )}
      </FileThumb>
      <span className="dl-text">
        <strong title={item.rel}>{item.rel}</strong>
        <small>{bad ?? [item.size ? formatBytes(item.size) : '', note].filter(Boolean).join(', ')}</small>
      </span>
      {children}
      <button type="button" className="nx-icon-btn" aria-label={`Remove ${item.name}`} title="Remove" onClick={onRemove}>
        <X className="w-4 h-4" />
      </button>
    </motion.li>
  );
};
