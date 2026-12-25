import { useSyncExternalStore } from 'react';
import { nexusRpc } from '../api/client';
import type { ModuleId } from '../types/nexus';
import { tellPower } from './power';

/** One thing NEXUS is working on, whatever module started it. */
export interface ActivityItem {
  id: string;
  module: Extract<ModuleId, 'transfers' | 'media' | 'downloads' | 'converter' | 'compressor' | 'cleaner' | 'live' | 'ai'>;
  title: string;
  status: 'running' | 'waiting' | 'paused';
  phase: string | null;
  /** `null` when nothing measures the current step. */
  progress_pct: number | null;
  speed_bps: number | null;
  eta_secs: number | null;
  cover_path: string | null;
  thumbnail_url: string | null;
  started_at: string;
  can_cancel: boolean;
}

export interface SettledItem {
  id: string;
  module: ActivityItem['module'];
  title: string;
  status: 'completed' | 'failed' | 'cancelled' | 'removed';
  error: string | null;
  at: number;
}

interface Snapshot {
  items: ActivityItem[];
  /** Ended within the last few seconds, newest first. */
  recent: SettledItem[];
  ready: boolean;
}

const BUSY_MS = 700;
const CALM_MS = 2600;
const HIDDEN_MS = 8000;
const KEEP_MS = 5200;

let snap: Snapshot = { items: [], recent: [], ready: false };
const readers = new Set<() => void>();
const onSettled = new Set<(s: SettledItem) => void>();
const onLink = new Set<(url: string) => void>();
let timer: number | null = null;
let asking = false;
let again = false;

function publish(next: Snapshot) {
  snap = next;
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
    const watch = snap.items.map((i) => i.id).filter((id) => !id.startsWith('cleaner-'));
    const r = await nexusRpc<{ items: ActivityItem[]; settled: Omit<SettledItem, 'at'>[]; link?: string | null; power?: Parameters<typeof tellPower>[0] }>(
      'activity',
      { watch }
    );
    tellPower(r.power);
    const now = Date.now();
    const ended: SettledItem[] = r.settled
      .filter((s) => s.status !== 'removed')
      .map((s) => ({
        ...s,
        // The list row knows the nicer title ("a.png to WEBP").
        title: snap.items.find((i) => i.id === s.id)?.title || s.title,
        at: now,
      }));
    const recent = [...ended, ...snap.recent].filter((s) => now - s.at < KEEP_MS).slice(0, 4);
    const same =
      snap.ready &&
      !ended.length &&
      recent.length === snap.recent.length &&
      !r.items.length &&
      !snap.items.length;
    if (!same) publish({ items: r.items, recent, ready: true });
    ended.forEach((s) => onSettled.forEach((f) => f(s)));
    if (r.link) onLink.forEach((f) => f(r.link!));
  } catch {
    // The engine is starting or gone; the next question will tell.
  } finally {
    asking = false;
    if (again) {
      again = false;
      schedule(0);
    } else {
      const busy = snap.items.length > 0 || snap.recent.length > 0;
      schedule(document.hidden ? HIDDEN_MS : busy ? BUSY_MS : CALM_MS);
    }
  }
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && readers.size) schedule(0);
  });
}

function subscribe(reader: () => void): () => void {
  readers.add(reader);
  if (readers.size === 1) schedule(0);
  return () => {
    readers.delete(reader);
    if (!readers.size && timer !== null) {
      window.clearTimeout(timer);
      timer = null;
    }
  };
}

export function useActivity(): Snapshot {
  return useSyncExternalStore(subscribe, () => snap);
}

/** Ask again at once, for example right after starting something. */
export function pokeActivity(): void {
  if (readers.size) schedule(60);
}

export function subscribeSettled(fn: (s: SettledItem) => void): () => void {
  onSettled.add(fn);
  return () => onSettled.delete(fn);
}

/** A link sent with the bookmark button of the browser. */
export function subscribeLink(fn: (url: string) => void): () => void {
  onLink.add(fn);
  return () => onLink.delete(fn);
}

export async function cancelActivity(item: ActivityItem): Promise<void> {
  const cmd = {
    media: 'media_cancel',
    transfers:'transfers_cancel',
    downloads: 'downloads_cancel',
    converter: 'converter_cancel',
    compressor: 'compressor_cancel',
    cleaner: null,
    live: 'live_record_stop',
    ai: 'study_stop',
  }[item.module];
  if (cmd) await nexusRpc(cmd, { id: item.id });
  pokeActivity();
}

const PHASE: Record<string, string> = {
  uploading: 'Uploading',
  packing: 'Packing',
  locking: 'Locking',
  arriving: 'Coming from the phone',
  asking: 'Making questions',
  waiting: 'Waiting for its turn',
  reading: 'Reading the link',
  connecting: 'Connecting',
  downloading: 'Downloading',
  paused: 'Paused',
  merging: 'Joining video and audio',
  extracting_audio: 'Converting the audio',
  tagging: 'Adding title and cover',
  finalizing: 'Finishing',
  verifying: 'Checking the file',
  smoothing: 'Making it play smoothly',
  converting: 'Converting',
  compressing: 'Compressing',
  scanning: 'Scanning',
  cleaning: 'Cleaning',
  recording: 'Recording',
};

export const phaseLabel = (phase: string | null | undefined): string =>
  (phase && PHASE[phase]) || 'Working';
