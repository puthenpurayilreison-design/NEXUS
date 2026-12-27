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
// The hero lenses are checked under Strong, chosen by the test as in
// sliders.mjs (nexus.glass.v1): the user's choice wins over tired, so a
// slow computer cannot rest them and url(...) below is mandatory, with no
// rested escape. Set once here, not in an init script, so the bend-off
// check further down can still choose off and reload.
await p.goto(`${BASE}/?home#home`);
await p.evaluate(() => localStorage.setItem('nexus.glass.v1', 'strong')); await p.reload();

console.log('# Every button');
// The explicit exceptions, and only these: the sidebar (never touched), the
// tabs of a segmented strip (the pill is their glass), the island, the
// player, Living Art full screen and the window lights. Everything else is
// tagged: full (a coloured pane), thin (an icon or ghost), none (a word or
// a row, glass under the hand) or rim (a drawing: swatch, photo, card).
let checked = 0, total = 0, heroes = 0; const plain = [], kinds = {};
const OWN = '.nx-side *, .st-nav *, .liquid-segmented-strip [role="tab"], .liquid-segmented-strip .liquid-active-pill, .nx-light, .nx-island, .is-root *, .nx-player *, .la-full *';
// The total is counted exactly as in 1.0.0.79, with that version's own list
// and the sidebar in it, and the >300 below is on that total, as it was
// then. The glass check itself is on the buttons outside the sidebar (OWN
// above), every one of them, and the sidebar must stay untouched: counted
// in the total, never tagged. A page with no checked button fails too.
const OWN79 = '.liquid-segmented-strip *, .nx-light, .nx-island, .is-root *, .nx-player *';
// Wait for the fact, not for a time: lists arrive after the page, and on a slow
// computer a fixed 1300 ms counts a half-drawn page (222 buttons one try, 240
// the next, none of them plain). A page counts only once its tool is mounted
// -- main holding more than 40 characters, as smoke.mjs asks -- and two
// readings in a row agree on both counts, checked and total: five stable
// buttons are the shell before the tool, not a ready page. Never sooner than
// the old 1300 ms, giving up after a declared 15 s and counting what is
// there anyway, a tool that never mounted failing below: the >300, plain
// and empty-page checks do not move. SLOW throttles the page CPU (lib.mjs),
// not this clock, so the settle, the gap between readings and the timeout
// all grow with it.
const SLOW = Math.max(1, Number(process.env.SLOW ?? 0) || 1);
const SETTLE = 1300 * SLOW, GAP = 300 * SLOW, STABLE_TIMEOUT = 15000 * SLOW;
const visible = () => p.evaluate(([own, own79]) => {
  const buttons = [...document.querySelectorAll('button')].filter((e) => e.offsetWidth);
  return [buttons.filter((e) => !e.matches(own)).length, buttons.filter((e) => !e.matches(own79)).length,
    document.querySelector('main')?.innerText.trim().length ?? 0];
}, [OWN, OWN79]);
for (const m of MODULES.map((x) => x.id ?? x)) {
  await p.goto(`${BASE}/?${m}#${m}`);
  const t0 = Date.now(), readings = []; let stable = false;
  for (;;) {
    readings.push(await visible());
    const [a, b] = readings.slice(-2);
    if (readings.length > 1 && a[2] > 40 && b[2] > 40 && a[0] === b[0] && a[1] === b[1] && a[0] > 0 && a[1] > 0 && Date.now() - t0 >= SETTLE) { stable = true; break; }
    if (Date.now() - t0 >= STABLE_TIMEOUT) break;
    await p.waitForTimeout(GAP);
  }
  const waited = Date.now() - t0;
  const r = await p.evaluate(([own, own79]) => {
    const alpha = (c) => { const v = /(?:rgba?|color|oklch|oklab)\(([^)]+)\)/.exec(c); if (!v) return 1; const q = v[1].replace(/^srgb\s+/, '').split(/[\s,/]+/).filter(Boolean).map((x) => (x.endsWith('%') ? parseFloat(x) / 100 : Number(x))); return q[3] ?? 1; };
    const all = [...document.querySelectorAll('button')].filter((e) => e.offsetWidth && !e.matches(own));
    const bad = [];
    for (const e of all) {
      const s = getComputedStyle(e), g = e.dataset.g;
      if (!['full', 'thin', 'none', 'rim'].includes(g)) bad.push(`untagged ${e.className}`);
      else if (g === 'full' || g === 'thin') {
        // A pane, not a flat fill: translucent, light drawn over it, a bevel.
        if (!(alpha(s.backgroundColor) > 0.2 && alpha(s.backgroundColor) < 0.995)) bad.push(`opaque ${g} ${e.className} ${s.backgroundColor}`);
        if (!/linear-gradient/.test(s.backgroundImage)) bad.push(`no light ${g} ${e.className}`);
        if (!/inset/.test(s.boxShadow)) bad.push(`no bevel ${g} ${e.className}`);
      } else if (g === 'rim' && !e.matches('[aria-checked="true"], [aria-selected="true"]') && !/inset/.test(s.boxShadow)) bad.push(`rim without bevel ${e.className}`);
    }
    const side = [...document.querySelectorAll('.nx-side button')];
    return { n: all.length, total: [...document.querySelectorAll('button')].filter((e) => e.offsetWidth && !e.matches(own79)).length, bad, kinds: all.reduce((k, e) => ((k[e.dataset.g] = (k[e.dataset.g] ?? 0) + 1), k), {}),
      heroes: document.querySelectorAll('[data-g-hero]').length, text: document.querySelector('main')?.innerText.trim().length ?? 0,
      sideTouched: side.filter((e) => e.dataset.g || e.hasAttribute('data-drop') || e.hasAttribute('data-g-hero')).map((e) => e.className) };
  }, [OWN, OWN79]);
  console.log(`  ${m}: ${r.n} checked, ${r.total} total, main text ${r.text} (${stable ? `stable after ${waited} ms` : `NOT stable in ${STABLE_TIMEOUT} ms`}, readings checked/total/text ${readings.map(([c, t, x]) => `${c}/${t}/${x}`).join(',')})`);
  checked += r.n; total += r.total; heroes += r.heroes;
  for (const [k, v] of Object.entries(r.kinds)) kinds[k] = (kinds[k] ?? 0) + v;
  if (r.text <= 40) plain.push(`${m}: the tool never mounted, main text ${r.text}`);
  if (!r.n) plain.push(`${m}: no checked button, the page is empty`);
  for (const x of r.bad) plain.push(`${m}: ${x}`);
  for (const x of r.sideTouched) plain.push(`${m}: sidebar touched ${x}`);
}
is(total > 300 && !plain.length, `${total} buttons on ${MODULES.length} pages counted as in 1.0.0.79, ${checked} checked outside the sidebar, each one is glass ${JSON.stringify(kinds)}, sidebar untouched, no page empty`, plain.slice(0, 8).join(' | '));
// Strong was chosen above, so tired cannot rest the hero lenses however slow
// the computer: outside Gold they must be there, no rested escape.
is(gold ? heroes === 0 : heroes > 0, `hero buttons ${gold ? 'wear no lens in Gold' : 'bend their edge'} (${heroes} seen)`, 'none on any page');

