// Widgets in Home: the nearest event by itself, add from the gallery, move, another size, take away, kept.
import fs from 'fs';
import { launch, rpc, BASE, setTheme, soon } from './lib.mjs';
fs.mkdirSync('s43', { recursive: true });
let bad = 0, good = 0; const ok = (v, t) => { if (v) good += 1; else bad += 1; console.log(v ? '  ok' : 'FAIL', t); };
const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toLocaleDateString('sv-SE'); };
for (const c of (await rpc('count_list')).counts) await rpc('count_delete', { id: c.id });
await rpc('count_prefs', {});
const make = (title, n, category = 'personal', more = {}) => rpc('count_save', { plan: { title, category, date: day(n), ...more } });
await make('Christmas holidays', 12, 'school', { school_week: 6 }); await make('Trip to Lisbon', 40, 'travel', { place: 'Lisbon' }); await make('Physics test', 3, 'school', { school_week: 6 }); await make('Anna', 70, 'birthday', { born: '2009-05-02' }); await make('Ferry', 25, 'travel', { look: 'voyage' });
const b = await launch(), p = await (await b.newContext({ viewport: { width: 1360, height: 1500 } })).newPage(), t = (id) => p.getByTestId(id);
p.on('pageerror', (e) => ok(false, `error in the page: ${e.message}`));
const PANEL = ['art', 'telemetry', 'downloads', 'vault', 'quick_launch', 'recent_files'], home = async () => (await rpc('count_list')).prefs.home;
const kept = async () => (await home()).filter((w) => !PANEL.includes(w.kind)).map((w) => `${w.kind}/${w.size}`).sort().join(' ');
const middle = async (l) => { await l.evaluate((e) => e.scrollIntoView({ block: 'center' })); await p.waitForTimeout(400); };
/** Nothing may lie on anything else, or outside. */
const apart = () => p.evaluate(() => { const g = document.querySelector('.hw-grid').getBoundingClientRect(), r = [...document.querySelectorAll('.hw-tile')].map((e) => [e.dataset.kind, e.getBoundingClientRect()]); const out = []; r.forEach(([k, a], i) => { if (a.left < g.left - 2 || a.right > g.right + 2) out.push(`${k} outside`); r.slice(i + 1).forEach(([l, b]) => { if (a.left < b.right - 3 && b.left < a.right - 3 && a.top < b.bottom - 3 && b.top < a.bottom - 3) out.push(`${k} on ${l}`); }); }); return out.join(', '); });
const drag = async (from, to, wait = 0) => { await p.mouse.move(from.x, from.y); await p.mouse.down(); if (wait) await p.waitForTimeout(wait); await p.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 8 }); await p.mouse.move(to.x, to.y, { steps: 8 }); await p.waitForTimeout(250); await p.mouse.up(); await p.waitForTimeout(700); };
await p.goto(`${BASE}/#home`); await t('home-widget-next').waitFor(); await p.waitForTimeout(900);
ok(await soon(async () => /Physics test/.test(await t('home-widget-next').innerText())), 'it shows the nearest event by itself');
await make('Dentist', 1); await p.evaluate(() => window.dispatchEvent(new Event('nexus:counts'))); await p.waitForTimeout(900);
ok(await soon(async () => /Dentist/.test(await t('home-widget-next').innerText())), 'a nearer one takes its place at once');
ok((await t('home-widget-list').count()) === 1 && !(await apart()), 'the first time it has company, and no hole beside it'); await p.screenshot({ path: 's43/widgets-first.png' });
await t('customize-dashboard-btn').click(); await t('home-widget-list').getByTestId('widget-remove').click({ force: true }); await p.waitForTimeout(400); await t('widget-done').click(); await p.waitForTimeout(500);
await t('home-widget-next').hover(); await p.mouse.wheel(0, 120); await p.waitForTimeout(800);
ok(await soon(async () => /Physics test/.test(await t('home-widget-next').innerText())), 'the wheel goes on to the one after it');
for (const [k, s] of [['ring', 'small'], ['ring', 'medium'], ['list', 'large']]) {
  await t('home-widgets-btn').click(); await t(`widget-kind-${k}`).click(); await t(`widget-size-${s}`).click(); await p.waitForTimeout(450);
  if (k === 'list') await p.screenshot({ path: 's43/widgets-gallery.png' });
  await t('widget-add-confirm').click(); await t('widget-gallery').waitFor({ state: 'detached' }); await p.waitForTimeout(500); await t('widget-done').click(); await p.waitForTimeout(400);
}
ok((await kept()) === 'list/large next/medium ring/medium ring/small', `added and kept (${await kept()})`);
await p.screenshot({ path: 's43/widgets.png' });
const rows = await t('home-widget-list').locator('strong').allInnerTexts();
ok(rows.join() === 'Dentist,Physics test,Christmas holidays,Ferry,Trip to Lisbon', `in their order (${rows.join()})`);
ok(!(await apart()), `everything has its own place ${await apart()}`);
// Hold: it is lifted, and everything on Home shakes.
const small = p.locator('[data-kind="ring"][data-size="small"]'), first = t('home-widget-next');
await p.evaluate(() => document.querySelector('.nx-main').scrollTo(0, 0)); await p.waitForTimeout(500);
const from = await small.boundingBox(), to = await first.boundingBox();
const top0 = await p.locator('.hw').evaluate((e) => e.getBoundingClientRect().top);
await p.mouse.move(from.x + 60, from.y + 60); await p.mouse.down(); await p.waitForTimeout(650);
const shaking = await p.evaluate(() => { const l = [...document.querySelectorAll('.hw-tile')]; return [l.length, l.filter((e) => getComputedStyle(e.querySelector('.hw-body')).animationName === 'hw-shake').length]; });
const top1 = await p.locator('.hw').evaluate((e) => e.getBoundingClientRect().top); ok(Math.abs(top1 - top0) < 1, `the page stays where it is under the finger (${Math.round(top0)} ${Math.round(top1)})`);
ok(shaking[0] === 10 && shaking[1] === 9, `holding one lifts it, and all the others shake, the blocks of NEXUS too (${shaking})`);
await p.mouse.move(to.x + 60, to.y + 60, { steps: 14 }); await p.waitForTimeout(500); await p.screenshot({ path: 's43/widgets-drag.png' }); await p.mouse.up(); await p.waitForTimeout(800);
let w = (await home()).find((x) => x.kind === 'ring' && x.size === 'small'); ok(w.x === 0 && w.y === 0, `moved to the first place (${w.x},${w.y})`); ok(!(await apart()), `the others made room ${await apart()}`);
// A block of NEXUS, too, and with space around it.
const perf = await t('home-widget-telemetry').boundingBox(), art = await t('home-widget-art').boundingBox(), end = await p.locator('.hw-grid').boundingBox();
await drag({ x: art.x + 40, y: art.y + 30 }, { x: perf.x + 60, y: perf.y + 60 });
w = (await home()).find((x) => x.kind === 'art'); ok(w.x === 0, `the art goes to the other side (${w.x},${w.y})`); ok(!(await apart()), `nothing lies on anything ${await apart()}`);
const before = (await home()).find((x) => x.kind === 'recent_files'), rec = await t('home-widget-recent_files').boundingBox(); await p.mouse.wheel(0, 2000); await p.waitForTimeout(400); const r2 = await t('home-widget-recent_files').boundingBox();
await drag({ x: r2.x + 200, y: r2.y + 30 }, { x: r2.x + 200, y: r2.y + 200 }); w = (await home()).find((x) => x.kind === 'recent_files'); ok(w.y > before.y + 4, `an empty space stays where you leave one (${before.y} → ${w.y})`);
await p.evaluate(() => document.querySelector('.nx-main').scrollTo(0, 0)); await p.waitForTimeout(300);
// Blocks of NEXUS: another width, away, and back from the gallery.
await t('home-widget-vault').getByTestId('widget-size').focus(); await p.keyboard.press('Enter'); await p.waitForTimeout(600); ok((await home()).find((x) => x.kind === 'vault').w !== 3, 'a block has other sizes, with the keyboard too'); ok(!(await apart()), `still apart ${await apart()}`);
await middle(t('home-widget-downloads')); await t('home-widget-downloads').getByTestId('widget-remove').click({ force: true }); await p.waitForTimeout(500); ok(!(await home()).some((x) => x.kind === 'downloads'), 'a block can be taken away');
await t('widget-add').click(); await t('widget-panel-downloads').click(); await p.waitForTimeout(800); ok((await home()).some((x) => x.kind === 'downloads') && !(await apart()), 'and comes back from the gallery');
// The corner, and the minus.
await middle(t('home-widget-next'));
const corner = await t('home-widget-next').getByTestId('widget-size').boundingBox();
await p.mouse.move(corner.x + 18, corner.y + 18); await p.mouse.down(); await p.mouse.move(corner.x + 40, corner.y + 130, { steps: 5 }); await p.mouse.up(); await p.waitForTimeout(700);
ok((await kept()).includes('next/large'), 'pulling the corner makes it large');
await p.screenshot({ path: 's43/widgets-edit.png' });
await middle(p.locator('[data-kind="ring"][data-size="medium"]')); await p.locator('[data-kind="ring"][data-size="medium"] .hw-body').click({ position: { x: 90, y: 90 }, force: true }); await t('widget-pick').filter({ hasText: 'Trip to Lisbon' }).click(); await p.waitForTimeout(500);
ok(await soon(async () => /Trip to Lisbon/.test(await p.locator('[data-kind="ring"][data-size="medium"]').innerText())), 'a tap chooses another countdown');
await middle(small); await small.getByTestId('widget-remove').click({ force: true }); await p.waitForTimeout(500);
await t('widget-done').click(); ok((await kept()) === 'list/large next/large ring/medium', `one taken away (${await kept()})`);

