import React, { useEffect, useState } from 'react';
import { Lock, LockOpen } from 'lucide-react';
import type { ModuleId, VaultStatus } from '../../types/nexus';
import { GlassButton } from '../../components/GlassUI';
import { ProgressRing } from '../../components/motionKit';

const clock = (s: number): string => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** Is the vault open, and for how long still. */
export const VaultPanel: React.FC<{
  vault: VaultStatus;
  onLock: () => void;
  onNavigate: (m: ModuleId) => void;
}> = ({ vault, onLock, onNavigate }) => {
  const whole = vault.auto_lock_minutes * 60;
  const open = vault.initialized && vault.unlocked;
  const counted = open && vault.idle_seconds !== null && whole > 0;
  // The status arrives every two seconds; the countdown moves every second.
  const [left, setLeft] = useState(whole);
  useEffect(() => {
    if (!counted) return undefined;
    const end = Date.now() + Math.max(0, whole - (vault.idle_seconds ?? 0)) * 1000;
    const put = () => setLeft(Math.max(0, Math.round((end - Date.now()) / 1000)));
    put();
    const t = window.setInterval(put, 1000);
    return () => window.clearInterval(t);
  }, [counted, whole, vault.idle_seconds]);

  const records = `${vault.item_count} ${vault.item_count === 1 ? 'record' : 'records'}`;
  const [title, detail] = !vault.initialized
    ? ['No vault yet', 'Passwords, logins and notes, encrypted on this computer only.']
    : open
      ? ['The vault is open', counted ? `${records}. It locks itself in ${clock(left)}.` : `${records}.`]
      : ['The vault is locked', `${records}, encrypted on this computer.`];

  return (
    <section className="nx-card home-vault" data-testid="home-vault-widget" aria-label="Private Vault">
      <ProgressRing
        value={counted ? (left / Math.max(1, whole)) * 100 : open ? 100 : 0}
        size={64}
        stroke={4}
        color={open ? 'var(--tone-amber)' : 'var(--tone-emerald)'}
        label="Time until the vault locks"
      >
        {open ? <LockOpen className="w-6 h-6" /> : <Lock className="w-6 h-6" />}
      </ProgressRing>
      <div className="home-vault-text">
        <h3>{title}</h3>
        <p>{detail}</p>
      </div>
      <div className="home-vault-do">
        {open && (
          <GlassButton variant="secondary" onClick={onLock}>
            <Lock className="w-4 h-4" /> Lock now
          </GlassButton>
        )}
        <GlassButton variant="tinted" onClick={() => onNavigate('vault')}>
          {!vault.initialized ? 'Create it' : open ? 'Open' : 'Unlock'}
        </GlassButton>
      </div>
    </section>
  );
};
