/** File Converter page: choose files, choose what each becomes, convert. Shared parts are in modules/files/. */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PageHead } from '../components/PageHead';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowDown, ArrowRight, ArrowUp, Files, Scissors, SlidersHorizontal, Sparkles, SquareStack } from 'lucide-react';
import type { AppSettings, ConversionJob, ModuleId, SupportedFormatsMatrix } from '../types/nexus';
import { formatBytes, getFileUrl, nexusRpc } from '../api/client';
import { GlassButton, SegmentedGlassBar } from '../components/GlassUI';
import { pokeActivity } from '../state/activity';
import { useHandoff } from '../utils/handoff';
import { isMotionDisabled } from '../utils/motion';
import { Bench, filesIn, filesOf, usePageDrop, useBench, type Incoming, asList } from './files/bench';
import { Showcase } from '../components/Showcase';
import { ToDocumentScene, ToPictureScene, ToSoundScene, ToVideoScene } from '../components/showcaseScenes';
import { AddMore, DropCard } from './files/DropCard';
import { FileNav } from './files/FileNav';
import { FormatPicker } from './files/FormatPicker';
import { ClipEditor } from './files/ClipEditor';
import { clean, isEmpty, said as saysEdit, type Edit } from './files/edit';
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
  const n = j.edit?.join?.length;
  const same = plain(j.source_format) === j.target_format;
  const change = n ? '' : saysEdit(j.edit, kindOf(j.source_format, m) !== 'image');
  const what = [n ? `${n + 1} files as one ${j.target_format.toUpperCase()}` : same ? j.target_format.toUpperCase() : `${plain(j.source_format).toUpperCase() || 'File'} to ${j.target_format.toUpperCase()}`, change].filter(Boolean).join(', ');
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

