/** The table of NEXUS Security: the files you put on it, what the engine is doing with them, and what it found.
 *  The four parts (Metadata, Clean, Extract, AI check) look at the same files; they live here, so another page of NEXUS
 *  opened for a moment does not empty the table. */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { nexusRpc, stageWorkspaceFile } from '../../api/client';
import type { Incoming } from '../files/bench';

/* ---- what the engine says (application/backend/nexus-core/src/inspect/) ---- */
export type Family = 'image' | 'video' | 'audio' | 'pdf' | 'office' | 'text' | 'code' | 'archive' | 'other';
export type Sort = 'location' | 'device' | 'author' | 'time' | 'identifier' | 'thumbnail' | 'software' | 'camera' | 'comment' | 'document' | 'hidden';
export type Group = 'camera' | 'image' | 'video' | 'audio' | 'document' | 'office' | 'text' | 'archive' | 'technical' | 'privacy';
export interface Kind { id: string; label: string; mime: string; family: Family }
export interface Field { id: string; group: Group; label: string; name: string; value: string; meaning?: string | null; sort?: Sort | null }
export interface Fact { label: string; value: string; source: string }
export interface KeyDate { role: 'captured' | 'digitized' | 'created' | 'modified' | 'printed' | 'gps' | 'file'; at: string; zone: string | null; zone_from: 'written' | 'worked' | 'utc' | 'unknown'; source: string }
export interface Place { lat: number; lon: number; altitude: number | null; direction: number | null; direction_ref: string | null; accuracy_m: number | null; at: string | null; source: string }
export interface Town { name: string; region: string; country: string; lat: number; lon: number; km: number }
export interface Seal {
  whole: boolean | null; listed: boolean | null; signer: string | null; signed_at: string | null; made_with: string | null; title: string | null; ai: 'all' | 'part' | null; from: string[]; manifests: number;
  steps: { what: string; with: string | null; when: string | null; source: string | null }[]; checks: { ok: boolean | null; text: string }[];
}
export interface Found {
  id: string; name: string; size: number; kind: Kind; fits: boolean; sha256: string; fields: Field[];
  key: { dates: KeyDate[]; device: Fact[]; author: Fact[]; place: Place | null; place_words: Fact[] };
  notes: { tone: 'good' | 'warn' | 'info'; text: string }[]; cleaning: { able: boolean; lossless: boolean; limits: string[] }; seal?: Seal; preview?: string; said_ai?: Fact[];
}
export interface Line { label: string; name: string; value: string; sort: Sort }
export interface Proof {
  name: string; path: string; size: number; sha256: string; removed: Line[]; left: Line[]; kept: number; same: [string, boolean] | null; untouched: boolean; traces: { word: string; times: number }[]; remarks: string[]; after: Found;
}
export interface Taken {
  parts: { name: string; text: string; size: number; whole: boolean }[]; tables: { name: string; rows: string[][]; all: number; cut: boolean }[]; outline: [number, string][]; links: { url: string; text: string; at: string }[];
  bits: { what: string; value: string; at: string }[]; inside: { name: string; size: number; picture: boolean; width: number; height: number; preview?: string }[]; codes: string[]; notes: string[]; words: number; letters: number;
}
export type Answer = 'verified' | 'ai' | 'people' | 'unsure';
export interface Sign { toward: 'ai' | 'people' | 'nobody'; weight: 'light' | 'medium' | 'strong' | 'proof'; title: string; detail: string; examples?: string[] }
export interface Verdict {
  what: 'text' | 'code' | 'picture'; name: string; result: Answer; says: string; signs: Sign[]; parts: { text: string; result: Answer }[]; language: string | null; size: number;
  measured: { on: string; people: number; wrong: number; models: number; found: number; missed: number } | null; limits: string[];
}
export interface Job { state: 'waiting' | 'working' | 'done' | 'failed' | 'stopped'; stage: string; done: number; of: number; error: string | null }
export interface Row {
  id: string; name: string; size: number;
  found: { kind: Kind; fits: boolean; exposed: Partial<Record<Sort, number>>; able: boolean; date: KeyDate | null; device: Fact | null; author: Fact | null; place: { lat: number; lon: number; near: Town | null } | null; warns: number; seal: boolean | null; same_as: string | null } | null;
  look: Job | null; clean: Job | null; take: Job | null; check: Job | null;
  proof: { name: string; path: string; size: number; removed: number; left: number; kept: number; traces: number; same: [string, boolean] | null; untouched: boolean } | null;
  taken: { words: number; links: number; tables: number; inside: number; bits: number; codes: number } | null;
  result: Answer | null;
}
export interface One { id: string; name: string; size: number; found: Found | null; near: Town[] | null; proof: Proof | null; taken: Taken | null; verdicts: Verdict[] | null }
export interface Visit { id: string; asked: string; job: Job; title: string | null; url: string | null; status: number | null; stopped: string | null }

