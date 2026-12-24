// NX COUNT through the real engine: adds every kind by hand, finds a film (qa/mock_tmdb.mjs in the
// place of TMDB), changes, copies, pins, orders, searches, deletes; the clock, the moment itself with
// its confetti, reminders, the large view, restart. Pictures go to s43/count-*.png.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { launch, rpc, BASE, setTheme, soon } from './lib.mjs';
import { KEY, png } from './mock_tmdb.mjs';
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ok', m); };
fs.mkdirSync('s43', { recursive: true });
for (const c of (await rpc('count_list')).counts) await rpc('count_delete', { id: c.id });
await rpc('count_prefs', {});
await setTheme('nexus', 'dark');
const day = (plus) => { const d = new Date(); d.setDate(d.getDate() + plus); return d.toLocaleDateString('sv-SE'); };
const list = async () => (await rpc('count_list')).counts;
const b = await launch();
try {
  const p = await (await b.newContext({ viewport: { width: 1440, height: 900 } })).newPage(), t = (id) => p.getByTestId(id);
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('console', (m) => m.type() === 'error' && !/404|Failed to load/.test(m.text()) && errors.push(m.text()));
  await p.goto(`${BASE}/#count`);
  await t('count-empty').waitFor();
  await p.waitForTimeout(900);
  await p.screenshot({ path: 's43/count-empty.png' });
  ok((await p.locator('.nc-first .nc-card').count()) === 7, 'nothing is there before the user writes it');

  const add = async (kind, title, date, more) => {
    await t('count-add').click();
    await t('count-editor').waitFor();
    await t(`count-kind-${kind}`).click();
    await t('count-title').fill(title);
    await t('count-date').fill(date);
    await more?.();
    await t('count-save').click();
    await t('count-editor').waitFor({ state: 'detached', timeout: 8000 });
  };
  await add('birthday', 'Sofia', '1998-06-21', () => t('count-age').check());
  let s = (await list())[0];
  ok(s.repeat === 'yearly' && s.turns === Number(s.target_date.slice(0, 4)) - 1998, `age reckoned from the year: ${s.turns}`);
  await add('travel', 'Lisbon', day(23), async () => {
    await t('count-place').fill('Portugal');
    await t('count-time').fill('07:40');
    await t('count-add-stop').click();
    await p.getByLabel('Date 1', { exact: true }).fill(day(30));
  });
  await add('anniversary', 'Our first day', '2019-09-14');
  await add('personal', 'Driving exam', day(5), () => t('count-time').fill('10:30'));
  await add('custom', 'Concert under the stars', day(64));
  ok((await list()).length === 5, 'five kinds by hand');
  ok((await list()).find((c) => c.title === 'Lisbon').stops[0].title === 'Return', 'the way back is kept');

  // ---- what cannot be ----
  await t('count-add').click();
  await t('count-title').fill('   ');
  await t('count-date').fill(day(3));
  await t('count-save').click();
  await p.waitForTimeout(500);
  ok(await soon(async () => await t('count-editor').isVisible()), 'a name of blanks is refused, the form stays');
  await p.getByRole('button', { name: 'Cancel' }).click();

  // ---- one line ----
  await t('count-search').fill('Esame di prova tra 9 giorni alle 8:15');
  await t('count-wish').waitFor();
  ok((await t('count-wish').innerText()).includes('08:15'), 'a line with a date is understood');
  await p.waitForTimeout(350);
  await p.screenshot({ path: 's43/count-wish.png' });
  await t('count-search').press('Enter');
  await p.waitForTimeout(700);
  s = (await list()).find((c) => c.title === 'Esame di prova');
  ok(s?.date === day(9) && s.time === '08:15' && (await t('count-search').inputValue()) === '', 'Enter adds it');
  await rpc('count_delete', { id: s.id });
  await p.locator('.nc-body').click({ position: { x: 5, y: 5 } });
  await p.keyboard.press('n');
  await t('count-editor').waitFor();
  await p.keyboard.press('Escape');
  await t('count-editor').waitFor({ state: 'detached' });
  await p.keyboard.press('/');
  ok(await t('count-search').evaluate((e) => e === document.activeElement), 'N makes a new one, / searches');
  // Home and Ctrl+K
  await p.goto(`${BASE}/#home`);
  await t('home-widget-next').waitFor();
  await p.waitForTimeout(900);
  await p.screenshot({ path: 's43/count-home.png' });
  await p.keyboard.press('Control+k');
  await t('global-search-input').fill('lisb');
  await p.getByRole('option', { name: /Lisbon/ }).click();
  await t('count-immersive').waitFor();
  ok((await t('count-immersive').getAttribute('aria-label')) === 'Lisbon', 'found with Ctrl+K and opened large');
  await p.keyboard.press('Escape');
  await t('count-immersive').waitFor({ state: 'detached' });
  await p.locator('[data-nav-item][data-module-id="home"]').click();
  await t('home-widget-next').click();
  await t('count-immersive').waitFor();
  ok(true, 'the next one in Home opens it');
  await p.keyboard.press('Escape');
  await t('count-immersive').waitFor({ state: 'detached' });

  // ---- school ----
  const now = new Date();
  await t('count-add').click();
  await t('count-kind-school').click();
  const dates = t('count-school-date');
  if (now.toLocaleDateString('sv-SE') < '2027-06-05') {
    await dates.last().click();
    ok((await t('count-title').inputValue()) === 'Summer holidays' && (await t('count-date').inputValue()) === '2027-06-06', 'the days of the school year are ready to choose');
  } else ok((await dates.count()) === 0, 'dates that are past are not offered');
  await p.waitForTimeout(500);
  await p.screenshot({ path: 's43/count-school-editor.png' });
  await t('count-school-day').first().click();
  await t('count-time').fill('10:55');
  await t('count-save').click();
  await t('count-editor').waitFor({ state: 'detached' });
  s = (await list()).find((c) => c.title === 'Next break');
  ok(s.repeat === 'week6' && new Date(s.target_ms).getDay() !== 0 && s.target_ms - Date.now() < 3 * 864e5, 'the next break comes every day of school');
  await rpc('count_delete', { id: s.id });
  await rpc('count_save', { plan: { title: 'Holidays', category: 'school', date: day(40), school_week: 6 } });
  await rpc('count_save', { plan: { title: 'The island', category: 'custom', date: day(70), look: 'voyage' } });

  // ---- films ----
  if ((await rpc('count_list')).movies) await rpc('count_movie_key', { key: '' });
  await p.goto(`${BASE}/?again#count`);
  await t('count-add').click();
  await t('count-kind-movie').click();
  await t('count-tmdb-setup').click();
  await t('count-tmdb-key').fill('00000000000000000000000000000000');
  await t('count-tmdb').getByRole('button', { name: 'Save' }).click();
  await t('count-tmdb').getByText('does not accept').waitFor();
  ok(true, 'a wrong key is told');
  await t('count-tmdb-key').fill(KEY);
  await t('count-tmdb').getByRole('button', { name: 'Save' }).click();
  await t('count-film-search').waitFor();
  await t('count-tmdb').waitFor({ state: 'detached' });
  ok(!JSON.stringify(await rpc('count_list')).includes(KEY) && !(await p.content()).includes(KEY), 'the key never comes back to the page');
  await t('count-films-coming').waitFor(); ok((await t('count-films-coming').locator('li').count()) === 1, 'films that come out next, without the old ones');
  await t('count-film-search').fill('lighthouse');
  await t('count-film-results').waitFor();
  ok((await t('count-film-results').locator('li').count()) === 3, 'two films with the same name and one without a date');
  await p.waitForTimeout(400);
  await p.screenshot({ path: 's43/count-film-search.png' });
  await t('count-film-results').locator('button').first().click();
  await p.waitForFunction(() => document.querySelector('[data-testid="count-title"]').value === 'The Last Lighthouse');
  ok((await t('count-date').inputValue()).endsWith('-05-14'), 'a date still to come is filled in');
  await p.waitForTimeout(500);
  await p.screenshot({ path: 's43/count-editor.png' });
  await t('count-film-search').fill('too many');
  await p.getByText('asks to wait 7 seconds').waitFor();
  await t('count-film-search').fill('broken');
  await p.getByText('cannot be read').waitFor();
  await t('count-film-search').fill('zzzz');
  await p.getByText('No film with this title').waitFor();
  ok(true, 'too many questions, nonsense and nothing found are told');
  await t('count-save').click();
  await t('count-editor').waitFor({ state: 'detached' });
  const film = (await list()).find((c) => c.film);
  ok(film.film.poster?.startsWith('tmdb-p-') && film.film.backdrop?.startsWith('tmdb-b-') && film.film.director === 'Ada Marsh', 'poster, wide picture and director are kept here');
  await add('movie', 'Film night, no poster', day(12));

  // ---- own picture ----
  await p.locator('[data-testid="count-card"]', { hasText: 'Concert' }).hover();
  await p.getByRole('button', { name: 'More for Concert under the stars' }).click();
  await p.getByRole('menuitem', { name: 'Edit' }).click();
  await t('count-picture-input').setInputFiles({ name: 'mare.png', mimeType: 'image/png', buffer: png(1200, 700, (x, y) => (y < 0.55 ? [240 - y * 150, 170 - y * 60, 150 + y * 60] : [20 + y * 40, 70 + x * 20, 110])) });
  await p.locator('.nc-own img').waitFor();
  await t('count-picture-input').setInputFiles({ name: 'no.png', mimeType: 'image/png', buffer: Buffer.from('not a picture') });
  await p.waitForTimeout(700);
  await t('count-save').click();
  await t('count-editor').waitFor({ state: 'detached' });
  ok((await list()).find((c) => c.title.startsWith('Concert')).image?.startsWith('own-'), 'own picture, and a broken one changes nothing');
  await p.waitForTimeout(900);
  await p.screenshot({ path: 's43/count-cards.png' });

  // ---- the clock ----
  const lead = p.locator('.nc-card[data-lead]');
  const secs = () => lead.locator('[data-k="s"]').evaluate((e) => e.textContent);
  const a = await secs();
  await p.waitForTimeout(1100);
  ok((await secs()) !== a, 'the seconds go');
  const shownNow = await lead.evaluate((e) => { const q = (k) => Number(e.querySelector(`[data-k="${k}"]`).textContent); return { left: ((q('d') * 24 + q('h')) * 60 + q('m')) * 60 + q('s'), now: Date.now() }; });
  const first = (await list()).sort((x, y) => x.target_ms - y.target_ms)[0];
  ok(Math.abs(shownNow.left - (first.target_ms - shownNow.now) / 1000) <= 1.1, 'and are right to the second');
  await p.evaluate(() => { let r = 0; new MutationObserver((m) => { r += m.filter((x) => x.type === 'childList' && !x.target.closest('.nc-clock')).length; window.__r = r; }).observe(document.querySelector('.nc'), { childList: true, subtree: true }); window.__r = 0; });
  await p.waitForTimeout(3000);
  ok(await soon(async () => (await p.evaluate(() => window.__r)) === 0), 'a second does not draw the page again');

  // ---- order, pin, copy, search, filter, list ----
  const menu = async (name, item) => { await p.locator('[data-testid="count-card"]', { hasText: name }).first().hover(); await p.getByRole('button', { name: `More for ${name}`, exact: true }).click(); await p.getByRole('menuitem', { name: item }).click(); await p.waitForTimeout(450); };
  const names = () => p.locator('[data-testid="count-card"] h3').allInnerTexts();
  await menu('Our first day', 'Pin to the top');
  ok((await names())[0] === 'Our first day', 'pinned first');
  await menu('Our first day', 'Unpin');
  const was = await names();
  await menu(was[2], 'Move earlier');
  ok((await names())[1] === was[2] && (await rpc('count_list')).prefs.sort === 'own', 'own order');
  await p.locator('[data-testid="count-card"] .nc-hit').nth(4).dragTo(p.locator('[data-testid="count-card"] .nc-hit').nth(2));
  await p.waitForTimeout(600);
  ok((await names())[2] === was[4], 'moved with the mouse');
  await menu('Driving exam', 'Duplicate');
  ok(await soon(async () => (await names()).includes('Driving exam (copy)')), 'duplicated', JSON.stringify(await names()));
  await menu('Driving exam (copy)', 'Delete');
  await t('count-delete-yes').click();
  ok(await soon(async () => !(await names()).includes('Driving exam (copy)')), 'deleted after a question');
  await t('count-search').fill('portu');
  ok((await names()).join() === 'Lisbon', 'found by the place');
  await t('count-search').fill('');
  await p.getByRole('group', { name: 'Kinds' }).getByRole('button', { name: 'Movie' }).click();
  ok((await names()).length === 2, 'only the films');
  await p.getByRole('group', { name: 'Kinds' }).getByRole('button', { name: 'All' }).click();
  await t('count-view').click();
  await t('count-row').first().waitFor();
  await p.waitForTimeout(500);
  await p.screenshot({ path: 's43/count-list.png' });
  await t('count-view').click();

  // ---- large ----
  for (const [name, file] of [['The Last Lighthouse', 'film'], ['Lisbon', 'travel'], ['Sofia', 'birthday'], ['Our first day', 'anniversary'], ['Driving exam', 'personal']]) {
    await p.getByRole('button', { name: `Open ${name}`, exact: true }).click();
    await t('count-immersive').waitFor();
    await p.waitForTimeout(700);
    await p.screenshot({ path: `s43/count-large-${file}.png` });
    await p.keyboard.press('Escape');
    await t('count-immersive').waitFor({ state: 'detached' });
  }
  ok(true, 'the large view opens and closes');

  // ---- the moment ----
  const nearly = new Date(Date.now() + 130_000), base = { category: 'personal', repeat: 'none', note: '', place: '', stops: [], look: '', reminders: [] };
  nearly.setSeconds(0, 0);
  await rpc('count_save', { plan: { ...base, title: 'Launch', date: nearly.toLocaleDateString('sv-SE'), time: nearly.toTimeString().slice(0, 5), reminders: [0] } });
  await p.reload();
  await p.getByRole('button', { name: 'Open Launch', exact: true }).click();
  await p.waitForTimeout(500);
  await p.screenshot({ path: 's43/count-last-minute.png' });
  await p.waitForFunction(() => document.querySelector('.nc-full .nc-clock').dataset.state === 'now', null, { timeout: 140_000 });
  ok(Math.abs(Date.now() - nearly.getTime()) < 1500, 'zero comes on the second');
  await p.waitForTimeout(900);
  await p.screenshot({ path: 's43/count-now.png' });
  const drawn = () => p.locator('.nc-full > canvas').evaluate((c) => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let k = 0; for (let i = 3; i < d.length; i += 40) k += d[i] > 0; return k; });
  ok((await drawn()) > 20, 'confetti');
  await p.waitForTimeout(6500);
  ok((await drawn()) === 0, 'only for a moment');
  await p.waitForTimeout(12_000);
  const told = (await rpc('notifications_list')).filter((x) => x.title === 'Launch');
  ok(told.length === 1 && told[0].message === 'It is now', 'the reminder is told once');
  await p.keyboard.press('Escape');

  // ---- without motion ----
  await setTheme('nexus', 'dark', { reduced_motion: true });
  await p.reload();
  await p.waitForFunction(() => document.documentElement.dataset.userMotionOff === 'true');
  await t('count-card').first().waitFor();
  ok((await p.evaluate(() => document.getAnimations().filter((x) => x.playState === 'running' && x.effect.target?.closest?.('.nc-scene')).length)) === 0, 'nothing moves with motion off');
  await setTheme('nexus', 'dark', { reduced_motion: false });

  // ---- every theme, small windows ----
  for (const [id, mode] of [['nexus', 'light'], ['glassmorphism', 'dark'], ['glassmorphism', 'light'], ['gold', 'dark'], ['gold', 'light'], ['classic', 'dark'], ['classic', 'light']]) {
    await setTheme(id, mode);
    await p.reload();
    await t('count-card').first().waitFor();
    await p.waitForTimeout(900);
    await p.screenshot({ path: `s43/count-${id}-${mode}.png` });
    if (id === 'gold') ok((await p.evaluate(() => [...document.querySelectorAll('.nc *')].filter((e) => getComputedStyle(e).backdropFilter !== 'none').length)) === 0, `no blur behind in Gold ${mode}`);
  }
  await setTheme('nexus', 'dark');
  for (const w of [1024, 768, 390]) {
    await p.setViewportSize({ width: w, height: 844 });
    await p.reload();
    await t('count-card').first().waitFor();
    await p.waitForTimeout(700);
    await p.screenshot({ path: `s43/count-w${w}.png` });
    ok((await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0, `nothing sticks out at ${w}`);
  }
  await p.getByRole('button', { name: 'Open Lisbon', exact: true }).click();
  await p.waitForTimeout(600);
  await p.screenshot({ path: 's43/count-large-390.png' });
  await p.keyboard.press('Escape');
  await t('count-add').click();
  await p.waitForTimeout(500);
  await p.screenshot({ path: 's43/count-editor-390.png' });
  ok(errors.length === 0, `no errors on the page: ${errors.join(' | ')}`);
} catch (e) {
  await b.contexts()[0]?.pages()[0]?.screenshot({ path: 's43/count-failed.png' }).catch(() => undefined);
  throw e;
} finally {
  await b.close();
}
console.log(`count: ${n} ok, 0 failed`);
