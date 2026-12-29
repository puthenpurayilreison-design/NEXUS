/**
 * What every world of Living Art is built with: the contract, the real sky of this moment,
 * ground, falling things, light, and an animal that lives in the scene.
 *
 * A world gets a Kit and gives back a World. It never makes a renderer, a loop or a listener:
 * nvt3dEngine owns those. Everything put in `kit.own()` is freed when the world closes.
 */
import type * as T from 'three';
import type { Animal, CreateAnimalOptions, PlayOptions } from '../../vendor/procedural-animals';
import type { LaTier } from '../laTypes';
import { mulberry32 } from '../laUtils';

export type Three = typeof T;

export interface Frame {
  /** seconds since the last picture, and since the world opened */
  dt: number;
  t: number;
  /** the pointer, -1..1 on both axes (up is +1), already softened */
  px: number;
  py: number;
  inside: boolean;
  /** nobody has moved for a while */
  calm: boolean;
  /** how lively the present phase is, about 0.8 to 1.3 */
  pace: number;
}

export interface World {
  scene: T.Scene;
  camera: T.PerspectiveCamera;
  update(f: Frame): void;
  /** x and y as in Frame */
  click?(x: number, y: number): void;
  resize?(w: number, h: number): void;
  /** most pixels worth drawing at full size, for worlds that cost a lot for each */
  maxPixels?: number;
  /** exposure of the whole picture */
  exposure?: number;
  dispose?(): void;
}

export interface Kit {
  THREE: Three;
  tier: LaTier;
  renderer: T.WebGLRenderer;
  /** true once the world is gone: long builds stop here */
  gone(): boolean;
  /** frees it with the world */
  own<X extends { dispose(): void }>(x: X): X;
  rnd: () => number;
  /** a count for this tier: high = n */
  n(n: number): number;
  /** animations are off: the one picture there will be has everything in its place from the start */
  still: boolean;
  /** draws that picture again, when something came later */
  redraw(): void;
}
export type WorldBuilder = (kit: Kit) => World | Promise<World>;

export const TAU = Math.PI * 2;
export const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));
export const mix = (a: number, b: number, k: number): number => a + (b - a) * k;
export const smooth = (a: number, b: number, x: number): number => {
  const k = clamp01((x - a) / (b - a));
  return k * k * (3 - 2 * k);
};
/** How much of the way to go in dt, so that it looks the same at any frame rate. */
export const follow = (rate: number, dt: number): number => 1 - Math.exp(-rate * dt);

export function makeKit(THREE: Three, renderer: T.WebGLRenderer, tier: LaTier, seed: number, still = false, redraw: () => void = () => undefined): Kit & { close(): void } {
  const owned: { dispose(): void }[] = [];
  let over = false;
  const share = tier === 'high' ? 1 : tier === 'medium' ? 0.6 : 0.32;
  return {
    THREE,
    tier,
    renderer,
    still,
    redraw,
    gone: () => over,
    own(x) {
      if (over) x.dispose();
      else owned.push(x);
      return x;
    },
    rnd: mulberry32(seed),
    n: (n) => Math.max(1, Math.round(n * share)),
    close() {
      over = true;
      for (const x of owned) x.dispose();
      owned.length = 0;
    },
  };
}

/* -------------------------------------------------------------------- noise */

const hash2 = (x: number, y: number): number => {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
};
export function noise2(x: number, y: number): number {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  return mix(mix(hash2(xi, yi), hash2(xi + 1, yi), u), mix(hash2(xi, yi + 1), hash2(xi + 1, yi + 1), u), v);
}
export function fbm(x: number, y: number, oct = 4): number {
  let a = 0.5, s = 0, f = 1;
  for (let i = 0; i < oct; i += 1) {
    s += a * noise2(x * f, y * f);
    f *= 2.03;
    a *= 0.5;
  }
  return s;
}

/* ------------------------------------------------------- the sky of this moment */

export interface Now {
  /** height of the sun, -1 (deep night) to 1 (noon) */
  sun: number;
  /** 0..1 each, together the light of this hour */
  night: number;
  dusk: number;
  day: number;
  /** 0 new, 0.5 full, 1 new again */
  moon: number;
}

/**
 * The hour of this computer as light. No place is asked or guessed: the sun is that of 45
 * degrees north (or south, where the clock says so) at the local hour, right within some minutes.
 */
