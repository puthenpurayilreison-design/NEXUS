/** AI check: what in a text, a piece of code or a picture comes from models more often than from people, and the other way
 *  round. It shows the signs, how often it was right and wrong when it was measured, and says when it does not know. */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BadgeCheck, Bot, CircleAlert, CircleHelp, Code2, FileText, Image as Pictures, Scale, Square, TextCursorInput, UserRound } from 'lucide-react';
import { nexusRpc } from '../../api/client';
import { GlassButton, SegmentedGlassBar } from '../../components/GlassUI';
import type { Notify } from '../files/JobList';
import { Progress, shortName, Thumb } from './Files';
import { isBusy, table, useOne, usePicture, type Answer, type Row, type Sign, type Verdict } from './table';
import { ANSWERS, many, stageOf, words } from './words';

const ICON: Record<Answer, React.FC<{ size?: number }>> = { verified: BadgeCheck, ai: Bot, people: UserRound, unsure: CircleHelp };
const WEIGHT: Record<Sign['weight'], [number, string]> = { light: [1, 'light'], medium: [2, 'medium'], strong: [3, 'strong'], proof: [4, 'checked'] };

/** One sign: which way it points, and how much it counts. */
const SignRow: React.FC<{ s: Sign }> = ({ s }) => (
  <li data-toward={s.toward} data-weight={s.weight}>
    <span className="sv-weight" role="img" aria-label={`${WEIGHT[s.weight][1]} sign ${s.toward === 'ai' ? 'of a model' : s.toward === 'people' ? 'of a person' : 'of nothing in particular'}`}>{[1, 2, 3, 4].map((i) => <i key={i} data-on={WEIGHT[s.weight][0] >= i || undefined} />)}</span>
    <div><b>{s.title}</b><p>{s.detail}</p>{s.examples && s.examples.length > 0 && <ul>{s.examples.map((e) => <li key={e}><q>{e}</q></li>)}</ul>}</div>
  </li>
);

/** What the numbers mean, drawn: a hundred things, and how many of them end where they should not. */
const Dots: React.FC<{ n: number; label: string; tone: 'wrong' | 'found' }> = ({ n, label, tone }) => (
  <figure data-tone={tone}><span aria-hidden="true">{Array.from({ length: 100 }, (_, i) => <i key={i} data-on={i < Math.round(n) || undefined} data-part={i === Math.floor(n) && n % 1 >= 0.2 && n % 1 < 0.5 ? true : undefined} />)}</span><figcaption>{label}</figcaption></figure>
);
const per = (n: number): string => (n === 0 ? 'none' : n < 1 ? 'fewer than 1' : String(Math.round(n)));
const Measured: React.FC<{ v: Verdict }> = ({ v }) => {
  const m = v.measured;
  if (!m) return null;
  return (
    <section className="sv-measured" data-testid="sv-measured">
      <h4><Scale size={15} />How often it is right</h4>
      <div>
        <Dots tone="wrong" n={m.wrong / 10} label={`Of 1,000 by people, ${m.wrong === 0 ? 'none was' : `${per(m.wrong)} ${m.wrong < 1.5 ? 'was' : 'were'}`} taken for the work of a model`} />
        {m.models > 0 ? <Dots tone="found" n={m.found} label={`Of 100 by models, ${m.found === 0 ? 'none was' : `${per(m.found)} were`} found. The others passed unseen`} /> : <p>How many texts by models it finds was not measured for this language.</p>}
      </div>
      <small>Measured on {m.on}.</small>
    </section>
  );
};

