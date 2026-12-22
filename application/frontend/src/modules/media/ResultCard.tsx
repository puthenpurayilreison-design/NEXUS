import { SponsorOptions } from './SponsorOptions';
import { SPRING } from '../../utils/motion';
/** Media Downloader: what was found at a link, with the choice of format and quality. */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, ExternalLink, Film, Image as ImageIcon, Info, Music } from 'lucide-react';
import type { MediaFormatOption, MediaHistoryEntry, MediaMetadata } from '../../types/nexus';
import { formatClock, formatSpeed, nexusRpc, openExternalUrl, revealOutputFile } from '../../api/client';
import { GlassButton, SegmentedGlassBar } from '../../components/GlassUI';
import { LiveChart } from '../../components/LiveChart';
import { detectMediaPlatform } from '../../utils/platformDetect';
import { DownloadFlow } from './DownloadFlow';
import { CoverBuild } from './CoverBuild';
import { isMotionDisabled } from '../../utils/motion';
import { Cover } from './Cover';
import { GetButton, track } from './GetButton';
import { PlaylistPicker } from './PlaylistPicker';
import {
  classOf,
  explain,
  groupFormats,
  isCollection,
  keepChoice,
  longDuration,
  onlyPictures,
  pickVideo,
  pictureFacts,
  readChoice,
  siteOf,
  sizeText,
  type AudioFormat,
  type Choice,
  type Fix,
  type Mode,
} from './model';
import { addActive, stopMedia, type MediaSnapshot } from './mediaStore';
import { buttonLook, PLATFORM_STAGE_THEMES } from './stageThemes';
import { SuppliedPlatformLogo } from './StageScene';

const AUDIO_NOTE: Record<AudioFormat, string> = {
  mp3: 'Plays on everything',
  m4a: 'Best sound for its size',
  wav: 'Not compressed, for editing',
};

/** Rows of one rounded list, like a settings page: arrow keys move the choice. */
const Choices: React.FC<{
  label: string;
  value: string;
  onChange: (id: string) => void;
  rows: { id: string; testId?: string; title: string; note: string; tag?: string; size: string }[];
}> = ({ label, value, onChange, rows }) => {
  const box = useRef<HTMLDivElement>(null);
  const move = (e: React.KeyboardEvent) => {
    const step = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const at = rows.findIndex((r) => r.id === value);
    const next = rows[(at + step + rows.length) % rows.length];
    onChange(next.id);
    box.current?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[rows.indexOf(next)]?.focus();
  };
  return (
    <div ref={box} className="md-choices" role="radiogroup" aria-label={label} onKeyDown={move}>
      {rows.map((r) => {
        const on = r.id === value;
        return (
          <button
            key={r.id}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={on ? 0 : -1}
            data-testid={r.testId}
            className="md-choice"
            onClick={() => onChange(r.id)}
          >
            <span className="md-choice-title">
              {r.title}
              {r.tag && <em>{r.tag}</em>}
            </span>
            <span className="md-choice-note">{r.note}</span>
            <span className="md-choice-size">{r.size}</span>
            <span className="md-choice-check">{on && <Check className="w-4 h-4" strokeWidth={2.6} />}</span>
          </button>
        );
      })}
    </div>
  );
};

export interface ResultCardHandle {
  take: () => void;
}

export const ResultCard = React.forwardRef<
  ResultCardHandle,
  {
    meta: MediaMetadata;
    store: MediaSnapshot;
    onOpen: (e: MediaHistoryEntry) => void;
    onFix: (f: Fix) => void;
    /** Downloads this card reports on itself. */
    onTracked: (ids: string[]) => void;
    notify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
  }
