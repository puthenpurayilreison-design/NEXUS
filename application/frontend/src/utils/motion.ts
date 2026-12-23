import { onBattery } from './power';

/**
 * The one answer to "may this move?".
 *
 * It follows the switch in NEXUS Settings only. The operating system preference
 * is deliberately not read here: people turn Windows animations off for speed
 * and then found NEXUS frozen without knowing why.
 */
export function isMotionDisabled(): boolean {
  if (typeof document === 'undefined') return false;
  return document.documentElement.getAttribute('data-user-motion-off') === 'true';
}

export const easeOutCubic = (t: number): number => 1 - (1 - t) ** 3;
export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/**
 * Calm: another window is in front, or nobody has moved for a while: half a minute on battery, five
 * minutes plugged in, because whoever only looks at Living Art sees it slow down. What only decorates
 * slows down or stops; readings, downloads and films go on.
 */
let calm = false;
export const isCalm = (): boolean => calm;

export function watchCalm(): () => void {
  let timer = 0;
  const set = (on: boolean) => {
    if (on === calm) return;
    calm = on;
    document.documentElement.setAttribute('data-calm', String(on));
  };
  const touched = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => set(true), onBattery() ? 30_000 : 300_000);
    if (document.hasFocus()) set(false);
  };
  const left = () => set(true);
  const events = ['pointermove', 'pointerdown', 'keydown', 'wheel', 'focus'] as const;
  for (const e of events) window.addEventListener(e, touched, { passive: true });
  window.addEventListener('blur', left);
  touched();
  return () => {
    window.clearTimeout(timer);
    for (const e of events) window.removeEventListener(e, touched);
    window.removeEventListener('blur', left);
  };
}

/** NEXUS Motion springs for the Web Animations API (same curves as --nx-spring / --nx-snap in index.css). */
export const NX_SPRING = 'linear(0, 0.0251, 0.0888, 0.1768, 0.2777, 0.3829, 0.4861, 0.5831, 0.671, 0.7485, 0.8149, 0.8704, 0.9156, 0.9514, 0.9788, 0.9992, 1.0135, 1.023, 1.0286, 1.0311, 1.0314, 1.0302, 1.0279, 1.0249, 1.0217, 1.0184, 1.0152, 1.0122, 1.0095, 1.0072, 1.0052, 1.0036, 1.0023, 1.0012, 1.0004, 0.9999, 0.9995, 0.9992, 0.9991, 0.999, 1)';
export const NX_SNAP = 'linear(0, 0.0315, 0.1057, 0.2002, 0.301, 0.3995, 0.4911, 0.5733, 0.6454, 0.7075, 0.7603, 0.8046, 0.8414, 0.8718, 0.8968, 0.9172, 0.9337, 0.9471, 0.9579, 0.9665, 0.9734, 0.979, 0.9834, 0.9869, 0.9897, 0.9919, 0.9936, 0.995, 0.9961, 0.9969, 0.9976, 0.9981, 0.9985, 0.9988, 0.9991, 0.9993, 0.9995, 0.9996, 0.9997, 0.9997, 1)';

/**
 * The three springs of NEXUS, for framer-motion: `quick` for what follows the hand (switches,
 * tabs, menus), `move` for things that change place or size, `pop` for something that arrives and
 * may swing a little. Nothing else: one hand moves the whole app.
 */
export const SPRING = {
  quick: { stiffness: 460, damping: 38 },
  move: { stiffness: 300, damping: 32 },
  pop: { stiffness: 330, damping: 21 },
} as const;
