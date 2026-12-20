// Puts what NEXUS ImgWorkshop needs to remove backgrounds into public/imgly/, so it never
// downloads anything. Not tracked by git: made again by every `npm run build` (prebuild).
//
// - the model: IMG.LY "small" (isnet_quint8, 8-bit, ~42 MB) from @imgly/background-removal-data;
// - ONNX Runtime Web (the version @imgly/background-removal asks for): the CPU build and the
//   WebGPU build, so a computer with a graphics card cuts out in about a second.
// Kept under GitHub's 100 MB per file: the installers carry all of this.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const data = path.join(root, 'node_modules/@imgly/background-removal-data/dist');
const ort = path.join(root, 'node_modules/onnxruntime-web/dist');
const out = path.join(root, 'public/imgly');
for (const [dir, pkg] of [[data, '@imgly/background-removal-data'], [ort, 'onnxruntime-web']]) {
  if (!fs.existsSync(dir)) {
    console.error(`imgly-assets: ${pkg} is missing: run npm install`);
    process.exit(1);
  }
}
fs.mkdirSync(out, { recursive: true });
const res = {};
const wanted = new Set();
let bytes = 0;
let copied = 0;
const put = (from, name) => {
  const to = path.join(out, name);
  if (!fs.existsSync(to) || fs.statSync(to).size !== fs.statSync(from).size) {
    fs.copyFileSync(from, to);
    copied++;
  }
  wanted.add(name);
  bytes += fs.statSync(to).size;
};

// The model, in the parts the data package already has.
const old = JSON.parse(fs.readFileSync(path.join(data, 'resources.json'), 'utf8'))['/models/small'];
for (const c of old.chunks) put(path.join(data, c.hash), c.hash);
const chunks = old.chunks.map((c) => ({ name: c.hash, offsets: c.offsets }));
const size = chunks.reduce((n, c) => Math.max(n, c.offsets[1]), 0);
res['/models/isnet_quint8'] = { chunks, size, mime: 'application/octet-stream' };

// The runtime, one part per file.
for (const base of ['ort-wasm-simd-threaded', 'ort-wasm-simd-threaded.jsep']) {
  for (const [ext, mime] of [['wasm', 'application/wasm'], ['mjs', 'text/javascript']]) {
    const file = `${base}.${ext}`;
    const n = fs.statSync(path.join(ort, file)).size;
    put(path.join(ort, file), file);
    res[`/onnxruntime-web/${file}`] = { chunks: [{ name: file, offsets: [0, n] }], size: n, mime };
  }
}

for (const f of fs.readdirSync(out)) if (f !== 'resources.json' && !wanted.has(f)) fs.rmSync(path.join(out, f));
fs.writeFileSync(path.join(out, 'resources.json'), JSON.stringify(res));
console.log(`imgly-assets: ${wanted.size} files, ${(bytes / 1048576).toFixed(0)} MB (${copied} copied)`);
