/** NEXUS Security › Lock: a file, many files or a folder sealed with a password (and, if you
 *  want, a key file) into one .nxsafe file; a .nxsafe dropped here opens again. */
import { Busy } from '../../components/sea';
import { Showcase } from '../../components/Showcase';
import { GuessScene, KeyFileScene, SealScene } from '../../components/showcaseTools';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, Eye, EyeOff, FileKey2, FolderOpen, LockKeyhole, LockOpen, Sparkles, X } from 'lucide-react';
import { copyTextToClipboard, formatBytes, nexusRpc, openOutputFile, revealOutputFile, stageWorkspaceFile } from '../../api/client';
import { GlassButton, SegmentedGlassBar } from '../../components/GlassUI';
import { DropCard } from '../files/DropCard';
import { asList, Bench, filesIn, useBench, usePageDrop, type Incoming } from '../files/bench';
import { said } from '../files/JobList';

type Notify = (message: string, tone?: 'info' | 'error' | 'success') => void;
interface Done { path: string; name: string; size: number; files: number; folder?: boolean; kind?: string; opened?: boolean; anywhere?: boolean }
/** A browser holds the file in memory: larger ones are for NEXUS alone. The engine has the same limit. */
const ANYWHERE_MOST = 250 * 1024 * 1024;

const bench = new Bench();

/** About how many guesses the password is worth, in bits; short, common and repeated count less. */
export function strength(pw: string): { bits: number; level: 0 | 1 | 2 | 3 | 4; label: string } {
  if (!pw) return { bits: 0, level: 0, label: '' };
  let pool = 0;
  if (/[a-z]/.test(pw)) pool += 26;
  if (/[A-Z]/.test(pw)) pool += 26;
  if (/\d/.test(pw)) pool += 10;
  if (/[^A-Za-z0-9]/.test(pw)) pool += 33;
  const unique = new Set(pw).size;
  let bits = Math.log2(Math.max(pool, 2)) * Math.min(pw.length, unique * 2.2);
  if (/^(password|qwerty|123456|admin|letmein|iloveyou|ciao|nexus)/i.test(pw)) bits = Math.min(bits, 12);
  if (/(.)\1{3,}/.test(pw) || /(0123|1234|2345|3456|4567|5678|6789|abcd)/i.test(pw)) bits *= 0.7;
  const level = bits < 28 ? 1 : bits < 50 ? 2 : bits < 80 ? 3 : 4;
  return { bits: Math.round(bits), level, label: ['', 'Weak', 'Fair', 'Strong', 'Excellent'][level] };
}

