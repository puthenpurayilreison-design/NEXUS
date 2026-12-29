// Everything that opens over a page: menus, panels, windows. Pictures, and the same mistakes ui.mjs looks for on the pages.
//   node overlays.mjs <theme-mode> [WxH]     then: python3 ui_contrast.py
import fs from 'fs';
import { launch, setTheme, rpc, BASE } from './lib.mjs';
import { mock } from './look.mjs'; import { look } from './see.mjs';
const [tm = 'glassmorphism-dark', size = '1280x800', only = ''] = process.argv.slice(2); // only: about,credits
const [w, h] = size.split('x').map(Number); fs.mkdirSync('ui', { recursive: true });
const [a, m] = tm.split('-'); await setTheme(a, m);
const b = await launch(); const touch = w < 600;
const p = await (await b.newContext({ viewport: { width: w, height: h }, hasTouch: touch, isMobile: touch })).newPage();
p.on('pageerror', (e) => console.log('ERROR', e.message)); await mock(p);
const id = (x) => p.locator(`[data-testid="${x}"]`).first();
const go = async (g) => { await p.goto(`${BASE}/?o${g}#${g}`); await p.waitForTimeout(1500); };
const all = []; let wrong = 0;
const shot = async (n) => { await p.waitForTimeout(800); const f = `ui/over-${n}-${w}-${tm}-0.png`, r = await p.evaluate(look); await p.screenshot({ path: f }); all.push({ f, g: `over ${n}`, w, tm, texts: r.texts }); for (const x of r.out) if (!/Demo, made-up data/.test(x)) { wrong += 1; console.log(`${n} ${x}`); } };
const tryIt = async (n, f) => { if (only && !only.split(',').includes(n)) return; try { await f(); await shot(n); } catch (e) { console.log('could not open', n, e.message.split('\n')[0]); if (only) process.exitCode=1; } };
await tryIt('theme', async () => { await go('settings'); await id('topbar-theme-picker-btn').click({ timeout: 4000 }); });
await tryIt('bell', async () => { await go('home'); await id('notification-center-btn').click({ timeout: 4000 }); });
await tryIt('search', async () => { await go('home'); await id('global-search-trigger').click({ timeout: 4000 }); await p.waitForTimeout(300); await p.keyboard.type('pdf'); });
await tryIt('menu', async () => { await go('tempmail'); await p.locator('main [aria-haspopup="menu"]').last().click({ timeout: 4000 }); });
await tryIt('scrolled', async () => { await go('home'); await p.evaluate(() => document.querySelector('main').scrollTo(0, 420)); });
await tryIt('download', async () => { await go('downloads'); await id('dl-new-btn').click({ timeout: 4000 }); });
if (!touch) await tryIt('tools', async () => { await go('home'); if ((await id('nav-altro-toggle').getAttribute('aria-expanded')) === 'false') await id('nav-altro-toggle').click({ timeout: 4000 }); });
await tryIt('countdown', async () => { await go('count'); await p.locator('.nc-open').first().click({ timeout: 4000 }); await id('count-immersive').waitFor(); });
if (touch) await tryIt('more', async () => { await go('home'); await id('mobile-tab-more').click({ timeout: 4000 }); });
await tryIt('about', async () => { await go('settings'); await id('settings-section-about').click(); await id('settings-open-credits-btn').click(); await id('nexus-about-modal').waitFor(); });
await tryIt('credits', async () => { if(await id('nexus-about-close-btn').isVisible()) await id('nexus-about-close-btn').click(); await go('settings'); await id('settings-section-about').click(); await id('settings-open-credits-btn').click(); await id('credits-act-cast').click(); /* the list at the end of the film, without the film before it */ await id('about-credits-section').waitFor({timeout:22000}); await p.waitForTimeout(2500); });
await b.close(); await rpc('settings_reset'); fs.writeFileSync('ui/texts.json', JSON.stringify(all)); console.log(`${wrong} things to look at, ${all.length} pictures`);
