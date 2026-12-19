/** Agent AI › Agent: say what to build — an app, a website, an interface or a 2D video — and
 *  one builder makes it in a single offline HTML file. NEXUS checks it, a reviewer of another
 *  model family checks it, and the page runs it here: an error that shows up when it runs is
 *  sent back and fixed. A video plays here and becomes an MP4 on this computer. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  AppWindow,
  Check,
  Clapperboard,
  Download,
  FolderOpen,
  Globe,
  LayoutDashboard,
  Monitor,
  Pause,
  Play,
  Plus,
  Smartphone,
  Sparkles,
  Square,
  Wand2,
  X,
} from 'lucide-react';
import { formatBytes, nexusRpc, openOutputFile, revealOutputFile } from '../../api/client';
import { ConfirmDialog, GlassButton, SegmentedGlassBar, isMotionDisabled } from '../../components/GlassUI';
import { Pick, Row } from '../../components/Rows';
import { island } from '../../island';
import { installComponent } from '../media/mediaStore';
import { GitHubIcon, OpenFromGitHub, SendToGitHub, Source } from './GitHubSheets';
import { Scene, Stage, StageHandle } from './Stage';
import { loadList, newId, notify, saveList, say, shortModel, when } from './shared';

type Kind = 'app' | 'site' | 'interface' | 'video';
interface Creation {
  id: string;
  kind: Kind;
  title: string;
  prompt: string;
  html: string;
  at: number;
  seconds?: number;
  shape?: string;
  /** How many times in a row errors when it ran were sent back on their own. */
  autoFixes?: number;
  /** The file came from GitHub: sending it back updates it there. */
  source?: Source;
}
interface BuildView {
  id: string;
  kind: Kind;
  status: 'working' | 'done' | 'failed' | 'stopped';
  stage: string;
  log: { at: string; who: string; text: string }[];
  html: string | null;
  builder: string | null;
  reviewer: string | null;
  good: string[];
  fixed: number;
  error?: string;
  refine: boolean;
}
interface Video {
  path: string;
  bytes: number;
  seconds: number;
  frames: number;
}

const KEY = 'nexus.agentai.creations';
const KIND: Record<Kind, { label: string; icon: typeof AppWindow; ask: string; ideas: string[] }> = {
  app: {
    label: 'App',
    icon: AppWindow,
    ask: 'What app should the agent build?',
    ideas: [
      'A habit tracker with streaks, a weekly chart and a calm check-off animation',
      'A budget app: add expenses by category, see a donut chart and the month left',
      'A study flashcards app with flip animations and a spaced-repetition score',
    ],
  },
  site: {
    label: 'Website',
    icon: Globe,
    ask: 'What website should the agent build?',
    ideas: [
      'A product page for new wireless earbuds, like apple.com, with scroll-driven reveals',
      'A portfolio for a photographer with a full-screen gallery and smooth transitions',
      'A landing page for a pizzeria with menu, opening hours and a booking form',
    ],
  },
  interface: {
    label: 'Interface',
    icon: LayoutDashboard,
    ask: 'What interface should the agent build?',
    ideas: [
      'A smart-home control panel: rooms, lights with dimmers, temperature dial, scenes',
      'A music player with album art, a queue, a scrubber and a lyrics view',
      'A Dynamic Island style notification centre with springy expanding cards',
    ],
  },
  video: {
    label: 'Video 2D',
    icon: Clapperboard,
    ask: 'What video should the agent animate?',
    ideas: [
      'A product reveal for a new phone, in the style of an Apple keynote',
      'An animated explainer: how a solar panel turns light into electricity',
      'A countdown intro 3, 2, 1 with glowing shapes and the title “NEXUS”',
    ],
  },
};
const SHAPES = [
  { id: '16:9', label: 'Wide 16:9' },
  { id: '9:16', label: 'Vertical 9:16' },
  { id: '1:1', label: 'Square 1:1' },
];

