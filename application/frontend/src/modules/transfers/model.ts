/** What Transfers sends and what it knows about it. */
import { formatBytes, stageWorkspaceFile } from '../../api/client';
import { ITALIAN, LANG } from '../../utils/lang';
import type { Incoming } from '../files/bench';

/** Something to send: picked here (`file`), or already on the disk of NEXUS (`path`). `name` keeps its place in a folder. */
export interface Picked { key: string; name: string; size: number | null; path?: string; file?: File }
export interface Transfer {
  id: string; name: string; size: number; status: string; service: string; created_at: string;
  direct: string | null; share: string | null; expires: string | null; error: string | null; sha256: string | null;
  sent: number; total: number; speed_bps: number | null; phase: string | null;
  files: number; locked: boolean; again: boolean;
}
export interface Status { has_key: boolean; litterbox_limit: number; share_online: boolean; opens_locked: boolean }
export const LIVES: [string, string][] = [['1h', '1 hour'], ['12h', '12 hours'], ['24h', '1 day'], ['72h', '3 days']];

let count = 0;
export const pick = (list: Incoming[]): Picked[] => list.map(({ file, rel }) => ({ key: `p${(count += 1)}`, name: rel, size: file.size, file }));
export const onDisk = (path: string, name: string, size: number | null): Picked => ({ key: `p${(count += 1)}`, name, size, path });
/** The same file twice is once: a second drop adds only what is new. */
export function join(old: Picked[], more: Picked[]): Picked[] {
  const id = (p: Picked) => p.path && !p.file ? p.path : `${p.name}|${p.size}|${p.file?.lastModified ?? ''}`, seen = new Set(old.map(id));
  return [...old, ...more.filter((p) => { const k = id(p); return seen.has(k) ? false : seen.add(k); })];
}
export const total = (list: Picked[]) => list.reduce((n, p) => n + (p.size ?? 0), 0);
export const plain = (name: string) => name.split('/').pop() || name;
export const isMany = (list: Picked[]) => list.length > 1 || Boolean(list[0]?.name.includes('/'));
/** What the parcel is called: the folder they share, or how many they are. */
export function nameFor(list: Picked[]): string {
  const tops = new Set(list.map((p) => (p.name.includes('/') ? p.name.split('/')[0] : '')));
  if (tops.size === 1 && !tops.has('')) return [...tops][0];
  return `${list.length} ${ITALIAN ? 'file' : 'files'}`;
}

/** Brings every picked file to where the engine reads it. What is there already is not brought twice, also when it is stopped half way. */
export async function stageAll(list: Picked[], on: (share: number) => void, signal: AbortSignal): Promise<{ path: string; name: string }[]> {
  const todo = total(list.filter((p) => !p.path)) || 1;
  let done = 0;
  for (const p of list) {
    if (p.path || !p.file) continue;
    const size = p.size ?? 0;
    p.path = (await stageWorkspaceFile(p.file, (s) => on(Math.min(1, (done + size * s) / todo)), signal)).staged_path;
    done += size;
    on(Math.min(1, done / todo));
  }
  return list.map((p) => ({ path: p.path!, name: p.name }));
}

export const until = (iso: string) => new Date(iso).toLocaleString(LANG, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
/** A few words for the person who gets it, in the language of this computer: they may not know what the link is. */
export function message(t: Transfer): string {
  const what = `“${t.name}” (${formatBytes(t.size)})`, when = t.expires ? new Date(t.expires).toLocaleString(ITALIAN ? 'it-IT' : LANG, { weekday: 'long', hour: '2-digit', minute: '2-digit' }) : null;
  return ITALIAN
    ? `Ti mando ${what}${when ? `. Si scarica fino a ${when}` : ''}: ${t.share}${t.locked ? '\nPer aprirlo serve una password: te la do a parte.' : ''}`
    : `Here is ${what}${when ? `, until ${when}` : ''}: ${t.share}${t.locked ? '\nIt needs a password to open: I will give it to you another way.' : ''}`;
}
