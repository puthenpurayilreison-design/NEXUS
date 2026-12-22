/**
 * The credits, as a flight: a star that gives the light, two worlds that turn around each other,
 * a giant with rings and three moons, and at the end a galaxy. Between them the stars become
 * lines. All that is complicated (clouds of gas, faces of the planets) is painted once on the
 * graphics card at the start; after that only simple things are drawn.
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
  { at: [62, 3, -40], to: [62, -0.6, -58] },
  { at: [8, 6.5, -118], to: [2, 0.4, -140] },
  { at: [-60, 40, -186], to: [-60, -3, -240] },
];

const cosmos: ToolBuilder<CosmosData> = async (kit, first) => {
  const { THREE, renderer } = kit;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#03040a');
  const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 900);
  const warm = first.gold;

  /* ---- painted once ---- */
  const flat = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), page = new THREE.Scene(), quad = new THREE.Mesh(kit.own(new THREE.PlaneGeometry(2, 2)));
  page.add(quad);
  /** A map of a whole ball, from a colour for each direction. */
  const globe = (w: number, body: string): T.Texture => {
    const rt = kit.own(new THREE.WebGLRenderTarget(w, w / 2, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, depthBuffer: false }));
    rt.texture.wrapS = THREE.RepeatWrapping;
    rt.texture.anisotropy = 4;
    const m = new THREE.ShaderMaterial({
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `varying vec2 vUv; ${NOISE}
        void main() { float a = vUv.x * 6.283185, b = (vUv.y - 0.5) * 3.141593; vec3 d = vec3(-cos(a) * cos(b), sin(b), sin(a) * cos(b)); vec3 c = vec3(0.0); ${body} gl_FragColor = vec4(c, 1.0); }`,
      depthTest: false,
    });
    quad.material = m;
    const tone = renderer.toneMapping;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.setRenderTarget(rt);
    renderer.render(page, flat);
    renderer.setRenderTarget(null);
    renderer.toneMapping = tone;
    m.dispose();
    return rt.texture;
  };
  const [g1, g2, g3] = warm ? ['vec3(0.42,0.2,0.05)', 'vec3(0.3,0.12,0.04)', 'vec3(0.55,0.36,0.12)'] : ['vec3(0.1,0.2,0.62)', 'vec3(0.45,0.1,0.42)', 'vec3(0.05,0.42,0.5)'];
  const gas = globe(2048, `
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
  const fire = globe(1024, 'float a1 = fb(d * 3.2), b1 = fb(d * 7.0 + a1 * 3.0 + 9.0), e1 = 1.0 - abs(2.0 * fb(d * 5.0 + b1 * 1.4 + 30.0) - 1.0); c = vec3(b1, e1, a1);');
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
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uT: { value: 0 }, uMap: { value: fire } },
    vertexShader: 'varying vec2 vP; void main() { vP = position.xy; vec4 m = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0); m.xy += position.xy; gl_Position = projectionMatrix * m; }',
    fragmentShader: `uniform float uT; uniform sampler2D uMap; varying vec2 vP;
      void main() { float r = length(vP) / 3.0, a = atan(vP.y, vP.x) / 6.283185;
        float ray = texture2D(uMap, vec2(a + uT * 0.003, 0.32 + r * 0.03 - uT * 0.004)).r * 0.7 + texture2D(uMap, vec2(a * 2.0 - uT * 0.004, 0.6 - r * 0.02)).g * 0.45;
        float k = exp(-(r - 1.0) * (1.9 - ray * 0.9)) * smoothstep(3.2, 1.6, r) * step(0.97, r);
        vec3 c = mix(vec3(1.0, 0.36, 0.08), vec3(1.0, 0.8, 0.45), exp(-(r - 1.0) * 3.0)) * k * (0.2 + ray * 0.52);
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
    return { o, w: Number(w) };
  });
  const sunLight = new THREE.PointLight('#ffd7a6', 420, 60, 1.6);
  sun.add(sunLight);

  /* ---- worlds with a face, a day side and air ---- */
  const light = new THREE.DirectionalLight('#fff2df', 3.4);
  light.position.set(-30, 14, 30);
  scene.add(light, light.target, new THREE.AmbientLight('#5a74b8', 0.24));
  const world = (r: number, face: string, air: string, power: number): T.Group => {
    const g = new THREE.Group(), map = globe(1024, face);
    const ball = new THREE.Mesh(kit.own(new THREE.SphereGeometry(r, 56, 36)), kit.own(new THREE.MeshStandardMaterial({ map, roughness: 0.85 })));
    ball.name = 'ball';
    const rim = new THREE.Mesh(kit.own(new THREE.SphereGeometry(r * 1.045, 48, 30)), kit.own(new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.BackSide,
      uniforms: { uC: { value: new THREE.Color(air) }, uP: { value: power }, uL: { value: light.position.clone().normalize() } },
      vertexShader: 'varying vec3 vN, vV, vW; void main() { vW = normalize(mat3(modelMatrix) * normal); vN = normalize(normalMatrix * normal); vec4 m = modelViewMatrix * vec4(position, 1.0); vV = normalize(-m.xyz); gl_Position = projectionMatrix * m; }',
      fragmentShader: 'uniform vec3 uC, uL; uniform float uP; varying vec3 vN, vV, vW; void main() { float k = smoothstep(0.0, 0.42, -dot(vN, vV)); float d = 0.12 + 0.88 * smoothstep(-0.35, 0.7, dot(vW, uL)); gl_FragColor = vec4(uC * k * k * d * uP, 1.0); }',
    })));
    rim.scale.setScalar(1.06);
    g.add(ball, rim);
    return g;
  };

  /* ---- 1: two that turn around the same point ---- */
  const pair = new THREE.Group();
  pair.position.set(62, 1.3, -58);
  pair.rotation.set(0.2, 0, 0.07);
  scene.add(pair);
  const blue = world(1.85, `float l = fb(d * 2.3 + 5.0), m = fb(d * 6.0 + l * 2.0), cl = fb(d * 3.6 + vec3(0.0, fb(d * 5.0) * 1.8, 0.0) + 17.0);
    float land = smoothstep(0.5, 0.54, l + (m - 0.5) * 0.22); c = mix(mix(vec3(0.01, 0.07, 0.24), vec3(0.02, 0.26, 0.42), smoothstep(0.4, 0.52, l)), mix(vec3(0.1, 0.24, 0.12), vec3(0.46, 0.38, 0.24), smoothstep(0.42, 0.66, m)), land);
    c = mix(c, vec3(0.88, 0.93, 1.0), smoothstep(0.78, 0.9, abs(d.y) + (m - 0.5) * 0.25)); c = mix(c, vec3(0.95), smoothstep(0.5, 0.72, cl) * 0.86);`, '#4aa4ff', 1.5);
  const amber = world(1.62, `float w = fb(d * 2.6 + 2.0), m = fb(d * 7.0 + w * 2.6), e = 1.0 - abs(2.0 * fb(d * 4.0 + w + 8.0) - 1.0);
    c = mix(vec3(0.42, 0.13, 0.05), vec3(0.86, 0.46, 0.2), smoothstep(0.34, 0.66, m)); c = mix(c, vec3(0.97, 0.77, 0.52), smoothstep(0.56, 0.78, w)); c *= 0.62 + 0.5 * smoothstep(0.6, 0.95, e); c = mix(c, vec3(1.0, 0.93, 0.85), smoothstep(0.86, 0.93, abs(d.y) + (m - 0.5) * 0.2));`, '#ff9a5a', 1.3);
  pair.add(blue, amber);
  // light that passes from one to the other, always on the same endless path
  const NB = kit.n(1500), bp = new Float32Array(NB * 3), bc = new Float32Array(NB * 3), seed = Float32Array.from({ length: NB * 3 }, () => kit.rnd());
  const bg = kit.own(new THREE.BufferGeometry());
  bg.setAttribute('position', new THREE.BufferAttribute(bp, 3));
  bg.setAttribute('color', new THREE.BufferAttribute(bc, 3));
  const bridge = new THREE.Points(bg, kit.own(new THREE.PointsMaterial({ size: 0.13, map: spot, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })));
  bridge.frustumCulled = false;
  pair.add(bridge);

  /* ---- 2: a giant with rings, three moons, stones ---- */
  const giant = new THREE.Group();
  giant.position.set(2, 2.3, -140);
  giant.rotation.set(0.3, 0, -0.24);
  scene.add(giant);
  const big = world(4.1, `float t = fb(vec3(d.x * 2.0, d.y * 9.0, d.z * 2.0) + 4.0), s = fb(vec3(d.x * 5.0 + t * 3.0, d.y * 20.0, d.z * 5.0));
    float y = d.y * 13.0 + (t - 0.5) * 2.6; float st0 = 0.5 + 0.5 * sin(y) * 0.8 + (s - 0.5) * 0.75;
    c = mix(vec3(0.45, 0.27, 0.42), vec3(0.93, 0.72, 0.56), clamp(st0, 0.0, 1.0)); c = mix(c, vec3(1.0, 0.93, 0.8), smoothstep(0.72, 1.05, st0)); c = mix(c, vec3(0.36, 0.3, 0.56), smoothstep(0.62, 1.0, abs(d.y)));
    vec2 o = vec2(atan(d.z, d.x) - 1.1, d.y + 0.3); float st = length(o * vec2(1.0, 2.4)); c = mix(c, vec3(0.86, 0.36, 0.26) * (0.75 + 0.5 * fb(vec3(st * 22.0, t * 6.0, 1.0))), smoothstep(0.34, 0.24, st));`, '#ffb98a', 0.9);
  giant.add(big);
  const ringG = kit.own(new THREE.RingGeometry(5.3, 10.2, 180, 1)), ringM = kit.own(new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { uL: { value: new THREE.Vector3() } },
    vertexShader: 'varying vec3 vP; void main() { vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform vec3 uL; varying vec3 vP; ${NOISE}
      void main() { float r = length(vP), k = (r - 5.3) / 4.9; float a = 0.35 + 0.65 * n(vec3(r * 7.0, 1.0, 1.0)); a *= 0.55 + 0.45 * n(vec3(r * 31.0, 5.0, 2.0));
        a *= smoothstep(0.0, 0.05, k) * smoothstep(1.0, 0.93, k) * (1.0 - 0.9 * smoothstep(0.02, 0.0, abs(k - 0.57) - 0.018));
        // the ball throws its shadow over them
        vec3 L = normalize(uL); float along = dot(vP, L); float off = length(vP - L * along); float sh = along < 0.0 ? smoothstep(3.8, 4.4, off) : 1.0;
        gl_FragColor = vec4(mix(vec3(0.72, 0.52, 0.42), vec3(1.0, 0.9, 0.76), n(vec3(r * 3.0, 9.0, 4.0))) * (0.12 + 1.05 * sh), a * 0.86);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  }));
  const rings = new THREE.Mesh(ringG, ringM);
  rings.rotation.x = -Math.PI / 2;
  giant.add(rings);
  const moonFace = (a: string, b: string) => `float w = fb(d * 5.0 + 3.0), m = n(d * 9.0) * n(d * 17.0 + 4.0); c = mix(${a}, ${b}, w * 1.3 - 0.15) * (0.55 + 0.6 * smoothstep(0.12, 0.3, m));`;
  const moons = [
    { g: world(0.72, moonFace('vec3(0.05,0.3,0.26)', 'vec3(0.5,0.95,0.8)'), '#5ff0c4', 0.8), r: 7.6, y: 2.1, a: 2.5, w: 0.11 },
    { g: world(0.6, moonFace('vec3(0.12,0.2,0.6)', 'vec3(0.75,0.86,1.0)'), '#7da8ff', 0.9), r: 9.2, y: 3.4, a: 1.35, w: 0.085 },
    { g: world(0.66, moonFace('vec3(0.12,0.12,0.15)', 'vec3(0.8,0.8,0.84)'), '#c8cfe0', 0.45), r: 8.4, y: 1.7, a: 0.35, w: 0.1 },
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
  const NG = kit.n(24000), gp = new Float32Array(NG * 3), gc = new Float32Array(NG * 3), gs = new Float32Array(NG);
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
  }
  const galG = kit.own(new THREE.BufferGeometry());
  galG.setAttribute('position', new THREE.BufferAttribute(gp, 3));
  galG.setAttribute('color', new THREE.BufferAttribute(gc, 3));
  galG.setAttribute('aS', new THREE.BufferAttribute(gs, 1));
  const galM = kit.own(new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, vertexColors: true, uniforms: { uT: { value: 0 }, uH: { value: 800 }, uMap: { value: spot }, uShow: { value: 0 } },
    // Near the middle it turns faster, a little: the arms stay arms.
    vertexShader: `attribute float aS; uniform float uT, uH, uShow; varying vec3 vC;
      void main() { float r = length(position.xz), a = uT * (0.016 + 0.05 / (1.0 + r * 0.35)); float s = sin(a), k = cos(a); vec3 p = vec3(position.x * k - position.z * s, position.y, position.x * s + position.z * k);
        vec4 m = modelViewMatrix * vec4(p, 1.0); gl_Position = projectionMatrix * m; gl_PointSize = clamp(aS * uH * 0.62 / -m.z, 1.0, 26.0); vC = color * uShow; }`,
    fragmentShader: 'uniform sampler2D uMap; varying vec3 vC; void main() { gl_FragColor = vec4(vC * texture2D(uMap, gl_PointCoord).r, 1.0); }',
  }));
  const galaxy = new THREE.Group(), gal = new THREE.Points(galG, galM);
  gal.frustumCulled = false;
  galaxy.position.set(-60, -3, -240);
  galaxy.rotation.set(0.1, 0, -0.2);
  galaxy.add(gal);
  const heart = glow(warm ? '#ffd48a' : '#ffcf9a', 30, 0, galaxy), heart2 = glow('#ffffff', 9, 0, galaxy);
  scene.add(galaxy);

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

  /* ---- the flight ---- */
  const V = (a: [number, number, number]) => new THREE.Vector3(...a);
  let act = first.act, from = act, since = 99, tall = 1;
  const at = V(STOPS[act].at), to = V(STOPS[act].to), was = at.clone(), wasTo = to.clone(), before = at.clone(), speed = new THREE.Vector3(), bend = new THREE.Vector3(), p = new THREE.Vector3(), lookAt = new THREE.Vector3();
  const LONG = 2.3;
  let fps = 60;
  return {
    scene,
    camera,
    exposure: 1.05,
    maxPixels: 1_500_000,
    get fps() {
      return fps;
    },
    resize(w, h) {
      tall = Math.max(1, Math.min(1.75, 1.35 / (w / h)));
      camera.fov = 42;
      starM.uniforms.uSize.value = Math.max(1.4, h / 420);
      const buf = renderer.getDrawingBufferSize(new THREE.Vector2());
      galM.uniforms.uH.value = buf.y;
    },
    update(f, d) {
      if (d.act !== act) {
        from = act;
        act = d.act;
        since = 0;
        was.copy(at);
        wasTo.copy(to);
      }
      since += f.dt;
      const s = STOPS[act], k = clamp01(since / LONG), e = k < 0.5 ? 16 * k ** 5 : 1 - (-2 * k + 2) ** 5 / 2;
      // A wide curve, not a straight line: the thing that is left goes by at the side.
      p.set(...s.at);
      p.sub(V(s.to)).multiplyScalar(tall).add(V(s.to));
      bend.copy(was).lerp(p, 0.5).add(bend.set(14 * Math.sin(from + act * 2), 12, 6).multiplyScalar(since < LONG ? 1 : 0).clone());
      if (k < 1) at.set(0, 0, 0).addScaledVector(was, (1 - e) ** 2).addScaledVector(bend.copy(was).lerp(p, 0.5).add(V([14 * Math.sin(from + act * 2), 12, 6])), 2 * (1 - e) * e).addScaledVector(p, e * e);
      else at.copy(p);
      to.copy(wasTo).lerp(V(s.to), smooth(0.05, 0.8, e));
      const calm = smooth(LONG * 0.7, LONG + 1, since);
      camera.position.copy(at);
      camera.position.x += (f.px * 1.1 + Math.sin(f.t * 0.17) * 0.5) * calm;
      camera.position.y += (f.py * 0.7 + Math.sin(f.t * 0.23) * 0.3) * calm;
      if (act === 3) camera.position.z -= Math.min(9, Math.max(0, since - LONG) * 0.5) * calm;
      camera.lookAt(lookAt.copy(to));
      if (f.dt) speed.copy(camera.position).sub(before).divideScalar(f.dt);
      before.copy(camera.position);
      const fast = Math.min(1, speed.length() / 90);
      camera.fov = 42 + fast * 26;
      camera.updateProjectionMatrix();
      sky.position.copy(camera.position);
      sky.rotation.y = f.t * 0.0015;
      starM.uniforms.uCam.value.copy(camera.position);
      starM.uniforms.uGo.value.copy(speed).multiplyScalar(-0.055 * fast);
      lines.visible = fast > 0.02;
      // Smooth while it flies, slower while it only drifts.
      fps = k < 1 ? 60 : 30;
      const near = (i: number) => act === i || (from === i && since < LONG);
      sun.visible = near(0);
      pair.visible = near(1);
      giant.visible = near(2);
      moons.forEach((m) => (m.g.visible = near(2)));
      galaxy.visible = near(3) || act === 2;
      if (sun.visible) {
        sunM.uniforms.uT.value = corona.uniforms.uT.value = f.t;
        small.forEach((x) => (x.o.rotation.y += f.dt * x.w));
        arcs.forEach((a, i) => a.scale.set(1, 1 + 0.035 * Math.sin(f.t * 0.9 + i * 2), 1));
        sun.rotation.y = f.t * 0.02;
      }
      if (pair.visible) {
        const a = Math.sin(f.t * 0.16) * 0.55 + 0.12, R = mix(4.3, 3.5, smooth(0, 5, since));
        blue.position.set(Math.cos(a) * -R, 0, Math.sin(a) * -R * 0.62);
        amber.position.set(Math.cos(a) * R, 0, Math.sin(a) * R * 0.62);
        blue.children[0].rotation.y = f.t * 0.12;
        amber.children[0].rotation.y = -f.t * 0.1;
        for (let i = 0; i < NB; i += 1) {
          const u = seed[i * 3] * TAU + f.t * (0.5 + seed[i * 3 + 1] * 0.25), den = 1 + Math.sin(u) ** 2, x = (Math.cos(u) / den) * R * 1.72, z = ((Math.sin(u) * Math.cos(u)) / den) * R * 1.65, j = seed[i * 3 + 2] - 0.5, w = 0.42 + 0.3 * Math.abs(Math.sin(u));
          bp[i * 3] = x * Math.cos(a) - z * Math.sin(a) * 0.62 + j * w;
          bp[i * 3 + 1] = Math.sin(u * 2 + a) * 0.5 + (seed[i * 3 + 1] - 0.5) * w;
          bp[i * 3 + 2] = x * Math.sin(a) * 0.62 + z * Math.cos(a) + (seed[i * 3] * 7 % 1 - 0.5) * w;
          const side = clamp01(0.5 + Math.cos(u) * 0.62), b = 0.35 + 0.65 * seed[i * 3 + 2];
          bc[i * 3] = mix(0.3, 1, side) * b;
          bc[i * 3 + 1] = mix(0.62, 0.55, side) * b;
          bc[i * 3 + 2] = mix(1, 0.26, side) * b;
        }
        bg.attributes.position.needsUpdate = bg.attributes.color.needsUpdate = true;
      }
      if (giant.visible) {
        big.children[0].rotation.y = f.t * 0.05;
        belt.rotation.y = f.t * 0.018;
        ringM.uniforms.uL.value.copy(light.position).applyQuaternion(rings.getWorldQuaternion(rings.quaternion.clone()).invert());
        moons.forEach((m) => { const a = m.a + f.t * m.w * 0.5; m.g.position.set(giant.position.x + Math.cos(a) * m.r, giant.position.y + m.y * Math.sin(a + 0.6), giant.position.z + Math.abs(Math.sin(a)) * m.r * 0.8 + 2); m.g.children[0].rotation.y = f.t * 0.1; });
      }
      const show = act === 3 ? smooth(LONG * 0.35, LONG, since) : from === 3 ? 1 - smooth(0, 1, since) : 0.25;
      galM.uniforms.uT.value = f.t;
      galM.uniforms.uShow.value = show;
      heart.material.opacity = show * 0.42;
      heart2.material.opacity = show * 0.6;
      // the probe keeps beside the camera, a little ahead
      const pk = follow(1.4, f.dt || 1);
      p.set(act === 0 ? -5.2 : act === 1 ? 4.6 : act === 2 ? -6 : 5.4, act === 3 ? 2.2 : 2.9 + Math.sin(f.t * 0.6) * 0.12, -13).applyMatrix4(camera.matrixWorld);
      probe.position.lerp(p, f.dt ? pk : 1);
      probe.rotation.set(0.5 + Math.sin(f.t * 0.3) * 0.1, f.t * 0.16, 0.35);
      return true;
    },
  };
};
export default cosmos;
