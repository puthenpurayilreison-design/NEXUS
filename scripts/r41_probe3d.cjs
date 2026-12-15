/**
 * R41 NVT-3D browser probe — real WebGL2 (SwiftShader headless).
 * Verifies: renderer tier switch (nvt2d→nvt3d), GL chunk lazy load, shader
 * runtime compile (no console errors), telemetry rev3 fields, choreography
 * phase snapshot, transition overlay paint, stage screenshots.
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
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)); });
  page.on('pageerror', (e) => errors.push('PAGEERROR ' + String(e).slice(0, 300)));

  const dbg = () => page.evaluate(() => {
    const d = window.__NEXUS_LA_DEBUG;
    return d ? JSON.parse(JSON.stringify(d)) : null;
  });

  await page.goto(BASE + '/#home', { waitUntil: 'domcontentloaded', timeout: 15000 });
  await page.waitForSelector('[data-testid="living-art-canvas"]', { timeout: 10000 });
  await page.waitForSelector('[data-testid="living-art-canvas"]', { timeout: 10000 });
  await page.waitForFunction(() => {
    const x = window.__NEXUS_LA_DEBUG;
    return x && x.renderer === 'nvt3d' && x.glStatus === 'ready';
  }, { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(1200);

  let d = await dbg();
  check('P1 telemetry rev3 present', !!d && d.revision === 3, `rev=${d?.revision}`);
  check('P1 default scene jellyfish + 3D tier', d?.scene === 'jellyfish' && d?.renderer === 'nvt3d', `scene=${d?.scene} renderer=${d?.renderer} gl=${d?.glStatus}`);
  check('P1 choreography phase live', !!d?.phase && d.phase.phaseId !== '' && d.phase.duration > 0,
    `phase=${d?.phase?.phaseId} mood=${d?.phase?.mood} dur=${d?.phase?.duration?.toFixed(1)}`);
  check('P1 autoEvolve on + seed set', d?.autoEvolve === true && Number.isInteger(d?.phase?.seed), `seed=${d?.phase?.seed}`);
  const stageAttr = await page.getAttribute('[data-testid="living-art-stage"]', 'data-nvt-renderer');
  check('P1 stage data-nvt-renderer attribute', stageAttr === 'nvt3d', `attr=${stageAttr}`);
  await page.screenshot({ path: OUT + '/p3d_jellyfish.png', clip: { x: 240, y: 150, width: 1160, height: 560 } });

  /* frames advance while in 3D */
  const f1 = d?.frames ?? 0;
  await page.waitForTimeout(1600);
  d = await dbg();
  check('P2 3D frames advance', (d?.frames ?? 0) - f1 >= 20, `Δ=${(d?.frames ?? 0) - f1}`);
  const fp1 = await page.evaluate(() => {
    const gl = document.querySelector('[data-testid="nvt-gl-canvas"]');
    return gl ? gl.width + 'x' + gl.height + '@' + gl.style.opacity : 'none';
  });
  check('P2 GL canvas sized + visible', /@\s*1/.test(fp1) && !fp1.startsWith('2x'), `gl=${fp1}`);

  /* scene sweep — 3D-native scenes */
  for (const id of ['sun', 'moon', 'planets']) {
    const errsBefore = errors.length;
    await page.click(`[data-testid="la-object-${id}"]`);
    await page.waitForTimeout(400); // mid-transition overlay window
    await page.screenshot({ path: `${OUT}/p3d_${id}_transition.png`, clip: { x: 240, y: 150, width: 1160, height: 560 } });
    let dd = await dbg();
    const trans = dd?.transition ? dd.transition.style : null;
    await page.waitForFunction(() => {
      const x = window.__NEXUS_LA_DEBUG;
      return x && x.renderer === 'nvt3d' && x.scene === location.hash.replace('#', '') === undefined ? true : x && x.scene && x.renderer === 'nvt3d' && x.phase && x.phase.phaseId && (x.phase.evolutions ?? 0) >= 0;
    }, { timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(2200);
    dd = await dbg();
    const same = dd?.scene === id;
    check(`P3 ${id}: 3D renderer active`, same && dd?.renderer === 'nvt3d' && dd?.glStatus === 'ready',
      `scene=${dd?.scene} renderer=${dd?.renderer} gl=${dd?.glStatus} trans=${trans}`);
    check(`P3 ${id}: phase running`, !!dd?.phase && typeof dd.phase.phaseId === 'string' && dd.phase.phaseId !== '' && dd.phase.elapsed >= 0,
      `phase=${dd?.phase?.phaseId} t=${dd?.phase?.elapsed?.toFixed(2)}/${dd?.phase?.duration?.toFixed(1)}`);
    check(`P3 ${id}: no new console errors`, errors.length === errsBefore, `errors=${errors.length}`);
    await page.screenshot({ path: `${OUT}/p3d_${id}.png`, clip: { x: 240, y: 150, width: 1160, height: 560 } });
  }

  /* fallback: switch to a 2D scene — renderer must return to nvt2d */
  await page.click('[data-testid="la-object-butterflies"]');
  await page.waitForTimeout(1800);
  d = await dbg();
  check('P4 2D scene → renderer back to nvt2d', d?.scene === 'butterflies' && d?.renderer === 'nvt2d',
    `scene=${d?.scene} renderer=${d?.renderer}`);
  const glOpacity = await page.evaluate(() => document.querySelector('[data-testid="nvt-gl-canvas"]').style.opacity);
  check('P4 GL canvas hidden on 2D scene', glOpacity === '0', `opacity=${glOpacity}`);
  await page.screenshot({ path: OUT + '/p3d_butterflies_2d.png', clip: { x: 240, y: 150, width: 1160, height: 560 } });

  /* autoEvolve toggle */
  await page.click('[data-testid="la-settings-btn"]');
  await page.waitForTimeout(500);
  const tg = page.locator('[data-testid="la-toggle-autoevolve"]');
  check('P5 autoEvolve control present', (await tg.count()) === 1);
  await tg.click();
  await page.waitForTimeout(700);
  d = await dbg();
  check('P5 autoEvolve off reflected', d?.autoEvolve === false, `autoEvolve=${d?.autoEvolve}`);
  await tg.click();
  await page.waitForTimeout(500);
  d = await dbg();
  check('P5 autoEvolve back on', d?.autoEvolve === true, `autoEvolve=${d?.autoEvolve}`);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);

  /* WebGL fallback — launch a fresh context with WebGL blocked */
  const page2 = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page2.addInitScript(() => {
    const orig = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...a) {
      if (type === 'webgl2') return null;
      return orig.call(this, type, ...a);
    };
  });
  await page2.goto(BASE + '/#home', { waitUntil: 'domcontentloaded', timeout: 15000 });
  await page2.waitForSelector('[data-testid="living-art-canvas"]', { timeout: 10000 });
  await page2.waitForTimeout(2000);
  const d2 = await page2.evaluate(() => {
    const x = window.__NEXUS_LA_DEBUG;
    return x ? { renderer: x.renderer, scene: x.scene, running: x.running, gl: x.glStatus, fb: x.glFallback } : null;
  });
  check('P6 no-WebGL → clean 2D fallback', d2?.renderer === 'nvt2d' && d2?.running === true && (d2?.fb === 'no-webgl' || d2?.fb === null),
    `renderer=${d2?.renderer} running=${d2?.running} fb=${d2?.fb}`);
  await page2.screenshot({ path: OUT + '/p3d_fallback_2d.png', clip: { x: 240, y: 150, width: 1160, height: 560 } });
  await page2.close();

  /* determinism: two sessions, same forced phase via debug API */
  const page3 = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page3.goto(BASE + '/#home#nvt-debug', { waitUntil: 'domcontentloaded', timeout: 15000 });
  await page3.waitForSelector('[data-testid="living-art-canvas"]', { timeout: 10000 });
  await page3.waitForTimeout(1500);
  const snap3 = await page3.evaluate(() => window.__NVT_DEBUG ? window.__NVT_DEBUG.snapshot() : null);
  check('P7 __NVT_DEBUG API exposed (opt-in hash)', !!snap3 && typeof snap3.seed === 'number',
    `seed=${snap3?.seed} phase=${snap3?.phaseId}`);
  await page3.evaluate(() => window.__NVT_DEBUG.forcePhase('bio-bloom', 'dissolve'));
  await page3.waitForTimeout(600);
  const snap4 = await page3.evaluate(() => window.__NVT_DEBUG.snapshot());
  check('P7 forcePhase pins signature phase', snap4?.phaseId === 'bio-bloom', `phase=${snap4?.phaseId}`);
  await page3.close();

  console.log(results.join('\n'));
  console.log(`\nCONSOLE_ERRORS(${errors.length}):`);
  errors.slice(0, 6).forEach((e) => console.log('  ' + e));
  console.log(`\nR41-3D-PROBE: ${pass} pass, ${fail} fail`);
  await browser.close();
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => {
  console.log(results.join('\n'));
  console.log('CRASH: ' + String(e).split('\n').slice(0, 4).join(' | '));
  process.exit(2);
});
