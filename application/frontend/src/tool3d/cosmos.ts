/**
 * The credits, as a flight: a star that gives the light, three worlds that chase each other
 * around one figure of eight, a giant with rings and three moons, and at the end a galaxy.
 *
 * Every passage belongs to what it joins. From the star the camera swings past the surface and its
 * light sweeps over the picture, and the three worlds light up one after the other as it reaches
 * them. From the three worlds it flies on to the giant; the dust of the giant's rings then lifts
 * off and becomes the arms of the galaxy; and to begin again, the galaxy falls together into the star.
 *
 * Where the camera is depends only on the clock of the film (creditsFilm.ts), never on how many
 * pictures were drawn. All that is complicated (clouds of gas, faces of the planets) is painted
 * once on the graphics card: what the first part needs at the start, the rest strip by strip while
 * the first part is on, so that no passage waits for it.
 */
import type * as T from 'three';
import { clamp01, follow, mix, smooth, TAU, weld } from '../livingArt/worlds/kit';
import type { CosmosData, ToolBuilder } from './list';

const NOISE = /* glsl */ `
  float h(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
  float n(vec3 p) { vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(h(i), h(i + vec3(1,0,0)), f.x), mix(h(i + vec3(0,1,0)), h(i + vec3(1,1,0)), f.x), f.y), mix(mix(h(i + vec3(0,0,1)), h(i + vec3(1,0,1)), f.x), mix(h(i + vec3(0,1,1)), h(i + vec3(1,1,1)), f.x), f.y), f.z); }
  float fb(vec3 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 6; i++) { s += a * n(p); p = p * 2.03 + 7.1; a *= 0.5; } return s; }`;

/** Where the camera stands and what it looks at, for each part. */
const STOPS: { at: [number, number, number]; to: [number, number, number] }[] = [
  { at: [0, 1.2, 15], to: [0, -0.4, 0] },
  // Close enough that at the arrival (below) Arena and Muse stand over their names: at
  // 1280x800 their centres land 8px inside the name centres, Claude dead centre, Arena's rim
  // about 38px above the title and no rim nearer than 44px to the top while the names are
  // readable. Narrower or wider windows shrink the whole eight to keep that (see resize).
  { at: [62, 4.45, -45.4], to: [62, 1.15, -58] },
  { at: [8, 6.5, -118], to: [2, 0.4, -140] },
  { at: [-60, 40, -186], to: [-60, -3, -240] },
];

/**
 * Signal instants for whoever moves the words, as stable fractions of the 2.6s passage
 * (LONG below), so words and camera stay one flight on the one clock of creditsFilm.ts:
 * `ignite` — on the star-to-worlds passage each world flares in turn (Arena, Claude, Muse);
 * `eclipse` — on the worlds-to-giant passage all three flare together as the camera leaves them;
 * `merge` — on the giant-to-galaxy passage the ring dust is halfway into the galaxy's arms.
 * The flares below are driven by these very numbers, so the words can land on the light itself.
 */
export const COSMOS_SIGNALS = { ignite: [0.38, 0.53, 0.68], eclipse: 0.78, merge: 0.55 } as const;

