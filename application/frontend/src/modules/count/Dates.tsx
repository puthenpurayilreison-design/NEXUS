/** NX COUNT and calendars: dates from a calendar, a list of contacts or a table, to choose from; and a calendar file with your own. */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarCheck, CalendarDays, FileUp, FolderOpen, Link2, Undo2 } from 'lucide-react';
import { nexusRpc, openOutputFile, revealOutputFile, stageWorkspaceFile } from '../../api/client';
import { GlassButton, GlassModal } from '../../components/GlassUI';
import { NextSteps } from '../../components/NextSteps';
import { LANG } from '../../utils/lang';
import { said, type Notify } from '../files/JobList';
import { ICONS } from './icons';
import { dayText, emptyPlan, type Category, type Plan } from './model';
import { kindOf } from './quick';

export interface Found { plan: Plan; date: string; at_ms: number; past: boolean; already: boolean; own_rule: boolean }
interface Read { name: string | null; found: Found[]; skipped: number; strange: string[]; kind: 'calendar' | 'contacts' | 'table' }
/** What the engine calls "personal" may say more in its name. */
export const asPlan = (f: Found): Plan => {
  const category: Category = f.plan.category === 'personal' ? kindOf(f.plan.title) : f.plan.category;
  return { ...emptyPlan(category), ...f.plan, category };
};
const AGAIN: Record<string, string> = { daily: 'every day', week5: 'Monday to Friday', week6: 'Monday to Saturday', weekly: 'every week', monthly: 'every month', yearly: 'every year' };
const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const n = (v: number) => v.toLocaleString(LANG), dates = (v: number) => `${n(v)} ${v === 1 ? 'date' : 'dates'}`;
/** More than this is a calendar one lives by, not a list of things to wait for: then nothing is ticked beforehand. */
const FEW = 40, SHOWN = 300;

