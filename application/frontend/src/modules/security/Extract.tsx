/** Extract: everything that can be taken out of a file on this computer, and what a public page of the web says. The two are
 *  apart: the first asks nobody, the second asks the site you write, once, and shows what it asked. */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AtSign, Banknote, BookOpenText, CalendarDays, CircleAlert, ClipboardList, Copy, FileJson2, FileText, FolderOutput, Hash, Image as Pictures, Info, Landmark, Link2, ListTree, Paperclip, Phone, QrCode, ScanText, Search, Square, Table2, WandSparkles } from 'lucide-react';
import { formatBytes, copyTextToClipboard, nexusRpc, revealOutputFile } from '../../api/client';
import { ActionMenu, type MenuAction } from '../../components/ActionMenu';
import { GlassButton, SegmentedGlassBar } from '../../components/GlassUI';
import { closeOcr, readText } from '../../utils/ocr';
import type { Notify } from '../files/JobList';
import { Progress, shortName } from './Files';
import { isBusy, picture, table, useOne, type Row, type Taken } from './table';
import { many, stageOf, words } from './words';
import { LANG } from '../../utils/lang';

const copy = (notify: Notify, text: string, what: string) => void copyTextToClipboard(text).then((ok) => notify(ok ? `${what} copied` : 'It could not be copied', ok ? 'success' : 'error'));
const BITS: Record<string, { name: string; icon: React.FC<{ size?: number }> }> = {
  email: { name: 'Email addresses', icon: AtSign }, phone: { name: 'Phone numbers', icon: Phone }, date: { name: 'Dates', icon: CalendarDays }, amount: { name: 'Amounts of money', icon: Banknote }, account: { name: 'Bank accounts (IBAN)', icon: Landmark }, vat: { name: 'VAT numbers', icon: Hash },
};

/** Long text, with the words you look for in light. Only what is near the eyes is drawn. */
const Words: React.FC<{ id: string; part: number; p: Taken['parts'][number]; q: string }> = ({ id, part, p, q }) => {
  const [whole, setWhole] = useState<string | null>(null), [asking, setAsking] = useState(false);
  const text = whole ?? p.text;
  const more = () => {
    setAsking(true);
    void nexusRpc<{ text: string }>('inspect_part', { id, part }).then((r) => setWhole(r.text)).catch(() => undefined).finally(() => setAsking(false));
  };
  const shown = useMemo(() => {
    const w = q.trim().toLowerCase();
    return text.split('\n').map((l, i): React.ReactNode => {
      if (!w || !l.toLowerCase().includes(w)) return <span key={i}>{l || '\u00a0'}</span>;
      const out: React.ReactNode[] = [], low = l.toLowerCase();
      let from = 0;
      for (let at = low.indexOf(w); at >= 0 && out.length < 200; at = low.indexOf(w, from)) {
        out.push(l.slice(from, at), <mark key={at}>{l.slice(at, at + w.length)}</mark>);
        from = at + w.length;
      }
      return <span key={i}>{out}{l.slice(from)}</span>;
    });
  }, [text, q]);
  return (
    <article className="sx-words">
      <h4>{p.name}</h4>
      <div>{shown}</div>
      {!p.whole && !whole && <GlassButton size="sm" variant="ghost" disabled={asking} onClick={more}>{asking ? 'Reading…' : `Show all of it, ${formatBytes(p.size)}`}</GlassButton>}
    </article>
  );
};

/** The rules of the window do not let a page fetch even its own pictures: the letters are turned back into bytes here. */
const blobOf = (url: string): Blob => {
  const [head, body] = url.split(','), raw = atob(body);
  return new Blob([Uint8Array.from(raw, (c) => c.charCodeAt(0))], { type: /:(.*?);/.exec(head)?.[1] });
};
/** A picture or a page that is a picture has no words of its own: they are read on this computer when you ask. */
const ReadPicture: React.FC<{ row: Row; notify: Notify }> = ({ row, notify }) => {
  const [text, setText] = useState<string | null>(null), [share, setShare] = useState<number | null>(null);
  useEffect(() => () => void closeOcr(), []);
  const go = async () => {
    setShare(0);
    try {
      const url = await picture(row.id, 1600);
      if (!url) throw new Error('This picture cannot be shown, so it cannot be read.');
      const r = await readText(blobOf(url), 'auto', setShare);
      setText(r.text.trim());
    } catch (e) {
      notify(words(e, 'The words could not be read.'), 'error');
    } finally {
      setShare(null);
    }
  };
  if (text !== null) return <article className="sx-words" data-testid="sx-ocr-text"><h4>Read from the picture</h4>{text ? <div>{text.split('\n').map((l, i) => <span key={i}>{l || '\u00a0'}</span>)}</div> : <p className="se-none">No words were seen in this picture.</p>}{text && <GlassButton size="sm" variant="secondary" onClick={() => copy(notify, text, 'Text')}><Copy size={14} /> Copy</GlassButton>}</article>;
  return <div className="sx-ocr"><ScanText size={20} /><p><b>Words inside the picture</b>They are read on this computer.</p><GlassButton size="sm" variant="secondary" testId="sx-ocr" disabled={share !== null} onClick={() => void go()}>{share !== null ? `Reading ${Math.round(share * 100)}%` : 'Read the words'}</GlassButton></div>;
};