const cosmos: ToolBuilder<CosmosData> = async (kit, first) => {
  const { THREE, renderer } = kit;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#03040a');
  const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 900);
  const warm = first.gold;

  /* ---- painted once ---- */
  const flat = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), page = new THREE.Scene(), quad = new THREE.Mesh(kit.own(new THREE.PlaneGeometry(2, 2)));
  page.add(quad);
  /** Strips still to paint, in the order in which the film needs them. */
  const todo: { part: number; paint: () => void }[] = [];
  const paintFor = (part: number): void => {
    while (todo.length && todo[0].part <= part) todo.shift()!.paint();
  };
  const STRIPS = 8;
  /** Every face-painting shader, kept until it has been compiled (below). */
  const painters: { m: T.ShaderMaterial; rt: T.WebGLRenderTarget }[] = [];
  /** A map of a whole ball, from a colour for each direction. `part`: the first part of the film that shows it. */
  const globe = (part: number, w: number, body: string): T.Texture => {
    const rt = kit.own(new THREE.WebGLRenderTarget(w, w / 2, { generateMipmaps: part === 0, minFilter: THREE.LinearMipmapLinearFilter, depthBuffer: false }));
    rt.texture.wrapS = THREE.RepeatWrapping;
    rt.texture.anisotropy = 4;
    const m = new THREE.ShaderMaterial({
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `varying vec2 vUv; ${NOISE}
        void main() { float a = vUv.x * 6.283185, b = (vUv.y - 0.5) * 3.141593; vec3 d = vec3(-cos(a) * cos(b), sin(b), sin(a) * cos(b)); vec3 c = vec3(0.0); ${body} gl_FragColor = vec4(c, 1.0); }`,
      depthTest: false,
    });
    const paint = (from: number, to: number): void => {
      quad.material = m;
      const tone = renderer.toneMapping, clear = renderer.autoClear;
      renderer.toneMapping = THREE.NoToneMapping;
      renderer.autoClear = false;
      rt.scissorTest = true;
      rt.scissor.set(0, (w / 2) * from, w, (w / 2) * (to - from));
      if (to === 1) rt.texture.generateMipmaps = true;
      renderer.setRenderTarget(rt);
      renderer.render(page, flat);
      renderer.setRenderTarget(null);
      renderer.toneMapping = tone;
      renderer.autoClear = clear;
      if (to === 1) m.dispose();
    };
    painters.push({ m, rt });
    if (part === 0) todo.push({ part, paint: () => paint(0, 1) });
    else for (let i = 0; i < STRIPS; i += 1) todo.push({ part, paint: () => paint(i / STRIPS, (i + 1) / STRIPS) });
    return rt.texture;
  };
  const [g1, g2, g3] = warm ? ['vec3(0.42,0.2,0.05)', 'vec3(0.3,0.12,0.04)', 'vec3(0.55,0.36,0.12)'] : ['vec3(0.1,0.2,0.62)', 'vec3(0.2,0.12,0.56)', 'vec3(0.05,0.42,0.5)'];
  const gas = globe(0, 2048, `
    vec3 q = d * 1.7; float w = fb(q + 3.0), v = fb(q * 1.6 + w * 2.4 + 11.0), z = fb(d * 3.4 - w * 1.7 + 27.0);
    float off = (d.y + 0.35 * d.x + (w - 0.5) * 0.9) * 2.1, band = exp(-off * off); // not pow(x, 2.0): see qa/shaders.mjs
    float dust = smoothstep(0.42, 0.72, fb(d * 4.2 + v * 1.8 + 40.0));
    c = ${g1} * pow(v, 2.6) * 1.9 * (0.35 + band) + ${g2} * pow(z, 3.0) * 2.3 * (0.25 + band) + ${g3} * pow(w, 4.0) * 1.8 * band;
    c *= 1.0 - dust * 0.72 * band; c += vec3(0.6, 0.62, 0.75) * pow(band, 3.0) * pow(v, 3.0) * 0.5; c = pow(c, vec3(1.35)) * 0.17;`);
  const sky = new THREE.Mesh(kit.own(new THREE.SphereGeometry(400, 40, 24)), kit.own(new THREE.MeshBasicMaterial({ map: gas, side: THREE.BackSide, depthWrite: false, toneMapped: false })));
  sky.renderOrder = -10;
  scene.add(sky);

  const spot = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d')!, q = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    q.addColorStop(0, '#fff');
    q.addColorStop(0.18, 'rgba(255,255,255,0.75)');
    q.addColorStop(0.5, 'rgba(255,255,255,0.14)');
    q.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = q;
    g.fillRect(0, 0, 64, 64);
    return kit.own(new THREE.CanvasTexture(c));
  })();
  const glow = (color: string, size: number, power: number, to: T.Object3D): T.Sprite => {
    const s = new THREE.Sprite(kit.own(new THREE.SpriteMaterial({ map: spot, color, transparent: true, opacity: power, blending: THREE.AdditiveBlending, depthWrite: false })));
    s.scale.setScalar(size);
    to.add(s);
    return s;
  };

  /* ---- stars near enough to pass by: points that become lines when the flight is fast ---- */
  const NS = kit.n(5200), star = new Float32Array(NS * 6), end = new Float32Array(NS * 2), hue = new Float32Array(NS * 6);
  for (let i = 0; i < NS; i += 1) {
    const x = (kit.rnd() - 0.5) * 240, y = (kit.rnd() - 0.5) * 240, z = (kit.rnd() - 0.5) * 240, k = kit.rnd(), b = 0.5 + 1.1 * kit.rnd() ** 3;
    star.set([x, y, z, x, y, z], i * 6);
    end.set([0, 1], i * 2);
    const c = warm ? [1, 0.84 + k * 0.12, 0.6 + k * 0.3] : k > 0.75 ? [1, 0.82, 0.66] : [0.72 + k * 0.25, 0.84 + k * 0.12, 1];
    hue.set([...c.map((v) => v * b), ...c.map((v) => v * b)], i * 6);
  }
  const starG = kit.own(new THREE.BufferGeometry());
  starG.setAttribute('position', new THREE.BufferAttribute(star, 3));
  starG.setAttribute('aEnd', new THREE.BufferAttribute(end, 1));
  starG.setAttribute('color', new THREE.BufferAttribute(hue, 3));
  const starM = kit.own(new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, vertexColors: true,
    uniforms: { uCam: { value: new THREE.Vector3() }, uGo: { value: new THREE.Vector3() }, uSize: { value: 2 } },
    // The field moves along with the camera and comes in again at the other side: it never ends.
    vertexShader: `attribute float aEnd; uniform vec3 uCam, uGo; uniform float uSize; varying vec3 vC;
      void main() { vec3 p = mod(position - uCam + 120.0, 240.0) - 120.0; float far = length(p); p += uCam - uGo * aEnd;
        vC = color * smoothstep(120.0, 60.0, far) * smoothstep(3.0, 12.0, far) * (1.0 - aEnd * 0.85);
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0); gl_PointSize = clamp(uSize * 36.0 / max(1.0, gl_Position.w), 1.5, 5.0); }`,
    fragmentShader: 'varying vec3 vC; void main() { gl_FragColor = vec4(vC, 1.0); }',
  }));
  const lines = new THREE.LineSegments(starG, starM), dots = new THREE.Points(starG, starM);
  lines.frustumCulled = dots.frustumCulled = false;
  scene.add(lines, dots);

  /* ---- 0: the star ---- */
  const sun = new THREE.Group();
  sun.position.set(0, 1.9, 0);
  scene.add(sun);
  const fire = globe(0, 1024, 'float a1 = fb(d * 3.2), b1 = fb(d * 7.0 + a1 * 3.0 + 9.0), e1 = 1.0 - abs(2.0 * fb(d * 5.0 + b1 * 1.4 + 30.0) - 1.0); c = vec3(b1, e1, a1);');
  const sunM = kit.own(new THREE.ShaderMaterial({
    uniforms: { uMap: { value: fire }, uT: { value: 0 } },
    vertexShader: 'varying vec2 vUv; varying vec3 vN, vV; void main() { vUv = uv; vN = normalize(normalMatrix * normal); vec4 m = modelViewMatrix * vec4(position, 1.0); vV = normalize(-m.xyz); gl_Position = projectionMatrix * m; }',
    fragmentShader: `uniform sampler2D uMap; uniform float uT; varying vec2 vUv; varying vec3 vN, vV;
      void main() { vec3 a = texture2D(uMap, vUv + vec2(uT * 0.006, 0.0)).rgb, b = texture2D(uMap, vUv * vec2(2.0, 1.0) - vec2(uT * 0.009, 0.0)).rgb;
        float k = a.r * 0.62 + b.g * 0.5 + 0.12 * sin(uT * 0.8 + a.b * 18.0), mu = max(dot(vN, vV), 0.0);
        vec3 c = mix(vec3(0.75, 0.13, 0.01), vec3(1.0, 0.5, 0.08), smoothstep(0.3, 0.62, k)); c = mix(c, vec3(1.0, 0.92, 0.62), smoothstep(0.62, 0.95, k));
        c *= 0.75 + 0.95 * pow(mu, 0.6); c += vec3(1.0, 0.42, 0.1) * pow(1.0 - mu, 3.2) * 1.5;
        gl_FragColor = vec4(c * 0.74, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  }));
  sun.add(new THREE.Mesh(kit.own(new THREE.SphereGeometry(3, 56, 36)), sunM));
  const corona = kit.own(new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uT: { value: 0 }, uF: { value: 1 }, uMap: { value: fire } },
    vertexShader: 'varying vec2 vP; void main() { vP = position.xy; vec4 m = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0); m.xy += position.xy; gl_Position = projectionMatrix * m; }',
    fragmentShader: `uniform float uT, uF; uniform sampler2D uMap; varying vec2 vP;
      void main() { float r = length(vP) / 3.0, a = atan(vP.y, vP.x) / 6.283185;
        float ray = texture2D(uMap, vec2(a + uT * 0.003, 0.32 + r * 0.03 - uT * 0.004)).r * 0.7 + texture2D(uMap, vec2(a * 2.0 - uT * 0.004, 0.6 - r * 0.02)).g * 0.45;
        float k = exp(-(r - 1.0) * (1.9 - ray * 0.9)) * smoothstep(3.2, 1.6, r) * step(0.97, r);
        vec3 c = mix(vec3(1.0, 0.36, 0.08), vec3(1.0, 0.8, 0.45), exp(-(r - 1.0) * 3.0)) * k * (0.2 + ray * 0.52) * uF;
        gl_FragColor = vec4(c, 1.0); }`,
  }));
  const halo = new THREE.Mesh(kit.own(new THREE.PlaneGeometry(20, 20)), corona);
  sun.add(halo);
  glow('#ff8a38', 26, 0.2, sun);
  // arcs of fire at the edge
  const arcs: T.Mesh[] = [];
  const arcM = kit.own(new THREE.MeshBasicMaterial({ color: '#ff8a3a', transparent: true, opacity: 0.75, blending: THREE.AdditiveBlending, depthWrite: false }));
  for (let i = 0; i < 5; i += 1) {
    const w = 0.3 + kit.rnd() * 0.5, hgt = 0.55 + kit.rnd() * 0.75, c = new THREE.CatmullRomCurve3([-1, -0.62, 0, 0.6, 1].map((x, k) => new THREE.Vector3(x * w, 2.92 + (1 - x * x) * hgt, (k - 2) * 0.05)));
    const m = new THREE.Mesh(kit.own(new THREE.TubeGeometry(c, 30, 0.026, 6)), arcM), o = new THREE.Group();
    o.rotation.set((kit.rnd() - 0.5) * 0.7, 0, (i / 5) * TAU + kit.rnd() * 0.5);
    o.add(m);
    sun.add(o);
    arcs.push(m);
  }
  // three small worlds that go around it
  const small = [[5.1, 0.17, '#8fb7d8', 0.34], [6.8, 0.27, '#d99a62', 0.23], [8.8, 0.21, '#7ad0bd', 0.16]].map(([r, s, c, w], i) => {
    const o = new THREE.Group(), m = new THREE.Mesh(kit.own(new THREE.SphereGeometry(Number(s), 24, 16)), kit.own(new THREE.MeshStandardMaterial({ color: String(c), roughness: 0.9 })));
    m.position.x = Number(r);
    o.rotation.set(0.16, i * 2.2 + 0.7, 0.05 - i * 0.03);
    const path = new THREE.Mesh(kit.own(new THREE.RingGeometry(Number(r) - 0.008, Number(r) + 0.008, 140)), kit.own(new THREE.MeshBasicMaterial({ color: '#ffd9ae', transparent: true, opacity: 0.2, side: THREE.DoubleSide, depthWrite: false })));
    path.rotation.x = Math.PI / 2;
    o.add(m, path);
    sun.add(o);
    return { o, w: Number(w), a: o.rotation.y };
  });
  const sunLight = new THREE.PointLight('#ffd7a6', 420, 60, 1.6);
  // In the scene, not in the sun's group: the sun is hidden once the camera has left it, and a
  // light inside a hidden group leaves the light count, so every lit material would recompile
  // its shader at that moment and the light would pop. Standing in the scene at the sun's
  // place, it is counted from the first picture to the last and simply fades with distance.
  sunLight.position.copy(sun.position);
  scene.add(sunLight);

  /* ---- worlds with a face, a day side and air ---- */
  const light = new THREE.DirectionalLight('#fff2df', 3.4);
  light.position.set(-30, 14, 30);
  scene.add(light, light.target, new THREE.AmbientLight('#5a74b8', 0.24));
  /** Every world's air, so its light can be kept true as the day of a passage dims and returns. */
  const rims: { m: T.ShaderMaterial; power: number }[] = [];
  const world = (part: number, r: number, face: string, air: string, power: number, extra?: { lit?: string; rough?: number }): T.Group => {
    const g = new THREE.Group(), map = globe(part, r > 1 ? 1024 : 512, face);
    // A world can carry a second painted face that shines by itself (`lit`), so markings on
    // it stay lit on the shadow side too; it is painted and compiled like every other face.
    const ball = new THREE.Mesh(kit.own(new THREE.SphereGeometry(r, 56, 36)), kit.own(new THREE.MeshStandardMaterial({
      map,
      roughness: extra?.rough ?? 0.85,
      ...(extra?.lit ? { emissive: new THREE.Color('#ffffff'), emissiveMap: globe(part, 1024, extra.lit), emissiveIntensity: 0.85 } : {}),
    })));
    ball.name = 'ball';
    const rim = new THREE.Mesh(kit.own(new THREE.SphereGeometry(r * 1.045, 48, 30)), kit.own(new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.BackSide,
      uniforms: { uC: { value: new THREE.Color(air) }, uP: { value: power }, uL: { value: light.position.clone().normalize() } },
      vertexShader: 'varying vec3 vN, vV, vW; void main() { vW = normalize(mat3(modelMatrix) * normal); vN = normalize(normalMatrix * normal); vec4 m = modelViewMatrix * vec4(position, 1.0); vV = normalize(-m.xyz); gl_Position = projectionMatrix * m; }',
      fragmentShader: 'uniform vec3 uC, uL; uniform float uP; varying vec3 vN, vV, vW; void main() { float k = smoothstep(0.0, 0.42, -dot(vN, vV)); float d = 0.12 + 0.88 * smoothstep(-0.35, 0.7, dot(vW, uL)); gl_FragColor = vec4(uC * k * k * d * uP, 1.0); }',
    })));
    rim.scale.setScalar(1.06);
    rims.push({ m: rim.material as T.ShaderMaterial, power });
    g.add(ball, rim);
    return g;
  };

  /* ---- 1: three worlds on one figure of eight, a third of the loop apart ---- */
  const pair = new THREE.Group();
  // Half a unit higher than the old group, and the whole eight tilted 33 degrees (0.57 rad)
  // toward the camera, fixed while the names are readable: Claude rides high in the centre,
  // Arena and Muse lower at the sides, each over its own name at the arrival (below).
  pair.position.set(62, 2.85, -58);
  pair.rotation.set(-0.57, 0, 0.03);
  scene.add(pair);
  const blue = world(1, 1.4, `float l = fb(d * 2.3 + 5.0), m = fb(d * 6.0 + l * 2.0), cl = fb(d * 3.6 + vec3(0.0, fb(d * 5.0) * 1.8, 0.0) + 17.0);
    float land = smoothstep(0.5, 0.54, l + (m - 0.5) * 0.22); c = mix(mix(vec3(0.01, 0.07, 0.24), vec3(0.02, 0.26, 0.42), smoothstep(0.4, 0.52, l)), mix(vec3(0.1, 0.24, 0.12), vec3(0.46, 0.38, 0.24), smoothstep(0.42, 0.66, m)), land);
    c = mix(c, vec3(0.88, 0.93, 1.0), smoothstep(0.78, 0.9, abs(d.y) + (m - 0.5) * 0.25)); c = mix(c, vec3(0.95), smoothstep(0.5, 0.72, cl) * 0.86);`, '#4aa4ff', 1.5);
  const amber = world(1, 1.15, `float w = fb(d * 2.6 + 2.0), m = fb(d * 7.0 + w * 2.6), e = 1.0 - abs(2.0 * fb(d * 4.0 + w + 8.0) - 1.0);
    c = mix(vec3(0.42, 0.13, 0.05), vec3(0.86, 0.46, 0.2), smoothstep(0.34, 0.66, m)); c = mix(c, vec3(0.97, 0.77, 0.52), smoothstep(0.56, 0.78, w)); c *= 0.62 + 0.5 * smoothstep(0.6, 0.95, e); c = mix(c, vec3(1.0, 0.93, 0.85), smoothstep(0.86, 0.93, abs(d.y) + (m - 0.5) * 0.2));`, '#ff9a5a', 1.3);
  // Muse: a pearl-white world, mostly light — no clouds, no continents, no land at all.
  // Electric-blue currents (the blue of its icon, #006eef) stream over the pearl surface,
  // and the same currents are painted again as the shining face, so they stay lit even
  // where the world turns its shadow side to us. Its air is ice-white, never blue.
  const currents = `float w = fb(d * 2.8 + 23.0), m = fb(d * 6.5 + w * 2.2 + 31.0);
    float lon = atan(d.z, d.x);
    float ribbon = smoothstep(0.78, 0.985, 0.5 + 0.5 * sin(lon * 3.0 + d.y * 5.2 + (w - 0.5) * 4.4));
    float thread = smoothstep(0.92, 0.997, 0.5 + 0.5 * sin(lon * 5.0 - d.y * 7.0 + (m - 0.5) * 5.0));
    float cur = clamp(ribbon * 0.85 + thread * 0.65, 0.0, 1.0);`;
  const muse = world(1, 1.35, `${currents}
    c = mix(vec3(0.8, 0.85, 0.92), vec3(0.97, 0.98, 1.0), smoothstep(0.28, 0.72, w));
    c = mix(c, vec3(0.88, 0.93, 0.99), smoothstep(0.45, 0.8, m) * 0.55);
    c = mix(c, vec3(0.0, 0.43, 0.94), cur * 0.92);
    c = mix(c, vec3(0.35, 0.72, 1.0), thread * ribbon * 0.55);`, '#eaf6ff', 1.15, {
    lit: `${currents} c = vec3(0.0, 0.43, 0.94) * cur + vec3(0.2, 0.55, 1.0) * thread * ribbon * 0.6;`,
    rough: 0.55,
  });
  pair.add(blue, amber, muse);
  /**
   * The eight itself (a lemniscate of Gerono, lifted into depth so the crossing passes one
   * world in front of another): x = 4.503 cos u, y = 0.7 sin u cos u, z = 2.05 sin u, the
   * three worlds a third of the loop apart. At the arrival u = 90 degrees Claude stands at
   * 90, Arena at 210 and Muse at 330, so Arena and Muse are 7.8 apart, left and right over
   * their names, and the whole eight is tilted 33 degrees as above. It turns very slowly —
   * 0.032 rad/s, under 13 degrees in the whole pair part — so while the names are readable
   * the order Arena, Claude, Muse never changes and nobody drifts off their name. Radii
   * 1.4, 1.15 and 1.35, none over 1.5. Measured over the whole loop, the closest any two
   * centres ever come is 3.60, a clear gap of at least 0.85 beyond touching; the arrival
   * only ever widens the eight a touch (pairS between 1 and 1.02), so that never shrinks.
   */
  const trio = [
    { g: blue, phase: TAU / 3, spin: 0.12, trail: [0.25, 0.55, 1], flare: glow('#5aa8ff', 4.6, 0, blue), flareSize: 4.6, line: [-4.3, 1.3, -0.8] as [number, number, number] },
    { g: amber, phase: 0, spin: -0.1, trail: [1, 0.55, 0.25], flare: glow('#ffb27a', 4.0, 0, amber), flareSize: 4.0, line: [0, 1.65, 0.4] as [number, number, number] },
    { g: muse, phase: (2 * TAU) / 3, spin: 0.09, trail: [0.82, 0.92, 1], flare: glow('#d9efff', 4.3, 0, muse), flareSize: 4.3, line: [4.3, 1.3, 1.5] as [number, number, number] },
  ];
  // their shared trail: dust all along the eight, coloured by whichever world is nearest on the
  // loop and blending into the next colour between them, so the path itself carries all three
  const NB = kit.n(1500), bp = new Float32Array(NB * 3), bc = new Float32Array(NB * 3), seed = Float32Array.from({ length: NB * 3 }, () => kit.rnd());
  const bg = kit.own(new THREE.BufferGeometry());
  bg.setAttribute('position', new THREE.BufferAttribute(bp, 3));
  bg.setAttribute('color', new THREE.BufferAttribute(bc, 3));
  const bridge = new THREE.Points(bg, kit.own(new THREE.PointsMaterial({ size: 0.19, map: spot, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })));
  bridge.frustumCulled = false;
  pair.add(bridge);

  /* ---- 2: a giant with rings, three moons, stones ---- */
  const giant = new THREE.Group();
  giant.position.set(2, 2.3, -140);
  giant.rotation.set(0.3, 0, -0.24);
  scene.add(giant);
  const big = world(2, 4.1, `float t = fb(vec3(d.x * 2.0, d.y * 9.0, d.z * 2.0) + 4.0), s = fb(vec3(d.x * 5.0 + t * 3.0, d.y * 20.0, d.z * 5.0));
    float y = d.y * 13.0 + (t - 0.5) * 2.6; float st0 = 0.5 + 0.5 * sin(y) * 0.8 + (s - 0.5) * 0.75;
    c = mix(vec3(0.45, 0.27, 0.42), vec3(0.93, 0.72, 0.56), clamp(st0, 0.0, 1.0)); c = mix(c, vec3(1.0, 0.93, 0.8), smoothstep(0.72, 1.05, st0)); c = mix(c, vec3(0.36, 0.3, 0.56), smoothstep(0.62, 1.0, abs(d.y)));
    vec2 o = vec2(atan(d.z, d.x) - 1.1, d.y + 0.3); float st = length(o * vec2(1.0, 2.4)); c = mix(c, vec3(0.86, 0.36, 0.26) * (0.75 + 0.5 * fb(vec3(st * 22.0, t * 6.0, 1.0))), smoothstep(0.34, 0.24, st));`, '#ffb98a', 0.9);
  giant.add(big);
  const ringG = kit.own(new THREE.RingGeometry(5.3, 10.2, 180, 1)), ringM = kit.own(new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { uL: { value: new THREE.Vector3() }, uFade: { value: 1 } },
    vertexShader: 'varying vec3 vP; void main() { vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform vec3 uL; uniform float uFade; varying vec3 vP; ${NOISE}
      void main() { float r = length(vP), k = (r - 5.3) / 4.9; float a = 0.35 + 0.65 * n(vec3(r * 7.0, 1.0, 1.0)); a *= 0.55 + 0.45 * n(vec3(r * 31.0, 5.0, 2.0));
        a *= smoothstep(0.0, 0.05, k) * smoothstep(1.0, 0.93, k) * (1.0 - 0.9 * smoothstep(0.02, 0.0, abs(k - 0.57) - 0.018));
        // the ball throws its shadow over them
        vec3 L = normalize(uL); float along = dot(vP, L); float off = length(vP - L * along); float sh = along < 0.0 ? smoothstep(3.8, 4.4, off) : 1.0;
        gl_FragColor = vec4(mix(vec3(0.72, 0.52, 0.42), vec3(1.0, 0.9, 0.76), n(vec3(r * 3.0, 9.0, 4.0))) * (0.12 + 1.05 * sh), a * 0.86 * uFade);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  }));
  const rings = new THREE.Mesh(ringG, ringM);
  rings.rotation.x = -Math.PI / 2;
  giant.add(rings);
  const moonFace = (a: string, b: string) => `float w = fb(d * 5.0 + 3.0), m = n(d * 9.0) * n(d * 17.0 + 4.0); c = mix(${a}, ${b}, w * 1.3 - 0.15) * (0.55 + 0.6 * smoothstep(0.12, 0.3, m));`;
  const moons = [
    { g: world(2, 0.72, moonFace('vec3(0.05,0.3,0.26)', 'vec3(0.5,0.95,0.8)'), '#5ff0c4', 0.8), r: 7.6, y: 2.1, a: 2.5, w: 0.11 },
    { g: world(2, 0.6, moonFace('vec3(0.12,0.2,0.6)', 'vec3(0.75,0.86,1.0)'), '#7da8ff', 0.9), r: 9.2, y: 3.4, a: 1.35, w: 0.085 },
    { g: world(2, 0.66, moonFace('vec3(0.12,0.12,0.15)', 'vec3(0.8,0.8,0.84)'), '#c8cfe0', 0.45), r: 8.4, y: 1.7, a: 0.35, w: 0.1 },
  ];
  for (const m of moons) scene.add(m.g);
  const NR = kit.n(260), rockG = kit.own(new THREE.IcosahedronGeometry(1, 1)), rp = rockG.attributes.position as T.BufferAttribute;
  for (let i = 0; i < rp.count; i += 1) { const x = rp.getX(i), y = rp.getY(i), z = rp.getZ(i), k = 0.72 + 0.42 * Math.abs(Math.sin(x * 5.1 + y * 3.3) * Math.cos(z * 4.7 + y)); rp.setXYZ(i, x * k, y * k * 0.8, z * k); }
  rockG.computeVertexNormals();
  const rocks = new THREE.InstancedMesh(rockG, kit.own(new THREE.MeshStandardMaterial({ color: '#8c7a6d', roughness: 0.95, flatShading: true })), NR), o = new THREE.Object3D();
  kit.own({ dispose: () => rocks.dispose() });
  for (let i = 0; i < NR; i += 1) {
    const a = kit.rnd() * TAU, r = 12.6 + kit.rnd() * 6.5;
    o.position.set(Math.cos(a) * r, (kit.rnd() - 0.5) * 1.1, Math.sin(a) * r);
    o.rotation.set(kit.rnd() * 6, kit.rnd() * 6, kit.rnd() * 6);
    o.scale.setScalar(0.035 + 0.17 * kit.rnd() ** 3);
    o.updateMatrix();
    rocks.setMatrixAt(i, o.matrix);
  }
  const belt = new THREE.Group();
  belt.add(rocks);
  giant.add(belt);

  /* ---- 3: a galaxy ---- */
  const NG = kit.n(24000), gp = new Float32Array(NG * 3), gc = new Float32Array(NG * 3), gs = new Float32Array(NG), gr = new Float32Array(NG * 4);
  const core = new THREE.Color(warm ? '#ffe9b8' : '#ffdca8'), arm = new THREE.Color(warm ? '#d99a3c' : '#7f9fe8'), knot = new THREE.Color(warm ? '#ff8f4a' : '#ff6fb0'), c = new THREE.Color();
  for (let i = 0; i < NG; i += 1) {
    const bulge = i < NG * 0.2, u = kit.rnd(), r = bulge ? 5.5 * u ** 1.9 : 3 + 36 * u ** 1.25, k = Math.floor(kit.rnd() * 4);
    const wide = (kit.rnd() + kit.rnd() + kit.rnd() - 1.5) * (bulge ? 4 : 0.85 * (1 - r / 60)), a = bulge ? kit.rnd() * TAU : (k / 4) * TAU + Math.log(r / 2.2) * 2.35 + wide;
    gp.set([Math.cos(a) * r, (kit.rnd() + kit.rnd() - 1) * (bulge ? 2.6 * (1 - u * 0.8) : 0.75), Math.sin(a) * r], i * 3);
    c.copy(core).lerp(arm, smooth(3, 15, r));
    if (!bulge && kit.rnd() > 0.93) c.copy(knot);
    const b = (bulge ? 0.4 : 1.7) * (0.26 + 0.6 * kit.rnd() ** 2) * (1 - 0.66 * Math.min(1, r / 40)) * (1 - 0.55 * Math.min(1, Math.abs(wide)));
    gc.set([c.r * b, c.g * b, c.b * b], i * 3);
    gs[i] = 0.3 + 1.1 * kit.rnd() ** 9 + (bulge ? 0.25 : 0);
    // where this grain lies in the rings of the giant (angle, distance, height), and when it lifts off
    gr.set([kit.rnd() * TAU, 5.4 + 4.7 * Math.sqrt(kit.rnd()), (kit.rnd() - 0.5) * 0.16, kit.rnd()], i * 4);
  }
  const galG = kit.own(new THREE.BufferGeometry());
  galG.setAttribute('position', new THREE.BufferAttribute(gp, 3));
  galG.setAttribute('color', new THREE.BufferAttribute(gc, 3));
  galG.setAttribute('aRing', new THREE.BufferAttribute(gr, 4));
  galG.setAttribute('aS', new THREE.BufferAttribute(gs, 1));
  const galM = kit.own(new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, vertexColors: true, uniforms: { uT: { value: 0 }, uH: { value: 800 }, uMap: { value: spot }, uShow: { value: 0 }, uGo: { value: 1 }, uStar: { value: 0 }, uRing: { value: new THREE.Matrix4() }, uSun: { value: new THREE.Vector3() } },
    // Near the middle it turns faster, a little: the arms stay arms. uGo 0: every grain is still in the rings (or, with uStar, in the star).
    vertexShader: `attribute float aS; attribute vec4 aRing; uniform float uT, uH, uShow, uGo, uStar; uniform mat4 uRing; uniform vec3 uSun; varying vec3 vC;
      void main() { float r = length(position.xz), a = uT * (0.016 + 0.05 / (1.0 + r * 0.35)); float s = sin(a), k = cos(a); vec3 p = vec3(position.x * k - position.z * s, position.y, position.x * s + position.z * k);
        float dim = 1.0;
        if (uGo < 1.0) {
          float w = mix(aRing.w * 0.38, r / 60.0, uStar), e = clamp((uGo - w) / 0.62, 0.0, 1.0); e = e * e * e * (e * (e * 6.0 - 15.0) + 10.0);
          float b = aRing.x + uT * 0.02 + e * 1.1;
          vec3 from = mix((uRing * vec4(cos(b) * aRing.y, sin(b) * aRing.y, aRing.z, 1.0)).xyz, uSun + normalize(position + vec3(0.001)) * 2.4, uStar);
          float lift = e * (1.0 - e) * 4.0;
          p = mix(from, p, e) + vec3(sin(aRing.x), 0.55 + aRing.w, cos(aRing.x)) * lift * mix(7.0, 3.0, uStar);
          dim = mix(smoothstep(0.0, 0.16, uGo) * mix(0.13, 1.0, e * e), smoothstep(0.0, 0.2, e), uStar);
        }
        vec4 m = modelViewMatrix * vec4(p, 1.0); gl_Position = projectionMatrix * m; float d = max(0.1, -m.z);
        gl_PointSize = clamp(aS * uH * 0.72 / d, 1.0, 22.0); vC = color * uShow * dim * smoothstep(0.6, 3.0, d); }`,
    fragmentShader: 'uniform sampler2D uMap; varying vec3 vC; void main() { gl_FragColor = vec4(vC * texture2D(uMap, gl_PointCoord).r, 1.0); }',
  }));
  const galaxy = new THREE.Group(), gal = new THREE.Points(galG, galM);
  gal.frustumCulled = false;
  galaxy.position.set(-60, -3, -240);
  galaxy.rotation.set(0.1, 0, -0.2);
  galaxy.add(gal);
  const heart = glow(warm ? '#ffd48a' : '#ffcf9a', 30, 0, galaxy), heart2 = glow('#ffffff', 9, 0, galaxy);
  scene.add(galaxy);

  /* The face-painting shaders live on the little page above, never in the main scene, so the
   * compileAsync that Tool3D runs on the scene never sees them: left alone, each one compiles
   * on its first strip, in the middle of a passage, and the flight hitches. Compile them all
   * here instead, Muse's included, under the very state they paint in — NoToneMapping with
   * their own render target bound — because the program cache keys on both: compiled any other
   * way, the first strip would miss the cache and compile again anyway. The opening pays for
   * it, once, while the flat picture is still up; no passage ever waits for a shader. */
  {
    const tone = renderer.toneMapping;
    renderer.toneMapping = THREE.NoToneMapping;
    const jobs = painters.map(({ m, rt }) => {
      quad.material = m;
      renderer.setRenderTarget(rt);
      return renderer.compileAsync(page, flat);
    });
    await Promise.all(jobs);
    renderer.setRenderTarget(null);
    renderer.toneMapping = tone;
    // The three worlds are painted whole here too, while the flat picture is still up:
    // left to the strip-by-strip painting below, a slow computer can reach the passage
    // to them with strips still missing, and finishing them in the first frame of the
    // passage (paintFor at the change of part) makes the faces jump into being.
    paintFor(1);
  }

  /* ---- a probe that is on its way too ---- */
  const probe = new THREE.Group();
  {
    const add = (g: T.BufferGeometry, m: T.Material, x = 0, y = 0, z = 0): T.Mesh => { const q = new THREE.Mesh(kit.own(g), m); q.position.set(x, y, z); probe.add(q); return q; };
    const foil = kit.own(new THREE.MeshStandardMaterial({ color: '#e0a94a', metalness: 0.7, roughness: 0.35, emissive: '#4a2c06' })), cell = kit.own(new THREE.MeshStandardMaterial({ color: '#203a7a', metalness: 0.4, roughness: 0.3, emissive: '#0a1638' })), white = kit.own(new THREE.MeshStandardMaterial({ color: '#eef1f6', roughness: 0.5, side: THREE.DoubleSide }));
    add(new THREE.CylinderGeometry(0.16, 0.16, 0.3, 8), foil);
    for (const s of [1, -1]) { add(new THREE.CylinderGeometry(0.012, 0.012, 0.2, 6), white, s * 0.25).rotation.z = Math.PI / 2; for (const k of [0, 1, 2]) add(new THREE.BoxGeometry(0.28, 0.012, 0.3), cell, s * (0.49 + k * 0.3)); }
    const dish = add(new THREE.SphereGeometry(0.24, 24, 8, 0, TAU, 0, 0.95), white, 0, 0.03, 0);
    dish.rotation.x = Math.PI;
    dish.position.y = 0.42;
    add(new THREE.CylinderGeometry(0.008, 0.008, 0.36, 6), white, 0, 0.32);
    await weld(kit, probe);
  }
  scene.add(probe);
  /** Where it is seen from the camera, for each part: never behind the words. */
  const PROBE: [number, number, number][] = [[5.9, 3.7, -13], [6.1, 3.5, -13], [5.7, 3.8, -13], [6.2, 3.5, -13]];
  const probeAt = new THREE.Vector3(...PROBE[first.act]);

  /* ---- light that sweeps over the picture: one plane in front of everything, only while it is needed ---- */
  const sweepM = kit.own(new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, toneMapped: false,
    uniforms: { uK: { value: 0 }, uP: { value: 0 }, uC: { value: new THREE.Color() }, uA: { value: 1 }, uWay: { value: 1 } },
    vertexShader: 'varying vec2 vP; void main() { vP = position.xy; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `uniform float uK, uP, uA, uWay; uniform vec3 uC; varying vec2 vP;
      void main() { float x = vP.x * uA * uWay + vP.y * 0.34, at = mix(-1.5 * uA - 0.4, 1.5 * uA + 0.4, uK), d = x - at;
        float edge = exp(-d * d * 14.0), veil = exp(-d * d * (d < 0.0 ? 0.9 : 3.0));
        gl_FragColor = vec4(uC * (edge * 0.34 + veil * 0.3) * uP, 1.0); }`,
  }));
  const sweep = new THREE.Mesh(quad.geometry, sweepM);
  sweep.frustumCulled = false;
  sweep.renderOrder = 50;
  sweep.visible = false;
  scene.add(sweep);

  /* ---- the flight ---- */
  /** How long the camera is on its way, seconds. */
  const LONG = 2.6;
  /** The curve of each passage, from the lower part to the higher one: how far it swings out, and how much it leans. */
  const SWING: { by: [number, number, number]; look: [number, number, number]; lean: number }[] = [
    { by: [-9, 0.5, -3], look: [-6, 0.6, 6], lean: -0.16 },
    // The eclipse swing lifts over the eight (by y 4, not down through it): unbended it
    // passes 5.3 from their centre, beside Claude, and the bend below is only a guard.
    { by: [13, 4, 1], look: [3, -0.5, 4], lean: 0.17 },
    { by: [9, -3, 5], look: [-2, 2, -6], lean: -0.14 },
  ];
  const HOME = { by: [0, 26, 34] as [number, number, number], look: [0, 0, 0] as [number, number, number], lean: 0.1 };
  let act = first.act, from = act, tall = 1, tallTo = 1, wide = 1, wideTo = 1, sized = false, passed = false, replay = false, mine = 99, soft = 0;
  /** The picture's own slow time: it stops with the film, so pausing or closing freezes the worlds too. */
  let tt = -1, seenTime: (() => number) | undefined;
  /** What the picture was like when a passage began, so that one cut short flows into the next: every light and
   *  veil is captured where it stands and blended into the new passage, never switched. */
  let fov0 = 42, lean0 = 0, lean = 0, day0 = 1, day = 1, calm0 = 1, calm = 1;
  let galGo = 1, galGo0 = 1, galShow = 0, galShow0 = 0, starMix = 0, star0 = 0, ringFade = 1, ringFade0 = 1;
  let pairS = 1, pairS0 = 1, sweepK = 0, sweepK0 = 0, sweepP = 0, sweepP0 = 0, sweepWay = 1, sweepWay0 = 1;
  let heartOf = 0, heart0 = 0, flare = 0, flare0 = 0, ward = 1, ward0 = 1;
  /** How far the three worlds have left the eight for the eclipse line (0 on the eight,
   *  1 in a line), captured when a part begins like every veil, so a press in the middle
   *  of the aligning never snaps them from one shape to the other. */
  let align = 0, align0 = 0;
  /** Where the eight stands on its loop, and how far that is from where the film wants it:
   *  the error is captured when a part begins and melts away over the passage, so every
   *  arrival at the worlds lands on the same picture (Claude 90, Arena 210, Muse 330)
   *  however the film was pressed, and nothing ever jumps. */
  let uNow = Math.PI / 2, phaseErr = 0, phaseErr0 = 0;
  /** How much the camera sways: almost none while the names stand, so the worlds stay
   *  fixed over them; captured and blended like every veil, never switched. */
  let swayF = 1, swayF0 = 1;
  /** How much the whole eight shrinks for the shape of the window (see resize). */
  let sResp = 1, sTo = 1;
  const stays = [false, false, false, false];
  /** How much of the countable dust is drawn, and how much the pacer asked for: it is
   *  eased to in update, so losing sharpness on a slow computer thins the galaxy and
   *  the stars out over a moment instead of switching a share of them off in one frame. */
  let share = 1, shareTo = 1;
  let swing = SWING[0], back = 1;
  const V = (a: [number, number, number]) => new THREE.Vector3(...a);
  const at = V(STOPS[act].at), to = V(STOPS[act].to), p0 = at.clone(), v0 = new THREE.Vector3(), l0 = to.clone(), w0 = new THREE.Vector3(), p1 = new THREE.Vector3(), l1 = new THREE.Vector3(), by = new THREE.Vector3(), look = new THREE.Vector3(), before = at.clone(), wasTo = to.clone(), speed = new THREE.Vector3(), turnBy = new THREE.Vector3(), p = new THREE.Vector3(), hold = new THREE.Vector3(), q = new THREE.Quaternion();
  const ringAt = new THREE.Matrix4(), inGalaxy = new THREE.Matrix4(), size = new THREE.Vector2(), warmLight = new THREE.Color('#ffb36a'), blueLight = new THREE.Color(warm ? '#ffcf7a' : '#4f86ff'), sweepC0 = new THREE.Color(), raw = new THREE.Vector3(), fwd = new THREE.Vector3(), rel = new THREE.Vector3();
  galaxy.updateMatrixWorld(true);
  inGalaxy.copy(galaxy.matrixWorld).invert();
  galM.uniforms.uSun.value.copy(sun.position).applyMatrix4(inGalaxy);
  const sunShine = sunLight.intensity, dayLight = light.intensity;
  /** One curve for place, speed and rest: it goes on with the speed it has, so a passage that is interrupted does not jerk. */
  const glide = (out: T.Vector3, a: T.Vector3, v: T.Vector3, b: T.Vector3, k: number): T.Vector3 => {
    const k3 = k * k * k, e = k3 * (10 + k * (-15 + 6 * k)), g = k - k3 * (6 + k * (-8 + 3 * k));
    return out.copy(a).multiplyScalar(1 - e).addScaledVector(v, g * LONG).addScaledVector(b, e);
  };
  return {
    scene,
    camera,
    exposure: 1.05,
    maxPixels: 1_500_000,
    get fps() {
      // The end stands for a long time behind a page of text.
      return act === 3 && mine > 12 ? 60 : Infinity;
    },
    settle() {
      paintFor(3);
    },
    ease(asked) {
      shareTo = asked;
    },
    resize(w, h) {
      wideTo = w / h;
      tallTo = Math.max(1, Math.min(1.75, 1.35 / wideTo));
      // The eight shrinks just enough for the window: never wider than 0.9 of the
      // half-width (at 390x844 that is a shrink to 0.59, rim included, nothing cut), and
      // on a wide window just enough that Arena and Muse still stand over their names,
      // whose centres the words place by the same sums as credits.css.
      const person = Math.max(72, Math.min(92, Math.max(56, w * 0.07)));
      const join = w <= 480 ? 30 : Math.min(120, Math.max(40, w * 0.09));
      const gap = w <= 480 ? 10 : Math.min(58, Math.max(14, w * 0.04));
      const nameAt = ((3 * person + 2 * join + 4 * gap) / 2 - person / 2) / (w / 2);
      sTo = Math.min(1, 0.73 * tallTo * wideTo, (nameAt * tallTo * wideTo) / 0.747);
      if (!sized) { sized = true; wide = wideTo; tall = tallTo; sResp = sTo; }
      starM.uniforms.uSize.value = Math.max(1.4, h / 420);
      galM.uniforms.uH.value = renderer.getDrawingBufferSize(size).y;
    },
    update(f, d) {
      const since = d.time ? d.time() : 99, step = Math.max(0, since - (since < mine ? 0 : mine));
      mine = since;
      if (tt < 0) tt = f.t;
      else if (!d.held) tt += f.dt;
      // A new shape for the window is flown to, not jumped to, and only while the film runs.
      if (step > 0) { const g = follow(2.5, step); tall += (tallTo - tall) * g; wide += (wideTo - wide) * g; sResp += (sTo - sResp) * g; }
      // The dust thins or thickens over about a second of film, never in one frame.
      if (share !== shareTo) {
        share += (shareTo - share) * (step > 0 ? follow(2.5, step) : 1);
        if (Math.abs(shareTo - share) < 0.002) share = shareTo;
        starG.setDrawRange(0, Math.round(NS * share) * 2);
        galG.setDrawRange(0, Math.round(NG * share));
      }
      // A part asked for again where it stands: the clock of the film began anew (a new reading of it), so the
      // camera glides out from where it is and back to the same place instead of snapping to its start.
      // Where the eight wants to stand in each part, on the film's own clock: the arrival
      // picture (u = 90 degrees) at the end of the passage into the worlds, turning at
      // 0.032 rad/s from there, and the same line read backwards into the star part and
      // forwards into the giant and the galaxy, so the ordinary film never has an error
      // to melt and a press only ever bends the turn, never breaks it.
      const phaseWant = (a: number, t: number): number => Math.PI / 2 + 0.032 * (a === 0 ? t - 8.8 : a === 1 ? t - LONG : a === 2 ? 4.4 + t : 11.4 + t);
      const again = d.act === act && !!d.time && !!seenTime && d.time !== seenTime;
      seenTime = d.time;
      if (d.act !== act || again) {
        const s1 = STOPS[d.act];
        l1.set(s1.to[0], s1.to[1], s1.to[2]);
        p1.set(s1.at[0], s1.at[1], s1.at[2]).sub(l1).multiplyScalar(tall).add(l1);
        from = act;
        act = d.act;
        replay = again;
        passed = false;
        p0.copy(at);
        l0.copy(to);
        // Never faster than a flight is: a click in the middle of a jump of the clock must not throw the camera away.
        // Speed that points away from where it is now going is damped, so turning around bends instead of jerking.
        v0.copy(speed).clampLength(0, 90);
        w0.copy(turnBy).clampLength(0, 90);
        const damp = (v: T.Vector3, a: T.Vector3, b: T.Vector3): void => {
          rel.copy(b).sub(a);
          if (rel.lengthSq() < 0.01) return;
          rel.normalize();
          const par = v.dot(rel);
          if (par < 0) v.addScaledVector(rel, -par * 0.65);
        };
        damp(v0, p0, p1);
        damp(w0, l0, l1);
        w0.multiplyScalar(1 / 1.12); // the look runs a little ahead of the flight; its speed is still the speed it had
        fov0 = camera.fov;
        lean0 = lean;
        day0 = day;
        calm0 = calm;
        galGo0 = galGo; galShow0 = galShow; star0 = starMix; ringFade0 = ringFade;
        pairS0 = pairS; sweepK0 = sweepK; sweepP0 = sweepP; sweepWay0 = sweepWay;
        sweepC0.copy(sweepM.uniforms.uC.value);
        heart0 = heartOf; flare0 = flare; ward0 = ward; swayF0 = swayF; align0 = align;
        phaseErr0 = ((uNow - phaseWant(d.act, since) + Math.PI) % TAU + TAU) % TAU - Math.PI;
        // What is in the picture does not vanish because somebody pressed twice: it goes out of sight by itself.
        stays[0] = sun.visible;
        stays[1] = pair.visible;
        stays[2] = giant.visible;
        stays[3] = galaxy.visible;
        const near = Math.abs(act - from) === 1, i = Math.min(act, from);
        swing = replay ? (act < 3 ? SWING[act] : HOME) : near ? SWING[i] : HOME;
        back = !replay && near && act < from ? -1 : 1;
        // Paint the next part's faces now, while they are still out of the picture, not
        // when their own passage begins: finishing a face in the first frame that shows
        // it is a jump (the film test caught one at the start of the last passage).
        paintFor(Math.min(3, act + 1));
      } else if (f.dt && todo.length) todo.shift()!.paint();
      const s = STOPS[act], k = passed ? 1 : clamp01(since / LONG), homeAct = act === from, flying = !homeAct || replay;
      l1.set(s.to[0], s.to[1], s.to[2]);
      p1.set(s.at[0], s.at[1], s.at[2]).sub(l1).multiplyScalar(tall).add(l1);
      if (!flying) {
        at.copy(p1);
        to.copy(l1);
        // The opening comes a little nearer, slowly.
        if (d.time && act === 0) at.z += 2.6 * (1 - smooth(0, 5, since)) ** 2;
      } else {
        // The camera does not cross a passage at an even pace: it is staged so the
        // signals happen in front of it, not behind it. Measured on the old even pace,
        // at the first ignite (0.32) the worlds were still 82 away — 13px tall in a
        // 640x400 window, invisible while their names lit — and at the eclipse align
        // (0.38) the camera had already flown past the worlds and was looking away
        // from them (121 degrees), so no alignment could ever be seen. Now: to the
        // worlds the flight is front-loaded and the arrival is a long slow approach
        // (at the ignites — moved to 0.38/0.53/0.68, when the camera is truly near — the worlds stand about 68, 55 and 22 away, the first lit by its flare); back to the star it
        // lingers while the light is taken back, then leaves; to the giant it first
        // only pulls back a little and watches the worlds align and the camera thread
        // their line at 0.55, and only then flies on; coming back it mirrors that.
        // The curve itself is the same, only its timing: kk is where along it we are.
        const ss = (x: number): number => { const c = clamp01(x); return c * c * c * (10 + c * (-15 + 6 * c)); };
        const eclipseKk = (x: number): number => (x < 0.55 ? 0.18 * ss(x / 0.55) : 0.18 + 0.82 * ss((x - 0.55) / 0.45));
        // To the worlds in three beats, because a plain front-load whipped past the sun
        // so fast the picture jumped (the film test: diff 76 at 700ms, the sun filling
        // the frame at 300ms and gone at 400ms): linger on the slingshot past the sun,
        // rush to the worlds, then a long slow settle onto the names.
        const slingshotKk = (x: number): number => (x < 0.3 ? x : x < 0.5 ? 0.3 + 0.12 * ss((x - 0.3) / 0.2) : x < 0.85 ? 0.42 + 0.5 * ss((x - 0.5) / 0.35) : 0.92 + 0.08 * ss((x - 0.85) / 0.15));
        const kk = replay || Math.abs(act - from) !== 1 ? k
          : from === 0 && act === 1 ? slingshotKk(k)
          : from === 1 && act === 0 ? k ** 2.6
          : from === 1 && act === 2 ? eclipseKk(k)
          : from === 2 && act === 1 ? 1 - eclipseKk(1 - k)
          : k;
        const out = kk * (1 - kk) * 4;
        // A replay swings out and back to the same place: gentler, or the sun fills the
        // frame and leaves it in one picture (the film test caught diff 52 at 1600ms).
        const bump = out * out * (1 + (0.5 - kk) * 0.5) * (replay ? 0.55 : 1);
        glide(at, p0, v0, p1, kk).addScaledVector(by.set(swing.by[0] * back, swing.by[1], swing.by[2]), bump);
        glide(to, l0, w0, l1, Math.min(1, kk * 1.12)).addScaledVector(look.set(swing.look[0], swing.look[1], swing.look[2]), bump * (back > 0 ? 1 : 0.4));
        if (k >= 1) passed = true;
      }
      if (act === 3) at.z -= 9 * smooth(0, 1, clamp01((since - LONG) / 16)) * (d.time ? 1 : 0);
      const fresh = flying ? 1 - smooth(0, 0.4, k) : 0, blend = flying ? 1 - fresh : 1;
      phaseErr = flying ? phaseErr0 * (1 - smooth(0, 1, k)) : 0;
      uNow = d.time ? phaseWant(act, since) + phaseErr : Math.PI / 2;
      swayF = mix(swayF0, act === 1 ? 0.08 : 1, blend);
      lean = flying ? swing.lean * back * Math.sin(k * Math.PI) ** 2 + lean0 * fresh : 0;
      calm = !flying ? smooth(0, 2, since) : Math.max(calm0 * fresh, smooth(LONG * 0.75, LONG + 1.4, since));
      if (d.held || !d.time) { speed.set(0, 0, 0); turnBy.set(0, 0, 0); }
      else if (step > 0.0005) {
        // Speed smoothed over a few pictures: one long picture must not read as a lurch, nor be captured as one.
        const g = 1 - Math.exp(-step / 0.07);
        speed.lerp(raw.copy(at).sub(before).divideScalar(step), g);
        turnBy.lerp(raw.copy(to).sub(wasTo).divideScalar(step), g);
      }
      before.copy(at);
      wasTo.copy(to);
      camera.position.copy(at);
      // A passage cut short can send the camera straight past the star on its way somewhere else, and the star
      // fills the picture and is gone in one step. Bend around it, except on the star's own passage, where the
      // close pass is the point and the sweep of light covers it. The bend is captured and blended like every
      // veil above, so pressing again in the middle of it never snaps the camera.
      const sunPass = Math.min(act, from) === 0 && Math.max(act, from) === 1 && act !== from;
      // Even on the sun's own passage the bend keeps most of its strength: a closer pass
      // filled the frame with the sun and then lost it in one picture (diff 53).
      ward = flying ? mix(ward0, sunPass ? 0.8 : 1, smooth(0, 0.15, k)) : sunPass ? 0.8 : 1;
      rel.copy(at).sub(sun.position);
      const sunD = rel.length();
      if (ward > 0 && sunD > 0.001 && sunD < 12) camera.position.addScaledVector(rel, (ward * 1.2 * (12 - sunD) ** 2) / (12 * sunD));
      camera.position.x += (f.px * 1.1 + Math.sin(tt * 0.17) * 0.5) * calm * swayF;
      camera.position.y += (f.py * 0.7 + Math.sin(tt * 0.23) * 0.3) * calm * swayF;
      // On a narrow window the eight also sits lower, so it does not float far above the
      // title once it has shrunk to fit; the drop follows the smoothed shape, no jump.
      pair.position.y = 2.85 - 9.5 * clamp01((0.65 - wide) / 0.65);
      pair.scale.setScalar(sResp);
      // The eclipse passage flies beside the three worlds, never through them. The swing
      // itself passes 5.3 from their centre going forwards and 11.9 coming back, and this
      // bend around the whole eight is the guard for every other way in — a jump, a press
      // in the middle of a passage, any speed the glide was captured with, any shape of
      // window: the push fades to nothing 12 away with no step in it, and wherever the
      // camera was headed it ends at least 8.17 from their centre, which is at least 3.58
      // from every world's centre (none stands farther than 4.60 from the middle) and at
      // least 2.03 clear of the nearest rim, at every moment of the loop.
      rel.copy(camera.position).sub(pair.position);
      const pairD = rel.length();
      if (pairD < 12) {
        if (pairD > 0.001) camera.position.addScaledVector(rel, (9.4 * (1 - pairD / 12) ** 2) / pairD);
        else camera.position.add(hold.set(0, 3.1, 8.8));
      }
      camera.lookAt(to);
      if (lean) camera.quaternion.multiply(q.setFromAxisAngle(hold.set(0, 0, 1), lean));
      const go = flying ? Math.sin(k * Math.PI) ** 2 : 0, fast = Math.min(1, speed.length() / 90) * (k < 1 ? 1 : 0);
      camera.fov = 42 + go * 17 + (fov0 - 42) * fresh;
      camera.updateProjectionMatrix();
      sky.position.copy(camera.position);
      sky.rotation.y = tt * 0.0015;
      starM.uniforms.uCam.value.copy(camera.position);
      starM.uniforms.uGo.value.copy(speed).multiplyScalar(-0.05 * fast);
      lines.visible = fast > 0.02;

      const over = flying ? k : 1;
      fwd.copy(to).sub(at).normalize();
      const behind = (o: T.Object3D): boolean => rel.copy(o.position).sub(at).dot(fwd) < 0;
      const near = (i: number, o: T.Object3D): boolean => act === i || ((from === i || stays[i]) && (over < 1 || !behind(o)));
      sun.visible = near(0, sun);
      pair.visible = near(1, pair);
      giant.visible = near(2, giant);
      for (const m of moons) m.g.visible = giant.visible;
      galaxy.visible = near(3, galaxy) || act === 2;

      /* light */
      const first01 = Math.min(act, from) === 0 && Math.max(act, from) === 1 && act !== from;
      const swept = sweepP0 > 0.001, sweepTo = k * k * (3 - 2 * k), wayTo = back > 0 ? 1 : -1;
      sweepK = mix(swept ? sweepK0 : sweepTo, sweepTo, blend);
      sweepP = mix(sweepP0, go * (first01 ? 1 : 0.55), blend);
      sweepWay = mix(swept ? sweepWay0 : wayTo, wayTo, blend);
      sweep.visible = sweepP > 0.001;
      if (sweep.visible) {
        sweepM.uniforms.uK.value = sweepK;
        sweepM.uniforms.uP.value = sweepP;
        sweepM.uniforms.uWay.value = sweepWay;
        sweepM.uniforms.uA.value = wide;
        sweepM.uniforms.uC.value.lerpColors(sweepC0, first01 ? warmLight : blueLight, swept ? blend : 1);
      }
      // Dawn on the worlds that come: their day begins when the camera arrives. On the
      // two passages that belong to the three worlds the dimming is shallower (0.42, not
      // 0.75): at full depth the worlds were at a quarter of their light exactly while
      // they were meant to ignite and to align, and could not be read at all.
      const worldPassage = Math.abs(act - from) === 1 && Math.min(act, from) <= 1 && Math.max(act, from) <= 2 && act !== from;
      day = homeAct ? 1 : 1 - (worldPassage ? 0.42 : 0.75) * smooth(0, 0.3, k) * (1 - smooth(0.42, 1, k)) + (day0 - 1) * fresh;
      light.intensity = dayLight * day;
      // The air of every world and the giant's rings take their light from the same place the
      // balls do, refreshed every picture — giant included, visible or not, so the eclipse
      // never shows a ring lit from where the light used to be — and they dim with the day of
      // the passage instead of glowing on through the eclipse at full strength.
      const dim = 0.65 + 0.35 * day;
      for (const rim of rims) {
        rim.m.uniforms.uL.value.copy(light.position).sub(light.target.position).normalize();
        rim.m.uniforms.uP.value = rim.power * dim;
      }
      rings.updateWorldMatrix(true, false);
      ringM.uniforms.uL.value.copy(light.position).sub(light.target.position).applyQuaternion(rings.getWorldQuaternion(q).invert());

      flare = mix(flare0, act === 0 && d.time ? Math.exp(-Math.max(0, since - (homeAct ? 0.25 : LONG * 0.8)) * 1.5) * smooth(0, homeAct ? 0.35 : LONG * 0.9, since) : 0, blend);
      sunLight.intensity = sunShine * (1 + flare * 0.5);
      if (sun.visible) {
        sunM.uniforms.uT.value = corona.uniforms.uT.value = tt;
        corona.uniforms.uF.value = 1 + flare * 0.5;
        for (const x of small) x.o.rotation.y = x.a + tt * x.w;
        for (let i = 0; i < arcs.length; i += 1) arcs[i].scale.y = 1 + 0.035 * Math.sin(tt * 0.9 + i * 2) + flare * 0.2;
        sun.rotation.y = tt * 0.02;
      }
      if (pair.visible) {
        // The eight stands where the film's clock puts it (uNow, above): on arrival Claude
        // at 90 degrees in the centre, Arena at 210 on the left, Muse at 330 on the right,
        // then under 13 degrees of turn in the whole part, so the order holds while the
        // names are readable. It settles in from a touch wider, never narrower, and is
        // exactly its measured size at the arrival itself.
        const u0 = uNow, S = pairS = mix(pairS0, act === 1 ? mix(1.02, 1, smooth(0, LONG, since)) : 1, blend);
        const onEight = (u: number, out: T.Vector3): void => {
          out.set(4.503 * Math.cos(u) * S, 0.7 * Math.sin(u) * Math.cos(u) * S, 2.05 * Math.sin(u) * S);
        };
        // The eclipse line: leaving for the giant, the three worlds leave the eight and
        // stand in a line — Arena, Claude, Muse, the middle one a touch higher and each
        // a step nearer — by the align signal (0.38), hold it while the camera threads
        // the line at 0.55, and only then fall behind. Coming back they start in the
        // line and open onto the eight again as the camera settles. The dust of the
        // eight fades as they leave it, so no trail hangs where no world is.
        const alignTo = act === 2 && from === 1 ? smooth(0.05, 0.38, k)
          : act === 1 && from === 2 ? 1 - smooth(0.35, 0.85, k)
          : act === 2 ? 1 : 0;
        align = mix(align0, alignTo, blend);
        (bridge.material as T.PointsMaterial).opacity = 1 - align * 0.88;
        // The signal flares: each world lights as the camera arrives from the star, all
        // three together as the camera threads their line on the way to the giant (the
        // thread, 0.55 — at the old eclipse instant, 0.78, the camera is long past them
        // and looking at the giant, so that flare was never seen), together again as it
        // comes back, and out one by one, last lit first, on the way back to the star.
        // A wide, soft bell, never a switch, and a strong one: at the first ignite the
        // world itself is still small, and the flare is the light the name lands on.
        const arriving = act === 1 && from === 0, leaving = act === 2 && from === 1;
        const returning = act === 1 && from === 2, goingDark = act === 0 && from === 1;
        for (let wI = 0; wI < trio.length; wI += 1) {
          const w = trio[wI];
          onEight(u0 + w.phase, w.g.position);
          if (align > 0.001) {
            w.g.position.x = mix(w.g.position.x, w.line[0] * S, align);
            w.g.position.y = mix(w.g.position.y, w.line[1] * S, align);
            w.g.position.z = mix(w.g.position.z, w.line[2] * S, align);
          }
          w.g.children[0].rotation.y = tt * w.spin;
          const at = arriving ? COSMOS_SIGNALS.ignite[wI] : leaving ? 0.55 : returning ? COSMOS_SIGNALS.eclipse : goingDark ? 1 - COSMOS_SIGNALS.ignite[wI] : -9;
          const dK = (k - at) / 0.15, bell = flying && at > 0 ? Math.exp(-dK * dK) : 0;
          w.flare.material.opacity = 0.85 * bell;
          w.flare.scale.setScalar(w.flareSize * (1 + 1.6 * bell));
        }
        for (let i = 0; i < NB; i += 1) {
          const v = seed[i * 3] * TAU + tt * 0.03, j = seed[i * 3 + 2] - 0.5, spread = 0.2 + 0.3 * seed[i * 3 + 1];
          onEight(v, hold);
          bp[i * 3] = hold.x + j * spread;
          bp[i * 3 + 1] = hold.y + (seed[i * 3 + 1] - 0.5) * spread;
          bp[i * 3 + 2] = hold.z + ((seed[i * 3] * 7) % 1 - 0.5) * spread;
          // The whole eight is lit, coloured by whichever world is nearest on the loop —
          // Arena blue, Claude orange, Muse pearl-white and electric — blending into the
          // next colour between them, and brighter than it was. But the dust fades out as
          // it reaches a world, so no dot ever sits on a face: the trail passes behind
          // each world and comes out the other side.
          let rC = 0, gC = 0, bC = 0, wSum = 0, nearest = 0;
          for (const w of trio) {
            const cos = Math.cos(v - u0 - w.phase), near = Math.max(0, cos) ** 6;
            nearest = Math.max(nearest, cos);
            rC += w.trail[0] * near;
            gC += w.trail[1] * near;
            bC += w.trail[2] * near;
            wSum += near;
          }
          const fade = 0.08 + 0.92 * (1 - smooth(0.82, 0.985, nearest));
          const b = (0.55 + 0.85 * Math.min(1, wSum)) * (0.55 + 0.45 * seed[i * 3 + 2]) * fade;
          bc[i * 3] = (rC / Math.max(wSum, 0.001)) * b;
          bc[i * 3 + 1] = (gC / Math.max(wSum, 0.001)) * b;
          bc[i * 3 + 2] = (bC / Math.max(wSum, 0.001)) * b;
        }
        bg.attributes.position.needsUpdate = bg.attributes.color.needsUpdate = true;
      }
      if (giant.visible) {
        big.children[0].rotation.y = tt * 0.05;
        belt.rotation.y = tt * 0.018;
        for (const m of moons) {
          const a = m.a + tt * m.w * 0.5;
          m.g.position.set(giant.position.x + Math.cos(a) * m.r, giant.position.y + m.y * Math.sin(a + 0.6), giant.position.z + Math.abs(Math.sin(a)) * m.r * 0.8 + 2);
          m.g.children[0].rotation.y = tt * 0.1;
        }
      }
      /* the galaxy: out of the rings, or back into them; to begin again, into the star */
      const u = galM.uniforms, rise = act === 3 && from === 2, fall = act === 2 && from === 3, home = act === 0 && from === 3;
      const formed = rise ? clamp01(since / (LONG + 1.1)) : fall ? 1 - over : home ? 1 - clamp01(k * 1.15) : 1;
      galGo = mix(galGo0, formed, blend);
      starMix = mix(star0, home ? 1 : 0, blend);
      u.uGo.value = galGo;
      u.uStar.value = starMix;
      if (galaxy.visible && galGo < 1) {
        giant.updateMatrixWorld(true);
        u.uRing.value.copy(ringAt.multiplyMatrices(inGalaxy, rings.matrixWorld));
      }
      const show = rise || fall || home ? 1 : act === 3 ? (homeAct ? 1 : smooth(0.35, 0.95, k)) : from === 3 ? 1 - smooth(0, 0.6, k) : 0.2;
      soft = act === 2 && !fall ? 0.2 : show;
      u.uT.value = tt;
      galShow = mix(galShow0, fall ? mix(2.4, 0.3, smooth(0, 0.8, k)) : home ? 2.4 : from === 3 && act !== 3 ? 2.4 * soft : soft * (act === 3 ? 1.5 + 0.9 * smooth(0.4, 1, k) : 1.5), blend);
      u.uShow.value = galShow;
      if (galShow < 0.01 && act !== 2 && act !== 3) galaxy.visible = false;
      heartOf = mix(heart0, (rise ? smooth(0.55, 1, formed) : home ? 1 - smooth(0.1, 0.5, k) : fall ? 1 - k : 1) * soft, blend);
      heart.material.opacity = heartOf * 0.46;
      heart2.material.opacity = heartOf * 0.62;
      ringFade = mix(ringFade0, rise ? 1 - smooth(0.05, 0.5, k) * 0.75 : 1, blend);
      ringM.uniforms.uFade.value = ringFade * (0.65 + 0.35 * day);

      // The probe travels with the camera, off to a side, and changes side while the picture is busy with something else.
      probeAt.lerp(p.set(...PROBE[act]), homeAct || !d.time ? 1 : follow(2.2, step));
      p.copy(probeAt);
      p.x *= Math.min(1.25, wide / 1.6);
      p.y += Math.sin(tt * 0.6) * 0.12;
      probe.position.copy(p.applyMatrix4(camera.matrixWorld));
      probe.rotation.set(0.5 + Math.sin(tt * 0.3) * 0.1, tt * 0.16, 0.35);
      return !d.held;
    },
  };
};
export default cosmos;
