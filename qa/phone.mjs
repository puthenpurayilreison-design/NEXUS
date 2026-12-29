// Use from a phone: the door is shut until switched on, only a paired phone gets in,
// a code works once, the phone gets the phone layout, removing it shuts it out.
import { launch, BASE, rpc } from './lib.mjs';

let passed = 0, failed = 0;
const ok = (c, what) => { console.log(`  ${c ? 'ok  ' : 'FAIL'} ${what}`); if (c) passed += 1; else failed += 1; };
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const save = async (on) => rpc('settings_save', { ...(await rpc('settings_get')), phone_access: on });
const status = () => rpc('phone_status');
const until = async (test, ms = 8000) => { const end = Date.now() + ms; let s; while (Date.now() < end) { s = await status(); if (test(s)) return s; await new Promise((r) => setTimeout(r, 250)); } return s; };
const knock = async (url, init) => { try { return await fetch(url, { redirect: 'manual', ...init }); } catch { return null; } };

ok((await status()).address === null, 'shut until it is switched on');
await save(true);
let s = await until((x) => x.address || x.problem);
ok(Boolean(s.address), `open at an address of this computer (${s.problem ?? 'no problem'})`);
const door = s.address;
if (!door) { console.log(`${passed} ok, ${failed} failed`); process.exit(1); }

const out = await knock(`${door}/api/rpc`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"cmd":"settings_get","args":{}}' });
ok(out?.status === 401, 'a phone that is not paired gets nothing');
ok((await knock(`${door}/pair?code=${'0'.repeat(32)}`))?.status === 403, 'a made-up code is refused');

s = await rpc('phone_new_code');
const url = s.pair?.url ?? '';
ok(url.startsWith(`${door}/pair?code=`) && s.pair.svg.startsWith('<svg'), 'a code and its QR');

const b = await launch();
const phone = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: IPHONE });
const p = await phone.newPage();

// Before the code: a page that says who it is and what to do, in the light or the dark of that phone, also on a small one.
for (const colorScheme of ['light', 'dark']) {
  const c = await b.newContext({ viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true, colorScheme, userAgent: IPHONE }), q = await c.newPage(); await q.goto(`${door}/`);
  const r = await q.evaluate(() => { const words = document.querySelector('p').getBoundingClientRect(); return { dark: Number(getComputedStyle(document.body).backgroundColor.match(/\d+/)[0]) < 60, mark: document.querySelector('svg path').getBoundingClientRect().width > 10, says: document.body.innerText, inside: words.left >= 16 && words.right <= innerWidth - 16 && document.documentElement.scrollWidth <= innerWidth }; });
  ok(r.dark === (colorScheme === 'dark') && r.mark && r.inside && /Pair this phone first/.test(r.says), `not paired yet, ${colorScheme}: the page says so, with the mark, nothing at the edge`, JSON.stringify(r)); await c.close();
}
const errors = []; p.on('pageerror', (e) => errors.push(e.message));
await p.goto(url); await p.waitForURL(`${door}/`, { timeout: 8000 }).catch(() => {});
await p.getByTestId('nexus-mobile-tabbar').waitFor({ timeout: 15000 }).catch(() => {});
ok(await p.getByTestId('nexus-mobile-tabbar').isVisible(), 'the phone opens NEXUS, with the bar at the bottom');
ok(!(await p.locator('.nexus-sidebar-desktop').isVisible()), 'and without the side menu');
ok((await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0, 'nothing wider than the phone');
ok((await knock(url))?.status === 403, 'the same code does not work twice');
ok((await status()).phones[0]?.name === 'iPhone', 'the computer lists it as an iPhone');

const asks = (cmd) => p.evaluate(async (cmd) => (await fetch('/api/rpc', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cmd, args: {} }) })).json(), cmd);
ok((await asks('app_info')).ok === true, 'the paired phone uses the engine');
ok((await asks('phone_new_code')).ok === false, 'but cannot pair other phones');
for (const c of ['copies_state', 'clipboard_look', 'page_memory', 'window_restart', 'given_take']) ok(/on the computer itself/.test((await asks(c)).error?.message ?? ''), `nor do what belongs to the computer (${c})`);
ok((await asks('window_info')).ok === true, 'it may ask what the window can do');

await p.goto(`${door}/#settings`); await p.waitForTimeout(1200);
await p.getByTestId('mobile-tab-more').waitFor();
ok((await p.getByTestId('mobile-tab-more').getAttribute('aria-current')) === 'page', 'Settings is marked under More');

await rpc('phone_forget', { id: (await status()).phones[0].id });
await asks('app_info').catch(() => {});
await p.goto(`${door}/`); await p.waitForTimeout(800);
ok((await p.textContent('body')).includes('Pair this phone first'), 'removed on the computer: shut out at once');

await save(false);
await until((x) => !x.address);
const after = await knock(`${door}/api/rpc`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"cmd":"settings_get","args":{}}' });
ok(after === null || after.status === 503, `switched off: nobody gets in (${after?.status ?? 'closed'})`);
await new Promise((r) => setTimeout(r, 3500));
ok((await knock(`${door}/`)) === null, 'and a moment later the door is closed');
ok((await knock(`${BASE}/api/health`))?.ok === true, 'and this computer goes on as before');
ok(errors.length === 0, `no errors in the page ${errors.join(' | ')}`);

await b.close();
console.log(`${passed} ok, ${failed} failed`);
process.exit(failed ? 1 : 0);
