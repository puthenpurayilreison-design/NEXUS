/** Clean: what the files give away, what you want to take out, how it will look, and then the proof. The copy is new, your
 *  file is not touched, and NEXUS reads the copy again before it says that it is clean. */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, BadgeCheck, Check, CircleAlert, Eraser, FolderOpen, Info, MapPinOff, RotateCcw, ShieldCheck, Square, UserRoundX } from 'lucide-react';
import { formatBytes, openOutputFile, revealOutputFile } from '../../api/client';
import { GlassButton } from '../../components/GlassUI';
import { AnimatedNumber } from '../../components/motionKit';
import { SwitchRow } from '../../components/Rows';
import { finish } from '../../utils/finish';
import type { Notify } from '../files/JobList';
import { Progress, shortName } from './Files';
import { isBusy, table, useOne, usePicture, type Found, type Job, type Proof, type Row, type Sort } from './table';
import { clock, many, SORT_IDS, SORTS, stageOf, words } from './words';

const KEEP = 'nexus.security.clean';
const kept = (): { off: Sort[]; neutral: boolean } => {
  try {
    const v = JSON.parse(localStorage.getItem(KEEP) ?? '') as { off?: Sort[]; neutral?: boolean };
    return { off: (v.off ?? []).filter((s) => SORT_IDS.includes(s)), neutral: Boolean(v.neutral) };
  } catch {
    return { off: [], neutral: false };
  }
};
const WAYS: { id: string; label: string; icon: React.FC<{ size?: number }>; on: Sort[] }[] = [
  { id: 'all', label: 'Everything', icon: Eraser, on: SORT_IDS },
  { id: 'place', label: 'Only the place', icon: MapPinOff, on: ['location'] },
  { id: 'who', label: 'Who, where and with what', icon: UserRoundX, on: ['location', 'device', 'author', 'identifier', 'thumbnail', 'hidden', 'document'] },
];

/** What is chosen is remembered: whoever takes out the place once wants it out the next time too. */
function useChoice() {
  const [v, setV] = useState(kept);
  const put = (n: typeof v) => {
    setV(n);
    try {
      localStorage.setItem(KEEP, JSON.stringify(n));
    } catch {
      // It counts for this visit.
    }
  };
  return { on: (s: Sort) => !v.off.includes(s), flip: (s: Sort) => put({ ...v, off: v.off.includes(s) ? v.off.filter((x) => x !== s) : [...v.off, s] }), only: (l: Sort[]) => put({ ...v, off: SORT_IDS.filter((s) => !l.includes(s)) }), chosen: SORT_IDS.filter((s) => !v.off.includes(s)), neutral: v.neutral, setNeutral: (neutral: boolean) => put({ ...v, neutral }) };
}

const Working: React.FC<{ job: Job; id: string }> = ({ job, id }) => (
  <section className="nx-card xc-working" data-testid="xc-working" aria-live="polite">
    <Progress job={job} size={54} />
    <p><strong>{stageOf(job)}</strong><span>{job.of > 0 ? `${formatBytes(job.done)} of ${formatBytes(job.of)}` : 'The copy gets its name only when everything about it was checked.'}</span></p>
    <GlassButton size="sm" variant="ghost" onClick={() => void table.stop([id])}><Square size={13} /> Stop</GlassButton>
  </section>
);

const Side: React.FC<{ id: string; clean?: boolean; title: string; note: string; stamp: string }> = ({ id, clean, title, note, stamp }) => {
  const url = usePicture(id, 640, clean);
  return <figure key={stamp}>{url ? <img src={url} alt="" /> : <span />}<figcaption><b>{title}</b><small>{note}</small></figcaption></figure>;
};

