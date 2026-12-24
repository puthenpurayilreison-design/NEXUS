/** Tidy and Rename: which folder, and the rounds that were done there, each with its way back. */
import React, { useCallback, useEffect, useState } from 'react';
import { FolderOpen, FolderPen, FolderTree, RotateCcw } from 'lucide-react';
import { nexusRpc } from '../../api/client';
import { GlassButton } from '../../components/GlassUI';
import { canPick } from '../../components/Rows';
import { said, type Notify } from '../files/JobList';
import { LANG } from '../../utils/lang';
import type { Look, Round } from './order';

/** The folder and what is in it. It is read again after each round. */
export function useFolder(notify: Notify, dates: boolean, deep: boolean) {
  const [path, setPath] = useState<string | null>(kept), [look, setLook] = useState<Look | null>(null), [wrong, setWrong] = useState<string | null>(null), [busy, setBusy] = useState(false), [round, setRound] = useState(0);
  const again = useCallback(() => setRound((n) => n + 1), []);
  useEffect(() => { if (path) kept = path; }, [path]);
  useEffect(() => {
    if (!path) return undefined;
    let off = false;
    setBusy(true);
    nexusRpc<Look>('order_look', { path, dates, deep })
      .then((l) => { if (!off) { setLook(l); setWrong(null); } })
      .catch((e: unknown) => { if (!off) { setLook(null); setWrong(said(e, 'This folder cannot be opened.')); } })
      .finally(() => { if (!off) setBusy(false); });
    return () => { off = true; };
  }, [path, dates, deep, round]);
  void notify;
  return { path, setPath, look, wrong, busy, again };
}
let kept: string | null = null;
/** A folder that somebody brought from outside: the next look is into it. */
export const bringFolder = (path: string): void => void (kept = path);

export const FolderPick: React.FC<{ value: string | null; onPick: (path: string) => void; notify: Notify; children?: React.ReactNode }> = ({ value, onPick, notify, children }) => {
  const [places, setPlaces] = useState<{ name: string; path: string }[]>([]), [picks, setPicks] = useState(false), [typing, setTyping] = useState(false), [text, setText] = useState('');
  useEffect(() => {
    void canPick().then(setPicks);
    nexusRpc<{ name: string; path: string }[]>('cleaner_places').then((l) => {
      const mine = l.filter((p) => p.name !== 'Everything of yours');
      setPlaces(mine);
      if (!value && mine[0]) onPick(mine[0].path);
    }).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const other = async () => {
    if (!picks) { setTyping(true); return; }
    try {
      const r = await nexusRpc<{ path: string | null }>('window_pick_folder', { title: 'Choose a folder', start: value ?? '' });
      if (r.path) onPick(r.path);
    } catch (e) { notify(said(e, 'The folder window did not open.'), 'error'); setTyping(true); }
  };
  const known = places.some((p) => p.path === value);
  return (
    <div className="od-pick">
      <div className="od-places" role="radiogroup" aria-label="Folder">
        {places.map((p) => <button key={p.path} type="button" role="radio" aria-checked={p.path === value} data-testid={`order-place-${p.name}`} onClick={() => { setTyping(false); onPick(p.path); }}>{p.name}</button>)}
        {value && !known && <button type="button" role="radio" aria-checked="true" title={value}><FolderOpen size={15} /> {value.split(/[\\/]/).filter(Boolean).pop()}</button>}
        <button type="button" data-quiet onClick={() => void other()} data-testid="order-other"><FolderOpen size={15} /> Another folder</button>
      </div>
      {typing && <form className="od-type" onSubmit={(e) => { e.preventDefault(); if (text.trim()) { onPick(text.trim()); setTyping(false); } }}><input type="text" autoFocus spellCheck={false} aria-label="Path of the folder" placeholder="C:\Users\…" value={text} onChange={(e) => setText(e.target.value)} data-testid="order-path" /><GlassButton size="sm" type="submit" disabled={!text.trim()}>Open</GlassButton></form>}
      {children}
    </div>
  );
};

const when = (iso: string): string => { const d = new Date(iso), now = new Date(), time = d.toLocaleTimeString(LANG, { hour: '2-digit', minute: '2-digit' }); return d.toDateString() === now.toDateString() ? `today at ${time}` : `${d.toLocaleDateString(LANG, { day: 'numeric', month: 'long' })} at ${time}`; };
export const files = (n: number): string => (n === 1 ? '1 file' : `${n.toLocaleString(LANG)} files`);

/** What was done lately. Every round can be taken back as a whole. */
export const Rounds: React.FC<{ round: number; notify: Notify; onBack: () => void }> = ({ round, notify, onBack }) => {
  const [list, setList] = useState<Round[]>([]), [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(() => void nexusRpc<Round[]>('order_rounds').then(setList).catch(() => undefined), []);
  useEffect(load, [load, round]);
  const back = async (r: Round) => {
    setBusy(r.id);
    try {
      const u = await nexusRpc<{ back: number; left: [string, string][] }>('order_undo', { id: r.id });
      notify(u.left.length ? `${files(u.back)} are back. ${u.left.length === 1 ? `${u.left[0][0]} is not: ${u.left[0][1]}` : `${u.left.length} are not there any more or in use.`}` : `${files(u.back)} ${u.back === 1 ? 'is' : 'are'} back where ${u.back === 1 ? 'it was' : 'they were'}.`, u.left.length ? 'info' : 'success');
      onBack();
    } catch (e) { notify(said(e, 'It could not be taken back.'), 'error'); }
    setBusy(null); load();
  };
  if (!list.length) return null;
  return (
    <section className="od-rounds">
      <h3>Done lately</h3>
      <ul className="nx-card" data-testid="order-rounds">
        {list.slice(0, 6).map((r) => (
          <li key={r.id} data-undone={r.undone || undefined}>
            {r.what === 'tidy' ? <FolderTree size={18} /> : <FolderPen size={18} />}
            <span><strong>{files(r.count)} {r.what === 'tidy' ? 'tidied' : 'renamed'} in {r.name}</strong><small>{r.undone ? 'Taken back' : when(r.at)}</small></span>
            {!r.undone && <GlassButton size="sm" loading={busy === r.id} disabled={busy !== null} testId="order-undo" onClick={() => void back(r)}><RotateCcw className="w-4 h-4" /> Take back</GlassButton>}
          </li>
        ))}
      </ul>
    </section>
  );
};
