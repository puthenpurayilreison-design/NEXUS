/** A ring like the Activity rings on a Mac or an Apple Watch, made for NEXUS: a soft track,
 *  a gradient arc with round ends that fills on a spring, and the end of the arc a little
 *  brighter so the direction reads at a glance. Values outside 0–100 are clamped. */
import React, { useId } from 'react';

export const ActivityRing: React.FC<{ value: number | null | undefined; color: string; size?: number; thickness?: number; label?: string }> = ({ value, color, size = 40, thickness = 5.5, label }) => {
  const id = useId().replace(/:/g, '');
  const r = (size - thickness) / 2;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(100, value ?? 0));
  return (
    <svg className="nx-aring" width={size} height={size} viewBox={`0 0 ${size} ${size}`} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true} style={{ ['--ring' as string]: color }}>
      <defs>
        <linearGradient id={`g${id}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={color} stopOpacity="0.75" />
          <stop offset="1" stopColor={color} />
        </linearGradient>
      </defs>
      <circle className="nx-aring-track" cx={size / 2} cy={size / 2} r={r} strokeWidth={thickness} />
      <circle
        className="nx-aring-arc"
        cx={size / 2}
        cy={size / 2}
        r={r}
        strokeWidth={thickness}
        stroke={`url(#g${id})`}
        strokeDasharray={c}
        strokeDashoffset={c * (1 - v / 100)}
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
      />
    </svg>
  );
};
