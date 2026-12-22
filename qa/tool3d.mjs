// Pictures of the 3D scenes of the tools, step by step: node qa/tool3d.mjs press WxH '[[data, seconds], ...]' [background]
// Needs vite on 5199, like world.mjs. Writes /tmp/worlds/<tool>-<n>.png.
import fs from 'fs';
import { launch } from './lib.mjs';
const [tool, size = '520x360', list = '[[{},1]]', bg = '#0d1220'] = process.argv.slice(2);
const [w, h] = size.split('x').map(Number); const steps = JSON.parse(list);
fs.mkdirSync('/tmp/worlds', { recursive: true });
const b = await launch(); const p = await b.newPage({ viewport: { width: w, height: h } });
p.on('pageerror', (e) => console.log('ERROR', e.message)); p.on('console', (m) => { if (['error', 'warning'].includes(m.type()) && !/GPU stall|swiftshader/i.test(m.text())) console.log(m.type(), m.text().slice(0, 900)); });
await p.goto(`http://127.0.0.1:5199/dev/world.html?tool=${tool}&w=${w}&h=${h}&tier=medium&bg=${encodeURIComponent(bg)}&data=${encodeURIComponent(JSON.stringify(steps[0][0]))}`);
await p.waitForFunction(() => window.ready, null, { timeout: 60000 });
let n = 0;
for (const [d, s, pt] of steps) {
  const r = await p.evaluate(([d, s, pt]) => { Object.assign(window.data, d); if (pt) Object.assign(window.state, { px: pt[0], py: pt[1], inside: true }); const ms = window.step(s, Math.max(1, Math.round(s * 30))); return [Math.round(ms), window.renderer.info.render.triangles]; }, [d, s, pt]);
  await p.screenshot({ path: `/tmp/worlds/${tool}-${n}.png` }); console.log(tool, n, r.join(' ms, '), 'triangles'); n += 1;
}
await b.close();
