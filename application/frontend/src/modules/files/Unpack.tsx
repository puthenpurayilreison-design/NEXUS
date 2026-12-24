/** What is in an archive, before anything comes out of it: through its folders, with a search, and its password when it has one.
 *  Nothing chosen means everything. The engine side is `nexus-core/src/unpack.rs`. */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, Folder, LockKeyhole, Search } from 'lucide-react';
import { formatBytes, nexusRpc } from '../../api/client';
import { fileKind } from '../../components/QuickLook';
import { Busy } from '../../components/sea';
import { Secret } from '../../components/Secret';
import type { Held } from './bench';
import { extOf } from './bench';
import { FileThumb } from './FileThumb';
import type { Kind } from './formats';
import { said } from './JobList';

interface One { name: string; size: number }
export interface Inside { kind: string; files: number; folders: number; bytes: number | null; packed: number; locked: boolean; opens: boolean; list: One[]; more: boolean; picks: boolean }
export interface Look { inside: Inside | null; asking: boolean; error: string | null; word: string; picks: ReadonlySet<string> }

const NOTHING: ReadonlySet<string> = new Set();
const NEW: Look = { inside: null, asking: true, error: null, word: '', picks: NOTHING };
/** So many rows are drawn: who looks for one among thousands writes a part of its name. */
const ROWS = 300;

export const many = (n: number, one = 'file'): string => `${n.toLocaleString('en-GB')} ${n === 1 ? one : `${one}s`}`;

/** Looks into each archive as soon as it is there, and again with a password. */
export function useLooks(items: Held[], on: boolean) {
  const [looks, setLooks] = useState<Record<string, Look>>({}), asked = useRef(new Set<string>());
  const patch = useCallback((id: string, p: Partial<Look>) => setLooks((l) => ({ ...l, [id]: { ...(l[id] ?? NEW), ...p } })), []);
  const ask = useCallback(async (h: Held, word: string) => {
    patch(h.id, { asking: true, error: null, word });
    try {
      const inside = await nexusRpc<Inside>('unpack_look', { path: h.path, name: h.name, password: word });
      patch(h.id, { inside, asking: false, error: word && inside.locked && !inside.opens ? 'The password is wrong.' : null });
    } catch (e: unknown) {
      patch(h.id, { asking: false, error: said(e, 'It could not be opened.') });
    }
  }, [patch]);
  useEffect(() => {
    if (!on) return;
    for (const h of items) {
      if (!h.path || h.error || asked.current.has(h.id)) continue;
      asked.current.add(h.id);
      void ask(h, '');
    }
  }, [items, on, ask]);
  return { looks, ask, patch };
}

export const noteOf = (l: Look | undefined): string => {
  if (!l || (l.asking && !l.inside)) return 'looking into it';
  if (!l.inside) return '';
  const { files, bytes, locked, opens, kind } = l.inside;
  if (locked && !opens) return `${kind}, locked`;
  return `${kind}, ${many(files)}${bytes !== null ? `, ${formatBytes(bytes)} when it is out` : ''}`;
};

/** In the row of an archive that is locked. */
export const Word: React.FC<{ item: Held; look: Look; onOpen: (word: string) => void }> = ({ item, look, onOpen }) => {
  const [word, setWord] = useState('');
  return (
    <form className="up-word" onSubmit={(e) => { e.preventDefault(); if (word && !look.asking) onOpen(word); }}>
      <Secret label={`Password of ${item.name}`} testId="unpack-word" placeholder="Its password" value={word} onChange={setWord} bad={Boolean(look.error)} />
      <button type="submit" className="rw-btn" disabled={!word || look.asking} data-testid="unpack-open">{look.asking ? <Busy size={15} /> : <LockKeyhole size={15} />} Open</button>
    </form>
  );
};

const kindOf = (name: string): Kind => { const k = fileKind(name); return k === 'pdf' ? 'document' : (k as Kind); };
interface Dir { path: string; name: string; files: number; bytes: number }

