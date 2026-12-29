// The flight of the credits as numbers, without a graphics card and in a few seconds: tool3d/cosmos.ts itself, asked where everything is.
// Each world above its name, in every size of the window; the camera never in a ball, whatever is pressed and when; no lurch.
//   node credits_path.mjs
import { createRequire } from 'node:module'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { fileURLToPath, pathToFileURL } from 'node:url';
const front = process.env.NEXUS_FRONT ?? [path.dirname(fileURLToPath(import.meta.url)) + '/../application/frontend', path.dirname(fileURLToPath(import.meta.url)) + '/../../application/frontend'].find((d) => fs.existsSync(d + '/src/tool3d/cosmos.ts'));
const need = createRequire(front + '/package.json'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cosmos-')), file = path.join(dir, 'c.mjs');
await need('esbuild').build({ stdin: { contents: "export * as THREE from 'three'; export { makeKit } from './src/livingArt/worlds/kit'; export { default as build } from './src/tool3d/cosmos'; export * from './src/components/creditsShape'; export { ACTS, LASTS } from './src/components/creditsFilm'; export { slowness } from './src/utils/pace';", resolveDir: front, loader: 'ts' }, bundle: true, format: 'esm', platform: 'node', outfile: file, logLevel: 'error', define: { 'import.meta.env.DEV': 'false' }, banner: { js: "import { createRequire as __r } from 'node:module'; const require = __r(import.meta.url);" } });
globalThis.document ??= { createElement: () => ({ getContext: () => ({ createRadialGradient: () => ({ addColorStop() {} }), fillRect() {} }) }), hidden: false };
const { THREE, makeKit, build, namesApart, passage, ACTS, LASTS, slowness } = await import(pathToFileURL(file)); fs.rmSync(dir, { recursive: true });
let bad = 0, good = 0; const ok = (v, m, x = '') => { v ? good++ : bad++; console.log(v ? '  ok  ' : '  FAIL', m, v ? '' : x); };
const card = { toneMapping: 0, autoClear: true, setRenderTarget() {}, render() {}, compileAsync: async () => undefined, getDrawingBufferSize: (v) => v.set(1280, 800) };
/** The film in a window: `go` presses a part, `run` lets time pass and calls `each` after every picture. */
async function film(w, h, act = 0) {
  let clock = 0, t = 0; const d = { act, gold: false, time: () => clock, held: false }, world = await build(makeKit(THREE, card, 'medium', 11), d), cam = world.camera;
  cam.aspect = w / h; world.resize(w, h); world.settle(); const pic = (dt) => { t += dt; clock += dt; world.update({ dt, t, px: 0, py: 0, inside: false, light: false }, d); cam.updateMatrixWorld(true); world.scene.updateMatrixWorld(true); };
  pic(0); const balls = []; world.scene.traverse((o) => { if (o.name === 'ball' || o.geometry?.type === 'SphereGeometry' && o.geometry.parameters.radius === 3) balls.push(o); });
  const at = new THREE.Vector3(), size = new THREE.Vector3();
  return { world, cam, balls, go(a) { d.act = a; clock = 0; d.time = () => clock; }, run(sec, each, dt = 1 / 60) { for (let i = Math.round(sec / dt); i > 0; i -= 1) { pic(dt); each?.(clock); } },
    /** A ball in the window: its middle from the middle of the window and from the top, and its radius, in pixels. */
    seen(o) { o.getWorldPosition(at); const r = o.geometry.parameters.radius * o.getWorldScale(size).x, far = cam.position.distanceTo(at), k = h / 2 / Math.tan((cam.fov * Math.PI) / 360); at.project(cam); return { x: (at.x * w) / 2, y: h / 2 - (at.y * h) / 2, r: (r * k) / Math.sqrt(far * far - r * r) }; },
    /** How near the camera is to a ball: 1 is on its face. */
    near(o) { return cam.position.distanceTo(o.getWorldPosition(at)) / (o.geometry.parameters.radius * o.getWorldScale(size).x); } };
}
const three = (f) => f.balls.filter((b) => [1.5, 1.42, 1.45].includes(b.geometry.parameters.radius)); // Arena, Claude, Muse, as they are added

// 1. each world above its own name for as long as the names are read, wherever the film was before, however late it is
for (const [w, h] of [[1024, 680], [1280, 800], [1366, 768], [1920, 1080], [2560, 1440], [3440, 1440], [2560, 1080]]) {
  const f = await film(w, h), long = passage(0, 1), end = LASTS.pair / 1000; let off = 0, when = 0, touch = 1e9, top = 1e9, low = 0, order = true;
  for (const wait of [0.7, 9, 31]) { f.go(0); f.run(wait); f.go(1); f.run(end, (s) => { if (s < long + 0.3) return; const p = three(f).map((o) => f.seen(o)), a = namesApart(w, h); p.forEach((q, i) => { const e = Math.abs(q.x - (i - 1) * a); if (e > off) { off = e; when = s; } top = Math.min(top, q.y - q.r * 1.11); low = Math.max(low, (q.y + q.r * 1.11) / h); }); order &&= p[0].x < p[1].x && p[1].x < p[2].x; for (const [i, j] of [[0, 1], [1, 2]]) touch = Math.min(touch, Math.hypot(p[i].x - p[j].x, p[i].y - p[j].y) - (p[i].r + p[j].r) * 1.11); }); }
  ok(order && off < namesApart(w, h) * 0.05, `${w}x${h}: every world above its name, ${off.toFixed(0)} px off at most (at ${when.toFixed(1)} s), names ${namesApart(w, h).toFixed(0)} px apart`); ok(touch > 12 && top > 6, `${w}x${h}: none touches another (${touch.toFixed(0)} px) or the top (${top.toFixed(0)} px), lowest edge at ${(low * 100).toFixed(0)}%`);
}
// 2. never inside a ball, never a lurch: all the ways by themselves, then pressed at random, a hundred times
const worst = { near: 9, turn: 0, what: '' }; const look = (f, name) => { const q = f.cam.quaternion.clone(), last = f.last ?? q; const turn = (last.angleTo(q) * 180) / Math.PI * 60; f.last = q; let n = 9; for (const o of f.balls) n = Math.min(n, f.near(o)); if (n < worst.near) { worst.near = n; worst.what = name; } if (turn > worst.turn) { worst.turn = turn; worst.at = name; } };
const f = await film(1280, 800); for (let i = 0; i < 4; i += 1) for (let j = 0; j < 4; j += 1) for (const wait of [4.6, 7.3, 12.9]) { f.go(i); f.run(wait, () => look(f, `to ${i}`)); f.go(j); f.run(5.5, (s) => look(f, `${ACTS[i]} to ${ACTS[j]}, ${s.toFixed(2)} s`)); }
ok(worst.near > 1.3, `on every way the camera stays out of every ball: ${worst.near.toFixed(2)} times the radius at the nearest (${worst.what})`); ok(worst.turn < 130, `and never turns faster than the eye follows: ${worst.turn.toFixed(0)} degrees a second (${worst.at})`);
worst.near = 9; worst.turn = 0; let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }; let log = [], was = -1, gone = 99, long = 0;
// Like the film: a part it is already flying to is not asked for again.
for (let i = 0; i < 400; i += 1) { const a = Math.floor(rnd() * 4), s = 0.12 + rnd() ** 2 * 4; if (a === was && gone < long) continue; long = passage(was, a); was = a; gone = s; log = [...log, `${a}@${s.toFixed(2)}`].slice(-5); f.go(a); f.run(s, () => look(f, log.join(' '))); }
ok(worst.near > 1.12, `pressed four hundred times at any moment, never inside one: ${worst.near.toFixed(2)} (${worst.what})`); ok(worst.turn < 220, `and no lurch: ${worst.turn.toFixed(0)} degrees a second at most (${worst.at})`);
// 3. the 3D is given up on a computer that is too slow for it, not after the window was away or the computer slept
const waits = (l) => l.reduce(slowness, 0); ok(waits([0.016, 0.016, 7200, 0.016]) < 0.4 && waits([3, 0.016, 40, 0.016]) < 0.7, 'two hours asleep are not two hours of slow pictures'); ok(waits(Array(30).fill(0.1)) > 2.5 && waits(Array(12).fill(1.4)) > 2.5, 'ten pictures a second, or one, are too few'); ok(waits(Array(200).fill(0.016)) === 0, 'sixty are not');
console.log(`\n${good} ok, ${bad} failed`); process.exit(bad ? 1 : 0);
