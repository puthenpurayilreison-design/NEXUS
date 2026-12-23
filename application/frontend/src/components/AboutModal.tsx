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
import { ACTS, LASTS, useFilm } from './creditsFilm';
import { tool3dWorks, Tool3D } from '../tool3d/Tool3D';
import { PEOPLE } from '../content/credits';
import '../styles/credits.css';

const stillOf = (act: number, gold: boolean) => `./credits/scene-${act + 1}${gold ? '-gold' : ''}.webp`;
/** The same places as standing pictures: what is seen while the 3D gets ready, and the whole film without it. One melts into the next. */
const Night: React.FC<{ act: number; gold: boolean; moving: boolean }> = ({ act, gold, moving }) => {
  const [list, setList] = useState([{ id: 0, act }]);
  useEffect(() => setList((l) => (l[l.length - 1].act === act ? l : [...l.slice(-1), { id: l[l.length - 1].id + 1, act }])), [act]);
  return <div className="cr-night" data-moving={moving || undefined}>{list.map((x) => <img key={x.id} src={stillOf(x.act, gold)} alt="" draggable={false} onError={(e) => { e.currentTarget.hidden = true; }} />)}</div>;
};

const NAMES = ['Idea and direction', 'Design and code', 'Assistants', 'NEXUS'];

export const AboutModal: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => {
  const still = isMotionDisabled();
  const film = useFilm(open, still);
  const { act, before, round, held, paused, show, step, toggle, ready } = film;
  const [version, setVersion] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useDock(box, open && !still && !held, `${act}${round}`);
  const place = ACTS.indexOf(act);
  const gold = typeof document !== 'undefined' && document.documentElement.dataset.nexusTheme === 'gold';
  const flight = useMemo(() => ({ act: place, gold, time: film.time, held }), [place, gold, film.time, held]);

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
  useEffect(() => {
    if (!open) return undefined;
    const key = (e: KeyboardEvent) => {
      const button = (e.target as HTMLElement | null)?.closest?.('button');
      if (e.key === 'Escape') { e.stopPropagation(); close.current(); }
      if (!still && e.key === 'ArrowRight') step(1);
      if (!still && e.key === 'ArrowLeft') step(-1);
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
    <AnimatePresence>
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
          data-held={held || undefined}
          data-gold={gold || undefined}
          initial={still ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, transition: { duration: still ? 0 : 0.26 } }}
          transition={{ duration: still ? 0 : 0.5 }}
        >
          <div className="cr-space" aria-hidden="true">{still ? <Night act={3} gold={gold} moving={false} /> : <Tool3D id="cosmos" data={flight} testId="credits-space" keep onReady={ready}><Night act={place} gold={gold} moving={!held} /></Tool3D>}</div>
          {before && !still && <CreditsShow key={`${before}:${round - 1}`} act={before} quiet={false} version={version} leaving />}
          <CreditsShow key={`${act}:${round}`} act={act} quiet={still} version={version} />

          <button type="button" className="cr-close" aria-label="Close" title="Close" data-testid="nexus-about-close-btn" onClick={onClose}><X size={20} /></button>
          {!still && (
            <nav className="cr-nav" aria-label="Parts of the credits">
              <button type="button" className="cr-key" aria-label={end ? 'Play again' : paused ? 'Play' : 'Pause'} title={end ? 'Play again' : paused ? 'Play (space)' : 'Pause (space)'} data-testid="credits-play" onClick={end ? film.again : toggle}>{end ? <RotateCcw size={15} /> : paused ? <Play size={15} /> : <Pause size={15} />}</button>
              {ACTS.map((a, i) => (
                <button key={a} type="button" aria-label={NAMES[i]} title={NAMES[i]} aria-current={act === a || undefined} data-testid={`credits-act-${a}`} onClick={() => show(a)}>
                  <i key={act === a ? round : 'off'} style={{ '--ms': `${LASTS[a]}ms` } as React.CSSProperties} data-run={(act === a && LASTS[a] > 0) || undefined} />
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
