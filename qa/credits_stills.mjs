// The four standing pictures of the credits (application/frontend/public/credits/scene-N.webp and -gold), taken from the 3D itself:
// seen while it gets ready, and the whole film on a computer without 3D. Run again after a change to tool3d/cosmos.ts:
//   ./nexus demo; node qa/credits_stills.mjs <folder>        then cwebp -q 78 each of them into public/credits
import fs from 'node:fs'; import { launch, setTheme, BASE } from './lib.mjs';
const out = process.argv[2] ?? 'stills'; fs.mkdirSync(out, { recursive: true }); const b = await launch();
for (const gold of [false, true]) { await setTheme(gold ? 'gold' : 'nexus', 'dark', { reduced_motion: false, animation_intensity: 'fluid' }); const c = await b.newContext({ viewport: { width: 1520, height: 950 } }); await c.addInitScript(() => localStorage.setItem('nexus.tool3d', 'always')); await c.addInitScript({ path: new URL('./stopped_clock.js', import.meta.url).pathname });
  for (const [i, act] of ['name', 'pair', 'assistants', 'cast'].entries()) { const p = await c.newPage(); await p.goto(`${BASE}/?${gold}${act}#settings`); await p.getByTestId('settings-section-about').click(); await p.getByTestId('settings-open-credits-btn').click(); await p.waitForFunction(() => document.querySelector('[data-testid="credits-space"]')?.dataset.on === 'true', null, { timeout: 120000 });
    await p.addStyleTag({ content: '.cr > :not(.cr-space), .cr-space::before, .cr-space::after { display: none !important }' }); await p.evaluate(async ([a, n]) => { const t = window.__tm; t.freeze(); document.querySelector(`[data-testid="credits-act-${a}"]`).click(); for (let i = 0; i < n; i += 1) { t.step(40); if (i % 5 === 0) await t.idle(); } await t.idle(); }, [act, act === 'name' ? 25 : 150]);
    await p.screenshot({ path: `${out}/scene-${i + 1}${gold ? '-gold' : ''}.png` }); await p.close(); } await c.close(); }
await b.close();