/** A file on its way to the engine. */
export interface Coming { key: string; name: string; size: number; share: number; error?: string }
export interface Table { coming: Coming[]; rows: Row[]; visits: Visit[]; busy: number; ready: boolean; wrong: string | null }

export const isBusy = (j: Job | null | undefined): boolean => j?.state === 'waiting' || j?.state === 'working';

const AT_ONCE = 2, SOON = 260, CALM = 4000;

class Store {
  private now: Table = { coming: [], rows: [], visits: [], busy: 0, ready: false, wrong: null };
  private readonly readers = new Set<() => void>();
  private readonly files = new Map<string, File>();
  private readonly stops = new Map<string, AbortController>();
  private version = -1;
  private timer: number | null = null;
  private asking = false;
  private running = 0;
  private count = 0;

  readonly get = (): Table => this.now;
  readonly subscribe = (f: () => void): (() => void) => {
    this.readers.add(f);
    if (this.readers.size === 1) this.soon(0);
    return () => {
      this.readers.delete(f);
      if (!this.readers.size && this.timer !== null) {
        window.clearTimeout(this.timer);
        this.timer = null;
      }
    };
  };
  private set(part: Partial<Table>): void {
    this.now = { ...this.now, ...part };
    this.readers.forEach((r) => r());
  }

  /** Asks again after a moment; the engine answers one word when nothing changed. */
  soon(ms = 0): void {
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = this.readers.size ? window.setTimeout(() => void this.ask(), ms) : null;
  }
  private async ask(): Promise<void> {
    if (this.asking) return;
    this.asking = true;
    try {
      const r = await nexusRpc<{ version: number; same?: boolean; busy?: number; items?: Row[]; visits?: Visit[] }>('inspect_state', { since: this.version });
      this.version = r.version;
      if (!r.same) this.set({ rows: r.items ?? [], visits: r.visits ?? [], busy: r.busy ?? 0, ready: true, wrong: null });
      else if (!this.now.ready || this.now.wrong) this.set({ ready: true, wrong: null });
    } catch (e) {
      this.set({ ready: true, wrong: e instanceof Error ? e.message : 'The engine does not answer.' });
    } finally {
      this.asking = false;
      this.soon(this.now.busy || this.running ? SOON : document.hidden ? CALM * 4 : CALM);
    }
  }

  add(list: Incoming[]): void {
    if (!list.length) return;
    const fresh = list.map(({ file, rel }): Coming => {
      const key = `c${(this.count += 1)}`;
      this.files.set(key, file);
      return { key, name: rel || file.name, size: file.size, share: 0 };
    });
    this.set({ coming: [...this.now.coming, ...fresh] });
    this.next();
  }
  private patch(key: string, part: Partial<Coming>): void {
    this.set({ coming: this.now.coming.map((c) => (c.key === key ? { ...c, ...part } : c)) });
  }
  private next(): void {
    while (this.running < AT_ONCE) {
      const c = this.now.coming.find((x) => !x.error && this.files.has(x.key));
      if (!c) return;
      const file = this.files.get(c.key) as File;
      this.files.delete(c.key);
      const stop = new AbortController();
      this.stops.set(c.key, stop);
      this.running += 1;
      let last = 0;
      void (async () => {
        try {
          const r = await stageWorkspaceFile(file, (share) => { if (share - last > 0.04) { last = share; this.patch(c.key, { share }); } }, stop.signal);
          await nexusRpc('inspect_add', { files: [{ staged_path: r.staged_path, name: c.name, modified: file.lastModified || null }] });
          this.set({ coming: this.now.coming.filter((x) => x.key !== c.key) });
        } catch (e) {
          if (stop.signal.aborted) this.set({ coming: this.now.coming.filter((x) => x.key !== c.key) });
          else this.patch(c.key, { error: e instanceof Error ? e.message : 'It could not be read.' });
        } finally {
          this.stops.delete(c.key);
          this.running -= 1;
          this.soon(0);
          this.next();
        }
      })();
    }
  }

