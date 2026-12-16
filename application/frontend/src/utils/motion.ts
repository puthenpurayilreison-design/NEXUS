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