/** What was asked for, if this file can become that, otherwise the likeliest. Empty as long as nobody knows what is possible. */
const wished = (ext: string, to: string | null, m: SupportedFormatsMatrix | null): string | undefined => (to && m && targetsFor(ext, m).some((g) => g.formats.includes(to)) ? to : firstTarget(ext, m));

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
  const [asOne, setAsOne] = useState(false);
  const [cut, setCut] = useState<string | null>(null);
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

  /** Asked for before there was a file: "take the sound out" holds for the films that come next. */
  const wish = useRef<string | null>(null);
  const add = useCallback((list: Incoming[]) => {
    const to = wish.current;
    if (known) wish.current = null;
    bench.add(list, (ext) => wished(ext, to, known));
  }, []);
  // Files that arrived before the list of formats did: what was asked for them still holds.
  useEffect(() => {
    if (!matrix) return;
    const late = held.filter((h) => !h.target);
    for (const h of late) bench.patch(h.id, { target: wished(h.ext, wish.current, matrix) });
    if (late.length) wish.current = null;
  }, [matrix, held]);

  useHandoff('converter', (h) => {
    if (!h.files?.length) {
      wish.current = h.intent ?? null;
      return;
    }
    const list = asList(h.files);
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

  /** Films join films, sounds join sounds. */
  const all = held.length > 1 && held.every((h) => kindOf(h.ext, matrix) === kindOf(held[0].ext, matrix)) ? kindOf(held[0].ext, matrix) : null;
  const canJoin = (all === 'video' || all === 'audio') && Boolean(matrix?.ffmpeg_available), joined = canJoin && asOne;
  /** What every file of the list can become. */
  const common = useMemo((): TargetGroup[] => {
    if (held.length < 2) return [];
    if (joined) return targetsFor(held[0].ext, matrix, true).map((g) => ({ ...g, formats: g.formats.filter((f) => f !== 'gif') })).filter((g) => g.kind === all);
    const each = held.map((h) => targetsFor(h.ext, matrix, !isEmpty(h.edit)));
    const shared = each[0]
      .map((g) => ({ ...g, formats: g.formats.filter((f) => each.every((l) => l.some((x) => x.formats.includes(f)))) }))
      .filter((g) => g.formats.length > 0);
    // A song and a photo only share "archive", and one ZIP for each is not
    // what anybody means by "all".
    return shared.some((g) => g.kind !== 'archive') || held.every((h) => kindOf(h.ext, matrix) === 'archive') ? shared : [];
  }, [held, matrix, joined, all]);
  const one = held.every((h) => h.target === held[0]?.target) ? held[0]?.target : undefined;

  /** The one format of several files that become one: their own where it can be written. */
  const own = plain(held[0]?.ext ?? '');
  const possible = common.flatMap((g) => g.formats);
  const together = one && possible.includes(one) ? one : possible.includes(own) ? own : possible[0];
  const being = held.find((h) => h.id === cut) ?? null;

  const pick = (ids: string[], format: string) => {
    for (const h of held) {
      if (!ids.includes(h.id)) continue;
      bench.patch(h.id, { target: format, picked: true });
      if (format !== plain(h.ext)) rememberTarget(h.ext, format, matrix);
      // A GIF holds a minute at most: the piece is chosen right away.
      if (format === 'gif' && ids.length === 1 && h.path && !h.edit?.to) setCut(h.id);
    }
  };

  /** Something is changed: its own format becomes the natural choice. Nothing is changed any more: it is none. */
  const change = (id: string, edit: Edit) => {
    const h = bench.get().find((x) => x.id === id);
    if (!h) return;
    const own = plain(h.ext), kind = kindOf(h.ext, matrix), writes = kind !== 'other' && matrix?.outputs[kind].includes(own);
    const target = !isEmpty(edit) && !h.picked && writes ? own : isEmpty(edit) && h.target === own ? firstTarget(h.ext, matrix) : h.target;
    bench.patch(id, { edit: isEmpty(edit) ? undefined : edit, target });
  };

  const start = async () => {
    if (!ready.length || reading || sending) return;
    setSending(true);
    try {
      const common = { quality_preset: quality, preserve_metadata: keep, output_dir: null };
      const [first, ...rest] = ready;
      const made = await nexusRpc<ConversionJob[]>('converter_batch_enqueue', {
        jobs: joined
          ? [{ ...common, source_path: first.path, target_format: together, edit: { from: first.edit?.from, to: first.edit?.to, join: rest.map((h) => ({ path: h.path, from: h.edit?.from, to: h.edit?.to })) } }]
          : ready.map((h) => ({ ...common, source_path: h.path, target_format: h.target, edit: clean(h.edit) })),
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
      <PageHead id="converter" note="The same file in another format">
        <FileNav value="converter" onNavigate={onNavigate} />
      </PageHead>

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
            {canJoin && (
              <div className="fw-way">
                <SegmentedGlassBar<'each' | 'one'>
                  layoutId="converter-way"
                  size="sm"
                  ariaLabel="What to make"
                  value={asOne ? 'one' : 'each'}
                  onChange={(v) => setAsOne(v === 'one')}
                  options={[
                    { id: 'each', label: 'Each file', icon: <Files className="w-3.5 h-3.5" />, testId: 'converter-way-each' },
                    { id: 'one', label: all === 'video' ? 'One film' : 'One sound', icon: <SquareStack className="w-3.5 h-3.5" />, testId: 'converter-way-one' },
                  ]}
                />
              </div>
            )}
            {common.length > 0 && (
              <div className="fw-all">
                <span>{joined ? 'As' : 'All to'}</span>
                <FormatPicker value={joined ? together : one} groups={common} label="Format for all files" testId="converter-target-all" onPick={(f) => pick(held.map((h) => h.id), f)} />
              </div>
            )}
            <AddMore onFiles={add} testId="converter-file-input" />
            <GlassButton size="sm" variant="ghost" onClick={() => bench.clear()}>
              Remove all
            </GlassButton>
          </div>
          <ul className="fw-rows">
            <AnimatePresence initial={false} mode="popLayout">
              {held.slice(0, SHOWN).map((h, i) => {
                const groups = targetsFor(h.ext, matrix, !isEmpty(h.edit)), kind = kindOf(h.ext, matrix);
                const moving = kind === 'video' || kind === 'audio' || h.ext === 'gif', Icon = moving ? Scissors : SlidersHorizontal;
                const label = moving ? `Cut and change ${h.name}` : `Change ${h.name}`;
                return (
                  <HeldRow
                    key={h.id}
                    item={h}
                    kind={kind}
                    before={joined ? <span className="fw-num">{i + 1}</span> : undefined}
                    note={saysEdit(joined ? { from: h.edit?.from, to: h.edit?.to } : h.edit, kind !== 'image')}
                    problem={matrix && !groups.length ? 'This kind of file cannot be converted' : undefined}
                    onRemove={() => bench.remove(h.id)}
                  >
                    {(moving ? Boolean(matrix?.ffmpeg_available) && h.ext !== 'gif' : kind === 'image') && h.path && (
                      <button type="button" className="nx-icon-btn fw-cut" data-on={!isEmpty(h.edit)} data-testid="converter-cut" aria-label={label} title={moving ? 'Cut and change' : 'Size and turn'} onClick={() => setCut(h.id)}><Icon size={17} /></button>
                    )}
                    {joined ? (
                      <span className="fw-order">
                        <button type="button" className="nx-icon-btn" aria-label={`${h.name} earlier`} title="Earlier" disabled={i === 0} onClick={() => bench.move(h.id, -1)}><ArrowUp size={16} /></button>
                        <button type="button" className="nx-icon-btn" aria-label={`${h.name} later`} title="Later" disabled={i === held.length - 1} onClick={() => bench.move(h.id, 1)}><ArrowDown size={16} /></button>
                      </span>
                    ) : (
                      <span className="fw-becomes">
                        <ArrowRight className="w-4 h-4" />
                        <FormatPicker value={h.target} groups={groups} label={`Format for ${h.name}`} testId="converter-target-select" onPick={(f) => pick([h.id], f)} />
                      </span>
                    )}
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
              {reading > 0 ? `Reading ${held.length - reading + 1} of ${held.length}` : joined ? `Join ${ready.length} files` : ready.length > 1 ? `Convert ${ready.length} files` : one ? `Convert to ${one.toUpperCase()}` : 'Convert'}
            </GlassButton>
          </div>
        </section>
      )}

      {being && (
        <ClipEditor
          open
          path={being.path}
          name={being.name}
          kind={kindOf(being.ext, matrix) === 'image' ? 'picture' : 'film'}
          preview={being.preview}
          value={being.edit}
          most={being.target === 'gif' && !joined ? 60 : undefined}
          pieceOnly={joined}
          onSave={(e) => change(being.id, joined ? { ...being.edit, from: e.from, to: e.to } : e)}
          onClose={() => setCut(null)}
        />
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
