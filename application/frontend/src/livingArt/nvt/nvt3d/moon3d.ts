/**
 * NVT-3D scene — Moon (r41). True spherical geometry: CPU-generated albedo
 * (regolith, maria, crater rims) + derived normal map for topographic relief,
 * dynamic terminator, earthshine fill, thin atmosphere limb shell, orbiting
 * dust with real front/back depth and an eclipse fusion body.
 */
import type { NvtPhaseContext } from '../nvtTypes';
import type { LaTier } from '../../laTypes';
import { GLSL_BODY_FRAG_HEAD, glslNoise } from './glsl';
import { buildStarfield, disposeObjectTree, type Nvt3dScene, type THREE, makeEase } from './common';

/** Procedural lunar albedo + height fields (original, wrap-safe by construction). */
function buildMoonMaps(THREE: THREE, size: number): { albedo: import('three').CanvasTexture; normal: import('three').CanvasTexture } {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d')!;
  // base regolith gradient
  const grad = g.createLinearGradient(0, 0, 0, size);
  grad.addColorStop(0, '#9aa0ae');
  grad.addColorStop(1, '#7e8492');
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  // fbm-ish mottle via layered translucent blobs
  let s = 0x1d02a >>> 0;
  const rnd = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
  for (let i = 0; i < 240; i++) {
    const x = rnd() * size;
    const y = rnd() * size;
    const r = 2 + rnd() * 16;
    g.fillStyle = rnd() > 0.5 ? 'rgba(180,186,198,0.07)' : 'rgba(90,96,110,0.08)';
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  }
  // maria
  for (let i = 0; i < 9; i++) {
    const mx = rnd() * size;
    const my = size * (0.12 + rnd() * 0.76);
    for (let l = 0; l < 3 + Math.floor(rnd() * 3); l++) {
      const lx = mx + (rnd() - 0.5) * size * 0.2;
      const ly = my + (rnd() - 0.5) * size * 0.14;
      const lr = size * (0.05 + rnd() * 0.1);
      g.fillStyle = 'rgba(72,78,94,0.30)';
      g.beginPath();
      g.ellipse(lx, ly, lr, lr * 0.7, rnd() * 3, 0, Math.PI * 2);
      g.fill();
    }
  }
  // craters on a height field canvas (for normals) + albedo rims
  const hc = document.createElement('canvas');
  hc.width = size;
  hc.height = size;
  const hg = hc.getContext('2d')!;
  hg.fillStyle = '#808080';
  hg.fillRect(0, 0, size, size);
  for (let i = 0; i < 72; i++) {
    const x = rnd() * size;
    const y = rnd() * size;
    const r = 3 + rnd() * rnd() * size * 0.05;
    for (const dx of [-size, 0, size]) {
      // height: dark floor (low), bright rim (high)
      hg.fillStyle = 'rgba(60,60,60,0.75)';
      hg.beginPath();
      hg.arc(x + dx, y, r * 0.86, 0, Math.PI * 2);
      hg.fill();
      hg.strokeStyle = 'rgba(210,210,210,0.9)';
      hg.lineWidth = Math.max(1.5, r * 0.2);
      hg.beginPath();
      hg.arc(x + dx, y, r * 0.96, 0, Math.PI * 2);
      hg.stroke();
      // albedo: bright rim + inner shadow
      g.strokeStyle = 'rgba(214,220,232,0.62)';
      g.lineWidth = Math.max(1.2, r * 0.16);
      g.beginPath();
      g.arc(x + dx, y, r * 0.94, Math.PI * 0.8, Math.PI * 1.85);
      g.stroke();
      g.fillStyle = 'rgba(52,58,72,0.5)';
      g.beginPath();
      hg?.arc;
      g.arc(x + dx + r * 0.12, y + r * 0.14, r * 0.78, 0, Math.PI * 2);
      g.fill();
      if (r > size * 0.04) {
        g.fillStyle = 'rgba(225,230,240,0.55)';
        g.beginPath();
        g.arc(x + dx - r * 0.06, y - r * 0.06, r * 0.16, 0, Math.PI * 2);
        g.fill();
      }
    }
  }
  // speckle
  for (let i = 0; i < 640; i++) {
    g.fillStyle = rnd() > 0.5 ? 'rgba(200,206,218,0.08)' : 'rgba(84,90,104,0.09)';
    g.fillRect(rnd() * size, rnd() * size, 1.3, 1.3);
  }

  // derive a normal map from the height canvas (Sobel)
  const hdata = hg.getImageData(0, 0, size, size).data;
  const nd = new Uint8ClampedArray(size * size * 4);
  const hAt = (x: number, y: number) => {
    const xi = (x + size) % size;
    const yi = (y + size) % size;
    return hdata[(yi * size + xi) * 4] / 255;
  };
  const strength = 2.6;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (hAt(x + 1, y) - hAt(x - 1, y)) * strength;
      const dy = (hAt(x, y + 1) - hAt(x, y - 1)) * strength;
      const len = Math.hypot(dx, dy, 1);
      const i = (y * size + x) * 4;
      nd[i] = Math.round(((-dx / len) * 0.5 + 0.5) * 255);
      nd[i + 1] = Math.round(((-dy / len) * 0.5 + 0.5) * 255);
      nd[i + 2] = Math.round((1 / len) * 255);
      nd[i + 3] = 255;
    }
  }
  const nc = document.createElement('canvas');
  nc.width = size;
  nc.height = size;
  nc.getContext('2d')!.putImageData(new ImageData(nd, size, size), 0, 0);

  const albedo = new THREE.CanvasTexture(c);
  // display-referred authoring: ShaderMaterial output is written raw to the
  // canvas, so the texture must stay un-decoded (SRGB here would darken 2×)
  albedo.colorSpace = THREE.NoColorSpace;
  const normal = new THREE.CanvasTexture(nc);
  return { albedo, normal };
}

