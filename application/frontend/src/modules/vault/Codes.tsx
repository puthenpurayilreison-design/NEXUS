/** Private Vault: the codes with six numbers. The engine is asked once for each stretch of thirty seconds; the ring runs by itself in between. */
import React, { useEffect, useRef, useState } from 'react';
import { ImagePlus, KeyRound, QrCode, Trash2 } from 'lucide-react';
import type { VaultItem } from '../../types/nexus';
import { nexusRpc } from '../../api/client';
import { GlassButton, GlassModal } from '../../components/GlassUI';
import { said, type Notify } from '../files/JobList';
import { homeOf, whoOf } from './model';

export interface Live { code: string; next: string; end: number; period: number }
interface Answer { code: string; next: string; left_ms: number; period_ms: number }
export interface ReadKey extends Answer { title: string; user: string; otp: string }
const live = (a: Answer): Live => ({ code: a.code, next: a.next, end: Date.now() + a.left_ms, period: a.period_ms });

/** The codes of all entries, always the ones that count now. */
export function useCodes(on: boolean, round: unknown): Map<string, Live> {
  const [all, setAll] = useState<Map<string, Live>>(new Map());
  useEffect(() => {
    if (!on) { setAll(new Map()); return undefined; }
    let off = false, timer = 0;
    const ask = async () => {
      window.clearTimeout(timer);
      try {
        const r = await nexusRpc<(Answer & { id: string })[]>('vault_codes');
        if (off) return;
        setAll(new Map(r.map((c) => [c.id, live(c)])));
        timer = window.setTimeout(() => void ask(), Math.min(60_000, ...r.map((c) => c.left_ms)) + 40);
      } catch { if (!off) timer = window.setTimeout(() => void ask(), 3000); }
    };
    // A computer that slept, or a window that was hidden, comes back with old numbers.
    const seen = () => { if (!document.hidden) void ask(); };
    void ask();
    document.addEventListener('visibilitychange', seen);
    return () => { off = true; window.clearTimeout(timer); document.removeEventListener('visibilitychange', seen); };
  }, [on, round]);
  return all;
}

/** 123 456 and how long it still counts. */
export const CodeFace: React.FC<{ live: Live; large?: boolean }> = ({ live: l, large }) => {
  const left = Math.max(0, l.end - Date.now()), half = Math.ceil(l.code.length / 2);
  return (
    <span className="vc" data-large={large || undefined} key={l.end} style={{ '--vc-ms': `${l.period}ms`, '--vc-at': `${left - l.period}ms`, '--vc-late': `${left - 6000}ms` } as React.CSSProperties}>
      <b aria-label={`Code ${l.code}`} data-testid="vault-code">{[...l.code].map((c, i) => <i key={i} data-gap={(l.code.length > 5 && i === half) || undefined} style={{ '--i': i } as React.CSSProperties}>{c}</i>)}</b>
      <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="8" /><circle className="vc-left" cx="10" cy="10" r="8" pathLength="1" /></svg>
    </span>
  );
};

const b64 = async (f: Blob): Promise<string> => {
  const url = await new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => no(new Error('This picture could not be read.')); r.readAsDataURL(f); });
  return url.slice(url.indexOf(',') + 1);
};
/** A picture goes to the engine in memory: a key is never written on the disk in clear. */
export const readKeys = async (from: string | Blob): Promise<ReadKey[]> => nexusRpc<ReadKey[]>('vault_code_read', typeof from === 'string' ? { text: from } : { data_b64: await b64(from) });
export const pictureIn = (e: React.ClipboardEvent): File | null => [...e.clipboardData.files].find((f) => f.type.startsWith('image/')) ?? null;

/** "abcde-12345": for the day the phone is lost. They make no codes; each is typed once, in the place of the six numbers. */
const recoveryIn = (text: string): string[] => { const w = text.toLowerCase().split(/[^a-z0-9-]+/).filter(Boolean); return w.length && w.every((x) => /^[0-9a-f]{5}-[0-9a-f]{5}$/.test(x)) ? w : []; };

