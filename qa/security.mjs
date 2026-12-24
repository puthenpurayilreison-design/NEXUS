// NEXUS Security through the real host: Hide (blur, black out, arrow, undo, hide a word read
// by OCR, save) and Lock (weak password refused, strong one suggested, a folder locked, the
// .nxsafe dropped back, wrong password told, right one opens); Settings › Sidebar renames and
// moves pages; the credits end like an About window. Pictures go to s43/.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { launch, rpc, BASE, setTheme, soon } from './lib.mjs';
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };
fs.mkdirSync('s43', { recursive: true });
await rpc('settings_save', { ...(await rpc('settings_get')), sidebar_layout: null }).catch(() => undefined);
await setTheme('glassmorphism', 'dark');
const b = await launch();
try {
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await ctx.newPage(), t = (id) => p.getByTestId(id);
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(BASE + '/#security');
  await t('security-module').waitFor();
  await t('security-tab-hide').click(); // the page opens on Metadata since 1.0.0.73
  const order = await p.locator('[data-nav-item="true"]').evaluateAll((l) => l.map((x) => x.dataset.moduleId));
  ok(order.indexOf('security') === order.indexOf('images-pdf') + 1, 'NEXUS Security right under PDF Studio');
  await p.waitForTimeout(1200);
  await p.screenshot({ path: 's43/security-hide-empty.png' });

  // ---- Hide ----
  await t('security-hide-drop-input').setInputFiles('fixtures/ocr-page.png');
  await t('sx-canvas').waitFor();
  const c = t('sx-canvas'), r = await c.boundingBox();
  const dragOn = async (x0, y0, x1, y1) => { await p.mouse.move(r.x + r.width * x0, r.y + r.height * y0); await p.mouse.down(); await p.mouse.move(r.x + r.width * x1, r.y + r.height * y1, { steps: 6 }); await p.mouse.up(); };
  const marks = async () => Number(await c.getAttribute('data-marks'));
  const spread = () => c.evaluate((el) => { const d = el.getContext('2d').getImageData(Math.round(el.width * 0.1), Math.round(el.height * 0.1), Math.round(el.width * 0.3), Math.round(el.height * 0.2)).data; let lo = 255, hi = 0; for (let i = 0; i < d.length; i += 4) { lo = Math.min(lo, d[i]); hi = Math.max(hi, d[i]); } return hi - lo; });
  const before = await spread();
  await dragOn(0.05, 0.05, 0.45, 0.35);
  await p.waitForFunction(() => Number(document.querySelector('[data-testid="sx-canvas"]').dataset.marks) === 1);
  ok((await spread()) < before * 0.8, 'the blurred area lost its detail');
  await t('sx-tool-black').click();
  await dragOn(0.55, 0.55, 0.8, 0.65);
  await t('sx-tool-arrow').click();
  await dragOn(0.6, 0.8, 0.8, 0.9);
  await p.waitForFunction(() => Number(document.querySelector('[data-testid="sx-canvas"]').dataset.marks) === 3);
  await p.keyboard.press('Control+z');
  await p.waitForFunction(() => Number(document.querySelector('[data-testid="sx-canvas"]').dataset.marks) === 2);
  ok(true, 'undo');
  await t('sx-word').fill('Ravenna');
  await t('sx-word').press('Enter');
  await p.waitForFunction(() => Number(document.querySelector('[data-testid="sx-canvas"]').dataset.marks) >= 3, null, { timeout: 120000 });
  ok(true, 'a word read by OCR is hidden');
  await p.screenshot({ path: 's43/security-hide-editor.png' });
  await t('sx-save').click();
  await t('sx-result').waitFor({ timeout: 30000 });
  ok(/\(hidden\)( \(\d+\))?\.png/.test(await t('sx-result').innerText()), 'saved as a new picture');

  // ---- a WebP that lies on its side, as EXIF says ----
  execFileSync('python3', ['-c', `
from PIL import Image, ImageDraw
im=Image.new('RGB',(400,240),'#3a7'); ImageDraw.Draw(im).rectangle((0,0,400,60),fill='#e33')
for o in (3,6,8):
    e=Image.Exif(); e[0x0112]=o; im.save(f's43/turn{o}.webp',exif=e.tobytes(),lossless=True)
`]);
  for (const [o, w, h, where] of [[6, 240, 400, [220, 200]], [3, 400, 240, [200, 220]], [8, 240, 400, [20, 200]]]) {
    await t('sx-close').click();
    await t('security-hide-drop-input').setInputFiles(`s43/turn${o}.webp`);
    await t('sx-canvas').waitFor();
    const got = await soon(() => t('sx-canvas').evaluate((el, [x, y]) => { const d = el.getContext('2d').getImageData(x, y, 1, 1).data; return d[3] ? [el.width, el.height, d[0] > 180 && d[1] < 120] : null; }, where));
    ok(got && got[0] === w && got[1] === h && got[2], `a WebP turned by EXIF ${o} stands upright (${got})`);
  }

  // ---- Lock ----
  await t('security-tab-lock').click();
  await t('security-lock-drop').waitFor();
  await p.waitForTimeout(900);
  await p.screenshot({ path: 's43/security-lock-empty.png' });
  await t('security-lock-drop-input').setInputFiles([
    { name: 'note.txt', mimeType: 'text/plain', buffer: Buffer.from('segreto 1234') },
    { name: 'photo.png', mimeType: 'image/png', buffer: fs.readFileSync('fixtures/ocr-page.png') },
  ]);
  await t('sx-password').fill('abc');
  await t('sx-password-again').fill('abc');
  ok(await t('sx-lock').isDisabled(), 'a short password cannot lock');
  await t('sx-suggest').click();
  await p.waitForFunction(() => document.querySelector('[data-testid="sx-password"]').value.length === 24);
  ok((await t('sx-password').inputValue()) === (await t('sx-password-again').inputValue()), 'suggested in both fields');
  const pw = await t('sx-password').inputValue();
  await p.screenshot({ path: 's43/security-lock-form.png' });
  await t('sx-how-nexus').click();
  await t('sx-lock').click();
  await t('security-lock-done').waitFor({ timeout: 60000 });
  const locked = await t('security-lock-done').getAttribute('data-path');
  ok(locked.endsWith('.nxsafe') && fs.existsSync(locked), 'one .nxsafe file');
  await p.screenshot({ path: 's43/security-lock-done.png' });
  await p.getByRole('button', { name: 'Done' }).click();
  await t('security-lock-drop-input').setInputFiles(locked);
  await p.waitForSelector('[data-testid="security-lock-form"][data-mode="open"]');
  await t('sx-password').fill('not the password');
  await t('sx-unlock').click();
  await p.getByText('Wrong password').first().waitFor({ timeout: 60000 });
  ok(true, 'a wrong password is told');
  await t('sx-password').fill(pw);
  await t('sx-unlock').click();
  await t('security-lock-done').waitFor({ timeout: 60000 });
  const opened = await t('security-lock-done').getAttribute('data-path');
  ok(fs.readFileSync(`${opened}/note.txt`, 'utf8') === 'segreto 1234', 'the files come back as they were');

  // ---- opens anywhere: the same content in a page that needs no NEXUS ----
  await p.goto(BASE + '/?anywhere#security');
  await t('security-tab-lock').click().catch(() => undefined);
  await t('security-lock-drop-input').setInputFiles([{ name: 'diary.txt', mimeType: 'text/plain', buffer: Buffer.from('caro diario') }]);
  await t('sx-password').fill('a long passphrase 42');
  await t('sx-password-again').fill('a long passphrase 42');
  await t('sx-lock').click();
  await t('security-lock-done').waitFor({ timeout: 60000 });
  const page = await t('security-lock-done').getAttribute('data-path');
  ok(page.endsWith('.html') && !fs.readFileSync(page, 'utf8').includes('diario'), 'one page, and nothing of the file can be read in it');
  const q = await (await b.newContext({ acceptDownloads: true })).newPage(), asked = [];
  q.on('request', (r) => asked.push(r.url())); q.on('pageerror', (e) => ok(false, `the opener: ${e.message}`));
  await q.goto(`file://${page}`);
  await q.fill('#pw', 'not this one'); await q.click('#go');
  await q.waitForFunction(() => /Wrong password/.test(document.getElementById('said').textContent), null, { timeout: 60000 });
  await q.fill('#pw', 'a long passphrase 42'); await q.click('#go');
  await q.waitForSelector('#inside:not([hidden])', { timeout: 60000 });
  ok((await q.textContent('#look pre')) === 'caro diario', 'a plain browser opens it with the password alone');
  const [kept] = await Promise.all([q.waitForEvent('download'), q.click('#all')]);
  ok(kept.suggestedFilename() === 'diary.txt' && fs.readFileSync(await kept.path(), 'utf8') === 'caro diario', 'and saves it under its own name');
  await q.click('#again');
  ok((await q.isVisible('#gate')) && (await q.locator('#look > *').count()) === 0, 'locked again, nothing is left on the page');
  ok(asked.every((u) => /^(file|blob|data):/.test(u)), 'nothing is asked of the network');
  await t('security-lock-done').getByRole('button', { name: 'Done' }).click();
  await t('security-lock-drop-input').setInputFiles(page);
  await p.waitForSelector('[data-testid="security-lock-form"][data-mode="open"]');
  await t('sx-password').fill('a long passphrase 42');
  await t('sx-unlock').click();
  await t('security-lock-done').waitFor({ timeout: 60000 });
  ok(fs.readFileSync(await t('security-lock-done').getAttribute('data-path'), 'utf8') === 'caro diario', 'NEXUS opens the page too');

  // ---- Settings › Sidebar ----
  await p.goto(BASE + '/#settings');
  await t('settings-section-sidebar').click();
  await t('settings-sidebar-editor').waitFor();
  await t('sb-label-security').fill('Sicurezza');
  await t('sb-sub-security').fill('Oscura e cifra');
  await t('sb-group-qr').selectOption('Core & Intelligence');
  await t('sb-title-0').fill('Essenziali');
  await p.waitForFunction(() => document.querySelector('[data-testid="nav-security"]')?.innerText.includes('Sicurezza'), null, { timeout: 5000 });
  ok(true, 'a page renamed in the sidebar');
  const moved = await p.waitForFunction(() => { const n = document.querySelector('.nx-nav').innerText, at = (w) => n.indexOf(w); return at('Essenziali') >= 0 && at('Essenziali') < at('QR Studio') && at('QR Studio') < at('Media'); }, null, { timeout: 8000 }).then(() => true, () => false);
  ok(moved, 'a page moved to another section, its title renamed');
  await p.waitForTimeout(600);
  const saved = (await rpc('settings_get')).sidebar_layout;
  ok(saved?.items?.find((i) => i.id === 'security')?.label === 'Sicurezza', 'kept in the settings');
  await p.screenshot({ path: 's43/settings-sidebar.png' });
  await t('sb-reset').click();
  await p.waitForFunction(() => document.querySelector('[data-testid="nav-security"]')?.innerText.trim() === 'Security');
  ok(true, 'back to how it ships');

  // ---- Credits ----
  await t('settings-section-about').click();
  await t('settings-open-credits-btn').click();
  await t('credits-act-cast').click();
  await t('about-credits-section').waitFor();
  await p.waitForTimeout(2200);
  ok(await soon(async () => (await p.locator('.cr-oss li').count()) >= 10), 'open source listed');
  await p.screenshot({ path: 's43/credits-finale.png' });
  ok(errors.length === 0, 'no page errors: ' + errors.join(' | '));
  console.log(`${n} ok, 0 failed`);
} finally {
  await rpc('settings_save', { ...(await rpc('settings_get')), sidebar_layout: null }).catch(() => undefined);
  await b.close();
}
