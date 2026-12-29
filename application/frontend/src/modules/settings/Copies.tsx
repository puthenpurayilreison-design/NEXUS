/** Settings › Copies: everything NEXUS knows in one locked file, made by hand or by itself, and put back here or on another computer. */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArchiveRestore, Check, CircleAlert, FolderOpen, HardDriveDownload, RotateCcw, Square, Trash2, Usb } from 'lucide-react';
import { formatBytes, nexusRpc, revealOutputFile, stageWorkspaceFile } from '../../api/client';
import { ActionMenu } from '../../components/ActionMenu';
import { ConfirmDialog, GlassButton, GlassModal, SegmentedGlassBar } from '../../components/GlassUI';
import { FolderRow, Group, Row, Stepper } from '../../components/Rows';
import { Busy, Tide } from '../../components/sea';
import { Secret, strength } from '../../components/Secret';
import type { AppSettings } from '../../types/nexus';
import { finish } from '../../utils/finish';
import { LANG } from '../../utils/lang';
import { startAgain } from '../../utils/restart';
import { onPhone } from '../../utils/phone';
import { poll } from '../../utils/poll';

type Notify = (msg: string, tone?: 'success' | 'error' | 'info') => void;
type Every = 'never' | 'day' | 'week' | 'month';
type Holds = Record<string, number>;
interface Copy { path: string; name: string; size: number; at: string; computer: string; here: boolean; auto: boolean }
interface Ready { ready: true; about: { version: string; made: string; computer: string }; holds: Holds; here: Holds }
interface Now { doing: 'making' | 'opening' | null; share: number; done: (Ready | { path: string; name: string; size: number; files: number; holds: Holds }) | null; wrong: string | null }
interface State { dir: string; there: boolean; same_disk: boolean; every: Every; keep: number; password: boolean; list: Copy[]; last: string | null; late: boolean; now: Now; before: { name: string; at: string; size: number }[]; computer: string }

