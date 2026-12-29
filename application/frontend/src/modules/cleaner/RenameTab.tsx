/** System Cleaner › Rename: many files get new names at once. Every new name is seen before anything happens. */
import React, { useEffect, useMemo, useState } from 'react';
import { ArrowRight, CircleAlert, RotateCcw } from 'lucide-react';
import { nexusRpc } from '../../api/client';
import { GlassButton } from '../../components/GlassUI';
import { Group, Pick, Row, Stepper, SwitchRow } from '../../components/Rows';
import { said, type Notify } from '../files/JobList';
import { files as many, FolderPick, Rounds, useFolder } from './Places';
import { between, dayOf, findOf, FRESH, kindOf, renamed, TOKENS, type Kind, type Move, type Names } from './order';
import '../../styles/order.css';
import { LANG } from '../../utils/lang';

type By = 'name' | 'date' | 'size';
const READY: { label: string; set: Partial<Names>; by?: By }[] = [
  { label: 'Number them', set: { pattern: '{folder} {n}' } },
  { label: 'By date', set: { pattern: '{date} {n}' }, by: 'date' },
  { label: 'Clean up', set: { tidy: true, small: true } },
];
const SHOW: { id: Kind | 'all'; label: string }[] = [{ id: 'all', label: 'All files' }, { id: 'image', label: 'Pictures' }, { id: 'video', label: 'Videos' }, { id: 'audio', label: 'Music' }, { id: 'document', label: 'Documents' }];

