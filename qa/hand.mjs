// The hand: every button is glass, no light follows the pointer, a pressed one is held in a lens, the
// picture of Living Art does not get brighter, and the password of the vault is beads that never say what they stand for.
//   node hand.mjs [theme] [mode]      with the engine
import { execFileSync } from 'node:child_process'; import fs from 'node:fs';
import { launch, MODULES, rpc, setTheme, soon, BASE } from './lib.mjs';
const [theme = 'glassmorphism', mode = 'dark'] = process.argv.slice(2), gold = theme === 'gold'; let good = 0, bad = 0;
const is = (v, m, x = '') => { v ? good++ : bad++; console.log(`  ${v ? 'ok  ' : 'FAIL'} ${m}`, v ? '' : x); };
fs.mkdirSync('s-hand', { recursive: true }); await setTheme(theme, mode, { reduced_motion: false, animation_intensity: 'fluid', dynamic_island: true });
const PASS = 'lampada-sul-molo-verde-9'; if (!(await rpc('vault_status')).initialized) await rpc('vault_initialize', { master_password: PASS }); await rpc('vault_lock');
const b = await launch(), p = await (await b.newContext({ viewport: { width: 1440, height: 900 } })).newPage(), errs = []; p.on('pageerror', (e) => errs.push(e.message)); const t = (x) => p.getByTestId(x);
await p.addInitScript(() => localStorage.setItem('nexus.livingart.v1', JSON.stringify({ enabled: true, scene: 'crystal', size: 'medium', side: 'right', autoEvolve: false })));

console.log('# Every button');
let n = 0; const plain = [];
for (const m of MODULES.map((x) => x.id ?? x)) {
  await p.goto(`${BASE}/?${m}#${m}`); await p.waitForTimeout(1300);
  const r = await p.evaluate(() => { const own = '.liquid-segmented-strip *, .nx-light, .nx-island, .is-root *, .nx-player *'; const all = [...document.querySelectorAll('button')].filter((e) => e.offsetWidth && !e.matches(own)); return { n: all.length, not: all.filter((e) => !e.dataset.g).map((e) => e.className), flat: all.filter((e) => e.dataset.g === 'full' && !e.disabled && e !== document.activeElement && !e.matches('[aria-checked="true"], [aria-selected="true"], [aria-pressed="true"], .nx-card, .nx-nav-row') && !/inset/.test(getComputedStyle(e).boxShadow)).map((e) => e.className) }; });
  n += r.n; for (const x of [...r.not, ...r.flat]) plain.push(`${m}: ${x}`);
}
is(n > 300 && !plain.length, `${n} buttons on ${MODULES.length} pages, each one is glass`, plain.slice(0, 8).join(' | '));
await p.evaluate(() => { const x = document.createElement('button'); x.id = 'fresh'; x.textContent = 'New'; x.style.cssText = 'position:fixed;left:600px;top:420px;width:120px;height:40px;border-radius:20px;background:#345;z-index:99'; const h = document.createElement('div'); h.id = 'holder'; h.append(x); document.body.append(h); });
is(await soon(() => p.evaluate(() => /inset/.test(getComputedStyle(document.getElementById('fresh')).boxShadow))), 'and so is one that nobody told about');