// The Media Downloader at rest: Read (disabled), Paste, the clear cross,
// Engine ready and More are panes; a drag across the site strip leaves no
// keyboard ring standing on the word chosen before.
await p.goto(`${BASE}/?media#media`); await p.waitForTimeout(1300);
const media = await p.evaluate(() => ['media-inspect-btn', 'media-paste-url-btn', 'media-clear-url-btn', 'platform-chip-more'].map((id) => {
  const e = document.querySelector(`[data-testid="${id}"]`); return e ? `${id}=${e.dataset.g}` : `${id}=missing`;
}).concat([document.querySelector('[data-testid^="media-engine-"]')?.dataset.g ?? 'no-engine']));
is(media[0].endsWith('=full') && media[1].endsWith('=full') && media[2].endsWith('=thin') && media[3].endsWith('=thin') && (media[4] === 'full' || media[4] === 'no-engine'),
  'media: Read, Paste, clear, More and Engine ready are glass', media.join(' '));
const tabA = await t('platform-chip-youtube').boundingBox(), tabB = await t('platform-chip-tiktok').boundingBox();
await p.mouse.move(tabA.x + tabA.width / 2, tabA.y + tabA.height / 2); await p.mouse.down();
await p.mouse.move(tabB.x + tabB.width / 2, tabB.y + tabB.height / 2, { steps: 8 }); await p.mouse.up();
await p.waitForTimeout(700);
const ring = await p.evaluate(() => ({ focus: document.activeElement?.getAttribute('role'), outlined: [...document.querySelectorAll('.liquid-segmented-strip [role="tab"]')].filter((e) => getComputedStyle(e).outlineStyle !== 'none' && parseFloat(getComputedStyle(e).outlineWidth) > 0).length }));
is(ring.focus !== 'tab' && !ring.outlined, 'a drag across the strip leaves no ring on the old word', JSON.stringify(ring));
await p.evaluate(() => document.querySelector('.liquid-segmented-strip [role="tab"][aria-selected="true"]')?.focus());
await p.keyboard.press('ArrowRight'); await p.waitForTimeout(400);
const keyRing = await p.evaluate(() => { const e = document.activeElement; return { role: e?.getAttribute('role'), outline: e ? getComputedStyle(e).outlineStyle : '', marked: !!document.querySelector('.liquid-segmented-strip[data-pointer-focus]') }; });
is(keyRing.role === 'tab' && keyRing.outline !== 'none' && !keyRing.marked, 'the keyboard keeps its ring on the strip', JSON.stringify(keyRing));

