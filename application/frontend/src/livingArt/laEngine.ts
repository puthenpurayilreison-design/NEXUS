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
import { isCalm, isMotionDisabled } from '../utils/motion';
import { Pacer } from '../utils/pace';
import { LA_SCENE_IDS } from './laTypes';
import { NvtChoreographer } from './nvt/nvtChoreo';
import type { NvtPhaseContext, NvtRendererKind } from './nvt/nvtTypes';
import { createNvt3dEngine, drawnByProcessor, is3dNative, webgl2Available, type Nvt3dHost } from './nvt/nvt3d/nvt3dEngine';

const DEBUG_KEY = '__NEXUS_LA_DEBUG';

interface EngineOpts {
  key: 'main' | 'ambient';
  getSettings: () => LaSettings;
  /** global NEXUS motion policy (settings.reduced_motion || animation_intensity==='none') */
  isGlobalMotionOff: () => boolean;
  fadeCanvas?: HTMLCanvasElement | null;
  /** r41: optional WebGL2 canvas sibling for the NVT-3D tier */
  glCanvas?: HTMLCanvasElement | null;
  /** does a click reach the scene? On Home it opens the whole window instead */
  takesClicks?: () => boolean;
  /** the first real picture is on the canvas */
  onShown?: () => void;
}

function readTheme(): LaThemeSnapshot {
  const root = document.documentElement;
  const appearance = root.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
  const themeAttr = (root.getAttribute('data-nexus-theme') || 'glassmorphism') as LaThemeSnapshot['themeId'];
  const themeId =
    themeAttr === 'nexus' || themeAttr === 'gold' || themeAttr === 'glassmorphism' || themeAttr === 'classic' ? themeAttr : 'glassmorphism';
  const accent = getComputedStyle(root).getPropertyValue('--nexus-accent').trim() || '#38BDF8';
  // One rule for the whole app: only the NEXUS switch stops motion, never Windows' own.
  const motionReduced = isMotionDisabled();
  return { appearance, themeId, accentHex: accent, motionReduced };
}

const tierDpr = (tier: LaTier): number =>
  tier === 'high'
    ? Math.min(2, window.devicePixelRatio || 1)
    : tier === 'medium'
      ? Math.min(1.5, window.devicePixelRatio || 1)
      : 1;

/** How long a 3D scene may keep the picture waiting before the flat one steps in. */
const WAIT_3D_MS = 2500;
/** Detail the automatic quality settled on; kept while the app is open, so that
 *  coming back to Home does not start the search again. */
