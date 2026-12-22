// How much the app costs while nobody touches it: drawings per second, endless animations,
// blurred area, and the processor time of the browser's drawing process.
// The processor time is only told, not judged: without a graphics chip it depends on the machine.
//   node quiet.mjs [report]
import fs from 'fs';
import { launch, setTheme, rpc, BASE } from './lib.mjs';
import { fake } from './fakepc.mjs';
const REPORT = process.argv[2] === 'report'; let ok = 0; let bad = 0; const is = (c, m, x) => { if (c) ok += 1; else bad += 1; console.log(c ? '  ok  ' : '  FAIL', m, x ?? ''); };
await rpc('settings_reset'); await setTheme('glassmorphism', 'light'); const b = await launch();
const cpu = () => fs.readdirSync('/proc').filter((x) => /^\d+$/.test(x)).map((pid) => { try { const c = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8'); if (!c.includes('--type=gpu-process')) return 0; const s = fs.readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1].split(' '); return Number(s[11]) + Number(s[12]); } catch { return 0; } }).reduce((x, y) => x + y, 0);
for (const page of ['home', 'analyzer', 'media', 'settings', 'vault']) {
  const p = await (await b.newContext({ viewport: { width: 1600, height: 900 } })).newPage(); await fake(p);
  await p.addInitScript(() => { const r = window.requestAnimationFrame.bind(window); window.__raf = 0; window.requestAnimationFrame = (f) => r((t) => { if (t !== window.__at) { window.__at = t; window.__raf += 1; } f(t); }); for (const k of ['clearRect', 'fillRect']) { const o = CanvasRenderingContext2D.prototype[k]; CanvasRenderingContext2D.prototype[k] = function x(...a) { if (a[0] === 0 && a[1] === 0 && this.canvas.isConnected) window.__draw = (window.__draw ?? 0) + 1; return o.apply(this, a); }; } });
  // Without a graphics chip the living scene is drawn by the processor, which says nothing about a real PC: it has a pace of its own and its own test (living).
  await p.addInitScript(() => localStorage.setItem('nexus.livingart.v1', JSON.stringify({ enabled: false, scene: 'moon' })));
  await p.goto(`${BASE}/?q${page}#${page}`); await p.waitForTimeout(page === 'media' ? 40000 : 6000);
  const c0 = cpu(); await p.evaluate(() => { window.__draw = 0; window.__raf = 0; }); await p.waitForTimeout(6000); const load = (cpu() - c0) / 6;
  const r = await p.evaluate(() => {
    const endless = document.getAnimations().filter((a) => a.playState === 'running' && a.effect?.getComputedTiming().iterations === Infinity)
      // The fan of a graphics card has a reason to turn: the load written beside it.
      .filter((a) => !(a.id === 'fan' && parseFloat(/(\d+)%/.exec(a.effect.target.closest('.pc-gpu')?.innerText ?? '')?.[1] ?? '0') >= 20)).map((a) => a.animationName ?? '?');
    let area = 0; for (const e of document.querySelectorAll('*')) { const f = getComputedStyle(e).backdropFilter; if (f && f !== 'none') { const q = e.getBoundingClientRect(); const w = Math.max(0, Math.min(q.right, innerWidth) - Math.max(q.left, 0)); const h = Math.max(0, Math.min(q.bottom, innerHeight) - Math.max(q.top, 0)); area += w * h; } }
    return { endless, blur: Math.round((area / (innerWidth * innerHeight)) * 100), draws: Math.round((window.__draw ?? 0) / 6), raf: Math.round((window.__raf ?? 0) / 6) };
  });
  console.log(`${page}: drawing process ${load.toFixed(0)}% of a core, chart drawn ${r.draws}/s, frames asked ${r.raf}/s, endless ${r.endless.join(',') || 'none'}, blurred ${r.blur}% of the window`);
  if (!REPORT) { is(r.endless.length === 0, `${page}: nothing moves without a reason`, r.endless.join(',')); is(r.blur <= 22, `${page}: little blur`, `${r.blur}%`); is(r.raf <= 56, `${page}: the window sleeps between two drawings`, `${r.raf}/s`); is(r.draws <= 20, `${page}: the chart draws only what can be seen`, `${r.draws}/s`); }
  await p.context().close();
}
await rpc('settings_reset'); await b.close(); if (!REPORT) console.log(`\n${ok} ok, ${bad} failed`); process.exit(bad ? 1 : 0);
