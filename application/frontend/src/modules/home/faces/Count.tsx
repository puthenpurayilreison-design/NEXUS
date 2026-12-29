/** The three widgets of NX COUNT for Home, each in the sizes it can have. */
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { CalendarHeart } from 'lucide-react';
import { Bits } from '../../../components/Bits';
import { handOff } from '../../../utils/handoff';
import { isMotionDisabled } from '../../../utils/motion';
import { Clock } from '../../count/Clock';
import { ICONS } from '../../count/icons';
import { dayText, everySecond, labelOf, left, pictureOf, turnText, type Count } from '../../count/model';
import { partOf, Scene } from '../../count/Scene';
import { comingOf } from '../coming';
import { useShelf } from '../store';
import { words, type FaceProps } from './parts';

export type Size = 'small' | 'medium' | 'large';
/** How much there is room for: a square, a line, or four squares. */
export const sizeOf = (w: number, h: number): Size => (w >= 4 && h >= 14 ? 'large' : w < 3 ? 'small' : 'medium');
interface Shown { counts: Count[]; dir: string; size: Size; pick: string | null; rows: number; onOpen?: (c: Count) => void }

const Empty: React.FC = () => (
  <div className="hw-empty"><CalendarHeart size={26} /><strong>Nothing to wait for</strong><small>Make a countdown in NX COUNT</small></div>
);
const chosen = (counts: Count[], pick: string | null): Count | undefined => (pick ? counts.find((c) => c.id === pick) : undefined) ?? comingOf(counts)[0];

/** Smart: the nearest one by itself. The wheel, or a swipe, goes on to the ones after it, and it comes back. */
const Next: React.FC<Shown> = ({ counts, dir, size, pick }) => {
  const all = useMemo(() => (pick ? counts.filter((c) => c.id === pick) : []).concat(pick && counts.some((c) => c.id === pick) ? [] : comingOf(counts).slice(0, 6)), [counts, pick]);
  const [at, setAt] = useState(0), [way, setWay] = useState(1);
  const box = useRef<HTMLDivElement>(null), rest = useRef(0), still = isMotionDisabled();
  const n = all.length;
  useEffect(() => {
    const el = box.current;
    if (!el || n < 2) return undefined;
    let back = 0;
    const wheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) < 4 || (e.deltaY > 0 ? atRef.current >= n - 1 : atRef.current <= 0)) return;
      e.preventDefault();
      if (Date.now() - rest.current < 320) return;
      rest.current = Date.now();
      setWay(Math.sign(e.deltaY));
      setAt((x) => Math.max(0, Math.min(n - 1, x + Math.sign(e.deltaY))));
      window.clearTimeout(back);
      back = window.setTimeout(() => (setWay(-1), setAt(0)), 20_000);
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => {
      window.clearTimeout(back);
      el.removeEventListener('wheel', wheel);
    };
  }, [n]);
  const c = all[Math.min(at, n - 1)];
  const atRef = useRef(at);
  atRef.current = Math.min(at, n - 1);
  if (!c) return <Empty />;
  const Icon = ICONS[c.category];
  return (
    <div className="hw-next" ref={box}>
      <AnimatePresence initial={false} custom={way}>
        <motion.div
          key={c.id}
          className="hw-face"
          data-cat={c.category}
          data-look={c.look || undefined}
          data-hw-count={c.id}
          custom={way}
          variants={{ in: (w: number) => ({ y: `${w * 100}%` }), on: { y: '0%' }, out: (w: number) => ({ y: `${w * -34}%`, opacity: 0.3 }) }}
          initial={still ? false : 'in'}
          animate="on"
          exit={still ? undefined : 'out'}
          transition={still ? { duration: 0 } : { type: 'spring', stiffness: 260, damping: 31 }}
        >
          <Scene c={c} dir={dir} large={size === 'large'} mid />
          <div className="hw-text">
            <p><Icon size={13} /> {at === 0 && !pick ? 'Next up' : labelOf(c.category)}</p>
            <h3>{c.title}</h3>
            {size !== 'small' && <Bits as="small" of={[...dayText(c).split(' · '), turnText(c), c.place]} />}
            <Clock c={c} />
          </div>
        </motion.div>
      </AnimatePresence>
      {n > 1 && <span className="hw-dots" aria-hidden="true">{all.map((x, i) => <i key={x.id} data-on={i === atRef.current || undefined} />)}</span>}
    </div>
  );
};

