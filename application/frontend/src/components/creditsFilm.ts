/**
 * The clock of the credits. Words, planets and the progress bar all read this one: they start together, stop together
 * when the film is paused or the window is hidden, and go on from the same moment. It counts real time, so a computer
 * that draws fewer pictures shows the same film, not a longer one.
 *
 * A passage is never cut: asking for another part mid-flight keeps every part that is still leaving on the stage
 * (they hand over in a stack, oldest first), and asking again for a part that is still leaving brings that very
 * section back instead of mounting a fresh one. Closing only holds the clock while the picture fades; opening
 * again before the fade is done goes on from the same moment, opening after it starts the film anew.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { JUMP, passage } from './creditsShape';

export const ACTS = ['name', 'pair', 'assistants', 'cast'] as const;
export type Act = (typeof ACTS)[number];
/** How long each part stays, in milliseconds; the last one stays for good. */
export const LASTS: Record<Act, number> = { name: 6200, pair: 8500, assistants: 9000, cast: 0 };
/** What leaves is gone after this (its fading takes 900 of it, see credits.css). */
export const LEAVING = 950;
/** The opening waits for the 3D this long at most, then begins with the standing picture. */
const PATIENCE = 2600;

/** A part on its way out. `age` is how far its leaving has got, in film time; `skip` where in its fade it began. */
export interface Leaving {
  act: Act;
  /** the part it was reached from: when its words light up depends on that */
  came: Act;
  /** the key its section was mounted with, so it can be brought back as itself */
  key: number;
  age: number;
  skip: number;
  /** the way it arrived, kept so its entrances never flip mid-flight */
  dir: number;
  /** the way it is leaving */
  out: number;
}

interface At {
  act: Act;
  /** the part the camera set out from: the same one at the opening, or when a part is played again */
  from: Act;
  /** the part the present words were reached from, kept when they are called back */
  came: Act;
  leaving: readonly Leaving[];
  /** goes up each time a part is asked for: the clock and the progress bar begin anew */
  round: number;
  /** the key of the present section: its round, unless it was brought back from leaving */
  key: number;
  /** which way the film is travelling: 1 forwards, -1 back, 0 a part asked for again where it stands */
  way: 1 | -1 | 0;
  /** how far the present part had got on its way out when it was called back, or null if it never left */
  back: number | null;
  /** the way the present part arrived */
  dir: number;
  /** the way it was leaving when it was called back */
  out: number;
}

export interface Film {
  act: Act;
  came: Act;
  /** the parts that are on their way out, oldest first, while the next one comes in */
  leaving: readonly Leaving[];
  round: number;
  key: number;
  way: 1 | -1 | 0;
  back: number | null;
  dir: number;
  out: number;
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
  /** the closing fade is over: the next opening starts the film anew */
  closed: () => void;
}

