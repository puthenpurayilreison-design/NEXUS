// The jump test at an exact 60 pictures a second, whatever the speed of this computer: node world_steps.mjs wolf,clockwork   (vite on 5199, like world.mjs)
import { launch } from './lib.mjs';
const b = await launch(); let bad = 0;
for (const id of process.argv[2].split(',')) {
  const p = await b.newPage({ viewport: { width: 260, height: 260 } }); await p.goto(`http://127.0.0.1:5199/dev/world.html?id=${id}&w=240&h=240&tier=low`); await p.waitForFunction(() => window.ready, null, { timeout: 60000 });
  if (/animals/.test(process.argv[3] ?? '')) await p.waitForFunction(() => { let ok = false; window.world.scene.traverse((o) => { if (o.userData.animal) ok = true; }); return ok; }, null, { timeout: 90000 });
  const r = await p.evaluate(() => {
    const c = document.createElement('canvas'); c.width = c.height = 48; const g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high'; const src = document.getElementById('c'); let last = null; const out = {}; const s = window.state;
    const run = (name, n, each) => { for (let i = 0; i < n; i += 1) { each?.(i); window.step(1 / 60, 1); g.drawImage(src, 0, 0, 48, 48); const d = g.getImageData(0, 0, 48, 48).data; if (last) { let q = 0; for (let k = 0; k < d.length; k += 4) q += Math.abs(d[k] - last[k]) + Math.abs(d[k + 1] - last[k + 1]) + Math.abs(d[k + 2] - last[k + 2]); out[name] = Math.max(out[name] ?? 0, q / 6912); } last = d; } };
    run('alone', 90); let tx = 0; run('pointer', 150, (i) => { tx = Math.floor(i / 25) % 2 ? 1 : -1; s.inside = true; const k = 1 - Math.exp(-3.6 / 60); s.px += (tx - s.px) * k; s.py += (-tx - s.py) * k; }); run('click', 150, (i) => { if (i === 5) window.world.click?.(0.2, 0); }); return out;
  });
  const ok = Object.values(r).every((v) => v < 9); if (!ok) bad += 1; console.log(ok ? '  ok  ' : '  FAIL', id, JSON.stringify(Object.fromEntries(Object.entries(r).map(([k, v]) => [k, +v.toFixed(2)])))); await p.close();
}
await b.close(); process.exit(bad ? 1 : 0);
