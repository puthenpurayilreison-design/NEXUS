/** File Converter page: choose files, choose what each becomes, convert. Shared parts are in modules/files/. */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowRight, RefreshCw, Sparkles } from 'lucide-react';
import type { AppSettings, ConversionJob, ModuleId, SupportedFormatsMatrix } from '../types/nexus';
import { formatBytes, getFileUrl, nexusRpc } from '../api/client';
import { GlassButton, SegmentedGlassBar } from '../components/GlassUI';
import { pokeActivity } from '../state/activity';
import { useHandoff } from '../utils/handoff';
import { isMotionDisabled } from '../utils/motion';
import { Bench, filesIn, filesOf, usePageDrop, useBench, type Incoming } from './files/bench';
import { Showcase } from '../components/Showcase';
import { ToDocumentScene, ToPictureScene, ToSoundScene, ToVideoScene } from '../components/showcaseScenes';
import { AddMore, DropCard } from './files/DropCard';
import { FileNav } from './files/FileNav';
import { FormatPicker } from './files/FormatPicker';
import { firstTarget, kindOf, plain, rememberTarget, targetsFor, type TargetGroup } from './files/formats';
import { HeldRow } from './files/HeldRow';
import { MorphLive, useLiveJob } from './files/MorphLive';
import { JobList, said, useJobs, type FileJob, type Notify } from './files/JobList';
import { FlipScene } from './files/Scenes';
import { installComponent } from './media/mediaStore';

interface Props {
  settings: AppSettings;
  onNavigate: (mod: ModuleId) => void;
  notify: Notify;
}

type Quality = 'lossless' | 'high' | 'balanced' | 'compact';

const QUALITY: Record<Quality, { label: string; text: string }> = {
  lossless: { label: 'Original', text: 'Nothing is thrown away where the new format allows it. The largest files.' },
  high: { label: 'High', text: 'Looks and sounds like the original.' },
  balanced: { label: 'Balanced', text: 'Good quality at a sensible size.' },
  compact: { label: 'Small', text: 'Small files, with less detail in pictures and sound.' },
};

const SHOWN = 60;
const bench = new Bench();
let known: SupportedFormatsMatrix | null = null;

function asJob(j: ConversionJob, m: SupportedFormatsMatrix | null): FileJob {
  const kind = kindOf(j.target_format, m);
  const state = ({ queued: 'waiting', converting: 'running', completed: 'done', failed: 'failed', cancelled: 'stopped' } as const)[j.status];
  const what = `${plain(j.source_format).toUpperCase() || 'File'} to ${j.target_format.toUpperCase()}`;
  return {
    id: j.id,
    made: j.created_at,
    title: state === 'done' ? (j.output_path.split(/[\\/]/).pop() ?? j.source_name) : j.source_name,
    state,
    detail: {
      waiting: `${what}, waiting for its turn`,
      running: j.progress_pct > 0 ? `${what}, ${Math.floor(j.progress_pct)} %` : what,
      done: [what, j.output_bytes ? formatBytes(j.output_bytes) : ''].filter(Boolean).join(', '),
      failed: '',
      stopped: `${what}, stopped`,
    }[state],
    note: j.error_msg,
    pct: j.progress_pct > 0 ? j.progress_pct : null,
    path: j.output_path,
    size: j.output_bytes,
    kind,
    ext: j.target_format,
    picture: kind === 'image' && state === 'done' ? getFileUrl(j.output_path, true) : null,
  };
}

const onlyPath = (t: string): boolean => /^"?([a-zA-Z]:[\\/]|\\\\|\/)[^\n]+\.[^./\\\s"]{1,10}"?$/.test(t.trim());

/** Opens the dialog of the bench above. */
const ask = () => document.querySelector<HTMLInputElement>('[data-testid="converter-dropzone-input"]')?.click();

