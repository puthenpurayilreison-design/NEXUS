// node scripts/ci/shard.mjs <part> <parts> [suites…]: which browser suites one of several computers of GitHub runs, so that all of them
// together take as long as the longest part. Without names: every suite of browser_e2e.sh. Prints the names in their usual order.
import fs from 'node:fs';
const HERE = new URL('./browser_e2e.sh', import.meta.url);
const [part, parts, ...named] = process.argv.slice(2);
const all = [...fs.readFileSync(HERE, 'utf8').matchAll(/^\s*(?:DATA="[^"]*" )?run_suite ([a-z_0-9]+) \d/gm)].map((m) => m[1]);
const wanted = named.flatMap((n) => n.split(/[\s,]+/)).filter(Boolean);
const wrong = wanted.filter((n) => !all.includes(n));
if (wrong.length) console.error(`no such suite: ${wrong.join(' ')}`);
const list = wanted.length ? all.filter((n) => wanted.includes(n)) : all;
/** Seconds, as the summary of a run says them; what is not here is short. */
const LONG = { credits_film: 900, living: 900, credits_life: 480, wallet: 480, looks: 420, media_real: 300, vault_real: 300, clean_real: 300, widgets: 260, media_api: 240, files_real: 220, dl_real: 200, table: 200, pdf_real: 180, pages: 180, codes: 160, live: 160, quiet: 150, count: 140, documents: 130, next: 130, deeds: 130, send_more: 130, around: 130, unpack: 130, ocr: 120, pdf_write: 120, access: 120, qr_real: 120, smooth: 120 };
const load = Array.from({ length: Number(parts) }, () => ({ sum: 0, names: [] }));
for (const n of [...list].sort((a, b) => (LONG[b] ?? 80) - (LONG[a] ?? 80) || a.localeCompare(b))) {
  const l = load.reduce((x, y) => (y.sum < x.sum ? y : x));
  l.sum += LONG[n] ?? 80; l.names.push(n);
}
const mine = load[Number(part) - 1]?.names ?? [];
console.log(list.filter((n) => mine.includes(n)).join(' '));
