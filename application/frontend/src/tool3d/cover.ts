/**
 * Media Downloader: the cover is taken apart and comes back piece by piece, exactly as much of it
 * as has arrived. The pieces travel in from the left on two ribbons, picture above and sound
 * below, faster when the download is faster; when all is there they lock and light runs over it.
 */
import { castShadows, follow, studioLight } from '../livingArt/worlds/kit';
import type { CoverData, ToolBuilder } from './list';

const cover: ToolBuilder<CoverData> = async (kit, first) => {
  const { THREE } = kit;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 40);
  await studioLight(kit, scene, 0.4);
  const key = new THREE.DirectionalLight('#ffffff', 2.05);
  key.position.set(-2, 3, 6);
  scene.add(key);
  castShadows(kit, key, 2);

  const picture = async (): Promise<import('three').Texture> => {
    if (first.picture) {
      try {
        const t = await new THREE.TextureLoader().loadAsync(first.picture);
        t.colorSpace = THREE.SRGBColorSpace;
        t.anisotropy = 8;
        return t;
      } catch { /* the colours of the platform instead */ }
    }
    const c = document.createElement('canvas');
    c.width = 640;
    c.height = 360;
    const g = c.getContext('2d')!;
    const l = g.createLinearGradient(0, 0, 640, 360);
    const cols = first.colors.length > 1 ? first.colors : [first.colors[0] ?? '#338ced', '#11151f'];
    cols.forEach((x, i) => l.addColorStop(i / (cols.length - 1), x));
    g.fillStyle = l;
    g.fillRect(0, 0, 640, 360);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  const map = kit.own(await picture());
  const img = map.image as { width: number; height: number };
  const ratio = Math.max(0.5, Math.min(2.2, img.width / Math.max(1, img.height)));
  const W = ratio >= 1 ? 2 : 2 * ratio, HH = W / ratio;
  const cols = Math.round(ratio >= 1 ? 40 : 40 * ratio), rows = Math.round(cols / ratio);
  const N = cols * rows;

  const u = { uP: { value: 0 }, uTime: { value: 0 }, uLock: { value: 0 }, uShine: { value: -1 }, uRush: { value: 0 }, uPush: { value: new THREE.Vector3(9, 9, 0) } };
  const g = kit.own(new THREE.BoxGeometry(W / cols, HH / rows, 0.05));
  const cell = new Float32Array(N * 2), rnd = new Float32Array(N * 4);
  for (let i = 0; i < N; i += 1) {
    const cx = i % cols, cy = Math.floor(i / cols);
    cell[i * 2] = cx / cols;
    cell[i * 2 + 1] = cy / rows;
    // From left to right with a ragged front. The order is spread evenly, so that as many pieces
    // are in place as per cent have arrived.
    rnd[i * 4] = (cx / cols) * 0.72 + kit.rnd() * 0.28;
    for (let k = 1; k < 4; k += 1) rnd[i * 4 + k] = kit.rnd();
  }
  const rank = Array.from({ length: N }, (_, i) => i).sort((a, b) => rnd[a * 4] - rnd[b * 4]);
  rank.forEach((i, k) => {
    rnd[i * 4] = k / N;
  });
  g.setAttribute('aCell', new THREE.InstancedBufferAttribute(cell, 2));
  g.setAttribute('aRnd', new THREE.InstancedBufferAttribute(rnd, 4));
  const mat = kit.own(new THREE.MeshPhysicalMaterial({ map, roughness: 0.38, metalness: 0, clearcoat: 0.35, clearcoatRoughness: 0.25 }));
  const move = /* glsl */ `
    float WAIT = 0.09;
    float k = clamp((uP * (1.0 + WAIT) - aRnd.x) / WAIT, 0.0, 1.0);
    k = max(k, uLock);
    float e = 1.0 - pow(1.0 - k, 3.0);
    vec2 home = (aCell + 0.5 / vec2(${cols}.0, ${rows}.0) - 0.5) * vec2(${W.toFixed(4)}, ${HH.toFixed(4)});
    // Not here yet: it waits in the stream at the left, turning.
    float lane = aRnd.y < 0.7 ? 1.0 : -1.0;
    float run = fract(aRnd.z + uTime * (0.12 + uRush * 0.35) * (0.7 + aRnd.w * 0.6));
    float ang = aRnd.w * 6.283 + uTime * 1.6 + run * 5.0;
    vec3 far = vec3(-1.95 + run * 1.75, lane * (0.6 - run * 0.4) + sin(run * 6.0 + aRnd.w * 5.0) * 0.07, 0.42 - run * 0.3) + vec3(0.0, cos(ang), sin(ang)) * (0.05 + aRnd.w * 0.1);
    // On its way it swings out toward us.
    vec3 way = mix(far, vec3(home, 0.0), e) + vec3(0.0, 0.25 * lane, 0.95) * sin(e * 3.1416) * (0.4 + aRnd.w * 0.6);
    // Pieces near the hand lift a little.
    float near = exp(-dot(home - uPush.xy, home - uPush.xy) * 9.0) * uPush.z;
    way.z += near * 0.2 * e;
    float s = mix(0.34 + aRnd.w * 0.3, 0.955 + uLock * 0.05, e) * (smoothstep(0.0, 0.12, run) * (1.0 - smoothstep(0.86, 1.0, run)) * (1.0 - e) + e);
    float rx = (1.0 - e) * (uTime * 1.7 + aRnd.w * 6.0), ry = (1.0 - e) * (uTime * 1.3 + aRnd.z * 6.0) + near * 0.4;
    mat3 R = mat3(cos(ry), 0.0, -sin(ry), 0.0, 1.0, 0.0, sin(ry), 0.0, cos(ry)) * mat3(1.0, 0.0, 0.0, 0.0, cos(rx), sin(rx), 0.0, -sin(rx), cos(rx));`;
  const weave = (s: { uniforms: Record<string, unknown>; vertexShader: string; fragmentShader: string }): void => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aCell; attribute vec4 aRnd; uniform float uP, uTime, uLock, uRush; uniform vec3 uPush; varying float vX; varying float vFresh;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n transformed = R * (transformed * s) + way; vX = home.x / ${W.toFixed(4)} - home.y * 0.25; vFresh = sin(e * 3.1416);`);
  };
  mat.onBeforeCompile = (s) => {
    weave(s);
    s.vertexShader = s.vertexShader
      .replace('#include <uv_vertex>', `#include <uv_vertex>\n vMapUv = aCell + uv / vec2(${cols}.0, ${rows}.0);`)
      .replace('#include <beginnormal_vertex>', `${move}\n#include <beginnormal_vertex>\n objectNormal = R * objectNormal;`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vX; varying float vFresh; uniform float uShine;')
      .replace('#include <opaque_fragment>', `outgoingLight += diffuseColor.rgb * vFresh * 0.7 + vec3(1.0) * exp(-pow((vX - uShine) * 7.0, 2.0)) * 0.55;\n#include <opaque_fragment>`);
  };
  const deep = kit.own(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }));
  deep.onBeforeCompile = (s) => {
    weave(s);
    s.vertexShader = s.vertexShader.replace('#include <begin_vertex>', `${move}\n#include <begin_vertex>`);
  };
  const tiles = kit.own(new THREE.InstancedMesh(g, mat, N));
  const one = new THREE.Matrix4();
  for (let i = 0; i < N; i += 1) tiles.setMatrixAt(i, one);
  tiles.frustumCulled = false;
  tiles.castShadow = tiles.receiveShadow = true;
  tiles.customDepthMaterial = deep;
  const card = new THREE.Group();
  card.add(tiles);
  scene.add(card);
  // The empty frame the pieces fill.
  const back = new THREE.Mesh(kit.own(new THREE.PlaneGeometry(W, HH)), kit.own(new THREE.MeshStandardMaterial({ map, transparent: true, opacity: 0.13, roughness: 0.9 })));
  back.position.z = -0.05;
  back.receiveShadow = true;
  card.add(back);

  // The two ribbons.
  const ribbon = (lane: number, color: string) => {
    const pts = Array.from({ length: 9 }, (_, i) => {
      const run = i / 8;
      return new THREE.Vector3(-2.3 + run * 2.2, lane * (0.62 - run * 0.42) + Math.sin(run * 6) * 0.04, 0.45 - run * 0.36);
    });
    const m = kit.own(
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        // Light only: it adds to what is behind the canvas and covers nothing.
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneFactor,
        blendSrcAlpha: THREE.ZeroFactor,
        blendDstAlpha: THREE.OneFactor,
        uniforms: { uTime: u.uTime, uFlow: { value: 0 }, uA: { value: 0 }, uC: { value: new THREE.Color(color) } },
        vertexShader: 'varying vec2 vUv; varying vec3 vN, vV; void main(){ vUv = uv; vN = normalize(normalMatrix * normal); vec4 mv = modelViewMatrix * vec4(position,1.0); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }',
        fragmentShader: `varying vec2 vUv; varying vec3 vN, vV; uniform float uFlow, uA; uniform vec3 uC;
          void main(){ float f = pow(1.0 - abs(dot(vN, vV)), 1.6); float s = 0.0;
            for (int i = 0; i < 3; i++) { float q = float(i); s += exp(-pow(abs(fract(vUv.x * (1.0 + q) - uFlow * (0.7 + q * 0.35) + q * 0.31) - 0.5) * 9.0, 2.0)); }
            gl_FragColor = vec4(uC * (f * 0.55 + s * 0.42) * uA * smoothstep(0.0, 0.2, vUv.x) * (1.0 - smoothstep(0.86, 1.0, vUv.x)), 1.0); }`,
      })
    );
    const tube = new THREE.Mesh(kit.own(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 70, lane > 0 ? 0.17 : 0.11, 16)), m);
    scene.add(tube);
    return m.uniforms;
  };
  const film = ribbon(1, first.colors[0] ?? '#338ced');
  const sound = ribbon(-1, first.colors[first.colors.length - 1] ?? '#7cc4ff');

  let shown = 0, flow = 0, doneAt = -1, started = 0, lean = 0;
  return {
    scene,
    camera,
    plain: true,
    update(f, d) {
      started += f.dt;
      const end = d.state === 'done' || d.state === 'joining';
      const goal = end ? 1 : (d.progress ?? 0);
      // Never ahead of what has arrived.
      shown += (goal - shown) * follow(end ? 3.2 : 4, f.dt);
      if (Math.abs(goal - shown) < 0.0005) shown = goal;
      // It opens as the whole cover and lets go of what is still missing.
      const hold = Math.max(0, 1 - started / 0.75);
      const rush = d.state === 'loading' ? Math.min(1, Math.max(0.08, Math.log10(Math.max(1, d.speed)) / 7.4)) : 0;
      u.uRush.value += (rush - u.uRush.value) * follow(2, f.dt);
      u.uP.value = Math.max(shown, hold * hold * (3 - 2 * hold));
      u.uTime.value = f.t;
      flow += f.dt * (0.3 + u.uRush.value * 1.5);
      const on = d.state === 'loading' ? 1 : 0;
      film.uFlow.value = flow;
      sound.uFlow.value = flow * 0.8;
      film.uA.value += (on * (f.light ? 0.55 : 0.8) - film.uA.value) * follow(3, f.dt);
      sound.uA.value += (on * (d.sound ? 1 : 0) * (f.light ? 0.5 : 0.75) - sound.uA.value) * follow(3, f.dt);
      if (d.state === 'done' && doneAt < 0 && shown > 0.985) doneAt = f.t;
      const since = doneAt < 0 ? -1 : f.t - doneAt;
      if (since >= 0) {
        u.uLock.value += (1 - u.uLock.value) * follow(6, f.dt);
        u.uShine.value = -0.9 + since * 1.5;
      }
      const hop = since >= 0 && since < 0.9 ? Math.sin((since / 0.9) * Math.PI) * 0.3 * (1 - since * 0.4) : 0;
      const p = u.uPush.value;
      p.set(f.px * 1.15, (f.py * 1.15) / ratio, p.z + ((f.inside ? 1 : 0) - p.z) * follow(5, f.dt));
      lean += ((end && since > 0.9 ? 0 : 0.16) - lean) * follow(2.5, f.dt);
      card.rotation.set(-f.py * 0.12, lean + f.px * 0.2 + hop * 0.5, 0);
      card.position.z = hop;
      return d.state === 'loading' || d.state === 'joining' || since < 2.2 || f.inside;
    },
    resize(w, h) {
      // The finished cover is exactly as large as the picture it stands in for.
      const half = Math.tan((15 * Math.PI) / 180);
      const a = w / h;
      camera.position.set(0, 0, Math.min(HH / 2 / half, W / 2 / half / a) * 1.0 + 0.03);
    },
  };
};

export default cover;
