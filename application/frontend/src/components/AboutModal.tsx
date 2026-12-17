import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { RotateCcw, X } from 'lucide-react';
import { nexusRpc } from '../api/client';
import type { AppInfo } from '../types/nexus';
import { isMotionDisabled, NexusLogoMark } from './GlassUI';
import { CreditsShow, type Act } from './CreditsShow';
import { Face, noCall, useDock } from './CreditsFace';
// Names, roles, sentences and logos are in content/credits.ts
import { PEOPLE, ROLES, TEXT, type Who } from '../content/credits';

const ACTS: Act[] = ['name', 'pair', 'cast'];
const LASTS: Partial<Record<Act, number>> = { name: 4600, pair: 6800 };
const SPRING = { type: 'spring' as const, stiffness: 210, damping: 24 };

export const AboutModal: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => {
  const still = isMotionDisabled();
  const [act, setAct] = useState<Act>('name');
  const [round, setRound] = useState(0);
  const [version, setVersion] = useState('');
  const [lit, setLit] = useState<Who | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const call = useRef(noCall());
  useDock(box, call, open && act !== 'name', `${act}${round}`);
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
      if (e.key === 'ArrowRight') go(1);
      if (e.key === 'ArrowLeft') go(-1);
      if (e.key === 'Tab' && box.current) {
        const stops = [...box.current.querySelectorAll<HTMLElement>('button')]; const i = stops.indexOf(document.activeElement as HTMLElement);
        e.preventDefault(); stops[(i + (e.shiftKey ? -1 : 1) + stops.length) % stops.length]?.focus();
      }
    };
    window.addEventListener('keydown', key, true);
    return () => { window.removeEventListener('keydown', key, true); if (before?.isConnected) before.focus({ preventScroll: true }); };
  }, [open, go]);

  const rise = (delay: number) => ({ initial: still ? (false as const) : { opacity: 0, y: 26 }, animate: { opacity: 1, y: 0 }, transition: still ? { duration: 0 } : { ...SPRING, delay } });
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
          {!gold && <div className="cr-light" aria-hidden="true"><i /><i /><i /></div>}
          {!still && <CreditsShow act={act} gold={gold} call={call} />}

          <AnimatePresence mode="wait" initial={false}>
            {act === 'name' && (
              <motion.section key={`n${round}`} className="cr-act cr-name" exit={{ opacity: 0, transition: { duration: 0.22 } }}>
                <h2>{TEXT.title}</h2>
                <motion.p initial={{ opacity: 0, letterSpacing: '0.34em', filter: 'blur(8px)' }} animate={{ opacity: 1, letterSpacing: '-0.012em', filter: 'blur(0px)' }} transition={{ duration: 1.25, delay: 1.95, ease: [0.16, 1, 0.3, 1] }}>{TEXT.madeBy}</motion.p>
              </motion.section>
            )}
            {act === 'pair' && (
              <motion.section key={`p${round}`} className="cr-act cr-pair" data-testid="credits-pair" exit={{ opacity: 0, scale: 0.94, transition: { duration: 0.24 } }}>
                <div className="cr-meet">
                  <motion.div initial={{ x: -190, opacity: 0, rotate: -14, scale: 0.7 }} animate={{ x: [-190, -70, -70, 14, 0], opacity: 1, rotate: [-14, -4, -4, 3, 0], scale: [0.7, 1, 1, 1.07, 1] }} transition={{ duration: 2.1, times: [0, 0.34, 0.6, 0.76, 1], ease: ['easeOut', 'linear', 'easeIn', 'easeOut'], opacity: { duration: 0.5 } }}><Face who="arena" large /></motion.div>
                  <motion.span className="cr-x" aria-hidden="true" initial={{ scale: 0, rotate: -180, opacity: 0 }} animate={{ scale: 1, rotate: 0, opacity: 1 }} transition={{ type: 'spring', stiffness: 260, damping: 15, delay: 1.58 }}>×</motion.span>
                  <motion.div initial={{ x: 190, opacity: 0, rotate: 14, scale: 0.7 }} animate={{ x: [190, 70, 70, -14, 0], opacity: 1, rotate: [14, 4, 4, -3, 0], scale: [0.7, 1, 1, 1.07, 1] }} transition={{ duration: 2.1, times: [0, 0.34, 0.6, 0.76, 1], ease: ['easeOut', 'linear', 'easeIn', 'easeOut'], opacity: { duration: 0.5 } }}><Face who="claude" large /></motion.div>
                  <motion.i aria-hidden="true" className="cr-flash" initial={{ scale: 0.2, opacity: 0 }} animate={{ scale: [0.2, 1, 1.5], opacity: [0, 1, 0] }} transition={{ duration: 0.85, delay: 1.46, times: [0, 0.12, 1], ease: 'easeOut' }} />
                  <motion.i aria-hidden="true" className="cr-wave" initial={{ scale: 0.2, opacity: 0 }} animate={{ scale: [0.2, 0.4, 4.4], opacity: [0, 0.9, 0] }} transition={{ duration: 1.1, delay: 1.5, times: [0, 0.08, 1], ease: [0.16, 1, 0.3, 1] }} />
                </div>
                <h2 aria-label={TEXT.pair.replace('×', 'and')}>
                  {[...TEXT.pair].map((ch, i) => (ch === ' ' ? ' ' : <motion.span key={i} aria-hidden="true" initial={{ opacity: 0, y: 34, rotateX: -80 }} animate={{ opacity: 1, y: 0, rotateX: 0 }} transition={{ type: 'spring', stiffness: 300, damping: 22, delay: 1.85 + i * 0.035 }}>{ch}</motion.span>))}
                </h2>
                <motion.p {...rise(2.5)}>{TEXT.pairNote}</motion.p>
              </motion.section>
            )}
            {act === 'cast' && (
              <motion.section key={`c${round}`} className="cr-act cr-cast" data-testid="about-credits-section" exit={{ opacity: 0, transition: { duration: 0.2 } }}>
                <motion.div {...rise(0)} className="cr-brand"><NexusLogoMark size={64} interactive={false} /><h2>{TEXT.title}</h2></motion.div>
                <ul data-lit={lit ? true : undefined} onPointerLeave={() => setLit(null)}>
                  {ROLES.map((r, i) => (
                    <motion.li key={r.role} data-testid={`credit-row-${i + 1}`} {...rise(0.14 + i * 0.13)}>
                      <span>{r.role}</span>
                      <div>
                        {r.who.map((w, k) => (
                          <React.Fragment key={w}>
                            {r.together && k > 0 && <em aria-hidden="true">×</em>}
                            <motion.b data-me={lit === w || undefined} onPointerEnter={() => setLit(w)} initial={still ? false : { opacity: 0, y: 70 - i * 34, x: k * -30, scale: 0.2, rotate: (k % 2 ? 1 : -1) * 26 }} animate={{ opacity: 1, y: 0, x: 0, scale: 1, rotate: 0 }} transition={still ? { duration: 0 } : { type: 'spring', stiffness: 260, damping: 17, delay: 0.3 + i * 0.12 + k * 0.08, opacity: { duration: 0.2, delay: 0.3 + i * 0.12 + k * 0.08 } }}><Face who={w} />{PEOPLE[w].name}</motion.b>
                          </React.Fragment>
                        ))}
                      </div>
                    </motion.li>
                  ))}
                </ul>
                <motion.p {...rise(0.9)}>{version ? `Version ${version}. ` : ''}{TEXT.thanks}</motion.p>
              </motion.section>
            )}
          </AnimatePresence>

          <button type="button" className="cr-close" aria-label="Close" title="Close" data-testid="nexus-about-close-btn" onClick={onClose}><X size={20} /></button>
          {!still && (
            <nav className="cr-nav" aria-label="Parts of the credits">
              {ACTS.map((a, i) => (
                <button key={a} type="button" aria-label={['NEXUS', 'Arena and Claude', 'Everybody'][i]} aria-current={act === a || undefined} data-testid={`credits-act-${a}`} onClick={() => setAct(a)}>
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