export const DatesIn: React.FC<{
  open: boolean;
  /** A file that was dropped, or an address that was pasted. */
  given: { file?: File; url?: string } | null;
  notify: Notify;
  onOne: (p: Plan) => void;
  onClose: () => void;
  onChanged: () => Promise<void>;
}> = ({ open, given, notify, onOne, onClose, onChanged }) => {
  const [read, setRead] = useState<(Read & { from: string }) | null>(null), [busy, setBusy] = useState(false), [wrong, setWrong] = useState<string | null>(null), [url, setUrl] = useState('');
  const [on, setOn] = useState<Set<number>>(new Set()), [word, setWord] = useState(''), [past, setPast] = useState(false), [done, setDone] = useState<{ ids: string[]; wrong: { title: string; why: string }[] } | null>(null);
  const turn = useRef(0);
  const take = async (from: { file?: File; url?: string }) => {
    const mine = (turn.current += 1);
    setBusy(true); setWrong(null); setDone(null); setRead(null);
    try {
      const r = await nexusRpc<Read>('count_dates', from.url ? { url: from.url } : { path: (await stageWorkspaceFile(from.file!)).staged_path });
      // Closed while it was being read, or another calendar was given.
      if (mine !== turn.current) return;
      // One single date goes straight into the form.
      if (r.found.length === 1 && !r.found[0].already) { onClose(); onOne(asPlan(r.found[0])); return; }
      const coming = r.found.map((f, i) => [f, i] as const).filter(([f]) => !f.past && !f.already);
      setOn(new Set(r.kind !== 'calendar' || coming.length <= FEW ? coming.map(([, i]) => i) : []));
      setPast(!r.found.some((f) => !f.past)); setWord(''); setRead({ ...r, from: from.file?.name ?? 'calendar' });
    } catch (e: unknown) { if (mine === turn.current) setWrong(said(e, 'These dates could not be read.')); } finally { if (mine === turn.current) setBusy(false); }
  };
  useEffect(() => { turn.current += 1; setBusy(false); if (!open) return; setRead(null); setWrong(null); setDone(null); setUrl(given?.url ?? ''); if (given) void take(given); }, [open, given]); // eslint-disable-line react-hooks/exhaustive-deps
  const all = read?.found ?? [], many = useMemo(() => [all.filter((f) => !f.past).length, all.filter((f) => f.past).length], [all]);
  const shown = useMemo(() => { const w = plain(word.trim()); return all.map((f, i) => [f, i] as const).filter(([f]) => f.past === past && (!w || plain(`${f.plan.title} ${f.plan.place}`).includes(w))); }, [all, word, past]);
  const here = shown.filter(([, i]) => on.has(i)).length, chosen = on.size;
  const flip = (ids: number[], yes: boolean) => setOn((o) => { const s = new Set(o); ids.forEach((i) => (yes ? s.add(i) : s.delete(i))); return s; });
  const add = async () => {
    setBusy(true);
    try { setDone(await nexusRpc('count_add_many', { plans: [...on].sort((a, b) => a - b).map((i) => asPlan(all[i])) })); await onChanged(); } catch (e: unknown) { notify(said(e, 'They could not be added.'), 'error'); } finally { setBusy(false); }
  };
  const back = async () => { if (!done) return; await nexusRpc('count_delete_many', { ids: done.ids }).then(onChanged, (e: unknown) => notify(said(e, 'It could not be undone.'), 'error')); setDone(null); };
  return (
    <GlassModal open={open} title={read?.name ?? 'Dates from a calendar'} onClose={onClose} maxWidth="max-w-2xl" unsaved={false} testId="count-dates">
      {done ? (
        <div className="nc-out" data-testid="count-dates-done">
          <i><CalendarCheck size={30} strokeWidth={1.6} /></i>
          <h3>{dates(done.ids.length)} {done.ids.length === 1 ? 'is' : 'are'} in NX COUNT</h3>
          {done.wrong.length > 0 && <p>{done.wrong.slice(0, 4).map((w) => `${w.title}: ${w.why}`).join(' ')}</p>}
          <footer><GlassButton variant="ghost" onClick={() => void back()} testId="count-dates-undo"><Undo2 className="w-4 h-4" /> Take them out again</GlassButton><GlassButton variant="primary" onClick={onClose}>Done</GlassButton></footer>
        </div>
      ) : read ? (
        <div className="dl-page nc-dates">
          <p>{read.kind === 'contacts' ? `${dates(all.length)} in your contacts. The age is counted where the year is known.` : many[0] > FEW && read.kind === 'calendar' ? `${dates(many[0])} are still to come. Choose the ones worth waiting for.` : `Choose what to count down to.`}{read.strange.length > 0 && ` The time zone “${read.strange[0]}” is not known: its hours are read on the clock of this computer.`}</p>
          <div className="dl-page-top">
            <div role="radiogroup" aria-label="When">{([[false, 'To come', many[0]], [true, 'Over', many[1]]] as const).filter(([, , c]) => c > 0).map(([k, label, c]) => <button key={label} type="button" role="radio" aria-checked={past === k} data-testid={`count-dates-${k ? 'past' : 'coming'}`} onClick={() => setPast(k)}>{label} <b>{n(c)}</b></button>)}</div>
            <input type="search" placeholder="Find by name" aria-label="Find by name" value={word} onChange={(e) => setWord(e.target.value)} data-testid="count-dates-word" />
          </div>
          <label className="dl-page-all"><input type="checkbox" checked={shown.length > 0 && here === shown.length} ref={(e) => { if (e) e.indeterminate = here > 0 && here < shown.length; }} onChange={() => flip(shown.map(([, i]) => i), here !== shown.length)} data-testid="count-dates-all" /> {chosen ? `${n(chosen)} chosen` : 'None chosen'}</label>
          <ul data-testid="count-dates-list">
            {shown.slice(0, SHOWN).map(([f, i]) => { const p = asPlan(f), Icon = ICONS[p.category]; return (
              <li key={i}><label title={p.title}><input type="checkbox" checked={on.has(i)} onChange={(e) => flip([i], e.target.checked)} /><i className="nc-dot" data-cat={p.category}><Icon className="w-4 h-4" /></i><span><strong>{p.title}</strong><small>{[dayText({ target_date: f.date, time: p.time, zone: p.zone }), AGAIN[p.repeat], p.place].filter(Boolean).join(' · ')}</small></span>{(f.already || f.own_rule) && <em title={f.own_rule ? 'It comes back in its own way. NX COUNT counts to the next time only.' : undefined}>{f.already ? 'Already here' : 'Only the next one'}</em>}</label></li>
            ); })}
            {shown.length > SHOWN && <li className="dl-page-none">{n(shown.length - SHOWN)} more. Write a word above to find them.</li>}
            {!shown.length && <li className="dl-page-none">Nothing with this name.</li>}
          </ul>
          <footer><GlassButton variant="ghost" onClick={onClose}>Cancel</GlassButton><GlassButton variant="primary" loading={busy} disabled={!chosen} onClick={() => void add()} testId="count-dates-add">{chosen ? `Count down to ${dates(chosen)}` : 'Choose some first'}</GlassButton></footer>
        </div>
      ) : (
        <div className="nc-in">
          <label className="nc-in-file" data-busy={busy || undefined}>
            <FileUp size={26} strokeWidth={1.6} />
            <strong>{busy ? 'Reading the dates' : 'Choose a file'}</strong>
            <small>A calendar (.ics), your contacts with their birthdays (.vcf), or a table with names and days</small>
            <input type="file" accept=".ics,.ical,.vcf,.csv,.tsv,.xlsx,.xlsm,.xls,.ods" disabled={busy} data-testid="count-dates-file" onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void take({ file }); }} />
          </label>
          <form className="nc-in-url" onSubmit={(e) => { e.preventDefault(); if (url.trim()) void take({ url }); }}>
            <label className="nx-field"><Link2 className="w-4 h-4" /><input type="text" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="webcal:// or https:// address of a calendar" aria-label="Address of a calendar" spellCheck={false} data-testid="count-dates-url" /></label>
            <GlassButton type="submit" loading={busy && Boolean(url)} disabled={!url.trim()}>Read</GlassButton>
          </form>
          {wrong && <p role="alert">{wrong}</p>}
          <details><summary>Where do I find them?</summary><ul><li>Google Calendar on the web: Settings, then your calendar, “Export calendar”. Or its “Secret address in iCal format”.</li><li>Phone: in Contacts choose Share or Export, you get a .vcf file.</li><li>Outlook: File, Save calendar.</li></ul></details>
        </div>
      )}
    </GlassModal>
  );
};

