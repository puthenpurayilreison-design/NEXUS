/** NEXUS Security. Four parts look at the files on one table: Metadata, Clean, Extract, AI check. Two more work on a file
 *  of their own: Hide covers what is private in a picture or a PDF, Lock seals files with a password. */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { BadgeCheck, Bot, Eraser, EyeOff, FileJson2, FileSpreadsheet, FileText, Globe, Layers, LockKeyhole, MapPin, PackageOpen, ScanSearch, Scale, ShieldCheck, ShieldHalf, Table2, TextCursorInput, FileOutput, WifiOff } from 'lucide-react';
import { PageHead } from '../components/PageHead';
import { ActionMenu } from '../components/ActionMenu';
import { SegmentedGlassBar } from '../components/GlassUI';
import { SwitchRow } from '../components/Rows';
import { revealOutputFile } from '../api/client';
import { useHandoff } from '../utils/handoff';
import { DropCard } from './files/DropCard';
import { asList, filesIn, usePageDrop, type Incoming } from './files/bench';
import type { Notify } from './files/JobList';
import { AiCheck, AiCheckAll, Honest, Paste } from './security/AiCheck';
import { Clean, CleanAll } from './security/Clean';
import { Extract, ExtractAll } from './security/Extract';
import { ALL, Files, Progress, shortName, type Part } from './security/Files';
import { LockTab } from './security/LockTab';
import { Metadata, MetadataAll } from './security/Metadata';
import { Redact } from './security/Redact';
import { CheckScene, CleanScene, DataScene, TakeScene } from './security/scenes';
import { isBusy, table, useTable, type Row } from './security/table';
import { many, stageOf, words } from './security/words';
import { WebPages } from './security/WebPages';
import '../styles/security.css';
import '../styles/security-table.css';

type Where = Part | 'hide' | 'lock';
const PARTS: { id: Where; label: string; icon: React.ReactNode; testId: string }[] = [
  { id: 'data', label: 'Metadata', icon: <ScanSearch className="w-3.5 h-3.5" />, testId: 'security-tab-data' },
  { id: 'clean', label: 'Clean', icon: <Eraser className="w-3.5 h-3.5" />, testId: 'security-tab-clean' },
  { id: 'take', label: 'Extract', icon: <PackageOpen className="w-3.5 h-3.5" />, testId: 'security-tab-take' },
  { id: 'check', label: 'AI check', icon: <Bot className="w-3.5 h-3.5" />, testId: 'security-tab-check' },
  { id: 'hide', label: 'Hide', icon: <EyeOff className="w-3.5 h-3.5" />, testId: 'security-tab-hide' },
  { id: 'lock', label: 'Lock', icon: <LockKeyhole className="w-3.5 h-3.5" />, testId: 'security-tab-lock' },
];
const EMPTY: Record<Part, { scene: React.ReactNode; title: string; text: string; facts: [React.FC<{ size?: number }>, string, string][] }> = {
  data: {
    scene: <DataScene />, title: 'What do your files say about you?', text: 'Drop photos, videos, songs, PDFs or documents. You see when they were made, with what, by whom and where, and everything else that is written in them.',
    facts: [[MapPin, 'A map without internet', 'The point, the nearest town and how far it is'], [Layers, 'Written or worked out', 'What is in the file is never mixed with what NEXUS found out from it'], [WifiOff, 'Nothing leaves this computer', 'Files are read here and taken off the disk when you are done']],
  },
  clean: {
    scene: <CleanScene />, title: 'Send the photo, not your address', text: 'Drop what you are about to send. You choose what goes, NEXUS makes a clean copy, and reads it again to prove it. Your file stays as it is.',
    facts: [[ShieldCheck, 'Checked, not promised', 'The copy is read again and searched from the first byte to the last'], [BadgeCheck, 'Not one dot changes', 'Pictures and films are not saved again: the quality stays'], [Eraser, 'What cannot go is said', 'If something stays in the file, you know what and why']],
  },
  take: {
    scene: <TakeScene />, title: 'Take out what is inside', text: 'Text, tables, links, pictures and attachments of PDFs, documents, sheets, web pages, films and archives, ready to be used somewhere else.',
    facts: [[Table2, 'Tables stay tables', 'From Excel, Word and CSV, saved as CSV or Markdown'], [TextCursorInput, 'Finds the data', 'E-mails, phone numbers, dates, amounts, IBANs with the right check digits'], [FileOutput, 'The files inside', 'Pictures and attachments, saved as they are']],
  },
  check: {
    scene: <CheckScene />, title: 'Made by a model, or by a person?', text: 'Drop a text, a document, some code or a picture. You see the signs in both directions, how strong they are, and how often this check was right when it was measured.',
    facts: [[Scale, 'Measured, with its mistakes', 'On thousands of texts, programs and pictures whose author is known'], [ShieldHalf, 'Seals are really checked', 'Signature, content and signer of C2PA content credentials'], [Bot, 'It says “I do not know”', 'And it never accuses anybody']],
  },
};

