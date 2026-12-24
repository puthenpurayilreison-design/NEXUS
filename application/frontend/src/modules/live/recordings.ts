/** NEXUS LIVE: the films made from channels. Asked for every two seconds while one runs, and hardly ever otherwise. */
import { useEffect, useSyncExternalStore } from 'react';
import { nexusRpc } from '../../api/client';
import { pokeActivity } from '../../state/activity';
import type { Recording } from './types';

let list: Recording[] | null = null;
let timer = 0, watchers = 0;
const readers = new Set<() => void>();
export const runs = (r: Recording): boolean => r.state === 'recording' || r.state === 'joining';

export async function refresh(): Promise<void> {
  window.clearTimeout(timer);
  const now = await nexusRpc<Recording[]>('live_record_list').catch(() => list ?? []);
  if (JSON.stringify(now) !== JSON.stringify(list)) { list = now; readers.forEach((r) => r()); }
  if (watchers) timer = window.setTimeout(() => void refresh(), now.some(runs) ? 2000 : now.some((r) => r.state === 'planned') ? 10_000 : 60_000);
}
export function useRecordings(): Recording[] {
  useEffect(() => { watchers += 1; void refresh(); return () => { watchers -= 1; if (!watchers) window.clearTimeout(timer); }; }, []);
  return useSyncExternalStore((fn) => { readers.add(fn); return () => readers.delete(fn); }, () => list) ?? NONE;
}
const NONE: Recording[] = [];

export async function record(channel: string, how: { minutes?: number; starts_at?: string; ends_at?: string; title?: string } = {}): Promise<Recording> {
  const r = await nexusRpc<Recording>('live_record_start', { id: channel, ...how });
  pokeActivity();
  await refresh();
  return r;
}
export async function stopRecording(id: string, keep = true): Promise<void> { await nexusRpc('live_record_stop', { id, keep }); pokeActivity(); await refresh(); }
export async function forgetRecording(id: string): Promise<void> { await nexusRpc('live_record_forget', { id }); await refresh(); }
