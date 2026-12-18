import { useSyncExternalStore } from 'react';
import type { MediaEngineStatus, MediaHistoryEntry } from '../../types/nexus';
import { nexusRpc } from '../../api/client';
import { pokeActivity } from '../../state/activity';

/**
 * What the Media Downloader knows. It lives outside the page, so leaving and
 * coming back finds the same queue, the same library and the same speed chart.
 */
export interface MediaSnapshot {
  ready: boolean;
  /** Running and waiting, oldest first. */
  active: MediaHistoryEntry[];
  /** Everything, newest first. */
  history: MediaHistoryEntry[];
  maxParallel: number;
  engine: MediaEngineStatus | null;
  speedAt: number[];
  speed: number[];
}

const LIMIT = 600;
const BUSY_MS = 600;
const CALM_MS = 2400;
const SPEED_KEEP_MS = 100_000;

let snap: MediaSnapshot = {
  ready: false,
  active: [],
  history: [],
  maxParallel: 0,
  engine: null,
  speedAt: [],
  speed: [],
};
let revision = -1;
let timer: number | null = null;
let asking = false;
let again = false;
let engineTimer: number | null = null;
const readers = new Set<() => void>();

function publish(part: Partial<MediaSnapshot>) {
  snap = { ...snap, ...part };
  readers.forEach((r) => r());
}

function schedule(ms: number) {
  if (timer !== null) window.clearTimeout(timer);
  timer = readers.size ? window.setTimeout(ask, ms) : null;
}

async function ask(): Promise<void> {
  if (asking) {
    again = true;
    return;
  }
  asking = true;
  try {
    const a = await nexusRpc<{ revision: number; max_parallel: number; active: MediaHistoryEntry[] }>('media_activity');
    const part: Partial<MediaSnapshot> = {};
    if (a.active.length || snap.active.length) {
      part.active = a.active;
      const now = Date.now();
      const from = snap.speedAt.findIndex((t) => now - t < SPEED_KEEP_MS);
      const keep = from < 0 ? snap.speedAt.length : from;
      part.speedAt = [...snap.speedAt.slice(keep), now];
      part.speed = [...snap.speed.slice(keep), a.active.reduce((s, e) => s + (e.speed_bps ?? 0), 0)];
    }
    if (a.max_parallel !== snap.maxParallel) part.maxParallel = a.max_parallel;
    if (a.revision !== revision || !snap.ready) {
      part.history = await nexusRpc<MediaHistoryEntry[]>('media_history', { limit: LIMIT });
      revision = a.revision;
      part.ready = true;
    }
    if (Object.keys(part).length) publish(part);
  } catch {
    // The engine is starting or gone: the next question will tell.
  } finally {
    asking = false;
    if (again) {
      again = false;
      schedule(0);
    } else {
      schedule(document.hidden ? 5000 : snap.active.length ? BUSY_MS : CALM_MS);
    }
  }
}

export async function refreshEngine(): Promise<void> {
  if (engineTimer !== null) window.clearTimeout(engineTimer);
  engineTimer = null;
  try {
    const engine = await nexusRpc<MediaEngineStatus>('media_engine_status');
    publish({ engine });
    // Follow an installation, whoever started it.
    if (engine.installing && readers.size) engineTimer = window.setTimeout(refreshEngine, 400);
  } catch {
    // Same as above.
  }
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && readers.size) schedule(0);
  });
}

function subscribe(reader: () => void): () => void {
  readers.add(reader);
  if (readers.size === 1) {
    schedule(0);
    void refreshEngine();
  }
  return () => {
    readers.delete(reader);
    if (readers.size) return;
    if (timer !== null) window.clearTimeout(timer);
    if (engineTimer !== null) window.clearTimeout(engineTimer);
    timer = null;
    engineTimer = null;
  };
}

export const useMediaStore = (): MediaSnapshot => useSyncExternalStore(subscribe, () => snap);

/** Something was started, stopped or removed: look again at once. */
export function pokeMedia(): void {
  schedule(0);
  pokeActivity();
}

/** Rows that were just created, shown before the next question. */
export function addActive(entries: MediaHistoryEntry[]): void {
  const known = new Set(snap.active.map((e) => e.id));
  const fresh = entries.filter((e) => !known.has(e.id) && (e.status === 'queued' || e.status === 'downloading'));
  if (fresh.length) publish({ active: [...snap.active, ...fresh] });
  pokeMedia();
}

/* ---- commands ------------------------------------------------------------------- */

export async function stopMedia(id: string): Promise<void> {
  await nexusRpc('media_cancel', { id });
  pokeMedia();
}

export async function stopAllMedia(): Promise<void> {
  await nexusRpc('media_cancel', { all: true });
  pokeMedia();
}

export async function retryMedia(id: string): Promise<MediaHistoryEntry> {
  const e = await nexusRpc<MediaHistoryEntry>('media_retry', { id });
  addActive([e]);
  return e;
}

export async function removeMedia(id: string, deleteFile: boolean): Promise<boolean> {
  const r = await nexusRpc<{ removed: boolean; file_deleted: boolean }>('media_remove', { id, delete_file: deleteFile });
  publish({ history: snap.history.filter((e) => e.id !== id) });
  pokeMedia();
  return r.file_deleted;
}

export async function clearMedia(): Promise<number> {
  const r = await nexusRpc<{ removed: number }>('media_clear_history');
  pokeMedia();
  return r.removed;
}

export async function installComponent(component: 'yt-dlp' | 'deno' | 'ffmpeg' | 'gallery-dl', force: boolean): Promise<void> {
  const run = nexusRpc('media_install_engine', { component, force });
  window.setTimeout(refreshEngine, 120);
  try {
    await run;
  } finally {
    await refreshEngine();
  }
}
