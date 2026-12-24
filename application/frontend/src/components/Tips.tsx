import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { SPRING } from '../utils/motion';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { isMotionDisabled } from '../utils/motion';

interface Tip { text: string; x: number; y: number; below: boolean; under: number }

/**
 * One small label for every element with a `title`. Pages only write `title`:
 * the plain box of the browser never appears. After the first one, the next
 * ones come at once.
 */
export const Tips: React.FC = () => {
  const [tip, setTip] = useState<Tip | null>(null);
  const warm = useRef(0);
  useEffect(() => {
    if (!window.matchMedia('(hover: hover)').matches) return undefined;
    let el: HTMLElement | null = null;
    let text = '';
    let timer = 0;
    let pressed: Element | null = null; // no label again over what was just pressed
    const leave = () => {
      window.clearTimeout(timer);
      if (el && text && !el.hasAttribute('title')) el.setAttribute('title', text);
      el = null;
      setTip((t) => {
        if (t) warm.current = performance.now();
        return null;
      });
    };
    const over = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      const next = (e.target as Element | null)?.closest?.<HTMLElement>('[title]') ?? null;
      if (el && (next === null ? el.contains(e.target as Node) : next === el)) return;
      if (el) leave();
      if (next !== pressed) pressed = null;
      if (!next || next === pressed || next.tagName === 'IFRAME') return;
      text = next.title.trim();
      if (!text) return;
      el = next;
      el.removeAttribute('title');
      const show = () => {
        if (!el?.isConnected) return leave();
        const b = el.getBoundingClientRect();
        const below = b.top < 56;
        setTip({ text, x: b.left + b.width / 2, y: below ? b.bottom + 9 : b.top - 9, below, under: b.bottom + 9 });
      };
      timer = window.setTimeout(show, performance.now() - warm.current < 500 ? 60 : 480);
    };
    window.addEventListener('pointerover', over);
    const press = (e: Event) => {
      leave();
      pressed = (e.target as Element | null)?.closest?.('[title]') ?? null;
    };
    window.addEventListener('pointerdown', press, true);
    window.addEventListener('scroll', leave, true);
    window.addEventListener('keydown', leave, true);
    document.documentElement.addEventListener('pointerleave', leave);
    return () => {
      leave();
      window.removeEventListener('pointerover', over);
      window.removeEventListener('pointerdown', press, true);
      window.removeEventListener('scroll', leave, true);
      window.removeEventListener('keydown', leave, true);
      document.documentElement.removeEventListener('pointerleave', leave);
    };
  }, []);
  // Its size is known only now: it stays whole inside the window, before anything is painted.
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const b = box.current;
    if (!tip || !b) return;
    const half = b.offsetWidth / 2 + 8;
    b.style.left = `${Math.max(half, Math.min(window.innerWidth - half, tip.x))}px`;
    if (!tip.below && tip.y - b.offsetHeight < 4 && tip.under + b.offsetHeight < window.innerHeight) setTip({ ...tip, below: true, y: tip.under });
  }, [tip]);
  const still = isMotionDisabled();
  return createPortal(
    <AnimatePresence>
      {tip && (
        <motion.div
          key={`${tip.x}-${tip.y}`}
          ref={box}
          role="tooltip"
          className="nx-hint"
          data-below={tip.below || undefined}
          style={{ left: tip.x, top: tip.y, x: '-50%' }}
          initial={still ? false : { opacity: 0, scale: 0.86, y: tip.below ? '-12%' : '-88%' }}
          animate={{ opacity: 1, scale: 1, y: tip.below ? '0%' : '-100%' }}
          exit={{ opacity: 0, transition: { duration: still ? 0 : 0.09 } }}
          transition={still ? { duration: 0 } : { type: 'spring', ...SPRING.quick }}
        >
          {tip.text}
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
};