export function skyNow(date = new Date()): Now {
  const start = Date.UTC(date.getFullYear(), 0, 0);
  const doy = (Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) - start) / 864e5;
  // Summer time moves the clock, not the sun.
  const jan = new Date(date.getFullYear(), 0, 1).getTimezoneOffset();
  const jul = new Date(date.getFullYear(), 6, 1).getTimezoneOffset();
  const saving = (Math.max(jan, jul) - date.getTimezoneOffset()) / 60;
  const south = jan < jul;
  const hour = date.getHours() + date.getMinutes() / 60 - saving;
  const decl = -0.4091 * Math.cos((TAU * (doy + 10)) / 365.25);
  const lat = (south ? -45 : 45) * (Math.PI / 180);
  const alt = Math.asin(Math.sin(lat) * Math.sin(decl) + Math.cos(lat) * Math.cos(decl) * Math.cos(((hour - 12) * Math.PI) / 12));
  const deg = (alt * 180) / Math.PI;
  const night = 1 - smooth(-12, -2, deg);
  const day = smooth(2, 14, deg);
  const synodic = 29.530588853;
  const age = (((date.getTime() / 864e5 - 10962.7597) % synodic) + synodic) % synodic; // new moon of 6 January 2000
  return { sun: Math.sin(alt), night, day, dusk: clamp01(1 - night - day), moon: age / synodic };
}

export interface Sky {
  mesh: T.Mesh;
  /** where the big light comes from (moon at night, sun by day) */
  light: T.DirectionalLight;
  fill: T.HemisphereLight;
  now: Now;
  update(f: Frame): void;
}

interface SkyColors {
  top: string;
  low: string;
}
export interface SkyLook {
  night?: SkyColors;
  dusk?: SkyColors;
  day?: SkyColors;
  /** direction of the moon / sun in the picture */
  at?: [number, number, number];
  /** size of the disc, 1 is about 3 degrees */
  disc?: number;
  aurora?: number;
  /** holds the scene at one hour, for places where the outside does not count */
  hold?: Now;
  fog?: [number, number];
}