export function BuildTab({
  seed,
  goApis,
  goGithub,
  ready,
}: {
  seed: { text: string; at: number } | null;
  goApis: () => void;
  goGithub: () => void;
  ready: boolean;
}) {
  const [kind, setKind] = useState<Kind>('app');
  const [prompt, setPrompt] = useState('');
  const [seconds, setSeconds] = useState(10);
  const [shape, setShape] = useState('16:9');
  const [creations, setCreations] = useState<Creation[]>(() => loadList<Creation>(KEY));
  const [openId, setOpenId] = useState<string | null>(null);
  const [build, setBuild] = useState<BuildView | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [change, setChange] = useState('');
  const [remove, setRemove] = useState<Creation | null>(null);
  const [importing, setImporting] = useState(false);
  const reduced = isMotionDisabled();

  useEffect(() => {
    if (!seed) return;
    setOpenId(null);
    setBuild(null);
    setPrompt(seed.text);
  }, [seed]);

  const current = creations.find((c) => c.id === openId) ?? null;
  const store = useCallback((next: Creation[]) => setCreations(saveList(KEY, next.slice(0, 16))), []);

  // A build in progress: one request every 0.7 s.
  const target = useRef<{ creation: string | null; prompt: string; kind: Kind; seconds: number; shape: string; auto: boolean } | null>(null);
  useEffect(() => {
    if (!build || build.status !== 'working') return;
    let alive = true;
    const t = window.setTimeout(async () => {
      try {
        const v = await nexusRpc<BuildView>('agents_build_status', { id: build.id });
        if (!alive) return;
        setBuild(v);
        if (v.status === 'done' && v.html) {
          const to = target.current;
          const id = to?.creation ?? newId();
          const made: Creation = {
            id,
            kind: to?.kind ?? v.kind,
            title: (to?.prompt ?? '').split('\n')[0].slice(0, 90) || 'Creation',
            prompt: to?.prompt ?? '',
            html: v.html,
            at: Date.now(),
            seconds: to?.seconds,
            shape: to?.shape,
          };
          const keep = creations.find((c) => c.id === id);
          const autoFixes = to?.auto ? (keep?.autoFixes ?? 0) + 1 : 0;
          store([{ ...(keep ?? made), html: v.html, at: Date.now(), autoFixes }, ...creations.filter((c) => c.id !== id)]);
          setOpenId(id);
          island.alert({ kind: 'agents', title: to?.auto ? 'Fixed what went wrong when it ran' : 'Built and checked' });
        } else if (v.status === 'failed') {
          island.alert({ kind: 'error', title: 'The agent could not finish' });
        }
      } catch (e) {
        if (alive) setError(say(e));
      }
    }, 700);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [build, creations, store]);

  const start = async (opts: { text: string; previous?: Creation; problems?: string[]; auto?: boolean }) => {
    const k = opts.previous?.kind ?? kind;
    setBusy(true);
    setError('');
    try {
      const secs = opts.previous?.seconds ?? seconds;
      const shp = opts.previous?.shape ?? shape;
      target.current = { creation: opts.previous?.id ?? null, prompt: opts.previous?.prompt || opts.text, kind: k, seconds: secs, shape: shp, auto: !!opts.auto };
      const v = await nexusRpc<BuildView>('agents_build_start', {
        kind: k,
        prompt: opts.text,
        previous: opts.previous?.html ?? null,
        problems: opts.problems ?? [],
        seconds: secs,
        shape: shp,
      });
      setBuild(v);
    } catch (e) {
      setError(say(e));
    } finally {
      setBusy(false);
    }
  };

  const working = build?.status === 'working';
  const showLive = !!build && (working || build.status === 'failed' || build.status === 'stopped');

  return (
    <div className="ag-run">
      <aside className="ag-history" aria-label="Creations">
        <button
          type="button"
          className="ag-new"
          data-on={(!current && !showLive) || undefined}
          onClick={() => {
            setOpenId(null);
            if (!working) setBuild(null);
          }}
        >
          <Plus size={15} /> New creation
        </button>
        <ul data-testid="agentai-creations">
          {creations.map((c) => {
            const Icon = KIND[c.kind]?.icon ?? AppWindow;
            return (
              <li key={c.id} data-on={c.id === openId || undefined}>
                <button
                  type="button"
                  onClick={() => {
                    setOpenId(c.id);
                    if (!working) setBuild(null);
                  }}
                >
                  <Icon size={15} className="aa-kind" aria-hidden="true" />
                  <span>
                    <strong>{c.title}</strong>
                    <small>
                      {KIND[c.kind]?.label} · {when(c.at)}
                    </small>
                  </span>
                </button>
                <button type="button" className="ag-x" aria-label={`Delete ${c.title}`} onClick={() => setRemove(c)}>
                  <X size={13} />
                </button>
              </li>
            );
          })}
          {!creations.length && <li className="ag-none">What the agent builds appears here.</li>}
        </ul>
      </aside>

      <section className="ag-stage aa-build">
        {error && (
          <p role="alert" className="ag-alert">
            {error}
          </p>
        )}
        {showLive && build ? (
          <Live build={build} onStop={() => nexusRpc('agents_build_stop', { id: build.id }).catch(() => {})} onClose={() => setBuild(null)} />
        ) : current ? (
          <Result
            key={`${current.id}-${current.at}`}
            creation={current}
            busy={busy || working}
            change={change}
            setChange={setChange}
            onChange={(text) => {
              setChange('');
              void start({ text, previous: current });
            }}
            onRunErrors={(problems) => void start({ text: 'Fix the errors that showed up when it ran.', previous: current, problems, auto: true })}
            goGithub={goGithub}
          />
        ) : (
          <motion.div
            className="ag-compose aa-compose"
            initial={reduced ? false : { opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ type: 'spring', stiffness: 320, damping: 30 }}
          >
            <SegmentedGlassBar<Kind>
              ariaLabel="What to build"
              size="sm"
              value={kind}
              onChange={setKind}
              options={(Object.keys(KIND) as Kind[]).map((k) => {
                const Icon = KIND[k].icon;
                return { id: k, label: KIND[k].label, icon: <Icon size={14} />, testId: `agentai-kind-${k}` };
              })}
            />
            <h3>{KIND[kind].ask}</h3>
            <p>
              {kind === 'video'
                ? 'The agent writes the animation, NEXUS and a reviewer check it, you watch it here, and NEXUS turns it into an MP4 on this computer.'
                : 'One file that works offline, in the Apple style: springy motion, glass, light and dark, phone and desktop. NEXUS and a reviewer check it, and it runs here before you get it.'}
            </p>
            <textarea
              data-testid="agentai-prompt"
              value={prompt}
              maxLength={12000}
              placeholder={KIND[kind].ideas[0]}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && prompt.trim().length >= 6 && ready && !busy) void start({ text: prompt.trim() });
              }}
            />
            <div className="aa-ideas" aria-label="Ideas">
              {KIND[kind].ideas.map((idea) => (
                <button key={idea} type="button" className="aa-chip" onClick={() => setPrompt(idea)}>
                  <Sparkles size={13} /> {idea}
                </button>
              ))}
            </div>
            <div className="ag-compose-bar">
              <GlassButton variant="ghost" size="sm" testId="agentai-gh-import" icon={<GitHubIcon size={14} />} onClick={() => setImporting(true)}>
                Open from GitHub
              </GlassButton>
              {kind === 'video' && (
                <>
                  <Pick testId="agentai-shape" aria-label="Shape" value={shape} onChange={(e) => setShape(e.target.value)}>
                    {SHAPES.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.label}
                      </option>
                    ))}
                  </Pick>
                  <Pick testId="agentai-seconds" aria-label="Length" value={String(seconds)} onChange={(e) => setSeconds(Number(e.target.value))}>
                    {[5, 8, 10, 15, 20, 30].map((s) => (
                      <option key={s} value={s}>
                        {s} seconds
                      </option>
                    ))}
                  </Pick>
                </>
              )}
              <GlassButton
                variant="primary"
                testId="agentai-build"
                disabled={!ready || prompt.trim().length < 6 || busy}
                loading={busy}
                icon={<Wand2 size={15} />}
                onClick={() => start({ text: prompt.trim() })}
              >
                Build
              </GlassButton>
            </div>
            {!ready && (
              <Row title="Add an AI service first" note="The agent uses your models: NVIDIA, OpenRouter, Groq, Gemini, OpenAI, Ollama and more.">
                <button type="button" className="rw-btn" onClick={goApis}>
                  Add
                </button>
              </Row>
            )}
          </motion.div>
        )}
      </section>
      <OpenFromGitHub
        open={importing}
        onClose={() => setImporting(false)}
        goGithub={() => {
          setImporting(false);
          goGithub();
        }}
        onPick={(f) => {
          setImporting(false);
          const name = f.path.split('/').pop() || f.path;
          const made: Creation = {
            id: newId(),
            kind: 'site',
            title: `${name} · ${f.repo}`,
            prompt: `${f.path} from ${f.repo} (${f.branch})`,
            html: f.content,
            at: Date.now(),
            source: { repo: f.repo, path: f.path, branch: f.branch },
          };
          store([made, ...creations]);
          setBuild(null);
          setOpenId(made.id);
        }}
      />
      <ConfirmDialog
        open={!!remove}
        title="Delete this creation?"
        message="It is removed from this list. Files you saved stay where they are."
        confirmLabel="Delete"
        onCancel={() => setRemove(null)}
        onConfirm={() => {
          const r = remove;
          setRemove(null);
          if (!r) return;
          store(creations.filter((c) => c.id !== r.id));
          if (openId === r.id) setOpenId(null);
        }}
      />
    </div>
  );
}

