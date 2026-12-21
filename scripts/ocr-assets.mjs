// Copies the OCR engine (tesseract.js, Apache-2.0) and the Italian and English data
// (tessdata best_int via @tesseract.js-data, Apache-2.0 data, MIT packaging) into
// application/frontend/public/ocr, so OCR works offline with nothing downloaded.
// Run: node scripts/ocr-assets.mjs <folder with node_modules that has the data packages>
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import crypto from 'node:crypto';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const front = path.join(root, 'application/frontend');
const data = process.argv[2] ? path.resolve(process.argv[2]) : front;
const out = path.join(front, 'public/ocr');
fs.mkdirSync(path.join(out, 'lang'), { recursive: true });
const files = [
  [path.join(front, 'node_modules/tesseract.js/dist/worker.min.js'), 'worker.min.js'],
  [path.join(front, 'node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm.js'), 'tesseract-core-simd-lstm.wasm.js'],
  [path.join(data, 'node_modules/@tesseract.js-data/ita/4.0.0_best_int/ita.traineddata.gz'), 'lang/ita.traineddata.gz'],
  [path.join(data, 'node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz'), 'lang/eng.traineddata.gz'],
];
const sums = [];
for (const [from, to] of files) {
  fs.copyFileSync(from, path.join(out, to));
  sums.push(`${crypto.createHash('sha256').update(fs.readFileSync(from)).digest('hex')}  ${to}`);
}
fs.writeFileSync(path.join(out, 'SHA256SUMS'), sums.join('\n') + '\n');
console.log(sums.join('\n'));
