/**
 * The clock of the credits. Words, planets and the progress bar all read this one: they start together, stop together
 * when the film is paused or the window is hidden, and go on from the same moment. It counts real time, so a computer
 * that draws fewer pictures shows the same film, not a longer one.
 *
 * A passage is never cut: asking for another part mid-flight keeps every part that is still leaving on the stage
 * (they hand over in a stack, oldest first), and asking again for a part that is still leaving brings that very
 * section back instead of mounting a fresh one. Closing only holds the clock while the picture fades; opening
 * again before the fade is done goes on from the same moment, opening after it starts the film anew.
 *
 * It is one flight, not four scenes with cuts between them. Each passage has one gesture, defined once below as
 * signal instants (stable fractions of the passage): the camera in tool3d/cosmos.ts and the words (transform and
 * opacity only) both read the same signals off this same clock, so a name lights at the moment the light touches
 * its world and nothing flashes, blacks out or jumps. Going back retraces the same gesture in reverse.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

export const ACTS = ['name', 'pair', 'assistants', 'cast'] as const;
export type Act = (typeof ACTS)[number];
/** How long each part stays, in milliseconds; the last one stays for good. */
export const LASTS: Record<Act, number> = { name: 6200, pair: 7000, assistants: 7000, cast: 0 };
/** What leaves is gone after this (its fading takes 900 of it, see credits.css). */
export const LEAVING = 950;
/** How long the camera is on its way between parts, in milliseconds: the LONG of tool3d/cosmos.ts. One number, here. */
export const PASSAGE = 2600;
/** The opening waits for the 3D this long at most, then begins with the standing picture. */
const PATIENCE = 2600;

/* ---- the one flight: what each passage does, and the instants it does it at ---- */

/**
 * The gesture of a passage. Forwards: `slingshot` (name to pair: the camera swings past the star and the ribbon of
 * light it carries touches three dark worlds in turn, Arena, Claude and Muse, lighting each as it touches it),
 * `eclipse` (pair to assistants: the lit worlds line up, the camera threads the line of light on their rim, and
 * the endless trail they drew opens into the giant's ring), `dissolve` (assistants to cast: the moons draw away
 * pulling the ring's dust with them, and the ring melts and widens into the soft arms of the galaxy). `home` is
 * cast back to name (the galaxy falls together into the star), `jump` a part asked for across another one,
 * `replay` the part on stage asked for again once it has landed, `still` no passage at all (an opening, or motion
 * off). Backwards passages are the same gesture retraced: the worlds go dark in the reverse order, the ring
 * closes back into the trail, the galaxy gathers back into the ring.
 */
export type FlightKind = 'slingshot' | 'eclipse' | 'dissolve' | 'home' | 'jump' | 'replay' | 'still';

/**
 * The signal instants of the three gestures, as fractions of PASSAGE. These are the contract between the camera
 * and the words: cosmos.ts moves the worlds and the light to them, the words start their transform/opacity
 * animations at them (`flightVars` hands them over in milliseconds), and neither side invents its own timing.
 * A signal is when a thing is touched or reached, not when it starts moving: an ignition then takes the next
 * 0.16 of the passage to come fully alight, so the last world (0.62) is lit before the camera lands.
 * The ignite, eclipse-flare and merge instants are cosmos.ts's own (COSMOS_SIGNALS there), copied here so the
 * words land on the light itself; if A moves one, it moves in both places or the flight splits in two.
 */
export const FLIGHT_SIGNALS = {
  /** `approach`: closest to the star, the swing of the slingshot; `ignite`: the light touches Arena, Claude, Muse. */
  slingshot: { approach: 0.22, ignite: [0.38, 0.53, 0.68] },
  /** `align`: the three worlds stand in one line; `thread`: the camera is in the line of light; `ring`: it opens;
   *  `flare`: all three flare together as the camera leaves them (cosmos.ts COSMOS_SIGNALS.eclipse). */
  eclipse: { align: 0.38, thread: 0.55, ring: [0.55, 0.92], flare: 0.78 },
  /** `pull`: the moons begin to draw the dust away; `merge`: the dust is halfway into the galaxy's arms
   *  (COSMOS_SIGNALS.merge, the middle of `melt`); then it widens and softens and settles. */
  dissolve: { pull: 0.2, melt: [0.2, 0.9], merge: 0.55, widen: [0.2, 1], soften: [0.35, 1] },
} as const;

/** One passage, resolved for the way it is actually being flown. */
export interface Flight {
  from: Act;
  to: Act;
  kind: FlightKind;
  /** 1 forwards, -1 back, 0 where it stands (replay, still) */
  way: 1 | -1 | 0;
  /**
   * The signal instants in the order they happen on this flight, as fractions of PASSAGE: the three ignitions for
   * a slingshot (reverse order going back), align/thread/flare for an eclipse, pull/merge/melt-end for a
   * dissolve, the collapse of the galaxy for home. Empty when still.
   */
  signals: readonly number[];
}

