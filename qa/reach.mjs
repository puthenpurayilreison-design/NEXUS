// Can the wheel bring the last thing of every page into the window? A box that is cut and does not scroll hides what is in it for ever:
// it happens only between two widths, where one rule already counts on the page to scroll and another still on the window.
//   BASE=http://127.0.0.1:4175 node reach.mjs [W,W,W] [page,page]
import { launch, setTheme, BASE, MODULES, soon } from './lib.mjs';
await setTheme('gold','dark'); const b = await launch();
const [ws, only] = process.argv.slice(2); let wrong = 0; const list = only ? only.split(',') : MODULES;
for (const [w, h] of ws ? ws.split(',').map((x) => [Number(x), 600]) : [[1000, 560], [760, 640], [720, 600], [390, 844]]) { const c = await b.newContext({ viewport: { width: w, height: h }, reducedMotion: 'reduce' }); const p = await c.newPage(); const bad = [];
 for (const m of list) { await p.goto(`${BASE}/?k=${m}${w}#${m}`); await p.waitForTimeout(900);
  // the last thing of the page: can the wheel bring it into the window?
  const last = await p.evaluate(() => { const l = [...document.querySelectorAll('main button, main a, main input, main h3, main p, main li')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 4 && r.height > 4 && getComputedStyle(e).visibility !== 'hidden' && !e.closest('[aria-hidden="true"], [inert]'); }); let e = null, y = -1; for (const x of l) { const r = x.getBoundingClientRect(); if (r.bottom > y) { y = r.bottom; e = x; } } if (!e) return null; e.setAttribute('data-last', ''); return [y, e.innerText?.slice(0, 30) || e.tagName]; });
  if (!last || last[0] <= h) continue; await p.mouse.move(w * 0.62, h * 0.6); for (let i = 0; i < 40; i++) { await p.mouse.wheel(0, 500); await p.waitForTimeout(15); } await p.waitForTimeout(250);
  let seen = await p.evaluate(() => { const e = document.querySelector('[data-last]'); if (!e) return 'gone'; const r = e.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.bottom)]; });
  if (seen !== 'gone' && seen[1] > h + 6) { // perhaps another column scrolls
    for (const x of [0.3, 0.9]) { await p.mouse.move(w * x, h * 0.6); for (let i = 0; i < 30; i++) { await p.mouse.wheel(0, 500); await p.waitForTimeout(12); } } await p.waitForTimeout(200); seen = await p.evaluate(() => { const r = document.querySelector('[data-last]')?.getBoundingClientRect(); return r ? [Math.round(r.top), Math.round(r.bottom)] : 'gone'; }); }
  if (seen !== 'gone' && seen[1] > h + 6) bad.push(`${m}: "${last[1]}" stays at ${seen[1]} of ${h}`); }
 wrong += bad.length; console.log(`${bad.length ? '  FAIL' : '  ok  '} ${w}x${h}:`, bad.length ? bad.join(' | ') : 'everything can be reached'); await c.close(); }
if (!only) { // The page one is on is whole in the sidebar, also where the list is longer than the window; and one who rolls it away is left alone.
 await setTheme('nexus', 'dark', { sidebar_altro_open: true }); const c = await b.newContext({ viewport: { width: 1100, height: 600 } }), p = await c.newPage(), bad = [];
 const at = () => p.evaluate(() => { const n = document.querySelector('.nx-nav'), r = n.querySelector('[aria-current="page"]')?.getBoundingClientRect(), q = n.getBoundingClientRect(); return r ? [Math.round(r.top - q.top), Math.round(q.bottom - r.bottom)] : null; });
 await p.goto(`${BASE}/#downloads`); for (const m of ['downloads', 'home', 'qr', 'vault', 'live']) { await p.evaluate((x) => { location.hash = x; }, m); if (!(await soon(async () => { const r = await at(); return r && r[0] >= 0 && r[1] >= 10; }, 5000))) bad.push(`${m} ${await at()}`); }
 await p.locator('.nx-nav').evaluate((n) => { n.scrollTop = 0; }); await p.waitForTimeout(300); await p.setViewportSize({ width: 1100, height: 580 }); await p.waitForTimeout(700); if (await p.locator('.nx-nav').evaluate((n) => n.scrollTop)) bad.push('it was rolled back by itself');
 wrong += bad.length; console.log(`${bad.length ? '  FAIL' : '  ok  '} the page one is on is seen in the sidebar`, bad.join(' | ')); await c.close(); }
await b.close(); console.log(`${wrong} failed`); process.exit(wrong ? 1 : 0);
