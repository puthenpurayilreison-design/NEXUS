import { launch, watch, rpc, setTheme, MODULES, BASE } from './lib.mjs';
import fs from 'fs';
const out = process.argv[2] || 'audit'; fs.mkdirSync(out, { recursive: true });
const combos = [['nexus','dark'],['glassmorphism','light'],['gold','dark']];
const views = [[1440,900],[1024,720],[390,844]];
const b = await launch(); const report = [];
for (const [tid, app] of combos) {
  await setTheme(tid, app, { sidebar_collapsed: false });
  for (const [w,h] of views) {
    if (tid !== 'nexus' && w === 1024) continue;
    const ctx = await b.newContext({ viewport: { width: w, height: h } });
    const page = await ctx.newPage(); const sink = []; watch(page, sink);
    for (const m of MODULES) {
      sink.length = 0;
      await page.goto(`${BASE}/#${m}`); await page.reload();
      await page.waitForTimeout(m === 'home' ? 2600 : 1700);
      const overflow = await page.evaluate(() => {
        const vw = document.documentElement.clientWidth; const bad = [];
        const main = document.querySelector('main'); if (!main) return ['NO MAIN'];
        if (main.scrollWidth > main.clientWidth + 1) bad.push(`main scrollWidth ${main.scrollWidth}>${main.clientWidth}`);
        const scrollable = (el) => { for (let p = el.parentElement; p && p !== main; p = p.parentElement) { const s = getComputedStyle(p); if (/(auto|scroll|hidden)/.test(s.overflowX)) return true; } return false; };
        main.querySelectorAll('*').forEach((el) => {
          const r = el.getBoundingClientRect(); if (r.width < 2 || r.height < 2) return;
          if (r.right > vw + 1 && !scrollable(el)) bad.push(`overflow ${el.tagName}.${String(el.className.baseVal ?? el.className).slice(0, 60)} right=${Math.round(r.right)}`);
          const cs = getComputedStyle(el);
          if (el.children.length === 0 && el.textContent.trim() && cs.overflow === 'hidden' && cs.textOverflow !== 'ellipsis' && el.scrollWidth > el.clientWidth + 2) bad.push(`clip "${el.textContent.trim().slice(0, 40)}"`);
        });
        return bad.slice(0, 8);
      });
      await page.screenshot({ path: `${out}/${tid}-${app}-${w}-${m}.png` });
      report.push({ tid, app, w, m, logs: [...new Set(sink)].slice(0, 8), overflow });
    }
    await ctx.close();
  }
}
await b.close();
fs.writeFileSync(`${out}/report.json`, JSON.stringify(report, null, 1));
for (const r of report) if (r.logs.length || r.overflow.length) console.log(`${r.tid}-${r.app}-${r.w} ${r.m}\n   ${[...r.logs, ...r.overflow].join('\n   ')}`);
