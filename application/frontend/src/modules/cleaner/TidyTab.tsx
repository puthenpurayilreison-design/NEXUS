/** System Cleaner › Tidy: the files of a folder go into folders by kind, by month or by your own rules. First it is shown, then done, and it can be taken back. */
import React, { useEffect, useMemo, useState } from 'react';
import { Box, Calendar, ChevronDown, CircleAlert, Clock, Code, FileArchive, FileQuestion, FileText, FolderHeart, FolderOpen, Image as ImageIcon, ListPlus, Music, Package, Plus, RotateCcw, Trash2, Type, Video, type LucideIcon } from 'lucide-react';
import { formatBytes, nexusRpc } from '../../api/client';
import { GlassButton, SegmentedGlassBar } from '../../components/GlassUI';
import { said, type Notify } from '../files/JobList';
import { LANG } from '../../utils/lang';
import { finish } from '../../utils/finish';
import { files, FolderPick, Rounds, useFolder } from './Places';
import { dayOf, groupsOf, safeName, type How, type Kind, type Move, type Rule } from './order';
import '../../styles/order.css';
import { poll } from '../../utils/poll';

const ICON: Record<Kind, LucideIcon> = { image: ImageIcon, video: Video, audio: Music, document: FileText, archive: FileArchive, program: Package, code: Code, model: Box, font: Type, other: FileQuestion, date: Calendar, rule: FolderHeart };
interface Done { id: string; done: number; numbered: number; failed: [string, string][] }

