/** Compressor page: pictures, videos and PDFs made smaller, folders packed, archives taken apart. Shared parts are in modules/files/. */
import React, { useCallback, useMemo, useRef, useState } from 'react';
import { PageHead } from '../components/PageHead';
import { SPRING } from '../utils/motion';
import { AnimatePresence, motion } from 'framer-motion';
import { Files, Package, PackageOpen, SplitSquareHorizontal } from 'lucide-react';
import type { CompressionJob, CompressionPreset, ModuleId } from '../types/nexus';
import { formatBytes, getFileUrl, nexusRpc } from '../api/client';
import { GlassButton, GlassModal, SegmentedGlassBar } from '../components/GlassUI';
import { AnimatedNumber } from '../components/motionKit';
import { pokeActivity } from '../state/activity';
import { useHandoff } from '../utils/handoff';
import { isMotionDisabled } from '../utils/motion';
import { asList, Bench, extOf, filesIn, usePageDrop, useBench, type Incoming } from './files/bench';
import { CompareView } from './files/CompareView';
import { Showcase } from '../components/Showcase';
import { FilmSmallerScene, FolderScene, PhotoSmallerScene, SmallerScene, UnpackScene } from '../components/showcaseScenes';
import { AddMore, DropCard } from './files/DropCard';
import { FileNav } from './files/FileNav';
import type { Kind } from './files/formats';
import { HeldRow } from './files/HeldRow';
import { JobList, said, useJobs, type FileJob, type Notify } from './files/JobList';
import { fileKind } from '../components/QuickLook';
import { PressScene } from './files/Scenes';
import { Tool3D } from '../tool3d/Tool3D';
import type { PressData } from '../tool3d/list';
import { PressLive, usePressJob } from './files/PressLive';
import { asPicks, Contents, many, noteOf, useLooks, Word } from './files/Unpack';
import { isArchive } from '../utils/archives';
import { placeOf } from '../utils/places';

interface Props {
  onNavigate: (mod: ModuleId) => void;
  notify: Notify;
}

type Way = 'files' | 'zip_bundle' | 'unpack';

const STRENGTH: Record<CompressionPreset, { label: string; text: string; zip: string }> = {
  high_quality: {
    label: 'Best quality',
    text: 'Looks the same. Photos and films keep their size.',
    zip: 'Quick, and everything stays in, even hidden system files.',
  },
  balanced: {
    label: 'Balanced',
    text: 'Hard to tell apart. Photos at most 2560 pixels wide or high, films at most 1920.',
    zip: 'Packed as tightly as ZIP can. Hidden system files stay out.',
  },
  smallest_size: {
    label: 'Smallest',
    text: 'For mail and chat. Less detail, photos at most 1600 pixels, films at most 1280.',
    zip: 'Packed as tightly as ZIP can. Hidden system files stay out.',
  },
};

/** What others take, in million bytes: always a little under their own way of counting. */
const LIMITS: { mb: number; who?: string; title: string }[] = [
  { mb: 8, title: 'At most 8 MB' },
  { mb: 20, who: 'Discord, mail', title: 'What Discord takes without Nitro since August 2026, and what most mail services take' },
  { mb: 64, who: 'WhatsApp', title: 'A video WhatsApp takes even on a slow connection' },
  { mb: 100, title: 'At most 100 MB' },
];
const FIT_KEY = 'nexus.compress.fit';
const lastFit = (): number => { try { const n = Number(localStorage.getItem(FIT_KEY)); return n >= 0.1 && n <= 100_000 ? n : 20; } catch { return 20; } };

const KINDS: [Kind, string[]][] = [
  ['document', ['pdf']],
  ['image', ['jpg', 'jpeg', 'png', 'webp', 'bmp', 'gif', 'tiff', 'tif']],
  ['video', ['mp4', 'mov', 'webm', 'mkv', 'avi', 'm4v', 'wmv', 'flv', 'mpg', 'mpeg', '3gp', 'ts']],
  ['archive', ['zip', 'tar']],
];
/** Only these get smaller on their own. Everything fits into a ZIP. */
const kindFor = (ext: string): Kind => KINDS.find(([, l]) => l.includes(ext))?.[0] ?? 'other';
/** The symbol in the list tells what it is, not what can be done with it. */
const lookOf = (name: string): Kind => {
  const k = kindFor(extOf(name));
  if (k !== 'other') return k;
  const f = fileKind(name);
  return f === 'pdf' ? 'document' : f;
};
const VISIBLE = new Set(['jpg', 'jpeg', 'png', 'webp', 'bmp', 'gif']);
const SHOWN = 60;

