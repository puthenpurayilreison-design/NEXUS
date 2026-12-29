/**
 * The clock of the credits. Words, planets and the progress bar all read this one: they start together, stop together
 * when the film is paused or the window is hidden, and go on from the same moment. It counts real time, so a computer
 * that draws fewer pictures shows the same film, not a longer one.
 *
 * A passage is never cut: asking for another part mid-flight keeps every part that is still leaving on the stage
 * (they hand over in a stack, oldest first), and asking again for a part that is still leaving brings that very
 * section back instead of mounting a fresh one. A part goes when its section says that its fade is over (`gone`),
 * not when the clock says so: on a slow computer the fade begins later than the clock. Closing only holds the clock while the picture fades; opening
 * again before the fade is done goes on from the same moment, opening after it starts the film anew.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { JUMP, passage } from './creditsShape';

export const ACTS = ['name', 'pair', 'assistants', 'cast'] as const;
export type Act = (typeof ACTS)[number];
/** How long each part stays, in milliseconds; the last one stays for good. */
export const LASTS: Record<Act, number> = { name: 6200, pair: 8500, assistants: 9000, cast: 0 };
/** What leaves says when it is gone (its fading takes 900 ms, see credits.css); after this it goes even if it never said it. */
const LOST = 4000;
/** The opening waits for the 3D this long at most, then begins with the standing picture. */
const PATIENCE = 2600;

/** A part on its way out. `age` is for how long, in film time. */
export interface Leaving {
  act: Act;
  /** the part it was reached from: when its words light up depends on that */
  came: Act;
  /** the key its section was mounted with, so it can be brought back as itself */
  key: number;
  age: number;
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
  /** the present part was called back while it was still leaving */
  back: boolean;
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
  back: boolean;
  dir: number;
  out: number;
  /** the fade of a part is over: it leaves the stage */
  gone: (key: number) => void;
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
  const [at, setAt] = useState<At>({ act: 'name', from: 'name', came: 'name', leaving: [], round: 0, key: 0, way: 1, back: false, dir: 1, out: 1 });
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
    // A part called back while it is still leaving returns as itself; its section goes on from as far out as it had got.
    const back = leaving.find((e) => e.act === act);
    if (back) leaving = leaving.filter((e) => e !== back);
    if (act !== x.act) leaving = [...leaving, { act: x.act, came: x.came, key: x.key, age: 0, dir: x.dir, out: way }].slice(-3);
    setAt({ act, from: x.act, came: back ? back.came : x.act, leaving, round: x.round + 1, key: back ? back.key : x.round + 1, way, back: Boolean(back), dir: back ? back.dir : way, out: back ? back.out : way });
    // Asking for another part means wanting to see it move.
    setHolds((h) => h.filter((y) => y !== 'paused'));
  }, [time]);
  // A new part and its second zero arrive together: with the clock set back a picture earlier, the old part jumped to its start.
  useLayoutEffect(() => {
    clock.current.began = clock.current.stopped = performance.now();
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
  // It goes on with the next picture, as the animations of the words do: on a slow computer that is half a second
  // later, and the flight began with a jump.
  useLayoutEffect(() => {
    const c = clock.current;
    if (held) {
      if (c.stopped === null) c.stopped = performance.now();
      return undefined;
    }
    const frame = requestAnimationFrame((t) => {
      if (c.stopped === null) return;
      c.began += t - c.stopped;
      c.stopped = null;
    });
    return () => cancelAnimationFrame(frame);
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
      setAt((x) => ({ act: still ? 'cast' : 'name', from: still ? 'cast' : 'name', came: still ? 'cast' : 'name', leaving: [], round: x.round + 1, key: x.round + 1, way: 1, back: false, dir: 1, out: 1 }));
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
    let t = 0;
    const look = () => {
      const left = ms - time() * 1000, next = ACTS[ACTS.indexOf(at.act) + 1];
      if (left > 4) t = window.setTimeout(look, left);
      else if (next) show(next);
    };
    look();
    return () => window.clearTimeout(t);
  }, [open, still, held, at.act, at.round, show, time]);
  const gone = useCallback((key: number) => setAt((x) => (x.leaving.some((e) => e.key === key) ? { ...x, leaving: x.leaving.filter((e) => e.key !== key) } : x)), []);
  // One that never says that it is gone (its section could not be drawn) does not stay for ever.
  useEffect(() => {
    if (!open || held || !at.leaving.length) return undefined;
    const t = window.setTimeout(() => {
      const past = time() * 1000;
      setAt((x) => ({ ...x, leaving: x.leaving.filter((e) => e.age + past < LOST) }));
    }, Math.max(0, Math.min(...at.leaving.map((e) => LOST - e.age)) - time() * 1000));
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
    gone,
    held,
    paused,
    time,
    show,
    step,
    again: () => show('name'),
    toggle: () => { if (phase.current === 'showing') hold('paused', !paused); },
    ready: () => hold('loading', false),
    closed,
  }), [at, gone, held, paused, time, show, step, hold, closed]);
}
