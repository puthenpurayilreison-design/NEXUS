/**
 * The study timer: work, a break, work again. It goes on while you are on other pages and after NEXUS has been
 * closed and opened, because only the moment of its end is kept, never a count.
 */
import { useSyncExternalStore } from 'react';
import { island } from '../island';

export interface FocusPlan { work: number; rest: number; long: number; rounds: number }
export interface Focus {
  phase: 'work' | 'rest';
  /** The round it is in, from 1. */
  round: number;
  /** When it ends, or null while it stands still. */
  until: number | null;
  /** What is left while it stands still, in milliseconds. */
  left: number;
  span: number;
  plan: FocusPlan;
  /** Minutes worked today, and the day they belong to. */
  done: number;
  day: string;
}
export const PLAN: FocusPlan = { work: 25, rest: 5, long: 15, rounds: 4 };
const KEY = 'nexus.focus.v1', MIN = 60_000;
const today = (): string => new Date().toLocaleDateString('sv-SE');
const fresh = (plan: FocusPlan): Focus => ({ phase: 'work', round: 1, until: null, left: plan.work * MIN, span: plan.work * MIN, plan, done: 0, day: today() });

const read = (): Focus => {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Focus | null;
    if (v && v.plan && Number.isFinite(v.left) && Number.isFinite(v.span) && v.span > 0) return v.day === today() ? v : { ...v, done: 0, day: today() };
  } catch {
    /* begun again */
  }
  return fresh(PLAN);
};
let now = read(), bell = 0;
const readers = new Set<() => void>();

const say = () => {
  if (now.until && now.until > Date.now()) island.update({ id: 'focus', kind: 'timer', title: now.phase === 'work' ? 'Focus' : 'Break', text: `Round ${now.round} of ${now.plan.rounds}`, until: now.until, span: now.span, actions: [{ label: 'Pause', run: pause }] });
  else island.end('focus');
};
const set = (next: Focus) => {
  now = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(now));
  } catch {
    /* it counts until the window closes */
  }
  readers.forEach((r) => r());
  window.clearTimeout(bell);
  if (now.until) bell = window.setTimeout(ring, Math.max(0, now.until - Date.now()) + 30);
  say();
};

/** Two soft notes. Made here, so there is no file to load. */
export function chime(): void {
  try {
    const a = new AudioContext(), t = a.currentTime;
    [[659.25, 0], [987.77, 0.16]].forEach(([f, d]) => {
      const o = a.createOscillator(), g = a.createGain();
      o.type = 'sine';
      o.frequency.value = f;
      g.gain.setValueAtTime(0, t + d);
      g.gain.linearRampToValueAtTime(0.16, t + d + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0008, t + d + 1.1);
      o.connect(g).connect(a.destination);
      o.start(t + d);
      o.stop(t + d + 1.2);
    });
    window.setTimeout(() => void a.close(), 1800);
  } catch {
    /* no sound here: the island says it */
  }
}

const after = (f: Focus): Focus => {
  const worked = f.phase === 'work';
  const phase: Focus['phase'] = worked ? 'rest' : 'work';
  const long = worked && f.round >= f.plan.rounds;
  const span = (worked ? (long ? f.plan.long : f.plan.rest) : f.plan.work) * MIN;
  return { ...f, phase, span, left: span, until: null, round: worked ? f.round : f.round >= f.plan.rounds ? 1 : f.round + 1, done: f.done + (worked ? Math.round(f.span / MIN) : 0), day: today() };
};
function ring(): void {
  if (!now.until) return;
  // A computer that slept wakes up later: what is over is over, and nothing starts by itself.
  if (Date.now() < now.until - 200) return void (bell = window.setTimeout(ring, now.until - Date.now() + 30));
  const late = Date.now() - now.until > 5 * MIN, was = now.phase, next = after(now);
  // The break begins at once, the next round waits for you.
  set(was === 'work' && !late ? { ...next, until: Date.now() + next.span } : next);
  if (late) return;
  chime();
  const title = was === 'work' ? 'Time for a break' : 'Back to work?', text = was === 'work' ? `${Math.round(next.span / MIN)} minutes. You have worked ${next.done} today.` : 'Start the next round when you are ready.';
  island.alert({ id: `focus:${Date.now()}`, kind: 'timer', title, text, ttl: 6000 });
  if (document.hidden && 'Notification' in window && Notification.permission === 'granted') new Notification(title, { body: text, tag: 'nexus-focus' });
}

export function start(): void {
  // Asked at the first start, by the click itself; without it the island and the sound are there anyway.
  if ('Notification' in window && Notification.permission === 'default') void Notification.requestPermission().catch(() => undefined);
  if (!now.until) set({ ...now, until: Date.now() + now.left });
}
export function pause(): void {
  if (now.until) set({ ...now, left: Math.max(1000, now.until - Date.now()), until: null });
}
export const skip = (): void => set({ ...after({ ...now, done: now.done - (now.phase === 'work' ? Math.round(now.span / MIN) : 0) }) });
export const again = (): void => set({ ...fresh(now.plan), done: now.done, day: now.day });
export function plan(next: FocusPlan): void {
  if (JSON.stringify(next) === JSON.stringify(now.plan)) return;
  // What runs goes on as it began; a timer that stands still takes the new length.
  set(now.until ? { ...now, plan: next } : { ...now, plan: next, span: (now.phase === 'work' ? next.work : next.rest) * MIN, left: (now.phase === 'work' ? next.work : next.rest) * MIN });
}
export const focusNow = (): Focus => now;
export function useFocus(): Focus {
  return useSyncExternalStore((r) => (readers.add(r), () => void readers.delete(r)), focusNow, focusNow);
}
if (now.until) set(now);