const What = { text: { name: 'Text', icon: FileText }, code: { name: 'Code', icon: Code2 }, picture: { name: 'Picture', icon: Pictures } };
export const VerdictCard: React.FC<{ v: Verdict; title?: string; small?: boolean; picture?: string | null }> = ({ v, title, small, picture }) => {
  const Icon = ICON[v.result], W = What[v.what];
  const ai = v.signs.filter((s) => s.toward === 'ai'), people = v.signs.filter((s) => s.toward === 'people'), other = v.signs.filter((s) => s.toward === 'nobody'), [open, setOpen] = useState(!small);
  return (
    <section className="nx-card sv" data-answer={v.result} data-testid="sv" data-what={v.what}>
      <header>
        <i className="sv-seal" aria-hidden="true"><Icon size={26} /></i>
        <div><small><W.icon size={13} />{title ?? W.name}{v.language ? `, ${v.language}` : ''}{v.size > 0 && v.what !== 'picture' ? `, ${many(v.size, v.what === 'code' ? 'line' : 'word')}` : ''}</small><h3 data-testid="sv-answer">{ANSWERS[v.result].name}</h3><p>{v.says}</p></div>
        {picture && <img src={picture} alt="" />}
        {small && <GlassButton size="sm" variant="ghost" onClick={() => setOpen(!open)}>{open ? 'Less' : 'Why'}</GlassButton>}
      </header>
      {open && (
        <>
          {v.signs.length > 0 ? (
            <div className="sv-sides" data-one={!ai.length || !people.length || undefined}>
              {ai.length > 0 && <div><h4>More usual for models</h4><ul className="sv-signs">{ai.map((s) => <SignRow key={s.title + s.detail} s={s} />)}</ul></div>}
              {people.length > 0 && <div><h4>More usual for people</h4><ul className="sv-signs">{people.map((s) => <SignRow key={s.title + s.detail} s={s} />)}</ul></div>}
              {other.length > 0 && <div><h4>Good to know</h4><ul className="sv-signs">{other.map((s) => <SignRow key={s.title + s.detail} s={s} />)}</ul></div>}
            </div>
          ) : <p className="se-none">No sign in either direction.</p>}
          {v.parts.length > 1 && v.parts.some((p) => p.result !== 'unsure') && <details className="sv-parts"><summary>Part by part<small>{v.parts.length}</small></summary><ol>{v.parts.map((p, i) => <li key={i} data-answer={p.result}><small>{ANSWERS[p.result].short}</small><p data-code={v.what === 'code' || undefined}>{p.text}</p></li>)}</ol></details>}
          <Measured v={v} />
          <ul className="sv-limits">{v.limits.map((l) => <li key={l}>{l}</li>)}</ul>
        </>
      )}
    </section>
  );
};

const LONG = 'nexus.security.paste';
/** Words that are pasted are checked here and forgotten when you leave: they are not written anywhere. */
export const Paste: React.FC<{ notify: Notify; onType?: (typed: boolean) => void }> = ({ notify }) => {
  const [text, setText] = useState(''), [as_, setAs] = useState<'auto' | 'text' | 'code'>('auto'), [v, setV] = useState<Verdict | null>(null), [busy, setBusy] = useState(false);
  const n = useMemo(() => text.trim().split(/\s+/).filter(Boolean).length, [text]);
  const go = async () => {
    if (!n || busy) return;
    setBusy(true);
    try {
      setV(await nexusRpc<Verdict>('inspect_words', { text, as: as_ === 'auto' ? null : as_ }));
    } catch (e) {
      notify(words(e, 'It could not be checked.'), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="sw" data-testid="sx-paste">
      <section className="nx-card sp">
        <textarea id={LONG} data-testid="sp-text" value={text} spellCheck={false} aria-label="Text or code to check" placeholder="Paste a text or a piece of code" onChange={(e) => { setText(e.target.value); setV(null); }} onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void go(); }} />
        <footer>
          <SegmentedGlassBar<'auto' | 'text' | 'code'> layoutId="sx-paste" size="sm" ariaLabel="What it is" value={as_} onChange={(x) => { setAs(x); setV(null); }} options={[{ id: 'auto', label: 'Find out' }, { id: 'text', label: 'Text' }, { id: 'code', label: 'Code' }]} />
          <small>{n === 0 ? 'At least 80 words, or 12 lines of code' : many(n, 'word')}{n > 0 && n < 80 && as_ !== 'code' ? ', few to say something about how a text is written' : ''}</small>
          <GlassButton variant="primary" testId="sp-go" disabled={!n || busy} onClick={() => void go()}>{busy ? 'Reading…' : 'Check it'}</GlassButton>
        </footer>
      </section>
      {v && <VerdictCard v={v} />}
      {!v && <Honest />}
    </div>
  );
};
/** Said before anybody checks anything. */
export const Honest: React.FC = () => (
  <section className="nx-card sv-honest" data-testid="sv-honest">
    <Scale size={20} />
    <div><h3>What this check can say, and what it cannot</h3><p>It looks for signs that were measured on thousands of texts, programs and pictures whose author is known. It is set to be wrong with people as rarely as possible, about 1 time in 100 or fewer, so it lets most of what models make go by. “Inconclusive” is the most common answer, and it is an honest one. It never proves who made something.</p></div>
  </section>
);

