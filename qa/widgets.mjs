// Home: its pages and widgets. The order it begins with, the button that puts everything in order, the gallery, moving and
// pulling to any size with the hand and with the keys, what each one can be told, its look, undo, and that all of it is kept.
import fs from 'fs';
import { launch, rpc, BASE, setTheme, soon } from './lib.mjs';
fs.mkdirSync('s43', { recursive: true });
let bad = 0, good = 0; const ok = (v, t) => { if (v) good += 1; else bad += 1; console.log(v ? '  ok' : 'FAIL', t); };
const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toLocaleDateString('sv-SE'); };
for (const c of (await rpc('count_list')).counts) await rpc('count_delete', { id: c.id });
const make = (title, n, category = 'personal', more = {}) => rpc('count_save', { plan: { title, category, date: day(n), ...more } });
await make('Christmas holidays', 12, 'school', { school_week: 6 }); await make('Trip to Lisbon', 40, 'travel', { place: 'Lisbon' }); await make('Physics test', 3, 'school', { school_week: 6 }); await make('Anna', 70, 'birthday', { born: '2009-05-02' }); await make('Ferry', 20, 'travel');
// How a version before kept it: six columns, together with NX COUNT.
await rpc('count_prefs', { home_placed: true, home: [{ id: 'o1', kind: 'next', size: 'medium', pick: null, x: 0, y: 0, w: 2, h: 8 }, { id: 'art', kind: 'art', size: 'medium', pick: null, x: 4, y: 0, w: 2, h: 28 }, { id: 'telemetry', kind: 'telemetry', size: 'medium', pick: null, x: 0, y: 8, w: 4, h: 20 }] });

const b = await launch(), p = await (await b.newContext({ viewport: { width: 1360, height: 1500 } })).newPage(), t = (id) => p.getByTestId(id);
p.on('pageerror', (e) => ok(false, `error in the page: ${e.message}`));
const still = (ms = 600) => p.waitForTimeout(ms);
const state = async () => (await rpc('home_get')).home, page = async () => { const h = await state(); return h?.pages.find((x) => x.id === h.at); }, items = async () => (await page())?.items ?? [], item = async (kind) => (await items()).find((i) => i.kind === kind);
/** Nothing may lie on anything else, or outside. */
const apart = () => p.evaluate(() => { const g = document.querySelector('.hw-grid').getBoundingClientRect(), r = [...document.querySelectorAll('.hw-tile[data-widget]')].map((e) => [e.dataset.kind, e.getBoundingClientRect()]); const out = []; r.forEach(([k, a], i) => { if (a.left < g.left - 2 || a.right > g.right + 2) out.push(`${k} outside`); r.slice(i + 1).forEach(([l, c]) => { if (a.left < c.right - 2 && c.left < a.right - 2 && a.top < c.bottom - 2 && c.top < a.bottom - 2) out.push(`${k} on ${l}`); }); }); return out.join(', '); });
const clear = () => soon(async () => !(await apart()));
const middle = async (l) => { await l.evaluate((e) => e.scrollIntoView({ block: 'center' })); await still(350); };
const top = () => p.evaluate(() => document.querySelector('.nx-main').scrollTo(0, 0));
const drag = async (from, to, wait = 0) => { await p.mouse.move(from.x, from.y); await p.mouse.down(); if (wait) await still(wait); await p.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 8 }); await p.mouse.move(to.x, to.y, { steps: 8 }); await still(420); await p.mouse.up(); await still(700); };

console.log('-- the Home of before');
await p.goto(`${BASE}/#home`); await t('home-widget-next').waitFor(); await still(900);
const fresh = await soon(async () => (await items()).length === 3); ok(fresh || process.env.AGAIN, 'the widgets of the version before are all there');
let w = await item('telemetry'); ok(w.x === 0 && w.w === 8, `in the same place, on twice as many columns (${w.x}, ${w.w})`); w = await item('art'); ok(w.x === 8 && w.w === 4, `the art stays at the right (${w.x}, ${w.w})`); ok(await clear(), `nothing on anything ${await apart()}`);
ok(await soon(async () => /Physics test/.test(await t('home-widget-next').innerText())), 'it shows the nearest event by itself');
await make('Dentist', 1); await p.evaluate(() => window.dispatchEvent(new Event('nexus:counts')));
ok(await soon(async () => /Dentist/.test(await t('home-widget-next').innerText())), 'a nearer one takes its place at once');
await t('home-widget-next').hover(); await p.mouse.wheel(0, 120);
ok(await soon(async () => /Physics test/.test(await t('home-widget-next').innerText())), 'the wheel goes on to the one after it');

