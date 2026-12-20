// Copies the background-removal model (medium, ~88 MB) and the two runtime files the
// WebView uses from node_modules into public/imgly/, so NEXUS ImgWorkshop never downloads
// anything. Not tracked by git: made again by every `npm run build` (prebuild).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.join(root, 'node_modules/@imgly/background-removal-data/dist');
const out = path.join(root, 'public/imgly');
const keep = ['/models/medium', '/onnxruntime-web/ort-wasm-simd.wasm', '/onnxruntime-web/ort-wasm.wasm'];
if (!fs.existsSync(src)) {
  console.error('imgly-assets: @imgly/background-removal-data is missing: run npm install');
  process.exit(1);
}
const all = JSON.parse(fs.readFileSync(path.join(src, 'resources.json'), 'utf8'));
const res = Object.fromEntries(keep.map((k) => [k, all[k]]));
fs.mkdirSync(out, { recursive: true });
let bytes = 0;
let copied = 0;
for (const r of Object.values(res)) {
  for (const c of r.chunks) {
    const to = path.join(out, c.hash);
    const from = path.join(src, c.hash);
    if (!fs.existsSync(to) || fs.statSync(to).size !== fs.statSync(from).size) {
      fs.copyFileSync(from, to);
      copied++;
    }
    bytes += fs.statSync(to).size;
  }
}
// Anything left from an older model goes.
const wanted = new Set(Object.values(res).flatMap((r) => r.chunks.map((c) => c.hash)));
for (const f of fs.readdirSync(out)) if (f !== 'resources.json' && !wanted.has(f)) fs.rmSync(path.join(out, f));
fs.writeFileSync(path.join(out, 'resources.json'), JSON.stringify(res));
console.log(`imgly-assets: ${wanted.size} parts, ${(bytes / 1048576).toFixed(0)} MB (${copied} copied)`);
