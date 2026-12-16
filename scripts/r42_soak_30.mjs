/**
 * r42 SOAK — 30 minutes of Home-idle with Living Art enabled (§16/§27).
 * r42 adaptation of r41_soak_30: scene rotation now happens through the
 * Settings UI (the dock is gone), every other sample; tracks the truthful
 * runtime state machine (framesAdvancing ratio — a silent freeze would show
 * as advancing=false while state=running), phase evolution, natural rotation
 * cadence, heap drift + fps summary. One navigation round-trip mid-soak.
 */
import { createRequire } from 'module';
const require = createRequire('/home/user/NEXUS/application/frontend/');
const { chromium } = require('playwright');

const DURATION_MIN = Number(process.env.R42_SOAK_MIN || 30);
const WATCHDOG = setTimeout(() => {
  console.log('WATCHDOG_TIMEOUT — dumping partial state');
  process.exit(3);
}, (DURATION_MIN + 4) * 60 * 1000);

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e).slice(0, 160)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 160)); });

await page.goto('http://localhost:4173/#home', { waitUntil: 'domcontentloaded' });
await page.waitForSelector('[data-testid="living-art-canvas"]', { timeout: 10000 });
await page.waitForTimeout(2500);

const SCENES = ['sun', 'moon', 'planets', 'butterflies', 'lifeforms', 'aurora', 'nebula', 'jellyfish'];
let sceneIdx = 0;
const samples = [];
const phases = new Set();
const start = Date.now();
const DURATION = DURATION_MIN * 60 * 1000;

async function switchScene(id) {
  await page.goto('http://localhost:4173/#settings', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="settings-living-art-card"]', { timeout: 15000 });
  await page.click(`[data-testid="settings-la-scene-${id}"]`);
  await page.waitForTimeout(300);
  await page.goto('http://localhost:4173/#home', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="living-art-canvas"]', { timeout: 12000 });
  await page.waitForTimeout(1200);
}

while (Date.now() - start < DURATION) {
  if (samples.length % 2 === 1) {
    sceneIdx = (sceneIdx + 1) % SCENES.length;
    try {
      await switchScene(SCENES[sceneIdx]);
    } catch (e) {
      errors.push('SWITCH-FAIL: ' + String(e).slice(0, 120));
    }
  }
  if (samples.length === 6) {
    await page.goto('http://localhost:4173/#downloads', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(2500);
    await page.goto('http://localhost:4173/#home', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[data-testid="living-art-canvas"]', { timeout: 12000 });
  }
  await page.waitForTimeout(30000);
  const s = await page.evaluate(() => {
    const d = window.__NEXUS_LA_DEBUG;
    const mem = performance.memory;
    return {
      t: 0,
      scene: d?.scene,
      state: d?.state,
      advancing: d?.framesAdvancing,
      renderer: d?.renderer,
      fps: d?.fps,
      tier: d?.tier,
      particles: d?.particles,
      phase: d?.phase?.phaseId,
      nextRotate: d?.rotation?.nextInSec,
      heapMB: mem ? Math.round(mem.usedJSHeapSize / 1048576) : null,
      frameErrors: d?.frameErrors ?? 0,
    };
  });
  s.t = Math.round((Date.now() - start) / 1000);
  if (s.phase) phases.add(s.phase);
  samples.push(s);
  console.log(`[soak t=${s.t}s] scene=${s.scene}(${s.renderer}) state=${s.state} adv=${s.advancing} phase=${s.phase} fps=${s.fps} tier=${s.tier} heap=${s.heapMB}MB nextRot=${s.nextRotate} errs=${s.frameErrors}`);
}

const heaps = samples.map((s) => s.heapMB).filter((v) => v !== null);
const drift = heaps[heaps.length - 1] - heaps[0];
const fpsVals = samples.map((s) => s.fps).filter((v) => typeof v === 'number');
const advancingRatio = samples.filter((s) => s.advancing === true).length / samples.length;
const statesSeen = [...new Set(samples.map((s) => s.state))];

console.log(JSON.stringify({
  samples: samples.length,
  sceneCoverage: [...new Set(samples.map((s) => s.scene))],
  renderers: [...new Set(samples.map((s) => s.renderer))],
  statesSeen,
  advancingRatio,
  phasesSeen: [...phases],
  heapFirstMB: heaps[0],
  heapLastMB: heaps[heaps.length - 1],
  heapDriftMB: drift,
  heapPeakMB: Math.max(...heaps),
  fpsMin: Math.min(...fpsVals).toFixed(1),
  fpsAvg: (fpsVals.reduce((a, b) => a + b, 0) / fpsVals.length).toFixed(1),
  fpsMax: Math.max(...fpsVals).toFixed(1),
  tiers: [...new Set(samples.map((s) => s.tier))],
  maxFrameErrors: Math.max(...samples.map((s) => s.frameErrors)),
  errors: errors.length,
  errorSample: errors.slice(0, 5),
}, null, 2));
clearTimeout(WATCHDOG);
await browser.close();
process.exit(advancingRatio >= 0.98 && errors.length === 0 ? 0 : 1);
