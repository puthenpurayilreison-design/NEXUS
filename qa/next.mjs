// What to do next with a file, the search that understands, the sea details and the small answers.
import fs from 'fs';
import { launch, rpc, setTheme, BASE, soon } from './lib.mjs';
import { execSync } from 'child_process';
fs.mkdirSync('s44', { recursive: true });
let bad = 0, good = 0; const ok = (v, t) => { if (v) good += 1; else bad += 1; console.log(v ? '  ok' : 'FAIL', t); };
for (const c of (await rpc('count_list')).counts) await rpc('count_delete', { id: c.id });
execSync('ffmpeg -y -loglevel error -f lavfi -i testsrc2=s=900x600 -frames:v 1 s44/a.png -f lavfi -i testsrc2=s=1280x720:r=30:d=14 -f lavfi -i sine=d=14 -map 1:v -map 2:a -c:v libx264 -preset ultrafast s44/film.mp4');
const b = await launch(), c = await b.newContext({ viewport: { width: 1280, height: 860 } }); await c.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE });
const p = await c.newPage(), t = (id) => p.getByTestId(id);
p.on('pageerror', (e) => ok(false, `error in the page: ${e.message}`));
await p.goto(`${BASE}/#home`); await t('home-intake').waitFor(); await p.waitForTimeout(1200);
const ask = async (text) => { if (!(await t('global-search-input').count())) await p.keyboard.press('Control+k'); await t('global-search-input').fill(text); await p.waitForTimeout(450); };
const clip = () => p.evaluate(() => navigator.clipboard.readText());

// --- the search
await ask('20% of 50'); ok((await t('spotlight-sum').innerText()).startsWith('10'), 'a sum'); await p.screenshot({ path: 's44/search-sum.png' });
await p.keyboard.press('Enter'); await p.waitForTimeout(300); ok((await clip()) === '10', 'Enter copies the result');
await ask('10 km in miles'); ok(/6\.2137 mi/.test(await t('spotlight-measure').innerText()), 'a measure');
await ask('converer'); ok((await t('spotlight-page-converter').count()) === 1, 'a slip of the finger'); await ask('pulizia'); ok((await t('spotlight-page-cleaner').count()) === 1, 'another name, in Italian');
await ask('2026-12-25'); ok(!(await t('spotlight-sum').count()), 'a date is not a sum');
await ask('zzqqxx'); ok((await t('spotlight-qr').count()) === 1, 'any text can be a QR code'); await t('spotlight-qr').click(); ok(await soon(() => p.locator('textarea, input').evaluateAll((l) => l.some((e) => e.value === 'zzqqxx'))), 'and it is there already'); await p.screenshot({ path: 's44/qr.png' });
await ask('nuova password'); await t('spotlight-password').click(); await p.waitForTimeout(700); ok((await clip()).length === 20, 'a password, made and copied');
const year = new Date().getFullYear() + 1; await ask(`verifica di storia 14/3/${year} 8:00`); ok(/days to go/.test(await t('spotlight-count-new').innerText()), 'a sentence is a countdown'); await p.screenshot({ path: 's44/search-count.png' });
await t('spotlight-count-new').click(); await t('count-immersive').waitFor(); const made = (await rpc('count_list')).counts; ok(made.length === 1 && made[0].category === 'school' && made[0].time === '08:00', `made and opened (${made[0]?.title})`); await p.keyboard.press('Escape'); await p.waitForTimeout(500);
await ask(''); ok(/Lately/.test(await p.locator('#spotlight-list').innerText()), 'what was used lately comes first'); await p.keyboard.press('Escape'); await p.waitForTimeout(400);

