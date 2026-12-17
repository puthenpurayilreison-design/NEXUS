import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowDownToLine, Check, CircleAlert, Globe, Minimize2, RefreshCw, Sparkles, X } from 'lucide-react';
import type { ModuleId } from '../types/nexus';
import { formatEta, formatSpeed } from '../api/client';
import {
  ActivityItem,
  SettledItem,
  cancelActivity,
  phaseLabel,
  useActivity,
} from '../state/activity';
import { isMotionDisabled } from '../utils/motion';
import { ProgressRing } from './motionKit';

const ICON: Record<ActivityItem['module'], React.FC<{ className?: string }>> = {
  media: Globe,
  downloads: ArrowDownToLine,
  converter: RefreshCw,
  compressor: Minimize2,
  cleaner: Sparkles,
};

const DONE: Record<SettledItem['status'], string> = {
  completed: 'Finished',
  failed: 'Could not finish',
  cancelled: 'Stopped',
  removed: 'Removed',
};

export const activityIcon = (m: ActivityItem['module']) => ICON[m];

/** Second line of a row: what is happening, how fast, how long still. */
export function activityDetail(i: ActivityItem): string {
  if (i.status === 'waiting') return 'Waiting for its turn';
  const parts = [phaseLabel(i.phase)];
  if (i.speed_bps) parts.push(formatSpeed(i.speed_bps));
  if (i.eta_secs) parts.push(`${formatEta(i.eta_secs)} left`);
  return parts.join(', ');
}

/**
 * The pill in the title bar. It exists only while something is running or has
 * just ended, on every page: a download started from Home stays in sight.
 */
export const LiveIsland: React.FC<{ onNavigate: (m: ModuleId) => void }> = ({ onNavigate }) => {
  const { items, recent } = useActivity();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const still = isMotionDisabled();
  const last = recent[0];
  const show = items.length > 0 || Boolean(last);

  useEffect(() => {
    if (!show) setOpen(false);
  }, [show]);

  useEffect(() => {
    if (!open) return undefined;
    const away = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('pointerdown', away);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('pointerdown', away);
      window.removeEventListener('keydown', key);
    };
  }, [open]);

  const measured = items.filter((i) => i.progress_pct !== null);
  const overall = measured.length
    ? measured.reduce((a, i) => a + (i.progress_pct ?? 0), 0) / measured.length
    : null;
  const speed = items.reduce((a, i) => a + (i.speed_bps ?? 0), 0);
  const first = items[0];
  // A result is shown for a moment even while other work goes on.
  const result = last && Date.now() - last.at < 2600 ? last : items.length ? null : last;
  const Icon = first ? ICON[first.module] : Globe;

  const text = result
    ? result.title || DONE[result.status]
    : items.length === 1
      ? first.title
      : `${items.length} in progress`;
  const value = result
    ? DONE[result.status]
    : items.length === 1 && first.progress_pct !== null
      ? `${Math.round(first.progress_pct)}%`
      : speed > 0
        ? formatSpeed(speed)
        : items.length === 1
          ? phaseLabel(first.phase)
          : '';

  return (
    <div ref={root} className="nx-island-root">
      <span className="sr-only" role="status">
        {result ? `${DONE[result.status]}: ${result.title}` : ''}
      </span>
      <AnimatePresence initial={false}>
        {show && (
          <motion.div
            key="island"
            initial={still ? false : { opacity: 0, scale: 0.72, width: 0 }}
            animate={{ opacity: 1, scale: 1, width: 'auto' }}
            exit={still ? { opacity: 0 } : { opacity: 0, scale: 0.72, width: 0 }}
            transition={still ? { duration: 0 } : { type: 'spring', stiffness: 360, damping: 30 }}
            className="nx-island-clip"
          >
            <button
              type="button"
              className="nx-island"
              data-testid="live-island"
              data-state={result?.status ?? 'running'}
              aria-expanded={open}
              aria-label={`Activity: ${text} ${value}`}
              onClick={() => setOpen((o) => !o)}
            >
              {result ? (
                <span className="nx-island-done">
                  {result.status === 'completed' ? (
                    <Check className="w-3.5 h-3.5" />
                  ) : result.status === 'failed' ? (
                    <CircleAlert className="w-3.5 h-3.5" />
                  ) : (
                    <X className="w-3.5 h-3.5" />
                  )}
                </span>
              ) : (
                <ProgressRing value={overall} size={24} stroke={2.5}>
                  <Icon className="w-3 h-3" />
                </ProgressRing>
              )}
              <span className="nx-island-text">{text}</span>
              {value && <span className="nx-island-value">{value}</span>}
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {open && show && (
          <motion.div
            key="panel"
            initial={still ? false : { opacity: 0, y: -8, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={still ? { opacity: 0 } : { opacity: 0, y: -6, scale: 0.97 }}
            transition={still ? { duration: 0 } : { type: 'spring', stiffness: 420, damping: 34 }}
            className="nx-island-panel nexus-floating-surface"
            data-testid="live-island-panel"
            role="dialog"
            aria-label="Activity"
          >
            {items.map((i) => {
              const RowIcon = ICON[i.module];
              return (
                <div key={i.id} className="nx-act-row">
                  <button
                    type="button"
                    className="nx-act-open"
                    onClick={() => {
                      setOpen(false);
                      onNavigate(i.module);
                    }}
                  >
                    <ProgressRing value={i.status === 'waiting' ? 0 : i.progress_pct} size={34} stroke={3}>
                      <RowIcon className="w-3.5 h-3.5" />
                    </ProgressRing>
                    <span className="min-w-0 flex-1">
                      <span className="nx-act-title">{i.title}</span>
                      <span className="nx-act-sub">{activityDetail(i)}</span>
                    </span>
                    {i.progress_pct !== null && i.status !== 'waiting' && (
                      <span className="nx-act-pct">{Math.round(i.progress_pct)}%</span>
                    )}
                  </button>
                  {i.can_cancel && (
                    <button
                      type="button"
                      className="nx-icon-btn"
                      aria-label={`Stop ${i.title}`}
                      title="Stop"
                      onClick={() => void cancelActivity(i).catch(() => undefined)}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              );
            })}
            {recent.map((r) => (
              <div key={`${r.id}-done`} className="nx-act-row nx-act-ended" data-state={r.status}>
                <button
                  type="button"
                  className="nx-act-open"
                  onClick={() => {
                    setOpen(false);
                    onNavigate(r.module);
                  }}
                >
                  <span className="nx-island-done">
                    {r.status === 'completed' ? <Check className="w-3.5 h-3.5" /> : <CircleAlert className="w-3.5 h-3.5" />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="nx-act-title">{r.title}</span>
                    <span className="nx-act-sub">{DONE[r.status]}</span>
                  </span>
                </button>
              </div>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
