// PDF Studio › Searchable: a photo of a page with Italian text becomes a searchable PDF,
// read in the page by the bundled OCR (no network). Checks the preview, the progress,
// the text under the page, Copy text and that nothing is downloaded from outside.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { launch, rpc, BASE } from './lib.mjs';

const b = await launch();
let n = 0;
let failed = 0;
const ok = (v, s) => {
  try {
    assert.ok(v, s);
    n++;
  } catch (e) {
    failed++;
    console.log('FAILED', s);
  }
};
const outside = [];
const errors = [];
try {
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] });
  const p = await ctx.newPage();
  p.on('request', (r) => {
    const u = new URL(r.url());
    if (!['127.0.0.1', 'localhost'].includes(u.hostname) && !u.protocol.startsWith('data') && !u.protocol.startsWith('blob')) outside.push(r.url());
  });
  p.on('pageerror', (e) => errors.push(String(e)));
  await p.goto(BASE + '/#pdf');
  await p.getByTestId('pdf-tab-searchable').click();
  await p.getByTestId('ocr-file-input').setInputFiles(['fixtures/ocr-page.png']);
  await p.getByTestId('ocr-page-card-1').waitFor({ timeout: 30000 });
  ok(true, 'the photo became a one-page PDF');

  await p.getByTestId('ocr-lang-auto').click();
  await p.getByTestId('ocr-preview-btn').click();
  await p.getByTestId('ocr-preview').waitFor({ timeout: 120000 });
  const caption = await p.getByTestId('ocr-preview').innerText();
  const found = Number((caption.match(/(\d+) words found/) || [])[1] || 0);
  ok(found >= 25, `preview found the words (${found})`);
  ok(/città|perché|più|già/i.test(caption), 'preview reads Italian accents');
  ok((await p.locator('[data-testid="ocr-preview"] rect').count()) === found, 'every word is outlined');

  await p.getByTestId('ocr-run-btn').click();
  await p.getByTestId('ocr-result').waitFor({ timeout: 180000 });
  const hist = await rpc('pdf_studio_history');
  const made = hist.find((h) => h.tool === 'searchable');
  ok(made && fs.existsSync(made.output_path), 'searchable PDF written');
  const raw = fs.readFileSync(made.output_path);
  ok(raw.slice(0, 5).toString() === '%PDF-', 'it is a PDF');
  ok(/Text on 1 page/.test(made.summary), `history says what was done (${made?.summary})`);
  const info = await rpc('pdf_inspect', { staged_path: made.output_path });
  ok(info.page_count === 1, 'same number of pages');

  // Copy text: the clipboard gets the words, accents included.
  await p.getByTestId('ocr-copy-btn').click();
  let copied = '';
  for (let i = 0; i < 120 && !copied; i++) {
    await p.waitForTimeout(500);
    copied = await p.evaluate(() => navigator.clipboard.readText().catch(() => ''));
  }
  const truth = fs.readFileSync('fixtures/ocr-page.txt', 'utf8').replace(/\s+/g, ' ').trim();
  const got = copied.replace(/\s+/g, ' ').trim();
  // Character accuracy (edit distance), the measure used to choose the OCR engine.
  const d = Array.from({ length: truth.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= got.length; j++) d[0][j] = j;
  for (let i = 1; i <= truth.length; i++)
    for (let j = 1; j <= got.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (truth[i - 1] === got[j - 1] ? 0 : 1));
  const acc = 1 - d[truth.length][got.length] / truth.length;
  ok(acc >= 0.98, `copied text is ${Math.round(acc * 1000) / 10}% right`);
  const missing = ['perché', 'città', 'è', 'più', 'già'].filter((w) => !got.toLowerCase().includes(w));
  ok(missing.length === 0, `every accented word copied right (missing: ${missing.join(', ')}; got: ${got.slice(0, 160)})`);

  await p.setViewportSize({ width: 390, height: 844 });
  await p.getByTestId('ocr-preview-btn').click();
  await p.getByTestId('ocr-preview').waitFor({ timeout: 120000 });
  const box = await p.getByTestId('ocr-preview').boundingBox();
  ok(box && box.width <= 390, 'preview fits a phone');

  ok(outside.length === 0, `nothing loaded from outside (${outside.slice(0, 3).join(', ')})`);
  ok(errors.length === 0, `no page errors (${errors.slice(0, 2).join(' | ')})`);
} catch (e) {
  failed++;
  console.log('FAILED', e.message);
} finally {
  await b.close();
}
console.log(`${n} ok, ${failed} failed`);
process.exit(failed ? 1 : 0);
