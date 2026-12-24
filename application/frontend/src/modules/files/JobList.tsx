import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Flag, useLanded } from '../../components/sea';
import { nextActions, NextSteps } from '../../components/NextSteps';
import { SPRING } from '../../utils/motion';
import { AnimatePresence, motion } from 'framer-motion';
import { CircleAlert, Download, Eye, FolderOpen, ListX, RotateCcw, Square, Trash2 } from 'lucide-react';
import { formatBytes, nexusRpc, openOutputFile, revealOutputFile, saveOutputFile } from '../../api/client';
import { ActionMenu, type MenuAction } from '../../components/ActionMenu';
import { ConfirmDialog, GlassButton } from '../../components/GlassUI';
import { fileKind, QuickLook, type QuickLookItem } from '../../components/QuickLook';
import { ProgressRing } from '../../components/motionKit';
import { pokeActivity } from '../../state/activity';
import { isMotionDisabled } from '../../utils/motion';
import { FileThumb } from './FileThumb';
import type { Kind } from './formats';

/** `as`: the sign and the title it has in the island, for what is not just "done". */
export type Notify = (msg: string, tone?: 'success' | 'error' | 'info', as?: { kind: string; title: string; open?: () => void }) => void;

export const said = (e: unknown, other: string): string => (e instanceof Error ? e.message.replace(/^\w+ error: /i, '') : other);

/** A finished or running job, the same for every tool. */
export interface FileJob {
  id: string;
  /** When it was started. */
  made: string;
  title: string;
  state: 'waiting' | 'running' | 'done' | 'failed' | 'stopped';
  detail: React.ReactNode;
  /** The reason it failed, or a remark about the result. */
  note?: string | null;
  pct: number | null;
  path: string;
  size: number | null;
  kind: Kind;
  ext: string;
  picture?: string | null;
  /** What was made is a folder. */
  folder?: boolean;
  more?: MenuAction[];
  side?: React.ReactNode;
}

