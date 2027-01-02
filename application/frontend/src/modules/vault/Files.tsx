/** Private Vault › FILES: pictures, files and folders with a title, a name and a description, all encrypted. */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, File as Plain, FileArchive, FileText, Files as Several, Film, FolderClosed, FolderOpen, Image as ImageIcon, Music, Pencil, Plus, Search, Star, Trash2, X, type LucideIcon } from 'lucide-react';
import '../../styles/vault-files.css';
import { formatBytes, nexusRpc, revealOutputFile } from '../../api/client';
import { ConfirmDialog, GlassButton, GlassModal, SegmentedGlassBar } from '../../components/GlassUI';
import { fileKind } from '../../components/QuickLook';
import { island } from '../../island';
import { filesIn, filesOf, usePageDrop, type Incoming } from '../files/bench';
import { said, type Notify } from '../files/JobList';
import { SafeScene } from './SafeScene';
import { folderOf, isLocked, noAbout, putFile, shortOf, sizeOf, useKeptPicture, type About, type KeptItem, type Thing } from './kept';

const ICON: Record<string, LucideIcon> = { image: ImageIcon, video: Film, audio: Music, pdf: FileText, document: FileText, archive: FileArchive };
const iconOf = (path: string): LucideIcon => ICON[fileKind(path)] ?? Plain;
const faceOf = (t: Thing): LucideIcon => (folderOf(t) ? FolderClosed : t.items.length > 1 ? Several : t.items[0] ? iconOf(t.items[0].path) : Plain);
const kindOf = (t: Thing): 'pictures' | 'files' => (t.items.length > 0 && t.items.every((i) => i.picture) ? 'pictures' : 'files');
const count = (n: number) => `${n.toLocaleString('en-GB')} ${n === 1 ? 'file' : 'files'}`;
const sum = (t: Thing) => (t.items.length ? [t.items.length > 1 && count(t.items.length), formatBytes(sizeOf(t))].filter(Boolean).join(', ') : 'Empty');

const Card: React.FC<{ t: Thing; n: number; onOpen: () => void }> = ({ t, n, onOpen }) => {
  const box = useRef<HTMLButtonElement>(null), [near, setNear] = useState(false);
  useEffect(() => {
    if (!box.current) return undefined;
    const io = new IntersectionObserver(([e]) => setNear(e.isIntersecting), { rootMargin: '300px' });
    io.observe(box.current);
    return () => io.disconnect();
  }, []);
  const { url } = useKeptPicture(t.id, t.items.find((i) => i.picture)?.id, true, near), Icon = faceOf(t);
  return (
    <button ref={box} type="button" className="vf-card" style={{ '--n': n } as React.CSSProperties} onClick={onOpen} data-testid="vf-card">
      <span className="vf-face" data-many={t.items.length > 1 || undefined}>{url ? <img src={url} alt="" draggable={false} /> : <Icon size={38} strokeWidth={1.4} />}</span>
      <strong>{t.about.title}{t.about.favorite && <Star className="w-3.5 h-3.5 fill-current" aria-label="Favourite" />}</strong>
      <small>{[t.about.name, sum(t)].filter(Boolean).join(' · ')}</small>
    </button>
  );
};

