/** Many codes at once: from a list, from a table, or counted up. On sheets of labels, or as pictures (nexus-core/src/qr/many.rs). */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CircleAlert, FileSpreadsheet, FolderOpen, Images, Printer } from 'lucide-react';
import { nexusRpc, openOutputFile, revealOutputFile, stageWorkspaceFile } from '../../api/client';
import { GlassButton, SegmentedGlassBar } from '../../components/GlassUI';
import { NextSteps } from '../../components/NextSteps';
import { Stepper, SwitchRow } from '../../components/Rows';
import { Tide } from '../../components/sea';
import { LANG } from '../../utils/lang';
import { said, type Notify } from '../files/JobList';
import { BARS, looks } from './kinds';
import { LookPane, type Style } from './LookPane';
import { poll } from '../../utils/poll';

type What = 'text' | 'barcode' | 'contact' | 'wifi';
interface Paper { id: string; label: string; cols: number; rows: number; wide: number; high: number; left: number; top: number; gap_x?: number; gap_y?: number; cut?: boolean }
/** Sheets that are sold everywhere, by the size of their labels. */
const PAPERS: Paper[] = [
  { id: '24', label: '24 labels, 70 × 37 mm', cols: 3, rows: 8, wide: 70, high: 37, left: 0, top: 0.5 },
  { id: '21', label: '21 labels, 63.5 × 38.1 mm', cols: 3, rows: 7, wide: 63.5, high: 38.1, left: 7.2, top: 15.1, gap_x: 2.5 },
  { id: '14', label: '14 labels, 99.1 × 38.1 mm', cols: 2, rows: 7, wide: 99.1, high: 38.1, left: 4.7, top: 15.1, gap_x: 2.5 },
  { id: '8', label: '8 labels, 99.1 × 67.7 mm', cols: 2, rows: 4, wide: 99.1, high: 67.7, left: 4.7, top: 13.1, gap_x: 2.5 },
  { id: '65', label: '65 small labels, 38.1 × 21.2 mm', cols: 5, rows: 13, wide: 38.1, high: 21.2, left: 4.7, top: 10.7, gap_x: 2.5 },
  { id: 'cut12', label: 'Plain paper, 12 to cut out', cols: 3, rows: 4, wide: 63, high: 68, left: 10.5, top: 12.5, cut: true },
  { id: 'cut30', label: 'Plain paper, 30 to cut out', cols: 5, rows: 6, wide: 38, high: 45, left: 10, top: 13.5, cut: true },
];
const ASKS: Record<What, { label: string; hint: string; like: string; heads: string[][] }> = {
  text: { label: 'Links or text', hint: 'One for each line. After a ; the name to write beside it.', like: 'https://example.com/a; Room A\nhttps://example.com/b; Room B', heads: [['link', 'url', 'testo', 'text', 'contenuto', 'content', 'codice', 'code'], ['nome', 'name', 'etichetta', 'label', 'titolo', 'title']] },
  barcode: { label: 'Bar codes', hint: 'One number for each line. After a ; the name.', like: 'A-01-01\nA-01-02\nA-01-03', heads: [['codice', 'code', 'ean', 'barcode', 'numero', 'number', 'sku'], ['nome', 'name', 'articolo', 'etichetta', 'label', 'descrizione', 'description']] },
  contact: { label: 'Contacts', hint: 'Name; phone; mail; company', like: 'Anna Conti; +39 333 1234567; anna@example.com; Porto srl', heads: [['nome', 'name', 'nominativo'], ['telefono', 'phone', 'tel', 'cellulare', 'mobile'], ['mail', 'email', 'e-mail'], ['azienda', 'company', 'ditta', 'società']] },
  wifi: { label: 'Wi-Fi', hint: 'Network; password; name to write', like: 'Aula-1; parola-lunga; Aula 1', heads: [['rete', 'network', 'ssid', 'wifi', 'wi-fi'], ['password', 'parola', 'chiave', 'key'], ['nome', 'name', 'etichetta', 'label', 'aula', 'room']] },
};
interface Item { [k: string]: unknown; label: string }
interface Look { label: string; picture?: string; ok?: boolean; error?: string }
interface State { running: boolean; done?: number; total?: number; path?: string | null; made?: number | null; error?: string | null; wrong?: { at: number; label: string; why: string }[]; wrong_count?: number }

