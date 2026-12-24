// Does NEXUS grow when it is used for hours? Every page is opened again and again; after each round, what is really still in memory.
//   BASE=http://127.0.0.1:4175 node leaks.mjs [rounds]
import { launch, MODULES, BASE } from './lib.mjs';
const rounds = Number(process.argv[2] ?? 12); const b = await launch({ args: ['--js-flags=--expose-gc'] }); const p = await (await b.newContext({ viewport: { width: 1280, height: 800 } })).newPage(); const s = await p.context().newCDPSession(p);
await p.goto(`${BASE}/#home`); await p.waitForTimeout(2500); await s.send('HeapProfiler.enable'); const list = [];
// The first half fills the caches; from there on nothing may grow at every round. What still grows is looked at for as many rounds
// again: a cache that fills comes to an end (after some 20 rounds, at 24 MB), a leak goes on.
const grown = () => { const h = Math.floor(rounds / 2), a = list.at(-1 - (rounds - h)), z = list.at(-1), n = rounds - h; const grows = { mb: (z.mb - a.mb) / n, nodes: (z.nodes - a.nodes) / n, ears: (z.ears - a.ears) / n }; return [grows.mb > 0.6 && `${grows.mb.toFixed(2)} MB at every round`, grows.nodes > 60 && `${Math.round(grows.nodes)} nodes at every round`, grows.ears > 12 && `${Math.round(grows.ears)} listeners at every round`].filter(Boolean); };
let bad = [];
for (let go = 0; go < 2; go += 1) {
  for (let r = 0; r < rounds; r += 1) { for (const m of [...MODULES, 'home']) { await p.evaluate((x) => { location.hash = x; }, m); await p.waitForTimeout(420); } await p.waitForTimeout(900); for (let i = 0; i < 3; i += 1) await s.send('HeapProfiler.collectGarbage'); const { usedSize } = await s.send('Runtime.getHeapUsage'); const d = await s.send('Memory.getDOMCounters'); list.push({ mb: usedSize / 1048576, nodes: d.nodes, ears: d.jsEventListeners, docs: d.documents }); console.log(`round ${list.length}: ${(usedSize / 1048576).toFixed(1)} MB, ${d.nodes} nodes, ${d.jsEventListeners} listeners, ${await p.evaluate(() => document.querySelectorAll('canvas').length)} canvas`); }
  bad = grown(); if (!bad.length) break; if (!go) console.log(`  still growing by ${bad.join(', ')}: as many rounds again`);
}
for (const x of bad) console.log('  FAIL grows by', x); console.log(`${list.length} rounds of ${MODULES.length} pages, ${bad.length} failed`); await b.close(); process.exit(bad.length ? 1 : 0);
