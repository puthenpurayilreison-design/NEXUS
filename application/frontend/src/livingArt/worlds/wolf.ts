/** Wolf: a ridge of snow, pines and hills behind, the real moon of tonight. */
import type { World, WorldBuilder } from './kit';
import { castShadows, fbm, follow, makeDrift, makeGround, makeResident, makeSky, noise2, smooth } from './kit';
import { makePines } from './plants';

const wolf: WorldBuilder = (kit): World => {
  const { THREE, rnd } = kit;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 400);
  const sky = makeSky(kit, scene, { at: [-0.3, 0.21, -1], disc: 1.7, aurora: 0.55, fog: [9, 90], night: { top: '#050b1c', low: '#2c4470' } });
  const shadows = castShadows(kit, sky.light, 2.6);

  // The ridge: flat enough where the wolf stands, falling away behind it, hills further out.
  const height = (x: number, z: number): number => {
    const near = smooth(1.4, 5, Math.hypot(x, z));
    const drift = (fbm(x * 0.55 + 4, z * 0.55) - 0.47) * 0.5 * (0.15 + near);
    const fall = -smooth(-1.5, -9, z) * 2.4;
    const hills = smooth(-16, -60, z) * (fbm(x * 0.035 + 9, z * 0.03, 5) * 21 - 3.2);
    const side = smooth(6, 22, Math.abs(x)) * fbm(x * 0.1, z * 0.1 + 3) * 3;
    return drift + fall + hills + side;
  };
  const snow = kit.own(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82 }));
  // Grains that catch the light, only near the eye.
  snow.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vAt;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvAt = position;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vAt;\nfloat sh(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}')
      .replace('#include <opaque_fragment>', `
        vec2 gq = vAt.xz * 150.0; vec2 gp = floor(gq);
        float gl = step(0.9955, sh(gp + floor(normalize(vViewPosition).xy * 18.0))) * smoothstep(0.5, 0.1, length(fract(gq) - 0.5));
        outgoingLight += gl * 0.9 * smoothstep(6.0, 2.0, length(vViewPosition));
        #include <opaque_fragment>`);
  };
  const c1 = new THREE.Color('#e9f1ff'), c2 = new THREE.Color('#9fb4d6');
  const ground = new THREE.Mesh(makeGround(kit, height, 260, 128, (x, z, _y, c) => c.copy(c1).lerp(c2, smooth(0.35, 0.75, noise2(x * 0.8, z * 0.8 + 5)) * 0.35 + smooth(-20, -80, z) * 0.45)), snow);
  ground.receiveShadow = true;
  scene.add(ground);

  // The near ones in full, the wood behind them with fewer boughs.
  const pine = (from: number, deep: number) => () => {
    const back = from > 4;
    const x = back ? (rnd() - 0.5) * 95 : (rnd() < 0.5 ? -1 : 1) * (4.2 + rnd() * 9);
    const z = -from - rnd() * deep;
    return { x, z, y: height(x, z) - 0.15, h: back ? 3.5 + rnd() * 5.5 : 3.6 + rnd() * 3.4 };
  };
  scene.add(
    makePines(kit, { count: 26, snow: 0.75, place: pine(4, 9) }),
    makePines(kit, { count: 42, snow: 0.75, place: pine(13, 13) }),
    makePines(kit, { count: 122, snow: 0.75, far: true, place: pine(26, 39) })
  );

  const flakes = makeDrift(kit, { count: 900, box: [9, 4.6, 9], center: [0, 2, 0.5], fall: 0.42, size: 0.013, color: '#f4f8ff', opacity: 0.85, sway: 0.12 });
  scene.add(flakes.points);

  // Its breath, seen in the cold.
  const breath = makePuffs(kit);
  scene.add(breath.group);

  const it = makeResident(kit, scene, 'wolf', { seed: 7, ground: height, from: [-3.1, -0.9], home: [0.42, 0], heading: 0.62, eye: 0.85, near: 3.2 });
  const howl = (): void => {
    const a = it.animal;
    if (!a) return;
    flakes.gust(-1.6, 0);
    it.ask('howl');
  };

  const eye = new THREE.Vector3(0.3, 0.78, 3);
  const at = new THREE.Vector3(0.08, 0.66, 0);
  // A soft light from where we stand, or its face would be only a shape against the moon.
  const face = new THREE.DirectionalLight('#cfdcff', sky.now.night * 1.5 + 0.3);
  face.position.set(2.4, 2.2, 5);
  scene.add(face);
  const goal = new THREE.Vector3();
  let wait = 2;
  return {
    scene,
    camera,
    exposure: 1.12,
    update(f) {
      sky.update(f);
      shadows();
      flakes.update(f);
      it.update(f);
      const a = it.animal;
      wait -= f.dt;
      if (a && wait <= 0 && a.attachments.mouth) {
        wait = 2.6 + rnd();
        breath.puff(a.attachments.mouth, a.heading);
      }
      breath.update(f.dt);
      goal.set(eye.x + f.px * 0.38 + Math.sin(f.t * 0.09) * 0.16, eye.y + f.py * 0.22, eye.z + Math.sin(f.t * 0.06) * 0.12);
      camera.position.lerp(goal, follow(1.8, f.dt));
      camera.lookAt(at);
    },
    resize(w, h) {
      // A wide window shows the valley beside the wolf. A tall one, like its place on Home, stands as far back as the whole of it needs, tail to nose.
      const wide = w / Math.max(1, h);
      eye.z = wide > 1.4 ? 3.3 : Math.max(2.9, 1.08 / (Math.tan((camera.fov * Math.PI) / 360) * wide));
      at.x = wide > 1.4 ? 0.08 : 0.26;
      if (kit.still || camera.position.lengthSq() === 0) camera.position.copy(eye);
    },
    click: howl,
  };
};

/** A few soft puffs that rise and thin out. */
function makePuffs(kit: Parameters<WorldBuilder>[0]) {
  const { THREE } = kit;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, 'rgba(255,255,255,0.9)');
  r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r;
  g.fillRect(0, 0, 64, 64);
  const map = kit.own(new THREE.CanvasTexture(c));
  const group = new THREE.Group();
  const all = Array.from({ length: 9 }, () => {
    const s = new THREE.Sprite(kit.own(new THREE.SpriteMaterial({ map, transparent: true, opacity: 0, depthWrite: false, color: '#dfeaff' })));
    group.add(s);
    return { s, life: 1, vx: 0, vz: 0 };
  });
  let next = 0;
  return {
    group,
    puff(from: import('three').Object3D, heading: number) {
      for (let i = 0; i < 3; i += 1) {
        const p = all[next++ % all.length];
        from.getWorldPosition(p.s.position);
        p.life = -i * 0.12;
        p.vx = Math.sin(heading) * (0.34 - i * 0.05);
        p.vz = Math.cos(heading) * (0.34 - i * 0.05);
      }
    },
    update(dt: number) {
      for (const p of all) {
        if (p.life >= 1) continue;
        p.life += dt / 1.7;
        const k = Math.max(0, p.life);
        p.s.material.opacity = k > 0 && k < 1 ? 0.2 * Math.sin(Math.min(1, k * 5) * 1.57) * (1 - k) : 0;
        p.s.scale.setScalar(0.05 + k * 0.32);
        if (p.life > 0) {
          p.s.position.x += p.vx * dt * (1 - k);
          p.s.position.z += p.vz * dt * (1 - k);
          p.s.position.y += 0.1 * dt;
        }
      }
    },
  };
}

export default wolf;
