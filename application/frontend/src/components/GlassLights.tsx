/** The soft lights behind the glass theme. */
import React from 'react';

/** Places of the three lights, in % of the window. Each page has its own. */
const PLACES = [
  [12, 8, 88, 46, 60, 96],
  [80, 4, 30, 70, 96, 88],
  [24, 78, 90, 20, 52, 2],
  [66, 90, 14, 34, 96, 12],
  [8, 46, 70, 4, 88, 84],
  [50, 2, 96, 66, 18, 92],
];

/**
 * Colour behind the glass, so that there is something to see through it. The
 * lights move only when the page changes: standing still they cost nothing.
 */
export const GlassLights: React.FC<{ page: number }> = ({ page }) => {
  const p = PLACES[Math.max(0, page) % PLACES.length];
  return (
    <div className="gl-lights" aria-hidden="true">
      {[0, 1, 2].map((i) => (
        <i key={i} style={{ transform: `translate(${p[i * 2]}vw, ${p[i * 2 + 1]}vh)` }} />
      ))}
      {/* The one that follows the hand (utils/pointerLight.ts). */}
      <b className="gl-hand" />
    </div>
  );
};