  async remove(ids: string[]): Promise<void> {
    this.set({ rows: this.now.rows.filter((r) => !ids.includes(r.id)) });
    await nexusRpc('inspect_remove', { ids });
    this.soon(0);
  }
  drop(key: string): void {
    this.files.delete(key);
    this.stops.get(key)?.abort();
    this.set({ coming: this.now.coming.filter((c) => c.key !== key) });
  }
  async clear(): Promise<void> {
    this.stops.forEach((s) => s.abort());
    this.files.clear();
    this.set({ coming: [], rows: [] });
    await nexusRpc('inspect_remove', { ids: [] });
    small.clear();
    this.soon(0);
  }
  async stop(ids: string[] = []): Promise<void> {
    if (!ids.length) {
      this.stops.forEach((s) => s.abort());
      this.now.coming.filter((c) => this.files.has(c.key)).forEach((c) => this.drop(c.key));
    }
    await nexusRpc('inspect_cancel', { ids });
    this.soon(0);
  }
  /** Something was asked of the engine: look sooner than usual. */
  async run<T>(cmd: string, args: Record<string, unknown>): Promise<T> {
    const r = await nexusRpc<T>(cmd, args);
    this.soon(0);
    return r;
  }
}
export const table = new Store();
export const useTable = (): Table => useSyncExternalStore(table.subscribe, table.get);

/** Everything about one file. Asked again when something about it has ended. */
export function useOne(row: Row | null): One | null {
  const [one, setOne] = useState<One | null>(null);
  const stamp = row ? [row.id, row.look?.state, row.clean?.state, row.proof?.path, row.take?.state, row.check?.state].join('|') : '';
  useEffect(() => {
    if (!row || !row.found) {
      setOne(null);
      return undefined;
    }
    let on = true;
    // What is there stays until the new answer comes: a page that empties and fills again is a flash.
    setOne((o) => (o?.id === row.id ? o : null));
    nexusRpc<One>('inspect_one', { id: row.id }).then((r) => on && setOne(r)).catch(() => on && setOne(null));
    return () => {
      on = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stamp]);
  return one;
}

/* ---- small pictures: made by the engine, two at a time, and remembered ---- */
const small = new Map<string, Promise<string | null>>();
let at = 0;
const waiting: (() => void)[] = [];
const turn = (): Promise<void> => (at < 2 ? ((at += 1), Promise.resolve()) : new Promise((ok) => waiting.push(ok)));
const leave = (): void => {
  const next = waiting.pop(); // the last one asked for is the one on the screen
  if (next) next();
  else at -= 1;
};
export function picture(id: string, size: number, clean = false): Promise<string | null> {
  const k = `${id}|${size}|${clean}`;
  const has = small.get(k);
  if (has) return has;
  const p = turn()
    .then(() => nexusRpc<{ url: string | null; wait?: boolean }>('inspect_picture', { id, size, clean }))
    .then((r) => {
      if (r.wait) small.delete(k);
      return r.url;
    })
    .catch(() => {
      small.delete(k);
      return null;
    })
    .finally(leave);
  small.set(k, p);
  return p;
}
export function usePicture(id: string | null, size: number, clean = false, wanted = true): string | null | undefined {
  const [url, setUrl] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    setUrl(undefined);
    if (!id || !wanted) return undefined;
    let on = true;
    void picture(id, size, clean).then((u) => on && setUrl(u));
    return () => {
      on = false;
    };
  }, [id, size, clean, wanted]);
  return url;
}
