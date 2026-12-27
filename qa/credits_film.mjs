// The whole film of the credits in 3D, picture by picture, with a clock the test moves: no flash, no black picture, no jump, neither when
// it runs by itself nor when the parts are pressed one after the other, forwards and back.   node credits_film.mjs [theme-mode] [WxH]
import fs from 'node:fs'; import { launch, setTheme, BASE, rpc } from './lib.mjs';
const [tm = 'glassmorphism-dark', wh = '640x400'] = process.argv.slice(2); const [theme, mode] = tm.split('-'), [width, height] = wh.split('x').map(Number); fs.mkdirSync('s43', { recursive: true });
let bad = 0, good = 0; const ok = (v, m, x = '') => { v ? good++ : bad++; console.log(v ? '  ok  ' : '  FAIL', m, v ? '' : x); };
await setTheme(theme, mode, { reduced_motion: false, animation_intensity: 'fluid' }); const b = await launch(); const eye = await (await b.newContext()).newPage();
const STEP = 50;
async function film(name, start, total, jumps = {}) {
  const c = await b.newContext({ viewport: { width, height } }); await c.addInitScript(() => localStorage.setItem('nexus.tool3d', 'always')); await c.addInitScript({ path: new URL('./stopped_clock.js', import.meta.url).pathname }); const p = await c.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { if (m.type() === 'error' && !/accounts\.google|Failed to load|ERR_/.test(m.text())) errs.push(m.text().slice(0, 160)); });
  await p.goto(`${BASE}/#settings`); await p.getByTestId('settings-section-about').click(); await p.getByTestId('settings-open-credits-btn').click(); await p.waitForFunction(() => document.querySelector('[data-testid="credits-space"]')?.dataset.on === 'true', null, { timeout: 120000 }); await p.waitForTimeout(1000);
  const press = (a) => p.evaluate((x) => document.querySelector(`[data-testid="credits-act-${x}"]`).click(), a); await p.evaluate(() => window.__tm.freeze()); await press(start); await eye.evaluate(() => { window.last = null; window.rows = []; });
  for (let t = 0; t <= total; t += STEP * 2) {
    for (const k of [t, t + STEP]) { if (jumps[k]) await press(jumps[k]); await p.evaluate((ms) => window.__tm.step(ms), STEP); }
    await p.evaluate(() => window.__tm.idle()); const shot = await p.screenshot({ type: 'jpeg', quality: 80 }); if (t % 2000 === 0) fs.writeFileSync(`s43/film-${name}-${String(t).padStart(5, '0')}.jpg`, shot);
    await eye.evaluate(async ([d, t]) => { const im = new Image(); im.src = `data:image/jpeg;base64,${d}`; await im.decode(); const v = document.createElement('canvas'); v.width = 160; v.height = 100; const x = v.getContext('2d', { willReadFrequently: true }); x.drawImage(im, 0, 0, 160, 100); const q = x.getImageData(0, 0, 160, 100).data, g = new Float32Array(16000); let sum = 0, white = 0, diff = 0; for (let i = 0; i < 16000; i += 1) { g[i] = 0.3 * q[i * 4] + 0.59 * q[i * 4 + 1] + 0.11 * q[i * 4 + 2]; sum += g[i]; if (g[i] > 245) white += 1; if (window.last) diff += Math.abs(g[i] - window.last[i]); } window.rows.push([t, sum / 16000, white / 16000, diff / 16000]); window.last = g; }, [shot.toString('base64'), t]);
  }
  const rows = await eye.evaluate(() => window.rows), D = rows.map((r) => r[3]), jump = [];
  for (let i = 2; i < rows.length - 2; i += 1) { const near = [D[i - 2], D[i - 1], D[i + 1], D[i + 2]].sort((a, z) => a - z), mid = (near[1] + near[2]) / 2; if (D[i] > 5 && D[i] > 3 * mid + 2) jump.push(`${rows[i][0]} ms: ${D[i].toFixed(1)} beside ${mid.toFixed(1)}`); }
  ok(rows.every((r) => r[1] > 6), `${name}: never black`, rows.filter((r) => r[1] <= 6).map((r) => r[0]).join()); ok(rows.every((r) => r[2] < 0.35), `${name}: never a white flash`); ok(!jump.length, `${name}: no jump in ${rows.length} pictures`, jump.join(' | ')); ok(!errs.length, `${name}: no errors`, errs[0]);
  ok(await p.evaluate(() => document.querySelectorAll('.cr-sequence').length) === 1, `${name}: only one text at the end`); await c.close();
}
await film('all of it', 'name', 25000);
await film('pressed fast', 'name', 9000, { 1000: 'pair', 1500: 'assistants', 2000: 'cast', 2500: 'pair', 3000: 'name' });
await film('backwards', 'cast', 16000, { 4000: 'assistants', 8000: 'pair', 12000: 'name' });
await film('again', 'cast', 9500, { 5000: 'name' });
// turned around mid-flight, pressed again where it already stands, sent across and back: still one flight
await film('interrupted', 'name', 11000, { 700: 'pair', 1400: 'pair', 2100: 'name', 2800: 'cast', 3500: 'assistants', 4200: 'assistants', 4900: 'pair', 5600: 'name', 6300: 'cast' });
await rpc('settings_reset'); await b.close(); console.log(`\n${good} ok, ${bad} failed`); process.exit(bad ? 1 : 0);
