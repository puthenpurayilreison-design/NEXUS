/** Files on their way to somebody: as a link that expires, or straight to a phone on the same Wi-Fi. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Copy, Link2, LockKeyhole, MessageSquareText, Send, Smartphone } from 'lucide-react';
import { motion } from 'framer-motion';
import { copyTextToClipboard, formatBytes, nexusRpc } from '../api/client';
import { GlassButton, ConfirmDialog, GlassModal, SegmentedGlassBar, isMotionDisabled } from '../components/GlassUI';
import { PageTitle } from '../components/PageHead';
import { Win } from '../components/Win';
import { Showcase } from '../components/Showcase';
import { ExpireScene, LinkScene, ShareQrScene } from '../components/showcaseTools';
import { Group, Row } from '../components/Rows';
import { island } from '../island';
import { pokeActivity } from '../state/activity';
import { useHandoff } from '../utils/handoff';
import { onPhone } from '../utils/phone';
import type { DownloadOverview, MediaHistoryEntry } from '../types/nexus';
import { filesIn, usePageDrop } from './files/bench';
import type { Notify } from './media/actions';
import { Job } from './transfers/Jobs';
import { FIRST, LinkForm, type Way } from './transfers/LinkForm';
import { isMany, join, message, nameFor, onDisk, pick, plain, stageAll, total, type Picked, type Status, type Transfer } from './transfers/model';
import { Nearby } from './transfers/Nearby';
import { Picker } from './transfers/Picker';
import '../styles/transfers.css';

type Part = 'link' | 'near';
type Ticket = { row: Transfer; url: string; svg: string; password: string };
const say = (e: unknown) => (e instanceof Error ? e.message : 'Could not finish this action.');
/** What was chosen stays while another tool is open. */
const kept: { list: Picked[]; name: string; part: Part; way: Way; mine: { id: string; password: string } | null } = { list: [], name: '', part: 'link', way: FIRST, mine: null };