/** What was checked after the copy was made, one line for each check. */
export const ProofCard: React.FC<{ row: Row; p: Proof; onAgain: () => void; notify: Notify }> = ({ row, p, onAgain, notify }) => {
  const good = !p.left.length && !p.traces.length && p.untouched && p.same?.[1] !== false, picture = row.found?.kind.family === 'image';
  const checks: { ok: boolean; title: string; text: string }[] = [
    { ok: !p.left.length, title: p.left.length ? `${many(p.left.length, 'thing')} could not be taken out` : 'Read again from nothing', text: p.left.length ? 'They are listed below.' : 'Another reading of the copy finds none of what you chose.' },
    { ok: !p.traces.length, title: p.traces.length ? 'Some words are still somewhere in the file' : 'The whole file was searched', text: p.traces.length ? p.traces.slice(0, 4).map((t) => `“${t.word}” (${t.times}×)`).join(', ') : 'The words that were taken out are nowhere in it, not even in places no program reads.' },
    ...(p.same ? [{ ok: p.same[1], title: `The ${p.same[0]} ${p.same[1] ? 'is the same' : 'is not the same'}`, text: p.same[1] ? 'Compared with the one before, piece by piece.' : 'Do not use this copy.' }] : []),
    { ok: p.untouched, title: p.untouched ? 'Your file was not touched' : 'Your file changed while NEXUS was working', text: 'Its print is ' + (p.untouched ? 'what it was before.' : 'not what it was before.') },
  ];
  return (
    <section className="nx-card xc-proof" data-good={good || undefined} data-testid="xc-proof">
      <header>
        <i aria-hidden="true">{good ? <ShieldCheck size={26} /> : <CircleAlert size={26} />}</i>
        <div><h3>{good ? 'Checked: what you chose is gone' : 'Made, with something to know'}</h3><p><b>{p.name}</b>{formatBytes(p.size)}</p></div>
        <div className="xc-do">
          <GlassButton size="sm" variant="primary" testId="xc-reveal" onClick={() => void revealOutputFile(p.path)}><FolderOpen size={15} /> Show in folder</GlassButton>
          <GlassButton size="sm" variant="secondary" onClick={() => void openOutputFile(p.path).catch((e: unknown) => notify(words(e, 'It could not be opened.'), 'error'))}>Open</GlassButton>
          <GlassButton size="sm" variant="ghost" testId="xc-again" onClick={onAgain}><RotateCcw size={14} /> Choose again</GlassButton>
        </div>
      </header>
      {picture && <div className="xc-two"><Side id={row.id} title="Before" note={`${many(p.removed.length + p.left.length + p.kept, 'thing')} about you`} stamp={p.path} /><ArrowRight size={20} aria-hidden="true" /><Side id={row.id} clean title="After" note={p.left.length + p.kept ? `${many(p.left.length + p.kept, 'thing')} left` : 'Nothing about you'} stamp={`${p.path}c`} /></div>}
      <ul className="xc-checks">{checks.map((c) => <li key={c.title} data-ok={c.ok}>{c.ok ? <Check size={15} /> : <CircleAlert size={15} />}<span><b>{c.title}</b>{c.text}</span></li>)}</ul>
      {p.remarks.length > 0 && <ul className="xc-remarks">{p.remarks.map((r) => <li key={r}><Info size={14} />{r}</li>)}</ul>}
      <div className="xc-lists">
        <details open={p.removed.length < 9}><summary>Taken out<small>{p.removed.length}</small></summary><Rows list={p.removed} gone /></details>
        {p.left.length > 0 && <details open><summary>Still there<small>{p.left.length}</small></summary><Rows list={p.left} /></details>}
      </div>
      <small className="xc-honest">{p.kept ? `${many(p.kept, 'thing')} you did not choose ${p.kept === 1 ? 'is' : 'are'} still in it. ` : ''}What can be seen or heard in the file itself, a face, a sign, a voice, is not metadata and stays.</small>
    </section>
  );
};
const Rows: React.FC<{ list: { label: string; name: string; value: string; sort?: Sort | null }[]; gone?: boolean; goes?: (s?: Sort | null) => boolean }> = ({ list, gone, goes }) => (
  <ul className="xc-rows">
    {list.map((l, i) => {
      const Icon = l.sort ? SORTS[l.sort].icon : Info, out = gone || goes?.(l.sort);
      return <li key={`${l.name}${i}`} data-gone={out || undefined}><Icon size={14} aria-hidden="true" /><span><b>{l.label}</b><code>{l.name}</code></span><em>{l.value}</em>{goes && <small>{out ? 'goes' : 'stays'}</small>}</li>;
    })}
  </ul>
);

