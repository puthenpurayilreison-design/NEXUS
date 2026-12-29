// The movements with a name (t-…): counted in the code, and seen really happening. Each may change only what the graphics card moves by
// itself, none goes on for ever, none plays with animations off.
//   BASE=http://127.0.0.1:4175 node moves.mjs          on the demo: everything but the vault
//   BASE=http://127.0.0.1:4310 node moves.mjs vault    on the real engine: the vault and its documents
import fs from 'node:fs'; import path from 'node:path'; import { launch, rpc, BASE, setTheme, soon } from './lib.mjs';
const VAULT = process.argv[2] === 'vault', mine = (n) => /^t-(vault|gate|doc|key)-/.test(n) === VAULT; let bad = 0, good = 0;
const ok = (v, m, x = '') => { v ? good++ : bad++; console.log(v ? '  ok  ' : '  FAIL', m, v ? '' : JSON.stringify(x)); };
// ---- in the code ----
const root = ['../application/frontend/src', '../../application/frontend/src'].map((x) => path.resolve(import.meta.dirname, x)).find((x) => fs.existsSync(x)), names = new Map();
if (root) {
  const files = fs.readdirSync(root, { recursive: true }).filter((f) => /\.(css|tsx?)$/.test(f)).map((f) => [f, fs.readFileSync(path.join(root, f), 'utf8')]), css = files.filter(([f]) => f.endsWith('.css')), twice = [], heavy = [], unused = [];
  const all = css.map(([, s]) => s.replace(/\/\*[\s\S]*?\*\//g, '')).join('\n');
  for (const [f, s] of css) for (const m of s.matchAll(/@keyframes (t-[\w-]+)\s*\{((?:[^{}]*\{[^{}]*\})*)\s*\}/g)) {
    if (names.has(m[1])) twice.push(m[1]); names.set(m[1], f);
    const what = [...m[2].matchAll(/([\w-]+)\s*:/g)].map((x) => x[1]).filter((x) => !/^(opacity|transform|translate|scale|rotate|stroke-dashoffset|offset-distance)$/.test(x)); if (what.length) heavy.push([m[1], what]);
    if (!new RegExp(`animation(-name)?:[^;{}]*\\b${m[1]}\\b(?!-)`).test(all)) unused.push(m[1]);
  }
  for (const [f, s] of files.filter(([f]) => !f.endsWith('.css'))) for (const m of s.matchAll(/id:[^,;\n]*?'(t-[\w-]+)'(?:\s*:\s*'(t-[\w-]+)')?/g)) for (const n of [m[1], m[2]]) if (n) names.set(n, f);
  for (const n of ['t-widget-land', 't-widget-jelly']) names.set(n, 'modules/home/HomeGrid.tsx');
  ok(names.size >= 100, `${names.size} movements with a name of their own`, names.size); ok(!twice.length, 'no name is used twice', twice); ok(!heavy.length, 'only what the graphics card moves by itself', heavy); ok(!unused.length, 'each is used', unused);
}
// ---- on the screen ----
const b = await launch(); const seen = new Set(), errs = [];
const room = async (size = { width: 1440, height: 900 }) => {
  const c = await b.newContext({ viewport: size }); await c.exposeFunction('__told', (n) => void seen.add(n));
  await c.addInitScript(() => { const told = new Set(), tell = (n) => { if (/^t-/.test(n) && !told.has(n)) { told.add(n); window.__told(n); } }; addEventListener('animationstart', (e) => tell(e.animationName), true); const a = Element.prototype.animate; Element.prototype.animate = function (k, o) { if (o?.id) tell(o.id); return a.call(this, k, o); }; });
  const p = await c.newPage(); p.on('pageerror', (e) => errs.push(e.message)); return p;
};
await setTheme('nexus', 'dark', { reduced_motion: false, animation_intensity: 'fluid' }); const p = await room(), t = (id) => p.getByTestId(id), rest = (ms) => p.waitForTimeout(ms);
// Wait for the fact, not for a time: a fixed 1100 ms after going to a page left the pages whose content arrives on its own
// (the media shelf and its examples, the security table, the QR code, the count cards, the mail, the parts of the computer)
// before that content -- and its movements -- ever existed: 136 of 154 seen. go() now waits until the page's own content is
// present, the very elements whose movements are counted below, inside main[data-tool] so the page before cannot answer for
// it, and only then keeps the old 1100 ms so those movements are really seen happening. The limit is declared, 15 s: after
// it go() goes on anyway and the count below fails as before. Every page says how long its content took, and over 5 s is
// written as a speed defect, not hidden by the wait. Nothing is lowered: still each of them seen happening.
// Content present is not yet a movement seen: on a slow computer the animations stand running at time 0 while no frame is
// drawn, and going on to the next page unmounts them before their start is ever told. So for the pages whose movements were
// the ones missed, go() also waits for those very movements to be seen, the same declared 15 s, before the 1100 ms: if they
// never happen the wait ends, the page says so, and the count below fails as before. The new-page dialog is the same fact:
// choosing a start 420 ms after opening it took the dialog away before its words, body, cross and start cards (90-140 ms
// delays) had begun on a slow computer, so the choice now waits until those movements have been seen, same 15 s.
const CONTENT = {
  home: ['.hw-tile'], ai: ['.ai-fold'], analyzer: ['.pc-board > *', '.pc-facts > *'],
  count: ['.nc-grid > .nc-card', '.nc-chips > *', '.nc-text > *', '.nc-bar'],
  media: ['.md-fan-row > .md-card > *', '.sc > *'], transfers: ['.tr-layout .tr-job, .sc > *'],
  converter: ['.sc > *, .fw-bench'], compressor: ['.sc > *, .fw-bench'], 'images-pdf': ['.pd-view'],
  security: ['.sf-row', '.xb-view .nx-card'], imgworkshop: ['.iw-view:not([hidden])'],
  vault: ['.vt-gate, .vt-work'], cleaner: ['[data-testid="cleaner-start-btn"], .cl-pile'], settings: ['.st-nav button'],
  live: ['.lv-grid > *'], tempmail: ['.tm-url', '.tm-code', '.tm-now > *', '.tm-idle > .tm-art', '.tm-idle > :not(.tm-art)'],
  tempnumber: ['.tm-idle > .tm-art, .sc > *'], qr: ['.qr-sheet > :is(svg, img, canvas)', '.qr-kinds > *'],
  downloads: ['.dl-list > .dl-row, .sc > *'],
}, EXPECT = {
  analyzer: ['t-part', 't-part-fact'], count: ['t-count-card', 't-count-chip', 't-count-text', 't-count-bar'],
  media: ['t-media-card', 't-example'], security: ['t-security-row', 't-security-card'], qr: ['t-qr-code'],
  transfers: ['t-transfer-row'], downloads: ['t-download-row'],
  tempmail: ['t-mail-address', 't-mail-code', 't-mail-last', 't-mail-art', 't-mail-words'],
}, CONTENT_LIMIT = 15000, SPEED_DEFECT = 5000, slowPages = [];
const go = async (id) => {
  const t0 = Date.now(); await p.goto(`${BASE}/#${id}`);
  const left = CONTENT_LIMIT - (Date.now() - t0);
  const present = left > 0 && await p.waitForFunction(([tool, sels]) => { const main = document.querySelector(`main[data-tool="${tool}"]`); return Boolean(main) && sels.every((s) => main.querySelector(s)); }, [id, CONTENT[id] ?? ['.nx-page']], { timeout: left, polling: 100 }).then(() => true, () => false);
  const ms = Date.now() - t0; if (ms > SPEED_DEFECT) slowPages.push(`${id} ${ms} ms`);
  const want = EXPECT[id] ?? [], happened = !want.length || await soon(() => want.every((n) => seen.has(n)), CONTENT_LIMIT);
  console.log(`  ${id}: content ${present ? `present after ${ms} ms` : `NOT present in ${CONTENT_LIMIT} ms`}${ms > SPEED_DEFECT ? ' SPEED DEFECT (>5 s)' : ''}${want.length ? `, movements ${happened ? `seen after ${Date.now() - t0} ms` : `NOT seen in ${CONTENT_LIMIT} ms: ${want.filter((n) => !seen.has(n)).join(',')}`}` : ''}`);
  await rest(1100);
};
/** Waits for these movements to be seen, the same declared limit, and says how long it took: if they never happen the count below fails as before. */
const watched = async (what, list) => { const t0 = Date.now(), all = await soon(() => list.every((n) => seen.has(n)), CONTENT_LIMIT); console.log(`  ${what}: movements ${all ? `seen after ${Date.now() - t0} ms` : `NOT seen in ${CONTENT_LIMIT} ms: ${list.filter((n) => !seen.has(n)).join(',')}`}`); };
const press = async (sel, n = 0) => { const l = p.locator(sel).nth(n); if (await l.count()) await l.click({ timeout: CONTENT_LIMIT, force: true }).catch((e) => console.log(`  (${sel.slice(0, 60)}: not pressed, ${String(e.message).split('\n')[0].slice(0, 90)})`)); await rest(420); };
if (VAULT) {
  const PW = 'Correct-Horse-9-Battery'; if (!(await rpc('vault_status')).initialized) await rpc('vault_initialize', { master_password: PW }); await rpc('vault_unlock', { master_password: PW }).catch(() => undefined);
  for (const d of (await rpc('vault_documents_list')).documents) await rpc('vault_document_delete', { id: d.id });
  const pic = async (tone) => { const q = await (await b.newContext({ viewport: { width: 856, height: 540 } })).newPage(); await q.setContent(`<body style="margin:0;height:100vh;background:${tone}">SPECIMEN`); const s = (await q.screenshot({ type: 'jpeg' }).catch(() => q.waitForTimeout(1500).then(() => q.screenshot({ type: 'jpeg' })))).toString('base64'); await q.context().close(); return s; };
  const add = async (facts, sides) => { const d = await rpc('vault_document_save', { id: null, facts }); for (const [s, c] of sides) await rpc('vault_document_add_page', { id: d.id, data_b64: await pic(c), side: s, instead_of: null }); };
  await add({ name: 'A card', category: 'Library card', holder: 'Zenobia', number: 'INV-1', expires: '2031-01-01' }, [['front', '#cde'], ['back', '#edc']]); await add({ name: 'A book', category: 'Passport' }, [['', '#dcb'], ['', '#bdc'], ['', '#cbd']]);
  await rpc('vault_upsert_item', { id: null, category: 'Website Logins', folder: 'General', favorite: true, tags: [], data: { title: 'Library', username: 'anna', email: '', password: 'x9!Kd-2kLm-pq', url: '', notes: '', credential_type: 'email_password', custom_fields: {}, totp_secret: '', otp: '' } });
  await rpc('vault_lock'); await go('vault'); await t('vault-unlock-pass').fill(PW); await t('vault-unlock-btn').click(); await t('vault-doors').waitFor(); ok(await soon(async () => !(await t('vault-doors').count())), 'the hatch opens and is gone'); await press('[data-testid="vault-item"]'); ok(await soon(() => seen.has('t-key-star'), 15000), 'the entry opens, its star turns in');
  await t('vault-part-documents').click(); await p.locator('[data-doc]').first().waitFor(); await rest(500); await p.locator('[data-doc]', { hasText: 'A card' }).locator('.dc-card').click(); await p.locator('.dc-side[data-now] .dc-sheet').waitFor(); await rest(900);
  const box = await t('doc-stage').boundingBox(), cx = box.x + box.width / 2, cy = box.y + box.height / 2, back = () => t('doc-show-back').getAttribute('aria-pressed'), hand = async (by, steps = 10) => { await p.mouse.move(cx, cy); await p.mouse.down(); await p.mouse.move(cx + by, cy, { steps }); await rest(60); await p.mouse.up(); await rest(1000); };
  await hand(230); ok((await back()) === 'true', 'pulled over with the hand it turns'); await rest(250); await hand(60); ok((await back()) === 'true', 'let go too early it falls back'); await hand(-240); ok((await back()) === 'false', 'and the other way, too');
  await press('[data-testid="doc-reveal"]'); await t('doc-edit').click(); await rest(500); await press('[data-kind="Health card"]'); await p.locator('[data-testid="doc-pictures-input"]').setInputFiles([{ name: 'a.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(await pic('#abc'), 'base64') }]).catch(() => {}); await rest(700); await p.keyboard.press('Escape'); await press('[aria-label="Close dialog"]');
  await p.reload(); await t('vault-part-documents').click(); await p.locator('[data-doc]', { hasText: 'A book' }).locator('.dc-card').click(); await p.locator('.dc-side[data-now] .dc-sheet').waitFor(); await rest(800); await t('doc-next-page').click(); await rest(1300); await t('doc-stage').focus(); await p.keyboard.press('ArrowLeft'); await rest(1500); ok(!(await p.locator('.dc-leaf').count()), 'no page is left lying around');
  await t('vault-lock-btn').click(); ok(await p.evaluate(() => !document.querySelector('.dc-sheet, .vt-open')), 'locked: what was open is gone before the hatch is shut'); await t('vault-doors').waitFor(); await t('vault-unlock-pass').fill('x'); ok(await soon(async () => !(await t('vault-doors').count())), 'the hatch shuts, and one can already write');
} else {
  const first = await room(); await first.goto(`${BASE}/#home`); await first.waitForTimeout(1800); await first.close();
  await go('home'); for (const m of ['ai', 'analyzer', 'count', 'media', 'transfers', 'converter', 'compressor', 'images-pdf', 'security', 'imgworkshop', 'vault', 'cleaner', 'START', 'settings', 'live', 'tempmail', 'tempnumber', 'qr', 'downloads', 'home']) if (m === 'START') { await press('[data-testid="cleaner-start-btn"]'); await watched('the look of the cleaner', ['t-clean-wander', 't-clean-near']); await rest(2500); } else await go(m);
  // Home in the hand
  await t('customize-dashboard-btn').click(); await rest(600); const one = p.locator('.hw-tile:not([data-panel]) .hw-body').first(); await one.evaluate((x) => x.scrollIntoView({ block: 'center' })); await rest(200); const r = await one.boundingBox(); if (r) { await p.mouse.move(r.x + 40, r.y + 40); await p.mouse.down(); for (let i = 1; i < 14; i += 1) { await p.mouse.move(r.x + 40 + i * 26, r.y + 40 + i * 3); await rest(16); } await p.mouse.up(); await rest(900); }
  const e = await p.locator('.hw-tile:not([data-panel]) .hw-edge[data-side="rb"]').first().boundingBox(); if (e) { await p.mouse.move(e.x + 14, e.y + 14); await p.mouse.down(); await p.mouse.move(e.x + 170, e.y + 60, { steps: 12 }); await rest(80); await p.mouse.up(); await rest(900); }
  await press('[data-testid="home-add-btn"], [data-testid="home-widgets-btn"], .hb button:has-text("Widgets"), button:has-text("Widgets")'); await soon(() => p.locator('[data-testid="widget-topic-0"]').count(), CONTENT_LIMIT); await rest(400);
  for (let i = 0; i < 7; i += 1) { await press(`[data-testid="widget-topic-${i}"]`); for (const c of await p.locator('[data-testid="widget-add-confirm"]:not([disabled])').all()) { await c.click({ timeout: 5000 }).catch(() => {}); await rest(120); } }
  await p.keyboard.press('Escape'); await rest(300); await press('[data-testid="widget-remove"]'); await soon(() => seen.has('t-widget-puff'), CONTENT_LIMIT); await rest(500); await press('[data-testid="home-page-new"]'); { const t0 = Date.now(), seenDialog = await soon(() => ['t-dialog-title', 't-dialog-text', 't-dialog-body', 't-dialog-close', 't-start-card'].every((n) => seen.has(n)), CONTENT_LIMIT); console.log(`  dialog: movements ${seenDialog ? `seen after ${Date.now() - t0} ms` : `NOT seen in ${CONTENT_LIMIT} ms`}${Date.now() - t0 > SPEED_DEFECT ? ' SPEED DEFECT (>5 s)' : ''}`); } await press('[data-testid="start-school"]'); await rest(1200); await press('[data-testid="home-pages"] [role="tab"], [data-testid="home-pages"] button', 0); await rest(1000); await press('[data-testid="home-pages"] [role="tab"], [data-testid="home-pages"] button', 1); await rest(900); await p.keyboard.press('Escape'); await p.keyboard.press('Escape'); await press('[data-testid="home-organize-btn"]'); await rest(700);
  // What depends on what one has (a city, a battery, one's own pictures, something that went wrong): the same markup, made up.
  await p.evaluate(() => { const d = document.createElement('div'); d.innerHTML = '<span class="hx-is"><svg width="9" height="9"></svg></span><ul class="hx-hours"><li>1</li></ul><ul class="hx-week"><li>1</li></ul><div class="hx-photo"><img alt=""></div><div class="hx-battery"><span class="hx-cell">1</span></div><div class="md-notice"><svg width="9" height="9"></svg></div><div class="md-empty"><svg width="9" height="9"></svg><h3>a</h3><p>b</p><button>c</button></div><div class="nx-menu"><p class="nx-menu-title">a</p></div>'; d.id = 'qa-made-up'; document.body.append(d); });
  await watched('what depends on what one has', ['t-face-sky', 't-face-hour', 't-face-day', 't-face-battery', 't-notice-icon', 't-empty-title', 't-empty-text', 't-empty-do']); await rest(600); await p.evaluate(() => document.getElementById('qa-made-up')?.remove()); await rest(150);
  // The drop of glass under the hand, on a slider.
  await go('settings'); await t('settings-section-back').click(); await t('wall-w-dusk').click(); await t('wall-veil').scrollIntoViewIfNeeded(); await rest(500); { const v = await t('wall-veil').boundingBox(); await p.mouse.move(v.x + v.width * 0.25, v.y + v.height / 2); await p.mouse.down(); await p.mouse.move(v.x + v.width * 0.6, v.y + v.height / 2, { steps: 8 }); await rest(400); await p.mouse.up(); } await t('wall-none').click();
  await go('settings'); for (const x of await p.locator('.st-nav button').all()) { await x.click(); await rest(260); if (await t('settings-moments-try').count()) break; } // The island is not always there on the demo: one to fly into.
  await p.evaluate(() => { if (!document.querySelector('.nx-island')) document.body.append(Object.assign(document.createElement('i'), { className: 'nx-island' })); }); for (let i = 0; i < 11; i += 1) { await t('settings-moments-try').evaluate((x) => x.click()); await p.locator('.mo').waitFor(); await p.locator('.mo').waitFor({ state: 'detached', timeout: 12000 }); }
  // A video ends on the screen of its own site: no YouTube on a TikTok.
  let step = 0, now = null; const rpcs = '**/api/rpc', job = { id: 'made-up', title: 'A video', status: 'running', module: 'media', phase: 'downloading', progress_pct: 50, speed_bps: null, eta_secs: null, cover_path: null, thumbnail_url: null, started_at: '2026-01-01T00:00:00Z', can_cancel: true };
  await p.route(rpcs, async (r) => { const q = r.request().postDataJSON() ?? {}; if (now && q.cmd === 'activity') { step += 1; const data = step === 1 ? { items: [job], settled: [] } : { items: [], settled: step === 2 ? [{ id: 'made-up', module: 'media', title: 'A video', status: 'completed', error: null }] : [] }; return r.fulfill({ json: { ok: true, data } }); } if (now && q.cmd === 'media_history') return r.fulfill({ json: { ok: true, data: [{ id: 'made-up', title: 'A video', status: 'completed', output_path: '/a.mp4', ...now }] } }); return r.fallback(); });
  for (const [site, platform, source_url] of [['tiktok', 'TikTok', 'https://vt.tiktok.com/a'], ['instagram', 'Instagram', 'https://www.instagram.com/reel/a/'], ['facebook', 'Facebook', 'https://fb.watch/a/'], ['x', 'X', 'https://x.com/a/status/1'], ['youtube', 'YouTube', 'https://youtu.be/a'], ['other', 'Vimeo', 'https://vimeo.com/1']]) {
    step = 0; now = { platform, source_url }; await p.locator('.mo').waitFor({ timeout: 15000 }); await rest(1500);
    const is = await p.locator('.mo').evaluate((m) => ({ site: m.dataset.site, logo: m.querySelector('[data-testid="moment-logo"]')?.dataset.platform ?? 'other', good: [...m.querySelectorAll('img')].every((i) => i.complete && i.naturalWidth > 0) })); ok(is.site === site && is.logo === site && is.good, `${platform}: its own logo at the end`, is);
    if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/${site}.png`, clip: { x: 540, y: 520, width: 360, height: 360 } }); now = null; await p.locator('.mo').waitFor({ state: 'detached', timeout: 12000 });
  }
  await p.unroute(rpcs);
  // Two different things at once are one hand of cards.
  await p.evaluate(() => { const x = document.querySelector('[data-testid="settings-moments-try"]'); for (let i = 0; i < 4; i += 1) x.click(); }); await p.locator('.mo[data-kind="many"]').waitFor(); await p.locator('.mo').waitFor({ state: 'detached', timeout: 12000 });
  await go('downloads'); await press('.dl-row .nx-icon-btn[aria-haspopup="menu"]'); await p.keyboard.press('Escape'); await press('.md-head .nx-btn'); await p.keyboard.press('Escape'); await go('live'); await press('.lv-heart[aria-pressed="false"]'); await go('ai'); await press('.ai-fold > button'); await soon(() => seen.has('t-ai-fold'), CONTENT_LIMIT);
}
const want = [...names.keys()].filter(mine), missed = want.filter((n) => !seen.has(n)); console.log(`  seen ${want.length - missed.length} of ${want.length}`); if (slowPages.length) console.log(`  SPEED DEFECT: content over 5 s on ${slowPages.join(', ')}`); ok(!missed.length, 'each of them was seen happening', missed);
// ---- animations off ----
seen.clear(); await setTheme('nexus', 'dark', { reduced_motion: true }); const q = await room(); await q.goto(`${BASE}/#home`);
// Off is what the engine keeps: a window opened for the first time knows it when the settings have arrived, and from then on nothing may play.
ok(await q.waitForFunction(() => document.documentElement.dataset.userMotionOff === 'true', null, { timeout: CONTENT_LIMIT }).then(() => true, () => false), 'the page knows that animations are off'); await q.waitForTimeout(1500); seen.clear(); for (const m of VAULT ? ['vault'] : ['home', 'settings', 'downloads', 'live', 'count', 'tempmail']) { await q.goto(`${BASE}/#${m}`); await q.waitForTimeout(700); } ok(!seen.size, 'with animations off none of them plays', [...seen]);
await setTheme('nexus', 'dark', { reduced_motion: false }); ok(!errs.length, 'no error on the way', errs); await b.close(); console.log(`${good} ok, ${bad} failed`); process.exit(bad ? 1 : 0);
