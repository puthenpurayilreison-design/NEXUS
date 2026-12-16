/**
 * NVT mood system (r41) — a small, expressive library of coordinated visual
 * languages. Moods interpolate smoothly; scene adapters translate mood values
 * into palette, glow, speed and density adjustments. Contrast and UI
 * readability are preserved in every mood.
 */
import { hexToRgb, mixRgb } from '../laUtils';
import type { MoodDef, MoodId, NvtMoodValues } from './nvtTypes';

export const MOODS: Record<MoodId, MoodDef> = {
  'abyssal-calm': {
    id: 'abyssal-calm',
    tintA: '#020610',
    tintB: '#06101f',
    tintStrength: 0.55,
    glow: 0.85,
    speed: 0.8,
    env: 0.85,
  },
  'solar-majesty': {
    id: 'solar-majesty',
    tintA: '#0a0502',
    tintB: '#180c04',
    tintStrength: 0.5,
    glow: 1.2,
    speed: 1.1,
    env: 1.0,
  },
  'lunar-silence': {
    id: 'lunar-silence',
    tintA: '#040609',
    tintB: '#0a0f18',
    tintStrength: 0.4,
    glow: 0.7,
    speed: 0.72,
    env: 0.7,
  },
  'orbital-wonder': {
    id: 'orbital-wonder',
    tintA: '#030712',
    tintB: '#0a1226',
    tintStrength: 0.5,
    glow: 1.0,
    speed: 0.95,
    env: 1.0,
  },
  'ethereal-flight': {
    id: 'ethereal-flight',
    tintA: '#050a14',
    tintB: '#0c1626',
    tintStrength: 0.42,
    glow: 1.05,
    speed: 1.0,
    env: 0.9,
  },
  'biolum-dream': {
    id: 'biolum-dream',
    tintA: '#020812',
    tintB: '#0a1428',
    tintStrength: 0.6,
    glow: 1.25,
    speed: 0.9,
    env: 1.1,
  },
  'aurora-reverie': {
    id: 'aurora-reverie',
    tintA: '#030710',
    tintB: '#081220',
    tintStrength: 0.5,
    glow: 1.15,
    speed: 0.9,
    env: 1.0,
  },
  'deep-cosmos': {
    id: 'deep-cosmos',
    tintA: '#040312',
    tintB: '#0d0b26',
    tintStrength: 0.62,
    glow: 1.1,
    speed: 0.85,
    env: 1.05,
  },
  'nexus-signature': {
    id: 'nexus-signature',
    tintA: '#020617',
    tintB: '#081130',
    tintStrength: 0.75,
    glow: 1.18,
    speed: 1.0,
    env: 1.0,
  },
};

const cache = new Map<MoodId, NvtMoodValues>();

/** Precomputed static mood values (no per-frame allocation). */
export function moodValues(id: MoodId): NvtMoodValues {
  const hit = cache.get(id);
  if (hit) return hit;
  const def = MOODS[id];
  const a = hexToRgb(def.tintA);
  const b = hexToRgb(def.tintB);
  const v: NvtMoodValues = {
    id,
    tintA: [a.r, a.g, a.b],
    tintB: [b.r, b.g, b.b],
    tintStrength: def.tintStrength,
    glow: def.glow,
    speed: def.speed,
    env: def.env,
  };
  cache.set(id, v);
  return v;
}

/**
 * Smoothly interpolate between two moods (t in 0..1). Interpolation runs on
 * precomputed values; channel rounding happens in the painters.
 */
export function lerpMood(from: NvtMoodValues, to: NvtMoodValues, t: number, out: NvtMoodValues): NvtMoodValues {
  const k = t < 0 ? 0 : t > 1 ? 1 : t;
  for (let i = 0; i < 3; i++) {
    out.tintA[i] = from.tintA[i] + (to.tintA[i] - from.tintA[i]) * k;
    out.tintB[i] = from.tintB[i] + (to.tintB[i] - from.tintB[i]) * k;
  }
  out.tintStrength = from.tintStrength + (to.tintStrength - from.tintStrength) * k;
  out.glow = from.glow + (to.glow - from.glow) * k;
  out.speed = from.speed + (to.speed - from.speed) * k;
  out.env = from.env + (to.env - from.env) * k;
  out.id = k >= 0.5 ? to.id : from.id;
  return out;
}

/** Convenience for 2D painters that need RGB objects. */
export function moodRgb(values: NvtMoodValues, which: 'tintA' | 'tintB'): { r: number; g: number; b: number } {
  const c = values[which];
  return { r: Math.round(c[0]), g: Math.round(c[1]), b: Math.round(c[2]) };
}

export function moodMix(values: NvtMoodValues, t = 0.5): { r: number; g: number; b: number } {
  const a = moodRgb(values, 'tintA');
  const b = moodRgb(values, 'tintB');
  return mixRgb(a, b, t);
}