console.log('-- a page to begin with, and everything in order');
await t('customize-dashboard-btn').click(); await t('widget-page').click(); await t('home-page-sheet').waitFor(); await t('begin-everyday').click(); await still(1800); await p.keyboard.press('Escape'); await t('widget-done').click(); await still(500);
ok((await items()).length === 10 && (await clear()), `the everyday page has its ten widgets ${await apart()}`);
const holes = () => p.evaluate(() => { const g = document.querySelector('.hw-grid').getBoundingClientRect(), r = [...document.querySelectorAll('.hw-tile[data-widget]')].map((e) => e.getBoundingClientRect()), end = Math.max(...r.map((q) => q.bottom)); let empty = 0, n = 0; for (let x = g.left + 20; x < g.right - 10; x += 26) for (let y = g.top + 10; y < end - 10; y += 26) { n += 1; if (!r.some((q) => x > q.left - 15 && x < q.right + 15 && y > q.top - 15 && y < q.bottom + 15)) empty += 1; } return empty / n; });
const before = await items();
// A mess first: everything on its own row.
{ const h = await state(), pg = h.pages.find((x) => x.id === h.at); let y = 0; pg.items = pg.items.map((i) => { const o = { ...i, x: 0, y }; y += i.h + 6; return o; }); await rpc('home_save', h); }
await p.reload(); await t('home-widget-clock').waitFor(); await still(900); ok((await holes()) > 0.2, `a mess, made on purpose (${((await holes()) * 100).toFixed(0)}% empty)`);
await t('home-organize-btn').click(); await still(1700);
ok(await soon(async () => (await holes()) < 0.03), `one press, and there is no hole left (${((await holes()) * 100).toFixed(1)}%)`); ok(await clear(), `nothing on anything ${await apart()}`); await p.screenshot({ path: 's43/home-organized.png' });
const best = JSON.stringify((await items()).map((i) => [i.id, i.x, i.y, i.w, i.h]));
await t('home-organize-btn').click(); await still(1500); ok(JSON.stringify((await items()).map((i) => [i.id, i.x, i.y, i.w, i.h])) === best, 'pressed again, it stays as it is');
for (const way of ['used', 'small', 'topic']) { await t(`home-way-${way}`).click(); await still(1500); ok((await soon(async () => (await page()).way === way)) && (await clear()) && (await soon(async () => (await holes()) < 0.06)), `the way “${way}”: in order, too (${((await holes()) * 100).toFixed(1)}% empty) ${await apart()}`); }
await t('home-way-best').click(); await still(1400);
for (let i = 0; i < 9 && (await t('home-undo').isEnabled()); i += 1) { await t('home-undo').click(); await still(140); }
ok(await soon(async () => (await holes()) > 0.2), 'undo goes back, step by step, to the mess'); await t('home-organize-btn').click(); await still(1500); if (await t('home-way-done').count()) await t('home-way-done').click(); await still(400);

console.log('-- the gallery');
await t('customize-dashboard-btn').click(); await t('widget-add').click(); await t('widget-gallery').waitFor();
ok((await p.locator('.hg-card').count()) >= 8, 'the widgets about time are shown, with their real look'); await p.screenshot({ path: 's43/home-gallery.png' });
await t('widget-find').fill('ring'); ok(await soon(async () => (await t('widget-kind-ring').count()) === 1), 'a word finds one'); await t('widget-kind-ring').getByTestId('widget-size-1').click(); await t('widget-kind-ring').getByTestId('widget-add-confirm').click(); await still(900);
ok(await soon(async () => (await item('ring'))?.w === 4), 'added in the size that was chosen'); ok(await clear(), `in a free place ${await apart()}`);
await t('widget-find').fill('living'); ok(await soon(async () => (await t('widget-kind-art').getAttribute('data-not')) === 'true'), 'a block that is there already cannot be added twice');
await t('widget-find').fill('note'); await still(300); await top(); await still(300);
const card = await t('widget-kind-note').locator('.hg-show').boundingBox(), grid = await p.locator('.hw-grid').boundingBox();
await drag({ x: card.x + 90, y: card.y + 60 }, { x: grid.x + 160, y: grid.y + 110 }); w = await item('note');
ok(w && w.x <= 1 && w.y <= 4, `pulled out of the gallery, it lies where it was let go (${w?.x}, ${w?.y})`); ok(await clear(), `and the others made room ${await apart()}`);
await p.keyboard.press('Escape'); ok(await soon(async () => (await t('widget-gallery').count()) === 0) && (await t('home-widgets').getAttribute('data-editing')) === 'true', 'Escape closes the gallery first, and the arranging goes on');
await t('widget-done').click(); await still(400);

