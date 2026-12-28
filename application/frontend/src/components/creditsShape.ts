/**
 * What the words of the credits (CreditsShow.tsx, credits.css), their clock (creditsFilm.ts) and the flight behind them
 * (tool3d/cosmos.ts) have to agree on: how long a passage takes, when its light crosses the window, and how far apart
 * the names of "Design and code" stand, because each of the three worlds stands above its own name.
 */

/** Seconds from one part to the one beside it: round the star, through the eclipse, out of the rings. */
const BESIDE = [3.5, 4.4, 3.4];
/** Any other jump. */
export const JUMP = 2.6;
const between = (from: number, to: number): number | null => (Math.abs(from - to) === 1 ? Math.min(from, to) : null);
export const passage = (from: number, to: number): number => { const i = between(from, to); return i === null ? JUMP : BESIDE[i]; };

/** From which share of the way to which one the light of a passage crosses the window. In the eclipse it bursts out of the middle, a ring; to the galaxy it comes late, with the name. */
const LIGHTS = [[0.26, 0.74], [0.42, 0.68], [0.5, 0.92]];
export const isRing = (from: number, to: number): boolean => between(from, to) === 1;
const lights = (from: number, to: number): number[] => { const [a, b] = LIGHTS[between(from, to) ?? 2]; return to < from ? [1 - b, 1 - a] : [a, b]; };
/** How far the light has come, 0 to 1, `k` of the way through a passage. */
export const lightGone = (k: number, from: number, to: number): number => { const [a, b] = lights(from, to); return Math.min(1, Math.max(0, (k - a) / (b - a))); };
/** Where a ring of light begins, in half heights above the middle of the window. */
export const RING_Y = 0.3;
/** When the light reaches a place of the window, in milliseconds from the start of the passage. `x`, `y`: -1 to 1, right and up; `wide`: width through height. */
export const lightAt = (x: number, y: number, wide: number, from: number, to: number): number => {
  const [a, b] = lights(from, to), way = to < from ? -1 : 1, reach = 1.5 * wide + 0.4;
  const gone = isRing(from, to) ? Math.hypot(x * wide, y - RING_Y) / reach : (x * wide * way + y * 0.34 + reach) / (2 * reach);
  return Math.round((a + (b - a) * Math.min(1, Math.max(0, gone))) * passage(from, to) * 1000);
};

/** The middles of two names of "Design and code" are so many pixels apart in a window of this size: --apart in credits.css. */
export const namesApart = (w: number, h: number): number => Math.min(600, Math.max(Math.min(118, (w - 36) / 3), Math.min(w * 0.246, h * 0.4)));
