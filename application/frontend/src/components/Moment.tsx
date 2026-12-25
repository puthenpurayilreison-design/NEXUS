/**
 * The moment when something ends: a small stage at the bottom of the window shows the file itself and what
 * was done to it, in depth; a spark, a check, and it is drawn up into the island, which swallows it. For a countdown that arrives, the whole window.
 * It never takes a click, never lasts longer than it is worth, and several at once become one.
 */
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { onFinish, type BigFinish, type Finish } from '../utils/finish';
import { isMotionDisabled } from '../utils/motion';
import { fireworks, sparks } from '../utils/sparks';
import { MomentScene } from './MomentScenes';
import { GlassButton } from './GlassUI';
import '../styles/moment.css';

/** When it is done, when it leaves, when it is gone. */
const HIT = 1020, LEAVE = 2650, GONE = 3080, BIG = 6200;
const WORDS: Partial<Record<Finish['kind'], string>> = { video: 'videos and sounds are here', download: 'downloads are here', convert: 'files converted', compress: 'files made smaller', pdf: 'PDFs are ready', send: 'links are ready' };

export const Moments: React.FC = () => {
  const [now, setNow] = useState<(Finish & { n: number }) | null>(null), [big, setBig] = useState<BigFinish | null>(null);
  const queue = useRef<Finish[]>([]), playing = useRef(false), count = useRef(0);
  useEffect(() => {
    let timer = 0;
    const play = () => {
      const l = queue.current;
      if (playing.current || !l.length || document.hidden) return;
      // Three or more waiting are one thing to look at, not three.
      const same = l.every((f) => f.kind === l[0].kind) ? WORDS[l[0].kind] : undefined;
      const f: Finish = l.length > 1 && (l.length > 2 || same) ? { kind: same ? l[0].kind : 'many', title: `${l.length} ${same ?? 'things are finished'}`, from: l[0].from, to: l[0].to, share: l[0].share } : l[0];
      queue.current = f === l[0] ? l.slice(1) : [];
      playing.current = true;
      count.current += 1;
      setNow({ ...f, n: count.current });
      timer = window.setTimeout(() => {
        playing.current = false;
        setNow(null);
        play();
      }, GONE);
    };
    // A breath first: things that end together are told together.
    let wait = 0;
    const off = onFinish(
      (f) => {
        if (isMotionDisabled()) return;
        queue.current = [...queue.current, f].slice(-20);
        window.clearTimeout(wait);
        wait = window.setTimeout(play, 220);
      },
      (f) => !isMotionDisabled() && setBig(f)
    );
    document.addEventListener('visibilitychange', play);
    return () => {
      off();
      window.clearTimeout(timer);
      window.clearTimeout(wait);
      document.removeEventListener('visibilitychange', play);
    };
  }, []);
  return createPortal(
    <>
      {now && !big && <Small key={now.n} f={now} />}
      {big && <Big key={big.title} f={big} onEnd={() => setBig(null)} />}
    </>,
    document.body
  );
};

const Small: React.FC<{ f: Finish }> = ({ f }) => {
  const canvas = useRef<HTMLCanvasElement>(null), root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let stop = () => {};
    const css = root.current ? getComputedStyle(root.current) : null;
    const hit = window.setTimeout(() => { stop = sparks(canvas.current, [css?.getPropertyValue('--m1').trim() || '#7cc7ff', css?.getPropertyValue('--m2').trim() || '#ffffff', '#ffffff']); }, HIT);
    const leave = window.setTimeout(() => {
      // To where the island is, wherever it is now.
      const el = root.current, isle = document.querySelector('.nx-island')?.getBoundingClientRect(), r = el?.getBoundingClientRect();
      if (!el || !r) return;
      const x = isle ? isle.left + isle.width / 2 : innerWidth / 2, y = isle ? isle.top + isle.height / 2 : 24;
      el.style.setProperty('--fx', `${x - (r.left + r.width / 2)}px`);
      el.style.setProperty('--fy', `${y - (r.top + 100)}px`);
      el.dataset.leave = '';
      // t-end-gulp: the island takes it.
      document.querySelector('.nx-island')?.animate([{ scale: 1 }, { scale: '1.09 0.9', offset: 0.35 }, { scale: '0.97 1.05', offset: 0.66 }, { scale: 1 }], { duration: 420, delay: 330, easing: 'ease-out', id: 't-end-gulp' });
    }, LEAVE);
    return () => {
      window.clearTimeout(hit);
      window.clearTimeout(leave);
      stop();
    };
  }, []);
  return (
    <div className="mo" data-kind={f.kind} data-site={f.kind === 'video' ? f.site ?? 'other' : undefined} ref={root} data-testid="moment" aria-hidden="true">
      <div className="mo-fly">
        <canvas ref={canvas} />
        <i className="mo-wave" /><i className="mo-wave mo-wave-2" />
        <div className="mo-stage">
          <MomentScene f={f} />
          <span className="mo-check"><svg viewBox="0 0 24 24"><path d="M5.5 12.6 10 17l8.6-9.4" pathLength="1" /></svg></span>
        </div>
      </div>
      <p><strong>{f.title}</strong>{f.text && <small>{f.text}</small>}</p>
    </div>
  );
};

const Big: React.FC<{ f: BigFinish; onEnd: () => void }> = ({ f, onEnd }) => {
  const canvas = useRef<HTMLCanvasElement>(null), end = useRef(onEnd);
  end.current = onEnd;
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    const start = window.setTimeout(() => { stop = fireworks(canvas.current); }, 500);
    let stop = () => {};
    const out = window.setTimeout(() => setLeaving(true), BIG);
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setLeaving(true);
    window.addEventListener('keydown', key);
    return () => {
      window.clearTimeout(start);
      window.clearTimeout(out);
      window.removeEventListener('keydown', key);
      stop();
    };
  }, []);
  useEffect(() => {
    if (!leaving) return undefined;
    const t = window.setTimeout(() => end.current(), 420);
    return () => window.clearTimeout(t);
  }, [leaving]);
  return (
    <div className="mo-big" data-leave={leaving || undefined} data-testid="moment-big" role="status" onClick={() => setLeaving(true)}>
      <canvas ref={canvas} aria-hidden="true" />
      <div>
        <span className="mo-zero" aria-hidden="true"><svg viewBox="0 0 132 132"><circle cx="66" cy="66" r="60" /><circle cx="66" cy="66" r="60" pathLength="1" /></svg><b><i>3</i><i>2</i><i>1</i><i>0</i></b></span>
        <h2>{f.title.split(/(\s+)/).map((w, i) => (/\s/.test(w) ? ' ' : <span key={i} style={{ '--i': i / 2 } as React.CSSProperties}>{w}</span>))}</h2>
        <p>{f.text}</p>
        {f.open && <GlassButton variant="secondary" onClick={() => { f.open?.(); setLeaving(true); }} testId="moment-open">Open</GlassButton>}
      </div>
    </div>
  );
};