export function Transfers({ notify }: { notify: Notify }) {
  const [part, setPart] = useState<Part>(onPhone ? 'link' : kept.part), [list, setList] = useState(kept.list), [name, setName] = useState(kept.name), [way, setWay] = useState(kept.way);
  const [status, setStatus] = useState<Status | null>(null), [jobs, setJobs] = useState<Transfer[] | null>(null), [recent, setRecent] = useState<Picked[]>([]);
  const [busy, setBusy] = useState(false), [stage, setStage] = useState<number | null>(null), [error, setError] = useState(''), [over, setOver] = useState(false);
  const [ticket, setTicket] = useState<Ticket | null>(null), [remove, setRemove] = useState<Transfer | null>(null), [again, setAgain] = useState<Transfer | null>(null), [typed, setTyped] = useState('');
  const abort = useRef<AbortController | null>(null), last = useRef<Ticket | null>(null), named = useRef(Boolean(kept.name));
  if (ticket) last.current = ticket;
  Object.assign(kept, { list, name: named.current ? name : '', part, way });

  const copy = useCallback(async (text: string, what = 'Link copied') => {
    const ok = await copyTextToClipboard(text);
    island.alert({ kind: ok ? 'clipboard' : 'error', title: ok ? what : 'It could not be copied' });
  }, []);
  const openTicket = useCallback(async (row: Transfer, password = '') => { setTicket({ ...(await nexusRpc<{ url: string; svg: string }>('transfers_qr', { id: row.id })), row, password }); }, []);
  const load = useCallback(async () => {
    const rows = await nexusRpc<Transfer[]>('transfers_list'), mine = kept.mine && rows.find((r) => r.id === kept.mine!.id);
    setJobs(rows);
    if (mine && mine.status !== 'uploading') {
      const { password } = kept.mine!;
      kept.mine = null;
      if (mine.status === 'ready' && mine.share) { await copy(mine.share, 'Ready, link copied'); await openTicket(mine, password); } else if (mine.status === 'failed') setError(mine.error || 'It was not sent.');
    }
  }, [copy, openTicket]);
  const init = useCallback(async () => {
    setError('');
    try {
      const [dl, media] = await Promise.all([nexusRpc<DownloadOverview>('downloads_overview'), nexusRpc<MediaHistoryEntry[]>('media_history', { limit: 20 }), load()]);
      setRecent([
        ...media.filter((r) => r.status === 'completed' && r.output_path && !r.file_missing).map((r) => onDisk(r.output_path!, r.output_path!.split(/[\\/]/).pop()!, r.size_bytes ?? null)),
        ...dl.items.filter((r) => r.status === 'completed').map((r) => onDisk(r.final_path, r.filename, r.total_bytes ?? r.downloaded_bytes)),
      ].slice(0, 6));
      // The share page is asked for last: a slow line must not hold the rest.
      setStatus(await nexusRpc<Status>('transfers_status'));
    } catch (e) { setError(say(e)); }
  }, [load]);
  useEffect(() => { void init(); return () => abort.current?.abort(); }, [init]);
  const uploading = jobs?.some((r) => r.status === 'uploading') ?? false;
  useEffect(() => {
    if (!uploading) return undefined;
    let ended = false, timer = 0;
    const tick = async () => { try { await load(); } catch (e) { setError(say(e)); } if (!ended) timer = window.setTimeout(tick, 500); };
    timer = window.setTimeout(tick, 300);
    return () => { ended = true; clearTimeout(timer); };
  }, [load, uploading]);

  const add = useCallback((more: Picked[]) => { setError(''); setList((l) => join(l, more)); }, []);
  usePageDrop((dt) => { if (!busy) void filesIn(dt).then(({ list: got }) => got.length && add(pick(got))); }, (t) => setOver(t !== null && !busy));
  useHandoff('transfers', (h) => {
    if (h.intent === 'nearby' && !onPhone) setPart('near'); else if (h.transfer || h.files) setPart('link');
    // Brought here from another tool: it takes the place of what was left from before.
    if (h.transfer) setList([onDisk(h.transfer.path, h.transfer.name, h.transfer.size)]);
    else if (h.files?.length) setList(pick(h.files.map((file) => ({ file, rel: file.webkitRelativePath || file.name }))));
  });
  // A name by itself until the person gives one.
  const own = useMemo(() => (isMany(list) ? nameFor(list) : ''), [list]);
  useEffect(() => { if (!list.length) named.current = false; if (!named.current) setName(own); }, [own, list.length]);

  const size = total(list), pixel = way.service === 'pixeldrain' || (way.service === 'auto' && Boolean(status) && size > status!.litterbox_limit);
  const accounts = () => { try { sessionStorage.setItem('nexus.settings.section', 'accounts'); } catch { /* optional */ } window.location.hash = 'settings'; };
  const send = async () => {
    if (!list.length || busy) return;
    setBusy(true); setError('');
    const ctrl = (abort.current = new AbortController()), password = way.lock ? way.password : '';
    try {
      if (list.some((p) => !p.path)) setStage(0);
      const items = await stageAll(list, setStage, ctrl.signal);
      setStage(null);
      if (ctrl.signal.aborted) return;
      const { id } = await nexusRpc<{ id: string }>('transfers_send', { items, name: name.trim() || own, password: password || null, service: way.service, expiry: way.expiry });
      kept.mine = { id, password };
      setList([]);
      setWay((w) => ({ ...w, lock: false, password: '' }));
      pokeActivity();
      await load();
    } catch (e) { if (!ctrl.signal.aborted) setError(say(e)); } finally { setStage(null); setBusy(false); abort.current = null; }
  };
  const act = (fn: () => Promise<unknown>) => { setError(''); void fn().catch((e) => setError(say(e))); };
  const once = (r: Transfer, password = '') => act(async () => {
    const { id } = await nexusRpc<{ id: string }>('transfers_again', { id: r.id, password: password || null });
    kept.mine = { id, password };
    setAgain(null); setTyped('');
    pokeActivity();
    await load();
  });
  const now = jobs?.find((j) => j.status === 'uploading'), t = ticket ?? last.current;

  return (
    <div className="fw">
      <Win
        left={!onPhone && <SegmentedGlassBar<Part> ariaLabel="How to send" size="sm" layoutId="transfers-part" value={part} onChange={setPart} options={[{ id: 'link', label: 'By link', icon: <Link2 size={15} />, testId: 'transfers-tab-link' }, { id: 'near', label: 'Nearby', icon: <Smartphone size={15} />, testId: 'transfers-tab-near' }]} />}
        middle={<PageTitle id="transfers" />}
        right={<span className="tr-bar-note">{part === 'near' ? 'On your Wi-Fi only' : 'Links expire on their own'}</span>}
      >
        <div className="tr-layout" data-part={part}>
          <section className="tr-send">
            <Group title={part === 'near' ? 'For the phone' : 'Send'}>
              <Picker list={list} onAdd={add} onList={setList} name={name} onName={(v) => { named.current = true; setName(v); }} busy={busy} over={over} part={part === 'link' && now?.total ? now.sent / now.total : stage} note={part === 'near' ? 'A phone on the same Wi-Fi takes them from here.' : 'Anyone with the link can open them, or only who knows the password.'} />
              {part === 'link' && <LinkForm way={way} onWay={setWay} status={status} ready={list.length > 0} pixel={pixel} busy={busy} stage={stage} onSend={() => void send()} onStop={() => abort.current?.abort()} onKey={accounts} onError={setError} />}
            </Group>
            {recent.length > 0 && (
              <Group title="Recent downloads">
                {recent.map((r) => <Row key={r.path} title={r.name} note={formatBytes(r.size)}><button type="button" className="rw-btn" disabled={busy || list.some((p) => p.path === r.path)} onClick={() => add([r])}>{list.some((p) => p.path === r.path) ? 'Added' : 'Add'}</button></Row>)}
              </Group>
            )}
          </section>
          <section>
            {error && <p role="alert" className="tr-alert">{error} <button type="button" className="rw-btn" onClick={() => void init()}>Refresh</button></p>}
            {part === 'near' ? <Nearby list={list} name={name.trim() || own} notify={notify} copy={copy} /> : <>
              <Group title="Your transfers" testId="transfers-list">
                {!jobs && !error && <Row title="Reading your links" />}
                {jobs && !jobs.length && <Row title="No links yet" note="Choose a file to create your first link." />}
                {jobs?.map((r) => <Job key={r.id} r={r} act={act} copy={copy} onTicket={(x) => act(() => openTicket(x))} onDelete={setRemove} onAgain={(x) => (x.locked ? setAgain(x) : once(x))} />)}
              </Group>
              {jobs && !jobs.length && (
                <div className="tr-show">
                  <Showcase label="What Transfers does" testId="transfers-showcase" items={[
                    { id: 'link', title: 'One link', text: 'Files and folders become a link anyone can open.', scene: <LinkScene />, run: () => document.querySelector<HTMLInputElement>('[data-testid="transfers-file"]')?.click() },
                    { id: 'qr', title: 'To a phone nearby', text: 'It scans a code and takes them, without the internet.', scene: <ShareQrScene />, run: () => setPart('near') },
                    { id: 'expire', title: 'Gone on its own', text: 'After 1 hour to 3 days, you choose.', scene: <ExpireScene />, run: () => document.querySelector<HTMLInputElement>('[data-testid="transfers-file"]')?.click() },
                  ]} />
                </div>
              )}
            </>}
          </section>
        </div>
      </Win>
      <GlassModal open={!!ticket} title="Your link is ready" subtitle={t ? `${t.row.name}, ${formatBytes(t.row.size)}` : undefined} onClose={() => setTicket(null)} maxWidth="max-w-md" unsaved={false}>
        {t && (
          <motion.div className="tr-ticket" initial={isMotionDisabled() ? false : { scale: 0.97 }} animate={{ scale: 1 }} transition={{ type: 'spring', damping: 22 }}>
            <img alt="Scan to open this file" data-testid="transfers-qr" src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(t.svg)}`} />
            <div className="tr-ticket-do">
              <GlassButton variant="primary" testId="transfers-copy" icon={<Copy size={16} />} onClick={() => act(() => copy(t.url))}>Copy link</GlassButton>
              <GlassButton testId="transfers-message" icon={<MessageSquareText size={16} />} onClick={() => act(() => copy(message(t.row), 'Message copied'))}>With a few words</GlassButton>
              {onPhone && typeof navigator.share === 'function' && <GlassButton icon={<Send size={16} />} onClick={() => act(() => navigator.share({ url: t.url, title: plain(t.row.name) }))}>Share</GlassButton>}
            </div>
            {t.password && (
              <div className="tr-ticket-pw" data-testid="transfers-ticket-password">
                <LockKeyhole size={16} aria-hidden="true" /><code>{t.password}</code>
                <button type="button" className="rw-btn" onClick={() => act(() => copy(t.password, 'Password copied'))}>Copy</button>
                <small>Give it another way than the link. NEXUS does not keep it.</small>
              </div>
            )}
          </motion.div>
        )}
      </GlassModal>
      <GlassModal open={!!again} title="Send it again" subtitle={again?.name} onClose={() => { setAgain(null); setTyped(''); }} maxWidth="max-w-sm" unsaved={false}>
        <form className="tr-form" onSubmit={(e) => { e.preventDefault(); if (again && typed.length >= 8) once(again, typed); }}>
          <label className="tr-name"><span>Its password, again or a new one</span><span><input type="text" value={typed} autoFocus autoComplete="off" spellCheck={false} data-testid="transfers-again-password" onChange={(e) => setTyped(e.target.value)} /></span></label>
          <GlassButton type="submit" variant="primary" disabled={typed.length < 8}>Send again</GlassButton>
        </form>
      </GlassModal>
      <ConfirmDialog
        open={!!remove}
        title="Delete this transfer?"
        message={remove?.status !== 'ready' ? 'It leaves this list.' : remove.service === 'litterbox' ? 'It leaves this list. The file stays online until it expires.' : 'The file and link will no longer be available.'}
        confirmLabel="Delete"
        onCancel={() => setRemove(null)}
        onConfirm={() => { const r = remove; setRemove(null); if (r) act(async () => { await nexusRpc('transfers_delete', { id: r.id }); await load(); }); }}
      />
    </div>
  );
}