export interface Written { path: string; count: number; kept_back: number }
/** The file is there: into the calendar of this computer, or to the phone. */
export const CalendarOut: React.FC<{ file: Written | null; notify: Notify; onClose: () => void }> = ({ file, notify, onClose }) => {
  const last = React.useRef<Written | null>(null);
  if (file) last.current = file;
  const f = last.current;
  return (
    <GlassModal open={file !== null} title="For your calendar" onClose={onClose} maxWidth="max-w-md" unsaved={false} testId="count-calendar">
      {f && (
        <div className="nc-out">
          <i><CalendarDays size={30} strokeWidth={1.6} /></i>
          <h3>{f.path.split(/[\\/]/).pop()}</h3>
          <p>{dates(f.count)} with {f.count === 1 ? 'its' : 'their'} reminders. A phone, Google Calendar and Outlook take the file in, and remind you when NEXUS is closed.{f.kept_back > 0 && ` ${f.kept_back === 1 ? 'One from your vault stays here' : `${n(f.kept_back)} from your vault stay here`}.`}</p>
          <footer><GlassButton variant="ghost" onClick={() => void revealOutputFile(f.path).then((ok) => ok || notify('The file is not there any more.', 'error'))}><FolderOpen className="w-4 h-4" /> Show in its folder</GlassButton><GlassButton variant="primary" testId="count-calendar-open" onClick={() => void openOutputFile(f.path).catch(() => notify('No program for calendars was found. Send the file to your phone instead.', 'info'))}>Open in a calendar</GlassButton></footer>
          <NextSteps file={{ path: f.path, name: f.path.split(/[\\/]/).pop()! }} from="count" notify={notify} most={2} />
        </div>
      )}
    </GlassModal>
  );
};
