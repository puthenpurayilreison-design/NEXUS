import React, { useMemo, useState } from 'react';
import { SPRING } from '../../utils/motion';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, CircleAlert, Play, Square } from 'lucide-react';
import type { MediaHistoryEntry, ModuleId } from '../../types/nexus';
import { formatEta, formatSpeed } from '../../api/client';
import { ActionMenu } from '../../components/ActionMenu';
import { GlassButton } from '../../components/GlassUI';
import { LiveChart } from '../../components/LiveChart';
import { ProgressRing } from '../../components/motionKit';
import { Flag, useLanded } from '../../components/sea';
import { phaseLabel } from '../../state/activity';
import { isMotionDisabled } from '../../utils/motion';
import { detectMediaPlatform } from '../../utils/platformDetect';
import { again, entryActions, type Notify } from './actions';
import { Cover } from './Cover';
import { amount, entryKind, explain, isActive, measured, siteOf, type Fix } from './model';
import { removeMedia, stopAllMedia, stopMedia, type MediaSnapshot } from './mediaStore';

/** The ring of a download in the colour of where it comes from. */
const RING: Record<string, string> = { youtube: '#ff3b3b', tiktok: '#fe2c55', instagram: '#d62976', facebook: '#1877f2', x: 'var(--text-primary)' };
const ringColor = (url: string): string | undefined => {
  const p = detectMediaPlatform(url);
  return p ? RING[p] : undefined;
};

/** Finished since NEXUS was opened: older ones live in the library. */
export const OPENED_AT = Date.now();
const SHOWN_FINISHED = 6;

function subtitle(e: MediaHistoryEntry): string {
  if (e.status === 'queued') return 'Waiting for its turn';
  if (e.status === 'completed') return e.file_missing ? 'The file was moved or deleted' : [e.quality, siteOf(e.platform, e.source_url)].filter(Boolean).join(', ');
  if (e.status === 'cancelled') return 'Stopped';
  const parts = [phaseLabel(e.phase), amount(e)];
  if (e.speed_bps) parts.push(formatSpeed(e.speed_bps));
  if (e.eta_secs) parts.push(`${formatEta(e.eta_secs)} left`);
  return parts.filter(Boolean).join(', ');
}

