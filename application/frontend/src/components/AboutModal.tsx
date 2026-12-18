import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { RotateCcw, X } from 'lucide-react';
import { nexusRpc } from '../api/client';
import type { AppInfo } from '../types/nexus';
import { isMotionDisabled } from './GlassUI';
import { ACTS, CreditsShow, type Act } from './CreditsShow';
import { noCall, useDock } from './CreditsFace';
// Names, roles, sentences and logos are in content/credits.ts
import '../styles/credits.css';

const LASTS: Partial<Record<Act, number>> = {name:2500,pair:3000,assistants:3000};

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
  const gold = typeof document !== 'undefined' && document.documentElement.dataset.nexusTheme === 'gold';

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
          data-testid="nexus-about-modal"
          data-act={act}
          data-gold={gold || undefined}
          initial={still ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, transition: { duration: still ? 0 : 0.26 } }}
          transition={{ duration: still ? 0 : 0.5 }}
        >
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
