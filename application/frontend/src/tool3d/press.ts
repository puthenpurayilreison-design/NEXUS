/**
 * Compressor: a real press. A block with the name of the file type lies between two plates; they
 * come together as far as the work has got, air leaves at the sides, and at the end the block
 * stays as tall as the file is now compared with before.
 */
import type * as T from 'three';
import { castShadows, follow, studioLight } from '../livingArt/worlds/kit';
import type { PressData, ToolBuilder } from './list';

const SHOW: [string, string][] = [['JPG', '#ff9f2e'], ['PDF', '#ff4d5e'], ['MP4', '#3d8bff'], ['ZIP', '#9a6bff']];
const H = 1.36; // the block at its full height

const press: ToolBuilder<PressData> = async (kit) => {
  const { THREE } = kit;
  const { RoundedBoxGeometry } = await import('three/addons/geometries/RoundedBoxGeometry.js');
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(27, 1, 0.1, 60);
  await studioLight(kit, scene, 0.55);
  const key = new THREE.DirectionalLight('#ffffff', 2.4);
  key.position.set(-3.4, 6.5, 5.5);
  scene.add(key);
  castShadows(kit, key, 3);
  const glow = new THREE.PointLight('#6fb0ff', 0, 7);
  glow.position.set(0, 0, 1.7);
  scene.add(glow);
  const rig = new THREE.Group();
  scene.add(rig);

  const metal = kit.own(new THREE.MeshPhysicalMaterial({ color: '#c9d0da', metalness: 1, roughness: 0.24, clearcoat: 0.4 }));
  const dark = kit.own(new THREE.MeshPhysicalMaterial({ color: '#5b6472', metalness: 1, roughness: 0.34 }));
  const gold = kit.own(new THREE.MeshPhysicalMaterial({ color: '#f0bd62', metalness: 1, roughness: 0.18 }));
  const solid = (g: T.BufferGeometry, m: T.Material): T.Mesh => {
    const x = new THREE.Mesh(kit.own(g), m);
    x.castShadow = x.receiveShadow = true;
    return x;
  };
  const plate = (): T.Group => {
    const g = new THREE.Group();
    g.add(solid(new RoundedBoxGeometry(2.5, 0.2, 1.7, 5, 0.09), metal));
    const lip = solid(new RoundedBoxGeometry(2.1, 0.07, 1.4, 3, 0.03), dark);
    lip.position.y = 0.12;
    g.add(lip);
    return g;
  };
  const upper = plate(), lower = plate();
  lower.rotation.x = Math.PI;
  rig.add(upper, lower);
  const ram = solid(new THREE.CylinderGeometry(0.24, 0.24, 2.2, 40), metal);
  ram.position.y = 1.2;
  const ring = solid(new THREE.TorusGeometry(0.27, 0.05, 14, 44), gold);
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 0.19;
  upper.add(ram, ring);
  const foot = ram.clone();
  const ring2 = ring.clone();
  lower.add(foot, ring2);
  for (const x of [-1.03, 1.03]) {
    const post = solid(new THREE.CylinderGeometry(0.055, 0.055, 4.4, 24), metal);
    post.position.set(x, 0, -0.56);
    rig.add(post);
    for (const g of [upper, lower]) {
      const collar = solid(new THREE.CylinderGeometry(0.115, 0.115, 0.3, 28), gold);
      collar.position.set(x, 0.02, -0.56);
      g.add(collar);
    }
  }

  // The block. Pressed, its sides swell a little in the middle, like something with a body.
  const shape = { uH: { value: 1 }, uBulge: { value: 0 } };
  const bend = (m: T.MeshPhysicalMaterial): T.MeshPhysicalMaterial => {
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, shape);
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uH, uBulge;')
        .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
          float yy = position.y / ${(H / 2).toFixed(3)};
          objectNormal = normalize(vec3(objectNormal.x, objectNormal.y / max(uH, 0.12) + 2.0 * uBulge * yy * (abs(objectNormal.x) + abs(objectNormal.z)), objectNormal.z));`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          transformed.xz *= 1.0 + uBulge * (1.0 - yy * yy);
          transformed.y *= uH;`);
    };
    m.customProgramCacheKey = () => 'press';
    return m;
  };
  const cv = document.createElement('canvas');
  cv.width = cv.height = 512;
  const face = kit.own(new THREE.CanvasTexture(cv));
  face.colorSpace = THREE.SRGBColorSpace;
  face.anisotropy = 8;
  const skin = { roughness: 0.22, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.08, envMapIntensity: 0.6 };
  const side = bend(kit.own(new THREE.MeshPhysicalMaterial(skin)));
  const front = bend(kit.own(new THREE.MeshPhysicalMaterial({ ...skin, map: face })));
  const block = new THREE.Mesh(kit.own(new RoundedBoxGeometry(1.3, H, 0.92, 10, 0.15)), [side, side, side, side, front, side]);
  block.castShadow = true;
  // The sides swell in the shadow too.
  const deep = kit.own(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }));
  deep.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, shape);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float uH, uBulge;').replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed.y *= uH;');
  };
  block.customDepthMaterial = deep;
  rig.add(block);
  let drawn = '';
  const paint = (ext: string, color: string): void => {
    if (drawn === ext + color) return;
    drawn = ext + color;
    const g = cv.getContext('2d')!;
    g.fillStyle = `#${new THREE.Color(color).offsetHSL(0, 0.12, -0.07).getHexString()}`;
    g.fillRect(0, 0, 512, 512);
    g.fillStyle = 'rgba(255,255,255,0.96)';
    const word = ext.slice(0, 4) || '•';
    g.font = `700 ${word.length > 3 ? 150 : 178}px "SF Pro Display", Inter, system-ui, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(word, 256, 268);
    face.needsUpdate = true;
    side.color.set(color).offsetHSL(0, 0.12, -0.07);
  };

  // What leaves the file: small beads pushed out at the four sides.
  const N = 90;
  const beadMat = kit.own(new THREE.MeshPhysicalMaterial({ roughness: 0.2, clearcoat: 1 }));
  const beads = kit.own(new THREE.InstancedMesh(kit.own(new THREE.SphereGeometry(0.045, 12, 8)), beadMat, N));
  beads.frustumCulled = false;
  const bead = Array.from({ length: N }, () => ({ life: 1, p: new THREE.Vector3(), v: new THREE.Vector3(), s: 1 }));
  const hide = new THREE.Matrix4().makeScale(0, 0, 0);
  for (let i = 0; i < N; i += 1) beads.setMatrixAt(i, hide);
  rig.add(beads);
  let nextBead = 0;
  const spit = (n: number, h: number): void => {
    for (let i = 0; i < n; i += 1) {
      const b = bead[nextBead++ % N];
      const s = kit.rnd() < 0.5 ? -1 : 1;
      const wide = kit.rnd() < 0.7;
      b.life = 0;
      b.s = 0.4 + kit.rnd() * 0.9;
      b.p.set(wide ? s * 0.68 : (kit.rnd() - 0.5) * 1.2, (kit.rnd() - 0.5) * h * 0.7, wide ? (kit.rnd() - 0.5) * 0.8 : 0.48);
      b.v.set(wide ? s * (0.9 + kit.rnd() * 1.4) : (kit.rnd() - 0.5) * 1.2, 0.3 + kit.rnd() * 1.1, wide ? (kit.rnd() - 0.3) * 0.9 : 0.7 + kit.rnd());
    }
  };
  const floor = new THREE.Mesh(kit.own(new THREE.PlaneGeometry(12, 12)), kit.own(new THREE.ShadowMaterial({ opacity: 0.26 })));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -1.62;
  floor.receiveShadow = true;
  scene.add(floor);

  // A spring for the height: it presses with weight and gives a little when it stops.
  const h = { x: 1, v: 0 };
  const gap = { x: 1.15, v: 0 };
  const spring = (s: { x: number; v: number }, to: number, dt: number, stiff: number, damp: number): void => {
    for (let i = 0; i < 4; i += 1) {
      s.v += ((to - s.x) * stiff - s.v * damp) * (dt / 4);
      s.x += s.v * (dt / 4);
    }
  };
  const m4 = new THREE.Matrix4();
  let was = '', since = 0, turn = 0, air = 0, slide = 0, nth = 0, poke = 0;
  return {
    scene,
    camera,
    exposure: 1.02,
    update(f, d) {
      if (d.mode !== was) {
        // Finished: the block is let go and jumps a little.
        if (d.mode === 'done' && was === 'work') h.v += 2.2;
        was = d.mode;
        since = 0;
        slide = 0;
      }
      since += f.dt;
      let to = 1, open = 1.15, x = 0, busy = true;
      if (d.mode === 'idle') {
        // By itself: one kind of file after the other comes in, is pressed and goes on.
        const lap = 3.6, at = Math.floor(since / lap), k = since / lap - at;
        nth = at % SHOW.length;
        paint(...SHOW[nth]);
        const io = (a: number): number => a * a * (3 - 2 * a);
        x = k < 0.18 ? -3.2 * (1 - io(k / 0.18)) : k > 0.84 ? 3.2 * io((k - 0.84) / 0.16) : 0;
        const tight = k > 0.24 && k < 0.58;
        to = k > 0.24 ? 0.46 : 1;
        open = tight ? 0 : 0.42;
        if (k < 0.24) h.x = Math.max(h.x, k < 0.02 ? 1 : h.x);
        if (k < 0.02) {
          h.x = 1;
          h.v = 0;
        }
        if (tight && h.v < -0.6) air += f.dt * 90;
      } else if (d.mode === 'waiting') {
        paint(d.ext, d.color);
        open = 0.75;
        x = 0;
        to = 1;
      } else if (d.mode === 'work') {
        paint(d.ext, d.color);
        const p = d.progress;
        // Without a number the press only holds the file and breathes: it promises nothing.
        to = p === null ? 0.95 + Math.sin(since * 2.4) * 0.018 : 1 - 0.62 * p;
        open = 0;
        air += f.dt * (p === null ? 3 : 14);
      } else {
        paint(d.ext, d.color);
        to = Math.max(0.12, Math.min(1, d.left ?? 1));
        open = 0.5;
        busy = since < 2.4;
      }
      poke *= Math.exp(-5 * f.dt);
      spring(h, to - poke * 0.2, f.dt, d.mode === 'done' ? 150 : 95, d.mode === 'done' ? 9 : 15);
      spring(gap, open, f.dt, 80, 15);
      h.x = Math.max(0.1, h.x);
      slide = x;
      const tall = H * h.x;
      shape.uH.value = h.x;
      // As much goes out at the sides as the press takes from the top, within reason.
      shape.uBulge.value = Math.max(0, Math.min(0.16, (gap.x < 0.16 ? 0.1 : 0.02) * (1.4 - h.x) - h.v * 0.03));
      const lift = d.mode === 'waiting' ? 0.16 + Math.sin(since * 2) * 0.05 : 0;
      block.position.set(slide, lift, 0);
      block.rotation.y = d.mode === 'waiting' ? Math.sin(since * 1.3) * 0.2 : d.mode === 'done' ? Math.sin(Math.min(1, since / 1.1) * Math.PI) * 0.35 : 0;
      upper.position.y = tall / 2 + 0.115 + gap.x * 0.72 + (d.mode === 'work' ? Math.sin(f.t * 34) * 0.0025 : 0);
      lower.position.y = -tall / 2 - 0.115 - gap.x * 0.18;
      glow.color.set(d.mode === 'idle' ? SHOW[nth][1] : d.color);
      glow.intensity += ((d.mode === 'work' ? 5 : d.mode === 'done' && since < 1.2 ? 9 * (1 - since / 1.2) : 0) - glow.intensity) * follow(5, f.dt);
      if (air >= 1) {
        spit(Math.floor(air), tall);
        air %= 1;
      }
      beadMat.color.copy(side.color);
      let flying = false;
      for (let i = 0; i < N; i += 1) {
        const b = bead[i];
        if (b.life >= 1) continue;
        b.life += f.dt / 1.1;
        flying = true;
        b.v.y -= 3.4 * f.dt;
        b.p.addScaledVector(b.v, f.dt);
        const s = b.life >= 1 ? 0 : b.s * Math.sin(Math.min(1, b.life * 6) * 1.57) * (1 - b.life ** 3);
        beads.setMatrixAt(i, m4.makeScale(s, s, s).setPosition(b.p));
      }
      if (flying) beads.instanceMatrix.needsUpdate = true;
      turn += ((f.inside ? f.px * 0.5 : Math.sin(f.t * 0.35) * 0.09) - 0.42 - turn) * follow(4, f.dt || 1);
      rig.rotation.y = turn;
      camera.position.y += (1.25 + (f.inside ? f.py * 0.7 : 0) - camera.position.y) * follow(4, f.dt || 1);
      camera.lookAt(0, 0.02, 0);
      return busy || flying || Math.abs(h.v) > 0.01 || f.inside;
    },
    resize(w, hh) {
      const a = w / hh;
      camera.position.set(0, 1.25, a < 1.1 ? 8.6 / Math.max(0.6, a / 1.1) : 8.6);
    },
    click() {
      poke = 1;
      air += 14;
    },
  };
};

export default press;