/** Words for a new thing or one that is there, and the files that wait to go in. */
const Editor: React.FC<{ open: boolean; thing: Thing | null; first: Incoming[]; notify: Notify; onClose: () => void; onSaved: (t: Thing) => void; onLocked: () => void }> = ({ open, thing, first, notify, onClose, onSaved, onLocked }) => {
  const [a, setA] = useState<About>(noAbout()), [more, setMore] = useState<Incoming[]>([]), [at, setAt] = useState<number | null>(null);
  const files = useRef<HTMLInputElement>(null), folder = useRef<HTMLInputElement>(null), stop = useRef<AbortController | null>(null), made = useRef<string | null>(null);
  const add = (list: Incoming[]) => {
    if (!list.length) return;
    setMore((l) => [...l, ...list]);
    // What it is called is a good beginning for the title, as long as nobody wrote one.
    const top = list[0].rel.includes('/') ? list[0].rel.split('/')[0] : list[0].file.name.replace(/\.[^.]+$/, '');
    setA((x) => (x.title ? x : { ...x, title: top.slice(0, 120) }));
  };
  useEffect(() => {
    if (!open) return;
    setA(thing ? thing.about : noAbout()); setMore([]); setAt(null); made.current = null;
    if (first.length) add(first);
    // Only a new opening fills the form again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, thing?.id]);
  useEffect(() => () => stop.current?.abort(), []);
  const total = more.reduce((n, f) => n + f.file.size, 0), busy = at !== null;
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const c = new AbortController();
    stop.current = c;
    setAt(0);
    let done = 0;
    try {
      let t = await nexusRpc<Thing>('vault_files_save', { id: thing?.id ?? made.current, about: a });
      // If one is refused, trying again goes on with this one instead of making another.
      made.current = t.id;
      for (let i = 0; i < more.length; i += 1) {
        t = await putFile(t.id, more[i], (n) => {
          done += n;
          setAt(total ? done / total : 0);
          // No name here: the island can be seen from every page.
          island.update({ id: 'vault:files', kind: 'vault', title: 'Encrypting', text: more.length > 1 ? `File ${i + 1} of ${more.length}` : formatBytes(total), progress: total ? (done / total) * 100 : 0 });
        }, c.signal);
        setMore((l) => l.filter((f) => f !== more[i]));
      }
      notify('Encrypted, the names too.', 'success', { kind: 'vault', title: thing ? 'Changed' : 'In the vault' });
      onSaved(t); onClose();
    } catch (x) {
      if (isLocked(x)) onLocked();
      else if (!c.signal.aborted) notify(said(x, 'It could not be saved.'), 'error');
    } finally { island.end('vault:files'); stop.current = null; setAt(null); }
  };
  const field = (k: 'title' | 'name', label: string, hint: string, need = false) => (
    <label className="pd-field"><span>{label}</span><input type="text" required={need} maxLength={120} value={a[k]} onChange={(e) => setA({ ...a, [k]: e.target.value })} placeholder={hint} autoComplete="off" data-testid={`vf-${k}`} /></label>
  );
  const pick = (e: React.ChangeEvent<HTMLInputElement>) => { const { list } = filesOf(e.target.files); e.target.value = ''; add(list); };
  return (
    <GlassModal open={open} title={thing ? 'Change it' : 'Put something in the vault'} onClose={onClose} maxWidth="max-w-xl" preventClose={busy} unsaved={more.length > 0 || undefined} testId="vf-editor">
      <form className="vt-form pd-side" onSubmit={(e) => void save(e)}>
        {field('title', 'Title', 'What is it?', true)}
        {field('name', 'Name', 'Whose it is, or what it belongs to')}
        <label className="pd-field" data-wide="true"><span>Description</span><textarea rows={3} maxLength={8000} value={a.note} onChange={(e) => setA({ ...a, note: e.target.value })} data-testid="vf-note" /></label>
        <div className="pd-field" data-wide="true">
          <span>{thing ? 'More files' : 'Files'}{more.length > 0 && <em className="vf-sum">{count(more.length)}, {formatBytes(total)}</em>}</span>
          {more.length > 0 && <ul className="vf-wait">{more.slice(0, 60).map((f, i) => { const I = iconOf(f.rel); return <li key={`${f.rel}${i}`}><I size={16} /><span>{f.rel}</span><small>{formatBytes(f.file.size)}</small><button type="button" className="nx-icon-btn" disabled={busy} aria-label={`Leave ${f.rel} out`} onClick={() => setMore(more.filter((x) => x !== f))}><X size={14} /></button></li>; })}{more.length > 60 && <li><span>And {count(more.length - 60)} more</span></li>}</ul>}
          <div className="vf-pick">
            <GlassButton size="sm" disabled={busy} onClick={() => files.current?.click()}><Plus className="w-4 h-4" /> Pictures or files</GlassButton>
            <GlassButton size="sm" disabled={busy} onClick={() => folder.current?.click()}><FolderOpen className="w-4 h-4" /> A folder</GlassButton>
          </div>
          <input ref={files} type="file" multiple hidden onChange={pick} data-testid="vf-files" />
          <input ref={folder} type="file" multiple hidden webkitdirectory="true" onChange={pick} />
        </div>
        {busy && more.length > 0 && <div className="vf-way" role="progressbar" aria-label="Encrypting" aria-valuenow={Math.round(at * 100)} aria-valuemin={0} aria-valuemax={100}><i style={{ transform: `scaleX(${at})` }} /></div>}
        <footer>
          <GlassButton variant="ghost" onClick={() => (busy ? stop.current?.abort() : onClose())}>{busy ? 'Stop' : 'Cancel'}</GlassButton>
          <GlassButton type="submit" variant="primary" loading={busy} disabled={!thing && !more.length} testId="vf-save">Save</GlassButton>
        </footer>
      </form>
    </GlassModal>
  );
};

/** One thing, open: its picture large, everything in it, and what is written about it. */
const View: React.FC<{ t: Thing; onClose: () => void; open: boolean; onEdit: () => void; onDelete: (i: KeptItem | null) => void; onStar: () => void; onExport: (i: KeptItem | null) => void; busy: boolean }> = ({ t, open, onClose, onEdit, onDelete, onStar, onExport, busy }) => {
  const [pick, setPick] = useState<string | null>(null), item = t.items.find((i) => i.id === pick) ?? t.items.find((i) => i.picture) ?? t.items[0];
  const pictures = t.items.filter((i) => i.picture), n = item ? pictures.indexOf(item) : -1;
  const { url, wrong } = useKeptPicture(t.id, item?.picture ? item.id : undefined, false, open);
  const go = (by: number) => pictures.length > 1 && setPick(pictures[(n + by + pictures.length) % pictures.length].id);
  const Icon = item ? iconOf(item.path) : Plain;
  return (
    <GlassModal open={open} title={t.about.title} subtitle={[t.about.name, sum(t)].filter(Boolean).join(' · ')} onClose={onClose} maxWidth="max-w-4xl" testId="vf-view" unsaved={false}>
      <div className="vf-view" onKeyDown={(e) => { if (e.key === 'ArrowRight') go(1); else if (e.key === 'ArrowLeft') go(-1); }}>
        <div className="vf-stage">
          {url ? <img src={url} alt={shortOf(item.path)} /> : <span><Icon size={54} strokeWidth={1.2} />{item ? (wrong ? 'This picture could not be opened' : item.picture ? 'Opening' : shortOf(item.path)) : 'There is no file in it'}</span>}
          {n >= 0 && pictures.length > 1 && <><button type="button" className="vf-go" data-way="back" aria-label="Picture before" onClick={() => go(-1)}><ChevronLeft size={20} /></button><button type="button" className="vf-go" aria-label="Next picture" onClick={() => go(1)}><ChevronRight size={20} /></button></>}
        </div>
        <div className="vf-side">
          {t.about.note && <p className="vf-note">{t.about.note}</p>}
          <ul className="vf-items">
            {t.items.map((i) => { const I = iconOf(i.path); return (
              <li key={i.id} data-on={i === item || undefined}>
                <button type="button" aria-current={i === item || undefined} title={i.path} onClick={() => setPick(i.id)}><I size={17} /><span><b>{shortOf(i.path)}</b><small>{formatBytes(i.bytes)}{i.path.includes('/') ? ` · ${i.path.slice(0, i.path.lastIndexOf('/'))}` : ''}</small></span></button>
                <button type="button" className="nx-icon-btn" disabled={busy} aria-label={`Save ${shortOf(i.path)} on the disk`} title="Save on the disk" onClick={() => onExport(i)}><Download size={15} /></button>
                {t.items.length > 1 && <button type="button" className="nx-icon-btn" aria-label={`Delete ${shortOf(i.path)}`} title="Delete" onClick={() => onDelete(i)}><Trash2 size={15} /></button>}
              </li>
            ); })}
          </ul>
          <div className="vf-do">
            <GlassButton size="sm" variant="primary" disabled={!t.items.length} loading={busy} onClick={() => onExport(null)} testId="vf-export"><Download className="w-4 h-4" /> Save on the disk</GlassButton>
            <GlassButton size="sm" onClick={onEdit} testId="vf-edit"><Pencil className="w-4 h-4" /> Change or add</GlassButton>
            <button type="button" className="nx-icon-btn" aria-pressed={t.about.favorite} aria-label="Favourite" title="Favourite" onClick={onStar}><Star size={17} className={t.about.favorite ? 'fill-current' : ''} /></button>
            <button type="button" className="nx-icon-btn" aria-label="Delete all of it" title="Delete all of it" data-testid="vf-delete" onClick={() => onDelete(null)}><Trash2 size={17} /></button>
          </div>
          <small className="vf-open">What you save on the disk is no longer encrypted there.</small>
        </div>
      </div>
    </GlassModal>
  );
};

type Show = 'all' | 'pictures' | 'files';
export const KeptFiles: React.FC<{ notify: Notify; adding: number; onLocked: () => void }> = ({ notify, adding, onLocked }) => {
  const [all, setAll] = useState<Thing[] | null>(null), [lost, setLost] = useState(0), [find, setFind] = useState(''), [show, setShow] = useState<Show>('all');
  const [openId, setOpenId] = useState<string | null>(null), [edit, setEdit] = useState<{ thing: Thing | null; first: Incoming[] } | null>(null), [drop, setDrop] = useState<{ t: Thing; i: KeptItem | null } | null>(null);
  const [over, setOver] = useState(false), [busy, setBusy] = useState(false), lastEdit = useRef(edit), lastDrop = useRef(drop), lastOpen = useRef<Thing | null>(null);
  if (edit) lastEdit.current = edit;
  if (drop) lastDrop.current = drop;
  const bad = useCallback((e: unknown, other: string) => { if (isLocked(e)) onLocked(); else notify(said(e, other), 'error'); }, [notify, onLocked]);
  useEffect(() => {
    let on = true;
    nexusRpc<{ things: Thing[]; damaged: number }>('vault_files_list').then((r) => { if (on) { setAll(r.things); setLost(r.damaged); } }).catch((e) => on && bad(e, 'The files could not be read.'));
    return () => { on = false; };
  }, [bad]);
  const begun = useRef(adding);
  useEffect(() => { if (adding !== begun.current) { begun.current = adding; setEdit({ thing: null, first: [] }); } }, [adding]);
  usePageDrop((dt) => void filesIn(dt).then(({ list }) => { if (!edit && list.length) setEdit({ thing: null, first: list }); }), (x) => setOver(x !== null));
  const keep = (t: Thing) => setAll((l) => (l?.some((x) => x.id === t.id) ? l.map((x) => (x.id === t.id ? t : x)) : [t, ...(l ?? [])]));
  const seen = useMemo(() => {
    const q = find.trim().toLowerCase();
    return (all ?? []).filter((t) => (show === 'all' || kindOf(t) === show) && (!q || [t.about.title, t.about.name, t.about.note, ...t.items.map((i) => i.path)].join(' ').toLowerCase().includes(q)));
  }, [all, find, show]);
  const open = all?.find((t) => t.id === openId) ?? null;
  if (open) lastOpen.current = open;
  const shown = open ?? lastOpen.current;
  const take = async (t: Thing, i: KeptItem | null) => {
    setBusy(true);
    try {
      const r = await nexusRpc<{ path: string }>('vault_files_export', { id: t.id, item: i?.id ?? null });
      notify('Saved on the disk, no longer encrypted there', 'success', { kind: 'done', title: i ? shortOf(i.path) : t.about.title, open: () => void revealOutputFile(r.path) });
    } catch (e) { bad(e, 'It could not be saved.'); } finally { setBusy(false); }
  };
  if (!all) return <div className="md-empty"><p>One moment.</p></div>;
  return (
    <div className="vf" data-over={over || undefined} data-testid="vault-files">
      {lost > 0 && <div className="md-notice"><span>{lost === 1 ? 'One thing is' : `${lost} things are`} damaged and cannot be opened. Restore a copy to get {lost === 1 ? 'it' : 'them'} back.</span></div>}
      {all.length === 0 ? (
        <div className="md-empty">
          <SafeScene />
          <h3>{over ? 'Let go anywhere' : 'Pictures, files and folders, locked away'}</h3>
          <p>Each with a title, a name and a description. Only who has the password of the vault can see that they exist, or open them.</p>
          <GlassButton variant="primary" onClick={() => setEdit({ thing: null, first: [] })} testId="vf-first"><Plus className="w-4 h-4" /> Add the first</GlassButton>
        </div>
      ) : (
        <>
          <div className="vf-bar">
            <label className="nx-field"><Search className="w-4 h-4" /><input type="text" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Search" aria-label="Search the files of the vault" data-testid="vf-search" /></label>
            <SegmentedGlassBar<Show> layoutId="vault-files-show" size="sm" ariaLabel="What to show" value={show} onChange={setShow} options={[{ id: 'all', label: 'All' }, { id: 'pictures', label: 'Pictures' }, { id: 'files', label: 'Files' }]} />
          </div>
          <div className="vf-grid">{seen.map((t, i) => <Card key={t.id} t={t} n={Math.min(i, 14)} onOpen={() => setOpenId(t.id)} />)}</div>
          {seen.length === 0 && <p className="vt-none">Nothing found.</p>}
        </>
      )}
      {shown && <View key={shown.id} t={shown} open={open !== null && edit === null} busy={busy} onClose={() => setOpenId(null)} onEdit={() => setEdit({ thing: shown, first: [] })} onExport={(i) => void take(shown, i)} onDelete={(i) => setDrop({ t: shown, i })}
        onStar={() => void nexusRpc<Thing>('vault_files_save', { id: shown.id, about: { ...shown.about, favorite: !shown.about.favorite } }).then(keep).catch((e) => bad(e, 'It could not be changed.'))} />}
      <Editor open={edit !== null} thing={(edit ?? lastEdit.current)?.thing ?? null} first={edit?.first ?? []} notify={notify} onClose={() => { setEdit(null); void nexusRpc<{ things: Thing[] }>('vault_files_list').then((r) => setAll(r.things)).catch((e) => bad(e, 'The files could not be read.')); }} onSaved={keep} onLocked={onLocked} />
      <ConfirmDialog
        open={drop !== null}
        title={`Delete ${lastDrop.current ? (lastDrop.current.i ? shortOf(lastDrop.current.i.path) : lastDrop.current.t.about.title) : ''}?`}
        message={lastDrop.current?.i || (lastDrop.current?.t.items.length ?? 0) < 2 ? 'It is gone for good. Only a copy of the vault can bring it back.' : `All ${lastDrop.current?.t.items.length} files in it are gone for good. Only a copy of the vault can bring them back.`}
        confirmLabel="Delete"
        confirmTestId="vf-delete-yes"
        onCancel={() => setDrop(null)}
        onConfirm={() => {
          const d = drop;
          setDrop(null);
          if (d) void nexusRpc<{ thing: Thing | null }>('vault_files_delete', { id: d.t.id, item: d.i?.id ?? null }).then((r) => { if (r.thing) keep(r.thing); else { setOpenId(null); setAll((l) => l!.filter((x) => x.id !== d.t.id)); } }).catch((e) => bad(e, 'It could not be deleted.'));
        }}
      />
    </div>
  );
};