export const JobRow: React.FC<{
  e: MediaHistoryEntry;
  onOpen: (e: MediaHistoryEntry) => void;
  onDelete: (e: MediaHistoryEntry) => void;
  onFix: (f: Fix) => void;
  notify: Notify;
}> = ({ e, onOpen, onDelete, onFix, notify }) => {
  const [details, setDetails] = useState(false);
  const still = isMotionDisabled();
  const active = isActive(e);
  const pct = measured(e);
  const ready = e.status === 'completed' && !e.file_missing;
  const why = e.status === 'failed' ? explain(e.error_msg ?? '') : null;
  const landed = useLanded([{ id: e.id, done: ready, made: e.created_at }]).has(e.id);
  return (
    <motion.li
      layout={still ? false : 'position'}
      initial={still ? false : { opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      exit={still ? undefined : { opacity: 0, scale: 0.97, transition: { duration: 0.16 } }}
      transition={still ? { duration: 0 } : { type: 'spring', ...SPRING.move }}
      className="md-job"
      data-testid={`media-queue-item-${e.id}`}
      data-status={e.status}
    >
      <button type="button" className="md-job-art" disabled={!ready} onClick={() => onOpen(e)} aria-label={ready ? `Open ${e.title}` : undefined} tabIndex={ready ? 0 : -1}>
        <Cover path={e.cover_path} url={e.thumbnail_url} kind={entryKind(e)} />
        {ready && (
          <span className="md-job-play">
            <Play className="w-4 h-4" fill="currentColor" strokeWidth={0} />
          </span>
        )}
      </button>
      {landed && <Flag />}
      <div className="md-job-text">
        <strong title={e.title}>{e.title}</strong>
        <small>{why ? `${why.title}. ${why.text}` : subtitle(e)}</small>
        {why?.raw && (
          <button type="button" className="md-link" aria-expanded={details} onClick={() => setDetails((d) => !d)}>
            {details ? 'Hide details' : 'Details'}
          </button>
        )}
        {details && why?.raw && <code className="md-raw">{why.raw}</code>}
      </div>
      <div className="md-job-do">
        {active && (
          <button type="button" className="md-stop" aria-label={`Stop ${e.title}`} title="Stop" onClick={() => void stopMedia(e.id)}>
            <ProgressRing value={e.status === 'queued' ? 0 : pct} size={36} stroke={3} color={ringColor(e.source_url)}>
              <Square className="w-2.5 h-2.5" fill="currentColor" strokeWidth={0} />
            </ProgressRing>
          </button>
        )}
        {ready && (
          <button type="button" className="md-open" onClick={() => onOpen(e)}>
            Open
          </button>
        )}
        {why && why.fix && why.fix !== 'retry' && why.fix !== 'as-file' && (
          <button type="button" className="md-open" onClick={() => onFix(why.fix)}>
            {why.fix === 'update-engine' ? 'Update engine' : 'Set up'}
          </button>
        )}
        {(e.status === 'failed' || e.status === 'cancelled' || (e.status === 'completed' && e.file_missing)) && (
          <button type="button" className="md-open" onClick={() => again(e, notify)}>
            {e.status === 'completed' ? 'Download again' : 'Try again'}
          </button>
        )}
        {!active && <ActionMenu label={`More for ${e.title}`} actions={entryActions(e, notify, onDelete)} />}
      </div>
    </motion.li>
  );
};

/** What is arriving, what waits, and what has just ended. */
export const QueuePanel: React.FC<{
  store: MediaSnapshot;
  /** Shown by the card above already. */
  except: string[];
  onOpen: (e: MediaHistoryEntry) => void;
  onDelete: (e: MediaHistoryEntry) => void;
  onFix: (f: Fix) => void;
  onNavigate: (m: ModuleId) => void;
  onLibrary: () => void;
  notify: Notify;
}> = ({ store, except, onOpen, onDelete, onFix, onNavigate, onLibrary, notify }) => {
  const { history } = store;
  const active = useMemo(() => store.active.filter((e) => !except.includes(e.id)), [store.active, except]);
  const running = active.filter((e) => e.status === 'downloading');
  const waiting = active.length - running.length;
  const ended = useMemo(() => {
    const now = new Set(active.map((e) => e.id));
    return history
      .filter((e) => !isActive(e) && !now.has(e.id) && !except.includes(e.id) && new Date(e.completed_at || e.created_at).getTime() >= OPENED_AT)
      .sort((a, b) => (b.completed_at || b.created_at).localeCompare(a.completed_at || a.created_at))
      .slice(0, SHOWN_FINISHED);
  }, [history, active, except]);
  const speed = store.speed[store.speed.length - 1] ?? 0;
  const chart = store.speed.some((v) => v > 0) && active.length > 0;
  const series = useMemo(() => [{ id: 'speed', label: 'Speed', color: 'var(--viz-down)', values: store.speed, fill: true }], [store.speed]);

  if (!active.length && !ended.length) return null;
  return (
    <section className="nx-card md-queue" data-testid="media-live-queue" aria-label="Downloads">
      <div className="md-queue-head">
        <div>
          <h3>
            {active.length ? 'Downloads' : 'Just finished'}
            {active.length > 0 && <span className="home-count">{active.length}</span>}
          </h3>
          {waiting > 0 && store.maxParallel > 0 && (
            <p>
              {store.maxParallel === 1 ? 'One at a time' : `${store.maxParallel} at a time`}, {waiting} waiting.{' '}
              <button type="button" className="md-link" onClick={() => onNavigate('settings')}>
                Change
              </button>
            </p>
          )}
        </div>
        {active.length > 0 && speed > 0 && <span className="md-speed">{formatSpeed(speed)}</span>}
        {active.length > 1 && (
          <GlassButton size="sm" variant="ghost" onClick={() => void stopAllMedia()}>
            Stop all
          </GlassButton>
        )}
        {!active.length && (
          <GlassButton size="sm" variant="ghost" onClick={onLibrary}>
            Open the library
          </GlassButton>
        )}
      </div>
      <AnimatePresence initial={false}>
        {chart && (
          <motion.div
            className="overflow-hidden"
            initial={isMotionDisabled() ? false : { height: 0, opacity: 0 }}
            animate={{ height: 118, opacity: 1 }}
            exit={isMotionDisabled() ? undefined : { height: 0, opacity: 0 }}
            transition={{ duration: isMotionDisabled() ? 0 : 0.34, ease: [0.22, 1, 0.36, 1] }}
          >
            <LiveChart timestamps={store.speedAt} series={series} windowMs={60_000} format={formatSpeed} height={110} label="Download speed, last minute" testId="media-speed-chart" />
          </motion.div>
        )}
      </AnimatePresence>
      <ul className="md-jobs">
        <AnimatePresence initial={false} mode="popLayout">
          {[...active, ...ended].map((e) => (
            <JobRow key={e.id} e={e} onOpen={onOpen} onDelete={onDelete} onFix={onFix} notify={notify} />
          ))}
        </AnimatePresence>
      </ul>
    </section>
  );
};

/** Small state mark used by the list of links. */
export const StateMark: React.FC<{ e: MediaHistoryEntry }> = ({ e }) => {
  if (isActive(e)) {
    return (
      <button type="button" className="md-stop" aria-label={`Stop ${e.title}`} title="Stop" onClick={() => void stopMedia(e.id)}>
        <ProgressRing value={e.status === 'queued' ? 0 : measured(e)} size={28} stroke={2.5}>
          <Square className="w-2 h-2" fill="currentColor" strokeWidth={0} />
        </ProgressRing>
      </button>
    );
  }
  if (e.status === 'completed') return <span className="md-mark" data-tone="good"><Check className="w-4 h-4" strokeWidth={2.6} /></span>;
  return <span className="md-mark" data-tone="bad"><CircleAlert className="w-4 h-4" /></span>;
};

export const forget = (id: string) => void removeMedia(id, false).catch(() => undefined);
