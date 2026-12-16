/**
 * Living Art — compact living signature (r42).
 *
 * The oversized Home stage and ambient strip are gone: Living Art renders as
 * a small, borderless, soft-masked artwork that lives beside the Home widgets
 * (two-sided composition; placement side is a Settings choice).
 *
 * Home exposes NO configuration — every control lives in Settings Center.
 * The only UI element here is a truthful runtime badge: the component binds
 * to the ENGINE's runtime state (frames actually advancing), never to the
 * settings intent, so "ON but not animating" is impossible to misread.
 */
import React, { useEffect, useRef, useState } from 'react';
import type { AppSettings } from '../types/nexus';
import { useLaSettings } from './laSettings';
import { LivingArtEngine } from './laEngine';
import { SCENE_DEFS } from './scenes';
import type { LaRuntimeState, LaSceneId } from './laTypes';

function globalMotionOff(settings: AppSettings): boolean {
  return settings.reduced_motion || settings.animation_intensity === 'none';
}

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

export const LivingArtStage: React.FC<{ settings: AppSettings }> = ({ settings }) => {
  const [la] = useLaSettings();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fadeRef = useRef<HTMLCanvasElement>(null);
  const glCanvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<LivingArtEngine | null>(null);
  const laRef = useRef(la);
  laRef.current = la;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  // Engine runtime truth mirrored into React at 2Hz — never per frame (§25).
  const [ui, setUi] = useState<UiMirror>({
    state: 'idle-init',
    reason: 'initializing',
    renderer: 'nvt2d',
    sceneId: la.scene === 'auto' ? 'jellyfish' : la.scene,
    framesAdvancing: false,
  });
  const [failed, setFailed] = useState(false);

  // Mount the engine once; full disposal on unmount (navigation frees all).
  useEffect(() => {
    const canvas = canvasRef.current;
    const fade = fadeRef.current;
    if (!canvas || !fade) return undefined;
    let engine: LivingArtEngine | null = null;
    try {
      engine = new LivingArtEngine(canvas, {
        key: 'main',
        getSettings: () => laRef.current,
        isGlobalMotionOff: () => globalMotionOff(settingsRef.current),
        fadeCanvas: fade,
        glCanvas: glCanvasRef.current,
      });
      engineRef.current = engine;
      setFailed(false);
    } catch (err) {
      // genuine construction failure (no Canvas2D, etc.) — surface honestly
      setFailed(true);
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
  }, [la.enabled, la.intensity, la.quality, la.reducedMotion, la.autoEvolve, la.size, la.side, settings.reduced_motion, settings.animation_intensity]);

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
  const showBadge = failed || (ui.state !== 'running' && ui.state !== 'degraded');
  const badgeLabel = failed ? STATE_LABEL.failed : STATE_LABEL[ui.state] ?? ui.state;
  const sizeClass = la.size === 'small' ? 'la-art-sm' : la.size === 'large' ? 'la-art-lg' : 'la-art-md';

  return (
    <section
      className="la-compact"
      data-testid="living-art-section"
      aria-label={`Living Art — ${meta.label}`}
    >
      <div
        className={`la-artwork ${sizeClass}`}
        data-testid="living-art-stage"
        data-la-scene={ui.sceneId}
        data-nvt-renderer={ui.renderer}
        data-la-state={failed ? 'failed' : ui.state}
        role="img"
        aria-label={`${meta.label}: ${meta.subtitle}`}
      >
        <canvas ref={canvasRef} className="la-canvas" data-testid="living-art-canvas" aria-hidden="true" />
        <canvas ref={glCanvasRef} className="la-canvas la-gl-canvas" data-testid="nvt-gl-canvas" aria-hidden="true" />
        <div className="nvt-gl-loading" data-testid="nvt-gl-loading" aria-hidden="true" />
        <canvas ref={fadeRef} className="la-canvas la-fade" aria-hidden="true" />

        {showBadge && (
          <div
            className="la-state-badge"
            data-testid="la-static-badge"
            data-la-state={failed ? 'failed' : ui.state}
            title={failed ? 'Living Art failed to initialize' : ui.reason}
          >
            {badgeLabel}
          </div>
        )}
      </div>

      <div className="la-caption" data-testid="la-caption">
        <span className="la-caption-dot" data-state={failed ? 'failed' : ui.state} aria-hidden="true" />
        <span className="la-caption-scene">{meta.label}</span>
        {la.scene === 'auto' && <span className="la-caption-auto">· auto</span>}
      </div>
    </section>
  );
};