function useCheck(row: Row, notify: Notify) {
  const asked = useRef('');
  const fits = row.found && !['video', 'audio', 'archive', 'other'].includes(row.found.kind.family);
  useEffect(() => {
    if (!fits || row.check || asked.current === row.id) return;
    asked.current = row.id;
    void table.run('inspect_check', { ids: [row.id] }).catch((e: unknown) => notify(words(e, 'It could not be checked.'), 'error'));
  }, [row.id, fits, row.check, notify]);
  return Boolean(fits);
}
export const AiCheck: React.FC<{ row: Row; notify: Notify; tools: React.ReactNode }> = ({ row, notify, tools }) => {
  const fits = useCheck(row, notify), one = useOne(row), v = one?.verdicts;
  const picture = usePicture(row.id, 480, false, row.found?.kind.family === 'image');
  if (!row.found) return null;
  const pictures = v?.filter((x) => x.what === 'picture') ?? [], main = v?.filter((x) => x.what !== 'picture') ?? [];
  return (
    <div className="sw" data-testid="sx-check">
      <div className="sw-bar"><h3 title={row.name}>{shortName(row.name)}</h3>{tools}</div>
      {!fits ? <section className="nx-card xc-cannot"><CircleAlert size={22} /><div><h3>{['video', 'audio'].includes(row.found.kind.family) ? 'Films and sounds are not checked' : 'There is nothing here to check'}</h3><p>{['video', 'audio'].includes(row.found.kind.family) ? 'There is no way to do it that NEXUS could stand behind. Metadata can still say with which program they were made.' : 'The check looks at texts, code and pictures, also inside PDFs and documents.'}</p></div></section>
        : isBusy(row.check) || (!row.check && !v) ? <section className="nx-card xc-working" aria-live="polite"><Progress job={row.check ?? { state: 'waiting', stage: '', done: 0, of: 0, error: null }} size={54} /><p><strong>{stageOf(row.check) || 'Waiting'}</strong><span>Everything happens on this computer</span></p><GlassButton size="sm" variant="ghost" onClick={() => void table.stop([row.id])}><Square size={13} /> Stop</GlassButton></section>
          : v ? (
            <>
              {main.map((x, i) => <VerdictCard key={i} v={x} />)}
              {pictures.length > 1 && <h4 className="sv-more">{many(pictures.length, 'picture')} {main.length ? 'inside' : ''}</h4>}
              {pictures.map((x, i) => <VerdictCard key={`p${i}`} v={x} small={v.length > 1} title={v.length > 1 ? x.name : undefined} picture={v.length > 1 ? undefined : picture} />)}
            </>
          ) : row.check?.state !== 'done' ? <p className="sw-wrong" role="alert"><CircleAlert size={16} />{row.check?.error ?? 'Stopped.'}<GlassButton size="sm" variant="ghost" onClick={() => void table.run('inspect_check', { ids: [row.id] })}>Try again</GlassButton></p> : null}
    </div>
  );
};
export const AiCheckAll: React.FC<{ rows: Row[]; onChoose: (id: string) => void; tools: React.ReactNode }> = ({ rows, onChoose, tools }) => {
  const todo = rows.filter((r) => r.found && !r.check && !['video', 'audio', 'archive', 'other'].includes(r.found.kind.family)), busy = rows.filter((r) => isBusy(r.check)).length;
  const order: Answer[] = ['verified', 'ai', 'people', 'unsure'], n = (a: Answer) => rows.filter((r) => r.result === a).length;
  return (
    <div className="sw" data-testid="sx-check-all">
      <div className="sw-bar"><h3>{many(rows.length, 'file')}</h3>{tools}</div>
      <section className="nx-card xt-head">
        <div className="xt-sum sv-sum">{order.filter(n).map((a) => <span key={a} data-answer={a}><b>{n(a)}</b>{ANSWERS[a].short.toLowerCase()}</span>)}{!order.some(n) && <p>One answer for each file, with the reasons.</p>}</div>
        {todo.length > 0 ? <GlassButton size="sm" variant="primary" testId="sv-all-go" onClick={() => void table.run('inspect_check', { ids: todo.map((r) => r.id) })}><TextCursorInput size={15} /> Check {many(todo.length, 'file')}</GlassButton> : busy > 0 ? <small>{busy} still being read</small> : null}
      </section>
      <section className="nx-card xc-many"><ul>{rows.map((r) => <li key={r.id}><button type="button" onClick={() => onChoose(r.id)}>{isBusy(r.check) ? <Progress job={r.check!} size={20} /> : <Thumb row={r} size={26} />}<b>{shortName(r.name)}</b><small>{r.check?.error ?? (isBusy(r.check) ? stageOf(r.check) : r.result ? '' : r.found && ['video', 'audio', 'archive', 'other'].includes(r.found.kind.family) ? 'Not a kind that is checked' : 'Not checked yet')}</small>{r.result && <span className="sf-answer" data-answer={r.result}>{ANSWERS[r.result].short}</span>}</button></li>)}</ul></section>
    </div>
  );
};
