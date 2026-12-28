// The credits as a thing that lives: opened again and again, paused, hidden, pressed like mad, resized, without 3D, without its pictures,
// with the graphics card taken away.   node credits_life.mjs
import { launch, setTheme, BASE, rpc, soon } from './lib.mjs';
let bad = 0, good = 0; const ok = (v, m, x = '') => { v ? good++ : bad++; console.log(v ? '  ok  ' : '  FAIL', m, v ? '' : JSON.stringify(x)); };
await setTheme('glassmorphism', 'dark', { reduced_motion: false, animation_intensity: 'fluid' }); const b = await launch({ args: ['--js-flags=--expose-gc'] });
async function room({ size = [1280, 800], three = false, init = null, block = null } = {}) {
  const c = await b.newContext({ viewport: { width: size[0], height: size[1] } }); if (three) await c.addInitScript(() => localStorage.setItem('nexus.tool3d', 'always')); if (init) await c.addInitScript(init); if (block) await c.route(block, (r) => r.abort());
  const p = await c.newPage(), t = (id) => p.getByTestId(id), errs = []; p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { if (m.type() === 'error' && !/accounts\.google|Failed to load|ERR_/.test(m.text())) errs.push(m.text().slice(0, 160)); });
  await p.goto(`${BASE}/#settings`); await t('settings-section-about').click(); const open = async () => { await t('settings-open-credits-btn').click(); await t('nexus-about-modal').waitFor(); }; const close = async () => { await p.keyboard.press('Escape'); await t('nexus-about-modal').waitFor({ state: 'detached' }); };
  return { p, t, errs, open, close, act: () => t('nexus-about-modal').getAttribute('data-act'), shut: () => c.close() };
}
{ // without 3D: standing pictures, the same film
  const r = await room(); await r.open(); const box = await r.t('nexus-about-close-btn').boundingBox(); ok(box.x > 1200 && box.y < 40, 'the close button is in its corner', box);
  ok(await soon(() => r.p.locator('.cr-night img').evaluateAll((l) => l.some((i) => i.naturalWidth > 1000))), 'a picture is there without 3D');
  ok(await soon(async () => (await r.act()) === 'pair'), 'it goes on by itself'); ok(await r.t('credits-leaving').count() === 1 || await soon(async () => (await r.t('credits-leaving').count()) === 0), 'the words hand over');
  await r.p.waitForTimeout(800); await r.t('credits-play').click(); const fill = () => r.p.evaluate(() => document.querySelector('.cr-nav [aria-current] i').getAnimations({ subtree: true })[0]?.currentTime ?? -1); /* the browser stops an animation at its next picture */ await r.p.waitForTimeout(300); const a = await fill(); await r.p.waitForTimeout(7500); ok(await r.act() === 'pair' && Math.abs((await fill()) - a) < 2, 'paused stays paused, longer than the part lasts', [await r.act(), a, await fill()]);
  await r.p.evaluate(() => document.activeElement.blur()); await r.p.keyboard.press('Space'); ok(await soon(async () => (await r.act()) === 'assistants', 9000), 'the space bar goes on');
  await r.p.evaluate(() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }); await r.p.waitForTimeout(8200); ok(await r.act() === 'assistants', 'hidden, it waits'); await r.p.evaluate(() => { Object.defineProperty(document, 'hidden', { value: false, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }); ok(await soon(async () => (await r.act()) === 'cast', 9000), 'and goes on when it is seen again');
  await soon(() => r.p.evaluate(() => !document.querySelector('.cr').getAnimations({ subtree: true }).some((x) => x.playState === 'running'))); const icon = await r.p.locator('.cr-icon').boundingBox(); ok(icon.y >= 0, 'the end begins inside the window', icon); await r.p.locator('.cr').evaluate((e) => e.scrollTo(0, 1e5)); const last = await r.p.locator('.cr-copy').boundingBox(), nav = await r.p.locator('.cr-nav').boundingBox(); ok(last.y + last.height < nav.y, 'its last line can be read above the controls', [last, nav]);
  for (let i = 0; i < 40; i += 1) await r.p.keyboard.press(i % 7 === 3 ? 'ArrowLeft' : i % 11 === 5 ? 'Space' : 'ArrowRight'); await r.t('credits-act-pair').click(); ok(await soon(async () => (await r.act()) === 'pair' && (await r.p.locator('.cr-sequence').count()) === 1, 6000), 'forty presses leave one text', await r.p.locator('.cr-sequence').count()); await r.close();
  await r.p.waitForTimeout(500); ok(!(await r.p.evaluate(() => document.getAnimations().some((x) => x.effect?.target?.closest?.('.cr')))), 'nothing goes on after it is closed'); ok(!r.errs.length, 'no errors without 3D', r.errs); await r.shut();
}
for (const [w, h] of [[390, 844], [700, 420], [2560, 1080]]) { const r = await room({ size: [w, h] }); await r.open(); const out = []; for (const a of ['name', 'pair', 'assistants', 'cast']) { await r.t(`credits-act-${a}`).click(); await r.p.waitForTimeout(3600); out.push(...await r.p.evaluate((a) => [...document.querySelectorAll('.cr-sequence:not([data-leaving]) :is(h2, b, .cr-note, .cr-tile, .cr-list, .cr-close)')].filter((e) => { const q = e.getBoundingClientRect(); return q.left < -1 || q.right > innerWidth + 1 || q.top < -1; }).map((e) => `${a} ${e.className || e.tagName}`), a)); } ok(!out.length, `everything inside at ${w}x${h}`, out); await r.shut(); }
{ const r = await room({ block: '**/credits/**' }); await r.open(); await r.p.waitForTimeout(600); ok(await r.t('credit-row-1').isVisible() && !(await r.p.locator('.cr-night img:visible').count()), 'without its pictures there is no broken frame'); ok(!r.errs.length, 'and no error', r.errs); await r.shut(); }
{ // 3D, small, because here the processor draws it
  const r = await room({ size: [480, 300], three: true, init: () => { const g = HTMLCanvasElement.prototype.getContext; window.__gl = []; HTMLCanvasElement.prototype.getContext = function (k, ...a) { const c = g.call(this, k, ...a); if (c && /webgl/.test(k) && !window.__gl.includes(c)) window.__gl.push(c); return c; }; } });
  await r.open(); const on = () => r.t('credits-space').getAttribute('data-on'); ok(await soon(async () => (await on()) === 'true', 60000), 'the 3D comes in');
  ok(await soon(() => r.p.evaluate(() => !document.querySelector('.cr-night'))), 'and the standing picture under it goes');
  await r.p.evaluate(() => { const c = window.__gl.at(-1); window.__lost = c.getExtension('WEBGL_lose_context'); window.__lost.loseContext(); }); ok(await soon(async () => (await on()) === 'false' && (await r.p.locator('.cr-night').count()) === 1), 'the graphics card is taken away: the picture is back'); ok(await soon(async () => (await on()) === 'true', 60000), 'and the 3D after it');
  for (const [w, h] of [[700, 400], [360, 480], [480, 300]]) { await r.t('credits-act-pair').evaluate((e) => e.click()); await r.p.setViewportSize({ width: w, height: h }); let s = 9; await soon(async () => (s = await r.p.evaluate(() => { const c = document.querySelector('.cr canvas'); return Math.abs(c.width / c.height - innerWidth / innerHeight); })) < 0.03); ok(s < 0.03, `resized in the middle of a passage: ${w}x${h}`, s); await r.t('credits-act-name').evaluate((e) => e.click()); }
  await r.close(); const heap = async () => { await r.p.evaluate(() => { gc(); gc(); }); return r.p.evaluate(() => performance.memory.usedJSHeapSize / 1e6); };
  const alive = () => r.p.evaluate(() => window.__gl.filter((c) => !c.isContextLost()).length); const g0 = await alive(), marks = [];
  for (let i = 0; i < 12; i += 1) { await r.open(); await soon(async () => (await on()) === 'true', 60000); if (i % 3 === 0) await r.p.keyboard.press('ArrowRight'); await r.close(); if (i % 4 === 3) { await r.p.waitForTimeout(600); marks.push(await heap()); } }
  ok(await alive() <= g0, 'no graphics context is left behind after 12 openings', [g0, await alive()]); ok(marks[2] - marks[0] < 4, `memory stays: ${marks.map((x) => x.toFixed(1)).join(', ')} MB`, marks); ok(!r.errs.length, 'no errors with 3D', r.errs.slice(0, 3)); await r.shut();
}
{ // passages overlap, turn around, pause and reopen without a cut (no 3D: the same film)
  await setTheme('glassmorphism', 'dark', { reduced_motion: false, animation_intensity: 'fluid' }); const r = await room(); await r.open(); await r.p.waitForTimeout(1700);
  const round = () => r.t('nexus-about-modal').getAttribute('data-round');
  // the words of one part are still there while the next one's arrive: never a moment without words
  const hole = await r.p.evaluate(async () => {
    document.querySelector('[data-testid="credits-act-pair"]').click();
    let worst = 1;
    for (let t = 0; t < 1800; t += 30) {
      await new Promise((res) => setTimeout(res, 30));
      let best = 0;
      for (const sec of document.querySelectorAll('.cr-sequence')) {
        const so = Number(getComputedStyle(sec).opacity);
        for (const el of sec.querySelectorAll('.cr-letter, .cr-person, .cr-note')) best = Math.max(best, so * Number(getComputedStyle(el).opacity));
      }
      if (t > 60) worst = Math.min(worst, best);
    }
    return worst;
  });
  ok(hole > 0.25, 'no moment without words in a passage', hole);
  // pressing the part it is already flying to does nothing; pressing it once landed replays it
  await r.t('credits-act-assistants').click(); await r.p.waitForTimeout(400); const r1 = await round();
  await r.t('credits-act-assistants').click(); await r.p.waitForTimeout(150);
  ok(await round() === r1 && await r.act() === 'assistants', 'the part it is flying to, pressed again, goes on', [r1, await round()]);
  // Landed means the passage is over too (the bar has run past it), not a fixed wait: on a slow computer the
  // leaving text and the passage finish when they finish, and the part must be pressed again before it goes on
  // by itself, so pause it there and the replay is pressed on a part that has truly landed.
  const landed = () => r.p.evaluate(() => [...document.querySelectorAll('.cr-nav [aria-current] i')].flatMap((i) => i.getAnimations({ subtree: true })).find((a) => a.effect.getTiming().duration === 7000)?.currentTime ?? 0);
  ok(await soon(async () => (await r.p.locator('.cr-sequence').count()) === 1 && (await landed()) >= 2700, 6000), 'and lands with one text', await r.p.locator('.cr-sequence').count());
  await r.t('credits-play').click(); await r.t('credits-act-assistants').click(); await r.p.waitForTimeout(150);
  ok(Number(await round()) === Number(r1) + 1, 'pressed once landed, it replays', [r1, await round()]);
  // forth and back faster than a fade: the part called back is itself again, never two of it
  await r.t('credits-act-pair').click(); await r.p.waitForTimeout(250);
  await r.t('credits-act-assistants').click(); await r.p.waitForTimeout(250);
  await r.t('credits-act-pair').click(); await r.p.waitForTimeout(250);
  const parts = await r.p.evaluate(() => [...document.querySelectorAll('.cr-sequence')].map((e) => e.dataset.part));
  ok(await r.act() === 'pair' && new Set(parts).size === parts.length && parts.length <= 4, 'called back mid-fade, no part twice', parts);
  ok(await soon(async () => (await r.p.locator('.cr-sequence').count()) === 1, 6000), 'and the stack settles to one text', await r.p.locator('.cr-sequence').count());
  // Paused in the middle of a passage, the leaving words stand exactly where they were. The two presses happen
  // in the page, on its own clock: a Playwright click waits for a still button, and on a slow computer that wait
  // can outlast the part itself — the film reaches the end, the button turns into Play again, and the click
  // restarts the film instead of pausing it (seen twice as ["1", "gone"]: the leaving cast, not the pair).
  const fade = () => r.p.evaluate(() => { const e = document.querySelector('[data-leaving]'); return e ? [e.dataset.part, getComputedStyle(e).opacity, !!document.querySelector('.cr').dataset.held] : 'gone'; });
  await r.p.evaluate(async () => { document.querySelector('[data-testid="credits-act-assistants"]').click(); await new Promise((res) => setTimeout(res, 300)); document.querySelector('[data-testid="credits-play"]').click(); });
  await r.p.waitForTimeout(200); const f1 = await fade(); await r.p.waitForTimeout(700);
  ok(f1 !== 'gone' && f1[0] === 'pair' && f1[2] && JSON.stringify(await fade()) === JSON.stringify(f1) && await r.act() === 'assistants', 'paused mid-passage, the fade stands still', [f1, await fade(), await r.act()]);
  await r.p.evaluate(() => document.querySelector('[data-testid="credits-play"]').click());
  ok(await soon(async () => (await r.p.locator('[data-leaving]').count()) === 0, 3000), 'and finishes when it goes on');
  // closed and opened again inside the fade: the same part goes on; after the fade, the film starts anew
  await r.t('credits-act-pair').click(); await r.p.waitForTimeout(600);
  await r.p.keyboard.press('Escape'); await r.p.waitForTimeout(120);
  await r.p.evaluate(() => document.querySelector('[data-testid="settings-open-credits-btn"]').click());
  await r.p.waitForTimeout(700);
  ok(await r.act() === 'pair', 'reopened inside the closing fade, the same part goes on', await r.act());
  await r.close(); await r.open(); await r.p.waitForTimeout(300);
  ok(await r.act() === 'name', 'opened after closing, it begins again', await r.act());
  ok(!r.errs.length, 'no errors through the passages', r.errs); await r.shut();
}
{ // Gold without 3D: the same passages, the standing pictures melt over a whole flight
  await setTheme('gold', 'dark', { reduced_motion: false, animation_intensity: 'fluid' }); const r = await room(); await r.open();
  ok(await r.p.evaluate(() => document.querySelector('.cr').hasAttribute('data-gold')), 'gold credits');
  await r.t('credits-act-assistants').click(); await r.p.waitForTimeout(300);
  const melt = await r.p.evaluate(() => [...document.querySelectorAll('.cr-night img')].map((i) => i.getAnimations().map((a) => a.effect.getTiming().duration)));
  ok(melt.length >= 2 && melt.flat().includes(2600), 'the pictures melt over the passage, together', melt);
  await r.t('credits-act-pair').click(); await r.p.waitForTimeout(150);
  ok(await r.t('nexus-about-modal').getAttribute('data-way') === '-1', 'backwards is backwards in gold too');
  ok(!r.errs.length, 'no errors in gold without 3D', r.errs); await r.shut();
}
{ // motion off: it stands, complete
  await setTheme('gold', 'dark', { reduced_motion: true }); const r = await room(); await r.open(); ok(await r.p.locator('[data-testid^="credit-row-"]').count() === 3 && !(await r.p.locator('.cr canvas').count()) && !(await r.p.locator('.cr-nav').count()), 'with motion off everything stands on one page'); ok(await soon(async () => !(await r.p.evaluate(() => document.querySelector('.cr').getAnimations({ subtree: true }).some((x) => x.playState === 'running'))), 1500), 'and nothing moves'); await r.shut();
}
await rpc('settings_reset'); await b.close(); console.log(`\n${good} ok, ${bad} failed`); process.exit(bad ? 1 : 0);
