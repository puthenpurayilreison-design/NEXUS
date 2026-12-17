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
}

/** Stable WebGL2 capability probe (cheap, cached per document). */
let probeCache: boolean | null = null;
export function webgl2Available(): boolean {
  if (probeCache !== null) return probeCache;
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2', { failIfMajorPerformanceCaveat: false });
    probeCache = !!gl;
    if (gl) {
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
export async function createNvt3dEngine(canvas: HTMLCanvasElement, tier: LaTier): Promise<Nvt3dHost | null> {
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
      powerPreference: 'low-power', // a small ornament must not wake the big card of a laptop
      failIfMajorPerformanceCaveat: false,
      preserveDrawingBuffer: true, // reliable QA readbacks/screenshots (§16)
    });
  } catch {
    return null;
  }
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
  let buildTier: import('../../laTypes').LaTier = tier;

  let active: import('./common').Nvt3dScene | null = null;
  let activeId: Nvt3dSceneId | null = null;
  let cssW = 2;
  let cssH = 2;
  let dpr = 1;
  let disposed = false;
  let time = 0;
  const host: Nvt3dHost = {
    status: 'loading',
    activeScene: null,
    render(dt: number, t: number, phase: NvtPhaseContext) {
      if (disposed || !active || renderer.getContext().isContextLost()) return;
      time = t;
      active.update(dt, time, phase);
      // r43: the pointer was recorded and never used. Scenes without a camera
      // rig of their own lean towards it, slowly enough to feel like weight.
      if (active.pointer) active.pointer(pointerState.nx, pointerState.ny);
      else {
        const k = Math.min(1, dt * 3);
        const r = active.scene.rotation;
        r.y += (pointerState.nx * 0.2 - r.y) * k;
        r.x += (-pointerState.ny * 0.13 - r.x) * k;
      }
      renderer.render(active.scene, active.camera);
    },
    resize(w: number, h: number, pixelRatio: number) {
      if (disposed) return;
      cssW = Math.max(2, w);
      cssH = Math.max(2, h);
      // backdrop canvas: 1.5× is visually indistinguishable from 2× at stage
      // sizes and roughly halves the fragment work on software rasterizers
      dpr = Math.min(1.5, pixelRatio);
      renderer.setPixelRatio(dpr);
      renderer.setSize(cssW, cssH, false);
      active?.resize(cssW, cssH);
    },
    setScene(sceneId: LaSceneId) {
      if (disposed) return;
      if (!is3dNative(sceneId)) return;
      if (activeId === sceneId && active) return;
      // full disposal of the previous scene's owned resources (§11)
      if (active) {
        active.dispose();
        active = null;
        activeId = null;
      }
      const built = builders[sceneId as Nvt3dSceneId](THREE, buildTier);
      active = built;
      activeId = sceneId as Nvt3dSceneId;
      host.activeScene = activeId;
      built.resize(cssW, cssH);
      renderer.render(built.scene, built.camera);
    },
    applyPhase(_phase: NvtPhaseContext) {
      /* phase context flows through render(); kept for host parity */
    },
    setTier(next: import('../../laTypes').LaTier) {
      if (disposed || next === buildTier) return;
      buildTier = next;
      // rebuild the active scene so fragment detail matches the governor tier
      if (activeId) {
        const id = activeId;
        if (active) {
          active.dispose();
          active = null;
        }
        activeId = null;
        const rebuilt = builders[id](THREE, buildTier);
        active = rebuilt;
        activeId = id;
        rebuilt.resize(cssW, cssH);
      }
    },
    click(x: number, y: number) {
      active?.click(x, y, cssW, cssH);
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
      if (active) {
        active.dispose();
        active = null;
      }
      const lose = renderer.getContext().getExtension('WEBGL_lose_context');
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
