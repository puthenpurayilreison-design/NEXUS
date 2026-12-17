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
 * Calm: another window is in front, or nobody has moved for half a minute. What
 * only decorates slows down or stops; readings, downloads and films go on.
 */
let calm = false;
export const isCalm = (): boolean => calm;

export function watchCalm(): () => void {
  const REST_MS = 30_000;
  let timer = 0;
  const set = (on: boolean) => {
    if (on === calm) return;
    calm = on;
    document.documentElement.setAttribute('data-calm', String(on));
  };
  const touched = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => set(true), REST_MS);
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
