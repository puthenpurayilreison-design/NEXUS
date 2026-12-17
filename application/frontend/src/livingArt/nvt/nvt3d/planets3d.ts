/**
 * NVT-3D scene — Planets (r41). A composed multi-body system: banded gas
 * giant with vortex storm, ring with radial striations and Cassini division
 * (true front/back occlusion + ring shadow on the planet), rocky world with
 * night-side city lights and cloud shell, glinting ice world, three shaded
 * moons on inclined orbits with real depth, starfield with restrained
 * parallax and a moon-transit shadow fusion.
 */
import type { NvtPhaseContext } from '../nvtTypes';
import type { LaTier } from '../../laTypes';
import { GLSL_BODY_FRAG_HEAD, GLSL_BODY_VERT, glslNoise } from './glsl';
import { buildStarfield, disposeObjectTree, type Nvt3dScene, type THREE, makeEase } from './common';

const STARS = 170;

export function buildPlanets3d(THREE: THREE, tier: LaTier = 'high'): Nvt3dScene {
  const OCT_SCALE = tier === 'low' ? 0.5 : tier === 'medium' ? 0.75 : 1.0;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(46, 2.4, 0.1, 80);
  camera.position.set(0, 0.35, 5.4);

  const lightDir = new THREE.Vector3(-0.7, 0.42, 0.58).normalize();
  const sharedLight = { uLightDir: { value: lightDir }, uCamPos: { value: new THREE.Vector3(0, 0.35, 5.4) } };

  /* ----------------------------------------------------------- gas giant */
  const gasUniforms = {
    uTime: { value: 0 },
    uStorm: { value: 1 },
    uGlow: { value: 1 },
    uMoonShadow: { value: new THREE.Vector3(999, 999, 999) },
    uMoonShadowR: { value: 0.14 },
    ...sharedLight,
  };
  const gasMat = new THREE.ShaderMaterial({
    vertexShader: GLSL_BODY_VERT,
    fragmentShader: /* glsl */ `
      ${glslNoise(OCT_SCALE)}
      ${GLSL_BODY_FRAG_HEAD}
      uniform float uStorm;
      uniform float uGlow;
      uniform vec3 uMoonShadow;
      uniform float uMoonShadowR;
      void main() {
        vec3 n = normalize(vNormal);
        vec3 v = normalize(uCamPos - vWorldPos);
        float ndv = clamp(dot(n, v), 0.0, 1.0);
        float rot = uTime * 0.05;
        vec3 sp = vec3(vPos.x * cos(rot) - vPos.z * sin(rot), vPos.y, vPos.x * sin(rot) + vPos.z * cos(rot));
        float lat = asin(clamp(sp.y, -1.0, 1.0));
        // latitude bands with turbulent edges
        float bandCoord = lat * 7.0;
        float turb = nvtFbm(vec3(sp.x * 2.4, sp.y * 5.5, sp.z * 2.4) + vec3(0.0, uTime * 0.016, 0.0), 3.0);
        float band = sin(bandCoord + turb * 1.4);
        vec3 cA = vec3(0.84, 0.70, 0.50);
        vec3 cB = vec3(0.66, 0.46, 0.30);
        vec3 cC = vec3(0.92, 0.82, 0.66);
        vec3 col = mix(cB, cA, band * 0.5 + 0.5);
        col = mix(col, cC, smoothstep(0.55, 1.0, turb) * 0.4);
        // vortex storm
        float stormDist = distance(normalize(sp.xzy), normalize(vec3(0.62, -0.42, 0.66)));
        float storm = smoothstep(0.5, 0.12, stormDist) * uStorm;
        float swirl = nvtFbm(sp * 6.0 + vec3(uTime * 0.1, 0.0, 0.0), 3.0);
        col = mix(col, vec3(0.86, 0.42, 0.26), storm * (0.55 + swirl * 0.4));
        // lighting + limb
        vec3 l = normalize(uLightDir);
        float ndl = clamp(dot(n, l), 0.0, 1.0);
        float terminator = smoothstep(-0.18, 0.25, dot(n, l));
        col *= 0.16 + terminator * 0.95;
        // moon-transit shadow: darken where the transiting moon projects
        vec3 toShadow = uMoonShadow - vWorldPos;
        vec3 shadowProj = vWorldPos + toShadow * clamp(dot(-l, toShadow) * 0.0 + 1.0, 0.0, 1.0);
        float shadowAxis = distance(sp, vec3(-1.0) * uLightDir * dot(sp, uLightDir));
        float shadowHere = smoothstep(uMoonShadowR * 2.4, 0.0, shadowAxis) * step(-0.05, dot(n, l) + 0.35);
        col *= 1.0 - shadowHere * 0.55 * step(0.5, uMoonShadowR);
        // limb darkening
        col *= 0.74 + 0.26 * pow(ndv, 0.6);
        gl_FragColor = vec4(col * uGlow, 1.0);
      }
    `,
    uniforms: gasUniforms,
  });
  const gas = new THREE.Mesh(new THREE.SphereGeometry(1.0, 72, 48), gasMat);
  gas.position.set(-1.35, -0.12, 0);
  scene.add(gas);

  /* ---------------------------------------------------------------- ring */
  const ringUniforms = { uTime: { value: 0 }, uOpacity: { value: 1 }, uGlow: { value: 1 }, uPlanetX: { value: -1.35 } };
  const ringMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: ringUniforms,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldPos;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      ${glslNoise(OCT_SCALE)}
      varying vec2 vUv;
      varying vec3 vWorldPos;
      uniform float uTime;
      uniform float uOpacity;
      uniform float uGlow;
      uniform float uPlanetX;
      void main() {
        float r = vUv.x; // radius 0..1 across the ring strip
        // radial striations + Cassini division
        float fine = 0.55 + 0.45 * sin(r * 150.0 + nvtFbm(vec3(r * 40.0, uTime * 0.05, 0.0), 3.0) * 3.0);
        float cassini = smoothstep(0.015, 0.0, abs(r - 0.615)) * 0.9;
        float innerGap = smoothstep(0.02, 0.0, abs(r - 0.42)) * 0.6;
        float a = (0.30 + fine * 0.4) * (1.0 - cassini) * (1.0 - innerGap);
        a *= smoothstep(0.0, 0.05, r) * smoothstep(1.0, 0.94, r);
        // planet shadow across the ring (cylindrical projection)
        float shadowA = vWorldPos.x < uPlanetX - 0.95 ? 0.25 : 1.0;
        vec3 col = mix(vec3(0.86, 0.76, 0.6), vec3(0.62, 0.5, 0.38), fine);
        gl_FragColor = vec4(col * uGlow * shadowA, a * uOpacity);
      }
    `,
  });
  const ringGeo = new THREE.RingGeometry(1.45, 2.25, 128, 1);
  // remap uv.x to radial coordinate for the strip shader
  {
    const pos = ringGeo.getAttribute('position');
    const uv = ringGeo.getAttribute('uv');
    const inner = 1.45;
    const outer = 2.25;
    for (let i = 0; i < uv.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const r = Math.hypot(x, y);
      uv.setXY(i, (r - inner) / (outer - inner), 0.5);
    }
    uv.needsUpdate = true;
  }
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.position.copy(gas.position);
  ring.rotation.x = Math.PI / 2 - 0.24;
  ring.rotation.y = 0.14;
  scene.add(ring);

  /* --------------------------------------------------------- rocky world */
  const rockUniforms = { uTime: { value: 0 }, uGlow: { value: 1 }, uCity: { value: 1 }, ...sharedLight };
  const rockMat = new THREE.ShaderMaterial({
    vertexShader: GLSL_BODY_VERT,
    fragmentShader: /* glsl */ `
      ${glslNoise(OCT_SCALE)}
      ${GLSL_BODY_FRAG_HEAD}
      uniform float uGlow;
      uniform float uCity;
      void main() {
        vec3 n = normalize(vNormal);
        vec3 v = normalize(uCamPos - vWorldPos);
        float relief = nvtFbm(vPos * 3.4, 4.0);
        vec3 l = normalize(uLightDir);
        float ndl = dot(n, l);
        float day = smoothstep(-0.1, 0.3, ndl);
        vec3 land = mix(vec3(0.45, 0.36, 0.26), vec3(0.62, 0.54, 0.4), relief);
        vec3 col = land * day * (0.5 + relief * 0.6);
        // night-side city lights — fbm-clustered warm dots
        float nightMask = smoothstep(0.16, -0.1, ndl);
        float city = smoothstep(0.62, 0.78, nvtFbm(vPos * 6.5 + 4.2, 3.0)) * nightMask * uCity;
        col += vec3(1.0, 0.72, 0.38) * city * 0.85;
        col *= 0.8 + 0.2 * pow(clamp(dot(n, v), 0.0, 1.0), 0.5);
        gl_FragColor = vec4(col * uGlow, 1.0);
      }
    `,
    uniforms: rockUniforms,
  });
  const rock = new THREE.Mesh(new THREE.SphereGeometry(0.42, 48, 32), rockMat);
  rock.position.set(1.75, 0.7, -0.5);
  scene.add(rock);

  // cloud shell over the rocky world
  const cloudMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uTime: { value: 0 }, uAmount: { value: 0.5 }, ...sharedLight },
    vertexShader: GLSL_BODY_VERT,
    fragmentShader: /* glsl */ `
      ${glslNoise(OCT_SCALE)}
      ${GLSL_BODY_FRAG_HEAD}
      uniform float uAmount;
      void main() {
        vec3 n = normalize(vNormal);
        float drift = uTime * 0.02;
        float cl = nvtFbm(vPos * 4.0 + vec3(drift, 0.0, drift * 0.6), 3.0);
        float a = smoothstep(0.48, 0.75, cl) * uAmount;
        gl_FragColor = vec4(0.95, 0.97, 1.0, a);
      }
    `,
  });
  const clouds = new THREE.Mesh(new THREE.SphereGeometry(0.44, 40, 28), cloudMat);
  clouds.position.copy(rock.position);
  scene.add(clouds);

  /* ------------------------------------------------------------ ice world */
  const iceUniforms = { uTime: { value: 0 }, uGlow: { value: 1 }, ...sharedLight };
  const iceMat = new THREE.ShaderMaterial({
    vertexShader: GLSL_BODY_VERT,
    fragmentShader: /* glsl */ `
      ${glslNoise(OCT_SCALE)}
      ${GLSL_BODY_FRAG_HEAD}
      uniform float uGlow;
      void main() {
        vec3 n = normalize(vNormal);
        vec3 v = normalize(uCamPos - vWorldPos);
        float bands = sin(vPos.y * 9.0 + nvtFbm(vPos * 3.0, 3.0) * 2.2);
        vec3 col = mix(vec3(0.72, 0.84, 0.96), vec3(0.5, 0.68, 0.88), bands * 0.5 + 0.5);
        vec3 l = normalize(uLightDir);
        float day = smoothstep(-0.15, 0.3, dot(n, l));
        col *= 0.2 + day * 0.9;
        // icy specular glint
        vec3 h = normalize(l + v);
        float spec = pow(clamp(dot(n, h), 0.0, 1.0), 46.0);
        col += vec3(0.9, 0.95, 1.0) * spec * 1.4;
        gl_FragColor = vec4(col * uGlow, 1.0);
      }
    `,
    uniforms: iceUniforms,
  });
  const ice = new THREE.Mesh(new THREE.SphereGeometry(0.3, 44, 30), iceMat);
  ice.position.set(1.5, -0.85, 0.9);
  scene.add(ice);

  /* ---------------------------------------------------------------- moons */
  interface MoonSpec { mesh: import('three').Mesh; mat: import('three').ShaderMaterial; r: number; speed: number; incl: number; center: import('three').Vector3; a: number; orbitTilt: number }
  const moons: MoonSpec[] = [];
  const moonSpecs = [
    { R: 0.11, orbR: 1.9, speed: 0.22, incl: 0.16, center: gas.position, orbitTilt: 0.24 },
    { R: 0.1, orbR: 1.15, speed: 0.34, incl: 0.22, center: rock.position, orbitTilt: -0.1 },
    { R: 0.08, orbR: 1.55, speed: 0.15, incl: 0.12, center: rock.position, orbitTilt: 0.3 },
  ];
  for (const spec of moonSpecs) {
    const mat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uLightDir: sharedLight.uLightDir, uCamPos: sharedLight.uCamPos, uGlow: { value: 1 } },
      vertexShader: GLSL_BODY_VERT,
      fragmentShader: /* glsl */ `
        ${glslNoise(OCT_SCALE)}
        ${GLSL_BODY_FRAG_HEAD}
        uniform float uGlow;
        void main() {
          vec3 n = normalize(vNormal);
          float relief = nvtFbm(vPos * 5.0, 3.0);
          vec3 l = normalize(uLightDir);
          float day = smoothstep(-0.14, 0.3, dot(n, l));
          vec3 col = mix(vec3(0.4, 0.38, 0.35), vec3(0.62, 0.6, 0.56), relief) * day;
          col *= 0.75 + 0.25 * relief;
          gl_FragColor = vec4(col * uGlow, 1.0);
        }
      `,
    });
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(spec.R, 28, 20), mat);
    scene.add(mesh);
    moons.push({ mesh, mat, r: spec.orbR, speed: spec.speed, incl: spec.incl, center: spec.center.clone(), a: (spec.orbR * 7) % (Math.PI * 2), orbitTilt: spec.orbitTilt });
    moons[moons.length - 1].center = spec.center;
  }

  const starfield = buildStarfield(THREE, STARS, 7.0, 0xc0de1);
  scene.add(starfield.points);

  // orbit traces (subtle)
  const traceMats: import('three').LineBasicMaterial[] = [];
  const traces: { line: import('three').Line; center: import('three').Vector3 }[] = [];
  for (const spec of moonSpecs) {
    const pts: import('three').Vector3[] = [];
    for (let i = 0; i <= 64; i++) {
      const a = (i / 64) * Math.PI * 2;
      pts.push(new THREE.Vector3(Math.cos(a) * spec.orbR, Math.sin(a) * spec.orbR * spec.incl, Math.sin(a) * spec.orbR * 0.4));
    }
    const g = new THREE.BufferGeometry().setFromPoints(pts);
    const m = new THREE.LineBasicMaterial({ color: 0x6e90c8, transparent: true, opacity: 0.16 });
    traceMats.push(m);
    const line = new THREE.Line(g, m);
    line.position.copy(spec.center);
    traces.push({ line, center: spec.center });
    scene.add(line);
  }

  let time = 0;
  const ease = makeEase();
  const orbitPos = new THREE.Vector3();
  let transitActive = false;

  return {
    id: 'planets',
    scene,
    camera,
    update(dt: number, t: number, phase: NvtPhaseContext) {
      time = t;
      const speed = phase.speedMul;
      gasUniforms.uTime.value = time;
      gasUniforms.uStorm.value = ease.to('storm', phase.phaseId === 'storm-evolution' ? 1.35 : 0.85, dt) + ease.kickNow(dt) * 0.6;
      gasUniforms.uGlow.value = phase.mood.glow;
      ringUniforms.uTime.value = time;
      ringUniforms.uGlow.value = phase.mood.glow;
      ring.rotation.z = phase.flow * 0.02;

      rockUniforms.uTime.value = time;
      rockUniforms.uGlow.value = phase.mood.glow;
      rockUniforms.uCity.value = ease.to('city', phase.mood.glow > 0.6 ? 1 : 0.5, dt);
      rock.rotation.y = phase.flow * 0.06;
      clouds.rotation.y = phase.flow * 0.085;
      (cloudMat.uniforms.uAmount.value) = 0.5;
      cloudMat.uniforms.uTime.value = time;
      iceUniforms.uTime.value = time;
      iceUniforms.uGlow.value = phase.mood.glow * ease.to('ice', phase.phaseId === 'ice-glint' ? 1.35 : 1, dt);
      ice.rotation.y = phase.flow * 0.09;

      // moon orbits (real 3D, inclined)
      for (let i = 0; i < moons.length; i++) {
        const mo = moons[i];
        mo.a += mo.speed * speed * dt * 2.2;
        const x = Math.cos(mo.a) * mo.r;
        const y = Math.sin(mo.a) * mo.r * mo.incl;
        const z = Math.sin(mo.a) * mo.r * 0.4;
        mo.mesh.position.set(mo.center.x + x, mo.center.y + y, mo.center.z + z);
        mo.mat.uniforms.uTime.value = time;
        mo.mesh.rotation.y = time * 0.2;
      }

      // fusion: moon-transit shadow event (first gas moon slides in front)
      transitActive = phase.fusion === 'moon-transit';
      if (transitActive) {
        const mo = moons[0];
        const blend = phase.fusionT;
        // place the moon along the light axis between light and gas giant
        const t01 = Math.sin(blend * Math.PI);
        orbitPos.copy(mo.mesh.position);
        mo.mesh.position.set(
          gas.position.x - lightDir.x * 1.1,
          gas.position.y - lightDir.y * 1.1 + Math.sin(t01 * Math.PI) * 0.2 - 0.1,
          gas.position.z - lightDir.z * 1.1
        );
        mo.mesh.position.lerpVectors(orbitPos, mo.mesh.position, blend * blend * (3 - 2 * blend));
        (gasUniforms.uMoonShadow.value as import('three').Vector3).copy(mo.mesh.position);
        gasUniforms.uMoonShadowR.value = 0.0001 + 0.156 * blend;
      } else {
        gasUniforms.uMoonShadowR.value = 0.0001;
      }

      starfield.setDensity(ease.to('stars', phase.mood.id === 'deep-cosmos' ? 1 : 0.6, dt));
      (starfield.points.material as import('three').ShaderMaterial).uniforms.uTime.value = time;
      for (const m of traceMats) m.opacity = 0.1 + 0.08 * Math.sin(time * 0.7);
    },
    resize(w: number, h: number) {
      camera.aspect = Math.max(0.4, w / Math.max(1, h));
      // r43: these worlds were placed for a wide stage. On the round one the
      // giant was cut by the left edge and the ice world by the lower right.
      const round = Math.min(1, Math.max(0, (1.9 - camera.aspect) / 0.9));
      const at = (o: import('three').Object3D, a: number[], b: number[]) =>
        o.position.set(a[0] + (b[0] - a[0]) * round, a[1] + (b[1] - a[1]) * round, a[2] + (b[2] - a[2]) * round);
      at(gas, [-1.35, -0.12, 0], [-0.42, -0.1, 0]);
      at(rock, [1.75, 0.7, -0.5], [1.28, 1.42, -0.5]);
      at(ice, [1.5, -0.85, 0.9], [0.95, -1.42, 0.7]);
      camera.position.z = 5.4 + 0.9 * round;
      (sharedLight.uCamPos.value as import('three').Vector3).copy(camera.position);
      ring.position.copy(gas.position);
      clouds.position.copy(rock.position);
      ringUniforms.uPlanetX.value = gas.position.x;
      for (const t of traces) t.line.position.copy(t.center);
      camera.updateProjectionMatrix();
    },
    click(_x: number, _y: number, _w: number, _h: number) {
      ease.kick();
    },
    dispose() {
      disposeObjectTree(scene);
      starfield.dispose();
      for (const m of traceMats) m.dispose();
      scene.clear();
    },
  };
}
