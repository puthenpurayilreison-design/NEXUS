import React, { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { SPRING } from '../../utils/motion';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, ChevronDown } from 'lucide-react';
import { isMotionDisabled } from '../../utils/motion';
import { GOOD_FOR, KIND_NAME, type TargetGroup } from './formats';

/** The button that says what a file becomes, and the sheet it opens. */
export const FormatPicker: React.FC<{
  value: string | undefined;
  groups: TargetGroup[];
  onPick: (format: string) => void;
  label: string;
  testId?: string;
}> = ({ value, groups, onPick, label, testId }) => {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState({ left: 0, top: 0, up: false });
  const still = isMotionDisabled();

  const close = useCallback((focus: boolean) => {
    setOpen(false);
    if (focus) button.current?.focus();
  }, []);

  useLayoutEffect(() => {
    if (!open) return undefined;
    const b = button.current?.getBoundingClientRect();
    const s = sheet.current;
    if (b && s) {
      const up = b.bottom + s.offsetHeight + 14 > window.innerHeight && b.top > s.offsetHeight + 14;
      setAt({
        left: Math.max(10, Math.min(b.right - s.offsetWidth, window.innerWidth - s.offsetWidth - 10)),
        top: Math.max(10, up ? b.top - s.offsetHeight - 8 : Math.min(b.bottom + 8, window.innerHeight - s.offsetHeight - 10)),
        up,
      });
      (s.querySelector<HTMLButtonElement>('[aria-checked="true"]') ?? s.querySelector('button'))?.focus({ preventScroll: true });
    }
    const away = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!s?.contains(t) && !button.current?.contains(t)) close(false);
    };
    // The last bit of a scroll does not close it, only a button that really moved away.
    const scrolled = () => {
      const now = button.current?.getBoundingClientRect();
      if (!now || !b || Math.abs(now.top - b.top) + Math.abs(now.left - b.left) > 60) close(false);
    };
    const gone = () => close(false);
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('resize', gone);
    window.addEventListener('scroll', scrolled, true);
    return () => {
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('resize', gone);
      window.removeEventListener('scroll', scrolled, true);
    };
  }, [open, close]);

  const onKey = (e: React.KeyboardEvent) => {
    const all = Array.from(sheet.current?.querySelectorAll<HTMLButtonElement>('[role="radio"]') ?? []);
    const i = all.indexOf(document.activeElement as HTMLButtonElement);
    const go = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (e.key === 'Escape') {
      e.stopPropagation();
      close(true);
    } else if (go) all[(i + go + all.length) % all.length]?.focus();
    else if (e.key === 'Tab') close(false);
    else return;
    if (e.key !== 'Tab') e.preventDefault();
  };

  return (
    <>
      <button
        ref={button}
        type="button"
        className="fw-to"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`${label}: ${value ? value.toUpperCase() : 'choose'}`}
        data-testid={testId}
        data-value={value}
        disabled={!groups.length}
        onClick={() => setOpen((o) => !o)}
      >
        {value ? value.toUpperCase() : 'Choose'}
        <ChevronDown className="w-3.5 h-3.5" strokeWidth={2.4} />
      </button>
      {createPortal(
        <AnimatePresence>
          {open && (
            <motion.div
              ref={sheet}
              role="dialog"
              aria-label={label}
              className="fw-formats nexus-floating-surface"
              data-testid="format-sheet"
              style={{ left: at.left, top: at.top, transformOrigin: at.up ? 'bottom right' : 'top right' }}
              initial={still ? false : { opacity: 0, scale: 0.93 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={still ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, scale: 0.97, transition: { duration: 0.1 } }}
              transition={still ? { duration: 0 } : { type: 'spring', ...SPRING.quick }}
              onKeyDown={onKey}
            >
              {groups.map((g) => (
                <div key={g.kind} role="radiogroup" aria-label={KIND_NAME[g.kind]}>
                  <h4>{KIND_NAME[g.kind]}</h4>
                  <div className="fw-format-grid">
                    {g.formats.map((f, n) => (
                      <button
                        key={f}
                        style={{ '--n': n } as React.CSSProperties}
                        type="button"
                        role="radio"
                        aria-checked={f === value}
                        tabIndex={-1}
                        data-testid={`format-${f}`}
                        onClick={() => {
                          close(true);
                          onPick(f);
                        }}
                      >
                        <strong>
                          {f.toUpperCase()}
                          {f === value && <Check className="w-3.5 h-3.5" strokeWidth={3} />}
                        </strong>
                        <small>{GOOD_FOR[f] ?? ''}</small>
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </motion.div>
          )}
        </AnimatePresence>,
        document.body
      )}
    </>
  );
};
