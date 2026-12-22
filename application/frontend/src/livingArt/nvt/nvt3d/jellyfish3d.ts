/**
 * NVT-3D reference scene — Jellyfish (r41).
 *
 * A genuinely three-dimensional jellyfish: two-layer translucent bell with
 * vertex-shader contraction, radial canals, fresnel edge light and an
 * SSS-style backlight approximation; twelve shader-bent tentacle ribbons plus
 * four oral arms with independent phase; bounded marine snow and rising
 * bubbles with real depth; aurora-ribbon and bioluminescent-bloom fusions.
 * All geometry is original and procedural (no third-party assets).
 */
import type { NvtPhaseContext } from '../nvtTypes';
import type { LaTier } from '../../laTypes';
import { NVT_FUSIONS } from '../nvtPhaseGraphs';
import { glslNoise } from './glsl';
import { buildStarfield, disposeObjectTree, type Nvt3dScene, type THREE, makeEase } from './common';

const TENTACLES = 12;
const TENT_SEGS = 22;
const ARMS = 4;
const SNOW_MAX = 220;
const BUBBLE_MAX = 26;

/** Merged shader-bent tentacle ribbon geometry (attributes drive the sway). */
function buildTentacleGeometry(THREE: THREE, ribbons: number, segs: number, length: number, spreadX: number, spreadZ: number, anchorY: number): import('three').BufferGeometry {
  const ribCount = ribbons * segs * 2; // triangle strip pairs → indexed quads
  const positions = new Float32Array(ribCount * 3);
  const aT = new Float32Array(ribCount);
  const aRib = new Float32Array(ribCount);
  const aSide = new Float32Array(ribCount);
  const indices: number[] = [];
  let vi = 0;
  for (let r = 0; r < ribbons; r++) {
    const ang = (r / ribbons) * Math.PI * 2 - Math.PI / 2;
    const ax = Math.sin(ang) * spreadX;
    const az = Math.cos(ang) * spreadZ;
    for (let s = 0; s < segs; s++) {
      const u = s / (segs - 1);
      for (const side of [-1, 1]) {
        positions[vi * 3] = ax;
        positions[vi * 3 + 1] = anchorY - u * length;
        positions[vi * 3 + 2] = az;
        aT[vi] = u;
        aRib[vi] = r;
        aSide[vi] = side;
        vi++;
      }
    }
    for (let s = 0; s < segs - 1; s++) {
      const base = r * segs * 2 + s * 2;
      indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('aT', new THREE.BufferAttribute(aT, 1));
  geo.setAttribute('aRib', new THREE.BufferAttribute(aRib, 1));
  geo.setAttribute('aSide', new THREE.BufferAttribute(aSide, 1));
  geo.setIndex(indices);
  return geo;
}

const TENT_VERT = /* glsl */ `
  attribute float aT;
  attribute float aRib;
  attribute float aSide;
  uniform float uTime;
  uniform float uSpeed;
  uniform float uContraction;
  uniform float uWidth;
  uniform float uRuffle;
  varying float vT;
  varying float vRib;
  varying float vSide;
  void main() {
    vT = aT;
    vRib = aRib;
    vSide = aSide;
    vec3 p = position;
    float phase = aRib * 5.1;
    float sway = sin(uTime * (1.15 + fract(aRib * 0.37) * 0.5) * uSpeed + aT * 3.4 + phase) * (0.16 + 0.1 * sin(uTime * 0.7 + phase));
    p.x += sway * aT * aT * 0.9;
    p.z += cos(uTime * (0.9 + fract(aRib * 0.61) * 0.4) * uSpeed + aT * 2.9 + phase * 1.3) * aT * aT * 0.35;
    // propulsion drag — tentacles trail the bell contraction
    p.y += uContraction * 0.14 * aT;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    // r43: both edges of every ribbon stood on the same line, so the triangles
    // had no area and the jellyfish was drawn without any tentacles. The width
    // is added facing the viewer; arms are ruffled along their edge.
    float taper = mix(1.0, 0.22, aT) * smoothstep(0.0, 0.06, aT + 0.03);
    float frill = 1.0 + uRuffle * sin(aT * 26.0 - uTime * 2.1 * uSpeed + phase + aSide * 0.9);
    mv.x += aSide * uWidth * taper * frill;
    gl_Position = projectionMatrix * mv;
  }
`;

const TENT_FRAG = /* glsl */ `
  varying float vT;
  varying float vRib;
  varying float vSide;
  uniform float uGlow;
  uniform float uPulse;
  uniform vec3 uTint;
  void main() {
    float fade = 1.0 - vT * 0.78;
    float bead = smoothstep(0.82, 1.0, sin(vT * 21.0 + vRib * 2.2) * 0.5 + 0.5) * 0.5;
    float glow = (0.42 + uPulse * 0.5) * uGlow;
    vec3 col = uTint * (0.75 + bead * 0.8);
    // Soft towards the edges: a strand, not a strip of paper.
    float body = 1.0 - smoothstep(0.35, 1.0, abs(vSide));
    float a = fade * glow * (0.55 + bead * 0.45) * (0.25 + body * 0.75);
    gl_FragColor = vec4(col, a);
  }
`;

const BELL_VERT = /* glsl */ `
  uniform float uTime;
  uniform float uBreath;
  uniform float uSpeed;
  varying vec3 vNormal;
  varying vec3 vPos;
  varying vec3 vView;
  void main() {
    vec3 p = position;
    // bell contraction: radial squeeze + vertical squash with soft easing by height
    float h = clamp(p.y, 0.0, 1.6);
    float squeeze = 1.0 - uBreath * 0.16 * smoothstep(1.4, 0.2, h);
    p.xz *= squeeze;
    p.y *= 1.0 - uBreath * 0.10 * smoothstep(0.4, 1.5, h);
    // gentle vertex ripple near the margin
    float marg = smoothstep(0.6, 0.0, h);
    p.xz *= 1.0 + marg * 0.05 * sin(uTime * 2.2 * uSpeed + atan(p.z, p.x) * 6.0);
    vNormal = normalize(normalMatrix * normal);
    vPos = p;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    vView = -mv.xyz;
    gl_Position = projectionMatrix * mv;
  }
`;

const bellFrag = (octScale: number) => /* glsl */ `
  ${glslNoise(octScale)}
  varying vec3 vNormal;
  varying vec3 vPos;
  varying vec3 vView;
  uniform float uTime;
  uniform float uGlow;
  uniform float uCanal;
  uniform float uPulse;
  uniform vec3 uTint;
  uniform vec3 uMoodA;
  void main() {
    vec3 n = normalize(vNormal);
    vec3 v = normalize(vView);
    float ndv = min(1.0, abs(dot(n, v)));
    float fres = pow(1.0 - ndv, 2.6);
    // radial canals — 12 channels with travelling bright packets
    float ang = atan(vPos.z, vPos.x);
    float canal = pow(abs(sin(ang * 6.0)), 3.0);
    float packet = smoothstep(0.0, 1.0, sin(vPos.y * 3.0 - uTime * 1.6 + canal * 2.0) * 0.5 + 0.5);
    // pseudo-subsurface: backlight wrap + inner scatter
    vec3 lightDir = normalize(vec3(0.35, 0.9, 0.5));
    float wrap = pow(clamp(dot(n, -lightDir) * 0.5 + 0.62, 0.0, 1.0), 2.2);
    float inner = nvtFbm(vPos * 2.2 + vec3(0.0, -uTime * 0.14, 0.0), 3.0);
    vec3 base = uTint * (0.30 + inner * 0.30) + uMoodA * 0.12;
    vec3 col = base + uTint * wrap * 0.5 + vec3(0.85, 0.95, 1.0) * fres * 0.85;
    col += uTint * canal * packet * uCanal * (0.9 + uPulse * 0.9) * uGlow;
    float alpha = 0.16 + fres * 0.5 + wrap * 0.16 + canal * packet * uCanal * 0.16 * uGlow;
    gl_FragColor = vec4(col, clamp(alpha, 0.05, 0.92));
  }
`;

export function buildJellyfish3d(THREE: THREE, tier: LaTier = 'high'): Nvt3dScene {
  const OCT_SCALE = tier === 'low' ? 0.5 : tier === 'medium' ? 0.75 : 1.0;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(42, 2.4, 0.1, 40);
  camera.position.set(0, 0, 3.6);

  const bellUniforms = {
    uTime: { value: 0 },
    uBreath: { value: 0 },
    uSpeed: { value: 1 },
    uGlow: { value: 1 },
    uCanal: { value: 0.8 },
    uPulse: { value: 0 },
    uTint: { value: new THREE.Color('#59c8ff') },
    uMoodA: { value: new THREE.Color('#0a1428') },
  };
  const bellGeo = new THREE.SphereGeometry(1.05, 56, 36, 0, Math.PI * 2, 0, Math.PI * 0.62);
  const bellMat = new THREE.ShaderMaterial({
    vertexShader: BELL_VERT,
    fragmentShader: bellFrag(OCT_SCALE),
    uniforms: bellUniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  // The animal is one body: it used to fill the upper half of the picture up to
  // the rim, with its lower edge seen exactly from the side, as a straight cut.
  const body = new THREE.Group();
  body.scale.setScalar(0.76);
  body.position.y = 0.2;
  body.rotation.x = 0.3;
  scene.add(body);

  const bell = new THREE.Mesh(bellGeo, bellMat);
  bell.position.y = 0.35;
  body.add(bell);

  // inner luminous dome (additive)
  const innerMat = new THREE.ShaderMaterial({
    vertexShader: BELL_VERT,
    fragmentShader: /* glsl */ `
      varying vec3 vNormal;
      varying vec3 vPos;
      varying vec3 vView;
      uniform float uGlow;
      uniform float uPulse;
      uniform vec3 uTint;
      void main() {
        vec3 n = normalize(vNormal);
        vec3 v = normalize(vView);
        float core = pow(clamp(dot(n, v), 0.0, 1.0), 2.0);
        vec3 col = uTint * (0.5 + core * 0.7) * (1.0 + uPulse * 0.7) * uGlow;
        gl_FragColor = vec4(col, 0.14 + core * 0.22 * uGlow);
      }
    `,
    uniforms: bellUniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
  });
  const innerGeo = new THREE.SphereGeometry(0.82, 40, 26, 0, Math.PI * 2, 0, Math.PI * 0.58);
  const inner = new THREE.Mesh(innerGeo, innerMat);
  inner.position.y = 0.42;
  body.add(inner);

  // tentacles — merged shader-bent ribbons
  const tentGeo = buildTentacleGeometry(THREE, TENTACLES, TENT_SEGS, 1.75, 0.74, 0.5, -0.3);
  const tentUniforms = {
    uTime: { value: 0 },
    uSpeed: { value: 1 },
    uContraction: { value: 0 },
    uWidth: { value: 0.017 },
    uRuffle: { value: 0 },
    uGlow: { value: 1 },
    uPulse: { value: 0 },
    uTint: { value: new THREE.Color('#6fd4ff') },
  };
  const tentMat = new THREE.ShaderMaterial({
    vertexShader: TENT_VERT,
    fragmentShader: TENT_FRAG,
    uniforms: tentUniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const tentacles = new THREE.Mesh(tentGeo, tentMat);
  tentacles.position.y = 0.3;
  tentacles.frustumCulled = false;
  body.add(tentacles);

  // oral arms — 4 wider ribbons
  const armGeo = buildTentacleGeometry(THREE, ARMS, 22, 1.3, 0.17, 0.12, -0.05);
  const armUniforms = {
    uTime: { value: 0 },
    uSpeed: { value: 1 },
    uContraction: { value: 0 },
    uWidth: { value: 0.062 },
    uRuffle: { value: 0.42 },
    uGlow: { value: 1 },
    uPulse: { value: 0 },
    uTint: { value: new THREE.Color('#a8e9ff') },
  };
  const armMat = tentMat.clone();
  armMat.uniforms = armUniforms;
  const arms = new THREE.Mesh(armGeo, armMat);
  arms.position.y = 0.32;
  arms.frustumCulled = false;
  body.add(arms);

  // marine snow — bounded Points with real depth
  const snow = buildStarfield(THREE, SNOW_MAX, 3.6, 0x51e2f1);
  snow.points.position.z = 0.4;
  scene.add(snow.points);

  // bubbles
  const bubGeo = new THREE.BufferGeometry();
  const bubPos = new Float32Array(BUBBLE_MAX * 3);
  const bubPh = new Float32Array(BUBBLE_MAX);
  for (let i = 0; i < BUBBLE_MAX; i++) {
    bubPos[i * 3] = (Math.sin(i * 7.3) * 0.5) * 1.8;
    bubPos[i * 3 + 1] = -2.2 + (i / BUBBLE_MAX) * 4.6;
    bubPos[i * 3 + 2] = 0.6 + Math.cos(i * 3.1) * 0.7;
    bubPh[i] = i * 1.37;
  }
  bubGeo.setAttribute('position', new THREE.BufferAttribute(bubPos, 3));
  bubGeo.setAttribute('aPhase', new THREE.BufferAttribute(bubPh, 1));
  const bubMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uTime: { value: 0 }, uOpacity: { value: 0.8 }, uPixelRatio: { value: 1 } },
    vertexShader: /* glsl */ `
      attribute float aPhase;
      varying float vA;
      uniform float uTime;
      uniform float uPixelRatio;
      void main() {
        vec3 p = position;
        p.y = mod(p.y + uTime * (0.22 + fract(aPhase) * 0.2), 4.8) - 2.3;
        p.x += sin(uTime * 1.7 + aPhase) * 0.08;
        vA = smoothstep(2.4, 2.0, p.y) * smoothstep(-2.3, -1.6, p.y);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = (2.0 + fract(aPhase * 2.3) * 3.0) * uPixelRatio;
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vA;
      uniform float uOpacity;
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        float ring = smoothstep(1.0, 0.72, d) - smoothstep(0.62, 0.3, d);
        float a = (ring * 0.8 + smoothstep(1.0, 0.2, d) * 0.12) * vA * uOpacity;
        gl_FragColor = vec4(0.78, 0.9, 1.0, a);
      }
    `,
  });
  const bubbles = new THREE.Points(bubGeo, bubMat);
  bubbles.frustumCulled = false;
  scene.add(bubbles);

  // fusion: aurora ribbon (subordinate, behind the subject)
  const ribbonUniforms = { uTime: { value: 0 }, uAmount: { value: 0 } };
  const ribbonMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: ribbonUniforms,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      ${glslNoise(OCT_SCALE)}
      varying vec2 vUv;
      uniform float uTime;
      uniform float uAmount;
      void main() {
        float band = sin((vUv.y + nvtNoise(vec3(vUv.x * 3.0, uTime * 0.14, 2.0)) * 0.24) * 9.0);
        float body = pow(max(0.0, 0.5 + 0.5 * band), 3.0);
        float edge = smoothstep(0.0, 0.18, vUv.y) * smoothstep(1.0, 0.8, vUv.y);
        float horiz = smoothstep(0.0, 0.1, vUv.x) * smoothstep(1.0, 0.9, vUv.x);
        vec3 col = mix(vec3(0.15, 0.85, 0.6), vec3(0.4, 0.5, 1.0), vUv.x);
        gl_FragColor = vec4(col, body * edge * horiz * 0.34 * uAmount);
      }
    `,
  });
  const ribbon = new THREE.Mesh(new THREE.PlaneGeometry(6.4, 2.6, 1, 1), ribbonMat);
  ribbon.position.set(0, -0.1, -1.9);
  ribbon.rotation.z = -0.14;
  ribbon.visible = false;
  scene.add(ribbon);

  const starfield = buildStarfield(THREE, 90, 4.4, 0x9a77dd);
  scene.add(starfield.points);

  let time = 0;
  const ease = makeEase();
  let pointerX = 0;
  let pointerY = 0;
  const tmpColor = { r: 0, g: 0, b: 0 };

  return {
    id: 'jellyfish',
    scene,
    camera,
    update(dt: number, t: number, phase: NvtPhaseContext) {
      time = t;
      const breathPeriod = 3.4;
      const breath = Math.sin((time / breathPeriod) * Math.PI * 2) * 0.5 + 0.5;
      const pulse = 0.5 + 0.5 * Math.sin(time * 2.4);
      const glow = phase.mood.glow * (0.9 + 0.35 * (0.3 + (pulse * 0.7 - 0.3) * ease.to('lively', phase.intensity === 'quiet' ? 0 : 1, dt)));
      const contraction = breath;

      bellUniforms.uTime.value = phase.flow;
      bellUniforms.uBreath.value = contraction;
      bellUniforms.uGlow.value = glow;
      bellUniforms.uCanal.value = ease.to('canal', phase.phaseId === 'pulse-awakening' ? 1.25 : 0.8, dt);
      bellUniforms.uPulse.value = pulse;
      tmpColor.r = Math.round(phase.mood.tintB[0]);
      tmpColor.g = Math.round(phase.mood.tintB[1]);
      tmpColor.b = Math.round(phase.mood.tintB[2]);
      (bellUniforms.uMoodA.value as import('three').Color).setRGB(tmpColor.r / 255, tmpColor.g / 255, tmpColor.b / 255);

      tentUniforms.uTime.value = phase.flow;
      tentUniforms.uContraction.value = contraction;
      tentUniforms.uGlow.value = glow;
      tentUniforms.uPulse.value = pulse;
      armUniforms.uTime.value = phase.flow;
      armUniforms.uContraction.value = contraction;
      armUniforms.uGlow.value = glow;
      armUniforms.uPulse.value = pulse;

      // whole-body slow drift (bounded, never jumps)
      const drift = 0.14;
      const g = scene;
      g.position.x = Math.sin(time * 0.16) * drift + Math.sin(time * 0.043) * drift * 0.6;
      g.position.y = Math.sin(time * 0.11 + 1.2) * drift * 0.7;
      // It swims: a little lift on every contraction and a slow lean.
      body.position.y = 0.2 + contraction * 0.05;
      body.rotation.z = Math.sin(time * 0.23) * 0.09;
      body.rotation.y = time * 0.09;

      // snow density follows env multiplier (drawRange — bounded, no rebuild)
      snow.setDensity(Math.min(1, phase.envMul * 0.72));
      (snow.points.geometry.getAttribute('aPhase') as import('three').BufferAttribute);
      const snowMat = snow.points.material as import('three').ShaderMaterial;
      snowMat.uniforms.uTime.value = time;
      bubMat.uniforms.uTime.value = time;
      const stMat = starfield.points.material as import('three').ShaderMaterial;
      stMat.uniforms.uTime.value = time;
      const starry = ease.to('stars', phase.mood.id === 'deep-cosmos' || phase.mood.id === 'aurora-reverie' ? 1 : 0, dt);
      stMat.uniforms.uOpacity.value = starry;
      starfield.points.visible = starry > 0.01;
      starfield.setDensity(0.6 * Math.min(1.4, phase.envMul));

      // fusion: aurora ribbon
      const wantRibbon = phase.fusion === 'aurora-ribbon' && NVT_FUSIONS['aurora-ribbon'].scenes.includes('jellyfish');
      ribbon.visible = wantRibbon && phase.fusionT > 0.01;
      ribbonUniforms.uTime.value = time;
      ribbonUniforms.uAmount.value = wantRibbon ? phase.fusionT : 0;

      // fusion: bioluminescent bloom
      const bloom = phase.fusion === 'biolum-bloom' ? phase.fusionT : 0;
      bellUniforms.uGlow.value = glow * (1 + bloom * 0.8);
      tentUniforms.uGlow.value = glow * (1 + bloom * 0.6);
      armUniforms.uGlow.value = glow * (1 + bloom * 0.6);

      // camera parallax with pointer
      camera.position.x += ((pointerX * 0.3) - camera.position.x) * Math.min(1, dt * 2.4);
      camera.position.y += ((pointerY * 0.18 + 0.05) - camera.position.y) * Math.min(1, dt * 2.4);
      camera.lookAt(0, 0.1, 0);
    },
    resize(w: number, h: number) {
      camera.aspect = Math.max(0.4, w / Math.max(1, h));
      camera.updateProjectionMatrix();
    },
    pointer(nx: number, ny: number) {
      pointerX = nx;
      pointerY = ny;
    },
    click(x: number, y: number, w: number, h: number) {
      pointerX = (x / Math.max(1, w)) * 2 - 1;
      pointerY = -((y / Math.max(1, h)) * 2 - 1);
      // startle: quick contraction burst handled by breath phase nudge
      bellUniforms.uBreath.value = 1;
    },
    dispose() {
      disposeObjectTree(scene);
      snow.dispose();
      starfield.dispose();
      scene.clear();
    },
  };
}