export const LockTab: React.FC<{ notify: Notify; active: boolean; given?: File[] | null }> = ({ notify, active, given }) => {
  const held = useBench(bench);
  const [over, setOver] = useState<string[] | null>(null);
  const [folder, setFolder] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [pw, setPw] = useState('');
  const [again, setAgain] = useState('');
  const [show, setShow] = useState(false);
  const [key, setKey] = useState<{ name: string; path: string } | null>(null);
  const [needsKey, setNeedsKey] = useState(false);
  const [how, setHow] = useState<'anywhere' | 'nexus'>('anywhere');
  // A page is only a locked file when the engine finds one inside.
  const [page, setPage] = useState(false);
  const [busy, setBusy] = useState('');
  const [done, setDone] = useState<Done | null>(null);
  const keyInput = useRef<HTMLInputElement>(null);

  const opening = held.length > 0 && (page || held.every((h) => h.ext === 'nxsafe'));
  const reading = held.some((h) => !h.path && !h.error);
  const total = held.reduce((a, h) => a + h.size, 0);
  const anywhere = how === 'anywhere' && total <= ANYWHERE_MOST;
  const s = useMemo(() => strength(pw), [pw]);

  const add = useCallback((list: Incoming[], f: string | null) => {
    if (!list.length) return;
    setDone(null);
    bench.clear();
    setFolder(f);
    setName(f ?? (list.length === 1 ? list[0].file.name.replace(/\.[^.]+$/, '') : 'Locked files'));
    setPw('');
    setAgain('');
    setNeedsKey(false);
    setPage(false);
    bench.add(list);
    // A locked file tells, before the password, whether it also needs its key file.
    if (list.length === 1 && /\.(nxsafe|html?)$/i.test(list[0].file.name)) {
      void stageWorkspaceFile(list[0].file)
        .then((st) => nexusRpc<{ key_file: boolean }>('security_inspect', { staged_path: st.staged_path }))
        .then((r) => {
          setPage(/\.html?$/i.test(list[0].file.name));
          setNeedsKey(r.key_file);
        })
        .catch(() => undefined);
    }
  }, []);
  useEffect(() => { if (given) add(asList(given), null); }, [given]);
  usePageDrop((dt) => { if (active) void filesIn(dt).then(({ list, folder: f }) => add(list, f)); }, (t) => active && setOver(t));

  const pickKey = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    try {
      const st = await stageWorkspaceFile(f);
      setKey({ name: f.name, path: st.staged_path });
    } catch (err) {
      notify(said(err, 'The key file could not be read.'), 'error');
    }
  };

  const suggest = async () => {
    try {
      const r = await nexusRpc<{ password: string }>('security_password');
      setPw(r.password);
      setAgain(r.password);
      setShow(true);
      // Never said to be copied when it is not: without it the file stays shut.
      if (await copyTextToClipboard(r.password)) notify('A strong password is ready and copied. Keep it somewhere safe.', 'success');
      else notify('A strong password is ready. It could not be copied: write it down before you go on.', 'info');
    } catch (e) {
      notify(said(e, 'No password could be made.'), 'error');
    }
  };

  const canLock = !opening && held.length > 0 && !reading && (pw.length >= 8 || (key && pw.length > 0)) && pw === again;
  const canOpen = opening && held.length === 1 && !reading && pw.length > 0 && (!needsKey || key);

  const lock = async () => {
    if (!canLock || busy) return;
    setBusy('Locking');
    try {
      const r = await nexusRpc<Done>('security_lock', {
        items: held.filter((h) => h.path).map((h) => ({ staged_path: h.path, relative_path: h.rel })),
        name: name.trim(),
        password: pw,
        key_file: key?.path ?? null,
        anywhere,
      });
      setDone(r);
      bench.clear();
      setPw('');
      setAgain('');
    } catch (e) {
      notify(said(e, 'It could not be locked.'), 'error');
    } finally {
      setBusy('');
    }
  };
  const open = async () => {
    if (!canOpen || busy) return;
    setBusy('Opening');
    try {
      const r = await nexusRpc<Done>('security_unlock', { staged_path: held[0].path, password: pw, key_file: key?.path ?? null });
      setDone({ ...r, opened: true });
      bench.clear();
      setPw('');
    } catch (e) {
      notify(said(e, 'It could not be opened.'), 'error');
    } finally {
      setBusy('');
    }
  };

  if (done) {
    return (
      <section className="nx-card sx-done-card" data-testid="security-lock-done" data-path={done.path}>
        <div className="sx-seal" data-open={done.opened || undefined}>{done.opened ? <LockOpen size={30} /> : <LockKeyhole size={30} />}</div>
        <h3>{done.opened ? 'Opened' : 'Locked'}</h3>
        <p>
          <b>{done.name}</b>
          <span>{done.opened ? (done.kind === 'folder' ? `${done.files} files` : formatBytes(done.size)) : `${done.files === 1 ? '1 file' : `${done.files} files`} · ${formatBytes(done.size)}`}</span>
        </p>
        {!done.opened && <small>{done.anywhere ? 'Open it in any browser, on a computer or a phone, and type the password. It needs no NEXUS and no internet.' : 'Drop it here again to open it.'} What is inside is encrypted: without the password nobody can open it, not even NEXUS.</small>}
        {done.anywhere && <GlassButton size="sm" variant="ghost" testId="sx-try" onClick={() => void openOutputFile(done.path)}>Try it in the browser</GlassButton>}
        <div className="sx-done-do">
          {(done.opened && done.kind !== 'folder') && <GlassButton variant="secondary" onClick={() => void openOutputFile(done.path)}>Open</GlassButton>}
          <GlassButton variant="primary" testId="sx-lock-reveal" onClick={() => void revealOutputFile(done.path)}><FolderOpen className="w-4 h-4" /> Show in folder</GlassButton>
          <GlassButton variant="ghost" onClick={() => setDone(null)}>Done</GlassButton>
        </div>
      </section>
    );
  }

  if (!held.length) {
    const pick = () => document.querySelector<HTMLInputElement>('[data-testid="security-lock-drop-input"]')?.click();
    return (
      <>
        <DropCard
          scene={<LockScene />}
          title="Drop what you want to lock"
          text="A file, many files or a whole folder become one file that only your password opens, here or in any browser. Drop a locked file here to open it again."
          over={over !== null}
          folders
          onFiles={add}
          testId="security-lock-drop"
        />
        <Showcase
          label="How Lock protects"
          testId="security-lock-showcase"
          items={[
            { id: 'seal', title: 'XChaCha20-Poly1305', text: 'One changed byte and the file refuses to open.', scene: <SealScene />, run: pick },
            { id: 'guess', title: 'Argon2id, 256 MB per try', text: 'Each guess of your password costs about a second.', scene: <GuessScene />, run: pick },
            { id: 'key', title: 'Optional key file', text: 'Any file as a second key: both are needed.', scene: <KeyFileScene />, run: pick },
          ]}
        />
      </>
    );
  }

  return (
    <section className="nx-card sx-lock" data-testid="security-lock-form" data-mode={opening ? 'open' : 'lock'}>
      <header className="sx-lock-head">
        <div className="sx-seal" data-open={opening || undefined}>{opening ? <LockOpen size={24} /> : <LockKeyhole size={24} />}</div>
        <div>
          <h3>{opening ? 'Open a locked file' : folder ? `Lock the folder “${folder}”` : held.length === 1 ? `Lock ${held[0].name}` : `Lock ${held.length} files`}</h3>
          <span>{reading ? 'Reading…' : opening ? held[0].name : `${held.length === 1 ? '1 file' : `${held.length} files`} · ${formatBytes(total)}`}</span>
        </div>
        <button type="button" className="nx-icon-btn" aria-label="Start again" title="Start again" onClick={() => { bench.clear(); setKey(null); }}><X size={17} /></button>
      </header>

      <form className="sx-fields" onSubmit={(e) => { e.preventDefault(); void (opening ? open() : lock()); }}>
        {!opening && (
          <div className="sx-how" data-testid="sx-how">
            <SegmentedGlassBar<'anywhere' | 'nexus'> layoutId="sx-how" size="sm" fullWidth ariaLabel="Where it opens" value={anywhere ? 'anywhere' : 'nexus'} onChange={setHow} options={[{ id: 'anywhere', label: 'Opens anywhere', testId: 'sx-how-anywhere', disabled: total > ANYWHERE_MOST }, { id: 'nexus', label: 'Only in NEXUS', testId: 'sx-how-nexus' }]} />
            <p>{total > ANYWHERE_MOST ? 'Over 250 MB is too large for a browser, so NEXUS opens it.' : anywhere ? 'One file for any browser, also on a phone. The password is all it needs, and nothing is sent anywhere.' : 'One .nxsafe file. Each guess of the password costs twice as much work.'}</p>
          </div>
        )}
        {!opening && held.length > 1 && (
          <label className="sx-field">
            <span>Name</span>
            <input data-testid="sx-lock-name" value={name} onChange={(e) => setName(e.target.value)} spellCheck={false} />
            <em>{anywhere ? '.html' : '.nxsafe'}</em>
          </label>
        )}
        <label className="sx-field">
          <span>Password</span>
          <input data-testid="sx-password" type={show ? 'text' : 'password'} autoComplete="new-password" spellCheck={false} value={pw} onChange={(e) => setPw(e.target.value)} placeholder={opening ? 'Its password' : 'At least 8 characters'} />
          <button type="button" className="sx-eye" aria-label={show ? 'Hide the password' : 'Show the password'} onClick={() => setShow(!show)}>{show ? <EyeOff size={16} /> : <Eye size={16} />}</button>
        </label>
        {!opening && (
          <>
            <div className="sx-meter" data-level={s.level} aria-live="polite">
              {[1, 2, 3, 4].map((i) => <i key={i} data-on={s.level >= i || undefined} />)}
              <span>{s.label}{s.bits ? ` · about ${s.bits} bits` : ''}</span>
            </div>
            <label className="sx-field">
              <span>Again</span>
              <input data-testid="sx-password-again" type={show ? 'text' : 'password'} autoComplete="new-password" spellCheck={false} value={again} onChange={(e) => setAgain(e.target.value)} />
              {again && <i className="sx-match" data-ok={again === pw || undefined}>{again === pw ? <Check size={15} /> : <X size={15} />}</i>}
            </label>
            <div className="sx-row">
              <GlassButton size="sm" variant="ghost" testId="sx-suggest" onClick={() => void suggest()}><Sparkles className="w-4 h-4" /> Suggest a strong password</GlassButton>
              {pw && <GlassButton size="sm" variant="ghost" onClick={() => void copyTextToClipboard(pw).then((ok) => notify(ok ? 'Password copied.' : 'The password was not copied. Write it down.', ok ? 'success' : 'error'))}><Copy className="w-4 h-4" /> Copy</GlassButton>}
            </div>
          </>
        )}
        {(!opening || needsKey) && (
          <div className="sx-key">
            <FileKey2 size={18} />
            <div>
              <b>{key ? key.name : opening ? 'This file also needs its key file' : 'Key file (optional)'}</b>
              <span>{key ? 'Used as a second key together with the password.' : opening ? 'Choose the same file used to lock it.' : 'Any file you keep apart, like a photo on a USB stick.'}</span>
            </div>
            {key ? <GlassButton size="sm" variant="ghost" onClick={() => setKey(null)}>Remove</GlassButton> : <GlassButton size="sm" variant="secondary" onClick={() => keyInput.current?.click()}>Choose</GlassButton>}
            <input ref={keyInput} type="file" hidden onChange={(e) => void pickKey(e)} data-testid="sx-key-input" />
          </div>
        )}
        {!opening && <p className="sx-warn">If you forget the password{key ? ' or lose the key file' : ''}, nobody can open it, not even NEXUS. The originals stay as they are.</p>}
        <div className="sx-go">
          <GlassButton type="submit" variant="primary" testId={opening ? 'sx-unlock' : 'sx-lock'} disabled={(opening ? !canOpen : !canLock) || !!busy}>
            {busy ? <Busy size={16} /> : opening ? <LockOpen className="w-4 h-4" /> : <LockKeyhole className="w-4 h-4" />}
            {busy ? `${busy}…` : opening ? 'Open' : 'Lock'}
          </GlassButton>
        </div>
      </form>
    </section>
  );
};

