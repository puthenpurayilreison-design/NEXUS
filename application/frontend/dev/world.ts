/**
 * One world of Living Art alone, without the app: `npx vite` and /dev/world.html?id=wolf&w=900&h=600&tier=high.
 * It draws only when asked, window.step(seconds, frames): qa/world.mjs takes pictures of it that way.
 * tool=press&data={...} shows the 3D picture of a tool the same way; window.data can be changed.
 * With &live it runs by itself. Not part of the app.
 */
import * as THREE from 'three';
import { makeKit } from '../src/livingArt/worlds/kit';
import { WORLDS, type WorldId } from '../src/livingArt/worlds/list';
import { TOOL_WORLDS, type ToolId } from '../src/tool3d/list';

const q = new URLSearchParams(location.search);
const w = Number(q.get('w') ?? 700), h = Number(q.get('h') ?? 500);
const canvas = document.getElementById('c') as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true, alpha: q.has('tool') });
renderer.setSize(w, h);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
const tier = (q.get('tier') ?? 'high') as 'high';
renderer.shadowMap.enabled = q.get('tier') !== 'low';
renderer.shadowMap.type = THREE.PCFShadowMap;
const kit = makeKit(THREE, renderer, tier, 7 + String(q.get('id')).length * 131);
const tool = q.get('tool') as ToolId | null;
const data = JSON.parse(q.get('data') ?? '{}') as Record<string, unknown>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const world: any = tool ? await (await TOOL_WORLDS[tool]()).default(kit, data as never) : await (await WORLDS[q.get('id') as WorldId].load()).default(kit);
if (q.get('bg')) document.body.style.background = String(q.get('bg'));
renderer.toneMappingExposure = world.exposure ?? 1;
if (world.plain) renderer.toneMapping = THREE.NoToneMapping;
world.camera.aspect = w / h;
world.camera.updateProjectionMatrix();
world.resize?.(w, h);
const state = { t: 0, px: 0, py: 0, inside: false, calm: false };
const step = (seconds: number, frames = 1): number => {
  for (let i = 0; i < frames; i += 1) {
    const dt = seconds / frames;
    state.t += dt;
    world.update({ dt, t: state.t, px: state.px, py: state.py, inside: state.inside, calm: state.calm, pace: 1, light: q.get('bg') === '#f2f4f8' }, data);
  }
  const t0 = performance.now();
  renderer.render(world.scene, world.camera);
  return performance.now() - t0;
};
Object.assign(window, { step, data, world, state, renderer, THREE, ready: true });
if (q.has('live')) {
  let last = performance.now();
  canvas.onpointermove = (e) => Object.assign(state, { inside: true, px: (e.offsetX / w) * 2 - 1, py: 1 - (e.offsetY / h) * 2 });
  canvas.onclick = () => world.click?.(state.px, state.py);
  renderer.setAnimationLoop((now) => {
    step(Math.min(0.05, (now - last) / 1000));
    last = now;
  });
}
