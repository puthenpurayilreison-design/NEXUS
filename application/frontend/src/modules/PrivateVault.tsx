import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Copy,
  Download,
  Edit3,
  Eye,
  EyeOff,
  Fingerprint,
  FolderPlus,
  Hash,
  KeyRound,
  Lock,
  Mail,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Star,
  Trash2,
  Unlock,
  Upload,
} from 'lucide-react';
import {
  AppSettings,
  GeneratedPassword,
  VaultInitResponse,
  VaultItem,
  VaultStatus,
} from '../types/nexus';
import {
  nexusRpc,
  stageWorkspaceFile,
  triggerBrowserDownload,
} from '../api/client';
import {
  ConfirmDialog,
  GlassButton,
  GlassCard,
  GlassModal,
  StatusBadge,
} from '../components/GlassUI';
import { fireButtonFx } from '../utils/buttonFx';

interface Props {
  settings: AppSettings;
  initialStatus?: VaultStatus | null;
  onCopySensitive: (text: string, label: string) => void;
  onVaultStateChanged: () => void;
  notify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

/** NEX-6: display names for the Vault authentication methods. */
// NEX-6 corrected design: the vault ALWAYS unlocks with the master password.
// These are the kinds of access credentials SAVED INSIDE the vault.
const CREDENTIAL_TYPE_LABELS: Record<string, string> = {
  email_password: 'Email + Password',
  code_password: 'Code + Password',
  access_key: 'Access Key',
};

export const PrivateVault: React.FC<Props> = ({
  settings,
  initialStatus = null,
  onCopySensitive,
  onVaultStateChanged,
  notify,
}) => {
  const [status, setStatus] = useState<VaultStatus | null>(initialStatus);
  const [connError, setConnError] = useState<string | null>(null);
  const [retryingConn, setRetryingConn] = useState(false);
  const [items, setItems] = useState<VaultItem[]>([]);

  // Setup / Unlock / Recovery states
  const [setupPass, setSetupPass] = useState('');
  const [setupConfirm, setSetupConfirm] = useState('');
  const [unlockPass, setUnlockPass] = useState('');
  const [recoverMode, setRecoverMode] = useState(false);
  const [recoveryKeyInput, setRecoveryKeyInput] = useState('');
  const [newMasterPass, setNewMasterPass] = useState('');

  // Newly issued Recovery Key display modal
  const [issuedRecoveryKey, setIssuedRecoveryKey] = useState<string | null>(null);
  const [ackRecoverySaved, setAckRecoverySaved] = useState(false);

  // Filters
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('All');
  const [folder, setFolder] = useState('All');
  const [favoritesOnly, setFavoritesOnly] = useState(false);

  // Custom Category Modal
  const [catModalOpen, setCatModalOpen] = useState(false);
  const [newCatName, setNewCatName] = useState('');

  // Item Editor Modal
  const [editorOpen, setEditorOpen] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  // NEX-6 corrected: kind of access credential saved inside the vault
  const [credType, setCredType] = useState<'' | 'email_password' | 'code_password' | 'access_key'>('');
  const [itemCategory, setItemCategory] = useState('Website Logins');
  const [itemFolder, setItemFolder] = useState('General');
  const [itemFavorite, setItemFavorite] = useState(false);
  const [itemTags, setItemTags] = useState('');
  const [title, setTitle] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [url, setUrl] = useState('');
  const [notes, setNotes] = useState('');
  const [revealedIds, setRevealedIds] = useState<Record<string, boolean>>({});
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);

  // Password Generator state
  const [genLength, setGenLength] = useState(20);
  const [genUpper, setGenUpper] = useState(true);
  const [genLower, setGenLower] = useState(true);
  const [genDigits, setGenDigits] = useState(true);
  const [genSymbols, setGenSymbols] = useState(true);
  const [genNoAmbiguous, setGenNoAmbiguous] = useState(true);
  const [genInfo, setGenInfo] = useState<GeneratedPassword | null>(null);

  // Backup / Restore Modal
  const [backupModalOpen, setBackupModalOpen] = useState(false);
  const [backupPass, setBackupPass] = useState('');
  const [restorePass, setRestorePass] = useState('');
  const [restoreFilePath, setRestoreFilePath] = useState('');

  // Change Master Password Modal
  const [changePassOpen, setChangePassOpen] = useState(false);
  const [currentMasterPass, setCurrentMasterPass] = useState('');
  const [nextMasterPass, setNextMasterPass] = useState('');
  const [nextMasterConfirm, setNextMasterConfirm] = useState('');

  const refreshStatusAndItems = async () => {
    setRetryingConn(true);
    try {
      const st = await nexusRpc<VaultStatus>('vault_status');
      setStatus(st);
      setConnError(null);
      if (st.unlocked) {
        const list = await nexusRpc<VaultItem[]>('vault_list_items', {
          search: search || null,
          category: category === 'All' ? null : category,
          folder: folder === 'All' ? null : folder,
          favorites_only: favoritesOnly,
        });
        setItems(list);
      } else {
        setItems([]);
      }
    } catch (err: unknown) {
      setConnError(
        err instanceof Error
          ? err.message
          : 'Connecting to local encrypted Vault engine…'
      );
      setItems([]);
    } finally {
      setRetryingConn(false);
    }
  };

  useEffect(() => {
    if (!initialStatus) return;
    if (
      !status ||
      status.initialized !== initialStatus.initialized ||
      status.unlocked !== initialStatus.unlocked ||
      status.item_count !== initialStatus.item_count
    ) {
      setStatus(initialStatus);
      if (!initialStatus.unlocked) {
        setItems([]);
        setRevealedIds({});
      }
    }
  }, [initialStatus, status]);

