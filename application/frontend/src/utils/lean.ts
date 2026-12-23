/**
 * Things that lean a little toward the pointer, near ones more than far ones. Each is moved by itself (`translate`):
 * a variable on what holds them would make the browser work out the style of everything inside at every movement.
 */
import { isMotionDisabled } from './motion';

/** What moves, and how many pixels when the pointer is at the edge. */
export type Part = [el: HTMLElement | SVGElement, x: number, y: number];

export interface Lean {
  /** where the pointer is, -1 to 1 on both axes */
  to(x: number, y: number): void;
  /** back to the middle, softly; what moved is let go when it is there */
  rest(): void;
  stop(): void;
}

export function lean(parts: Part[]): Lean {
  let raf = 0, last = 0, x = 0, y = 0, tx = 0, ty = 0, held = false;
  const free = (): void => {
    held = false;
    for (const [el] of parts) {
      el.style.removeProperty('translate');
      el.style.removeProperty('will-change');
    }
  };
  const step = (now: number): void => {
    raf = 0;
    // The same way in the same time on every screen: 60 or 200 pictures a second.
    const k = 1 - Math.exp(-(last ? Math.min(50, now - last) : 16) / 110);
    last = now;
    x += (tx - x) * k;
    y += (ty - y) * k;
    const there = Math.abs(tx - x) + Math.abs(ty - y) < 0.004;
    if (there && !tx && !ty) {
      x = y = 0;
      free();
      return;
    }
    for (const [el, w, h] of parts) el.style.translate = `${(x * w).toFixed(2)}px ${(y * h).toFixed(2)}px`;
    if (!there) raf = requestAnimationFrame(step);
  };
  const go = (): void => {
    if (raf || isMotionDisabled()) return;
    last = 0;
    raf = requestAnimationFrame(step);
  };
  return {
    to(a, b) {
      if (!held) for (const [el] of parts) el.style.willChange = 'transform';
      held = true;
      tx = Math.max(-1, Math.min(1, a));
      ty = Math.max(-1, Math.min(1, b));
      go();
    },
    rest() {
      tx = ty = 0;
      if (held) go();
    },
    stop() {
      cancelAnimationFrame(raf);
      raf = 0;
      if (held) free();
    },
  };
}
