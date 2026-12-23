// The computer and a phone have NEXUS open at the same time: what one changes stays, whatever the other does afterwards.
import { launch, rpc, BASE, setTheme, soon } from './lib.mjs';
let pass = 0, fail = 0; const ok = (c, m, x = '') => { c ? pass++ : fail++; console.log(`  ${c ? 'ok  ' : 'FAIL'} ${m}`, c ? '' : x); };
await rpc('settings_reset'); await setTheme('glassmorphism', 'dark', { sidebar_altro_open: false }); const b = await launch();
const open = async (h) => { const p = await (await b.newContext({ viewport: { width: 1280, height: 800 } })).newPage(); await p.goto(`${BASE}/${h}`); await p.locator('main').waitFor(); await p.waitForTimeout(900); return p; };
const now = () => rpc('settings_get'); const one = await open('#home'), two = await open('#home');
// The first changes two things. The second, opened before, knows nothing of it.
await rpc('settings_save', { ...(await now()), speed_limit_kbps: 750, temperature_unit: undefined, vault_auto_lock_minutes: 9 });
await one.evaluate(() => { location.hash = '#settings'; }); await one.getByTestId('settings-motion-subtle').click(); ok(await soon(async () => (await now()).animation_intensity === 'subtle'), 'one: less motion');
const light = async (p) => p.locator('.nx-bar button[aria-label*="ight"], .nx-bar button[aria-label*="ark"]').first().click();
await light(two); ok(await soon(async () => (await now()).theme === 'light'), 'two: light'); await two.waitForTimeout(400); let s = await now();
ok(s.speed_limit_kbps === 750 && s.vault_auto_lock_minutes === 9 && s.animation_intensity === 'subtle', 'and what the first had changed is still there', JSON.stringify([s.speed_limit_kbps, s.vault_auto_lock_minutes, s.animation_intensity]));
// Opened right on a page, before it knows the settings: nothing is touched.
const three = await open('#qr'); s = await now(); ok(s.theme === 'light' && s.speed_limit_kbps === 750, 'three: opening a page changes nothing', JSON.stringify([s.theme, s.speed_limit_kbps])); await three.close();
// Several switches in one breath: all of them arrive.
await one.bringToFront(); for (const id of ['settings-motion-fluid', 'settings-reduced-motion', 'settings-dynamic-island']) await one.getByTestId(id).evaluate((e) => e.click()); ok(await soon(async () => { const x = await now(); return x.reduced_motion === true && x.dynamic_island === false && x.animation_intensity === 'fluid'; }), 'three switches in one breath', JSON.stringify(await now().then((x) => [x.reduced_motion, x.dynamic_island, x.animation_intensity])));
// A choice and at once another page: the choice counts all the same.
await one.getByTestId('settings-motion-subtle').evaluate((e) => { e.click(); location.hash = '#qr'; }); ok(await soon(async () => (await now()).animation_intensity === 'subtle'), 'a choice made while leaving the page', (await now()).animation_intensity);
await rpc('settings_reset'); await b.close(); console.log(`\n${pass} ok, ${fail} failed`); process.exit(fail ? 1 : 0);
