/** Media Downloader page: the link, the world of its platform, the options, the queue and the library. Parts in modules/media/. */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Showcase } from '../components/Showcase';
import { ManyLinksScene, OnlySoundScene, PlaylistScene, SharpScene } from '../components/showcaseScenes';
import { AnimatePresence, motion } from 'framer-motion';
import { CircleAlert, Globe, Layers, LibraryBig, Link2 } from 'lucide-react';
import type { MediaHistoryEntry, MediaMetadata, ModuleId } from '../types/nexus';
import { formatBytes, nexusRpc } from '../api/client';
import { AnimatedTabViewport, GlassButton, SegmentedGlassBar } from '../components/GlassUI';
import { QuickLook, type QuickLookItem } from '../components/QuickLook';
import { zoomFrom } from '../utils/zoom';
import { handOff, useHandoff } from '../utils/handoff';
import { isMotionDisabled } from '../utils/motion';
import { hasUrlSlashAfterHost, type SupportedPlatformLogoId } from '../utils/platformDetect';
import { DeleteDialog, type Notify } from './media/actions';
import { BatchPanel, keepLinks } from './media/BatchPanel';
import { EngineDialog } from './media/EngineDialog';
import { Library, RecentRow } from './media/Library';
import { LinkStage } from './media/LinkStage';
import { refreshEngine, useMediaStore } from './media/mediaStore';
import { explain, hostOf, linksIn, type Explained, type Fix } from './media/model';
import { OPENED_AT, QueuePanel } from './media/QueuePanel';
import { ResultCard, type ResultCardHandle } from './media/ResultCard';

interface Props {
  onNavigate: (m: ModuleId) => void;
  notify: Notify;
}

type Tab = 'single' | 'batch' | 'history';

// Coming back to the page finds the link and its options again.
let kept: { url: string; meta: MediaMetadata | null } = { url: '', meta: null };

const same = (a: string, b: string): boolean => a.trim() === b.trim();

