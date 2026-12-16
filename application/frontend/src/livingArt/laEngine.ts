/**
 * Living Art engine (r39/r40 core, r41 NVT integration).
 *
 * Contracts preserved from r39/r40:
 *  - ONE rAF loop per engine instance (max two: centerpiece + ambient); the
 *    NVT-3D renderer is delegated from THIS loop, never schedules its own.
 *  - Fixed, clamped dt; pausing never produces dt jumps (fresh dt on resume).
 *  - Auto quality governor: rolling frame-time EMA steps tier down after
 *    sustained load and back up after sustained headroom (auto mode only).
 *  - Pauses when the tab is hidden, the stage is offscreen (IntersectionObserver)
 *    or the module unmounted; disposes observers, listeners and scenes.
 *  - Reduced motion / animation_intensity 'none' → single static poster frame.
 *
 * NVT additions (r41, NEXUS-AGIHP):
 *  - NvtChoreographer: phase-based visual choreography (Living Rhythm) driven
 *    by this loop — no wall-clock timers anywhere.
 *  - NVT-3D tier (three.js, dynamic import) for 3D-native scenes with an
 *    automatic fallback to the 2D tier when WebGL is unavailable or lost.
 *  - Transition overlay library painted on the fade canvas.
 *  - Telemetry revision 3 (all revision-2 fields preserved).
 */
import type { LaFrameState, LaRuntimeState, LaScene, LaSceneId, LaSettings, LaThemeSnapshot, LaTier } from './laTypes';
import { SCENE_DEFS } from './scenes';
import { mulberry32 } from './laUtils';
import { LA_SCENE_IDS } from './laTypes';
import { NvtChoreographer } from './nvt/nvtChoreo';
import { paintTransition } from './nvt/nvtTransitions';
import type { NvtPhaseContext, NvtRendererKind, NvtTransitionStyle } from './nvt/nvtTypes';
import { createNvt3dEngine, is3dNative, webgl2Available, type Nvt3dHost } from './nvt/nvt3d/nvt3dEngine';

const DEBUG_KEY = '__NEXUS_LA_DEBUG';

