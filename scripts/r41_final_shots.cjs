/**
 * r41 final visual set — 9 scenes (3D+2D), 6 themes, fusion frames, transitions.
 * Screenshots composited at stage level (what the user actually sees).
 */
const { chromium } = require('/home/user/NEXUS/application/frontend/node_modules/playwright');
const fs = require('fs');

const BASE = 'http://127.0.0.1:4173';
const OUT = '/home/user/r41_shots_final';
fs.mkdirSync(OUT, { recursive: true });
const CLIP = { x: 240, y: 150, width: 1160, height: 560 };

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });

  await page.goto(BASE + '/#home', { waitUntil: 'domcontentloaded', timeout: 15000 });
  await page.waitForFunction(() => { const x = window.__NEXUS_LA_DEBUG; return x && x.glStatus === 'ready'; }, null, { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(1500);

  // 1. every scene, settled
  const SCENES = ['jellyfish', 'sun', 'moon', 'planets', 'butterflies', 'lifeforms', 'aurora', 'nebula']; // stardust: companion-only, not in dock (r39 gate)
  for (const id of SCENES) {
    await page.click(`[data-testid="la-object-${id}"]`);
    await page.waitForFunction((t) => window.__NEXUS_LA_DEBUG && window.__NEXUS_LA_DEBUG.scene === t, id, { timeout: 9000 }).catch(() => {});
    await page.waitForTimeout(2600);
    await page.screenshot({ path: `${OUT}/scene_${id}.png`, clip: CLIP });
    const d = await page.evaluate(() => { const x = window.__NEXUS_LA_DEBUG; return { s: x.scene, r: x.renderer, ph: x.phase?.phaseId, mood: x.phase?.mood }; });
    console.log(`scene_${id}: ${d.r} phase=${d.ph} mood=${d.mood}`);
  }

  // 2. signature/fusion frames (3D)
  await page.evaluate(() => window.__NVT_DEBUG?.forcePhase('bio-bloom', 'veil'));
  await page.waitForTimeout(2800);
  await page.screenshot({ path: `${OUT}/fusion_biolum-bloom.png`, clip: CLIP });
  await page.click('[data-testid="la-object-moon"]');
  await page.waitForFunction(() => window.__NEXUS_LA_DEBUG?.scene === 'moon', null, { timeout: 9000 }).catch(() => {});
  await page.evaluate(() => window.__NVT_DEBUG?.forcePhase('eclipse', 'veil'));
  await page.waitForTimeout(2800);
  await page.screenshot({ path: `${OUT}/fusion_eclipse.png`, clip: CLIP });
  await page.click('[data-testid="la-object-sun"]');
  await page.waitForFunction(() => window.__NEXUS_LA_DEBUG?.scene === 'sun', null, { timeout: 9000 }).catch(() => {});
  await page.evaluate(() => window.__NVT_DEBUG?.forcePhase('magnetic-activity', 'veil'));
  await page.waitForTimeout(2800);
  await page.screenshot({ path: `${OUT}/fusion_orbital-dust.png`, clip: CLIP });
  await page.click('[data-testid="la-object-planets"]');
  await page.waitForFunction(() => window.__NEXUS_LA_DEBUG?.scene === 'planets', null, { timeout: 9000 }).catch(() => {});
  await page.evaluate(() => window.__NVT_DEBUG?.forcePhase('moon-transit', 'veil'));
  await page.waitForTimeout(2800);
  await page.screenshot({ path: `${OUT}/fusion_moon-transit.png`, clip: CLIP });

  // 3. mid-transition overlays
  await page.evaluate(() => window.__NVT_DEBUG?.forceEdge('orbital-establish', 'portal'));
  await page.waitForTimeout(420);
  await page.screenshot({ path: `${OUT}/transition_portal.png`, clip: CLIP });
  await page.waitForTimeout(2200);
  await page.evaluate(() => window.__NVT_DEBUG?.forceEdge('moon-transit', 'starfield-reveal'));
  await page.waitForTimeout(420);
  await page.screenshot({ path: `${OUT}/transition_starfield-reveal.png`, clip: CLIP });
  await page.waitForTimeout(2200);

  // 4. themes on jellyfish 3D (dark + light per theme)
  await page.click('[data-testid="la-object-jellyfish"]');
  await page.waitForTimeout(1800);
  const THEMES = ['nexus', 'glassmorphism', 'gold'];
  for (const th of THEMES) {
    for (const app of ['dark', 'light']) {
      await page.evaluate(([t, a]) => {
        document.documentElement.setAttribute('data-nexus-theme', t);
        document.documentElement.setAttribute('data-theme', a);
      }, [th, app]);
      await page.waitForTimeout(1400);
      await page.screenshot({ path: `${OUT}/theme_${th}_${app}.png`, clip: CLIP });
    }
  }
  // restore app default theme state
  await page.evaluate(() => {
    document.documentElement.setAttribute('data-nexus-theme', 'glassmorphism');
    document.documentElement.setAttribute('data-theme', 'dark');
  });

  console.log(`ERRORS: ${errs.length}`); errs.slice(0, 4).forEach((e) => console.log('  ' + e.slice(0, 160)));
  console.log('DONE shots in ' + OUT);
  await browser.close();
  process.exit(errs.length === 0 ? 0 : 1);
})().catch((e) => { console.log('CRASH', String(e).split('\n')[0]); process.exit(2); });
