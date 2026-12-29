/** Widgets of your own things: a note, things to do, pictures, the tools you choose, a question for the AI, the throwaway mailbox. */
import React, { useEffect, useRef, useState } from 'react';
import { ArrowUp, Bot, Check, Copy, GraduationCap, ImagePlus, ListTodo, Mail, Plus, StickyNote, X } from 'lucide-react';
import { copyTextToClipboard, getFileUrl, nexusRpc, stageWorkspaceFile } from '../../../api/client';
import type { ModuleId, TempMailStateSnapshot } from '../../../types/nexus';
import { handOff } from '../../../utils/handoff';
import { LANG } from '../../../utils/lang';
import { isMotionDisabled } from '../../../utils/motion';
import { useActivity } from '../../../state/activity';
import { quick } from '../../count/quick';
import { count, newId } from '../board';
import { useHomeStore } from '../store';
import { toolOf, type Tool } from '../tools';
import { PICTURES } from '../../../utils/upright';
import { Blank, list, Top, words, type FaceProps } from './parts';

/* ---------------------------------------------------------------- a note */

export const NoteFace: React.FC<FaceProps> = ({ options, set, live }) => {
  const [text, setText] = useState(words(options.text)), kept = useRef(text);
  // Changed elsewhere (undo, another page): what is written there counts, unless it is written here now.
  useEffect(() => { const t = words(options.text); if (t !== kept.current) { kept.current = t; setText(t); } }, [options.text]);
  return (
    <div className="hx hx-note-card">
      <Top icon={StickyNote}>{words(options.title) || 'Note'}</Top>
      <textarea value={text} placeholder="Write anything" aria-label="Note" spellCheck={false} maxLength={6000} readOnly={!live} data-testid="home-note" onChange={(e) => { setText(e.target.value); kept.current = e.target.value; set({ text: e.target.value }); }} />
    </div>
  );
};

/* ---------------------------------------------------------------- things to do */

export interface Todo { id: string; text: string; done: boolean; due?: string; at?: number }
const near = (due: string): { text: string; late: boolean } => {
  const now = new Date(), today = new Date(now.getFullYear(), now.getMonth(), now.getDate()), [y, m, d] = due.split('-').map(Number), n = Math.round((+new Date(y, m - 1, d) - +today) / 86_400_000);
  return { late: n < 0, text: n < -1 ? `${-n} days late` : n === -1 ? 'Yesterday' : n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : new Date(y, m - 1, d).toLocaleDateString(LANG, n < 7 ? { weekday: 'long' } : { day: 'numeric', month: 'short' }) };
};
/** What is open first, by day; what is done sinks. */
export const inOrder = (all: Todo[]): Todo[] => [...all].sort((a, b) => Number(a.done) - Number(b.done) || (a.done ? (b.at ?? 0) - (a.at ?? 0) : (a.due ?? '9').localeCompare(b.due ?? '9')));
export const TodoFace: React.FC<FaceProps> = ({ options, set, h }) => {
  const all = list<Todo>(options.items), [text, setText] = useState(''), open = all.filter((t) => !t.done).length, still = isMotionDisabled();
  // Ticked: it stays a moment where it is, so that you see what you did, then it goes down.
  const [fresh, setFresh] = useState<string | null>(null);
  const shown = inOrder(all.map((t) => (t.id === fresh ? { ...t, done: false } : t)));
  const add = (e: React.FormEvent) => {
    e.preventDefault();
    const t = text.trim();
    if (!t) return;
    // "Maths ex. 5 tomorrow": the day is taken out of the words.
    const q = quick(t);
    set({ items: [...all, { id: newId(), text: (q?.title || t).slice(0, 200), done: false, due: q?.date }].slice(-200) });
    setText('');
  };
  const tick = (t: Todo) => {
    set({ items: all.map((v) => (v.id === t.id ? { ...v, done: !v.done, at: Date.now() } : v)) });
    if (t.done || still) return;
    setFresh(t.id);
    window.setTimeout(() => setFresh((f) => (f === t.id ? null : f)), 900);
  };
  return (
    <div className="hx hx-todo">
      <Top icon={ListTodo} right={<b>{open || ''}</b>}>{words(options.title) || 'To do'}</Top>
      <ul>
        {shown.map((t) => {
          const done = all.find((v) => v.id === t.id)!.done, due = t.due ? near(t.due) : null;
          return (
            <li key={t.id} data-done={done || undefined}>
              <button type="button" role="checkbox" aria-checked={done} aria-label={t.text} onClick={() => tick({ ...t, done })}><Check size={13} strokeWidth={3} /></button>
              <span><strong>{t.text}</strong>{due && <small data-late={(due.late && !done) || undefined}>{due.text}</small>}</span>
              <button type="button" className="hx-away" aria-label={`Remove ${t.text}`} onClick={() => set({ items: all.filter((v) => v.id !== t.id) })}><X size={14} /></button>
            </li>
          );
        })}
        {!all.length && <li className="hx-none">{h >= 10 ? 'Nothing to do. Write “History pages 20‑25 Monday” and the day is understood.' : 'Nothing to do'}</li>}
      </ul>
      <form onSubmit={add}><Plus size={15} /><input value={text} onChange={(e) => setText(e.target.value)} placeholder="Add one" aria-label="Something to do" data-testid="home-todo-add" spellCheck={false} /></form>
    </div>
  );
};

