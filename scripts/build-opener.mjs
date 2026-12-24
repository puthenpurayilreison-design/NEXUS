// Builds the two pages that open a locked file (application/frontend/opener/): the one the engine puts around the locked
// content ("Opens anywhere"), and share/open.html, where a link with a password leads. `--check` only says whether they are up to date.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const at = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const { build } = createRequire(at('application/frontend/package.json'))('esbuild');
const template = readFileSync(at('application/frontend/opener/page.html'), 'utf8').replaceAll('\r\n', '\n');
const PAGES = [
  { from: 'main.ts', to: 'application/backend/nexus-core/src/security_opener.html', connect: "'none'", hold: '<script type="text/plain" id="d">%DATA%</script>\n',
    mark: 'NEXUS-OPENS-ANYWHERE 1\n     This file is locked. Open it in any browser and type its password: no program and no connection needed.' },
  { from: 'link.ts', to: 'share/open.html', connect: 'https://files.catbox.moe https://litter.catbox.moe https://litterbox.catbox.moe https://pixeldrain.com', hold: '',
    mark: 'Where a link with a password leads (NEXUS, Transfers). Built by scripts/build-opener.mjs: change application/frontend/opener/ instead.' },
];
for (const page of PAGES) {
  const r = await build({ entryPoints: [at(`application/frontend/opener/${page.from}`)], bundle: true, minify: true, write: false, format: 'iife', target: 'es2022', charset: 'ascii', legalComments: 'none' });
  const code = r.outputFiles[0].text.trim().replaceAll('</script', '<\\/script');
  const text = template
    .replace('%MARK%', () => page.mark)
    .replace('%CONNECT%', () => page.connect)
    .replace('%HASH%', `sha256-${createHash('sha256').update(code).digest('base64')}`)
    .replace('%HOLD%', () => page.hold)
    .replace('%CODE%', () => code);
  if (process.argv.includes('--check')) {
    let now = '';
    try { now = readFileSync(at(page.to), 'utf8').replaceAll('\r\n', '\n'); } catch { /* not there */ }
    if (now !== text) { console.error(`${page.to} is old: run node scripts/build-opener.mjs`); process.exit(1); }
  } else writeFileSync(at(page.to), text);
  console.log(`${page.to} ${Math.round(text.length / 1024)} KB`);
}