/** How far each beat of the flight has got, 0 to 1, at one moment of it. Every value only ever moves one way. */
export interface FlightBeats {
  /** how far the passage itself has got */
  k: number;
  /** the three worlds of the pair, dark to lit, in the order Arena, Claude, Muse */
  ignite: readonly [number, number, number];
  /** the worlds lined up in eclipse */
  align: number;
  /** the ring open and present (it is 0 again once it has dissolved into the galaxy) */
  ring: number;
  /** the ring melted into the galaxy */
  dissolve: number;
  /** the galaxy spread wide */
  widen: number;
  /** the galaxy soft and calm (scale and opacity, never blur, so Gold stays Gold) */
  soften: number;
  /** the swell of the passage itself, 0 at both ends and 1 in the middle: what words and camera ride on */
  swell: number;
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (a: number, b: number, x: number) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** What the beats stand at while a part is simply on stage, so a jump or a homecoming has somewhere to go from. */
const REST: Record<Act, Omit<FlightBeats, 'k' | 'swell'>> = {
  name: { ignite: [0, 0, 0], align: 0, ring: 0, dissolve: 0, widen: 0, soften: 0 },
  pair: { ignite: [1, 1, 1], align: 0, ring: 0, dissolve: 0, widen: 0, soften: 0 },
  assistants: { ignite: [1, 1, 1], align: 1, ring: 1, dissolve: 0, widen: 0, soften: 0 },
  cast: { ignite: [1, 1, 1], align: 1, ring: 0, dissolve: 1, widen: 1, soften: 1 },
};

const KIND: Record<string, FlightKind> = { 'name>pair': 'slingshot', 'pair>assistants': 'eclipse', 'assistants>cast': 'dissolve' };
const FORWARD_SIGNALS: Record<string, readonly number[]> = {
  slingshot: FLIGHT_SIGNALS.slingshot.ignite,
  eclipse: [FLIGHT_SIGNALS.eclipse.align, FLIGHT_SIGNALS.eclipse.thread, FLIGHT_SIGNALS.eclipse.flare],
  dissolve: [FLIGHT_SIGNALS.dissolve.pull, FLIGHT_SIGNALS.dissolve.merge, FLIGHT_SIGNALS.dissolve.melt[1]],
  home: [0.25, 0.55, 0.85],
  jump: [0.5],
  replay: [0.35, 0.55, 0.75],
};

/** The passage from one part to another, with its signals already turned around if it is being flown back. */
export function flightFor(from: Act, to: Act): Flight {
  if (from === to) return { from, to, kind: 'replay', way: 0, signals: FORWARD_SIGNALS.replay };
  if (from === 'cast' && to === 'name') return { from, to, kind: 'home', way: 1, signals: FORWARD_SIGNALS.home };
  const [lo, hi] = ACTS.indexOf(from) < ACTS.indexOf(to) ? [from, to] : [to, from];
  const kind = KIND[`${lo}>${hi}`];
  if (!kind) return { from, to, kind: 'jump', way: ACTS.indexOf(to) > ACTS.indexOf(from) ? 1 : -1, signals: FORWARD_SIGNALS.jump };
  const way = from === lo ? 1 : -1;
  const signals = FORWARD_SIGNALS[kind];
  return { from, to, kind, way, signals: way > 0 ? signals : [...signals].reverse().map((s) => 1 - s) };
}

/** The flight standing still at a part: an opening, and the whole film with motion off. */
export const stillFlight = (act: Act): Flight => ({ from: act, to: act, kind: 'still', way: 0, signals: [] });

/**
 * The beats at `seconds` into a passage (the film's own clock: `Film.time()`). Pure: the same second always gives
 * the same picture, held or hidden time does not advance it, and flying back gives exactly the forwards picture
 * retraced. A passage pressed short is a new flight from wherever the camera stands; whoever draws it blends
 * what is on screen into the new flight, as cosmos.ts already does with its lights and veils, so nothing pops.
 */
export function flightAt(flight: Flight, seconds: number): FlightBeats {
  if (flight.kind === 'still') return { ...REST[flight.to], k: 1, swell: 0 };
  const k = clamp01((seconds * 1000) / PASSAGE);
  const swell = Math.sin(k * Math.PI) ** 2;
  if (flight.kind === 'slingshot' || flight.kind === 'eclipse' || flight.kind === 'dissolve') {
    // One forwards picture, read backwards when the passage is flown back.
    const e = flight.way < 0 ? 1 - k : k;
    const s = FLIGHT_SIGNALS;
    if (flight.kind === 'slingshot') {
      const ignite = s.slingshot.ignite.map((at) => smooth(at, at + 0.16, e)) as [number, number, number];
      return { k, swell, ignite, align: 0, ring: 0, dissolve: 0, widen: 0, soften: 0 };
    }
    if (flight.kind === 'eclipse') {
      return { k, swell, ignite: [1, 1, 1], align: smooth(0.12, s.eclipse.align, e), ring: smooth(s.eclipse.ring[0], s.eclipse.ring[1], e), dissolve: 0, widen: 0, soften: 0 };
    }
    const dissolve = smooth(s.dissolve.melt[0], s.dissolve.melt[1], e);
    return { k, swell, ignite: [1, 1, 1], align: 1, ring: 1 - dissolve, dissolve, widen: smooth(s.dissolve.widen[0], s.dissolve.widen[1], e), soften: smooth(s.dissolve.soften[0], s.dissolve.soften[1], e) };
  }
  // Home, a jump, a replay: from where the beats stand to where they will stand, over the middle of the passage.
  const a = REST[flight.from], b = REST[flight.to], t = smooth(0.2, 0.8, k);
  return {
    k, swell,
    ignite: [mix(a.ignite[0], b.ignite[0], t), mix(a.ignite[1], b.ignite[1], t), mix(a.ignite[2], b.ignite[2], t)],
    align: mix(a.align, b.align, t), ring: mix(a.ring, b.ring, t), dissolve: mix(a.dissolve, b.dissolve, t),
    widen: mix(a.widen, b.widen, t), soften: mix(a.soften, b.soften, t),
  };
}

/**
 * The same signals as CSS variables in milliseconds, for the words: set them on a section and its animations
 * (transform and opacity only) start at the instants the light does what it does. They are counted from the
 * section's own round, which is the film's clock, and `data-held` already pauses them with everything else.
 * `--signal-1..3` are this flight's signals in travel order; the named ones keep their meaning going back
 * (mirrored), and are the passage's end when the gesture has no such beat. Still: every signal is 0, so words
 * with motion off simply stand there.
 */
export function flightVars(flight: Flight): Record<string, string> {
  const ms = (f: number) => `${Math.round(f * PASSAGE)}ms`;
  const at = (f: number) => ms(flight.kind === 'still' ? 0 : flight.way < 0 ? 1 - f : f);
  const s = FLIGHT_SIGNALS;
  return {
    '--passage': ms(1),
    '--signal-1': ms(flight.signals[0] ?? 0),
    '--signal-2': ms(flight.signals[1] ?? flight.signals[0] ?? 0),
    '--signal-3': ms(flight.signals[2] ?? flight.signals[flight.signals.length - 1] ?? 0),
    '--approach': at(s.slingshot.approach),
    '--ignite-1': at(s.slingshot.ignite[0]),
    '--ignite-2': at(s.slingshot.ignite[1]),
    '--ignite-3': at(s.slingshot.ignite[2]),
    '--align': at(s.eclipse.align),
    '--thread': at(s.eclipse.thread),
    '--ring': at(s.eclipse.ring[0]),
    '--flare': at(s.eclipse.flare),
    '--pull': at(s.dissolve.pull),
    '--melt': at(s.dissolve.melt[0]),
    '--merge': at(s.dissolve.merge),
    '--widen': at(s.dissolve.widen[0]),
    '--soften': at(s.dissolve.soften[0]),
  };
}

/** A part on its way out. `age` is how far its leaving has got, in film time; `skip` where in its fade it began. */
export interface Leaving {
  act: Act;
  /** the key its section was mounted with, so it can be brought back as itself */
  key: number;
  age: number;
  skip: number;
  /** the way it arrived, kept so its entrances never flip mid-flight */
  dir: number;
  /** the way it is leaving */
  out: number;
  /** the passage it is leaving in, kept as it was when it began: a later press does not rewrite its exit */
  flight: Flight;
  /** the passage that brought it in, kept so its words keep the signals they began with while it leaves */
  arrived: Flight;
}

interface At {
  act: Act;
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
  /** the part this one was flown in from (itself, at an opening) */
  from: Act;
  /** the passage that brought it here: the camera and the words read their signals from this */
  flight: Flight;
}

export interface Film {
  act: Act;
  /** the parts that are on their way out, oldest first, while the next one comes in */
  leaving: readonly Leaving[];
  round: number;
  key: number;
  way: 1 | -1 | 0;
  back: number | null;
  dir: number;
  out: number;
  from: Act;
  flight: Flight;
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
  const [at, setAt] = useState<At>({ act: 'name', leaving: [], round: 0, key: 0, way: 1, back: null, dir: 1, out: 1, from: 'name', flight: stillFlight('name') });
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
    if (act === x.act && gone < PASSAGE) {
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
    const flight = flightFor(x.act, act);
    if (act !== x.act) {
      // A part that was on its way back in leaves from where it had got to, not from the start of its fade.
      const skip = x.back === null ? 0 : Math.max(0, Math.min(x.back, LEAVING - 50) - gone);
      leaving = [...leaving, { act: x.act, key: x.key, age: skip, skip, dir: x.dir, out: way, flight, arrived: x.flight }].slice(-3);
    }
    setAt({ act, leaving, round: x.round + 1, key: back ? back.key : x.round + 1, way, back: back ? Math.min(back.age, LEAVING - 50) : null, dir: back ? back.dir : way, out: back ? back.out : way, from: x.act, flight });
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
      setAt((x) => { const act = still ? 'cast' : 'name'; return { act, leaving: [], round: x.round + 1, key: x.round + 1, way: 1, back: null, dir: 1, out: 1, from: act, flight: stillFlight(act) }; });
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