export const FileConverter: React.FC<Props> = ({ settings, onNavigate, notify }) => {
  const held = useBench(bench);
  const { jobs, refresh } = useJobs<ConversionJob>('converter_list');
  const live = useLiveJob(jobs);
  const [matrix, setMatrix] = useState<SupportedFormatsMatrix | null>(known);
  const [over, setOver] = useState<string[] | null>(null);
  const [quality, setQuality] = useState<Quality>(settings.default_conversion_quality as Quality);
  const [keep, setKeep] = useState(settings.preserve_metadata);
  const [byPath, setByPath] = useState(false);
  const [path, setPath] = useState('');
  const [sending, setSending] = useState(false);
  const [installing, setInstalling] = useState(false);
  const still = isMotionDisabled();

  const loadMatrix = useCallback(async () => {
    try {
      known = await nexusRpc<SupportedFormatsMatrix>('converter_formats');
      setMatrix(known);
    } catch {
      // Without it the page offers nothing it could not keep.
    }
  }, []);
  useEffect(() => void loadMatrix(), [loadMatrix]);
  useEffect(() => {
    setQuality(settings.default_conversion_quality as Quality);
    setKeep(settings.preserve_metadata);
  }, [settings.default_conversion_quality, settings.preserve_metadata]);

  const add = useCallback((list: Incoming[]) => bench.add(list, (ext) => firstTarget(ext, known)), []);
  // Files that arrived before the list of formats did.
  useEffect(() => {
    if (!matrix) return;
    for (const h of held) if (!h.target) bench.patch(h.id, { target: firstTarget(h.ext, matrix) });
  }, [matrix, held]);

  useHandoff('converter', (h) => {
    if (!h.files?.length) return;
    const list = h.files.map((file) => ({ file, rel: file.name }));
    // "Take out the sound": what it becomes is already chosen.
    if (h.intent) bench.add(list, () => h.intent!);
    else add(list);
  });
  usePageDrop((dt) => void filesIn(dt).then(({ list }) => add(list)), setOver);
  useEffect(() => {
    const paste = (e: ClipboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t?.closest('input, textarea, [contenteditable="true"]')) return;
      const { list } = filesOf(e.clipboardData?.files ?? null);
      const text = e.clipboardData?.getData('text/plain') ?? '';
      if (list.length) add(list);
      else if (onlyPath(text)) bench.addPath(text, (ext) => firstTarget(ext, known));
      else return;
      e.preventDefault();
    };
    window.addEventListener('paste', paste);
    return () => window.removeEventListener('paste', paste);
  }, [add]);

  const ready = held.filter((h) => h.path && h.target && !h.error);
  const reading = held.filter((h) => !h.path && !h.error).length;
  const total = held.reduce((a, h) => a + h.size, 0);
  const kinds = new Set(held.map((h) => (h.target ? kindOf(h.target, matrix) : 'other')));
  const tunable = kinds.has('video') || kinds.has('audio') || kinds.has('image');

  /** What every file of the list can become. */
  const common = useMemo((): TargetGroup[] => {
    if (held.length < 2) return [];
    const each = held.map((h) => targetsFor(h.ext, matrix));
    const shared = each[0]
      .map((g) => ({ ...g, formats: g.formats.filter((f) => each.every((l) => l.some((x) => x.formats.includes(f)))) }))
      .filter((g) => g.formats.length > 0);
    // A song and a photo only share "archive", and one ZIP for each is not
    // what anybody means by "all".
    return shared.some((g) => g.kind !== 'archive') || held.every((h) => kindOf(h.ext, matrix) === 'archive') ? shared : [];
  }, [held, matrix]);
  const one = held.every((h) => h.target === held[0]?.target) ? held[0]?.target : undefined;

  const pick = (ids: string[], format: string) => {
    for (const h of held) {
      if (!ids.includes(h.id)) continue;
      bench.patch(h.id, { target: format });
      rememberTarget(h.ext, format, matrix);
    }
  };

  const start = async () => {
    if (!ready.length || reading || sending) return;
    setSending(true);
    try {
      const made = await nexusRpc<ConversionJob[]>('converter_batch_enqueue', {
        jobs: ready.map((h) => ({ source_path: h.path, target_format: h.target, quality_preset: quality, preserve_metadata: keep, output_dir: null })),
      });
      const bad = made.filter((j) => j.status === 'failed');
      bench.clear();
      if (bad.length) notify(bad[0].error_msg ?? `${bad[0].source_name} cannot be converted.`, 'error');
    } catch (e: unknown) {
      notify(said(e, 'It could not be started.'), 'error');
    } finally {
      setSending(false);
      pokeActivity();
      await refresh();
    }
  };

  const install = async () => {
    setInstalling(true);
    try {
      await installComponent('ffmpeg', false);
      await loadMatrix();
      notify('Video and audio can be converted now.', 'success');
    } catch (e: unknown) {
      notify(said(e, 'FFmpeg could not be installed.'), 'error');
    } finally {
      setInstalling(false);
    }
  };

  const list = useMemo(() => (jobs ?? []).map((j) => asJob(j, matrix)), [jobs, matrix]);

  return (
    <div className="fw" data-testid="file-converter-module">
      <div className="md-head">
        <div className="flex items-center gap-3 min-w-0">
          <div className="nexus-module-header-badge">
            <RefreshCw className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-2xl font-bold tracking-tight">File Converter</h2>
            <p className="text-sm text-[var(--text-muted)]">The same file in another format</p>
          </div>
        </div>
        <FileNav value="converter" onNavigate={onNavigate} />
      </div>

      {matrix && !matrix.ffmpeg_available && (
        <div className="md-notice" role="status">
          <Sparkles className="w-4 h-4" />
          <span>Video and audio need FFmpeg, a free program NEXUS can set up for you. Pictures, documents and archives work without it.</span>
          <GlassButton size="sm" variant="primary" loading={installing} onClick={() => void install()}>
            Set it up
          </GlassButton>
        </div>
      )}

      <MorphLive job={live} />

      {held.length === 0 ? (
        <>
        <DropCard
          scene={<FlipScene waiting={over} />}
          title="Drop files anywhere on this page"
          text="Video, audio, pictures, documents and archives. They stay on this computer."
          over={over !== null}
          onFiles={add}
          testId="converter-dropzone"
        >
          {byPath ? (
            <form
              className="fw-path"
              onSubmit={(e) => {
                e.preventDefault();
                bench.addPath(path, (ext) => firstTarget(ext, matrix));
                setPath('');
              }}
            >
              <input
                data-testid="converter-path-input"
                type="text"
                value={path}
                autoFocus
                spellCheck={false}
                onChange={(e) => setPath(e.target.value)}
                placeholder="C:\Videos\holiday.mov"
                aria-label="Place of the file on this computer"
              />
              <GlassButton type="submit" size="sm" disabled={!path.trim()}>
                Add
              </GlassButton>
            </form>
          ) : (
            <button type="button" className="md-link fw-path-open" onClick={() => setByPath(true)}>
              Very large file? Type where it is, nothing is copied
            </button>
          )}
        </DropCard>
        <Showcase
          label="What can be converted"
          testId="converter-showcase"
          items={[
            { id: 'video', title: 'Video', text: 'MP4, MKV, WEBM, MOV and AVI.', scene: <ToVideoScene />, run: ask },
            { id: 'audio', title: 'Sound', text: 'MP3, M4A, WAV, FLAC and OGG. From films, too.', scene: <ToSoundScene />, run: ask },
            { id: 'image', title: 'Pictures', text: 'PNG, JPG, WEBP, AVIF, TIFF and more.', scene: <ToPictureScene />, run: ask },
            { id: 'document', title: 'Documents', text: 'PDF, Word, text and tables.', scene: <ToDocumentScene />, run: ask },
          ]}
        />
        </>
      ) : (
        <section className="nx-card fw-bench" data-over={over !== null} data-testid="converter-dropzone">
          <div className="fw-bench-head">
            <h3>
              {held.length === 1 ? '1 file' : `${held.length} files`}
              {total > 0 && <small>{formatBytes(total)}</small>}
            </h3>
            {common.length > 0 && (
              <div className="fw-all">
                <span>All to</span>
                <FormatPicker value={one} groups={common} label="Format for all files" testId="converter-target-all" onPick={(f) => pick(held.map((h) => h.id), f)} />
              </div>
            )}
            <AddMore onFiles={add} testId="converter-file-input" />
            <GlassButton size="sm" variant="ghost" onClick={() => bench.clear()}>
              Remove all
            </GlassButton>
          </div>
          <ul className="fw-rows">
            <AnimatePresence initial={false} mode="popLayout">
              {held.slice(0, SHOWN).map((h) => {
                const groups = targetsFor(h.ext, matrix);
                return (
                  <HeldRow
                    key={h.id}
                    item={h}
                    kind={kindOf(h.ext, matrix)}
                    problem={matrix && !groups.length ? 'This kind of file cannot be converted' : undefined}
                    onRemove={() => bench.remove(h.id)}
                  >
                    <span className="fw-becomes">
                      <ArrowRight className="w-4 h-4" />
                      <FormatPicker value={h.target} groups={groups} label={`Format for ${h.name}`} testId="converter-target-select" onPick={(f) => pick([h.id], f)} />
                    </span>
                  </HeldRow>
                );
              })}
            </AnimatePresence>
          </ul>
          {held.length > SHOWN && <p className="fw-rest">and {held.length - SHOWN} more</p>}
          <AnimatePresence initial={false}>
            {tunable && (
              <motion.div
                className="fw-options"
                initial={still ? false : { opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={still ? undefined : { opacity: 0, height: 0 }}
                transition={{ duration: still ? 0 : 0.26, ease: [0.22, 1, 0.36, 1] }}
              >
                <div>
                  <SegmentedGlassBar<Quality>
                    layoutId="converter-quality"
                    size="sm"
                    fullWidth
                    ariaLabel="Quality"
                    value={quality}
                    onChange={setQuality}
                    options={(Object.keys(QUALITY) as Quality[]).map((id) => ({ id, label: QUALITY[id].label, testId: `converter-quality-${id}` }))}
                  />
                  <p data-testid="converter-quality-desc">{QUALITY[quality].text}</p>
                </div>
                <label className="fw-keep">
                  <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} />
                  <span>
                    Keep the details
                    <small>Title, cover, date, place and camera</small>
                  </span>
                </label>
              </motion.div>
            )}
          </AnimatePresence>
          <div className="fw-go">
            <GlassButton variant="primary" size="lg" testId="converter-start-btn" disabled={!ready.length || reading > 0} loading={sending} onClick={() => void start()}>
              {reading > 0 ? `Reading ${held.length - reading + 1} of ${held.length}` : ready.length > 1 ? `Convert ${ready.length} files` : one ? `Convert to ${one.toUpperCase()}` : 'Convert'}
            </GlassButton>
          </div>
        </section>
      )}

      <JobList
        jobs={list}
        tool="converter"
        title={list.some((j) => j.state === 'running' || j.state === 'waiting') ? 'Converting' : 'Converted'}
        againLabel="Convert again"
        refresh={refresh}
        notify={notify}
        testId="converter-jobs-list"
        rowTestId="conversion-job"
      />
    </div>
  );
};