const RING = 2 * Math.PI * 43;
const Ring: React.FC<Shown> = ({ counts, size, pick }) => {
  const c = chosen(counts, pick), arc = useRef<SVGCircleElement>(null), text = useRef<HTMLElement>(null), unit = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (!c) return undefined;
    return everySecond((now) => {
      const l = left(c.target_ms, now), here = now >= c.target_ms;
      const [v, u] = here ? ['Now', ''] : l.d ? [String(l.d), l.d === 1 ? 'day' : 'days'] : l.h ? [`${l.h}:${String(l.m).padStart(2, '0')}`, 'hours'] : [`${l.m}:${String(l.s).padStart(2, '0')}`, 'minutes'];
      if (text.current && text.current.textContent !== v) text.current.textContent = v;
      if (unit.current && unit.current.textContent !== u) unit.current.textContent = u;
      // The last hour has a ring of its own: it can be seen going down.
      const part = here ? 1 : l.d || l.h ? partOf(c, now) : 1 - (c.target_ms - now) / 3_600_000;
      arc.current?.style.setProperty('stroke-dashoffset', String(RING * (1 - part)));
    });
  }, [c?.id, c?.target_ms, c?.since_ms]);
  if (!c) return <Empty />;
  const Icon = ICONS[c.category];
  return (
    <div className="hw-ring" data-cat={c.category} data-look={c.look || undefined} data-hw-count={c.id}>
      <div>
        <svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="43" /><circle ref={arc} cx="50" cy="50" r="43" style={{ strokeDasharray: RING, strokeDashoffset: RING }} /></svg>
        <span><b ref={text} /><small ref={unit} /></span>
      </div>
      <p><Icon size={14} /><strong>{c.title}</strong>{size !== 'small' && <Bits as="small" of={dayText(c).split(' · ')} />}{size !== 'small' && (turnText(c) || c.place) && <Bits as="small" extra of={[turnText(c), c.place]} />}</p>
    </div>
  );
};

const List: React.FC<Shown> = ({ counts, dir, rows, onOpen }) => {
  // As many as fit: a line is a little under two and a half rows high.
  const [, again] = useState(0), titled = rows >= 11, list = comingOf(counts).slice(0, Math.max(1, Math.floor((rows - (titled ? 2.2 : 0.5)) / 2.45)));
  useEffect(() => {
    const t = window.setInterval(() => again((n) => n + 1), 30_000);
    return () => window.clearInterval(t);
  }, []);
  if (!list.length) return <Empty />;
  return (
    <div className="hw-list">
      {titled && <h3>Coming up</h3>}
      <ul>
        {list.map((c) => {
          const Icon = ICONS[c.category], l = left(c.target_ms, Date.now()), here = c.target_ms <= Date.now();
          const picture = pictureOf(dir, c.image ?? (c.category === 'movie' ? c.film?.poster ?? c.film?.backdrop : null));
          return (
            <li key={c.id} data-cat={c.category} data-look={c.look || undefined} data-hw-count={c.id}>
              <button type="button" tabIndex={onOpen ? 0 : -1} onClick={(e) => { if (!onOpen) return; e.stopPropagation(); onOpen(c); }}>
                <i className="nc-dot">{picture ? <img src={picture} alt="" draggable={false} onError={(e) => (e.currentTarget.style.display = 'none')} /> : <Icon size={17} />}</i>
                <span><strong>{c.title}</strong><small>{dayText(c)}</small></span>
                <b>{here ? 'Now' : l.d ? l.d : `${l.h}:${String(l.m).padStart(2, '0')}`}<small>{here ? '' : l.d === 1 ? 'day' : l.d ? 'days' : 'hours'}</small></b>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
};

/** Opens the countdown itself, large, in NX COUNT. */
const useOpen = (p: FaceProps) => (c: Count) => { handOff({ module: 'count', intent: `show:${c.id}` }); p.go('count'); };
const useIt = (p: FaceProps) => { const { counts, dir } = useShelf(), open = useOpen(p); return { counts, dir, size: sizeOf(p.w, p.h), rows: p.h, pick: words(p.options.pick) || null, onOpen: p.live ? open : undefined }; };
/** A tap on the picture or on the ring opens the countdown it shows now. */
const Tap: React.FC<{ p: FaceProps; children: React.ReactNode }> = ({ p, children }) => {
  const { counts } = useShelf(), open = useOpen(p);
  return (
    <div className="hx-tap" role="button" tabIndex={p.live ? 0 : -1} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }} onClick={(e) => { if (!p.live) return; const id = e.currentTarget.querySelector<HTMLElement>('[data-hw-count]:last-of-type')?.dataset.hwCount, c = counts.find((v) => v.id === id); if (c) open(c); else p.go('count'); }}>{children}</div>
  );
};
export const NextFace: React.FC<FaceProps> = (p) => <Tap p={p}><Next {...useIt(p)} /></Tap>;
export const RingFace: React.FC<FaceProps> = (p) => <Tap p={p}><Ring {...useIt(p)} /></Tap>;
export const ListFace: React.FC<FaceProps> = (p) => <List {...useIt(p)} />;
