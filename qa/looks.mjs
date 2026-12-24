// The parts of the pages that begin with a file or a password, photographed with the real engine behind them (ui.mjs does the rest of the
// pages with the demo): an archive from inside, a form to fill in, a photo to change, dates out of a calendar, the vault open.
//   node looks.mjs [sizes] [themes]      pictures in ./ui/
import { spawnSync } from 'node:child_process';
const PAGES = ['cleaner', 'compressor', 'count', 'images-pdf', 'imgworkshop', 'qr', 'transfers', 'vault'];
const [sizes = '1440x900,390x844', themes = 'glassmorphism-dark,gold-light'] = process.argv.slice(2);
const r = spawnSync(process.execPath, ['ui.mjs', sizes, themes, PAGES.join()], { encoding: 'utf8', maxBuffer: 1 << 26 });
const out = `${r.stdout}${r.stderr}`; console.log(out.trimEnd());
const shut = (out.match(/^PART .*/gm) ?? []).length + (r.status && !/^PART /m.test(out) ? 1 : 0), pictures = Number(/(\d+) pictures/.exec(out)?.[1] ?? 0);
console.log(`\n${pictures} ok, ${shut} failed`); process.exit(shut ? 1 : 0);
