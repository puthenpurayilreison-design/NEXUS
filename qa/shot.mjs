// node shot.mjs <module> <theme-mode> <w>x<h> <out> [js-file|-] [wait]
import { launch, setTheme, watch, BASE } from './lib.mjs';
import fs from 'fs';
const [mod, tm, wh, out, js = '-', wait = '3500'] = process.argv.slice(2);
const [theme, mode] = tm.split('-'); const [w, h] = wh.split('x').map(Number);
await setTheme(theme, mode);
const b = await launch(); const touch = w < 600;
const ctx = await b.newContext({ viewport: { width: w, height: h }, hasTouch: touch, isMobile: touch, deviceScaleFactor: 1 });
const p = await ctx.newPage(); const log = []; watch(p, log);
await p.goto(`${BASE}/#${mod}`); await p.waitForTimeout(Number(wait));
if (js !== '-') { const fn = (await import(js.startsWith('/') ? js : process.cwd() + '/' + js)).default; await fn(p); }
await p.screenshot({ path: out });
const full = await p.evaluate(() => { const m = document.querySelector('main'); return m ? { sw: m.scrollWidth, cw: m.clientWidth, sh: m.scrollHeight } : null; });
console.log(JSON.stringify(full), log.filter(l => !/GL Driver|GPU stall/.test(l)).slice(0, 8).join('\n'));
await b.close();