function Live({ build, onStop, onClose }: { build: BuildView; onStop: () => void; onClose: () => void }) {
  const working = build.status === 'working';
  const steps = ['Building', 'Fixing what NEXUS found', 'Reviewing', 'Fixing what the reviewer found', 'Checking the fixes'];
  return (
    <div className="aa-live" data-testid="agentai-live" data-status={build.status}>
      <div className="aa-live-head">
        <div className="aa-orbit" data-on={working || undefined} aria-hidden="true">
          <i />
        </div>
        <div>
          <h3 data-testid="agentai-stage">{build.stage}</h3>
          <p>
            {build.builder ? `Builder ${shortModel(build.builder)}` : 'Choosing the models'}
            {build.reviewer ? ` · Reviewer ${shortModel(build.reviewer)}` : ''}
            {build.fixed > 0 ? ` · ${build.fixed} ${build.fixed === 1 ? 'problem' : 'problems'} fixed` : ''}
          </p>
        </div>
        {working ? (
          <GlassButton variant="secondary" size="sm" testId="agentai-stop" icon={<Square size={13} />} onClick={onStop}>
            Stop
          </GlassButton>
        ) : (
          <GlassButton variant="secondary" size="sm" onClick={onClose}>
            Close
          </GlassButton>
        )}
      </div>
      {working && (
        <ol className="aa-steps" aria-label="Steps">
          {steps.map((s) => (
            <li key={s} data-on={build.stage === s || undefined}>
              {s}
            </li>
          ))}
        </ol>
      )}
      {build.error && (
        <p role="alert" className="ag-alert">
          {build.error}
        </p>
      )}
      {build.status === 'stopped' && <p className="ag-hint">Stopped. Nothing was kept.</p>}
      <ul className="aa-log" data-testid="agentai-log">
        {build.log.map((l, i) => (
          <li key={i}>
            <b>{l.who === 'NEXUS' ? 'NEXUS' : shortModel(l.who)}</b>
            <span>{l.text}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Result({
  creation,
  busy,
  change,
  setChange,
  onChange,
  onRunErrors,
  goGithub,
}: {
  creation: Creation;
  busy: boolean;
  change: string;
  setChange: (s: string) => void;
  onChange: (text: string) => void;
  onRunErrors: (problems: string[]) => void;
  goGithub: () => void;
}) {
  const video = creation.kind === 'video';
  const stage = useRef<StageHandle>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [device, setDevice] = useState<'desktop' | 'phone'>('desktop');
  const [scene, setScene] = useState<Scene | null>(null);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [rec, setRec] = useState<{ done: number; total: number } | null>(null);
  const [made, setMade] = useState<Video | null>(null);
  const [ffmpeg, setFfmpeg] = useState<{ ffmpeg: boolean; installable: boolean } | null>(null);
  const [installing, setInstalling] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [sending, setSending] = useState(false);
  // Errors when it runs are sent back once on their own; after that you decide.
  const autoFixed = useRef(false);
  const seen = useRef(new Set<string>());

  useEffect(() => {
    if (video) nexusRpc<{ ffmpeg: boolean; installable: boolean }>('agents_video_ready').then(setFfmpeg).catch(() => setFfmpeg(null));
  }, [video]);

  const onError = useCallback((text: string) => {
    if (seen.current.has(text)) return;
    seen.current.add(text);
    setErrors((e) => [...e, text].slice(0, 12));
  }, []);
  const onLoaded = useCallback(() => {
    setLoaded(true);
    window.setTimeout(() => {
      const list = Array.from(seen.current);
      // Once on its own; if the fix has errors too, the person decides.
      if (list.length && !autoFixed.current && (creation.autoFixes ?? 0) < 1) {
        autoFixed.current = true;
        onRunErrors(list);
      }
    }, 2500);
  }, [creation.autoFixes, onRunErrors]);

  const name = useMemo(() => creation.title.slice(0, 60), [creation.title]);
  const record = async () => {
    if (!scene) return;
    setError('');
    setMade(null);
    let id = '';
    try {
      const begin = await nexusRpc<{ id: string }>('agents_video_begin', { fps: scene.fps });
      id = begin.id;
      setRec({ done: 0, total: Math.round(scene.duration * scene.fps) });
      await stage.current!.render(async (start, total, frames) => {
        await nexusRpc('agents_video_frames', { id, start, frames });
        setRec({ done: start + frames.length, total });
      });
      setRec((r) => (r ? { ...r, done: r.total } : r));
      const v = await nexusRpc<Video>('agents_video_finish', { id, name });
      setMade(v);
      island.alert({ kind: 'agents', title: 'The MP4 is ready' });
    } catch (e) {
      if (id) nexusRpc('agents_video_cancel', { id }).catch(() => {});
      setError(say(e));
    } finally {
      setRec(null);
      setPlaying(true);
    }
  };
  const save = async () => {
    setError('');
    try {
      const r = await nexusRpc<{ path: string }>('agents_build_save', { html: creation.html, name });
      setSaved(r.path);
      notify('Saved in Downloads › NEXUS Agent AI.', 'success');
    } catch (e) {
      setError(say(e));
    }
  };

  return (
    <div className="aa-result" data-testid="agentai-result" data-kind={creation.kind}>
      <div className="aa-result-head">
        <div>
          <h3>{creation.title}</h3>
          <p>
            {KIND[creation.kind].label} · checked by NEXUS and the reviewer{errors.length ? '' : ' · runs without errors'}
          </p>
        </div>
        <div className="aa-tools">
          {!video && (
            <SegmentedGlassBar<'desktop' | 'phone'>
              ariaLabel="Preview size"
              size="xs"
              value={device}
              onChange={setDevice}
              options={[
                { id: 'desktop', label: 'Desktop', icon: <Monitor size={13} /> },
                { id: 'phone', label: 'Phone', icon: <Smartphone size={13} /> },
              ]}
            />
          )}
          <GlassButton variant="secondary" size="sm" testId="agentai-save" icon={<Download size={14} />} onClick={save}>
            Save HTML
          </GlassButton>
          <GlassButton variant="secondary" size="sm" testId="agentai-gh" icon={<GitHubIcon size={14} />} disabled={busy} onClick={() => setSending(true)}>
            {creation.source ? 'Send back to GitHub' : 'Send to GitHub'}
          </GlassButton>
          {saved && (
            <GlassButton variant="ghost" size="sm" icon={<FolderOpen size={14} />} onClick={() => void revealOutputFile(saved)}>
              Show
            </GlassButton>
          )}
        </div>
      </div>

      <div className="aa-preview" data-device={video ? 'video' : device} data-shape={creation.shape || '16:9'} data-loaded={loaded || undefined}>
        <Stage
          ref={stage}
          html={creation.html}
          mode={video ? 'video' : 'page'}
          title={creation.title}
          testId="agentai-preview"
          onError={onError}
          onLoaded={onLoaded}
          onScene={setScene}
          onTime={setTime}
        />
      </div>

      {video && scene && (
        <div className="aa-player" data-testid="agentai-player">
          <button
            type="button"
            className="aa-send"
            aria-label={playing ? 'Pause' : 'Play'}
            disabled={!!rec}
            onClick={() => {
              if (playing) stage.current?.pause();
              else stage.current?.play();
              setPlaying(!playing);
            }}
          >
            {playing ? <Pause size={15} /> : <Play size={15} />}
          </button>
          <input
            type="range"
            aria-label="Time"
            min={0}
            max={scene.duration}
            step={1 / scene.fps}
            value={Math.min(time, scene.duration)}
            disabled={!!rec}
            onChange={(e) => {
              setPlaying(false);
              stage.current?.seek(Number(e.target.value));
            }}
          />
          <small>
            {time.toFixed(1)} / {scene.duration} s · {scene.width}×{scene.height} · {scene.fps} fps
          </small>
          {ffmpeg && !ffmpeg.ffmpeg ? (
            ffmpeg.installable ? (
              <GlassButton
                variant="primary"
                size="sm"
                loading={installing}
                onClick={async () => {
                  setInstalling(true);
                  try {
                    await installComponent('ffmpeg', false);
                    setFfmpeg(await nexusRpc('agents_video_ready'));
                  } catch (e) {
                    setError(say(e));
                  } finally {
                    setInstalling(false);
                  }
                }}
              >
                Install FFmpeg for MP4
              </GlassButton>
            ) : (
              <small className="ag-hint">To make the MP4, install FFmpeg (for example: sudo apt install ffmpeg).</small>
            )
          ) : (
            <GlassButton variant="primary" size="sm" testId="agentai-mp4" icon={<Clapperboard size={14} />} disabled={!!rec || busy} onClick={record}>
              Make MP4
            </GlassButton>
          )}
        </div>
      )}
      {rec && (
        <div className="aa-rec" data-testid="agentai-recording">
          <span>
            Drawing frame {Math.min(rec.done + 1, rec.total)} of {rec.total}
          </span>
          <progress max={rec.total} value={rec.done} />
          <button type="button" className="rw-btn" onClick={() => stage.current?.cancel()}>
            Stop
          </button>
        </div>
      )}
      {made && (
        <div className="aa-made" data-testid="agentai-video">
          <Check size={16} aria-hidden="true" />
          <span>
            MP4 ready: {made.seconds.toFixed(1)} s, {made.frames} frames, {formatBytes(made.bytes)}
          </span>
          <button type="button" className="rw-btn" onClick={() => openOutputFile(made.path).catch((e) => setError(say(e)))}>
            Open
          </button>
          <button type="button" className="rw-btn" onClick={() => void revealOutputFile(made.path)}>
            Show in folder
          </button>
        </div>
      )}

      {errors.length > 0 && (
        <div className="aa-errors" data-testid="agentai-run-errors">
          <p>
            <b>When it ran, NEXUS saw {errors.length === 1 ? 'an error' : `${errors.length} errors`}.</b>{' '}
            {autoFixed.current ? 'They were sent back to the agent.' : ''}
          </p>
          <ul>
            {errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
          {!busy && (
            <button type="button" className="rw-btn" onClick={() => onRunErrors(errors)}>
              Fix them
            </button>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="ag-alert">
          {error}
        </p>
      )}

      <SendToGitHub
        open={sending}
        onClose={() => setSending(false)}
        goGithub={() => {
          setSending(false);
          goGithub();
        }}
        creation={creation}
      />
      <form
        className="aa-composer aa-change"
        onSubmit={(e) => {
          e.preventDefault();
          if (change.trim().length >= 3 && !busy) onChange(change.trim());
        }}
      >
        <textarea
          data-testid="agentai-change"
          aria-label="Change something"
          rows={1}
          value={change}
          maxLength={6000}
          placeholder={video ? 'Change something: slower title, a blue background, a last scene with the logo…' : 'Change something: add a dark mode switch, a chart, a settings page…'}
          onChange={(e) => setChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (change.trim().length >= 3 && !busy) onChange(change.trim());
            }
          }}
        />
        <div className="aa-composer-bar">
          <button type="submit" className="aa-send" data-testid="agentai-apply" aria-label="Apply the change" title="Apply the change" disabled={change.trim().length < 3 || busy}>
            <Wand2 size={15} />
          </button>
        </div>
      </form>
    </div>
  );
}
