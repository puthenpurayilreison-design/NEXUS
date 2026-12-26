/**
 * The password while it is written: a bead of glass for every character, never the character itself. Each key sends a spark
 * up into the dial. When it is wrong they fall, when it fits they fly into the lock.
 */
import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { isMotionDisabled } from '../../utils/motion';

/** More than this many are not drawn one by one: they would be too small to see. */
const MOST = 26;
/** How each one falls; its place decides, so that no random number is drawn while React works. */
const fall = (i: number) => ({ x: ((i * 37) % 60) - 30, r: ((i * 83) % 200) - 100, y: 46 + ((i * 29) % 34) });

export const Beads: React.FC<{ count: number; state: 'closed' | 'wrong' | 'open'; busy: boolean; input: React.RefObject<HTMLInputElement | null> }> = ({ count, state, busy, input }) => {
  const still = isMotionDisabled();
  const row = useRef<HTMLDivElement>(null), before = useRef(count);
  // While something is selected, or the caret stands in the middle, the field shows its own dots: only it knows where they are.
  const [end, setEnd] = useState(true), [focus, setFocus] = useState(true);
  useEffect(() => {
    const look = () => {
      const el = input.current;
      if (!el) return;
      setFocus(document.activeElement === el);
      setEnd(el.selectionStart === el.selectionEnd && el.selectionEnd === el.value.length);
    };
    look();
    for (const k of ['selectionchange', 'focusin', 'focusout']) document.addEventListener(k, look);
    return () => { for (const k of ['selectionchange', 'focusin', 'focusout']) document.removeEventListener(k, look); };
  }, [input, count]);
  const own = !still && end;
  useEffect(() => {
    const el = input.current;
    if (el) el.toggleAttribute('data-beads', own && count > 0);
  }, [own, count, input]);

  useEffect(() => {
    const more = count > before.current;
    before.current = count;
    const from = row.current?.querySelector('i:last-of-type')?.getBoundingClientRect(), dial = document.querySelector('.vt-dial')?.getBoundingClientRect();
    if (!more || still || !from || !dial || document.hidden) return;
    // It goes to the place on the rim where its light comes on.
    const a = ((Math.min(count, 20) * 18 - 99) * Math.PI) / 180, R = dial.width * 0.48;
    const x0 = from.left + from.width / 2, y0 = from.top + from.height / 2, x1 = dial.left + dial.width / 2 + Math.cos(a) * R, y1 = dial.top + dial.height / 2 + Math.sin(a) * R;
    const s = document.createElement('i');
    s.className = 'vt-spark';
    document.body.append(s);
    const side = count % 2 ? 1 : -1, at = (t: number) => { const u = 1 - t, cx = (x0 + x1) / 2 + side * 90, cy = (y0 + y1) / 2; return `translate(${u * u * x0 + 2 * u * t * cx + t * t * x1}px, ${u * u * y0 + 2 * u * t * cy + t * t * y1}px)`; };
    const go = s.animate([0, 0.2, 0.4, 0.6, 0.8, 1].map((t) => ({ transform: `${at(t)} scale(${1.1 - t * 0.5})`, opacity: t < 0.8 ? 1 : 0.55 })), { duration: 380, easing: 'cubic-bezier(0.3, 0, 0.5, 1)' });
    const done = () => s.remove();
    go.finished.then(done, done);
  }, [count, still]);

  if (!own) return null;
  const n = Math.min(count, MOST), step = Math.min(15, 210 / Math.max(1, n));
  return (
    <div ref={row} className="vt-beads" data-busy={busy || undefined} aria-hidden="true">
      {/* All of them at once: it was the wrong one, or it was thrown away. Then they fall. */}
      <AnimatePresence initial={false} custom={n === 0 ? 'wrong' : state}>
        {Array.from({ length: n }, (_, i) => (
          <motion.i
            key={i}
            custom={state}
            style={{ '--i': i } as React.CSSProperties}
            initial={{ opacity: 0, scale: 0.2, y: 12, x: (i - (n - 1) / 2) * step }}
            animate={state === 'open' ? { opacity: 0, scale: 0.4, y: -200, x: 0, transition: { duration: 0.24, delay: i * 0.004, ease: [0.5, 0, 0.8, 0.4] } } : { opacity: 1, scale: 1, y: 0, x: (i - (n - 1) / 2) * step }}
            exit="gone"
            variants={{ gone: (now: string) => (now === 'wrong' ? { opacity: 0, x: (i - (n - 1) / 2) * step + fall(i).x, y: fall(i).y, rotate: fall(i).r, transition: { duration: 0.5, ease: [0.4, 0, 0.9, 0.6] } } : { opacity: 0, scale: 0.2, y: 14, transition: { duration: 0.16 } }) }}
            transition={{ type: 'spring', stiffness: 620, damping: 24 }}
          />
        ))}
      </AnimatePresence>
      {focus && state !== 'open' && count > 0 && <b style={{ transform: `translateX(${(n * step) / 2 + 3}px)` }} />}
    </div>
  );
};
