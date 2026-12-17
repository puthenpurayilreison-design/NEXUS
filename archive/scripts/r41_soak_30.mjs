/**
 * r41 SOAK — 30 minutes of Home-idle with Living Art (NVT) enabled (§16/§27).
 * Derived from r39_soak: rotates all 9 scenes (3D + 2D tiers) every other
 * sample, one navigation round-trip mid-soak, heap drift + fps summary.
 */
import { createRequire } from 'module';
const require = createRequire('/home/user/NEXUS/application/frontend/');
const { chromium } = require('playwright');

const WATCHDOG = setTimeout(() => {
  console.log('WATCHDOG_TIMEOUT — dumping partial state');
  process.exit(3);
}, 34 * 60 * 1000);

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

await page.goto('http://localhost:4173/#home', { waitUntil: 'domcontentloaded' });
await page.waitForSelector('[data-testid="living-art-canvas"]', { timeout: 10000 });
await page.waitForTimeout(2500);

const samples = [];
const start = Date.now();
const DURATION = 30 * 60 * 1000; // 30 min (§16: soak ≥30min se l'ambiente lo permette)
const SCENES = ['sun', 'moon', 'planets', 'butterflies', 'lifeforms', 'aurora', 'nebula', 'jellyfish'];
let sceneIdx = 0;

while (Date.now() - start < DURATION) {
  if (samples.length % 2 === 1) {
    sceneIdx = (sceneIdx + 1) % SCENES.length;
    const chip = page.locator(`[data-testid="la-object-${SCENES[sceneIdx]}"]`);
    try {
      await chip.click({ timeout: 8000 });
    } catch {
      await page.goto('http://localhost:4173/#home', { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('[data-testid="living-art-canvas"]', { timeout: 10000 });
      await page.waitForTimeout(1500);
      await chip.click({ timeout: 8000 });
    }
  }
  if (samples.length === 6) {
    await page.goto('http://localhost:4173/#downloads', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(2500);
    await page.goto('http://localhost:4173/#home', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[data-testid="living-art-canvas"]', { timeout: 10000 });
  }
  await page.waitForTimeout(30000);
  const s = await page.evaluate(() => {
    const d = window.__NEXUS_LA_DEBUG;
    const mem = performance.memory;
    return {
      t: 0,
      scene: d?.scene,
      renderer: d?.renderer,
      fps: d?.fps,
      tier: d?.tier,
      particles: d?.particles,
      phase: d?.phase?.phaseId,
      heapMB: mem ? Math.round(mem.usedJSHeapSize / 1048576) : null,
    };
  });
  s.t = Math.round((Date.now() - start) / 1000);
  samples.push(s);
  console.log(`[soak t=${s.t}s] scene=${s.scene}(${s.renderer}) phase=${s.phase} fps=${s.fps} tier=${s.tier} heap=${s.heapMB}MB`);
}

const heaps = samples.map((s) => s.heapMB).filter((v) => v !== null);
const first5 = heaps.slice(0, 3);
const last5 = heaps.slice(-3);
const drift = last5[last5.length - 1] - first5[0];
const fpsVals = samples.map((s) => s.fps).filter((v) => typeof v === 'number');

console.log(JSON.stringify({
  samples: samples.length,
  sceneCoverage: [...new Set(samples.map((s) => s.scene))],
  renderers: [...new Set(samples.map((s) => s.renderer))],
  heapFirstMB: first5[0],
  heapLastMB: last5[last5.length - 1],
  heapDriftMB: drift,
  heapPeakMB: Math.max(...heaps),
  fpsMin: Math.min(...fpsVals).toFixed(1),
  fpsAvg: (fpsVals.reduce((a, b) => a + b, 0) / fpsVals.length).toFixed(1),
  fpsMax: Math.max(...fpsVals).toFixed(1),
  tiers: [...new Set(samples.map((s) => s.tier))],
  errors: errors.length,
  errorSample: errors.slice(0, 5),
}, null, 2));
clearTimeout(WATCHDOG);
await browser.close();
process.exit(0);