let autoTier: LaTier = 'high';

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
  private night: LaThemeSnapshot;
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
  private crawl = 0;
  private liveSeconds = 0;
  private resizeTimer = 0;
  /** The speed, dust and glow of the phase, followed softly: a new phase never shows as a step. */
  private soft: { speed: number; env: number; glow: number } | null = null;
  private flow = 0;
  private init3dAt = 0;
  private init3dFailed = false;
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
  /** the picture as it was, fading out over the new one */
  private switchFade: { t: number; duration: number } | null = null;

  constructor(canvas: HTMLCanvasElement, opts: EngineOpts) {
    this.canvas = canvas;
    this.opts = opts;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Living Art: Canvas2D unavailable');
    this.g = ctx;
    this.fadeCanvas = opts.fadeCanvas ?? null;
    this.fadeG = this.fadeCanvas ? this.fadeCanvas.getContext('2d') : null;
    this.theme = readTheme();
    this.night = { ...this.theme, appearance: 'dark' };
    // ambient canvas never escalates past medium — it is a companion, not the star
    if (drawnByProcessor()) autoTier = 'low';
    this.tier = opts.key === 'ambient' ? 'medium' : autoTier;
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
        flow: 0,
      };
      this.maybeInit3d(this.sceneId);
    }

    this.attachObservers();
    this.resizeCanvas();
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
    const glCanvas = this.opts.glCanvas ?? null;
    if (!glCanvas) return;
    this.nvt3dInitStarted = true;
    this.init3dAt = performance.now();
    // The page arrives first: building a world at the same time made its movement stop.
    void new Promise<void>((go) => window.setTimeout(() => window.requestIdleCallback(() => go(), { timeout: 400 }), 420))
      .then(() => (this.disposed ? null : createNvt3dEngine(glCanvas, this.tier)))
      .then((host) => {
        if (this.disposed) {
          host?.dispose();
          return;
        }
        this.nvt3d = host;
        this.init3dFailed = !host;
        if (host && host.status === 'ready') {
          host.resize(this.cssW, this.cssH, this.dpr);
          // r42 race fix: evaluate the CURRENT scene, not the one captured when
          // init started — a scene switch mid-init must not strand a 3D-native
          // scene on the 2D tier forever.
          if (is3dNative(this.sceneId)) {
            if (!this.switchFade) this.holdPicture(0.6);
            this.pickRenderer();
          }
        }
        this.drawIfStill();
      })
      .catch(() => {
        this.init3dFailed = true;
        this.nvt3d = null;
        this.rendererKind = 'nvt2d';
        this.drawIfStill();
      });
  }

  /** The 3D picture is on its way: show nothing yet rather than a different moon first. */
  private waiting3d(): boolean {
    if (this.rendererKind === 'nvt3d' && this.nvt3d?.building) return true;
    return (
      this.opts.key === 'main' && this.nvt3dInitStarted && !this.nvt3d && !this.init3dFailed &&
      is3dNative(this.sceneId) && performance.now() - this.init3dAt < WAIT_3D_MS
    );
  }

  /** 3D when the scene has it and it works, otherwise flat. */
  private pickRenderer(): void {
    const id = this.sceneId;
    const host = this.nvt3d;
    if (is3dNative(id) && host && host.status === 'ready' && !host.broken.has(id)) {
      host.setScene(id);
      this.rendererKind = 'nvt3d';
    } else {
      if (is3dNative(id)) this.maybeInit3d(id);
      this.rendererKind = 'nvt2d';
      this.fallbackReason = host?.status === 'lost' ? 'context-lost' : 'no-webgl';
    }
    if (this.opts.glCanvas) this.opts.glCanvas.style.opacity = this.rendererKind === 'nvt3d' ? '1' : '0';
  }

  private fallbackReason: 'no-webgl' | 'context-lost' = 'no-webgl';

  /* ------------------------------------------------------------ observers */

  private attachObservers(): void {
    this.ro = new ResizeObserver(() => this.sizeChanged());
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
      this.updateRunning();
      const prev = this.theme;
      this.theme = readTheme();
      this.night = { ...this.theme, appearance: 'dark' };
      if (
        prev.themeId !== this.theme.themeId ||
        prev.accentHex !== this.theme.accentHex ||
        prev.motionReduced !== this.theme.motionReduced
      ) {
        if (this.rendererKind === 'nvt2d') this.holdPicture(0.35);
        this.applySettings();
      }
    });
    this.mo.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'data-nexus-theme', 'data-glass-theme', 'data-user-motion-off', 'data-film'],
    });
  }

  private onVisChange = () => this.updateRunning();

  private onPointerMove = (e: PointerEvent) => {
    if (!this.running) return; // a still picture does not answer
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
    if (this.disposed || !this.running || this.opts.takesClicks?.() === false) return;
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

  /**
   * While the window or a widget is being dragged the picture is only stretched
   * by the browser. It is drawn again once, when the size stands still: redoing
   * it at every step emptied the canvas and shuffled what was in it.
   */
  private sizeChanged(): void {
    if (this.disposed) return;
    window.clearTimeout(this.resizeTimer);
    this.resizeTimer = window.setTimeout(() => this.resizeCanvas(), 140);
  }

  private resizeCanvas(): void {
    if (this.disposed) return;
    // Layout size: a page that is zooming in or a widget being lifted does not count.
    const cssW = this.canvas.clientWidth;
    const cssH = this.canvas.clientHeight;
    if (cssW < 8 || cssH < 8) return; // hidden: keep what there is
    // Without a graphics card every point costs: the pane is larger than the circle of before, the picture is not.
    const dpr = drawnByProcessor() ? Math.min(tierDpr(this.tier), Math.sqrt(110_000 / (cssW * cssH))) : tierDpr(this.tier);
    if (cssW === this.cssW && cssH === this.cssH && dpr === this.dpr && this.canvas.width === Math.round(cssW * dpr)) return;
    this.holdPicture(0.3);
    this.dpr = dpr;
    this.cssW = cssW;
    this.cssH = cssH;
    this.canvas.width = Math.round(cssW * dpr);
    this.canvas.height = Math.round(cssH * dpr);
    this.g.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.nvt3d?.resize(cssW, cssH, dpr);
    if (this.scene) this.scene.resize(this.buildState(0));
    this.paint(0); // a resized canvas is empty: fill it before the screen is refreshed
    if (this.opts.key === 'main') this.publishDebug(); // zero-lag telemetry on resize (r41)
  }

  /** Keep what is on the screen now and let it fade out over what comes next. */
  private holdPicture(seconds: number): void {
    const g = this.fadeG;
    const c = this.fadeCanvas;
    if (!g || !c || this.opts.key !== 'main' || !this.running || !this.shown) return;
    const from = this.rendererKind === 'nvt3d' && this.opts.glCanvas ? this.opts.glCanvas : this.canvas;
    if (from.width < 2) return;
    try {
      const left = this.switchFade ? this.fadeLeft() : 0;
      if (left <= 0) {
        c.width = from.width;
        c.height = from.height;
      }
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalAlpha = 1 - left; // a fade that is still running goes on from where it is
      g.drawImage(from, 0, 0, c.width, c.height);
      g.globalAlpha = 1;
      this.switchFade = { t: 0, duration: seconds };
      c.style.opacity = '1';
    } catch {
      /* cosmetic */
    }
  }

  private fadeLeft(): number {
    if (!this.switchFade) return 0;
    const p = Math.min(1, this.switchFade.t / this.switchFade.duration);
    return 1 - p * p * (3 - 2 * p);
  }

  /* ------------------------------------------------------------- settings */

  applySettings(): void {
    const la = this.opts.getSettings();
    const motionOff =
      this.opts.isGlobalMotionOff() || this.theme.motionReduced || la.reducedMotion || !la.enabled;
    const desired: LaTier = la.quality === 'auto' ? (this.opts.key === 'main' ? autoTier : this.tier) : la.quality;
    this.setTier(desired);
    if (this.choreo) {
      this.choreo.setOptions({
        autoEvolve: la.autoEvolve !== false,
        tier: this.tier,
        reducedMotion: this.theme.motionReduced || la.reducedMotion,
        intensitySpeed: this.intensitySpeed(),
        intensityEnv: this.intensityEnv(),
      });
    }
    if (!is3dNative(this.sceneId) || this.rendererKind !== 'nvt3d') this.pickRenderer();
    if (motionOff) {
      this.stopLoop();
      this.drawIfStill();
      return;
    }
    this.updateRunning();
  }

  private setTier(next: LaTier): void {
    if (next === this.tier) return;
    this.holdPicture(0.5);
    this.tier = next;
    this.nvt3d?.setTier(next); // rebuild 3D detail for the new tier (§27)
    this.choreo?.setOptions({ tier: next });
    this.resizeCanvas();
    if (this.scene) this.scene.resize(this.buildState(0));
    if (this.running) this.paint(0);
  }

  /** what is on now, also when the scenes change by themselves */
  current(): LaSceneId {
    return this.sceneId;
  }

  /** Explicit scene switch with a graceful crossfade of the previous frame. */
  setScene(id: LaSceneId): void {
    if (id === this.sceneId) {
      this.applySettings();
      return;
    }
    // interruptible choreography: cancel any running phase transition first
    this.choreo?.cancelTransition();
    this.holdPicture(0.9);
    this.sceneId = id;
    // Another scene costs something else: it is timed anew, from the best way down.
    this.pacer = new Pacer();
    this.softer = true;
    this.activeSceneOverride = id;
    this.scene?.dispose();
    this.scene = null;
    this.time = 0;
    this.flow = 0;
    this.soft = null;
    this.pickRenderer();
    if (this.choreo) this.choreo.setScene(id);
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

  /** The flat scene is made only when it is really drawn. */
  private ensureScene(): void {
    if (this.scene && this.scene.id === this.sceneId) return;
    this.scene?.dispose();
    const def = SCENE_DEFS.find((d) => d.id === this.sceneId) ?? SCENE_DEFS[0];
    this.scene = def.create();
    this.scene.init(this.buildState(0));
    this.scene.resize(this.buildState(0));
  }

  /* ----------------------------------------------------------- loop core */

  private shouldRun(): boolean {
    if (this.disposed) return false;
    const la = this.opts.getSettings();
    const motionOff =
      this.opts.isGlobalMotionOff() || this.theme.motionReduced || la.reducedMotion || !la.enabled;
    return !motionOff && this.inView && document.visibilityState === 'visible' && !document.documentElement.hasAttribute('data-film');
  }

  private updateRunning(): void {
    if (this.disposed) return;
    if (this.shouldRun()) {
      if (!this.raf) {
        this.running = true;
        this.startedOnce = true;
        this.lastMs = 0; // fresh dt on resume — no jump
        this.pacer.rest();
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
      intensity: intensityK,
      // Every scene has the same night behind it, like the 3D ones: on a pale
      // background the lights wash out.
      theme: this.night,
      pointer: this.pointer,
    } as LaFrameState;
    (state as { phase?: NvtPhaseContext | null }).phase = this.phaseCtx;
    return state;
  }

  private loopStep = (ms: number): void => {
    if (this.disposed) return;
    // At every picture of the screen, or at every second or third, as this computer can take it. When the app rests, 30.
    if (!this.pacer.turn(ms, isCalm() ? 30 : Infinity)) {
      this.raf = requestAnimationFrame(this.loopStep);
      return;
    }
    const dtRaw = this.lastMs === 0 ? this.pacer.due / 1000 : (ms - this.lastMs) / 1000;
    this.lastMs = ms;
    const dt = Math.min(Math.max(dtRaw, 1 / 1000), 1 / 20);
    // Another sharpness empties the canvas: before the drawing, in the same picture.
    if (this.softer) {
      this.softer = false;
      this.nvt3d?.setSharp(this.pacer.sharp);
    }
    this.time += dt;
    this.frames++;

    this.frameEmaMs = this.frameEmaMs * 0.9 + dt * 1000 * 0.1;
    this.fpsEma = this.fpsEma * 0.95 + (1 / Math.max(dtRaw, 1 / 1000)) * 0.05;
    this.lastFrameAt = performance.now();
    this.startedOnce = true;
    this.govern(Math.min(1.5, dtRaw));
    this.maybeRotate(dt);

    try {
    const from = performance.now();
    if (this.opts.key === 'main' && this.choreo) this.choreo.advance(dt);
    this.paint(dt);
    if (!this.waiting3d()) this.softer = this.pacer.drew(performance.now() - from, this.rendererKind === 'nvt3d' ? this.nvt3d?.cardMs() ?? null : null) || this.softer;
    if (this.switchFade && this.fadeCanvas) {
      if (!this.waiting3d()) this.switchFade.t += dt;
      const left = this.fadeLeft();
      this.fadeCanvas.style.opacity = left.toFixed(3);
      if (left <= 0) this.switchFade = null;
    }
    this.frameErrorCount = 0;
    this.lastFrameError = '';
    this.interactionBoost *= Math.pow(0.55, dt * 4);

    this.debugAccumMs += dtRaw * 1000; // real time: a slow computer still says how it is doing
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

  /**
   * Automatic quality only goes down, and only after several seconds that are
   * really too slow. Going up and down again was visible as a jump each time.
   */
  private govern(dt: number): void {
    const la = this.opts.getSettings();
    if (la.quality !== 'auto' || this.opts.key === 'ambient' || this.tier === 'low') return;
    // Hopeless (under 7 pictures a second, three in a row): straight to the lightest, or the whole app waits.
    this.crawl = dt > 0.14 && !this.waiting3d() ? this.crawl + 1 : 0;
    if (this.crawl >= 3 && this.liveSeconds > 1) {
      this.crawl = 0;
      this.badTimeAccum = 0;
      this.liveSeconds = 0;
      autoTier = 'low';
      this.setTier('low');
      return;
    }
    this.liveSeconds += dt;
    if (this.liveSeconds < 4) return; // the app itself is still starting
    if (this.frameEmaMs > Math.max(30, this.pacer.due * 1.8)) this.badTimeAccum += dt;
    else this.badTimeAccum = Math.max(0, this.badTimeAccum - dt * 2);
    if (this.badTimeAccum < 4) return;
    this.badTimeAccum = 0;
    this.liveSeconds = 0;
    autoTier = this.tier === 'high' ? 'medium' : 'low';
    this.setTier(autoTier);
  }

  /** Draws the present moment; dt 0 redraws it without moving it. */
  private paint(dt: number): void {
    if (this.disposed || this.cssW === 0) return;
    const main = this.opts.key === 'main';
    const ph = main ? this.phaseCtx : null;
    if (ph && this.choreo) {
      this.choreo.buildContext(ph);
      const k = this.soft ? 1 - Math.exp(-1.1 * dt) : 1;
      this.soft ??= { speed: ph.speedMul, env: ph.envMul, glow: ph.glowMul };
      this.soft.speed += (ph.speedMul - this.soft.speed) * k;
      this.soft.env += (ph.envMul - this.soft.env) * k;
      this.soft.glow += (ph.glowMul - this.soft.glow) * k;
      ph.speedMul = this.soft.speed;
      ph.envMul = this.soft.env;
      ph.glowMul = this.soft.glow;
      this.flow += dt * ph.speedMul;
      ph.flow = this.flow;
    }
    // runtime context loss → immediate clean fallback to the 2D tier (§11)
    if (this.rendererKind === 'nvt3d' && (this.nvt3d?.status !== 'ready' || this.nvt3d.broken.has(this.sceneId))) this.pickRenderer();
    if (this.waiting3d()) return;
    if (this.rendererKind === 'nvt3d' && this.nvt3d && ph) {
      this.nvt3d.render(dt, this.time, ph);
    } else {
      this.ensureScene();
      // choreography speed envelope scales scene-local motion only
      this.scene?.frame(this.buildState(dt * (ph ? ph.speedMul : 1)));
      // NVT mood tint post-pass (2D tier): a soft-light wash cooperates with the
      // active mood — safe here because the main canvas is opaque (alpha:false)
      if (ph && ph.mood.tintStrength > 0.02) {
        const [r, g2, b] = ph.mood.tintB;
        this.g.save();
        this.g.globalAlpha = Math.min(0.26, ph.mood.tintStrength * 0.3 * ph.mood.glow);
        this.g.globalCompositeOperation = 'soft-light';
        this.g.fillStyle = 'rgb(' + Math.round(r) + ',' + Math.round(g2) + ',' + Math.round(b) + ')';
        this.g.fillRect(0, 0, this.cssW, this.cssH);
        this.g.restore();
      }
    }
    if (!this.shown) {
      this.shown = true;
      this.publishDebug();
      this.opts.onShown?.();
    }
  }

  private shown = false;
  private pacer = new Pacer();
  private softer = false;

  /** Switched off or out of sight: one picture, not moving, with nothing over it. */
  private drawIfStill(): void {
    if (this.disposed || this.running) return;
    this.switchFade = null;
    if (this.fadeCanvas) this.fadeCanvas.style.opacity = '0';
    this.paint(0);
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
      nextPhase: () => this.choreo?.nextPhase(),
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
    if (document.documentElement.hasAttribute('data-film')) {
      return { state: 'paused-hidden', reason: 'a film is playing' };
    }
    if (!this.inView) {
      return { state: 'paused-offscreen', reason: 'artwork outside the viewport' };
    }
    // degraded ONLY when the current scene actually lost its 3D renderer —
    // a 2D-native scene on the 2D renderer is the normal path, not a fallback.
    // While the 3D host is initializing this is 'idle-init' ("Starting…"),
    // NOT degraded and NOT running.
    if (this.rendererKind === 'nvt2d' && is3dNative(this.sceneId)) {
      if (this.waiting3d()) return { state: 'idle-init', reason: '3D renderer initializing' };
      if (this.init3dFailed || this.nvt3d || !this.nvt3dInitStarted) {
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
      every: this.pacer.every,
      sharp: this.pacer.sharp,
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
      transition: this.switchFade
        ? { style: 'dissolve', progress: Math.round((1 - this.fadeLeft()) * 1000) / 1000, kind: 'picture' }
        : overlay
          ? { style: overlay.style, progress: Math.round(overlay.progress * 1000) / 1000, kind: 'phase' }
          : null,
      glStatus: this.nvt3d ? this.nvt3d.status : this.nvt3dInitStarted && !this.init3dFailed ? 'loading' : 'unavailable',
      glFallback: this.rendererKind === 'nvt2d' ? this.fallbackReason : null,
      revision: 4,
    };
  }

  /* ------------------------------------------------------------- dispose */

  dispose(): void {
    this.disposed = true;
    window.clearTimeout(this.resizeTimer);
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
