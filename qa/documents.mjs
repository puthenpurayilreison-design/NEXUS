// Private Vault › DOCUMENTS through the real engine: new documents with pictures and a PDF, facts,
// zoom, order, replace, remove, search, groups, expiry, the countdown it may make, export with its
// warning, copy and restore, the lock; then every file of the data folder is searched for what was
// written. Everything here is invented. Pictures go to s43/doc-*.png.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launch, rpc, BASE, setTheme } from './lib.mjs';
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ok', m); };
fs.mkdirSync('s43', { recursive: true });
const PW = 'Correct-Horse-9-Battery';
const day = (plus) => { const d = new Date(); d.setDate(d.getDate() + plus); return d.toLocaleDateString('sv-SE'); };
await setTheme('nexus', 'dark');
const st = await rpc('vault_status');
if (!st.initialized) await rpc('vault_initialize', { master_password: PW });
await rpc('vault_unlock', { password: PW, master_password: PW }).catch(() => undefined);
for (const d of (await rpc('vault_documents_list')).documents) await rpc('vault_document_delete', { id: d.id });
for (const c of (await rpc('count_list')).counts) await rpc('count_delete', { id: c.id });
const b = await launch();
const card = (title, name, tone, back) => `<body style="margin:0;font:600 26px Inter,sans-serif"><div style="width:856px;height:540px;background:linear-gradient(135deg,${tone});color:#1c2b3c;padding:38px;box-sizing:border-box;position:relative"><div style="font-size:21px;letter-spacing:.05em;opacity:.75">${title}</div>${back ? '<div style="position:absolute;inset:auto 0 0;height:150px;background:#ffffff90;font:28px monospace;padding:30px 38px;box-sizing:border-box">SPECIMEN&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;<br>NOT A REAL DOCUMENT&lt;&lt;</div>' : `<div style="position:absolute;left:38px;top:110px;width:200px;height:260px;border-radius:12px;background:#ffffff80"><svg viewBox="0 0 200 260"><circle cx="100" cy="100" r="44" fill="#51677d"/><path d="M20 260c0-70 40-100 80-100s80 30 80 100z" fill="#51677d"/></svg></div><div style="position:absolute;left:280px;top:120px;line-height:1.9">${name}<br><span style="opacity:.6">SPECIMEN</span></div>`}</div></body>`;
try {
  const maker = await (await b.newContext({ viewport: { width: 856, height: 540 } })).newPage();
  const shot = async (html, type = 'jpeg') => { await maker.setContent(html); return maker.screenshot({ type }); };
  const front = await shot(card('IDENTITY CARD', 'Zenobia<br>Quarantotti', '#cfe3ee,#a9c7dc'));
  const back = await shot(card('IDENTITY CARD', '', '#cfe3ee,#a9c7dc', true));
  const pass = await shot(card('PASSPORT', 'Zenobia<br>Quarantotti', '#d8b9bd,#b98a94'), 'png');
  const licence = await shot(card('DRIVING LICENCE', 'Arturo<br>Quarantotti', '#f0d7df,#dbb3c6'));
  await maker.setContent('<h1>Insurance policy</h1><p>Segretissimo-PDF</p><div style="page-break-before:always"><h1>Second page</h1></div>');
  const pdf = await maker.pdf({ format: 'A4' });

  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await ctx.newPage(), t = (id) => p.getByTestId(id);
  const errors = [], uploads = [];
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('request', (r) => r.url().includes('/api/upload') && uploads.push(r.url()));
  await p.goto(`${BASE}/#vault`);
  await t('vault-part-documents').click();
  await t('doc-first').waitFor();
  await p.waitForTimeout(500);
  await p.screenshot({ path: 's43/doc-empty.png' });

  // ---- new ----
  await t('doc-first').click();
  await t('doc-pictures-input').setInputFiles([{ name: 'fronte.jpg', mimeType: 'image/jpeg', buffer: front }, { name: 'retro.jpg', mimeType: 'image/jpeg', buffer: back }]);
  await p.locator('.dc-new figure').nth(1).waitFor();
  ok((await p.locator('.dc-new select').evaluateAll((l) => l.map((x) => x.value))).join() === 'front,back', 'two pictures of a card are its front and its back');
  await t('doc-holder').fill('Zenobia');
  await t('doc-last_name').fill('Quarantotti');
  await t('doc-number').fill('CA12345ZZ');
  await t('doc-issuer').fill('Comune di Prova');
  await t('doc-issued').fill('2020-01-10');
  await t('doc-expires').fill(day(40));
  await t('doc-born').fill('1987-03-14');
  await t('doc-add-field').click();
  await p.getByLabel('Name of fact 1').fill('Codice');
  await p.getByLabel('Value of fact 1').fill('Valore-Riservato');
  await t('doc-note').fill('nota-riservatissima');
  await p.waitForTimeout(300);
  await p.screenshot({ path: 's43/doc-editor.png' });
  await t('doc-save').click();
  await t('doc-view').waitFor();
  await p.locator('.dc-side[data-now] .dc-sheet').waitFor();
  await p.waitForTimeout(700);
  await p.screenshot({ path: 's43/doc-view.png' });
  let d = (await rpc('vault_documents_list')).documents[0];
  ok(d.pages.length === 2 && d.facts.name === 'Identity card, Zenobia', 'saved with both pages; the name writes itself');
  const same = Buffer.from((await rpc('vault_document_page', { id: d.id, page: d.pages[0].id })).data_b64, 'base64');
  ok(same.equals(front), 'the picture is kept to the last byte');
  ok(!(await t('doc-view').innerText()).includes('CA12345ZZ'), 'the number is covered');
  await t('doc-reveal').click();
  ok((await t('doc-view').innerText()).includes('CA12345ZZ'), 'and shown when asked');

  // ---- zoom ----
  const scale = () => p.locator('.dc-side[data-now] .dc-sheet').evaluate((e) => new DOMMatrix(getComputedStyle(e).transform).a);
  const r = await t('doc-stage').boundingBox();
  await p.mouse.move(r.x + r.width / 2, r.y + r.height / 2);
  for (let i = 0; i < 5; i++) await p.mouse.wheel(0, -200);
  await p.waitForTimeout(350);
  ok((await scale()) > 2, 'zoom with the wheel');
  await p.mouse.down(); await p.mouse.move(r.x + 5000, r.y + 5000, { steps: 4 }); await p.mouse.up();
  const box = await p.locator('.dc-side[data-now] .dc-sheet').boundingBox();
  ok(box.x <= r.x + 1 && box.y <= r.y + 1, 'the page cannot be dragged out of sight');
  await p.screenshot({ path: 's43/doc-zoom.png' });
  await p.getByRole('button', { name: 'Fit' }).click();
  await p.waitForTimeout(400);
  ok((await scale()) === 1, 'fits again');
  await t('doc-stage').press('ArrowRight');
  ok((await p.locator('[data-testid="doc-page"]').nth(1).getAttribute('aria-pressed')) === 'true', 'arrows change the page');

  await t('doc-flip').click();
  ok((await p.locator('[data-testid="doc-page"]').nth(0).getAttribute('aria-pressed')) === 'true', 'the card turns over');
  await t('doc-turn').click();
  await p.waitForTimeout(450);
  const inside = await p.locator('.dc-side[data-now] .dc-sheet').boundingBox(), room = await t('doc-stage').boundingBox();
  ok(inside.height > inside.width && inside.height <= room.height + 1 && inside.width <= room.width + 1, 'on its side it still fits');
  await p.screenshot({ path: 's43/doc-turn.png' });

  // ---- pages: a PDF, order, another picture, one less, wrong files ----
  await t('doc-more-input').setInputFiles({ name: 'polizza.pdf', mimeType: 'application/pdf', buffer: pdf });
  await p.locator('[data-testid="doc-page"]').nth(3).waitFor({ timeout: 30_000 });
  ok(true, 'a PDF comes in as one picture a page');
  const ids = async () => (await rpc('vault_documents_list')).documents.find((x) => x.id === d.id).pages;
  const was = await ids();
  await p.locator('[data-testid="doc-page"]').nth(3).dragTo(p.locator('[data-testid="doc-page"]').nth(0));
  await p.waitForTimeout(500);
  ok((await ids())[0].id === was[3].id, 'pages in another order');
  await p.locator('[data-testid="doc-page"]').nth(0).click();
  await t('doc-page-more').click();
  await p.getByRole('menuitem', { name: 'Remove this page' }).click();
  await t('doc-page-remove-yes').click();
  await p.waitForTimeout(500);
  ok((await ids()).length === 3, 'one page less');
  await p.locator('[data-testid="doc-page"]').nth(2).click();
  await t('doc-page-more').click();
  const chooser = p.waitForEvent('filechooser');
  await p.getByRole('menuitem', { name: 'Another picture here' }).click();
  await (await chooser).setFiles({ name: 'nuova.png', mimeType: 'image/png', buffer: pass });
  await p.waitForTimeout(900);
  let now = await ids();
  ok(now.length === 3 && now[2].mime === 'image/png', 'another picture in the same place');
  await t('doc-more-input').setInputFiles([{ name: 'rotta.png', mimeType: 'image/png', buffer: pass.subarray(0, 900) }]);
  await p.getByText(/damaged and cannot be read/).first().waitFor();
  await t('doc-more-input').setInputFiles([{ name: 'nota.txt', mimeType: 'text/plain', buffer: Buffer.from('ciao') }]);
  await p.getByText(/not a picture or a PDF/).first().waitFor();
  ok((await ids()).length === 3, 'a broken picture and a wrong file change nothing, and are told');

  // ---- the countdown ----
  await t('doc-count').click();
  ok((await t('doc-count-title').inputValue()) === 'Identity card expires', 'a name that says nothing private');
  await p.waitForTimeout(400);
  await p.screenshot({ path: 's43/doc-count.png' });
  ok((await rpc('count_list')).counts.length === 0, 'nothing leaves the vault before a yes');
  await t('doc-count-yes').click();
  await t('doc-count-sheet').waitFor({ state: 'detached' });
  let c = (await rpc('count_list')).counts;
  ok(c.length === 1 && c[0].date === day(40) && !/Zenobia|Quarantotti|CA12345|Riservato/i.test(JSON.stringify(c)), 'only the name and the date are in NX COUNT');
  await t('doc-edit').click();
  await t('doc-expires').fill(day(70));
  await t('doc-save').click();
  await t('doc-editor').waitFor({ state: 'detached' });
  ok((await rpc('count_list')).counts[0].date === day(70), 'the countdown follows the new date');

  // ---- others, groups, search ----
  const mk = async (facts, pics) => { const x = await rpc('vault_document_save', { facts }); for (const q of pics) await rpc('vault_document_add_page', { id: x.id, data_b64: q.toString('base64'), side: 'front' }); return x; };
  await mk({ name: 'Passport', category: 'Passport', holder: 'Zenobia', number: 'YA7654321', expires: day(1400), favorite: true }, [pass]);
  await mk({ name: 'Licence', category: 'Driving licence', holder: 'Arturo', expires: day(-12) }, [licence]);
  await mk({ name: 'House insurance', category: 'Insurance', holder: '' }, []);
  await mk({ name: 'Diploma', category: 'Certificates', holder: 'Arturo' }, []);
  await p.reload();
  await t('vault-part-documents').click();
  await t('doc-card').nth(4).waitFor();
  await p.waitForTimeout(900);
  await p.screenshot({ path: 's43/doc-list.png' });
  ok((await p.locator('.dc-list section > h4').allInnerTexts()).join() === 'Arturo,Zenobia,Without a name', 'grouped by person');
  await p.locator('.dc nav [data-group="late"]').click();
  ok((await t('doc-card').count()) === 2, 'what expires soon or has expired');
  await p.locator('.dc nav button', { hasText: 'Arturo' }).click();
  ok((await p.locator('.dc-list section > h4').allInnerTexts()).join() === 'Certificates,Driving licence', 'one person, by kind');
  await t('doc-search').fill('YA765');
  ok((await t('doc-card').count()) === 1, 'found by its number');
  await t('doc-search').fill('');

  await p.locator('.dc nav [data-group="all"]').click();
  await t('doc-sort').selectOption('expiry');
  ok((await t('doc-card').first().innerText()).includes('Licence'), 'what expires first comes first');
  await p.keyboard.press('Control+k');
  await t('global-search-input').fill('licen');
  await p.getByRole('option', { name: /Licence/ }).first().click();
  await t('doc-view').waitFor();
  ok((await t('doc-view').innerText()).includes('Licence'), 'found with Ctrl+K while the vault is open');
  await t('doc-back').click();

  // ---- export ----
  await p.locator('.dc nav [data-group="all"]').click();
  await t('doc-card').filter({ hasText: 'Passport' }).click();
  await t('doc-more').click();
  await p.getByRole('menuitem', { name: 'Export the pictures' }).click();
  await p.getByText('does not protect them any more').waitFor();
  await p.waitForTimeout(300);
  await p.screenshot({ path: 's43/doc-export.png' });
  await t('doc-export-yes').click();
  await p.getByText(/without protection/).first().waitFor();
  const dir = path.join((await rpc('settings_get')).download_dir, 'NEXUS Documents');
  const files = fs.readdirSync(dir).filter((f) => f.startsWith('Passport'));
  ok(files.length >= 1 && fs.readFileSync(path.join(dir, files[0])).equals(pass), 'exported only after the warning');
  fs.rmSync(dir, { recursive: true });

  // ---- themes and sizes ----
  for (const [id, mode] of [['nexus', 'light'], ['glassmorphism', 'dark'], ['glassmorphism', 'light'], ['gold', 'dark'], ['gold', 'light'], ['classic', 'dark'], ['classic', 'light']]) {
    await setTheme(id, mode);
    await p.reload();
    await t('vault-part-documents').click();
    await t('doc-card').first().waitFor();
    await p.waitForTimeout(700);
    await p.screenshot({ path: `s43/doc-${id}-${mode}.png` });
  }
  await setTheme('nexus', 'dark');
  for (const w of [1024, 390]) {
    await p.setViewportSize({ width: w, height: 844 });
    await p.reload();
    await t('vault-part-documents').click();
    await t('doc-card').first().waitFor();
    await p.waitForTimeout(600);
    await p.screenshot({ path: `s43/doc-w${w}.png` });
    await t('doc-card').filter({ hasText: 'Identity' }).click();
    await p.locator('.dc-side[data-now] .dc-sheet').waitFor();
    await p.waitForTimeout(500);
    await p.screenshot({ path: `s43/doc-view-w${w}.png` });
    ok((await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0, `nothing sticks out at ${w}`);
  }
  await p.setViewportSize({ width: 1440, height: 900 });

  // ---- copy and restore ----
  const copy = await rpc('vault_export_backup', { backup_password: 'Copy-Password-77' });
  const kept = path.join(path.dirname(copy.backup_path), 'kept.nxvault');
  fs.copyFileSync(copy.backup_path, kept);
  ok(!fs.readFileSync(kept).includes('Quarantotti'), 'the copy is closed too');
  await rpc('vault_document_delete', { id: d.id });
  ok((await rpc('count_list')).counts.length === 0, 'the countdown goes with its document');
  const back2 = await rpc('vault_restore_backup', { backup_password: 'Copy-Password-77', backup_path: kept });
  now = (await rpc('vault_documents_list')).documents.find((x) => x.id === d.id);
  ok(back2.restored_count === 1 && now.pages.length === 3 && now.facts.number === 'CA12345ZZ', 'a deleted document comes back from the copy, whole');

  // ---- the lock ----
  await p.reload();
  await t('vault-part-documents').click();
  await t('doc-card').filter({ hasText: 'Identity' }).click();
  await p.locator('.dc-side[data-now] .dc-sheet').waitFor();
  await p.waitForTimeout(400);
  const url = await p.locator('.dc-side[data-now] .dc-sheet').getAttribute('src');
  await t('vault-lock-btn').click();
  await t('vault-locked-card').waitFor();
  ok(!/Zenobia|Quarantotti|Identity card/.test(await p.evaluate(() => document.documentElement.innerHTML)), 'nothing of it is left on the page');
  ok(await p.evaluate((u) => fetch(u).then(() => false, () => true), url), 'the picture that was open cannot be read any more');
  for (const [cmd, args] of [['vault_documents_list', {}], ['vault_document_page', { id: d.id, page: now.pages[0].id, small: true }], ['vault_document_export', { id: d.id }]]) await assert.rejects(rpc(cmd, args), /lock/i);
  ok(true, 'the engine answers nothing while locked');
  ok(uploads.length === 0, 'no picture went through the folder for uploads');

  // ---- what is on the disk ----
  const root = process.env.NEXUS_DATA_DIR || '/tmp/nxdata';
  if (fs.existsSync(root)) {
    const words = ['Quarantotti', 'CA12345ZZ', 'YA7654321', 'Valore-Riservato', 'nota-riservatissima', 'Comune di Prova', 'Zenobia', '1987-03-14', 'House insurance'].flatMap((w) => [Buffer.from(w), Buffer.from(Buffer.from(w).toString('base64').slice(0, -4))]);
    const pieces = [front.subarray(2000, 2040), pass.subarray(2000, 2040)];
    let seen = 0, bytes = 0;
    const walk = (at) => { for (const e of fs.readdirSync(at, { withFileTypes: true })) { const q = path.join(at, e.name); if (e.isDirectory()) walk(q); else if (e.isFile()) { const x = fs.readFileSync(q); seen++; bytes += x.length; for (const w of [...words, ...pieces]) assert.ok(!x.includes(w), `${q} has ${w.length < 60 ? w : 'a picture'} in clear`); } } };
    walk(root);
    ok(bytes > front.length, `${seen} files (${(bytes / 1e6).toFixed(1)} MB) of the data folder searched: nothing readable`);
  }
  ok(errors.length === 0, `no errors on the page: ${errors.join(' | ')}`);
} finally {
  await b.close();
}
console.log(`documents: ${n} ok, 0 failed`);
