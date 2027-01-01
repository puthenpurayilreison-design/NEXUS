import React, { useLayoutEffect, useRef, useState } from 'react';
import { Eye, EyeOff, Sparkles } from 'lucide-react';
import type { GeneratedPassword, VaultItem } from '../../types/nexus';
import { nexusRpc } from '../../api/client';
import { GlassButton, GlassModal, SegmentedGlassBar } from '../../components/GlassUI';
import { NexusSlider } from '../../components/NexusSlider';
import { said, type Notify } from '../files/JobList';
import { KeyField } from './Codes';
import { StrengthBar } from './Dial';
import { strengthOf, type Kind } from './model';
import { LANG } from '../../utils/lang';

interface Draft {
  kind: Kind;
  category: string;
  folder: string;
  favorite: boolean;
  tags: string;
  title: string;
  username: string;
  email: string;
  password: string;
  url: string;
  notes: string;
  otp: string;
}
const KINDS: { id: string; kind: Kind; label: string; title: string }[] = [
  { id: 'generic', kind: '', label: 'Login', title: 'User name, mail and password' },
  { id: 'email', kind: 'email_password', label: 'Mail', title: 'Mail address and password' },
  { id: 'code', kind: 'code_password', label: 'Code', title: 'A code or PIN and a password' },
  { id: 'key', kind: 'access_key', label: 'Key', title: 'One key, such as a licence' },
];
const SETS = [
  { id: 'uppercase', label: 'A to Z' },
  { id: 'digits', label: '0 to 9' },
  { id: 'symbols', label: 'Signs' },
] as const;