const DOME_V = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = position;
    vec4 p = projectionMatrix * mat4(mat3(modelViewMatrix)) * vec4(position, 1.0);
    gl_Position = p.xyww;
  }`;

const DOME_F = /* glsl */ `
  varying vec3 vDir;
  uniform vec3 uTop, uLow, uDiscDir, uDiscColor;
  uniform float uTime, uStars, uAurora, uDisc, uMoon, uIsMoon, uHalo;
  float h(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float n(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }
  float fb(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * n(p); p = p * 2.03 + 7.1; a *= 0.5; } return s; }
  void main() {
    vec3 d = normalize(vDir);
    float up = clamp(d.y, 0.0, 1.0);
    vec3 col = mix(uLow, uTop, pow(up, 0.55));
    // stars: one per cell of a cube face, twinkling a little
    vec3 a = abs(d);
    vec2 uv = a.x > a.y && a.x > a.z ? d.yz / a.x : a.y > a.z ? d.xz / a.y : d.xy / a.z;
    vec2 g = uv * 46.0; vec2 c = floor(g); float r = h(c + 3.1);
    vec2 o = vec2(h(c + 11.0), h(c + 27.0)) * 0.7 + 0.15;
    float st = smoothstep(0.075 * (0.4 + r), 0.0, length(fract(g) - o)) * step(0.62, r);
    float tw = 0.7 + 0.3 * sin(uTime * (0.8 + r * 2.0) + r * 40.0);
    col += st * tw * uStars * smoothstep(-0.02, 0.35, d.y) * mix(vec3(0.75, 0.85, 1.0), vec3(1.0, 0.86, 0.7), h(c + 5.0)) * 1.5;
    // aurora: curtains hanging from a wavy line
    vec2 q = d.xz / (max(d.y, 0.0) + 0.28);
    // Only where the curtains can hang: elsewhere they are too faint to be seen.
    if (uAurora > 0.01 && d.y > 0.02 && q.y < 0.35 && q.y > -4.4) {
      float w = fb(vec2(q.x * 1.3 + uTime * 0.02, q.y * 0.5)) * 1.6;
      float off = (q.y + 1.5 + w * 0.8) * 1.5; // not pow(x, 2.0): below zero that is no number on a real card
      float band = exp(-off * off);
      if (band > 0.004) {
      float rays = 0.45 + 0.75 * fb(vec2(q.x * 9.0 + w * 3.0 + uTime * 0.09, uTime * 0.05));
      vec3 au = mix(vec3(0.05, 0.85, 0.45), vec3(0.35, 0.2, 0.9), smoothstep(0.25, 0.8, d.y + w * 0.12));
      col += au * band * rays * uAurora * smoothstep(0.02, 0.22, d.y) * 0.75; }
    }
    // the disc: the sun plain, the moon with its seas and its real phase
    float ang = acos(clamp(dot(d, uDiscDir), -1.0, 1.0));
    float R = 0.052 * uDisc;
    vec3 rt = normalize(cross(uDiscDir, vec3(0.0, 1.0, 0.0))); vec3 ut = cross(rt, uDiscDir);
    vec2 m = vec2(dot(d, rt), dot(d, ut)) / sin(R);
    float inD = smoothstep(1.0, 0.965, length(m));
    vec3 disc = uDiscColor;
    float lit = 1.0;
    if (uIsMoon > 0.5 && inD > 0.0) {
      float z = sqrt(max(0.0, 1.0 - dot(m, m)));
      float ph = uMoon * 6.28318;
      vec3 sd = vec3(sin(ph), 0.0, -cos(ph));
      lit = smoothstep(-0.06, 0.16, dot(vec3(m, z), sd));
      float seas = smoothstep(0.42, 0.66, fb(m * 1.7 + 4.0));
      float pits = fb(m * 7.0 + 1.7);
      disc *= (1.0 - seas * 0.42) * (0.78 + 0.4 * pits) * (0.55 + 0.45 * z);
    }
    col = mix(col, disc * max(lit, 0.035), inD * step(0.0, dot(d, uDiscDir)));
    float share = uIsMoon > 0.5 ? 0.18 + 0.82 * (0.5 - 0.5 * cos(uMoon * 6.28318)) : 1.0;
    col += uDiscColor * uHalo * share * (0.16 * exp(-ang * 9.0) + 0.05 * exp(-ang * 2.6)) * (1.0 - inD);
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

const NIGHT: SkyColors = { top: '#070d1f', low: '#24385e' };
const DUSK: SkyColors = { top: '#2a3a6b', low: '#f0895a' };
const DAY: SkyColors = { top: '#3f7fc4', low: '#c5dcee' };

/** The dome, the moon or the sun in it, the light that comes from there, and the fog that joins ground and sky. */
export function makeSky(kit: Kit, scene: T.Scene, look: SkyLook = {}): Sky {
  const { THREE } = kit;
  const now = look.hold ?? skyNow();
  const blend = (k: 'top' | 'low'): T.Color => {
    const c = new THREE.Color(0);
    for (const [w, p, d] of [[now.night, look.night, NIGHT], [now.dusk, look.dusk, DUSK], [now.day, look.day, DAY]] as const) {
      const x = new THREE.Color((p ?? d)[k]);
      c.r += x.r * w;
      c.g += x.g * w;
      c.b += x.b * w;
    }
    return c;
  };
  const top = blend('top'), low = blend('low');
  const moonUp = now.sun < -0.02;
  const at = new THREE.Vector3(...(look.at ?? [0.35, 0.32, -1])).normalize();
  const color = new THREE.Color(moonUp ? '#dfe8ff' : now.day > 0.5 ? '#fff3dc' : '#ffb074');
  const mat = kit.own(
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: true,
      vertexShader: DOME_V,
      fragmentShader: DOME_F,
      uniforms: {
        uTop: { value: top }, uLow: { value: low }, uDiscDir: { value: at }, uDiscColor: { value: color.clone().multiplyScalar(moonUp ? 1.5 : 5) },
        uTime: { value: 0 }, uStars: { value: now.night }, uAurora: { value: (look.aurora ?? 0) * now.night }, uDisc: { value: look.disc ?? 1 },
        uMoon: { value: now.moon }, uIsMoon: { value: moonUp ? 1 : 0 }, uHalo: { value: moonUp ? 1 : 0.9 },
      },
    })
  );
  const mesh = new THREE.Mesh(kit.own(new THREE.SphereGeometry(1, 32, 20)), mat);
  mesh.frustumCulled = false;
  // Drawn after all that is solid: what stands in front of it costs nothing.
  mesh.renderOrder = 10;
  scene.add(mesh);
  const light = new THREE.DirectionalLight(moonUp ? '#b9ccff' : color, moonUp ? 2.1 : mix(2.4, 3.4, now.day));
  light.position.copy(at).multiplyScalar(20);
  scene.add(light, light.target);
  const fill = new THREE.HemisphereLight(top.clone().lerp(low, 0.45).multiplyScalar(moonUp ? 2.6 : 1.4), low.clone().multiplyScalar(0.6), moonUp ? 2.2 : 1.7);
  scene.add(fill);
  if (look.fog) scene.fog = new THREE.Fog(low.clone(), look.fog[0], look.fog[1]);
  return {
    mesh,
    light,
    fill,
    now,
    update(f) {
      mat.uniforms.uTime.value = f.t;
    },
  };
}

