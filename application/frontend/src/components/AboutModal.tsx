import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { RotateCcw, X } from 'lucide-react';
import { nexusRpc } from '../api/client';
import type { AppInfo } from '../types/nexus';
import { isMotionDisabled } from './GlassUI';
import { ACTS, CreditsShow, type Act } from './CreditsShow';
import { noCall, useDock } from './CreditsFace';
import { shotOf, shotWorks, Tool3D } from '../tool3d/Tool3D';
// Names, roles, sentences and logos are in content/credits.ts
import '../styles/credits.css';

/** The same places as standing pictures, for motion off or a computer too slow for the flight. */
const Night: React.FC<{ act: number; gold: boolean }> = ({ act, gold }) => {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!shotWorks()) return undefined;
    let gone = false;
    const w = Math.min(1600, Math.round(window.innerWidth / 80) * 80), h = Math.min(1000, Math.round(window.innerHeight / 80) * 80);
    shotOf('cosmos', { act, gold }, w, h, `${act}${gold}`).then((u) => !gone && setUrl(u), () => undefined);
    return () => {
      gone = true;
    };
  }, [act, gold]);
  return <><i className="cr-night" />{url && <img key={url} className="cr-still" src={url} alt="" draggable={false} />}</>;
};

const LASTS: Partial<Record<Act, number>> = {name:5600,pair:6200,assistants:6200};

export const AboutModal: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => {
  const still = isMotionDisabled();
  const [act, setAct] = useState<Act>('name');
  const [round, setRound] = useState(0);
  const [version, setVersion] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const call = useRef(noCall());
  useDock(box, call, open && !still, `${act}${round}`);
  const place = ACTS.indexOf(act);
  const gold = typeof document !== 'undefined' && document.documentElement.dataset.nexusTheme === 'gold';

  const flight = useMemo(() => ({ act: place, gold }), [place, gold]);

  useEffect(() => {
    if (!open) return;
    setAct(still ? 'cast' : 'name');
    setRound((r) => r + 1);
    nexusRpc<AppInfo>('app_info').then((i) => setVersion(i.version)).catch(() => undefined);
  }, [open, still]);
  useEffect(() => {
    const ms = LASTS[act];
    if (!open || still || !ms) return undefined;
    const t = window.setTimeout(() => setAct(ACTS[ACTS.indexOf(act) + 1]), ms);
    return () => window.clearTimeout(t);
  }, [open, act, still, round]);
  const go = useCallback((by: number) => setAct((a) => ACTS[Math.min(ACTS.length - 1, Math.max(0, ACTS.indexOf(a) + by))]), []);
  useEffect(() => {
    if (!open) return undefined;
    const before = document.activeElement as HTMLElement | null;
    box.current?.focus({ preventScroll: true });
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); close.current(); }
      if (!still && e.key === 'ArrowRight') go(1);
      if (!still && e.key === 'ArrowLeft') go(-1);
      if (e.key === 'Tab' && box.current) {
        const stops = [...box.current.querySelectorAll<HTMLElement>('button')]; const i = stops.indexOf(document.activeElement as HTMLElement);
        e.preventDefault(); stops[(i + (e.shiftKey ? -1 : 1) + stops.length) % stops.length]?.focus();
      }
    };
    window.addEventListener('keydown', key, true);
    return () => { window.removeEventListener('keydown', key, true); if (before?.isConnected) before.focus({ preventScroll: true }); };
  }, [open, go, still]);

  if (typeof document === 'undefined') return null;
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
          data-gold={gold || undefined}
          initial={still ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, transition: { duration: still ? 0 : 0.26 } }}
          transition={{ duration: still ? 0 : 0.5 }}
        >
          <div className="cr-space" aria-hidden="true">{still ? <Night act={3} gold={gold} /> : <Tool3D id="cosmos" data={flight} testId="credits-space"><Night act={place} gold={gold} /></Tool3D>}</div>
          <CreditsShow key={`${act}:${round}`} act={act} quiet={still} version={version}/>

          <button type="button" className="cr-close" aria-label="Close" title="Close" data-testid="nexus-about-close-btn" onClick={onClose}><X size={20} /></button>
          {!still && (
            <nav className="cr-nav" aria-label="Parts of the credits">
              {ACTS.map((a, i) => (
                <button key={a} type="button" aria-label={['Idea and direction', 'Design and code', 'Assistants', 'NEXUS'][i]} aria-current={act === a || undefined} data-testid={`credits-act-${a}`} onClick={() => setAct(a)}>
                  <i style={{ '--ms': `${LASTS[a] ?? 0}ms` } as React.CSSProperties} data-run={act === a && LASTS[a] ? round : undefined} />
                </button>
              ))}
              <button type="button" className="cr-again" aria-label="Play again" title="Play again" data-shown={act === 'cast'} tabIndex={act === 'cast' ? 0 : -1} onClick={() => { setRound((r) => r + 1); setAct('name'); }}><RotateCcw size={15} /></button>
            </nav>
          )}
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
};
