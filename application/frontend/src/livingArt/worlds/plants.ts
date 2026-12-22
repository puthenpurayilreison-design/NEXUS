/** Trees shared by the worlds: pines, each a trunk and tiers of drooping boughs, drawn in one go. */
import type { Kit } from './kit';
import { noise2 } from './kit';
import type * as T from 'three';

export interface PinePlace {
  x: number;
  y: number;
  z: number;
  h: number;
}

export function makePines(kit: Kit, o: { count: number; place: (i: number) => PinePlace; snow?: number; green?: string; far?: boolean }): T.InstancedMesh {
  const { THREE, rnd } = kit;
  const pos: number[] = [], col: number[] = [], idx: number[] = [];
  const green = new THREE.Color(o.green ?? '#16281f'), dark = new THREE.Color('#0a1410'), white = new THREE.Color('#e4edfb');
  const c = new THREE.Color();
  // trunk
  const SEG = o.far ? (kit.tier === 'high' ? 14 : 10) : kit.tier === 'high' ? 26 : kit.tier === 'medium' ? 20 : 16;
  for (let i = 0; i <= 5; i += 1) {
    const a = (i / 5) * Math.PI * 2;
    pos.push(Math.cos(a) * 0.022, -0.05, Math.sin(a) * 0.022, 0, 0.9, 0);
    col.push(0.05, 0.035, 0.025, 0.05, 0.035, 0.025);
    if (i < 5) idx.push(i * 2, i * 2 + 1, i * 2 + 2);
  }
  const TIERS = o.far ? 13 : kit.tier === 'low' ? 13 : 17;
  for (let t = 0; t < TIERS; t += 1) {
    const k = t / (TIERS - 1);
    const y = 0.1 + k * 0.84;
    const r = 0.225 * (1 - k) ** 0.8 * (0.86 + 0.28 * noise2(t * 2.3, 1.1)) + 0.008;
    const base = pos.length / 3;
    pos.push(0, y + 0.075 * (1.15 - k * 0.4), 0);
    c.copy(green).lerp(white, (o.snow ?? 0) * 0.55);
    col.push(c.r, c.g, c.b);
    // Ring of tips: long and short in turn, hanging, so the edge is ragged like boughs.
    for (let i = 0; i <= SEG; i += 1) {
      const w = (i % SEG) / SEG;
      const long = i % 2 ? 1 : 0.55;
      const n = noise2(w * 9 + t * 3.1, t * 1.7);
      const a = w * Math.PI * 2 + t * 0.7;
      const rr = r * long * (0.8 + n * 0.45);
      pos.push(Math.cos(a) * rr, y - rr * (0.34 + n * 0.3), Math.sin(a) * rr);
      c.copy(green).lerp(dark, 0.45).lerp(white, i % 2 ? (o.snow ?? 0) * (0.3 + n * 0.5) : 0);
      col.push(c.r, c.g, c.b);
      if (i < SEG) idx.push(base, base + i + 2, base + i + 1);
    }
  }
  const g = kit.own(new THREE.BufferGeometry());
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const m = kit.own(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, side: THREE.DoubleSide }));
  const n = kit.n(o.count);
  const mesh = kit.own(new THREE.InstancedMesh(g, m, n));
  const d = new THREE.Object3D();
  for (let i = 0; i < n; i += 1) {
    const p = o.place(Math.floor((i / n) * o.count));
    d.position.set(p.x, p.y, p.z);
    d.scale.set(p.h * (0.8 + rnd() * 0.3), p.h, p.h * (0.8 + rnd() * 0.3));
    d.rotation.set((rnd() - 0.5) * 0.05, rnd() * 6.28, (rnd() - 0.5) * 0.05);
    d.updateMatrix();
    mesh.setMatrixAt(i, d.matrix);
    mesh.setColorAt(i, c.setScalar(0.75 + rnd() * 0.5));
  }
  mesh.frustumCulled = false;
  return mesh;
}