/**
 * Soft shadows under the main light, around the middle of the scene. They are drawn again only
 * when the scene says so (every second picture is enough: nobody sees a shadow 16 ms late), so
 * call what comes back once for each picture; `now` for something fast.
 */
export function castShadows(kit: Kit, light: T.DirectionalLight, reach = 3): (now?: boolean) => void {
  if (kit.tier === 'low') return () => undefined;
  light.castShadow = true;
  const s = light.shadow;
  s.mapSize.setScalar(1024);
  s.autoUpdate = false;
  s.needsUpdate = true;
  s.camera.left = s.camera.bottom = -reach;
  s.camera.right = s.camera.top = reach;
  s.camera.near = 1;
  s.camera.far = 50;
  s.bias = -0.0006;
  s.normalBias = 0.02;
  s.radius = 4;
  kit.own({ dispose: () => s.dispose() });
  let turn = 0;
  return (now) => {
    turn += 1;
    if (now || turn % 2 === 0) s.needsUpdate = true;
  };
}

/* ------------------------------------------------------------------- ground */

/** A ground of `size` metres that follows `height`, finer near the middle. */
export function makeGround(kit: Kit, height: (x: number, z: number) => number, size: number, seg: number, paint?: (x: number, z: number, y: number, c: T.Color) => void): T.BufferGeometry {
  const { THREE } = kit;
  const n = kit.tier === 'low' ? Math.round(seg * 0.6) : seg;
  const g = kit.own(new THREE.PlaneGeometry(2, 2, n, n));
  g.rotateX(-Math.PI / 2);
  const p = g.attributes.position as T.BufferAttribute;
  const col = paint ? new Float32Array(p.count * 3) : null;
  const c = new THREE.Color();
  for (let i = 0; i < p.count; i += 1) {
    const u = p.getX(i), v = p.getZ(i);
    const x = Math.sign(u) * Math.abs(u) ** 1.9 * size * 0.5;
    const z = Math.sign(v) * Math.abs(v) ** 1.9 * size * 0.5;
    const y = height(x, z);
    p.setXYZ(i, x, y, z);
    if (col && paint) {
      paint(x, z, y, c);
      col[i * 3] = c.r;
      col[i * 3 + 1] = c.g;
      col[i * 3 + 2] = c.b;
    }
  }
  if (col) g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

/* ------------------------------------------------------------ falling, drifting */

export interface Drift {
  points: T.Points;
  update(f: Frame): void;
  /** a push, in metres a second */
  gust(x: number, z: number): void;
}

/** Snow, dust, petals, ash: soft points in a box around the middle, carried by a wind. */
export function makeDrift(kit: Kit, o: { count: number; box: [number, number, number]; fall: number; size: number; color: string; opacity?: number; sway?: number; glow?: boolean; center?: [number, number, number] }): Drift {
  const { THREE } = kit;
  const n = kit.n(o.count);
  const seed = new Float32Array(n * 3);
  const k = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    seed[i * 3] = kit.rnd();
    seed[i * 3 + 1] = kit.rnd();
    seed[i * 3 + 2] = kit.rnd();
    k[i] = kit.rnd();
  }
  const g = kit.own(new THREE.BufferGeometry());
  g.setAttribute('position', new THREE.BufferAttribute(seed, 3));
  g.setAttribute('aK', new THREE.BufferAttribute(k, 1));
  const m = kit.own(
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: o.glow ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: {
        uShift: { value: new THREE.Vector3() }, uBox: { value: new THREE.Vector3(...o.box) }, uAt: { value: new THREE.Vector3(...(o.center ?? [0, 0, 0])) }, uTime: { value: 0 },
        uSize: { value: o.size }, uSway: { value: o.sway ?? 0.2 }, uColor: { value: new THREE.Color(o.color) }, uOpacity: { value: o.opacity ?? 0.9 }, uH: { value: 300 }, uGlow: { value: o.glow ? 1 : 0 },
      },
      vertexShader: /* glsl */ `
        attribute float aK; varying float vA;
        uniform vec3 uShift, uBox, uAt; uniform float uTime, uSize, uSway, uH, uGlow;
        void main() {
          vec3 p = fract(position + uShift * (0.75 + aK * 0.5) / uBox);
          float edge = min(min(p.y, 1.0 - p.y) * 8.0, 1.0);
          vec3 w = (p - 0.5) * uBox + uAt;
          w.x += sin(uTime * (0.6 + aK) + aK * 40.0) * uSway;
          w.z += cos(uTime * (0.5 + aK) + aK * 23.0) * uSway;
          vec4 mv = modelViewMatrix * vec4(w, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = clamp(uSize * (0.5 + aK) * uH / max(0.1, -mv.z), 1.0, 40.0);
          vA = clamp(edge, 0.0, 1.0) * smoothstep(0.15, 0.7, -mv.z) * mix(1.0, 0.45 + 0.55 * sin(uTime * (1.0 + aK * 2.0) + aK * 60.0), uGlow);
        }`,
      fragmentShader: /* glsl */ `
        varying float vA; uniform vec3 uColor; uniform float uOpacity;
        void main() {
          float d = length(gl_PointCoord - 0.5) * 2.0;
          float a = smoothstep(1.0, 0.15, d) * vA * uOpacity;
          if (a < 0.004) discard;
          gl_FragColor = vec4(uColor, a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    })
  );
  const points = new THREE.Points(g, m);
  points.frustumCulled = false;
  const wind = { x: 0, z: 0, gx: 0, gz: 0 };
  const shift = m.uniforms.uShift.value as T.Vector3;
  const buf = new THREE.Vector2();
  return {
    points,
    gust(x, z) {
      wind.gx += x;
      wind.gz += z;
    },
    update(f) {
      const a = follow(1.6, f.dt);
      wind.x += ((f.inside ? f.px * 1.1 : 0.15) - wind.x) * a;
      wind.gx *= Math.exp(-1.2 * f.dt);
      wind.gz *= Math.exp(-1.2 * f.dt);
      shift.x += (wind.x + wind.gx) * f.dt;
      shift.z += (wind.z + wind.gz) * f.dt;
      shift.y -= o.fall * f.dt * f.pace;
      m.uniforms.uTime.value = f.t;
      kit.renderer.getDrawingBufferSize(buf);
      m.uniforms.uH.value = buf.y;
    },
  };
}

/** Light of a photo studio, for metal and glass. */
export async function studioLight(kit: Kit, scene: T.Scene, strength = 1): Promise<void> {
  const { RoomEnvironment } = await import('three/addons/environments/RoomEnvironment.js');
  if (kit.gone()) return;
  const gen = new kit.THREE.PMREMGenerator(kit.renderer);
  const room = new RoomEnvironment();
  const env = kit.own(gen.fromScene(room, 0.03));
  scene.environment = env.texture;
  scene.environmentIntensity = strength;
  gen.dispose();
}

/**
 * Everything in `group` that never moves by itself becomes one body for each material: a ship of
 * two hundred pieces is drawn in ten strokes. Things in `keep` stay what they are.
 */
export async function weld(kit: Kit, group: T.Object3D, keep: T.Object3D[] = []): Promise<void> {
  const { THREE } = kit;
  const { mergeGeometries } = await import('three/addons/utils/BufferGeometryUtils.js');
  if (kit.gone()) return;
  group.updateMatrixWorld(true);
  const home = group.matrixWorld.clone().invert();
  const byMat = new Map<T.Material, { g: T.BufferGeometry[]; m: T.Mesh[] }>();
  const look = (o: T.Object3D): void => {
    if (keep.includes(o)) return;
    const m = o as T.Mesh;
    if (m.isMesh && !(m as unknown as T.InstancedMesh).isInstancedMesh && !Array.isArray(m.material)) {
      const e = byMat.get(m.material) ?? { g: [], m: [] };
      const src = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
      for (const k of Object.keys(src.attributes)) if (!['position', 'normal', 'uv'].includes(k)) src.deleteAttribute(k);
      if (!src.attributes.uv) src.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(src.attributes.position.count * 2), 2));
      e.g.push(src.applyMatrix4(new THREE.Matrix4().multiplyMatrices(home, m.matrixWorld)));
      e.m.push(m);
      byMat.set(m.material, e);
    }
    o.children.forEach(look);
  };
  look(group);
  for (const [mat, { g, m }] of byMat) {
    const one = m.length > 1 ? mergeGeometries(g) : null;
    g.forEach((x) => x.dispose());
    if (!one) continue;
    const mesh = new THREE.Mesh(kit.own(one), mat);
    mesh.castShadow = m.some((x) => x.castShadow);
    mesh.receiveShadow = m.some((x) => x.receiveShadow);
    m.forEach((x) => {
      // A piece that carries something that moves only loses its own body.
      if (x.children.length) x.geometry = new THREE.BufferGeometry();
      else x.removeFromParent();
    });
    group.add(mesh);
  }
}

/** Ripples that repeat without a seam: slope in red and green, height in blue. One picture instead of thousands of sums. */
export function rippleMap(kit: Kit, size = 256): T.DataTexture {
  const { THREE } = kit;
  const cells = [6, 13, 27, 54], amp = [0.5, 0.27, 0.15, 0.08];
  const grid = cells.map((c) => Float32Array.from({ length: c * c }, () => kit.rnd()));
  const height = (x: number, y: number): number => {
    let s = 0;
    for (let k = 0; k < cells.length; k += 1) {
      const c = cells[k], u = (x / size) * c, v = (y / size) * c, i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j;
      const at = (p: number, q: number) => grid[k][((p + c) % c) + ((q + c) % c) * c];
      const f = a * a * (3 - 2 * a), g = b * b * (3 - 2 * b);
      s += amp[k] * mix(mix(at(i, j), at(i + 1, j), f), mix(at(i, j + 1), at(i + 1, j + 1), f), g);
    }
    return s;
  };
  const h = new Float32Array(size * size), d = new Uint8Array(size * size * 4);
  for (let y = 0, i = 0; y < size; y += 1) for (let x = 0; x < size; x += 1, i += 1) h[i] = height(x, y);
  for (let y = 0, i = 0; y < size; y += 1)
    for (let x = 0; x < size; x += 1, i += 1) {
      const dx = h[y * size + ((x + 1) % size)] - h[y * size + ((x + size - 1) % size)], dy = h[((y + 1) % size) * size + x] - h[((y + size - 1) % size) * size + x];
      d.set([128 - dx * 1400, 128 - dy * 1400, clamp01(h[i]) * 255, 255], i * 4);
    }
  const t = kit.own(new THREE.DataTexture(d, size, size));
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

/* ------------------------------------------------------------------ animals */

function coat(a: Animal, layers: number): void {
  const r = (a as unknown as { render?: { quality: { shells: number }; setCoverings(on: boolean): void } }).render;
  if (!r || r.quality.shells <= 0) return;
  r.quality = { ...r.quality, shells: layers };
  r.setCoverings(true);
}

export interface Resident {
  animal: Animal | null;
  /** resolves when it is there */
  ready: Promise<Animal | null>;
  update(f: Frame): void;
  play(name: string, o?: PlayOptions): void;
  /** a habit of the species that is asked for, not played: 'howl' */
  ask(habit: string): void;
}

/**
 * An animal that lives in the scene. It is built in the background while the place is already
 * on the screen, then walks in. It looks at the pointer, and at times elsewhere; when nobody
 * has touched anything for a while it lies down and sleeps, and wakes at the first movement.
 */
export function makeResident(
  kit: Kit,
  scene: T.Scene,
  species: string,
  o: CreateAnimalOptions & {
    /** where it comes from and where it stays */
    from?: [number, number];
    home?: [number, number];
    heading?: number;
    /** height of the plane where the pointer is, in metres, and its distance toward the camera */
    eye?: number;
    near?: number;
    sleeps?: boolean;
    pace?: number;
    onReady?: (a: Animal) => void;
  }
): Resident {
  const { THREE } = kit;
  const ground = o.ground ?? (() => 0);
  const home = new THREE.Vector3(o.home?.[0] ?? 0, 0, o.home?.[1] ?? 0);
  /** Where nothing moves it cannot walk in: it is already there. */
  const walks = o.from !== undefined && !kit.still;
  const from = walks && o.from ? new THREE.Vector3(o.from[0], 0, o.from[1]) : home.clone();
  const look = new THREE.Vector3(0, o.eye ?? 0.9, 3);
  const want = look.clone();
  let arrived = !walks;
  let glance = 4;
  let rest = 0;
  let asleep = false;
  let busy = 0;
  const me: Resident = {
    animal: null,
    ready: import('../../vendor/procedural-animals')
      .then(({ createAnimal, clearBuildCache }) => {
        kit.own({ dispose: clearBuildCache });
        const make = (more: CreateAnimalOptions = {}): Promise<Animal> => createAnimal(species, { quality: kit.tier === 'low' ? 'crowd' : 'low', ...o, position: from.clone().setY(ground(from.x, from.z)), heading: walks ? Math.atan2(home.x - from.x, home.z - from.z) : (o.heading ?? 0), ...more });
        // Built by workers; where those do not start, here, more slowly.
        return make().catch(() => make({ worker: false }));
      })
      .then((a) => {
        if (kit.gone()) {
          a.dispose();
          return null;
        }
        kit.own(a);
        me.animal = a;
        // The coat: enough layers to look like fur at this size, no more. Each draws the whole animal again.
        coat(a, kit.tier === 'high' ? 11 : 7);
        a.lookAt(look);
        scene.add(a.object);
        if (walks) {
          a.moveTo(home, { speed: o.pace ?? Object.values(a.gears).sort((x, y) => x - y)[0] });
        }
        o.onReady?.(a);
        // Where nothing moves it finds its feet before it is seen.
        if (kit.still) for (let i = 0; i < 45; i += 1) a.update(1 / 30);
        kit.redraw();
        return a;
      }),
    play(name, opt) {
      const a = me.animal;
      if (!a) return;
      asleep = false;
      rest = 0;
      busy += 1;
      void a.play(name, opt).finally(() => {
        busy -= 1;
      });
    },
    ask(habit) {
      const a = me.animal;
      if (!a) return;
      if (asleep) void a.play('stand');
      asleep = false;
      rest = 0;
      (a as unknown as { motion: { input: Record<string, unknown> } }).motion.input[habit] = true;
    },
    update(f) {
      const a = me.animal;
      if (!a) return;
      if (!arrived && Math.hypot(a.position.x - home.x, a.position.z - home.z) < 0.35 && a.speed < 0.15) {
        arrived = true;
        a.move({ speed: 0, heading: o.heading });
      }
      const eye = o.eye ?? 0.9;
      if (f.inside) want.set(f.px * 2.4, eye + f.py * 1.1, o.near ?? 3);
      else {
        glance -= f.dt;
        if (glance <= 0) {
          glance = 3 + kit.rnd() * 6;
          // Only as far aside as the neck goes: beyond that the whole animal would turn away from us.
          const side = (o.heading ?? 0) + (kit.rnd() - 0.5) * 1.5;
          want.set(a.position.x + Math.sin(side) * 3, eye + (kit.rnd() - 0.4) * 1.1, a.position.z + Math.cos(side) * 3);
        }
      }
      look.lerp(want, follow(f.inside ? 5 : 1.6, f.dt));
      if (o.sleeps !== false && arrived && !busy) {
        rest = f.calm && !f.inside ? rest + f.dt : 0;
        if (!asleep && rest > 20) {
          asleep = true;
          void a.play('sleep');
        } else if (asleep && !f.calm) {
          asleep = false;
          void a.play('stand');
        }
      }
      a.update(Math.min(0.1, f.dt * (asleep ? 0.8 : f.pace)));
    },
  };
  me.ready.catch((e) => console.warn('Living Art: the animal could not come', species, e));
  return me;
}
