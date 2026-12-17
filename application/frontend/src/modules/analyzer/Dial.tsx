import React from 'react';
import { AnimatedNumber } from '../../components/motionKit';

/** One share of a whole as a ring, with its number inside. */
export const Dial: React.FC<{ value: number; label: string; note?: string; size?: number; full?: boolean }> = ({ value, label, note, size = 74, full }) => {
  const r = size / 2 - 5;
  const len = 2 * Math.PI * r;
  const v = Math.min(100, Math.max(0, value));
  return (
    <li className="pc-dial" data-idle={v < 0.5} data-full={full}>
      <span style={{ width: size, height: size }}>
        <svg width={size} height={size} aria-hidden="true">
          <circle cx={size / 2} cy={size / 2} r={r} />
          <circle cx={size / 2} cy={size / 2} r={r} strokeDasharray={len} strokeDashoffset={len * (1 - v / 100)} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
        </svg>
        <AnimatedNumber value={value} format={(x) => `${Math.round(x)}%`} />
      </span>
      <strong>{label}</strong>
      {note && <small>{note}</small>}
    </li>
  );
};
