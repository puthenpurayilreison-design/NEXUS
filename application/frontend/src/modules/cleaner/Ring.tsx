import React from 'react';

const R = 124;
const C = 2 * Math.PI * R;
const TICKS = Array.from({ length: 72 }, (_, i) => i);

export interface Slice {
  id: string;
  value: number;
  /** The part of it that is chosen. */
  chosen: number;
  color: string;
}

/**
 * What was found, as one ring. The chosen part of every slice is a broad band,
 * the rest a thin line, so the ring answers each tick in the list below it. While the
 * engine looks, an arm sweeps over the empty scale.
 */
export const Ring: React.FC<{ slices: Slice[]; looking: boolean; progress?: number | null; children: React.ReactNode }> = ({ slices, looking, progress = null, children }) => {
  const sum = slices.reduce((s, x) => s + x.value, 0);
  const gap = slices.filter((s) => s.value > 0).length > 1 ? 5 : 0;
  let at = 0;
  return (
    <div className="cl-ring" data-looking={looking}>
      <svg viewBox="0 0 300 300" aria-hidden="true">
        <g className="cl-ticks">
          {TICKS.map((i) => (
            <line key={i} x1="150" x2="150" y1="5" y2={i % 6 ? 9 : 13} transform={`rotate(${i * 5} 150 150)`} />
          ))}
        </g>
        <circle cx="150" cy="150" r={R} className="cl-track" />
        {progress !== null ? (
          <circle cx="150" cy="150" r={R} className="cl-slice" stroke="var(--nexus-accent)" strokeLinecap="round" strokeDasharray={`${(C * Math.min(100, progress)) / 100} ${C}`} transform="rotate(-90 150 150)" />
        ) : (
          !looking &&
          sum > 0 &&
          slices.map((s) => {
            const len = Math.max(0, (s.value / sum) * C - gap);
            const start = at;
            at += (s.value / sum) * C;
            const lit = s.value ? len * Math.min(1, s.chosen / s.value) : 0;
            return (
              <g key={s.id} transform="rotate(-90 150 150)">
                <circle cx="150" cy="150" r={R} className="cl-slice" data-found="true" stroke={s.color} strokeDasharray={`${len} ${C}`} strokeDashoffset={-start} />
                <circle cx="150" cy="150" r={R} className="cl-slice" stroke={s.color} strokeDasharray={`${lit} ${C}`} strokeDashoffset={-start} />
              </g>
            );
          })
        )}
      </svg>
      {looking && <i className="cl-arm" />}
      <div className="cl-ring-in">{children}</div>
    </div>
  );
};