/** "a; b; \"c; d\"" in its parts. A tab parts too: that is what comes out of a copied table. */
function parts(line: string): string[] {
  const out: string[] = []; let one = '', inside = false;
  for (let i = 0; i < line.length; i += 1) {
    const c = line[i];
    if (c === '"' && (inside || !one.trim())) { if (inside && line[i + 1] === '"') { one += '"'; i += 1; } else inside = !inside; } else if ((c === ';' || c === '\t') && !inside) { out.push(one.trim()); one = ''; } else one += c;
  }
  return [...out, one.trim()];
}
const quoted = (c: string) => (/[;\t"]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c);
const clean = (t: string) => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
/** In which column of a table stands what this kind wants, by the names above the columns. -1: nowhere. */
const columns = (rows: string[][], what: What): number[] => {
  const head = (rows[0] ?? []).map(clean);
  return ASKS[what].heads.map((names) => head.findIndex((h) => names.some((n) => h === clean(n) || h.startsWith(`${clean(n)} `))));
};
/** The rows in the order this kind wants them. Without names above the columns they stay as they are. */
function ordered(rows: string[][], what: What): string {
  const at = columns(rows, what), named = at.some((i) => i >= 0);
  return (named ? rows.slice(1) : rows).map((r) => (named ? at.map((i) => (i < 0 ? '' : r[i] ?? '')) : r.slice(0, at.length)).map(quoted).join('; ').replace(/(; )+$/, '')).join('\n');
}
/** A table with a phone and a mail in it is a list of people, whatever was chosen before. */
function kindOf(rows: string[][], now: What): What {
  const found = (w: What) => columns(rows, w).filter((i) => i >= 0).length;
  return (Object.keys(ASKS) as What[]).reduce((best, w) => (found(w) > found(best) ? w : best), now);
}
function itemsOf(lines: string[], what: What, bar: string): Item[] {
  return lines.map((l) => l.trim()).filter(Boolean).map((l) => {
    const [a = '', b = '', c = '', d = ''] = parts(l);
    if (what === 'barcode') return { qr_type: 'barcode', bars: { kind: bar, value: a, words: true }, label: b || a };
    if (what === 'contact') return { qr_type: 'contact', contact_name: a, contact_phone: b, contact_email: c, contact_org: d, label: a };
    if (what === 'wifi') return { qr_type: 'wifi', wifi_ssid: a, wifi_password: b, wifi_encryption: b ? 'WPA' : 'nopass', label: c || a };
    return /^(https?:\/\/|www\.)\S+$/i.test(a) ? { qr_type: 'url', url: a, label: b || a } : { qr_type: 'text', text: a, label: b || a };
  });
}
/** What was written stays while another part or tool is open. */
const kept = { what: 'text' as What, by: 'list' as 'list' | 'count', text: '', pattern: 'A-{01..12}', bar: 'code128', out: 'sheet' as 'sheet' | 'png' | 'svg', paper: '24', words: true, skip: 0 };

export const Many: React.FC<{ style: Style; onStyle: (p: Partial<Style>) => void; notify: Notify; given: File | null }> = ({ style, onStyle, notify, given }) => {
  const [k, setK] = useState(kept), put = (p: Partial<typeof kept>) => setK((x) => Object.assign(kept, { ...x, ...p }) && { ...kept });
  const [counted, setCounted] = useState<{ lines: string[]; error: string | null }>({ lines: [], error: null }), [shown, setShown] = useState<Look[]>([]), [state, setState] = useState<State>({ running: false }), [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null), name = useRef(''), table = useRef<{ rows: string[][]; text: string } | null>(null);
  const paper = PAPERS.find((p) => p.id === k.paper) ?? PAPERS[0], ask = ASKS[k.what], perPage = paper.cols * paper.rows, sheet = k.out === 'sheet', bars = k.what === 'barcode';
  useEffect(() => {
    if (k.by !== 'count') return undefined;
    let gone = false;
    const t = window.setTimeout(() => void nexusRpc<{ lines: string[] }>('qr_many_count', { pattern: k.pattern }).then((r) => !gone && setCounted({ lines: k.pattern.trim() ? r.lines : [], error: null }), (e: unknown) => !gone && setCounted({ lines: [], error: said(e, 'This cannot be counted.') })), 160);
    return () => { gone = true; window.clearTimeout(t); };
  }, [k.by, k.pattern]);
  const items = useMemo(() => itemsOf(k.by === 'count' ? counted.lines : k.text.split('\n'), k.what, k.bar), [k.by, k.text, k.what, k.bar, counted]);
  const look = useMemo(() => looks(style.look, bars ? null : style.logo, style.logoSize, false), [style, bars]);
  const first = Math.max(1, Math.min(24, perPage - k.skip));
  useEffect(() => {
    if (!items.length) { setShown([]); return undefined; }
    let gone = false;
    const t = window.setTimeout(() => void nexusRpc<Look[]>('qr_many_preview', { look, items: items.slice(0, first) }).then((r) => { if (!gone) setShown(r); }, () => undefined), 260);
    return () => { gone = true; window.clearTimeout(t); };
  }, [items, look, first]);
  // A job that began before another tool was opened is still going on.
  useEffect(() => { void nexusRpc<State>('qr_many_state').then(setState, () => undefined); }, []);
  useEffect(() => {
    if (!state.running) return undefined;
    return poll(220, () => nexusRpc<State>('qr_many_state'), setState);
  }, [state.running]);

  const open = async (f: File | undefined) => {
    if (!f) return;
    setBusy(true);
    try {
      const { staged_path } = await stageWorkspaceFile(f), { rows } = await nexusRpc<{ rows: string[][] }>('qr_many_table', { path: staged_path });
      name.current = f.name.replace(/\.[^.]+$/, '');
      const what = kindOf(rows, k.what), text = ordered(rows, what);
      table.current = { rows, text };
      put({ what, by: 'list', text });
    } catch (e: unknown) { notify(said(e, 'This table could not be read.'), 'error'); } finally { setBusy(false); }
  };
  // A table that was dropped on the page, or came from another tool.
  const seen = useRef<File | null>(null);
  useEffect(() => { if (given && seen.current !== given) { seen.current = given; void open(given); } }, [given]); // eslint-disable-line react-hooks/exhaustive-deps
  /** The lines of a table that nobody has touched are put in the order of the other kind. */
  const choose = (what: What) => {
    const t = table.current;
    put({ what, ...(t && t.text === k.text ? { text: (t.text = ordered(t.rows, what)) } : {}) });
  };
  const start = async () => {
    try {
      setState(await nexusRpc<State>('qr_many_start', { look: { ...look, qr_type: 'text', size_px: 1024 }, items, out: k.out, name: name.current || (k.by === 'count' ? k.pattern.replace(/\{[^}]*\}/g, '').replace(/[-_.\s]+$/, '').trim() : '') || `${items.length} codes`, sheet: sheet ? { ...paper, words: k.words, skip: k.skip } : null }));
    } catch (e: unknown) { notify(said(e, 'It could not begin.'), 'error'); }
  };
  const n = items.length, pages = Math.ceil((n + k.skip) / perPage), done = !state.running && state.path;
  return (
    <div className="qr-panes" data-two="true" data-testid="qr-many">
      <section className="qr-form">
        <SegmentedGlassBar<What> layoutId="qr-many-what" size="sm" fullWidth ariaLabel="What each code holds" value={k.what} onChange={choose} options={(Object.keys(ASKS) as What[]).map((id) => ({ id, label: ASKS[id].label, testId: `qr-many-what-${id}` }))} />
        <div className="qr-fields pd-side">
          {(k.what === 'text' || bars) && (
            <div className="pd-field" data-wide={!bars || undefined}><span>From</span>
              <SegmentedGlassBar<string> layoutId="qr-many-by" size="sm" fullWidth ariaLabel="From" value={k.by} onChange={(by) => put({ by: by as 'list' | 'count' })} options={[{ id: 'list', label: 'A list', testId: 'qr-many-list' }, { id: 'count', label: 'Count up', testId: 'qr-many-count' }]} />
            </div>
          )}
          {bars && <label className="pd-field"><span>Kind</span><select className="md-select" value={k.bar} data-testid="qr-many-bar" onChange={(e) => put({ bar: e.target.value })}>{BARS.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}</select></label>}
          {k.by === 'count' && (k.what === 'text' || bars) ? (
            <label className="pd-field" data-wide="true"><span>Pattern</span><input type="text" value={k.pattern} spellCheck={false} data-testid="qr-many-pattern" onChange={(e) => put({ pattern: e.target.value })} />
              <small data-tone={counted.error ? 'bad' : undefined}>{counted.error ?? (n > 1 ? `${items[0].label} to ${items[n - 1].label}` : 'What stands in { } goes up: {01..24}, {A..F}, {nord,sud}. Several of them make every combination, like the places of a shelf: {A..C}-{01..10}-{1..4}')}</small></label>
          ) : (
            <label className="pd-field" data-wide="true"><span>{ask.label}</span><textarea rows={7} value={k.text} spellCheck={false} placeholder={ask.like} data-testid="qr-many-text" onChange={(e) => put({ text: e.target.value })} /><small>{ask.hint}</small></label>
          )}
          {!(k.by === 'count' && (k.what === 'text' || bars)) && <div data-wide="true"><GlassButton size="sm" loading={busy} onClick={() => file.current?.click()}><FileSpreadsheet className="w-4 h-4" /> Take them from a table</GlassButton><input ref={file} type="file" hidden accept=".csv,.tsv,.txt,.xlsx,.xlsm,.ods" data-testid="qr-many-file" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; void open(f); }} /></div>}
        </div>
        <LookPane s={style} onChange={onStyle} bars={bars} plain onError={(m) => notify(m, 'error')} />
      </section>
      <aside className="pd-side qr-result qr-many-out">
        <SegmentedGlassBar<string> layoutId="qr-many-out" size="sm" fullWidth ariaLabel="As" value={k.out === 'svg' ? 'png' : k.out} onChange={(out) => put({ out: out as 'sheet' | 'png' })} options={[{ id: 'sheet', label: 'Labels to print', testId: 'qr-many-sheet' }, { id: 'png', label: 'Pictures', testId: 'qr-many-png' }]} />
        {sheet ? <>
          <label className="pd-field"><span>Paper</span><select className="md-select" value={paper.id} data-testid="qr-many-paper" onChange={(e) => put({ paper: e.target.value, skip: 0 })}>{PAPERS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</select></label>
          <div className="qr-sheet-of" data-paper="true"><div className="qr-paper" style={{ '--cols': paper.cols, '--rows': paper.rows, '--w': paper.wide, '--h': paper.high, '--x': paper.left, '--y': paper.top, '--gap': paper.gap_x ?? 0 } as React.CSSProperties} data-cut={paper.cut || undefined} data-words={k.words || undefined} data-high={paper.wide < paper.high * 1.55 || undefined} data-bars={bars || undefined} aria-label={`The first sheet: ${Math.min(n, perPage - k.skip)} of ${n} codes`} role="img">
            {Array.from({ length: perPage }, (_, i) => { const s = shown[i - k.skip], there = i >= k.skip && i - k.skip < n; return <span key={i} data-there={there || undefined} data-bad={s?.error ? true : undefined}>{s?.picture ? <img src={s.picture} alt="" /> : there && <i />}{there && k.words && !bars && <em>{s?.label ?? ''}</em>}</span>; })}
          </div></div>
          <div className="qr-many-set">
            {!bars && <SwitchRow title="Name beside the code" on={k.words} onChange={(words) => put({ words })} testId="qr-many-words" />}
            {!paper.cut && <div className="rw-row"><span className="rw-text"><strong>Labels already used</strong><small>On the first sheet</small></span><Stepper value={k.skip} min={0} max={perPage - 1} label="Labels already used" onChange={(skip) => put({ skip })} testId="qr-many-skip" /></div>}
          </div>
        </> : <>
          <div className="qr-many-few">{shown.slice(0, 9).map((s, i) => <span key={i} data-bad={s.error ? true : undefined}>{s.picture ? <img src={s.picture} alt="" /> : <CircleAlert size={18} />}<em>{s.label}</em></span>)}</div>
          <SwitchRow title="As drawings (SVG)" note="They stay sharp at any size." on={k.out === 'svg'} onChange={(on) => put({ out: on ? 'svg' : 'png' })} testId="qr-many-svg" />
        </>}
        {state.running ? (
          <div className="qr-many-go"><Tide label="Making the codes" share={state.total ? (state.done ?? 0) / state.total : null} /><small>{(state.done ?? 0).toLocaleString(LANG)} of {(state.total ?? 0).toLocaleString(LANG)}, each read back</small><GlassButton size="sm" onClick={() => void nexusRpc('qr_many_stop')}>Stop</GlassButton></div>
        ) : (
          <GlassButton variant="primary" disabled={!n || n > 5000} testId="qr-many-start" onClick={() => void start()}>{sheet ? <Printer className="w-4 h-4" /> : <Images className="w-4 h-4" />} {!n ? 'Write a list first' : n > 5000 ? 'At most 5,000 at once' : sheet ? `Make ${n.toLocaleString(LANG)} labels, ${pages} ${pages === 1 ? 'sheet' : 'sheets'}` : `Make ${n.toLocaleString(LANG)} pictures`}</GlassButton>
        )}
        {state.error && !state.running && <p className="qr-many-wrong" role="alert">{state.error}</p>}
        {done && (
          <div className="qr-many-done" data-testid="qr-many-done">
            <strong>{(state.made ?? 0).toLocaleString(LANG)} codes, every one read back</strong>
            {(state.wrong_count ?? 0) > 0 && <details><summary>{state.wrong_count} lines could not become a code</summary><ul>{state.wrong!.map((w) => <li key={w.at}>Line {w.at}{w.label ? `, ${w.label}` : ''}: {w.why}</li>)}</ul></details>}
            {sheet && <small>Print it at 100 %, without “fit to page”, or the labels do not match.</small>}
            <div className="flex flex-wrap gap-2"><GlassButton size="sm" onClick={() => void openOutputFile(state.path!).catch(() => notify('The file is not there any more.', 'error'))}>Open</GlassButton><GlassButton size="sm" variant="ghost" onClick={() => void revealOutputFile(state.path!).then((ok) => ok || notify('The file is not there any more.', 'error'))}><FolderOpen className="w-4 h-4" /> Show in its folder</GlassButton></div>
            <NextSteps file={{ path: state.path!, name: state.path!.split(/[\\/]/).pop()! }} from="qr" notify={notify} most={1} />
          </div>
        )}
      </aside>
    </div>
  );
};
