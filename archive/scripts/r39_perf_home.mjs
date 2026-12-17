/**
 * r39 PERF HARNESS — measures Home idle performance.
 * Usage: node r39_perf_home.mjs [--label=baseline|livingart]
 * Records: rAF fps over 8s idle, JS heap growth over 15s, long-task count,
 * main-thread input latency proxy (rAF jitter p95).
 */
import { createRequire } from 'module';
const require = createRequire('/home/user/NEXUS/application/frontend/');
const { chromium } = require('playwright');

const label = process.argv.find((a) => a.startsWith('--label='))?.split('=')[1] || 'baseline';
const BASE = 'http://localhost:4173';

async function cdpMetrics(cdp) {
  const { metrics } = await cdp.send('Performance.getMetrics');
  const get = (n) => metrics.find((m) => m.name === n)?.value ?? 0;
  return {
    heap: get('JSHeapUsedSize'),
    nodes: get('Nodes'),
    documents: get('Documents'),
    listeners: get('JSEventListeners'),
  };
}

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

await page.goto(BASE + '/#home', { waitUntil: 'domcontentloaded', timeout: 15000 });
await page.waitForTimeout(3000); // telemetry hydration

const cdp = await page.context().newCDPSession(page);
await cdp.send('Performance.enable');
const heapStart = (await cdpMetrics(cdp)).heap;

// --- fps sampling: 8s of pure rAF counting, no interaction ---
const fps = await page.evaluate(() => new Promise((resolve) => {
  let frames = 0;
  const deltas = [];
  let last = performance.now();
  const tick = (now) => {
    deltas.push(now - last); last = now; frames++;
    if (now - start < 8000) requestAnimationFrame(tick); else finish();
  };
  const start = performance.now();
  const finish = () => {
    deltas.sort((a, b) => a - b);
    const p95 = deltas[Math.floor(deltas.length * 0.95)] || 0;
    const avg = deltas.reduce((s, d) => s + d, 0) / Math.max(deltas.length, 1);
    resolve({ frames, avg, p95, fps: frames / 8 });
  };
  requestAnimationFrame(tick);
}));

// --- input latency proxy: click a nav-safe area, measure rAF delay ---
const latency = await page.evaluate(() => new Promise((resolve) => {
  const t0 = performance.now();
  requestAnimationFrame(() => resolve(performance.now() - t0));
}));

// --- 15s idle heap growth ---
await page.waitForTimeout(15000);
const heapEnd = (await cdpMetrics(cdp)).heap;

// --- long tasks ---
const longTasks = await page.evaluate(() => new Promise((resolve) => {
  let n = 0;
  const po = new PerformanceObserver((list) => { n += list.getEntries().length; });
  try { po.observe({ entryTypes: ['longtask'] }); } catch { resolve(-1); }
  setTimeout(() => { po.disconnect(); resolve(n); }, 5000);
}));

const la = await page.evaluate(() => (window.__NEXUS_LA_DEBUG ? { ...window.__NEXUS_LA_DEBUG } : null));

console.log(JSON.stringify({
  label,
  fps: Number(fps.fps.toFixed(1)),
  frameAvgMs: Number(fps.avg.toFixed(2)),
  frameP95Ms: Number(fps.p95.toFixed(2)),
  inputRafDelayMs: Number(latency.toFixed(2)),
  heapStartMB: Number((heapStart / 1048576).toFixed(1)),
  heapEndMB: Number((heapEnd / 1048576).toFixed(1)),
  heapGrowthMB: Number(((heapEnd - heapStart) / 1048576).toFixed(1)),
  longTasks5s: longTasks,
  nodes: (await cdpMetrics(cdp)).nodes,
  la: la ? { scene: la.scene, tier: la.tier, fps: la.fps, particles: la.particles, staticPoster: la.staticPoster } : null,
  consoleErrors: errors.length,
}, null, 2));

await browser.close();
if (errors.length) process.exitCode = 2;