/* ---------------------------------------------------------------- pictures */

export interface Kept { name: string; soft: string; light: number; width?: number; height?: number }
export async function takePictures(files: File[], notify: FaceProps['notify']): Promise<Kept[]> {
  const out: Kept[] = [];
  for (const f of files) {
    try {
      const s = await stageWorkspaceFile(f);
      out.push(await nexusRpc<Kept>('home_picture', { path: s.staged_path }));
    } catch (e) {
      notify(e instanceof Error ? e.message : `${f.name} could not be read.`, 'error');
    }
  }
  return out;
}
export const PhotoFace: React.FC<FaceProps> = ({ options, set, notify, live }) => {
  const all = list<Kept>(options.pictures), dir = useHomeStore((s) => s.dir), input = useRef<HTMLInputElement>(null), every = Number(options.every) || 10;
  const [at, setAt] = useState(0), n = all.length, i = n ? at % n : 0;
  useEffect(() => {
    if (n < 2 || !live) return undefined;
    const t = window.setInterval(() => !document.hidden && setAt((v) => v + 1), every * 60_000);
    return () => window.clearInterval(t);
  }, [n, every, live]);
  const pick = <input ref={input} type="file" accept={PICTURES} multiple hidden data-testid="home-photo-input" onChange={(e) => { const f = [...(e.target.files ?? [])].slice(0, 24); e.target.value = ''; void takePictures(f, notify).then((k) => k.length && set({ pictures: [...all, ...k].slice(-24) })); }} />;
  if (!n) return <><Blank icon={ImagePlus} title="Your pictures" text="One, or many that take turns" act="Choose" onAct={() => input.current?.click()} />{pick}</>;
  return (
    <div className="hx hx-photo" onClick={() => n > 1 && setAt(i + 1)} title={n > 1 ? 'Next picture' : undefined}>
      {/* Only the one that is seen and the next one: the others are not even loaded. */}
      {all.map((p, k) => (k === i || k === (i + 1) % n) && <img key={p.name} src={getFileUrl(`${dir}/${p.name}`, true)} alt="" draggable={false} data-on={k === i || undefined} />)}
      {pick}
    </div>
  );
};

/* ---------------------------------------------------------------- your tools */

/** How many side by side, so that the icons are as large as they can be and the last line is as full as it can be. */
const across = (n: number, w: number, h: number): number => {
  let best = 1, most = 0;
  for (let c = 1; c <= n; c += 1) {
    const rows = Math.ceil(n / c), size = Math.min((w * 105) / c, (h * 25) / rows, 130) - (c * rows - n) * 1.5;
    if (size > most + 0.5) [best, most] = [c, size];
  }
  return best;
};
const MOST_USED = ['media', 'converter', 'ai', 'images-pdf', 'vault', 'qr', 'downloads', 'cleaner'];
export const ToolsFace: React.FC<FaceProps> = ({ options, go, w, h }) => {
  const { items } = useActivity(), tools: Tool[] = (list<string>(options.tools).length ? list<string>(options.tools) : MOST_USED.slice(0, 4)).map(toolOf).filter((t): t is Tool => Boolean(t));
  const cols = across(tools.length, w, h);
  return (
    <nav className="hx hx-tools" data-one={tools.length === 1 || undefined} aria-label="Your tools" style={{ '--cols': cols, '--rows': Math.ceil(tools.length / cols) } as React.CSSProperties}>
      {tools.map((t) => {
        const I = t.icon, busy = items.filter((i) => i.module === t.id).length;
        return <button key={t.id} type="button" data-tool={t.id} title={t.hint} data-testid={`home-tool-${t.id}`} onClick={() => { count(`tool:${t.id}`); go(t.id as ModuleId); }}><i className="nx-tile"><I />{busy > 0 && <b>{busy}</b>}</i><span>{t.label}</span></button>;
      })}
    </nav>
  );
};

/* ---------------------------------------------------------------- a question */

