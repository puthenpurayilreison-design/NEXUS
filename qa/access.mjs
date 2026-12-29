// What the system can ask for: less transparency, more contrast, the high-contrast colours of Windows,
// and no button inside another button. On every page.
import { launch, MODULES, BASE, rpc, setTheme, soon } from './lib.mjs';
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
await ask('forced-colors', 'active'); await p.waitForTimeout(400); ok(await soon(async () => await p.evaluate(() => getComputedStyle(document.querySelector('.hw-card')).borderTopWidth === '1px')), 'high-contrast Windows: cards have an edge'); await p.screenshot({ path: 's43/access-forced.png' });
// Windows takes every background away there: what is chosen in a bar, a switch and a swatch were only a background, and nobody saw them.
await p.evaluate(() => { location.hash = 'settings'; }); await p.locator('.st-dots').first().waitFor(); await p.waitForTimeout(1500);
const places = await p.evaluate(() => { const at = (e, x, y) => { const r = e.getBoundingClientRect(); return [Math.round(r.x + r.width * x), Math.round(r.y + r.height * y)]; }, bar = document.querySelector('[data-testid="settings-section-panel"] .liquid-segmented-strip, main .rw-row .liquid-segmented-strip'), sw = document.querySelector('.rw-switch > i'), on = sw.previousElementSibling.checked;
  return { chosen: at(bar.querySelector('.liquid-active-pill'), 0.5, 0.14), other: at(bar.querySelector('[role="tab"][aria-selected="false"]'), 0.5, 0.14), 'a switch': at(sw, on ? 0.7 : 0.3, 0.5), road: at(sw, on ? 0.18 : 0.82, 0.5), 'a swatch': at(document.querySelector('.st-dots > [aria-checked="false"]'), 0.5, 0.5), page: [document.querySelector('main').getBoundingClientRect().right - 3, 400] }; });
const seen = await p.evaluate(async ([d, l]) => { const i = await createImageBitmap(new Blob([Uint8Array.from(atob(d), (x) => x.charCodeAt(0))])), g = new OffscreenCanvas(i.width, i.height).getContext('2d'); g.drawImage(i, 0, 0); return Object.fromEntries(Object.entries(l).map(([k, [x, y]]) => [k, [...g.getImageData(x, y, 1, 1).data].slice(0, 3)])); }, [(await p.screenshot({ path: 's43/access-forced-settings.png' })).toString('base64'), places]);
const far = (a, z) => a.reduce((n, v, i) => n + Math.abs(v - z[i]), 0); for (const [k, z] of [['chosen', 'other'], ['a switch', 'road'], ['a swatch', 'page']]) ok(far(seen[k], seen[z]) > 60, `high-contrast Windows: ${k === 'chosen' ? 'the chosen piece of a bar' : k} is seen (${seen[k]}, beside it ${seen[z]})`);
// --- one name everywhere, and the keyboard
await ask(); const names = [];
for (const m of MODULES) {
  await p.evaluate((id) => { location.hash = id; }, m); await p.waitForTimeout(700);
  const x = await p.evaluate((id) => ({ one: document.querySelectorAll('h1').length, two: [...document.querySelectorAll('main h2')].map((e) => e.textContent), side: document.querySelector(`[data-module-id="${id}"] > span`)?.textContent }), m);
  if (x.one !== 1 || (!['home', 'settings', 'vault', 'ai'].includes(m) && !x.two.includes(x.side))) names.push(`${m}: ${x.one} ${x.two} / ${x.side}`);
}
ok(!names.length, `a tool has one name, in the sidebar and on its page ${names.join('; ')}`);
await p.evaluate(() => { location.hash = 'qr'; }); await p.waitForTimeout(1200); const on = () => p.evaluate(() => [document.activeElement?.getAttribute('role'), document.activeElement?.getAttribute('aria-checked')].join());
await p.locator('.qr-kinds [aria-checked="true"]').focus(); await p.keyboard.press('ArrowDown'); await p.waitForTimeout(250); const a1 = await on(), k1 = await p.locator('.qr-kinds [aria-checked="true"]').getAttribute('data-kind'); await p.keyboard.press('Tab'); const out = await p.evaluate(() => !document.activeElement?.closest('.qr-kinds')); await p.keyboard.press('Shift+Tab'); const back = await p.evaluate(() => document.activeElement?.dataset.kind);
ok(a1 === 'radio,true' && out && back === k1, `a group of choices: arrows inside, one stop for Tab (${a1} ${out} ${back})`);
// --- a way back, and the keys
const at = () => p.evaluate(() => location.hash.slice(1)), press = async (k) => { await p.keyboard.press(k); await p.waitForTimeout(450); };
await p.locator('[data-module-id="converter"]').click(); await p.waitForTimeout(400); await p.locator('[data-module-id="media"]').click(); await p.waitForTimeout(400);
await press('Alt+ArrowLeft'); const h1 = await at(); await press('Alt+ArrowLeft'); const h2 = await at(); await press('Alt+ArrowRight'); const h3 = await at(); const shownNow = await p.locator('main h2').first().innerText();
ok(h1 === 'converter' && h2 === 'qr' && h3 === 'converter' && shownNow === 'File Converter', `back and forward (${h1} ${h2} ${h3} ${shownNow})`);
await press('Control+2'); const k2 = await at(); await press('Control+,'); const k3 = await at(); ok(k2 === 'ai' && k3 === 'settings', `Ctrl 2 and Ctrl , (${k2} ${k3})`);
await press('?'); await p.getByTestId('shortcuts').waitFor(); await p.waitForTimeout(400); await p.screenshot({ path: 's43/shortcuts.png' }); await press('Alt+ArrowLeft'); ok((await at()) === 'settings', 'nothing moves under an open window'); await press('Escape'); ok(!(await p.getByTestId('shortcuts').count()), 'the sheet of the keys closes');
// --- the window opens in the colours it will have
const wrong = [];
for (const t of ['nexus', 'glassmorphism', 'gold', 'classic']) for (const m of ['dark', 'light']) {
  await setTheme(t, m); const x = await b.newContext(), q = await x.newPage(); await q.goto(BASE); await q.getByTestId('home-intake').waitFor(); await q.waitForTimeout(400);
  const v = () => q.evaluate(() => { const s = document.documentElement.style, d = document.documentElement.dataset; return [d.nexusTheme, d.theme, ...['--bg-base', '--text-primary', '--text-muted'].map((k) => s.getPropertyValue(k).trim())].join(' '); });
  const real = await v(); await q.route('**/assets/index-*.js', (r) => r.abort()); await q.reload(); await q.waitForTimeout(200); const boot = await v(); if (real !== boot) wrong.push(`${real} was ${boot}`); await x.close();
}
await setTheme('nexus', 'dark'); ok(!wrong.length, `every theme starts in its own colours ${wrong.join('; ')}`);
await b.close(); console.log(`${good} ok, ${bad} failed`); process.exit(bad ? 1 : 0);
