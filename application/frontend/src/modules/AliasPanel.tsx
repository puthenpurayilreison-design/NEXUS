/** Permanent addy.io forwarding addresses. Accounts reuses the same connection controls. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Copy, Mail, Pencil, Trash2 } from 'lucide-react';
import { copyTextToClipboard, nexusRpc, formatBytes, openExternalUrl } from '../api/client';
import { ActionMenu } from '../components/ActionMenu';
import { ConfirmDialog, GlassButton, GlassModal, isMotionDisabled } from '../components/GlassUI';
import { Group, Pick, Row } from '../components/Rows';
import { island } from '../island';
import '../styles/aliases.css';

interface Account {
  username: string;
  plan: string | null;
  shared_alias_count: number;
  shared_alias_limit: number | null;
  bandwidth_used: number;
  bandwidth_limit: number | null;
}
interface Status {
  connected: boolean;
  account: Account | null;
}
interface Address {
  id: string;
  email: string;
  active: boolean;
  description: string | null;
  emails_forwarded: number;
}
interface List {
  aliases: Address[];
  next: boolean;
}
interface Options {
  domains: string[];
  default_domain: string | null;
  default_format: string | null;
}
type Editor = { kind: 'new'; options: Options } | { kind: 'edit'; id: string };
const formats = {
  random_characters: 'Random characters',
  random_words: 'Random words',
  uuid: 'Unique identifier',
  random_noun: 'Random noun',
  random_male_name: 'Random male name',
  random_female_name: 'Random female name',
};

function Usage({ label, used, limit, bytes = false }: { label: string; used: number; limit: number | null; bytes?: boolean }) {
  const show = (n: number) => (bytes ? formatBytes(n) : n.toLocaleString());
  return (
    <div className="alias-meter">
      <span>{label}</span>
      <strong>
        {show(used)}
        {limit !== null && limit > 0 ? ` / ${show(limit)}` : ' used'}
      </strong>
      {limit !== null && limit > 0 && <progress aria-label={label} value={used} max={limit} />}
    </div>
  );
}

export function AliasPanel({ accountOnly = false }: { accountOnly?: boolean }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [list, setList] = useState<List | null>(null);
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [key, setKey] = useState('');
  const [show, setShow] = useState(false);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [description, setDescription] = useState('');
  const [domain, setDomain] = useState('');
  const [format, setFormat] = useState('');
  const [remove, setRemove] = useState<Address | null>(null);
  const locked = useRef(false);
  const still = isMotionDisabled();
  const run = useCallback(async (fn: () => Promise<void>) => {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not complete this action.');
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }, []);
  const refresh = useCallback(
    async (n: number, known?: Status) => {
      const s = known ?? (await nexusRpc<Status>('alias_status'));
      setStatus(s);
      if (s.connected && !accountOnly) {
        const data = await nexusRpc<List>('alias_list', { page: n });
        setList(data);
        setPage(n);
      } else {
        setList(null);
        setPage(1);
      }
    },
    [accountOnly],
  );
  useEffect(() => {
    void run(() => refresh(1));
  }, [refresh, run]);
  const disconnect = () =>
    run(async () => {
      await refresh(1, await nexusRpc<Status>('alias_disconnect'));
      setKey('');
      setShow(false);
    });
  const openNew = () =>
    run(async () => {
      const options = await nexusRpc<Options>('alias_options');
      setDomain(options.default_domain ?? options.domains[0] ?? '');
      setDescription('');
      setFormat('');
      setEditor({ kind: 'new', options });
    });
  const save = () =>
    run(async () => {
      if (!editor) return;
      if (editor.kind === 'new') await nexusRpc('alias_create', { description, domain, format: format || null });
      else await nexusRpc('alias_edit', { id: editor.id, description });
      setEditor(null);
      await refresh(editor.kind === 'new' ? 1 : page);
    });
  const copy = async (email: string) => {
    const copied = await copyTextToClipboard(email);
    island.alert({ kind: copied ? 'copy' : 'error', title: copied ? 'Address copied' : 'Could not copy the address' });
  };
  const warning = error && (
    <p role="alert" className="alias-error" data-testid="alias-error">
      {error}
    </p>
  );
  const a = status?.account;
  return (
    <div className="alias-pane" aria-busy={busy}>
      {!editor && warning}
      {!status && !error && <p role="status">Reading account…</p>}
      {!status && error && (
        <div className="alias-actions">
          <GlassButton disabled={busy} onClick={() => run(() => refresh(1))}>
            Try again
          </GlassButton>
          <GlassButton disabled={busy} onClick={disconnect}>
            Forget stored key
          </GlassButton>
        </div>
      )}
      {status && !a && (
        <Group title="Connect to addy.io">
          <form
            className="alias-form"
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                const submitted = key;
                setKey('');
                setShow(false);
                await refresh(1, await nexusRpc<Status>('alias_connect', { key: submitted }));
              });
            }}
          >
            <Mail aria-hidden="true" size={28} />
            <h3>One address per site</h3>
            <p>Permanent addresses that forward to your real email. One per site, switch any off in one tap.</p>
            <label>
              API key
              <input
                type={show ? 'text' : 'password'}
                value={key}
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => setKey(e.target.value)}
                data-testid="alias-key"
              />
            </label>
            <div className="alias-actions">
              <GlassButton type="submit" variant="primary" data-testid="alias-connect" disabled={busy || !key.trim()}>
                Connect
              </GlassButton>
              <button type="button" className="rw-btn" aria-pressed={show} onClick={() => setShow(!show)}>
                {show ? 'Hide key' : 'Show key'}
              </button>
            </div>
            <button type="button" className="rw-btn" onClick={() => openExternalUrl('https://app.addy.io/settings/api')}>
              Get a free key at addy.io ↗
            </button>
          </form>
        </Group>
      )}
      {a && (
        <>
          <Group title="addy.io account">
            <Row title={a.username} note={a.plan}>
              <button type="button" className="rw-btn" disabled={busy} data-testid="alias-disconnect" onClick={disconnect}>
                Disconnect
              </button>
            </Row>
            <div className="alias-usage">
              <Usage label="Shared aliases" used={a.shared_alias_count} limit={a.shared_alias_limit} />
              <Usage bytes label="Mail this month" used={a.bandwidth_used} limit={a.bandwidth_limit} />
            </div>
          </Group>
          {!accountOnly && (
            <Group
              title="Your aliases"
              testId="alias-list"
              end={
                <GlassButton variant="primary" data-testid="alias-new" disabled={busy} onClick={openNew}>
                  New alias
                </GlassButton>
              }
            >
              {!list && (
                <Row title={busy ? 'Reading aliases…' : 'Could not read aliases'}>
                  {!busy && (
                    <button className="rw-btn" onClick={() => run(() => refresh(page))}>
                      Try again
                    </button>
                  )}
                </Row>
              )}
              {list?.aliases.length === 0 && (
                <Row title="No aliases yet" note="Create an address for the next site you sign up for." />
              )}
              <AnimatePresence initial={false}>
                {list?.aliases.map((r) => (
                  <motion.div
                    key={r.id}
                    className="alias-address"
                    data-active={r.active}
                    initial={still ? false : { y: -12, opacity: 0 }}
                    animate={{ y: 0, x: 0, opacity: 1 }}
                    exit={still ? undefined : { x: -20, opacity: 0 }}
                    transition={still ? { duration: 0 } : { type: 'spring', stiffness: 320, damping: 30 }}
                  >
                    <div>
                      <strong>{r.email}</strong>
                      {r.description && <span>{r.description}</span>}
                      <small>{r.emails_forwarded} forwarded</small>
                    </div>
                    <label className="rw-switch">
                      <input
                        type="checkbox"
                        role="switch"
                        aria-label={`Forward ${r.email}`}
                        checked={r.active}
                        disabled={busy}
                        data-testid="alias-active"
                        onChange={() =>
                          run(async () => {
                            await nexusRpc('alias_set_active', { id: r.id, active: !r.active });
                            await refresh(page);
                          })
                        }
                      />
                      <i aria-hidden="true" />
                    </label>
                    <ActionMenu
                      label={`Actions for ${r.email}`}
                      testId="alias-actions"
                      off={busy}
                      actions={[
                        { id: 'copy', label: 'Copy', icon: Copy, run: () => void copy(r.email) },
                        {
                          id: 'edit',
                          label: 'Edit description',
                          icon: Pencil,
                          run: () => {
                            setError('');
                            setEditor({ kind: 'edit', id: r.id });
                            setDescription(r.description ?? '');
                          },
                        },
                        { id: 'delete', label: 'Delete', icon: Trash2, danger: true, run: () => setRemove(r) },
                      ]}
                    />
                  </motion.div>
                ))}
              </AnimatePresence>
              {(page > 1 || list?.next) && (
                <div className="alias-actions">
                  <GlassButton disabled={busy || page === 1} onClick={() => run(() => refresh(page - 1))}>
                    Previous
                  </GlassButton>
                  <span>Page {page}</span>
                  <GlassButton disabled={busy || !list?.next} onClick={() => run(() => refresh(page + 1))}>
                    Next
                  </GlassButton>
                </div>
              )}
            </Group>
          )}
        </>
      )}
      <GlassModal
        open={!!editor}
        title={editor?.kind === 'new' ? 'New alias' : 'Edit description'}
        maxWidth="max-w-md"
        onClose={() => !busy && setEditor(null)}
      >
        <form
          className="alias-form"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          {warning}
          <label>
            Description
            <input
              autoFocus
              placeholder="Amazon"
              data-testid="alias-description"
              maxLength={200}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </label>
          {editor?.kind === 'new' && (
            <>
              <label>
                Domain
                <Pick value={domain} onChange={(e) => setDomain(e.target.value)}>
                  {editor.options.domains.map((d) => (
                    <option key={d}>{d}</option>
                  ))}
                </Pick>
              </label>
              <label>
                Format
                <Pick value={format} onChange={(e) => setFormat(e.target.value)}>
                  <option value="">Account default</option>
                  {Object.entries(formats).map(([id, label]) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
                </Pick>
              </label>
            </>
          )}
          <GlassButton
            type="submit"
            variant="primary"
            data-testid="alias-save"
            disabled={busy || (editor?.kind === 'new' && !domain)}
          >
            {editor?.kind === 'new' ? 'Create alias' : 'Save'}
          </GlassButton>
        </form>
      </GlassModal>
      <ConfirmDialog
        open={!!remove}
        title="Delete this alias?"
        message={`${remove?.email ?? ''} will stop receiving mail. You cannot undo this in NEXUS.`}
        confirmLabel="Delete"
        confirmTestId="alias-delete"
        danger
        onCancel={() => setRemove(null)}
        onConfirm={() => {
          if (remove)
            void run(async () => {
              setRemove(null);
              await nexusRpc('alias_delete', { id: remove.id });
              await refresh(list?.aliases.length === 1 && page > 1 ? page - 1 : page);
            });
        }}
      />
    </div>
  );
}
