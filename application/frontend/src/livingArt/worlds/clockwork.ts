/**
 * Clockwork: the works of a watch that is right. The train is a real one: the centre wheel turns
 * once an hour, 75:10 and 80:10 make the seconds wheel turn once a minute, 70:7 drives an escape
 * wheel of 15 teeth, and the balance swings 18 000 times an hour. Every wheel stands where the
 * hour of this computer puts it.
 */
import type * as T from 'three';
import type { World, WorldBuilder } from './kit';
import { castShadows, follow, studioLight, TAU } from './kit';

const clockwork: WorldBuilder = async (kit): Promise<World> => {
  const { THREE } = kit;
  // Without a graphics card: plain metal, corners with one cut, teeth with three points.
  const lean = kit.tier === 'low';
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 60);
  await studioLight(kit, scene, 0.8);
  const bg = kit.own(backdrop(THREE));
  scene.background = bg;
  const key = new THREE.DirectionalLight('#fff0d8', 2.6);
  key.position.set(-4, 6, 8);
  scene.add(key);
  const shadows = castShadows(kit, key, 2.7);
  const rim = new THREE.PointLight('#7fb2ff', 14, 20);
  rim.position.set(4.5, -3, 3);
  if (!lean) scene.add(rim);

  const metal = (color: string, rough: number, o: T.MeshStandardMaterialParameters = {}): T.MeshStandardMaterial => {
    const { bumpMap, bumpScale, ...rest } = o;
    return kit.own(new THREE.MeshStandardMaterial({ color, metalness: 1, roughness: rough, ...(lean ? rest : o) }));
  };
  const grain = kit.own(perlage(THREE));
  const stripes = kit.own(geneva(THREE));
  const brass = metal('#c8913a', 0.24), gold = metal('#eebb62', 0.16), steel = metal('#dfe4ec', 0.17);
  const plateMat = metal('#6f6d6a', 0.55, { map: grain, roughnessMap: grain, bumpMap: grain, bumpScale: 1.6 });
  const bridgeMat = metal('#e8e4da', 0.4, { map: stripes, roughnessMap: stripes });
  const blue = metal('#1f3fae', 0.2), ruby = kit.own(new THREE.MeshPhysicalMaterial({ color: '#d3103f', roughness: 0.05, transmission: 0, clearcoat: 1, emissive: '#5a0016', emissiveIntensity: 0.6 }));

  const works = new THREE.Group();
  scene.add(works);
  /** each part with how far forward it goes when the watch is taken apart */
  const parts: { o: T.Object3D; z: number; out: number }[] = [];
  const put = (o: T.Object3D, x: number, y: number, z: number, out: number): T.Object3D => {
    o.position.set(x, y, z);
    o.traverse((m) => {
      m.castShadow = true;
      m.receiveShadow = true;
    });
    works.add(o);
    parts.push({ o, z, out });
    return o;
  };
  const ex = (s: T.Shape, depth: number, bevel = 0.012, curve = 10): T.ExtrudeGeometry => {
    const g = kit.own(new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: lean ? 1 : 2, curveSegments: lean ? Math.ceil(curve / 3) : curve }));
    g.translate(0, 0, -depth / 2);
    return g;
  };

  /** A wheel: teeth with round flanks, a rim, and spokes. */
  const wheel = (n: number, r: number, mat: T.Material, spokes: number, depth = 0.05): T.Mesh => {
    const s = new THREE.Shape();
    const add = (TAU * r) / n / 2.2, ded = add * 1.1;
    for (let i = 0; i < n; i += 1) {
      const a = (i / n) * TAU, p = TAU / n;
      const pt = (rr: number, k: number): [number, number] => [Math.cos(a + p * k) * rr, Math.sin(a + p * k) * rr];
      if (i === 0) s.moveTo(...pt(r - ded, -0.3));
      else s.lineTo(...pt(r - ded, -0.3));
      if (lean) {
        s.lineTo(...pt(r + add * 0.9, -0.1));
        s.lineTo(...pt(r + add * 0.9, 0.1));
      } else {
        s.lineTo(...pt(r, -0.24));
        s.lineTo(...pt(r + add * 0.7, -0.13));
        s.lineTo(...pt(r + add, 0));
        s.lineTo(...pt(r + add * 0.7, 0.13));
        s.lineTo(...pt(r, 0.24));
      }
      s.lineTo(...pt(r - ded, 0.3));
    }
    s.closePath();
    if (spokes) {
      const outer = r * 0.84 - 0.01, inner = Math.max(0.1, r * 0.2), half = 0.035 / r;
      for (let i = 0; i < spokes; i += 1) {
        const a0 = (i / spokes) * TAU + half * 1.3, a1 = ((i + 1) / spokes) * TAU - half * 1.3;
        const e = 0.05 / inner;
        const h = new THREE.Path();
        h.absarc(0, 0, outer, a0, a1, false);
        h.absarc(0, 0, inner, a1 - e, a0 + e, true);
        h.closePath();
        s.holes.push(h);
      }
    }
    return new THREE.Mesh(ex(s, depth, 0.006, 24), mat);
  };
  const rod = (r: number, len: number, mat: T.Material): T.Mesh => {
    const g = kit.own(new THREE.CylinderGeometry(r, r, len, 20));
    g.rotateX(Math.PI / 2);
    return new THREE.Mesh(g, mat);
  };
  const jewel = (x: number, y: number, z: number, r = 0.062): void => {
    const g = new THREE.Group();
    const ring = new THREE.Mesh(kit.own(new THREE.TorusGeometry(r * 1.35, r * 0.34, 10, 36)), gold);
    const stone = new THREE.Mesh(kit.own(new THREE.SphereGeometry(r * 1.12, 24, 12)), ruby);
    stone.scale.z = 0.42;
    g.add(ring, stone);
    put(g, x, y, z, z > 0.3 ? 1.9 : 0);
  };
  const screw = (x: number, y: number, z: number, r = 0.075, out = 2.3): void => {
    const s = new THREE.Shape();
    s.absarc(0, 0, r, 0, TAU, false);
    const slot = new THREE.Path();
    const w = r * 0.16, a = x * 7 + y * 3;
    const c = Math.cos(a), q = Math.sin(a), l = r * 0.82;
    const at = (u: number, v: number): [number, number] => [c * u - q * v, q * u + c * v];
    slot.moveTo(...at(-l, -w));
    slot.lineTo(...at(l, -w));
    slot.lineTo(...at(l, w));
    slot.lineTo(...at(-l, w));
    slot.closePath();
    s.holes.push(slot);
    put(new THREE.Mesh(ex(s, 0.05, 0.01, 24), blue), x, y, z, out);
  };

  // ---- where everything stands
  const A = 0.022, B = 0.019, C = 0.0175;
  const centre = new THREE.Vector2(0, 0);
  const between = (p: T.Vector2, q: T.Vector2, a: number, b: number, side: number): T.Vector2 => {
    const d = p.distanceTo(q), k = (a * a - b * b + d * d) / (2 * d), h = Math.sqrt(Math.max(0, a * a - k * k));
    const u = q.clone().sub(p).divideScalar(d);
    return new THREE.Vector2(p.x + u.x * k - u.y * h * side, p.y + u.y * k + u.x * h * side);
  };
  const dA = (A * 85) / 2, dB = (B * 90) / 2, dC = (C * 77) / 2;
  const fourth = new THREE.Vector2(0, -1.12);
  const third = between(centre, fourth, dA, dB, 1);
  const escAt = new THREE.Vector2(fourth.x - Math.cos(0.62) * dC, fourth.y + Math.sin(0.62) * dC);
  const palletAt = new THREE.Vector2(escAt.x - 0.33, escAt.y + 0.3);
  const balAt = new THREE.Vector2(escAt.x - 0.62, escAt.y + 0.72);
  const barrelAt = new THREE.Vector2(0.55, 1.0);

  // ---- plate
  const ps = new THREE.Shape();
  ps.absarc(0, 0, 2.02, 0, TAU, false);
  put(new THREE.Mesh(ex(ps, 0.1, 0.03, 72), plateMat), 0, 0, -0.16, -0.9);
  const ringShape = new THREE.Shape();
  ringShape.absarc(0, 0, 2.2, 0, TAU, false);
  const hole = new THREE.Path();
  hole.absarc(0, 0, 2.04, 0, TAU, true);
  ringShape.holes.push(hole);
  put(new THREE.Mesh(ex(ringShape, 0.36, 0.035, 96), gold), 0, 0, 0.0, -0.9);
  // the marks of the hours, on the ring
  for (let i = 0; i < 12; i += 1) {
    const a = (i / 12) * TAU, big = i % 3 === 0;
    const b = new THREE.Mesh(kit.own(new THREE.BoxGeometry(big ? 0.05 : 0.028, big ? 0.24 : 0.16, 0.05)), big ? gold : steel);
    b.rotation.z = -a;
    put(b, Math.sin(a) * 1.87, Math.cos(a) * 1.87, 0.62, 2.7);
  }

  // ---- the train
  const pinion = (n: number, m: number, len: number): T.Mesh => wheel(n, (m * n) / 2, steel, 0, len);
  const arbor = (w: T.Mesh, p: T.Mesh | null, pz: number, r = 0.035): T.Group => {
    const g = new THREE.Group();
    g.add(w, rod(r, 0.56, steel));
    if (p) {
      p.position.z = pz;
      g.add(p);
    }
    return g;
  };
  const wCentre = put(arbor(wheel(75, (A * 75) / 2, gold, 5), null, 0), 0, 0, 0.02, 0.35);
  const wThird = put(arbor(wheel(80, (B * 80) / 2, brass, 5), pinion(10, A, 0.12), -0.12), third.x, third.y, 0.14, 0.7);
  const wFourth = put(arbor(wheel(70, (C * 70) / 2, gold, 5), pinion(10, B, 0.12), -0.1), fourth.x, fourth.y, 0.24, 1.05);
  const escape = new THREE.Group();
  escape.add(new THREE.Mesh(ex(escapeShape(THREE, 0.27), 0.035, 0.005, 12), steel), rod(0.025, 0.5, steel));
  const escPin = pinion(7, C, 0.12);
  escPin.position.z = -0.1;
  escape.add(escPin);
  put(escape, escAt.x, escAt.y, 0.34, 1.35);
  const barrel = new THREE.Group();
  barrel.add(wheel(96, 0.9, brass, 0, 0.06));
  const drum = new THREE.Mesh(kit.own(new THREE.CylinderGeometry(0.8, 0.8, 0.1, 64).rotateX(Math.PI / 2)), metal('#c99a45', 0.3, { roughnessMap: grain, bumpMap: grain, bumpScale: 0.2 }));
  drum.position.z = 0.02;
  barrel.add(drum);
  const ratchet = wheel(48, 0.44, steel, 0, 0.05);
  ratchet.position.z = 0.11;
  barrel.add(ratchet);
  put(barrel, barrelAt.x, barrelAt.y, -0.02, 0.2);

  // ---- pallet fork and balance
  const fork = new THREE.Group();
  const fs = new THREE.Shape();
  fs.moveTo(-0.045, -0.02);
  fs.quadraticCurveTo(-0.3, -0.05, -0.3, -0.2);
  fs.lineTo(-0.235, -0.2);
  fs.quadraticCurveTo(-0.2, -0.075, 0, -0.06);
  fs.quadraticCurveTo(0.2, -0.075, 0.235, -0.2);
  fs.lineTo(0.3, -0.2);
  fs.quadraticCurveTo(0.3, -0.05, 0.045, -0.02);
  fs.lineTo(0.03, 0.3);
  fs.lineTo(0.075, 0.4);
  fs.lineTo(0.03, 0.4);
  fs.lineTo(0, 0.34);
  fs.lineTo(-0.03, 0.4);
  fs.lineTo(-0.075, 0.4);
  fs.lineTo(-0.03, 0.3);
  fs.closePath();
  fork.add(new THREE.Mesh(ex(fs, 0.035, 0.006), steel), rod(0.03, 0.3, steel));
  for (const s of [-1, 1]) {
    const st = new THREE.Mesh(kit.own(new THREE.BoxGeometry(0.05, 0.11, 0.06)), ruby);
    st.position.set(s * 0.267, -0.23, 0);
    fork.add(st);
  }
  const forkLean = Math.atan2(balAt.x - palletAt.x, balAt.y - palletAt.y);
  put(fork, palletAt.x, palletAt.y, 0.36, 1.5);
  const balance = new THREE.Group();
  const rimR = 0.55;
  balance.add(new THREE.Mesh(kit.own(new THREE.TorusGeometry(rimR, 0.042, 14, 96)), gold));
  const arm = new THREE.Mesh(kit.own(new THREE.BoxGeometry(rimR * 2, 0.07, 0.035)), gold);
  balance.add(arm, rod(0.04, 0.4, steel));
  for (let i = 0; i < 14; i += 1) {
    const a = (i / 14) * TAU + 0.22;
    const g = kit.own(new THREE.CylinderGeometry(0.034, 0.034, 0.06, 14));
    const b = new THREE.Mesh(g, i % 2 ? gold : blue);
    b.position.set(Math.cos(a) * (rimR + 0.06), Math.sin(a) * (rimR + 0.06), 0);
    b.rotation.z = a - Math.PI / 2;
    balance.add(b);
  }
  put(balance, balAt.x, balAt.y, 0.52, 1.95);
  // The hairspring breathes: its coils are laid again for every swing.
  const COILS = 9, PTS = kit.tier === 'low' ? 260 : 520;
  const hairPos = new Float32Array(PTS * 2 * 3);
  const hairGeo = kit.own(new THREE.BufferGeometry());
  hairGeo.setAttribute('position', new THREE.BufferAttribute(hairPos, 3).setUsage(THREE.DynamicDrawUsage));
  const hi: number[] = [];
  for (let i = 0; i < PTS - 1; i += 1) hi.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
  hairGeo.setIndex(hi);
  const nrm = new Float32Array(PTS * 6);
  for (let i = 0; i < PTS; i += 1) {
    const a = (i / PTS) * COILS * TAU;
    for (const k of [0, 3]) {
      nrm[i * 6 + k] = Math.cos(a) * 0.8;
      nrm[i * 6 + k + 1] = Math.sin(a) * 0.8;
      nrm[i * 6 + k + 2] = 0.6;
    }
  }
  hairGeo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  const hairMat = kit.own(new THREE.MeshStandardMaterial({ color: '#3c62d8', metalness: 1, roughness: 0.25, side: THREE.DoubleSide }));
  const hair = new THREE.Mesh(hairGeo, hairMat);
  hair.frustumCulled = false;
  put(hair, balAt.x, balAt.y, 0.6, 2.15);
  const windHair = (swing: number): void => {
    for (let i = 0; i < PTS; i += 1) {
      const k = i / (PTS - 1);
      const a = k * COILS * TAU + swing * (1 - k);
      const r = 0.05 + k * 0.3 * (1 - 0.055 * swing * (1 - k)) ;
      const o = i * 6;
      hairPos[o] = hairPos[o + 3] = Math.cos(a) * r;
      hairPos[o + 1] = hairPos[o + 4] = Math.sin(a) * r;
      hairPos[o + 2] = -0.022;
      hairPos[o + 5] = 0.022;
    }
    hairGeo.attributes.position.needsUpdate = true;
  };

  // ---- bridges
  const blob = (pts: [number, number, number][]): T.Shape => hull(THREE, pts);
  put(new THREE.Mesh(ex(blob([[barrelAt.x, barrelAt.y, 0.34], [barrelAt.x + 0.98, barrelAt.y - 0.62, 0.19], [barrelAt.x - 0.95, barrelAt.y + 0.38, 0.19]]), 0.07, 0.022, 20), bridgeMat), 0, 0, 0.24, 1.6);
  put(new THREE.Mesh(ex(blob([[third.x, third.y, 0.16], [third.x + (third.x > 0 ? 0.62 : -0.62), third.y - 0.1, 0.17], [fourth.x, fourth.y, 0.15]]), 0.06, 0.022, 20), bridgeMat), 0, 0, 0.44, 1.75);
  put(new THREE.Mesh(ex(blob([[balAt.x, balAt.y, 0.13], [balAt.x - 0.32, balAt.y + 0.72, 0.17]]), 0.07, 0.022, 20), bridgeMat), 0, 0, 0.74, 2.35);
  jewel(third.x, third.y, 0.5);
  jewel(fourth.x, fourth.y, 0.5);
  jewel(balAt.x, balAt.y, 0.8, 0.07);
  jewel(barrelAt.x, barrelAt.y, 0.31, 0.08);
  screw(barrelAt.x + 0.98, barrelAt.y - 0.62, 0.32);
  screw(barrelAt.x - 0.95, barrelAt.y + 0.38, 0.32);
  screw(third.x + (third.x > 0 ? 0.62 : -0.62), third.y - 0.1, 0.51);
  screw(balAt.x - 0.32, balAt.y + 0.72, 0.82, 0.075, 2.9);

  // ---- hands
  const hand = (len: number, w: number, tail: number): T.Mesh => {
    const s = new THREE.Shape();
    s.moveTo(-w * 0.5, -tail);
    s.lineTo(-w, len * 0.42);
    s.lineTo(0, len);
    s.lineTo(w, len * 0.42);
    s.lineTo(w * 0.5, -tail);
    s.closePath();
    const eye = new THREE.Path();
    eye.moveTo(-w * 0.45, len * 0.42);
    eye.lineTo(0, len * 0.84);
    eye.lineTo(w * 0.45, len * 0.42);
    eye.lineTo(0, len * 0.14);
    eye.closePath();
    s.holes.push(eye);
    return new THREE.Mesh(ex(s, 0.024, 0.008), blue);
  };
  const hHour = put(hand(1.12, 0.125, 0.18), 0, 0, 0.66, 3.0);
  const hMin = put(hand(1.72, 0.1, 0.22), 0, 0, 0.73, 3.25);
  const cap = new THREE.Mesh(kit.own(new THREE.SphereGeometry(0.09, 24, 12)), gold);
  cap.scale.z = 0.6;
  put(cap, 0, 0, 0.77, 3.4);
  put(rod(0.045, 0.7, gold), 0, 0, 0.4, 1.7);
  const sec = new THREE.Group();
  const ss = new THREE.Shape();
  ss.moveTo(-0.014, -0.15);
  ss.lineTo(-0.007, 0.5);
  ss.lineTo(0.007, 0.5);
  ss.lineTo(0.014, -0.15);
  ss.closePath();
  sec.add(new THREE.Mesh(ex(ss, 0.014, 0.004), metal('#e2553b', 0.3)));
  put(sec, fourth.x, fourth.y, 0.62, 2.5);

  let open = 0, openTo = 0, stir = 0;
  let turnX = -0.32, turnY = 0.3;
  return {
    scene,
    camera,
    exposure: 1.05,
    update(f) {
      shadows(Math.abs(openTo - open) > 0.02);
      const now = new Date();
      const s = now.getSeconds() + now.getMilliseconds() / 1000;
      const min = now.getMinutes() + s / 60, hr = (now.getHours() % 12) + min / 60;
      // Five beats a second: the train stands, then takes one step.
      const beat = s * 5, whole = Math.floor(beat), part = beat - whole;
      const step = whole + Math.min(1, part * 7);
      const eAng = (step / 30) * TAU;
      escape.rotation.z = -eAng;
      wFourth.rotation.z = eAng / 10;
      sec.rotation.z = -eAng / 10;
      // Wheels that mesh turn against each other; the hands turn as hands do.
      const m = (min % 60) / 60;
      wCentre.rotation.z = m * TAU;
      wThird.rotation.z = -m * TAU * 7.5;
      barrel.rotation.z = -(hr / 12) * TAU * 0.6;
      hMin.rotation.z = -m * TAU;
      hHour.rotation.z = -(hr / 12) * TAU;
      const phase = Math.sin(beat * Math.PI);
      const swing = phase * (3.6 + stir * 0.8);
      balance.rotation.z = swing;
      windHair(swing * 0.62);
      fork.rotation.z = -forkLean + (Math.floor(beat + 0.5) % 2 ? 1 : -1) * 0.13;
      stir *= Math.exp(-0.6 * f.dt);

      open += (openTo - open) * follow(2.1, f.dt);
      for (const p of parts) p.o.position.z = p.z + p.out * open * 0.78;
      const k = follow(2, f.dt);
      turnY += ((f.inside ? f.px * 0.36 : Math.sin(f.t * 0.13) * 0.28) + 0.12 + open * 0.62 - turnY) * k;
      turnX += ((f.inside ? -f.py * 0.26 : Math.sin(f.t * 0.1 + 1) * 0.12) - 0.2 - open * 0.16 - turnX) * k;
      works.rotation.set(turnX, turnY, 0);
      works.position.set(-open * 0.75, -open * 0.3, -open * 1.7);
    },
    resize(w, h) {
      camera.position.set(0, 0, w / h < 1.15 ? 9.6 / Math.min(1, w / h) : 10.2);
      camera.lookAt(0, 0, 0);
    },
    click() {
      openTo = openTo ? 0 : 1;
      stir = 1;
    },
  };
};