/** The words that say most, for each kind of thing: a point on the map, not the letter N. */
const sampleOf = (f: Found, s: Sort): string | undefined => {
  const k = f.key, own = f.fields.filter((x) => x.sort === s);
  if (s === 'location') return k.place ? `${k.place.lat.toFixed(4)}, ${k.place.lon.toFixed(4)}` : k.place_words[0]?.value;
  if (s === 'device') return k.device.find((d) => d.label === 'Model')?.value ?? own[0]?.value;
  if (s === 'time') { const d = k.dates.find((x) => x.role !== 'file'); if (d) { const c = clock(d.at); return [c.short, c.time].filter(Boolean).join(', '); } }
  if (s === 'hidden' || s === 'identifier' || s === 'camera') return [...new Set(own.map((x) => x.label))].slice(0, 3).join(', ');
  return own[0]?.meaning ?? own[0]?.value;
};
const Choose: React.FC<{ rows: Row[]; found: Found | null; limits: string[]; notify: Notify }> = ({ rows, found, limits, notify }) => {
  const fields = found?.fields;
  const c = useChoice();
  const able = rows.filter((r) => r.found?.able), here = SORT_IDS.filter((s) => able.some((r) => r.found!.exposed[s])), on = here.filter(c.on);
  const count = (s: Sort) => able.reduce((n, r) => n + (r.found!.exposed[s] ?? 0), 0), out = on.reduce((n, s) => n + count(s), 0), all = here.reduce((n, s) => n + count(s), 0);
  const lines = useMemo(() => fields?.filter((f) => f.sort) ?? null, [fields]);
  const go = async () => {
    try {
      await table.run('inspect_clean', { ids: able.map((r) => r.id), remove: c.chosen, neutral: c.neutral });
    } catch (e) {
      notify(words(e, 'The copy could not be made.'), 'error');
    }
  };
  if (!able.length) return <section className="nx-card xc-cannot" data-testid="xc-cannot"><CircleAlert size={22} /><div><h3>{rows.length === 1 ? 'This kind of file cannot be cleaned here' : 'None of these files can be cleaned here'}</h3><p>{limits[0] ?? 'NEXUS does not know how to change them safely, so it does not.'}</p></div></section>;
  if (!here.length) return <section className="nx-card xc-cannot" data-good="true" data-testid="xc-nothing"><BadgeCheck size={22} /><div><h3>There is nothing to take out</h3><p>Nothing about people, places, devices or dates was found in {rows.length === 1 ? 'it' : 'them'}. That is what NEXUS can read: it is not a promise that nobody could find anything.</p></div></section>;
  return (
    <>
      <section className="nx-card xc-choose" data-testid="xc-choose">
        <header><h3>What to take out</h3><div className="xc-ways">{WAYS.map(({ id, label, icon: Icon, on: l }) => <button key={id} type="button" data-testid={`xc-way-${id}`} aria-pressed={here.every((s) => c.on(s) === l.includes(s))} onClick={() => c.only(l)}><Icon size={14} />{label}</button>)}</div></header>
        <div className="xc-sorts">
          {here.map((s) => {
            const { icon: Icon, name, text } = SORTS[s], sample = found && sampleOf(found, s);
            return (
              <button key={s} type="button" role="switch" aria-checked={c.on(s)} data-testid={`xc-sort-${s}`} onClick={() => c.flip(s)}>
                <Icon size={18} /><span><b>{name}<small>{count(s)}</small></b><em>{sample || text}</em></span><i aria-hidden="true"><Check size={13} /></i>
              </button>
            );
          })}
        </div>
        <SwitchRow title="Give the copy a name that says nothing" note="“Photo”, “Document” instead of the name it has now" on={c.neutral} onChange={c.setNeutral} testId="xc-neutral" />
        {limits.length > 0 && <ul className="xc-remarks">{limits.map((l) => <li key={l}><Info size={14} />{l}</li>)}</ul>}
        <footer>
          <p><strong><AnimatedNumber value={out} format={(v) => String(Math.round(v))} /></strong> of {all} {all === 1 ? 'thing goes' : 'things go'}{able.length < rows.length ? `. ${many(rows.length - able.length, 'file')} cannot be cleaned.` : ''}</p>
          <GlassButton variant="primary" testId="xc-go" disabled={!on.length} onClick={() => void go()}><Eraser size={16} /> {able.length === 1 ? 'Make a clean copy' : `Make ${able.length} clean copies`}</GlassButton>
        </footer>
      </section>
      {lines && lines.length > 0 && <section className="nx-card xc-preview" data-testid="xc-preview"><h3>Before and after</h3><Rows list={lines.slice(0, 400)} goes={(s) => Boolean(s && c.on(s))} />{lines.length > 400 && <p className="se-none">And {lines.length - 400} more.</p>}</section>}
    </>
  );
};

