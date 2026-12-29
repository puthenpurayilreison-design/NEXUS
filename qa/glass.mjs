// The glass of every button is that of the button as it is NOW: not the one it wore before it was pressed, nor a colour caught half-way
// through a change (a row of files that was no longer chosen stayed blue; a button with white words got a white pane). On every page every
// choice is pressed, with the movements on, and each time all the buttons are read again from nothing: what they wear must already be that.
// And so when the theme changes while one looks.
// The glass goes on in the same picture as the change: a button is looked at when it has been the same for two pictures, however long a
// picture takes. A fixed time was shorter than one picture on the computers of GitHub, and read what nobody ever sees.
// And no colour is beyond what a screen can show: drawn by the processor, a red of 102 per cent goes round to nought and becomes teal.
//   node glass.mjs [themes] [pages]        on the demo
import { launch, setTheme, rpc, MODULES, BASE } from './lib.mjs'; import { mock, act } from './look.mjs';
const themes = (process.argv[2] || 'nexus-dark,classic-light').split(','), pages = process.argv[3] ? process.argv[3].split(',') : MODULES, LIMIT = 15000; let good = 0, bad = 0, pressed = 0, read = 0;
const ok = (v, m, x = '') => { v ? good++ : bad++; console.log(v ? '  ok  ' : '  FAIL', m, v ? '' : x); };
/** What each button wears, and then what it wears when it is read again from nothing. */
const compare = (p) => p.evaluate(async () => {
  const shown = (e) => { const r = e.getBoundingClientRect(); return r.width > 2 && r.height > 2 && e.checkVisibility({ visibilityProperty: true }); };
  const pictures = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r))));
  const state = (e) => [e.className.replace(/ ?qa-again/, ''), ...['aria-checked', 'aria-selected', 'aria-pressed', 'aria-current', 'disabled', 'data-quiet'].map((a) => e.getAttribute(a))].join('|');
  const page = () => new Map([[document.documentElement, document.documentElement.dataset.nexusTheme + document.documentElement.dataset.theme], ...[...document.querySelectorAll('[data-g]')].filter(shown).map((e) => [e, state(e)])]);
  for (let i = 0, is = page(), was; i < 25; i += 1) { was = is; await pictures(); is = page(); if (is.size === was.size && [...is].every(([e, x]) => was.get(e) === x)) break; }
  const all = [...document.querySelectorAll('[data-g]')].filter(shown);
  const wears = (e) => [e.dataset.g, e.hasAttribute('data-drop') ? 'drop' : '', ...['--g-tint-auto', '--g-tint-2-auto', '--g-fill-auto', '--g-floor-auto', '--g-floor-p-auto'].map((v) => e.style.getPropertyValue(v))].join(' ').replace(/ +/g, ' ').trim();
  const was = all.map((e) => [state(e), wears(e)]);
  all.forEach((e) => e.classList.add('qa-again')); await pictures(); all.forEach((e) => e.classList.remove('qa-again')); await pictures();
  const out = [], far = [];
  all.forEach((e, i) => {
    if (!e.isConnected || state(e) !== was[i][0]) return; const now = wears(e), who = (e.getAttribute('aria-label') || e.innerText || e.dataset.testid || e.className).replace(/\s+/g, ' ').trim().slice(0, 34);
    if (now !== was[i][1]) out.push(`"${who}" wears [${was[i][1]}] and should wear [${now}]`);
    const c = getComputedStyle(e); for (const m of `${c.backgroundColor} ${c.backgroundImage} ${c.borderTopColor}`.matchAll(/color\(srgb ([\d.e+-]+) ([\d.e+-]+) ([\d.e+-]+)/g)) if (m.slice(1, 4).some((v) => v > 1.002 || v < -0.002)) { far.push(`"${who}" ${m[0]})`); break; }
  });
  return { n: all.length, out, far };
});
const b = await launch(), MOVING = { motion_enabled: true, reduced_motion: false, animation_intensity: 'fluid' }; let opened = 0; await rpc('settings_reset');
for (const tm of themes) {
  const [t, m] = tm.split('-'); await setTheme(t, m, MOVING); const wrong = new Set(), far = new Set();
  const p = await (await b.newContext({ viewport: { width: 1440, height: 900 } })).newPage(); p.on('pageerror', (e) => ok(false, `error in ${tm}`, e.message)); p.on('dialog', (d) => d.dismiss()); await p.addInitScript(() => { window.open = () => null; }); await mock(p);
  for (const g of pages) {
    const look = async (after) => { const r = await compare(p); read += r.n; r.out.forEach((x) => wrong.add(`${g}${after}: ${x}`)); r.far.forEach((x) => far.add(`${g}: ${x}`)); };
    // The theme is there when the page says so, not after a time: the settings come from the engine, and the first page starts without them.
    const worn = (id, how) => p.waitForFunction(([id, how]) => { const d = document.documentElement.dataset; return d.nexusTheme === id && (!how || d.theme === how); }, [id, how], { timeout: LIMIT }).then(() => true, () => false);
    // Each page from the beginning: in Settings every choice is pressed, so what came after it was tried in the dark and with the movements off.
    const open = async () => { await setTheme(t, m, MOVING); await p.evaluate(() => { localStorage.clear(); sessionStorage.clear(); }).catch(() => undefined); await p.goto(`${BASE}/?${g}${opened += 1}#${g}`); if (!(await worn(t, m))) wrong.add(`${g}: opened in another theme`); await p.waitForTimeout(1300); if (act[g]) { await act[g](p); await p.waitForTimeout(500); } };
    await open(); await look('');
    // Every choice of the page, one after the other: tabs, rows, chips. Two of each kind are enough, there can be hundreds of rows.
    const kinds = new Map(), n = await p.evaluate(() => { const all = [...document.querySelectorAll('main :is([aria-pressed], [role="tab"], [role="radio"], [aria-current]:not(a), [aria-checked]:not(input))')].filter((e) => e.matches('button, [role="button"]') && !e.disabled); all.forEach((e, i) => { e.dataset.qaI = i; }); return all.map((e) => `${e.parentElement.closest('[class]')?.className ?? ''}`); });
    for (const [i, k] of n.entries()) {
      kinds.set(k, (kinds.get(k) ?? 0) + 1); if (kinds.get(k) > 3) continue;
      const e = p.locator(`[data-qa-i="${i}"]`); if (!(await e.count()) || !(await e.isVisible())) continue;
      const who = await e.evaluate((x) => (x.getAttribute('aria-label') || x.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 24)).catch(() => ''); if (!(await e.click({ timeout: 1500 }).then(() => true, () => false))) continue;
      pressed += 1; await p.mouse.move(2, 2); await p.waitForTimeout(550); await look(` after "${who}"`); if (new URL(p.url()).hash !== `#${g}`) await open();
    }
    if (new URL(p.url()).hash !== `#${g}`) await open();
    const other = t === 'classic' ? 'nexus' : 'classic'; await p.keyboard.press('Escape');
    for (const next of [other, t]) { if (await p.getByTestId('topbar-theme-picker-btn').click({ timeout: LIMIT }).then(() => p.getByTestId(`topbar-select-theme-${next}`).click({ timeout: LIMIT })).then(() => worn(next), () => false)) { await p.waitForTimeout(700); await look(` in ${next}, changed while open`); } else { wrong.add(`${g}: the theme could not be changed`); await open(); } }
  }
  ok(!wrong.size, `${tm}: every button wears its own glass`, `${wrong.size}\n         ${[...wrong].slice(0, 30).join('\n         ')}`); ok(!far.size, `${tm}: no colour is beyond the screen`, `${far.size}\n         ${[...far].slice(0, 12).join('\n         ')}`); await p.context().close();
}
ok(process.argv[3] || (pressed > 50 * themes.length && read > 1500 * themes.length), `${pressed} choices pressed, ${read} buttons read`); await rpc('settings_reset'); await b.close(); console.log(`\n${good} ok, ${bad} failed`); if (bad) process.exitCode = 1;