/** The folders on the way, the folders and the files here. */
export const Contents: React.FC<{ inside: Inside; picks: ReadonlySet<string>; onPicks: (p: ReadonlySet<string>) => void }> = ({ inside, picks, onPicks }) => {
  const { list } = inside;
  // An archive with one folder in which there is everything opens inside it.
  const [at, setAt] = useState(() => {
    for (let p = ''; ; ) {
      const heads = new Set(list.map((o) => { const rest = o.name.slice(p.length), cut = rest.indexOf('/'); return cut < 0 ? '' : rest.slice(0, cut + 1); }));
      if (heads.size !== 1 || heads.has('')) return p;
      p += [...heads][0];
    }
  });
  const [find, setFind] = useState(''), words = find.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const { dirs, files } = useMemo(() => {
    if (words.length) return { dirs: [] as Dir[], files: list.filter((o) => { const n = o.name.toLowerCase(); return words.every((w) => n.includes(w)); }) };
    const by = new Map<string, Dir>(), out: One[] = [];
    for (const o of list) {
      if (!o.name.startsWith(at)) continue;
      const rest = o.name.slice(at.length), cut = rest.indexOf('/');
      if (cut < 0) { out.push(o); continue; }
      const name = rest.slice(0, cut), d = by.get(name) ?? { path: `${at}${name}/`, name, files: 0, bytes: 0 };
      d.files += 1; d.bytes += o.size;
      by.set(name, d);
    }
    return { dirs: [...by.values()], files: out };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list, at, find]);
  const under = (path: string) => list.filter((o) => o.name.startsWith(path)).map((o) => o.name);
  const turn = (names: string[], on: boolean) => { const next = new Set(picks); for (const n of names) { if (on) next.add(n); else next.delete(n); } onPicks(next); };
  const box = (names: string[], label: string) => {
    const n = names.filter((x) => picks.has(x)).length;
    return <input type="checkbox" aria-label={label} checked={n > 0 && n === names.length} ref={(el) => { if (el) el.indeterminate = n > 0 && n < names.length; }} onChange={(e) => turn(names, e.target.checked)} />;
  };
  const way = at.split('/').filter(Boolean), room = Math.max(0, ROWS - dirs.length), shown = files.slice(0, room);
  return (
    <div className="up-in" data-testid="unpack-inside">
      <div className="up-head">
        <nav aria-label="Folders">
          <button type="button" onClick={() => { setAt(''); setFind(''); }} disabled={!at && !find}>All of it</button>
          {!words.length && way.map((w, i) => <React.Fragment key={i}><ChevronRight size={13} aria-hidden="true" /><button type="button" disabled={i === way.length - 1} onClick={() => setAt(`${way.slice(0, i + 1).join('/')}/`)}>{w}</button></React.Fragment>)}
        </nav>
        <label className="up-find"><Search size={14} aria-hidden="true" /><input type="text" aria-label="Look for a file in it" placeholder="Find in it" value={find} data-testid="unpack-find" onChange={(e) => setFind(e.target.value)} /></label>
      </div>
      <ul>
        {dirs.map((d) => { const names = under(d.path); return (
          <li key={d.path}>
            {inside.picks && box(names, `Choose the folder ${d.name}`)}
            <button type="button" className="up-dir" onClick={() => setAt(d.path)}><Folder size={18} fill="currentColor" strokeWidth={0} /><strong>{d.name}</strong><small>{many(d.files)}, {formatBytes(d.bytes)}</small><ChevronRight size={15} /></button>
          </li>
        ); })}
        {shown.map((o) => { const cut = o.name.lastIndexOf('/') + 1, name = o.name.slice(cut); return (
          <li key={o.name}>
            <label className="up-file" data-picks={inside.picks || undefined}>{inside.picks && box([o.name], `Choose ${name}`)}<FileThumb kind={kindOf(name)} ext={extOf(name)} /><span><strong title={o.name}>{name}</strong>{words.length > 0 && cut > 0 && <small>{o.name.slice(0, cut - 1)}</small>}</span><small>{formatBytes(o.size)}</small></label>
          </li>
        ); })}
      </ul>
      {!dirs.length && !files.length && <p className="up-none">Nothing in it has this name.</p>}
      {(files.length > shown.length || inside.more) && <p className="up-none">{files.length > shown.length ? `${many(files.length - shown.length, 'more file')}: write a part of the name to find one.` : 'There are more files than can be shown here. They come out, too.'}</p>}
    </div>
  );
};

/** What is told to the engine: a whole folder by its name, so that files too many to be shown are in it. */
export function asPicks(inside: Inside, picks: ReadonlySet<string>): string[] {
  if (!picks.size || (picks.size === inside.list.length && !inside.more)) return [];
  const whole = new Map<string, number>(), chosen = new Map<string, number>();
  const each = (n: string, m: Map<string, number>) => { for (let i = n.indexOf('/'); i >= 0; i = n.indexOf('/', i + 1)) { const d = n.slice(0, i + 1); m.set(d, (m.get(d) ?? 0) + 1); } };
  for (const o of inside.list) { each(o.name, whole); if (picks.has(o.name)) each(o.name, chosen); }
  const full = [...chosen].filter(([d, n]) => n === whole.get(d)).map(([d]) => d).sort((a, b) => a.length - b.length), out: string[] = [];
  for (const d of full) if (!out.some((x) => d.startsWith(x))) out.push(d);
  return [...out, ...[...picks].filter((n) => !out.some((x) => n.startsWith(x)))];
}
