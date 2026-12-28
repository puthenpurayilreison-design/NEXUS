/** Download Manager page: new download, the list with pause, resume and stop, fingerprints, the browser button. */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { PageHead } from '../components/PageHead';
import { SPRING } from '../utils/motion';
import { Showcase } from '../components/Showcase';
import { BrowserScene, ResumeScene, SpeedScene } from '../components/showcaseTools';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AppWindow,
  ArrowUpToLine,
  Check,
  CircleAlert,
  Clock,
  Copy,
  Download, ExternalLink,
  FileText,
  Files,
  Film,
  FolderOpen,
  Globe,
  Image as ImageIcon,
  ListX,
  Music,
  Package,
  Pause,
  Play,
  Plus,
  RotateCcw,
  ShieldCheck,
  Send,
  Square,
  Trash2,
} from 'lucide-react';
import { AppSettings, DownloadItem, DownloadOverview } from '../types/nexus';
import {
  copyTextToClipboard,
  formatBytes,
  formatEta,
  formatSpeed,
  nexusRpc,
  openOutputFile,
  revealOutputFile,
  saveOutputFile,
} from '../api/client';
import { ActionMenu, type MenuAction } from '../components/ActionMenu';
import { ConfirmDialog, GlassButton, GlassModal, SegmentedGlassBar } from '../components/GlassUI';
import { LiveChart } from '../components/LiveChart';
import { AnimatedNumber, ProgressRing } from '../components/motionKit';
import { Flag, useLanded } from '../components/sea';
import { pokeActivity } from '../state/activity';
import { nextActions } from '../components/NextSteps';
import { isArchive } from '../utils/archives';
import { stepsFor, takeTo } from '../utils/next';
import { handOff, offerTransfer, useHandoff } from '../utils/handoff';
import { isMotionDisabled } from '../utils/motion';
import { hostOf, linksIn } from './media/model';
import { FolderRow } from '../components/Rows';
import { detectMediaPlatform } from '../utils/platformDetect';
import { PageFiles, type Found, type PageFile } from './downloads/PageFiles';
import { LANG } from '../utils/lang';
import { oneMore } from '../utils/poll';