>(({ meta, store, onOpen, onFix, onTracked, notify }, handle) => {
  const groups = useMemo(() => groupFormats(meta), [meta]);
  const collection = isCollection(meta);
  const pictures = onlyPictures(meta);
  const album = meta.formats.some(f=>f.id==='gallery-original');
  const albumSummary = album ? ['image','video'].map(kind=>{const n=meta.collection_items.filter(i=>i.media_type===kind).length;return n?`${n} ${kind==='image'?'photo':'video'}${n===1?'':'s'}`:'';}).filter(Boolean).join(' · '):'';
  const [choice, setChoice] = useState<Choice>(readChoice);
  const [mode, setMode] = useState<Mode>(() =>
    album ? 'video' : groups.video.length && (choice.mode === 'video' || !groups.audio.length)
      ? 'video'
      : groups.audio.length || groups.video.length
        ? 'audio'
        : 'image'
  );
  const [videoId, setVideoId] = useState(() => pickVideo(groups.video, choice.ceiling));
  const [imageId, setImageId] = useState(() => groups.image[0]?.id ?? '');
  const [picked, setPicked] = useState<Set<number>>(() => new Set(meta.collection_items.map((c) => c.index)));
  const [ratio, setRatio] = useState<number | null>(null);
  const [starting, setStarting] = useState(false);
  const still = isMotionDisabled();

  // A link that is already on its way shows its progress instead of a button
  // that would download it twice.
  const [jobs, setJobs] = useState<MediaHistoryEntry[]>(() =>
    collection ? [] : store.active.filter((e) => e.source_url === meta.source_url)
  );
  const jobKey = jobs.map((j) => j.id).join();
  const known = useMemo(() => {
    if (!jobKey) return [];
    const now = new Map([...store.history, ...store.active].map((e) => [e.id, e]));
    return jobs.map((j) => now.get(j.id) ?? j);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobKey, store.active, store.history]);
  const state = track(known);
  useEffect(() => {
    onTracked(collection || !jobKey ? [] : jobKey.split(','));
    return () => onTracked([]);
  }, [jobKey, collection, onTracked]);
  const speed = useMemo(() => [{ id: 'speed', label: 'Speed', color: 'var(--viz-down)', values: store.speed, fill: true }], [store.speed]);
  const alone = store.active.length === 1 && !collection;

  // Another quality means another download.
  const settled = state.step === 'done' || state.step === 'failed';
  const reset = () => {
    if (settled) setJobs([]);
  };

  const saved = useMemo(
    () => (collection ? undefined : store.history.find((e) => e.source_url === meta.source_url && e.status === 'completed' && !e.file_missing)),
    [store.history, meta.source_url, collection]
  );

  const remember = (c: Partial<Choice>) => {
    const next = { ...choice, ...c };
    setChoice(next);
    keepChoice(next);
  };

  const audioRows: AudioFormat[] = useMemo(() => {
    const own = groups.audio.map((a) => a.container).filter((c): c is AudioFormat => ['mp3', 'm4a', 'wav'].includes(c));
    // A plain video file: FFmpeg can take the sound out of it.
    return own.length ? own : store.engine?.ffmpeg_available !== false ? ['mp3', 'm4a', 'wav'] : [];
  }, [groups.audio, store.engine?.ffmpeg_available]);
  const audio = audioRows.includes(choice.audio) ? choice.audio : (audioRows[0] ?? 'mp3');
  const audioOption = groups.audio.find((a) => a.container === audio);
  const video = groups.video.find((f) => f.id === videoId) ?? groups.video[0];
  const image = groups.image.find((f) => f.id === imageId) ?? groups.image[0];
  const chosen: MediaFormatOption | undefined = mode === 'video' ? video : mode === 'audio' ? audioOption : image;

  const take = async () => {
    if (starting || state.step === 'busy') return;
    if (collection && (pictures || mode !== 'image') && !picked.size) {
      notify('Choose at least one item.', 'info');
      return;
    }
    setStarting(true);
    try {
      const entries = await nexusRpc<MediaHistoryEntry[]>('media_download', {
        source_url: meta.source_url,
        format_id: chosen?.id ?? video?.id ?? null,
        extract_audio: mode === 'audio',
        audio_format: mode === 'audio' ? audio : null,
        selected_collection_indices:
          collection && (mode !== 'image' || pictures) ? [...picked].sort((a, b) => a - b) : null,
      });
      setJobs(entries);
      addActive(entries);
    } catch (e: unknown) {
      const x = explain(e instanceof Error ? e.message : String(e));
      notify(`${x.title}. ${x.text}`, 'error');
    } finally {
      setStarting(false);
    }
  };
  const takeRef = useRef(take);
  takeRef.current = take;
  React.useImperativeHandle(handle, () => ({ take: () => void takeRef.current() }), []);

  useEffect(() => {
    if (mode === 'image' && !groups.image.length && !pictures) setMode(groups.video.length ? 'video' : 'audio');
  }, [mode, groups, pictures]);

  const platform = detectMediaPlatform(meta.source_url);
  const site = siteOf(meta.platform, meta.source_url);
  const author = meta.author && meta.author.replace(/^www\./, '') !== site ? meta.author : null;
  const film = groups.video.find((f) => f.direct_url && !f.requires_ytdlp)?.direct_url ?? null;
  const theme = platform ? PLATFORM_STAGE_THEMES[platform] : null;
  const light = document.documentElement.dataset.theme === 'light';
  const noun = album ? ['file','files'] : pictures ? ['picture', 'pictures'] : mode === 'audio' ? ['track', 'tracks'] : ['video', 'videos'];
  const label = collection && mode !== 'image'
    ? picked.size
      ? `Download ${picked.size} ${picked.size === 1 ? noun[0] : noun[1]}`
      : 'Nothing chosen'
    : pictures
      ? `Download ${picked.size} ${picked.size === 1 ? noun[0] : noun[1]}`
      : mode === 'audio'
        ? `Download ${audio.toUpperCase()}`
        : mode === 'image'
          ? 'Download the cover'
          : chosen && classOf(chosen.id)
            ? `Download ${chosen.quality}`
            : 'Download';

  const notice = meta.restriction_notice ? explain(meta.restriction_notice) : null;
  const canTake = !meta.is_live && !meta.drm_protected && (groups.video.length + groups.audio.length + groups.image.length > 0 || collection);
  const portrait = ratio !== null && ratio < 0.85;
  const measuredShape = groups.video.find((f) => f.width && f.height);
  const shape = portrait ? 'portrait' : ratio !== null && ratio < 1.2 ? 'square' : 'wide';
  const mainKind: Mode = groups.video.length || meta.is_playlist ? 'video' : groups.audio.length ? 'audio' : 'image';
  const busy = state.step === 'busy' || starting;

  return (
    <motion.section
      className="nx-card md-result"
      aria-label={meta.title}
      data-testid="media-result"
      initial={still ? false : { opacity: 0, y: 18, scale: 0.985 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={still ? { duration: 0 } : { type: 'spring', ...SPRING.move }}
    >
      {meta.thumbnail_url && (
        <div className="md-ambient" aria-hidden="true">
          <Cover url={meta.thumbnail_url} kind={mainKind} eager />
        </div>
      )}

      <div className="md-result-grid" data-shape={shape}>
        <div className="md-art">
          <Cover url={meta.thumbnail_url} film={film} kind={mainKind} eager onRatio={setRatio} alt="" className="md-art-img" />
          {!collection && (starting || state.step === 'busy' || (state.step === 'done' && jobs.length > 0)) && (
            <CoverBuild
              url={meta.thumbnail_url}
              platform={platform}
              pct={starting && state.step !== 'busy' ? null : state.pct}
              speed={store.speed[store.speed.length - 1] ?? 0}
              done={state.step === 'done'}
              joining={known.some((e) => ['merging', 'extracting_audio', 'tagging', 'finalizing', 'verifying'].includes(e.phase ?? ''))}
              sound={mode === 'video'}
            />
          )}
          {meta.duration_secs ? <span className="md-art-time">{formatClock(meta.duration_secs)}</span> : null}
        </div>

        <div className="md-result-body">
          <header>
            <div className="md-result-site">
              {platform ? <SuppliedPlatformLogo platform={platform} size={18} /> : null}
              <span>{site}</span>
              <button type="button" className="nx-icon-btn" aria-label="Open the page in the browser" title="Open the page" onClick={() => openExternalUrl(meta.source_url)}>
                <ExternalLink className="w-3.5 h-3.5" />
              </button>
            </div>
            <h3 className="md-result-title">{meta.title}</h3>
            {(author || collection) && (
              <p className="md-result-by">
                {author}
                {author && collection ? ', ' : ''}
                {collection
                  ? albumSummary || `${meta.collection_total ?? meta.collection_items.length} ${pictures ? 'pictures' : 'items'}`
                  : ''}
              </p>
            )}
          </header>

          {notice && (
            <div className="md-notice" role="status">
              <Info className="w-4 h-4" />
              <span>
                <strong>{notice.title}.</strong> {notice.raw && notice.raw.length < 220 ? notice.raw : notice.text}
              </span>
              {notice.fix && notice.fix !== 'retry' && (
                <GlassButton size="sm" onClick={() => onFix(notice.fix)}>
                  {notice.fix === 'install-gallery' ? 'Set up gallery-dl' : notice.fix === 'install-engine' ? 'Install it' : notice.fix === 'update-engine' ? 'Update the engine' : notice.fix === 'install-ffmpeg' ? 'See FFmpeg' : 'Save as a file'}
                </GlassButton>
              )}
            </div>
          )}

          {canTake && !pictures && mode==='video' && meta.platform.toLowerCase()==='youtube' && <SponsorOptions/>}
          {canTake && !pictures && !album && (
            <div className="md-pick" data-busy={busy}>
              <SegmentedGlassBar<Mode>
                layoutId="media-output-mode-seg"
                fullWidth
                ariaLabel="What to save"
                value={mode}
                onChange={(m) => {
                  setMode(m);
                  if (m !== 'image') remember({ mode: m });
                  reset();
                }}
                options={[
                  { id: 'video', label: 'Video', icon: <Film className="w-4 h-4" />, testId: 'media-mode-video', disabled: !groups.video.length },
                  { id: 'audio', label: 'Audio', icon: <Music className="w-4 h-4" />, testId: 'media-mode-audio', disabled: !audioRows.length || (!groups.video.length && !groups.audio.length) },
                  { id: 'image', label: 'Cover', icon: <ImageIcon className="w-4 h-4" />, testId: 'media-mode-image', disabled: !groups.image.length },
                ]}
              />
              {mode === 'video' && groups.video.length > 0 && (
                <Choices
                  label="Quality"
                  value={video?.id ?? ''}
                  onChange={(id) => {
                    setVideoId(id);
                    const first = groups.video[0]?.id === id;
                    remember({ ceiling: first ? null : classOf(id) });
                    reset();
                  }}
                  rows={groups.video.map((f) => ({
                    id: f.id,
                    testId: `media-quality-${f.id}`,
                    title: f.quality,
                    tag: f.hdr ? 'HDR' : undefined,
                    note: pictureFacts(f) === f.quality ? f.container.toUpperCase() : pictureFacts(f),
                    size: sizeText(f),
                  }))}
                />
              )}
              {mode === 'audio' && (
                <Choices
                  label="Format"
                  value={audio}
                  onChange={(id) => {
                    remember({ audio: id as AudioFormat });
                    reset();
                  }}
                  rows={audioRows.map((a) => {
                    const o = groups.audio.find((x) => x.container === a);
                    return {
                      id: a,
                      testId: `media-audio-${a}`,
                      title: o?.quality && o.quality !== 'Original track' ? o.quality : a.toUpperCase(),
                      note: o?.label || AUDIO_NOTE[a],
                      size: o ? sizeText(o) : '',
                    };
                  })}
                />
              )}
              {mode === 'image' && (
                <Choices
                  label="Cover"
                  value={image?.id ?? ''}
                  onChange={(id) => {
                    setImageId(id);
                    reset();
                  }}
                  rows={groups.image.map((f) => ({
                    id: f.id,
                    testId: `media-image-${f.id}`,
                    title: f.quality,
                    note: `${f.container.toUpperCase()}, as the site publishes it`,
                    size: sizeText(f),
                  }))}
                />
              )}
            </div>
          )}

        </div>

        {canTake && (
          <div className="md-take">
            {(starting || state.step === 'busy' || (state.step === 'done' && jobs.length > 0)) && (
              <DownloadFlow
                platform={platform}
                pct={starting && state.step !== 'busy' ? null : state.pct}
                speed={store.speed[store.speed.length - 1] ?? 0}
                done={state.step === 'done'}
                light={light}
              />
            )}
            {album && known.length>0 && <small role="status">{known.filter(j=>j.status==='completed').length} / {known.length} files saved</small>}
            <GetButton
              state={state}
              starting={starting}
              label={label}
              size={collection ? '' : chosen ? sizeText(chosen) : ''}
              disabled={collection && (pictures || mode !== 'image') && picked.size === 0}
              look={buttonLook(theme, light)}
              color={theme && theme.id !== 'x' && theme.id !== 'tiktok' ? theme.accentHex : 'var(--nexus-accent)'}
              onStart={() => void take()}
              onStop={() => known.filter((e) => e.status === 'queued' || e.status === 'downloading').forEach((e) => void stopMedia(e.id))}
              onOpen={() => {
                const e = known.find((x) => x.status === 'completed' && x.output_path);
                if (!e) return;
                if (known.length > 1) void revealOutputFile(e.output_path!);
                else onOpen(e);
              }}
              onFolder={() => {
                const e = known.find((x) => x.output_path);
                if (e) {
                  void revealOutputFile(e.output_path!).then((ok) => {
                    if (!ok) notify('The folder could not be opened.', 'error');
                  });
                }
              }}
            />
            <AnimatePresence initial={false}>
              {alone && state.step === 'busy' && store.speed.some((v) => v > 0) && (
                <motion.div
                  className="md-take-chart"
                  initial={still ? false : { opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 104 }}
                  exit={still ? undefined : { opacity: 0, height: 0 }}
                  transition={{ duration: still ? 0 : 0.34, ease: [0.22, 1, 0.36, 1] }}
                >
                  <LiveChart timestamps={store.speedAt} series={speed} windowMs={45_000} format={formatSpeed} height={100} label="Download speed" testId="media-speed-chart" />
                </motion.div>
              )}
            </AnimatePresence>
            {saved && state.step === 'idle' && !starting && (
              <button type="button" className="md-have" onClick={() => onOpen(saved)}>
                <Check className="w-4 h-4" /> Already in your library, {saved.quality}
              </button>
            )}
          </div>
        )}
      </div>

      {collection && (
        <PlaylistPicker
          meta={meta}
          picked={picked}
          onPicked={(p) => {
            setPicked(p);
            reset();
          }}
          summary={(secs) => (secs ? longDuration(secs) : '')}
          jobs={known}
        />
      )}
      {measuredShape && <span className="sr-only">{pictureFacts(measuredShape)}</span>}
    </motion.section>
  );
});
ResultCard.displayName = 'ResultCard';
