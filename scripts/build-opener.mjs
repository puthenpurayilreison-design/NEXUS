// Builds the page that opens a locked file anywhere (application/frontend/opener/) into the one file
// the engine puts around the locked content. `--check` only says whether it is up to date.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const at = (p) => fileURLToPath(new URL(`../application/${p}`, import.meta.url));
const { build } = createRequire(at('frontend/package.json'))('esbuild');
const r = await build({ entryPoints: [at('frontend/opener/main.ts')], bundle: true, minify: true, write: false, format: 'iife', target: 'es2022', charset: 'ascii', legalComments: 'none' });
const code = r.outputFiles[0].text.trim().replaceAll('</script', '<\\/script');
const page = readFileSync(at('frontend/opener/page.html'), 'utf8').replaceAll('\r\n', '\n')
  .replace('%HASH%', () => `sha256-${createHash('sha256').update(code).digest('base64')}`)
  .replace('%CODE%', () => code);
const out = at('backend/nexus-core/src/security_opener.html');
if (process.argv.includes('--check')) {
  let now = '';
  try { now = readFileSync(out, 'utf8').replaceAll('\r\n', '\n'); } catch { /* not there */ }
  if (now !== page) { console.error('security_opener.html is old: run node scripts/build-opener.mjs'); process.exit(1); }
} else writeFileSync(out, page);
console.log(`opener ${Math.round(page.length / 1024)} KB`);