type Tab = 'text' | 'tables' | 'links' | 'bits' | 'inside' | 'outline';
const Inside: React.FC<{ row: Row; t: Taken; notify: Notify }> = ({ row, t, notify }) => {
  const [tab, setTab] = useState<Tab | null>(null), [q, setQ] = useState(''), [saving, setSaving] = useState(false);
  const picture_ = t.notes.includes('picture'), scan = t.notes.includes('scan'), notes = t.notes.filter((n) => n !== 'picture' && n !== 'scan');
  const tabs: { id: Tab; label: string; n: number; icon: React.ReactNode; one: string; more: string }[] = [
    { id: 'text', label: 'Text', one: 'word', more: 'words', n: t.parts.length || picture_ ? t.words : 0, icon: <BookOpenText className="w-3.5 h-3.5" /> }, { id: 'tables', label: 'Tables', one: 'table', more: 'tables', n: t.tables.length, icon: <Table2 className="w-3.5 h-3.5" /> }, { id: 'links', label: 'Links', one: 'link', more: 'links', n: t.links.length + t.codes.length, icon: <Link2 className="w-3.5 h-3.5" /> },
    { id: 'bits', label: 'Data', one: 'number or address', more: 'numbers and addresses', n: t.bits.length, icon: <WandSparkles className="w-3.5 h-3.5" /> }, { id: 'inside', label: 'Files inside', one: 'file inside', more: 'files inside', n: t.inside.length, icon: <Paperclip className="w-3.5 h-3.5" /> }, { id: 'outline', label: 'Titles', one: 'title', more: 'titles', n: t.outline.length, icon: <ListTree className="w-3.5 h-3.5" /> },
  ];
  const there = tabs.filter((x) => x.n > 0 || (x.id === 'text' && picture_)), now = there.find((x) => x.id === tab) ?? there[0];
  const save = async (what: string) => {
    setSaving(true);
    try {
      const r = await nexusRpc<{ path: string; name: string }>('inspect_save', { id: row.id, what });
      notify(`Saved as ${r.name}`, 'success', { kind: 'done', title: r.name, open: () => void revealOutputFile(r.path) });
    } catch (e) {
      notify(words(e, 'It could not be saved.'), 'error');
    } finally {
      setSaving(false);
    }
  };
  const actions: MenuAction[] = [
    ...(t.parts.length || t.tables.length ? [{ id: 'md', label: 'Everything, as Markdown', icon: FileText, run: () => void save('md') }] : []),
    ...(t.parts.length ? [{ id: 'txt', label: 'Only the text', icon: FileText, run: () => void save('txt') }] : []),
    ...(t.tables.length ? [{ id: 'csv', label: t.tables.length === 1 ? 'The table, as CSV' : 'The tables, as CSV', icon: Table2, run: () => void save('csv') }] : []),
    ...(t.inside.length ? [{ id: 'inside', label: 'The files inside', icon: FolderOutput, run: () => void save('inside') }] : []),
    { id: 'json', label: 'Everything, for a program (JSON)', icon: FileJson2, apart: true, run: () => void save('json') },
  ];
  const kinds = [...new Set(t.bits.map((b) => b.what))];
  return (
    <>
      <section className="nx-card xt-head" data-testid="xt-head">
        <div className="xt-sum">{there.filter((x) => x.n > 0).map((x) => <span key={x.id}><b>{x.n.toLocaleString(LANG)}</b>{x.n === 1 ? x.one : x.more}</span>)}{!there.some((x) => x.n > 0) && <p>{picture_ ? 'A picture has no text of its own. NEXUS can read the words you see in it.' : 'There is nothing inside that can be taken out.'}</p>}</div>
        {there.length > 0 && <span className="xt-save"><ActionMenu label={saving ? 'Saving' : 'Save what is inside'} testId="xt-save" actions={actions} off={saving} icon={<><FolderOutput size={16} /><span>Save</span></>} /></span>}
      </section>
      {scan && <p className="sw-wrong" data-soft="true"><ScanText size={16} />The pages are pictures: they have no words of their own. PDF Studio › OCR can read them and give you a PDF that can be searched.</p>}
      {notes.map((n) => <p key={n} className="sw-wrong" data-soft="true"><Info size={16} />{n}</p>)}
      {now && (
        <section className="nx-card xt" data-testid="xt">
          {(there.length > 1 || (now.id === 'text' && t.parts.length > 0)) && <header>
            {there.length > 1 && <SegmentedGlassBar<Tab> layoutId="sx-take" size="sm" ariaLabel="What was taken out" value={now.id} onChange={setTab} options={there.map((x) => ({ id: x.id, label: x.label, icon: x.icon, testId: `xt-${x.id}` }))} />}
            {now.id === 'text' && t.parts.length > 0 && <label className="se-find"><Search size={15} /><input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find in the text" aria-label="Find in the text" spellCheck={false} /></label>}
            {now.id === 'text' && t.parts.length > 0 && <GlassButton size="sm" variant="ghost" onClick={() => copy(notify, t.parts.map((p) => p.text).join('\n\n'), 'Text')}><Copy size={14} /> Copy</GlassButton>}
          </header>}
          {now.id === 'text' && <div className="xt-text">{t.parts.map((p, i) => <Words key={`${p.name}${i}`} id={row.id} part={i} p={p} q={q} />)}{picture_ && <ReadPicture row={row} notify={notify} />}</div>}
          {now.id === 'tables' && t.tables.map((b) => (
            <div key={b.name} className="xt-table"><h4>{b.name}<small>{b.all > b.rows.length ? `the first ${b.rows.length} of ${many(b.all, 'row')}` : many(b.all, 'row')}</small></h4><div><table><tbody>{b.rows.map((r, i) => <tr key={i}>{r.map((c, j) => (i ? <td key={j}>{c}</td> : <th key={j}>{c}</th>))}</tr>)}</tbody></table></div></div>
          ))}
          {now.id === 'links' && <ul className="xt-list">{t.codes.filter((c) => !t.links.some((l) => l.url === c)).map((c) => <li key={c}><QrCode size={15} /><span><b>{c}</b><small>In a code in the picture</small></span><button type="button" className="nx-icon-btn" aria-label="Copy" title="Copy" onClick={() => copy(notify, c, 'Code')}><Copy size={14} /></button></li>)}{t.links.map((l, i) => <li key={`${l.url}${i}`}><Link2 size={15} /><span><b>{l.url}</b><small>{[l.text, l.at].filter(Boolean).join(' · ')}</small></span><button type="button" className="nx-icon-btn" aria-label="Copy the link" title="Copy the link" onClick={() => copy(notify, l.url, 'Link')}><Copy size={14} /></button></li>)}</ul>}
          {now.id === 'bits' && kinds.map((k) => { const { name, icon: Icon } = BITS[k] ?? { name: k, icon: Hash }, l = t.bits.filter((b) => b.what === k); return <section key={k} className="xt-bits"><h4><Icon size={15} />{name}<small>{l.length}</small><button type="button" className="nx-icon-btn" aria-label={`Copy all: ${name}`} title="Copy all" onClick={() => copy(notify, l.map((b) => b.value).join('\n'), name)}><ClipboardList size={14} /></button></h4><ul>{l.map((b, i) => <li key={`${b.value}${i}`}><button type="button" title={`${b.at}. Copy`} onClick={() => copy(notify, b.value, 'Value')}>{b.value}</button></li>)}</ul></section>; })}
          {now.id === 'inside' && <ul className="xt-inside">{t.inside.map((x, i) => <li key={`${x.name}${i}`}>{x.preview ? <img src={x.preview} alt="" loading="lazy" /> : <i>{x.picture ? <Pictures size={22} /> : <Paperclip size={22} />}</i>}<b title={x.name}>{shortName(x.name)}</b><small>{x.width ? `${x.width} × ${x.height}, ` : ''}{formatBytes(x.size)}</small></li>)}</ul>}
          {now.id === 'outline' && <ol className="xt-outline">{t.outline.map(([d, s], i) => <li key={i} style={{ '--d': d } as React.CSSProperties}>{s}</li>)}</ol>}
        </section>
      )}
    </>
  );
};

/** Asked for as soon as you open a file here: it is read on this computer and nobody is asked. */
function useTaken(row: Row, notify: Notify) {
  const asked = useRef('');
  useEffect(() => {
    if (!row.found || row.take || asked.current === row.id) return;
    asked.current = row.id;
    void table.run('inspect_take', { ids: [row.id] }).catch((e: unknown) => notify(words(e, 'It could not be read.'), 'error'));
  }, [row.id, row.found, row.take, notify]);
}
export const Extract: React.FC<{ row: Row; notify: Notify; tools: React.ReactNode }> = ({ row, notify, tools }) => {
  useTaken(row, notify);
  const one = useOne(row);
  if (!row.found) return null;
  return (
    <div className="sw" data-testid="sx-extract">
      <div className="sw-bar"><h3 title={row.name}>{shortName(row.name)}</h3>{tools}</div>
      {isBusy(row.take) || (!row.take && !one?.taken) ? (
        <section className="nx-card xc-working" aria-live="polite"><Progress job={row.take ?? { state: 'waiting', stage: '', done: 0, of: 0, error: null }} size={54} /><p><strong>{stageOf(row.take) || 'Waiting'}</strong><span>Text, tables, links and files inside</span></p><GlassButton size="sm" variant="ghost" onClick={() => void table.stop([row.id])}><Square size={13} /> Stop</GlassButton></section>
      ) : one?.taken ? <Inside row={row} t={one.taken} notify={notify} /> : row.take?.state !== 'done' ? <p className="sw-wrong" role="alert"><CircleAlert size={16} />{row.take?.error ?? 'Stopped.'}<GlassButton size="sm" variant="ghost" onClick={() => void table.run('inspect_take', { ids: [row.id] })}>Try again</GlassButton></p> : null}
    </div>
  );
};
export const ExtractAll: React.FC<{ rows: Row[]; onChoose: (id: string) => void; tools: React.ReactNode }> = ({ rows, onChoose, tools }) => {
  const todo = rows.filter((r) => r.found && !r.take), busy = rows.filter((r) => isBusy(r.take)).length, sum = (k: 'words' | 'links' | 'tables' | 'inside' | 'bits') => rows.reduce((n, r) => n + (r.taken?.[k] ?? 0), 0);
  return (
    <div className="sw" data-testid="sx-extract-all">
      <div className="sw-bar"><h3>{many(rows.length, 'file')}</h3>{tools}</div>
      <section className="nx-card xt-head">
        <div className="xt-sum">{([['words', 'word', 'words'], ['tables', 'table', 'tables'], ['links', 'link', 'links'], ['bits', 'number or address', 'numbers and addresses'], ['inside', 'file inside', 'files inside']] as const).map(([k, one, more]) => <span key={k}><b>{sum(k).toLocaleString(LANG)}</b>{sum(k) === 1 ? one : more}</span>)}</div>
        {todo.length > 0 ? <GlassButton size="sm" variant="primary" testId="xt-all-go" onClick={() => void table.run('inspect_take', { ids: todo.map((r) => r.id) })}>Take out all of it</GlassButton> : busy > 0 ? <small>{busy} still being read</small> : null}
      </section>
      <section className="nx-card xc-many"><ul>{rows.map((r) => <li key={r.id}><button type="button" onClick={() => onChoose(r.id)}>{isBusy(r.take) ? <Progress job={r.take!} size={20} /> : <BookOpenText size={16} />}<b>{shortName(r.name)}</b><small>{r.taken ? [r.taken.words && many(r.taken.words, 'word'), r.taken.tables && many(r.taken.tables, 'table'), r.taken.links && many(r.taken.links, 'link'), r.taken.inside && many(r.taken.inside, 'file inside', 'files inside')].filter(Boolean).join(', ') || 'Nothing inside' : r.take?.error ?? (isBusy(r.take) ? stageOf(r.take) : 'Not read yet')}</small></button></li>)}</ul></section>
    </div>
  );
};
