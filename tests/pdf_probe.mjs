import { chromium } from 'playwright';
const b = await chromium.launch();
for (const W of [1440, 1100, 950]) {
  const pg = await b.newPage({ viewport: { width: W, height: 900 } });
  const errs = [];
  pg.on('pageerror', e => errs.push(e.message));
  await pg.goto('http://127.0.0.1:4173/#/images-pdf', { waitUntil: 'networkidle' });
  await pg.waitForSelector('[data-testid="pdf-tab-watermark-clean"]', { timeout: 8000 });
  const bar = pg.locator('[data-surface="liquid-glass-segmented"]').first();
  const bo = await bar.boundingBox();
  const tabs = ['compress','images-to-pdf','merge-split','pdf-to-images','watermark-clean'];
  // row geometry of each option
  const rows = {};
  for (const t of tabs) {
    const bb = await pg.locator(`[data-testid="pdf-tab-${t}"]`).boundingBox();
    rows[t] = { x: Math.round(bb.x), y: Math.round(bb.y), w: Math.round(bb.width), row: Math.round(bb.y) };
  }
  const distinctY = new Set(Object.values(rows).map(r => r.row)).size;
  console.log(`W=${W} bar y=${Math.round(bo.y)} h=${Math.round(bo.height)} distinctRows=${distinctY}`);
  // CLICK each tab, check aria-selected
  for (const t of tabs) {
    await pg.locator(`[data-testid="pdf-tab-${t}"]`).click({ timeout: 4000 });
    await pg.waitForTimeout(320);
    const sel = await pg.locator(`[data-testid="pdf-tab-${t}"]`).getAttribute('aria-selected');
    console.log(`  click ${t}: aria-selected=${sel}`);
  }
  // DRAG from current to watermark-clean
  await pg.locator('[data-testid="pdf-tab-compress"]').click();
  await pg.waitForTimeout(300);
  const wm = await pg.locator('[data-testid="pdf-tab-watermark-clean"]').boundingBox();
  await pg.mouse.move(wm.x + wm.width/2, wm.y + wm.height/2);
  await pg.mouse.down();
  await pg.mouse.move(wm.x + wm.width/2 + 2, wm.y + wm.height/2, { steps: 3 });
  await pg.mouse.up();
  await pg.waitForTimeout(400);
  const selAfterDrag = await pg.locator('[data-testid="pdf-tab-watermark-clean"]').getAttribute('aria-selected');
  console.log(`  drag→watermark-clean: aria-selected=${selAfterDrag}`);
  if (errs.length) console.log('  PAGEERRORS:', errs.slice(0,3));
  await pg.close();
}
await b.close();