const LockScene: React.FC = () => (
  <div className="fw-scene sx-scene" aria-hidden="true">
    <svg viewBox="0 0 220 200" width="220" height="200">
      <rect x="40" y="34" width="96" height="122" rx="13" className="sx-paper" transform="rotate(-6 88 95)" />
      <rect x="66" y="44" width="96" height="122" rx="13" className="sx-paper" />
      {[70, 86, 102].map((y, i) => <rect key={y} x="80" y={y} width={[64, 52, 60][i]} height="6" rx="3" className="sx-ink" />)}
      <g transform="translate(124 108)" className="sx-padlock">
        <path d="M14 26v-9a18 18 0 0 1 36 0v9" fill="none" stroke="#0f8f6a" strokeWidth="8" strokeLinecap="round" />
        <rect x="4" y="24" width="56" height="44" rx="12" fill="#5fd0a4" />
        <rect x="4" y="24" width="56" height="44" rx="12" fill="url(#sx-shine)" />
        <circle cx="32" cy="44" r="6" fill="#0b5e46" />
        <rect x="29.5" y="46" width="5" height="11" rx="2.5" fill="#0b5e46" />
      </g>
      <defs><linearGradient id="sx-shine" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fff" stopOpacity=".45" /><stop offset=".5" stopColor="#fff" stopOpacity="0" /></linearGradient></defs>
    </svg>
  </div>
);
