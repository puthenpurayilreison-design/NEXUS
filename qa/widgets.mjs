// Widgets in Home: the nearest event by itself, add from the gallery, move, another size, take away, kept.
import fs from 'fs';
import { launch, rpc, BASE, setTheme } from './lib.mjs';
fs.mkdirSync('s43', { recursive: true });
let bad = 0, good = 0; const ok = (v, t) => { if (v) good += 1; else bad += 1; console.log(v ? '  ok' : 'FAIL', t); };
const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toLocaleDateString('sv-SE'); };
for (const c of (await rpc('count_list')).counts) await rpc('count_delete', { id: c.id });
await rpc('count_prefs', {});
const make = (title, n, category = 'personal', more = {}) => rpc('count_save', { plan: { title, category, date: day(n), ...more } });
await make('Christmas holidays', 12, 'school', { school_week: 6 }); await make('Trip to Lisbon', 40, 'travel', { place: 'Lisbon' }); await make('Physics test', 3, 'school', { school_week: 6 }); await make('Anna', 70, 'birthday', { born: '2009-05-02' }); await make('Ferry', 25, 'travel', { look: 'voyage' });
const b = await launch(), p = await (await b.newContext({ viewport: { width: 1360, height: 900 } })).newPage(), t = (id) => p.getByTestId(id);
p.on('pageerror', (e) => ok(false, `error in the page: ${e.message}`));
const kept = async () => (await rpc('count_list')).prefs.home.map((w) => `${w.kind}/${w.size}`).join(' ');
await p.goto(`${BASE}/#home`); await t('home-widget-next').waitFor(); await p.waitForTimeout(900);
ok(/Physics test/.test(await t('home-widget-next').innerText()), 'it shows the nearest event by itself');
await make('Dentist', 1); await p.evaluate(() => window.dispatchEvent(new Event('nexus:counts'))); await p.waitForTimeout(900);
ok(/Dentist/.test(await t('home-widget-next').innerText()), 'a nearer one takes its place at once');
await t('home-widget-next').hover(); await p.mouse.wheel(0, 120); await p.waitForTimeout(800);
ok(/Physics test/.test(await t('home-widget-next').innerText()), 'the wheel goes on to the one after it');
for (const [k, s] of [['ring', 'small'], ['ring', 'medium'], ['list', 'large']]) {
  await t('home-widgets-btn').click(); await t(`widget-kind-${k}`).click(); await t(`widget-size-${s}`).click(); await p.waitForTimeout(450);
  if (k === 'list') await p.screenshot({ path: 's43/widgets-gallery.png' });
  await t('widget-add-confirm').click(); await t('widget-gallery').waitFor({ state: 'detached' }); await p.waitForTimeout(500);
}
ok((await kept()) === 'next/medium ring/small ring/medium list/large', `added and kept (${await kept()})`);
await p.screenshot({ path: 's43/widgets.png' });
const rows = await t('home-widget-list').locator('strong').allInnerTexts();
ok(rows.join() === 'Dentist,Physics test,Christmas holidays,Ferry,Trip to Lisbon', `in their order (${rows.join()})`);
// Hold, then move it to the first place.
const small = p.locator('[data-kind="ring"][data-size="small"]'), first = t('home-widget-next');
const from = await small.boundingBox(), to = await first.boundingBox();
await p.mouse.move(from.x + 60, from.y + 60); await p.mouse.down(); await p.waitForTimeout(620);
ok(await p.locator('.hw[data-editing]').count() === 1 && await p.locator('.hw-lift').count() === 1, 'holding one lifts it, and all can be moved');
await p.mouse.move(to.x + 90, to.y + 70, { steps: 12 }); await p.waitForTimeout(400); await p.screenshot({ path: 's43/widgets-drag.png' }); await p.mouse.up(); await p.waitForTimeout(700);
ok((await kept()).startsWith('ring/small next/medium'), `moved to the first place (${await kept()})`);
ok(await p.locator('.hw-lift').count() === 0 && (await small.boundingBox()).x < 400, 'it lies where it was let go');
// The corner, and the minus.
const corner = await t('home-widget-next').getByTestId('widget-size').boundingBox();
await p.mouse.move(corner.x + 18, corner.y + 18); await p.mouse.down(); await p.mouse.move(corner.x + 40, corner.y + 130, { steps: 5 }); await p.mouse.up(); await p.waitForTimeout(700);
ok((await kept()).includes('next/large'), 'pulling the corner makes it large');
await p.screenshot({ path: 's43/widgets-edit.png' });
await p.locator('[data-kind="ring"][data-size="medium"] .hw-body').click({ position: { x: 90, y: 90 }, force: true }); await t('widget-pick').filter({ hasText: 'Trip to Lisbon' }).click(); await p.waitForTimeout(500);
ok(/Trip to Lisbon/.test(await p.locator('[data-kind="ring"][data-size="medium"]').innerText()), 'a tap chooses another countdown');
await small.getByTestId('widget-remove').click({ force: true }); await p.waitForTimeout(500);
await t('widget-done').click(); ok((await kept()) === 'next/large ring/medium list/large', `one taken away (${await kept()})`);
await p.locator('[data-kind="next"] .hw-body').focus(); await p.keyboard.press('Shift+F10').catch(() => undefined);
await p.reload(); await t('home-widget-next').waitFor(); await p.waitForTimeout(900); ok((await p.locator('.hw-tile').count()) === 3, 'still there the next time');
await p.locator('[data-kind="ring"] .hw-body').click(); await t('count-immersive').waitFor(); ok((await t('count-immersive').getAttribute('aria-label')) === 'Trip to Lisbon', 'a tap opens it large');
for (const [th, mode] of [['gold', 'light'], ['classic', 'light'], ['glassmorphism', 'dark']]) { await setTheme(th, mode); await p.goto(`${BASE}/?${th}#home`); await t('home-widget-next').waitFor(); await p.waitForTimeout(1200); await p.screenshot({ path: `s43/widgets-${th}.png` }); }
await p.setViewportSize({ width: 390, height: 800 }); await p.waitForTimeout(600); ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('.hw-tile')].every((e) => e.getBoundingClientRect().right <= innerWidth)), 'fits a phone'); await p.locator('.hw').scrollIntoViewIfNeeded(); await p.screenshot({ path: 's43/widgets-phone.png' });
await setTheme('nexus', 'dark'); await b.close(); console.log(`${good} ok, ${bad} failed`); process.exit(bad ? 1 : 0);
