/**
 * r39 LIVING ART E2E — PROJECT HOMING full acceptance suite.
 * Runs against the real production bundle served by nexus-host (:4173).
 * Covers: initial render, continuous animation, all-object switching with
 * crossfade, hover/click interactions, size/intensity/quality controls,
 * enable/disable + ambient field, persistence across reload, navigation
 * cleanup (no zombie loops), all six theme combinations, reduced-motion
 * static poster, window resize, rapid multi-scene switching, canvas pixel
 * sanity and console-error-free operation.
 */
import { createRequire } from 'module';
const require = createRequire('/home/user/NEXUS/application/frontend/');
const { chromium } = require('playwright');

const BASE = 'http://localhost:4173';
let pass = 0, fail = 0;
const results = [];
const check = (name, cond, extra = '') => {
  if (cond) { pass++; results.push(`PASS  ${name}${extra ? ' — ' + extra : ''}`); }
  else { fail++; results.push(`FAIL  ${name}${extra ? ' — ' + extra : ''}`); }
};

process.on('uncaughtException', (e) => {
  console.log(results.join('\n'));
  console.log(`PARTIAL: ${pass} pass, ${fail} fail — CRASH: ${String(e).split('\n')[0]}`);
  process.exit(1);
});

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push('PAGEERROR: ' + String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push('CONSOLE: ' + m.text()); });
page.on('pageerror', () => {});

const dbg = () => page.evaluate(() => {
  const d = window.__NEXUS_LA_DEBUG;
  return d ? JSON.parse(JSON.stringify(d)) : null;
});
const stageBox = () => page.locator('[data-testid="living-art-stage"]').boundingBox();

async function canvasStats() {
  return page.evaluate(() => {
    // r41: sample the ACTIVE tier canvas (2D or WebGL) — same visible stage
    const dbg = window.__NEXUS_LA_DEBUG;
    const sel = dbg && dbg.renderer === 'nvt3d' ? '[data-testid="nvt-gl-canvas"]' : '[data-testid="living-art-canvas"]';
    const c = document.querySelector(sel);
    if (!c) return null;
    let g = c.getContext('2d');
    if (!g) {
      const webgl = c.getContext('webgl2') || c.getContext('webgl');
      if (!webgl) return null;
      const w2 = c.width, h2 = c.height;
      const buf = new Uint8Array(w2 * h2 * 4);
      webgl.readPixels(0, 0, w2, h2, webgl.RGBA, webgl.UNSIGNED_BYTE, buf);
      let sum = 0, sum2 = 0, n = 0, bright = 0;
      for (let i = 0; i < buf.length; i += 4 * 89) {
        const lum = 0.2126 * buf[i] + 0.7152 * buf[i + 1] + 0.0722 * buf[i + 2];
        sum += lum; sum2 += lum * lum; n++;
        if (lum > 40) bright++;
      }
      if (!n) return null;
      const mean = sum / n;
      return { mean, variance: sum2 / n - mean * mean, brightPct: (bright / n) * 100 };
    }
    const w = c.width, h = c.height;
    if (!w || !h) return null;
    try {
      const d = g.getImageData(0, 0, w, h).data;
      let sum = 0, sum2 = 0, n = 0, bright = 0;
      for (let i = 0; i < d.length; i += 4 * 89) {
        const lum = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
        sum += lum; sum2 += lum * lum; n++;
        if (lum > 130) bright++;
      }
      const mean = sum / n;
      return { mean, variance: sum2 / n - mean * mean, brightPct: (bright / n) * 100, w, h };
    } catch {
      return null;
    }
  });
}

async function canvasFingerprint() {
  return page.evaluate(() => {
    const dbg = window.__NEXUS_LA_DEBUG;
    const sel = dbg && dbg.renderer === 'nvt3d' ? '[data-testid="nvt-gl-canvas"]' : '[data-testid="living-art-canvas"]';
    const c = document.querySelector(sel);
    if (!c) return 0;
    const webgl = c.getContext && (c.getContext('webgl2') || c.getContext('webgl'));
    if (webgl) {
      const w2 = c.width, h2 = c.height;
      const buf = new Uint8Array(64 * 64 * 4);
      webgl.readPixels(0, 0, Math.min(64, w2), Math.min(64, h2), webgl.RGBA, webgl.UNSIGNED_BYTE, buf);
      let h = 0;
      for (let i = 0; i < buf.length; i += 4) h = (h * 31 + buf[i] + buf[i + 1] * 7) | 0;
      return h;
    }
    return c.toDataURL().length;
  });
}

