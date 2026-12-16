import { launch, BASE } from './lib.mjs';
import fs from 'fs';
const b = await launch(); const p = await (await b.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
const msgs=[]; p.on('console', m=>msgs.push(m.type()+': '+m.text().slice(0,300)));
await p.addInitScript((sc) => { localStorage.setItem('nexus.livingart.v1', JSON.stringify({ scene: sc })); }, process.argv[2] || 'jellyfish');
await p.goto(BASE + '/#home'); await p.waitForTimeout(Number(process.argv[3]||9000));
const r = await p.evaluate(() => new Promise((res) => {
  const c = document.querySelector('.la-gl-canvas'); const gl = c.getContext('webgl2') || c.getContext('webgl');
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight; const px = new Uint8Array(w * h * 4); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const rows = []; for (let y = 0; y < h; y += Math.round(h / 24)) { let s = 0; for (let x = 0; x < w; x++) s += px[(y * w + x) * 4 + 3]; rows.push(Math.round(s / w)); }
    res({ w, h, css: [c.clientWidth, c.clientHeight], vp: Array.from(gl.getParameter(gl.VIEWPORT)), sc: Array.from(gl.getParameter(gl.SCISSOR_BOX)), scOn: gl.isEnabled(gl.SCISSOR_TEST), alphaRowsBottomToTop: rows, dbg: window.__NEXUS_LA_DEBUG, err: gl.getError() });
  }));
}));
console.log(JSON.stringify(r, null, 1).slice(0, 2500)); console.log(msgs.slice(0, 12).join('\n'));
await p.locator('.la-artwork').screenshot({ path: 's/gl.png' });
await b.close();
