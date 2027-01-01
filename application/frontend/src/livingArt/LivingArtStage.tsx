/**
 * Living Art: one pane with round corners, and nothing around it. It is as large as its widget on Home, leans toward
 * the pointer like a piece of glass, and grows to the whole window with a tap. Everything that can be chosen is in
 * Settings. What it says about itself (data-la-state) comes from the engine, never from the settings.
 */
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { useLaSettings } from './laSettings';
import { LATE_MS, LivingArtEngine } from './laEngine';
import { LA_SCENE_IDS } from './laTypes';
import { SCENE_DEFS } from './scenes';
import type { LaRuntimeState, LaSceneId } from './laTypes';
import { isWorld, WORLDS } from './worlds/list';
import { liquidRef } from '../utils/liquid';
import { isMotionDisabled, NX_SPRING } from '../utils/motion';

const glass = liquidRef({ edge: 20, bend: 60, blur: 3, always: true, split: 0.1 });

const STATE_LABEL: Record<LaRuntimeState, string> = {
  running: 'Living',
  'idle-init': 'Starting…',
  'paused-disabled': 'Paused in Settings',
  'paused-motion': 'Static · motion policy',
  'paused-hidden': 'Paused · window hidden',
  'paused-offscreen': 'Paused · offscreen',
  degraded: '2D fallback',
  failed: 'Unavailable',
};

interface UiMirror {
  state: LaRuntimeState;
  reason: string;
  renderer: 'nvt3d' | 'nvt2d';
  sceneId: LaSceneId;
  framesAdvancing: boolean;
}

