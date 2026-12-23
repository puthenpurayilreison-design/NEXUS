/**
 * The clock of the credits. Words, planets and the progress bar all read this one: they start together, stop together
 * when the film is paused or the window is hidden, and go on from the same moment. It counts real time, so a computer
 * that draws fewer pictures shows the same film, not a longer one.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

export const ACTS = ['name', 'pair', 'assistants', 'cast'] as const;
export type Act = (typeof ACTS)[number];
/** How long each part stays, in milliseconds; the last one stays for good. */
export const LASTS: Record<Act, number> = { name: 6200, pair: 7000, assistants: 7000, cast: 0 };
/** What leaves is gone after this. */
export const LEAVING = 720;
/** The opening waits for the 3D this long at most, then begins with the standing picture. */
const PATIENCE = 2600;

export interface Film {
  act: Act;
  /** the part that is on its way out, while the next one comes in */
  before: Act | null;
  /** goes up each time the film starts or a part is asked for again: animations begin anew */
  round: number;
  /** nothing moves now */
  held: boolean;
  /** the user pressed pause */
  paused: boolean;
  /** seconds since the present part began */
  time: () => number;
  show: (a: Act) => void;
  step: (by: number) => void;
  again: () => void;
  toggle: () => void;
  /** the 3D is there, or will not come */
  ready: () => void;
}

export function useFilm(open: boolean, still: boolean): Film {
  const [at, setAt] = useState<{ act: Act; before: Act | null; round: number }>({ act: 'name', before: null, round: 0 });
  const [holds, setHolds] = useState<readonly string[]>([]);
  const clock = useRef({ began: 0, stopped: 0 as number | null });
  const time = useCallback(() => Math.max(0, (clock.current.stopped ?? performance.now()) - clock.current.began) / 1000, []);
  const hold = useCallback((why: string, on: boolean) => setHolds((h) => (h.includes(why) === on ? h : on ? [...h, why] : h.filter((x) => x !== why))), []);
  const held = holds.length > 0;

  const show = useCallback((act: Act) => {
    setAt((x) => ({ act, before: x.act === act ? null : x.act, round: x.round + 1 }));
    // Asking for another part means wanting to see it move.
    setHolds((h) => h.filter((x) => x !== 'paused'));
  }, []);
  // A new part and its second zero arrive together: with the clock set back a picture earlier, the old part jumped to its start.
  useLayoutEffect(() => {
    const c = clock.current, t = performance.now();
    c.began = t;
    if (c.stopped !== null) c.stopped = t;
  }, [at.round]);
  const now = useRef(at);
  now.current = at;
  const step = useCallback((by: number) => {
    const i = ACTS.indexOf(now.current.act), to = Math.min(ACTS.length - 1, Math.max(0, i + by));
    if (to !== i) show(ACTS[to]);
  }, [show]);

  // The clock stands still as long as anything holds it, and goes on from where it stood.
  useEffect(() => {
    const c = clock.current;
    if (held && c.stopped === null) c.stopped = performance.now();
    else if (!held && c.stopped !== null) {
      c.began += performance.now() - c.stopped;
      c.stopped = null;
    }
  }, [held]);

  useEffect(() => {
    if (!open) return undefined;
    const t = performance.now();
    clock.current = { began: t, stopped: t };
    setAt((x) => ({ act: still ? 'cast' : 'name', before: null, round: x.round + 1 }));
    setHolds(still ? [] : document.hidden ? ['loading', 'hidden'] : ['loading']);
    if (still) return undefined;
    const late = window.setTimeout(() => hold('loading', false), PATIENCE);
    const seen = () => hold('hidden', document.hidden);
    document.addEventListener('visibilitychange', seen);
    return () => {
      window.clearTimeout(late);
      document.removeEventListener('visibilitychange', seen);
    };
  }, [open, still, hold]);

  useEffect(() => {
    const ms = LASTS[at.act];
    if (!open || still || held || !ms) return undefined;
    const t = window.setTimeout(() => {
      const next = ACTS[ACTS.indexOf(at.act) + 1];
      if (next) show(next);
    }, Math.max(0, ms - time() * 1000));
    return () => window.clearTimeout(t);
  }, [open, still, held, at.act, at.round, show, time]);
  useEffect(() => {
    if (!at.before || held) return undefined;
    const t = window.setTimeout(() => setAt((x) => (x.round === at.round ? { ...x, before: null } : x)), LEAVING);
    return () => window.clearTimeout(t);
  }, [at.before, at.round, held]);

  const paused = holds.includes('paused');
  return useMemo(() => ({
    ...at,
    held,
    paused,
    time,
    show,
    step,
    again: () => show('name'),
    toggle: () => hold('paused', !paused),
    ready: () => hold('loading', false),
  }), [at, held, paused, time, show, step, hold]);
}