export const AskFace: React.FC<FaceProps> = ({ go }) => {
  const [text, setText] = useState('');
  const ask = (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    handOff({ module: 'ai', text: text.trim(), intent: 'ask' });
    setText('');
    go('ai');
  };
  return (
    <div className="hx hx-ask">
      <Top icon={Bot}>NEXUS AI</Top>
      <form onSubmit={ask}><input value={text} onChange={(e) => setText(e.target.value)} placeholder="Ask something" aria-label="Ask NEXUS AI" data-testid="home-ask" autoComplete="off" /><button type="submit" className="hx-round" data-main disabled={!text.trim()} aria-label="Ask"><ArrowUp size={16} /></button></form>
    </div>
  );
};

/* ---------------------------------------------------------------- questions to go over */

interface StudyDay { due: number; fresh: number; answered: number; days: number; sets: number; tests: { id: string; title: string; exam: string; known: number }[] }
export const StudyFace: React.FC<FaceProps> = ({ go, w, h }) => {
  const [s, setS] = useState<StudyDay | null | undefined>(undefined);
  useEffect(() => {
    let here = true;
    const look = () => { if (!document.hidden) nexusRpc<StudyDay>('study_today').then((v) => here && setS(v), () => here && setS((o) => o ?? null)); };
    look();
    const t = window.setInterval(look, 60_000);
    document.addEventListener('visibilitychange', look);
    return () => { here = false; window.clearInterval(t); document.removeEventListener('visibilitychange', look); };
  }, []);
  const open = () => { handOff({ module: 'ai', intent: 'study' }); go('ai'); };
  if (s === undefined) return <div className="hx" />;
  if (!s?.sets) return <Blank icon={GraduationCap} title="Your notes, as questions" text="One at a time, again on the right days" act="Make some" onAct={open} />;
  const n = s.due || s.fresh, tests = [...s.tests].sort((a, b) => a.exam.localeCompare(b.exam));
  return (
    <div className="hx hx-study">
      <Top icon={GraduationCap} right={s.days > 1 ? <b title="Days in a row">{s.days}</b> : undefined}>Study</Top>
      <button type="button" onClick={open} data-testid="home-study"><strong className="hx-big">{n}</strong><small>{s.due ? `${n === 1 ? 'question' : 'questions'} to go over` : s.fresh ? `new ${n === 1 ? 'question' : 'questions'}` : 'Nothing waits today'}</small></button>
      {(h >= 12 || (w >= 4 && h >= 8)) && tests.length > 0 && <ul>{tests.slice(0, h >= 12 ? 4 : 2).map((x) => <li key={x.id}><span>{x.title}</span><small data-late={near(x.exam).late || undefined}><i>{near(x.exam).text}, </i>{Math.round(x.known * 100)}%</small></li>)}</ul>}
    </div>
  );
};

/* ---------------------------------------------------------------- the throwaway mailbox */

export const MailFace: React.FC<FaceProps> = ({ go, notify, h }) => {
  const [s, setS] = useState<TempMailStateSnapshot | null | undefined>(undefined);
  useEffect(() => {
    let here = true;
    const look = () => { if (!document.hidden) nexusRpc<TempMailStateSnapshot>('tempmail_get_state', { refresh_providers: false }).then((v) => here && setS(v), () => here && setS((o) => o ?? null)); };
    look();
    const t = window.setInterval(look, 45_000);
    return () => { here = false; window.clearInterval(t); };
  }, []);
  if (s === undefined) return <div className="hx" />;
  const box = s?.active_mailbox;
  if (!box) return <Blank icon={Mail} title="No address yet" text="For a site you do not trust" act="Make one" onAct={() => go('tempmail')} />;
  const news = (s?.messages ?? []).filter((m) => m.mailbox_id === box.id);
  return (
    <div className="hx hx-mail">
      <Top icon={Mail} right={box.unread_count ? <b>{box.unread_count}</b> : undefined}>Temp Mail</Top>
      <button type="button" className="hx-address" title="Copy" onClick={() => void copyTextToClipboard(box.address).then(() => notify('Address copied.', 'success'))}><strong>{box.address}</strong><Copy size={14} /></button>
      <ul className="hx-fit">{news.slice(0, Math.max(1, Math.floor((h - 5) / 2.4))).map((m) => <li key={m.id}><button type="button" onClick={() => go('tempmail')} data-new={!m.is_read || undefined}><strong>{m.from_name || m.from_address}</strong><small>{m.top_otp ? `Code ${m.top_otp.code}` : m.subject || m.preview}</small></button></li>)}{!news.length && <li className="hx-none">Nothing has arrived yet</li>}</ul>
    </div>
  );
};
