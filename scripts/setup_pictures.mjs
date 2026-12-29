// node scripts/setup_pictures.mjs: draws the side of the Windows Setup (application/assets/setup/), only when the mark or its colours change.
// One picture for each scale of Windows: the Setup takes the one of the screen and never stretches it, so the mark stays sharp and square.
// The middle is seen, about 191 by 362; the rest is there because the room changes shape a little with the scale and the letters.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const at = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const need = createRequire(at('application/frontend/package.json'));
const { chromium } = need('playwright');
const data = (p, type) => `data:${type};base64,${readFileSync(p).toString('base64')}`;
const mark = data(at('application/assets/icon.png'), 'image/png');
const inter = data(need.resolve('@fontsource-variable/inter/files/inter-latin-wght-normal.woff2'), 'font/woff2');
const [W, H] = [216, 400];
const page = `<!doctype html><meta charset="utf-8"><style>
@font-face { font-family: Inter; src: url(${inter}) format('woff2'); font-weight: 100 900; }
* { box-sizing: border-box; margin: 0; }
body { position: relative; width: ${W}px; height: ${H}px; overflow: hidden; font-family: Inter; background:
  radial-gradient(72% 34% at 14% 10%, rgba(56, 189, 248, .42), transparent 72%),
  radial-gradient(86% 40% at 96% 96%, rgba(139, 92, 246, .52), transparent 74%),
  radial-gradient(66% 30% at 50% 45%, rgba(59, 130, 246, .5), transparent 76%),
  linear-gradient(172deg, #0a1130, #0a1334 48%, #0d1741); }
i { position: absolute; border-radius: 26px; background: linear-gradient(140deg, rgba(255, 255, 255, .12), rgba(255, 255, 255, .02) 62%); box-shadow: inset 0 0 0 .75px rgba(255, 255, 255, .13), inset 0 1px .5px rgba(255, 255, 255, .22); }
i:nth-of-type(1) { left: -36px; top: 230px; width: 104px; height: 240px; transform: skewY(-38deg); }
i:nth-of-type(2) { left: 148px; top: -74px; width: 104px; height: 240px; transform: skewY(-38deg); }
img { position: absolute; left: 63px; top: 128px; width: 90px; height: 90px; filter: drop-shadow(0 12px 18px rgba(2, 6, 24, .55)); }
b { position: absolute; left: 0; right: 0; top: 233px; text-align: center; font-size: 20px; line-height: 24px; font-weight: 640; letter-spacing: .02em; color: #fff; }
</style><i></i><i></i><img src="${mark}"><b>NEXUS</b>`;
/** A picture as NSIS reads it: 24 bits, the last line first, every line as long as a multiple of four bytes. */
function bmp(w, h, rgba) {
  const line = Math.ceil((w * 3) / 4) * 4, out = Buffer.alloc(54 + line * h);
  out.write('BM'); out.writeUInt32LE(out.length, 2); out.writeUInt32LE(54, 10); out.writeUInt32LE(40, 14); out.writeInt32LE(w, 18); out.writeInt32LE(h, 22); out.writeUInt16LE(1, 26); out.writeUInt16LE(24, 28); out.writeUInt32LE(line * h, 34);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) { const from = (y * w + x) * 4, to = 54 + (h - 1 - y) * line + x * 3; out[to] = rgba[from + 2]; out[to + 1] = rgba[from + 1]; out[to + 2] = rgba[from]; }
  return out;
}
const b = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
mkdirSync(at('application/assets/setup'), { recursive: true });
for (const scale of [100, 125, 150, 200]) {
  const p = await (await b.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: scale / 100 })).newPage();
  await p.setContent(page); await p.evaluate(() => Promise.all([document.fonts.load('640 19px Inter'), document.querySelector('img').decode()]));
  const png = (await p.screenshot()).toString('base64');
  const { w, h, rgba } = await p.evaluate(async (s) => { const i = await createImageBitmap(await (await fetch(`data:image/png;base64,${s}`)).blob()), c = new OffscreenCanvas(i.width, i.height).getContext('2d'); c.drawImage(i, 0, 0); return { w: i.width, h: i.height, rgba: [...c.getImageData(0, 0, i.width, i.height).data] }; }, png);
  writeFileSync(at(`application/assets/setup/side-${scale}.bmp`), bmp(w, h, rgba)); console.log(`side-${scale}.bmp ${w} by ${h}`);
}
await b.close();