console.log('-- in the hand');
await top(); const small = t('home-widget-clock'), clock0 = await item('clock'); await middle(small); const y0 = await p.locator('.hw').evaluate((e) => e.getBoundingClientRect().top), f = await small.boundingBox();
await p.mouse.move(f.x + 40, f.y + 60); await p.mouse.down(); await still(760);
const shaking = await p.evaluate(() => { const l = [...document.querySelectorAll('.hw-tile[data-widget]')]; return [l.length, l.filter((e) => getComputedStyle(e.querySelector('.hw-body')).animationName === 'hw-shake').length]; });
ok(shaking[1] === shaking[0] - 1, `holding one lifts it, and all the others shake, the blocks of NEXUS too (${shaking})`);
const y1 = await p.locator('.hw').evaluate((e) => e.getBoundingClientRect().top); ok(Math.abs(y1 - y0) < 60, `the page stays under the finger (${Math.round(y0)} ${Math.round(y1)})`);
const near = { x: f.x > 700 ? f.x - 330 : f.x + 330, y: Math.min(1300, f.y + 40) }; await p.mouse.move(near.x, near.y, { steps: 14 }); await still(500); ok((await p.locator('.hw-hole').count()) === 1, 'its next place is shown'); await p.screenshot({ path: 's43/home-drag.png' }); await p.mouse.up(); await still(900);
w = await item('clock'); ok(w.x !== clock0.x || w.y !== clock0.y, `moved (${clock0.x}, ${clock0.y} → ${w.x}, ${w.y})`); ok(await clear(), `the others made room ${await apart()}`);
const was = await item('clock'); await middle(t('home-widget-clock')); const c1 = await t('home-widget-clock').boundingBox(); await p.mouse.move(c1.x + 40, c1.y + 60); await p.mouse.down(); await p.mouse.move(c1.x + 420, c1.y + 160, { steps: 8 }); await still(300); await p.keyboard.press('Escape'); await p.mouse.up(); await still(500); w = await item('clock');
ok(w.x === was.x && w.y === was.y && (await t('home-widgets').getAttribute('data-editing')) === 'true', 'Escape in the middle of it puts it back');

console.log('-- any size');
const pullTo = async (kind, side, dx, dy) => { const l = t(`home-widget-${kind}`); await middle(l); const e = await l.locator(`.hw-edge[data-side="${side}"]`).boundingBox(); await p.mouse.move(e.x + e.width / 2, e.y + e.height / 2); await p.mouse.down(); await p.mouse.move(e.x + e.width / 2 + dx / 2, e.y + e.height / 2 + dy / 2, { steps: 6 }); await p.mouse.move(e.x + e.width / 2 + dx, e.y + e.height / 2 + dy, { steps: 6 }); await still(350); await p.mouse.up(); await still(700); };
let n0 = await item('note'); await pullTo('note', 'b', 0, 120); let n1 = await item('note'); ok(n1.h >= n0.h + 4 && n1.w === n0.w, `the lower edge makes it higher (${n0.h} → ${n1.h})`); ok(n1.own_h === n1.h, 'and that is its size from now on');
await pullTo('note', 'r', 170, 0); let n2 = await item('note'); ok(n2.w > n1.w && n2.h === n1.h, `the right edge makes it wider (${n1.w} → ${n2.w})`); ok(await clear(), `there was room, or it was made ${await apart()}`);
await pullTo('note', 'rb', -2000, -2000); n1 = await item('note'); ok(n1.w === 2 && n1.h === 5, `it does not get smaller than what can be read (${n1.w} × ${n1.h})`);
await pullTo('telemetry', 'b', 0, -600); 
// While it is pulled it follows the hand; let go, it comes back to what is in it.
const own = () => t('home-widget-telemetry').evaluate((e) => [e.querySelector('.hw-panel').firstElementChild.scrollHeight, e.getBoundingClientRect().height]); await soon(async () => { const [a, b] = await own(); return b >= a - 2; }); w = await own(); ok(w[1] >= w[0] - 2, `a block of NEXUS is never lower than what is in it (${w.map(Math.round)})`);
{ const l = t('home-widget-clock'); await middle(l); const s0 = await item('clock'), e = await t('home-widget-clock').getByTestId('widget-size').boundingBox(); await p.mouse.click(e.x + 20, e.y + 20); await still(700); const s1 = await item('clock'); ok(s1.w !== s0.w || s1.h !== s0.h, `a tap on the corner is the next size (${s0.w}×${s0.h} → ${s1.w}×${s1.h})`); }