/** Club teeth, all leaning the way they push. */
function escapeShape(THREE: typeof T, r: number): T.Shape {
  const s = new THREE.Shape();
  for (let i = 0; i < 15; i += 1) {
    const a = -(i / 15) * TAU, p = TAU / 15;
    const at = (rr: number, k: number): [number, number] => [Math.cos(a - p * k) * rr, Math.sin(a - p * k) * rr];
    if (!i) s.moveTo(...at(r * 0.72, 0));
    else s.lineTo(...at(r * 0.72, 0));
    s.lineTo(...at(r * 0.96, 0.42));
    s.lineTo(...at(r * 1.04, 0.62));
    s.lineTo(...at(r * 0.9, 0.56));
    s.lineTo(...at(r * 0.72, 0.36));
  }
  s.closePath();
  for (let i = 0; i < 4; i += 1) {
    const h = new THREE.Path();
    const a0 = (i / 4) * TAU + 0.2, a1 = ((i + 1) / 4) * TAU - 0.2;
    h.absarc(0, 0, r * 0.6, a0, a1, false);
    h.absarc(0, 0, r * 0.27, a1 - 0.1, a0 + 0.1, true);
    h.closePath();
    s.holes.push(h);
  }
  return s;
}

/** One smooth outline around circles of different size: the shape of a bridge. */
function hull(THREE: typeof T, circles: [number, number, number][]): T.Shape {
  const pts: [number, number][] = [];
  for (const [x, y, r] of circles) for (let i = 0; i < 40; i += 1) pts.push([x + Math.cos((i / 40) * TAU) * r, y + Math.sin((i / 40) * TAU) * r]);
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: [number, number], a: [number, number], b: [number, number]): number => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list: [number, number][]): [number, number][] => {
    const h: [number, number][] = [];
    for (const p of list) {
      while (h.length > 1 && cross(h[h.length - 2], h[h.length - 1], p) <= 0) h.pop();
      h.push(p);
    }
    h.pop();
    return h;
  };
  const ring = [...half(pts), ...half([...pts].reverse())];
  const s = new THREE.Shape();
  ring.forEach((p, i) => (i ? s.lineTo(...p) : s.moveTo(...p)));
  s.closePath();
  return s;
}

