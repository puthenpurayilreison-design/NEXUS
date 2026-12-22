// How smooth it is to go from one tool to the next with the sidebar: the longest pause between two
// pictures and the work that blocked the page, in the second after the click. `node qa/switch.mjs [slower]`
import { launch, MODULES, BASE } from './lib.mjs';
const slow = Number(process.argv[2] ?? 1);
const b = await launch(), p = await (await b.newContext({ viewport: { width: 1440, height: 860 } })).newPage();
const wrong = []; p.on('pageerror', (e) => wrong.push(e.message));
await p.addInitScript(() => { window.__long = []; new PerformanceObserver((l) => l.getEntries().forEach((e) => window.__long.push([e.startTime, e.duration]))).observe({ entryTypes: ['longtask'] }); });
await p.goto(`${BASE}/#home`); await p.waitForTimeout(3500);
if (slow > 1) await (await p.context().newCDPSession(p)).send('Emulation.setCPUThrottlingRate', { rate: slow });
const all = [];
for (const round of [1, 2]) for (const m of [...MODULES.filter((x) => x !== 'home'), 'home']) {
  const r = await p.evaluate((id) => new Promise((done) => {
    const from = performance.now(); let last = from, worst = 0, first = 0, n = 0, moved = 0, top = null;
    const row = document.querySelector(`[data-testid="nav-${id}"]`); if (row) row.click(); else location.hash = id;
    const f = (t) => {
      n += 1; const now = performance.now(); if (n > 1) worst = Math.max(worst, now - last); last = now;
      const page = document.querySelector('.nx-page > *'); if (page && !first && document.querySelector('.nx-main')?.dataset.tool === id) first = now - from;
      // Content that jumps after it was shown.
      if (page && now - from > 700) { const y = page.getBoundingClientRect().top; if (top !== null && Math.abs(y - top) > 2) moved += 1; top = y; }
      if (now - from < 1100) requestAnimationFrame(f); else done({ first: Math.round(first), worst: Math.round(worst), long: Math.round(window.__long.filter((x) => x[0] >= from).reduce((s, x) => s + x[1], 0)), n, moved });
    };
    requestAnimationFrame(f);
  }), m);
  if (round === 2) all.push([m, r]); await p.waitForTimeout(500);
}
for (const [m, r] of all.sort((x, y) => y[1].long - x[1].long)) console.log(m.padEnd(12), `shown ${r.first} ms, longest pause ${r.worst} ms, blocked ${r.long} ms, ${r.n} pictures${r.moved ? `, moved ${r.moved}x` : ''}`);
console.log(wrong.length ? `errors: ${wrong.join(' | ')}` : 'no errors'); await b.close();