interface Props {
  settings: AppSettings;
  onSettingsUpdated: (s: AppSettings) => void;
  notify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

type Show = 'all' | 'active' | 'done' | 'problems';

const KINDS: Record<string, React.FC<{ className?: string }>> = {
  Video: Film,
  Audio: Music,
  Images: ImageIcon,
  Documents: FileText,
  Archives: Package,
  Software: AppWindow,
};

const SPEEDS = [0, 512, 2048, 5120, 10240, 51200];
const speedName = (kb: number) => (kb === 0 ? 'No limit' : kb < 1024 ? `${kb} KB/s` : `${(kb / 1024).toLocaleString(LANG, { maximumFractionDigits: 1 })} MB/s`);

const MARKS = [1e4, 1e5, 1e6, 1e7, 1e8];
/** Where a speed stands on the dial, 0..1: each mark is ten times the one before. */
const onDial = (bps: number) => (bps <= 0 ? 0 : Math.min(1, Math.max(0.02, Math.log10(bps / 1e3) / 5.2)));
/** The speed of everything together, on a dial. */
const SpeedDial: React.FC<{ bps: number }> = ({ bps }) => (
  <div className="dl-dial" data-on={bps > 0 || undefined} style={{ ['--v' as string]: onDial(bps) }}>
    <svg viewBox="0 0 200 128" aria-hidden="true">
      <path d="M22 116A82 82 0 1 1 178 116" className="dl-dial-rail" pathLength={100} />
      <path d="M22 116A82 82 0 1 1 178 116" className="dl-dial-fill" pathLength={100} />
      {MARKS.map((m) => (
        <line key={m} x1="100" x2="100" y1="20" y2="27" transform={`rotate(${-108 + 216 * onDial(m)} 100 91)`} />
      ))}
      <circle className="dl-dial-hand" cx="100" cy="9" r="6.5" />
    </svg>
    <strong><AnimatedNumber value={bps} format={formatSpeed} /></strong>
  </div>
);

const FIRST = 40;
const groupOf = (i: DownloadItem): Show =>
  i.status === 'completed' ? 'done' : i.status === 'failed' || i.status === 'cancelled' ? 'problems' : 'active';

const said = (e: unknown, other: string) => (e instanceof Error ? e.message.replace(/^\w+ error: /, '') : other);

/** The site sent a page: its files may be what was meant. */
const gotPage = (i: DownloadItem) => i.status === 'failed' && /web page instead of the file/.test(i.error_msg ?? '');
/** Until it tries again. */
const soonAgain = (i: DownloadItem) => { if (/no internet/i.test(i.error_msg ?? '')) return 'Goes on as soon as it is back.'; const s = Math.max(1, Math.round((new Date(i.scheduled_at ?? '').getTime() - Date.now()) / 1000)); return `Goes on by itself in ${s < 90 ? `${s} s` : `${Math.round(s / 60)} min`}.`; };

function detail(i: DownloadItem): string {
  const of = i.total_bytes ? `${formatBytes(i.downloaded_bytes)} of ${formatBytes(i.total_bytes)}` : formatBytes(i.downloaded_bytes);
  switch (i.status) {
    case 'downloading':
      return [of, i.speed_bps ? formatSpeed(i.speed_bps) : 'Connecting', i.eta_secs ? `${formatEta(i.eta_secs)} left` : ''].filter(Boolean).join(', ');
    case 'queued':
      return 'Waiting for its turn';
    case 'scheduled':
      if (i.waiting) return [i.downloaded_bytes ? `${of}.` : '', i.error_msg, soonAgain(i)].filter(Boolean).join(' ');
      return `Starts ${new Date(i.scheduled_at ?? '').toLocaleString(LANG, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`;
    case 'paused':
      return `Paused at ${of}`;
    case 'completed':
      return [formatBytes(i.total_bytes ?? i.downloaded_bytes), hostOf(i.url)].filter(Boolean).join(', ');
    case 'cancelled':
      return 'Stopped';
    default:
      return i.error_msg || 'It did not work';
  }
}

/** Now, rounded up to the minute, in the form the date field wants. */
function localNow(): string {
  const d = new Date(Date.now() + 60_000);
  d.setSeconds(0, 0);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

export const DownloadManager: React.FC<Props> = ({ settings, onSettingsUpdated, notify }) => {
  const [overview, setOverview] = useState<DownloadOverview | null>(null);
  const [show, setShow] = useState<Show>('all');
  const [all, setAll] = useState(false);
  const [kind, setKind] = useState('All');
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState('');
  const [name, setName] = useState('');
  const [category, setCategory] = useState('');
  const [later, setLater] = useState('');
  const [sending, setSending] = useState(false), [into, setInto] = useState('');
  const [page, setPage] = useState<Found | 'looking' | null>(null), [adds, setAdds] = useState<[number, number] | null>(null);
  const [browser, setBrowser] = useState(false);
  const [print, setPrint] = useState<DownloadItem | null>(null);
  const [expected, setExpected] = useState('');
  const [toDelete, setToDelete] = useState<DownloadItem | null>(null);
  const [wrong, setWrong] = useState<string | null>(null);
  const still = isMotionDisabled();

  const refresh = useMemo(() => oneMore(async () => {
    try {
      setOverview(await nexusRpc<DownloadOverview>('downloads_overview'));
      setWrong(null);
    } catch (e) {
      // With a list on the screen the next question will tell.
      setWrong(said(e, 'The list cannot be read.'));
    }
  }), []);

  const busy = Boolean(overview && overview.active_count + overview.queued_count > 0);
  useEffect(() => {
    void refresh();
    const tick = () => {
      if (!document.hidden) void refresh();
    };
    const id = window.setInterval(tick, busy ? 800 : 3000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [busy, refresh]);

  useHandoff('downloads', (h) => {
    if (!h.url) return;
    if (h.intent === 'page') return void lookAt(h.url);
    setText(h.url);
    setName('');
    setLater('');
    setAdding(true);
  });

  const links = useMemo(() => linksIn(text), [text]);

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!links.length || sending) return;
    setSending(true);
    let ok = 0;
    const bad: string[] = [], left: string[] = [];
    for (const url of links) {
      try {
        await nexusRpc('downloads_enqueue', {
          url,
          filename: links.length === 1 && name.trim() ? name.trim() : null,
          category: category || null,
          destination_dir: into && into !== settings.download_dir ? into : null,
          scheduled_at: later ? new Date(later).toISOString() : null,
        });
        ok += 1;
      } catch (x: unknown) {
        bad.push(`${hostOf(url)}: ${said(x, 'refused')}`);
        left.push(url);
      }
    }
    setSending(false);
    pokeActivity();
    await refresh();
    if (bad.length) notify(links.length > 1 ? `${bad.length} of ${links.length} could not be added. ${bad[0]}` : bad[0], 'error');
    // The ones that did not work stay in the window, to be put right.
    if (bad.length) return setText(left.join('\n'));
    setText('');
    setName('');
    setLater('');
    setAdding(false);
    setInto('');
    setShow('all');
    if (later) notify(ok === 1 ? 'It starts at the time you chose.' : `${ok} downloads start at the time you chose.`, 'success');
  };

  /** Every file a page leads to: it is read once, when it is asked for. */
  const looked = useRef(0);
  const lookAt = async (url: string) => {
    const mine = (looked.current += 1);
    setText(url); setAdding(true); setPage('looking');
    const got = await nexusRpc<Found>('downloads_page', { url }).catch((x: unknown): Found => ({ url, title: null, stopped: said(x, 'This page could not be read.'), files: [] }));
    // "Back" was pressed, or another page is being read.
    if (mine === looked.current) setPage(got);
  };
  const back = () => { looked.current += 1; setPage(null); };
  const get = async (list: PageFile[], folder: string | null) => {
    const from = page && page !== 'looking' ? page.url : null, bad: string[] = [];
    setAdds([0, list.length]);
    for (const [k, f] of list.entries()) {
      try { await nexusRpc('downloads_enqueue', { url: f.url, filename: f.name || null, category: f.kind === 'Other' ? null : f.kind, destination_dir: into && into !== settings.download_dir ? into : null, scheduled_at: later ? new Date(later).toISOString() : null, folder, referer: from }); } catch (x: unknown) { bad.push(`${f.name}: ${said(x, 'refused')}`); }
      if (k % 5 === 4) setAdds([k + 1, list.length]);
    }
    setAdds(null);
    pokeActivity();
    await refresh();
    if (bad.length) notify(bad.length === 1 ? bad[0] : `${bad.length} of them could not be added. ${bad[0]}`, 'error');
    if (bad.length === list.length) return;
    setPage(null); setText(''); setAdding(false); setShow('all');
  };
  const close = () => { setAdding(false); back(); };
  /** A video page holds no file to fetch: Media Downloader knows how to get the video out of it. */
  const getFilm = (url: string) => { close(); setText(''); handOff({ module: 'media', url }); window.location.hash = 'media'; };

  const act = async (cmd: 'downloads_pause' | 'downloads_resume' | 'downloads_cancel' | 'downloads_first', id: string) => {
    try {
      await nexusRpc(cmd, { id });
    } catch (x: unknown) {
      notify(said(x, 'That did not work.'), 'error');
    }
    pokeActivity();
    await refresh();
  };

  const remove = async (i: DownloadItem, file: boolean) => {
    try {
      const r = await nexusRpc<{ file_deleted: boolean }>('downloads_delete', { id: i.id, delete_file: file });
      if (file) notify(r.file_deleted ? 'The file is in the recycle bin.' : 'Removed from the list. The file was already gone.', 'success');
    } catch (x: unknown) {
      notify(said(x, 'It could not be removed.'), 'error');
    }
    await refresh();
  };

  const limit = async (kbps: number) => {
    try {
      onSettingsUpdated(await nexusRpc<AppSettings>('settings_change', { speed_limit_kbps: kbps }));
    } catch (x: unknown) {
      notify(said(x, 'The limit could not be saved.'), 'error');
    }
  };

  const items = useMemo(() => overview?.items ?? [], [overview]);
  const count = (g: Show) => items.filter((i) => groupOf(i) === g).length;
  const kinds = useMemo(() => [...new Set(items.map((i) => i.category))].sort(), [items]);
  const shown = items.filter((i) => (show === 'all' || groupOf(i) === show) && (kind === 'All' || i.category === kind));
  // Hundreds of finished downloads made the page heavy at every tick: the first ones, and whatever is still under way.
  const rows = all ? shown : shown.filter((i, k) => k < FIRST || groupOf(i) === 'active');
  const history = overview?.speed_history ?? [];
  const at = useMemo(() => history.map((s) => s.timestamp_ms), [history]);
  const series = useMemo(() => [{ id: 'speed', label: 'Speed', color: 'var(--viz-down)', values: history.map((s) => s.speed_bps), fill: true }], [history]);

  const landed = useLanded(items.map((i) => ({ id: i.id, done: i.status === 'completed', made: i.created_at })));

  /** Into the Compressor, which shows what is in it first. */
  const unpack = (i: DownloadItem): Promise<void> => takeTo(stepsFor([{ name: i.filename }]).find((x) => x.id === 'unpack')!, { path: i.final_path, name: i.filename, size: i.total_bytes ?? i.downloaded_bytes });

  const actions = (i: DownloadItem): MenuAction[] => {
    const done = i.status === 'completed';
    const list: MenuAction[] = [];
    if (i.status === 'queued' && items.some((x) => x.status === 'queued' && x.created_at < i.created_at)) list.push({ id: 'first', label: 'This one next', icon: ArrowUpToLine, run: () => void act('downloads_first', i.id) });
    if (done) {
      if (isArchive(i.filename)) list.push({ id: 'open', label: 'Open in your own program', icon: ExternalLink, run: () => void openOutputFile(i.final_path).catch((e: unknown) => notify(e instanceof Error ? e.message : 'The file could not be opened.', 'error')) });
      list.push(
        { id: 'transfer', label: 'Send with Transfers', icon: Send, run: () => offerTransfer(i.final_path,i.filename,i.total_bytes ?? i.downloaded_bytes) },
        { id: 'folder', label: 'Show in folder', icon: FolderOpen, run: () => void revealOutputFile(i.final_path).then((ok) => ok || notify('The folder could not be opened.', 'error')) },
        { id: 'copy', label: 'Save a copy', icon: Download, run: () => void saveOutputFile(i.final_path, i.filename).then((ok) => ok || notify('The file is not there any more.', 'error')) }
      );
      list.push(...nextActions({ path: i.final_path, name: i.filename, size: i.total_bytes ?? i.downloaded_bytes }, 'downloads', notify, 2).filter((a) => a.id !== 'next-share' && a.id !== 'next-unpack'));
      if (i.sha256) {
        list.push({
          id: 'sum',
          label: 'Check the file',
          icon: ShieldCheck,
          run: () => {
            setExpected('');
            setPrint(i);
          },
        });
      }
    }
    list.push(
      { id: 'link', label: 'Copy the link', icon: Copy, apart: done, run: () => void copyTextToClipboard(i.url).then((ok) => notify(ok ? 'Link copied.' : 'The link could not be copied.', ok ? 'success' : 'error')) },
      { id: 'remove', label: 'Remove from the list', icon: ListX, run: () => void remove(i, false) }
    );
    if (done) list.push({ id: 'delete', label: 'Delete the file', icon: Trash2, danger: true, run: () => setToDelete(i) });
    return list;
  };

  const origin = window.location.origin.startsWith('http') ? window.location.origin : 'http://127.0.0.1:4173';
  const bookmark = `javascript:void(window.open('${origin}/capture?url='+encodeURIComponent(location.href),'_blank','noopener'))`;
  const bookmarkRef = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    // React refuses `javascript:` addresses, and a bookmark is exactly that.
    if (browser) bookmarkRef.current?.setAttribute('href', bookmark);
  }, [browser, bookmark]);

