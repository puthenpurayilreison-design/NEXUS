/** The credits: a film in four parts through space, with its controls. The clock is in creditsFilm.ts, the names in content/credits.ts. */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Pause, Play, RotateCcw, X } from 'lucide-react';
import { nexusRpc } from '../api/client';
import type { AppInfo } from '../types/nexus';
import { isMotionDisabled } from './GlassUI';
import { CreditsShow } from './CreditsShow';
import { useDock } from './CreditsFace';
import { ACTS, LASTS, PASSAGE, useFilm } from './creditsFilm';
import { tool3dWorks, Tool3D } from '../tool3d/Tool3D';
import { PEOPLE } from '../content/credits';
import '../styles/credits.css';

const stillOf = (act: number, gold: boolean) => `./credits/scene-${act + 1}${gold ? '-gold' : ''}.webp`;
/**
 * The same places as standing pictures: what is seen while the 3D gets ready, and the whole film without it.
 * One melts into the next over the length of a passage, arriving from where the camera is going while the one
 * before it drifts the other way; the whole picture drifts slowly out while the film runs, never restarted per
 * part, and comes back to rest over the last passage, so the end stands still.
 */
const Night: React.FC<{ act: number; gold: boolean; moving: boolean; drift: boolean; held: boolean; way: number }> = ({ act, gold, moving, drift, held, way }) => {
  const [list, setList] = useState([{ id: 0, act, way, out: null as number | null, first: true }]);
  // The drift is a transition, so it needs a first picture at rest to go out from, and it returns from wherever it got to.
  const [go, setGo] = useState(false);
  useEffect(() => { if (drift && !held) setGo(true); }, [drift, held]);
  useEffect(() => setList((l) => (l[l.length - 1].act === act
    ? l
    : [...l.slice(-2).map((x) => (x.out === null ? { ...x, out: way } : x)), { id: l[l.length - 1].id + 1, act, way, out: null, first: false }])), [act, way]);
  return (
    <div className="cr-night" data-moving={moving || undefined} data-drift={(drift && go) || undefined}>
      {list.map((x) => (
        <img
          key={x.id}
          src={stillOf(x.act, gold)}
          alt=""
          draggable={false}
          data-first={x.first || undefined}
          data-out={x.out !== null || undefined}
          style={{ '--dir': x.out ?? x.way } as React.CSSProperties}
          onError={(e) => { e.currentTarget.hidden = true; }}
        />
      ))}
    </div>
  );
};

const NAMES = ['Idea and direction', 'Design and code', 'Assistants', 'NEXUS'];

