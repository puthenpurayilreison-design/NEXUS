/** Private Vault › DOCUMENTS: writes a new document or changes one. Its pictures wait in memory until it is saved. */
import { Busy } from '../../components/sea';
import React, { useEffect, useRef, useState } from 'react';
import { ImagePlus, Plus, X } from 'lucide-react';
import { nexusRpc } from '../../api/client';
import { GlassButton, GlassModal } from '../../components/GlassUI';
import { island } from '../../island';
import { iconOf } from './kindIcons';
import { said, type Notify } from '../files/JobList';
import { emptyFacts, KINDS, kindOf, wordFor, sendPage, takeFiles, TAKES, type Doc, type FactKey, type Facts, type Incoming, type Side } from './docs';

const SIDES: { id: Side; label: string }[] = [{ id: 'front', label: 'Front' }, { id: 'back', label: 'Back' }, { id: '', label: 'Page' }];
const EVERY: FactKey[] = ['first_name', 'last_name', 'number', 'issuer', 'issued', 'expires', 'born'];
const DAYS: FactKey[] = ['issued', 'expires', 'born'];

export const DocumentEditor: React.FC<{
  open: boolean;
  doc: Doc | null;
  /** Pictures dropped on the page open the form with them already in it. */
  first: File[];
  startIn: { category: string; holder: string };
  categories: string[];
  people: string[];
  notify: Notify;
  onClose: () => void;
  onSaved: (id: string) => Promise<void>;
}> = ({ open, doc, first, startIn, categories, people, notify, onClose, onSaved }) => {
  const [f, setF] = useState<Facts | null>(null);
  const [more, setMore] = useState<Incoming[]>([]);
  const [reading, setReading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  /** The facts this kind does not usually have. */
  const [rest, setRest] = useState(false);
  const last = useRef<Facts | null>(null);
  const held = useRef<Incoming[]>([]);
  held.current = more;
  const file = useRef<HTMLInputElement>(null);
  const start = useRef('');
  const made = useRef<string | null>(null);
  const put = (part: Partial<Facts>) => setF((x) => (x ? { ...x, ...part } : x));
  const room = 40 - (doc?.pages.length ?? 0) - more.length;

  const add = async (files: File[], category = f?.category ?? '') => {
    if (!files.length) return;
    setReading(true);
    const { list, wrong } = await takeFiles(files, room);
    setReading(false);
    if (wrong.length) notify([...new Set(wrong)].join(' '), 'error');
    setMore((old) => {
      const all = [...old, ...list];
      // What the first two pictures of a card are, most of the time. The user can change it.
      if (!doc && !old.length && kindOf(category).card && all.length <= 2) return all.map((p, i) => ({ ...p, side: i ? 'back' : 'front' }));
      return all;
    });
  };
  useEffect(() => {
    if (!open) {
      setF(null);
      return undefined;
    }
    const facts = doc ? doc.facts : emptyFacts(startIn.category || 'Identity card', startIn.holder);
    start.current = JSON.stringify(facts);
    made.current = null;
    setF(facts);
    setMore([]);
    setRest(false);
    if (first.length) void add(first, facts.category);
    return () => {
      for (const p of held.current) URL.revokeObjectURL(p.url);
      setMore([]);
    };
    // Only a new opening fills the form again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, doc?.id]);
  if (f) last.current = f;
  const v = open ? f : last.current;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!f || busy || reading) return;
    setBusy('Saving');
    try {
      const facts = { ...f, name: f.name.trim() || [f.category, f.holder.trim()].filter(Boolean).join(', ') };
      const saved = await nexusRpc<Doc>('vault_document_save', { id: doc?.id ?? made.current, facts });
      // If a picture is refused, trying again goes on with this document instead of making another.
      made.current = saved.id;
      for (let i = 0; i < more.length; i += 1) {
        setBusy(`Page ${i + 1} of ${more.length}`);
        // No name here: the island can be seen from every page.
        island.update({ id: 'vault:pages', kind: 'vault', title: 'Encrypting', text: `Page ${i + 1} of ${more.length}`, progress: (i / more.length) * 100 });
        await sendPage(saved.id, more[i]);
        URL.revokeObjectURL(more[i].url);
        setMore((l) => l.filter((p) => p.id !== more[i].id));
      }
      island.end('vault:pages');
      notify('Encrypted, the name too.', 'success', { kind: 'vault', title: 'Document saved' });
      await onSaved(saved.id);
      onClose();
    } catch (x: unknown) {
      notify(said(x, 'It could not be saved.'), 'error');
    } finally {
      island.end('vault:pages');
      setBusy(null);
    }
  };

  // Only what is written on this kind of document; anything already filled in stays in sight, whatever the kind becomes.
  const asked = v ? EVERY.filter((k) => kindOf(v.category).asks.includes(k) || v[k]) : [];
  const others = EVERY.filter((k) => !asked.includes(k));
  const field = (k: FactKey) => <React.Fragment key={k}>{DAYS.includes(k) ? day(k as 'born', wordFor(v!.category, k)) : text(k as 'number', wordFor(v!.category, k))}</React.Fragment>;
  const text = (key: 'holder' | 'first_name' | 'last_name' | 'number' | 'issuer', label: string, hint = '') => (
    <label className="pd-field">
      <span>{label}</span>
      <input type="text" maxLength={120} value={v![key]} onChange={(e) => put({ [key]: e.target.value })} placeholder={hint} autoComplete="off" spellCheck={false} data-testid={`doc-${key}`} list={key === 'holder' ? 'vault-people' : undefined} />
    </label>
  );
  const day = (key: 'born' | 'issued' | 'expires', label: string) => (
    <label className="pd-field">
      <span>{label}</span>
      <input type="date" min="1000-01-01" max="9000-12-31" value={v![key] ?? ''} onChange={(e) => put({ [key]: e.target.value || null })} data-testid={`doc-${key}`} />
    </label>
  );

  return (
    <GlassModal open={open} title={doc ? 'Edit document' : 'New document'} subtitle="Everything here is encrypted, the names too." onClose={onClose} maxWidth="max-w-2xl" preventClose={busy !== null} testId="doc-editor" unsaved={f ? JSON.stringify(f) !== start.current || more.length > 0 : false}>
      {v && (
        <form className="vt-form pd-side nc-form" onSubmit={(e) => void save(e)}>
          <div className="dc-new" data-wide="true">
            {more.map((p, i) => (
              <figure key={p.id}>
                <img src={p.url} alt={`Page ${i + 1}, ${p.name}`} />
                <button type="button" className="nx-icon-btn" aria-label={`Remove ${p.name}`} onClick={() => (URL.revokeObjectURL(p.url), setMore((l) => l.filter((x) => x.id !== p.id)))}><X className="w-4 h-4" /></button>
                <select value={p.side} aria-label={`What page ${i + 1} is`} onChange={(e) => setMore((l) => l.map((x) => (x.id === p.id ? { ...x, side: e.target.value as Side } : x)))}>{SIDES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</select>
              </figure>
            ))}
            <button type="button" onClick={() => file.current?.click()} disabled={reading || room <= 0} data-testid="doc-add-pictures">
              {reading ? <Busy size={20} /> : <ImagePlus className="w-5 h-5" />}
              <span>{reading ? 'Reading' : more.length || doc ? 'Add pages' : 'Pictures or a PDF'}</span>
            </button>
            <input ref={file} type="file" hidden multiple accept={TAKES} data-testid="doc-pictures-input" onChange={(e) => { const l = [...(e.target.files ?? [])]; e.target.value = ''; void add(l); }} />
          </div>
          <div className="dc-kinds" data-wide="true" role="group" aria-label="What kind of document">
            {KINDS.map((k) => { const Icon = iconOf(k); return <button key={k} type="button" aria-pressed={v.category === k} onClick={() => put({ category: k })} data-kind={k}><Icon className="w-[18px] h-[18px]" strokeWidth={1.6} /><span>{k}</span>{kindOf(k).also && <small>{kindOf(k).also}</small>}</button>; })}
          </div>
          <label className="pd-field">
            <span>Kind, or one of your own</span>
            <input type="text" list="vault-doc-kinds" required maxLength={60} value={v.category} onChange={(e) => put({ category: e.target.value })} onFocus={(e) => e.target.select()} autoComplete="off" data-testid="doc-category" />
            <datalist id="vault-doc-kinds">{[...new Set([...KINDS, ...categories])].map((k) => <option key={k} value={k} />)}</datalist>
          </label>
          {text('holder', 'Whose is it', 'Me, Mum…')}
          <datalist id="vault-people">{people.map((p) => <option key={p} value={p} />)}</datalist>
          <label className="pd-field" data-wide="true">
            <span>Name in the list</span>
            <input type="text" maxLength={120} value={v.name} onChange={(e) => put({ name: e.target.value })} placeholder={[v.category, v.holder].filter(Boolean).join(', ') || 'Document'} autoComplete="off" data-testid="doc-name" />
          </label>
          {asked.map(field)}
          {rest && others.map(field)}
          {(rest ? EVERY.length : asked.length) % 2 === 1 && <span />}
          {others.length > 0 && !rest && <button type="button" className="vt-link justify-self-start" data-wide="true" onClick={() => setRest(true)} data-testid="doc-rest"><Plus className="w-4 h-4" /> {others.map((k) => wordFor(v.category, k)).join(', ')}</button>}
          <div className="pd-field dc-fields" data-wide="true">
            <span>Other facts<button type="button" className="vt-link" onClick={() => put({ fields: [...v.fields, ['', '']] })} disabled={v.fields.length >= 30} data-testid="doc-add-field"><Plus className="w-4 h-4" /> Add one</button></span>
            {v.fields.map(([k, x], i) => (
              <div key={i}>
                <input type="text" maxLength={60} value={k} placeholder="Name" aria-label={`Name of fact ${i + 1}`} onChange={(e) => put({ fields: v.fields.map((y, n) => (n === i ? [e.target.value, y[1]] : y)) })} autoComplete="off" />
                <input type="text" maxLength={500} value={x} placeholder="Value" aria-label={`Value of fact ${i + 1}`} onChange={(e) => put({ fields: v.fields.map((y, n) => (n === i ? [y[0], e.target.value] : y)) })} autoComplete="off" />
                <button type="button" className="nx-icon-btn" aria-label="Remove this fact" onClick={() => put({ fields: v.fields.filter((_, n) => n !== i) })}><X className="w-4 h-4" /></button>
              </div>
            ))}
          </div>
          <label className="pd-field" data-wide="true">
            <span>Note</span>
            <textarea rows={2} maxLength={8000} value={v.note} onChange={(e) => put({ note: e.target.value })} data-testid="doc-note" />
          </label>
          <footer>
            {busy && <p className="vt-wrong mr-auto self-center" role="status">{busy}</p>}
            <GlassButton variant="ghost" onClick={onClose} disabled={busy !== null}>Cancel</GlassButton>
            <GlassButton type="submit" variant="primary" loading={busy !== null} disabled={reading} testId="doc-save">Save</GlassButton>
          </footer>
        </form>
      )}
    </GlassModal>
  );
};
