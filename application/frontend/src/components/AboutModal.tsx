import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { RotateCcw, X } from 'lucide-react';
import { nexusRpc } from '../api/client';
import type { AppInfo } from '../types/nexus';
import { isMotionDisabled, NexusLogoMark } from './GlassUI';
import { CreditsShow, type Act } from './CreditsShow';

/* A picture called `claude` in src/assets/credits (png, svg or webp) takes the
   place of the sign drawn below. Other files there are ignored. */
const SUPPLIED = Object.values(import.meta.glob('../assets/credits/claude.{png,svg,webp}', { eager: true, query: '?url', import: 'default' }) as Record<string, string>)[0];

/** Our own sign for Claude, not a logo: two voices, one inside the other. */
const ClaudeSign: React.FC = () => (
  <svg viewBox="0 0 64 64" aria-hidden="true" className="cr-sign">
    <path d="M14 18h26a9 9 0 0 1 9 9v7a9 9 0 0 1-9 9H27l-9 8v-8.4A9 9 0 0 1 9 34v-7a9 9 0 0 1 5-9Z" pathLength={1} />
    <path d="M22 27h14M22 34h8" pathLength={1} />
  </svg>
);

const PEOPLE = {
  arena: { name: 'Arena AI', logo: './credits/arena-ai.png' },
  claude: { name: 'Claude', logo: SUPPLIED ?? null },
  reison: { name: 'Reison', logo: './credits/reison.png' },
  chatgpt: { name: 'ChatGPT', logo: './credits/chatgpt.png' },
  gemini: { name: 'Gemini', logo: './credits/gemini.png' },
  grok: { name: 'Grok AI', logo: './credits/grok-ai.png' },
} as const;
type Who = keyof typeof PEOPLE;

const CAST: { role: string; who: Who[] }[] = [
  { role: 'Idea and direction', who: ['reison'] },
  { role: 'Design and code', who: ['arena', 'claude'] },
  { role: 'Prompts', who: ['reison', 'chatgpt', 'gemini'] },
  { role: 'Ideas and General Help', who: ['arena', 'chatgpt', 'grok', 'gemini'] },
];

const Face: React.FC<{ who: Who; large?: boolean }> = ({ who, large }) => {
  const p = PEOPLE[who];
  return <span className="cr-face" data-who={who} data-large={large || undefined}>{p.logo ? <img src={p.logo} alt="" draggable={false} /> : <ClaudeSign />}</span>;
};

const ACTS: Act[] = ['name', 'pair', 'cast'];
const LASTS: Partial<Record<Act, number>> = { name: 4200, pair: 6400 };
const SPRING = { type: 'spring' as const, stiffness: 210, damping: 24 };

export const AboutModal: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => {
  const still = isMotionDisabled();
  const [act, setAct] = useState<Act>('name');
  const [round, setRound] = useState(0);
  const [version, setVersion] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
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
          {!still && <CreditsShow act={act} gold={gold} />}

          <AnimatePresence mode="wait" initial={false}>
            {act === 'name' && (
              <motion.section key={`n${round}`} className="cr-act cr-name" exit={{ opacity: 0, transition: { duration: 0.22 } }}>
                <h2>NEXUS</h2>
                <motion.p {...rise(1.7)}>Made by Reison</motion.p>
              </motion.section>
            )}
            {act === 'pair' && (
              <motion.section key={`p${round}`} className="cr-act cr-pair" data-testid="credits-pair" exit={{ opacity: 0, scale: 0.94, transition: { duration: 0.24 } }}>
                <div className="cr-meet">
                  <motion.div initial={{ x: -190, opacity: 0, rotate: -14, scale: 0.7 }} animate={{ x: [-190, -70, -70, 14, 0], opacity: 1, rotate: [-14, -4, -4, 3, 0], scale: [0.7, 1, 1, 1.07, 1] }} transition={{ duration: 2.1, times: [0, 0.34, 0.6, 0.76, 1], ease: ['easeOut', 'linear', 'easeIn', 'easeOut'], opacity: { duration: 0.5 } }}><Face who="arena" large /></motion.div>
                  <motion.span className="cr-x" aria-hidden="true" initial={{ scale: 0, rotate: -180, opacity: 0 }} animate={{ scale: 1, rotate: 0, opacity: 1 }} transition={{ type: 'spring', stiffness: 260, damping: 15, delay: 1.58 }}>×</motion.span>
                  <motion.div initial={{ x: 190, opacity: 0, rotate: 14, scale: 0.7 }} animate={{ x: [190, 70, 70, -14, 0], opacity: 1, rotate: [14, 4, 4, -3, 0], scale: [0.7, 1, 1, 1.07, 1] }} transition={{ duration: 2.1, times: [0, 0.34, 0.6, 0.76, 1], ease: ['easeOut', 'linear', 'easeIn', 'easeOut'], opacity: { duration: 0.5 } }}><Face who="claude" large /></motion.div>
                  <motion.i aria-hidden="true" className="cr-wave" initial={{ scale: 0.2, opacity: 0 }} animate={{ scale: [0.2, 0.4, 4.4], opacity: [0, 0.9, 0] }} transition={{ duration: 1.1, delay: 1.5, times: [0, 0.08, 1], ease: [0.16, 1, 0.3, 1] }} />
                </div>
                <h2 aria-label="Arena and Claude">
                  {[...'Arena × Claude'].map((ch, i) => (ch === ' ' ? ' ' : <motion.span key={i} aria-hidden="true" initial={{ opacity: 0, y: 34, rotateX: -80 }} animate={{ opacity: 1, y: 0, rotateX: 0 }} transition={{ type: 'spring', stiffness: 300, damping: 22, delay: 1.85 + i * 0.035 }}>{ch}</motion.span>))}
                </h2>
                <motion.p {...rise(2.5)}>They built NEXUS together, with Reison directing.</motion.p>
              </motion.section>
            )}
            {act === 'cast' && (
              <motion.section key={`c${round}`} className="cr-act cr-cast" data-testid="about-credits-section" exit={{ opacity: 0, transition: { duration: 0.2 } }}>
                <motion.div {...rise(0)} className="cr-brand"><NexusLogoMark size={64} interactive={false} /><h2>NEXUS</h2></motion.div>
                <ul>
                  {CAST.map((r, i) => (
                    <motion.li key={r.role} data-testid={`credit-row-${i + 1}`} {...rise(0.14 + i * 0.13)}>
                      <span>{r.role}</span>
                      <div>
                        {r.who.map((w, k) => (
                          <React.Fragment key={w}>
                            {i === 1 && k > 0 && <em aria-hidden="true">×</em>}
                            <motion.b initial={still ? false : { opacity: 0, scale: 0.5 }} animate={{ opacity: 1, scale: 1 }} transition={still ? { duration: 0 } : { type: 'spring', stiffness: 380, damping: 19, delay: 0.32 + i * 0.13 + k * 0.07 }}><Face who={w} />{PEOPLE[w].name}</motion.b>
                          </React.Fragment>
                        ))}
                      </div>
                    </motion.li>
                  ))}
                </ul>
                <motion.p {...rise(0.9)}>{version ? `Version ${version}. ` : ''}Thanks to the open source projects inside NEXUS.</motion.p>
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
