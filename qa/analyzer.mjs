// PC Analyzer and the graphics tile of Home with a laptop that has two cards (made-up readings).
import fs from 'fs';
import { launch, setTheme, rpc, BASE, soon } from './lib.mjs'; import { fake } from './fakepc.mjs';
let ok = 0; let bad = 0; const is = (c, m, x = '') => { if (c) ok += 1; else bad += 1; console.log(c ? '  ok  ' : '  FAIL', m, x); };
fs.mkdirSync('analyzer', { recursive: true }); await rpc('settings_reset'); await setTheme('glassmorphism', process.argv[2] ?? 'light'); const b = await launch();
const p = await (await b.newContext({ viewport: { width: 1600, height: 900 } })).newPage(); const err = []; p.on('pageerror', (e) => err.push(e.message)); await fake(p);
const t = (id) => p.locator(`[data-testid="${id}"]`); const shot = (n) => p.screenshot({ path: `analyzer/${n}.png` }).catch(() => {});
await p.goto(`${BASE}/#analyzer`); await t('analyzer-cpu-panel').waitFor(); await p.waitForTimeout(6000);
is(await soon(async () => (await p.locator('.pc-kinds .pc-cells').count()) === 2), 'fast and economical cores apart'); await t('analyzer-view-cores').click(); await p.waitForTimeout(900); await shot('cores');
const heat = await t('analyzer-core-heat').locator('canvas').boundingBox(); await p.mouse.move(heat.x + heat.width - 6, heat.y + 30); await p.waitForTimeout(200); is(await soon(async () => /Core 3, \d+%/.test(await p.locator('.pc-heat-tip').innerText().catch(() => ''))), 'core by core: a point says which core and how much');
await t('analyzer-gpu-panel').click(); await p.waitForTimeout(1200); await shot('rtx');
is(/RTX 5050/.test(await p.locator('#pc-part h3').innerText()), 'the RTX by default', await p.locator('#pc-part h3').innerText()); is((await t('analyzer-engines').locator('li').count()) === 6, 'its kinds of work'); is(/55 °C/.test(await p.locator('#pc-part').innerText()), 'its temperature');
await t('analyzer-gpu-1-panel').click(); await p.waitForTimeout(1200); await shot('intel'); const intel = await p.locator('#pc-part').innerText();
is(/Intel UHD Graphics/.test(intel) && !/55 °C/.test(intel), 'the Intel with its own numbers, not the heat of the other'); is(/Borrowed memory/.test(intel), 'the memory it borrows');
const big = async (id) => parseInt(await t(id).locator('.pc-head > span:last-child').innerText(), 10); is((await big('analyzer-gpu-panel')) !== (await big('analyzer-gpu-1-panel')), 'two loads, one for each card', `${await big('analyzer-gpu-panel')}% and ${await big('analyzer-gpu-1-panel')}%`);
await p.keyboard.press('ArrowDown'); await p.waitForTimeout(700); is(await soon(async () => (await p.locator('[role=tab][aria-selected=true]#pc-tab-disk').count()) === 1), 'arrow keys go through both cards'); await p.waitForTimeout(700); await shot('disk');
await t('analyzer-ram-panel').click(); await p.waitForTimeout(1300); await shot('ram');
const map = await p.evaluate(() => { const box = document.querySelector('.pc-map').getBoundingClientRect(); let area = 0; let out = 0; for (const l of document.querySelectorAll('.pc-map li')) { const r = l.getBoundingClientRect(); area += r.width * r.height; if (r.right > box.right + 1 || r.bottom > box.bottom + 1) out += 1; } return { full: area / (box.width * box.height), out }; }); is(map.out === 0 && Math.abs(map.full - 1) < 0.02, 'the memory map fills its space exactly', map.full.toFixed(3));
await t('analyzer-gpu-1-panel').click(); await p.evaluate(() => { location.hash = 'home'; }); await t('home-gpu-card').waitFor(); await p.waitForTimeout(1500);
is(await soon(async () => /UHD Graphics/.test(await t('home-gpu-card').innerText())), 'Home shows the card you chose'); await t('home-gpu-card').click(); await p.waitForTimeout(700); await t('home-cards').locator('button').first().click(); await p.waitForTimeout(500); is(await soon(async () => /RTX 5050/.test(await t('home-gpu-card').innerText())), 'and you can choose it there'); await p.mouse.move(20, 500); await p.waitForTimeout(500); await shot('home');
// The words under the rings change while pointing: nothing else may move.
const art = t('home-core'); const at = () => p.evaluate(() => { const q = (s) => { const r = document.querySelector(s).getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map((v) => Math.round(v * 2) / 2).join(); }; return `${q('[data-testid="living-art-stage"]')}|${q('[data-testid="home-performance-chart"]')}`; });
const before = await at(); const box = await p.locator('.home-core-rings').boundingBox(); const seen = new Set([before]); const words = new Set();
for (let i = 0; i < 60; i += 1) { const a = (i / 60) * Math.PI * 4; const r = box.width / 2 - 3 - (i % 5) * 9; await p.mouse.move(box.x + box.width / 2 + Math.cos(a) * r, box.y + box.height / 2 + Math.sin(a) * r); await p.waitForTimeout(30); seen.add(await at()); words.add((await art.locator('.home-core-read strong').innerText()).split(' ')[0]); }
is(seen.size === 1, 'pointing at the rings moves nothing on the page', `${seen.size} positions, words: ${[...words].join(', ')}`); is(words.size >= 4, 'and every ring answers');
is(err.length === 0, 'no errors', err[0] ?? ''); await rpc('settings_reset'); await b.close(); console.log(`\n${ok} ok, ${bad} failed`); process.exit(bad ? 1 : 0);