export const RenameTab: React.FC<{ notify: Notify }> = ({ notify }) => {
  const [n, setN] = useState<Names>(FRESH), [deep, setDeep] = useState(false), [by, setBy] = useState<By>('name'), [show, setShow] = useState<Kind | 'all'>('all'), [off, setOff] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false), [done, setDone] = useState<{ id: string; done: number; failed: [string, string][] } | null>(null), [round, setRound] = useState(0);
  // Photos and films are only opened when their day is needed.
  const dated = by === 'date' || /\{(date|time)\}/.test(n.pattern), f = useFolder(notify, dated, deep);
  useEffect(() => { setOff(new Set()); setDone(null); }, [f.path, deep]);
  const put = (p: Partial<Names>) => { setDone(null); setN((x) => ({ ...x, ...p })); };
  const list = useMemo(() => (f.look?.files ?? []).filter((x) => show === 'all' || kindOf(x.name) === show).sort((a, b) => (by === 'date' ? dayOf(a).localeCompare(dayOf(b)) : by === 'size' ? b.size - a.size : 0) || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })), [f.look, show, by]);
  const chosen = useMemo(() => list.filter((x) => !off.has(x.name)), [list, off]);
  const wrong = useMemo(() => { try { findOf(n); return ''; } catch { return 'This pattern is not complete yet.'; } }, [n]);
  const to = useMemo(() => {
    if (wrong || !f.look) return new Map<string, string>();
    const mine = new Set(chosen.map((x) => x.name));
    return renamed(chosen, n, f.look.name, [...f.look.files.filter((x) => !mine.has(x.name)).map((x) => x.name), ...f.look.left.map((l) => l[0]), ...f.look.folders]);
  }, [chosen, n, f.look, wrong]);
  const changed = chosen.filter((x) => to.get(x.name) !== undefined && to.get(x.name) !== x.name);
  const run = async () => {
    setBusy(true);
    try {
      const moves: Move[] = changed.map((x) => ({ from: x.name, to: to.get(x.name)! }));
      const r = await nexusRpc<{ id: string; done: number; numbered: number; failed: [string, string][] }>('order_apply', { path: f.path, what: 'rename', moves });
      setDone(r);
      notify(r.failed.length ? `${many(r.done)} renamed, ${r.failed.length} not. ${r.failed[0][0]}: ${r.failed[0][1]}` : `${many(r.done)} renamed.`, r.failed.length ? 'info' : 'success');
      // The rules start anew: applied twice they would number the numbers.
      setN({ ...FRESH }); setOff(new Set());
      f.again(); setRound((x) => x + 1);
    } catch (e) { notify(said(e, 'They could not be renamed.'), 'error'); }
    setBusy(false);
  };
  const undo = async () => { if (!done) return; try { await nexusRpc('order_undo', { id: done.id }); notify('They have their old names again.', 'success'); setDone(null); f.again(); setRound((x) => x + 1); } catch (e) { notify(said(e, 'It could not be taken back.'), 'error'); } };
  return (
    <>
      <section className="nx-card od" data-testid="order-rename">
        <FolderPick value={f.path} onPick={f.setPath} notify={notify}>
          <Pick value={show} aria-label="Which files" onChange={(e) => setShow(e.target.value as Kind | 'all')}>{SHOW.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</Pick>
        </FolderPick>
        {f.wrong && <p className="md-notice" role="alert"><CircleAlert size={16} /><span>{f.wrong}</span></p>}
        {f.look?.careful && <p className="md-notice" role="note"><CircleAlert size={16} /><span>{f.look.careful}</span></p>}
        {done && done.done > 0 && <div className="od-done" role="status" data-testid="rename-done"><span><strong>{many(done.done)} renamed</strong><small>{done.failed.length ? `${done.failed.length} could not be: ${done.failed[0][0]}` : 'All as it was shown.'}</small></span><GlassButton size="sm" testId="rename-undo" onClick={() => void undo()}><RotateCcw className="w-4 h-4" /> Take back</GlassButton></div>}
        {f.look && !f.wrong && (
          <div className="od-names">
            <div className="od-table" aria-busy={f.busy || undefined}>
              <header><label><input type="checkbox" checked={chosen.length > 0 && chosen.length === list.length} ref={(el) => { if (el) el.indeterminate = chosen.length > 0 && chosen.length < list.length; }} onChange={() => setOff(chosen.length === list.length ? new Set(list.map((x) => x.name)) : new Set())} aria-label="All of them" />{chosen.length === list.length ? many(list.length) : `${chosen.length} of ${many(list.length)}`}</label><Pick value={by} aria-label="In which order" onChange={(e) => setBy(e.target.value as By)} testId="rename-order"><option value="name">By name</option><option value="date">By date</option><option value="size">By size</option></Pick></header>
              {list.length === 0 ? <p className="vt-none">No such files are here.</p> : (
                <ul data-testid="rename-list">
                  {list.slice(0, 1500).map((x) => {
                    const t = to.get(x.name), is = t !== undefined && t !== x.name, [a, b, c] = is ? between(x.name, t) : ['', '', ''];
                    return <li key={x.name} data-off={off.has(x.name) || undefined}><label><input type="checkbox" aria-label={x.name} checked={!off.has(x.name)} onChange={() => setOff((s) => { const m = new Set(s); if (!m.delete(x.name)) m.add(x.name); return m; })} /><span title={x.name}>{x.name}</span><ArrowRight size={14} />{is ? <strong title={t}>{a}<mark>{b}</mark>{c}</strong> : <em>stays</em>}</label></li>;
                  })}
                  {list.length > 1500 && <li className="vt-none">and {(list.length - 1500).toLocaleString(LANG)} more, renamed the same way</li>}
                </ul>
              )}
            </div>
            <aside>
              <div className="od-ready" role="group" aria-label="Ready made">{READY.map((r) => <button key={r.label} type="button" data-testid={`rename-ready-${r.label.split(' ')[0].toLowerCase()}`} onClick={() => { setN({ ...FRESH, ...r.set }); if (r.by) setBy(r.by); }}>{r.label}</button>)}</div>
              <div className="pd-field"><span>New name</span><input type="text" aria-label="New name" value={n.pattern} spellCheck={false} data-testid="rename-pattern" onChange={(e) => put({ pattern: e.target.value })} /><div className="od-tokens">{TOKENS.map((t) => <button key={t.id} type="button" onClick={() => put({ pattern: `${n.pattern}${n.pattern && !/\s$/.test(n.pattern) ? ' ' : ''}${t.id}` })}>{t.label}</button>)}</div></div>
              <div className="od-two"><div className="pd-field"><span>Find</span><input type="text" aria-label="Find" value={n.find} spellCheck={false} data-testid="rename-find" onChange={(e) => put({ find: e.target.value })} /></div><div className="pd-field"><span>Replace with</span><input type="text" aria-label="Replace with" value={n.put} spellCheck={false} data-testid="rename-put" placeholder="nothing" onChange={(e) => put({ put: e.target.value })} /></div></div>
              {wrong && <small className="vt-wrong" role="alert">{wrong}</small>}
              <Group title="Letters">
                <Row title="Size"><Pick value={n.letters} aria-label="Size of the letters" testId="rename-letters" onChange={(e) => put({ letters: e.target.value as Names['letters'] })}><option value="">As they are</option><option value="lower">all small</option><option value="upper">ALL LARGE</option><option value="words">Every Word Large</option><option value="first">Only the first large</option></Pick></Row>
                <SwitchRow title="Clean up" note="Spaces for _ and +, without “(1)” and “copy”" on={n.tidy} onChange={(tidy) => put({ tidy })} testId="rename-tidy" />
                <SwitchRow title="Without accents" on={n.plain} onChange={(plain) => put({ plain })} />
                <SwitchRow title="Small endings" note=".JPG becomes .jpg" on={n.small} onChange={(small) => put({ small })} />
              </Group>
              {n.pattern.includes('{n}') && <Group title="Numbers"><Row title="Begin with"><Stepper label="Begin with" min={0} max={99999} value={n.start} onChange={(start) => put({ start })} testId="rename-start" /></Row><Row title="Digits" note="0 is as many as needed"><Stepper label="Digits" min={0} max={8} value={n.digits} onChange={(digits) => put({ digits })} /></Row></Group>}
              {n.find && <Group title="Find"><SwitchRow title="Large and small count" on={n.exact} onChange={(exact) => put({ exact })} /><SwitchRow title="As a pattern" note="Regular expression, with $1 in the replacement" on={n.regex} onChange={(regex) => put({ regex })} testId="rename-regex" /></Group>}
              <Group title="Where"><SwitchRow title="Also in the folders inside" on={deep} onChange={setDeep} testId="rename-deep" /></Group>
              <GlassButton variant="primary" size="lg" testId="rename-run" disabled={!changed.length || busy || Boolean(wrong)} loading={busy} onClick={() => void run()}>{changed.length ? `Rename ${many(changed.length)}` : 'Nothing changes yet'}</GlassButton>
            </aside>
          </div>
        )}
      </section>
      <Rounds round={round} notify={notify} onBack={() => { setDone(null); f.again(); }} />
    </>
  );
};
