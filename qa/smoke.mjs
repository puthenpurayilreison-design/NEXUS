// Opens every page: no errors, nothing outside the edges, not empty. Run by ./nexus check
import { launch, MODULES, BASE } from './lib.mjs';
const b = await launch();
const p = await (await b.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
let log = [];
let bad = 0;
const noise = /accounts.google|ERR_|Failed to load resource|GL Driver|WebGL/;
p.on('console', (m) => { if (m.type() === 'error' && !noise.test(m.text())) log.push(m.text().slice(0, 200)); });
p.on('pageerror', (e) => log.push(`PAGE ${e.message.slice(0, 200)}`));
for (const m of MODULES) {
  log = [];
  await p.goto(`${BASE}/?${m}#${m}`);
  await p.waitForTimeout(m === 'analyzer' ? 4000 : 1500);
  // A slow computer may still be building the page: up to six seconds more, never for a page that is empty for good.
  await p.waitForFunction(() => (document.querySelector('main')?.innerText.trim().length ?? 0) > 40, null, { timeout: 6000 }).catch(() => undefined);
  const [text, over] = await p.evaluate(() => {
    const x = document.querySelector('main');
    return [x.innerText.trim().length, x.scrollWidth - x.clientWidth];
  });
  const ok = text > 40 && over <= 0 && !log.length;
  if (!ok) bad += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${m.padEnd(12)} text ${text}, outside the edge ${over}, errors ${log.length} ${log[0] ?? ''}`);
}
// The label of an icon appears, goes away, and leaves the title where it was.
await p.goto(`${BASE}/?x#settings`);
await p.waitForTimeout(1500);
const el = p.locator('header [title]').first();
const title = await el.getAttribute('title');
await el.hover();
await p.locator('.nx-hint').waitFor({ timeout: 6000 }).catch(() => undefined);
const shown = await p.locator('.nx-hint').innerText().catch(() => '');
await p.mouse.move(640, 640);
await p.locator('.nx-hint').waitFor({ state: 'detached', timeout: 6000 }).catch(() => undefined);
const gone = (await p.locator('.nx-hint').count()) === 0 && (await p.locator('header [title]').first().getAttribute('title')) === title;
const tip = shown === title && gone;
if (!tip) bad += 1;
console.log(`${tip ? 'ok  ' : 'FAIL'} labels of the icons`);
console.log(`\n${MODULES.length + 1 - bad} ok, ${bad} failed`);
await b.close();
process.exit(bad ? 1 : 0);