// Bend off means off, on the hero lens too; then back as it was.
await p.goto(`${BASE}/?home#home`); await p.waitForTimeout(1300);
const heroFilter = () => p.evaluate(() => { const e = document.querySelector('[data-g-hero]'); return e ? getComputedStyle(e).backdropFilter : 'no-hero'; });
const hf = await heroFilter();
is(gold ? hf === 'none' || hf === 'no-hero' : /url\(/.test(hf), `a hero button ${gold ? 'wears no lens in Gold' : 'really bends, Strong chosen'}`, hf);
await p.evaluate(() => localStorage.setItem('nexus.glass.v1', 'off')); await p.reload(); await p.waitForTimeout(1300);
is(await p.evaluate(() => document.documentElement.dataset.bend === 'off') && !/url\(/.test(await heroFilter()), 'bend off: no lens anywhere', await heroFilter());
await p.evaluate(() => localStorage.setItem('nexus.glass.v1', 'strong')); await p.reload(); await p.waitForTimeout(900);
await p.evaluate(() => { const x = document.createElement('button'); x.id = 'fresh'; x.textContent = 'New'; x.style.cssText = 'position:fixed;left:600px;top:420px;width:120px;height:40px;border-radius:20px;background:#345;z-index:99'; const h = document.createElement('div'); h.id = 'holder'; h.append(x); document.body.append(h); });
is(await soon(() => p.evaluate(() => { const e = document.getElementById('fresh'), s = getComputedStyle(e); return e.dataset.g === 'full' && /inset/.test(s.boxShadow) && /linear-gradient/.test(s.backgroundImage); })), 'and so is one that nobody told about');
// A flat red button nobody told about keeps its red as a pane, and its white
// words still read over a white page behind it.
await p.evaluate(() => { const x = document.createElement('button'); x.id = 'red'; x.textContent = 'Download MP3'; x.style.cssText = 'position:fixed;left:600px;top:480px;width:180px;height:48px;border-radius:16px;background:#D9262B;color:#fff;z-index:99'; document.getElementById('holder').append(x); });
const red = await soon(async () => p.evaluate(() => {
  const e = document.getElementById('red'); if (!e?.dataset.g) return null;
  const s = getComputedStyle(e), raw = /(rgba?|color)\(([^)]+)\)/.exec(s.backgroundColor);
  const q = raw[2].replace(/^srgb\s+/, '').split(/[\s,/]+/).filter(Boolean).map((x) => (x.endsWith('%') ? parseFloat(x) / 100 : Number(x)));
  const rgb = raw[1] === 'color' ? q.slice(0, 3).map((v) => v * 255) : q.slice(0, 3);
  const a = q[3] ?? 1, eff = rgb.map((v) => v * a + 255 * (1 - a));
  const lum = eff.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  const ratio = 1.05 / (0.2126 * lum[0] + 0.7152 * lum[1] + 0.0722 * lum[2] + 0.05);
  return { g: e.dataset.g, tint: e.style.getPropertyValue('--g-tint-auto'), a, ratio };
}));
is(red && red.g === 'full' && /217/.test(red.tint) && red.a < 0.99 && red.ratio >= 4.5, 'a red button stays red glass, words readable over white', JSON.stringify(red));
await p.evaluate(() => document.getElementById('red').remove());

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