async function gotoHome() {
  await page.goto(BASE + '/#home', { waitUntil: 'domcontentloaded', timeout: 15000 });
  await page.waitForSelector('[data-testid="living-art-canvas"]', { timeout: 10000 });
  await page.waitForTimeout(1800);
}
async function gotoModule(mod) {
  await page.goto(`${BASE}/#${mod}`, { waitUntil: 'domcontentloaded', timeout: 15000 });
  await page.waitForTimeout(1200);
}

/* ================= 1. INITIAL RENDERING ================= */
await gotoHome();
let d = await dbg();
check('LA1 stage + canvas mounted', (await page.locator('[data-testid="living-art-stage"]').count()) === 1 && !!d);
check('LA1 default scene jellyfish', d?.scene === 'jellyfish', `scene=${d?.scene}`);
check('LA1 engine running', d?.running === true && d?.frames > 10, `frames=${d?.frames}`);
check('LA1 ambient field live', d?.ambient?.running === true && d?.ambient?.particles > 0, `particles=${d?.ambient?.particles}`);
const stats0 = await canvasStats();
check('LA1 canvas non-blank with structure', !!stats0 && stats0.mean > 2 && stats0.variance > 25, `mean=${stats0?.mean?.toFixed(1)} var=${stats0?.variance?.toFixed(0)} bright%=${stats0?.brightPct?.toFixed(1)}`);

/* ================= 2. CONTINUOUS ANIMATION ================= */
const f1 = (await dbg())?.frames ?? 0;
const fp1 = await canvasFingerprint();
await page.waitForTimeout(1600);
const f2 = (await dbg())?.frames ?? 0;
const fp2 = await canvasFingerprint();
check('LA2 frames advance while idle (no interaction)', f2 - f1 >= 20, `Δframes=${f2 - f1}`);
check('LA2 pixels actually change (living render)', fp1 !== fp2);
const parts1 = (await dbg())?.particles ?? 0;
check('LA2 particle count bounded', parts1 > 0 && parts1 < 400, `particles=${parts1}`);

/* ================= 3. ALL-OBJECT SWITCHING ================= */
const OBJECTS = ['sun', 'moon', 'planets', 'butterflies', 'lifeforms', 'aurora', 'nebula', 'jellyfish'];
const scenePixels = {};
for (const id of OBJECTS) {
  await page.click(`[data-testid="la-object-${id}"]`);
  // r41: first activation of a 3D scene compiles shaders (SwiftShader stalls the
  // main thread) — poll for the switch instead of a fixed wait (same assertions)
  await page
    .waitForFunction((target) => window.__NEXUS_LA_DEBUG && window.__NEXUS_LA_DEBUG.scene === target, id, { timeout: 8000 })
    .catch(() => {});
  await page.waitForTimeout(700);
  d = await dbg();
  const st = await canvasStats();
  scenePixels[id] = st ? Number(st.mean.toFixed(1)) : null;
  check(`LA3 scene '${id}' active + rendering`, d?.scene === id && d?.running === true && !!st && st.variance > 12,
    `scene=${d?.scene} mean=${st?.mean?.toFixed(1)} var=${st?.variance?.toFixed(0)}`);
  await page.screenshot({ path: `/tmp/r39_scene_${id}.png`, clip: { x: 240, y: 150, width: 1160, height: 560 } });
}

/* ================= 4. INTERACTIONS ================= */
const clicksBefore = (await dbg())?.clicks ?? 0;
const box = await stageBox();
await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.4);
await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.5, { steps: 8 });
await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.4);
// r41: a fresh 3D scene may still be compiling (main-thread stall defers the
// telemetry publish) — poll for the click to be counted (same assertion)
await page
  .waitForFunction((before) => window.__NEXUS_LA_DEBUG && window.__NEXUS_LA_DEBUG.clicks > before, clicksBefore, { timeout: 6000 })
  .catch(() => {});
await page.waitForTimeout(400);
d = await dbg();
check('LA4 click interaction received', (d?.clicks ?? 0) > clicksBefore, `clicks=${d?.clicks}`);
check('LA4 hover does not stall the loop', d?.running === true);