export function useFilm(open: boolean, still: boolean): Film {
  const [at, setAt] = useState<At>({ act: 'name', from: 'name', came: 'name', leaving: [], round: 0, key: 0, way: 1, back: null, dir: 1, out: 1 });
  const [holds, setHolds] = useState<readonly string[]>([]);
  const clock = useRef({ began: 0, stopped: 0 as number | null });
  /** shut, showing, or fading out: opening during the fade resumes, opening after it restarts */
  const phase = useRef<'shut' | 'showing' | 'fading'>('shut');
  const wasStill = useRef(still);
  const time = useCallback(() => Math.max(0, (clock.current.stopped ?? performance.now()) - clock.current.began) / 1000, []);
  const hold = useCallback((why: string, on: boolean) => setHolds((h) => (h.includes(why) === on ? h : on ? [...h, why] : h.filter((x) => x !== why))), []);
  const held = holds.length > 0;
  const now = useRef(at);
  now.current = at;

  const show = useCallback((act: Act) => {
    if (phase.current !== 'showing') return;
    const x = now.current, gone = time() * 1000;
    // Asking for the part that is already on its way changes nothing: the passage goes on from where it is.
    // (Asking again once it has landed replays it, and the camera glides out and back to the same place.)
    if (act === x.act && gone < 1000 * (x.from === x.act ? JUMP : passage(ACTS.indexOf(x.from), ACTS.indexOf(x.act)))) {
      setHolds((h) => h.filter((y) => y !== 'paused'));
      return;
    }
    const from = ACTS.indexOf(x.act), to = ACTS.indexOf(act);
    // To begin again is forwards, even though the last part stands after the first.
    const way = (act === x.act ? 0 : x.act === 'cast' && act === 'name' ? 1 : Math.sign(to - from)) as 1 | -1 | 0;
    // Everything still leaving is that much older; nothing is thrown off the stage early.
    let leaving = x.leaving.map((e) => ({ ...e, age: e.age + gone }));
    // A part called back while it is still leaving returns as itself, from as far out as it had got.
    const back = leaving.find((e) => e.act === act);
    if (back) leaving = leaving.filter((e) => e !== back);
    if (act !== x.act) {
      // A part that was on its way back in leaves from where it had got to, not from the start of its fade.
      const skip = x.back === null ? 0 : Math.max(0, Math.min(x.back, LEAVING - 50) - gone);
      leaving = [...leaving, { act: x.act, came: x.came, key: x.key, age: skip, skip, dir: x.dir, out: way }].slice(-3);
    }
    setAt({ act, from: x.act, came: back ? back.came : x.act, leaving, round: x.round + 1, key: back ? back.key : x.round + 1, way, back: back ? Math.min(back.age, LEAVING - 50) : null, dir: back ? back.dir : way, out: back ? back.out : way });
    // Asking for another part means wanting to see it move.
    setHolds((h) => h.filter((y) => y !== 'paused'));
  }, [time]);
  // A new part and its second zero arrive together: with the clock set back a picture earlier, the old part jumped to its start.
  useLayoutEffect(() => {
    const c = clock.current, t = performance.now();
    c.began = t;
    if (c.stopped !== null) c.stopped = t;
  }, [at.round]);
  const step = useCallback((by: number) => {
    const i = ACTS.indexOf(now.current.act), to = Math.min(ACTS.length - 1, Math.max(0, i + by));
    if (to !== i) show(ACTS[to]);
  }, [show]);

  // The clock stands still as long as anything holds it, and goes on from where it stood. A fresh start stops the
  // clock and holds it for loading, but ready() can clear that hold in the same batch, so held never renders true
  // and this would never run to start the clock again: time() would stand at zero for the whole film, the leaving
  // parts would never grow old enough to go, and they would pile up to four. The round changes on every fresh
  // start (and every part asked for), so it asks again here too.
  useEffect(() => {
    const c = clock.current;
    if (held && c.stopped === null) c.stopped = performance.now();
    else if (!held && c.stopped !== null) {
      c.began += performance.now() - c.stopped;
      c.stopped = null;
    }
  }, [held, at.round]);

  useEffect(() => {
    if (!open) {
      // Closing holds everything where it is under the fade; nothing moves on behind it.
      if (phase.current === 'showing') {
        phase.current = 'fading';
        hold('closing', true);
      }
      return undefined;
    }
    const fresh = phase.current === 'shut' || wasStill.current !== still;
    wasStill.current = still;
    phase.current = 'showing';
    if (fresh) {
      const t = performance.now();
      clock.current = { began: t, stopped: t };
      setAt((x) => ({ act: still ? 'cast' : 'name', from: still ? 'cast' : 'name', came: still ? 'cast' : 'name', leaving: [], round: x.round + 1, key: x.round + 1, way: 1, back: null, dir: 1, out: 1 }));
      setHolds(still ? [] : document.hidden ? ['loading', 'hidden'] : ['loading']);
    } else {
      // Opened again while it was fading out: the same part, the same moment, the fade turned around.
      hold('closing', false);
      if (!still) hold('hidden', document.hidden);
    }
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
  // What has finished leaving goes, by the film's clock: held, it waits; going on, only what is left of its fade.
  useEffect(() => {
    if (!open || held || !at.leaving.length) return undefined;
    const wait = Math.min(...at.leaving.map((e) => LEAVING - e.age)) - time() * 1000;
    const t = window.setTimeout(() => {
      const gone = time() * 1000;
      setAt((x) => ({ ...x, leaving: x.leaving.filter((e) => e.age + gone < LEAVING) }));
    }, Math.max(0, wait));
    return () => window.clearTimeout(t);
  }, [open, held, at.leaving, time]);

  const paused = holds.includes('paused');
  const closed = useCallback(() => {
    if (phase.current !== 'fading') return;
    phase.current = 'shut';
    setHolds([]);
  }, []);
  return useMemo(() => ({
    ...at,
    held,
    paused,
    time,
    show,
    step,
    again: () => show('name'),
    toggle: () => { if (phase.current === 'showing') hold('paused', !paused); },
    ready: () => hold('loading', false),
    closed,
  }), [at, held, paused, time, show, step, hold, closed]);
}