export const LivingArtStage: React.FC = () => {
  const [la] = useLaSettings();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fadeRef = useRef<HTMLCanvasElement>(null);
  const glCanvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<LivingArtEngine | null>(null);
  const laRef = useRef(la);
  laRef.current = la;

  // Engine runtime truth mirrored into React at 2Hz — never per frame (§25).
  const [ui, setUi] = useState<UiMirror>({
    state: 'idle-init',
    reason: 'initializing',
    renderer: 'nvt2d',
    sceneId: la.scene === 'auto' ? 'jellyfish' : la.scene,
    framesAdvancing: false,
  });
  const [failed, setFailed] = useState(false);
  const [shown, setShown] = useState(false);
  // A world that takes a moment to be made: its sky is there meanwhile, never an empty pane.
  const [late, setLate] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setLate(true), LATE_MS);
    return () => window.clearTimeout(t);
  }, []);

  // The picture lives in a box of its own that is moved, not made again, between Home and
  // the full window: the same scene goes on, and the pane grows into the page.
  const slot = useRef<HTMLDivElement>(null), pane = useRef<HTMLElement>(null);
  const [box] = useState(() => {
    const d = document.createElement('div');
    d.className = 'la-box';
    return d;
  });
  const [full, setFull] = useState(false);
  const fullSlot = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const from = useRef<DOMRect | null>(null);
  useLayoutEffect(() => {
    const into = full ? fullSlot.current : slot.current;
    if (!into) return;
    into.appendChild(box);
    const a = from.current;
    from.current = null;
    if (!a || isMotionDisabled()) return;
    const b = box.getBoundingClientRect();
    if (full) {
      const t = a.top - b.top, r = b.right - a.right, d = b.bottom - a.bottom, l = a.left - b.left;
      box.animate([{ clipPath: `inset(${t}px ${r}px ${d}px ${l}px round 28px)` }, { clipPath: 'inset(0px 0px 0px 0px round 0px)' }], { duration: 620, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' });
    } else {
      box.animate([{ transform: 'scale(1.35)', opacity: 0.2 }, { transform: 'none', opacity: 1 }], { duration: 560, easing: NX_SPRING });
    }
  }, [full, box]);
  const show = useCallback((on: boolean) => {
    from.current = box.getBoundingClientRect();
    if (on) opener.current = document.activeElement as HTMLElement | null;
    setFull(on);
    if (!on) window.setTimeout(() => opener.current?.focus?.(), 0);
  }, [box]);
  const go = useCallback((step: number) => {
    const engine = engineRef.current;
    if (!engine) return;
    const i = LA_SCENE_IDS.indexOf(engine.current());
    engine.setScene(LA_SCENE_IDS[(i + step + LA_SCENE_IDS.length) % LA_SCENE_IDS.length]);
  }, []);
  useEffect(() => {
    if (!full) return undefined;
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') show(false);
      else if (e.key === 'ArrowRight') go(1);
      else if (e.key === 'ArrowLeft') go(-1);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [full, show, go]);

  // Mount the engine once; full disposal on unmount (navigation frees all).
  useEffect(() => {
    const canvas = canvasRef.current;
    const fade = fadeRef.current;
    if (!canvas || !fade) return undefined;
    let engine: LivingArtEngine | null = null;
    try {
      engine = new LivingArtEngine(canvas, {
        getSettings: () => laRef.current,
        isGlobalMotionOff: isMotionDisabled,
        fadeCanvas: fade,
        glCanvas: glCanvasRef.current,
        takesClicks: () => fullSlot.current !== null,
        onShown: () => setShown(true),
      });
      engineRef.current = engine;
      setFailed(false);
    } catch (err) {
      // genuine construction failure (no Canvas2D, etc.) — surface honestly
      setFailed(true);
      setShown(true);
      (window as unknown as Record<string, unknown>).__NEXUS_LA_DEBUG = {
        scene: 'none',
        running: false,
        state: 'failed',
        stateReason: String(err).slice(0, 120),
        framesAdvancing: false,
        renderer: 'nvt2d',
        revision: 4,
      };
    }
    return () => {
      engine?.dispose();
      engineRef.current = null;
    };
  }, []);

  // Scene choice: concrete → engine crossfade; 'auto' → engine rotation owns it.
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    if (la.scene !== 'auto') engine.setScene(la.scene);
    else engine.applySettings();
  }, [la.scene]);

  // Non-scene settings → engine re-apply (live, no restart).
  useEffect(() => {
    engineRef.current?.applySettings();
  }, [la.enabled, la.intensity, la.quality, la.reducedMotion, la.autoEvolve]);

  // 2Hz runtime mirror — the ONLY React state that follows the engine.
  useEffect(() => {
    const id = window.setInterval(() => {
      const d = (window as unknown as { __NEXUS_LA_DEBUG?: Record<string, unknown> }).__NEXUS_LA_DEBUG;
      if (!d) return;
      setUi((prev) => {
        const next: UiMirror = {
          state: (d.state as LaRuntimeState) ?? 'idle-init',
          reason: (d.stateReason as string) ?? '',
          renderer: (d.renderer as 'nvt3d' | 'nvt2d') ?? 'nvt2d',
          sceneId: (d.scene as LaSceneId) ?? prev.sceneId,
          framesAdvancing: d.framesAdvancing === true,
        };
        if (
          prev.state === next.state &&
          prev.renderer === next.renderer &&
          prev.sceneId === next.sceneId &&
          prev.framesAdvancing === next.framesAdvancing
        ) {
          return prev; // no re-render churn
        }
        return next;
      });
    }, 500);
    return () => window.clearInterval(id);
  }, []);

  const meta = SCENE_DEFS.find((d) => d.id === ui.sceneId) ?? SCENE_DEFS[0];
  const showBadge = failed;
  const badgeLabel = failed ? STATE_LABEL.failed : STATE_LABEL[ui.state] ?? ui.state;
  /** It leans toward the pointer, a few degrees, and the light on it goes the other way. */
  const lean = (e: React.PointerEvent<HTMLElement>) => {
    // React hands on what happens in the whole window as well, because it is drawn from here: the hand is not over the pane then.
    if (full || e.pointerType !== 'mouse' || isMotionDisabled()) return;
    const at = (n: number, from: number, size: number) => Math.min(0.5, Math.max(-0.5, (n - from) / size - 0.5));
    const el = e.currentTarget, r = el.getBoundingClientRect(), x = at(e.clientX, r.left, r.width), y = at(e.clientY, r.top, r.height);
    el.style.setProperty('--lx', x.toFixed(3));
    el.style.setProperty('--ly', y.toFixed(3));
    el.dataset.near = 'true';
  };
  const level = () => {
    const el = pane.current;
    if (!el) return;
    delete el.dataset.near;
    el.style.setProperty('--lx', '0');
    el.style.setProperty('--ly', '0');
  };
  // Opened while it was leaning, it lies flat again: nobody tells the pane that the hand has gone.
  useEffect(level, [full]);

  return (
    <section
      className="la-pane"
      ref={pane}
      onPointerMove={lean}
      onPointerLeave={level}
      data-testid="living-art-section"
      aria-label={`Living Art — ${meta.label}`}
    >
      <div className="la-artwork" data-shown={shown || late || undefined} ref={slot}>
        <button type="button" className="la-open" aria-label={`Open ${meta.label} in the whole window`} data-testid="la-open" onClick={() => show(true)} />
      </div>
      {createPortal(
        <div
          className="la-frame"
          data-testid="living-art-stage"
          data-la-scene={ui.sceneId}
          data-nvt-renderer={ui.renderer}
          data-la-state={failed ? 'failed' : ui.state}
          data-shown={shown || undefined}
          role="img"
          aria-label={`${meta.label}: ${meta.subtitle}`}
          onClick={full ? undefined : () => show(true)}
          style={isWorld(ui.sceneId) ? { background: `linear-gradient(${WORLDS[ui.sceneId].flat[0]}, ${WORLDS[ui.sceneId].flat[1]})` } : undefined}
        >
          <canvas ref={canvasRef} className="la-canvas" data-testid="living-art-canvas" aria-hidden="true" />
          <canvas ref={glCanvasRef} className="la-canvas la-gl-canvas" data-testid="nvt-gl-canvas" aria-hidden="true" />
          <canvas ref={fadeRef} className="la-canvas la-fade" aria-hidden="true" />
          {showBadge && (
            <div className="la-state-badge" data-testid="la-static-badge" data-la-state={failed ? 'failed' : ui.state} title={failed ? 'Living Art failed to initialize' : ui.reason}>
              {badgeLabel}
            </div>
          )}
        </div>,
        box
      )}
      {full &&
        createPortal(
          <div className="la-full" role="dialog" aria-modal="true" aria-label={meta.label} data-testid="la-full">
            <div className="la-full-slot" ref={fullSlot} />
            <div className="la-full-bar" ref={glass}>
              <button type="button" onClick={() => go(-1)} aria-label="Scene before">
                <ChevronLeft className="w-5 h-5" />
              </button>
              <div key={ui.sceneId} className="la-full-name">
                <strong>{meta.label}</strong>
                <small>{isWorld(ui.sceneId) ? WORLDS[ui.sceneId].hint : meta.subtitle}</small>
              </div>
              <button type="button" onClick={() => go(1)} aria-label="Next scene">
                <ChevronRight className="w-5 h-5" />
              </button>
            </div>
            <button type="button" className="la-full-close" onClick={() => show(false)} aria-label="Close" data-testid="la-close" autoFocus>
              <X className="w-5 h-5" />
            </button>
          </div>,
          document.body
        )}
    </section>
  );
};
