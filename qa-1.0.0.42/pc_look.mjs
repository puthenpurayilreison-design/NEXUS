import { launch, setTheme, watch, BASE } from './lib.mjs';
import { fake } from './fakepc.mjs';
const [tm, wh, out, only] = process.argv.slice(2); const [theme, mode] = tm.split('-'); const [w, h] = wh.split('x').map(Number);
await setTheme(theme, mode); const b = await launch(); const touch = w < 600; const ctx = await b.newContext({ viewport: { width: w, height: h }, hasTouch: touch, isMobile: touch }); const p = await ctx.newPage(); if (process.env.FAKE) await fake(p); const log = []; watch(p, log); const T = (id) => p.locator(`[data-testid="${id}"]`).first();
const shot = async (n) => { const r = await p.evaluate(() => { const m = document.querySelector('main'); return [m.scrollWidth - m.clientWidth, m.scrollHeight]; }); await p.screenshot({ path: `${out}-${n}.png` }); console.log(n, JSON.stringify(r)); };
await p.goto(`${BASE}/#analyzer`); await T('analyzer-cpu-panel').waitFor(); await p.waitForTimeout(7000); await shot('1cpu');
if (!only) {
  for (const t of ['ram', 'gpu', 'storage']) { await T(`analyzer-${t}-panel`).click(); await p.waitForTimeout(700); await shot(`2${t}`); }
  for (const [t, ms] of [['details', 500], ['startup', 600], ['performance-lab', 900], ['diagnostics', 1800]]) { await T(`analyzer-tab-${t}`).click(); await p.waitForTimeout(ms); await shot(`3${t}`); }
}
console.log(log.filter((l) => !/GL Driver|GPU stall|accounts.google/.test(l)).slice(0, 6).join('\n')); await b.close();
