import React, { useEffect, useRef } from 'react';
import { SPRING } from '../utils/motion';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertTriangle, BellOff, Check, Info, X } from 'lucide-react';
import { isMotionDisabled } from '../utils/motion';
import { LANG } from '../utils/lang';

interface Entry { id: string; title: string; message: string; tone: 'success' | 'error' | 'info'; timestamp: string; at: number }

const dayOf = (at: number): string => {
  const start = new Date(); start.setHours(0, 0, 0, 0);
  if (at >= start.getTime()) return 'Today';
  if (at >= start.getTime() - 864e5) return 'Yesterday';
  return new Date(at).toLocaleDateString(LANG, { day: 'numeric', month: 'long' });
};
const ICON = { success: Check, error: AlertTriangle, info: Info };

/** Comes in from the side of the bell and leaves the page usable behind it. */
export const NotificationPanel: React.FC<{ open: boolean; entries: Entry[]; onClose: () => void; onClear: () => void }> = ({ open, entries, onClose, onClear }) => {
  const box = useRef<HTMLElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const still = isMotionDisabled();
  useEffect(() => {
    if (!open) return undefined;
    box.current?.focus({ preventScroll: true });
    const away = (e: PointerEvent) => {
      const t = e.target as HTMLElement;
      if (!box.current?.contains(t) && !t.closest('[data-testid="notification-center-btn"]')) close.current();
    };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close.current(); };
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('pointerdown', away, true); window.removeEventListener('keydown', key); };
  }, [open]);
  const days: { day: string; rows: Entry[] }[] = [];
  for (const e of entries) {
    const day = dayOf(e.at);
    if (days[days.length - 1]?.day === day) days[days.length - 1].rows.push(e);
    else days.push({ day, rows: [e] });
  }
  return (
    <AnimatePresence>
      {open && (
        <motion.aside
          ref={box}
          tabIndex={-1}
          role="dialog"
          aria-label="Notifications"
          data-testid="notification-panel"
          data-material-role="floating"
          className="nt-panel nexus-floating-surface"
          initial={still ? false : { x: 'calc(100% + 24px)' }}
          animate={{ x: 0 }}
          exit={still ? { opacity: 0, transition: { duration: 0 } } : { x: 'calc(100% + 24px)', transition: { duration: 0.24, ease: [0.4, 0, 1, 1] } }}
          transition={still ? { duration: 0 } : { type: 'spring', ...SPRING.move }}
        >
          <header>
            <h3>Notifications</h3>
            {entries.length > 0 && <button type="button" className="rw-btn" onClick={onClear}>Clear</button>}
            <button type="button" className="nx-icon-btn" aria-label="Close" onClick={onClose}><X size={17} /></button>
          </header>
          <div className="nt-list">
            {entries.length === 0 && <p className="nt-none"><BellOff size={26} /> Nothing new.</p>}
            {days.map((d) => (
              <section key={d.day}>
                <h4>{d.day}</h4>
                <AnimatePresence initial={false}>
                  {d.rows.map((n) => {
                    const Icon = ICON[n.tone];
                    return (
                      <motion.article key={n.id} data-tone={n.tone} layout={!still} exit={{ opacity: 0, scale: 0.96 }} transition={{ duration: still ? 0 : 0.18 }}>
                        <i><Icon size={15} /></i>
                        <div>
                          <strong>{n.title}<time>{n.timestamp}</time></strong>
                          <p>{n.message}</p>
                        </div>
                      </motion.article>
                    );
                  })}
                </AnimatePresence>
              </section>
            ))}
          </div>
        </motion.aside>
      )}
    </AnimatePresence>
  );
};