await p.reload(); await t('home-widget-next').waitFor(); await p.waitForTimeout(900); ok(await soon(async () => (await p.locator('.hw-tile').count()) === 9), 'still there the next time');
await middle(p.locator('[data-kind="ring"]')); await p.locator('[data-kind="ring"] .hw-body').click(); await t('count-immersive').waitFor(); ok((await t('count-immersive').getAttribute('aria-label')) === 'Trip to Lisbon', 'a tap opens it large');
for (const [th, mode] of [['gold', 'light'], ['classic', 'light'], ['glassmorphism', 'dark']]) { await setTheme(th, mode); await p.goto(`${BASE}/?${th}#home`); await t('home-widget-next').waitFor(); await p.waitForTimeout(1200); await p.screenshot({ path: `s43/widgets-${th}.png` }); }
await p.setViewportSize({ width: 390, height: 800 }); await p.waitForTimeout(1500); for (let i = 0; i < 16 && (await apart()); i += 1) await p.waitForTimeout(500); ok(await soon(async () => await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('.hw-tile')].every((e) => e.getBoundingClientRect().right <= innerWidth))), 'fits a phone'); ok(!(await apart()), `apart on a phone ${await apart()}`); await p.locator('.hw').scrollIntoViewIfNeeded(); await p.screenshot({ path: 's43/widgets-phone.png' });
await setTheme('nexus', 'dark'); await b.close(); console.log(`${good} ok, ${bad} failed`); process.exit(bad ? 1 : 0);