// --- a finished file goes on
await p.evaluate(() => { location.hash = 'converter'; }); await t('converter-dropzone-input').waitFor({ state: 'attached' });
const page = async (f, to) => { await t('converter-dropzone-input').setInputFiles(f); await p.waitForFunction(() => /^Convert/.test(document.querySelector('[data-testid="converter-start-btn"]')?.textContent ?? '')); await t('converter-target-select').click(); await t(`format-${to}`).click(); await t('converter-start-btn').click(); };
await page('s44/film.mp4', 'webm'); await p.waitForFunction(() => { const r = document.querySelector('[data-testid="conversion-job"] [role="progressbar"]'); return r && Number(r.getAttribute('aria-valuenow')) > 6; }, null, { timeout: 60000 }); ok((await p.locator('[data-testid="conversion-job"] .sea-round').count()) > 0, 'a boat goes round while it works'); await p.locator('[data-testid="conversion-job"]').first().scrollIntoViewIfNeeded(); await p.screenshot({ path: 's44/working.png' });
await t('conversion-job').first().getByRole('button', { name: /^Stop/ }).click(); await p.waitForTimeout(600);
await page('s44/a.png', 'jpg'); await t('next-steps').waitFor({ timeout: 30000 }); ok(await p.locator('.sea-flag').waitFor({ timeout: 3000 }).then(() => true, () => false), 'a flag where it landed'); await t('moment').waitFor({ timeout: 6000 }); ok(/JPG/.test(await t('moment').innerText()), 'and a moment to look at'); await p.waitForTimeout(1300); await p.screenshot({ path: 's44/moment.png' }); await t('moment').waitFor({ state: 'detached', timeout: 9000 }); ok(true, 'which goes away by itself'); await t('next-steps').scrollIntoViewIfNeeded(); await p.waitForTimeout(500); await p.screenshot({ path: 's44/done.png' });
ok((await t('next-steps').count()) === 1 && /Remove the background/.test(await t('next-steps').innerText()), 'what comes next is offered once');
await t('next-pdf').click(); await p.waitForTimeout(2500); ok(await soon(async () => /#images-pdf/.test(p.url()) && (await p.locator('.pd-view:not([hidden]) img').count()) > 0), 'to PDF Studio, with the file in it'); await p.screenshot({ path: 's44/pdf.png' });
await p.evaluate(() => { location.hash = 'converter'; }); await t('conversion-job').first().waitFor(); await p.waitForTimeout(500); const menu = p.locator('[data-testid="conversion-job"]', { hasText: /\ba( ?\(?\d+\)?)?\.(jpg|png)/ }).first(); await menu.locator('[aria-haspopup="menu"]').click(); await p.waitForTimeout(300); await p.screenshot({ path: 's44/menu.png' }); await p.keyboard.press('Escape');

// --- from Home to every tool that takes a file
const home = async (f, id) => { await p.evaluate(() => { location.hash = 'home'; }); await t('home-intake').waitFor(); await p.waitForTimeout(700); await p.locator('[data-testid="home-intake"] input[type=file]').setInputFiles(f); await p.locator(`[data-testid^="home-intake-${id}-"]`).first().click(); await p.waitForTimeout(1600); };
await home('s44/film.mp4', 'converter'); ok(await soon(async () => /mp3/i.test(await t('converter-target-select').innerText())), 'a film: take out the sound'); await p.getByRole('button', { name: /^Remove (film|all)/ }).first().click();
await home('s44/a.png', 'imgworkshop'); ok(await soon(async () => (await p.locator('.iw-view:not([hidden]) img, .iw-view:not([hidden]) canvas').count()) > 0), 'a picture: to the background remover');
await p.evaluate(() => { location.hash = 'settings'; }); await t('settings-sea').waitFor(); await t('settings-sea').locator('xpath=..').click(); await p.waitForTimeout(200); ok(await soon(async () => (await p.evaluate(() => document.documentElement.dataset.sea)) === 'off'), 'the sea can be turned off'); await t('settings-sea').locator('xpath=..').click();

// --- the day has come, and the living map
await t('settings-moments-big').click(); await t('moment-big').waitFor(); await p.waitForTimeout(2600); await p.screenshot({ path: 's44/fireworks.png' }); await p.keyboard.press('Escape'); await t('moment-big').waitFor({ state: 'detached' }); ok(true, 'fireworks, and Esc ends them');
const nearly = new Date(Date.now() + 7000); if (nearly.getMinutes() === new Date().getMinutes()) await p.waitForTimeout((60 - nearly.getSeconds()) * 1000);
const at = new Date(Date.now() + 65_000); at.setSeconds(0, 0); await rpc('count_save', { plan: { title: 'Break', category: 'personal', date: at.toLocaleDateString('sv-SE'), time: at.toTimeString().slice(0, 5) } }); await p.evaluate(() => window.dispatchEvent(new Event('nexus:counts'))); await t('moment-big').waitFor({ timeout: 90_000 }); ok(/Break/.test(await t('moment-big').innerText()), 'a real countdown that arrives fills the window'); await p.keyboard.press('Escape');
await p.evaluate(() => { location.hash = 'analyzer'; }); await t('analyzer-tab-live').click(); await t('analyzer-live').waitFor(); await p.waitForTimeout(2500); ok(await p.locator('.pc-live-map canvas').evaluate((c) => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 400) if (d[i] > 40) n += 1; return n > 200; }), 'the map of the computer is drawn');

// --- nothing moves for who does not want it
const q = await (await b.newContext({ viewport: { width: 390, height: 800 } })).newPage(); await setTheme('nexus', 'dark', { reduced_motion: true }); await q.goto(`${BASE}/#converter`); await q.getByTestId('next-steps').waitFor(); await q.waitForTimeout(700); ok(await q.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'fits a phone'); await q.getByTestId('next-steps').scrollIntoViewIfNeeded(); await q.screenshot({ path: 's44/phone.png' });
ok(await q.evaluate(() => [...document.querySelectorAll('.nx-next-do, .sea-needle')].every((e) => ['none', ''].includes(getComputedStyle(e).animationName) || parseFloat(getComputedStyle(e).animationDuration) < 0.01)), 'and stands still when asked');
await setTheme('nexus', 'dark', { reduced_motion: false }); await b.close(); console.log(`${good} ok, ${bad} failed`); process.exit(bad ? 1 : 0);
