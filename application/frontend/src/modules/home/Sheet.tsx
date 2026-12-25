/** A panel at the side of Home: what is changed in it is seen at once on the page behind, which goes on working. */
import React, { createContext, useContext, useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'framer-motion';
import { X } from 'lucide-react';
import { isMotionDisabled } from '../../utils/motion';
import type { Icon } from './faces/parts';

/** Where its left edge is when it stands on the left of the page, so that it does not lie on what it is about. */
export const SheetLeft = createContext<number | null>(null);

export const Sheet: React.FC<{ title: string; icon?: Icon; onClose: () => void; children: React.ReactNode; testId?: string }> = ({ title, icon: I, onClose, children, testId }) => {
  const box = useRef<HTMLElement>(null), id = useId(), still = isMotionDisabled(), close = useRef(onClose), left = useContext(SheetLeft);
  close.current = onClose;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    box.current?.focus({ preventScroll: true });
    // Escape closes this first, and only then ends the arranging.
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.querySelector('[role="menu"], .nx-modal')) return;
      e.stopImmediatePropagation();
      close.current();
    };
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('keydown', key, true);
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  }, []);
  return createPortal(
    <motion.aside
      ref={box}
      tabIndex={-1}
      role="dialog"
      aria-labelledby={id}
      data-testid={testId}
      className="hs nexus-floating-surface"
      layout={still ? false : 'position'}
      layoutDependency={left}
      // On this side the bar of Home is under it: it ends above the bar.
      style={left === null ? undefined : { left, right: 'auto', bottom: 96 }}
      initial={still ? false : { opacity: 0, x: 36 }}
      animate={{ opacity: 1, x: 0 }}
      exit={still ? undefined : { opacity: 0, x: 36, transition: { duration: 0.16 } }}
      transition={still ? { duration: 0 } : { type: 'spring', stiffness: 420, damping: 38 }}
    >
      <header>{I && <I size={17} />}<h2 id={id}>{title}</h2><button type="button" className="nx-icon-btn" aria-label="Close" onClick={onClose}><X size={17} /></button></header>
      <div className="hs-in">{children}</div>
    </motion.aside>,
    document.body
  );
};

export const Row: React.FC<{ label: string; children: React.ReactNode; wide?: boolean }> = ({ label, children, wide }) => <div className="hs-row" data-wide={wide || undefined}><span>{label}</span>{children}</div>;
/** One of a few, as small buttons. */
export function Choose<T extends string | number>({ label, value, options, onChange, test }: { label: string; value: T; options: { id: T; label: string; icon?: Icon }[]; onChange: (v: T) => void; test?: string }): React.ReactElement {
  return (
    <div className="hs-pick" role="radiogroup" aria-label={label}>
      {options.map((o, i) => (
        <button key={String(o.id)} type="button" role="radio" aria-checked={o.id === value} tabIndex={o.id === value || (i === 0 && !options.some((v) => v.id === value)) ? 0 : -1} data-testid={test ? `${test}-${o.id || 'auto'}` : undefined} onClick={() => onChange(o.id)}
          onKeyDown={(e) => { const way = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]; if (!way) return; e.preventDefault(); const to = (i + way + options.length) % options.length; onChange(options[to].id); (e.currentTarget.parentElement?.children[to] as HTMLElement | undefined)?.focus(); }}>
          {o.icon && <o.icon size={14} />}{o.label}
        </button>
      ))}
    </div>
  );
}
export const Switch: React.FC<{ label: string; on: boolean; onChange: (on: boolean) => void; test?: string; text?: string }> = ({ label, on, onChange, test, text }) => (
  <button type="button" role="switch" aria-checked={on} className="hs-switch" data-testid={test} onClick={() => onChange(!on)}><span>{label}{text && <small>{text}</small>}</span><i aria-hidden="true" /></button>
);