export const TidyTab: React.FC<{ notify: Notify }> = ({ notify }) => {
  const [how, setHow] = useState<How>('kind'), f = useFolder(notify, how !== 'kind', false);
  const [names, setNames] = useState<Map<string, string>>(new Map()), [off, setOff] = useState<Set<string>>(new Set()), [open, setOpen] = useState<string | null>(null);
  const [rules, setRules] = useState<Rule[]>([]), [ruling, setRuling] = useState(false), [busy, setBusy] = useState<{ done: number; total: number } | null>(null), [done, setDone] = useState<(Done & { folders: number }) | null>(null), [round, setRound] = useState(0);
  useEffect(() => void nexusRpc<Rule[]>('order_rules').then(setRules).catch(() => undefined), []);
  useEffect(() => { setNames(new Map()); setOff(new Set()); setOpen(null); }, [f.path, how]);
  useEffect(() => setDone(null), [f.path, how, names, off]);
  const groups = useMemo(() => (f.look ? groupsOf(f.look, how, rules, names) : []), [f.look, how, rules, names]);
  const going = groups.flatMap((g) => (off.has(`g:${g.key}`) ? [] : g.files.filter((x) => !off.has(x.name)).map((x) => ({ x, g })))), into = new Set(going.map(({ g }) => g.folder.trim().toLowerCase())).size;
  const bad = groups.find((g) => !off.has(`g:${g.key}`) && g.folder.split('/').some((p) => !p.trim() || safeName(p) !== p.trim()));
  const toggle = (k: string) => setOff((s) => { const n = new Set(s); if (!n.delete(k)) n.add(k); return n; });
  const keepRules = (r: Rule[]) => { setRules(r); const whole = r.filter((x) => x.words.trim() && x.folder.trim()); void nexusRpc('order_rules', { set: whole.map((x) => ({ words: x.words.trim(), folder: x.folder.trim() })) }).catch((e: unknown) => notify(said(e, 'This rule could not be kept.'), 'error')); };
  const run = async () => {
    const moves: Move[] = going.map(({ x, g }) => ({ from: x.name, to: `${g.folder.split('/').map((p) => p.trim()).join('/')}/${x.name}` }));
    setBusy({ done: 0, total: moves.length });
    const stop = poll(250, () => nexusRpc<{ running: boolean; done: number; total: number }>('order_progress'), (p) => p.running && setBusy({ done: p.done, total: moves.length }));
    try {
      const r = await nexusRpc<Done>('order_apply', { path: f.path, what: 'tidy', moves });
      setDone({ ...r, folders: into });
      if (r.done) finish({ kind: 'clean', title: `${files(r.done)} in place` });
      f.again(); setRound((n) => n + 1);
    } catch (e) { notify(said(e, 'It could not be tidied.'), 'error'); }
    stop(); setBusy(null);
  };
  const undo = async () => {
    if (!done) return;
    try { const r = await nexusRpc<{ back: number }>('order_undo', { id: done.id }); notify(`${files(r.back)} are back where they were.`, 'success'); setDone(null); f.again(); setRound((n) => n + 1); } catch (e) { notify(said(e, 'It could not be taken back.'), 'error'); }
  };
  const coming = f.look?.left.filter((l) => l[1] === 'still coming').length ?? 0, links = (f.look?.left.length ?? 0) - coming;
  return (
    <>
      <section className="nx-card od" data-testid="order-tidy">
        <FolderPick value={f.path} onPick={f.setPath} notify={notify}>
          <SegmentedGlassBar<How> size="sm" ariaLabel="How to tidy" value={how} onChange={setHow} options={[{ id: 'kind', label: 'By kind', testId: 'order-how-kind' }, { id: 'month', label: 'By month', testId: 'order-how-month' }, { id: 'year', label: 'By year', testId: 'order-how-year' }]} />
        </FolderPick>
        <div className="od-rules">
          <button type="button" aria-expanded={ruling} data-testid="order-rules" onClick={() => setRuling(!ruling)}><ListPlus size={16} /> Your own rules{rules.length > 0 && <em>{rules.length}</em>}<ChevronDown size={15} /></button>
          {ruling && (
            <div>
              <p>Files with one of these words in the name go there first, whatever they are.</p>
              {rules.map((r, i) => <div key={i} className="od-rule"><input type="text" value={r.words} aria-label="Words in the name" placeholder="logistica, magazzino" data-testid="order-rule-words" onChange={(e) => setRules(rules.map((x, k) => (k === i ? { ...x, words: e.target.value } : x)))} onBlur={() => keepRules(rules)} /><span>go to</span><input type="text" value={r.folder} aria-label="Folder" placeholder="School/Logistics" data-testid="order-rule-folder" onChange={(e) => setRules(rules.map((x, k) => (k === i ? { ...x, folder: e.target.value } : x)))} onBlur={() => keepRules(rules)} /><button type="button" className="nx-icon-btn" aria-label="Delete this rule" onClick={() => keepRules(rules.filter((_, k) => k !== i))}><Trash2 size={15} /></button></div>)}
              <button type="button" className="vt-link" data-testid="order-rule-new" onClick={() => setRules([...rules, { words: '', folder: '' }])}><Plus size={15} /> New rule</button>
            </div>
          )}
        </div>
        {f.wrong && <p className="md-notice" role="alert"><CircleAlert size={16} /><span>{f.wrong}</span></p>}
        {f.look?.careful && <p className="md-notice" role="note"><CircleAlert size={16} /><span>{f.look.careful}</span></p>}
        {done && (
          <div className="od-done" role="status" data-testid="order-done">
            <span><strong>{files(done.done)} in {done.folders === 1 ? 'one folder' : `${done.folders} folders`}</strong><small>{[done.numbered ? `${done.numbered} had a name that was taken and got a number.` : '', done.failed.length ? `${done.failed.length} stayed: ${done.failed[0][0]}, ${done.failed[0][1].toLowerCase()}` : ''].filter(Boolean).join(' ') || 'Nothing was written over.'}</small></span>
            <GlassButton size="sm" onClick={() => void nexusRpc('order_open', { path: f.path }).catch((e: unknown) => notify(said(e, 'The folder did not open.'), 'error'))}><FolderOpen className="w-4 h-4" /> Open</GlassButton>
            <GlassButton size="sm" testId="order-done-undo" onClick={() => void undo()}><RotateCcw className="w-4 h-4" /> Take back</GlassButton>
          </div>
        )}
        {f.look && !f.wrong && (groups.length === 0
          ? !done && <div className="md-empty"><FolderHeart className="w-9 h-9" strokeWidth={1.5} /><h3>{f.look.name} is tidy</h3><p>No loose files are in it{f.look.folders.length ? `, only ${f.look.folders.length === 1 ? 'one folder' : `${f.look.folders.length} folders`}` : ''}.</p></div>
          : (
            <>
              <ul className="od-grid" aria-busy={f.busy || undefined} data-testid="order-groups">
                {groups.map((g) => {
                  const I = ICON[g.kind], out = off.has(`g:${g.key}`), n = g.files.filter((x) => !off.has(x.name)).length, shown = open === g.key;
                  return (
                    <li key={g.key} data-off={out || undefined} data-open={shown || undefined} data-kind={g.kind} data-testid="order-group">
                      <button type="button" className="od-folder" aria-expanded={shown} aria-label={`${g.folder}, ${files(g.files.length)}`} onClick={() => setOpen(shown ? null : g.key)}><i />{g.files.slice(0, 3).map((x, k) => <s key={x.name} style={{ '--k': k } as React.CSSProperties} />)}<b><I size={22} strokeWidth={1.7} /></b></button>
                      <span><input type="text" value={g.folder} aria-label="Name of the folder" spellCheck={false} disabled={out} data-testid="order-group-name" onChange={(e) => setNames((m) => new Map(m).set(g.key, e.target.value))} /><small>{n === g.files.length ? files(n) : `${n} of ${files(g.files.length)}`}, {formatBytes(g.files.reduce((s, x) => s + x.size, 0))}</small></span>
                      <input type="checkbox" checked={!out} aria-label={`Tidy ${g.folder}`} onChange={() => toggle(`g:${g.key}`)} />
                      {shown && <ul className="od-files">{g.files.map((x) => <li key={x.name}><label><input type="checkbox" aria-label={x.name} checked={!out && !off.has(x.name)} disabled={out} onChange={() => toggle(x.name)} /><span title={x.name}>{x.name}</span><em>{how === 'kind' ? formatBytes(x.size) : <>{x.by ? null : <Clock size={12} aria-label="Only the day of the last change is known" />}{new Date(dayOf(x)).toLocaleDateString(LANG, { day: 'numeric', month: 'short', year: 'numeric' })}</>}</em></label></li>)}</ul>}
                    </li>
                  );
                })}
              </ul>
              <footer className="od-foot">
                <p>{f.look.more ? 'There are more than 5,000 files: these are the first. ' : ''}{coming ? `${files(coming)} still downloading ${coming === 1 ? 'stays' : 'stay'}. ` : ''}{links ? `${links === 1 ? 'One shortcut stays' : `${links} shortcuts stay`}. ` : ''}{how !== 'kind' && groups.some((g) => g.files.some((x) => !x.by)) ? <><Clock size={13} /> Where no camera and no name says the day, it is the day of the last change.</> : ''}</p>
                {busy && <GlassButton variant="ghost" size="lg" testId="order-stop" onClick={() => void nexusRpc('order_stop').catch(() => undefined)}>Stop</GlassButton>}
                <GlassButton variant="primary" size="lg" testId="order-tidy-run" disabled={!going.length || busy !== null || Boolean(bad)} loading={busy !== null} onClick={() => void run()}>{busy ? `${busy.done} of ${busy.total}` : bad ? 'A folder needs a name' : `Tidy ${files(going.length)} into ${into === 1 ? 'one folder' : `${into} folders`}`}</GlassButton>
              </footer>
            </>
          ))}
      </section>
      <Rounds round={round} notify={notify} onBack={() => { setDone(null); f.again(); }} />
    </>
  );
};
