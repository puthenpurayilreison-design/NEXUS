/** Send a picked file or a completed download, then share its expiring link. */
import { Tide } from '../components/sea';
import { PageTitle } from '../components/PageHead';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Copy, FileCheck2, Link2, QrCode, Send, Trash2, Upload } from 'lucide-react';
import { motion } from 'framer-motion';
import { copyTextToClipboard, formatBytes, formatEta, formatSpeed, nexusRpc, stageWorkspaceFile } from '../api/client';
import { ActionMenu } from '../components/ActionMenu';
import { GlassButton, ConfirmDialog, GlassModal, SegmentedGlassBar, isMotionDisabled } from '../components/GlassUI';
import { Win } from '../components/Win';
import { Showcase } from '../components/Showcase';
import { ExpireScene, LinkScene, ShareQrScene } from '../components/showcaseTools';
import { Group, Pick, Row } from '../components/Rows';
import { island } from '../island';
import { pokeActivity } from '../state/activity';
import { useHandoff } from '../utils/handoff';
import { onPhone } from '../utils/phone';
import type { DownloadOverview, MediaHistoryEntry } from '../types/nexus';
import '../styles/transfers.css';
import { LANG } from '../utils/lang';

/** What the person reads for each state of a transfer. */
const STATUS_WORD: Record<string, string> = { uploading: 'Sending', ready: 'Ready', expired: 'Expired', deleted: 'Deleted', failed: 'Not sent' };

interface Status {
  has_key: boolean;
  litterbox_limit: number;
  share_online: boolean;
}
interface Transfer {
  id: string;
  name: string;
  size: number;
  status: string;
  direct: string | null;
  share: string | null;
  expires: string | null;
  error: string | null;
  service: string;
  sent: number;
  speed_bps: number | null;
}
type Picked = { name: string; size: number | null; path?: string; file?: File };
type Ticket = { name: string; url: string; svg: string };
const say = (e: unknown) => (e instanceof Error ? e.message : 'Could not finish this action.');
const nameOf = (s: string) => s.split(/[\\/]/).pop() || s;
async function copy(url: string) {
  const ok = await copyTextToClipboard(url);
  island.alert({ kind: ok ? 'clipboard' : 'error', title: ok ? 'Ready, link copied' : 'Could not copy the link' });
}
/** Rings that spread from the file, like a sonar: still while nothing goes out. The arc is what has really been sent. */
const Sonar = ({ state, part }: { state: 'idle' | 'ready' | 'sending'; part: number | null }) => (
  <span className="tr-sonar" data-state={state} aria-hidden="true">
    <i /><i /><i />
    <svg viewBox="0 0 120 120">
      <circle cx="60" cy="60" r="38" />
      {part !== null && <circle cx="60" cy="60" r="38" pathLength={100} strokeDasharray={`${Math.min(100, part * 100)} 100`} data-part="true" transform="rotate(-90 60 60)" />}
    </svg>
    <b key={state}>{state === 'ready' ? <FileCheck2 className="nx-draw" strokeWidth={1.7} /> : state === 'sending' ? <Send className="nx-draw" strokeWidth={1.7} /> : <Upload strokeWidth={1.7} />}</b>
  </span>
);

