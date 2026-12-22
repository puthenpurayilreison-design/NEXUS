/** The sea details (utils/sea.ts): compass, water, boat and flag, for every tool. Styles in styles/sea.css. */
import React, { useEffect, useRef, useState } from 'react';
import { useSea } from '../utils/sea';

/** Something is being looked for: the needle of a compass that searches its north. Without the sea, an arc. */
export const Busy: React.FC<{ size?: number; className?: string }> = ({ size = 16, className = '' }) => {
  const sea = useSea();
  if (!sea) return <span className={`sea-arc ${className}`} style={{ width: size, height: size }} aria-hidden="true" />;
  return (
    <svg className={`sea-compass ${className}`} width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth={size < 20 ? 2 : 1.6} opacity="0.34" />
      {size >= 20 && <path d="M12 3.4v1.8M12 18.8v1.8M3.4 12h1.8M18.8 12h1.8" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" opacity="0.6" />}
      <g className="sea-needle"><path d="M12 4.8 14.6 12H9.4z" fill="currentColor" /><path d="M12 19.2 9.4 12h5.2z" fill="currentColor" opacity="0.38" /></g>
    </svg>
  );
};

export const Boat: React.FC = () => (
  <svg viewBox="0 0 22 20" aria-hidden="true"><path d="M10.4 1.4v11.2H3.2z" className="sea-sail" /><path d="M12 4v8.6h5.8z" className="sea-sail" opacity="0.8" /><path d="M1.6 14h18.2l-2.7 4.2H4.6z" className="sea-hull" /></svg>
);

/** How far it is, from 0 to 1, as water with a boat at its edge. `null`: going on, nobody knows how far. */
export const Tide: React.FC<{ share: number | null; label?: string; className?: string; color?: string; testId?: string }> = ({ share, label, className = '', color, testId }) => {
  const at = share === null ? 1 : Math.max(0, Math.min(1, share));
  return (
    <span className={`sea-tide ${className}`} data-busy={share === null || undefined} data-full={at >= 1 || undefined} role="progressbar" data-testid={testId} aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={share === null ? undefined : Math.round(at * 100)} style={{ '--at': at, ...(color ? { '--water': color } : {}) } as React.CSSProperties}>
      <span className="sea-bed"><b /></span>
      <i className="sea-boat"><Boat /></i>
    </span>
  );
};

/** It has landed: a small flag goes up, once. */
export const Flag: React.FC = () => (
  <svg className="sea-flag" viewBox="0 0 22 22" aria-hidden="true"><path className="sea-isle" d="M2 20c2.6-4.4 6-5.4 9-5.4s6.4 1 9 5.4z" /><path className="sea-pole" d="M9.4 15.4V3" /><path className="sea-cloth" d="M10 3.2c2.6-1.4 4.6 1.4 8 .1v5.6c-3.4 1.3-5.4-1.5-8-.1z" /></svg>
);

/**
 * What ended while you were looking: only that gets a flag, not what was already done when the page opened.
 * A small file can be ready before the list has ever shown it at work: `made` tells that it was started here.
 */
export function useLanded(list: { id: string; done: boolean; made?: string | null }[]): Set<string> {
  const going = useRef<Set<string>>(new Set()), known = useRef<Set<string>>(new Set()), [opened] = useState(() => Date.now() - 1500), [landed, setLanded] = useState<Set<string>>(() => new Set());
  const key = list.map((x) => `${x.id}${x.done ? '+' : '-'}`).join();
  useEffect(() => {
    const here = (x: { id: string; made?: string | null }) => !known.current.has(x.id) && Boolean(x.made) && Date.parse(x.made!) >= opened;
    const now = list.filter((x) => x.done && (going.current.has(x.id) || here(x))).map((x) => x.id);
    going.current = new Set(list.filter((x) => !x.done).map((x) => x.id));
    for (const x of list) known.current.add(x.id);
    if (now.length) setLanded((o) => new Set([...o, ...now]));
  }, [key]);
  return landed;
}

/** Water that rises in a card while something is held over it. */
export const Swell: React.FC = () => (
  <span className="sea-swell" aria-hidden="true">
    {[0, 1].map((k) => <svg key={k} viewBox="0 0 1200 90" preserveAspectRatio="none"><path d="M0 34C100 8 200 8 300 34S500 60 600 34 800 8 900 34s200 26 300 0V90H0z" /></svg>)}
  </span>
);