/** The key of one entry: letters, a link, or the picture of a QR code. The code it makes is shown at once, because the site asks for it. */
export const KeyField: React.FC<{ value: string; onChange: (otp: string, read: ReadKey | null) => void; onBad: (bad: string) => void; onRecovery: (codes: string[]) => void }> = ({ value, onChange, onBad, onRecovery }) => {
  const [text, setText] = useState(''), [now, setNow] = useState<ReadKey | null>(null), [end, setEnd] = useState<Live | null>(null), [bad, setBad] = useState('');
  const file = useRef<HTMLInputElement>(null), wrong = (m: string) => { setBad(m); onBad(m); };
  // The code of a key that is there already, and the next ones.
  useEffect(() => {
    if (!value) { setNow(null); setEnd(null); return undefined; }
    let off = false, timer = 0;
    const ask = () => void readKeys(value).then(([k]) => { if (off) return; setNow(k); setEnd(live(k)); timer = window.setTimeout(ask, k.left_ms + 40); }).catch(() => undefined);
    ask();
    return () => { off = true; window.clearTimeout(timer); };
  }, [value]);
  const take = async (from: string | Blob) => {
    try {
      const all = await readKeys(from);
      if (all.length > 1) throw new Error('There are several keys in it. Close this and choose “Bring 2FA keys” in the menu of the vault.');
      wrong(''); setText('');
      onChange(all[0].otp, all[0]);
    } catch (e) { wrong(said(e, 'This is not a 2FA key.')); }
  };
  useEffect(() => {
    if (!text.trim()) { wrong(''); return undefined; }
    const t = window.setTimeout(() => void take(text), 350);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);
  const spare = recoveryIn(text);
  return (
    <div className="pd-field" data-wide="true">
      <span>
        2FA key
        {value
          ? <button type="button" className="vt-link" data-testid="vault-otp-remove" onClick={() => { wrong(''); onChange('', null); }}><Trash2 className="w-4 h-4" /> Remove</button>
          : <button type="button" className="vt-link" onClick={() => file.current?.click()}><QrCode className="w-4 h-4" /> From a picture</button>}
      </span>
      {value && end ? (
        <p className="vt-otp" data-testid="vault-otp-live"><CodeFace live={end} large /><small>{now?.title || now?.user ? `${[now.title, now.user].filter(Boolean).join(', ')}. ` : ''}If the site asks for a code to finish, type this one.</small></p>
      ) : (
        <input type="text" value={text} onChange={(e) => setText(e.target.value)} onPaste={(e) => { const f = pictureIn(e); if (f) { e.preventDefault(); void take(f); } }} placeholder="Paste the key, its link or a picture of the QR code" data-testid="vault-item-otp" autoComplete="off" spellCheck={false} />
      )}
      {bad && <small data-tone="bad" role="alert">{bad}</small>}
      {bad && spare.length > 0 && <GlassButton size="sm" testId="vault-otp-recovery" onClick={() => { onRecovery(spare); wrong(''); setText(''); }}>{spare.length === 1 ? 'Keep it in the notes' : `Keep the ${spare.length} codes in the notes`}</GlassButton>}
      <input ref={file} type="file" hidden accept="image/*" data-testid="vault-otp-picture" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void take(f); }} />
    </div>
  );
};