  // Publishers write it in many ways: "sha256:…", with the name of the file after it, in groups of eight.
  const match = expected.toLowerCase().match(/(?<![0-9a-f])[0-9a-f]{64}(?![0-9a-f])/)?.[0] ?? expected.trim().toLowerCase().replace(/\s+/g, '');

  return (
    <div className="dl" data-testid="download-manager-module">
      <PageHead id="downloads" note="Files from any link, with pause and resume">
        <div className="flex items-center gap-2">
          <GlassButton variant="ghost" onClick={() => setBrowser(true)} testId="dl-browser-integration-btn">
            <Globe className="w-4 h-4" /> Browser button
          </GlassButton>
          <GlassButton variant="primary" onClick={() => setAdding(true)} testId="dl-new-btn">
            <Plus className="w-4 h-4" /> New download
          </GlassButton>
        </div>
      </PageHead>

      <section className="nx-card dl-speed">
        <div className="dl-speed-now">
          <SpeedDial bps={overview?.aggregate_speed_bps ?? 0} />
          <span>
            {overview?.active_count
              ? `${overview.active_count} running${overview.queued_count ? `, ${overview.queued_count} waiting` : ''}`
              : 'Nothing is running'}
          </span>
          <label>
            Speed limit
            <select className="md-select" value={settings.speed_limit_kbps} onChange={(e) => void limit(Number(e.target.value))} data-testid="dl-speed-limit-select">
              {[...new Set([...SPEEDS, settings.speed_limit_kbps])]
                .sort((a, b) => a - b)
                .map((s) => (
                  <option key={s} value={s}>
                    {speedName(s)}
                  </option>
                ))}
            </select>
          </label>
        </div>
        <div className="dl-speed-chart">
          <LiveChart timestamps={at} series={series} windowMs={60_000} format={formatSpeed} height={132} label="Download speed, last minute" testId="dl-speed-chart" />
        </div>
      </section>

      <div className="dl-bar">
        <SegmentedGlassBar<Show>
          layoutId="dl-show"
          size="sm"
          ariaLabel="Show"
          value={show}
          onChange={setShow}
          options={[
            { id: 'all', label: 'All', badge: items.length || undefined },
            { id: 'active', label: 'Active', badge: count('active') || undefined },
            { id: 'done', label: 'Finished', badge: count('done') || undefined },
            { id: 'problems', label: 'Not finished', badge: count('problems') || undefined },
          ]}
        />
        {kinds.length > 1 && (
          <select className="md-select" value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Kind of file">
            <option value="All">Every kind</option>
            {kinds.map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>
        )}
        <span className="flex-1" />
        {count('done') + items.filter((i) => i.status === 'cancelled').length > 0 && (
          <GlassButton
            size="sm"
            variant="ghost"
            onClick={() =>
              void nexusRpc<{ removed: number }>('downloads_clear_completed')
                .then((r) => notify(r.removed === 1 ? '1 entry removed. The file is untouched.' : `${r.removed} entries removed. The files are untouched.`, 'success'))
                .catch((x: unknown) => notify(said(x, 'The list could not be cleared.'), 'error'))
                .finally(() => void refresh())
            }
          >
            Clear finished
          </GlassButton>
        )}
      </div>

      <div data-testid="dl-items-list">
        {!overview ? (
          wrong && (
            <div className="nx-card md-empty" role="alert">
              <Download className="w-9 h-9" strokeWidth={1.5} />
              <h3>The downloads cannot be read</h3>
              <p>{wrong}</p>
              <GlassButton variant="primary" onClick={() => void refresh()}>Try again</GlassButton>
            </div>
          )
        ) : shown.length === 0 ? (
          <div className="nx-card md-empty">
            <Download className="w-9 h-9" strokeWidth={1.5} />
            <h3>{items.length ? 'Nothing in this view' : 'No downloads yet'}</h3>
            <p>{items.length ? 'Choose All to see every download.' : 'Paste the link of a file. For videos and music, the Media Downloader is the better place.'}</p>
            {!items.length && (
              <GlassButton variant="primary" onClick={() => setAdding(true)}>
                <Plus className="w-4 h-4" /> New download
              </GlassButton>
            )}
            {!items.length && (
              <div className="tm-show">
                <Showcase
                  label="What the Download Manager does"
                  testId="dl-showcase"
                  items={[
                    { id: 'resume', title: 'Pause and go on', text: 'A stopped download goes on from where it was.', scene: <ResumeScene />, run: () => setAdding(true) },
                    { id: 'speed', title: 'Your speed, your limit', text: 'Leave room for the rest of the house.', scene: <SpeedScene />, run: () => setAdding(true) },
                    { id: 'browser', title: 'From the browser', text: 'One button in the browser sends the file here.', scene: <BrowserScene />, run: () => setAdding(true) },
                  ]}
                />
              </div>
            )}
          </div>
        ) : (
          shown.length > 0 && (
            <>
            <ul className="nx-card dl-list">
              <AnimatePresence initial={false} mode="popLayout">
                {rows.map((i) => {
                  const Icon = KINDS[i.category] ?? Package;
                  const pct = i.total_bytes ? Math.min(100, (i.downloaded_bytes / i.total_bytes) * 100) : null;
                  const live = i.status === 'downloading' || i.status === 'queued';
                  const part = live || i.status === 'paused' || i.waiting;
                  return (
                    <motion.li
                      key={i.id}
                      layout={still ? false : 'position'}
                      initial={still ? false : { opacity: 0, y: 12 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={still ? undefined : { opacity: 0, scale: 0.97, transition: { duration: 0.15 } }}
                      transition={still ? { duration: 0 } : { type: 'spring', ...SPRING.move }}
                      className="dl-row"
                      data-status={i.status}
                      data-waiting={i.waiting || undefined}
                      data-testid={`dl-item-${i.id}`}
                    >
                      <span className="dl-icon">
                        {landed.has(i.id) && <Flag />}
                        {part ? (
                          <ProgressRing value={i.status === 'queued' ? 0 : i.status === 'downloading' ? pct : (pct ?? 0)} size={42} stroke={3}>
                            <Icon className="w-4 h-4" />
                          </ProgressRing>
                        ) : (
                          <i>
                            <Icon className="w-5 h-5" />
                            {i.status === 'completed' && <b><Check className="w-3 h-3" strokeWidth={3} /></b>}
                            {i.status === 'failed' && <b data-tone="bad"><CircleAlert className="w-3 h-3" strokeWidth={2.6} /></b>}
                            {i.status === 'scheduled' && <b data-tone="wait"><Clock className="w-3 h-3" strokeWidth={2.6} /></b>}
                          </i>
                        )}
                      </span>
                      <span className="dl-text">
                        <strong title={i.filename}>{i.filename}</strong>
                        <small title={i.url}>{detail(i)}</small>
                      </span>
                      <span className="md-job-do">
                        {((i.status === 'downloading' && i.resumable) || i.waiting) && (
                          <button type="button" className="nx-icon-btn" aria-label={`Pause ${i.filename}`} title="Pause" onClick={() => void act('downloads_pause', i.id)}>
                            <Pause className="w-4 h-4" fill="currentColor" strokeWidth={0} />
                          </button>
                        )}
                        {(i.status === 'paused' || i.status === 'scheduled') && (
                          <button type="button" className="md-open" onClick={() => void act('downloads_resume', i.id)}>
                            {i.status === 'paused' ? 'Resume' : i.waiting ? 'Now' : 'Start now'}
                          </button>
                        )}
                        {gotPage(i) && (detectMediaPlatform(i.url) ? <button type="button" className="md-open" onClick={() => getFilm(i.url)}>Get the video</button> : <button type="button" className="md-open" data-testid="dl-see-page" onClick={() => void lookAt(i.url)}>See its files</button>)}
                        {(i.status === 'failed' || i.status === 'cancelled') && !gotPage(i) && (
                          <button type="button" className="md-open" onClick={() => void act('downloads_resume', i.id)}>
                            <RotateCcw className="w-3.5 h-3.5 inline -mt-0.5 mr-1" />
                            Try again
                          </button>
                        )}
                        {i.status === 'completed' && (
                          <button type="button" className="md-open" data-testid={isArchive(i.filename) ? 'dl-unpack' : undefined} onClick={() => void (isArchive(i.filename) ? unpack(i) : openOutputFile(i.final_path)).catch(() => void revealOutputFile(i.final_path).then((ok) => ok || notify('The file is not there any more.', 'error')))}>
                            {isArchive(i.filename) ? 'Unpack' : 'Open'}
                          </button>
                        )}
                        {(live || i.status === 'paused' || i.status === 'scheduled') && (
                          <button type="button" className="nx-icon-btn" aria-label={`Stop ${i.filename}`} title="Stop" onClick={() => void act('downloads_cancel', i.id)}>
                            <Square className="w-3 h-3" fill="currentColor" strokeWidth={0} />
                          </button>
                        )}
                        <ActionMenu label={`More for ${i.filename}`} actions={actions(i)} />
                      </span>
                    </motion.li>
                  );
                })}
              </AnimatePresence>
            </ul>
            {rows.length < shown.length && <button type="button" className="md-link" style={{ display: 'flex', width: 'fit-content', margin: '16px auto 0' }} data-testid="dl-show-all" onClick={() => setAll(true)}>Show all {shown.length}</button>}
            </>
          )
        )}
      </div>

      <GlassModal open={adding} title={page && page !== 'looking' ? page.title ?? hostOf(page.url) : 'New download'} subtitle={page && page !== 'looking' ? hostOf(page.url) : undefined} onClose={close} testId="dl-modal">
        {page === 'looking' ? (
          <div className="dl-page"><p role="status">Reading {hostOf(text.trim())}, first what it allows (robots.txt), then the page.</p><footer><GlassButton onClick={back}>Back</GlassButton></footer></div>
        ) : page ? <PageFiles found={page} busy={adds} onBack={back} onGet={(l, folder) => void get(l, folder)} /> : <form onSubmit={(e) => void add(e)} className="dl-form">
          <label>
            <span>Link</span>
            <textarea
              data-testid="dl-modal-url-input"
              value={text}
              autoFocus
              rows={links.length > 1 ? 4 : 2}
              spellCheck={false}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  e.currentTarget.form?.requestSubmit();
                }
              }}
              placeholder="https://example.com/file.zip"
            />
            <small>{links.length > 1 ? `${links.length} links found` : 'Several links work too, one per line.'}</small>
          </label>
          {links.length === 1 && (detectMediaPlatform(links[0])
            ? <button type="button" className="vt-link dl-find" data-testid="dl-film" onClick={() => getFilm(links[0])}><Film size={15} /> This is a video page: get it with Media Downloader</button>
            : <button type="button" className="vt-link dl-find" data-testid="dl-find" onClick={() => void lookAt(links[0])}><Files size={15} /> It is a page: show the files on it</button>)}
          {links.length < 2 && (
            <label>
              <span>File name</span>
              <input data-testid="dl-modal-filename-input" type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="As the site calls it" />
            </label>
          )}
          <div className="dl-form-two">
            <label>
              <span>Kind</span>
              <select value={category} onChange={(e) => setCategory(e.target.value)}>
                <option value="">Recognise it</option>
                {Object.keys(KINDS).map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>Start later</span>
              <input type="datetime-local" value={later} min={localNow()} onChange={(e) => setLater(e.target.value)} aria-label="Start later, empty means now" />
            </label>
          </div>
          <FolderRow title="Save in" note={settings.auto_organize_folders && (!into || into === settings.download_dir) ? 'Each kind goes into its own folder there.' : undefined} value={into || settings.download_dir} onChange={setInto} onError={(m) => notify(m, 'error')} testId="dl-into" />
          <div className="flex justify-end gap-2 pt-1">
            <GlassButton variant="ghost" onClick={close}>
              Cancel
            </GlassButton>
            <GlassButton type="submit" variant="primary" testId="dl-modal-submit-btn" disabled={!links.length} loading={sending}>
              {later ? 'Schedule' : links.length > 1 ? `Download ${links.length} files` : 'Download'}
            </GlassButton>
          </div>
        </form>}
      </GlassModal>

      <GlassModal open={print !== null} title="Check the file" unsaved={false} subtitle={print?.filename} onClose={() => setPrint(null)}>
        <p className="text-sm leading-relaxed text-[var(--text-secondary)]">
          This is the SHA-256 fingerprint of the file that arrived. If the publisher shows one, paste it below: when both are the same, nothing was changed on the way.
        </p>
        <button type="button" className="dl-print" title="Copy" onClick={() => void copyTextToClipboard(print?.sha256 ?? '').then((ok) => notify(ok ? 'Fingerprint copied.' : 'It could not be copied.', ok ? 'success' : 'error'))}>
          {print?.sha256}
          <Copy className="w-4 h-4" />
        </button>
        <label className="dl-form">
          <span>Fingerprint from the publisher</span>
          <input type="text" spellCheck={false} value={expected} onChange={(e) => setExpected(e.target.value)} placeholder="64 characters" />
        </label>
        <p className="dl-verdict" role="status" data-tone={!match ? undefined : match === print?.sha256?.toLowerCase() ? 'good' : 'bad'}>
          {!match ? '' : match === print?.sha256?.toLowerCase() ? (<><Check className="w-4 h-4" /> The same. This is the original file.</>) : match.length === 64 ? (<><CircleAlert className="w-4 h-4" /> Different. Do not trust this file.</>) : `${match.length} of 64 characters`}
        </p>
      </GlassModal>

      <GlassModal open={browser} title="A NEXUS button in your browser" onClose={() => setBrowser(false)}>
        <ol className="dl-steps">
          <li>Show the bookmarks bar of your browser (Ctrl+Shift+B).</li>
          <li>
            Drag this button onto it:
            {/* eslint-disable-next-line jsx-a11y/anchor-is-valid */}
            <a ref={bookmarkRef} className="dl-bookmark" draggable onClick={(e) => e.preventDefault()}>
              <Play className="w-3.5 h-3.5" fill="currentColor" strokeWidth={0} /> Send to NEXUS
            </a>
          </li>
          <li>On a page with a video or a file, press it. The link appears here, and you choose what to save.</li>
        </ol>
        <p className="text-[13px] leading-relaxed text-[var(--text-muted)]">
          It works while NEXUS is open on this computer. If dragging is not possible, create a bookmark and use this text as its address.
        </p>
        <div className="flex justify-end">
          <GlassButton
            onClick={() => void copyTextToClipboard(bookmark).then((ok) => notify(ok ? 'Copied. Paste it as the address of a new bookmark.' : 'It could not be copied.', ok ? 'success' : 'error'))}
          >
            <Copy className="w-4 h-4" /> Copy the address
          </GlassButton>
        </div>
      </GlassModal>

      <ConfirmDialog
        open={toDelete !== null}
        title="Delete this file?"
        message={`“${toDelete?.filename ?? ''}” goes to the recycle bin and leaves the list.`}
        confirmLabel="Delete the file"
        cancelLabel="Keep it"
        onCancel={() => setToDelete(null)}
        onConfirm={() => {
          if (toDelete) void remove(toDelete, true);
        }}
      />
    </div>
  );
};
