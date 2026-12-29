/**
 * NVT-3D engine owner (r41) — the single WebGL2 renderer for the Home stage.
 *
 * Design contracts (§4, §11):
 *  - three.js is dynamically imported so the main bundle stays lean and the
 *    3D tier loads only when a 3D-native scene activates.
 *  - exactly ONE WebGLRenderer per Nvt3dEngine instance; created once, never
 *    recreated on React rerenders; fully disposed with its owner.
 *  - the render loop is OWNED BY laEngine (single rAF for the whole stage) —
 *    this module only exposes render(dt) and never schedules its own loop.
 *  - context loss → immediate tier fallback to NVT-2D; context restore keeps
 *    the session on 2D (no flip-flop) and is reported via telemetry.
 *  - scene switches fully dispose the previous scene's resources.
 */
import type { LaSceneId, LaTier } from '../../laTypes';
import type { Nvt3dSceneId, NvtPhaseContext } from '../nvtTypes';
import { NVT_3D_SCENES } from '../nvtTypes';
import { isWorld, WORLDS, type WorldId } from '../../worlds/list';
import { isCalm } from '../../../utils/motion';
import { CardClock } from '../../../utils/pace';
import { cardWish } from '../../../utils/power';

export interface Nvt3dHost {
  /** delegated per-frame render (called from laEngine's single rAF loop) */
  render(dt: number, time: number, phase: NvtPhaseContext): void;
  resize(w: number, h: number, dpr: number): void;
  setScene(sceneId: LaSceneId): void;
  setTier(tier: LaTier): void;
  applyPhase(phase: NvtPhaseContext): void;
  click(x: number, y: number): void;
  setPointer(nx: number, ny: number, inside: boolean): void;
  dispose(): void;
  /** null until init resolves; 'lost' after a context loss */
  status: 'loading' | 'ready' | 'failed' | 'lost';
  activeScene: Nvt3dSceneId | null;
  /** a world is being made; the picture before it stays */
  building: boolean;
  /** how many of the points are drawn, 1 is all of them (utils/pace.ts decides) */
  setSharp(share: number): void;
  /** what the last picture that was timed cost the graphics card, in ms; once */
  cardMs(): number | null;
  /** worlds that would not open: shown flat */
  broken: Set<LaSceneId>;
}

/** What the engine asks of who owns it (laEngine). */
export interface Nvt3dOwner {
  /** animations are off: there will be one picture, with everything already in its place */
  still(): boolean;
  /** something came that the last picture does not have: a world that was being made, its animal */
  changed(): void;
}

/** Stable WebGL2 capability probe (cheap, cached per document). */
let probeCache: boolean | null = null;
let onProcessor = false;
/** No graphics card, or no driver for it: the processor itself draws the 3D, and the page waits for it. */
export const drawnByProcessor = (): boolean => webgl2Available() && onProcessor;

export function webgl2Available(): boolean {
  if (probeCache !== null) return probeCache;
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2', { failIfMajorPerformanceCaveat: false });
    probeCache = !!gl;
    if (gl) {
      const info = gl.getExtension('WEBGL_debug_renderer_info');
      const name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
      onProcessor = /swiftshader|llvmpipe|softpipe|software|basic render/i.test(name);
      const lose = gl.getExtension('WEBGL_lose_context');
      lose?.loseContext();
    }
  } catch {
    probeCache = false;
  }
  return probeCache;
}

/** True when this scene should render through the 3D tier. */
export function is3dNative(sceneId: LaSceneId): sceneId is Nvt3dSceneId {
  return (NVT_3D_SCENES as readonly string[]).includes(sceneId);
}

/**
 * Create the 3D engine for a canvas. Resolves to a host, or to null when the
 * module failed to load / WebGL is unavailable (caller falls back to NVT-2D).
 */