/** The list of one tool. Asks often while something runs, seldom otherwise. */
export function useJobs<T extends { status: string }>(cmd: string): { jobs: T[] | null; refresh: () => Promise<void> } {
  const [jobs, setJobs] = useState<T[] | null>(null);
  const asking = useRef(false);
  const refresh = useCallback(async () => {
    if (asking.current) return;
    asking.current = true;
    try {
      const next = await nexusRpc<T[]>(cmd);
      // An unchanged answer must not draw two hundred rows again.
      setJobs((old) => (old && JSON.stringify(old) === JSON.stringify(next) ? old : next));
    } catch {
      // The next question will tell.
    } finally {
      asking.current = false;
    }
  }, [cmd]);
  const busy = Boolean(jobs?.some((j) => j.status === 'queued' || j.status === 'converting' || j.status === 'compressing'));
  useEffect(() => {
    void refresh();
    const tick = () => {
      if (!document.hidden) void refresh();
    };
    const id = window.setInterval(tick, busy ? 600 : 4000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [busy, refresh]);
  return { jobs, refresh };
}

const FIRST = 24;
const LOOKS = new Set(['video', 'audio', 'image', 'pdf']);
const READS = new Set(['txt', 'csv', 'md', 'log', 'tsv']);

const nameOf = (j: FileJob): string => j.path.split(/[\\/]/).pop() || j.title;

export const JobList: React.FC<{
  jobs: FileJob[];
  /** "converter" or "compressor": the commands have the same endings. */
  tool: 'converter' | 'compressor';
  title: string;
  againLabel: string;
  refresh: () => Promise<void>;
  notify: Notify;
  testId: string;
  rowTestId?: string;
}> = ({ jobs, tool, title, againLabel, refresh, notify, testId, rowTestId }) => {
  const [look, setLook] = useState<QuickLookItem | null>(null);
  const [toDelete, setToDelete] = useState<FileJob | null>(null);
  const shownDelete = useRef<FileJob | null>(null);
  if (toDelete) shownDelete.current = toDelete;
  const [all, setAll] = useState(false);
  const still = isMotionDisabled();

  const landed = useLanded(jobs.map((j) => ({ id: j.id, done: j.state === 'done', made: j.made })));

  const send = async (cmd: string, args: Record<string, unknown>, wrong: string): Promise<boolean> => {
    try {
      await nexusRpc(`${tool}_${cmd}`, args);
      return true;
    } catch (e: unknown) {
      notify(said(e, wrong), 'error');
      return false;
    } finally {
      pokeActivity();
      await refresh();
    }
  };
  const again = (j: FileJob) => void send('retry', { id: j.id }, 'It could not be started again.');
  const show = (j: FileJob) => void revealOutputFile(j.path).then((ok) => ok || notify('The folder could not be opened.', 'error'));
  const open = (j: FileJob) => {
    if (j.folder) return show(j);
    if (LOOKS.has(fileKind(j.path)) || READS.has(j.ext)) setLook({ path: j.path, title: j.path.split(/[\\/]/).pop() ?? j.title, size: j.size });
    else void openOutputFile(j.path).catch((e: unknown) => notify(said(e, 'The file could not be opened.'), 'error'));
  };
  const remove = async (j: FileJob, file: boolean) => {
    try {
      const r = await nexusRpc<{ file_deleted: boolean }>(`${tool}_delete`, { id: j.id, delete_file: file });
      if (file) notify(r.file_deleted ? `The ${j.folder ? 'folder' : 'file'} is in the recycle bin.` : `Removed from the list. The ${j.folder ? 'folder' : 'file'} was already gone.`, 'success');
    } catch (e: unknown) {
      notify(said(e, 'It could not be removed.'), 'error');
    }
    await refresh();
  };

  const actions = (j: FileJob): MenuAction[] => {
    const list: MenuAction[] = [];
    if (j.state === 'done') {
      list.push(
        ...(j.more ?? []),
        ...(!j.folder && LOOKS.has(fileKind(j.path)) ? [{ id: 'play', label: 'Open in your own program', icon: Eye, run: () => void openOutputFile(j.path).catch((e: unknown) => notify(said(e, 'The file could not be opened.'), 'error')) }] : []),
        ...(j.folder ? [] : [{ id: 'folder', label: 'Show in folder', icon: FolderOpen, run: () => show(j) }, { id: 'copy', label: 'Save a copy', icon: Download, run: () => void saveOutputFile(j.path, j.path.split(/[\\/]/).pop()).then((ok) => ok || notify('The file is not there any more.', 'error')) }]),
        { id: 'again', label: againLabel, icon: RotateCcw, apart: true, run: () => again(j) }
      );
    }
    list.push({ id: 'remove', label: 'Remove from the list', icon: ListX, apart: j.state !== 'done' ? undefined : false, run: () => void remove(j, false) });
    if (j.state === 'done' && !j.folder) list.splice(-1, 0, ...nextActions({ path: j.path, name: nameOf(j), size: j.size }, tool, notify));
    if (j.state === 'done') list.push({ id: 'delete', label: j.folder ? 'Delete the folder' : 'Delete the file', icon: Trash2, danger: true, run: () => setToDelete(j) });
    return list;
  };

  if (!jobs.length) return null;
  const active = jobs.filter((j) => j.state === 'running' || j.state === 'waiting').length;
  const ended = jobs.length - active;
  const newest = jobs.find((j) => j.state === 'done');
  const shown = all ? jobs : jobs.slice(0, Math.max(FIRST, active));
  return (
    <section className="fw-jobs" data-testid={testId}>
      <div className="md-recent-head">
        <h3>
          {title}
          {active > 0 && <span className="home-count">{active}</span>}
        </h3>
        {ended > 0 && (
          <GlassButton
            size="sm"
            variant="ghost"
            onClick={() =>
              void nexusRpc<{ removed: number }>(`${tool}_clear_history`)
                .then((r) => notify(r.removed === 1 ? '1 entry removed. The file is untouched.' : `${r.removed} entries removed. The files are untouched.`, 'success'))
                .catch((e: unknown) => notify(said(e, 'The list could not be cleared.'), 'error'))
                .finally(() => void refresh())
            }
          >
            Clear the list
          </GlassButton>
        )}
      </div>
      <ul className="nx-card dl-list">
        <AnimatePresence initial={false} mode="popLayout">
          {shown.map((j) => {
            const live = j.state === 'running' || j.state === 'waiting';
            return (
              <motion.li
                key={j.id}
                layout={still ? false : 'position'}
                initial={still ? false : { opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={still ? undefined : { opacity: 0, scale: 0.97, transition: { duration: 0.15 } }}
                transition={still ? { duration: 0 } : { type: 'spring', ...SPRING.move }}
                className="dl-row"
                data-status={j.state === 'failed' ? 'failed' : j.state}
                data-testid={rowTestId}
              >
                <FileThumb kind={j.kind} ext={j.ext} src={j.picture} folder={j.folder}>
                  {landed.has(j.id) && j.state === 'done' && <Flag />}
                  {j.state === 'failed' && (
                    <b className="fw-bad">
                      <CircleAlert className="w-3 h-3" strokeWidth={2.6} />
                    </b>
                  )}
                </FileThumb>
                <span className="dl-text">
                  <strong title={j.title}>{j.title}</strong>
                  <small>{j.state === 'failed' ? j.note || 'It did not work' : j.detail}</small>
                  {j.state === 'done' && j.note && <small className="fw-remark">{j.note}</small>}
                </span>
                {j.state === 'done' && j.side}
                <span className="md-job-do">
                  {live && (
                    <button type="button" className="md-stop" aria-label={`Stop ${j.title}`} title="Stop" onClick={() => void send('cancel', { id: j.id }, 'It could not be stopped.')}>
                      <ProgressRing value={j.state === 'waiting' ? 0 : j.pct} size={36} stroke={3}>
                        <Square className="w-2.5 h-2.5" fill="currentColor" strokeWidth={0} />
                      </ProgressRing>
                    </button>
                  )}
                  {j.state === 'done' && (
                    <button type="button" className="md-open" onClick={() => open(j)}>
                      Open
                    </button>
                  )}
                  {(j.state === 'failed' || j.state === 'stopped') && (
                    <button type="button" className="md-open" onClick={() => again(j)}>
                      Try again
                    </button>
                  )}
                  {!live && <ActionMenu label={`More for ${j.title}`} actions={actions(j)} />}
                </span>
                {j === newest && !j.folder && <NextSteps file={{ path: j.path, name: nameOf(j), size: j.size }} from={tool} notify={notify} />}
              </motion.li>
            );
          })}
        </AnimatePresence>
      </ul>
      {shown.length < jobs.length && (
        <button type="button" className="md-link justify-self-center" onClick={() => setAll(true)}>
          Show all {jobs.length}
        </button>
      )}
      <QuickLook item={look} onClose={() => setLook(null)} notify={notify} />
      <ConfirmDialog
        open={toDelete !== null}
        title={shownDelete.current?.folder ? 'Delete this folder?' : 'Delete this file?'}
        message={`“${shownDelete.current?.path.split(/[\\/]/).pop() ?? ''}”${shownDelete.current?.size ? ` (${formatBytes(shownDelete.current.size)})` : ''} goes to the recycle bin. The file you started from stays where it is.`}
        confirmLabel={shownDelete.current?.folder ? 'Delete the folder' : 'Delete the file'}
        cancelLabel="Keep it"
        onCancel={() => setToDelete(null)}
        onConfirm={() => {
          if (toDelete) void remove(toDelete, true);
        }}
      />
    </section>
  );
};
