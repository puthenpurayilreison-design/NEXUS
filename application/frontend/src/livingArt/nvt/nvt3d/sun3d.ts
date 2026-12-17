/**
 * NVT-3D scene — Sun (r41). A true 3D star: convective granulation fbm with
 * domain-warp flow, sunspots with umbra/penumbra attached to the rotating
 * surface, physically-coherent limb darkening, layered corona billboards,
 * shader prominences on the limb and coronal magnetic loops with flowing
 * plasma packets. Orbital-dust fusion resolves the corona into a ring.
 */
import type { NvtPhaseContext } from '../nvtTypes';
import type { LaTier } from '../../laTypes';
import { GLSL_BODY_FRAG_HEAD, GLSL_BODY_VERT, glslNoise } from './glsl';
import { buildStarfield, disposeObjectTree, softDiscTexture, type Nvt3dScene, type THREE, makeEase } from './common';

const STARS = 120;

export function buildSun3d(THREE: THREE, tier: LaTier = 'high'): Nvt3dScene {
  const OCT_SCALE = tier === 'low' ? 0.5 : tier === 'medium' ? 0.75 : 1.0;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(42, 2.4, 0.1, 60);
  camera.position.set(0, 0, 4.1);

  const coreUniforms = {
    uTime: { value: 0 },
    uFlow: { value: 1 },
    uGranule: { value: 1 },
    uSpot: { value: 1 },
    uGlow: { value: 1 },
    uLightDir: { value: new THREE.Vector3(0.3, 0.5, 0.8).normalize() },
    uCamPos: { value: new THREE.Vector3(0, 0, 4.1) },
  };

  const coreMat = new THREE.ShaderMaterial({
    vertexShader: GLSL_BODY_VERT,
    fragmentShader: /* glsl */ `
      ${glslNoise(OCT_SCALE)}
      ${GLSL_BODY_FRAG_HEAD}
      uniform float uFlow;
      uniform float uGranule;
      uniform float uSpot;
      uniform float uGlow;
      void main() {
        vec3 n = normalize(vNormal);
        vec3 v = normalize(uCamPos - vWorldPos);
        float ndv = clamp(dot(n, v), 0.0, 1.0);
        // slowly rotating spherical coordinates
        float rot = uTime * 0.028 * uFlow;
        vec3 sp = vec3(
          vPos.x * cos(rot) - vPos.z * sin(rot),
          vPos.y,
          vPos.x * sin(rot) + vPos.z * cos(rot)
        );
        // convective granulation with domain-warp flow
        vec3 q = sp * 3.4;
        vec3 warp = vec3(nvtFbm(q + uTime * 0.05, 3.0), nvtFbm(q.yzx + 7.7, 3.0), nvtFbm(q.zxy + 3.3, 3.0));
        float gran = nvtFbm(q * 2.6 + warp * 0.9 + vec3(0.0, -uTime * 0.05 * uFlow, 0.0), 4.0);
        float cells = smoothstep(0.32, 0.72, gran);
        // sunspots: low-frequency mask → umbra + penumbra, attached to surface
        float spotMask = smoothstep(0.62, 0.78, nvtFbm(sp * 1.35 + 11.2, 3.0)) * uSpot;
        float umbra = smoothstep(0.74, 0.85, nvtFbm(sp * 2.2 + 11.2, 2.0));
        // limb darkening — physically coherent falloff
        float limb = pow(1.0 - ndv, 1.55);
        float limbDark = 1.0 - limb * 0.82;
        // composite photosphere
        vec3 hot = vec3(1.0, 0.92, 0.72);
        vec3 mid = vec3(1.0, 0.62, 0.22);
        vec3 deep = vec3(0.72, 0.26, 0.07);
        vec3 col = mix(deep, mid, cells);
        col = mix(col, hot, smoothstep(0.55, 0.9, gran) * uGranule);
        col = mix(col, vec3(0.24, 0.09, 0.03), spotMask * 0.85);
        col = mix(col, vec3(0.55, 0.3, 0.1), spotMask * (1.0 - umbra) * 0.5);
        col *= limbDark;
        col *= 0.92 + 0.16 * uGlow;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
    uniforms: coreUniforms,
  });
  const core = new THREE.Mesh(new THREE.SphereGeometry(1.08, 72, 48), coreMat);
  scene.add(core);

  // layered corona billboards
  const coronaTex = softDiscTexture(THREE, 128);
  const coronaGroup = new THREE.Group();
  const coronaMats: import('three').ShaderMaterial[] = [];
  for (let i = 0; i < 3; i++) {
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uAmount: { value: 1 },
        uMap: { value: coronaTex },
        uTint: { value: new THREE.Color(i === 0 ? '#ffb14e' : i === 1 ? '#ff8a34' : '#ff7222') },
        uScale: { value: 2.1 + i * 0.85 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        uniform sampler2D uMap;
        uniform float uTime;
        uniform float uAmount;
        uniform vec3 uTint;
        uniform float uScale;
        void main() {
          float d = length(vUv - 0.5) * 2.0;
          float body = smoothstep(1.0, 0.12, d);
          float pulse = 0.9 + 0.1 * sin(uTime * (0.8 + uScale) + uScale * 3.0);
          vec3 col = uTint * body * pulse * uAmount;
          float a = pow(body, 1.7) * (0.5 - (uScale - 2.1) * 0.12);
          gl_FragColor = vec4(col, a);
        }
      `,
    });
    coronaMats.push(mat);
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
    quad.scale.setScalar(2.1 + i * 0.85);
    coronaGroup.add(quad);
  }
  scene.add(coronaGroup);

  // prominences — shader arcs on the limb
  const promUniforms = { uTime: { value: 0 }, uAmount: { value: 1 } };
  const promMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: promUniforms,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      uniform float uTime;
      uniform float uAmount;
      void main() {
        // thin curved filament rising from the footpoint (lifecycle fade)
        float t = vUv.y;
        float cx = 0.5 + t * t * 0.22 - 0.11;      // arc drifts sideways with height
        float dx = abs(vUv.x - cx);
        float core = smoothstep(0.075, 0.0, dx);   // narrow hot core
        float halo = smoothstep(0.30, 0.05, dx) * 0.28; // faint wide sheath
        float body = smoothstep(0.02, 0.3, t) * smoothstep(1.0, 0.62, t);
        float wobble = 0.8 + 0.2 * sin(uTime * 1.7 + t * 9.0);
        vec3 col = mix(vec3(1.0, 0.42, 0.14), vec3(1.0, 0.75, 0.4), t);
        gl_FragColor = vec4(col * wobble, (core + halo) * body * 0.75 * uAmount);
      }
    `,
  });
  const prominences: { mesh: import('three').Mesh; ang: number; phase: number; speed: number; span: number }[] = [];
  for (let i = 0; i < 6; i++) {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(0.26 + (i % 3) * 0.08, 0.5), promMat);
    const ang = -2.6 + (i / 6) * 5.2;
    prominences.push({ mesh, ang, phase: i / 6, speed: 0.1 + (i % 4) * 0.03, span: 0.7 + (i % 3) * 0.2 });
    scene.add(mesh);
  }

  // coronal magnetic loops with flowing plasma packets
  const loopUniforms = { uTime: { value: 0 }, uAmount: { value: 1 } };
  const loopMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: loopUniforms,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      uniform float uTime;
      uniform float uAmount;
      void main() {
        // tube fades toward the footpoints (u runs along it, v around it: the
        // fade used to cut a seam into the side instead); packets flow along u
        float edge = smoothstep(0.0, 0.2, vUv.x) * smoothstep(1.0, 0.8, vUv.x);
        float flow = smoothstep(0.0, 0.45, sin((vUv.x * 4.0 - uTime * 0.9) * 3.14159) * 0.5 + 0.5);
        vec3 col = mix(vec3(0.92, 0.62, 0.34), vec3(1.0, 0.82, 0.55), flow);
        float a = edge * (0.2 + flow * 0.38) * uAmount;
        gl_FragColor = vec4(col, a);
      }
    `,
  });
  const loops: import('three').Mesh[] = [];
  for (let i = 0; i < 4; i++) {
    const ang = 0.6 + (i / 4) * Math.PI * 1.6;
    // r43: three control points made a spike, two straight lines like an "A". A
    // coronal loop is an arch that stands on the surface.
    const base = [-0.5, 0.34, 0.02, 0.58][i];
    const reach = [0.3, 0.24, 0.34, 0.2][i];
    const points: import('three').Vector3[] = [];
    for (let k = 0; k <= 14; k++) {
      const u = k / 14;
      const arch = Math.sin(Math.PI * u);
      const a = ang + (u - 0.5) * 0.62;
      const lat = base + (u - 0.5) * 0.3;
      const r = 1.0 + reach * Math.pow(arch, 0.75);
      points.push(new THREE.Vector3(Math.cos(a) * Math.cos(lat) * r, Math.sin(lat) * r, Math.sin(a) * Math.cos(lat) * r));
    }
    const geo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 48, 0.014, 6, false);
    const mesh = new THREE.Mesh(geo, loopMat);
    loops.push(mesh);
    scene.add(mesh);
  }

  // fusion: orbital dust ring
  const dustUniforms = { uTime: { value: 0 }, uAmount: { value: 0 } };
  const dustGeo = new THREE.BufferGeometry();
  const DUST = 260;
  {
    const pos = new Float32Array(DUST * 3);
    for (let i = 0; i < DUST; i++) {
      const a = (i / DUST) * Math.PI * 2;
      const r = 1.75 + Math.sin(i * 13.7) * 0.28;
      pos[i * 3] = Math.cos(a) * r;
      pos[i * 3 + 1] = Math.sin(a * 2 + i) * 0.06;
      pos[i * 3 + 2] = Math.sin(a) * r * 0.32;
    }
    dustGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  }
  const dustMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: dustUniforms,
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uAmount;
      varying float vA;
      void main() {
        vec3 p = position;
        float a = uTime * 0.14;
        float ca = cos(a);
        float sa = sin(a);
        p.xz = mat2(ca, -sa, sa, ca) * p.xz;
        vA = 0.5 + 0.5 * sin(uTime * 2.0 + position.x * 9.0);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = 2.2;
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vA;
      uniform float uAmount;
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        gl_FragColor = vec4(0.95, 0.8, 0.6, smoothstep(1.0, 0.1, d) * 0.7 * vA * uAmount);
      }
    `,
  });
  const dust = new THREE.Points(dustGeo, dustMat);
  dust.frustumCulled = false;
  dust.visible = false;
  scene.add(dust);

  const starfield = buildStarfield(THREE, STARS, 5.5, 0x51a11e);
  scene.add(starfield.points);

  let time = 0;
  const ease = makeEase();
  const tmpCol = { r: 0, g: 0, b: 0 };

  return {
    id: 'sun',
    scene,
    camera,
    update(dt: number, t: number, phase: NvtPhaseContext) {
      time = t;
      const glow = phase.mood.glow + ease.kickNow(dt) * 0.6;
      coreUniforms.uTime.value = phase.flow;
      coreUniforms.uGranule.value = ease.to('gran', phase.phaseId === 'active-surface' ? 1.35 : 1, dt);
      coreUniforms.uSpot.value = 0.5 + 0.5 * ease.to('spot', phase.phaseId === 'quiet-photosphere' ? 0.5 : 1, dt);
      coreUniforms.uGlow.value = glow;

      const flare = ease.to('flare', phase.phaseId === 'flare-event' ? 1.5 : 1, dt);
      for (const m of coronaMats) {
        m.uniforms.uTime.value = time;
        m.uniforms.uAmount.value = flare * glow;
      }
      promUniforms.uTime.value = time;
      promUniforms.uAmount.value = glow * ease.to('prom', phase.phaseId === 'prominence' ? 1.4 : 0.9, dt);
      // QA surface: toggle layers to isolate artifacts (browser console only)
      const w = window as unknown as Record<string, unknown>;
      w.__NVT_SUN_LAYERS = { corona: coronaGroup, prominences: prominences.map((p) => p.mesh), sun: scene };
      for (const p of prominences) {
        const life = (time * p.speed + p.phase) % 1;
        const grow = Math.sin(life * Math.PI);
        const ang = p.ang + Math.sin(time * 0.05) * 0.1;
        p.mesh.position.set(Math.cos(ang) * 1.28 * (0.8 + 0.4 * grow), Math.sin(ang) * 1.28 * (0.8 + 0.4 * grow), 0.12);
        p.mesh.rotation.z = ang - Math.PI / 2;
        p.mesh.scale.y = 0.4 + grow * 0.9;
        p.mesh.visible = grow > 0.05;
      }
      loopUniforms.uTime.value = time;
      loopUniforms.uAmount.value = glow * ease.to('loops', phase.phaseId === 'magnetic-activity' ? 1.3 : 0.75, dt);

      // fusion: orbital dust
      const wantDust = phase.fusion === 'orbital-dust';
      dust.visible = wantDust && phase.fusionT > 0.01;
      dustUniforms.uTime.value = time;
      dustUniforms.uAmount.value = wantDust ? phase.fusionT : 0;

      starfield.setDensity(ease.to('stars', phase.phaseId === 'orbital-transition' ? 1 : 0.5, dt));
      (starfield.points.material as import('three').ShaderMaterial).uniforms.uTime.value = time;

      core.rotation.y = phase.flow * 0.02;
      tmpCol.r = Math.round(phase.mood.tintB[0]);
      tmpCol.g = Math.round(phase.mood.tintB[1]);
      tmpCol.b = Math.round(phase.mood.tintB[2]);
    },
    resize(w: number, h: number) {
      camera.aspect = Math.max(0.4, w / Math.max(1, h));
      camera.updateProjectionMatrix();
    },
    click(_x: number, _y: number, _w: number, _h: number) {
      // bounded flare feedback: brief corona surge (decays in update)
      ease.kick();
    },
    dispose() {
      disposeObjectTree(scene);
      starfield.dispose();
      coronaTex.dispose();
      scene.clear();
    },
  };
}
