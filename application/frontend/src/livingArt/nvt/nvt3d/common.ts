/**
 * NVT-3D shared helpers (r41) — starfields, sprite textures, disposal and
 * camera-rig math used by every 3D scene. Bounded counts, explicit owners.
 */
import type { NvtPhaseContext } from '../nvtTypes';

export interface Nvt3dScene {
  readonly id: 'jellyfish' | 'sun' | 'moon' | 'planets';
  readonly scene: import('three').Scene;
  readonly camera: import('three').PerspectiveCamera;
  /** per-frame update — uniform/matrix updates only, no allocation */
  update(dt: number, time: number, phase: NvtPhaseContext): void;
  resize(w: number, h: number): void;
  click(x: number, y: number, w: number, h: number): void;
  /** Own reaction to the pointer (-1..1 on both axes). Without it the engine
   *  turns the whole scene a little. */
  pointer?(nx: number, ny: number): void;
  dispose(): void;
}

export type THREE = typeof import('three');

/**
 * Values that follow their target softly. A phase that starts changes what the
 * scene aims at, never what is on the screen at that instant; `kick` is the
 * answer to a click: up quickly, then away.
 */
export function makeEase() {
  const now = new Map<string, number>();
  let kicked = 0;
  let kickShown = 0;
  return {
    to(key: string, target: number, dt: number, rate = 1.1): number {
      const was = now.get(key);
      const v = was === undefined ? target : was + (target - was) * (1 - Math.exp(-rate * dt));
      now.set(key, v);
      return v;
    },
    kick(): void {
      kicked = 1;
    },
    /** 0..1, call once per frame */
    kickNow(dt: number): number {
      kicked *= Math.exp(-1.6 * dt);
      kickShown += (kicked - kickShown) * (1 - Math.exp(-7 * dt));
      return kickShown;
    },
  };
}

/** Bounded starfield Points builder (twinkle via per-point phase attribute). */
export function buildStarfield(
  THREE: THREE,
  count: number,
  radius: number,
  seed: number
): { points: import('three').Points; setDensity(fraction: number): void; dispose(): void } {
  const positions = new Float32Array(count * 3);
  const phases = new Float32Array(count);
  let s = seed >>> 0;
  const rnd = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
  for (let i = 0; i < count; i++) {
    // shell distribution with depth bias toward the back
    const r = radius * (0.72 + rnd() * 0.55);
    const th = rnd() * Math.PI * 2;
    const ph = Math.acos(2 * rnd() - 1);
    positions[i * 3] = r * Math.sin(ph) * Math.cos(th);
    positions[i * 3 + 1] = r * Math.sin(ph) * Math.sin(th) * 0.62;
    positions[i * 3 + 2] = r * Math.cos(ph) - radius * 0.35;
    phases[i] = rnd() * Math.PI * 2;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uTime: { value: 0 }, uOpacity: { value: 1 }, uPixelRatio: { value: 1 } },
    vertexShader: /* glsl */ `
      attribute float aPhase;
      varying float vTwinkle;
      uniform float uTime;
      uniform float uPixelRatio;
      void main() {
        vTwinkle = 0.45 + 0.55 * sin(uTime * (0.6 + fract(aPhase) * 1.4) + aPhase);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = (1.4 + fract(aPhase * 3.7) * 2.6) * uPixelRatio;
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vTwinkle;
      uniform float uOpacity;
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        float a = smoothstep(1.0, 0.1, d) * vTwinkle * uOpacity;
        gl_FragColor = vec4(0.84, 0.9, 1.0, a);
      }
    `,
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  return {
    points,
    setDensity(fraction: number) {
      const n = Math.max(8, Math.floor(count * Math.min(1, Math.max(0, fraction))));
      geo.setDrawRange(0, n);
    },
    dispose() {
      geo.dispose();
      mat.dispose();
    },
  };
}

/** Radial soft-disc sprite texture (canvas-generated, disposed by owner). */
export function softDiscTexture(THREE: THREE, size = 64): import('three').CanvasTexture {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.4, 'rgba(255,255,255,0.45)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  // white disc — colorspace-agnostic; keep raw for ShaderMaterial parity
  return tex;
}

/** Dispose a whole subtree of three objects (geometry/material/texture). */
export function disposeObjectTree(root: import('three').Object3D): void {
  root.traverse((obj) => {
    const mesh = obj as import('three').Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    const mat = (mesh as unknown as { material?: import('three').Material | import('three').Material[] }).material;
    if (mat) {
      const mats = Array.isArray(mat) ? mat : [mat];
      for (const m of mats) {
        const anyMat = m as unknown as Record<string, { value?: unknown; dispose?: () => void }>;
        for (const key of Object.keys(anyMat)) {
          const v = anyMat[key]?.value;
          if (v && typeof (v as import('three').Texture).dispose === 'function' && (v as import('three').Texture).isTexture) {
            (v as import('three').Texture).dispose();
          }
        }
        m.dispose();
      }
    }
  });
}

/**
 * Camera rig — damped drift + pointer parallax, bounded. All subjects sit at
 * the origin with unit-ish radius; the rig keeps them centered at any aspect.
 */
export class CameraRig {
  private px = 0;
  private py = 0;
  private tpx = 0;
  private tpy = 0;
  baseZ = 3.4;

  setPointer(nx: number, ny: number, inside: boolean): void {
    this.tpx = inside ? nx * 0.22 : 0;
    this.tpy = inside ? ny * 0.14 : 0;
  }

  update(camera: import('three').PerspectiveCamera, time: number, dt: number): void {
    const k = 1 - Math.exp(-3.2 * Math.max(0.001, dt));
    this.px += (this.tpx - this.px) * k;
    this.py += (this.tpy - this.py) * k;
    const dx = this.px + Math.sin(time * 0.11) * 0.1;
    const dy = this.py + Math.cos(time * 0.083) * 0.06;
    camera.position.set(dx, dy, this.baseZ + Math.sin(time * 0.05) * 0.08);
    camera.lookAt(0, 0, 0);
  }
}