export function Transfers() {
  const [status, setStatus] = useState<Status | null>(null),
    [jobs, setJobs] = useState<Transfer[]>([]),
    [recent, setRecent] = useState<Picked[]>([]);
  const [picked, setPicked] = useState<Picked | null>(null),
    [service, setService] = useState('auto'),
    [expiry, setExpiry] = useState('24h');
  const [busy, setBusy] = useState(false),
    [stage, setStage] = useState<number | null>(null),
    [error, setError] = useState('');
  const [ticket, setTicket] = useState<Ticket | null>(null),
    [remove, setRemove] = useState<Transfer | null>(null);
  const input = useRef<HTMLInputElement>(null),
    sending = useRef(false),
    abort = useRef<AbortController | null>(null),
    auto = useRef<string | null>(null);
  const openTicket = async (r: Transfer) => {
    const qr = await nexusRpc<{ url: string; svg: string }>('transfers_qr', { id: r.id });
    setTicket({ ...qr, name: r.name });
  };
  const load = useCallback(async () => {
    const rows = await nexusRpc<Transfer[]>('transfers_list');
    setJobs(rows);
    const mine = rows.find((r) => r.id === auto.current);
    if (mine && mine.status !== 'uploading') {
      auto.current = null;
      if (mine.status === 'ready' && mine.share) {
        await copy(mine.share);
        await openTicket(mine);
      } else if (mine.status === 'failed') {
        setError(mine.error || 'Upload failed.');
      }
    }
  }, []);
  const init = useCallback(async () => {
    setError('');
    try {
      const [s, dl, media] = await Promise.all([
        nexusRpc<Status>('transfers_status'),
        nexusRpc<DownloadOverview>('downloads_overview'),
        nexusRpc<MediaHistoryEntry[]>('media_history', { limit: 20 }),
      ]);
      setStatus(s);
      setRecent(
        [
          ...media
            .filter((r) => r.status === 'completed' && r.output_path && !r.file_missing)
            .map((r) => ({ path: r.output_path!, name: nameOf(r.output_path!), size: r.size_bytes ?? null })),
          ...dl.items
            .filter((r) => r.status === 'completed')
            .map((r) => ({ path: r.final_path, name: r.filename, size: r.total_bytes ?? r.downloaded_bytes })),
        ].slice(0, 8),
      );
      await load();
    } catch (e) {
      setError(say(e));
    }
  }, [load]);
  useEffect(() => {
    void init();
    return () => abort.current?.abort();
  }, [init]);
  const uploading = jobs.some((r) => r.status === 'uploading');
  useEffect(() => {
    if (!uploading) return;
    let ended = false;
    let timer: number;
    const tick = async () => {
      try {
        await load();
      } catch (e) {
        setError(say(e));
      }
      if (!ended) timer = window.setTimeout(tick, 600);
    };
    timer = window.setTimeout(tick, 400);
    return () => {
      ended = true;
      clearTimeout(timer);
    };
  }, [load, uploading]);
  useHandoff('transfers', (h) => {
    if (h.transfer) setPicked(h.transfer);
    else choose(h.files?.[0]);
  });
  const choose = (f: File | undefined) => {
    if (f && !sending.current) {
      setPicked({ file: f, name: f.name, size: f.size });
      setError('');
    }
  };
  const pixel =
    service === 'pixeldrain' || (service === 'auto' && !!picked?.size && !!status && picked.size > status.litterbox_limit);
  const accounts = () => {
    try {
      sessionStorage.setItem('nexus.settings.section', 'accounts');
    } catch {
      /* optional */
    }
    location.hash = 'settings';
  };
  const send = async () => {
    if (!picked || sending.current) return;
    sending.current = true;
    setBusy(true);
    setError('');
    const ctrl = new AbortController();
    abort.current = ctrl;
    try {
      let path = picked.path;
      if (picked.file) {
        setStage(0);
        path = (await stageWorkspaceFile(picked.file, setStage, ctrl.signal)).staged_path;
        setStage(null);
      }
      if (!path || ctrl.signal.aborted) return;
      const { id } = await nexusRpc<{ id: string }>('transfers_send', { path, service, expiry });
      auto.current = id;
      setPicked(null);
      pokeActivity();
      await load();
    } catch (e) {
      if (!ctrl.signal.aborted) setError(say(e));
    } finally {
      setStage(null);
      sending.current = false;
      setBusy(false);
      abort.current = null;
    }
  };
  const action = (fn: () => Promise<unknown>) => {
    setError('');
    void fn().catch((e) => setError(say(e)));
  };
  const sendingNow = jobs.find((j) => j.status === 'uploading');
  return (
    <div className="fw">
      <Win middle={<PageTitle id="transfers" />} right={<span className="tr-bar-note">Links expire on their own</span>}>
        <div className="tr-layout">
          <section className="tr-send">
            <Group title="Send">
              <div
                className="tr-form"
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  choose(e.dataTransfer.files[0]);
                }}
              >
                <div className="tr-pick">
                  <Sonar state={sendingNow ? 'sending' : picked ? 'ready' : 'idle'} part={sendingNow ? sendingNow.sent / Math.max(1, sendingNow.size) : stage} />
                  <strong>{picked?.name || 'Drop a file here'}</strong>
                  <small>{picked ? formatBytes(picked.size) : 'Anyone with the link can open it.'}</small>
                  <input
                    ref={input}
                    hidden
                    type="file"
                    data-testid="transfers-file"
                    onChange={(e) => {
                      choose(e.target.files?.[0]);
                      e.target.value = '';
                    }}
                  />
                  <GlassButton disabled={busy} onClick={() => input.current?.click()}>
                    Choose file
                  </GlassButton>
                </div>
                <label>
                  Service{' '}
                  <Pick value={service} disabled={busy} onChange={(e) => setService(e.target.value)}>
                    <option value="auto">Automatic</option>
                    <option value="litterbox">Litterbox</option>
                    <option value="pixeldrain">Pixeldrain</option>
                  </Pick>
                </label>
                {pixel ? (
                  <p>Pixeldrain · {status?.has_key ? 'Connected' : 'Key needed'}</p>
                ) : (
                  <SegmentedGlassBar<string>
                    ariaLabel="Link lifetime"
                    size="sm"
                    value={expiry}
                    onChange={setExpiry}
                    options={['1h', '12h', '24h', '72h'].map((id) => ({ id, label: id }))}
                  />
                )}
                {pixel && !status?.has_key ? (
                  <GlassButton onClick={accounts}>Add Pixeldrain key</GlassButton>
                ) : (
                  <GlassButton variant="primary" disabled={!picked || !status || busy} testId="transfers-send" onClick={send}>
                    Create link
                  </GlassButton>
                )}
                {stage !== null && (
                  <>
                    <span className="tr-reading">Reading the file <Tide label="Reading the file" share={stage} /></span>
                    <GlassButton onClick={() => abort.current?.abort()}>Cancel</GlassButton>
                  </>
                )}
                {status && !status.share_online && <small>The share page is offline. Links open the file directly.</small>}
              </div>
            </Group>
            {recent.length > 0 && (
              <Group title="Recent downloads">
                {recent.map((r, i) => (
                  <Row key={i} title={r.name} note={formatBytes(r.size)}>
                    <button className="rw-btn" disabled={busy} onClick={() => setPicked(r)}>
                      Choose
                    </button>
                  </Row>
                ))}
              </Group>
            )}
          </section>
          <section>
            <Group title="Your transfers" testId="transfers-list">
              {!status && !error && <Row title="Checking file services…" />}
              {status && !jobs.length && <Row title="No links yet" note="Choose a file to create your first link." />}
              {jobs.map((r) => (
                <div className="tr-job" key={r.id}>
                  <Row
                    title={r.name}
                    note={`${formatBytes(r.size)} · ${r.service === 'pixeldrain' ? 'Pixeldrain' : 'Litterbox'} · ${STATUS_WORD[r.status] ?? r.status}`}
                  >
                    <ActionMenu
                      label={`Actions for ${r.name}`}
                      testId="transfers-actions"
                      actions={[
                        ...(r.status === 'ready' && r.share && r.direct
                          ? [
                              { id: 'copy', label: 'Copy link', icon: Copy, run: () => action(() => copy(r.share!)) },
                              { id: 'qr', label: 'Show QR', icon: QrCode, run: () => action(() => openTicket(r)) },
                              { id: 'direct', label: 'Copy direct link', icon: Link2, run: () => action(() => copy(r.direct!)) },
                            ]
                          : []),
                        ...(r.status !== 'uploading'
                          ? [{ id: 'delete', label: 'Delete', icon: Trash2, danger: true, run: () => setRemove(r) }]
                          : [
                              {
                                id: 'cancel',
                                label: 'Cancel',
                                icon: Trash2,
                                run: () => action(() => nexusRpc('transfers_cancel', { id: r.id })),
                              },
                            ]),
                      ]}
                    />
                  </Row>
                  {r.status === 'uploading' && (
                    <div className="tr-progress">
                      <Tide label="Bytes sent" share={r.size ? r.sent / r.size : null} testId="transfers-progress" />
                      <small>
                        {formatBytes(r.sent)} / {formatBytes(r.size)}
                        {r.speed_bps
                          ? ` · ${formatSpeed(r.speed_bps)} · ${formatEta(Math.ceil((r.size - r.sent) / r.speed_bps))}`
                          : ''}
                      </small>
                      <button
                        className="rw-btn tr-cancel"
                        data-testid="transfers-cancel"
                        onClick={() => action(() => nexusRpc('transfers_cancel', { id: r.id }))}
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                  {r.status === 'ready' && r.expires && (
                    <small className="tr-until">
                      Available until{' '}
                      {new Date(r.expires).toLocaleString(LANG, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                    </small>
                  )}
                  {r.error && <small>{r.error}</small>}
                </div>
              ))}
            </Group>
            {status && !jobs.length && (
              <div className="tr-show">
                <Showcase
                  label="What Transfers does"
                  testId="transfers-showcase"
                  items={[
                    { id: 'link', title: 'One link', text: 'A file becomes a link anyone can open.', scene: <LinkScene />, run: () => input.current?.click() },
                    { id: 'qr', title: 'And a QR code', text: 'For a phone in the same room.', scene: <ShareQrScene />, run: () => input.current?.click() },
                    { id: 'expire', title: 'Gone on its own', text: 'After 1 hour to 3 days, you choose.', scene: <ExpireScene />, run: () => input.current?.click() },
                  ]}
                />
              </div>
            )}
            {error && (
              <p role="alert">
                {error}{' '}
                <button className="rw-btn" onClick={init}>
                  Refresh
                </button>
              </p>
            )}
          </section>
        </div>
      </Win>
      <GlassModal
        open={!!ticket}
        title="Your link is ready"
        subtitle={ticket?.name}
        onClose={() => setTicket(null)}
        maxWidth="max-w-md"
      >
        {ticket && (
          <motion.div
            className="tr-ticket"
            initial={isMotionDisabled() ? false : { scale: 0.97 }}
            animate={{ scale: 1 }}
            transition={{ type: 'spring', damping: 22 }}
          >
            <img
              alt="Scan to open this file"
              data-testid="transfers-qr"
              src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(ticket.svg)}`}
            />
            <GlassButton variant="primary" testId="transfers-copy" onClick={() => action(() => copy(ticket.url))}>
              Copy link
            </GlassButton>
            {onPhone && typeof navigator.share === 'function' && (
              <GlassButton
                icon={<Send size={16} />}
                onClick={() => action(() => navigator.share({ url: ticket.url, title: ticket.name }))}
              >
                Share
              </GlassButton>
            )}
          </motion.div>
        )}
      </GlassModal>
      <ConfirmDialog
        open={!!remove}
        title="Delete this transfer?"
        message={
          remove?.service === 'litterbox' ? 'It stays online until it expires.' : 'The file and link will no longer be available.'
        }
        confirmLabel="Delete"
        onCancel={() => setRemove(null)}
        onConfirm={() => {
          if (remove)
            action(async () => {
              await nexusRpc('transfers_delete', { id: remove.id });
              await load();
            });
        }}
      />
    </div>
  );
}
