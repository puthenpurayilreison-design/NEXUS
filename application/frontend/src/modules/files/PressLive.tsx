import React, { useEffect, useMemo, useRef, useState } from 'react';
import { SPRING } from '../../utils/motion';
import { AnimatePresence, motion } from 'framer-motion';
import { formatBytes } from '../../api/client';
import { AnimatedNumber } from '../../components/motionKit';
import { Tool3D, tool3dWorks } from '../../tool3d/Tool3D';
import type { PressData } from '../../tool3d/list';
import type { CompressionJob } from '../../types/nexus';
import { extOf } from './bench';

const COLOR: Record<string, string> = { pdf: '#ff4d5e', image: '#ff9f2e', video: '#3d8bff', archive: '#9a6bff' };
/** how long the finished file stays between the plates */
const STAYS_MS = 6000;

/** The file that is in the press: the one being made smaller, or the one just finished for a few seconds. */
export function usePressJob(jobs: CompressionJob[] | null): CompressionJob | null {
  const now = jobs?.find((j) => j.status === 'compressing');
  const [id, setId] = useState<string | null>(null);
  useEffect(() => {
    if (now) setId(now.id);
  }, [now?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const job = now ?? jobs?.find((j) => j.id === id);
  const settled = job && job.status !== 'compressing';
  useEffect(() => {
    if (!settled) return undefined;
    const t = window.setTimeout(() => setId(null), job.status === 'completed' ? STAYS_MS : 0);
    return () => window.clearTimeout(t);
  }, [settled, job?.id, job?.status]);
  return id && job ? job : null;
}

/** The press at work. Its plates follow the engine's own progress. */
export const PressLive: React.FC<{ job: CompressionJob | null }> = ({ job: current }) => {
  const [works] = useState(tool3dWorks);
  // Kept while the card closes.
  const last = useRef(current);
  if (current) last.current = current;
  const job = last.current;
  const done = job?.status === 'completed';
  const pct = job && job.progress_pct > 0 ? job.progress_pct : null;
  const left = done && job.compressed_bytes ? Math.min(1, job.compressed_bytes / Math.max(1, job.original_bytes)) : null;
  const ext = job ? extOf(job.source_name).toUpperCase() || (job.category === 'archive' ? 'ZIP' : '') : '';
  const data = useMemo<PressData>(
    () => ({ mode: done ? 'done' : 'work', progress: pct === null ? null : pct / 100, left, ext, color: COLOR[job?.category ?? ''] ?? '#6fa8ff' }),
    [done, pct, left, ext, job?.category]
  );
  if (!works) return null;
  return (
    <AnimatePresence initial={false}>
      {current && job && (
        <motion.section
          key="press"
          className="nx-card fw-live"
          data-testid="compressor-live"
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: 232 }}
          exit={{ opacity: 0, height: 0 }}
          transition={{ type: 'spring', ...SPRING.move }}
        >
          <Tool3D id="press" data={data} className="fw-live-3d" />
          <div>
            <strong title={job.source_name}>{job.source_name}</strong>
            <b>{done && left !== null ? <AnimatedNumber value={job.compressed_bytes ?? 0} format={(v) => formatBytes(v)} /> : pct === null ? 'Working on it' : <AnimatedNumber value={pct} format={(v) => `${Math.floor(v)}%`} />}</b>
            <small>{done ? (left !== null && left < 0.995 ? `${Math.round((1 - left) * 100)}% smaller than before, ${formatBytes(job.original_bytes)}` : 'It was already as small as it gets') : `${formatBytes(job.original_bytes)} before`}</small>
          </div>
        </motion.section>
      )}
    </AnimatePresence>
  );
};
