/** File Converter at work: what the file was runs out as what it becomes fills up, as far as the engine really is. */
import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AnimatedNumber } from '../../components/motionKit';
import { formatBytes } from '../../api/client';
import type { ConversionJob } from '../../types/nexus';
import { isMotionDisabled, SPRING } from '../../utils/motion';

const STAYS_MS = 5000;

/** The file in hand, or the one just finished for a few seconds. */
export function useLiveJob(jobs: ConversionJob[] | null): ConversionJob | null {
  const now = jobs?.find((j) => j.status === 'converting');
  const [id, setId] = useState<string | null>(null);
  useEffect(() => {
    if (now) setId(now.id);
  }, [now?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const job = now ?? jobs?.find((j) => j.id === id);
  const settled = Boolean(job && job.status !== 'converting');
  useEffect(() => {
    if (!settled) return undefined;
    const t = window.setTimeout(() => setId(null), job?.status === 'completed' ? STAYS_MS : 0);
    return () => window.clearTimeout(t);
  }, [settled, job?.id, job?.status]);
  return id && job ? job : null;
}

/** A sheet with a level of colour in it; the surface moves only while something flows. */
const Sheet: React.FC<{ word: string; level: number; side: 'from' | 'to' }> = ({ word, level, side }) => (
  <span className="fm-sheet" data-side={side} style={{ ['--level' as string]: level }}>
    <i>
      <svg viewBox="0 0 240 20" preserveAspectRatio="none"><path d="M0 10Q30 0 60 10T120 10T180 10T240 10V20H0Z" /></svg>
    </i>
    <b>{word}</b>
    <b aria-hidden="true">{word}</b>
  </span>
);

export const MorphLive: React.FC<{ job: ConversionJob | null }> = ({ job: current }) => {
  const still = isMotionDisabled();
  const last = useRef(current);
  if (current) last.current = current;
  const job = last.current;
  const done = job?.status === 'completed';
  const pct = job && job.progress_pct > 0 ? job.progress_pct : null;
  const level = done ? 1 : (pct ?? 0) / 100;
  return (
    <AnimatePresence initial={false}>
      {current && job && (
        <motion.section
          key="morph"
          className="nx-card fm-live"
          data-testid="converter-live"
          data-state={done ? 'done' : pct === null ? 'waiting' : 'work'}
          initial={still ? false : { opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: 190 }}
          exit={still ? undefined : { opacity: 0, height: 0 }}
          transition={still ? { duration: 0 } : { type: 'spring', ...SPRING.move }}
        >
          <div className="fm-pair" aria-hidden="true">
            <Sheet word={job.source_format.toUpperCase().slice(0, 5)} level={1 - level} side="from" />
            <span className="fm-stream"><i /><i /><i /></span>
            <Sheet word={job.target_format.toUpperCase().slice(0, 5)} level={level} side="to" />
          </div>
          <div className="fm-text">
            <strong title={job.source_name}>{job.source_name}</strong>
            <b>{done ? 'Converted' : pct === null ? 'Working on it' : <AnimatedNumber value={pct} format={(v) => `${Math.floor(v)}%`} />}</b>
            <small>{done && job.output_bytes ? `${job.target_format.toUpperCase()}, ${formatBytes(job.output_bytes)}` : `${job.source_format.toUpperCase()} to ${job.target_format.toUpperCase()}`}</small>
          </div>
        </motion.section>
      )}
    </AnimatePresence>
  );
};