const said = (e: unknown, or = 'That did not work.'): string => (e instanceof Error ? e.message : or);
const when = (iso: string): string => new Date(iso).toLocaleString(LANG, { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
/** "yesterday, 21:04", then the day. */
function ago(iso: string): string {
  const d = new Date(iso), days = Math.round((new Date().setHours(12, 0, 0, 0) - new Date(iso).setHours(12, 0, 0, 0)) / 86_400_000), at = d.toLocaleTimeString(LANG, { hour: '2-digit', minute: '2-digit' });
  return days === 0 ? `today, ${at}` : days === 1 ? `yesterday, ${at}` : days < 30 ? `${days} days ago` : when(iso);
}
const NAMES: [string, string][] = [['counts', 'Countdowns'], ['vault', 'Things in the vault'], ['documents', 'Documents'], ['chats', 'AI chats'], ['study', 'Study sets'], ['channels', 'Live channels'], ['mailboxes', 'Mail addresses'], ['media', 'Saved media'], ['downloads', 'Downloads in the list'], ['codes', 'QR codes'], ['transfers', 'Links you sent']];
const EVERY: { id: Every; label: string }[] = [{ id: 'never', label: 'Never' }, { id: 'day', label: 'Every day' }, { id: 'week', label: 'Every week' }, { id: 'month', label: 'Every month' }];

export const Copies: React.FC<{ change: (p: Partial<AppSettings>) => void; notify: Notify; given: File | null }> = (p) =>
  onPhone ? <Group title="Copies"><Row title="They are made on the computer" note="Open NEXUS there: a copy holds the keys of everything." icon={<HardDriveDownload size={18} className="cy-ic" />} /></Group> : <OnComputer {...p} />;

const OnComputer: React.FC<{ change: (p: Partial<AppSettings>) => void; notify: Notify; given: File | null }> = ({ change, notify, given }) => {
  const [s, setS] = useState<State | null>(null), [pw, setPw] = useState(''), [again, setAgain] = useState('');
  const [ask, setAsk] = useState<{ path: string; name: string } | null>(null), [word, setWord] = useState(''), [ready, setReady] = useState<Ready | null>(null), [gone, setGone] = useState<{ what: 'copy' | 'before'; id: string; name: string } | null>(null), [going, setGoing] = useState(false);
  const file = useRef<HTMLInputElement>(null), was = useRef<Now['doing']>(null), lastAsk = useRef(ask);
  if (ask) lastAsk.current = ask;
  const call = useCallback(async (cmd: string, args: Record<string, unknown> = {}) => { const r = await nexusRpc<State>(cmd, args); setS(r); return r; }, []);
  const run = (cmd: string, args: Record<string, unknown> = {}, done?: string) => void call(cmd, args).then(() => { if (done) notify(done, 'success'); }, (e) => notify(said(e), 'error'));
  useEffect(() => void call('copies_state').catch((e) => notify(said(e), 'error')), [call, notify]);

  // While something is made or opened the page asks how far it is; the end is told once.
  const doing = s?.now.doing ?? null;
  useEffect(() => {
    if (!doing) return undefined;
    return poll(300, () => nexusRpc<State>('copies_state'), setS);
  }, [doing]);
  useEffect(() => {
    const before = was.current;
    was.current = doing;
    if (!before || doing || !s) return;
    const { wrong, done } = s.now;
    if (wrong) {
      if (before === 'making') notify(wrong, wrong === 'Stopped.' ? 'info' : 'error');
      return;
    }
    if (done && 'ready' in done) setReady(done);
    else if (done) {
      finish({ kind: 'clean', title: 'Your copy is made' });
      setPw(''); setAgain('');
    }
  }, [doing, s, notify]);

  // Brought from outside: asked for its password at once, one time.
  const brought = useRef<File | null>(null), take = useRef<(f: File) => Promise<void>>(async () => undefined), known = s !== null;
  useEffect(() => {
    if (!given || !known || brought.current === given) return;
    brought.current = given;
    void take.current(given);
  }, [given, known]);

  if (!s) return <p className="rw-note"><Busy size={16} /> Looking for your copies</p>;
  const st = strength(pw), fits = pw.length >= 8 && pw === again, made = s.now.done && !('ready' in s.now.done) ? s.now.done : null;
  const every = (id: Every) => {
    if (id !== 'never' && !s.password && !fits) return notify('Write a password above first: it is used for the copies made by themselves, too.', 'info');
    return run('copies_every', { every: id, keep: s.keep, password: id !== 'never' && fits ? pw : undefined }, id === 'never' ? 'No more copies by themselves.' : `From now on ${EVERY.find((e) => e.id === id)!.label.toLowerCase()}.`);
  };
  const open = async (path: string, name: string) => { await call('copies_leave').catch(() => undefined); setReady(null); setWord(''); setAsk({ path, name }); };
  const bring = async (f: File | undefined): Promise<void> => {
    if (!f) return;
    try { const up = await stageWorkspaceFile(f); await open(up.staged_path, f.name); } catch (e) { notify(said(e, 'This file could not be read.'), 'error'); }
  };
  take.current = bring;
  const leave = () => { setAsk(null); setReady(null); setWord(''); void call('copies_leave').catch(() => undefined); };
  const back = async (cmd: string, args: Record<string, unknown>) => {
    setGoing(true);
    try { await nexusRpc(cmd, args); await startAgain('What you asked for is put in its place'); } catch (e) { notify(said(e), 'error'); setGoing(false); }
  };
  const shownAsk = ask ?? lastAsk.current;
  return (
    <>
      <Group title="Make a copy" note="Without the password nobody can open it, not even NEXUS: write it down somewhere else. Your downloads and films are not in it." testId="settings-copies">
        <div className="cy-say">
          <i className="nx-tile" data-tool="vault"><HardDriveDownload /></i>
          <p>Everything NEXUS knows, in one locked file: countdowns, the vault and its documents, chats, lists, settings, and the keys of your services. With it another computer becomes this one.</p>
        </div>
        <FolderRow title="Where" value={s.dir} onChange={(backup_dir) => { change({ backup_dir }); window.setTimeout(() => void call('copies_state').catch(() => undefined), 500); }} onError={(m) => notify(m, 'error')} testId="copies-dir" />
        {(!s.there || s.same_disk) && <p className="cy-warn" role="note"><Usb size={16} /><span>{s.there ? 'This is the disk NEXUS is on. If it breaks, the copy goes with it: a USB stick, another disk or a folder that is kept online is safer.' : 'This folder is not there now. Is its disk connected?'}</span></p>}
        {doing === 'making' ? (
          <div className="cy-now" role="status" data-testid="copies-making">
            <Tide share={s.now.share} label="Copy" />
            <p><strong>{s.now.share < 0.6 ? 'Writing the copy' : 'Reading it again, to be sure'}</strong><small>{Math.round(s.now.share * 100)} %</small></p>
            <GlassButton size="sm" variant="ghost" onClick={() => run('copies_stop')}><Square size={13} /> Stop</GlassButton>
          </div>
        ) : (
          <form className="cy-make" onSubmit={(e) => { e.preventDefault(); if (fits) run('copies_make', { password: pw }); }}>
            <Secret label="Password of the copy" testId="copies-password" placeholder="A password, at least 8 characters" value={pw} onChange={setPw} />
            <Secret label="The same password again" testId="copies-again" placeholder="The same again" value={again} onChange={setAgain} bad={Boolean(again) && !pw.startsWith(again)} />
            <div><small aria-live="polite">{pw.length > 0 && pw.length < 8 ? 'At least 8 characters' : again && !pw.startsWith(again) ? 'The two are not the same' : st.say}</small><GlassButton type="submit" variant="primary" disabled={!fits || !s.there} testId="copies-make">Make a copy</GlassButton></div>
          </form>
        )}
        {made && !doing && <p className="cy-done" role="status" data-testid="copies-made"><Check size={16} /><span>Made and read again: {formatBytes(made.size)}, {made.files} {made.files === 1 ? 'file' : 'files'}.</span><button type="button" className="rw-btn" onClick={() => void revealOutputFile(made.path).then((ok) => ok || notify('The folder could not be opened.', 'error'))}><FolderOpen size={15} /> Show it</button></p>}
      </Group>

      <Group title="By itself" note={s.every === 'never' ? undefined : 'When nothing else is going on. The password is kept where Windows keeps passwords.'}>
        <Row title="How often" note={s.last ? `The last one: ${ago(s.last)}.` : 'None yet.'}>
          <SegmentedGlassBar<Every> ariaLabel="How often" size="sm" value={s.every} onChange={every} options={EVERY.map((e) => ({ ...e, testId: `copies-every-${e.id}` }))} />
        </Row>
        {s.every !== 'never' && <Row title="Keep the newest" note="Older ones go to the recycle bin."><Stepper label="Copies to keep" min={1} max={60} value={s.keep} testId="copies-keep" onChange={(keep) => run('copies_every', { every: s.every, keep })} /></Row>}
        {s.late && <p className="cy-warn" role="alert"><CircleAlert size={16} /><span>It has been too long. {s.there ? 'Make one now.' : 'Connect the disk of the copies.'}</span></p>}
      </Group>

      <Group title="Your copies" end={<button type="button" className="rw-btn" data-testid="copies-bring" onClick={() => file.current?.click()}>Open another file</button>} note={s.list.length ? undefined : 'The copies in the folder above appear here.'}>
        <input ref={file} type="file" hidden accept=".nxsafe" data-testid="copies-file" onChange={(e) => { void bring(e.target.files?.[0]); e.target.value = ''; }} />
        {s.list.length ? s.list.map((c) => (
          <Row key={c.path} title={when(c.at)} note={`${formatBytes(c.size)}, from ${c.here ? 'this computer' : c.computer}${c.auto ? ', made by itself' : ''}`} icon={<ArchiveRestore size={18} className="cy-ic" />}>
            <button type="button" className="rw-btn" data-testid="copies-open" onClick={() => void open(c.path, when(c.at))}>Put back</button>
            <ActionMenu label={`More for ${when(c.at)}`} actions={[{ id: 'show', label: 'Show in its folder', icon: FolderOpen, run: () => void revealOutputFile(c.path).then((ok) => ok || notify('The folder could not be opened.', 'error')) }, { id: 'delete', label: 'Delete', icon: Trash2, danger: true, apart: true, run: () => setGone({ what: 'copy', id: c.path, name: when(c.at) }) }]} />
          </Row>
        )) : <p className="cy-none">No copy yet</p>}
      </Group>

      {s.before.length > 0 && (
        <Group title="From before a copy was put back" note="What was here until then. It takes space until you delete it.">
          {s.before.map((b) => (
            <Row key={b.name} title={when(b.at)} note={formatBytes(b.size)} icon={<RotateCcw size={18} className="cy-ic" />}>
              <button type="button" className="rw-btn" disabled={going} data-testid="copies-undo" onClick={() => void back('copies_undo', { name: b.name })}>Go back to it</button>
              <ActionMenu label={`More for ${when(b.at)}`} actions={[{ id: 'delete', label: 'Delete', icon: Trash2, danger: true, run: () => setGone({ what: 'before', id: b.name, name: when(b.at) }) }]} />
            </Row>
          ))}
        </Group>
      )}

      <GlassModal open={ask !== null} title={ready ? 'Put this copy back?' : 'Open a copy'} subtitle={shownAsk?.name} unsaved={false} onClose={leave} maxWidth="max-w-md" testId="copies-dialog">
        {!ready ? (
          <form className="cy-open" onSubmit={(e) => { e.preventDefault(); if (word && ask && !doing) run('copies_open', { path: ask.path, password: word }); }}>
            <Secret label="Password of this copy" testId="copies-word" placeholder="Its password" value={word} onChange={setWord} auto bad={Boolean(s.now.wrong) && !doing} />
            {s.now.wrong && !doing && <p className="cy-warn" role="alert"><CircleAlert size={16} /><span>{s.now.wrong}</span></p>}
            <GlassButton type="submit" variant="primary" disabled={!word || Boolean(doing)} testId="copies-look">{doing ? <><Busy size={16} /> Opening, {Math.round(s.now.share * 100)} %</> : 'Look into it'}</GlassButton>
          </form>
        ) : (
          <div className="cy-ready" data-testid="copies-ready">
            <p>Made {when(ready.about.made)} on {ready.about.computer}, with NEXUS {ready.about.version}.</p>
            <div className="cy-list" tabIndex={-1}><table>
              <thead><tr><th scope="col"><span className="sr-only">What</span></th><th scope="col">In the copy</th><th scope="col">Here now</th></tr></thead>
              <tbody>{NAMES.filter(([k]) => ready.holds[k] || ready.here[k]).map(([k, n]) => <tr key={k} data-differs={(ready.holds[k] ?? 0) !== (ready.here[k] ?? 0) || undefined}><th scope="row">{n}</th><td>{ready.holds[k] ?? 0}</td><td>{ready.here[k] ?? 0}</td></tr>)}</tbody>
            </table></div>
            <p className="cy-warn"><RotateCcw size={16} /><span>NEXUS closes and opens again. What is here now is not lost: it is kept aside, and you can go back to it.</span></p>
            <footer><GlassButton variant="ghost" onClick={leave} disabled={going}>Leave it</GlassButton><GlassButton variant="primary" testId="copies-put-back" disabled={going} onClick={() => void back('copies_put_back', {})}>{going ? <Busy size={16} /> : <ArchiveRestore size={16} />} Put it back</GlassButton></footer>
          </div>
        )}
      </GlassModal>
      <ConfirmDialog open={gone !== null} title={gone?.what === 'before' ? 'Delete what was here before?' : 'Delete this copy?'} message={`${gone?.name ?? ''}. It goes to the recycle bin.`} confirmLabel="Delete" danger onCancel={() => setGone(null)} onConfirm={() => { const g = gone!; setGone(null); run(g.what === 'copy' ? 'copies_delete' : 'copies_forget', g.what === 'copy' ? { path: g.id } : { name: g.id }, 'It is in the recycle bin.'); }} />
    </>
  );
};
