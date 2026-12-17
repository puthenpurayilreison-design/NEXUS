import { launch, setTheme, watch, BASE } from './lib.mjs';
const [tm, wh, out, ...mods] = process.argv.slice(2); const [theme, mode] = tm.split('-'); const [w, h] = wh.split('x').map(Number);
await setTheme(theme, mode); const b = await launch(); const touch = w < 600; const ctx = await b.newContext({ viewport: { width: w, height: h }, hasTouch: touch, isMobile: touch }); const p = await ctx.newPage(); const log = []; watch(p, log);
for (const m of mods) { await p.goto(`${BASE}/#${m}`); await p.waitForTimeout(2600); const r = await p.evaluate(() => { const x = document.querySelector('main'); return [x.scrollWidth - x.clientWidth, x.scrollHeight, x.clientHeight]; }); await p.screenshot({ path: `${out}-${m}.png` }); console.log(m, JSON.stringify(r)); }
console.log(log.filter((l) => !/GL Driver|GPU stall|accounts.google/.test(l)).slice(0, 12).join('\n')); await b.close();