export function buildMoon3d(THREE: THREE, tier: LaTier = 'high'): Nvt3dScene {
  const OCT_SCALE = tier === 'low' ? 0.5 : tier === 'medium' ? 0.75 : 1.0;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(42, 2.4, 0.1, 60);
  camera.position.set(0, 0, 3.9);

  const maps = buildMoonMaps(THREE, 512);
  const moonUniforms = {
    uTime: { value: 0 },
    uLightDir: { value: new THREE.Vector3(0.55, 0.3, 0.78).normalize() },
    uCamPos: { value: new THREE.Vector3(0, 0, 3.9) },
    uEarthshine: { value: 0.0 },
    uAlbedo: { value: maps.albedo },
    uNormalMap: { value: maps.normal },
    uGlow: { value: 1 },
    uMoodTint: { value: new THREE.Color('#0a0f18') },
    uEclipse: { value: 0 },
  };

  const moonMat = new THREE.ShaderMaterial({
    vertexShader: /* glsl */ `
      varying vec3 vNormal;
      varying vec3 vWorldPos;
      varying vec2 vUv;
      varying vec3 vTangentView;
      void main() {
        vUv = uv;
        vNormal = normalize(normalMatrix * normal);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      ${glslNoise(OCT_SCALE)}
      ${GLSL_BODY_FRAG_HEAD}
      uniform sampler2D uAlbedo;
      uniform sampler2D uNormalMap;
      uniform float uEarthshine;
      uniform float uGlow;
      uniform vec3 uMoodTint;
      uniform float uEclipse;
      varying vec2 vUv;
      void main() {
        vec3 baseN = normalize(vNormal);
        // perturb with the derived normal map (tangent-ish space approximation)
        vec3 texN = texture2D(uNormalMap, vUv).xyz * 2.0 - 1.0;
        vec3 n = normalize(baseN + vec3(texN.x, texN.y, 0.0) * 0.42);
        vec3 v = normalize(uCamPos - vWorldPos);
        vec3 l = normalize(uLightDir);
        float ndl = dot(n, l);
        // dynamic terminator with a soft lunar-style falloff
        float day = smoothstep(-0.14, 0.24, ndl);
        float relief = clamp(dot(n, l) * 0.5 + 0.5, 0.0, 1.0);
        vec3 albedo = texture2D(uAlbedo, vUv).rgb;
        vec3 sun = vec3(1.0, 0.97, 0.9);
        vec3 col = albedo * sun * day * (0.52 + relief * 0.68);
        // earthshine — faint cool fill on the night side
        col += albedo * vec3(0.36, 0.5, 0.75) * uEarthshine * (1.0 - day) * 0.5;
        // mood tint cooperation
        col = mix(col, uMoodTint, 0.08);
        // limb darkening toward the silhouette
        float ndv = clamp(dot(n, v), 0.0, 1.0);
        col *= 0.72 + 0.28 * pow(ndv, 0.5);
        // eclipse umbra sweeps across the face: dim + copper shift (fusion)
        if (uEclipse > 0.001) {
          float du = length(vUv - vec2(0.5 + (uEclipse - 0.5) * 0.7, 0.5)) * 3.1;
          float umbra = smoothstep(0.95, 0.30, du) * uEclipse;
          col *= 1.0 - umbra * 0.86;
          col += vec3(0.30, 0.10, 0.04) * umbra * 0.55;
        }
        // mood glow modulates without flattening the subject (§23.5)
        gl_FragColor = vec4(col * (0.82 + 0.3 * uGlow), 1.0);
      }
    `,
    uniforms: moonUniforms,
  });
  const moon = new THREE.Mesh(new THREE.SphereGeometry(1.18, 96, 64), moonMat);
  scene.add(moon);

  // atmosphere limb shell (BackSide fresnel)
  const atmoMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.BackSide,
    blending: THREE.AdditiveBlending,
    uniforms: { uAmount: { value: 0.5 } },
    vertexShader: /* glsl */ `
      varying vec3 vNormal;
      varying vec3 vView;
      void main() {
        vNormal = normalize(normalMatrix * normal);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vView = -mv.xyz;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vNormal;
      varying vec3 vView;
      uniform float uAmount;
      void main() {
        float fres = pow(max(0.0, 1.0 - abs(dot(normalize(vNormal), normalize(vView)))), 3.2);
        gl_FragColor = vec4(0.55, 0.72, 1.0, fres * 0.5 * uAmount);
      }
    `,
  });
  const atmo = new THREE.Mesh(new THREE.SphereGeometry(1.24, 48, 32), atmoMat);
  scene.add(atmo);

  // orbiting dust — real 3D depth (front/back of the moon)
  const DUST = 130;
  const dustGeo = new THREE.BufferGeometry();
  const dustPos = new Float32Array(DUST * 3);
  const dustPh = new Float32Array(DUST);
  for (let i = 0; i < DUST; i++) {
    const a = (i / DUST) * Math.PI * 2;
    const r = 1.55 + (i % 7) * 0.09;
    dustPos[i * 3] = Math.cos(a) * r;
    dustPos[i * 3 + 1] = Math.sin(a * 2 + i * 1.7) * 0.16;
    dustPos[i * 3 + 2] = Math.sin(a) * r * 0.24;
    dustPh[i] = i * 0.83;
  }
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
  dustGeo.setAttribute('aPhase', new THREE.BufferAttribute(dustPh, 1));
  const dustMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uTime: { value: 0 }, uAmount: { value: 1 }, uPixelRatio: { value: 1 } },
    vertexShader: /* glsl */ `
      attribute float aPhase;
      varying float vA;
      uniform float uTime;
      uniform float uPixelRatio;
      void main() {
        vec3 p = position;
        float a = uTime * (0.1 + fract(aPhase) * 0.08) + aPhase;
        float ca = cos(a * 0.35);
        float sa = sin(a * 0.35);
        p.xz = mat2(ca, -sa, sa, ca) * p.xz;
        vA = 0.4 + 0.6 * sin(uTime * 2.1 + aPhase * 3.0);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = (1.6 + fract(aPhase * 3.1) * 2.2) * uPixelRatio;
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vA;
      uniform float uAmount;
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        gl_FragColor = vec4(0.82, 0.88, 1.0, smoothstep(1.0, 0.15, d) * 0.6 * vA * uAmount);
      }
    `,
  });
  const dust = new THREE.Points(dustGeo, dustMat);
  dust.frustumCulled = false;
  scene.add(dust);

  const starfield = buildStarfield(THREE, 150, 5.0, 0xb00b5);
  scene.add(starfield.points);

  let time = 0;
  const ease = makeEase();
  const baseLight = new THREE.Vector3(0.55, 0.3, 0.78).normalize();

  return {
    id: 'moon',
    scene,
    camera,
    update(dt: number, t: number, phase: NvtPhaseContext) {
      time = t;
      moonUniforms.uTime.value = time;
      (window as unknown as Record<string, unknown>).__NVT_MOON_U = moonUniforms;
      // slow rotation scroll of the surface
      moon.rotation.y = phase.flow * 0.032;
      // terminator drift — light angle slowly breathes
      const drift = 0.1 * Math.sin(time * 0.05) * ease.to('drift', phase.phaseId === 'terminator-drift' ? 1.6 : 0.7, dt, 0.5);
      const light = baseLight.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), drift);
      (moonUniforms.uLightDir.value as import('three').Vector3).copy(light);
      moonUniforms.uEarthshine.value = ease.to('earth', phase.phaseId === 'earthshine' ? 1.0 : 0.3, dt) + ease.kickNow(dt) * 0.9;
      moonUniforms.uGlow.value = phase.mood.glow;
      tmpMoodSet(moonUniforms.uMoodTint.value as import('three').Color, phase.mood.tintB);

      atmoMat.uniforms.uAmount.value = 0.42 * phase.mood.glow;
      dustMat.uniforms.uTime.value = time;
      dustMat.uniforms.uAmount.value = Math.min(1.4, phase.envMul);
      const density = ease.to('dust', phase.phaseId === 'dust-passage' ? 1.0 : 0.5, dt);
      dustGeo.setDrawRange(0, Math.floor(DUST * Math.min(1, density * Math.min(1.2, phase.envMul))));

      // fusion: eclipse — umbra sweeps the face during the ramp
      const wantEclipse = phase.fusion === 'eclipse';
      moonUniforms.uEclipse.value = wantEclipse ? Math.min(1, phase.fusionT) : 0;
      atmoMat.uniforms.uAmount.value = ease.to('air', wantEclipse ? 0.9 : 0.42, dt) * phase.mood.glow;
      starfield.setDensity(ease.to('stars', phase.phaseId === 'starfield-deepen' ? 1 : 0.45, dt));
      (starfield.points.material as import('three').ShaderMaterial).uniforms.uTime.value = time;
    },
    resize(w: number, h: number) {
      camera.aspect = Math.max(0.4, w / Math.max(1, h));
      camera.updateProjectionMatrix();
    },
    click(_x: number, _y: number, _w: number, _h: number) {
      ease.kick();
    },
    dispose() {
      maps.albedo.dispose();
      maps.normal.dispose();
      disposeObjectTree(scene);
      starfield.dispose();
      scene.clear();
    },
  };
}

function tmpMoodSet(color: import('three').Color, tint: number[]): void {
  color.setRGB(tint[0] / 255, tint[1] / 255, tint[2] / 255);
}