/** The report of one file or of all of them. What it says about you stays out unless you want it in. */
const Report: React.FC<{ ids: string[]; notify: Notify }> = ({ ids, notify }) => {
  const [values, setValues] = useState(false), [open, setOpen] = useState(false), [busy, setBusy] = useState(false);
  const box = React.useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return undefined;
    const out = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); box.current?.querySelector('button')?.focus(); } };
    document.addEventListener('pointerdown', out);
    document.addEventListener('keydown', esc, true);
    return () => {
      document.removeEventListener('pointerdown', out);
      document.removeEventListener('keydown', esc, true);
    };
  }, [open]);
  const make = async (format: string) => {
    setBusy(true);
    try {
      const r = await table.run<{ path: string; name: string }>('inspect_report', { ids, format, values });
      notify(`Saved as ${r.name}`, 'success', { kind: 'done', title: r.name, open: () => void revealOutputFile(r.path) });
      setOpen(false);
    } catch (e) {
      notify(words(e, 'The report could not be written.'), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="sr" ref={box}>
      <button type="button" className="sr-open" aria-expanded={open} data-testid="sr-open" onClick={() => setOpen(!open)}><FileText size={15} />Report</button>
      {open && (
        <div className="nx-card sr-box" data-testid="sr-box">
          <SwitchRow title="Write the values too" note={values ? 'Names, places and numbers will be in the report' : 'The report says what is there, not what it says'} on={values} onChange={setValues} testId="sr-values" />
          <div>{([['html', 'Page', Globe], ['txt', 'Text', FileText], ['csv', 'Sheet', FileSpreadsheet], ['json', 'JSON', FileJson2]] as const).map(([id, label, Icon]) => <button key={id} type="button" disabled={busy} data-testid={`sr-${id}`} onClick={() => void make(id)}><Icon size={18} />{label}</button>)}</div>
        </div>
      )}
    </div>
  );
};

/** What the engine has not finished reading yet, or could not read. */
const NotYet: React.FC<{ row: Row }> = ({ row }) => (
  <section className="nx-card xc-working" data-testid="sx-reading" aria-live="polite">
    {isBusy(row.look) && <Progress job={row.look!} size={54} />}
    <p><strong>{row.look?.state === 'failed' ? 'This file could not be read' : row.look?.state === 'stopped' ? 'Stopped' : stageOf(row.look)}</strong><span>{row.look?.error ?? shortName(row.name)}</span></p>
  </section>
);

type Source = 'files' | 'other';
export const Security: React.FC<{ notify: Notify }> = ({ notify }) => {
  const t = useTable();
  const [where, setWhere] = useState<Where>('data'), [chosen, setChosen] = useState<string | null>(null), [given, setGiven] = useState<{ where: Where; files: File[] } | null>(null);
  const [over, setOver] = useState<string[] | null>(null), [from, setFrom] = useState<{ take: Source; check: Source }>({ take: 'files', check: 'files' });
  const part: Part = where === 'hide' || where === 'lock' ? 'data' : where, own = where === 'hide' || where === 'lock';
  const [words, setWords] = useState({ n: 0, text: '' });
  const add = useCallback((l: Incoming[]) => table.add(l), []);
  useHandoff('security', (h) => {
    const to = (['lock', 'data', 'clean', 'take', 'check'] as Where[]).find((x) => x === h.intent) ?? (h.intent === 'hide' || !h.intent ? 'hide' : 'data');
    setWhere(to);
    // An address or words brought here are only written into the field: looking is asked for by hand.
    if (h.url || h.text) { setFrom((f) => ({ ...f, [to]: 'other' })); setWords((w) => ({ n: w.n + 1, text: h.url ?? h.text! })); }
    if (!h.files?.length) return;
    if (to === 'hide' || to === 'lock') setGiven({ where: to, files: h.files });
    else add(asList(h.files));
  });
  const other = (part === 'take' && from.take === 'other') || (part === 'check' && from.check === 'other');
  usePageDrop((dt) => { if (!own) void filesIn(dt).then(({ list }) => { add(list); setFrom({ take: 'files', check: 'files' }); }); }, (x) => !own && setOver(x));
  // The file you were looking at went away, or the first one arrived.
  useEffect(() => {
    if (chosen && (chosen === ALL ? t.rows.length > 1 : t.rows.some((r) => r.id === chosen))) return;
    setChosen(t.rows.length > 1 ? ALL : t.rows[0]?.id ?? null);
  }, [t.rows, chosen]);
  // Several files that come one after the other are looked at together until you choose one.
  const count = t.rows.length, before = React.useRef(count);
  useEffect(() => {
    if (before.current === 1 && count > 1) setChosen(ALL);
    before.current = count;
  }, [count]);
  const row = useMemo(() => t.rows.find((r) => r.id === chosen) ?? null, [t.rows, chosen]);
  const empty = !t.rows.length && !t.coming.length, e = EMPTY[part];
  const tools = (
    <div className="sw-tools">
      {part !== 'clean' && <button type="button" onClick={() => setWhere('clean')}><Eraser size={15} />Clean</button>}
      <Report ids={chosen === ALL || !chosen ? [] : [chosen]} notify={notify} />
      <ActionMenu label="Do something else with it" testId="sx-more" actions={PARTS.filter((p) => p.id !== where && !['hide', 'lock', 'clean'].includes(p.id)).map((p) => ({ id: p.id, label: p.label, icon: p.id === 'data' ? ScanSearch : p.id === 'take' ? PackageOpen : Bot, run: () => setWhere(p.id) }))} />
    </div>
  );
  const view = () => {
    if (chosen === ALL) return part === 'data' ? <MetadataAll rows={t.rows} onChoose={setChosen} tools={tools} /> : part === 'clean' ? <CleanAll rows={t.rows} notify={notify} onChoose={setChosen} tools={tools} /> : part === 'take' ? <ExtractAll rows={t.rows} onChoose={setChosen} tools={tools} /> : <AiCheckAll rows={t.rows} onChoose={setChosen} tools={tools} />;
    if (!row) return <section className="nx-card xc-working"><p><strong>Bringing it in</strong><span>{many(t.coming.length, 'file')} on the way</span></p></section>;
    if (!row.found) return <NotYet row={row} />;
    return part === 'data' ? <Metadata key={row.id} row={row} notify={notify} tools={tools} /> : part === 'clean' ? <Clean key={row.id} row={row} notify={notify} tools={tools} /> : part === 'take' ? <Extract key={row.id} row={row} notify={notify} tools={tools} /> : <AiCheck key={row.id} row={row} notify={notify} tools={tools} />;
  };
  return (
    <div className="sx" data-testid="security-module">
      <PageHead id="security" note="See what files say, clean them, hide and lock what is yours. Nothing leaves this computer.">
        <SegmentedGlassBar<Where> layoutId="security-part" size="sm" ariaLabel="Part of NEXUS Security" value={where} onChange={setWhere} options={PARTS} />
      </PageHead>
      {/* What you were doing in one part is there when you come back. */}
      <div hidden={where !== 'hide'} className="sx-view"><Redact notify={notify} active={where === 'hide'} given={given?.where === 'hide' ? given.files : null} /></div>
      <div hidden={where !== 'lock'} className="sx-view"><LockTab notify={notify} active={where === 'lock'} given={given?.where === 'lock' ? given.files : null} /></div>
      {!own && (
        <div className="sx-view" key={part}>
          {(part === 'take' || part === 'check') && (
            <div className="sx-from">
              <SegmentedGlassBar<Source> layoutId={`sx-from-${part}`} size="sm" ariaLabel="Where it comes from" value={from[part]} onChange={(v) => setFrom({ ...from, [part]: v })} options={part === 'take' ? [{ id: 'files', label: 'Files', icon: <FileText className="w-3.5 h-3.5" /> }, { id: 'other', label: 'Web page', icon: <Globe className="w-3.5 h-3.5" />, testId: 'sx-from-web' }] : [{ id: 'files', label: 'Files', icon: <FileText className="w-3.5 h-3.5" /> }, { id: 'other', label: 'Pasted text', icon: <TextCursorInput className="w-3.5 h-3.5" />, testId: 'sx-from-paste' }]} />
            </div>
          )}
          {t.wrong && <p className="sw-wrong" role="alert">{t.wrong}</p>}
          {other ? part === 'take' ? <WebPages key={words.n} t={t} notify={notify} first={words.text} /> : <Paste key={words.n} notify={notify} first={words.text} /> : empty ? (
            <>
              <DropCard scene={e.scene} title={e.title} text={e.text} over={over !== null} folders onFiles={add} testId="sx-drop" />
              <ul className="sx-facts">{e.facts.map(([Icon, title, text]) => <li key={title}><Icon size={22} /><b>{title}</b><span>{text}</span></li>)}</ul>
              {part === 'check' && <Honest />}
            </>
          ) : (
            <div className="xb" data-over={over !== null || undefined}>
              <Files t={t} part={part} chosen={chosen} onChoose={setChosen} onAdd={add} />
              <div className="xb-view">{view()}</div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