console.log('-- with the keys');
const body = t('home-widget-clock').locator('.hw-body'); await body.focus(); const k0 = await item('clock'); await p.keyboard.press('ArrowDown'); await still(500); let k1 = await item('clock'); ok(k1.y !== k0.y || k1.x !== k0.x, `an arrow moves it (${k0.x},${k0.y} → ${k1.x},${k1.y})`);
await body.focus(); const k2 = await item('clock'); await p.keyboard.press('Shift+ArrowRight'); await still(500); k1 = await item('clock'); ok(k1.w === k2.w + 1 || k1.w === 8, `Shift with an arrow changes its size (${k2.w} → ${k1.w})`);
await p.keyboard.press('Control+z'); await still(400); ok((await item('clock')).w === k2.w, 'Ctrl+Z takes it back'); await p.keyboard.press('Control+y'); await still(400); ok((await item('clock')).w === k1.w, 'Ctrl+Y does it again');
await body.focus(); await p.keyboard.press('Delete'); await still(600); ok(!(await item('clock')), 'Delete takes it away'); await p.keyboard.press('Control+z'); ok(await soon(async () => Boolean(await item('clock'))), 'and Ctrl+Z brings it back');
ok((await p.locator('.hw > [aria-live="polite"]').count()) === 1, 'what happened is said for who does not see it');

console.log('-- what each one can be told');
// The open sheet may lie on the next widget: it is closed first, as a hand would do.
const options = async (kind) => { const shut = t('widget-inspector').getByRole('button', { name: 'Close' }); if (await shut.count()) { await shut.first().click(); await soon(async () => !(await t('widget-inspector').count())); } await middle(t(`home-widget-${kind}`)); await t(`home-widget-${kind}`).getByTestId('widget-edit').click({ force: true }); await t('widget-inspector').waitFor(); await still(300); };
await options('ring'); await t('widget-pick').filter({ hasText: 'Trip to Lisbon' }).click(); ok(await soon(async () => /Trip to Lisbon/.test(await t('home-widget-ring').innerText())), 'the ring counts to what was chosen');
await options('clock'); await t('clock-face-dial').click(); ok(await soon(async () => (await t('home-widget-clock').locator('.hx-dial').count()) === 1), 'the clock has hands'); await t('widget-zone').fill('tokyo'); await p.locator('.hs-seek ul button').first().click(); ok(await soon(async () => (await item('clock')).options.zone === 'Asia/Tokyo'), 'of another city');
await options('note'); await t('tint-sun').click(); ok(await soon(async () => { const i = await item('note'); return i.tint === 'sun' && i.skin === 'color'; }), 'the note is yellow'); await t('inspector-size-1').click(); ok(await soon(async () => (await item('note')).w === 4), 'and has the size of the panel');
await options('weather'); await t('weather-city').fill('Raven'); await t('weather-place').first().waitFor(); ok((await t('weather-place').count()) === 2, 'two cities with this name'); await t('weather-place').first().click();
ok(await soon(async () => /Ravenna[\s\S]*6°[\s\S]*Rain/.test(await t('home-widget-weather').innerText())), 'the weather of the city that was chosen'); const asked = await (await fetch('http://127.0.0.1:4198/seen')).json(); ok(/latitude=44\.41&longitude=12\.20/.test(asked.last) && !/name|key|user/.test(asked.last), `only its coordinates were sent (${asked.last.slice(0, 40)}…)`);
await options('weather'); await t('weather-city').fill('Broken'); await t('weather-place').click(); ok(await soon(async () => /did not answer/.test(await t('home-widget-weather').innerText())), 'and when the service says nonsense, the widget says so'); await options('weather'); await t('weather-city').fill('Raven'); await t('weather-place').first().click(); await still(500);
await t('widget-add').click(); await t('widget-find').fill('timetable'); await still(250); await t('widget-kind-timetable').getByTestId('widget-add-confirm').click(); await still(900);
{ let over = 0; ok(await soon(async () => { const [w, s] = [await t('home-widget-timetable').boundingBox(), await t('widget-gallery').boundingBox()]; over = Math.min(w.x + w.width, s.x + s.width) - Math.max(w.x, s.x); return over < w.width * 0.31; }), 'the gallery does not lie on what it has just brought', Math.round(over)); }
await options('timetable'); await t('timetable').waitFor();
await t('timetable-0-0').evaluate((e) => { const d = new DataTransfer(); d.setData('text/plain', 'Maths\tItalian\tLogistics\tEnglish\tMaths\nMaths\tHistory\tLogistics\tPhysics\tEnglish'); e.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); });
ok((await t('timetable-1-4').inputValue()) === 'English', 'a table copied from a spreadsheet goes in as a table'); await t('timetable-save').click(); ok(await soon(async () => /Maths|Italian|Logistics|English|History|Physics/.test(await t('home-widget-timetable').innerText())), 'the timetable shows the next lesson'); await p.screenshot({ path: 's43/home-edit.png' });
await p.keyboard.press('Escape'); await t('widget-done').click(); await still(500);

