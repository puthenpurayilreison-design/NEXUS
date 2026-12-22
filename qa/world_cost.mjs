// What each world of Living Art costs, on this computer's processor: node qa/world_cost.mjs [ids] [WxH] [tier] [name of the pictures]
// Needs vite on 5199, like world.mjs. Numbers are for comparing before and after, not frame rates of a graphics card.
import fs from 'fs';
import { launch } from './lib.mjs';
const [ids = 'wolf,blackhole,clockwork', size = '900x600', tier = 'high', name = 'now'] = process.argv.slice(2); const [w, h] = size.split('x');
fs.mkdirSync('/tmp/worlds', { recursive: true }); const b = await launch();
for (const id of ids.split(',')) {
  const p = await b.newPage({ viewport: { width: +w, height: +h } }); p.on('pageerror', (e) => console.log('ERROR', e.message)); p.on('console', (m) => { if (m.type() === 'error') console.log('ERROR', m.text().slice(0, 500)); });
  await p.clock.setFixedTime(new Date('2026-12-23T22:10:08')); // the same moon in every picture
  await p.goto(`http://127.0.0.1:5199/dev/world.html?id=${id}&w=${w}&h=${h}&tier=${tier}`); await p.waitForFunction(() => window.ready, null, { timeout: 60000 });
  if (id === 'wolf') await p.waitForFunction(() => { let ok = false; window.world.scene.traverse((o) => { if (o.userData.animal) ok = true; }); return ok; }, null, { timeout: 90000 });
  const r = await p.evaluate(() => {
    const gl = window.renderer.getContext(), px = new Uint8Array(4), mid = (a) => a.sort((x, y) => x - y)[a.length >> 1]; const now = () => window.performance.timeOrigin + window.performance.now();
    const most = window.world.maxPixels; if (most) window.renderer.setPixelRatio(Math.min(1, Math.sqrt(most / (innerWidth * innerHeight))));
    window.step(8, 160); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const draw = [], think = []; let tris = 0, calls = 0;
    for (let i = 0; i < 10; i += 1) { const a = now(); window.world.update({ dt: 1 / 60, t: (window.state.t += 1 / 60), px: 0, py: 0, inside: false, calm: false, pace: 1 }); const c = now(); window.renderer.render(window.world.scene, window.world.camera); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); const d = now(); think.push(c - a); draw.push(d - c); tris += window.renderer.info.render.triangles; calls += window.renderer.info.render.calls; }
    return { draw: mid(draw), think: mid(think), all: draw.reduce((x, y) => x + y) / draw.length, tris: tris / 10, calls: calls / 10, url: document.getElementById('c').toDataURL('image/png') };
  });
  fs.writeFileSync(`/tmp/worlds/${name}-${id}.png`, Buffer.from(r.url.split(',')[1], 'base64'));
  console.log(id.padEnd(10), tier, 'picture', r.all.toFixed(0), 'ms on average,', r.draw.toFixed(0), 'in the middle; thinking', r.think.toFixed(2), 'ms;', Math.round(r.calls), 'calls,', Math.round(r.tris), 'triangles'); await p.close();
}
await b.close();
