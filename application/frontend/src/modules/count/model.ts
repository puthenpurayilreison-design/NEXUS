/** NX COUNT: what a countdown is, how far away it is, and the one clock all of them share. */
import { getFileUrl } from '../../api/client';
import { lessonsLeft } from './school';
import { LANG } from '../../utils/lang';

export type Category = 'birthday' | 'movie' | 'travel' | 'anniversary' | 'school' | 'personal' | 'custom';

export interface Film {
  id: number | null;
  title: string;
  year: string | null;
  overview: string;
  director: string;
  cast: string[];
  poster: string | null;
  backdrop: string | null;
}
export interface Stop {
  title: string;
  date: string;
  time: string | null;
}
export interface Plan {
  title: string;
  category: Category;
  date: string;
  time: string | null;
  zone: string | null;
  repeat: 'none' | 'daily' | 'week5' | 'week6' | 'weekly' | 'monthly' | 'yearly';
  /** The last day on which it comes back. */
  ends: string | null;
  note: string;
  place: string;
  born: string | null;
  stops: Stop[];
  look: string;
  image: string | null;
  film: Film | null;
  reminders: number[];
  school_week: number;
  from_vault: boolean;
}
export interface Count extends Plan {
  id: string;
  pinned: boolean;
  place_in_list: number;
  created_at: string;
  target_ms: number;
  until_ms: number;
  target_date: string;
  since_ms: number;
  turns: number | null;
  next_reminder_ms: number | null;
}
export interface Prefs {
  near_days: number;
  view: 'cards' | 'compact';
  sort: 'soon' | 'own' | 'name';
  calm: boolean;
  system: boolean;
  home: HomeWidget[];
  home_placed: boolean;
}
/** How Home was kept before it had pages of its own (1.0.0.72 and older): six columns, together with NX COUNT. */
export interface HomeWidget {
  id: string;
  kind: string;
  size: 'small' | 'medium' | 'large';
  pick: string | null;
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface Shelf {
  counts: Count[];
  prefs: Prefs;
  dir: string;
  movies: boolean;
}

export const CATEGORIES: { id: Category; label: string; hint: string }[] = [
  { id: 'birthday', label: 'Birthday', hint: 'Comes back every year' },
  { id: 'movie', label: 'Movie', hint: 'The day it is out' },
  { id: 'travel', label: 'Travel', hint: 'Leaving, and coming back' },
  { id: 'anniversary', label: 'Anniversary', hint: 'Counts the years' },
  { id: 'school', label: 'School', hint: 'Holidays, breaks, tests' },
  { id: 'personal', label: 'Personal', hint: 'Exams, deadlines, plans' },
  { id: 'custom', label: 'Custom', hint: 'Your own colours' },
];
export const labelOf = (c: Category): string => CATEGORIES.find((x) => x.id === c)?.label ?? c;

/** Colours to choose from. '' is the one of the category. */
export const LOOKS = ['', 'ember', 'rose', 'violet', 'ocean', 'forest', 'sand', 'slate', 'voyage'] as const;

export const REMINDERS: { m: number; label: string }[] = [
  { m: 0, label: 'On the day' },
  { m: 60, label: '1 hour' },
  { m: 1440, label: '1 day' },
  { m: 3 * 1440, label: '3 days' },
  { m: 7 * 1440, label: '1 week' },
  { m: 30 * 1440, label: '30 days' },
];

export const pictureOf = (dir: string, name: string | null | undefined): string | null => (name ? getFileUrl(`${dir}/${name}`, true) : null);

/** "15 minutes", "2 hours", "3 days": also for reminders that came with a calendar. */
export const before = (m: number): string => {
  const known = REMINDERS.find((r) => r.m === m && m > 0);
  if (known) return known.label;
  const [v, u] = m % 1440 === 0 ? [m / 1440, 'day'] : m % 60 === 0 ? [m / 60, 'hour'] : [m, 'minute'];
  return `${v} ${u}${v === 1 ? '' : 's'}`;
};

export type State = 'far' | 'near' | 'now' | 'past';
export const stateOf = (c: Pick<Count, 'target_ms' | 'until_ms'>, now: number, nearDays: number): State =>
  now >= c.until_ms ? 'past' : now >= c.target_ms ? 'now' : c.target_ms - now <= nearDays * 86_400_000 ? 'near' : 'far';

/** Whole days on the calendar, then what is left. An hour gained or lost to summer time is not a day. */
export function apart(from: number, to: number): { d: number; h: number; m: number; s: number } {
  let d = Math.max(0, Math.floor((to - from) / 86_400_000) + 1);
  const at = (n: number) => {
    const x = new Date(from);
    x.setDate(x.getDate() + n);
    return x.getTime();
  };
  while (d > 0 && at(d) > to) d -= 1;
  const s = Math.max(0, Math.floor((to - at(d)) / 1000));
  return { d, h: Math.floor(s / 3600), m: Math.floor(s / 60) % 60, s: s % 60 };
}

/** The same distance, to the second as people read it: it reaches zero exactly at the moment. */
export const left = (target: number, now: number) => apart(now, target + 999);

export const daysSince = (target: number, now: number): number => apart(target, now).d;

export function dayText(c: Pick<Count, 'target_date' | 'time' | 'zone'>, long = false): string {
  const [y, m, d] = c.target_date.split('-').map(Number);
  const text = new Date(y, m - 1, d).toLocaleDateString(LANG, long ? { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' } : { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  return [text, c.time?.slice(0, 5), c.zone && c.zone !== here() ? c.zone.split('/').pop()!.replace(/_/g, ' ') : null].filter(Boolean).join(' · ');
}
export const here = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** "until 5 Jun 2027", for something that stops coming back. */
export const untilText = (c: Pick<Count, 'ends' | 'repeat'>): string | null => (c.ends && c.repeat !== 'none' ? `until ${dayText({ target_date: c.ends, time: null, zone: null })}` : null);

export const ordinal = (n: number): string => `${n}${n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
export function turnText(c: Count): string | null {
  if (c.category === 'school' && c.repeat === 'none') {
    const n = lessonsLeft(c.target_date, c.school_week);
    return n === null ? null : n === 0 ? 'No more lessons before' : `${n} ${n === 1 ? 'day' : 'days'} of lessons left`;
  }
  if (!c.turns) return null;
  return c.category === 'anniversary' ? `${ordinal(c.turns)} anniversary` : c.category === 'birthday' ? `Turns\u00a0${c.turns}` : null;
}

/* ---- one clock ---- */

type Reader = (now: number) => void;
const readers = new Set<Reader>();
let timer = 0;
function beat(): void {
  timer = 0;
  if (!readers.size || document.hidden) return;
  const now = Date.now();
  readers.forEach((r) => r(now));
  // On the second, read from the clock each time: nothing adds up, and after sleep it is right at once.
  timer = window.setTimeout(beat, 1000 - (Date.now() % 1000) + 4);
}
const wake = (): void => {
  window.clearTimeout(timer);
  beat();
};
/** Calls `r` once a second while the window can be seen. */
export function everySecond(r: Reader): () => void {
  if (!readers.size) {
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('focus', wake);
  }
  readers.add(r);
  r(Date.now());
  if (!timer) timer = window.setTimeout(beat, 1000 - (Date.now() % 1000) + 4);
  return () => {
    readers.delete(r);
    if (readers.size) return;
    window.clearTimeout(timer);
    timer = 0;
    document.removeEventListener('visibilitychange', wake);
    window.removeEventListener('focus', wake);
  };
}

/** Something about the countdowns changed: the reminders look again. */
export const COUNTS_CHANGED = 'nexus:counts';
export const countsChanged = (): void => void window.dispatchEvent(new Event(COUNTS_CHANGED));

export const emptyPlan = (category: Category): Plan => ({
  title: '',
  category,
  date: '',
  time: null,
  zone: null,
  repeat: category === 'birthday' || category === 'anniversary' ? 'yearly' : 'none',
  ends: null,
  note: '',
  place: '',
  born: null,
  stops: [],
  look: '',
  image: null,
  film: null,
  reminders: [0, 1440],
  school_week: category === 'school' ? 6 : 0,
  from_vault: false,
});
/** Only what the user writes, out of a countdown as the engine sends it. */
export const planOf = (c: Count): Plan => ({
  title: c.title, category: c.category, date: c.date, time: c.time, zone: c.zone, repeat: c.repeat, ends: c.ends, note: c.note, place: c.place, born: c.born,
  stops: c.stops, look: c.look, image: c.image, film: c.film, reminders: c.reminders, school_week: c.school_week, from_vault: c.from_vault,
});