/* ================= 5. SIZE MODES ================= */
const hCenter = (await stageBox())?.height ?? 0;
await page.click('[data-testid="la-settings-btn"]');
await page.waitForTimeout(400);
await page.click('[data-testid="la-popover"] [data-testid="la-size-compact"]');
await page.waitForTimeout(700);
const hCompact = (await stageBox())?.height ?? 0;
check('LA5 compact mode shrinks stage', hCompact > 100 && hCompact < hCenter - 80, `${Math.round(hCenter)}→${Math.round(hCompact)}px`);
await page.click('[data-testid="la-popover"] [data-testid="la-size-centerpiece"]');
await page.waitForTimeout(700);
const hBack = (await stageBox())?.height ?? 0;
check('LA5 centerpiece restores', Math.abs(hBack - hCenter) < 12, `${Math.round(hBack)}px`);

/* ================= 6. QUALITY + INTENSITY ================= */
await page.click('[data-testid="la-popover"] [data-testid="la-quality-low"]');
await page.waitForTimeout(600);
d = await dbg();
check('LA6 quality=low → tier low', d?.tier === 'low', `tier=${d?.tier} dpr=${d?.dpr}`);
const lowParts = d?.particles ?? 0;
await page.click('[data-testid="la-popover"] [data-testid="la-quality-high"]');
await page.waitForTimeout(600);
d = await dbg();
check('LA6 quality=high → tier high', d?.tier === 'high', `tier=${d?.tier}`);
check('LA6 particle budget scales with tier', (d?.particles ?? 0) >= lowParts, `high=${d?.particles} low=${lowParts}`);
await page.click('[data-testid="la-popover"] [data-testid="la-intensity-low"]');
await page.waitForTimeout(400);
await page.click('[data-testid="la-popover"] [data-testid="la-intensity-balanced"]');
check('LA6 intensity control cycles without errors', errors.length === 0);

/* ================= 7. ENABLE/DISABLE + STATIC POSTER ================= */
await page.click('[data-testid="la-toggle-anim"]');
await page.waitForTimeout(800);
d = await dbg();
check('LA7 pause → static poster', d?.staticPoster === true && d?.running === false, `running=${d?.running}`);
check('LA7 static badge visible', (await page.locator('[data-testid="la-static-badge"]').count()) === 1);
const fpA = await canvasFingerprint();
await page.waitForTimeout(900);
const fpB = await canvasFingerprint();
check('LA7 poster is truly static', fpA === fpB);
await page.click('[data-testid="la-toggle-anim"]');
await page.waitForTimeout(800);
d = await dbg();
check('LA7 resume → living again', d?.running === true && d?.staticPoster === false);
const ambBefore = d?.ambient?.particles ?? 0;
await page.click('[data-testid="la-popover"] [data-testid="la-toggle-ambient"]');
await page.waitForTimeout(600);
d = await dbg();
check('LA7 ambient field toggle off disposes companion', (d?.ambient?.particles ?? 0) === 0 && (d?.ambient?.running === false), `before=${ambBefore} after=${d?.ambient?.particles}`);
await page.click('[data-testid="la-popover"] [data-testid="la-toggle-ambient"]');
await page.waitForTimeout(600);
d = await dbg();
check('LA7 ambient field back on', (d?.ambient?.particles ?? 0) > 0);
await page.click('[data-testid="la-popover-close"]');

/* ================= 8. PERSISTENCE ACROSS RELOAD ================= */
await page.click('[data-testid="la-object-sun"]');
await page.waitForTimeout(600);
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForSelector('[data-testid="living-art-canvas"]', { timeout: 10000 });
await page.waitForTimeout(1500);
d = await dbg();
check('LA8 scene persists across reload', d?.scene === 'sun', `scene=${d?.scene}`);

/* ================= 9. NAVIGATION CLEANUP ================= */
await gotoModule('downloads');
const debugGone = await page.evaluate(() => window.__NEXUS_LA_DEBUG === undefined);
const stageGone = (await page.locator('[data-testid="living-art-stage"]').count()) === 0;
check('LA9 stage unmounts on navigation', stageGone);
check('LA9 engine debug key disposed (no zombie loop)', debugGone);
await gotoModule('home');
d = await dbg();
const freshFrames = d?.frames ?? 9999;
check('LA9 remount creates a fresh engine', !!d && d?.scene === 'sun' && freshFrames < 400, `frames=${freshFrames}`);
await gotoModule('downloads');
await gotoModule('home');
await page.waitForTimeout(1200);
d = await dbg();
check('LA9 second remount still healthy', d?.running === true, `frames=${d?.frames}`);

/* ================= 10. WINDOW RESIZE ================= */
await page.setViewportSize({ width: 1024, height: 768 });
await page
  .waitForFunction(() => window.__NEXUS_LA_DEBUG && window.__NEXUS_LA_DEBUG.w <= 1024, null, { timeout: 6000 })
  .catch(() => {});
