/** Virus Total on the page side: what the engine found (`virus.rs`), asked for while it works, and the files on their way to it. */
import { useEffect, useState } from 'react';
import { nexusRpc, stageWorkspaceFile } from '../../api/client';
import { placeOf } from '../../utils/places';
import type { Incoming } from '../files/bench';
import type { Threat } from './threats';

export type Level = 'quiet' | 'unread' | 'watch' | 'danger';
export interface Sign { weight: 'note' | 'odd' | 'bad'; text: string }
export type Seal = { state: 'good' | 'stranger'; by: string } | { state: 'broken' | 'none' };
export interface Opinion { state: 'known' | 'unknown' | 'busy' | 'key' | 'failed' | 'waiting'; bad: number; odd: number; of: number; names: [string, string][]; known_as: string; at: number | null; fresh: boolean; why: string; link: string }
/** One file in an archive: what can run, or is strange. */
export interface Thing { name: string; size: number; kind: string; sha256: string; signs: Sign[]; listed: Listed | null; virustotal: Opinion | null }
export interface Inside { looked: number; whole: boolean; locked: boolean; why: string; things: Thing[] }
export interface Listed { state: 'known' | 'bad' | 'unknown' | 'failed'; name: string; from: string; trust: number | null }
export interface Row {
  id: number; name: string; path: string; place: string; line: string; size: number; kind: string; sha256: string; level: Level; why: string; threat: Threat | null; safe: boolean; trusted: boolean; signs: Sign[]; seal: Seal | null;
  defender: string | null; listed: Listed | null; virustotal: Opinion | null; inside: Inside | null; sent: number | null; copy: boolean; binned: boolean; wrong: string;
}
export interface Place { id: string; state: 'waiting' | 'looking' | 'done' | 'closed' | 'none'; looked: number; odd: number; why: string }
export interface Job {
  n: number; what: '' | 'files' | 'pc'; state: '' | 'working' | 'done' | 'stopped'; stage: string; done: number; of: number; looked: number; rows: Row[]; places: Place[];
  defender: '' | 'clean' | 'found' | 'off' | 'failed'; defender_why: string; more: boolean; online: boolean; began: number; ended: number | null;
}
export const MOST_SENT = 650 * 1024 * 1024;

let held: Job | null = null;
const heard = new Set<() => void>();
const keep = (j: Job): Job => { held = j; heard.forEach((f) => f()); return j; };
export const tell = async (cmd: string, args: Record<string, unknown> = {}): Promise<Job> => keep(await nexusRpc<Job>(cmd, args));

/** What the engine holds: read again while it works or waits for somebody, and left alone otherwise. */
export function useJob(): Job | null {
  const [, again] = useState(0);
  useEffect(() => {
    let off = false, timer = 0;
    const draw = () => again((n) => n + 1);
    const ask = async () => {
      window.clearTimeout(timer);
      const busy = !held || held.state === 'working' || held.rows.some((r) => r.virustotal?.state === 'waiting');
      if (busy) await tell('virus_now').catch(() => undefined);
      if (!off) timer = window.setTimeout(() => void ask(), 500);
    };
    heard.add(draw);
    void tell('virus_now').catch(() => undefined).then(() => !off && void ask());
    return () => { off = true; window.clearTimeout(timer); heard.delete(draw); };
  }, []);
  return held;
}

export interface Way { done: number; of: number; share: number }
/** Brings what was dropped to the engine, two at a time. A file whose place is known is looked at where it lies. */
export async function bring(list: Incoming[], told: (w: Way) => void, stop: AbortSignal): Promise<{ path: string; name: string }[]> {
  const total = list.reduce((n, l) => n + l.file.size, 0) || 1, out: { path: string; name: string }[] = [], parts = new Map<number, number>();
  let next = 0, done = 0, wrong: unknown = null;
  const say = () => told({ done, of: list.length, share: [...parts.values()].reduce((a, b) => a + b, 0) / total });
  const one = async () => {
    while (next < list.length && !stop.aborted) {
      const i = next; next += 1;
      const { file, rel } = list[i], place = placeOf(file);
      try {
        out[i] = { path: place ?? (await stageWorkspaceFile(file, (s) => { parts.set(i, s * file.size); say(); }, stop)).staged_path, name: rel };
      } catch (e) { if (!stop.aborted) wrong = e; }
      parts.set(i, file.size); done += 1; say();
    }
  };
  await Promise.all([one(), one()]);
  if (stop.aborted) throw new DOMException('Stopped', 'AbortError');
  const all = out.filter(Boolean);
  if (!all.length && wrong) throw wrong;
  return all;
}

export const many = (n: number, one: string, more = `${one}s`): string => `${n.toLocaleString('en-GB')} ${n === 1 ? one : more}`;
export const WORDS: Record<Level, { short: string; title: string }> = {
  danger: { short: 'Dangerous', title: 'Do not open it' },
  watch: { short: 'Not sure yet', title: 'Nobody can say yet' },
  unread: { short: 'Not read', title: 'NEXUS could not read it' },
  quiet: { short: 'Looks safe', title: 'Looks safe' },
};
/** "Safe" only where somebody vouches for it: a seal, seventy antiviruses that all found nothing, you, or a file that cannot do anything by itself. */
export const hitsOf = (v: Opinion | null): number => (v?.state === 'known' ? v.bad + v.odd : 0);
export const wordOf = (r: Row): string => (r.binned ? 'In the Recycle Bin' : r.trusted ? 'Trusted by you' : r.safe ? 'Safe' : r.level === 'watch' && r.threat ? 'Unwanted' : WORDS[r.level].short);
export const titleOf = (r: Row): string => (r.binned ? 'In the Recycle Bin' : r.trusted ? 'You trust it' : r.safe ? 'Safe' : r.level === 'watch' && r.threat ? 'Not a virus, but unwanted' : WORDS[r.level].title);