console.log('-- the right button of the mouse');
await middle(t('home-widget-focus')); await t('home-widget-focus').click({ button: 'right', position: { x: 12, y: 12 } }); await t('widget-menu').waitFor(); await t('menu-size-1').click(); ok(await soon(async () => (await item('focus')).w === 4), 'another size from the menu'); await still(600);
await t('home-widget-focus').click({ button: 'right', position: { x: 12, y: 12 } }); await t('menu-double').click(); ok(await soon(async () => (await items()).filter((i) => i.kind === 'focus').length === 2), 'doubled'); await middle(t('home-widget-focus').last()); await still(300); await t('home-widget-focus').last().click({ button: 'right', position: { x: 12, y: 12 } }); await t('menu-away').click(); ok(await soon(async () => (await items()).filter((i) => i.kind === 'focus').length === 1 && (await t('home-widget-focus').count()) === 1), 'and taken away again');

console.log('-- they work');
await middle(t('home-widget-focus')); await t('home-widget-focus').locator('.hx-ring').click(); ok(await soon(async () => /24:5\d/.test(await t('home-widget-focus').innerText())), 'the study timer runs'); await t('home-widget-focus').locator('.hx-ring').click(); const left = await t('home-widget-focus').locator('[data-k="t"]').innerText(); await still(1500); ok((await t('home-widget-focus').locator('[data-k="t"]').innerText()) === left, 'and stands still');
await middle(t('home-widget-note')); await t('home-note').fill('Ask about the trip'); await still(700); await t('home-organize-btn').click(); await still(1500); await t('home-undo').click(); await still(500); ok((await item('note')).options.text === 'Ask about the trip' && (await t('home-note').inputValue()) === 'Ask about the trip', 'undo is for the arrangement: what was written stays written');
await rpc('home_get'); await t('customize-dashboard-btn').click(); await t('widget-add').click(); await t('widget-find').fill('to do'); await still(250); await t('widget-kind-todo').getByTestId('widget-add-confirm').click(); await still(600); await p.keyboard.press('Escape'); await t('widget-done').click(); await still(400);
await middle(t('home-widget-todo')); await t('home-todo-add').fill('Maths ex. 5 tomorrow'); await p.keyboard.press('Enter'); await t('home-todo-add').fill('Bring the lab coat'); await p.keyboard.press('Enter');
ok(await soon(async () => { const l = (await item('todo'))?.options.items ?? []; return l.length === 2 && l[0].text === 'Maths ex. 5' && l[0].due === day(1); }), 'a day written in a line is understood'); await t('home-widget-todo').locator('[role="checkbox"]').first().click(); ok(await soon(async () => (await item('todo')).options.items.filter((x) => x.done).length === 1), 'and ticked');
await p.reload(); await t('home-widget-note').waitFor(); await still(900); ok((await t('home-note').inputValue()) === 'Ask about the trip' && /Maths ex\. 5/.test(await t('home-widget-todo').innerText()) && (await t('home-widget-clock').locator('.hx-dial').count()) === 1, 'all of it is there the next time');

