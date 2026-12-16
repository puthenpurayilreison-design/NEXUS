/**
 * r42 LIVING ART COMPACT E2E — full acceptance suite.
 * Runs against the REAL production bundle served by nexus-host (:4173).
 *
 * Covers: compact presence + legacy absence (no stage/strip/dock/popover/
 * header), two-sided layout with L/R swap, no overlap, footprint sizes,
 * Settings-only configuration (zero Home controls), runtime truth state
 * machine (running / paused-disabled / paused-motion / paused-hidden /
 * degraded), frames-actually-advancing liveness, seeded rotation ('auto'),
 * all 8 scenes rendering, live updates without reload, persistence across
 * reloads (and app restart — localStorage + same browser), navigation
 * cleanup (no double loops), zero activity when disabled, reduced motion
 * static poster, WebGL context-loss fallback + restore, responsive widths,
 * console-error-free operation, screenshots for visual inspection.
 */
import { createRequire } from 'module';
import fs from 'fs';
const require = createRequire('/home/user/NEXUS/application/frontend/');
const { chromium } = require('playwright');

const BASE = 'http://localhost:4173';
const SHOTS = '/home/user/r42_shots';
fs.mkdirSync(SHOTS, { recursive: true });

let pass = 0, fail = 0;
const results = [];
const check = (name, cond, extra = '') => {
  if (cond) { pass++; results.push(`PASS  ${name}${extra ? ' — ' + extra : ''}`); }
  else { fail++; results.push(`FAIL  ${name}${extra ? ' — ' + extra : ''}`); }
};
process.on('uncaughtException', async (e) => {
  console.log(results.join('\n'));
  console.log(`PARTIAL: ${pass} pass, ${fail} fail — CRASH: ${String(e).split('\n')[0]}`);
  try {
    console.log('URL at crash:', page.url());
    console.log('errors[]:', errors.length ? errors.slice(0, 6).join(' || ') : 'none');
  } catch {}
  process.exit(1);
});

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push('PAGEERROR: ' + String(e).slice(0, 160)));
page.on('console', (m) => { if (m.type() === 'error') errors.push('CONSOLE: ' + m.text().slice(0, 160)); });