/** All keys of another app at once: Google Authenticator hands them over as one or more QR codes. */
export const BringKeys: React.FC<{ open: boolean; items: VaultItem[]; notify: Notify; onClose: () => void; onDone: () => Promise<void> }> = ({ open, items, notify, onClose, onDone }) => {
  const [found, setFound] = useState<(ReadKey & { to: string })[]>([]), [text, setText] = useState(''), [bad, setBad] = useState(''), [busy, setBusy] = useState(false), file = useRef<HTMLInputElement>(null);
  useEffect(() => { if (open) { setFound([]); setText(''); setBad(''); } }, [open]);
  const add = async (from: (string | Blob)[]) => {
    setBad(''); setBusy(true);
    for (const f of from) {
      try {
        const keys = await readKeys(f);
        setFound((l) => [...l, ...keys.filter((k) => !l.some((x) => x.otp === k.otp)).map((k) => ({ ...k, to: homeOf(k, items) ?? 'new' }))]);
        if (typeof f === 'string') setText('');
      } catch (e) { setBad(`${f instanceof File ? `${f.name}: ` : ''}${said(e, 'There is no 2FA key in it.')}`); }
    }
    setBusy(false);
  };
  const go = found.filter((k) => k.to !== 'no');
  const save = async () => {
    setBusy(true);
    let n = 0;
    try {
      for (const k of go) {
        const i = items.find((x) => x.id === k.to), mail = k.user.includes('@');
        await nexusRpc('vault_upsert_item', i
          ? { id: i.id, category: i.category, folder: i.folder, favorite: i.favorite, tags: i.tags, data: { ...i.data, otp: k.otp } }
          : { id: null, category: 'Website Logins', folder: 'General', favorite: false, tags: [], data: { title: k.title || k.user || '2FA code', username: mail ? '' : k.user, email: mail ? k.user : '', password: '', url: '', notes: '', custom_fields: {}, credential_type: '', otp: k.otp } });
        n += 1;
      }
      notify(n === 1 ? 'One 2FA key is in the vault.' : `${n} 2FA keys are in the vault.`, 'success');
      onClose();
    } catch (e) { setBad(said(e, 'They could not all be kept.')); }
    await onDone();
    setBusy(false);
  };
  return (
    <GlassModal open={open} title="Bring 2FA keys" subtitle="Google Authenticator: menu, Transfer accounts, Export. Bring here a picture of each QR code it shows." onClose={onClose} testId="vault-keys" unsaved={found.length > 0} maxWidth="max-w-xl">
      <div className="vt-sheet pd-side" onPaste={(e) => { const f = pictureIn(e); if (f) { e.preventDefault(); void add([f]); } }}>
        <button type="button" className="vt-file" data-has={found.length > 0} onClick={() => file.current?.click()}><ImagePlus className="w-5 h-5" /><span>Choose the pictures, or paste one</span></button>
        <input ref={file} type="file" hidden multiple accept="image/*" data-testid="vault-keys-file" onChange={(e) => { const l = [...(e.target.files ?? [])]; e.target.value = ''; if (l.length) void add(l); }} />
        <form className="vk-link" onSubmit={(e) => { e.preventDefault(); if (text.trim()) void add([text]); }}>
          <input type="text" value={text} onChange={(e) => setText(e.target.value)} placeholder="or a link: otpauth…" aria-label="Link with a 2FA key" data-testid="vault-keys-text" autoComplete="off" spellCheck={false} />
          <GlassButton size="sm" type="submit" disabled={!text.trim()}>Read</GlassButton>
        </form>
        {found.length > 0 && (
          <ul className="vk-found" data-testid="vault-keys-found">
            {found.map((k) => (
              <li key={k.otp} data-off={k.to === 'no' || undefined}>
                <KeyRound className="w-4 h-4" />
                <span><strong>{k.title || k.user || 'Without a name'}</strong>{k.title && k.user && <small>{k.user}</small>}</span>
                <select className="md-select" aria-label={`Where ${k.title || k.user} goes`} value={k.to} onChange={(e) => setFound((l) => l.map((x) => (x.otp === k.otp ? { ...x, to: e.target.value } : x)))}>
                  <option value="new">A new entry</option>
                  <option value="no">Leave it out</option>
                  {items.filter((i) => i.data.credential_type !== 'access_key').map((i) => <option key={i.id} value={i.id}>{i.data.title}{whoOf(i) ? `, ${whoOf(i)}` : ''}</option>)}
                </select>
              </li>
            ))}
          </ul>
        )}
        {bad && <p className="vt-wrong" role="alert">{bad}</p>}
        <footer>
          <GlassButton variant="ghost" onClick={onClose}>Cancel</GlassButton>
          <GlassButton variant="primary" loading={busy} disabled={!go.length || busy} testId="vault-keys-save" onClick={() => void save()}>{go.length > 1 ? `Keep all ${go.length}` : 'Keep it'}</GlassButton>
        </footer>
      </div>
    </GlassModal>
  );
};
