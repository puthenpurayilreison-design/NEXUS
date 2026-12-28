// Measure alpha bounds with ImageMagick; update optical placement without touching source artwork.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const source = fileURLToPath(new URL('../application/frontend/src/content/credits.ts', import.meta.url));
const text = fs.readFileSync(source, 'utf8');
const out = {};
for (const [, id, name] of text.matchAll(/(\w+): \{ name: '[^']+', logo: '\.\/credits\/([^']+)'/g)) {
  const path = fileURLToPath(new URL('../application/frontend/public/credits/' + name, import.meta.url));
  const [W, H] = execFileSync('identify', ['-format', '%w %h', path], { encoding: 'utf8' }).split(' ').map(Number);
  const box = execFileSync('convert', [path, '-alpha', 'extract', '-threshold', '0', '-format', '%@', 'info:'], {
    encoding: 'utf8',
  }).match(/^(\d+)x(\d+)\+(\d+)\+(\d+)$/);
  if (!box) throw Error('Missing alpha bounds: ' + name);
  const [w, h, x, y] = box.slice(1).map(Number);
  const scale = (0.63 * W) / (w / h > 1.18 ? Math.sqrt(w * h) : h);
  const round = (v) => Number(v.toFixed(5));
  out[id] = { width: round(scale * 100), x: round((0.5 - (x + w / 2) / W) * 100), y: round((0.5 - (y + h / 2) / H) * 100) };
}
if (Object.keys(out).length !== 7) throw Error('Expected seven original logos');
const marker = '// Generated optical placements (scripts/credits-logos.mjs).';
fs.writeFileSync(
  source,
  text.split(marker)[0].trimEnd() + '\n\n' + marker + '\nexport const LOGOS = ' + JSON.stringify(out, null, 2) + ' as const;\n',
);