console.log('-- more pages');
await t('customize-dashboard-btn').click(); await t('home-page-new').click(); await t('home-starts').waitFor(); await p.screenshot({ path: 's43/home-starts.png' }); await t('start-computer').click(); await still(1500); ok((await state()).pages.length === 2 && (await page()).name === 'This computer', 'a second page, about this computer'); ok(await clear(), `in order from the start ${await apart()}`);
await t('widget-page').click(); await t('page-name').fill('Machine room'); await t('back-deep').click(); await t('page-skin-clear').click(); await t('page-gap-airy').click(); await t('page-corners-round').click(); await still(700);
ok(await soon(async () => { const l = (await page()).look; return l.back === 'deep' && l.skin === 'clear' && l.gap === 'airy' && l.corners === 'round'; }) && (await p.locator('.hb[data-back="deep"]').count()) === 1, 'its own background, material, space and corners'); ok(await clear(), `still in order ${await apart()}`); await p.screenshot({ path: 's43/home-look.png' });
await t('back-picture-input').setInputFiles({ name: 'sea.png', mimeType: 'image/png', buffer: await p.screenshot({ clip: { x: 0, y: 0, width: 700, height: 420 } }) }); ok(await soon(async () => (await page()).look.photo?.name?.startsWith('home-') && (await p.locator('.hb img').evaluate((i) => i.complete && i.naturalWidth > 0).catch(() => false))), 'a picture of yours behind it');
await t('page-greeting').click(); await t('page-link').click(); await still(400); ok((await t('home-headline').count()) === 0 && (await p.locator('.home-intake').count()) === 0, 'the sentence and the bar can go'); await p.keyboard.press('Escape'); await t('widget-done').click(); await still(400);
ok(/Machine room/.test(await t('home-pages').innerText()), 'the pages are at the top, by name'); await t('home-pages').getByText('Home', { exact: true }).click(); ok(await soon(async () => (await t('home-widget-note').count()) === 1), 'back on the first one'); ok((await p.locator('.hb').count()) === 0 || (await soon(async () => (await p.locator('.hb').count()) === 0)), 'which has its own background');
await middle(t('home-widget-ring')); await t('home-widget-ring').click({ button: 'right', position: { x: 12, y: 12 } }); await p.getByRole('menuitem', { name: /Machine room/ }).click(); ok(await soon(async () => (await state()).pages[1].items.some((i) => i.kind === 'ring') && !(await item('ring'))), 'a widget moves to the other page');
await t('home-pages').getByText('Machine room').click(); await still(500); await t('customize-dashboard-btn').click(); await t('widget-page').click(); await t('page-delete').click(); await t('page-delete-sure').click(); ok(await soon(async () => (await state()).pages.length === 1), 'a page can be deleted, after it was asked'); await p.keyboard.press('Control+z'); ok(await soon(async () => (await state()).pages.length === 2), 'and brought back');
await p.keyboard.press('Escape'); await still(300); await soon(async () => { if (!(await t('widget-done').count())) return true; await t('widget-done').click({ timeout: 1000 }).catch(() => undefined); return false; }); // Escape can have ended it already

console.log('-- it keeps itself in order');
await t('home-pages').getByText('Home', { exact: true }).click(); await still(500); await t('customize-dashboard-btn').click(); await t('widget-page').click(); await t('page-tidy').click(); await still(1500); await p.keyboard.press('Escape'); await middle(t('home-widget-todo')); await t('home-widget-todo').getByTestId('widget-remove').click({ force: true }); await still(1700); ok((await soon(async () => (await holes()) < 0.05)) && (await clear()), `one gone, and the rest closes up (${((await holes()) * 100).toFixed(1)}% empty) ${await apart()}`); await t('widget-done').click(); await still(300);

console.log('-- themes, and a narrow page');
await t('home-widget-next').click(); await t('count-immersive').waitFor(); ok(true, 'a tap opens the countdown, large'); await p.keyboard.press('Escape');
for (const [th, mode] of [['gold', 'light'], ['classic', 'light'], ['glassmorphism', 'dark'], ['nexus', 'dark']]) { await setTheme(th, mode); await p.goto(`${BASE}/?${th}#home`); await t('home-widget-next').waitFor(); await still(1300); await p.screenshot({ path: `s43/home-${th}-${mode}.png` }); ok(await clear(), `${th} ${mode} ${await apart()}`); }
for (const [wd, ht] of [[390, 800], [820, 1100], [2400, 1300]]) { await p.setViewportSize({ width: wd, height: ht }); await still(1500); ok((await soon(async () => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))) && (await clear()), `${wd} wide: everything has its place ${await apart()}`); await p.screenshot({ path: `s43/home-${wd}.png` }); }
void before; await b.close(); console.log(`${good} ok, ${bad} failed`); process.exit(bad ? 1 : 0);
