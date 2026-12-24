/** Private Vault › DOCUMENTS: all documents as cards with their front, by person and by kind; opens one, exports, deletes. */
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { CalendarClock, CircleAlert, Files, FlipHorizontal2, IdCard, Plus, Search, Star, User, type LucideIcon } from 'lucide-react';
import { nexusRpc, revealOutputFile } from '../../api/client';
import { ConfirmDialog, GlassButton, GlassModal } from '../../components/GlassUI';
import { Pick } from '../../components/Rows';
import { countsChanged } from '../count/model';
import { NOT_PAGE, usePageDrop } from '../files/bench';
import { said, type Notify } from '../files/JobList';
import { DocumentEditor } from './DocumentEditor';
import { DocumentView, type PageJobs } from './DocumentView';
import { iconOf } from './kindIcons';
import { isMotionDisabled } from '../../utils/motion';
import { countName, expiryOf, forgetPictures, KINDS, sendPage, takeFiles, TAKES, usePicture, type Doc, type Page } from './docs';

const NOBODY = 'Without a name';

/** A card in the list. It can be turned over right there; pressing it opens it. */
const Card: React.FC<{ doc: Doc; onOpen: (from: DOMRect) => void }> = ({ doc, onOpen }) => {
  const box = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [over, setOver] = useState(false);
  /** The back is read only when somebody wants to see it. */
  const [asked, setAsked] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    // Its picture is in memory only while the card is on the screen or close to it.
    const io = new IntersectionObserver(([e]) => setNear(e.isIntersecting), { rootMargin: '300px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const front = doc.pages.find((p) => p.side === 'front') ?? doc.pages[0];
  const back = doc.pages.find((p) => p.side === 'back' && p !== front);
  const { url, wrong } = usePicture(doc.id, front?.id, true, near);
  const other = usePicture(doc.id, back?.id, true, near && asked);
  const Icon = iconOf(doc.facts.category);
  const expiry = expiryOf(doc.facts);
  const face = (u: string | null, w: string | null, waits: boolean) => (u ? <img src={u} alt="" draggable={false} /> : waits && !w ? <span className="dc-ghost" /> : <Icon className="w-9 h-9" strokeWidth={1.3} />);
  return (
    <div ref={box} className="dc-item" data-doc={doc.id}>
      <button type="button" className="dc-card" onClick={() => onOpen(box.current!.querySelector('.dc-face')!.getBoundingClientRect())} data-testid="doc-card">
        <span className="dc-face" data-back={doc.pages.length > 1}>
          <span className="dc-turn" data-over={over || undefined}>
            <span className="dc-side" data-now={!over || undefined}>{face(url, wrong, Boolean(front))}</span>
            {back && asked && <span className="dc-side" data-back data-now={over || undefined}>{face(other.url, other.wrong, true)}</span>}
          </span>
        </span>
        <strong>{doc.facts.name}{doc.facts.favorite && <Star className="w-3.5 h-3.5 fill-current" aria-label="Favourite" />}</strong>
        <small>{[doc.facts.holder, doc.pages.length > 1 && `${doc.pages.length} pages`].filter(Boolean).join(' · ') || doc.facts.category}</small>
        {expiry.state !== 'none' && <em data-state={expiry.state}>{expiry.text}</em>}
      </button>
      {back && <button type="button" className="dc-over" aria-pressed={over} aria-label={`${over ? 'Front' : 'Back'} of ${doc.facts.name}`} title={over ? 'Show the front' : 'Show the back'} data-testid="doc-card-flip" onClick={() => (setAsked(true), setOver(!over))}><FlipHorizontal2 size={15} /><span>{over ? 'Back' : 'Front'}</span></button>}
    </div>
  );
};

/** Cards that stay go to their new place, those that come in appear, when `key` changes (another order, another group). */
function useShuffle(box: React.RefObject<HTMLElement | null>, key: string): void {
  const places = useRef(new Map<string, DOMRect>());
  const last = useRef(key);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const now = new Map<string, DOMRect>(), all = [...el.querySelectorAll<HTMLElement>('[data-doc]')].slice(0, 120);
    for (const x of all) now.set(x.dataset.doc!, x.getBoundingClientRect());
    if (last.current !== key && !isMotionDisabled()) {
      const tall = window.innerHeight;
      for (const x of all) {
        const b = places.current.get(x.dataset.doc!), a = now.get(x.dataset.doc!)!;
        if (a.top > tall || a.bottom < 0) continue;
        if (!b) x.animate([{ opacity: 0, transform: 'scale(0.96)' }, { opacity: 1, transform: 'none' }], { duration: 240, easing: 'ease-out' });
        else if (Math.abs(a.left - b.left) + Math.abs(a.top - b.top) > 1) x.animate([{ transform: `translate(${b.left - a.left}px, ${Math.max(-tall, Math.min(tall, b.top - a.top))}px)` }, { transform: 'none' }], { duration: 360, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
      }
    }
    last.current = key;
    places.current = now;
  });
}
/** This many cards at first, and as many again each time the end comes near. */
const SOME = 60;

export const Documents: React.FC<{
  hidden: boolean;
  notify: Notify;
  /** Goes up by one when "New document" is pressed in the bar. */
  adding: number;
  onCopy: (text: string, label: string) => void;
  /** The vault did not answer because it is locked. */
  onLocked: () => void;
  /** The one to open at once, chosen in the search of NEXUS. */
  first?: string | null;
}> = ({ hidden, notify, adding, onCopy, onLocked, first = null }) => {
  const [sort, setSort] = useState<'person' | 'expiry' | 'name'>('person');
  const [docs, setDocs] = useState<Doc[] | null>(null);
  const [damaged, setDamaged] = useState(0);
  const [find, setFind] = useState('');
  const [group, setGroup] = useState('all');
  const [open, setOpen] = useState<string | null>(first);
  const [editing, setEditing] = useState<{ doc: Doc | null; files: File[] } | null>(null);
  const [drop, setDrop] = useState<Doc | null>(null);
  const [dropPage, setDropPage] = useState<{ page: Page; name: string } | null>(null);
  const [out, setOut] = useState<{ doc: Doc; page: string | null } | null>(null);
  const [counting, setCounting] = useState<Doc | null>(null);
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const instead = useRef<string | null>(null);
  /** The picture that is being chosen is the back of the card. */
  const asBack = useRef(false);
  const list = useRef<HTMLDivElement>(null);
  const grown = useRef<DOMRect | null>(null);
  /** How far down the list was, to find it again after a document. */
  const down = useRef(0);
  const [most, setMost] = useState(SOME);
  const more = useRef<HTMLDivElement>(null);
  const kept = useRef<{ edit: Doc | null; drop: Doc | null; page: string; files: File[] }>({ edit: null, drop: null, page: '', files: [] });
  if (editing) Object.assign(kept.current, { edit: editing.doc, files: editing.files });
  if (drop) kept.current.drop = drop;
  if (dropPage) kept.current.page = dropPage.name;

  const wrong = useCallback((e: unknown, text: string) => {
    if ((e as { code?: string })?.code?.toLowerCase().includes('lock') || /vault is locked/i.test(said(e, ''))) onLocked();
    else notify(said(e, text), 'error');
  }, [notify, onLocked]);
  const load = useCallback(async () => {
    try {
      const r = await nexusRpc<{ documents: Doc[]; damaged: number }>('vault_documents_list');
      setDocs(r.documents);
      setDamaged(r.damaged);
    } catch (e: unknown) {
      setDocs((d) => d ?? []);
      wrong(e, 'The documents cannot be read.');
    }
  }, [wrong]);
  useEffect(() => {
    void load();
    // Leaving the page, or locking, takes every picture out of memory.
    return forgetPictures;
  }, [load]);
  const asked = useRef(adding);
  useEffect(() => {
    if (adding === asked.current) return;
    asked.current = adding;
    setEditing({ doc: null, files: [] });
  }, [adding]);

  const all = useMemo(() => docs ?? [], [docs]);
  const shown = all.find((d) => d.id === open) ?? null;
  const people = useMemo(() => [...new Set(all.map((d) => d.facts.holder).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [all]);
  const kinds = useMemo(() => [...new Set(all.map((d) => d.facts.category))].sort((a, b) => (KINDS.indexOf(a) + 1 || 99) - (KINDS.indexOf(b) + 1 || 99) || a.localeCompare(b)), [all]);
  const late = useMemo(() => all.filter((d) => ['soon', 'over'].includes(expiryOf(d.facts).state)), [all]);
  const stars = all.filter((d) => d.facts.favorite).length;
  const groups = useMemo(() => new Set(['all', ...(stars ? ['stars'] : []), ...(late.length ? ['late'] : []), ...kinds.map((k) => `k:${k}`), ...people.map((p) => `p:${p}`)]), [stars, late, kinds, people]);
  useEffect(() => {
    if (docs && !groups.has(group)) setGroup('all');
  }, [docs, groups, group]);
  const visible = useMemo(() => {
    const q = find.trim().toLowerCase();
    return all.filter((d) => {
      const f = d.facts;
      if (q) return [f.name, f.category, f.holder, f.first_name, f.last_name, f.number, f.issuer, f.note, ...f.fields.flat()].join(' ').toLowerCase().includes(q);
      return group === 'all' || (group === 'stars' ? f.favorite : group === 'late' ? late.includes(d) : group.startsWith('k:') ? f.category === group.slice(2) : f.holder === group.slice(2));
    });
  }, [all, find, group, late]);
  // By person where there are several; one person by kind.
  const sections = useMemo(() => {
    if (sort === 'name') return [{ name: '', list: [...visible].sort((a, b) => a.facts.name.localeCompare(b.facts.name)) }];
    if (sort === 'expiry') return [{ name: '', list: [...visible].sort((a, b) => (a.facts.expires ?? '9999').localeCompare(b.facts.expires ?? '9999')) }];
    const by = group.startsWith('p:') && !find ? (d: Doc) => d.facts.category : people.length > 1 ? (d: Doc) => d.facts.holder || NOBODY : null;
    if (!by) return [{ name: '', list: visible }];
    const m = new Map<string, Doc[]>();
    for (const d of visible) m.set(by(d), [...(m.get(by(d)) ?? []), d]);
    return [...m].map(([name, list]) => ({ name, list })).sort((a, b) => Number(a.name === NOBODY) - Number(b.name === NOBODY) || a.name.localeCompare(b.name));
  }, [visible, group, find, people.length, sort]);

  useShuffle(list, `${sort}|${group}|${find}|${all.length}|${open ?? ''}`);
  useEffect(() => setMost(SOME), [sort, group, find]);
  useEffect(() => {
    const el = more.current;
    if (!el) return undefined;
    const io = new IntersectionObserver(([e]) => e.isIntersecting && setMost((n) => n + SOME), { rootMargin: '600px' });
    io.observe(el);
    return () => io.disconnect();
  }, [most, visible.length, open]);
  const enter = (id: string, from: DOMRect) => {
    grown.current = from;
    down.current = list.current?.scrollTop ?? 0;
    setOpen(id);
  };
  useLayoutEffect(() => {
    if (!shown && list.current && down.current) list.current.scrollTop = down.current;
  }, [shown]);

  const swap = (d: Doc) => setDocs((l) => l?.map((x) => (x.id === d.id ? d : x)) ?? l);
  const run = async (work: () => Promise<void>, text: string) => {
    setBusy(true);
    try {
      await work();
    } catch (e: unknown) {
      wrong(e, text);
    } finally {
      setBusy(false);
    }
  };
  const addPages = (files: File[]) =>
    run(async () => {
      const d = shown;
      const old = instead.current, back = asBack.current;
      instead.current = null;
      asBack.current = false;
      if (!d || !files.length) return;
      const { list, wrong: no } = await takeFiles(old || back ? files.slice(0, 1) : files, old || back ? 1 : 40 - d.pages.length);
      if (no.length) notify([...new Set(no)].join(' '), 'error');
      try {
        for (const p of old ? list.slice(0, 1) : list) swap(await sendPage(d.id, back ? { ...p, side: 'back' } : p, old ?? undefined));
      } finally {
        for (const p of list) URL.revokeObjectURL(p.url);
      }
    }, 'This page could not be added.');
  usePageDrop(
    (dt) => {
      const files = [...dt.files];
      if (!files.length || editing) return;
      if (shown) void addPages(files);
      else setEditing({ doc: null, files });
    },
    (t) => setOver(Boolean(t) && !editing),
    NOT_PAGE
  );

  const jobs: PageJobs = {
    add: (back = false) => ((instead.current = null), (asBack.current = back), file.current?.click()),
    replace: (p) => ((instead.current = p), (asBack.current = false), file.current?.click()),
    arrange: (pages) => void run(async () => swap(await nexusRpc<Doc>('vault_document_arrange', { id: shown!.id, pages })), 'The pages could not be moved.'),
    remove: (page, name) => setDropPage({ page, name }),
    exportOne: (page) => setOut({ doc: shown!, page }),
  };
  const count = (d: Doc) => {
    if (!d.count_id) {
      setTitle(countName(d.facts.category));
      setCounting(d);
      return;
    }
    void run(async () => {
      swap(await nexusRpc<Doc>('vault_document_count', { id: d.id, remove: true }));
      countsChanged();
      notify('The countdown is gone. The document stays.', 'success');
    }, 'The countdown could not be removed.');
  };

  const chip = (id: string, label: string, Icon: LucideIcon | null, n: number, tone?: string) => (
    <button key={id} type="button" aria-pressed={!find && group === id} data-tone={tone} data-group={Icon ? id : undefined} onClick={() => (setFind(''), setGroup(id), setOpen(null))}>
      {Icon && <i><Icon className="w-[16px] h-[16px]" /></i>}<span>{label}</span><em>{n}</em>
    </button>
  );

  return (
    <div className="dc" data-over={over} data-testid="vault-documents">
      {damaged > 0 && <div className="md-notice"><CircleAlert className="w-4 h-4" /><span>{damaged === 1 ? 'One document is' : `${damaged} documents are`} damaged and cannot be opened. Restore a copy to get {damaged === 1 ? 'it' : 'them'} back.</span></div>}
      {!docs ? (
        <div className="vt-work dc-work dc-wait" aria-busy="true" aria-label="Opening the documents" data-testid="doc-waiting"><nav aria-hidden="true">{[0, 1, 2, 3].map((i) => <i key={i} />)}</nav><div className="dc-list" aria-hidden="true"><div className="dc-grid">{[0, 1, 2, 3, 4, 5].map((i) => <div key={i} className="dc-item"><span className="dc-face"><span className="dc-ghost" /></span><i /></div>)}</div></div></div>
      ) : all.length === 0 ? (
        <div className="md-empty">
          <span className="dc-first"><i /><IdCard className="w-10 h-10" strokeWidth={1.3} /></span>
          <h3>{over ? 'Let go anywhere' : 'Keep your documents here'}</h3>
          <p>Identity card, passport, licence: their pictures and their dates, locked with your passwords.</p>
          <GlassButton variant="primary" onClick={() => setEditing({ doc: null, files: [] })} testId="doc-first"><Plus className="w-4 h-4" /> New document</GlassButton>
        </div>
      ) : shown ? (
        <DocumentView
          key={shown.id}
          doc={shown}
          hidden={hidden}
          busy={busy}
          jobs={jobs}
          from={grown.current}
          onBack={() => setOpen(null)}
          onCopy={onCopy}
          onEdit={() => setEditing({ doc: shown, files: [] })}
          onFavorite={() => void run(async () => swap(await nexusRpc<Doc>('vault_document_save', { id: shown.id, facts: { ...shown.facts, favorite: !shown.facts.favorite } })), 'It could not be changed.')}
          onDelete={() => setDrop(shown)}
          onCount={() => count(shown)}
        />
      ) : (
        <div className="vt-work dc-work">
          <nav aria-label="Groups">
            <div className="vt-cards">
              {chip('all', 'All', Files, all.length)}
              {stars > 0 && chip('stars', 'Favourites', Star, stars)}
              {late.length > 0 && chip('late', 'Expiring', CalendarClock, late.length, 'warn')}
            </div>
            <h4>Kinds</h4>
            {kinds.map((k) => chip(`k:${k}`, k, null, all.filter((d) => d.facts.category === k).length))}
            {people.length > 0 && <h4>People</h4>}
            {people.map((p) => chip(`p:${p}`, p, null, all.filter((d) => d.facts.holder === p).length))}
          </nav>
          <div className="dc-list" ref={list}>
            <div className="dc-tools"><label className="nx-field"><Search className="w-4 h-4" /><input type="text" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Search names, numbers, notes" aria-label="Search in the documents" data-testid="doc-search" /></label>
              <Pick value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} aria-label="Order" testId="doc-sort"><option value="person">By person</option><option value="expiry">What expires first</option><option value="name">By name</option></Pick>
            </div>
            {visible.length === 0 && <p className="vt-none">Nothing found.</p>}
            {sections.reduce<{ left: number; out: { name: string; list: Doc[] }[] }>((a, s) => (a.left > 0 && a.out.push({ name: s.name, list: s.list.slice(0, a.left) }), (a.left -= s.list.length), a), { left: most, out: [] }).out.map((s) => (
              <section key={s.name}>
                {s.name && <h4>{!group.startsWith('p:') && <User className="w-3.5 h-3.5" />}{s.name}</h4>}
                <div className="dc-grid">{s.list.map((d) => <Card key={d.id} doc={d} onOpen={(from) => enter(d.id, from)} />)}</div>
              </section>
            ))}
            {visible.length > most && <div ref={more} className="dc-more">{visible.length - most} more</div>}
          </div>
        </div>
      )}
      <input ref={file} type="file" hidden multiple accept={TAKES} data-testid="doc-more-input" onChange={(e) => { const l = [...(e.target.files ?? [])]; e.target.value = ''; void addPages(l); }} />

      <DocumentEditor
        open={editing !== null}
        doc={editing ? editing.doc : kept.current.edit}
        first={editing ? editing.files : kept.current.files}
        startIn={{ category: group.startsWith('k:') ? group.slice(2) : '', holder: group.startsWith('p:') ? group.slice(2) : '' }}
        categories={kinds}
        people={people}
        notify={notify}
        onClose={() => setEditing(null)}
        onSaved={async (id) => {
          await load();
          countsChanged();
          setOpen(id);
        }}
      />
      <ConfirmDialog
        open={drop !== null}
        title={`Delete ${kept.current.drop?.facts.name ?? ''}?`}
        message={`The document and its pictures are gone from the vault.${kept.current.drop?.count_id ? ' Its countdown in NX COUNT goes too.' : ''} Only a copy of the vault can bring it back.`}
        confirmLabel="Delete"
        confirmTestId="doc-delete-yes"
        onCancel={() => setDrop(null)}
        onConfirm={() => {
          const d = drop;
          if (!d) return;
          void run(async () => {
            await nexusRpc('vault_document_delete', { id: d.id });
            setOpen(null);
            await load();
            countsChanged();
          }, 'It could not be deleted.');
        }}
      />
      <ConfirmDialog
        open={dropPage !== null}
        title={`Remove ${kept.current.page}?`}
        message="The picture is gone from the vault. The original file on your computer, if you still have it, is not touched."
        confirmLabel="Remove"
        confirmTestId="doc-page-remove-yes"
        onCancel={() => setDropPage(null)}
        onConfirm={() => dropPage && shown && jobs.arrange(shown.pages.filter((p) => p.id !== dropPage.page.id).map((p) => [p.id, p.side]))}
      />
      <ConfirmDialog
        open={out !== null}
        title={out?.page ? 'Export this page?' : 'Export the pictures?'}
        message="They are written as normal files in the folder “NEXUS Documents” of your downloads. There the vault does not protect them any more: anyone who uses this computer can open them. Delete them when you are done."
        confirmLabel="Export"
        danger={false}
        confirmTestId="doc-export-yes"
        onCancel={() => setOut(null)}
        onConfirm={() => {
          const o = out;
          if (!o) return;
          void run(async () => {
            const r = await nexusRpc<{ files: string[] }>('vault_document_export', { id: o.doc.id, page: o.page });
            notify(`${r.files.length === 1 ? 'One picture is' : `${r.files.length} pictures are`} in “NEXUS Documents”, without protection.`, 'success', { kind: 'warning', title: 'Exported' });
            if (r.files[0]) void revealOutputFile(r.files[0]);
          }, 'It could not be exported.');
        }}
      />
      <GlassModal open={counting !== null} title="Add to NX COUNT" onClose={() => setCounting(null)} maxWidth="max-w-md" testId="doc-count-sheet">
        <form
          className="vt-sheet pd-side"
          onSubmit={(e) => {
            e.preventDefault();
            const d = counting;
            if (!d || !title.trim()) return;
            void run(async () => {
              swap(await nexusRpc<Doc>('vault_document_count', { id: d.id, title: title.trim() }));
              countsChanged();
              setCounting(null);
              notify('It follows the date of the document.', 'success', { kind: 'count', title: 'The countdown is in NX COUNT' });
            }, 'The countdown could not be made.');
          }}
        >
          <p className="vt-found">NX COUNT is outside the vault: it can be read without your password. Only this name and the expiry date go there. No number, no picture, no name of a person.</p>
          <label className="pd-field"><span>Name of the countdown</span><input type="text" required maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} autoComplete="off" data-testid="doc-count-title" /></label>
          <footer><GlassButton variant="ghost" onClick={() => setCounting(null)}>Cancel</GlassButton><GlassButton type="submit" variant="primary" loading={busy} testId="doc-count-yes">Add it</GlassButton></footer>
        </form>
      </GlassModal>
    </div>
  );
};
