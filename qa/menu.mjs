// The "more" menu of a row: it goes with its button when the page moves, closes when the button has left, or at a click beside it.
import { launch, BASE } from './lib.mjs';
let bad = 0, good = 0; const ok = (v, t) => { if (v) good += 1; else bad += 1; console.log(v ? '  ok' : 'FAIL', t); };
const b = await launch(), p = await (await b.newContext({ viewport: { width: 1280, height: 640 } })).newPage(); p.on('pageerror', (e) => ok(false, `error: ${e.message}`));
await p.goto(`${BASE}/#analyzer`); const more = p.locator('main [aria-haspopup="menu"]').first(), menu = p.locator('.nx-menu'); await more.waitFor(); await p.waitForTimeout(1500); await more.click(); await menu.waitFor(); await p.waitForTimeout(500);
const closed = () => menu.waitFor({ state: 'detached', timeout: 8000 }).then(() => true, () => false); // the fact, not a time: a slow computer draws the end of the movement late
const gap = async () => { const a = await more.boundingBox(), m = await menu.boundingBox(); return a && m ? Math.round(m.y - a.y) : null; };
const g0 = await gap(); await p.evaluate(() => { const d = document.createElement('div'); d.id = 'push'; d.style.height = '60px'; document.querySelector('main > div').prepend(d); }); await p.waitForTimeout(600); const g1 = await gap(); ok(g0 !== null && g1 === g0, `pushed down by 60: the menu goes along (${g0} ${g1})`);
await p.evaluate(() => document.getElementById('push').remove()); await p.waitForTimeout(400); ok((await gap()) === g0, 'and back');
await p.evaluate(() => { const d = document.createElement('div'); d.style.height = '3000px'; document.querySelector('main > div').append(d); document.querySelector('main').scrollTo({ top: 1500 }); }); ok(await closed(), 'closed when its button has left the window');
await p.evaluate(() => document.querySelector('main').scrollTo({ top: 0 })); await p.waitForTimeout(300); await more.click(); await menu.waitFor(); await p.waitForTimeout(400); await p.mouse.click(500, 500); ok(await closed(), 'closed by a click beside it');
await b.close(); console.log(`${good} ok, ${bad} failed`); process.exit(bad ? 1 : 0);