const bench = new Bench();

/** Opens the dialog of the bench above. */
const ask = (testId: string) => document.querySelector<HTMLInputElement>(`[data-testid="${testId}"]`)?.click();

export const UniversalCompressor: React.FC<Props> = ({ onNavigate, notify }) => {
  const held = useBench(bench);
  const { jobs, refresh } = useJobs<CompressionJob>('compressor_list');
  const [way, setWay] = useState<Way>('files');
  const [preset, setPreset] = useState<CompressionPreset | 'fit'>('balanced');
  const [fit, setFit] = useState(lastFit);
  const [fitText, setFitText] = useState(() => String(lastFit()));
  const chooseFit = (mb: number) => {
    setFit(mb);
    setFitText(String(mb));
    try { localStorage.setItem(FIT_KEY, String(mb)); } catch { /* a private window: as long as the page */ }
  };
  const [name, setName] = useState('');
  const [over, setOver] = useState<string[] | null>(null);
  const [sending, setSending] = useState(false);
  const [compare, setCompare] = useState<CompressionJob | null>(null);
  const lastCompare = useRef<CompressionJob | null>(null);
  if (compare) lastCompare.current = compare;
  const still = isMotionDisabled();

  const add = useCallback((list: Incoming[], folder: string | null) => {
    if (!list.length) return;
    if (!folder && list.every((i) => isArchive(i.file.name))) {
      setWay('unpack');
      // An archive that is on this computer is opened where it is: its other pieces may lie beside it.
      const there = list.filter((i) => placeOf(i.file));
      there.forEach((i) => bench.addPath(placeOf(i.file)!, undefined, i.file.size));
      return bench.add(list.filter((i) => !there.includes(i)));
    }
    if (folder) {
      setWay('zip_bundle');
      setName((n) => n || folder);
    } else if (list.every((i) => kindFor(extOf(i.file.name)) === 'other')) {
      setWay('zip_bundle');
    }
    bench.add(list);
  }, []);
  useHandoff('compressor', (h) => {
    if (!h.files?.length) {
      if (h.intent === 'zip') setWay('zip_bundle');
      if (h.intent === 'fit') { setWay('files'); setPreset('fit'); }
      return;
    }
    const list = asList(h.files), tops = new Set(list.map((i) => (i.rel.includes('/') ? i.rel.split('/')[0] : '')));
    add(list, tops.size === 1 ? [...tops][0] || null : null);
    if (h.intent === 'zip') setWay('zip_bundle');
  });
  usePageDrop((dt) => void filesIn(dt).then(({ list, folder }) => add(list, folder)), setOver);

  const packs = held.filter((h) => isArchive(h.name)), unpack = way === 'unpack' && packs.length > 0, zip = way === 'zip_bundle';
  const { looks, ask: lookAgain, patch } = useLooks(packs, unpack);
  // A ZIP is as small as it gets: there is nothing to give up in it for a size.
  const fitting = preset === 'fit' && !zip, strength: CompressionPreset = preset === 'fit' ? 'balanced' : preset;
  const alone = held.filter((h) => kindFor(h.ext) === 'other');
  const ready = held.filter((h) => h.path && !h.error && (zip || kindFor(h.ext) !== 'other'));
  const reading = held.filter((h) => !h.path && !h.error).length;
  const total = held.reduce((a, h) => a + h.size, 0);

  // Locked ones wait for their password, damaged ones for nothing.
  const open = packs.filter((h) => looks[h.id]?.inside?.opens), one = packs.length === 1 ? looks[packs[0].id] : undefined, chosen = one?.inside ? one.picks.size : 0;
  const takeOut = async () => {
    for (const h of open) {
      const l = looks[h.id];
      await nexusRpc('unpack_start', { path: h.path, name: h.name, password: l.word, picks: asPicks(l.inside!, l.picks) });
      bench.remove(h.id);
    }
  };
  const start = async () => {
    if (!(unpack ? open : ready).length || reading || sending) return;
    setSending(true);
    try {
      if (unpack) {
        await takeOut();
      } else if (zip) {
        await nexusRpc('compressor_zip_bundle', {
          archive_name: name.trim() || (held.length === 1 ? held[0].name.replace(/\.[^.]+$/, '') : 'Archive'),
          preset: strength,
          items: ready.map((h) => ({ staged_path: h.path, relative_path: h.rel })),
        });
        bench.clear();
      } else {
        const made = await nexusRpc<CompressionJob[]>('compressor_batch_enqueue', {
          jobs: ready.map((h) => ({ source_path: h.path, display_name: h.name, preset: fitting ? `fit:${Math.round(fit * 1e6)}` : strength })),
        });
        const bad = made.filter((j) => j.status === 'failed');
        if (bad.length) notify(bad[0].error_msg ?? `${bad[0].source_name} cannot be made smaller.`, 'error');
        // What only fits into a ZIP stays here, ready for that.
        for (const h of ready) bench.remove(h.id);
        if (alone.length) setWay('zip_bundle');
      }
      setName('');
    } catch (e: unknown) {
      notify(said(e, 'It could not be started.'), 'error');
    } finally {
      setSending(false);
      pokeActivity();
      await refresh();
    }
  };

  const done = useMemo(() => (jobs ?? []).filter((j) => j.status === 'completed' && j.compressed_bytes !== null && j.category !== 'unpack'), [jobs]);
  const before = done.reduce((a, j) => a + j.original_bytes, 0);
  const after = done.reduce((a, j) => a + Math.min(j.original_bytes, j.compressed_bytes ?? 0), 0);

  const list = useMemo(
    () =>
      (jobs ?? []).map((j): FileJob => {
        const out = j.output_path.split(/[\\/]/).pop() ?? '';
        const ext = extOf(out) || extOf(j.source_name);
        const out_of = j.category === 'unpack', kind = out_of && !j.folder ? lookOf(out) : j.category === 'pdf' ? 'document' : (['image', 'video', 'archive'].includes(j.category) || out_of ? (out_of ? 'archive' : (j.category as Kind)) : 'other');
        const state = ({ queued: 'waiting', compressing: 'running', completed: 'done', failed: 'failed', cancelled: 'stopped' } as const)[j.status];
        const saved = j.saved_bytes ?? 0;
        const now = j.compressed_bytes ?? j.original_bytes;
        const both = j.source_path && VISIBLE.has(extOf(j.source_path)) && VISIBLE.has(ext);
        return {
          id: j.id,
          made: j.created_at,
          title: state === 'done' ? out : j.source_name,
          state,
          detail: {
            waiting: `${formatBytes(j.original_bytes)}, waiting for its turn`,
            running: j.progress_pct > 0 ? `${formatBytes(j.original_bytes)}, ${Math.floor(j.progress_pct)} %` : `${formatBytes(j.original_bytes)}, working on it`,
            done: out_of ? [j.folder ? (j.error_msg ?? '').split('. ')[0] : null, formatBytes(now)].filter(Boolean).join(', ') : saved > 0 ? `${formatBytes(now)} now, ${formatBytes(j.original_bytes)} before` : `${formatBytes(now)}, it was already as small as it gets`,
            failed: '',
            stopped: 'Stopped',
          }[state],
          note: out_of && state === 'done' ? (j.error_msg ?? '').split('. ').slice(1).join('. ') || null : j.error_msg,
          folder: Boolean(j.folder),
          pct: j.progress_pct > 0 ? j.progress_pct : null,
          path: j.output_path,
          size: j.compressed_bytes,
          kind,
          ext,
          picture: kind === 'image' && state === 'done' ? getFileUrl(j.output_path, true) : null,
          more: both ? [{ id: 'compare', label: 'Compare with the original', icon: SplitSquareHorizontal, run: () => setCompare(j) }] : [],
          side:
            saved > 0 ? (
              <span className="fw-saved" title={`${formatBytes(saved)} saved`}>
                <b>{Math.round(j.reduction_pct ?? 0)}% smaller</b>
                <i>
                  <motion.span initial={still ? false : { scaleX: 1 }} animate={{ scaleX: Math.max(0.02, now / j.original_bytes) }} transition={still ? { duration: 0 } : { type: 'spring', ...SPRING.move, delay: 0.12 }} />
                </i>
              </span>
            ) : undefined,
        };
      }),
    [jobs, still]
  );

  const inPress = usePressJob(jobs);
  const idle = useMemo<PressData>(() => ({ mode: over ? 'waiting' : 'idle', progress: null, left: null, ext: '', color: '#6fa8ff' }), [over]);
  const c = lastCompare.current;
  return (
    <div className="fw" data-testid="universal-compressor-module">
      <PageHead id="compressor" note="Smaller files, folders packed, archives taken apart">
        <FileNav value="compressor" onNavigate={onNavigate} />
      </PageHead>

      <PressLive job={inPress} />

      {held.length === 0 ? (
        <>
        <DropCard
          scene={
            inPress ? (
              <PressScene waiting={over} />
            ) : (
              <Tool3D id="press" data={idle} className="fw-press3d" testId="compressor-press">
                <PressScene waiting={over} />
              </Tool3D>
            )
          }
          title="Drop files or a folder anywhere on this page"
          text="Photos, films and PDFs get smaller one by one. A folder becomes one ZIP, and a ZIP, 7Z, RAR or TAR comes apart again. Nothing leaves this computer, and your originals stay untouched."
          over={over !== null}
          folders
          onFiles={add}
          testId="compressor-dropzone"
        />
        <Showcase
          label="What gets smaller"
          testId="compressor-showcase"
          items={[
            { id: 'photo', title: 'Photos', text: 'The same picture to the eye, far fewer bytes.', scene: <PhotoSmallerScene />, run: () => ask('compressor-dropzone-input') },
            { id: 'film', title: 'Films', text: 'Encoded again, ready to send.', scene: <FilmSmallerScene />, run: () => ask('compressor-dropzone-input') },
            { id: 'pdf', title: 'PDFs', text: 'The pictures inside shrink, the text stays text.', scene: <SmallerScene id="cmp" />, run: () => ask('compressor-dropzone-input') },
            { id: 'folder', title: 'Whole folders', text: 'Everything in one ZIP.', scene: <FolderScene />, run: () => ask('compressor-dropzone-folder') },
            { id: 'unpack', title: 'Archives', text: 'ZIP, 7Z, RAR and TAR come apart, all or a few files.', scene: <UnpackScene />, run: () => ask('compressor-dropzone-input') },
          ]}
        />
        </>
      ) : (
        <section className="nx-card fw-bench" data-over={over !== null} data-testid="compressor-dropzone">
          <div className="fw-bench-head">
            <h3>
              {held.length === 1 ? '1 file' : `${held.length} files`}
              {total > 0 && <small>{formatBytes(total)}</small>}
            </h3>
            <div className="fw-way">
              <SegmentedGlassBar<Way>
                layoutId="compressor-mode"
                size="sm"
                ariaLabel="What to make"
                value={unpack ? 'unpack' : zip ? 'zip_bundle' : 'files'}
                onChange={setWay}
                options={[
                  { id: 'files', label: 'Each file', icon: <Files className="w-3.5 h-3.5" />, testId: 'compress-mode-files' },
                  { id: 'zip_bundle', label: 'One ZIP', icon: <Package className="w-3.5 h-3.5" />, testId: 'compress-mode-folder-zip' },
                  ...(packs.length ? [{ id: 'unpack' as const, label: 'Unpack', icon: <PackageOpen className="w-3.5 h-3.5" />, testId: 'compress-mode-unpack' }] : []),
                ]}
              />
            </div>
            <AddMore onFiles={add} testId="compressor-file-input" />
            <GlassButton size="sm" variant="ghost" onClick={() => bench.clear()}>
              Remove all
            </GlassButton>
          </div>
          <ul className="fw-rows">
            <AnimatePresence initial={false} mode="popLayout">
              {held.slice(0, SHOWN).map((h) => {
                const l = looks[h.id], mine = unpack && isArchive(h.name);
                return (
                  <HeldRow key={h.id} item={h} kind={isArchive(h.name) ? 'archive' : lookOf(h.name)} problem={mine ? l?.error ?? undefined : undefined} note={unpack ? (mine ? noteOf(l) : 'not an archive: it stays here') : !zip && kindFor(h.ext) === 'other' ? 'only fits into a ZIP' : undefined} onRemove={() => bench.remove(h.id)}>
                    {mine && l?.inside?.locked && !l.inside.opens && <Word item={h} look={l} onOpen={(word) => void lookAgain(h, word)} />}
                  </HeldRow>
                );
              })}
            </AnimatePresence>
          </ul>
          {held.length > SHOWN && <p className="fw-rest">and {held.length - SHOWN} more</p>}
          {unpack && one?.inside?.opens && one.inside.list.length > 1 && <Contents key={packs[0].id} inside={one.inside} picks={one.picks} onPicks={(picks) => patch(packs[0].id, { picks })} />}
          {!zip && !unpack && alone.length > 0 && (
            <p className="fw-hint">
              {alone.length === held.length ? (held.length === 1 ? 'This file cannot get smaller on its own.' : 'These files cannot get smaller on their own.') : `${alone.length === 1 ? '1 file' : `${alone.length} files`} cannot get smaller on ${alone.length === 1 ? 'its' : 'their'} own.`}{' '}
              <button type="button" className="md-link" onClick={() => setWay('zip_bundle')}>
                {held.length === 1 ? 'Put it into a ZIP' : 'Put everything into one ZIP'}
              </button>
            </p>
          )}
          {!unpack && <div className="fw-options">
            <div>
              <SegmentedGlassBar<CompressionPreset | 'fit'>
                layoutId="compressor-preset"
                size="sm"
                fullWidth
                ariaLabel="Strength"
                value={fitting ? 'fit' : strength}
                onChange={setPreset}
                options={[...(Object.keys(STRENGTH) as CompressionPreset[]).map((id) => ({ id, label: STRENGTH[id].label, testId: `preset-${id}` })), ...(zip ? [] : [{ id: 'fit' as const, label: 'At most', testId: 'preset-fit' }])]}
              />
              {fitting && (
                <div className="fw-fit" role="radiogroup" aria-label="At most">
                  {LIMITS.map((l) => (
                    <button key={l.mb} type="button" role="radio" aria-checked={fit === l.mb} title={l.title} data-testid={`fit-${l.mb}`} onClick={() => chooseFit(l.mb)}>{l.mb} MB{l.who && <small> {l.who}</small>}</button>
                  ))}
                  <label>
                    or
                    <input type="text" inputMode="decimal" aria-label="At most, in MB" data-testid="fit-own" value={fitText} onChange={(e) => setFitText(e.target.value.replace(/[^\d.,]/g, ''))} onBlur={() => { const n = Number(fitText.replace(',', '.')); chooseFit(n >= 0.05 && n <= 100_000 ? n : fit); }} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
                    MB
                  </label>
                </div>
              )}
              <p data-testid="compress-mode-desc">{fitting ? `Each file gets as good as it can be under ${fit} MB. Films are worked through twice, so it takes longer.` : zip ? STRENGTH[strength].zip : STRENGTH[strength].text}</p>
            </div>
            {zip && (
              <label className="fw-name">
                <span>Name</span>
                <input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="Archive" data-testid="compressor-zip-name" />
                <em>.zip</em>
              </label>
            )}
          </div>}
          <div className="fw-go">
            <GlassButton variant="primary" size="lg" testId="compressor-start-btn" disabled={!(unpack ? open : ready).length || reading > 0} loading={sending} onClick={() => void start()}>
              {reading > 0 ? `Reading ${held.length - reading + 1} of ${held.length}` : unpack ? (chosen ? `Take out ${many(chosen)}` : open.length > 1 ? `Unpack ${open.length} archives` : 'Unpack it') : zip ? 'Make the ZIP' : ready.length > 1 ? `Make ${ready.length} files smaller` : 'Make it smaller'}
            </GlassButton>
          </div>
        </section>
      )}

      {before > after && (
        <section className="nx-card fw-won" data-testid="compressor-savings" aria-label="Space saved">
          <div>
            <strong>
              <AnimatedNumber value={before - after} format={(v) => formatBytes(v)} />
            </strong>
            <span>saved in {done.length === 1 ? '1 file' : `${done.length} files`}</span>
          </div>
          <dl>
            {[
              { label: 'Before', value: before, share: 1 },
              { label: 'Now', value: after, share: after / before },
            ].map((b) => (
              <div key={b.label} data-bar={b.label}>
                <dt>{b.label}</dt>
                <dd>
                  <motion.i initial={still ? false : { scaleX: b.label === 'Now' ? 1 : 0 }} animate={{ scaleX: Math.max(0.01, b.share) }} transition={still ? { duration: 0 } : { type: 'spring', ...SPRING.move, delay: b.label === 'Now' ? 0.15 : 0 }} />
                </dd>
                <dd>{formatBytes(b.value)}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      <JobList
        jobs={list}
        tool="compressor"
        title={list.some((j) => j.state === 'running' || j.state === 'waiting') ? 'Working on it' : 'Finished'}
        againLabel="Do it again"
        refresh={refresh}
        notify={notify}
        testId="compressor-jobs-list"
        rowTestId="compression-job-card"
      />

      <GlassModal open={compare !== null} title="Can you see a difference?" subtitle={c?.source_name} onClose={() => setCompare(null)} maxWidth="max-w-4xl" testId="compare-dialog">
        {c?.source_path && (
          <CompareView
            key={c.id}
            before={getFileUrl(c.source_path, true)}
            after={getFileUrl(c.output_path, true)}
            beforeNote={`Original, ${formatBytes(c.original_bytes)}`}
            afterNote={`Smaller, ${formatBytes(c.compressed_bytes)}`}
          />
        )}
      </GlassModal>
    </div>
  );
};
