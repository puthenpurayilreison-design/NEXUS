// The living scenes: do they start, also with Windows animations off, and do they ever jump?
//   node living.mjs [scenes] [report|test]
import fs from 'fs';
import { launch, setTheme, rpc, soon, BASE } from './lib.mjs';
const scenes = (process.argv[2] && process.argv[2] !== 'all' ? process.argv[2] : 'moon,sun,jellyfish,planets,butterflies,lifeforms,aurora,nebula,koi,whale,starlings,forest,crystal,stardust,wolf,blackhole,clockwork').split(',');
let ok = 0; let bad = 0; const is = (c, m, x = '') => { if (c) { ok += 1; console.log('  ok  ', m, x); } else { bad += 1; console.log('  FAIL', m, x); } };
fs.mkdirSync('living', { recursive: true });
await rpc('settings_reset'); await setTheme('glassmorphism', 'light');
const b = await launch();
// Draws what is on the screen now, small, and says how much it differs from the last time.
const probe = () => {
  const c = document.createElement('canvas'); c.width = c.height = 48; const g = c.getContext('2d', { willReadFrequently: true });
  const st = document.querySelector('[data-testid="living-art-stage"]');
  const all = []; let last = null; let on = true; let n = 0; let was = 0;
  const step = (now) => {
    if (!on) return;
    n += 1; g.globalAlpha = 1; g.fillStyle = '#000'; g.fillRect(0, 0, 48, 48);
    for (const x of st.querySelectorAll('canvas')) { const a = Number(getComputedStyle(x).opacity); if (a > 0.01 && x.width > 2) { g.globalAlpha = a; g.drawImage(x, 0, 0, 48, 48); } }
    const d = g.getImageData(0, 0, 48, 48).data; if (last) { let s = 0; let light = 0; for (let i = 0; i < d.length; i += 4) { s += Math.abs(d[i] - last[i]) + Math.abs(d[i + 1] - last[i + 1]) + Math.abs(d[i + 2] - last[i + 2]); light += d[i + 1]; } // After a pause of the computer the same movement is a longer step: counted for the time it took, from 15 pictures a second down.
      all.push([s / 6912 / Math.max(1, (now - was) / 66), light / 2304, window.__mark ?? '']); }
    last = d; was = now; requestAnimationFrame(step);
  };
  requestAnimationFrame(step); window.__stop = () => { on = false; return all; };
};
for (const sc of scenes) {
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' }); // Windows: animation effects off
  const p = await ctx.newPage(); const err = []; p.on('pageerror', (e) => err.push(e.message));
  await p.addInitScript((s) => localStorage.setItem('nexus.livingart.v1', JSON.stringify({ enabled: true, scene: s, intensity: 'balanced', quality: 'auto', autoEvolve: true })), sc);
  await p.goto(`${BASE}/?l${sc}#nvt-debug`); await p.waitForSelector('[data-testid="living-art-stage"]'); await p.waitForTimeout(4500);
  const dbg = () => p.evaluate(() => { const d = window.__NEXUS_LA_DEBUG; return d ? { state: d.state, r: d.renderer, frames: d.frames, gl: d.glStatus, tier: d.tier, err: d.frameErrors } : null; });
  const a = await dbg(); const tMove = Date.now(); let z = a; while (!(z?.frames > (a?.frames ?? 0) + 2) && Date.now() - tMove < 20000) { await p.waitForTimeout(500); z = await dbg(); } console.log(sc, 'moved after', Date.now() - tMove, 'ms'); // wait for the frames themselves, same count judged
  console.log(sc, JSON.stringify(z)); is(z?.state === 'running' && z.frames > a.frames + 2, `${sc}: it moves, also with Windows animations off`, `${z?.frames - a?.frames} frames waited for`);
  const at = await p.locator('[data-testid="living-art-stage"]').boundingBox(); const mark = (m) => p.evaluate((x) => { window.__mark = x; }, m);
  await p.evaluate(probe); await mark('alone'); await p.waitForTimeout(3000);
  await mark('pointer'); for (let i = 0; i < 3; i += 1) { await p.mouse.move(at.x - 60, at.y + 100); await p.mouse.move(at.x + 200, at.y + 130, { steps: 14 }); await p.mouse.move(at.x + 320, at.y + 60, { steps: 8 }); }
  // A click opens the whole window; there a click is for the scene. The picture gets another shape, so this part is not measured for jumps.
  await mark('full'); await p.mouse.click(at.x + 110, at.y + 110); await p.waitForSelector('[data-testid="la-full"]'); await p.waitForTimeout(900); await p.mouse.click(700, 400); await p.waitForTimeout(900); await p.keyboard.press('Escape'); await p.waitForTimeout(1500); await p.mouse.move(20, 600);
  await mark('size'); await p.setViewportSize({ width: 1300, height: 860 }); await p.waitForTimeout(500); await p.setViewportSize({ width: 1440, height: 900 }); await p.waitForTimeout(500);
  await mark('phase'); for (let i = 0; i < 3; i += 1) { await p.evaluate(() => window.__NVT_DEBUG.nextPhase()); await p.waitForTimeout(3200); }
  await mark('theme'); await p.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark')); await p.waitForTimeout(900); await p.evaluate(() => document.documentElement.setAttribute('data-theme', 'light')); await p.waitForTimeout(900);
  const seen = await p.evaluate(() => window.__stop()); const all = seen; const by = {};
  // The hand far away in the whole window does not lean the small pane. Its own round: in the corner the camera of a scene looks elsewhere.
  await p.mouse.click(at.x + 110, at.y + 110); await p.waitForSelector('[data-testid="la-full"]'); await p.waitForTimeout(700); await p.mouse.move(1380, 860, { steps: 4 }); await p.keyboard.press('Escape'); await p.waitForTimeout(1200);
  const flat = await p.evaluate(() => { const e = document.querySelector('.la-pane'); return [e.style.getPropertyValue('--lx'), e.style.getPropertyValue('--ly'), getComputedStyle(document.querySelector('.la-artwork')).transform]; }); is(Number(flat[0] || 0) === 0 && Number(flat[1] || 0) === 0 && /^none$|^matrix\(1, 0, 0, 1, 0, 0\)$/.test(flat[2]), `${sc}: closed again, the picture lies flat in its place`, flat.join(' '));
  for (const [d, light, m] of all) { (by[m] ??= []).push(d); }
  is((by.alone ??= []).length > 0, `${sc}: draws while nobody touches it`); if (!by.alone.length) by.alone.push(0);
  const calm = [...by.alone].sort((x, y) => x - y)[Math.floor(by.alone.length * 0.9)];
  const top = Object.fromEntries(Object.entries(by).map(([m, v]) => [m, +Math.max(...v).toFixed(2)]));
  const few = by.alone.length < 45; // under 15 a second every step is big
  // In the whole window the picture is wider and shows more of its dark background: that may be half as light, never black.
  const dark = Math.min(...all.map((x) => (x[2] === 'full' ? x[1] / 0.65 : x[1]))) / (all.map((x) => x[1]).sort((x, y) => x - y)[all.length >> 1] || 1);
  is(Object.entries(top).every(([k, v]) => k === 'full' || few || v < Math.max(9, calm * 6)), `${sc}: no jumps${few ? ' (not judged here: too few pictures a second, see world_steps.mjs)' : ''}`, `normal ${calm.toFixed(2)}, worst ${JSON.stringify(top)}, frames ${all.length}`);
  is(dark > 0.6, `${sc}: never goes black`, dark.toFixed(2)); is(err.length === 0, `${sc}: no errors`, err[0] ?? '');
  // away and back, and from one scene to the next
  // How it is drawn when the page is left: at the first look a slow computer still shows the flat picture, while the 3D one is made.
  const was = await dbg();
  await p.evaluate(() => { location.hash = 'settings'; }); await p.waitForTimeout(900); await p.evaluate(() => { location.hash = 'home'; }); const t0 = Date.now(); let moved = false;
  while (!moved && Date.now() - t0 < 20000) { const x = await dbg(); await p.waitForTimeout(700); const y = await dbg(); moved = x?.state === 'running' && y?.state === 'running' && y.frames > x.frames && x.r === was.r; }
  is(moved, `${sc}: moves again after another page`, `${Date.now() - t0} ms`);
  await p.locator('[data-testid="living-art-stage"]').screenshot({ path: `living/${sc}.png` });
  await ctx.close();
}
// The switch in NEXUS is the one that stops it: there is one picture then, with everything in its place. Three scenes were a black pane for as
// long as nothing moved, because nobody drew them when they were ready, and the wolf's hill had no wolf.
{ const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  const look = (p) => p.evaluate(() => { const c = document.createElement('canvas'); c.width = c.height = 32; const g = c.getContext('2d', { willReadFrequently: true }); for (const x of document.querySelectorAll('[data-testid="living-art-stage"] canvas')) { const a = Number(getComputedStyle(x).opacity); if (a > 0.01 && x.width > 2) { g.globalAlpha = a; g.drawImage(x, 0, 0, 32, 32); } } const d = g.getImageData(0, 0, 32, 32).data, v = []; for (let i = 0; i < d.length; i += 4) v.push(d[i] + d[i + 1] + d[i + 2]); return { span: Math.max(...v) - Math.min(...v), all: v.join() }; });
  for (const sc of scenes) { const p = await ctx.newPage(); await p.addInitScript((s) => localStorage.setItem('nexus.livingart.v1', JSON.stringify({ enabled: true, scene: s, intensity: 'balanced', quality: 'auto', autoEvolve: true, reducedMotion: true })), sc);
    // The wolf comes after its hill. It is held back until the hill has been looked at: on a slow computer it was there before the first look.
    let free = () => undefined, held = 0; if (sc === 'wolf') { const gate = new Promise((go) => { free = go; }); await p.route(/assets\/coatKit-/, async (r) => { held += 1; await gate; return r.continue(); }); }
    await p.goto(`${BASE}/?still${sc}`); const there = await p.waitForSelector('[data-testid="living-art-stage"][data-shown]', { timeout: 40000 }).then(() => true, () => false); await p.waitForTimeout(400); const first = await look(p);
    is(there && first.span > 60, `${sc}: standing still it is a picture, not an empty pane`, `from the darkest to the lightest point ${first.span}`);
    if (sc === 'wolf') { free(); is(held > 0 && await soon(async () => (await look(p)).all !== first.all, 60000), 'wolf: and when the wolf is there, it is in the picture', `held ${held}`); }
    const a = await p.evaluate(() => window.__NEXUS_LA_DEBUG); await p.waitForTimeout(700); const z = await p.evaluate(() => window.__NEXUS_LA_DEBUG); is(z.state === 'paused-motion' && z.frames === a.frames, `${sc}: it stands still`, z.renderer);
    await p.locator('[data-testid="living-art-stage"]').screenshot({ path: `living/still-${sc}.png` }); await p.close(); }
  await ctx.close(); }
await rpc('settings_reset'); await b.close(); console.log(`\n${ok} ok, ${bad} failed`); process.exit(bad ? 1 : 0);
