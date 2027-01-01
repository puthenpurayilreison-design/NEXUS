/** Private Vault page: the closed gate, then the passwords (groups, list, detail) the DOCUMENTS or the files. Parts in modules/vault/. */
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { PageTitle } from '../components/PageHead';
import { AnimatePresence, motion } from 'framer-motion';
import { ArchiveRestore, CircleAlert, Clock, Copy, Download, ExternalLink, FileUp, FolderPlus, KeyRound, LifeBuoy, Lock, LockKeyhole, Pencil, Plus, QrCode, Search, ShieldCheck, Star, Trash2, UserRound, type LucideIcon } from 'lucide-react';
import type { AppSettings, VaultItem, VaultStatus } from '../types/nexus';
import '../styles/vault-codes.css';
import { nexusRpc, openExternalUrl } from '../api/client';
import { ActionMenu, PointMenu, type MenuAction } from '../components/ActionMenu';
import { Win } from '../components/Win';
import { ConfirmDialog, GlassButton, SegmentedGlassBar } from '../components/GlassUI';
import { useHandoff } from '../utils/handoff';
import { isMotionDisabled } from '../utils/motion';
import { said, type Notify } from './files/JobList';
import { Checkup, whyOf } from './vault/Checkup';
import { BringKeys, CodeFace, useCodes } from './vault/Codes';
import { Avatar, Detail } from './vault/Detail';
import { Editor } from './vault/Editor';
import { Documents } from './vault/Documents';
import { KeptFiles } from './vault/Files';
import { dialPlace, Doors, type DialPlace } from './vault/Doors';
import { Gate } from './vault/Gate';
import { KeySheet, Sheets, type Sheet } from './vault/Sheets';
import { has, healthOf, linkOf, toChange, whoOf, type Trouble } from './vault/model';

interface Props {
  settings: AppSettings;
  initialStatus?: VaultStatus | null;
  /** `then`: what is needed next, offered in the message. */
  onCopySensitive: (text: string, label: string, then?: { label: string; run: () => void }) => void;
  onVaultStateChanged: () => void;
  notify: Notify;
}

/** 'all', 'starred', 'codes', 'check', or "c:" and "f:" with a category or a folder. */
type Group = string;

/** The heading an entry stands under in a long list. */
const letterOf = (i: VaultItem) => { const c = (i.data.title.trim()[0] ?? '#').normalize('NFD')[0].toUpperCase(); return /\p{L}/u.test(c) ? c : '#'; };