  useEffect(() => {
    refreshStatusAndItems();
  }, [search, category, folder, favoritesOnly]);

  useEffect(() => {
    if (status) return;
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      refreshStatusAndItems();
    }, 2000);
    return () => window.clearInterval(timer);
  }, [status]);

  // Poll vault_status (without resetting idle timer) so UI auto-locks immediately when timeout expires
  useEffect(() => {
    if (!status?.unlocked) return;
    let inFlight = false;
    const checkLock = async () => {
      if (inFlight || (typeof document !== 'undefined' && document.visibilityState === 'hidden')) {
        return;
      }
      inFlight = true;
      try {
        const st = await nexusRpc<VaultStatus>('vault_status');
        if (!st.unlocked) {
          setStatus(st);
          setItems([]);
          setRevealedIds({});
          setEditorOpen(false);
          setChangePassOpen(false);
          setBackupModalOpen(false);
          setCurrentMasterPass('');
          setNextMasterPass('');
          setNextMasterConfirm('');
          setBackupPass('');
          setRestorePass('');
          setPassword('');
          onVaultStateChanged();
          notify('Private Vault locked automatically due to inactivity.', 'info');
        }
      } catch {
        // ignore transient poll error
      } finally {
        inFlight = false;
      }
    };
    const timer = window.setInterval(checkLock, 5000);
    const onVis = () => {
      if (document.visibilityState === 'visible') checkLock();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [status?.unlocked]);

  const handleInitialize = async (e: React.FormEvent) => {
    e.preventDefault();
    if (setupPass.length < 10) {
      notify('The master password must be at least 10 characters.', 'error');
      return;
    }
    if (setupPass !== setupConfirm) {
      notify('Password confirmation does not match.', 'error');
      return;
    }
    try {
      const res = await nexusRpc<VaultInitResponse>('vault_initialize', {
        master_password: setupPass,
      });
      setSetupPass('');
      setSetupConfirm('');
      setIssuedRecoveryKey(res.recovery_key);
      setAckRecoverySaved(false);
      await refreshStatusAndItems();
      onVaultStateChanged();
      notify('Private Vault initialized with Argon2id + XChaCha20-Poly1305.', 'success');
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Initialization failed', 'error');
    }
  };

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await nexusRpc<VaultStatus>('vault_unlock', { master_password: unlockPass });
      setUnlockPass('');
      await refreshStatusAndItems();
      onVaultStateChanged();
      notify('Private Vault unlocked.', 'success');
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Invalid master password', 'error');
    }
  };

  const handleRecover = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newMasterPass.length < 10) {
      notify('New master password must be at least 10 characters.', 'error');
      return;
    }
    try {
      const res = await nexusRpc<VaultInitResponse>('vault_recover', {
        recovery_key: recoveryKeyInput,
        new_master_password: newMasterPass,
      });
      setRecoveryKeyInput('');
      setNewMasterPass('');
      setRecoverMode(false);
      setIssuedRecoveryKey(res.recovery_key);
      setAckRecoverySaved(false);
      await refreshStatusAndItems();
      onVaultStateChanged();
      notify('Vault recovered! Save your newly rotated Recovery Key.', 'success');
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Recovery key rejected', 'error');
    }
  };

  const handleLock = async () => {
    await nexusRpc('vault_lock');
    setRevealedIds({});
    await refreshStatusAndItems();
    onVaultStateChanged();
    notify('Private Vault locked and memory key zeroized.', 'info');
  };

  const openNewItem = () => {
    setEditId(null);
    setCredType('');
    setItemCategory(category === 'All' ? 'Website Logins' : category);
    setItemFolder(folder === 'All' ? 'General' : folder);
    setItemFavorite(false);
    setItemTags('');
    setTitle('');
    setUsername('');
    setEmail('');
    setPassword('');
    setShowPassword(false);
    setUrl('');
    setNotes('');
    setGenInfo(null);
    setEditorOpen(true);
  };

  const openEditItem = (it: VaultItem) => {
    setEditId(it.id);
    setCredType(
      (it.data.credential_type ?? '') as
        | ''
        | 'email_password'
        | 'code_password'
        | 'access_key'
    );
    setItemCategory(it.category);
    setItemFolder(it.folder);
    setItemFavorite(it.favorite);
    setItemTags(it.tags.join(', '));
    setTitle(it.data.title);
    setUsername(it.data.username);
    setEmail(it.data.email);
    setPassword(it.data.password);
    setShowPassword(false);
    setUrl(it.data.url);
    setNotes(it.data.notes);
    setGenInfo(null);
    setEditorOpen(true);
  };

  const runPasswordGen = async () => {
    try {
      const res = await nexusRpc<GeneratedPassword>('vault_generate_password', {
        length: genLength,
        uppercase: genUpper,
        lowercase: genLower,
        digits: genDigits,
        symbols: genSymbols,
        exclude_ambiguous: genNoAmbiguous,
      });
      setPassword(res.password);
      setShowPassword(true);
      setGenInfo(res);
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Generator error', 'error');
    }
  };

  const saveItem = async (e: React.FormEvent) => {
    e.preventDefault();
    // NEX-6 corrected: per-type validation for saved access credentials
    if (credType === 'email_password' &&
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      notify('Enter a valid email address for this saved access.', 'error');
      return;
    }
    if (credType === 'code_password' && !username.trim()) {
      notify('Enter the code / PIN that pairs with the password.', 'error');
      return;
    }
    if (credType === 'access_key' && !password.trim()) {
      notify('Enter the access key to store.', 'error');
      return;
    }
    try {
      await nexusRpc('vault_upsert_item', {
        id: editId,
        category: itemCategory,
        folder: itemFolder.trim() || 'General',
        favorite: itemFavorite,
        tags: itemTags
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
        data: {
          title: title.trim(),
          username,
          email,
          password,
          url,
          notes,
          custom_fields: {},
          credential_type: credType,
        },
      });
      setEditorOpen(false);
      await refreshStatusAndItems();
      onVaultStateChanged();
      notify('Encrypted record saved to Private Vault.', 'success');
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Failed to save item', 'error');
    }
  };

  const confirmDeleteItem = async () => {
    if (!deleteConfirmId) return;
    try {
      await nexusRpc('vault_delete_item', { id: deleteConfirmId });
      setDeleteConfirmId(null);
      await refreshStatusAndItems();
      onVaultStateChanged();
      notify('Vault record permanently deleted.', 'info');
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Failed to delete record', 'error');
    }
  };

  const handleChangeMasterPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (nextMasterPass.length < 10) {
      notify('New master password must be at least 10 characters.', 'error');
      return;
    }
    if (nextMasterPass !== nextMasterConfirm) {
      notify('New master password confirmation does not match.', 'error');
      return;
    }
    try {
      const st = await nexusRpc<VaultStatus>('vault_change_password', {
        current_password: currentMasterPass,
        new_master_password: nextMasterPass,
      });
      setStatus(st);
      setCurrentMasterPass('');
      setNextMasterPass('');
      setNextMasterConfirm('');
      setChangePassOpen(false);
      notify('Master Password rotated with a fresh Argon2id salt & AEAD nonce.', 'success');
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Master password change failed', 'error');
    }
  };

  const addCustomCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCatName.trim()) return;
    try {
      await nexusRpc('vault_add_category', { name: newCatName.trim() });
      setNewCatName('');
      setCatModalOpen(false);
      await refreshStatusAndItems();
      notify('Custom category added.', 'success');
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Failed to add category', 'error');
    }
  };

  const handleExportBackup = async () => {
    try {
      const res = await nexusRpc<{ backup_path: string }>('vault_export_backup', {
        backup_password: backupPass,
      });
      setBackupPass('');
      triggerBrowserDownload(res.backup_path, 'nexus_vault_backup.nxvault');
      notify('Encrypted .nxvault backup exported.', 'success');
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Backup export failed', 'error');
    }
  };

  const handleStageRestoreFile = async (files: FileList | null) => {
    if (!files || !files[0]) return;
    try {
      const staged = await stageWorkspaceFile(files[0]);
      setRestoreFilePath(staged.staged_path);
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Failed to stage backup file', 'error');
    }
  };

  const handleRestoreBackup = async () => {
    try {
      const res = await nexusRpc<{ restored_count: number }>('vault_restore_backup', {
        backup_password: restorePass,
        backup_path: restoreFilePath,
      });
      setRestorePass('');
      setBackupModalOpen(false);
      await refreshStatusAndItems();
      onVaultStateChanged();
      notify(`Restored ${res.restored_count} encrypted record(s).`, 'success');
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Backup restore failed', 'error');
    }
  };

  const downloadRecoveryKit = (key: string) => {
    const content = [
      '====================================================',
      'NEXUS PRIVATE VAULT — EMERGENCY RECOVERY KEY',
      '====================================================',
      '',
      `Recovery Key: ${key}`,
      `Generated At: ${new Date().toISOString()}`,
      '',
      'IMPORTANT SECURITY WARNING:',
      'Store this file offline in a safe location (e.g., encrypted USB drive or printed safe copy).',
      'NEXUS uses zero-knowledge local Argon2id + XChaCha20-Poly1305 encryption.',
      'Losing BOTH your Master Password and this Recovery Key means permanent, irreversible data loss.',
    ].join('\n');
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const objUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = objUrl;
    link.download = 'NEXUS-Vault-Recovery-Key.txt';
    link.click();
    setTimeout(() => URL.revokeObjectURL(objUrl), 2000);
  };

  if (!status) {
    return (
      <div className="space-y-5" data-testid="vault-connection-panel">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-2xl font-bold tracking-tight">Private Vault</h2>
            <p className="text-sm text-[var(--text-muted)]">
              Zero-knowledge local encryption • Argon2id KDF + XChaCha20-Poly1305 AEAD
            </p>
          </div>
          <div className="flex items-center gap-2">
            <StatusBadge label="Zero-Knowledge Offline" tone="accent" />
            <GlassButton
              size="sm"
              variant="secondary"
              onClick={refreshStatusAndItems}
              disabled={retryingConn}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${retryingConn ? 'animate-spin' : ''}`} />
              {retryingConn ? 'Connecting…' : 'Reconnect Vault'}
            </GlassButton>
          </div>
        </div>

        <GlassCard className="max-w-xl mx-auto p-6 space-y-4 text-center">
          <div className="w-12 h-12 rounded-2xl mx-auto flex items-center justify-center accent-pill">
            <ShieldCheck className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h3 className="text-base font-bold">
              {connError ? 'Reconnecting to Local Vault Engine' : 'Initializing Encrypted Vault Session…'}
            </h3>
            <p className="text-xs text-[var(--text-muted)] max-w-md mx-auto leading-relaxed">
              {connError ||
                'Verifying encrypted SQLite container and Argon2id key-derivation state on your device.'}
            </p>
          </div>
          <div className="flex justify-center gap-2 pt-1">
            <GlassButton
              variant="primary"
              size="sm"
              onClick={refreshStatusAndItems}
              disabled={retryingConn}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${retryingConn ? 'animate-spin' : ''}`} />
              Retry Connection Now
            </GlassButton>
          </div>
        </GlassCard>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Mandatory Recovery Key Presentation Modal */}
      <GlassModal
        open={Boolean(issuedRecoveryKey)}
        title="Save Your Emergency Recovery Key"
        subtitle="One-time display — required to recover your Vault if you ever forget your Master Password."
        preventClose={!ackRecoverySaved}
        onClose={() => {
          if (ackRecoverySaved) setIssuedRecoveryKey(null);
        }}
      >
        {issuedRecoveryKey && (
          <div className="space-y-4">
            <div className="rounded-xl tone-warning-badge p-3.5 text-xs leading-relaxed">
              <strong>Critical Data-Loss Notice:</strong> NEXUS never transmits or stores your Master Password in plaintext. Losing both your Master Password and this Recovery Key results in permanent data loss.
            </div>
            <div
              data-testid="vault-recovery-key-display"
              className="liquid-glass-subtle rounded-xl p-4 font-mono text-sm text-center tracking-wider select-all break-all border border-[var(--accent-pill-border)]"
            >
              {issuedRecoveryKey}
            </div>
            <div className="flex justify-center gap-2">
              <GlassButton
                size="sm"
                variant="secondary"
                onClick={() => onCopySensitive(issuedRecoveryKey, 'Recovery Key')}
              >
                <Copy className="w-3.5 h-3.5" /> Copy Recovery Key
              </GlassButton>
              <GlassButton
                size="sm"
                variant="secondary"
                onClick={() => downloadRecoveryKit(issuedRecoveryKey)}
              >
                <Download className="w-3.5 h-3.5" /> Download Recovery Kit (.txt)
              </GlassButton>
            </div>
            <label className="flex items-center gap-2.5 text-xs cursor-pointer pt-2">
              <input
                data-testid="vault-ack-recovery-checkbox"
                type="checkbox"
                checked={ackRecoverySaved}
                onChange={(e) => setAckRecoverySaved(e.target.checked)}
                className="rounded accent-[var(--nexus-accent)] w-4 h-4"
              />
              <span>I have stored my Emergency Recovery Key in a safe offline location.</span>
            </label>
            <div className="flex justify-end">
              <GlassButton
                variant="primary"
                disabled={!ackRecoverySaved}
                onClick={() => setIssuedRecoveryKey(null)}
                testId="vault-confirm-recovery-btn"
              >
                Continue to Vault
              </GlassButton>
            </div>
          </div>
        )}
      </GlassModal>


      {/* UNINITIALIZED SETUP SCREEN */}
      {!status.initialized && (
        <GlassCard className="max-w-xl mx-auto p-7 space-y-5" testId="vault-setup-card">
          <div className="flex items-center gap-3.5">
            <div className="p-3 rounded-2xl accent-pill">
              <ShieldCheck className="w-7 h-7" />
            </div>
            <div>
              <h2 className="text-xl font-bold">Initialize Private Vault</h2>
              <p className="text-xs text-[var(--text-muted)]">
                Argon2id (64 MiB) key derivation + 256-bit XChaCha20-Poly1305 authenticated encryption
              </p>
            </div>
          </div>

          <div className="rounded-xl tone-warning-badge p-3.5 flex items-start gap-2.5 text-xs leading-relaxed font-normal">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              Your Master Password is never stored in plaintext or logged. Upon creation, NEXUS will generate an offline Emergency Recovery Key. Losing both credentials means permanent data loss.
            </span>
          </div>

          <div className="rounded-xl liquid-glass-subtle p-3.5 text-xs leading-relaxed text-[var(--text-secondary)]">
            Inside the Vault you can save three kinds of access credentials:{' '}
            <strong>Email + Password</strong>, <strong>Code + Password</strong> and standalone{' '}
            <strong>Access Keys</strong>. The Vault itself always opens with your Master Password.
          </div>

          <form onSubmit={handleInitialize} className="space-y-3.5">
            <div>
              <label className="block text-xs font-medium mb-1">
                Create Master Password (minimum 10 characters)
              </label>
              <input
                data-testid="vault-setup-pass"
                type="password"
                autoComplete="new-password"
                spellCheck={false}
                autoCapitalize="none"
                required
                minLength={10}
                value={setupPass}
                onChange={(e) => setSetupPass(e.target.value)}
                placeholder="Enter strong master passphrase..."
                className="liquid-input w-full rounded-xl px-3.5 py-2.5 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">
                Confirm Master Password
              </label>
              <input
                data-testid="vault-setup-confirm"
                type="password"
                autoComplete="new-password"
                spellCheck={false}
                autoCapitalize="none"
                required
                minLength={10}
                value={setupConfirm}
                onChange={(e) => setSetupConfirm(e.target.value)}
                placeholder="Re-enter master passphrase..."
                className="liquid-input w-full rounded-xl px-3.5 py-2.5 text-sm"
              />
            </div>

            <GlassButton
              type="submit"
              variant="primary"
              size="lg"
              className="w-full"
              testId="vault-init-submit-btn"
            >
              <KeyRound className="w-4 h-4" /> Create Encrypted Vault
            </GlassButton>
          </form>
        </GlassCard>
      )}

      {/* LOCKED SCREEN */}
      {status.initialized && !status.unlocked && (
        <GlassCard className="max-w-md mx-auto p-7 space-y-5" testId="vault-locked-card">
          <div className="text-center space-y-2">
            <div className="w-14 h-14 rounded-2xl accent-pill flex items-center justify-center mx-auto">
              <Lock className="w-7 h-7" />
            </div>
            <h2 className="text-xl font-bold">Private Vault Locked</h2>
            <p className="text-xs text-[var(--text-muted)]">
              {status.item_count} encrypted record(s) protected by XChaCha20-Poly1305
            </p>
          </div>

          {!recoverMode ? (
            <form onSubmit={handleUnlock} className="space-y-3.5">
              <input
                data-testid="vault-unlock-pass"
                type="password"
                autoComplete="current-password"
                spellCheck={false}
                required
                value={unlockPass}
                onChange={(e) => setUnlockPass(e.target.value)}
                placeholder="Enter Master Password..."
                className="liquid-input w-full rounded-xl px-4 py-2.5 text-sm"
              />

              <GlassButton
                type="submit"
                variant="primary"
                size="lg"
                className="w-full"
                onClick={(e) => fireButtonFx(e, 'unlock')}
                testId="vault-unlock-btn"
              >
                Unlock Vault
              </GlassButton>
              <div className="text-center">
                <button
                  type="button"
                  onClick={() => setRecoverMode(true)}
                  className="text-xs text-[var(--nexus-accent-ink)] hover:underline"
                >
                  Lost your credentials? Recover with Emergency Recovery Key
                </button>
                <p className="text-[10px] text-[var(--text-muted)] mt-1.5 leading-snug px-2">
                  Recovery restores access with a fresh master password chosen by you.
                  Your encrypted data is never lost by recovery.
                </p>
              </div>
            </form>
          ) : (
            <form onSubmit={handleRecover} className="space-y-3">
              <div>
                <label className="block text-xs mb-1">Emergency Recovery Key</label>
                <input
                  type="text"
                  required
                  value={recoveryKeyInput}
                  onChange={(e) => setRecoveryKeyInput(e.target.value)}
                  placeholder="NEXUS-XXXX-XXXX-..."
                  className="liquid-input w-full rounded-xl px-3.5 py-2 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-xs mb-1">New Master Password (min 10 chars)</label>
                <input
                  type="password"
                  required
                  minLength={10}
                  value={newMasterPass}
                  onChange={(e) => setNewMasterPass(e.target.value)}
                  placeholder="Enter new master password..."
                  className="liquid-input w-full rounded-xl px-3.5 py-2 text-sm"
                />
              </div>
              <div className="flex gap-2">
                <GlassButton
                  variant="ghost"
                  className="flex-1"
                  onClick={() => setRecoverMode(false)}
                >
                  Back
                </GlassButton>
                <GlassButton type="submit" variant="primary" className="flex-1">
                  Recover Vault
                </GlassButton>
              </div>
            </form>
          )}
        </GlassCard>
      )}

      {/* UNLOCKED VAULT WORKSPACE */}
      {status.initialized && status.unlocked && (
        <div className="space-y-4" data-testid="vault-unlocked-workspace">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="nexus-module-header-badge">
                <Unlock className="w-5 h-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-2xl font-bold tracking-tight">Private Vault</h2>
                  <StatusBadge label="Unlocked" tone="success" />
                </div>
                <p className="text-xs text-[var(--text-muted)] mt-0.5">
                  Auto-locks after {status.auto_lock_minutes}m inactivity • Clipboard clears after{' '}
                  {settings.clipboard_auto_clear_secs}s
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <GlassButton
                size="sm"
                variant="secondary"
                onClick={() => setChangePassOpen(true)}
                testId="vault-change-pass-btn"
              >
                <KeyRound className="w-3.5 h-3.5" /> Change Password
              </GlassButton>
              <GlassButton
                size="sm"
                variant="secondary"
                onClick={() => setBackupModalOpen(true)}
                testId="vault-backup-btn"
              >
                <Download className="w-3.5 h-3.5" /> Encrypted Backup
              </GlassButton>
              <GlassButton
                size="sm"
                variant="secondary"
                onClick={handleLock}
                testId="vault-lock-btn"
              >
                <Lock className="w-3.5 h-3.5" /> Lock Vault
              </GlassButton>
              <GlassButton
                size="sm"
                variant="primary"
                onClick={openNewItem}
                testId="vault-new-item-btn"
              >
                <Plus className="w-4 h-4" /> New Record
              </GlassButton>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Categories & Folders Sidebar */}
            <GlassCard className="lg:col-span-3 space-y-4 p-4">
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                    Categories
                  </span>
                  <button
                    type="button"
                    onClick={() => setCatModalOpen(true)}
                    className="text-xs text-[var(--nexus-accent-ink)] hover:underline inline-flex items-center gap-1"
                  >
                    <FolderPlus className="w-3.5 h-3.5" /> Add
                  </button>
                </div>
                <div className="space-y-1">
                  {['All', ...status.categories].map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setCategory(cat)}
                      className={`w-full text-left px-3 py-1.5 rounded-xl text-xs font-medium transition-colors ${
                        category === cat
                          ? 'accent-pill'
                          : 'text-[var(--text-secondary)] glass-hover'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              </div>

              <div className="pt-3 border-t border-[var(--glass-border)] space-y-2">
                <label className="block text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Folder Filter
                </label>
                <select
                  value={folder}
                  onChange={(e) => setFolder(e.target.value)}
                  className="liquid-input w-full rounded-xl px-2.5 py-1.5 text-xs"
                >
                  <option value="All">All Folders</option>
                  {status.folders.map((f) => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
                </select>
                <label className="flex items-center gap-2 text-xs cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={favoritesOnly}
                    onChange={(e) => setFavoritesOnly(e.target.checked)}
                    className="rounded accent-[var(--nexus-accent)]"
                  />
                  Favorites only
                </label>
              </div>
            </GlassCard>

            {/* Vault Items List */}
            <div className="lg:col-span-9 space-y-3">
              <div className="relative">
                <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search decrypted titles, usernames, emails, tags, notes..."
                  className="liquid-input w-full rounded-xl pl-10 pr-4 py-2.5 text-sm"
                />
              </div>

              {items.length === 0 ? (
                <GlassCard className="text-center py-12">
                  <ShieldCheck className="w-9 h-9 text-[var(--nexus-accent-ink)] mx-auto mb-2 opacity-75" />
                  <div className="text-sm font-semibold">No records in this view</div>
                  <p className="text-xs text-[var(--text-muted)] mt-1">
                    Click "New Record" to store an encrypted password, login, or private note.
                  </p>
                </GlassCard>
              ) : (
                items.map((item) => {
                  const isRevealed = Boolean(revealedIds[item.id]);
                  return (
                    <GlassCard key={item.id} className="p-4 space-y-2.5">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            {item.favorite && (
                              <Star className="w-4 h-4 fill-amber-400 text-amber-400 shrink-0" />
                            )}
                            <span className="font-semibold text-sm">{item.data.title}</span>
                            <StatusBadge label={item.category} tone="accent" />
                            <StatusBadge label={item.folder} tone="neutral" />
                            {item.data.credential_type && CREDENTIAL_TYPE_LABELS[item.data.credential_type] && (
                              <span
                                data-testid="vault-item-type-badge"
                                className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-md accent-pill text-[var(--nexus-accent-ink)]"
                              >
                                {item.data.credential_type === 'email_password' && <Mail className="w-3 h-3" />}
                                {item.data.credential_type === 'code_password' && <Hash className="w-3 h-3" />}
                                {item.data.credential_type === 'access_key' && <Fingerprint className="w-3 h-3" />}
                                {CREDENTIAL_TYPE_LABELS[item.data.credential_type]}
                              </span>
                            )}
                          </div>
                          {(item.data.username || item.data.email) && (
                            <div className="text-xs text-[var(--text-secondary)] mt-1">
                              {item.data.username}
                              {item.data.username && item.data.email ? ' • ' : ''}
                              {item.data.email}
                            </div>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          {item.data.username && (
                            <GlassButton
                              size="sm"
                              variant="secondary"
                              onClick={() =>
                                onCopySensitive(item.data.username, `${item.data.title} Username`)
                              }
                            >
                              <Copy className="w-3.5 h-3.5" /> User
                            </GlassButton>
                          )}
                          {item.data.password && (
                            <>
                              <GlassButton
                                size="sm"
                                variant="secondary"
                                testId="vault-copy-pw-btn"
                                onClick={() =>
                                  onCopySensitive(
                                    item.data.password,
                                    `${item.data.title} Password`
                                  )
                                }
                              >
                                <Copy className="w-3.5 h-3.5" /> Password
                              </GlassButton>
                              <GlassButton
                                size="sm"
                                variant="ghost"
                                onClick={() =>
                                  setRevealedIds((prev) => ({
                                    ...prev,
                                    [item.id]: !isRevealed,
                                  }))
                                }
                              >
                                {isRevealed ? (
                                  <EyeOff className="w-3.5 h-3.5" />
                                ) : (
                                  <Eye className="w-3.5 h-3.5" />
                                )}
                              </GlassButton>
                            </>
                          )}
                          <GlassButton
                            size="sm"
                            variant="ghost"
                            onClick={() => openEditItem(item)}
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </GlassButton>
                          <GlassButton
                            size="sm"
                            variant="ghost"
                            onClick={() => setDeleteConfirmId(item.id)}
                          >
                            <Trash2 className="w-3.5 h-3.5 text-rose-400" />
                          </GlassButton>
                        </div>
                      </div>

                      {isRevealed && item.data.password && (
                        <div className="liquid-glass-subtle rounded-xl px-3 py-2 font-mono text-xs break-all">
                          {item.data.password}
                        </div>
                      )}

                      {item.data.notes && !settings.redact_previews && (
                        <p className="text-xs text-[var(--text-muted)] line-clamp-2">
                          {item.data.notes}
                        </p>
                      )}

                      {item.tags.length > 0 && (
                        <div className="flex flex-wrap gap-1 pt-0.5">
                          {item.tags.map((tag) => (
                            <span
                              key={tag}
                              className="text-[11px] px-2 py-0.5 rounded-md glass-track text-[var(--text-muted)]"
                            >
                              #{tag}
                            </span>
                          ))}
                        </div>
                      )}
                    </GlassCard>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* Item Editor Modal with Integrated CSPRNG Password Generator */}
      <GlassModal
        open={editorOpen}
        title={editId ? 'Edit Vault Record' : 'New Encrypted Vault Record'}
        subtitle="Encrypted in Rust with XChaCha20-Poly1305 and per-record AAD binding."
        onClose={() => setEditorOpen(false)}
        maxWidth="max-w-2xl"
      >
        <form onSubmit={saveItem} className="space-y-3.5">
          {/* NEX-6 corrected: what kind of access is being SAVED inside the vault */}
          <div className="space-y-2">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
              Saved access type
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {(
                [
                  ['', 'Generic', ShieldCheck, 'generic'],
                  ['email_password', 'Email + Password', Mail, 'email'],
                  ['code_password', 'Code + Password', Hash, 'code'],
                  ['access_key', 'Access Key', Fingerprint, 'key'],
                ] as const
              ).map(([id, label, Icon, tid]) => {
                const selected = credType === id;
                return (
                  <button
                    key={tid}
                    type="button"
                    data-testid={`vault-cred-type-${tid}`}
                    onClick={() => setCredType(id)}
                    className={`flex items-center justify-center gap-1.5 rounded-xl border px-2.5 py-2 text-[11px] font-semibold transition-all ${
                      selected
                        ? 'border-[var(--nexus-accent)] bg-[var(--nexus-accent-soft)]'
                        : 'border-[var(--solid-card-border)] hover:border-[var(--nexus-accent)]/50'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{label}</span>
                  </button>
                );
              })}
            </div>
            {credType === 'email_password' && (
              <p className="text-[10.5px] text-[var(--text-muted)]">
                Saved as an Email + Password access: the email identifies the service login, the
                password stays encrypted with the Vault key.
              </p>
            )}
            {credType === 'code_password' && (
              <p className="text-[10.5px] text-[var(--text-muted)]">
                Saved as a Code + Password access: BOTH the code/PIN and the password are stored
                together, exactly as the service requires them.
              </p>
            )}
            {credType === 'access_key' && (
              <p className="text-[10.5px] text-[var(--text-muted)]">
                Saved as a standalone Access Key (API keys, tokens, license keys). Losing it means
                losing that access — store a backup outside NEXUS too.
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs mb-1">Title *</label>
              <input
                data-testid="vault-item-title"
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. GitHub Production Account"
                className="liquid-input w-full rounded-xl px-3.5 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs mb-1">Category</label>
              <select
                value={itemCategory}
                onChange={(e) => setItemCategory(e.target.value)}
                className="liquid-input w-full rounded-xl px-3 py-2 text-sm"
              >
                {status.categories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {credType === '' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs mb-1">Username</label>
                <input
                  data-testid="vault-item-username"
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="liquid-input w-full rounded-xl px-3.5 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs mb-1">Email Address</label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="liquid-input w-full rounded-xl px-3.5 py-2 text-sm"
                />
              </div>
            </div>
          )}

          {credType === 'email_password' && (
            <div>
              <label className="block text-xs mb-1">Email Address *</label>
              <input
                data-testid="vault-item-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="login@example.com"
                autoComplete="email"
                className="liquid-input w-full rounded-xl px-3.5 py-2 text-sm"
              />
            </div>
          )}

          {credType === 'code_password' && (
            <div>
              <label className="block text-xs mb-1">Code / PIN *</label>
              <input
                data-testid="vault-item-code"
                type="text"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="The code required together with the password"
                autoComplete="off"
                className="liquid-input w-full rounded-xl px-3.5 py-2 text-sm tracking-widest"
              />
            </div>
          )}

          {credType === 'access_key' && (
            <div>
              <label className="block text-xs mb-1">Access Key *</label>
              <input
                data-testid="vault-item-key"
                type="text"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Paste or generate the key..."
                autoComplete="off"
                className="liquid-input w-full rounded-xl px-3.5 py-2 text-sm font-mono tracking-wider"
              />
            </div>
          )}

          {/* Password + Generator */}
          <div className="liquid-glass-subtle rounded-xl p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-medium">
              {credType === 'access_key'
                ? 'Access Key'
                : credType === 'email_password' || credType === 'code_password'
                  ? 'Password'
                  : 'Password / Secret'}
            </label>
              <GlassButton
                size="sm"
                variant="secondary"
                onClick={runPasswordGen}
                testId="vault-generate-pw-btn"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Generate CSPRNG Password
              </GlassButton>
            </div>
            <div className="relative">
              <input
                data-testid="vault-item-password"
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="liquid-input w-full rounded-xl pl-3.5 pr-10 py-2 text-sm font-mono"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--text-muted)]">
              <label className="flex items-center gap-1.5">
                Length:
                <input
                  type="number"
                  min={8}
                  max={64}
                  value={genLength}
                  onChange={(e) => setGenLength(Number(e.target.value))}
                  className="liquid-input w-14 rounded px-1.5 py-0.5 text-center"
                />
              </label>
              <label className="flex items-center gap-1 cursor-pointer">
                <input type="checkbox" checked={genUpper} onChange={(e) => setGenUpper(e.target.checked)} /> A-Z
              </label>
              <label className="flex items-center gap-1 cursor-pointer">
                <input type="checkbox" checked={genLower} onChange={(e) => setGenLower(e.target.checked)} /> a-z
              </label>
              <label className="flex items-center gap-1 cursor-pointer">
                <input type="checkbox" checked={genDigits} onChange={(e) => setGenDigits(e.target.checked)} /> 0-9
              </label>
              <label className="flex items-center gap-1 cursor-pointer">
                <input type="checkbox" checked={genSymbols} onChange={(e) => setGenSymbols(e.target.checked)} /> !@#
              </label>
              <label className="flex items-center gap-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={genNoAmbiguous}
                  onChange={(e) => setGenNoAmbiguous(e.target.checked)}
                />
                No Ambiguous
              </label>
              {genInfo && (
                <span className="text-emerald-400 font-medium ml-auto">
                  {genInfo.entropy_bits} bits • {genInfo.strength}
                </span>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs mb-1">Website URL</label>
              <input
                type="text"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://..."
                className="liquid-input w-full rounded-xl px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs mb-1">Folder</label>
              <input
                type="text"
                value={itemFolder}
                onChange={(e) => setItemFolder(e.target.value)}
                placeholder="General / Work / Personal"
                className="liquid-input w-full rounded-xl px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs mb-1">Tags (comma-separated)</label>
              <input
                type="text"
                value={itemTags}
                onChange={(e) => setItemTags(e.target.value)}
                placeholder="ssh, banking, 2fa"
                className="liquid-input w-full rounded-xl px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs mb-1">Encrypted Notes & Private Information</label>
            <textarea
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="liquid-input w-full rounded-xl p-3 text-sm"
            />
          </div>

          <div className="flex items-center justify-between pt-2">
            <label className="flex items-center gap-2 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={itemFavorite}
                onChange={(e) => setItemFavorite(e.target.checked)}
                className="rounded accent-[var(--nexus-accent)]"
              />
              Mark as Favorite
            </label>
            <div className="flex gap-2">
              <GlassButton variant="ghost" onClick={() => setEditorOpen(false)}>
                Cancel
              </GlassButton>
              <GlassButton type="submit" variant="primary" testId="vault-save-item-btn">
                Save Encrypted Record
              </GlassButton>
            </div>
          </div>
        </form>
      </GlassModal>

      {/* Custom Category Modal */}
      <GlassModal
        open={catModalOpen}
        title="Add Custom Vault Category"
        onClose={() => setCatModalOpen(false)}
        maxWidth="max-w-sm"
      >
        <form onSubmit={addCustomCategory} className="space-y-3">
          <input
            type="text"
            required
            value={newCatName}
            onChange={(e) => setNewCatName(e.target.value)}
            placeholder="e.g. API Keys & Licenses"
            className="liquid-input w-full rounded-xl px-3.5 py-2 text-sm"
          />
          <div className="flex justify-end gap-2">
            <GlassButton variant="ghost" onClick={() => setCatModalOpen(false)}>
              Cancel
            </GlassButton>
            <GlassButton type="submit" variant="primary">
              Create Category
            </GlassButton>
          </div>
        </form>
      </GlassModal>

      {/* Encrypted Backup & Restore Modal */}
      <GlassModal
        open={backupModalOpen}
        title="Encrypted Vault Backup & Restore"
        subtitle="Exports an authenticated .nxvault container protected by Argon2id + XChaCha20-Poly1305."
        onClose={() => setBackupModalOpen(false)}
      >
        <div className="space-y-5 text-xs">
          <div className="space-y-2.5">
            <div className="font-semibold text-sm text-[var(--text-primary)]">
              1. Export Encrypted Backup
            </div>
            <input
              type="password"
              value={backupPass}
              onChange={(e) => setBackupPass(e.target.value)}
              placeholder="Backup encryption passphrase (min 10 chars)..."
              className="liquid-input w-full rounded-xl px-3.5 py-2 text-sm"
            />
            <GlassButton
              variant="primary"
              disabled={backupPass.length < 10}
              onClick={handleExportBackup}
            >
              <Download className="w-3.5 h-3.5" /> Export .nxvault File
            </GlassButton>
          </div>

          <div className="pt-4 border-t border-[var(--glass-border)] space-y-2.5">
            <div className="font-semibold text-sm text-[var(--text-primary)]">
              2. Restore from Encrypted Backup
            </div>
            <label className="inline-flex items-center gap-2 cursor-pointer liquid-glass-subtle px-3 py-2 rounded-xl">
              <Upload className="w-4 h-4 text-[var(--nexus-accent-ink)]" />
              <span>{restoreFilePath ? 'Backup File Selected' : 'Select .nxvault File'}</span>
              <input
                type="file"
                accept=".nxvault,application/json"
                className="hidden"
                onChange={(e) => handleStageRestoreFile(e.target.files)}
              />
            </label>
            <input
              type="password"
              value={restorePass}
              onChange={(e) => setRestorePass(e.target.value)}
              placeholder="Enter backup decryption passphrase..."
              className="liquid-input w-full rounded-xl px-3.5 py-2 text-sm"
            />
            <GlassButton
              variant="secondary"
              disabled={!restoreFilePath || restorePass.length < 10}
              onClick={handleRestoreBackup}
            >
              Restore Records
            </GlassButton>
          </div>
        </div>
      </GlassModal>

      {/* Change Master Password Modal */}
      <GlassModal
        open={changePassOpen}
        title="Rotate Vault Master Password"
        subtitle="Re-wraps your Vault DEK with a fresh Argon2id salt & XChaCha20-Poly1305 nonce without exposing stored items."
        onClose={() => setChangePassOpen(false)}
        maxWidth="max-w-md"
      >
        <form onSubmit={handleChangeMasterPassword} className="space-y-3.5">
          <div>
            <label className="block text-xs mb-1">Current Master Password</label>
            <input
              type="password"
              required
              value={currentMasterPass}
              onChange={(e) => setCurrentMasterPass(e.target.value)}
              className="liquid-input w-full rounded-xl px-3.5 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs mb-1">New Master Password (min 10 characters)</label>
            <input
              type="password"
              required
              minLength={10}
              value={nextMasterPass}
              onChange={(e) => setNextMasterPass(e.target.value)}
              className="liquid-input w-full rounded-xl px-3.5 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs mb-1">Confirm New Master Password</label>
            <input
              type="password"
              required
              minLength={10}
              value={nextMasterConfirm}
              onChange={(e) => setNextMasterConfirm(e.target.value)}
              className="liquid-input w-full rounded-xl px-3.5 py-2 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <GlassButton variant="ghost" onClick={() => setChangePassOpen(false)}>
              Cancel
            </GlassButton>
            <GlassButton type="submit" variant="primary">
              Update Master Password
            </GlassButton>
          </div>
        </form>
      </GlassModal>

      <ConfirmDialog
        open={Boolean(deleteConfirmId)}
        title="Delete Encrypted Record?"
        message="This record will be permanently removed from your local Private Vault database."
        confirmLabel="Delete Permanently"
        danger
        onCancel={() => setDeleteConfirmId(null)}
        onConfirm={confirmDeleteItem}
      />
    </div>
  );
};
