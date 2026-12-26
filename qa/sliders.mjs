// The drop of glass on every bar and every slider of NEXUS, picture by picture: it is one piece with what is chosen, it
// never stops half way, never jumps, and is gone when it has arrived.
//   node sliders.mjs [theme] [mode]     on the demo
import { wear, everyDrop, launch, BASE, MODULES, soon } from './lib.mjs';
const theme = process.argv[2] ?? 'glassmorphism', mode = process.argv[3] ?? 'dark', gold = theme === 'gold';
let good = 0, bad = 0; const said = new Set(); const ok = (c, m, x = '') => { if (c) { good += 1; return; } bad += 1; const k = `${m} ${x}`; if (!said.has(k)) { said.add(k); console.log('  FAIL', m, x); } };
const b = await launch(), p = await (await b.newContext({ viewport: { width: 1500, height: 900 } })).newPage(), errors = []; p.on('pageerror', (e) => errors.push(e.message));
await p.addInitScript(() => { localStorage.setItem('nexus.livingart.v1', '{"enabled":false}'); localStorage.setItem('nexus.glass.v1', 'strong');
  // Every picture of a movement is written down: where the pill is, where the drop is.
  window.__watch = (s, ms = 6000) => new Promise((done) => { const out = [], pill = s.querySelector('.liquid-active-pill'), drop = s.querySelector('.seg-drop'), t0 = performance.now(); let calm = 0, moved = false; const step = () => { const a = pill.getBoundingClientRect(), d = drop?.getBoundingClientRect(), on = s.hasAttribute('data-moving'); moved ||= on; const o = s.getBoundingClientRect(); out.push({ l: o.x, r: o.right, x: a.x, w: a.width, y: a.y, h: a.height, on, dx: d?.x, dw: d?.width, dy: d?.y, dh: d?.height, f: drop ? getComputedStyle(drop).backdropFilter : '' }); calm = on ? 0 : calm + 1; if ((moved && calm > 14) || (!moved && calm > 40) || performance.now() - t0 > ms) done(out); else requestAnimationFrame(step); }; requestAnimationFrame(step); });
});
await p.goto(`${BASE}/#home`); await p.waitForTimeout(2500); await wear(p, theme, mode);
const where = (s) => s.evaluate((e) => { const c = e.querySelector('[role="tab"][aria-selected="true"]')?.getBoundingClientRect(), a = e.querySelector('.liquid-active-pill').getBoundingClientRect(), d = e.querySelector('.seg-drop'); return { off: c ? Math.max(Math.abs(c.x - a.x), Math.abs(c.width - a.width), Math.abs(c.y - a.y)) : 0, on: e.hasAttribute('data-moving'), still: !d, seen: d ? Number(getComputedStyle(d).opacity) : 0, rim: d ? Math.max(Math.abs(d.getBoundingClientRect().x + 3 - a.x), Math.abs(d.getBoundingClientRect().width - 6 - a.width)) : 0, v: e.querySelector('[role="tab"][aria-selected="true"]')?.textContent }; });
/** What must be true of every single picture. */
const whole = (name, f, box) => {
  const on = f.filter((x) => x.on), itself = /Liquid glass|Animations/.test(name);
  if (!gold && !itself) ok(on.every((x) => Math.abs(x.dx + x.dw / 2 - x.x - x.w / 2) < 1.6 && Math.abs(x.dw - x.w - 6) < 2.1 && Math.abs(x.dy + x.dh / 2 - x.y - x.h / 2) < 1.6), 'the drop and the chosen piece are one', name + ' ' + JSON.stringify(on.find((x) => !(Math.abs(x.dx + x.dw / 2 - x.x - x.w / 2) < 1.6 && Math.abs(x.dw - x.w - 6) < 2.1)) ?? ''));
  if (!gold && !itself) ok(on.every((x) => /url\(/.test(x.f)), 'it bends in every picture', name);
  ok(on.every((x) => x.x > x.l - 26 && x.x + x.w < x.r + 26), 'it stays on its bar', name);
};
const bar = async (s, name) => {
  await s.scrollIntoViewIfNeeded().catch(() => {}); const tabs = s.locator('[role="tab"]:not([disabled])'), n = await tabs.count(); if (n < 2 || !(await s.isVisible())) return false;
  const rest = async (what) => { let w; ok(await soon(async () => { w = await where(s); return w.off < 1.2 && !w.on && (w.v === undefined || gold || w.still || (w.seen > 0.98 && w.rim < 1.6)); }, 9000), `${what}: it lies exactly on the word, and is still a drop of glass`, `${name} ${JSON.stringify(w)}`); return w; };
  await rest('at first'); const box = await s.evaluate((e) => { const r = e.getBoundingClientRect(); return { x: r.x, right: r.right, y: r.y, h: r.height }; });
  // 1. a click on the last one, then on the first
  for (const i of [n - 1, 0]) { const h = await s.elementHandle(); if (!(await tabs.nth(i).isVisible().catch(() => false))) continue; const film = h.evaluate((e) => window.__watch(e)); await tabs.nth(i).click({ timeout: 4000 }).catch(() => {}); const f = await film.catch(() => null); if (!f || !(await s.count()) || !(await s.isVisible())) return true; whole(name, f, box);
    const go = f.filter((x) => x.on), a = f[0].x, z = f.at(-1).x; if (go.length > 3 && Math.abs(z - a) > 20) ok(go.every((x) => (z > a ? x.x < z + Math.max(8, 0.05 * (z - a)) : x.x > z - Math.max(8, 0.05 * (a - z)))), 'it does not shoot past', `${name} ${a.toFixed(0)} to ${z.toFixed(0)}`);
    await rest('after a click'); }
  // 2. one choice in the middle of the other
  if (n > 2) { await tabs.nth(n - 1).click({ timeout: 3000 }).catch(() => {}); await p.waitForTimeout(60); await tabs.nth(1).click({ timeout: 3000 }).catch(() => {}); if (!(await s.count())) return true; await rest('two clicks in a row'); }
  // 3. pulled from where it is to the other end, and back a little
  const mid = async (i) => { const r = await tabs.nth(i).boundingBox(); return r && [r.x + r.width / 2, r.y + r.height / 2]; };
  const at = await tabs.evaluateAll((l) => l.findIndex((x) => x.getAttribute('aria-selected') === 'true')), from = at < 0 ? 0 : at, to = from === 0 ? n - 1 : 0, A = await mid(from), Z = await mid(to);
  const there = A && (await p.evaluate(([x, y]) => Boolean(document.elementFromPoint(x, y)?.closest('.liquid-segmented-strip')), A)); if (there && Z && Math.abs(A[1] - Z[1]) < 4) { const h = await s.elementHandle(), film = h.evaluate((e) => window.__watch(e)); await p.mouse.move(...A); await p.mouse.down(); for (let i = 1; i <= 12; i += 1) { await p.mouse.move(A[0] + ((Z[0] - A[0]) * i) / 12, A[1]); await p.waitForTimeout(12); }
    if (!gold && (await s.count())) { const x = await s.evaluate((e) => { const r = e.querySelector('.liquid-active-pill').getBoundingClientRect(); return [r.x, r.right]; }); await p.waitForTimeout(220); const y = await s.evaluate((e) => { const r = e.querySelector('.liquid-active-pill').getBoundingClientRect(); return [r.x, r.right]; }).catch(() => x); ok(y[0] - 3 <= Z[0] && Z[0] <= y[1] + 3, 'pulled, it is under the hand', `${name} ${JSON.stringify(y)} hand ${Z[0].toFixed(0)}`); }
    await p.mouse.up(); const f = await film.catch(() => null); if (!f || !(await s.count()) || !(await s.isVisible())) return true; whole(name, f, box); await rest('after a pull'); }
  // 4. pressed, and let go somewhere else before it was a pull: nothing holds on to the mouse
  const B = await mid(0); if (B) { const was = await where(s); await p.mouse.move(...B); await p.mouse.down(); await p.evaluate(() => 0); await p.mouse.move(B[0], box.y - 60 > 0 ? box.y - 60 : box.y + box.h + 60); await p.mouse.up(); await p.mouse.move(B[0] + 40, B[1]); await p.mouse.move(B[0] + 90, B[1], { steps: 4 }); await p.waitForTimeout(250); if (!(await s.count())) return true; const now = await where(s); ok(!now.on, 'let go outside, it does not follow the mouse', name); if (now.v !== was.v) await rest('let go outside'); }
  // 5. the keyboard
  const sel = s.locator('[role="tab"][aria-selected="true"]'); if (await sel.count()) { const was0 = (await where(s)).v; await sel.focus(); const first = await sel.evaluate((e, l) => [...e.closest('.liquid-segmented-strip').querySelectorAll('[role="tab"]:not([disabled])')].indexOf(e), 0); await p.keyboard.press(first === 0 ? 'ArrowRight' : 'ArrowLeft'); if (await soon(async () => !(await s.count()) || (await s.evaluate((e) => document.activeElement?.getAttribute('aria-selected') === 'true' && e.contains(document.activeElement))), 4000) && (await s.count())) await rest('after an arrow'); else if ((await s.count()) && (await where(s)).v !== was0 && !(await p.evaluate(() => document.activeElement?.matches('input, textarea')))) ok(false, 'the keyboard is on the chosen word', name); }
  return true;
};
let bars = 0, slides = 0; const names = new Set();
const page = async (m) => {
  const strips = p.locator('.liquid-segmented-strip:visible'); let n = await strips.count();
  for (let i = 0; i < n; i += 1) { const s = strips.nth(i); if (!(await s.count())) break; const label = `${m} › ${(await s.getAttribute('aria-label').catch(() => '')) || (await s.locator('[role="tablist"]').first().getAttribute('aria-label').catch(() => '')) || i}`; if (names.has(label)) continue; names.add(label); const h = await s.elementHandle(); if (!h) continue; await h.evaluate((e, k) => { e.dataset.bar = k; }, `b${bars}`); if (await bar(p.locator(`[data-bar="b${bars}"]`), label)) bars += 1; else bars += 0; await p.keyboard.press('Escape').catch(() => {}); await p.evaluate(() => document.querySelectorAll('[data-bar]').forEach((e) => e.removeAttribute('data-bar'))); n = await strips.count(); }
  const d = await everyDrop(p, 'main'); slides += d.n; d.names.forEach((x) => names.add(`${m} › ${x}`)); good += d.n * 4; d.wrong.forEach((x) => ok(false, x, m));
};
const only = process.argv[4]?.split(',');
for (const m of only ?? MODULES) { console.log(`  .. ${m}: ${bars} bars, ${slides} sliders so far, ${bad} failed`); await p.evaluate((x) => { location.hash = x; }, m); await p.waitForTimeout(1300); await page(m);
  // Every part of a tool has bars and sliders of its own.
  const top = p.locator('main .liquid-segmented-strip:visible').first(); const parts = (await top.count()) ? await top.locator('[role="tab"]').count() : 0; for (let i = 0; i < parts; i += 1) { await top.locator('[role="tab"]').nth(i).click({ timeout: 3000 }).catch(() => {}); await p.waitForTimeout(800); await page(m); }
  if (m === 'settings') for (const x of await p.locator('.st-nav button').all()) { await x.click().catch(() => {}); await p.waitForTimeout(500); if ((await x.getAttribute('data-testid')) === 'settings-section-back') { await p.getByTestId('wall-w-dusk').click(); await p.waitForTimeout(500); } await page('settings'); }
}
ok(errors.length === 0, 'no errors', errors[0] ?? ''); ok(only || (bars >= 36 && slides >= 1), 'enough of them were found', `${bars} bars, ${slides} sliders`);
console.log([...names].join(' | ')); console.log(`${bars} bars, ${slides} sliders: ${good} ok, ${bad} failed`); await b.close(); process.exit(bad ? 1 : 0);
