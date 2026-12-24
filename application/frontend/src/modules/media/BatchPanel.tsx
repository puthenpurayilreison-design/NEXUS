/** Media Downloader, Several links: many links pasted at once, each read and saved. */
import React, { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { CircleAlert, ClipboardPaste, Film, Link2, Music, X } from 'lucide-react';
import type { MediaHistoryEntry } from '../../types/nexus';
import { nexusRpc } from '../../api/client';
import { GlassButton, SegmentedGlassBar } from '../../components/GlassUI';
import { phaseLabel } from '../../state/activity';
import { detectMediaPlatform } from '../../utils/platformDetect';
import { isMotionDisabled } from '../../utils/motion';
import { again, type Notify } from './actions';
import { amount, explain, hostOf, isActive, keepChoice, linksIn, measured, readChoice, type AudioFormat } from './model';
import { addActive, type MediaSnapshot } from './mediaStore';
import { StateMark } from './QueuePanel';
import { SuppliedPlatformLogo } from './StageScene';

type Ceiling = 'best' | '1080' | '720' | '480';

interface Row {
  url: string;
  id: string | null;
  error: string | null;
}

// Outside the component: leaving the page does not lose the list.
let kept: { text: string; rows: Row[] } = { text: '', rows: [] };

export function keepLinks(links: string[]): void {
  kept = { text: [...new Set([...linksIn(kept.text), ...links])].join('\n'), rows: kept.rows };
}

const short = (url: string): string => {
  try {
    const u = new URL(url);
    const rest = decodeURIComponent(`${u.pathname}${u.search}`).replace(/\/$/, '');
    return rest.length > 64 ? `${rest.slice(0, 40)}…${rest.slice(-18)}` : rest || '/';
  } catch {
    return url;
  }
};

/** Many links at once: paste anything that contains them. */
export const BatchPanel: React.FC<{
  store: MediaSnapshot;
  onOpen: (e: MediaHistoryEntry) => void;
  notify: Notify;
}> = ({ store, onOpen, notify }) => {
  const [text, setTextState] = useState(kept.text);
  const [rows, setRowsState] = useState<Row[]>(kept.rows);
  const [mode, setMode] = useState<'video' | 'audio'>(() => readChoice().mode);
  const [ceiling, setCeiling] = useState<Ceiling>(() => {
    const c = readChoice().ceiling;
    return c === null ? 'best' : c >= 1080 ? '1080' : c >= 720 ? '720' : '480';
  });
  const [audio, setAudio] = useState<AudioFormat>(() => readChoice().audio);
  const [busy, setBusy] = useState(false);
  const still = isMotionDisabled();
  const links = useMemo(() => linksIn(text), [text]);

  const setText = (t: string) => {
    kept = { ...kept, text: t };
    setTextState(t);
  };
  const setRows = (r: Row[]) => {
    kept = { ...kept, rows: r };
    setRowsState(r);
  };

  const now = useMemo(() => new Map([...store.history, ...store.active].map((e) => [e.id, e])), [store.history, store.active]);
  const live = rows.map((r) => ({ ...r, entry: r.id ? now.get(r.id) : undefined }));
  const ended = live.filter((r) => r.error || (r.entry && !isActive(r.entry))).length;
  const good = live.filter((r) => r.entry?.status === 'completed').length;

  const start = async () => {
    if (!links.length || busy) return;
    setBusy(true);
    keepChoice({ mode, ceiling: ceiling === 'best' ? null : Number(ceiling), audio });
    try {
      const r = await nexusRpc<{ queued: MediaHistoryEntry[]; errors: { url: string; error: string }[] }>('media_batch_download', {
        urls: links,
        extract_audio: mode === 'audio',
        audio_format: mode === 'audio' ? audio : null,
        format_id: mode === 'video' && ceiling !== 'best' ? `res-${ceiling}` : null,
      });
      const fresh: Row[] = [
        ...r.queued.map((e) => ({ url: e.source_url, id: e.id, error: null })),
        ...r.errors.map((e) => ({ url: e.url, id: null, error: e.error })),
      ];
      // A finished earlier round makes room, a running one stays.
      const before = live.filter((x) => x.entry && isActive(x.entry)).map(({ url, id, error }) => ({ url, id, error }));
      setRows([...before, ...fresh]);
      if (kept.text === text) setText(''); // the next links may be there already
      addActive(r.queued);
    } catch (e: unknown) {
      const x = explain(e instanceof Error ? e.message : String(e));
      notify(`${x.title}. ${x.text}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="md-batch" data-testid="media-batch">
      <section className="nx-card md-batch-in" aria-label="Links">
        <div className="md-batch-box" data-filled={text.length > 0}>
          <textarea
            data-testid="media-batch-input"
            value={text}
            onChange={(e) => setText(e.target.value)}
            spellCheck={false}
            aria-label="Links, one per line or inside any text"
            placeholder={'Paste links here.\nOne per line, or a whole message: NEXUS finds them in the text.'}
          />
          {!text && (
            <GlassButton
              size="sm"
              onClick={async () => {
                try {
                  const t = await navigator.clipboard.readText();
                  if (linksIn(t).length) setText(t);
                  else notify('There is no link on the clipboard.', 'info');
                } catch {
                  notify('Press Ctrl+V in the box to paste.', 'info');
                }
              }}
            >
              <ClipboardPaste className="w-4 h-4" /> Paste
            </GlassButton>
          )}
        </div>

        <AnimatePresence initial={false}>
          {links.length > 0 && (
            <motion.div
              className="overflow-hidden"
              initial={still ? false : { height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={still ? undefined : { height: 0, opacity: 0 }}
              transition={{ duration: still ? 0 : 0.28, ease: [0.22, 1, 0.36, 1] }}
            >
              <ul className="md-links" data-testid="media-batch-links">
                <AnimatePresence initial={false}>
                  {links.map((l) => {
                    const p = detectMediaPlatform(l);
                    return (
                      <motion.li
                        key={l}
                        layout={still ? false : 'position'}
                        initial={still ? false : { opacity: 0, scale: 0.9 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={still ? undefined : { opacity: 0, scale: 0.9, transition: { duration: 0.12 } }}
                        transition={{ duration: still ? 0 : 0.2 }}
                        title={l}
                      >
                        {p ? <SuppliedPlatformLogo platform={p} size={18} /> : <Link2 className="w-4 h-4" />}
                        <span>{p ? short(l) : `${hostOf(l)}${short(l)}`}</span>
                        <button type="button" aria-label={`Remove ${l}`} title="Remove" onClick={() => setText(links.filter((x) => x !== l).join('\n'))}>
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </motion.li>
                    );
                  })}
                </AnimatePresence>
              </ul>
            </motion.div>
          )}
        </AnimatePresence>

        <div className="md-batch-bar">
          <SegmentedGlassBar<'video' | 'audio'>
            layoutId="media-batch-mode"
            ariaLabel="What to save"
            value={mode}
            onChange={setMode}
            options={[
              { id: 'video', label: 'Video', icon: <Film className="w-4 h-4" />, testId: 'media-batch-video' },
              { id: 'audio', label: 'Audio', icon: <Music className="w-4 h-4" />, testId: 'media-batch-audio' },
            ]}
          />
          {mode === 'video' ? (
            <SegmentedGlassBar<Ceiling>
              layoutId="media-batch-quality"
              ariaLabel="Highest quality"
              value={ceiling}
              onChange={setCeiling}
              options={[
                { id: 'best', label: 'Best' },
                { id: '1080', label: 'Up to 1080p' },
                { id: '720', label: '720p' },
                { id: '480', label: '480p' },
              ]}
            />
          ) : (
            <SegmentedGlassBar<AudioFormat>
              layoutId="media-batch-audio-format"
              ariaLabel="Format"
              value={audio}
              onChange={setAudio}
              options={[
                { id: 'mp3', label: 'MP3' },
                { id: 'm4a', label: 'M4A' },
                { id: 'wav', label: 'WAV' },
              ]}
            />
          )}
          <span className="flex-1" />
          <GlassButton variant="primary" size="lg" disabled={!links.length} loading={busy} onClick={() => void start()} testId="media-batch-start">
            {links.length > 1 ? `Download ${links.length} links` : links.length === 1 ? 'Download 1 link' : 'Download'}
          </GlassButton>
        </div>
      </section>

      {live.length > 0 && (
        <section className="nx-card md-queue" aria-label="This list" data-testid="media-batch-rows">
          <div className="md-queue-head">
            <div>
              <h3>{ended === live.length ? 'All done' : 'On their way'}</h3>
              <p>
                {good} of {live.length} saved
                {ended > good ? `, ${ended - good} did not work` : ''}
              </p>
            </div>
            {ended === live.length && (
              <GlassButton size="sm" variant="ghost" onClick={() => setRows([])}>
                Clear
              </GlassButton>
            )}
          </div>
          <div className="md-batch-meter" aria-hidden="true">
            {live.map((r) => (
              <i key={r.id ?? r.url} data-tone={r.error || r.entry?.status === 'failed' ? 'bad' : r.entry?.status === 'completed' ? 'good' : 'wait'}>
                <b style={{ transform: `scaleX(${r.error || (r.entry && !isActive(r.entry)) ? 1 : r.entry ? (measured(r.entry) ?? 0) / 100 : 0})` }} />
              </i>
            ))}
          </div>
          <ul className="md-batch-rows">
            {live.map((r) => {
              const p = detectMediaPlatform(r.url);
              const e = r.entry;
              const why = r.error ? explain(r.error) : e?.status === 'failed' ? explain(e.error_msg ?? '') : null;
              return (
                <li key={r.id ?? r.url}>
                  <span className="md-batch-logo">{p ? <SuppliedPlatformLogo platform={p} size={20} /> : <Link2 className="w-4 h-4" />}</span>
                  <span className="md-batch-text">
                    <strong>{e?.title && !/^https?:/.test(e.title) ? e.title : `${hostOf(r.url)}${short(r.url)}`}</strong>
                    <small>
                      {why
                        ? `${why.title}. ${why.text}`
                        : !e || e.status === 'queued'
                          ? 'Waiting for its turn'
                          : isActive(e)
                            ? [phaseLabel(e.phase), amount(e)].filter(Boolean).join(', ')
                            : e.status === 'completed'
                              ? e.stream_info || e.quality
                              : 'Stopped'}
                    </small>
                  </span>
                  {e?.status === 'completed' && (
                    <button type="button" className="md-open" onClick={() => onOpen(e)}>
                      Open
                    </button>
                  )}
                  {e && (e.status === 'failed' || e.status === 'cancelled') && (
                    <button type="button" className="md-open" onClick={() => again(e, notify)}>
                      Try again
                    </button>
                  )}
                  {e ? <StateMark e={e} /> : r.error ? <span className="md-mark" data-tone="bad"><CircleAlert className="w-4 h-4" /></span> : null}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
};
