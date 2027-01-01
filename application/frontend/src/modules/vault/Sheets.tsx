import React, { useEffect, useRef, useState } from 'react';
import { CircleAlert, CircleCheck, Copy, Download, FileUp } from 'lucide-react';
import type { VaultInitResponse, VaultStatus } from '../../types/nexus';
import { nexusRpc, saveOutputFile, stageWorkspaceFile } from '../../api/client';
import { GlassButton, GlassModal } from '../../components/GlassUI';
import { said, type Notify } from '../files/JobList';
import { StrengthBar } from './Dial';
import { textOf } from '../../utils/lettering';
import { loginsIn, strengthOf, type Login } from './model';
import { LANG } from '../../utils/lang';

/** The key for the day the password is forgotten. It is shown only once. */
export const KeySheet: React.FC<{ issued: string | null; onCopy: (text: string, label: string) => void; onDone: () => void }> = ({ issued, onCopy, onDone }) => {
  const [sure, setSure] = useState(false);
  const last = useRef('');
  if (issued) last.current = issued;
  useEffect(() => {
    if (issued) setSure(false);
  }, [issued]);
  const file = () => {
    const url = URL.createObjectURL(
      new Blob([`Recovery key of the NEXUS vault\r\n\r\n${last.current}\r\n\r\nMade on ${new Date().toLocaleString(LANG)}\r\n\r\nWith this key anybody can open the vault and choose a new password.\r\nKeep it away from this computer: on paper or on a USB stick.\r\n`], { type: 'text/plain;charset=utf-8' })
    );
    const a = document.createElement('a');
    a.href = url;
    a.download = 'NEXUS recovery key.txt';
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  };
  return (
    <GlassModal open={issued !== null} title="Keep this key safe" subtitle="It opens the vault if you forget the password. NEXUS shows it only now." preventClose={!sure} onClose={onDone}>
      <div className="vt-sheet">
        <p className="vt-key" data-testid="vault-recovery-key-display">
          {last.current.split('-').map((part, i) => (
            <React.Fragment key={i}>
              {i > 0 && '-'}
              <span>{part}</span>
            </React.Fragment>
          ))}
        </p>
        <div className="vt-two">
          <GlassButton onClick={file}>
            <Download className="w-4 h-4" /> Save as a file
          </GlassButton>
          <GlassButton onClick={() => onCopy(last.current, 'Recovery key')}>
            <Copy className="w-4 h-4" /> Copy
          </GlassButton>
        </div>
        <label className="fw-keep">
          <input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} data-testid="vault-ack-recovery-checkbox" />
          <span>
            I have put it in a safe place
            <small>Without the password and without this key, nobody can open the vault again</small>
          </span>
        </label>
        <footer>
          <GlassButton variant="primary" disabled={!sure} onClick={onDone} testId="vault-confirm-recovery-btn">
            Continue
          </GlassButton>
        </footer>
      </div>
    </GlassModal>
  );
};

export type Sheet = 'password' | 'key' | 'copy' | 'restore' | 'import' | 'category';
const TITLES: Record<Sheet, [string, string]> = {
  password: ['Change the password', 'Your entries and the recovery key stay as they are.'],
  key: ['New recovery key', 'The old key stops working at once.'],
  copy: ['Save a copy', 'One file with all your entries and documents, locked with a password of its own.'],
  restore: ['Restore a copy', 'Adds the entries and documents missing here. What you changed since then stays.'],
  import: ['Import passwords', 'From the CSV file of Chrome, Edge, Firefox, Safari, Bitwarden and others.'],
  category: ['New category', 'It appears in the list beside your entries.'],
};