d = await dbg();
check('LA10 resize adapts canvas', d?.w <= 1024 && d?.running === true, `w=${d?.w} h=${d?.h}`);
await page.setViewportSize({ width: 1440, height: 900 });
await page.waitForTimeout(700);

/* ================= 11. RAPID MULTI-SCENE SWITCHING ================= */
for (let round = 0; round < 2; round++) {
  for (const id of OBJECTS) {
    await page.click(`[data-testid="la-object-${id}"]`);
    await page.waitForTimeout(140);
  }
}
await page.waitForTimeout(1600);
d = await dbg();
check('LA11 rapid switching leaves a healthy single engine', d?.running === true && errors.length === 0, `scene=${d?.scene} frames=${d?.frames}`);

/* ================= 12. SIX THEME COMBINATIONS ================= */
const THEME_SHOTS = [];
for (const mode of ['dark', 'light']) {
  await gotoModule('settings');
  await page.click(`[data-testid="settings-theme-${mode}"]`);
  await page.waitForTimeout(500);
  for (const tid of ['nexus', 'glassmorphism', 'gold']) {
    await gotoModule('settings');
    await page.click(`[data-testid="settings-theme-card-${tid}"]`);
    await page.waitForTimeout(500);
    await gotoModule('home');
    await page.waitForSelector('[data-testid="living-art-canvas"]', { timeout: 10000 });
    await page.waitForTimeout(1600);
    d = await dbg();
    const st = await canvasStats();
    const goldMatte = tid !== 'gold' || (await page.evaluate(() => {
      const el = document.querySelector('.la-stage');
      return el ? getComputedStyle(el).backdropFilter === 'none' : false;
    }));
    check(`LA12 theme ${tid}/${mode} renders Living Art`, d?.theme?.themeId === tid && d?.theme?.appearance === mode && !!st && st.variance > 10,
      `mean=${st?.mean?.toFixed(1)} var=${st?.variance?.toFixed(0)}`);
    check(`LA12 gold stays matte (no blur)`, goldMatte);
    const shotPath = `/tmp/r39_theme_${tid}_${mode}.png`;
    THEME_SHOTS.push(shotPath);
    const b = await stageBox();
    await page.screenshot({ path: shotPath, clip: { x: b.x - 8, y: b.y - 60, width: Math.min(b.width + 16, 1180), height: Math.min(b.height + 90, 620) } });
  }
}

/* ================= 13. REDUCED MOTION ================= */
await gotoModule('settings');
await page.click('[data-testid="settings-reduced-motion"]');
await page.waitForTimeout(500);
await gotoModule('home');
await page.waitForSelector('[data-testid="living-art-canvas"]', { timeout: 10000 });
await page.waitForTimeout(1500);
d = await dbg();
const fpR1 = await canvasFingerprint();
await page.waitForTimeout(900);
const fpR2 = await canvasFingerprint();
check('LA13 reduced-motion → static poster, zero loop', d?.staticPoster === true && d?.running === false && fpR1 === fpR2, `running=${d?.running}`);
check('LA13 static badge shown', (await page.locator('[data-testid="la-static-badge"]').count()) === 1);
const reducedShot = '/tmp/r39_reduced_motion.png';
const bR = await stageBox();
await page.screenshot({ path: reducedShot, clip: { x: bR.x - 8, y: bR.y - 60, width: Math.min(bR.width + 16, 1180), height: Math.min(bR.height + 90, 620) } });
await gotoModule('settings');
await page.click('[data-testid="settings-reduced-motion"]');
await page.waitForTimeout(400);

/* ================= RESTORE DEFAULTS ================= */
await gotoModule('settings');
await page.click('[data-testid="settings-theme-dark"]');
await page.waitForTimeout(300);
await page.click('[data-testid="settings-theme-card-glassmorphism"]');
await page.waitForTimeout(300);

/* ================= FINAL ================= */
await gotoModule('home');
const finalErrs = errors.filter((e) => !e.includes('favicon'));
check('LA-FINAL zero console/page errors across the whole suite', finalErrs.length === 0, finalErrs.slice(0, 3).join(' | '));

console.log(results.join('\n'));
console.log(`\nSCENE_PIXEL_MEANS=${JSON.stringify(scenePixels)}`);
console.log(`TOTAL: ${pass} pass, ${fail} fail`);
await browser.close();
process.exit(fail === 0 ? 0 : 1);
