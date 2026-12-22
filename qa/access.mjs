// What the system can ask for: less transparency, more contrast, the high-contrast colours of Windows,
// and no button inside another button. On every page.
import { launch, MODULES, BASE, rpc } from './lib.mjs';
let bad = 0, good = 0; const ok = (v, t) => { if (v) good += 1; else bad += 1; console.log(v ? '  ok' : 'FAIL', t); };
if (!(await rpc('count_list')).counts.length) await rpc('count_save', { plan: { title: 'Trip', category: 'travel', date: new Date(Date.now() + 9 * 864e5).toLocaleDateString('sv-SE') } });
await rpc('count_prefs', { home: [{ id: 'a', kind: 'next', size: 'medium', pick: null }, { id: 'b', kind: 'list', size: 'large', pick: null }] });
const b = await launch(), p = await (await b.newContext({ viewport: { width: 1280, height: 820 } })).newPage(), c = await p.context().newCDPSession(p);
p.on('pageerror', (e) => ok(false, `error: ${e.message}`));
const ask = (name, value) => c.send('Emulation.setEmulatedMedia', { features: name ? [{ name, value }] : [] });
await p.goto(`${BASE}/#home`); await p.waitForTimeout(2500);
const blurred = () => p.evaluate(() => [...document.querySelectorAll('*')].filter((e) => { const f = getComputedStyle(e).backdropFilter; return f && f !== 'none'; }).length);
const wasBlurred = await blurred(), nested = [], left = [];
await ask('prefers-reduced-transparency', 'reduce');
for (const m of MODULES) {
  await p.evaluate((id) => { location.hash = id; }, m); await p.waitForTimeout(900);
  const n = await blurred(); if (n) left.push(`${m} ${n}`);
  const x = await p.evaluate(() => [...document.querySelectorAll(':is(button, a[href], [role="button"]) :is(button, a[href], input, select, [role="button"])')].filter((e) => e.offsetWidth).map((e) => String(e.className).slice(0, 40)).slice(0, 3)); if (x.length) nested.push(`${m}: ${x.join(', ')}`);
}
ok(wasBlurred > 0 && !left.length, `less transparency: no blur on any page (${wasBlurred} before) ${left.join('; ')}`);
ok(!nested.length, `no button inside a button ${nested.join(' | ')}`);
await p.evaluate(() => { location.hash = 'home'; }); await p.waitForTimeout(900); await p.screenshot({ path: 's43/access-solid.png' });
const colour = () => p.evaluate(() => { const s = getComputedStyle(document.documentElement); return [s.getPropertyValue('--text-muted').trim(), s.getPropertyValue('--text-primary').trim()]; });
await ask(); const [m0, t0] = await colour(); await ask('prefers-contrast', 'more'); const [m1, t1] = await colour();
ok(m0 !== t0 && m1 === t1, 'more contrast: quiet text becomes full text'); await p.waitForTimeout(300); await p.screenshot({ path: 's43/access-contrast.png' });
await ask('forced-colors', 'active'); await p.waitForTimeout(400); ok(await p.evaluate(() => getComputedStyle(document.querySelector('.hw-card')).borderTopWidth === '1px'), 'high-contrast Windows: cards have an edge'); await p.screenshot({ path: 's43/access-forced.png' });
await b.close(); console.log(`${good} ok, ${bad} failed`); process.exit(bad ? 1 : 0);