/** The rarely used jobs of the vault, one at a time. */
export const Sheets: React.FC<{
  sheet: Sheet | null;
  notify: Notify;
  onClose: () => void;
  onKey: (key: string) => void;
  onChanged: () => Promise<void>;
}> = ({ sheet, notify, onClose, onKey, onChanged }) => {
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [c, setC] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [logins, setLogins] = useState<Login[] | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [wrong, setWrong] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const last = useRef<Sheet>('copy');
  if (sheet) last.current = sheet;
  const s = last.current;

  useEffect(() => {
    // Passwords never stay behind in a closed window.
    setA('');
    setB('');
    setC('');
    setFile(null);
    setLogins(null);
    setWrong(null);
    setDone(null);
  }, [sheet]);

  const choose = async (f: File | undefined) => {
    if (!f) return;
    setWrong(null);
    if (s === 'restore') {
      setFile(f);
      return;
    }
    try {
      // Read here: the file with the open passwords is not copied anywhere.
      const found = loginsIn(await textOf(f));
      if (!found.length) throw new Error('This file has no passwords in it.');
      setLogins(found);
      setFile(f);
    } catch (e: unknown) {
      setLogins(null);
      setFile(null);
      setWrong(said(e, 'This file could not be read.'));
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if ((s === 'password' || s === 'copy') && b.length < 10) return setWrong('Use at least 10 characters.');
    if ((s === 'password' || s === 'copy') && b !== c) return setWrong('The two passwords are not the same.');
    setBusy(true);
    setWrong(null);
    try {
      if (s === 'password') {
        await nexusRpc<VaultStatus>('vault_change_password', { current_password: a, new_master_password: b });
        notify('The new password works from now on.', 'success');
        onClose();
      } else if (s === 'key') {
        const r = await nexusRpc<VaultInitResponse>('vault_new_recovery_key', { master_password: a });
        onClose();
        onKey(r.recovery_key);
      } else if (s === 'copy') {
        const r = await nexusRpc<{ backup_path: string; left_out?: number; too_large?: number }>('vault_export_backup', { backup_password: b });
        if (!(await saveOutputFile(r.backup_path, r.backup_path.split(/[\\/]/).pop()))) throw new Error('The copy was made, but it could not be saved from this window.');
        const out = r.left_out ?? 0;
        if (out) notify(`The copy is saved without ${out === 1 ? 'one thing that is' : `${out} things that are`} damaged here. Keep your older copies: they may still have ${out === 1 ? 'it' : 'them'}.`, 'error');
        else if (r.too_large) notify(`The copy is saved, without ${r.too_large === 1 ? 'one thing' : `${r.too_large} things`} of Files: too large for it. Settings › Copies takes everything.`, 'info');
        else notify('The copy is saved and was read back whole. Put it on another disk or a USB stick.', 'success');
        onClose();
      } else if (s === 'restore' && file) {
        const staged = await stageWorkspaceFile(file);
        const r = await nexusRpc<{ restored_count: number; kept_count: number }>('vault_restore_backup', { backup_password: a, backup_path: staged.staged_path });
        await onChanged();
        const entries = (n: number) => (n === 1 ? '1 entry' : `${n} entries`);
        setDone(r.restored_count === 0 ? 'Everything in the copy is already here.' : `${entries(r.restored_count)} restored.${r.kept_count ? ` ${entries(r.kept_count)} here were the same or newer and stayed.` : ''}`);
      } else if (s === 'import' && logins) {
        const r = await nexusRpc<{ added: number; already_there: number }>('vault_import_items', {
          items: logins.map((l) => {
            const mail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(l.username);
            return {
              id: null,
              category: l.password || l.otp ? 'Website Logins' : 'Personal Notes',
              folder: l.folder || 'General',
              favorite: false,
              tags: [],
              data: { title: l.title, username: mail ? '' : l.username, email: mail ? l.username : '', password: l.password, url: l.url, notes: l.notes, custom_fields: {}, credential_type: mail && l.password ? 'email_password' : '', ...(l.otp ? { otp: l.otp } : {}), ...(l.since ? { password_at: l.since } : {}) },
            };
          }),
        });
        await onChanged();
        setLogins(null);
        setDone(`${r.added === 1 ? '1 entry' : `${r.added} entries`} added.${r.already_there ? ` ${r.already_there} were already here.` : ''}`);
      } else if (s === 'category') {
        await nexusRpc('vault_add_category', { name: a.trim() });
        await onChanged();
        onClose();
      }
    } catch (x: unknown) {
      setWrong(said(x, 'That did not work.'));
    } finally {
      setBusy(false);
    }
    return undefined;
  };

  const secret = (label: string, value: string, set: (v: string) => void, testId: string, fresh = false, first = false) => (
    <label className="pd-field">
      <span>{label}</span>
      <input
        type="password"
        required
        autoFocus={first}
        value={value}
        onChange={(e) => {
          set(e.target.value);
          setWrong(null);
        }}
        autoComplete={fresh ? 'new-password' : 'off'}
        data-testid={testId}
      />
    </label>
  );
  const picker = (accept: string, text: string) => (
    <>
      <button type="button" className="vt-file" data-has={file !== null} onClick={() => input.current?.click()}>
        <FileUp className="w-5 h-5" />
        <span>{file ? file.name : text}</span>
      </button>
      <input
        ref={input}
        type="file"
        hidden
        accept={accept}
        data-testid={`vault-${s}-file`}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          void choose(f);
        }}
      />
    </>
  );

  return (
    <GlassModal open={sheet !== null} title={TITLES[s][0]} subtitle={TITLES[s][1]} onClose={onClose} testId={`vault-sheet-${s}`}>
      {done ? (
        <div className="vt-sheet">
          <p className="vt-done" role="status">
            <CircleCheck className="w-5 h-5" /> {done}
          </p>
          {s === 'import' && (
            <div className="md-notice">
              <CircleAlert className="w-4 h-4" />
              <span>Delete {file?.name ?? 'the CSV file'} now. Anybody can read the passwords in it.</span>
            </div>
          )}
          <footer>
            <GlassButton variant="primary" onClick={onClose}>
              Done
            </GlassButton>
          </footer>
        </div>
      ) : (
        <form className="vt-sheet pd-side" onSubmit={(e) => void submit(e)}>
          {s === 'password' && secret('Password now', a, setA, 'vault-current-pass', false, true)}
          {s === 'key' && secret('Password of the vault', a, setA, 'vault-key-pass', false, true)}
          {(s === 'password' || s === 'copy') && (
            <>
              {secret(s === 'copy' ? 'Password for the copy' : 'New password', b, setB, 'vault-new-pass', true, s === 'copy')}
              <StrengthBar {...strengthOf(b)} />
              {secret('The same password again', c, setC, 'vault-new-pass-again', true)}
            </>
          )}
          {s === 'restore' && (
            <>
              {picker('.nxvault', 'Choose the .nxvault file')}
              {secret('Password of the copy', a, setA, 'vault-restore-pass')}
            </>
          )}
          {s === 'import' && (
            <>
              {picker('.csv,text/csv', 'Choose the CSV file')}
              {logins && (
                <p className="vt-found">
                  {logins.length === 1 ? 'One entry' : `${logins.length} entries`} in this file, for example {logins.slice(0, 3).map((l) => l.title).join(', ')}.
                </p>
              )}
            </>
          )}
          {s === 'category' && (
            <label className="pd-field">
              <span>Name</span>
              <input type="text" required autoFocus maxLength={48} value={a} onChange={(e) => setA(e.target.value)} placeholder="School" data-testid="vault-category-name" />
            </label>
          )}
          {wrong && (
            <p className="vt-wrong" role="alert">
              {wrong}
            </p>
          )}
          <footer>
            <GlassButton variant="ghost" onClick={onClose}>
              Cancel
            </GlassButton>
            <GlassButton type="submit" variant="primary" loading={busy} disabled={((s === 'restore' || s === 'import') && !file) || (s === 'import' && !logins)} testId={`vault-${s}-submit`}>
              {{ password: 'Change it', key: 'Make a new key', copy: 'Save the copy', restore: 'Restore', import: logins ? `Add ${logins.length === 1 ? 'it' : `all ${logins.length}`}` : 'Add', category: 'Add' }[s]}
            </GlassButton>
          </footer>
        </form>
      )}
    </GlassModal>
  );
};
