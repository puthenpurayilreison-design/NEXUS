import React, { useRef } from 'react';
import { isCalm } from '../utils/motion';

/** The face of NEXUS AI: the owner's own glass sphere with the N
 *  (`public/ai/sphere.webp`; change that file to change it everywhere).
 *  It arrives with a spring and then rests. It leans towards the mouse, and a
 *  light goes round it only while an answer is really on its way. */
export const AiOrb: React.FC<{ busy: boolean; size?: number }> = ({ busy, size = 112 }) => {
  const ball = useRef<HTMLSpanElement>(null);
  const lean = (e: React.PointerEvent | null) => {
    const el = ball.current; if (!el || size < 60 || isCalm()) return;
    const r = e && el.getBoundingClientRect();
    const x = r ? (e.clientX - r.left) / r.width - 0.5 : 0, y = r ? (e.clientY - r.top) / r.height - 0.5 : 0;
    el.style.setProperty('--lx', String(x)); el.style.setProperty('--ly', String(y));
  };
  return (
    <span ref={ball} className="ai-orb" data-busy={busy} data-small={size < 60 || undefined} style={{ width: size, height: size }} aria-hidden="true" onPointerMove={lean} onPointerLeave={() => lean(null)}>
      <span><img src="/ai/sphere.webp" alt="" draggable={false} width={size} height={size} /><i /><b /></span>
    </span>
  );
};