/** Makes a new entry or changes one. The password maker sits under its field. */
export const Editor: React.FC<{
  open: boolean;
  item: VaultItem | null;
  categories: string[];
  folders: string[];
  startIn: { category: string; folder: string };
  notify: Notify;
  onClose: () => void;
  onSaved: (id: string) => Promise<void>;
}> = ({ open, item, categories, folders, startIn, notify, onClose, onSaved }) => {
  const [d, setD] = useState<Draft | null>(null);
  const [shown, setShown] = useState(false);
  const [making, setMaking] = useState(false);
  const [length, setLength] = useState(20);
  const [sets, setSets] = useState({ uppercase: true, digits: true, symbols: true });
  const [busy, setBusy] = useState(false);
  const last = useRef<Draft | null>(null), keyWrong = useRef('');
  const [words, setWords] = useState(0);
  const put = (part: Partial<Draft>) => setD((x) => (x ? { ...x, ...part } : x));

  // Before anything is drawn: the entry that was open before would be seen for a moment.
  useLayoutEffect(() => {
    turn.current += 1;
    if (!open) return;
    setShown(false);
    setMaking(false);
    setD(
      item
        ? { kind: (item.data.credential_type ?? '') as Kind, category: item.category, folder: item.folder, favorite: item.favorite, tags: item.tags.join(', '), title: item.data.title, username: item.data.username, email: item.data.email, password: item.data.password, url: item.data.url, notes: item.data.notes, otp: item.data.otp ?? '' }
        : { kind: '', category: startIn.category, folder: startIn.folder, favorite: false, tags: '', title: '', username: '', email: '', password: '', url: '', notes: '', otp: '' }
    );
    keyWrong.current = '';
    // Only a new opening fills the form again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, item?.id]);
  // What was written stays visible while the window fades out.
  if (d) last.current = d;
  const v = open ? d : last.current;

  const turn = useRef(0);
  const suggest = async (len = length, use = sets, of = words) => {
    const mine = (turn.current += 1);
    try {
      const r = await nexusRpc<GeneratedPassword>('vault_generate_password', of ? { length: 20, lowercase: true, exclude_ambiguous: true, uppercase: true, digits: true, symbols: true, words: of, language: LANG } : { length: len, lowercase: true, exclude_ambiguous: true, ...use });
      // Another length was asked for meanwhile, or another entry is open.
      if (mine !== turn.current) return;
      put({ password: r.password });
      setShown(true);
      setMaking(true);
    } catch (e: unknown) {
      notify(said(e, 'No password could be made.'), 'error');
    }
  };
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!d || busy) return;
    if (keyWrong.current) return notify(keyWrong.current, 'error');
    if (d.kind === 'email_password' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email.trim())) return notify('This is not a mail address.', 'error');
    setBusy(true);
    try {
      const saved = await nexusRpc<VaultItem>('vault_upsert_item', {
        id: item?.id ?? null,
        category: d.category,
        folder: d.folder.trim() || 'General',
        favorite: d.favorite,
        tags: d.tags.split(',').map((t) => t.trim()).filter(Boolean),
        data: { title: d.title.trim(), username: d.username.trim(), email: d.email.trim(), password: d.password, url: d.url.trim(), notes: d.notes, custom_fields: item?.data.custom_fields ?? {}, credential_type: d.kind, otp: d.kind === 'access_key' ? '' : d.otp },
      });
      await onSaved(saved.id);
      onClose();
    } catch (x: unknown) {
      notify(said(x, 'It could not be saved.'), 'error');
    } finally {
      setBusy(false);
    }
    return undefined;
  };

  return (
    <GlassModal open={open} title={item ? 'Edit' : 'New entry'} onClose={onClose} maxWidth="max-w-xl" unsaved={making || undefined}>
      {v && (
        <form className="vt-form pd-side" onSubmit={(e) => void save(e)}>
          <SegmentedGlassBar<string>
            layoutId="vault-kind"
            size="sm"
            fullWidth
            ariaLabel="Kind of entry"
            value={KINDS.find((k) => k.kind === v.kind)?.id ?? 'generic'}
            onChange={(id) => put({ kind: KINDS.find((k) => k.id === id)?.kind ?? '' })}
            options={KINDS.map((k) => ({ id: k.id, label: k.label, title: k.title, testId: `vault-cred-type-${k.id}` }))}
          />
          <label className="pd-field" data-wide="true">
            <span>Name</span>
            <input type="text" required value={v.title} onChange={(e) => put({ title: e.target.value })} placeholder="What is it for?" data-testid="vault-item-title" autoComplete="off" />
          </label>
          {v.kind === 'code_password' && (
            <label className="pd-field">
              <span>Code or PIN</span>
              <input type="text" required value={v.username} onChange={(e) => put({ username: e.target.value })} data-testid="vault-item-code" autoComplete="off" spellCheck={false} />
            </label>
          )}
          {v.kind === '' && (
            <label className="pd-field">
              <span>User name</span>
              <input type="text" value={v.username} onChange={(e) => put({ username: e.target.value })} data-testid="vault-item-username" autoComplete="off" spellCheck={false} />
            </label>
          )}
          {(v.kind === '' || v.kind === 'email_password') && (
            <label className="pd-field" data-wide={v.kind === 'email_password'}>
              <span>Mail</span>
              <input type="email" required={v.kind === 'email_password'} value={v.email} onChange={(e) => put({ email: e.target.value })} data-testid="vault-item-email" autoComplete="off" spellCheck={false} />
            </label>
          )}
          <div className="pd-field" data-wide="true">
            <span>
              {v.kind === 'access_key' ? 'Key' : 'Password'}
              <button type="button" className="vt-link" onClick={() => void suggest()} data-testid="vault-generate-pw-btn">
                <Sparkles className="w-4 h-4" /> {making ? 'Another one' : 'Suggest one'}
              </button>
            </span>
            <div className="vt-pass">
              <input
                type={shown ? 'text' : 'password'}
                required={v.kind === 'access_key'}
                value={v.password}
                onChange={(e) => put({ password: e.target.value })}
                aria-label={v.kind === 'access_key' ? 'Key' : 'Password'}
                data-testid={v.kind === 'access_key' ? 'vault-item-key' : 'vault-item-password'}
                autoComplete="new-password"
                spellCheck={false}
              />
              <button type="button" className="nx-icon-btn" aria-pressed={shown} aria-label={shown ? 'Hide' : 'Show'} onClick={() => setShown(!shown)}>
                {shown ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            {making && (
              <div className="vt-maker">
                <SegmentedGlassBar<'letters' | 'words'> size="sm" ariaLabel="Made of" value={words ? 'words' : 'letters'} onChange={(x) => { const n = x === 'words' ? 6 : 0; setWords(n); void suggest(length, sets, n); }} options={[{ id: 'letters', label: 'Letters' }, { id: 'words', label: 'Words', title: 'Easy to remember and to type on a phone', testId: 'vault-words' }]} />
                <label>
                  <span>{words ? 'Words' : 'Length'} <em>{words || length}</em></span>
                  <NexusSlider variant="mechanical" size="sm" min={words ? 4 : 10} max={words ? 10 : 64} step={1} value={words || length} onChange={(n) => { if (words) { setWords(n); void suggest(length, sets, n); } else { setLength(n); void suggest(n); } }} ariaLabel={words ? 'Number of words' : 'Length of the password'} formatValue={(n) => `${n}`} className="w-full" />
                </label>
                {!words && SETS.map((s) => <button key={s.id} type="button" aria-pressed={sets[s.id]} onClick={() => { const next = { ...sets, [s.id]: !sets[s.id] }; setSets(next); void suggest(length, next); }}>{s.label}</button>)}
              </div>
            )}
            {v.password && v.kind !== 'access_key' && <StrengthBar {...strengthOf(v.password)} />}
          </div>
          <label className="pd-field" data-wide="true">
            <span>Website</span>
            <input type="text" value={v.url} onChange={(e) => put({ url: e.target.value })} placeholder="example.com" autoComplete="off" spellCheck={false} />
          </label>
          {v.kind !== 'access_key' && <KeyField value={v.otp} onRecovery={(c) => setD((x) => x && { ...x, notes: `${x.notes.trimEnd()}${x.notes.trim() ? '\n\n' : ''}Recovery codes, each works once:\n${c.join('\n')}` })} onBad={(m) => { keyWrong.current = m; }} onChange={(otp, k) => setD((x) => x && { ...x, otp, ...(k && !x.title ? { title: k.title } : {}), ...(k?.user && !x.username && !x.email ? (k.user.includes('@') ? { email: k.user } : { username: k.user }) : {}) })} />}
          <label className="pd-field" data-wide="true">
            <span>Notes</span>
            <textarea rows={3} value={v.notes} onChange={(e) => put({ notes: e.target.value })} data-testid="vault-item-notes" />
          </label>
          <label className="pd-field">
            <span>Category</span>
            <select className="md-select" value={v.category} onChange={(e) => put({ category: e.target.value })}>
              {[...new Set([...categories, v.category])].map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
          <label className="pd-field">
            <span>Folder</span>
            <input type="text" list="vault-folders" value={v.folder} onChange={(e) => put({ folder: e.target.value })} autoComplete="off" />
            <datalist id="vault-folders">
              {folders.map((x) => (
                <option key={x} value={x} />
              ))}
            </datalist>
          </label>
          <label className="pd-field" data-wide="true">
            <span>Tags</span>
            <input type="text" value={v.tags} onChange={(e) => put({ tags: e.target.value })} placeholder="work, bank" autoComplete="off" />
          </label>
          <footer>
            <GlassButton variant="ghost" onClick={onClose}>
              Cancel
            </GlassButton>
            <GlassButton type="submit" variant="primary" loading={busy} testId="vault-save-item-btn">
              Save
            </GlassButton>
          </footer>
        </form>
      )}
    </GlassModal>
  );
};
