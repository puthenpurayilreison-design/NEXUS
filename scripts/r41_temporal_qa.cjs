/**
 * R41 §26 temporal QA probe — transitions, fusions, ghost check, persistence.
 */
const { chromium } = require('/home/user/NEXUS/application/frontend/node_modules/playwright');
const fs = require('fs');

const BASE = 'http://127.0.0.1:4173';
const OUT = '/home/user/r41_shots';
fs.mkdirSync(OUT, { recursive: true });

const results = [];
let pass = 0, fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) { pass++; results.push(`PASS  ${name}${extra ? ' — ' + extra : ''}`); }
  else { fail++; results.push(`FAIL  ${name}${extra ? ' — ' + extra : ''}`); }
};

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 240)); });
  page.on('pageerror', (e) => errors.push('PAGEERROR ' + String(e).slice(0, 240)));

  const dbg = () => page.evaluate(() => {
    const d = window.__NEXUS_LA_DEBUG;
    return d ? JSON.parse(JSON.stringify(d)) : null;
  });

  await page.goto(BASE + '/#home#nvt-debug', { waitUntil: 'domcontentloaded', timeout: 15000 });
  await page.waitForFunction(() => {
    const x = window.__NEXUS_LA_DEBUG;
    return x && x.renderer === 'nvt3d' && x.glStatus === 'ready' && window.__NVT_DEBUG;
  }, { timeout: 15000 });
  await page.waitForTimeout(800);

  /* ---------------- 1. all 8 transition styles cycle cleanly ---------------- */
  const STYLES = ['dissolve', 'veil', 'bloom-rise', 'eclipse-wipe', 'starfield-reveal', 'ripple', 'aurora-sweep', 'portal'];
  let stylesSeen = 0;
  let ghostClean = true;
  let toggle = 0;
  const TARGETS = ['bio-bloom', 'deep-stillness'];
  for (const style of STYLES) {
    const target = TARGETS[toggle++ % 2];
    await page.evaluate(([ph, st]) => window.__NVT_DEBUG.forceEdge(ph, st), [target, style]);
    // poll for the overlay appearing (telemetry publishes every 500ms)
    let seen = false;
    for (let i = 0; i < 10 && !seen; i++) {
      await page.waitForTimeout(140);
      const dd = await dbg();
      seen = dd?.transition && dd.transition.kind === 'phase' && dd.transition.style === style && dd.transition.progress > 0 && dd.transition.progress < 1;
    }
    if (seen) stylesSeen++;
    await page.waitForFunction((tgt) => {
      const x = window.__NEXUS_LA_DEBUG;
      return x && x.phase && x.phase.phaseId === tgt && !x.transition;
    }, target, { timeout: 6000 }).catch(() => { ghostClean = false; });
    const after = await dbg();
    if (after?.transition) ghostClean = false;
    if (after?.phase?.phaseId !== target) ghostClean = false;
  }
  check('T1 all 8 transition styles paint phase overlays', stylesSeen === 8, `seen=${stylesSeen}/8`);
  check('T1 transitions complete without ghosts', ghostClean, `errors=${errors.length}`);

  /* screenshots of two representative overlays mid-flight */
  await page.evaluate(() => window.__NVT_DEBUG.forceEdge('deep-stillness', 'portal'));
  await page.waitForTimeout(400);
  await page.screenshot({ path: OUT + '/t_portal.png', clip: { x: 240, y: 150, width: 1160, height: 560 } });
  await page.waitForTimeout(2500);
  await page.evaluate(() => window.__NVT_DEBUG.forceEdge('bio-bloom', 'eclipse-wipe'));
  await page.waitForTimeout(400);
  await page.screenshot({ path: OUT + '/t_eclipsewipe.png', clip: { x: 240, y: 150, width: 1160, height: 560 } });
  await page.waitForTimeout(2500);

  /* ---------------- 2. fusion phases arm + ramp + clean exit ---------------- */
  const fusions = [
    ['jellyfish', 'bio-bloom', 'biolum-bloom'],
    ['moon', 'eclipse', 'eclipse'],
    ['sun', 'magnetic-activity', 'orbital-dust'],
    ['planets', 'moon-transit', 'moon-transit'],
  ];
  for (const [scene, phaseId, fusion] of fusions) {
    await page.click(`[data-testid="la-object-${scene}"]`);
    await page.waitForTimeout(1500);
    await page.evaluate((ph) => window.__NVT_DEBUG.forcePhase(ph, 'veil'), phaseId);
    await page.waitForTimeout(2600); // inside ramp window (30% of ≥16s)
    const d = await dbg();
    const armed = d?.fusion === fusion && d?.fusionT > 0.04;
    check(`T2 ${scene}/${fusion}: fusion armed + ramping`, !!armed,
      `fusion=${d?.fusion} fusionT=${d?.fusionT}`);
    await page.screenshot({ path: `${OUT}/t_fusion_${scene}.png`, clip: { x: 240, y: 150, width: 1160, height: 560 } });
    // exit: snap to a non-fusion phase, fusion must clear to 0
    const exitPhase = scene === 'moon' ? 'lunar-reveal' : scene === 'sun' ? 'quiet-photosphere' : scene === 'planets' ? 'orbital-establish' : 'deep-stillness';
    await page.evaluate((ph) => window.__NVT_DEBUG.forceEdge(ph, 'ripple'), exitPhase);
    await page.waitForFunction((tgt) => {
      const x = window.__NEXUS_LA_DEBUG;
      return x && x.phase && x.phase.phaseId === tgt && !x.transition;
    }, exitPhase, { timeout: 6000 }).catch(() => {});
    await page.waitForTimeout(700);
    const d2 = await dbg();
    check(`T2 ${scene}/${fusion}: clean exit → fusion null`, d2?.fusion === null && d2?.fusionT === 0 && d2?.phase?.phaseId === exitPhase,
      `fusion=${d2?.fusion} fusionT=${d2?.fusionT} phase=${d2?.phase?.phaseId}`);
  }

  /* ---------------- 3. rapid switching stress — no ghosts, one engine ------- */
  const f1 = (await dbg())?.frames ?? 0;
  for (const id of ['sun', 'butterflies', 'moon', 'aurora', 'planets', 'nebula', 'jellyfish']) {
    await page.click(`[data-testid="la-object-${id}"]`);
    await page.waitForTimeout(240);
  }
  await page.waitForTimeout(2500);
  const d3 = await dbg();
  const f2 = d3?.frames ?? 0;
  check('T3 rapid 7-switch stress: engine alive', f2 - f1 > 40 && d3?.running === true, `Δframes=${f2 - f1} running=${d3?.running}`);
  check('T3 rapid switching: zero console errors', errors.length === 0, `errors=${errors.length}`);
  const canvases = await page.evaluate(() => document.querySelectorAll('[data-testid="living-art-stage"] canvas').length);
  check('T3 exactly 3 canvases (2d+gl+fade), no ghosts', canvases === 3, `count=${canvases}`);

  /* ---------------- 4. persistence: scene + autoEvolve --------------------- */
  await page.click('[data-testid="la-settings-btn"]');
  await page.waitForTimeout(450);
  await page.click('[data-testid="la-toggle-autoevolve"]');
  await page.waitForTimeout(400);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="living-art-canvas"]', { timeout: 10000 });
  await page.waitForTimeout(1500);
  const d4 = await dbg();
  check('T4 autoEvolve persists across reload', d4?.autoEvolve === false, `autoEvolve=${d4?.autoEvolve}`);
  // restore
  await page.click('[data-testid="la-settings-btn"]');
  await page.waitForTimeout(450);
  await page.click('[data-testid="la-toggle-autoevolve"]');
  await page.waitForTimeout(300);
  await page.keyboard.press('Escape');

  /* ---------------- 5. reduced motion: poster + 2D tier -------------------- */
  const page5 = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page5.addInitScript(() => {
    const stub = (matches) => ({ matches, media: '', onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent() { return false; } });
    window.matchMedia = (q) => (q.includes('prefers-reduced-motion') ? stub(true) : stub(false));
  });
  await page5.goto(BASE + '/#home', { waitUntil: 'domcontentloaded', timeout: 15000 });
  await page5.waitForSelector('[data-testid="living-art-canvas"]', { timeout: 10000 });
  await page5.waitForTimeout(1800);
  const d5 = await page5.evaluate(() => {
    const x = window.__NEXUS_LA_DEBUG;
    return x ? { running: x.running, staticPoster: x.staticPoster, renderer: x.renderer, scene: x.scene } : null;
  });
  check('T5 reduced motion → static poster on 2D tier', d5?.running === false && d5?.staticPoster === true && d5?.renderer === 'nvt2d',
    `running=${d5?.running} poster=${d5?.staticPoster} renderer=${d5?.renderer}`);
  await page5.screenshot({ path: OUT + '/t_reduced_poster.png', clip: { x: 240, y: 150, width: 1160, height: 560 } });
  await page5.close();

  console.log(results.join('\n'));
  console.log(`\nCONSOLE_ERRORS(${errors.length}):`);
  errors.slice(0, 5).forEach((e) => console.log('  ' + e));
  console.log(`\nR41-TEMPORAL-QA: ${pass} pass, ${fail} fail`);
  await browser.close();
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => {
  console.log(results.join('\n'));
  console.log('CRASH: ' + String(e).split('\n').slice(0, 4).join(' | '));
  process.exit(2);
});