export const MediaDownloader: React.FC<Props> = ({ onNavigate, notify }) => {
  const store = useMediaStore();
  const [tab, setTab] = useState<Tab>('single');
  const [url, setUrlState] = useState(kept.url);
  const [meta, setMetaState] = useState<MediaMetadata | null>(kept.meta);
  const [hint, setHint] = useState<SupportedPlatformLogoId | null>(null);
  const [since, setSince] = useState<number | null>(null);
  const [slow, setSlow] = useState(false);
  const [problem, setProblem] = useState<{ url: string; what: Explained } | null>(null);
  const [details, setDetails] = useState(false);
  const [engineOpen, setEngineOpen] = useState(false);
  const [look, setLook] = useState<QuickLookItem | null>(null);
  const [toDelete, setToDelete] = useState<MediaHistoryEntry | null>(null);
  const [mark, setMark] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const [tracked, setTracked] = useState<string[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const card = useRef<ResultCardHandle>(null);
  const turn = useRef(0);
  const still = isMotionDisabled();

  const setUrl = useCallback((v: string) => {
    kept = { ...kept, url: v };
    setUrlState(v);
  }, []);
  const setMeta = useCallback((m: MediaMetadata | null) => {
    kept = { ...kept, meta: m };
    setMetaState(m);
  }, []);

  // Which link the options on screen belong to.
  const readUrl = useRef<string>(kept.meta ? kept.url : '');

  const read = useCallback(
    async (raw: string) => {
      const link = raw.trim();
      if (!hasUrlSlashAfterHost(link)) return;
      turn.current += 1;
      const mine = turn.current;
      setSince(Date.now());
      setProblem(null);
      setDetails(false);
      setMeta(null);
      readUrl.current = '';
      try {
        const m = await nexusRpc<MediaMetadata>('media_inspect', { url: /^https?:\/\//i.test(link) ? link : `https://${link}` });
        if (turn.current !== mine) return;
        readUrl.current = link;
        const empty = !m.formats.length && !m.collection_items.length && !m.is_live;
        if (empty) setProblem({ url: link, what: explain(m.restriction_notice ?? 'No media was found on this page.') });
        else setMeta(m);
      } catch (e: unknown) {
        if (turn.current !== mine) return;
        setProblem({ url: link, what: explain(e instanceof Error ? e.message : String(e)) });
      } finally {
        if (turn.current === mine) {
          setSince(null);
          void refreshEngine();
        }
      }
    },
    [setMeta]
  );

  const clear = useCallback(() => {
    turn.current += 1;
    readUrl.current = '';
    setUrl('');
    setMeta(null);
    setProblem(null);
    setSince(null);
  }, [setMeta, setUrl]);

  /** Text from the clipboard, a drop or another page. True when it held links. */
  const take = useCallback(
    (text: string): boolean => {
      const links = linksIn(text);
      if (!links.length) return false;
      if (links.length > 1) {
        keepLinks(links);
        setTab('batch');
        notify(`${links.length} links found.`, 'info');
        return true;
      }
      setTab('single');
      setUrl(links[0]);
      void read(links[0]);
      return true;
    },
    [notify, read, setUrl]
  );

  useHandoff('media', (h) => {
    if (h.url && h.intent === 'fill') {
      // Sent by a web page: shown, and read only after a click.
      setTab('single');
      clear();
      setUrl(h.url);
      inputRef.current?.focus();
    } else if (h.url) take(h.url);
    else if (h.intent?.startsWith('show:')) {
      setMark(h.intent.slice(5));
      setTab('history');
    }
  });

  // A reading that takes long says so, and shows the engine arriving the first
  // time a video site is used.
  useEffect(() => {
    setSlow(false);
    if (since === null) return undefined;
    const t = window.setTimeout(() => setSlow(true), 4500);
    const e = window.setInterval(() => void refreshEngine(), 1500);
    return () => {
      window.clearTimeout(t);
      window.clearInterval(e);
    };
  }, [since]);
  const arriving = store.engine?.installing;
  const reading =
    since === null
      ? null
      : arriving
        ? `First use: getting the video engine${arriving.total_bytes ? `, ${formatBytes(arriving.downloaded_bytes)} of ${formatBytes(arriving.total_bytes)}` : ''}`
        : slow
          ? 'Still reading. Some sites need a few seconds'
          : 'Reading the link';

  // Paste works anywhere on the page, not only inside the field.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t?.closest('input, textarea, [contenteditable="true"]') || document.querySelector('[role="dialog"]')) return;
      if (take(e.clipboardData?.getData('text') ?? '')) e.preventDefault();
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [take]);

  // Links can be dropped too: from a browser, or inside a text or .url file.
  useEffect(() => {
    let depth = 0;
    const offers = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).some((t) => t === 'text/uri-list' || t === 'text/plain' || t === 'Files');
    const enter = (e: DragEvent) => {
      if (!offers(e)) return;
      depth += 1;
      setOver(true);
    };
    const leave = () => {
      depth = Math.max(0, depth - 1);
      if (!depth) setOver(false);
    };
    const move = (e: DragEvent) => {
      if (offers(e)) e.preventDefault();
    };
    const drop = async (e: DragEvent) => {
      depth = 0;
      setOver(false);
      if (e.defaultPrevented || !offers(e)) return;
      e.preventDefault();
      const files = Array.from(e.dataTransfer?.files ?? []);
      const texts = files.length
        ? await Promise.all(files.filter((f) => f.size < 1_000_000).map((f) => f.text().catch(() => '')))
        : [e.dataTransfer?.getData('text/uri-list') || e.dataTransfer?.getData('text/plain') || ''];
      if (!take(texts.join('\n'))) notify('No link in there. Files to convert go to the Converter.', 'info');
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragleave', leave);
    window.addEventListener('dragover', move);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('dragover', move);
      window.removeEventListener('drop', drop);
    };
  }, [notify, take]);

  const open = useCallback((e: MediaHistoryEntry) => {
    if (!e.output_path) return;
    zoomFrom(document.querySelector(`[data-testid="media-library-${CSS.escape(e.id)}"] .md-tile-art`) ?? document.querySelector('.md-result .md-art'));
    setLook({ path: e.output_path, title: e.title, note: e.stream_info || e.quality, size: e.size_bytes, cover: e.cover_path });
  }, []);

  const fix = useCallback(
    (f: Fix) => {
      if (f === 'retry') void read(url);
      else if (f === 'as-file') {
        handOff({ module: 'downloads', url: url.trim() });
        onNavigate('downloads');
      } else if (f) setEngineOpen(true);
    },
    [onNavigate, read, url]
  );

  // What the panel above already shows is not repeated here.
  const recent = useMemo(
    () =>
      store.history
        .filter((e) => e.status === 'completed' && !e.file_missing && new Date(e.completed_at || e.created_at).getTime() < OPENED_AT)
        .slice(0, 8),
    [store.history]
  );
  const changed = Boolean(meta) && !same(url, readUrl.current);
  const saved = store.history.filter((e) => e.status === 'completed').length;

  return (
    <div className="md" data-testid="media-downloader-module" data-over={over}>
      <div className="md-head">
        <div className="flex items-center gap-3 min-w-0">
          <div className="nexus-module-header-badge">
            <Globe className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-2xl font-bold tracking-tight">Media Downloader</h2>
            <p className="text-sm text-[var(--text-muted)]">Videos, playlists and audio from public pages</p>
          </div>
        </div>
        <SegmentedGlassBar<Tab>
          layoutId="media-mode-switcher"
          value={tab}
          onChange={(t) => {
            setMark(null);
            setTab(t);
          }}
          ariaLabel="Media Downloader"
          options={[
            { id: 'single', label: 'Link', icon: <Link2 className="w-4 h-4" />, testId: 'media-tab-single' },
            { id: 'batch', label: 'Several links', icon: <Layers className="w-4 h-4" />, testId: 'media-tab-batch' },
            { id: 'history', label: 'Library', icon: <LibraryBig className="w-4 h-4" />, badge: saved || undefined, testId: 'media-tab-history' },
          ]}
        />
      </div>

      <AnimatedTabViewport activeKey={tab} className="md-view">
        {tab === 'single' && (
          <>
            <LinkStage
              url={url}
              onUrl={setUrl}
              hint={hint}
              onHint={setHint}
              reading={reading}
              compact={Boolean(meta)}
              read={Boolean(meta) && !changed}
              onRead={() => void read(url)}
              onTake={() => card.current?.take()}
              onPaste={take}
              onClear={clear}
              engine={store.engine}
              onEngine={() => setEngineOpen(true)}
              inputRef={inputRef}
              notify={notify}
            />

            <AnimatePresence initial={false}>
              {problem && (
                <motion.section
                  key="problem"
                  className="nx-card md-problem"
                  role="alert"
                  data-testid="media-problem"
                  initial={still ? false : { opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={still ? undefined : { opacity: 0, transition: { duration: 0.12 } }}
                  transition={{ duration: still ? 0 : 0.26, ease: [0.22, 1, 0.36, 1] }}
                >
                  <CircleAlert className="w-6 h-6" />
                  <div>
                    <h3>{problem.what.title}</h3>
                    <p>{problem.what.text}</p>
                    {problem.what.raw && (
                      <button type="button" className="md-link" aria-expanded={details} onClick={() => setDetails((d) => !d)}>
                        {details ? 'Hide details' : `What ${hostOf(problem.url) || 'the site'} answered`}
                      </button>
                    )}
                    {details && problem.what.raw && <code className="md-raw">{problem.what.raw}</code>}
                  </div>
                  <div className="md-problem-do">
                    {problem.what.fix && problem.what.fix !== 'retry' && (
                      <GlassButton variant="primary" onClick={() => fix(problem.what.fix)}>
                        {problem.what.fix === 'as-file'
                          ? 'Save as a file'
                          : problem.what.fix === 'install-gallery' ? 'Set up gallery-dl' : problem.what.fix === 'update-engine'
                            ? 'Update the engine'
                            : problem.what.fix === 'install-ffmpeg'
                              ? 'Set up FFmpeg'
                              : 'Set up the engine'}
                      </GlassButton>
                    )}
                    {problem.what.fix !== null && (
                      <GlassButton onClick={() => void read(problem.url)} testId="media-try-again">
                        Try again
                      </GlassButton>
                    )}
                  </div>
                </motion.section>
              )}
            </AnimatePresence>

            {since !== null && !meta && (
              <div className="nx-card md-result md-skeleton" aria-hidden="true">
                <div className="md-result-grid">
                  <i className="md-art" />
                  <div className="md-result-body">
                    <i style={{ width: '34%', height: 16 }} />
                    <i style={{ width: '86%', height: 26 }} />
                    <i style={{ width: '100%', height: 44, marginTop: 8 }} />
                    <i style={{ width: '100%', height: 148 }} />
                  </div>
                </div>
              </div>
            )}

            {meta && <ResultCard key={meta.source_url} ref={card} meta={meta} store={store} onOpen={open} onFix={fix} onTracked={setTracked} notify={notify} />}

            <QueuePanel store={store} except={tracked} onOpen={open} onDelete={setToDelete} onFix={fix} onNavigate={onNavigate} onLibrary={() => setTab('history')} notify={notify} />

            {!meta && since === null && !problem && !url.trim() && (
              <Showcase
                label="What you can save"
                testId="media-showcase"
                items={[
                  { id: 'film', title: 'Films', text: 'In the best quality the page really offers.', scene: <SharpScene />, run: () => inputRef.current?.focus() },
                  { id: 'sound', title: 'Only the sound', text: 'MP3, M4A or WAV, without the picture.', scene: <OnlySoundScene />, run: () => inputRef.current?.focus() },
                  { id: 'list', title: 'Whole playlists', text: 'Tick what you want, leave the rest.', scene: <PlaylistScene />, run: () => inputRef.current?.focus() },
                  { id: 'many', title: 'Several links', text: 'Paste them together and walk away.', scene: <ManyLinksScene />, run: () => setTab('batch') },
                ]}
              />
            )}

            {!meta && since === null && recent.length > 0 && (
              <RecentRow entries={recent} onOpen={open} onDelete={setToDelete} onAll={() => setTab('history')} notify={notify} />
            )}
          </>
        )}

        {tab === 'batch' && <BatchPanel store={store} onOpen={open} notify={notify} />}

        {tab === 'history' && (
          <Library
            store={store}
            mark={mark}
            onOpen={open}
            onDelete={setToDelete}
            onFix={fix}
            onStart={() => {
              setTab('single');
              window.setTimeout(() => inputRef.current?.focus(), 80);
            }}
            notify={notify}
          />
        )}
      </AnimatedTabViewport>

      <QuickLook item={look} onClose={() => setLook(null)} notify={notify} />
      <DeleteDialog entry={toDelete} onClose={() => setToDelete(null)} notify={notify} />
      <EngineDialog open={engineOpen} onClose={() => setEngineOpen(false)} engine={store.engine} notify={notify} />
    </div>
  );
};
