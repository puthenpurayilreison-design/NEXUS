// NEXUS ImgWorkshop through the real host: the background of a made-up photo goes away with
// the real model (shipped in the app, no internet), the slider, export, the cutout sent to
// Poster Studio; there a preset, NEXUS AI's style (fake Ollama), undo, a new size, the
// effect kept when the text becomes a picture, export PNG and PDF. Pictures go to s43/.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { launch, rpc, BASE, setTheme } from './lib.mjs';
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };
fs.mkdirSync('s43', { recursive: true });
const FAKE = process.env.NEXUS_ADDY_URL;
await setTheme('glassmorphism', 'dark');
const b = await launch();
try {
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await ctx.newPage(), t = (id) => p.getByTestId(id);
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('console', (m) => { if (m.type() === 'error') console.log('console:', m.text().slice(0, 300)); });
  // Only the app's own address: the model must not come from the internet.
  const outside = [];
  p.on('request', (r) => { const u = new URL(r.url()); if (!['127.0.0.1', 'localhost'].includes(u.hostname) && !u.protocol.startsWith('blob') && !u.protocol.startsWith('data')) outside.push(u.host); });
  await p.goto(BASE + '/#imgworkshop');
  await t('imgworkshop-module').waitFor();
  const order = await p.locator('[data-nav-item="true"]').evaluateAll((l) => l.map((x) => x.dataset.moduleId));
  ok(order.indexOf('imgworkshop') === order.indexOf('transfers') + 1, 'under NEXUS Transfers');
  await t('imgw-tab-cut').click(); // Photo is the first part (qa/photo.mjs)
  await p.waitForTimeout(1500);
  await p.screenshot({ path: 's43/imgw-empty.png' });

  // ---- BG Remover with the real model ----
  const photo = await p.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 640; c.height = 480;
    const x = c.getContext('2d');
    const g = x.createLinearGradient(0, 0, 0, 480);
    g.addColorStop(0, '#7cc4ff'); g.addColorStop(1, '#2f6f3f');
    x.fillStyle = g; x.fillRect(0, 0, 640, 480);
    x.fillStyle = '#d9472b'; x.beginPath(); x.arc(320, 250, 130, 0, Math.PI * 2); x.fill();
    x.fillStyle = '#3a8a2a'; x.fillRect(310, 90, 20, 40);
    return c.toDataURL('image/png').split(',')[1];
  });
  await t('imgw-bg-drop-input').setInputFiles({ name: 'apple.png', mimeType: 'image/png', buffer: Buffer.from(photo, 'base64') });
  await t('imgw-bg-after').waitFor({ timeout: 300000 });
  const alpha = await t('imgw-bg-after').evaluate(async (img) => {
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.naturalWidth; c.height = img.naturalHeight;
    const x = c.getContext('2d');
    x.drawImage(img, 0, 0);
    const at = (px, py) => x.getImageData(Math.round(px * c.width), Math.round(py * c.height), 1, 1).data[3];
    return { corner: Math.max(at(0.03, 0.03), at(0.97, 0.97), at(0.03, 0.97)), middle: at(0.5, 0.52) };
  });
  ok(alpha.corner < 40 && alpha.middle > 200, `background gone, subject kept (${JSON.stringify(alpha)})`);
  await p.waitForTimeout(1200);
  await p.screenshot({ path: 's43/imgw-cutout.png' });
  await t('imgw-bg-save').click();
  await t('imgw-bg-saved').waitFor();
  ok(true, 'cutout saved as PNG');

  // ---- to Poster Studio ----
  const layers = async () => Number(await t('iw-canvas').getAttribute('data-layers'));
  await t('imgw-bg-send').click();
  await t('imgw-poster').waitFor();
  await p.waitForFunction(() => Number(document.querySelector('[data-testid="iw-canvas"]')?.dataset.layers) >= 4);
  ok(await t('iw-layers').getByText('apple (cutout)').isVisible(), 'the cutout is a layer');
  const before = await layers();

  await t('iw-add-text').click();
  await p.waitForFunction((k) => Number(document.querySelector('[data-testid="iw-canvas"]').dataset.layers) === k + 1, before);
  await t('iw-preset-neon').click();
  await p.waitForFunction(() => document.querySelector('[data-testid="iw-effect"]')?.value === 'neon');
  ok(true, 'a preset puts an effect');
  // Adding a text and styling it a moment later is one step back.
  for (let i = 0; i < 3 && (await layers()) !== before; i++) {
    await p.waitForFunction(() => !document.querySelector('[data-testid="iw-undo"]').disabled);
    await t('iw-undo').click();
    await p.waitForTimeout(500);
  }
  ok((await layers()) === before, 'undo');

  // ---- NEXUS AI style (fake local model) ----
  await rpc('ai_save_config', { ...(await rpc('ai_get_config')), endpoint_url: FAKE + '/ollama', routing_mode: 'manual', selected_model: 'qwen3.5:9b' });
  await t('iw-add-text').click();
  await t('iw-ai-prompt').fill('bold neon synthwave title');
  await t('iw-ai-go').click();
  await p.getByText('Thin tubes of light').waitFor({ timeout: 30000 });
  ok((await t('iw-font').inputValue()) === 'Monoton' && (await t('iw-effect').inputValue()) === 'neon', 'NEXUS AI chose font and effect');
  await p.waitForTimeout(800);
  await p.screenshot({ path: 's43/imgw-poster.png' });
  await t('iw-to-graphic').click();
  await p.getByText('Graphic “').first().waitFor();
  ok(true, 'the styled text became a picture layer');

  // ---- size and export ----
  await p.mouse.click(5, 5);
  await t('iw-size').selectOption('thumb');
  const box = await t('iw-canvas').boundingBox();
  ok(Math.abs(box.width / box.height - 16 / 9) < 0.02, '16:9 canvas');
  await t('iw-export-png').click();
  await t('iw-saved').waitFor({ timeout: 60000 });
  await t('iw-export-pdf').click();
  await p.waitForFunction(() => !document.querySelector('[data-testid="iw-export-pdf"]').disabled);
  ok(true, 'exported as PNG and PDF');
  await p.screenshot({ path: 's43/imgw-thumb.png' });
  ok(outside.length === 0, 'nothing from the internet: ' + [...new Set(outside)].join(', '));
  ok(errors.length === 0, 'no page errors: ' + errors.join(' | '));
  console.log(`${n} ok, 0 failed`);
} finally {
  await b.close();
}
