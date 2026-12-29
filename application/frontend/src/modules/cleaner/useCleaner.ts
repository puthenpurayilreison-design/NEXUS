import { useCallback, useEffect, useRef, useState } from 'react';
import type { CleanerBatch, CleanerExecuteProgress, CleanerExecuteResult, CleanerScanProgress, CleanerScanReport } from '../../types/nexus';
import { nexusRpc } from '../../api/client';
import { said, type Notify } from '../files/JobList';
import { poll } from '../../utils/poll';

export interface Target {
  path: string;
  name: string;
  bytes: number;
  modified: number;
  tier: string;
  category: string;
  rule: string;
}
export interface Moved {
  batch: string;
  count: number;
  bytes: number;
  /** Files that stayed, with the reason. */
  stayed: { name: string; why: string }[];
  /** Of these, deleted for good: their space is free now. */
  deleted: number;
  deletedBytes: number;
  /** Written again at once by a running program. */
  cameBack: number;
  /** Programs that hold files or write them again. */
  open: string[];
}

/** Takes what was moved out of a list, so the page needs no new scan. */
export function without(r: CleanerScanReport, gone: Set<string>): CleanerScanReport {
  const groups = r.duplicate_groups
    .map((g) => ({ ...g, files: g.files.filter((f) => !gone.has(f.path)) }))
    .filter((g) => g.files.length > 1)
    .map((g) => ({ ...g, count: g.files.length, redundant_bytes: g.each_bytes * (g.files.length - 1) }));
  return { ...r, candidates: r.candidates.filter((c) => !gone.has(c.path)), largest_files: r.largest_files.filter((f) => !gone.has(f.path)), duplicate_groups: groups, duplicate_reclaimable_bytes: groups.reduce((s, g) => s + g.redundant_bytes, 0) };
}

/** Everything the page asks the engine: look, move, undo, empty. */
export function useCleaner(notify: Notify) {
  const [scan, setScan] = useState<CleanerScanProgress | null>(null);
  const [move, setMove] = useState<CleanerExecuteProgress | null>(null);
  const [bin, setBin] = useState<{ items: number; bytes: number } | null>(null);
  const [batches, setBatches] = useState<CleanerBatch[]>([]);
  const [moved, setMoved] = useState<Moved | null>(null);
  /** Why the bin could not be read, said on the page: it is the first thing asked, and silence looks like an empty bin. */
  const [binWrong, setBinWrong] = useState<string | null>(null);
  /** The bin is being emptied, or a clean-up brought back: with thousands of files it takes a while, and the page says so. */
  const [busy, setBusy] = useState<'empty' | 'undo' | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const refreshBin = useCallback(async () => {
    let wrong: string | null = null;
    const note = (e: unknown) => {
      wrong ??= said(e, 'NEXUS could not look around.');
      return null;
    };
    const [b, list] = await Promise.all([
      nexusRpc<{ items: number; bytes: number } | null>('cleaner_bin').catch(note),
      nexusRpc<CleanerBatch[]>('cleaner_batches').catch(note),
    ]);
    if (!alive.current) return;
    setBin(b);
    if (list) setBatches(list);
    setBinWrong(wrong);
  }, []);

  /** Looks through the usual places, or through one folder. */
  const look = useCallback(async (folder?: string): Promise<CleanerScanReport> => {
    setScan({ scanning: true } as CleanerScanProgress);
    const stop = poll(160, () => nexusRpc<CleanerScanProgress>('cleaner_scan_progress'), (p) => alive.current && p.scanning && setScan(p));
    try {
      return await nexusRpc<CleanerScanReport>('cleaner_scan', { custom_roots: folder ? [folder] : [], include_system_temp_and_caches: !folder, include_downloads_review: !folder, include_duplicates: !folder });
    } finally {
      stop();
      if (alive.current) setScan(null);
    }
  }, []);
  const stopLook = useCallback(() => void nexusRpc('cleaner_cancel_scan').catch(() => undefined), []);

  /** Moves files to the bin. Gives back the paths that are gone from their place. */
  const toBin = useCallback(
    async (targets: Target[], forGood = false): Promise<Set<string> | null> => {
      if (!targets.length) return null;
      setMoved(null);
      setMove({ running: true, percent: 0, total_items: targets.length, processed_items: 0 } as CleanerExecuteProgress);
      const stop = poll(160, () => nexusRpc<CleanerExecuteProgress>('cleaner_execute_progress'), (p) => alive.current && p.running && setMove(p));
      try {
        const r = await nexusRpc<CleanerExecuteResult>('cleaner_execute_trash', {
          confirmed_by_user: true,
          allow_yellow_items: targets.some((t) => t.tier !== 'GREEN'),
          operation_id: crypto.randomUUID(),
          for_good: forGood,
          items: targets.map((t) => ({ path: t.path, expected_size_bytes: t.bytes, expected_modified_unix_ms: t.modified, risk_tier: t.tier, category: t.category, rule_id: t.rule })),
        });
        const stayed = r.records.filter((x) => x.status === 'skipped' || x.status === 'failed');
        const still = new Set(stayed.map((x) => x.original_path));
        const gone = new Set(targets.map((t) => t.path).filter((p) => !still.has(p)));
        if (alive.current) setMoved({ batch: r.batch_id, count: r.moved_count, bytes: r.reclaimed_bytes, stayed: stayed.map((x) => ({ name: x.item_name, why: x.error_msg ?? '' })), deleted: r.deleted_count ?? 0, deletedBytes: r.deleted_bytes ?? 0, cameBack: r.came_back ?? 0, open: r.open_programs ?? [] });
        await refreshBin();
        // Stopped half way: only a new look can tell what is still there.
        return r.moved_count + (r.no_longer_present_count ?? 0) + stayed.length < targets.length ? null : gone;
      } catch (e: unknown) {
        notify(said(e, 'Nothing was removed.'), 'error');
        return new Set();
      } finally {
        stop();
        if (alive.current) setMove(null);
      }
    },
    [notify, refreshBin]
  );
  const stopMove = useCallback(() => void nexusRpc('cleaner_cancel_execute').catch(() => undefined), []);

  const undo = useCallback(
    async (batch: string): Promise<boolean> => {
      setBusy('undo');
      try {
        const r = await nexusRpc<{ restored: number; left: number }>('cleaner_restore_batch', { batch_id: batch });
        const files = (n: number) => (n === 1 ? '1 file is' : `${n} files are`);
        notify(r.left ? `${files(r.restored)} back. ${r.left} could not return: the old place is taken or the bin was emptied.` : `${files(r.restored)} back in place.`, r.left ? 'info' : 'success');
        if (alive.current) setMoved(null);
        await refreshBin();
        return r.restored > 0;
      } catch (e: unknown) {
        notify(said(e, 'It could not be brought back.'), 'error');
        return false;
      } finally {
        if (alive.current) setBusy(null);
      }
    },
    [notify, refreshBin]
  );
  const emptyBin = useCallback(async () => {
    setBusy('empty');
    try {
      const r = await nexusRpc<{ freed_bytes: number }>('cleaner_empty_bin', { confirmed_by_user: true });
      await refreshBin();
      if (alive.current) setMoved(null);
      return r.freed_bytes;
    } catch (e: unknown) {
      notify(said(e, 'The Recycle Bin could not be emptied.'), 'error');
      return null;
    } finally {
      if (alive.current) setBusy(null);
    }
  }, [notify, refreshBin]);

  return { scan, move, bin, batches, binWrong, moved, busy, setMoved, refreshBin, look, stopLook, toBin, stopMove, undo, emptyBin };
}
