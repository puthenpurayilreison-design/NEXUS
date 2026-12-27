import React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, Download, FolderOpen, Play, RotateCcw, Square } from 'lucide-react';
import type { MediaHistoryEntry } from '../../types/nexus';
import { formatEta, formatSpeed } from '../../api/client';
import { GlassButton } from '../../components/GlassUI';
import { AnimatedNumber, ProgressRing } from '../../components/motionKit';
import { phaseLabel } from '../../state/activity';
import { isMotionDisabled } from '../../utils/motion';
import { heroGlass } from '../../utils/pointerLight';
import { amount, explain, isActive, measured } from './model';

export type GetStep = 'idle' | 'busy' | 'done' | 'failed';

export interface Tracked {
  step: GetStep;
  /** Percent of everything asked for, `null` while nothing measures it. */
  pct: number | null;
  title: string;
  detail: string;
  entries: MediaHistoryEntry[];
}

/** One answer for one or many files asked for together. */
export function track(entries: MediaHistoryEntry[]): Tracked {
  const none: Tracked = { step: 'idle', pct: null, title: '', detail: '', entries };
  if (!entries.length) return none;
  const running = entries.filter(isActive);
  const done = entries.filter((e) => e.status === 'completed');
  const bad = entries.filter((e) => e.status === 'failed');
  if (running.length) {
    if (entries.length === 1) {
      const e = running[0];
      const waiting = e.status === 'queued';
      const parts = [
        amount(e),
        e.speed_bps ? formatSpeed(e.speed_bps) : '',
        e.eta_secs ? `${formatEta(e.eta_secs)} left` : '',
      ].filter(Boolean);
      return {
        ...none,
        step: 'busy',
        pct: waiting ? null : measured(e),
        title: waiting ? 'Waiting for its turn' : phaseLabel(e.phase),
        detail: parts.join(', '),
      };
    }
    const part = running.reduce((a, e) => a + (measured(e) ?? 0) / 100, 0);
    const speed = running.reduce((a, e) => a + (e.speed_bps ?? 0), 0);
    return {
      ...none,
      step: 'busy',
      pct: ((entries.length - running.length + part) / entries.length) * 100,
      title: `${entries.length - running.length} of ${entries.length} finished`,
      detail: speed ? formatSpeed(speed) : '',
    };
  }
  if (done.length) {
    return {
      ...none,
      step: 'done',
      title: entries.length === 1 ? 'Saved' : `${done.length} of ${entries.length} saved`,
      detail: bad.length ? `${bad.length} did not work, see below` : '',
    };
  }
  if (bad.length) return { ...none, step: 'failed', title: explain(bad[0].error_msg ?? '').title };
  return none;
}

// The words change inside a pane that never leaves: the button shrinks
// into the ring and grows back into Open (width in media.css), so the
// label only softens and settles — it must not vanish and reappear, or
// the morph reads as one button dying and another being born.
const swap = {
  initial: { opacity: 0, scale: 0.92 },
  animate: { opacity: 1, scale: 1 },
  exit: { opacity: 0, scale: 0.92, transition: { duration: 0.12 } },
  transition: { duration: 0.22, delay: 0.05 },
};

/**
 * One button for the whole life of a download: it offers the file, shrinks to a
 * ring while the file arrives (press it to stop) and grows back into "Play".
 */
export const GetButton: React.FC<{
  state: Tracked;
  label: string;
  size: string;
  disabled?: boolean;
  starting?: boolean;
  look: React.CSSProperties;
  color: string;
  onStart: () => void;
  onStop: () => void;
  onOpen: () => void;
  onFolder: () => void;
}> = ({ state, label, size, disabled, starting, look, color, onStart, onStop, onOpen, onFolder }) => {
  const still = isMotionDisabled();
  const step: GetStep = starting && state.step !== 'busy' ? 'busy' : state.step;
  const main = React.useRef<HTMLButtonElement>(null);
  // The one filled button of the page bends what is behind it at its edge,
  // in every step but busy: a ring that is shrinking keeps the drawn pane.
  React.useEffect(() => heroGlass(main.current, step !== 'busy' && !(step === 'idle' && disabled)), [step, disabled]);
  const anim = still ? { transition: { duration: 0 } } : swap;
  const multi = state.entries.length > 1;

  return (
    <div className="md-get" data-step={step}>
      <button
        ref={main}
        type="button"
        data-testid="media-download-btn"
        data-step={step}
        className="md-get-main"
        style={look}
        disabled={step === 'idle' && disabled}
        aria-label={step === 'busy' ? 'Stop' : undefined}
        title={step === 'busy' ? 'Stop' : undefined}
        onClick={() => {
          if (step === 'busy') onStop();
          else if (step === 'done') onOpen();
          else onStart();
        }}
      >
        <AnimatePresence initial={false} mode="popLayout">
          {step === 'busy' ? (
            <motion.span key="busy" className="md-get-ring" {...anim}>
              <ProgressRing value={starting && state.step !== 'busy' ? null : state.pct} size={54} stroke={4} color={color} label={state.title}>
                <Square className="w-3.5 h-3.5" fill="currentColor" strokeWidth={0} />
              </ProgressRing>
            </motion.span>
          ) : step === 'done' ? (
            <motion.span key="done" className="md-get-label" {...anim}>
              {multi ? <FolderOpen className="w-5 h-5" /> : <Play className="w-5 h-5" fill="currentColor" strokeWidth={0} />}
              {multi ? 'Show in folder' : 'Open'}
            </motion.span>
          ) : (
            <motion.span key="idle" className="md-get-label" {...anim}>
              {step === 'failed' ? <RotateCcw className="w-5 h-5" /> : <Download className="w-5 h-5" />}
              {step === 'failed' ? 'Try again' : label}
              {size && step === 'idle' && <em>{size}</em>}
            </motion.span>
          )}
        </AnimatePresence>
      </button>

      <AnimatePresence initial={false} mode="popLayout">
        {step !== 'idle' && (
          <motion.div
            key={step}
            className="md-get-side"
            role="status"
            initial={still ? false : { opacity: 0, x: -8 }}
            animate={{ opacity: 1, x: 0 }}
            exit={still ? undefined : { opacity: 0, transition: { duration: 0.1 } }}
            transition={{ duration: still ? 0 : 0.24, delay: still ? 0 : 0.08 }}
          >
            <span className="min-w-0">
              <strong>
                {step === 'done' && <Check className="w-4 h-4" />}
                {step === 'busy' && state.step !== 'busy' ? 'Starting' : state.title}
              </strong>
              {state.detail && <small>{state.detail}</small>}
            </span>
            {step === 'busy' && state.pct !== null && <b><AnimatedNumber value={state.pct} format={(v) => `${Math.floor(v)}%`} /></b>}
            {step === 'done' && !multi && (
              <GlassButton variant="ghost" onClick={onFolder}>
                <FolderOpen className="w-4 h-4" /> Show in folder
              </GlassButton>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
