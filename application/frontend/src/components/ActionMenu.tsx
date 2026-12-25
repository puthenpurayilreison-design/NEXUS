import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { SPRING } from '../utils/motion';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Ellipsis } from 'lucide-react';
import { isMotionDisabled } from '../utils/motion';
import { liquid } from '../utils/liquid';

export interface MenuAction {
  id: string;
  label: string;
  icon: React.FC<{ className?: string }>;
  danger?: boolean;
  /** Draws a line above. */
  apart?: boolean;
  /** One of several that exclude each other, and whether it is the chosen one. */
  on?: boolean;
  run: () => void;
}

/**
 * The "more" button of a row. The list opens in front of everything, so it is
 * never cut by a scrolling box, and works with the arrow keys.
 */
export const ActionMenu: React.FC<{ label: string; actions: MenuAction[]; className?: string; testId?: string; icon?: React.ReactNode; off?: boolean; title?: string; onOpen?: (open: boolean) => void }> = ({
  label,
  actions,
  className = '',
  testId,
  icon,
  off,
  title,
  onOpen,
}) => {
  const [open, setOpen] = useState(false);
  // For a button that is only there now and then: its menu does not go away from under the hand.
  useEffect(() => onOpen?.(open), [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState({ left: 0, top: 0, up: false });
  const still = isMotionDisabled();

  const place = useCallback(() => {
    const b = button.current?.getBoundingClientRect();
    if (!b) return;
    const w = list.current?.offsetWidth ?? 220;
    const h = list.current?.offsetHeight ?? 40 * actions.length + 16;
    const up = b.bottom + h + 12 > window.innerHeight && b.top > h + 12;
    const wanted = up ? b.top - h - 6 : b.bottom + 6;
    setAt({
      left: Math.max(10, Math.min(b.right - w, window.innerWidth - w - 10)),
      // A menu almost as tall as the window would otherwise run off the bottom.
      top: Math.max(10, Math.min(wanted, window.innerHeight - h - 10)),
      up,
    });
  }, [actions.length]);

  const close = useCallback((focus: boolean) => {
    setOpen(false);
    if (focus) button.current?.focus();
  }, []);

  useLayoutEffect(() => {
    if (!open) return undefined;
    place();
    const plain = liquid(list.current, { edge: 18, bend: 52, split: 0.08 });
    list.current?.querySelector<HTMLButtonElement>('[role^="menuitem"]')?.focus({ preventScroll: true });
    const away = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!list.current?.contains(t) && !button.current?.contains(t)) close(false);
    };
    // The page scrolls, or a job that ends pushes the rows down: the menu goes with its button, and closes only when
    // the button has left the window. It used to vanish from under the mouse.
    const last = { top: button.current?.getBoundingClientRect().top ?? 0 };
    const gone = () => {
      const now = button.current?.getBoundingClientRect();
      if (!now || !now.width || now.bottom < 0 || now.top > window.innerHeight) return close(false);
      if (Math.abs(now.top - last.top) > 0.5) place();
      last.top = now.top;
      return undefined;
    };
    const watch = window.setInterval(gone, 250);
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('resize', gone);
    window.addEventListener('scroll', gone, true);
    return () => {
      plain();
      window.clearInterval(watch);
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('resize', gone);
      window.removeEventListener('scroll', gone, true);
    };
  }, [open, place, close]);

  useEffect(() => {
    if (!actions.length) setOpen(false);
  }, [actions.length]);

  const onKey = (e: React.KeyboardEvent) => {
    const rows = Array.from(list.current?.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]') ?? []);
    const i = rows.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Escape') {
      e.stopPropagation();
      close(true);
    } else if (e.key === 'ArrowDown') rows[(i + 1) % rows.length]?.focus();
    else if (e.key === 'ArrowUp') rows[(i - 1 + rows.length) % rows.length]?.focus();
    else if (e.key === 'Home') rows[0]?.focus();
    else if (e.key === 'End') rows[rows.length - 1]?.focus();
    else if (e.key === 'Tab') close(false);
    else return;
    if (e.key !== 'Tab') e.preventDefault();
  };

  return (
    <>
      <button
        ref={button}
        type="button"
        className={`nx-icon-btn ${className}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        title={icon ? label : "More"}
        disabled={off}
        data-testid={testId}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((o) => !o);
        }}
      >
        {icon ?? <Ellipsis className="w-4 h-4" />}
      </button>
      {createPortal(
        <AnimatePresence>
          {open && (
            <motion.div
              ref={list}
              role="menu"
              aria-label={label}
              className="nx-menu nexus-floating-surface"
              style={{ left: at.left, top: at.top, transformOrigin: at.up ? 'bottom right' : 'top right' }}
              initial={still ? false : { opacity: 0, scale: 0.92 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={still ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, scale: 0.96, transition: { duration: 0.1 } }}
              transition={still ? { duration: 0 } : { type: 'spring', ...SPRING.quick }}
              onKeyDown={onKey}
            >
              {title && <p className="nx-menu-title" role="presentation">{title}</p>}
              {actions.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  role={a.on === undefined ? 'menuitem' : 'menuitemradio'}
                  aria-checked={a.on}
                  data-testid={testId && `${testId}-${a.id}`}
                  tabIndex={-1}
                  className="nx-menu-row"
                  data-danger={a.danger}
                  data-apart={a.apart}
                  onClick={(e) => {
                    e.stopPropagation();
                    close(true);
                    a.run();
                  }}
                >
                  <a.icon className="w-4 h-4" />
                  {a.label}
                </button>
              ))}
            </motion.div>
          )}
        </AnimatePresence>,
        document.fullscreenElement ?? document.body
      )}
    </>
  );
};

/** The same list where the pointer is: for a click with the right button. */
export const PointMenu: React.FC<{ at: { x: number; y: number } | null; label: string; actions: MenuAction[]; onClose: () => void; testId?: string }> = ({ at, label, actions, onClose, testId }) => {
  const list = useRef<HTMLDivElement>(null), before = useRef<Element | null>(null), still = isMotionDisabled(), [place, setPlace] = useState({ left: 0, top: 0 });
  useLayoutEffect(() => {
    if (!at) return undefined;
    before.current = document.activeElement;
    const w = list.current?.offsetWidth ?? 220, h = list.current?.offsetHeight ?? 40 * actions.length;
    setPlace({ left: Math.max(10, Math.min(at.x, window.innerWidth - w - 10)), top: Math.max(10, Math.min(at.y, window.innerHeight - h - 10)) });
    const plain = liquid(list.current, { edge: 18, bend: 52, split: 0.08 });
    list.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus({ preventScroll: true });
    const away = (e: Event) => !list.current?.contains(e.target as Node) && onClose();
    // What it was opened on has moved away under it. A small list that scrolls by itself somewhere else is no reason to close.
    const under = document.elementFromPoint(at.x, at.y), was = new Map<EventTarget, number>();
    for (let n: Element | null = under; n; n = n.parentElement) if (n.scrollHeight > n.clientHeight) was.set(n, n.scrollTop);
    const moved = (e: Event) => { const n = (e.target === document ? document.scrollingElement : e.target) as Element, from = was.get(n); if (from !== undefined && Math.abs(n.scrollTop - from) > 24) onClose(); };
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('scroll', moved, true);
    window.addEventListener('resize', onClose);
    return () => {
      plain();
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('scroll', moved, true);
      window.removeEventListener('resize', onClose);
    };
  }, [at]);
  const onKey = (e: React.KeyboardEvent) => {
    const rows = Array.from(list.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []), i = rows.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Escape' || e.key === 'Tab') {
      onClose();
      (before.current as HTMLElement | null)?.focus?.({ preventScroll: true });
    } else if (e.key === 'ArrowDown') rows[(i + 1) % rows.length]?.focus();
    else if (e.key === 'ArrowUp') rows[(i - 1 + rows.length) % rows.length]?.focus();
    else return;
    e.stopPropagation();
    e.preventDefault();
  };
  return createPortal(
    <AnimatePresence>
      {at && (
        <motion.div ref={list} role="menu" aria-label={label} data-testid={testId} className="nx-menu nexus-floating-surface" style={{ ...place, transformOrigin: 'top left' }} initial={still ? false : { opacity: 0, scale: 0.92 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, transition: { duration: still ? 0 : 0.1 } }} transition={still ? { duration: 0 } : { type: 'spring', ...SPRING.quick }} onKeyDown={onKey} onContextMenu={(e) => e.preventDefault()}>
          {actions.map((a) => <button key={a.id} type="button" role="menuitem" tabIndex={-1} className="nx-menu-row" data-danger={a.danger} data-apart={a.apart} data-testid={`menu-${a.id}`} onClick={() => { onClose(); a.run(); }}><a.icon className="w-4 h-4" />{a.label}</button>)}
        </motion.div>
      )}
    </AnimatePresence>,
    document.fullscreenElement ?? document.body
  );
};
