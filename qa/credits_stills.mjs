// The four standing pictures of the credits (application/frontend/public/credits/scene-N.webp and -gold), drawn by the 3D itself, whole and
// in full quality however slow this computer is: seen while the 3D gets ready, and the whole film on a computer without it.
// Run again after a change to tool3d/cosmos.ts. Needs a browser, not the demo:   node qa/credits_stills.mjs [folder]
import { createRequire } from 'node:module'; import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url'; import { launch } from './lib.mjs';
const front = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../application/frontend'), out = process.argv[2] ?? front + '/public/credits', W = 1520, H = 950; fs.mkdirSync(out, { recursive: true });
const made = await createRequire(front + '/package.json')('esbuild').build({ stdin: { contents: "import * as THREE from 'three'; import { makeKit } from './src/livingArt/worlds/kit'; import build from './src/tool3d/cosmos'; Object.assign(window, { THREE, makeKit, build });", resolveDir: front, loader: 'ts' }, bundle: true, format: 'iife', write: false, logLevel: 'error', define: { 'import.meta.env.DEV': 'false' } });
const b = await launch(), p = await b.newPage(); p.on('pageerror', (e) => { console.log(e.message); process.exitCode = 1; }); await p.setContent('<canvas></canvas>'); await p.addScriptTag({ content: made.outputFiles[0].text });
for (const gold of [false, true]) for (const act of [0, 1, 2, 3]) {
  const data = await p.evaluate(async ([gold, act, W, H]) => {
    const { THREE, makeKit, build } = window, cv = document.createElement('canvas'), r = new THREE.WebGLRenderer({ canvas: cv, antialias: true, preserveDrawingBuffer: true });
    r.toneMapping = THREE.ACESFilmicToneMapping; r.setPixelRatio(1.5); r.setSize(W, H, false); const kit = makeKit(THREE, r, 'medium', 11), d = { act, gold }, world = await build(kit, d);
    r.toneMappingExposure = world.exposure; world.camera.aspect = W / H; world.resize(W, H); world.settle(); for (let i = 0; i < 40; i += 1) world.update({ dt: 0.05, t: 4 + i * 0.05, px: 0, py: 0, inside: false, light: false }, d); r.render(world.scene, world.camera);
    const small = document.createElement('canvas'); small.width = W; small.height = H; const x = small.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(cv, 0, 0, W, H); const url = small.toDataURL('image/webp', 0.82); kit.close(); r.dispose(); r.forceContextLoss(); return url;
  }, [gold, act, W, H]);
  const file = `${out}/scene-${act + 1}${gold ? '-gold' : ''}.webp`; fs.writeFileSync(file, Buffer.from(data.split(',')[1], 'base64')); console.log(path.basename(file), Math.round(fs.statSync(file).size / 1024), 'KB');
}
await b.close();