export async function createNvt3dEngine(canvas: HTMLCanvasElement, tier: LaTier, owner: Nvt3dOwner): Promise<Nvt3dHost | null> {
  if (!webgl2Available()) return null;
  let THREE: typeof import('three');
  try {
    THREE = await import('three');
  } catch {
    return null;
  }

  let renderer: import('three').WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: tier !== 'low',
      alpha: false,
      powerPreference: cardWish(), // on battery a small ornament must not wake the big card of a laptop
      failIfMajorPerformanceCaveat: false,
      preserveDrawingBuffer: true, // reliable QA readbacks/screenshots (§16)
    });
  } catch {
    return null;
  }
  const clock = new CardClock(renderer.getContext() as WebGL2RenderingContext);
  // Asking for errors makes the page wait until every shader is ready: only while working on them.
  renderer.debug.checkShaderErrors = import.meta.env.DEV;
  renderer.setClearColor(0x04070f, 1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const { buildJellyfish3d } = await import('./jellyfish3d');
  const { buildSun3d } = await import('./sun3d');
  const { buildMoon3d } = await import('./moon3d');
  const { buildPlanets3d } = await import('./planets3d');

  const builders = {
    jellyfish: buildJellyfish3d,
    sun: buildSun3d,
    moon: buildMoon3d,
    planets: buildPlanets3d,
  };
  let buildTier: LaTier = tier;
  /** On a small picture nobody sees the finest detail, and it costs as much as on a large one. */
  const isSmall = (): boolean => cssW * cssH * dpr * dpr < 420_000;
  let builtSmall = false;
  const useTier = (): LaTier => (isSmall() && buildTier === 'high' ? 'medium' : buildTier);

  let active: import('./common').Nvt3dScene | null = null;
  /** a world (worlds/list.ts) and what it owns; `active` and `world` are never both there */
  let world: { it: import('../../worlds/kit').World; close(): void } | null = null;
  let activeId: Nvt3dSceneId | null = null;
  let turn = 0;
  let cssW = 2;
  let cssH = 2;
  let dpr = 1;
  let sharp = 1;
  let disposed = false;
  let worldTime = 0;
  const near = { x: 0, y: 0 };

  const fit = (): void => {
    // A world never draws more points than a full HD screen has: beyond that only the heat grows.
    const most = world ? (world.it.maxPixels ?? (buildTier === 'high' ? 2_100_000 : buildTier === 'medium' ? 1_200_000 : 520_000)) : undefined;
    const r = most ? Math.min(dpr, Math.sqrt(most / (cssW * cssH))) : dpr;
    renderer.setPixelRatio(r * sharp);
    renderer.setSize(cssW, cssH, false);
    active?.resize(cssW, cssH);
    if (world) {
      world.it.camera.aspect = cssW / cssH;
      world.it.camera.updateProjectionMatrix();
      world.it.resize?.(cssW, cssH);
    }
  };
  const clear = (): void => {
    active?.dispose();
    active = null;
    if (world) {
      world.it.dispose?.();
      world.it.scene.clear();
      world.close();
      world = null;
      renderer.renderLists.dispose();
    }
  };
  const openWorld = async (id: WorldId): Promise<void> => {
    const mine = ++turn;
    host.building = true;
    let close = (): void => undefined;
    try {
      const [{ makeKit }, { default: build }] = await Promise.all([import('../../worlds/kit'), WORLDS[id].load()]);
      if (disposed || mine !== turn) return;
      const kit = makeKit(THREE, renderer, useTier(), 7 + id.length * 131, owner.still(), () => {
        if (!disposed && mine === turn && !host.building) owner.changed();
      });
      close = kit.close;
      const it = await build(kit);
      if (disposed || mine !== turn) {
        close();
        return;
      }
      clear();
      world = { it, close };
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = it.exposure ?? 1;
      renderer.shadowMap.enabled = buildTier !== 'low';
      renderer.shadowMap.type = THREE.PCFShadowMap;
      worldTime = 0;
      near.x = near.y = 0;
      fit();
      it.update({ dt: 0, t: 0, px: 0, py: 0, inside: false, calm: false, pace: 1 });
      // Shaders are made ready in the background where the driver can: the first picture then comes at once.
      if (renderer.extensions.has('KHR_parallel_shader_compile')) await renderer.compileAsync(it.scene, it.camera).catch(() => undefined);
      if (disposed || mine !== turn) return;
      host.building = false;
      owner.changed(); // where nothing moves nobody would draw it, and the pane stayed black
    } catch (e) {
      close();
      if (mine !== turn) return;
      console.warn('Living Art: this world could not be opened', id, e);
      host.broken.add(id);
      host.building = false;
      if (!disposed) owner.changed();
    }
  };
  const open = (id: Nvt3dSceneId): void => {
    activeId = id;
    builtSmall = isSmall();
    host.activeScene = id;
    if (isWorld(id)) {
      void openWorld(id);
      return;
    }
    turn += 1;
    host.building = false;
    clear();
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.shadowMap.enabled = false;
    active = builders[id](THREE, useTier());
    fit();
    renderer.render(active.scene, active.camera);
  };
  const host: Nvt3dHost = {
    status: 'loading',
    activeScene: null,
    building: false,
    broken: new Set(),
    setSharp(share) {
      if (disposed || share === sharp) return;
      sharp = share;
      fit();
    },
    cardMs: () => clock.read(),
    render(dt: number, t: number, phase: NvtPhaseContext) {
      if (disposed || renderer.getContext().isContextLost()) return;
      if (world) {
        const k = 1 - Math.exp(-3.6 * dt); // a camera with weight: a quick hand never makes the picture jump
        near.x += (pointerState.nx - near.x) * k;
        near.y += (pointerState.ny - near.y) * k;
        worldTime += dt;
        world.it.update({ dt, t: worldTime, px: near.x, py: near.y, inside: pointerState.inside, calm: isCalm(), pace: phase.speedMul });
        clock.begin();
        renderer.render(world.it.scene, world.it.camera);
        clock.end();
        return;
      }
      if (!active) return;
      active.update(dt, t, phase);
      // r43: the pointer was recorded and never used. Scenes without a camera
      // rig of their own lean towards it, slowly enough to feel like weight.
      if (active.pointer) active.pointer(pointerState.nx, pointerState.ny);
      else {
        const k = Math.min(1, dt * 3);
        const r = active.scene.rotation;
        r.y += (pointerState.nx * 0.2 - r.y) * k;
        r.x += (-pointerState.ny * 0.13 - r.x) * k;
      }
      clock.begin();
      renderer.render(active.scene, active.camera);
      clock.end();
    },
    resize(w: number, h: number, pixelRatio: number) {
      if (disposed) return;
      cssW = Math.max(2, w);
      cssH = Math.max(2, h);
      // backdrop canvas: 1.5× is visually indistinguishable from 2× at stage
      // sizes and roughly halves the fragment work on software rasterizers
      dpr = Math.min(1.5, pixelRatio);
      // Opened large: now the detail is seen, so it is made.
      if (activeId && !isSmall() && builtSmall && buildTier === 'high') open(activeId);
      else fit();
    },
    setScene(sceneId: LaSceneId) {
      if (disposed || !is3dNative(sceneId)) return;
      if (activeId === sceneId && (active || world || host.building)) return;
      open(sceneId);
    },
    applyPhase(_phase: NvtPhaseContext) {
      /* phase context flows through render(); kept for host parity */
    },
    setTier(next: LaTier) {
      if (disposed || next === buildTier) return;
      buildTier = next;
      // rebuild the active scene so fragment detail matches the governor tier
      if (activeId) open(activeId);
    },
    click(x: number, y: number) {
      active?.click(x, y, cssW, cssH);
      world?.it.click?.((x / cssW) * 2 - 1, 1 - (y / cssH) * 2);
    },
    setPointer(nx: number, ny: number, inside: boolean) {
      // camera rig reads pointer via scene update — route through a shared field
      pointerState.nx = nx;
      pointerState.ny = ny;
      pointerState.inside = inside;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      turn += 1;
      clear();
      const lose = renderer.getContext().getExtension('WEBGL_lose_context');
      clock.close();
      renderer.dispose();
      lose?.loseContext();
    },
  };

  const pointerState = { nx: 0, ny: 0, inside: false };

  // context-loss handling (§11) — report through status; caller falls back
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    host.status = 'lost';
  });
  canvas.addEventListener('webglcontextrestored', () => {
    // stay on the 2D tier for this session — no flip-flopping
    host.status = 'lost';
  });

  host.status = 'ready';
  return host;
}
