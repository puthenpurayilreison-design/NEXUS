/** NX COUNT: the drawing of a card follows the pointer a little, near things more than far ones. The style sheet moves them (--px, --py). */
import { useEffect } from 'react';
import { isMotionDisabled } from '../../utils/motion';

export function useTilt(root: React.RefObject<HTMLElement | null>, on: boolean): void {
  useEffect(() => {
    const el = root.current;
    if (!el || !on || isMotionDisabled() || !window.matchMedia('(hover: hover)').matches) return undefined;
    let raf = 0;
    let at: PointerEvent | null = null;
    let last: HTMLElement | null = null;
    const rest = () => {
      last?.style.removeProperty('--px');
      last?.style.removeProperty('--py');
      last = null;
    };
    const draw = () => {
      raf = 0;
      const card = (at?.target as Element | null)?.closest<HTMLElement>('.nc-card, .nc-full') ?? null;
      if (card !== last) rest();
      if (!card || !at) return;
      const r = card.getBoundingClientRect();
      card.style.setProperty('--px', (((at.clientX - r.left) / r.width) * 2 - 1).toFixed(3));
      card.style.setProperty('--py', (((at.clientY - r.top) / r.height) * 2 - 1).toFixed(3));
      last = card;
    };
    const move = (e: PointerEvent) => {
      at = e;
      if (!raf) raf = requestAnimationFrame(draw);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerleave', rest);
    return () => {
      cancelAnimationFrame(raf);
      rest();
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerleave', rest);
    };
  }, [root, on]);
}
