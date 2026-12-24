/** Study: how much of something is known, as a ring that fills. */
import React from 'react';

export const Gauge: React.FC<{ share: number; size: number; stroke: number; label: string; children?: React.ReactNode }> = ({ share, size, stroke, label, children }) => {
  const r = 50 - (stroke / size) * 50, k = Math.min(1, Math.max(0, share)), w = (stroke / size) * 100;
  return (
    <span className="sy-gauge" role="img" aria-label={label} data-none={k < 0.004 || undefined} style={{ width: size, height: size }}>
      <svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r={r} strokeWidth={w} /><circle cx="50" cy="50" r={r} strokeWidth={w} pathLength={1} style={{ strokeDashoffset: 1 - k }} /></svg>
      {children}
    </span>
  );
};
