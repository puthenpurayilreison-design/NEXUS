/**
 * NVT motion mathematics (r41) — shared, bounded, frame-rate-independent
 * primitives used by both the 2D and 3D scene adapters. Every helper is pure
 * (no allocation per call beyond documented cases) and stable over long
 * sessions: angles are normalized, oscillators are phase-based and stateless.
 */
import { TAU, noise1 } from '../laUtils';

/** Frame-rate-independent exponential damping (stable for any dt within clamp). */
export function expDamp(current: number, target: number, rate: number, dt: number): number {
  const k = 1 - Math.exp(-rate * Math.max(0, dt));
  return current + (target - current) * k;
}

/** Normalize an angle into [0, TAU) — prevents unbounded float drift. */
export function normAngle(a: number): number {
  const r = a % TAU;
  return r < 0 ? r + TAU : r;
}

/** Shortest-arc angle interpolation (frame-rate independent via expDamp k). */
export function dampAngle(current: number, target: number, rate: number, dt: number): number {
  let d = (target - current) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  const k = 1 - Math.exp(-rate * Math.max(0, dt));
  return normAngle(current + d * k);
}

/** Smooth 0..1 ease-in-out (cosine). */
export function ease(t: number): number {
  const x = t < 0 ? 0 : t > 1 ? 1 : t;
  return 0.5 - 0.5 * Math.cos(x * Math.PI);
}

/** Smoothstep-style ease with faster settle (for transitions). */
export function easeInOutCubic(t: number): number {
  const x = t < 0 ? 0 : t > 1 ? 1 : t;
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

/**
 * Stateless breathing oscillator in [1-amt, 1+amt] — used for bell/polyp/
 * membrane respiration. Phase-based so it never drifts and survives pause.
 */
export function breathe(t: number, period: number, amt: number): number {
  return 1 + amt * Math.sin((t / period) * TAU);
}

/**
 * Traveling pulse wave — value in [0,1] for a wave moving through normalized
 * body position u (0..1) at speed per second, with soft envelope.
 */
export function pulseWave(t: number, u: number, speed: number, width = 0.18): number {
  const p = (t * speed) % (1 + width * 2);
  const d = Math.abs(u - (p - width));
  return Math.max(0, 1 - d / width);
}

/** Deterministic wandering heading noise in [-1,1] (seeded, band-limited). */
export function wander(seed: number, t: number): number {
  return noise1(t * 0.35 + seed * 17.31);
}

/** Bounded pseudo-orbit position: returns [x, y] offsets in unit space. */
export function orbit(t: number, radius: number, speed: number, phase: number, incl = 0.2): [number, number] {
  const a = t * speed * TAU + phase;
  return [Math.cos(a) * radius, Math.sin(a) * radius * (1 - incl)];
}

/**
 * Layered independent-rhythm oscillator — different frequencies per layer so
 * combined motion never looks synchronized or mechanically looping.
 */
export function layeredOsc(t: number, seed: number, amp = 1): number {
  return amp * (
    0.55 * Math.sin(t * 0.9 + seed) +
    0.3 * Math.sin(t * 1.7 + seed * 2.1) +
    0.15 * Math.sin(t * 3.3 + seed * 3.7)
  );
}

/** Clamp helper re-exported for NVT modules (avoids cross-module drift). */
export const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
export const clampN = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v);
