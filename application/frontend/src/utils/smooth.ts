/** Is NEXUS smooth on this computer? What is counted while it moves, and what the numbers mean (`components/SmoothTest.tsx`). */
export interface Part {
  id: 'scroll' | 'glass' | 'depth' | 'pages';
  /** Pictures a second that really came. */
  fps: number;
  /** Of the pictures the screen was ready to show, how many came: 0 to 1. */
  kept: number;
  /** The longest wait between two of them, in ms. */
  longest: number;
}
export interface Smooth {
  at: number;
  /** How many pictures a second the screen shows. */
  hz: number;
  /** How many of them the window was given while nothing moved. */
  given?: number;
  parts: Part[];
  /** The graphics card that draws the window, as the driver calls it. */
  card: string;
  /** No card: the processor draws. */
  byProcessor: boolean;
  battery: boolean;
  theme: string;
  size: string;
}

/** The window hears it and begins: the test visits other pages, so it cannot live in one. */
export const SMOOTH_TEST = 'nexus-smooth-test';

const KNOWN = [60, 72, 75, 90, 100, 120, 144, 160, 165, 170, 175, 180, 200, 240, 280, 300, 360, 480, 500];
/** 164.8 is a screen of 165. A number nobody sells stays what it is. */
export function named(hz: number): number {
  const near = KNOWN.reduce((a, b) => (Math.abs(b - hz) < Math.abs(a - hz) ? b : a));
  return Math.abs(near - hz) / near < 0.03 ? near : Math.round(hz);
}

const sorted = (l: number[]): number[] => [...l].sort((a, b) => a - b);
/** The rhythm of a screen on which nothing is drawn: the middle of the waits, so that one odd reading does not count. */
export function rhythm(gaps: number[]): number {
  const l = sorted(gaps.filter((g) => g > 1.5 && g < 100));
  return l.length ? 1000 / l[Math.floor(l.length * 0.4)] : 60;
}

export function count(id: Part['id'], gaps: number[], hz: number): Part {
  const time = gaps.reduce((a, b) => a + b, 0), due = Math.max(1, Math.round((time / 1000) * hz));
  return { id, fps: Math.min(hz, Math.round((gaps.length / Math.max(1, time)) * 1000)), kept: Math.min(1, gaps.length / due), longest: Math.round(Math.max(0, ...gaps)) };
}

/** Windows shares out the pictures when a screen changes its speed by itself or energy is saved: exactly every second or third one. */
export const shared = (s: Smooth): boolean => {
  const each = s.hz / (s.given ?? s.hz);
  return Math.round(each) >= 2 && Math.abs(each - Math.round(each)) < 0.06;
};

export type Verdict = 'smooth' | 'almost' | 'not';
/** Smooth is what an eye does not notice: nearly every picture in time. 60 a second is the least on a faster screen. */
export function judge(p: Part, hz: number): Verdict {
  if (p.kept >= 0.95) return 'smooth';
  return p.fps >= Math.min(60, hz) * 0.93 && p.kept >= 0.5 ? 'almost' : 'not';
}
export const whole = (s: Smooth): Verdict => {
  const all = s.parts.map((p) => judge(p, s.hz));
  return all.includes('not') ? 'not' : all.includes('almost') ? 'almost' : 'smooth';
};

const KEY = 'nexus.smooth.v1', MOST = 6;
const readers = new Set<() => void>();
let list: Smooth[] = (() => {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]') as Smooth[];
    return Array.isArray(v) ? v.filter((s) => s?.hz > 0 && Array.isArray(s.parts)) : [];
  } catch {
    return [];
  }
})();
export const results = (): Smooth[] => list;
export const watchResults = (f: () => void): (() => void) => {
  readers.add(f);
  return () => void readers.delete(f);
};
export function keep(s: Smooth): void {
  list = [s, ...list].slice(0, MOST);
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    /* as long as the window is open */
  }
  readers.forEach((r) => r());
}

export const WHAT: Record<Part['id'], string> = { scroll: 'A long list', glass: 'Windows and glass', depth: 'A picture in 3D', pages: 'From one tool to another' };
/** All of it in a few lines, to send to somebody. */
export const asText = (s: Smooth, version: string): string =>
  [`NEXUS ${version}, ${new Date(s.at).toISOString().slice(0, 16).replace('T', ' ')}`, `Screen: ${s.hz} Hz, ${s.size}`, `Drawn by: ${s.card || 'unknown'}${s.byProcessor ? ' (the processor)' : ''}${s.battery ? ', on battery' : ''}`, `Theme: ${s.theme}`, ...s.parts.map((p) => `${WHAT[p.id]}: ${p.fps} a second, ${Math.round(p.kept * 100)}% in time, longest wait ${p.longest} ms`)].join('\n');