export const PrivateVault: React.FC<Props> = ({ settings, initialStatus = null, onCopySensitive, onVaultStateChanged, notify }) => {
  const [status, setStatus] = useState<VaultStatus | null>(initialStatus);
  const [items, setItems] = useState<VaultItem[]>([]);
  const [lost, setLost] = useState<string | null>(null);
  const [group, setGroup] = useState<Group>('all');
  const [find, setFind] = useState('');
  const [pick, setPick] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ item: VaultItem | null } | null>(null);
  const lastEditing = useRef<VaultItem | null>(null);
  if (editing) lastEditing.current = editing.item;
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [issued, setIssued] = useState<string | null>(null);
  const [drop, setDrop] = useState<VaultItem | null>(null);
  const lastDrop = useRef<VaultItem | null>(null);
  if (drop) lastDrop.current = drop;
  const root = useRef<HTMLDivElement>(null);
  const still = isMotionDisabled();
  const open = Boolean(status?.unlocked);
  // The door is seen opening only when it was closed in front of you.
  const [doors, setDoors] = useState<{ way: 'open' | 'shut'; from: DialPlace | null } | null>(null);
  // It is seen closing whenever it locks, by hand or by itself. What was in it has gone before.
  const wasOpen = useRef(open);
  useLayoutEffect(() => {
    if (wasOpen.current && !open && !isMotionDisabled()) setDoors({ way: 'shut', from: null });
    wasOpen.current = open;
  }, [open]);
  const [part, setPart] = useState<'passwords' | 'documents' | 'files'>('passwords');
  const [adding, setAdding] = useState(0);
  // A copy that was restored may have brought documents: they are read again.
  const [round, setRound] = useState(0);
  const [showDoc, setShowDoc] = useState<string | null>(null);
  useHandoff('vault', (h) => {
    if (!h.intent?.startsWith('show:')) return;
    setPart('documents');
    setShowDoc(h.intent.slice(5));
    setRound((n) => n + 1);
  });

  /** The reading that counts: one that was under way when it locked brings nothing back into memory. */
  const turn = useRef(0);
  const refresh = useCallback(async () => {
    const mine = (turn.current += 1);
    try {
      let now = await nexusRpc<VaultStatus>('vault_status'), list: VaultItem[] = [];
      if (now.unlocked) {
        list = await nexusRpc<VaultItem[]>('vault_list_items', {});
        now = await nexusRpc<VaultStatus>('vault_status');
      }
      if (mine !== turn.current) return;
      setItems(now.unlocked ? list : []);
      setStatus(now);
      setLost(null);
    } catch (e: unknown) {
      if (mine === turn.current) setLost(said(e, 'The vault does not answer.'));
    }
  }, []);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  useEffect(() => {
    if (status) return undefined;
    const t = window.setInterval(() => void refresh(), 2000);
    return () => window.clearInterval(t);
  }, [status, refresh]);

  // Everything readable goes away with the lock, open windows included.
  const wipe = useCallback(() => {
    turn.current += 1;
    setItems([]);
    setEditing(null);
    setSheet(null);
    setDrop(null);
    setPick(null);
    setFind('');
    setBring(false);
    setMenu(null);
  }, []);
  useEffect(() => {
    if (!open) return undefined;
    const look = async () => {
      // Also while the window is hidden: when it comes back, nothing that was locked meanwhile is seen, not even for a moment.
      try {
        const now = await nexusRpc<VaultStatus>('vault_status');
        if (now.unlocked) return;
        wipe();
        setStatus(now);
        onVaultStateChanged();
        notify('Nothing in it can be read now.', 'info', { kind: 'vault', title: 'The vault locked itself' });
      } catch {
        // The next look will tell.
      }
    };
    const t = window.setInterval(() => void look(), 2000);
    const seen = () => void look();
    document.addEventListener('visibilitychange', seen);
    return () => {
      window.clearInterval(t);
      document.removeEventListener('visibilitychange', seen);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, wipe]);
  // Typing, clicking and scrolling here counts as use, also in the windows on top.
  useEffect(() => {
    if (!open) return undefined;
    let last = Date.now();
    const used = () => {
      if (Date.now() - last < 20_000) return;
      last = Date.now();
      void nexusRpc('vault_touch').catch(() => undefined);
    };
    const signs = ['keydown', 'pointerdown', 'wheel', 'scroll', 'input'] as const;
    for (const s of signs) window.addEventListener(s, used, { capture: true, passive: true });
    return () => signs.forEach((s) => window.removeEventListener(s, used, true));
  }, [open]);

  const health = useMemo(() => healthOf(items), [items]);
  const check = useMemo(() => items.filter((i) => toChange(i.id, health)), [items, health]);
  /** In the check-up: only one kind of trouble. */
  const [show, setShow] = useState<Trouble | null>(null);
  const [bring, setBring] = useState(false), [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const keys = useMemo(() => items.filter((i) => i.data.otp), [items]);
  const codes = useCodes(open && part === 'passwords' && keys.length > 0, keys);
  const visible = useMemo(() => {
    const q = find.trim().toLowerCase();
    return items
      .filter((i) =>
        q
          ? [i.data.title, i.data.username, i.data.email, i.data.url, i.data.notes, i.category, i.folder, ...i.tags].join(' ').toLowerCase().includes(q)
          : group === 'all' || (group === 'starred' ? i.favorite : group === 'codes' ? Boolean(i.data.otp) : group === 'check' ? (show ? has(i.id, show, health) : check.includes(i)) : group.startsWith('c:') ? i.category === group.slice(2) : i.folder === group.slice(2))
      )
      .sort((a, b) => a.data.title.localeCompare(b.data.title, undefined, { sensitivity: 'base', numeric: true }));
  }, [items, find, group, check, show, health]);
  const chosen = items.find((i) => i.id === pick) ?? null;

  const groups = useMemo(() => {
    const count = (f: (i: VaultItem) => boolean) => items.filter(f).length;
    const main: { id: Group; label: string; icon: LucideIcon; n: number; tone?: string }[] = [{ id: 'all', label: 'All', icon: KeyRound, n: items.length }];
    if (items.some((i) => i.favorite)) main.push({ id: 'starred', label: 'Favourites', icon: Star, n: count((i) => i.favorite) });
    if (keys.length) main.push({ id: 'codes', label: '2FA codes', icon: Clock, n: keys.length });
    if (health.all) main.push({ id: 'check', label: 'Check-up', icon: ShieldCheck, n: check.length, tone: check.length ? 'warn' : undefined });
    const known = status?.categories ?? [];
    const cats = [...new Set([...known, ...items.map((i) => i.category)])].map((c) => ({ id: `c:${c}`, label: c, n: count((i) => i.category === c) }));
    const own = new Set(known.slice(7));
    const folders = [...new Set(items.map((i) => i.folder))].filter((f) => f !== 'General').map((f) => ({ id: `f:${f}`, label: f, n: count((i) => i.folder === f) }));
    return { main, cats: cats.filter((c) => c.n > 0 || own.has(c.label)), folders };
  }, [items, check, keys, health, status]);
  useEffect(() => {
    if (![...groups.main, ...groups.cats, ...groups.folders].some((g) => g.id === group)) setGroup('all');
  }, [groups, group]);

  const lock = async () => {
    // First out of sight, with everything that is open in it; then the engine is told. A slow engine kept it on the screen.
    wipe();
    setStatus((s) => (s ? { ...s, unlocked: false } : s));
    try {
      await nexusRpc('vault_lock');
      await refresh();
      onVaultStateChanged();
    } catch (e: unknown) {
      await refresh();
      notify(said(e, 'The vault could not be locked.'), 'error');
    }
  };
  /** The vault had locked itself while a document was open. */
  const locked = async () => {
    wipe();
    setStatus((s) => (s ? { ...s, unlocked: false } : s));
    await refresh();
    onVaultStateChanged();
  };
  const star = async (i: VaultItem) => {
    try {
      await nexusRpc('vault_upsert_item', { id: i.id, category: i.category, folder: i.folder, favorite: !i.favorite, tags: i.tags, data: i.data });
      await refresh();
    } catch (e: unknown) {
      notify(said(e, 'It could not be changed.'), 'error');
    }
  };
  const copyCode = useCallback((i: VaultItem) => { const c = codes.get(i.id); if (c) onCopySensitive(c.code, 'Code'); }, [codes, onCopySensitive]);
  const latest = useRef(copyCode);
  latest.current = copyCode;
  /** After the password most sites ask for the code: it is offered at once, and is the one that counts when it is pressed. */
  const copyPassword = useCallback((i: VaultItem) => onCopySensitive(i.data.password, i.data.credential_type === 'access_key' ? 'Key' : 'Password', i.data.otp ? { label: 'Copy the code', run: () => latest.current(i) } : undefined), [onCopySensitive]);
  const userOf = (i: VaultItem) => i.data.username || i.data.email;
  const site = (i: VaultItem) => linkOf(i.data.url);
  // One letter for what is done most, with the entry that is open.
  useEffect(() => {
    if (!open || part !== 'passwords') return undefined;
    const key = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (e.ctrlKey || e.metaKey || e.altKey || el.closest('input, textarea, select, [contenteditable]') || document.querySelector('[role="dialog"], [role="menu"]')) return;
      const k = e.key.toLowerCase();
      if (k === 'n') setEditing({ item: null });
      else if (k === '/') root.current?.querySelector<HTMLInputElement>('[data-testid="vault-search"]')?.focus();
      else if (!chosen) return;
      else if (k === 'c' && chosen.data.password) copyPassword(chosen);
      else if (k === 'u' && userOf(chosen)) onCopySensitive(userOf(chosen), 'User name');
      else if (k === 'k' && chosen.data.otp) copyCode(chosen);
      else if (k === 'o' && site(chosen)) openExternalUrl(site(chosen)!);
      else if (k === 'e') setEditing({ item: chosen });
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [open, part, chosen, copyPassword, copyCode, onCopySensitive]);
  const actions: MenuAction[] = !chosen ? [] : [
    ...(chosen.data.password ? [{ id: 'password', label: chosen.data.credential_type === 'access_key' ? 'Copy the key' : 'Copy the password', icon: KeyRound, run: () => copyPassword(chosen) }] : []),
    ...(userOf(chosen) ? [{ id: 'user', label: 'Copy the user name', icon: UserRound, run: () => onCopySensitive(userOf(chosen), 'User name') }] : []),
    ...(chosen.data.otp ? [{ id: 'code', label: 'Copy the code', icon: Clock, run: () => copyCode(chosen) }] : []),
    ...(site(chosen) ? [{ id: 'open', label: 'Open the website', icon: ExternalLink, run: () => openExternalUrl(site(chosen)!) }] : []),
    { id: 'edit', label: 'Edit', icon: Pencil, apart: true, run: () => setEditing({ item: chosen }) },
    { id: 'star', label: chosen.favorite ? 'Not a favourite any more' : 'Favourite', icon: Star, run: () => void star(chosen) },
    { id: 'delete', label: 'Delete', icon: Trash2, danger: true, apart: true, run: () => setDrop(chosen) },
  ];
  const step = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const at = visible.findIndex((i) => i.id === pick);
    const next = visible[Math.max(0, Math.min(visible.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)))];
    if (!next) return;
    e.preventDefault();
    setPick(next.id);
    root.current?.querySelector<HTMLElement>(`[data-entry="${next.id}"]`)?.scrollIntoView({ block: 'nearest' });
  };

  if (!status) {
    return (
      <div className="nx-card md-empty" data-testid="vault-connection-panel">
        <LockKeyhole className="w-9 h-9" strokeWidth={1.5} />
        <h3>{lost ? 'The vault does not answer' : 'Looking for your vault'}</h3>
        <p>{lost ?? 'One moment.'}</p>
        {lost && (
          <GlassButton variant="primary" onClick={() => void refresh()}>
            Try again
          </GlassButton>
        )}
      </div>
    );
  }

  const chip = (g: { id: Group; label: string; n: number; icon?: LucideIcon; tone?: string }) => (
    <button key={g.id} type="button" aria-pressed={!find && group === g.id} data-tone={g.tone} data-group={g.icon ? g.id : undefined} onClick={() => (setFind(''), setShow(null), setGroup(g.id))}>
      {g.icon && <i><g.icon className="w-[16px] h-[16px]" /></i>}
      <span>{g.label}</span>
      <em>{g.n}</em>
    </button>
  );

  return (
    <div className="vt" ref={root}>
      <KeySheet issued={issued} onCopy={onCopySensitive} onDone={() => setIssued(null)} />
      <Sheets sheet={sheet} notify={notify} onClose={() => setSheet(null)} onKey={setIssued} onChanged={async () => { await refresh(); setRound((n) => n + 1); }} />
      {doors && doors.way === (open ? 'open' : 'shut') && <Doors key={doors.way} way={doors.way} from={doors.from} onGone={() => setDoors(null)} />}
      {!open ? (
        <Gate
          status={status}
          onKey={setIssued}
          onOpened={async () => {
            // A new vault shows its recovery key first: no door in front of that.
            if (!still && status.initialized) setDoors({ way: 'open', from: dialPlace() });
            await refresh();
            onVaultStateChanged();
          }}
        />
      ) : (
        <motion.div className="vt-open" data-coming={doors?.way === 'open' || undefined} data-testid="vault-unlocked-workspace" initial={still ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: still ? 0 : 0.16 }}>
          <Win
            left={<div><PageTitle id="vault" /><p>Locks itself after {status.auto_lock_minutes} {status.auto_lock_minutes === 1 ? 'minute' : 'minutes'} without use</p></div>}
            middle={
              <SegmentedGlassBar<'passwords' | 'documents' | 'files'>
                layoutId="vault-part"
                size="sm"
                ariaLabel="Part of the vault"
                value={part}
                onChange={(p) => (setShowDoc(null), setPart(p))}
                options={[{ id: 'passwords', label: 'Passwords', testId: 'vault-part-passwords' }, { id: 'documents', label: 'DOCUMENTS', testId: 'vault-part-documents' }, { id: 'files', label: 'Files', testId: 'vault-part-files' }]}
              />
            }
            right={
              <>
                {part === 'documents'
                  ? <button type="button" className="nx-win-do" aria-label="New document" data-testid="doc-new" onClick={() => setAdding((n) => n + 1)}><Plus size={16} /> <span>New document</span></button>
                  : part === 'files' ? <button type="button" className="nx-win-do" aria-label="Add files" data-testid="vf-new" onClick={() => setAdding((n) => n + 1)}><Plus size={16} /> <span>Add files</span></button>
                  : <button type="button" className="nx-win-do" aria-label="New entry" data-testid="vault-new-item-btn" onClick={() => setEditing({ item: null })}><Plus size={16} /> <span>New entry</span></button>}
                <button type="button" className="nx-win-do" data-quiet="true" aria-label="Lock" data-testid="vault-lock-btn" onClick={() => void lock()}><Lock size={15} /> <span>Lock</span></button>
                <ActionMenu
                  label="More for the vault"
                  testId="vault-more"
                  actions={[
                    { id: 'import', label: 'Import passwords', icon: FileUp, run: () => setSheet('import') },
                    { id: 'keys', label: 'Bring 2FA keys', icon: QrCode, run: () => { setPart('passwords'); setBring(true); } },
                    { id: 'copy', label: 'Save a copy', icon: Download, run: () => setSheet('copy') },
                    { id: 'restore', label: 'Restore a copy', icon: ArchiveRestore, run: () => setSheet('restore') },
                    { id: 'category', label: 'New category', icon: FolderPlus, run: () => setSheet('category') },
                    { id: 'password', label: 'Change the password', icon: KeyRound, apart: true, run: () => setSheet('password') },
                    { id: 'key', label: 'New recovery key', icon: LifeBuoy, run: () => setSheet('key') },
                  ]}
                />
              </>
            }
          >
          {(status.damaged_count ?? 0) > 0 && (
            <div className="md-notice">
              <CircleAlert className="w-4 h-4" />
              <span>
                {status.damaged_count === 1 ? 'One entry is' : `${status.damaged_count} entries are`} damaged and cannot be opened. Restore a copy to get {status.damaged_count === 1 ? 'it' : 'them'} back.
              </span>
              <GlassButton size="sm" onClick={() => setSheet('restore')}>
                Restore a copy
              </GlassButton>
            </div>
          )}

          {part === 'documents' ? (
            <Documents key={round} hidden={settings.redact_previews} notify={notify} adding={adding} onCopy={onCopySensitive} onLocked={() => void locked()} first={showDoc} />
          ) : part === 'files' ? (
            <KeptFiles key={round} notify={notify} adding={adding} onLocked={() => void locked()} />
          ) : items.length === 0 ? (
            <div className="md-empty">
              <KeyRound className="w-9 h-9" strokeWidth={1.5} />
              <h3>Your vault is open and empty</h3>
              <p>Write your first entry, or bring the passwords your browser has saved.</p>
              <div className="flex flex-wrap justify-center gap-2">
                <GlassButton variant="primary" onClick={() => setEditing({ item: null })}>
                  <Plus className="w-4 h-4" /> New entry
                </GlassButton>
                <GlassButton onClick={() => setSheet('import')}>
                  <FileUp className="w-4 h-4" /> Import passwords
                </GlassButton>
              </div>
            </div>
          ) : (
            <div className="vt-work" data-picked={chosen !== null}>
              <nav aria-label="Groups">
                <div className="vt-cards">{groups.main.map(chip)}</div>
                {groups.cats.length > 0 && <h4>Categories</h4>}
                {groups.cats.map(chip)}
                {groups.folders.length > 0 && <h4>Folders</h4>}
                {groups.folders.map(chip)}
              </nav>
              <div className="vt-list" onKeyDown={step}>
                <label className="nx-field">
                  <Search className="w-4 h-4" />
                  <input type="text" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Search everything" aria-label="Search in the vault" data-testid="vault-search" />
                </label>
                {group === 'check' && !find && <Checkup health={health} show={show} onShow={setShow} notify={notify} onChanged={refresh} />}
                <ul>
                  {visible.map((i, n) => (
                    <li key={i.id} data-code={(group === 'codes' && !find) || undefined}>
                      {visible.length > 7 && letterOf(i) !== (n ? letterOf(visible[n - 1]) : '') && <h5>{letterOf(i)}</h5>}
                      <button type="button" data-entry={i.id} data-testid="vault-item" aria-pressed={pick === i.id} onClick={() => setPick(i.id)} onContextMenu={(e) => { e.preventDefault(); setPick(i.id); setMenu({ x: e.clientX, y: e.clientY }); }}>
                        <Avatar item={i} />
                        <span>
                          <strong>{i.data.title}</strong>
                          <small>{(group === 'check' && !find && whyOf(i, health, show)) || whoOf(i)}</small>
                        </span>
                        {group !== 'codes' && toChange(i.id, health) && <CircleAlert className="w-4 h-4 vt-warn" aria-label="Change this password" />}
                        {group === 'codes' && !find && codes.has(i.id) && <CodeFace live={codes.get(i.id)!} />}
                      </button>
                      {group === 'codes' && !find && codes.has(i.id) && <button type="button" className="nx-icon-btn vk-copy" aria-label={`Copy the code of ${i.data.title}`} title="Copy" data-testid="vault-row-copy-code" onClick={() => copyCode(i)}><Copy className="w-4 h-4" /></button>}
                    </li>
                  ))}
                </ul>
                {visible.length === 0 && <p className="vt-none">{find ? 'Nothing found.' : 'Nothing here yet.'}</p>}
              </div>
              <div className="vt-side">
                <AnimatePresence mode="wait" initial={false}>
                  {chosen ? (
                    <motion.div key={chosen.id} initial={still ? false : { opacity: 0, x: 10 }} animate={{ opacity: 1, x: 0 }} exit={still ? undefined : { opacity: 0, pointerEvents: 'none' }} transition={{ duration: still ? 0 : 0.14 }}>
                      <Detail
                        item={chosen}
                        health={health}
                        hidden={settings.redact_previews}
                        code={codes.get(chosen.id)}
                        onBack={() => setPick(null)}
                        onCopy={(text, label) => onCopySensitive(text, label)}
                        onCopyPassword={() => copyPassword(chosen)}
                        onEdit={() => setEditing({ item: chosen })}
                        onFavorite={() => void star(chosen)}
                        onDelete={() => setDrop(chosen)}
                      />
                    </motion.div>
                  ) : (
                    <motion.p key="none" className="vt-none" initial={still ? false : { opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.08 } }}>
                      {check.length > 0 && group !== 'check'
                        ? `${check.length === 1 ? 'One password should' : `${check.length} passwords should`} be changed. The check-up says why.`
                        : 'Choose an entry to see it.'}
                    </motion.p>
                  )}
                </AnimatePresence>
              </div>
            </div>
          )}
          </Win>

          <PointMenu at={chosen && part === 'passwords' ? menu : null} label={chosen?.data.title ?? 'Entry'} actions={actions} onClose={() => setMenu(null)} testId="vault-row-menu" />
          <BringKeys open={bring} items={items} notify={notify} onClose={() => setBring(false)} onDone={refresh} />
          <Editor
            open={editing !== null}
            item={editing ? editing.item : lastEditing.current}
            categories={status.categories}
            folders={status.folders}
            startIn={{ category: group.startsWith('c:') ? group.slice(2) : 'Website Logins', folder: group.startsWith('f:') ? group.slice(2) : 'General' }}
            notify={notify}
            onClose={() => setEditing(null)}
            onSaved={async (id) => {
              await refresh();
              setPick(id);
              onVaultStateChanged();
            }}
          />
          <ConfirmDialog
            open={drop !== null}
            title={`Delete ${lastDrop.current?.data.title ?? ''}?`}
            message="It is gone for good. Only a copy of the vault can bring it back."
            confirmLabel="Delete"
            danger
            onCancel={() => setDrop(null)}
            onConfirm={() => {
              const i = drop;
              setDrop(null);
              if (!i) return;
              void nexusRpc('vault_delete_item', { id: i.id })
                .then(async () => {
                  setPick(null);
                  await refresh();
                  onVaultStateChanged();
                })
                .catch((e: unknown) => notify(said(e, 'It could not be deleted.'), 'error'));
            }}
          />
        </motion.div>
      )}
    </div>
  );
};