export const AboutModal: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => {
  const still = isMotionDisabled();
  const film = useFilm(open, still);
  const { act, leaving, round, way, held, paused, show, step, toggle, ready, closed } = film;
  const [version, setVersion] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useDock(box, open && !still && !held, `${act}${round}`);
  const place = ACTS.indexOf(act);
  const gold = typeof document !== 'undefined' && document.documentElement.dataset.nexusTheme === 'gold';
  // A new clock reading for each round, so the flight knows a part asked for again from one it is already flying to.
  const flightTime = useMemo(() => () => film.time(), [round, film.time]);
  const flight = useMemo(() => ({ act: place, gold, time: flightTime, held }), [place, gold, flightTime, held]);
  // Every section on the stage, in the order they were mounted: one called back keeps its place and its node,
  // so nothing restarts; the ones leaving fade over or under it as they were.
  const sections = useMemo(() => [
    ...leaving.map((e) => ({ act: e.act, key: e.key, leaving: true, skip: e.skip, back: null as number | null, dir: e.dir, out: e.out, flight: e.arrived })),
    { act, key: film.key, leaving: false, skip: 0, back: film.back, dir: film.dir, out: film.out, flight: film.flight },
  ].sort((a, b) => a.key - b.key), [leaving, act, film.key, film.back, film.dir, film.out, film.flight]);

  useEffect(() => {
    if (!open) return;
    nexusRpc<AppInfo>('app_info').then((i) => setVersion(i.version)).catch(() => undefined);
    // Ready before they are needed: nothing is read or decoded in the middle of a passage.
    for (const src of [...Object.values(PEOPLE).map((p) => p.logo), ...ACTS.map((_, i) => stillOf(i, gold)).slice(0, tool3dWorks() ? 1 : 4)]) {
      const im = new Image();
      im.src = src;
      im.decode().catch(() => undefined);
    }
    if (!tool3dWorks()) ready();
    // Asked once for each opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  // Held means held: the CSS animations stop with data-held, and the few transitions (the veil over the end,
  // the bar under it, the progress dots) are stopped where they stand too, and go on from there. Only the ones
  // stopped here are started again: starting a finished transition would play it over.
  const stopped = useRef(new Set<Animation>());
  useEffect(() => {
    if (!held) {
      stopped.current.forEach((a) => { if (a.playState === 'paused') a.play(); });
      stopped.current.clear();
      return;
    }
    box.current?.getAnimations({ subtree: true }).forEach((a) => {
      if ((a as Animation & { transitionProperty?: string }).transitionProperty === undefined || a.playState !== 'running') return;
      a.pause();
      stopped.current.add(a);
    });
  }, [held, act, round]);
  useEffect(() => {
    if (!open) return undefined;
    const key = (e: KeyboardEvent) => {
      const button = (e.target as HTMLElement | null)?.closest?.('button');
      if (e.key === 'Escape') { e.stopPropagation(); close.current(); }
      if (!still && !e.repeat && e.key === 'ArrowRight') step(1);
      if (!still && !e.repeat && e.key === 'ArrowLeft') step(-1);
      if (!still && e.key === ' ' && !button) { e.preventDefault(); if (!e.repeat) toggle(); }
      if (e.key === 'Tab' && box.current) {
        const stops = [...box.current.querySelectorAll<HTMLElement>('button')].filter((x) => x.tabIndex >= 0); const i = stops.indexOf(document.activeElement as HTMLElement);
        e.preventDefault(); stops[(i + (e.shiftKey ? -1 : 1) + stops.length) % stops.length]?.focus();
      }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [open, step, toggle, still]);
  // The keys above change with the film; what had the focus before is given back only at the end.
  useEffect(() => {
    if (!open) return undefined;
    const last = document.activeElement as HTMLElement | null;
    box.current?.focus({ preventScroll: true });
    return () => { if (last?.isConnected) last.focus({ preventScroll: true }); };
  }, [open]);

  if (typeof document === 'undefined') return null;
  const end = act === 'cast';
  return createPortal(
    <AnimatePresence onExitComplete={closed}>
      {open && (
        <motion.div
          key="credits"
          ref={box}
          role="dialog"
          aria-modal="true"
          aria-label="Credits"
          tabIndex={-1}
          className="cr"
          data-hand="true"
          data-testid="nexus-about-modal"
          data-act={act}
          data-round={round}
          data-way={way}
          data-held={held || undefined}
          data-gold={gold || undefined}
          style={{ '--dir': way, '--passage': `${PASSAGE}ms` } as React.CSSProperties}
          initial={still ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, transition: { duration: still ? 0 : 0.5, ease: [0.16, 1, 0.3, 1] } }}
          transition={{ duration: still ? 0 : 0.5, ease: [0.16, 1, 0.3, 1] }}
        >
          <div className="cr-space" aria-hidden="true">{still ? <Night act={3} gold={gold} moving={false} drift={false} held={false} way={1} /> : <Tool3D id="cosmos" data={flight} testId="credits-space" keep onReady={ready}><Night act={place} gold={gold} moving drift={!end} held={held} way={way} /></Tool3D>}</div>
          {!still && sections.map((s) => <CreditsShow key={s.key} act={s.act} quiet={false} version={version} leaving={s.leaving} skip={s.skip} back={s.back} dir={s.dir} out={s.out} flight={s.flight} />)}
          {still && <CreditsShow key={film.key} act={act} quiet version={version} flight={film.flight} />}

          <button type="button" className="cr-close" aria-label="Close" title="Close" data-testid="nexus-about-close-btn" onClick={onClose}><X size={20} /></button>
          {!still && (
            <nav className="cr-nav" aria-label="Parts of the credits">
              <button type="button" className="cr-key" aria-label={end ? 'Play again' : paused ? 'Play' : 'Pause'} title={end ? 'Play again' : paused ? 'Play (space)' : 'Pause (space)'} data-testid="credits-play" onClick={() => { if (open) (end ? film.again : toggle)(); }}>{end ? <RotateCcw size={15} /> : paused ? <Play size={15} /> : <Pause size={15} />}</button>
              {ACTS.map((a, i) => (
                <button key={a} type="button" aria-label={NAMES[i]} title={NAMES[i]} aria-current={act === a || undefined} data-testid={`credits-act-${a}`} onClick={() => show(a)}>
                  <i style={{ '--ms': `${LASTS[a]}ms` } as React.CSSProperties} data-run={(act === a && LASTS[a] > 0) || undefined} data-even={(act === a && round % 2 === 0) || undefined} />
                </button>
              ))}
            </nav>
          )}
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
};
