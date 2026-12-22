// Pictures of the worlds of Living Art, frame by frame, without the app and without a graphics card.
//   (cd application/frontend && npx vite --port 5199) &   node qa/world.mjs wolf [WxH] [tier] [seconds,...]
// "click" in the list of seconds clicks the middle, "p0.5:0.2" moves the pointer there, "wait" waits for the animal.
import fs from 'fs';
import { launch } from './lib.mjs';
const [id, size = '720x480', tier = 'medium', list = 'wait,1,3'] = process.argv.slice(2);
const [w, h] = size.split('x');
fs.mkdirSync('/tmp/worlds', { recursive: true });
const b = await launch();
for (const one of id.split(',')) {
  const p = await b.newPage({ viewport: { width: Number(w), height: Number(h) } });
  p.on('pageerror', (e) => console.log('ERROR', e.message)); p.on('console', (m) => { if (['error', 'warning'].includes(m.type()) && !/GPU stall|swiftshader/i.test(m.text())) console.log(m.type(), m.text().slice(0, 600)); });
  await p.goto(`http://127.0.0.1:5199/dev/world.html?id=${one}&w=${w}&h=${h}&tier=${tier}`);
  await p.waitForFunction(() => window.ready, null, { timeout: 60000 });
  let n = 0;
  for (const s of list.split(',')) {
    if (s === 'click') { await p.evaluate(() => window.world.click?.(window.state.px, window.state.py)); continue; }
    if (s === 'calm') { await p.evaluate(() => { window.state.calm = true; }); continue; }
    if (s === 'wait') { await p.waitForFunction(() => { let ok = false; window.world.scene.traverse((o) => { if (o.userData.animal) ok = true; }); return ok; }, null, { timeout: 90000 }); continue; }
    if (s[0] === 'p') { const [x, y] = s.slice(1).split(':').map(Number); await p.evaluate(([x, y]) => Object.assign(window.state, { px: x, py: y, inside: true }), [x, y]); continue; }
    const r = await p.evaluate(async (sec) => { const ms = window.step(sec, Math.max(1, Math.round(sec * 20))); const i = window.renderer.info; return { ms: Math.round(ms), calls: i.render.calls, tris: i.render.triangles, url: document.getElementById('c').toDataURL('image/jpeg', 0.9) }; }, Number(s));
    fs.writeFileSync(`/tmp/worlds/${one}-${n}.jpg`, Buffer.from(r.url.split(',')[1], 'base64'));
    console.log(one, n, `${s}s`, r.calls, 'calls', r.tris, 'triangles', r.ms, 'ms'); n += 1;
  }
  await p.close();
}
await b.close();