console.log('# The light');
is(!(await p.locator('.gl-hand, .nx-glow, [data-lit]').count()), 'no light follows the hand');
await p.mouse.move(640, 432, { steps: 5 });
const lens = () => p.evaluate(() => { const l = document.querySelector('.nx-press'), s = getComputedStyle(l), r = l.getBoundingClientRect(); return { on: l.hasAttribute('data-on'), o: Number(s.opacity), f: s.backdropFilter, x: r.x + r.width / 2, w: r.width }; }); let l;
await p.evaluate(() => { window.__c = 0; document.getElementById('fresh').onclick = () => { window.__c += 1; }; });
await p.mouse.down(); is(await soon(async () => { l = await lens(); return l.on && l.o > 0.95 && (gold ? l.f === 'none' : /url\(/.test(l.f)) && Math.abs(l.x - 660) < 2; }), `pressed, ${gold ? 'a ring of gold' : 'a lens'} holds it`, JSON.stringify(l)); await p.mouse.move(668, 436, { steps: 3 }); await p.mouse.up(); is(await soon(async () => { l = await lens(); return !l.on && l.o < 0.02; }), 'and lets it go', JSON.stringify(l)); is(await p.evaluate(() => window.__c === 1), 'the click arrives, once');
await p.mouse.down(); await p.waitForTimeout(120); await p.evaluate(() => document.getElementById('holder').remove()); await p.mouse.up(); is(await soon(async () => !(await lens()).on), 'a button that goes away leaves no lens behind');
// The list of pages: the chosen row is a drop that goes straight to its place, and nothing bends the rows or the space between two groups.
await p.evaluate(() => { window.__p = []; window.__l = 0; const f = () => { const e = document.querySelector('.nx-nav-pill'); if (e) { const r = e.getBoundingClientRect(); window.__p.push([r.x, r.y, r.width, r.height]); } if (document.querySelector('.nx-press')?.hasAttribute('data-on')) window.__l += 1; requestAnimationFrame(f); }; f(); });
for (const id of ['cleaner', 'media', 'settings', 'home']) { await p.evaluate(() => { window.__p = []; window.__l = 0; }); const y = await p.evaluate((x) => document.querySelector(`[data-module-id="${x}"]`).getBoundingClientRect().y, id); await p.locator(`[data-module-id="${id}"]`).click({ delay: 90 }); await soon(() => p.evaluate((y) => Math.abs((window.__p.at(-1)?.[1] ?? -9) - y) < 0.5, y), 15000); await p.waitForTimeout(400); const r = await p.evaluate(() => ({ p: window.__p, l: window.__l })), a = r.p[0], lo = Math.min(a[1], y) - 1, hi = Math.max(a[1], y) + 1, off = r.p.filter((q) => q[1] < lo || q[1] > hi || Math.abs(q[2] - a[2]) > 0.6 || Math.abs(q[3] - a[3]) > 0.6); is(!off.length && !r.l && Math.abs(r.p.at(-1)[1] - y) < 1, `to ${id}: straight, whole, never past its row`, JSON.stringify({ off: off.slice(0, 3), lens: r.l, y, end: r.p.at(-1) })); }
if (theme === 'glassmorphism' && mode === 'dark') {
  console.log('# Living Art'); await p.goto(`${BASE}/?art#home`); await p.locator('.la-artwork[data-shown]').first().waitFor({ timeout: 40000 }); await p.waitForTimeout(4000); const a = await p.locator('.la-artwork').first().boundingBox();
  const bright = async (n) => { await p.screenshot({ path: `s-hand/${n}.png`, clip: { x: a.x + 20, y: a.y + 20, width: a.width - 40, height: a.height - 40 } }); return Number(execFileSync('python3', ['-c', `from PIL import Image, ImageStat; print(ImageStat.Stat(Image.open('s-hand/${n}.png').convert('L')).mean[0])`])); };
  await p.mouse.move(100, 850); await p.waitForTimeout(700); const still = await bright('still'); await p.mouse.move(a.x + a.width / 2, a.y + a.height / 2, { steps: 5 }); await p.waitForTimeout(1500); const near = await bright('near'); is(near < still * 1.12 + 1.5, `it does not light up under the hand: ${still.toFixed(1)} to ${near.toFixed(1)} of 255`);
}
console.log('# The password'); await p.goto(`${BASE}/?v#vault`); const f = t('vault-unlock-pass'); await f.click(); const beads = () => p.locator('.vt-beads > i').count();
await p.keyboard.type('sbagliata7', { delay: 30 }); is(await soon(async () => (await beads()) === 10), 'a bead for every character', await beads()); is(await p.evaluate(() => { const i = document.querySelector('.vt-pill input'); return i.type === 'password' && i.value.length === 10 && ![...document.querySelectorAll('.vt-beads, .vt-dial')].some((e) => /sbagliata/.test(e.outerHTML)); }), 'and nothing says which'); is((await p.locator('.vt-mark[data-lit]').count()) === 10, 'the dial has a light for each');
await p.keyboard.press('Backspace'); is(await soon(async () => (await beads()) === 9), 'one is taken back'); await p.keyboard.press('ArrowLeft'); is(await soon(async () => (await beads()) === 0 && (await p.evaluate(() => getComputedStyle(document.querySelector('.vt-pill input')).color !== 'rgba(0, 0, 0, 0)'))), 'the caret in the middle: the field shows its own dots'); await p.keyboard.press('End'); is(await soon(async () => (await beads()) === 9), 'at the end the beads are back');
await p.evaluate(() => { window.__low = 0; const f0 = () => { for (const i of document.querySelectorAll('.vt-beads > i')) window.__low = Math.max(window.__low, i.getBoundingClientRect().y); requestAnimationFrame(f0); }; f0(); }); const row = await f.boundingBox(); await p.keyboard.press('Enter'); is(await soon(async () => /wrong/.test(await p.locator('.vt-wrong').innerText())), 'a wrong one is told'); is(await soon(async () => (await beads()) === 0 && !(await p.locator('.vt-spark').count())), 'the beads are gone'); is((await p.evaluate(() => window.__low)) > row.y + 30, 'they fell', await p.evaluate(() => window.__low));
is(await p.evaluate(() => { const s = document.querySelector('.vt-dial-disc').getBoundingClientRect(), r = document.querySelector('.vt-dial-rim').getBoundingClientRect(); return Math.abs(s.x + s.width / 2 - r.x - r.width / 2) < 1 && Math.abs(s.y + s.height / 2 - r.y - r.height / 2) < 1; }), 'the dial turns around its middle');
await p.keyboard.type(PASS); await p.keyboard.press('Enter'); is(await soon(async () => (await rpc('vault_status')).unlocked && !(await p.locator('.vt-gate').count()), 15000), 'the right one opens it');
is(!errs.length, 'no errors', errs.join(' | ')); await rpc('vault_lock'); await rpc('settings_reset'); await b.close(); console.log(`${good} ok, ${bad} failed`); process.exit(bad ? 1 : 0);
