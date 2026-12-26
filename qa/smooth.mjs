/** Settings › Smoothness: the numbers of the test against pictures counted on the side, a slow computer that is told so, a screen
 *  that Windows does not use fully, stopping in the middle, and nothing to test where animations are off. */
import { BASE, launch, rpc, setTheme, soon, watch } from './lib.mjs';

let good = 0, bad = 0;
const ok = (name, yes, more = '') => { if (yes) good += 1; else bad += 1; console.log(`${yes ? 'ok  ' : 'FAIL'} ${name}${more ? ` (${more})` : ''}`); return yes; };
await setTheme('glassmorphism', 'dark', { reduced_motion: false, animation_intensity: 'fluid' });
const b = await launch(), sink = [], ctx = await b.newContext({ viewport: { width: 1280, height: 800 } });
await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE });
const p = await ctx.newPage();
watch(p, sink);
let screens = [];
await p.route('**/api/rpc', async (r) => (r.request().postDataJSON()?.cmd === 'screens' ? r.fulfill({ json: { ok: true, data: { screens } } }) : r.fallback()));
const T = (id) => p.getByTestId(id), there = async (id) => (await T(id).count()) > 0;
const open = async () => { await p.goto(`${BASE}/#settings`); await T('settings-section-smooth').click(); await T('settings-smooth').waitFor(); };
const kept = () => p.evaluate(() => JSON.parse(localStorage.getItem('nexus.smooth.v1') ?? '[]'));
/** Pictures counted by the page of the test, not by NEXUS, for each part of it and, like NEXUS, without the time in which it is made:
 *  on a computer without a graphics card a 3D scene takes a second and a half to be there. */
const aside = () => p.evaluate(() => {
  const seen = (window.__seen = {}), MADE = { scroll: 260, glass: 260, depth: 1700 };
  let last = 0, was = '', from = 0;
  const go = (now) => {
    const step = document.querySelector('[data-testid="smooth-test"]')?.dataset.step ?? '';
    if (step !== was) from = now;
    if (step && step === was && last - from >= (MADE[step] ?? 0)) (seen[step] ??= []).push(now - last);
    was = step; last = now;
    requestAnimationFrame(go);
  };
  requestAnimationFrame(go);
});
const run = async (ms = 60000) => { await T('smooth-start').click(); await T('smooth-test').waitFor(); await T('smooth-test').waitFor({ state: 'detached', timeout: ms }); };

/* ---- before the first time ---- */
await p.goto(BASE); await p.evaluate(() => localStorage.removeItem('nexus.smooth.v1'));
await open(); await p.reload(); await T('settings-section-smooth').click();
ok('before the first test it says what it does', (await T('settings-smooth').innerText()).includes('How smooth is it on your computer?'));
ok('and has nothing to copy', !(await there('smooth-copy')));

