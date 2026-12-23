/** NX COUNT: the drawing of a card follows the pointer a little, near things more than far ones (utils/lean.ts). */
import { useEffect } from 'react';
import { lean, type Lean, type Part } from '../../utils/lean';
import { isMotionDisabled } from '../../utils/motion';

/** How far each kind of thing goes, in pixels. */
const DEPTH: [string, number, number][] = [
  ['.nc-obj', -5, -4],
  ['.nc-far', -2, -1.5],
  ['.nc-cloud, .nc-waves', -9, -4],
  ['.nc-poster', -7, -6],
  ['.nc-back', 5, 4],
];

export function useTilt(root: React.RefObject<HTMLElement | null>, on: boolean): void {
  useEffect(() => {
    const el = root.current;
    if (!el || !on || isMotionDisabled() || !window.matchMedia('(hover: hover)').matches) return undefined;
    let raf = 0;
    let at: PointerEvent | null = null;
    let last: HTMLElement | null = null;
    /** Cards that were touched, until they are back in the middle. */
    const moved = new Map<HTMLElement, Lean>();
    const rest = () => {
      if (last) moved.get(last)?.rest();
      last = null;
    };
    const draw = () => {
      raf = 0;
      const card = (at?.target as Element | null)?.closest<HTMLElement>('.nc-card, .nc-full') ?? null;
      if (card !== last) {
        rest();
        if (card) {
          // The picture of a card can change while nobody touches it: what moves is looked for each time.
          moved.get(card)?.stop();
          moved.set(card, lean(DEPTH.flatMap(([sel, x, y]) => [...card.querySelectorAll<SVGElement>(`.nc-scene :is(${sel})`)].map((e): Part => [e, x, y]))));
        }
        last = card;
      }
      if (!card || !at) return;
      const r = card.getBoundingClientRect();
      moved.get(card)?.to(((at.clientX - r.left) / r.width) * 2 - 1, ((at.clientY - r.top) / r.height) * 2 - 1);
    };
    const move = (e: PointerEvent) => {
      at = e;
      if (!raf) raf = requestAnimationFrame(draw);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerleave', rest);
    return () => {
      cancelAnimationFrame(raf);
      for (const l of moved.values()) l.stop();
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerleave', rest);
    };
  }, [root, on]);
}