/** Stable small hash for seeded scene-pair style selection. */
function hashScene(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

interface EngineOpts {
  key: 'main' | 'ambient';
  getSettings: () => LaSettings;
  /** global NEXUS motion policy (settings.reduced_motion || animation_intensity==='none') */
  isGlobalMotionOff: () => boolean;
  fadeCanvas?: HTMLCanvasElement | null;
  /** r41: optional WebGL2 canvas sibling for the NVT-3D tier */
  glCanvas?: HTMLCanvasElement | null;
}

function readTheme(): LaThemeSnapshot {
  const root = document.documentElement;
  const appearance = root.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
  const themeAttr = (root.getAttribute('data-nexus-theme') || 'glassmorphism') as LaThemeSnapshot['themeId'];
  const themeId =
    themeAttr === 'nexus' || themeAttr === 'gold' || themeAttr === 'glassmorphism' ? themeAttr : 'glassmorphism';
  const accent = getComputedStyle(root).getPropertyValue('--nexus-accent').trim() || '#38BDF8';
  const motionReduced =
    root.getAttribute('data-reduced-motion') === 'true' ||
    (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  return { appearance, themeId, accentHex: accent, motionReduced };
}

const tierDpr = (tier: LaTier): number =>
  tier === 'high'
    ? Math.min(2, window.devicePixelRatio || 1)
    : tier === 'medium'
      ? Math.min(1.5, window.devicePixelRatio || 1)
      : 1;

/* ------------------------------------------------------- ambient telemetry */

let ambientStats: { particles: number; running: boolean } = { particles: 0, running: false };

export function reportAmbientTelemetry(particles: number, running: boolean): void {
  ambientStats = { particles, running };
}

export class LivingArtEngine {
  readonly canvas: HTMLCanvasElement;
  private opts: EngineOpts;
  private g: CanvasRenderingContext2D;
  private fadeCanvas: HTMLCanvasElement | null;
  private fadeG: CanvasRenderingContext2D | null;
  private theme: LaThemeSnapshot;
  private tier: LaTier;
  private scene: LaScene | null = null;
  private sceneId: LaSceneId;
  private time = 0;
  private frames = 0;
  private raf = 0;
  private lastMs = 0;
  private running = false;
  private disposed = false;
  private fpsEma = 30;
  private frameEmaMs = 33;
  private badTimeAccum = 0;
  private goodTimeAccum = 0;
  private debugAccumMs = 0;
  private ro: ResizeObserver | null = null;
  private io: IntersectionObserver | null = null;
  private mo: MutationObserver | null = null;
  private dpr = 1;
  private cssW = 0;
  private cssH = 0;
  private inView = true;
  private interactionBoost = 0;
  private pointer = { x: -1, y: -1, inside: false, clicks: 0 };

  /* -------------------------------------------------------------- NVT r41 */
  private choreo: NvtChoreographer | null = null;
  private phaseCtx: NvtPhaseContext | null = null;
  private nvt3d: Nvt3dHost | null = null;
  private nvt3dInitStarted = false;
  /* ---------------- r42: runtime truth (UI binds to THIS, never intent) --- */
  private lastFrameAt = 0;
  private startedOnce = false;
  /* r42 root-cause fix: an uncaught per-frame exception used to kill the rAF
     chain while `running` stayed true — the "enabled but nothing moves" silent
     freeze. The loop is now guarded: recoverable errors skip the frame;
     sustained failure escalates to an honest 'failed' state. */
  private frameErrorCount = 0;
  private lastFrameError = '';
  /* ---------------- r42: seeded scene rotation ('auto' scenes) ------------ */
  private activeSceneOverride: LaSceneId | null = null;
  private rotateAccum = 0;
  private rotateAfter = 120;
  private rotateRnd: () => number = mulberry32(1);
  private rotateOrder: LaSceneId[] = [];
  private rendererKind: NvtRendererKind = 'nvt2d';
  private choreoTransitionPaint = false;
  /** scene-switch crossfade: snapshot of the outgoing scene, faded out explicitly */
  private switchFade: { t: number; duration: number } | null = null;
  /** scene-switch choreo overlay (§23.4 non-abrupt family, seeded per pair) */
  private switchOverlay: { style: NvtTransitionStyle; elapsed: number; duration: number } | null = null;

  constructor(canvas: HTMLCanvasElement, opts: EngineOpts) {
    this.canvas = canvas;
    this.opts = opts;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Living Art: Canvas2D unavailable');
    this.g = ctx;
    this.fadeCanvas = opts.fadeCanvas ?? null;
    this.fadeG = this.fadeCanvas ? this.fadeCanvas.getContext('2d') : null;
    this.theme = readTheme();
    // ambient canvas never escalates past medium — it is a companion, not the star
    this.tier = opts.key === 'ambient' ? 'medium' : 'high';
    this.sceneId = this.resolveScene();

    if (opts.key === 'main') {
      this.choreo = new NvtChoreographer(this.sceneId, {
        autoEvolve: opts.getSettings().autoEvolve !== false,
        tier: this.tier,
        reducedMotion: this.theme.motionReduced,
        intensitySpeed: this.intensitySpeed(),
        intensityEnv: this.intensityEnv(),
      });
      this.rotateRnd = mulberry32(this.choreo.getSeed() ^ 0x5eed42);
      this.rotateOrder = this.shuffledScenes();
      this.rotateAfter = this.nextRotateAfter();
      this.sceneId = this.resolveScene(); // coherent seeded pick for 'auto'
      this.phaseCtx = {
        phaseId: '',
        label: '',
        intensity: 'ambient',
        phaseT: 0,
        mood: { id: 'abyssal-calm', tintA: [0, 0, 0], tintB: [0, 0, 0], tintStrength: 0, glow: 1, speed: 1, env: 1 },
        glowMul: 1,
        envMul: 1,
        speedMul: 1,
        fusion: null,
        fusionT: 0,
        transitioning: false,
        fromPhaseId: null,
      };
      this.maybeInit3d(this.sceneId);
    }

    this.attachObservers();
    this.resizeCanvas();
    this.ensureScene();
    this.applySettings();
    if (opts.key === 'main') this.attachDebugApi();
  }

  private intensitySpeed(): number {
    const la = this.opts.getSettings();
    return la.intensity === 'low' ? 0.7 : la.intensity === 'high' ? 1.3 : 1;
  }

  private intensityEnv(): number {
    const la = this.opts.getSettings();
    return la.intensity === 'low' ? 0.6 : la.intensity === 'high' ? 1.3 : 1;
  }

  /* ----------------------------------------------------- NVT 3D tier init */

  /**
   * Lazily bring up the NVT-3D tier. The 2D tier renders meanwhile — the Home
   * never blocks and never blanks (§14). Only 3D-native scenes trigger init.
   */
  private maybeInit3d(sceneId: LaSceneId): void {
    if (this.opts.key !== 'main' || this.nvt3dInitStarted) return;
    if (!is3dNative(sceneId)) return;
    if (!webgl2Available()) return;
    this.nvt3dInitStarted = true;
    const glCanvas = this.opts.glCanvas ?? null;
    if (!glCanvas) return;
    void createNvt3dEngine(glCanvas, this.tier)
      .then((host) => {
        if (this.disposed) {
          host?.dispose();
          return;
        }
        this.nvt3d = host;
        if (host && host.status === 'ready') {
          host.resize(this.cssW, this.cssH, tierDpr(this.tier));
          // r42 race fix: evaluate the CURRENT scene, not the one captured when
          // init started — a scene switch mid-init must not strand a 3D-native
          // scene on the 2D tier forever.
          if (is3dNative(this.sceneId)) {
            host.setScene(this.sceneId);
            this.rendererKind = 'nvt3d';
            glCanvas.style.opacity = '1';
          }
        }
      })
      .catch(() => {
        this.nvt3d = null;
        this.rendererKind = 'nvt2d';
      });
  }

  private fallbackReason: 'no-webgl' | 'context-lost' | 'non-native-scene' = 'no-webgl';

  private activate2dTier(reason: 'no-webgl' | 'context-lost' | 'non-native-scene'): void {
    this.fallbackReason = reason;
    if (this.rendererKind === 'nvt2d') return;
    this.rendererKind = 'nvt2d';
    if (this.opts.glCanvas) this.opts.glCanvas.style.opacity = '0';
    if (this.choreo) this.choreo.setOptions({ tier: this.tier });
  }

  /* ------------------------------------------------------------ observers */

  private attachObservers(): void {
    this.ro = new ResizeObserver(() => this.resizeCanvas());
    this.ro.observe(this.canvas);

    this.io = new IntersectionObserver(
      (entries) => {
        this.inView = entries.some((e) => e.isIntersecting && e.intersectionRatio > 0.02);
        this.updateRunning();
      },
      { threshold: [0, 0.02, 0.25] }
    );
    this.io.observe(this.canvas);

    document.addEventListener('visibilitychange', this.onVisChange);
    // the GL tier canvas sits ON TOP of the 2D canvas when active — bind
    // pointer/click to both so interaction survives tier switches (r41)
    for (const el of [this.canvas, this.opts.glCanvas]) {
      if (!el) continue;
      el.addEventListener('pointermove', this.onPointerMove, { passive: true });
      el.addEventListener('pointerleave', this.onPointerLeave, { passive: true });
      el.addEventListener('click', this.onClick);
    }

    this.mo = new MutationObserver(() => {
      const prev = this.theme;
      this.theme = readTheme();
      if (
        prev.appearance !== this.theme.appearance ||
        prev.themeId !== this.theme.themeId ||
        prev.accentHex !== this.theme.accentHex ||
        prev.motionReduced !== this.theme.motionReduced
      ) {
        this.applySettings();
      }
    });
    this.mo.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'data-nexus-theme', 'data-glass-theme', 'data-reduced-motion'],
    });
  }

  private onVisChange = () => this.updateRunning();

  private onPointerMove = (e: PointerEvent) => {
    const rect = this.canvas.getBoundingClientRect();
    this.pointer.x = e.clientX - rect.left;
    this.pointer.y = e.clientY - rect.top;
    this.pointer.inside = true;
    this.interactionBoost = Math.min(1, this.interactionBoost + 0.12);
    if (this.nvt3d && this.rendererKind === 'nvt3d') {
      const nx = (this.pointer.x / Math.max(1, rect.width)) * 2 - 1;
      const ny = -((this.pointer.y / Math.max(1, rect.height)) * 2 - 1);
      this.nvt3d.setPointer(nx, ny, true);
    }
  };

  private onPointerLeave = () => {
    this.pointer.inside = false;
    this.interactionBoost = 0;
    this.nvt3d?.setPointer(0, 0, false);
  };

  private onClick = (e: MouseEvent) => {
    if (this.disposed) return;
    const rect = this.canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    this.pointer.x = x;
    this.pointer.y = y;
    this.pointer.clicks++;
    this.interactionBoost = 1;
    if (this.rendererKind === 'nvt3d' && this.nvt3d) {
      this.nvt3d.click(x, y);
    } else if (this.scene) {
      this.scene.click(x, y, this.buildState(0));
    }
  };

  /* --------------------------------------------------------------- sizing */

  private resizeCanvas(): void {
    if (this.disposed) return;
    const rect = this.canvas.getBoundingClientRect();
    const cssW = Math.max(80, Math.round(rect.width));
    const cssH = Math.max(60, Math.round(rect.height));
    this.dpr = tierDpr(this.tier);
    this.cssW = cssW;
    this.cssH = cssH;
    this.canvas.width = Math.round(cssW * this.dpr);
    this.canvas.height = Math.round(cssH * this.dpr);
    this.g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.nvt3d?.resize(cssW, cssH, this.dpr);
    if (this.scene) this.scene.resize(this.buildState(0));
    if (this.fadeG && this.fadeCanvas) {
      this.fadeCanvas.width = this.canvas.width;
      this.fadeCanvas.height = this.canvas.height;
    }
    if (this.opts.key === 'main') this.publishDebug(); // zero-lag telemetry on resize (r41)
    if (!this.running) this.renderPoster();
  }

  /* ------------------------------------------------------------- settings */

  applySettings(): void {
    const la = this.opts.getSettings();
    const motionOff =
      this.opts.isGlobalMotionOff() || this.theme.motionReduced || la.reducedMotion || !la.enabled;
    const desired: LaTier =
      la.quality === 'auto' ? this.tier : la.quality;
    if (desired !== this.tier) {
      this.tier = desired;
      this.resizeCanvas();
      this.nvt3d?.setTier(desired); // rebuild 3D detail for the new tier (§27)
    }
    if (this.choreo) {
      this.choreo.setOptions({
        autoEvolve: la.autoEvolve !== false,
        tier: this.tier,
        reducedMotion: this.theme.motionReduced || la.reducedMotion,
        intensitySpeed: this.intensitySpeed(),
        intensityEnv: this.intensityEnv(),
      });
    }
    if (motionOff) {
      // reduced motion uses a deliberate alternate state: the 2D static poster
      this.activate2dTier(this.rendererKind === 'nvt3d' ? 'non-native-scene' : 'no-webgl');
      this.stopLoop();
      this.ensureScene();
      this.renderPoster();
      return;
    }
    this.ensureScene();
    this.updateRunning();
  }

  /** Explicit scene switch with a graceful crossfade of the previous frame. */
  setScene(id: LaSceneId): void {
    if (id === this.sceneId) {
      this.applySettings();
      return;
    }
    // interruptible choreography: cancel any running phase transition first
    this.choreo?.cancelTransition();
    this.choreoTransitionPaint = false;
    if (this.fadeG && this.fadeCanvas && this.canvas.width > 2) {
      try {
        this.fadeG.setTransform(1, 0, 0, 1, 0, 0);
        this.fadeG.clearRect(0, 0, this.fadeCanvas.width, this.fadeCanvas.height);
        this.fadeG.drawImage(this.canvas, 0, 0);
        this.switchFade = { t: 0, duration: 0.9 };
      } catch {
        /* fade snapshot is cosmetic */
      }
    }
    // non-abrupt scene switch: a seeded transition style rides on top of the
    // snapshot crossfade (§23.4) — deterministic per (from,to,seed)
    {
      const from = this.sceneId;
      const seed = (this.choreo?.getSeed() ?? 1) ^ hashScene(from) ^ (hashScene(id) << 7);
      const styles: NvtTransitionStyle[] = ['dissolve', 'veil', 'ripple', 'starfield-reveal', 'portal', 'eclipse-wipe', 'bloom-rise', 'aurora-sweep'];
      const reduced = this.theme.motionReduced;
      const style: NvtTransitionStyle = reduced ? 'dissolve' : styles[Math.abs(seed) % styles.length];
      this.switchOverlay = { style, elapsed: 0, duration: reduced ? 0.55 : 1.15 };
    }
    this.sceneId = id;
    this.activeSceneOverride = id;
    this.scene?.dispose();
    this.scene = null;
    this.time = 0;
    // renderer tier decision for the incoming scene
    if (is3dNative(id) && this.nvt3d && this.nvt3d.status === 'ready' && this.nvt3d.activeScene !== null) {
      this.nvt3d.setScene(id);
      this.rendererKind = 'nvt3d';
      if (this.opts.glCanvas) this.opts.glCanvas.style.opacity = '1';
    } else if (is3dNative(id) && this.nvt3d === null && !this.nvt3dInitStarted) {
      this.maybeInit3d(id);
      this.rendererKind = 'nvt2d';
    } else {
      this.activate2dTier(is3dNative(id) ? 'non-native-scene' : 'no-webgl');
    }
    if (this.choreo) this.choreo.setScene(id);
    this.ensureScene();
    this.applySettings();
  }

  /* --------------------- r42: seeded scene rotation ---------------------- */

  private shuffledScenes(): LaSceneId[] {
    const list = [...LA_SCENE_IDS];
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(this.rotateRnd() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
  }

  private nextRotateAfter(): number {
    return 110 + this.rotateRnd() * 60; // 110–170s, seeded per boot
  }

  private resolveScene(): LaSceneId {
    const choice = this.opts.getSettings().scene;
    if (choice !== 'auto') return choice;
    if (this.activeSceneOverride) return this.activeSceneOverride;
    // first boot in auto mode: seeded pick (deterministic per session seed)
    if (!this.rotateOrder.length) {
      this.rotateRnd = mulberry32((Math.random() * 0xffffffff) >>> 0);
      this.rotateOrder = this.shuffledScenes();
    }
    return this.rotateOrder[0];
  }

  /** Advance to the next scene in the seeded rotation (full fade path). */
  private rotateScene(): void {
    const current = this.sceneId;
    if (!this.rotateOrder.length || this.rotateOrder.length < 2) this.rotateOrder = this.shuffledScenes();
    // advance the cycle past the current scene
    let idx = this.rotateOrder.indexOf(current);
    if (idx < 0) idx = -1;
    let next = this.rotateOrder[(idx + 1) % this.rotateOrder.length];
    if (next === current) next = this.rotateOrder[0];
    this.rotateAccum = 0;
    this.rotateAfter = this.nextRotateAfter();
    this.setScene(next);
  }

  private ensureScene(): void {
    const target = this.resolveScene();
    if (this.scene && this.sceneId === target) return;
    this.scene?.dispose();
    const def = SCENE_DEFS.find((d) => d.id === target) ?? SCENE_DEFS[0];
    this.sceneId = def.id;
    this.scene = def.create();
    this.time = 0;
    this.scene.init(this.buildState(0));
    this.scene.resize(this.buildState(0));
  }

  /* ----------------------------------------------------------- loop core */

  private shouldRun(): boolean {
    if (this.disposed) return false;
    const la = this.opts.getSettings();
    const motionOff =
      this.opts.isGlobalMotionOff() || this.theme.motionReduced || la.reducedMotion || !la.enabled;
    return !motionOff && this.inView && document.visibilityState === 'visible';
  }

  private updateRunning(): void {
    if (this.disposed) return;
    if (this.shouldRun()) {
      if (!this.raf) {
        this.running = true;
        this.startedOnce = true;
        this.lastMs = 0; // fresh dt on resume — no jump
        // report state at the transition itself — zero-lag telemetry (r40/r41)
        if (this.opts.key === 'ambient' && this.scene) {
          reportAmbientTelemetry(this.scene.particleCount(), true);
        }
        this.publishDebug(); // immediate payload on start — QA never races the 500ms boundary
        this.raf = requestAnimationFrame(this.loopStep);
      }
    } else if (this.raf) {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
      this.running = false;
      if (this.opts.key === 'ambient') reportAmbientTelemetry(0, false);
    }
  }

  private stopLoop(): void {
    if (this.raf) {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
    }
    if (this.running && this.opts.key === 'ambient') {
      reportAmbientTelemetry(0, false);
    }
    this.running = false;
    if (this.opts.key === 'main') this.publishDebug();
  }

  private buildState(dt: number): LaFrameState {
    const la = this.opts.getSettings();
    const intensityK = la.intensity === 'low' ? 0.55 : la.intensity === 'high' ? 1.35 : 1;
    const state: LaFrameState = {
      g: this.g,
      w: this.cssW,
      h: this.cssH,
      dt,
      time: this.time,
      tier: this.tier,
      intensity: intensityK + this.interactionBoost * 0.12,
      theme: this.theme,
      pointer: this.pointer,
    } as LaFrameState;
    (state as { phase?: NvtPhaseContext | null }).phase = this.phaseCtx;
    return state;
  }

  private loopStep = (ms: number): void => {
    if (this.disposed) return;
    const dtRaw = this.lastMs === 0 ? 1 / 60 : (ms - this.lastMs) / 1000;
    this.lastMs = ms;
    const dt = Math.min(Math.max(dtRaw, 1 / 240), 1 / 20);
    this.time += dt;
    this.frames++;

    this.frameEmaMs = this.frameEmaMs * 0.9 + dt * 1000 * 0.1;
    this.fpsEma = this.fpsEma * 0.95 + (1 / Math.max(dt, 1 / 240)) * 0.05;
    this.lastFrameAt = performance.now();
    this.startedOnce = true;
    this.govern(dt);
    this.maybeRotate(dt);

    try {
    /* ---------------- NVT choreography (main engine only) ---------------- */
    if (this.opts.key === 'main' && this.choreo && this.phaseCtx) {
      this.choreo.advance(dt);
      this.choreo.buildContext(this.phaseCtx);
      const overlay = this.choreo.overlayTransition();
      if (overlay && this.fadeG && this.fadeCanvas) {
        this.choreoTransitionPaint = true;
        this.fadeG.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
        this.fadeG.clearRect(0, 0, this.cssW, this.cssH);
        paintTransition(
          {
            g: this.fadeG,
            w: this.cssW,
            h: this.cssH,
            progress: overlay.progress,
            accent: this.theme.accentHex,
            dark: this.theme.appearance === 'dark',
            tier: this.tier,
            seed: this.choreo.getSeed(),
          },
          overlay.style
        );
        if (this.fadeCanvas.style.opacity !== '1') this.fadeCanvas.style.opacity = '1';
      } else if (this.choreoTransitionPaint && !overlay) {
        this.choreoTransitionPaint = false;
      }
    }

    /* -------- scene-switch crossfade + overlay (explicit, no drift) ------- */
    {
      let fadeAlpha = -1; // -1 = not managed this frame
      if (this.switchFade && this.fadeCanvas) {
        this.switchFade.t += dt;
        const p = Math.min(1, this.switchFade.t / this.switchFade.duration);
        fadeAlpha = 1 - p * p;
        if (p >= 1) this.switchFade = null;
      }
      const ov = this.switchOverlay;
      if (ov && this.fadeG && this.fadeCanvas) {
        ov.elapsed += dt;
        const pr = Math.min(1, ov.elapsed / ov.duration);
        this.fadeG.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
        this.fadeG.clearRect(0, 0, this.cssW, this.cssH);
        paintTransition(
          {
            g: this.fadeG,
            w: this.cssW,
            h: this.cssH,
            progress: pr,
            accent: this.theme.accentHex,
            dark: this.theme.appearance === 'dark',
            tier: this.tier,
            seed: (this.choreo?.getSeed() ?? 1) + Math.round(pr * 1000),
          },
          ov.style
        );
        fadeAlpha = Math.max(fadeAlpha, 1);
        if (pr >= 1) this.switchOverlay = null;
      }
      if (this.fadeCanvas) {
        if (fadeAlpha < 0 && !this.choreoTransitionPaint) {
          if (this.fadeG && this.fadeCanvas.width > 2) {
            this.fadeG.setTransform(1, 0, 0, 1, 0, 0);
            this.fadeG.clearRect(0, 0, this.fadeCanvas.width, this.fadeCanvas.height);
          }
          if (this.fadeCanvas.style.opacity !== '0') this.fadeCanvas.style.opacity = '0';
        } else if (fadeAlpha >= 0) {
          const a = String(Math.round(fadeAlpha * 100) / 100);
          if (this.fadeCanvas.style.opacity !== a) this.fadeCanvas.style.opacity = a;
        }
      }
    }

    /* ----------------------------- render -------------------------------- */
    // runtime context loss → immediate clean fallback to the 2D tier (§11)
    if (this.rendererKind === 'nvt3d' && this.nvt3d && this.nvt3d.status !== 'ready') {
      this.activate2dTier('context-lost');
    }
    const use3d =
      this.opts.key === 'main' &&
      this.rendererKind === 'nvt3d' &&
      this.nvt3d !== null &&
      this.nvt3d.status === 'ready' &&
      is3dNative(this.sceneId) &&
      this.phaseCtx !== null;
    if (use3d && this.nvt3d && this.phaseCtx) {
      this.nvt3d.render(dt, this.time, this.phaseCtx);
    } else if (this.scene) {
      this.ensureScene();
      // choreography speed envelope scales scene-local motion only
      const sceneDt = Math.min(dt, 1 / 20) * (this.phaseCtx && this.opts.key === 'main' ? this.phaseCtx.speedMul : 1);
      this.scene.frame(this.buildState(sceneDt));
      // NVT mood tint post-pass (2D tier): a soft-light wash cooperates with the
      // active mood — safe here because the main canvas is opaque (alpha:false)
      const ph = this.opts.key === 'main' ? this.phaseCtx : null;
      if (ph && ph.mood.tintStrength > 0.02) {
        const [r, g2, b] = ph.mood.tintB;
        const a = Math.min(0.26, ph.mood.tintStrength * 0.3 * ph.mood.glow);
        this.g.save();
        this.g.globalAlpha = a;
        this.g.globalCompositeOperation = 'soft-light';
        this.g.fillStyle = 'rgb(' + Math.round(r) + ',' + Math.round(g2) + ',' + Math.round(b) + ')';
        this.g.fillRect(0, 0, this.cssW, this.cssH);
        this.g.restore();
      }
    }
    this.frameErrorCount = 0;
    this.lastFrameError = '';
    this.interactionBoost *= Math.pow(0.55, dt * 4);

    this.debugAccumMs += dt * 1000;
    if (this.debugAccumMs >= 500) {
      this.debugAccumMs = 0;
      // ambient companion feeds its stats into the shared telemetry sink so the
      // main engine's debug payload reflects both loops (r40 regression fix).
      if (this.opts.key === 'ambient' && this.scene) {
        reportAmbientTelemetry(this.scene.particleCount(), true);
      }
      this.publishDebug();
    }

    } catch (err) {
      this.frameErrorCount++;
      this.lastFrameError = `${err instanceof Error ? err.message : String(err)}`.slice(0, 160);
      if (this.frameErrorCount >= 90) {
        // sustained failure (~1.5s of consecutive broken frames): stop the loop
        // and report honestly instead of freezing silently with the UI ON
        this.raf = 0;
        this.running = false;
        this.publishDebug();
        return;
      }
    }
    if (this.disposed) return;
    if (this.shouldRun()) {
      this.raf = requestAnimationFrame(this.loopStep);
    } else {
      this.raf = 0;
      this.running = false;
      this.publishDebug();
    }
  };

  /** r42: scene auto-rotation — advances only while the loop actually runs. */
  private maybeRotate(dt: number): void {
    if (this.opts.key !== 'main' || !this.choreo) return;
    const la = this.opts.getSettings();
    if (la.scene !== 'auto' || !la.autoEvolve || this.theme.motionReduced || la.reducedMotion) return;
    this.rotateAccum += dt;
    if (this.rotateAccum >= this.rotateAfter) this.rotateScene();
  }

  private govern(dt: number): void {
    const la = this.opts.getSettings();
    if (la.quality !== 'auto' || this.opts.key === 'ambient') return;
    if (this.frameEmaMs > 26) {
      this.badTimeAccum += this.frameEmaMs;
      this.goodTimeAccum = 0;
      if (this.badTimeAccum > 2400 && this.tier !== 'low') {
        this.tier = this.tier === 'high' ? 'medium' : 'low';
        this.badTimeAccum = 0;
        this.resizeCanvas();
        this.nvt3d?.setTier(this.tier);
      }
    } else if (this.frameEmaMs < 13.5) {
      this.goodTimeAccum += dt * 1000;
      this.badTimeAccum = Math.max(0, this.badTimeAccum - 8);
      if (this.goodTimeAccum > 30000 && this.tier !== 'high') {
        this.tier = this.tier === 'low' ? 'medium' : 'high';
        this.goodTimeAccum = 0;
        this.resizeCanvas();
        this.nvt3d?.setTier(this.tier);
      }
    } else {
      this.badTimeAccum = Math.max(0, this.badTimeAccum - 4);
    }
    if (this.choreo) this.choreo.setOptions({ tier: this.tier });
  }

  private renderPoster(): void {
    if (this.disposed || !this.scene) return;
    this.scene.frame(this.buildState(0));
    this.publishDebug();
  }

  /* --------------------------------------------------------------- debug */

  private debugApiAttached = false;

  /**
   * NVT choreography debug/QA API (§23.2 deterministic replay). Gated behind
   * an explicit opt-in (localStorage key or #nvt-debug hash) — absent in
   * normal production use.
   */
  private attachDebugApi(): void {
    if (this.debugApiAttached) return;
    const enabled =
      (typeof location !== 'undefined' && location.hash.includes('nvt-debug')) ||
      (typeof localStorage !== 'undefined' && localStorage.getItem('nexus.nvt.debug') === '1');
    if (!enabled) return;
    this.debugApiAttached = true;
    const w = window as unknown as Record<string, unknown>;
    w.__NVT_DEBUG = {
      forcePhase: (phaseId: string, style?: string) => this.choreo?.forcePhase(phaseId, (style ?? 'dissolve') as Parameters<NvtChoreographer['forcePhase']>[1]),
      forceEdge: (phaseId: string, style?: string) => this.choreo?.forceTransition(phaseId, (style ?? 'dissolve') as Parameters<NvtChoreographer['forcePhase']>[1]),
      queuePhase: (phaseId: string, style?: string) => this.choreo?.queuePhase(phaseId, (style ?? 'dissolve') as Parameters<NvtChoreographer['forcePhase']>[1]),
      snapshot: () => this.choreo?.snapshot() ?? null,
      history: () => this.choreo?.phaseHistory() ?? [],
      seed: () => this.choreo?.getSeed() ?? 0,
      state: () => {
        const rt = this.getRuntimeState();
        const d = (window as unknown as Record<string, unknown>).__NEXUS_LA_DEBUG as Record<string, unknown> | undefined;
        return { ...rt, framesAdvancing: d?.framesAdvancing, renderer: d?.renderer, scene: d?.scene };
      },
      rotateNow: () => this.rotateScene(),
    };
  }

  /**
   * r42 runtime truth — derived from FACTS (loop flags, frame freshness,
   * visibility, IO), never from settings intent. Priority: disabled → motion
   * policy → hidden → offscreen → degraded(fallback) → running.
   */
  getRuntimeState(): { state: LaRuntimeState; reason: string } {
    const la = this.opts.getSettings();
    if (!la.enabled) {
      return { state: 'paused-disabled', reason: 'Living Art disabled in Settings' };
    }
    if (this.opts.isGlobalMotionOff() || this.theme.motionReduced || la.reducedMotion) {
      return { state: 'paused-motion', reason: 'motion policy (global profile or Living Art reduced motion)' };
    }
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
      return { state: 'paused-hidden', reason: 'application hidden or minimized' };
    }
    if (!this.inView) {
      return { state: 'paused-offscreen', reason: 'artwork outside the viewport' };
    }
    // degraded ONLY when the current scene actually lost its 3D renderer —
    // a 2D-native scene on the 2D renderer is the normal path, not a fallback.
    // While the 3D host is initializing this is 'idle-init' ("Starting…"),
    // NOT degraded and NOT running.
    if (this.rendererKind === 'nvt2d' && is3dNative(this.sceneId)) {
      const glSt = this.nvt3d?.status ?? (this.nvt3dInitStarted ? 'loading' : 'unavailable');
      if (glSt === 'loading') {
        return { state: 'idle-init', reason: '3D renderer initializing' };
      }
      if (this.fallbackReason !== 'non-native-scene') {
        return {
          state: 'degraded',
          reason:
            this.fallbackReason === 'context-lost'
              ? 'WebGL context lost — running 2D fallback'
              : 'WebGL unavailable — running 2D fallback',
        };
      }
    }
    if (this.frameErrorCount >= 90) {
      return { state: 'failed', reason: `render loop failure: ${this.lastFrameError}` };
    }
    if (!this.startedOnce) {
      return { state: 'idle-init', reason: 'initialized — awaiting first frame' };
    }
    return { state: this.raf ? 'running' : 'idle-init', reason: this.raf ? 'animation loop active' : 'loop idle' };
  }

  private publishDebug(): void {
    if (this.opts.key !== 'main') return;
    const la = this.opts.getSettings();
    const w = window as unknown as Record<string, unknown>;
    const snap = this.choreo?.snapshot() ?? null;
    const overlay = this.choreo?.overlayTransition() ?? null;
    const rt = this.getRuntimeState();
    const frameAge = this.lastFrameAt > 0 ? Math.round(performance.now() - this.lastFrameAt) : -1;
    const framesAdvancing = this.raf !== 0 && frameAge >= 0 && frameAge < 2000;
    w[DEBUG_KEY] = {
      scene: this.sceneId,
      running: this.running,
      tier: this.tier,
      fps: Number(this.fpsEma.toFixed(1)),
      frames: this.frames,
      frameEmaMs: Number(this.frameEmaMs.toFixed(1)),
      dpr: this.dpr,
      w: this.cssW,
      h: this.cssH,
      particles: (this.scene?.particleCount() ?? 0) + ambientStats.particles,
      staticPoster: rt.state === 'paused-disabled' || rt.state === 'paused-motion',
      theme: this.theme,
      enabled: la.enabled,
      clicks: this.pointer.clicks,
      ambient: { ...ambientStats },
      /* ------------------------- r41 NVT additions ------------------------ */
      renderer: this.rendererKind,
      autoEvolve: la.autoEvolve !== false,
      /* ------------------- r42 runtime truth + rotation ------------------- */
      state: rt.state,
      stateReason: rt.reason,
      framesAdvancing,
      lastFrameAgeMs: frameAge,
      frameErrors: this.frameErrorCount,
      lastFrameError: this.lastFrameError,
      rotation: {
        enabled: la.scene === 'auto' && la.autoEvolve,
        sceneId: this.sceneId,
        nextInSec: la.scene === 'auto' && la.autoEvolve ? Math.round(Math.max(0, this.rotateAfter - this.rotateAccum)) : null,
      },
      la: {
        sceneChoice: la.scene,
        size: la.size,
        side: la.side,
        intensity: la.intensity,
        quality: la.quality,
        autoEvolve: la.autoEvolve,
        reducedMotion: la.reducedMotion,
      },
      phase: snap
        ? {
            phaseId: snap.phaseId,
            label: snap.label,
            intensity: snap.intensity,
            mood: snap.mood,
            elapsed: Math.round(snap.phaseElapsed * 100) / 100,
            duration: Math.round(snap.phaseDuration * 100) / 100,
            evolutions: snap.evolutions,
            seed: snap.seed,
          }
        : null,
      fusion: snap?.fusion ?? null,
      fusionT: this.phaseCtx ? Math.round(this.phaseCtx.fusionT * 1000) / 1000 : 0,
      transition: this.switchOverlay
        ? { style: this.switchOverlay.style, progress: Math.round(Math.min(1, this.switchOverlay.elapsed / this.switchOverlay.duration) * 1000) / 1000, kind: 'scene-switch' }
        : overlay
          ? { style: overlay.style, progress: Math.round(overlay.progress * 1000) / 1000, kind: 'phase' }
          : null,
      glStatus: this.nvt3d ? this.nvt3d.status : this.nvt3dInitStarted ? 'loading' : 'unavailable',
      glFallback: this.rendererKind === 'nvt2d' ? this.fallbackReason : null,
      revision: 4,
    };
  }

  /* ------------------------------------------------------------- dispose */

  dispose(): void {
    this.disposed = true;
    this.stopLoop();
    this.ro?.disconnect();
    this.io?.disconnect();
    this.mo?.disconnect();
    document.removeEventListener('visibilitychange', this.onVisChange);
    for (const el of [this.canvas, this.opts.glCanvas]) {
      if (!el) continue;
      el.removeEventListener('pointermove', this.onPointerMove);
      el.removeEventListener('pointerleave', this.onPointerLeave);
      el.removeEventListener('click', this.onClick);
    }
    this.scene?.dispose();
    this.scene = null;
    this.choreo = null;
    this.phaseCtx = null;
    if (this.nvt3d) {
      this.nvt3d.dispose();
      this.nvt3d = null;
    }
    if (this.opts.key === 'main') {
      const w = window as unknown as Record<string, unknown>;
      delete w[DEBUG_KEY];
      delete w.__NVT_DEBUG;
    }
  }
}