export const Clean: React.FC<{ row: Row; notify: Notify; tools: React.ReactNode }> = ({ row, notify, tools }) => {
  const one = useOne(row), [again, setAgain] = useState('');
  const p = one?.proof, was = useRef(row.clean?.state);
  useEffect(() => {
    // Only when it ends while you look at it, not at every visit.
    if (was.current === 'working' && row.clean?.state === 'done' && row.proof) finish({ kind: 'clean', title: 'Clean copy ready', text: `${many(row.proof.removed, 'thing')} taken out` });
    was.current = row.clean?.state;
  }, [row.clean?.state, row.proof]);
  if (!row.found || !one?.found) return null;
  return (
    <div className="sw" data-testid="sx-clean">
      <div className="sw-bar"><h3 title={row.name}>{shortName(row.name)}</h3>{tools}</div>
      {isBusy(row.clean) ? <Working job={row.clean!} id={row.id} />
        : p && again !== p.path ? <ProofCard row={row} p={p} notify={notify} onAgain={() => setAgain(p.path)} />
          : (
            <>
              {row.clean?.state === 'failed' && <p className="sw-wrong" role="alert"><CircleAlert size={16} />{row.clean.error}</p>}
              {row.clean?.state === 'stopped' && <p className="sw-wrong" data-soft="true"><Info size={16} />Stopped. Nothing was left half made.</p>}
              <Choose rows={[row]} found={one.found} limits={one.found.cleaning.limits} notify={notify} />
            </>
          )}
    </div>
  );
};

export const CleanAll: React.FC<{ rows: Row[]; notify: Notify; onChoose: (id: string) => void; tools: React.ReactNode }> = ({ rows, notify, onChoose, tools }) => {
  const working = rows.filter((r) => isBusy(r.clean)), made = rows.filter((r) => r.proof), failed = rows.filter((r) => r.clean?.state === 'failed');
  const folder = made[0]?.proof?.path, clean = made.filter((r) => !r.proof!.left && !r.proof!.traces && r.proof!.untouched).length;
  return (
    <div className="sw" data-testid="sx-clean-all">
      <div className="sw-bar"><h3>{many(rows.length, 'file')} together</h3>{tools}</div>
      {(working.length > 0 || made.length > 0 || failed.length > 0) && (
        <section className="nx-card xc-many" data-testid="xc-many">
          <header>
            <div><h3>{working.length ? `${made.length + failed.length} of ${made.length + failed.length + working.length} done` : `${many(clean, 'copy', 'copies')} checked and clean`}</h3><p>{failed.length ? `${many(failed.length, 'file')} could not be cleaned. ` : ''}{made.length - clean > 0 ? `${many(made.length - clean, 'copy', 'copies')} with something to know.` : 'Each copy was read again after it was made.'}</p></div>
            {working.length ? <GlassButton size="sm" variant="ghost" onClick={() => void table.stop(rows.map((r) => r.id))}><Square size={13} /> Stop</GlassButton> : folder && <GlassButton size="sm" variant="primary" onClick={() => void revealOutputFile(folder)}><FolderOpen size={15} /> Show in folder</GlassButton>}
          </header>
          <ul>{[...working, ...failed, ...made].map((r) => <li key={r.id}><button type="button" onClick={() => onChoose(r.id)}>{isBusy(r.clean) ? <Progress job={r.clean!} size={20} /> : r.clean?.state === 'failed' ? <CircleAlert size={17} className="sf-bad" /> : <Check size={17} className="xc-tick" />}<b>{shortName(r.name)}</b><small>{isBusy(r.clean) ? stageOf(r.clean) : r.clean?.state === 'failed' ? r.clean.error : r.proof!.removed || r.proof!.left ? `${many(r.proof!.removed, 'thing')} taken out${r.proof!.left ? `, ${r.proof!.left} still there` : ''}` : 'There was nothing to take out'}</small></button></li>)}</ul>
        </section>
      )}
      {!working.length && <Choose rows={rows.filter((r) => r.found)} found={null} limits={[]} notify={notify} />}
    </div>
  );
};