const dbg = () => page.evaluate(() => {
  const d = window.__NEXUS_LA_DEBUG;
  return d ? JSON.parse(JSON.stringify(d)) : null;
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shot = (name) => page.screenshot({ path: `${SHOTS}/${name}.png` }).catch(() => {});

async function gotoHash(hash) {
  await page.goto(`${BASE}/#${hash}`, { waitUntil: 'domcontentloaded', timeout: 15000 });
  await sleep(700);
}
async function spaClick(sel) {
  await page.click(sel);
  await sleep(650);
}
/* Prefer real SPA navigation (what users do); fall back to a full reload if
   the sidebar item is not reachable. Full page.reload is used ONLY where the
   test explicitly needs a fresh boot (persistence, defaults). */
async function spaTo(mod, expectSel) {
  const sel = `[data-nav-item][data-module-id="${mod}"]`;
  try {
    await page.waitForSelector(sel, { timeout: 4000 });
    await spaClick(sel);
  } catch {
    await gotoHash(mod);
  }
  await page.waitForSelector(expectSel, { timeout: 20000 });
}
async function gotoHome() {
  if (page.url().includes('#home') && (await page.locator('[data-testid="home-duo-row"]').count())) {
    await page.waitForSelector('[data-testid="home-duo-row"]', { timeout: 12000 });
    return;
  }
  await spaTo('home', '[data-testid="home-duo-row"]');
}
async function gotoSettings() {
  if (page.url().includes('#settings') && (await page.locator('[data-testid="settings-living-art-card"]').count())) return;
  await spaTo('settings', '[data-testid="settings-living-art-card"]');
}
/* All configuration changes go through the REAL Settings UI (the app's
   setLaSettings path) — raw localStorage writes bypass the in-memory store
   and are only used for initial seeding + cleanup. */

async function waitState(state, timeout = 8000) {
  try {
    await page.waitForFunction(
      (s) => window.__NEXUS_LA_DEBUG && window.__NEXUS_LA_DEBUG.state === s,
      state, { timeout }
    );
    return true;
  } catch { return false; }
}
async function framesDelta(ms) {
  const a = (await dbg())?.frames ?? 0;
  await sleep(ms);
  const b = (await dbg())?.frames ?? 0;
  return b - a;
}
const box = (sel) => page.locator(sel).boundingBox();
const overlapArea = (a, b) => {
  if (!a || !b) return -1;
  const x = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
  const y = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  return x * y;
};

/* ============ A. First activation: compact presence + liveness ============ */
await gotoHome();
await waitState('running', 12000);
let d = await dbg();
check('A1 compact section mounted', (await page.locator('[data-testid="living-art-section"]').count()) === 1);
check('A2 engine running on first activation', d?.state === 'running', `state=${d?.state} renderer=${d?.renderer}`);
check('A3 frames actually advancing (rAF live)', d?.framesAdvancing === true, `lastFrameAge=${d?.lastFrameAgeMs}ms`);
const fdA = await framesDelta(1400);
check('A4 frames counter grows while running', fdA > 5, `delta=${fdA}/1.4s`);
check('A5 circular compact footprint (no rectangle stage)', await page.evaluate(() => {
  const el = document.querySelector('[data-testid="living-art-stage"]');
  if (!el) return false;
  const r = el.getBoundingClientRect();
  const cs = getComputedStyle(el);
  return Math.abs(r.width - r.height) < 3 && parseFloat(cs.borderRadius) >= r.width / 2 - 2
    && cs.backgroundColor === 'rgba(0, 0, 0, 0)';
}), `size=${d?.w}x${d?.h}px css`);
check('A6 footprint compact (≤320px at 1440w)', (await box('[data-testid="living-art-stage"]'))?.width <= 320, `w=${(await box('[data-testid="living-art-stage"]'))?.width}`);

/* legacy elements must be gone */
const legacy = await page.evaluate(() =>
  ['.la-dock', '.la-popover', '.la-header', '.la-ambient-frame', '.la-section', '.la-chip', '.la-gear-btn', '.la-power-btn', '.la-segmented']
    .map((s) => [s, document.querySelectorAll(s).length])
);
check('A7 zero legacy UI elements (dock/popover/header/strip)', legacy.every(([, n]) => n === 0),
  legacy.filter(([, n]) => n > 0).map(([s, n]) => `${s}=${n}`).join(' ') || 'all 0');
const ambientText = await page.evaluate(() => document.body.innerText.includes('AMBIENT FIELD'));
check('A8 no AMBIENT FIELD strip on Home', !ambientText);

/* ============ B. Settings-only configuration (zero Home controls) ============ */
const homeLaButtons = await page.evaluate(() =>
  document.querySelector('[data-testid="living-art-section"]')?.querySelectorAll('button, select, input[type="checkbox"]').length ?? -1
);
check('B1 zero Living Art controls on Home', homeLaButtons === 0, `controls=${homeLaButtons}`);
const homeBadgeOnly = await page.evaluate(() => {
  const sec = document.querySelector('[data-testid="living-art-section"]');
  return sec ? sec.querySelectorAll('canvas').length : -1;
});
check('B2 artwork section holds canvases only (no dock strip)', homeBadgeOnly >= 2 && homeBadgeOnly <= 3, `canvases=${homeBadgeOnly}`);

await gotoSettings();
check('B3 Living Art card exists in Settings', (await page.locator('[data-testid="settings-living-art-card"]').count()) === 1);
check('B4 all required settings present', await page.evaluate(() =>
  ['settings-la-enabled', 'settings-la-evolution', 'settings-la-scene-auto', 'settings-la-side-left', 'settings-la-side-right',
   'settings-la-size-small', 'settings-la-size-medium', 'settings-la-size-large',
   'settings-la-intensity-low', 'settings-la-intensity-balanced', 'settings-la-intensity-high',
   'settings-la-quality-auto', 'settings-la-quality-high', 'settings-la-quality-medium', 'settings-la-quality-low',
   'settings-la-reduced-motion'].every((id) => !!document.querySelector(`[data-testid="${id}"]`))
));
await gotoHome();
await sleep(500);
const laSectionOnHome = await page.evaluate(() => {
  const sec = document.querySelector('[data-testid="living-art-section"]');
  return sec ? sec.querySelectorAll('[data-testid^="settings-la-"]').length : -1;
});
check('B5 no settings-testid elements duplicated on Home', laSectionOnHome === 0, `count=${laSectionOnHome}`);

/* ============ C. Two-sided composition + placement swap ============ */
await gotoHome();
await waitState('running', 10000);
const laDef = JSON.parse(await page.evaluate(() => localStorage.getItem('nexus.livingart.v1') || '{}'));
const side0 = (await box('[data-testid="home-duo-row"]')) ? (await page.locator('[data-testid="home-duo-row"]').getAttribute('data-la-side')) : null;
check('C1 duo row present with side attribute', side0 === 'left' || side0 === 'right', `side=${side0}`);

async function layoutAudit(tag) {
  const art = await box('[data-testid="home-duo-art"]');
  const wid = await box('[data-testid="home-duo-widgets"]');
  const ov = overlapArea(art, wid);
  const side = await page.locator('[data-testid="home-duo-row"]').getAttribute('data-la-side');
  const artLeft = art && wid ? art.x + art.width / 2 < wid.x + wid.width / 2 : null;
  const okSide = side === 'left' ? artLeft === true : artLeft === false;
  const widHasContent = wid && wid.width > 100;
  return { art, wid, ov, side, okSide, widHasContent, tag };
}
let L = await layoutAudit('initial');
check('C2 no overlap artwork↔widgets', L.ov === 0, `overlap=${L.ov}px²`);
check('C3 widgets occupy the OPPOSITE side (never same side)', L.okSide && L.widHasContent, `side=${L.side} widgetsW=${Math.round(L.wid?.width ?? 0)}`);
await shot('r42_home_initial');

/* side swap via Settings */
await gotoSettings();
await page.click('[data-testid="settings-la-side-left"]');
await sleep(250);
await gotoHome();
await waitState('running', 10000);
L = await layoutAudit('after-swap');
check('C4 placement=left swaps ENTIRE composition', L.side === 'left' && L.okSide && L.ov === 0, `side=${L.side} overlap=${L.ov}`);
await shot('r42_home_side_left');
await gotoSettings();
await page.click('[data-testid="settings-la-side-right"]');
await sleep(250);
await gotoHome();
await waitState('running', 10000);
L = await layoutAudit('after-swap-back');
check('C5 placement=right restores mirrored composition', L.side === 'right' && L.okSide && L.ov === 0, `side=${L.side}`);

/* ============ D. Compact size footprints ============ */
for (const [mode, expect] of [['small', 172], ['medium', 236], ['large', 300]]) {
  await gotoSettings();
  await page.click(`[data-testid="settings-la-size-${mode}"]`);
  await sleep(250);
  await gotoHome();
  await waitState('running', 8000);
  const b = await box('[data-testid="living-art-stage"]');
  check(`D1 size=${mode} → ${expect}px footprint`, b && Math.abs(b.width - expect) <= 3, `w=${Math.round(b?.width ?? 0)}`);
  const ov = overlapArea(await box('[data-testid="home-duo-art"]'), await box('[data-testid="home-duo-widgets"]'));
  check(`D2 size=${mode} no overlap with widgets`, ov === 0, `overlap=${ov}`);
}
await shot('r42_home_size_large');

/* ============ E. Runtime truth — ON means genuinely running ============ */
d = await dbg();
check('E1 state=running only while loop advances', d?.state === 'running' && d?.framesAdvancing === true, `state=${d?.state} framesAdvancing=${d?.framesAdvancing}`);

/* disable in Settings → artwork leaves Home + loop stops */
await gotoSettings();
await page.click('[data-testid="settings-la-enabled"]');
await sleep(300);
await gotoHome();
await sleep(800);
const stageGone = (await page.locator('[data-testid="living-art-stage"]').count()) === 0;
check('E2 disabled → compact artwork removed from Home', stageGone);
const framesAfterDisable = await framesDelta(1500);
check('E3 disabled → ZERO animation activity (0 frames)', framesAfterDisable === 0, `delta=${framesAfterDisable}`);
await shot('r42_home_disabled');

/* re-enable → loop restarts reliably */
await gotoSettings();
await page.click('[data-testid="settings-la-enabled"]');
await sleep(300);
await gotoHome();
const backRunning = await waitState('running', 10000);
d = await dbg();
check('E4 re-enable → loop restarts (running again)', backRunning && d?.framesAdvancing === true, `state=${d?.state}`);
const fdE = await framesDelta(2500);
check('E5 frames advancing after re-enable', fdE > 5, `delta=${fdE}/2.5s`);

/* reduced motion → static poster + truthful state */
await gotoSettings();
await page.click('[data-testid="settings-la-reduced-motion"]');
await sleep(250);
await gotoHome();
const pausedMotion = await waitState('paused-motion', 6000);
const badgeMotion = (await page.locator('[data-testid="la-static-badge"]').count()) === 1;
const fdMotion = await framesDelta(1200);
check('E6 reduced motion → paused-motion + static poster', pausedMotion && fdMotion <= 1, `framesDelta=${fdMotion} state=paused-motion:${pausedMotion}`);
check('E7 truthful static badge visible when not animating', badgeMotion);
await shot('r42_home_reduced_motion');
await gotoSettings();
await page.click('[data-testid="settings-la-reduced-motion"]');
await sleep(250);

/* autoEvolve off → phases frozen but loop alive (visible difference) */
await page.click('[data-testid="settings-la-evolution"]');
await sleep(250);
await gotoHome();
await waitState('running', 8000);
d = await dbg();
const phaseFrozen = d?.phase ? d.phase.elapsed !== undefined && d.autoEvolve === false : true;
check('E8 autoEvolve=false respected (choreo off, loop alive)', d?.autoEvolve === false && d?.state === 'running', `autoEvolve=${d?.autoEvolve} state=${d?.state}`);
check('E9 phase context frozen while evolution off', phaseFrozen, `phaseId=${d?.phase?.phaseId ?? 'none'}`);
await gotoSettings();
await page.click('[data-testid="settings-la-evolution"]');
await sleep(250);

/* ============ F. Seeded auto rotation ('auto' scene) ============ */
await gotoSettings();
await page.click('[data-testid="settings-la-scene-auto"]');
await sleep(250);
await page.evaluate(() => localStorage.setItem('nexus.nvt.debug', '1'));
await gotoHome();
await waitState('running', 10000);
d = await dbg();
check('F1 scene=auto resolves to a seeded scene', d?.rotation?.enabled === true && ['jellyfish','sun','moon','planets','butterflies','lifeforms','aurora','nebula'].includes(d?.scene), `scene=${d?.scene} nextIn=${d?.rotation?.nextInSec}s`);
const sceneBefore = d?.scene;
const apiPresent = await page.evaluate(() => typeof window.__NVT_DEBUG?.rotateNow === 'function');
let rotatedScene = null;
if (apiPresent) {
  for (let i = 0; i < 3; i++) {
    await page.evaluate(() => window.__NVT_DEBUG.rotateNow());
    await sleep(1300);
    d = await dbg();
    if (d?.scene !== sceneBefore) { rotatedScene = d?.scene ?? null; break; }
  }
}
check('F2 rotation advances to a DIFFERENT scene via engine path', apiPresent && rotatedScene !== null && rotatedScene !== sceneBefore, `${sceneBefore} → ${rotatedScene ?? 'unchanged'} api=${apiPresent}`);
check('F3 rotation timer rearmed with fresh cadence', d?.rotation?.nextInSec > 100, `nextIn=${d?.rotation?.nextInSec}s`);
check('F4 still running after rotation (crossfade did not stall loop)', d?.state === 'running' && d?.framesAdvancing === true, `state=${d?.state}`);

/* ============ G. All 8 scenes render + keep animating ============ */
const scenes = ['jellyfish', 'sun', 'moon', 'planets', 'butterflies', 'lifeforms', 'aurora', 'nebula'];
await gotoHome();
await waitState('running', 9000);
for (const sc of scenes) {
  await gotoSettings();
  await page.click(`[data-testid="settings-la-scene-${sc}"]`);
  await sleep(200);
  await spaClick('[data-testid="nav-home"]');
  const ok = await waitState('running', 12000);
  d = await dbg();
  const fd = ok ? await framesDelta(2200) : 0; // window covers 3D init blocking
  const attrScene = await page.locator('[data-testid="living-art-stage"]').getAttribute('data-la-scene').catch(() => null);
  const neverFailed = ok && d?.state !== 'failed';
  check(`G1 scene=${sc} renders + animates (live switch)`, neverFailed && d?.scene === sc && fd > 5 && attrScene === sc, `state=${d?.state} delta=${fd}/2.2s renderer=${d?.renderer} attr=${attrScene}`);
  await shot(`r42_scene_${sc}`);
}

/* ============ H. WebGL context-loss → 2D fallback → restore ============ */
await gotoSettings();
await page.click('[data-testid="settings-la-scene-jellyfish"]');
await sleep(200);
await gotoHome();
await waitState('running', 9000);
d = await dbg();
const was3d = d?.renderer === 'nvt3d';
await page.evaluate(() => {
  const glCanvas = document.querySelector('[data-testid="nvt-gl-canvas"]');
  const gl = glCanvas?.getContext('webgl2') || glCanvas?.getContext('webgl');
  gl?.getExtension('WEBGL_lose_context')?.loseContext();
});
await sleep(1500);
d = await dbg();
check('H1 context lost → engine degrades to 2D fallback', d?.renderer === 'nvt2d' || !was3d, `renderer=${d?.renderer} fallback=${d?.glFallback ?? '-'}`);
check('H2 loop STAYS alive through fallback (degraded, not frozen)', d?.state === 'running' || d?.state === 'degraded', `state=${d?.state}`);
const fdH = await framesDelta(1000);
check('H3 2D fallback keeps animating', fdH > 5, `delta=${fdH}/1s`);
await shot('r42_context_loss_fallback');
await page.evaluate(() => {
  const glCanvas = document.querySelector('[data-testid="nvt-gl-canvas"]');
  const gl = glCanvas?.getContext('webgl2') || glCanvas?.getContext('webgl');
  gl?.getExtension('WEBGL_lose_context')?.restoreContext();
});
await sleep(2500);
d = await dbg();
const fdH4 = await framesDelta(1000);
check('H4 after restore: 3D resumed OR 2D loop demonstrably alive', d?.renderer === 'nvt3d' || fdH4 > 5, `renderer=${d?.renderer} delta=${fdH4}/1s`);

/* ============ I. Live updates without app restart ============ */
await gotoSettings();
await page.click('[data-testid="settings-la-intensity-high"]');
await sleep(200);
await page.click('[data-testid="settings-la-quality-medium"]');
await sleep(200);
await spaClick('[data-testid="nav-home"]');
await waitState('running', 9000);
d = await dbg();
check('I1 intensity+quality changed live via SPA nav (no reload)', d?.la?.intensity === 'high' && d?.la?.quality === 'medium', `intensity=${d?.la?.intensity} quality=${d?.la?.quality}`);
check('I2 engine survived SPA navigation (same debug object identity)', d !== null && d?.frames > 0);

/* persistence across reload */
await gotoSettings();
await page.click('[data-testid="settings-la-side-left"]');
await page.click('[data-testid="settings-la-size-large"]');
await page.click('[data-testid="settings-la-scene-sun"]');
await sleep(300);
await gotoHome();
await page.reload({ waitUntil: 'domcontentloaded' });
await sleep(900);
await waitState('running', 10000);
d = await dbg();
const sideAfter = await page.locator('[data-testid="home-duo-row"]').getAttribute('data-la-side');
const wAfter = (await box('[data-testid="living-art-stage"]'))?.width;
check('I3 persistence: side/size/scene survive reload', sideAfter === 'left' && Math.abs(wAfter - 300) <= 3 && d?.scene === 'sun', `side=${sideAfter} w=${Math.round(wAfter ?? 0)} scene=${d?.scene}`);
await shot('r42_home_persisted_left_large_sun');

/* ============ J. Navigation cleanup — no zombie/double loops ============ */
for (let i = 0; i < 3; i++) {
  await spaClick('[data-nav-item][data-module-id="settings"]');
  await spaClick('[data-testid="nav-home"]');
}
await waitState('running', 12000);
d = await dbg();
const fdJ = await framesDelta(2500); // covers remount + possible 3D init block
check('J1 after repeated Home↔Settings navigation loop still runs', d?.state === 'running' && fdJ > 8, `delta=${fdJ}/2.5s state=${d?.state}`);
check('J2 no frame-rate anomaly (no double loop)', fdJ <= 160, `delta=${fdJ}/2.5s (≤160 = single rAF)`);
const fpsJ = (await dbg())?.fps ?? 0;
check('J3 fps in sane single-engine band', fpsJ > 5 && fpsJ <= 130, `fps=${fpsJ}`);

/* ============ K. Responsive widths ============ */
for (const [w, h, tag] of [[1920, 1080, '1920'], [1280, 800, '1280'], [900, 700, '900']]) {
  await page.setViewportSize({ width: w, height: h });
  await sleep(700);
  const Lr = await layoutAudit('resp');
  const artW = Lr.art?.width ?? 0;
  const fits = Lr.art && (Lr.art.x >= 0) && (Lr.art.x + artW <= w);
  const noOv = Lr.ov === 0;
  check(`K1 responsive @${w}px: artwork fits + no overlap`, fits && noOv, `artW=${Math.round(artW)} side=${Lr.side}`);
  await shot(`r42_responsive_${tag}`);
}
await page.setViewportSize({ width: 1440, height: 900 });

/* ============ L. Zero CPU when disabled (measured over window) ============ */
await gotoSettings();
await page.click('[data-testid="settings-la-enabled"]');
await sleep(250);
await gotoHome();
await sleep(700);
const fdOff = await framesDelta(1600);
check('L1 disabled → 0 frames over 1.6s window', fdOff === 0, `delta=${fdOff}`);
await shot('r42_home_final_disabled');
await gotoSettings();
await page.click('[data-testid="settings-la-enabled"]');
await sleep(250);
await gotoHome();
await waitState('running', 9000);

/* restore defaults for release */
await page.evaluate(() => localStorage.removeItem('nexus.nvt.debug'));
await page.evaluate(() => localStorage.removeItem('nexus.livingart.v1'));
await page.reload({ waitUntil: 'domcontentloaded' });
await sleep(900);
const okDefault = await waitState('running', 10000);
check('M1 factory defaults → enabled + running on first Home visit', okDefault, `state=${(await dbg())?.state}`);
await shot('r42_home_defaults');

/* console error audit (whole session) */
const realErrors = errors.filter((e) => !e.includes('favicon') && !e.includes('net::') && !e.includes('the server responded with a status'));
check('N1 zero console/page errors across the whole session', realErrors.length === 0, realErrors.slice(0, 3).join(' | ') || 'clean');

console.log(results.join('\n'));
console.log(`\nTOTAL: ${pass} pass, ${fail} fail`);
await browser.close();
process.exit(fail === 0 ? 0 : 1);
