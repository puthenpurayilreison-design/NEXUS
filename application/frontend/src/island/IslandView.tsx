import React, { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { isMotionDisabled } from '../utils/motion';
import { island } from './index';
import { Alert, Open, Peek, Ring, Small, useLastMinute, useShare } from './Face';
import { kindOf } from './kinds';
import { shape, Shape } from './Shape';
import { Motor, Spring } from './spring';

/**
 * The island. The engine says what to show; here the springs take the black body
 * from one size to the next. React draws only when the message changes, the
 * movement writes transforms by itself.
 *
 * Coming: a drop falls from the upper edge and opens. Going: the words go first, it
 * closes to a drop and slips back up. The second thing going on leaves the body
 * through a neck that gets thinner until it tears.
 *
 * How far a thing is runs as light along its edge. It leans to the hand, and pulled to a side (or with the wheel) it
 * goes to the next thing that goes on.
 */
type Mode = 'off' | 'small' | 'alert' | 'open';
const SMALL = 36;
const HIDDEN = -58;

export const IslandView: React.FC = () => {
  const view = useSyncExternalStore(island.subscribe, island.snapshot);
  const still = isMotionDisabled();
  const [open, setOpen] = useState(false);
  const [room, setRoom] = useState(300);
  const [on, setOn] = useState(false);
  const [hand, setHand] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const black = useRef<HTMLDivElement>(null);
  const edge = useRef<HTMLDivElement>(null);
  const words = useRef<HTMLDivElement>(null);
  const face = useRef<HTMLDivElement>(null);
  const hit = useRef<HTMLButtonElement>(null);
  const from = useRef<{ x: number; y: number } | null>(null);
  const pulled = useRef(false);
  const orbit = useRef<SVGSVGElement>(null);
  const side = useRef<HTMLDivElement>(null);
  const neck = useRef<SVGSVGElement>(null);
  const size = useRef({ w: SMALL, h: SMALL });
  const s = useRef({ y: new Spring(HIDDEN, 0.42, 0.72), w: new Spring(SMALL, 0.44, 0.74), h: new Spring(SMALL, 0.4, 0.76), r: new Spring(SMALL / 2, 0.4, 0.9), p: new Spring(1, 0.26, 0.6), q: new Spring(0, 0.5, 0.68), x: new Spring(0, 0.34, 0.62), shown: false });

  // Small has three sizes of its own. Nothing new for a while: only the ring and the number. Something
  // new, or a hand on it: the name, too. The last minute of a countdown, or a hand that stays: all of it.
  const [level, setLevel] = useState<'tiny' | 'small' | 'peek'>('small');
  const mode: Mode = view.mode === 'off' ? 'off' : open && view.mode === 'small' ? 'open' : view.mode;
  const modeNow = useRef<Mode>(mode);
  modeNow.current = mode;
  // Which of several things is in front: the engine says so, until the hand chooses another.
  const [front, setFront] = useState<string | null>(null);
  const [way, setWay] = useState(0);
  const lives = view.lives;
  const main = (view.mode === 'small' && lives.find((m) => m.id === front)) || view.main;
  // What was shown last stays written while it goes away.
  const kept = useRef(main);
  const news = `${main?.id}|${main?.title}|${main?.text?.split(',')[0] ?? ''}`;
  const lastMinute = useLastMinute(main?.live ? main.until : undefined, main?.span);
  useEffect(() => {
    if (view.mode !== 'small' || still) {
      setLevel('small');
      return undefined;
    }
    if (lastMinute) {
      setLevel('peek');
      return undefined;
    }
    if (hand) {
      setLevel((l) => (l === 'tiny' ? 'small' : l));
      const more = window.setTimeout(() => setLevel('peek'), 620);
      return () => window.clearTimeout(more);
    }
    setLevel('small');
    const less = window.setTimeout(() => setLevel('tiny'), 6500);
    return () => window.clearTimeout(less);
  }, [view.mode, news, hand, lastMinute, still]);
  if (main) kept.current = main;
  const sided = mode === 'small' ? lives.find((m) => m.id !== main?.id) ?? null : null;
  const share = useShare(main?.live ? main : null);
  const keptSide = useRef(sided);
  if (sided) keptSide.current = sided;

  const draw = useCallback(() => {
    const { y, w, h, r, p, q, x: lean } = s.current;
    if (!body.current) return;
    // Falling and rising stretch it a little, like a drop.
    const pull = Math.max(-0.1, Math.min(0.16, Math.abs(y.speed) / 5200));
    // It is a drop of something thick: what it gains in one direction it lacks for a moment in the other.
    const flow = Math.max(-0.07, Math.min(0.07, w.speed / 26000 - h.speed / 9000));
    body.current.style.transform = `translate3d(${lean.v.toFixed(2)}px,${y.v.toFixed(2)}px,0) scale(${(p.v * (1 - pull * 0.55 + flow * 0.35)).toFixed(4)},${(p.v * (1 + pull - flow)).toFixed(4)})`;
    const W = Math.max(8, w.v);
    const H = Math.max(8, h.v);
    const out = Math.max(0, q.v);
    const gap = 8 * out;
    const x = -(out * (SMALL + 8)) / 2;
    shape(black.current, x, W, H, r.v);
    shape(edge.current, x, W, H, r.v, 1);
    if (orbit.current) {
      const o = orbit.current, R = Math.min(r.v, W / 2, H / 2) - 1.5;
      o.style.transform = `translate3d(${(x - W / 2).toFixed(2)}px,0,0)`;
      for (const line of o.children) for (const [k, v] of [['width', W - 3], ['height', H - 3], ['rx', R]] as const) line.setAttribute(k, Math.max(1, v).toFixed(1));
    }
    // The words never leave the body: they are as small as it is.
    const fit = Math.min(1, W / size.current.w, H / size.current.h);
    if (words.current) words.current.style.transform = `translate3d(${x}px,0,0) scale(${fit.toFixed(4)})`;
    if (hit.current) hit.current.style.transform = `translate3d(${x}px,0,0)`;
    if (side.current && neck.current) {
      const at = x + W / 2 + gap - SMALL * (1 - Math.min(1, out));
      side.current.style.transform = `translate3d(${at.toFixed(2)}px,0,0) scale(${Math.min(1.08, 0.55 + out * 0.45).toFixed(4)})`;
      side.current.style.opacity = out < 0.03 ? '0' : '1';
      const thick = Math.max(0, 1 - out * 1.25);
      neck.current.style.transform = `translate3d(${(x + W / 2 - 14).toFixed(2)}px,0,0) scale(${((28 + gap) / 28).toFixed(4)},${thick.toFixed(4)})`;
      neck.current.style.opacity = out > 0.03 && thick > 0.02 ? '1' : '0';
    }
  }, []);
  const motor = useRef<Motor | null>(null);
  motor.current ??= new Motor(() => { const { y, w, h, r, p, q, x } = s.current; return [y, w, h, r, p, q, x]; }, draw);
  useEffect(() => () => motor.current?.stop(), []);

  /** Sends the body to the size of what is written in it. */
  const settle = useCallback((now: Mode) => {
    const t = s.current;
    const go = (): void => {
      if (still) { for (const k of ['y', 'w', 'h', 'r', 'p', 'q', 'x'] as const) t[k].jump(t[k].to); draw(); } else motor.current?.wake();
    };
    const { w, h } = size.current;
    if (now === 'off') {
      t.w.tune(0.3, 0.9).aim(SMALL);
      t.h.tune(0.3, 0.9).aim(SMALL);
      t.r.aim(SMALL / 2);
    } else {
      const grows = w * h > t.w.to * t.h.to;
      // It opens with a swing and closes calmly, as on a phone.
      // The longer the way, the more time it takes: a small change is quick, a large one has weight.
      const far = Math.min(0.13, (Math.abs(w - t.w.v) + Math.abs(h - t.h.v) * 2) / 3400);
      // Growing, the width leads and the height follows; closing, the other way round.
      t.w.tune((grows ? 0.4 : 0.42) + far, grows ? 0.68 : 0.8).aim(w);
      t.h.tune((grows ? 0.46 : 0.33) + far, grows ? 0.7 : 0.88).aim(h);
      t.r.aim(now === 'open' ? 32 : Math.min(30, h / 2));
    }
    go();
  }, [draw, still]);

  useLayoutEffect(() => {
    const t = s.current;
    if (mode === 'off') {
      if (!t.shown) return undefined;
      t.q.aim(0);
      settle('off');
      const lift = window.setTimeout(() => { t.shown = false; t.y.tune(0.34, 0.95).aim(HIDDEN); settle('off'); }, still ? 0 : 190);
      const gone = window.setTimeout(() => setOn(false), still ? 0 : 560);
      return () => { window.clearTimeout(lift); window.clearTimeout(gone); };
    }
    setOn(true);
    t.y.tune(0.42, 0.72).aim(0);
    if (t.shown) { settle(mode); return undefined; }
    // First the drop, then it opens.
    t.shown = true;
    if (still) { settle(mode); return undefined; }
    motor.current?.wake();
    const bloom = window.setTimeout(() => settle(modeNow.current), 130);
    return () => { window.clearTimeout(bloom); if (modeNow.current !== 'off') settle(modeNow.current); };
  }, [mode, settle, still]);

  // The size comes from the words themselves; it is read when they change, not while it moves.
  useLayoutEffect(() => {
    const el = face.current;
    if (!el) return undefined;
    const read = () => {
      const w = Math.ceil(el.offsetWidth);
      const h = Math.ceil(el.offsetHeight);
      if (!w || !h) return;
      size.current = { w, h };
      if (hit.current) { hit.current.style.width = `${w}px`; hit.current.style.height = `${h}px`; hit.current.style.marginLeft = `${-w / 2}px`; }
      if (s.current.shown && modeNow.current !== 'off' && Math.abs(s.current.y.v) < 30) settle(modeNow.current);
    };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [mode, main?.id, settle, on, level]);

  // A new line around the edge has no size until it is drawn, and at rest nothing draws.
  useLayoutEffect(draw, [draw, mode, main?.id]);
  useLayoutEffect(() => {
    s.current.q.tune(sided ? 0.5 : 0.32, sided ? 0.66 : 0.95).aim(sided ? 1 : 0);
    if (still) { s.current.q.jump(sided ? 1 : 0); draw(); } else if (s.current.shown) motor.current?.wake();
  }, [sided, draw, still]);

  // In the middle of the page where there is room, between the search and the buttons where there is not.
  useEffect(() => {
    const el = root.current?.parentElement;
    if (!el) return undefined;
    const place = () => {
      const bar = el.getBoundingClientRect();
      const a = el.querySelector('.nx-search')?.getBoundingClientRect().right ?? bar.left;
      const z = el.querySelector('.nx-bar-group')?.getBoundingClientRect().left ?? bar.right;
      const centre = bar.left + bar.width / 2;
      const at = Math.max(a + 20 + Math.min(150, (z - a) / 2 - 20), Math.min(centre, z - 170));
      root.current!.style.left = `${at - bar.left}px`;
      setRoom(Math.max(64, Math.min(300, 2 * Math.min(at - a, z - at) - 28)));
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(el);
    return () => ro.disconnect();
  }, [on]);

  useEffect(() => { if (view.mode === 'off' || !view.lives.length) setOpen(false); }, [view.mode, view.lives.length]);
  useEffect(() => {
    if (!open) return undefined;
    const away = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('pointerdown', away);
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('pointerdown', away); window.removeEventListener('keydown', key); };
  }, [open]);

  // When what is under the hand goes away, the browser never says that the hand has left.
  // So as long as it is here, every movement is looked at.
  useEffect(() => {
    if (!hand) return undefined;
    island.hold(true);
    const away = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setHand(false); };
    const out = () => setHand(false);
    window.addEventListener('pointermove', away, true);
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('blur', out);
    document.documentElement.addEventListener('pointerleave', out);
    return () => {
      window.removeEventListener('pointermove', away, true);
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('blur', out);
      document.documentElement.removeEventListener('pointerleave', out);
      island.hold(false);
      from.current = null;
      s.current.p.tune(0.36, 0.5).aim(1);
      s.current.x.tune(0.4, 0.55).aim(0);
      motor.current?.wake();
    };
  }, [hand]);
  useEffect(() => { if (view.mode === 'off') setHand(false); }, [view.mode]);

  const press = (by: number) => { if (still) return; s.current.p.tune(by < 1 ? 0.22 : 0.36, by < 1 ? 0.9 : 0.5).aim(by); motor.current?.wake(); };
  /** The next of the things that go on. */
  const next = (by: number) => {
    if (mode !== 'small' || lives.length < 2) return;
    const at = lives.findIndex((m) => m.id === main?.id);
    setWay(by);
    setFront(lives[(at + by + lives.length) % lives.length].id);
    if (!still) { s.current.x.speed = -by * 260; motor.current?.wake(); }
  };
  const lean = (e: React.PointerEvent) => {
    if (still || e.pointerType === 'touch' && !from.current) return;
    const box = hit.current?.getBoundingClientRect();
    if (!box) return;
    const d = from.current ? e.clientX - from.current.x : 0;
    if (Math.abs(d) > 9) pulled.current = true;
    // Pulled, it goes with the hand, harder and harder; else it only leans to it.
    s.current.x.tune(0.24, 0.8).aim(from.current ? Math.sign(d) * 46 * (1 - 1 / (1 + Math.abs(d) / 60)) : ((e.clientX - box.left) / box.width - 0.5) * 7);
    motor.current?.wake();
  };
  const wheeled = useRef(0);
  const m = main ?? kept.current;
  const b = sided ?? keptSide.current;
  if (!m) return <div ref={root} className="is-root" />;
  const faceKey = mode === 'open' ? 'open' : mode === 'alert' ? `a${m.id}` : `${level}${m.id}`;
  return (
    <div
      ref={root}
      className="is-root"
      data-on={on || undefined}
      data-mode={mode}
      data-level={mode === 'small' ? level : undefined}
      style={{ '--tint': kindOf(m.kind).tint[0] } as React.CSSProperties}
      data-testid="island-root"
      onPointerEnter={() => { setHand(true); if (mode === 'small') press(1.045); }}
      onPointerMove={lean}
      onWheel={(e) => { const by = e.deltaY || e.deltaX; if (Math.abs(by) < 8 || performance.now() - wheeled.current < 260) return; wheeled.current = performance.now(); next(by > 0 ? 1 : -1); }}
    >
      <span className="sr-only" role={view.mode === 'alert' && m.tone === 'bad' ? 'alert' : 'status'}>{view.mode === 'alert' ? `${m.title}. ${m.text ?? ''}` : ''}</span>
      <div ref={body} className="is-body" style={{ transform: `translate3d(0,${HIDDEN}px,0)` }}>
        <Shape ref={edge} className="is-edge" />
        <svg ref={neck} className="is-neck" width="28" height="36" viewBox="0 0 28 36" aria-hidden="true"><path d="M0 2C6 2 9 10 14 10S22 2 28 2V34C22 34 19 26 14 26S6 34 0 34Z" /></svg>
        <div ref={side} className="is-side">{b && mode !== 'alert' && mode !== 'open' && <Ring m={b} size={24} />}{view.lives.length > 2 && mode === 'small' && <em>{view.lives.length - 1}</em>}</div>
        <Shape ref={black} />
        {/* The light along the edge: as far as the thing is, or once around when it is done. */}
        <svg ref={orbit} className="is-orbit" data-way={mode === 'alert' ? (m.tone === 'good' ? 'done' : m.tone === 'bad' ? 'bad' : 'none') : mode === 'off' ? 'none' : share === null ? 'busy' : 'part'} style={{ '--share': share ?? 0 } as React.CSSProperties} aria-hidden="true">
          <rect x="1.5" y="1.5" pathLength={1} /><rect key={mode === 'alert' ? m.id : 'line'} x="1.5" y="1.5" pathLength={1} />
        </svg>
        <button
          ref={hit}
          type="button"
          className="nx-island"
          data-testid="live-island"
          aria-expanded={open}
          aria-label={view.mode === 'alert' ? `${m.title.replace(/[.!]$/, '')}. Put it away` : `Going on: ${m.title}`}
          tabIndex={mode === 'off' ? -1 : 0}
          onPointerDown={(e) => { from.current = { x: e.clientX, y: e.clientY }; pulled.current = false; e.currentTarget.setPointerCapture(e.pointerId); press(0.95); }}
          onPointerUp={(e) => {
            press(1);
            const d = from.current ? { x: e.clientX - from.current.x, y: from.current.y - e.clientY } : null;
            from.current = null;
            if (!d) return;
            s.current.x.tune(0.4, 0.55).aim(0);
            if (d.y > 14 && d.y > Math.abs(d.x)) island.dismiss();
            else if (Math.abs(d.x) > 32) next(d.x < 0 ? 1 : -1);
          }}
          onPointerCancel={() => { from.current = null; s.current.x.aim(0); press(1); }}
          onClick={() => {
            // It was pulled, not pressed.
            if (pulled.current) { pulled.current = false; return; }
            if (view.mode === 'alert') { m.open?.(); island.dismiss(m.id); } else setOpen((o) => !o);
          }}
        />
        <div ref={words} className="is-words">
          <AnimatePresence initial={false}>
            {mode !== 'off' && (
              <motion.div
                key={faceKey}
                ref={face}
                className="is-face"
                data-mode={mode}
                data-testid={mode === 'alert' ? 'nexus-toast' : undefined}
                initial={still ? false : { opacity: 0, scale: 0.72, x: way * 26, filter: 'blur(9px)' }}
                animate={{ opacity: 1, scale: 1, x: 0, filter: 'blur(0px)' }}
                exit={still ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, scale: 0.86, filter: 'blur(6px)', transition: { duration: 0.13 } }}
                transition={still ? { duration: 0 } : { type: 'spring', stiffness: 260, damping: 24, delay: 0.05, opacity: { duration: 0.24, delay: 0.06 }, filter: { duration: 0.3, delay: 0.05 } }}
              >
                {mode === 'open' ? <Open lives={view.lives} close={() => setOpen(false)} /> : mode === 'alert' ? <Alert m={m} waiting={view.waiting} done={() => island.dismiss(m.id)} /> : level === 'peek' && room > 190 ? <Peek m={m} /> : <Small m={m} room={room} tiny={level === 'tiny'} />}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
};
