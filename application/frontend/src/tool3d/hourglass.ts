/**
 * Hourglass on a pile of school books: the sand above is what is left of the wait, the sand below
 * what is behind. At the end the brass bell beside it rings.
 */
import type * as T from 'three';
import { castShadows, clamp01, follow, mix, studioLight, TAU, weld } from '../livingArt/worlds/kit';
import type { ToolBuilder, WaitData } from './list';

/** Inside of the glass: half width at a height from the neck, -1.2 to 1.2. */
const HALF = 1.2;
const glassR = (y: number): number => { const a = Math.min(1, Math.abs(y) / HALF); return 0.045 + 0.67 * Math.sin((Math.PI / 2) * a ** 0.72) * Math.sqrt(1 - 0.36 * a ** 7); };

const hourglass: ToolBuilder<WaitData> = async (kit, first) => {
  const { THREE } = kit;
  const { RoundedBoxGeometry } = await import('three/addons/geometries/RoundedBoxGeometry.js');
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(29, 1, 0.1, 60);
  await studioLight(kit, scene, 0.5);
  const key = new THREE.DirectionalLight('#ffe3b8', 3.1);
  key.position.set(-4.5, 6.5, 4.5);
  scene.add(key);
  const shadow = castShadows(kit, key, 3.6);
  const back = new THREE.DirectionalLight('#6fc0c9', 1.5);
  back.position.set(5, 3, -5);
  scene.add(back);
  const glow = new THREE.PointLight('#ffc070', 5, 6, 1.8);
  glow.position.set(0.2, 1.6, 1.4);
  scene.add(glow);
  const rig = new THREE.Group();
  scene.add(rig);
  const add = (g: T.BufferGeometry, m: T.Material, x = 0, y = 0, z = 0, to: T.Object3D = rig): T.Mesh => {
    const o = new THREE.Mesh(kit.own(g), m);
    o.position.set(x, y, z);
    o.castShadow = o.receiveShadow = true;
    to.add(o);
    return o;
  };
  const std = (color: string, roughness: number, o: T.MeshStandardMaterialParameters = {}) => kit.own(new THREE.MeshStandardMaterial({ color, roughness, ...o }));
  const tex = (w: number, h: number, f: (g: CanvasRenderingContext2D) => void): T.CanvasTexture => {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    f(c.getContext('2d')!);
    const x = kit.own(new THREE.CanvasTexture(c));
    x.colorSpace = THREE.SRGBColorSpace;
    x.anisotropy = 4;
    return x;
  };
  // the desk catches only the shadows: the card shows through
  const floor = new THREE.Mesh(kit.own(new THREE.PlaneGeometry(30, 30)), kit.own(new THREE.ShadowMaterial({ opacity: 0.34 })));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  rig.add(floor);

  /* ---- books ---- */
  const pages = tex(16, 256, (g) => { g.fillStyle = '#efe4cd'; g.fillRect(0, 0, 16, 256); for (let y = 0; y < 256; y += 3) { g.fillStyle = `rgba(110,84,48,${0.12 + kit.rnd() * 0.22})`; g.fillRect(0, y, 16, 1); } });
  const paper = std('#fff', 0.95, { map: pages });
  const gold = std('#e6b04c', 0.3, { metalness: 0.9 });
  const book = (y: number, w: number, d: number, h: number, color: string, turn: number, x = 0): void => {
    const b = new THREE.Group();
    b.position.set(x, y + h / 2, 0);
    b.rotation.y = turn;
    rig.add(b);
    const cover = std(color, 0.62);
    add(new RoundedBoxGeometry(w - 0.1, h - 0.07, d - 0.1, 2, 0.015), paper, 0.02, 0, 0, b);
    for (const s of [1, -1]) add(new RoundedBoxGeometry(w, 0.045, d, 3, 0.02), cover, 0, (s * (h - 0.045)) / 2, 0, b);
    // the back is round and looks at the viewer
    const spine = add(new THREE.CylinderGeometry(h / 2, h / 2, w, 22, 1, false, 0, Math.PI), cover, 0, 0, d / 2 - 0.02, b);
    spine.rotation.z = Math.PI / 2;
    spine.rotation.y = 0;
    spine.scale.z = 0.42;
    for (const k of [-0.36, 0.36]) { const r = add(new THREE.CylinderGeometry(h / 2 + 0.004, h / 2 + 0.004, 0.035, 22, 1, true, 0, Math.PI), gold, k * w, 0, d / 2 - 0.02, b); r.rotation.z = Math.PI / 2; r.scale.z = 0.42; }
  };
  book(0, 2.9, 2.0, 0.42, '#1f5b66', 0.05);
  book(0.42, 2.6, 1.85, 0.34, '#b8492f', -0.09, -0.05);
  book(0.76, 2.35, 1.7, 0.3, '#2f4d7d', 0.13, 0.04);
  const TOP = 1.06;
  // a pencil and a ruler beside them
  const pencil = new THREE.Group();
  pencil.position.set(1.95, 0.075, 1.15);
  pencil.rotation.set(0, 0.62, Math.PI / 2);
  rig.add(pencil);
  add(new THREE.CylinderGeometry(0.075, 0.075, 1.7, 6), std('#efb32f', 0.45), 0, 0, 0, pencil);
  add(new THREE.ConeGeometry(0.075, 0.24, 6), std('#e9c999', 0.8), 0, 0.97, 0, pencil);
  add(new THREE.ConeGeometry(0.026, 0.085, 6), std('#2b2f38', 0.5), 0, 1.05, 0, pencil);
  add(new THREE.CylinderGeometry(0.079, 0.079, 0.14, 18), std('#c9d0da', 0.25, { metalness: 0.9 }), 0, -0.9, 0, pencil);
  add(new THREE.CylinderGeometry(0.072, 0.072, 0.16, 18), std('#de7f86', 0.85), 0, -1.03, 0, pencil);

  await weld(kit, rig, [floor]);

  /* ---- the bell ---- */
  const bell = new THREE.Group();
  bell.position.set(-2.0, 0.98, 0.75);
  rig.add(bell);
  const shape = [[0.02, 0.05], [0.13, 0.03], [0.21, -0.05], [0.25, -0.22], [0.29, -0.42], [0.37, -0.56], [0.41, -0.62], [0.385, -0.63], [0.33, -0.56], [0.25, -0.42], [0.2, -0.2]].map(([x, y]) => new THREE.Vector2(x, y));
  add(new THREE.LatheGeometry(new THREE.SplineCurve(shape).getPoints(26), 34), kit.own(new THREE.MeshStandardMaterial({ color: '#e3a943', metalness: 0.95, roughness: 0.22, side: THREE.DoubleSide })), 0, 0, 0, bell);
  add(new THREE.CylinderGeometry(0.045, 0.06, 0.5, 14), std('#5b2f1c', 0.45), 0, 0.28, 0, bell);
  add(new THREE.SphereGeometry(0.085, 18, 14), std('#5b2f1c', 0.4), 0, 0.56, 0, bell);
  const clapper = add(new THREE.SphereGeometry(0.075, 14, 12), gold, 0, -0.6, 0, bell);
  // it hangs from the air while it rings, and stands on the desk otherwise
  const stand = 0.63;

  /* ---- the glass ---- */
  const hg = new THREE.Group();
  hg.position.set(0, TOP + 0.13 + HALF, 0);
  rig.add(hg);
  const wood = std('#7a3f22', 0.42);
  for (const s of [1, -1]) {
    add(new THREE.CylinderGeometry(0.98, 1.02, 0.13, 48), wood, 0, s * (HALF + 0.065), 0, hg);
    add(new THREE.TorusGeometry(0.86, 0.022, 8, 56), gold, 0, s * (HALF - 0.004), 0, hg).rotation.x = Math.PI / 2;
  }
  const post = Array.from({ length: 29 }, (_, i) => { const y = (i / 28) * 2 - 1; return new THREE.Vector2(0.045 + 0.032 * Math.cos(y * Math.PI * 4) ** 2 * (1 - Math.abs(y)) + 0.04 * Math.exp(-((y / 0.13) ** 2)), y * HALF); });
  for (let i = 0; i < 4; i += 1) { const a = (i / 4) * TAU + Math.PI / 4; add(new THREE.LatheGeometry(post, 12), wood, Math.cos(a) * 0.85, 0, Math.sin(a) * 0.85, hg); }
  await weld(kit, hg);
  const wall = Array.from({ length: 81 }, (_, i) => { const y = ((i / 80) * 2 - 1) * HALF; return new THREE.Vector2(glassR(y) + 0.02, y); });
  const glassM = kit.own(new THREE.MeshStandardMaterial({ color: '#dff3f4', roughness: 0.04, metalness: 0.1, transparent: true, opacity: 0.19, envMapIntensity: 2.8, side: THREE.DoubleSide, depthWrite: false }));
  const glass = add(new THREE.LatheGeometry(wall, 44), glassM, 0, 0, 0, hg);
  glass.castShadow = glass.receiveShadow = false;
  glass.renderOrder = 5;

  /* ---- the sand: two bodies whose outline is worked out again when the level moves ---- */
  const grain = tex(256, 256, (g) => { const im = g.createImageData(256, 256); for (let i = 0; i < im.data.length; i += 4) { const k = 0.8 + kit.rnd() * 0.32; im.data.set([238 * k, 184 * k, 98 * k, 255], i); } g.putImageData(im, 0, 0); });
  grain.wrapS = grain.wrapT = THREE.RepeatWrapping;
  grain.repeat.set(5, 3);
  const sandM = std('#ffffff', 0.95, { map: grain, bumpMap: grain, bumpScale: 0.8 });
  const RING = 44, STEP = 34;
  const body = (): { mesh: T.Mesh; set(p: [number, number][]): void } => {
    const g = kit.own(new THREE.LatheGeometry(Array.from({ length: STEP + 1 }, (_, i) => new THREE.Vector2(0.1, i * 0.01)), RING));
    const mesh = add(g, sandM, 0, 0, 0, hg);
    mesh.frustumCulled = false;
    return {
      mesh,
      set(p) {
        const a = g.attributes.position as T.BufferAttribute;
        for (let s = 0; s <= RING; s += 1) {
          const f = (s / RING) * TAU, sn = Math.sin(f), cs = Math.cos(f);
          for (let i = 0; i <= STEP; i += 1) a.setXYZ(s * (STEP + 1) + i, p[i][0] * sn, p[i][1], p[i][0] * cs);
        }
        a.needsUpdate = true;
        g.computeVertexNormals();
      },
    };
  };
  const upper = body(), lower = body();
  // Volumes, so that what goes above is what comes below.
  const slices = 240, vol = [0];
  for (let i = 1; i <= slices; i += 1) vol.push(vol[i - 1] + glassR((i / slices) * HALF) ** 2);
  const FULL = vol[Math.round(slices * 0.86)];
  const level = (v: number, flip: boolean): number => {
    // from the neck up, or from the bottom up
    const at = (i: number) => (flip ? vol[slices] - vol[slices - i] : vol[i]);
    let lo = 0, hi = slices;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (at(m) < v) lo = m; else hi = m; }
    return ((lo + (v - at(lo)) / Math.max(1e-6, at(hi) - at(lo))) / slices) * HALF;
  };
  const fill = (part: number): void => {
    const top = level(FULL * (1 - part), false), rise = level(FULL * part, true);
    const half = Math.round(STEP * 0.6);
    // above: along the glass from the neck, then a hollow that leads to the middle
    const hollow = Math.min(0.17, top * 0.42), up: [number, number][] = [];
    const rt = Math.max(0.001, glassR(top) - 0.012);
    for (let i = 0; i <= half; i += 1) { const y = (i / half) * top; up.push([Math.max(0.001, glassR(y) - 0.012), y]); }
    for (let i = 1; i <= STEP - half; i += 1) { const k = 1 - i / (STEP - half); up.push([rt * k, top - hollow * (1 - k) ** 1.5]); }
    upper.mesh.visible = part < 0.998;
    upper.set(up);
    // below: a hill, first small and pointed, then as wide as the glass
    const y0 = -HALF + 0.004, rb = glassR(-HALF + rise) - 0.014, room = 0.09 + part * 6, wide = Math.min(rb, room), tip = Math.min(0.34, wide * 0.5) * (1 - 0.35 * part), down: [number, number][] = [];
    for (let i = 0; i <= half; i += 1) { const y = y0 + (i / half) * rise; down.push([Math.min(room, Math.max(0.001, glassR(y) - 0.014)), y]); }
    for (let i = 1; i <= STEP - half; i += 1) { const k = 1 - i / (STEP - half); down.push([wide * k, y0 + rise + tip * (1 - k ** 1.35) - tip * 0.35]); }
    down[half][1] = y0 + rise - tip * 0.35;
    lower.mesh.visible = part > 0.002;
    lower.set(down);
    peak = part > 0.002 ? y0 + rise + tip * 0.65 : y0;
  };
  let peak = -HALF;
  // the thread that falls: grains with a place of their own along it
  const GR = kit.n(340), fall = new Float32Array(GR), fx = new Float32Array(GR * 2), gp = new Float32Array(GR * 3);
  for (let i = 0; i < GR; i += 1) { fall[i] = kit.rnd(); const a = kit.rnd() * TAU, r = Math.sqrt(kit.rnd()); fx[i * 2] = Math.cos(a) * r; fx[i * 2 + 1] = Math.sin(a) * r; }
  const gg = kit.own(new THREE.BufferGeometry());
  gg.setAttribute('position', new THREE.BufferAttribute(gp, 3));
  const thread = new THREE.Points(gg, kit.own(new THREE.PointsMaterial({ color: '#f3c574', size: 0.03, sizeAttenuation: true })));
  thread.frustumCulled = false;
  hg.add(thread);
  // dust in the light
  const DU = kit.n(70), du = Array.from({ length: DU }, () => [kit.rnd(), kit.rnd(), kit.rnd(), kit.rnd()]), dp = new Float32Array(DU * 3), dg = kit.own(new THREE.BufferGeometry());
  dg.setAttribute('position', new THREE.BufferAttribute(dp, 3));
  const dust = new THREE.Points(dg, kit.own(new THREE.PointsMaterial({ color: '#ffe6b8', size: 0.026, transparent: true, opacity: 0.45, depthWrite: false })));
  dust.frustumCulled = false;
  rig.add(dust);

  let part = first.part, drawn = -1, ring = 0, over = 0, side = 0, far = 11, turn = 0;
  return {
    scene,
    camera,
    exposure: 1.05,
    maxPixels: 1_300_000,
    fps: 60,
    resize(w, h) {
      const a = w / h, tall = a < 0.9 || (a <= 1 && h > 600); // the large view of a high window: the words are at the bottom
      // On a small card it stands in the lower right corner, beside the words.
      const card = !tall && a < 1.55;
      side = card ? 1.75 : a >= 1.55 ? Math.min(3.1, (a - 0.72) * 1.55) : 0;
      const k = tall ? Math.max(1, 0.6 / a) : 1; // on a phone the bell was cut in half
      far = tall ? 15.5 * k : card ? 14.6 : 10.4;
      over = tall ? 1.4 * k : card ? -0.55 : 0;
    },
    update(f, d) {
      const goal = d.here ? 1 : clamp01(d.part);
      part = f.dt ? part + (goal - part) * follow(1.2, f.dt) : goal;
      if (Math.abs(part - drawn) > 0.0004) { fill(part); drawn = part; }
      const runs = part < 0.997;
      thread.visible = runs;
      if (runs) {
        const len = Math.max(0.02, 0.02 - peak);
        for (let i = 0; i < GR; i += 1) { const k = (fall[i] + f.t * 0.85) % 1, thin = 0.014 + 0.012 * k; gp[i * 3] = fx[i * 2] * thin; gp[i * 3 + 1] = 0.02 - k * k * len; gp[i * 3 + 2] = fx[i * 2 + 1] * thin; }
        gg.attributes.position.needsUpdate = true;
      }
      du.forEach(([x, y, z, k], i) => { dp[i * 3] = (((x + f.t * 0.004 * (0.5 + k)) % 1) - 0.5) * 6; dp[i * 3 + 1] = ((y + f.t * 0.009 * (0.4 + k)) % 1) * 4.6; dp[i * 3 + 2] = (z - 0.5) * 4 + Math.sin(f.t * 0.3 + k * 9) * 0.2; });
      dg.attributes.position.needsUpdate = true;
      ring = d.here ? Math.min(1, ring + f.dt * 1.5) : Math.max(0, ring - f.dt * 0.9);
      if (turn > 0) turn = Math.max(0, turn - f.dt * 0.55);
      const r = Math.max(ring, turn), swing = Math.sin(f.t * 11) * 0.42 * r;
      bell.position.y = mix(stand, 1.5, r * r * (3 - 2 * r));
      bell.rotation.set(0.12 * r, 0, swing);
      clapper.position.x = -Math.sin(f.t * 11 - 0.9) * 0.16 * r;
      hg.rotation.y = 0.62 + Math.sin(f.t * 0.13) * 0.16;
      // The shadow is drawn again only while the bell moves.
      if (r > 0.001 || !f.dt) shadow(true);
      rig.rotation.y = 0.16 + f.px * 0.2 + Math.sin(f.t * 0.21) * 0.03;
      camera.position.set(0.2 - side, 3.5 + f.py * 0.7, far);
      camera.lookAt(-side, 1.78 - over, 0);
      return true;
    },
    click() {
      turn = 1;
    },
  };
};
export default hourglass;