function sheet(THREE: typeof T, size: number, draw: (g: CanvasRenderingContext2D, s: number) => void, repeat: number): T.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d')!, size);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.setScalar(repeat);
  t.anisotropy = 8;
  return t;
}
/** Small overlapping polished circles, as on the plate of a good watch. */
const perlage = (THREE: typeof T): T.CanvasTexture =>
  sheet(THREE, 512, (g, s) => {
    g.fillStyle = '#999';
    g.fillRect(0, 0, s, s);
    const d = s / 6;
    for (let y = 0; y <= 6; y += 1)
      for (let x = 0; x <= 6; x += 1)
        for (let r = d * 0.62; r > 2; r -= 3) {
          const v = 120 + ((r * 37) % 90);
          g.strokeStyle = `rgba(${v},${v},${v},0.85)`;
          g.lineWidth = 2;
          g.beginPath();
          g.arc(x * d, y * d, r, 0, TAU);
          g.stroke();
        }
  }, 1.7);
/** Broad soft stripes. */
const geneva = (THREE: typeof T): T.CanvasTexture =>
  sheet(THREE, 256, (g, s) => {
    for (let x = 0; x < s; x += 1) {
      const k = (x / s) * 4 % 1;
      const v = Math.round(168 + 58 * Math.abs(k * 2 - 1) ** 0.7 + ((x * 17) % 9));
      g.fillStyle = `rgb(${v},${v},${v})`;
      g.fillRect(x, 0, 1, s);
    }
  }, 1.5);
function backdrop(THREE: typeof T): T.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  const r = g.createRadialGradient(110, 100, 10, 128, 128, 190);
  r.addColorStop(0, '#4a3b28');
  r.addColorStop(0.5, '#221a12');
  r.addColorStop(1, '#0b0806');
  g.fillStyle = r;
  g.fillRect(0, 0, 256, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export default clockwork;