/* ---- a whole test ---- */
await aside();
const steps = [], look = setInterval(() => void p.evaluate(() => document.querySelector('[data-testid="smooth-test"]')?.dataset.step ?? '').then((s) => { if (s && steps.at(-1) !== s) steps.push(s); }, () => {}), 80);
const t0 = Date.now();
await run();
clearInterval(look);
ok('it goes through its five parts', steps.join() === 'still,scroll,glass,depth,pages', `${steps.join()} in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
ok('and comes back to its numbers', await soon(async () => there('smooth-result')));
const [one] = await kept(), side = await p.evaluate(() => window.__seen);
ok('four parts are counted', one?.parts?.map((x) => x.id).join() === 'scroll,glass,depth,pages', JSON.stringify(one?.parts));
ok('no number is impossible', one.parts.every((x) => x.fps > 0 && x.fps <= one.hz && x.kept > 0 && x.kept <= 1 && x.longest >= 1000 / one.hz - 1));
for (const x of one.parts) {
  const l = side[x.id] ?? [], fps = (l.length / l.reduce((a, c) => a + c, 0)) * 1000;
  ok(`${x.id}: the same as counted on the side`, Math.abs(fps - x.fps) <= Math.max(6, x.fps * 0.25), `NEXUS ${x.fps}, beside it ${fps.toFixed(1)}`);
}
const text = await T('smooth-result').innerText();
ok('the big number is the least of the four', text.startsWith(String(Math.min(...one.parts.map((x) => x.fps)))), text.replace(/\n/g, ' ').slice(0, 90));
ok('no graphics card here: it says that the processor draws', await there('smooth-hint-driver') || (await p.locator('body').innerText()).includes('The processor draws this window'));
await T('smooth-copy').click();
const copied = await p.evaluate(() => navigator.clipboard.readText());
ok('the numbers can be sent to somebody', /^NEXUS 1\.0\.0\.\d+, /.test(copied) && one.parts.every((x) => copied.includes(`${x.fps} a second, ${Math.round(x.kept * 100)}% in time`)), copied.split('\n')[0]);
ok('with nothing about whose computer it is', !/[A-Z]:\\|\/home|\/tmp/.test(copied));

/* ---- a slow computer ---- */
const cdp = await ctx.newCDPSession(p);
await cdp.send('Emulation.setCPUThrottlingRate', { rate: 14 });
await run(120000);
await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
await soon(async () => (await kept()).length === 2);
const [two] = await kept();
ok('a computer fourteen times slower has worse numbers', Math.min(...two.parts.map((x) => x.kept)) < 0.8, JSON.stringify(two.parts.map((x) => [x.id, x.fps, x.longest])));
ok('and is not called smooth', /not smooth yet|almost smooth/i.test(await T('smooth-result').innerText()));
if (await there('smooth-hint-theme')) {
  await T('smooth-hint-theme').click();
  ok('"Use Gold" really changes the theme', await soon(async () => (await rpc('settings_get')).theme_id === 'gold'));
}
await p.reload(); await T('settings-section-smooth').click();
ok('both are still there after a restart, the newest first', (await kept()).length === 2 && (await p.locator('body').innerText()).includes('Before'));

/* ---- a screen that Windows does not use fully ---- */
await setTheme('nexus', 'dark');
screens = [{ name: 'Another', main: true, here: false, width: 1920, height: 1080, hz: 60, best: 60 }, { name: 'This one', main: false, here: true, width: 2560, height: 1440, hz: 60, best: 165 }];
await p.reload(); await T('settings-section-smooth').click();
await run();
ok('a screen of 165 driven at 60 is told, for the screen it is on', await soon(async () => (await there('smooth-hint-screen')) && (await p.locator('body').innerText()).includes('Your screen can show 165 pictures a second')));
screens = [{ name: 'This one', main: true, here: true, width: 2560, height: 1440, hz: one.given * 2 - 1, best: one.given * 2 }];
await p.reload(); await T('settings-section-smooth').click();
await run();
await soon(async () => (await kept()).length === 4);
const four = (await kept())[0];
ok('a screen twice as fast as the window is not called smooth', four.hz === one.given * 2 && four.parts.every((x) => x.kept < 0.7) && !(await T('smooth-result').innerText()).includes('Nearly every picture'), JSON.stringify([four.hz, four.given]));
ok('and it says who shares the pictures out', await there('smooth-hint-shared'));

/* ---- stopping ---- */
// Nine seconds: on the slowest computers of GitHub one picture takes a second.
for (const [how, stop] of [['Esc', () => p.keyboard.press('Escape')], ['the button', () => T('smooth-stop').click()]]) {
  await T('smooth-start').click(); await T('smooth-test').waitFor(); await p.waitForTimeout(1500);
  await stop();
  ok(`${how} stops it at once`, await T('smooth-test').waitFor({ state: 'detached', timeout: 9000 }).then(() => true, () => false));
  ok('half a test is not kept', (await kept()).length === 4);
  ok('Settings are there again, where they were', await soon(async () => there('smooth-start')));
}
/* In the middle of the walk through the tools, too. */
await T('smooth-start').click(); await p.locator('[data-testid="smooth-test"][data-step="pages"]').waitFor({ timeout: 40000 });
await p.waitForTimeout(700); await p.keyboard.press('Escape');
ok('stopped on another page, it comes back to Settings', await soon(async () => (await there('smooth-start')) && !(await there('smooth-test'))));

/* ---- nothing moves: nothing to count ---- */
await setTheme('nexus', 'light', { reduced_motion: true });
await p.reload(); await T('settings-section-smooth').click();
ok('with animations off it says why it cannot', (await T('smooth-start').isDisabled()) && (await T('settings-smooth').innerText()).includes('Animations are off'));
await setTheme('nexus', 'dark', { reduced_motion: false });

const errors = sink.filter((x) => !/403|ERR_BLOCKED|ERR_TUNNEL|ERR_ABORTED|GPU stall|GL Driver/.test(x));
ok('no error in the page', !errors.length, errors.slice(0, 3).join(' | '));
await b.close();
console.log(`\n${good} ok, ${bad} failed`);
process.exit(bad ? 1 : 0);
