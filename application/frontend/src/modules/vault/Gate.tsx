import { Busy } from '../../components/sea';
import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowRight } from 'lucide-react';
import type { VaultInitResponse, VaultStatus } from '../../types/nexus';
import { nexusRpc } from '../../api/client';
import { GlassButton } from '../../components/GlassUI';
import { isMotionDisabled } from '../../utils/motion';
import { said } from '../files/JobList';
import { Beads } from './Beads';
import { Dial, StrengthBar } from './Dial';
import { strengthOf } from './model';

/** The vault while it is closed: make one, open it, or get back in. */
export const Gate: React.FC<{
  status: VaultStatus;
  onKey: (key: string) => void;
  onOpened: () => Promise<void>;
}> = ({ status, onKey, onOpened }) => {
  const fresh = !status.initialized;
  const [page, setPage] = useState<'password' | 'recover'>('password');
  const [pw, setPw] = useState('');
  const [again, setAgain] = useState('');
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState<string | null>(null);
  const [state, setState] = useState<'closed' | 'wrong' | 'open'>('closed');
  const [caps, setCaps] = useState(false);
  const first = useRef<HTMLInputElement>(null);
  const still = isMotionDisabled();
  const making = fresh || page === 'recover';
  const strength = strengthOf(pw);

  useEffect(() => {
    first.current?.focus({ preventScroll: true });
  }, [page]);
  const write = (set: (v: string) => void) => (e: React.ChangeEvent<HTMLInputElement>) => {
    set(e.target.value);
    setWrong(null);
    if (state === 'wrong') setState('closed');
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const fail = (text: string) => {
      setWrong(text);
      setState('wrong');
    };
    if (making && pw.length < 10) return fail('Use at least 10 characters.');
    if (making && pw !== again) return fail('The two passwords are not the same.');
    setBusy(true);
    setWrong(null);
    setState('closed');
    try {
      let issued: string | null = null;
      if (fresh) issued = (await nexusRpc<VaultInitResponse>('vault_initialize', { master_password: pw })).recovery_key;
      else if (page === 'recover') issued = (await nexusRpc<VaultInitResponse>('vault_recover', { recovery_key: key, new_master_password: pw })).recovery_key;
      else await nexusRpc<VaultStatus>('vault_unlock', { master_password: pw });
      setState('open');
      // The lock is seen opening before the page changes.
      if (!still) await new Promise((r) => window.setTimeout(r, 280));
      setPw('');
      setAgain('');
      setKey('');
      if (issued) onKey(issued);
      await onOpened();
    } catch (x: unknown) {
      setState('closed');
      requestAnimationFrame(() => fail(said(x, 'The vault could not be opened.')));
      if (!fresh && page === 'password') {
        setPw('');
        first.current?.focus();
      }
    } finally {
      setBusy(false);
    }
  };

  const title = fresh ? 'Make your vault' : page === 'recover' ? 'Get back in' : 'Your vault is locked';
  const text = fresh
    ? 'One password locks everything in it. It stays on this computer, and nobody can read it without you.'
    : page === 'recover'
      ? 'Write the recovery key you saved, then choose a new password. Your entries stay as they are.'
      : `${status.item_count === 0 ? 'It is still empty' : status.item_count === 1 ? 'One entry is inside' : `${status.item_count} entries are inside`}.`;

  return (
    <section className="nx-card vt-gate" data-making={making} data-state={state} data-testid={fresh ? 'vault-setup-card' : 'vault-locked-card'}>
      <Dial typed={page === 'recover' ? key.length : pw.length} state={state} busy={busy} />
      <AnimatePresence mode="wait" initial={false}>
        <motion.form
          key={page}
          onKeyDown={(e) => setCaps(e.getModifierState('CapsLock'))}
          onKeyUp={(e) => setCaps(e.getModifierState('CapsLock'))}
          onSubmit={(e) => void submit(e)}
          initial={still ? false : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={still ? undefined : { opacity: 0, y: -8 }}
          transition={{ duration: still ? 0 : 0.16 }}
        >
          <h2>{title}</h2>
          <p>{text}</p>
          {page === 'recover' && (
            <label className="pd-field">
              <span>Recovery key</span>
              <input ref={first} type="text" required value={key} onChange={write(setKey)} placeholder="NEXUS-XXXX-XXXX" spellCheck={false} autoComplete="off" data-testid="vault-recovery-input" />
            </label>
          )}
          <label className={making ? 'pd-field' : 'vt-pill'}>
            {making && <span>{fresh ? 'Password' : 'New password'}</span>}
            <input
              ref={page === 'recover' ? undefined : first}
              type="password"
              required
              value={pw}
              onChange={write(setPw)}
              placeholder={making ? 'At least 10 characters' : 'Password'}
              aria-label="Password of the vault"
              aria-invalid={state === 'wrong'}
              autoComplete={making ? 'new-password' : 'current-password'}
              data-testid={fresh ? 'vault-setup-pass' : page === 'recover' ? 'vault-recover-pass' : 'vault-unlock-pass'}
            />
            {making && <StrengthBar {...strength} />}
            {!making && <Beads count={pw.length} state={state} busy={busy} input={first} />}
            {!making && (
              <button type="submit" aria-label="Open" title="Open" disabled={busy || !pw} data-testid="vault-unlock-btn">
                {busy ? <Busy size={18} /> : <ArrowRight size={18} />}
              </button>
            )}
          </label>
          {making && (
            <label className="pd-field">
              <span>The same password again</span>
              <input type="password" required value={again} onChange={write(setAgain)} aria-label="The same password again" autoComplete="new-password" data-testid={fresh ? 'vault-setup-confirm' : 'vault-recover-confirm'} />
            </label>
          )}
          {caps && <p className="vt-caps" role="status">Caps Lock is on</p>}
          <p className="vt-wrong" role="alert">
            {wrong ?? (fresh ? 'NEXUS cannot look this password up for you. In the next step you get a key for the day you forget it.' : '')}
          </p>
          {making && <GlassButton type="submit" variant="primary" size="lg" className="w-full" loading={busy} testId={fresh ? 'vault-init-submit-btn' : 'vault-recover-btn'}>
            {fresh ? 'Make the vault' : 'Open and save the new password'}
          </GlassButton>}
          {!fresh && (
            <button
              type="button"
              className="vt-link"
              onClick={() => {
                setPage(page === 'recover' ? 'password' : 'recover');
                setPw('');
                setAgain('');
                setWrong(null);
                setState('closed');
              }}
            >
              {page === 'recover' ? 'I know the password' : 'I forgot the password'}
            </button>
          )}
        </motion.form>
      </AnimatePresence>
    </section>
  );
};
