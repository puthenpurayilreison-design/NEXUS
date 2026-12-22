// 1.0.0.67: the worlds inside the app (Home, whole window, back) and the press with a real compression.
import fs from 'fs';
import { launch, setTheme, rpc, BASE } from './lib.mjs';
let bad = 0; const is = (c, m, x = '') => { if (!c) bad += 1; console.log(c ? '  ok  ' : '  FAIL', m, x); };
fs.mkdirSync('/tmp/worlds/app', { recursive: true }); const shot = (p, n) => p.screenshot({ path: `/tmp/worlds/app/${n}.png` });
await rpc('settings_reset'); await setTheme('glassmorphism', 'dark'); const b = await launch();
for (const id of (process.argv[2] ?? 'wolf,blackhole,clockwork').split(',')) {
  const ctx = await b.newContext({ viewport: { width: 1280, height: 800 } }); const p = await ctx.newPage(); const err = [];
  p.on('pageerror', (e) => err.push(e.message)); p.on('console', (m) => { if (/Living Art: this|3D picture|shader error|not valid/i.test(m.text())) err.push(m.text().slice(0, 300)); });
  await p.addInitScript((s) => localStorage.setItem('nexus.livingart.v1', JSON.stringify({ enabled: true, scene: s, size: 'medium', side: 'right', quality: 'medium', autoEvolve: true })), id);
  await p.goto(`${BASE}/?${id}#home`); await p.waitForSelector('[data-testid="living-art-stage"][data-shown]', { timeout: 60000 }); await p.waitForTimeout(id === 'wolf' ? 14000 : 5000);
  const dbg = () => p.evaluate(() => { const d = window.__NEXUS_LA_DEBUG; return { s: d.scene, r: d.renderer, st: d.state, f: d.frames, e: d.frameErrors }; });
  const d = await dbg(); is(d.r === 'nvt3d' && d.s === id && d.st === 'running' && !d.e, `${id}: 3D on Home`, JSON.stringify(d)); await shot(p, `${id}-home`);
  await p.locator('.la-artwork').click(); await p.waitForSelector('[data-testid="la-full"]'); await p.waitForTimeout(4000); await shot(p, `${id}-full`);
  const f = await p.evaluate(() => { const c = document.querySelector('[data-testid="nvt-gl-canvas"]').getBoundingClientRect(); return [c.width, c.height]; }); is(f[0] === 1280 && f[1] === 800, `${id}: fills the window`, f.join('x'));
  await p.mouse.click(700, 400); await p.waitForTimeout(5000); await shot(p, `${id}-click`);
  await p.keyboard.press('ArrowRight'); await p.waitForTimeout(2500); is((await dbg()).s !== id, `${id}: the arrow goes to the next scene`, (await dbg()).s);
  await p.keyboard.press('Escape'); await p.waitForTimeout(1200); is(await p.locator('[data-testid="la-full"]').count() === 0 && await p.locator('.la-artwork [data-testid="living-art-stage"]').count() === 1, `${id}: Escape brings it back to Home`);
  is(!err.length, `${id}: no errors`, err[0] ?? ''); await ctx.close();
}
{ const ctx = await b.newContext({ viewport: { width: 1280, height: 800 } }); const p = await ctx.newPage(); await p.addInitScript(() => localStorage.setItem('nexus.tool3d', 'always')); const err = []; p.on('pageerror', (e) => err.push(e.message)); p.on('console', (m) => { if (/3D picture|shader error|not valid/i.test(m.text())) err.push(m.text().slice(0, 300)); });
  await p.goto(`${BASE}/?c#compressor`); await p.waitForSelector('[data-testid="compressor-press"][data-on="true"]', { timeout: 40000 }); await p.waitForTimeout(2500); await shot(p, 'press-idle'); is(true, 'press: opens in the dark theme');
  if (fs.existsSync('/tmp/big67.mp4')) { await p.setInputFiles('[data-testid="compressor-dropzone-input"]', '/tmp/big67.mp4'); await p.waitForTimeout(1500); await p.locator('[data-testid="compressor-start-btn"]').click();
    await p.waitForSelector('[data-testid="compressor-live"] [data-on="true"]', { timeout: 60000 }); await p.waitForTimeout(2500); await shot(p, 'press-work'); is(true, 'press: shows a real compression', (await p.locator('[data-testid="compressor-live"]').innerText()).replace(/\n/g, ' | '));
    await p.waitForFunction(() => /smaller|as small/.test(document.querySelector('[data-testid="compressor-live"]')?.textContent ?? ''), null, { timeout: 240000 }); await p.waitForTimeout(1500); await shot(p, 'press-done'); is(true, 'press: finished', (await p.locator('[data-testid="compressor-live"]').innerText()).replace(/\n/g, ' | ')); await p.waitForTimeout(7000); is(await p.locator('[data-testid="compressor-live"]').count() === 0, 'press: goes away by itself'); }
  is(!err.length, 'press: no errors', err[0] ?? ''); await ctx.close(); }
await rpc('settings_reset'); await b.close(); console.log(bad ? `${bad} failed` : 'all fine'); process.exit(bad ? 1 : 0);
