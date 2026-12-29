/**
 * Voyage: a small sailing ship on its way to an island. The island is as near as the day is: at
 * the start of the wait a shape in the haze, at the end the ship lies in front of it and there
 * are fireworks. Sea, ship and island are made here; the sky is that of this hour.
 */
import type * as T from 'three';
import { castShadows, clamp01, fbm, follow, makeSky, mix, noise2, rippleMap, skyNow, smooth, TAU, weld } from '../livingArt/worlds/kit';
import type { ToolBuilder, WaitData } from './list';

/** direction, length, steepness: the same waves in the shader and under the keel */
const WAVES: [number, number, number, number][] = [[0.9, 0.43, 11, 0.13], [0.55, -0.83, 6.3, 0.11], [-0.3, 0.95, 3.7, 0.09], [0.98, -0.2, 2.1, 0.06]];
function sea(x: number, z: number, t: number): number {
  let y = 0;
  for (const [dx, dz, len, st] of WAVES) {
    const k = TAU / len;
    y += (st / k) * Math.sin(k * (dx * x + dz * z) - Math.sqrt(9.8 * k) * 0.62 * t);
  }
  return y;
}

const voyage: ToolBuilder<WaitData> = async (kit, first) => {
  const { THREE } = kit;
  const { RoundedBoxGeometry } = await import('three/addons/geometries/RoundedBoxGeometry.js');
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(33, 1, 0.1, 400);
  const now0 = skyNow();
  const sky = makeSky(kit, scene, { at: [0.62, 0.2, -1], disc: now0.night > 0.5 ? 1.1 : 0.62, night: { top: '#081230', low: '#2b4a74' }, dusk: { top: '#33406f', low: '#f39a68' }, day: { top: '#0f58b8', low: '#7fc0e8' }, fog: [30, 120] });
  const { now } = sky;
  sky.light.position.set(8, 9, -4);
  const front = new THREE.DirectionalLight(now.night > 0.5 ? '#a9c2ff' : '#fff1de', now.night > 0.5 ? 1.5 : 1.5);
  front.position.set(-9, 8, 10);
  scene.add(front);
  castShadows(kit, front, 5);
  const skyMat = sky.mesh.material as T.ShaderMaterial;
  const low = skyMat.uniforms.uLow.value as T.Color, top = skyMat.uniforms.uTop.value as T.Color;

  /* ---- the sea ---- */
  const water = new THREE.PlaneGeometry(2, 2, kit.tier === 'low' ? 80 : 124, kit.tier === 'low' ? 80 : 124);
  water.rotateX(-Math.PI / 2);
  {
    // Fine around the ship, wide toward the horizon.
    const p = water.attributes.position as T.BufferAttribute;
    for (let i = 0; i < p.count; i += 1) p.setXYZ(i, Math.sign(p.getX(i)) * Math.abs(p.getX(i)) ** 2.6 * 190, 0, Math.sign(p.getZ(i)) * Math.abs(p.getZ(i)) ** 2.6 * 190);
  }
  kit.own(water);
  const waterMat = kit.own(new THREE.ShaderMaterial({
    uniforms: {
      uT: { value: 0 }, uLow: { value: low }, uTop: { value: top }, uSun: { value: (skyMat.uniforms.uDiscDir.value as T.Vector3).clone() }, uSunC: { value: new THREE.Color(now.night > 0.5 ? '#cfdcff' : now.day > 0.5 ? '#fff0cf' : '#ffb27a') },
      uDeep: { value: new THREE.Color('#04283f').lerp(new THREE.Color('#0b5c80'), now.day).lerp(new THREE.Color('#06182f'), now.night * 0.8) },
      uNear: { value: new THREE.Color('#1d8f9c').lerp(new THREE.Color('#12405f'), now.night) }, uShip: { value: new THREE.Vector2(0, 0) }, uIsle: { value: new THREE.Vector3(0, 0, 7) }, uRip: { value: rippleMap(kit) },
    },
    vertexShader: /* glsl */ `
      uniform float uT; varying vec3 vW; varying vec3 vN; varying float vUp;
      void wave(vec2 d, float len, float st, vec2 p, float fade, inout vec3 o, inout vec3 tx, inout vec3 tz) {
        float k = 6.28318 / len, a = st / k * fade, f = k * dot(d, p) - sqrt(9.8 * k) * 0.62 * uT, s = sin(f), c = cos(f);
        o += vec3(d.x * a * c * 0.7, a * s, d.y * a * c * 0.7);
        tx += vec3(0.0, d.x * st * fade * c, 0.0); tz += vec3(0.0, d.y * st * fade * c, 0.0);
      }
      void main() {
        vec2 p = position.xz; float fade = 1.0 / (1.0 + dot(p, p) * 0.0009); vec3 o = vec3(p.x, 0.0, p.y), tx = vec3(1.0, 0.0, 0.0), tz = vec3(0.0, 0.0, 1.0);
        ${WAVES.map(([x, z, l, s]) => `wave(vec2(${x.toFixed(2)}, ${z.toFixed(2)}), ${l.toFixed(2)}, ${s.toFixed(3)}, p, fade, o, tx, tz);`).join('\n        ')}
        vUp = o.y; vN = normalize(cross(tz, tx)); vW = o; gl_Position = projectionMatrix * modelViewMatrix * vec4(o, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uT; uniform vec3 uLow, uTop, uSun, uSunC, uDeep, uNear, uIsle; uniform vec2 uShip; uniform sampler2D uRip; varying vec3 vW; varying vec3 vN; varying float vUp;
      void main() {
        vec3 V = normalize(cameraPosition - vW); float dist = length(cameraPosition - vW), fine = exp(-dist * 0.035);
        vec2 q = vW.xz;
        // small ripples from a picture: two layers that slide over each other
        vec3 r1 = texture2D(uRip, q * 0.105 + uT * vec2(0.021, 0.013)).rgb, r2 = texture2D(uRip, q * 0.243 - uT * vec2(0.024, 0.037)).rgb;
        vec2 slope = (r1.xy - 0.5) * 1.5 + (r2.xy - 0.5) * 0.9;
        vec3 N = normalize(vN + vec3(slope.x, 0.0, slope.y) * (0.16 + 0.84 * fine));
        float fr = 0.03 + 0.97 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
        vec3 R = reflect(-V, N); R.y = abs(R.y);
        vec3 sky = mix(uLow, uTop, pow(clamp(R.y, 0.0, 1.0), 0.55));
        vec3 body = mix(uDeep, uNear, clamp(vUp * 1.5 + 0.28, 0.0, 1.0) * 0.55);
        vec3 col = mix(body, sky, clamp(fr, 0.0, 1.0));
        float sun = pow(max(dot(R, normalize(uSun)), 0.0), 190.0);
        col += uSunC * sun * 2.6 + uSunC * pow(max(dot(R, normalize(uSun)), 0.0), 14.0) * 0.1;
        // foam: on the crests, along the hull, behind the ship, on the beach
        float bub = clamp((r2.b - 0.5) * 2.2 + 0.5, 0.0, 1.0) * 0.55 + clamp((texture2D(uRip, q * 0.41 + uT * 0.02).b - 0.5) * 2.4 + 0.5, 0.0, 1.0) * 0.45;
        float foam = smoothstep(0.27, 0.46, vUp) * smoothstep(0.52, 0.75, bub) * fine * 0.7;
        vec2 s = q - uShip; float side = abs(s.y) - 0.42 - max(-s.x, 0.0) * 0.17;
        float wake = s.x < 1.9 ? smoothstep(0.5, 0.0, abs(side)) * exp(min(s.x, 0.0) * 0.2) * step(-1.7, 1.9 - s.x) : 0.0;
        float churn = s.x < -1.5 ? smoothstep(0.5, 0.05, abs(s.y)) * exp((s.x + 1.5) * 0.26) : 0.0;
        foam += clamp(wake * 0.95 + churn, 0.0, 1.0) * smoothstep(0.34, 0.68, bub);
        float isle = length((q - uIsle.xy) * vec2(1.0, 1.25)) - uIsle.z; foam += smoothstep(1.1, 0.0, abs(isle - 0.35 * sin(uT * 0.7 + q.x))) * smoothstep(0.3, 0.6, bub) * 0.8;
        vec3 white = mix(vec3(0.95), uLow * 1.6, 0.35) * (0.35 + 0.65 * clamp(dot(uTop + uLow, vec3(0.5)), 0.0, 1.0));
        col = mix(col, white, clamp(foam, 0.0, 0.92));
        col = mix(col, uLow, smoothstep(22.0, 130.0, dist));
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  }));
  const seaMesh = new THREE.Mesh(water, waterMat);
  seaMesh.frustumCulled = false;
  scene.add(seaMesh);

  /* ---- the ship ---- */
  const paint = (w: number, h: number, f: (g: CanvasRenderingContext2D) => void): T.CanvasTexture => {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    f(c.getContext('2d')!);
    const x = kit.own(new THREE.CanvasTexture(c));
    x.colorSpace = THREE.SRGBColorSpace;
    x.anisotropy = 4;
    return x;
  };
  const planks = (base: string, dark: string, rows: number): T.CanvasTexture => {
    const t = paint(512, 256, (g) => {
      g.fillStyle = base;
      g.fillRect(0, 0, 512, 256);
      for (let r = 0; r < rows; r += 1) {
        const y = (r * 256) / rows;
        g.fillStyle = `rgba(${r % 2 ? '255,214,160' : '30,12,4'},${0.05 + kit.rnd() * 0.1})`;
        g.fillRect(0, y, 512, 256 / rows);
        g.strokeStyle = 'rgba(40,18,6,0.11)';
        for (let i = 0; i < 9; i += 1) {
          const yy = y + (kit.rnd() * 256) / rows;
          g.beginPath();
          g.moveTo(0, yy);
          g.bezierCurveTo(170, yy + kit.rnd() * 5 - 2.5, 340, yy + kit.rnd() * 5 - 2.5, 512, yy);
          g.stroke();
        }
        g.fillStyle = dark;
        g.fillRect(0, y, 512, 2.2);
        for (let i = 0; i < 3; i += 1) g.fillRect(kit.rnd() * 512, y, 2, 256 / rows);
      }
    });
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    return t;
  };
  const wood = kit.own(new THREE.MeshStandardMaterial({ map: planks('#a8622f', 'rgba(38,16,6,0.65)', 9), roughness: 0.62, side: THREE.DoubleSide }));
  const deckM = kit.own(new THREE.MeshStandardMaterial({ map: planks('#d6a467', 'rgba(70,36,14,0.55)', 12), roughness: 0.75 }));
  const trim = kit.own(new THREE.MeshStandardMaterial({ color: '#12616a', roughness: 0.42 }));
  const mastM = kit.own(new THREE.MeshStandardMaterial({ color: '#8a5229', roughness: 0.6 }));
  const brass = kit.own(new THREE.MeshStandardMaterial({ color: '#e6b04c', metalness: 0.75, roughness: 0.32, emissive: '#5a3808', emissiveIntensity: 0.35 }));
  const lit = kit.own(new THREE.MeshStandardMaterial({ color: '#ffd98a', emissive: '#ffb347', emissiveIntensity: 0.5 + now.night * 2.6 + now.dusk * 1.2 }));
  const ship = new THREE.Group();
  scene.add(ship);
  const add = (g: T.BufferGeometry, m: T.Material, x = 0, y = 0, z = 0, to: T.Object3D = ship): T.Mesh => {
    const o = new THREE.Mesh(kit.own(g), m);
    o.position.set(x, y, z);
    o.castShadow = o.receiveShadow = true;
    to.add(o);
    return o;
  };
  // Cross sections from the stern (u 0) to the bow (u 1). Half width, top edge, keel.
  const L = 3.7;
  const wide = (u: number) => 0.66 * Math.sqrt(clamp01(u * 3.2 + 0.42)) * Math.sqrt(clamp01(1 - u ** 3.4)) * 0.98;
  const edge = (u: number) => 0.62 + 0.42 * (1 - u) ** 3.2 + 0.52 * u ** 4;
  const keel = (u: number) => -0.42 + 0.95 * smooth(0.72, 1, u) + 0.16 * (1 - smooth(0, 0.18, u));
  const xAt = (u: number, v: number) => (u - 0.5) * L + 0.34 * u ** 5 * v;
  const loft = (A: number, B: number, at: (u: number, v: number) => [number, number, number], uv = 2.2): T.BufferGeometry => {
    const pos: number[] = [], tex: number[] = [], ix: number[] = [];
    for (let i = 0; i <= A; i += 1) for (let j = 0; j <= B; j += 1) {
      pos.push(...at(i / A, j / B));
      tex.push((i / A) * uv, j / B);
      if (i < A && j < B) { const p = i * (B + 1) + j; ix.push(p, p + 1, p + B + 1, p + 1, p + B + 2, p + B + 1); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(tex, 2));
    g.setIndex(ix);
    g.computeVertexNormals();
    return g;
  };
  for (const s of [1, -1]) {
    add(loft(44, 14, (u, v) => { const a = v ** 0.62; return [xAt(u, v), mix(keel(u), edge(u), v), s * wide(u) * Math.sin((a * Math.PI) / 2) * (1 + 0.05 * v)]; }), wood);
    // two bands along the side
    for (const [v0, v1, m, out] of [[0.93, 1.03, trim, 0.035], [0.7, 0.74, brass, 0.02]] as const) add(loft(44, 2, (u, k) => { const v = mix(v0, v1, k), a = Math.min(1, v) ** 0.62; return [xAt(u, v), mix(keel(u), edge(u), v), s * (wide(u) * Math.sin((a * Math.PI) / 2) * (1 + 0.05 * v) + out)]; }), m);
  }
  add(loft(2, 10, (u, v) => { const s = v * 2 - 1, y = mix(keel(0), edge(0), 1 - (1 - Math.abs(1 - u))); return [xAt(0, 0) - 0.01, y, s * 1.06 * wide(0) * Math.sin(((clamp01((y - keel(0)) / (edge(0) - keel(0))) ** 0.62) * Math.PI) / 2)]; }), wood);
  add(loft(30, 4, (u, v) => { const k = 0.03 + u * 0.93; return [xAt(k, 0.8), edge(k) - 0.2 - 0.3 * (1 - k) ** 3.2, (v * 2 - 1) * wide(k) * 0.97]; }, 3), deckM);
  // the cabin at the stern
  const cabin = add(new RoundedBoxGeometry(0.86, 0.5, 0.92, 3, 0.05), wood, -1.32, 0.86, 0);
  add(new RoundedBoxGeometry(1.0, 0.07, 1.06, 2, 0.03), trim, 0, 0.28, 0, cabin);
  for (const z of [-0.26, 0, 0.26]) add(new RoundedBoxGeometry(0.03, 0.2, 0.15, 2, 0.01), lit, -0.44, 0.02, z, cabin);
  for (const s of [1, -1]) for (const x of [-0.2, 0.14]) { const w = add(new THREE.CylinderGeometry(0.075, 0.075, 0.03, 18), lit, x, 0.02, s * 0.465, cabin); w.rotation.x = Math.PI / 2; const r = add(new THREE.TorusGeometry(0.08, 0.016, 8, 22), brass, x, 0.02, s * 0.48, cabin); r.castShadow = false; }
  const wheel = new THREE.Group();
  wheel.position.set(-0.78, 1.0, 0);
  wheel.rotation.y = Math.PI / 2;
  ship.add(wheel);
  add(new THREE.TorusGeometry(0.13, 0.016, 8, 24), mastM, 0, 0, 0, wheel);
  for (let i = 0; i < 4; i += 1) add(new THREE.CylinderGeometry(0.01, 0.01, 0.38, 6), mastM, 0, 0, 0, wheel).rotation.z = (i * Math.PI) / 4;
  // rail
  for (const s of [1, -1]) for (let i = 0; i < 15; i += 1) { const u = 0.3 + (i / 14) * 0.62; add(new THREE.CylinderGeometry(0.013, 0.016, 0.15, 6), mastM, xAt(u, 1), edge(u) + 0.08, s * (wide(u) - 0.03)); }
  for (const s of [1, -1]) add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(Array.from({ length: 12 }, (_, i) => { const u = 0.3 + (i / 11) * 0.66; return new THREE.Vector3(xAt(u, 1), edge(u) + 0.16, s * Math.max(0.02, wide(u) - 0.03)); })), 40, 0.018, 6), trim);
  // lanterns
  const lamps: T.PointLight[] = [];
  for (const [x, y] of [[-1.86, 1.42], [1.72, 1.16]] as const) {
    add(new THREE.CylinderGeometry(0.05, 0.062, 0.13, 8), lit, x, y, 0);
    add(new THREE.ConeGeometry(0.075, 0.07, 8), brass, x, y + 0.1, 0);
    add(new THREE.CylinderGeometry(0.012, 0.012, 0.4, 6), brass, x, y - 0.25, 0);
    const l = new THREE.PointLight('#ffb765', 0, 6, 1.7);
    l.position.set(x, y, 0);
    ship.add(l);
    lamps.push(l);
  }
  // masts, spars, sails. The sign on the sail is a compass rose of eight points.
  const cloth = (star: boolean): T.MeshStandardMaterial => {
    const map = paint(512, 512, (g) => {
      g.fillStyle = '#f6ecd6';
      g.fillRect(0, 0, 512, 512);
      for (let i = 1; i < 6; i += 1) { g.fillStyle = 'rgba(120,92,54,0.2)'; g.fillRect((i * 512) / 6, 0, 1.6, 512); }
      for (const y of [92, 420]) { g.fillStyle = '#12616a'; g.fillRect(0, y, 512, 26); g.fillStyle = '#e0a94a'; g.fillRect(0, y + 32, 512, 5); }
      if (star) {
        g.translate(256, 268);
        for (let i = 0; i < 8; i += 1) {
          const r = i % 2 ? 62 : 122;
          for (const s of [1, -1]) { g.fillStyle = s > 0 ? '#12616a' : '#d99c39'; g.beginPath(); g.moveTo(0, 0); g.lineTo(s * 19, -24); g.lineTo(0, -r); g.fill(); }
          g.rotate(Math.PI / 4);
        }
        g.strokeStyle = '#12616a';
        g.lineWidth = 7;
        g.beginPath();
        g.arc(0, 0, 84, 0, TAU);
        g.stroke();
      }
      g.setTransform(1, 0, 0, 1, 0, 0);
      const v = g.createLinearGradient(0, 0, 0, 512);
      v.addColorStop(0, 'rgba(255,255,255,0.12)');
      v.addColorStop(1, 'rgba(120,84,40,0.2)');
      g.fillStyle = v;
      g.fillRect(0, 0, 512, 512);
    });
    return kit.own(new THREE.MeshStandardMaterial({ map, roughness: 0.92, side: THREE.DoubleSide, emissive: '#f0d3a0', emissiveMap: map, emissiveIntensity: 0.07 + now.dusk * 0.12 + now.day * 0.08 }));
  };
  const plain = cloth(false), rose = cloth(true);
  /** each sail with its flat shape, to be filled by the wind */
  const sails: { p: T.BufferAttribute; g: T.BufferGeometry; base: Float32Array; belly: Float32Array; k: number; o: T.Object3D }[] = [];
  const sail = (x: number, y: number, w0: number, w1: number, h: number, deep: number, m: T.Material): void => {
    const n = 14, g = kit.own(new THREE.PlaneGeometry(1, 1, n, n)), p = g.attributes.position as T.BufferAttribute;
    const belly = new Float32Array(p.count);
    for (let i = 0; i < p.count; i += 1) {
      const a = p.getX(i) * 2, b = p.getY(i) + 0.5; // b 0 at the bottom
      belly[i] = (1 - a * a) ** 0.7 * Math.sin(Math.PI * (0.1 + 0.86 * (1 - b))) * deep;
      p.setXYZ(i, 0, y + (b - 0.5) * h - (1 - a * a) * -0.06 * (1 - b), a * mix(w1, w0, b) * 0.5);
    }
    // the cloth looks forward: +x
    const o = add(g, m, x, 0, 0);
    o.receiveShadow = false;
    sails.push({ p, g, base: Float32Array.from(p.array as Float32Array), belly, k: x, o });
  };
  const pole = (x: number, h: number): void => {
    add(new THREE.CylinderGeometry(0.028, 0.055, h, 12), mastM, x, 0.45 + h / 2, 0);
    add(new THREE.SphereGeometry(0.045, 12, 10), brass, x, 0.47 + h, 0);
  };
  const spar = (x: number, y: number, w: number): void => { const s = add(new THREE.CapsuleGeometry(0.024, w, 4, 8), mastM, x + 0.05, y, 0); s.rotation.x = Math.PI / 2; };
  pole(0.02, 3.5);
  pole(1.08, 2.75);
  pole(-1.05, 2.3);
  spar(0.02, 2.62, 1.75); spar(0.02, 1.27, 1.95); spar(0.02, 3.55, 1.2);
  spar(1.08, 2.3, 1.35); spar(1.08, 1.25, 1.5);
  sail(0.1, 1.94, 1.72, 1.92, 1.32, 0.5, rose);
  sail(0.1, 3.09, 1.18, 1.68, 0.86, 0.3, plain);
  sail(1.16, 1.78, 1.32, 1.46, 1.02, 0.36, plain);
  // the three-cornered one at the stern and the one over the bow
  const tri = (a: T.Vector3, b: T.Vector3, c: T.Vector3, side: number): void => {
    const n = 12, pos: number[] = [], tex: number[] = [], ix: number[] = [], bel: number[] = [];
    for (let i = 0; i <= n; i += 1) for (let j = 0; j <= n; j += 1) {
      const u = i / n, v = (j / n) * (1 - u);
      pos.push(a.x * (1 - u - v) + b.x * v + c.x * u, a.y * (1 - u - v) + b.y * v + c.y * u, a.z * (1 - u - v) + b.z * v + c.z * u);
      tex.push(v, u);
      bel.push(27 * (1 - u - v) * v * u * side);
      if (i < n && j < n) { const p = i * (n + 1) + j; ix.push(p, p + 1, p + n + 1, p + 1, p + n + 2, p + n + 1); }
    }
    const g = kit.own(new THREE.BufferGeometry());
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(tex, 2));
    g.setIndex(ix);
    g.computeVertexNormals();
    const o = add(g, plain);
    o.receiveShadow = false;
    sails.push({ p: g.attributes.position as T.BufferAttribute, g, base: Float32Array.from(pos), belly: Float32Array.from(bel), k: 99, o });
  };
  tri(new THREE.Vector3(-1.05, 1.3, 0), new THREE.Vector3(-2.15, 1.55, 0.18), new THREE.Vector3(-1.05, 2.7, 0), 0.24);
  tri(new THREE.Vector3(1.22, 1.35, 0), new THREE.Vector3(2.62, 1.36, 0.06), new THREE.Vector3(1.1, 2.95, 0), 0.26);
  const bow = add(new THREE.CylinderGeometry(0.018, 0.045, 1.25, 10), mastM, 2.18, 1.22, 0);
  bow.rotation.z = -Math.PI / 2 + 0.24;
  const ropeM = kit.own(new THREE.LineBasicMaterial({ color: '#3a2413', transparent: true, opacity: 0.75 }));
  const rope: number[] = [];
  const tie = (a: number[], b: number[]) => rope.push(...a, ...b);
  tie([2.7, 1.38, 0], [1.08, 3.15, 0]); tie([1.08, 3.15, 0], [0.02, 3.9, 0]); tie([0.02, 3.9, 0], [-1.05, 2.72, 0]); tie([-1.05, 2.72, 0], [-1.9, 1.2, 0]);
  for (const s of [1, -1]) for (const [x, y] of [[0.02, 3.3], [1.08, 2.65], [-1.05, 2.3]] as const) for (const d of [-0.3, -0.12, 0.06]) tie([x, y, 0], [x + d - 0.05, edge(0.5 + x / L) + 0.05, s * wide(clamp01(0.5 + x / L))]);
  const ropes = kit.own(new THREE.BufferGeometry());
  ropes.setAttribute('position', new THREE.Float32BufferAttribute(rope, 3));
  ship.add(new THREE.LineSegments(ropes, ropeM));
  // the pennant at the top
  const flagG = kit.own(new THREE.PlaneGeometry(0.9, 0.24, 18, 2)), flagP = flagG.attributes.position as T.BufferAttribute;
  for (let i = 0; i < flagP.count; i += 1) { const a = flagP.getX(i) / 0.9 + 0.5; flagP.setXY(i, a * 0.9, flagP.getY(i) * (1 - a * 0.85)); }
  const flagBase = Float32Array.from(flagP.array as Float32Array);
  const flag = add(flagG, kit.own(new THREE.MeshStandardMaterial({ color: '#e2793a', roughness: 0.8, side: THREE.DoubleSide, emissive: '#5a1f08', emissiveIntensity: 0.5 })), 0.05, 4.02, 0);

  await weld(kit, ship, [flag, wheel, ...sails.map((x) => x.o)]);

  /* ---- the island ---- */
  const isle = new THREE.Group();
  scene.add(isle);
  const R = 7;
  const rise = (x: number, z: number): number => {
    const d = Math.hypot(x, z * 1.25) / R;
    const hill = 4.4 * Math.exp(-(((x - 1.1) ** 2) / 5.5 + (z + 0.6) ** 2 / 4)) + 2.5 * Math.exp(-(((x + 2.6) ** 2) / 3.2 + (z - 0.3) ** 2 / 3));
    return (1 - smooth(0.62, 1.06, d)) * (0.42 + hill * (0.72 + 0.6 * fbm(x * 0.75 + 9, z * 0.75 + 4, 4)) + 0.2 * noise2(x * 2, z * 2)) - 0.42 * smooth(0.8, 1.15, d);
  };
  const n = kit.tier === 'low' ? 56 : 84;
  const land = kit.own(new THREE.PlaneGeometry(R * 2.4, R * 2.4, n, n));
  land.rotateX(-Math.PI / 2);
  {
    const p = land.attributes.position as T.BufferAttribute, col = new Float32Array(p.count * 3), c = new THREE.Color();
    const sand = new THREE.Color('#ecd3a0'), grass = new THREE.Color('#5f9a45'), wild = new THREE.Color('#2f6e3a'), rock = new THREE.Color('#7d7468');
    for (let i = 0; i < p.count; i += 1) {
      const x = p.getX(i), z = p.getZ(i), y = rise(x, z);
      p.setY(i, y);
      const steep = Math.hypot(rise(x + 0.12, z) - y, rise(x, z + 0.12) - y) / 0.12;
      c.copy(sand).lerp(grass, smooth(0.42, 0.72, y)).lerp(wild, smooth(0.9, 2.2, y) * (0.4 + 0.6 * noise2(x * 3, z * 3))).lerp(rock, smooth(1.5, 2.6, steep) * smooth(0.6, 1.2, y));
      col.set([c.r, c.g, c.b], i * 3);
    }
    land.setAttribute('color', new THREE.BufferAttribute(col, 3));
    land.computeVertexNormals();
  }
  isle.add(new THREE.Mesh(land, kit.own(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }))));
  {
    // palms: a bent trunk and eight leaves that hang, all of them drawn at once
    const trunk = kit.own(new THREE.CylinderGeometry(0.035, 0.075, 1.3, 7, 6)), leaf = kit.own(new THREE.PlaneGeometry(0.95, 0.24, 8, 2));
    const tp = trunk.attributes.position as T.BufferAttribute, lp = leaf.attributes.position as T.BufferAttribute;
    for (let i = 0; i < tp.count; i += 1) { const y = tp.getY(i) + 0.65; tp.setXYZ(i, tp.getX(i) + 0.17 * y * y, y, tp.getZ(i)); }
    for (let i = 0; i < lp.count; i += 1) { const a = lp.getX(i) + 0.475, v = lp.getY(i); lp.setXYZ(i, a * 0.92, 0.2 * a - 0.75 * a * a - Math.abs(v) * 0.5, v * Math.sin(Math.PI * clamp01(0.12 + a * 0.92))); }
    trunk.computeVertexNormals();
    leaf.computeVertexNormals();
    const spots: [number, number, number, number][] = [];
    for (let i = 0; i < 400 && spots.length < (kit.tier === 'low' ? 16 : 34); i += 1) { const x = (kit.rnd() - 0.5) * R * 1.7, z = (kit.rnd() - 0.5) * R * 1.4, y = rise(x, z); if (y > 0.4 && y < 1.5) spots.push([x, y - 0.05, z, 0.7 + kit.rnd() * 0.55]); }
    const trunks = new THREE.InstancedMesh(trunk, kit.own(new THREE.MeshStandardMaterial({ color: '#9a6f43', roughness: 0.9 })), spots.length);
    const leaves = new THREE.InstancedMesh(leaf, kit.own(new THREE.MeshStandardMaterial({ color: '#4c9b46', roughness: 0.7, side: THREE.DoubleSide })), spots.length * 8);
    const o = new THREE.Object3D(), crown = new THREE.Object3D();
    o.add(crown);
    spots.forEach(([x, y, z, s], i) => {
      o.position.set(x, y, z);
      o.rotation.set(0, kit.rnd() * TAU, 0);
      o.scale.setScalar(s);
      o.updateMatrixWorld(true);
      trunks.setMatrixAt(i, o.matrixWorld);
      for (let k = 0; k < 8; k += 1) { crown.position.set(0.287, 1.29, 0); crown.rotation.set(0, (k / 8) * TAU + kit.rnd() * 0.4, (kit.rnd() - 0.4) * 0.3); crown.updateMatrixWorld(true); leaves.setMatrixAt(i * 8 + k, crown.matrixWorld); }
    });
    isle.add(trunks, leaves);
    kit.own({ dispose: () => (trunks.dispose(), leaves.dispose()) });
  }
  // a light on the hill, to steer by
  const tower = new THREE.Group();
  tower.position.set(1.2, rise(1.2, -0.6) - 0.1, -0.6);
  isle.add(tower);
  const white = kit.own(new THREE.MeshStandardMaterial({ color: '#f5efe4', roughness: 0.6 }));
  add(new THREE.CylinderGeometry(0.2, 0.33, 1.7, 20), white, 0, 0.85, 0, tower);
  for (const y of [0.45, 1.1]) add(new THREE.CylinderGeometry(0.24 + (1.1 - y) * 0.08, 0.27 + (1.1 - y) * 0.08, 0.26, 20), trim, 0, y, 0, tower);
  add(new THREE.CylinderGeometry(0.3, 0.3, 0.05, 20), trim, 0, 1.72, 0, tower);
  add(new THREE.CylinderGeometry(0.13, 0.13, 0.28, 12), lit, 0, 1.88, 0, tower);
  add(new THREE.ConeGeometry(0.22, 0.22, 20), trim, 0, 2.12, 0, tower);
  const beamM = kit.own(new THREE.MeshBasicMaterial({ color: '#ffe3a8', transparent: true, opacity: 0.22 * now.night + 0.16 * now.dusk, vertexColors: true, toneMapped: false, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false }));
  const beamG = kit.own(new THREE.ConeGeometry(1.2, 15, 28, 12, true));
  beamG.translate(0, -7.5, 0);
  beamG.rotateZ(Math.PI / 2);
  {
    // It is lost in the air: bright at the lamp, nothing at the far end.
    const p = beamG.attributes.position as T.BufferAttribute, c = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i += 1) c.fill((1 - clamp01(Math.abs(p.getX(i)) / 15)) ** 1.6, i * 3, i * 3 + 3);
    beamG.setAttribute('color', new THREE.BufferAttribute(c, 3));
  }
  const beam = new THREE.Mesh(beamG, beamM);
  beam.position.y = 1.88;
  await weld(kit, tower);
  if (now.day < 0.7) tower.add(beam);

  /* ---- clouds, gulls, fireworks ---- */
  const puff = paint(256, 128, (g) => {
    const im = g.createImageData(256, 128);
    for (let y = 0, i = 0; y < 128; y += 1) for (let x = 0; x < 256; x += 1, i += 4) {
      const u = x / 128 - 1, v = y / 64 - 1, f = fbm(x * 0.03 + 3, y * 0.045 + 8, 5);
      const a = clamp01((f * 1.5 - 0.35 - (u * u * 0.95 + (v > 0 ? v * v * 1.7 : v * v * 0.9))) * 2.3) * smooth(1, 0.82, Math.abs(u)) * smooth(1, 0.75, Math.abs(v));
      const l = 205 + 50 * clamp01(0.62 - v * 0.6 + (f - 0.5));
      im.data.set([l, l, l, a * 255], i);
    }
    g.putImageData(im, 0, 0);
  });
  const clouds: T.Sprite[] = [];
  const cloudC = new THREE.Color('#ffffff').lerp(new THREE.Color('#ffc39c'), now.dusk * 0.7).lerp(new THREE.Color('#3f5684'), now.night * 0.85);
  for (let i = 0; i < 9; i += 1) {
    const s = new THREE.Sprite(kit.own(new THREE.SpriteMaterial({ map: puff, color: cloudC, transparent: true, opacity: 0.55 + kit.rnd() * 0.35, depthWrite: false, fog: false })));
    const w = 22 + kit.rnd() * 34;
    s.scale.set(w, w * 0.42, 1);
    s.position.set(-70 + i * 19 + kit.rnd() * 9, 11 + kit.rnd() * 24, -100 + kit.rnd() * 14);
    s.renderOrder = 11;
    scene.add(s);
    clouds.push(s);
  }
  const wingG = kit.own(new THREE.BufferGeometry());
  wingG.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0.07, 0.2, 0.05, 0.03, 0, 0, -0.07, 0.2, 0.05, 0.03, 0.46, 0, -0.07, 0, 0, -0.07], 3));
  wingG.computeVertexNormals();
  const birdM = kit.own(new THREE.MeshStandardMaterial({ color: '#f4f6f8', side: THREE.DoubleSide, roughness: 0.8, emissive: '#8a94a4', emissiveIntensity: 0.3 }));
  const bodyG = kit.own(new THREE.SphereGeometry(0.06, 10, 8));
  bodyG.scale(0.75, 0.75, 2.3);
  const birds = Array.from({ length: 6 }, (_, i) => {
    const g = new THREE.Group(), l = new THREE.Mesh(wingG, birdM), r = new THREE.Mesh(wingG, birdM);
    r.scale.x = -1;
    g.add(new THREE.Mesh(bodyG, birdM), l, r);
    scene.add(g);
    return { g, l, r, a: (i / 6) * TAU, rad: 2.6 + kit.rnd() * 3.2, y: 3.3 + kit.rnd() * 2, w: 0.2 + kit.rnd() * 0.14, f: kit.rnd() * 9 };
  });
  const SP = kit.n(900), PER = 75;
  const sparkG = kit.own(new THREE.BufferGeometry()), sp = new Float32Array(SP * 3), sv = new Float32Array(SP * 3), sc = new Float32Array(SP * 3), life = new Float32Array(SP);
  sparkG.setAttribute('position', new THREE.BufferAttribute(sp, 3));
  sparkG.setAttribute('color', new THREE.BufferAttribute(sc, 3));
  const dot = paint(32, 32, (g) => { const q = g.createRadialGradient(16, 16, 0, 16, 16, 16); q.addColorStop(0, '#fff'); q.addColorStop(0.35, 'rgba(255,255,255,0.7)'); q.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = q; g.fillRect(0, 0, 32, 32); });
  const sparks = new THREE.Points(sparkG, kit.own(new THREE.PointsMaterial({ size: 0.42, map: dot, toneMapped: false, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false })));
  sparks.frustumCulled = false;
  sparks.visible = false;
  sparks.renderOrder = 12;
  scene.add(sparks);
  let shot = 0, wait = 0;
  const HUES = ['#ffd36b', '#ff7a5c', '#6fd3ff', '#b2f28a', '#ff9ad5'].map((h) => new THREE.Color(h));
  const burst = (): void => {
    const x = isle.position.x + (kit.rnd() - 0.72) * 9, y = 3.6 + kit.rnd() * 2.4, z = isle.position.z - 1 - kit.rnd() * 3, c = HUES[shot % HUES.length], s = 2.5 + kit.rnd() * 1.4;
    for (let k = 0; k < PER; k += 1) {
      const i = ((shot * PER) % (SP - (SP % PER || 0) || SP)) + k;
      if (i >= SP) break;
      const u = kit.rnd() * 2 - 1, a = kit.rnd() * TAU, r = Math.sqrt(1 - u * u) * s;
      sp.set([x, y, z], i * 3);
      sv.set([Math.cos(a) * r, u * s, Math.sin(a) * r], i * 3);
      life[i] = 1.5 + kit.rnd() * 0.7;
      sc.set([c.r, c.g, c.b], i * 3);
    }
    shot += 1;
  };

  let part = first.part, gust = 0, side = 0;
  const base = new THREE.Vector3(), aim = new THREE.Vector3();
  const place = (): void => {
    // Near the end the last stretch is long: it is seen to arrive.
    const far = mix(64, 11.5, part ** 0.85);
    isle.position.set(3.6 + far * 0.72, 0, -far * 0.74);
    (waterMat.uniforms.uIsle.value as T.Vector3).set(isle.position.x, isle.position.z, R * 0.86);
  };
  place();
  return {
    scene,
    camera,
    exposure: 1.02,
    maxPixels: 1_150_000,
    fps: 60,
    resize(w, h) {
      // Words stand on the left: the ship keeps to the right where there is room, and higher on a tall screen.
      const a = w / h, tall = a < 0.9 || (a <= 1 && h > 600);
      const card = !tall && a < 1.55;
      side = card ? 1.35 : a >= 1.55 ? Math.min(2.6, (a - 0.7) * 1.35) : 0;
      // In a narrow picture it goes back, along the same line, until the whole ship is in it: bow and stern were cut.
      const k = tall ? Math.max(1, 0.76 / a) : 1;
      base.set(tall ? 0.5 - 5.7 * k : -5.2 - side * 0.2, 2.5, tall ? 14.1 * k - 0.6 : card ? 12.6 : 9.6);
      aim.set(0.5 - side, tall ? 2 - (first.mid ? 0.35 : 1.9) * k : card ? 2.1 : 1.75, -0.6);
    },
    update(f, d) {
      const goal = d.here ? 1 : Math.min(0.985, d.part);
      part = f.dt ? part + (goal - part) * follow(0.9, f.dt) : goal;
      place();
      sky.update({ ...f, calm: false, pace: 1 });
      waterMat.uniforms.uT.value = f.t;
      gust *= Math.exp(-0.7 * f.dt);
      const y = (sea(1.3, 0, f.t) + sea(-1.3, 0, f.t) + sea(0, 0.5, f.t) + sea(0, -0.5, f.t)) / 4;
      ship.position.y = y * 0.85 - 0.04;
      ship.rotation.z = Math.atan2(sea(1.5, 0, f.t) - sea(-1.5, 0, f.t), 3) * 0.75;
      ship.rotation.x = Math.atan2(sea(0, 0.6, f.t) - sea(0, -0.6, f.t), 1.2) * -0.35 + 0.045 + gust * 0.09;
      ship.rotation.y = Math.sin(f.t * 0.23) * 0.035;
      for (const s of sails) {
        const a = s.p.array as Float32Array, full = 0.86 + 0.09 * Math.sin(f.t * 0.9 + s.k) + gust * 0.35;
        const axis = s.k === 99 ? 2 : 0;
        for (let i = 0; i < s.belly.length; i += 1) a[i * 3 + axis] = s.base[i * 3 + axis] + s.belly[i] * (full + 0.035 * Math.sin(f.t * 5 + s.base[i * 3 + 1] * 6 + s.base[i * 3 + 2] * 3));
        s.p.needsUpdate = true;
        s.g.computeVertexNormals();
      }
      const fp = flagP.array as Float32Array;
      for (let i = 0; i < flagP.count; i += 1) { const a = flagBase[i * 3]; fp[i * 3 + 2] = Math.sin(a * 9 - f.t * (7 + gust * 6)) * 0.09 * a * 1.4; fp[i * 3 + 1] = flagBase[i * 3 + 1] + Math.sin(a * 5 - f.t * 5) * 0.03 * a; }
      flagP.needsUpdate = true;
      flag.rotation.y = 0.1;
      wheel.rotation.z = Math.sin(f.t * 0.4) * 0.6;
      lamps.forEach((l, i) => (l.intensity = (now.night * 5 + now.dusk * 2.2) * (0.9 + 0.1 * Math.sin(f.t * 9 + i * 4) * Math.sin(f.t * 5.3 + i))));
      beam.rotation.y = f.t * 0.55;
      clouds.forEach((c, i) => { c.position.x += f.dt * (0.22 + i * 0.03); if (c.position.x > 115) c.position.x = -95; });
      for (const b of birds) {
        const a = b.a + f.t * b.w, flap = Math.sin(f.t * 6.4 + b.f) * smooth(-0.35, 0.35, Math.sin(f.t * 0.6 + b.f));
        b.g.position.set(Math.cos(a) * b.rad + 0.4, b.y + Math.sin(f.t * 0.7 + b.f) * 0.35, Math.sin(a) * b.rad * 0.8 - 1.2);
        b.g.rotation.set(0, -a, -0.3, 'YXZ');
        b.l.rotation.z = 0.12 + flap * 0.62;
        b.r.rotation.z = -0.12 - flap * 0.62;
      }
      if (d.here && part > 0.9) {
        sparks.visible = true;
        wait -= f.dt;
        if (wait < 0) { burst(); wait = 0.55 + kit.rnd() * 0.8; }
      }
      if (sparks.visible) {
        const drag = Math.exp(-1.25 * f.dt);
        for (let i = 0; i < SP; i += 1) {
          if (life[i] <= 0) continue;
          life[i] -= f.dt;
          for (let k = 0; k < 3; k += 1) { sv[i * 3 + k] *= drag; sp[i * 3 + k] += sv[i * 3 + k] * f.dt; if (life[i] < 0.7) sc[i * 3 + k] *= Math.exp(-3.4 * f.dt); }
          sv[i * 3 + 1] -= 0.95 * f.dt;
          if (life[i] <= 0) sp[i * 3 + 1] = -50;
        }
        sparkG.attributes.position.needsUpdate = true;
        sparkG.attributes.color.needsUpdate = true;
      }
      camera.position.set(base.x + f.px * 1.7, base.y + f.py * 0.9 + Math.sin(f.t * 0.5) * 0.06, base.z - f.px * 0.5);
      camera.lookAt(aim);
      return true;
    },
    click() {
      gust = 1;
      if (sparks.visible) burst();
    },
  };
};
export default voyage;
