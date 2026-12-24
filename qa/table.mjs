// NEXUS Security: Metadata, Clean, Extract and AI check, with files whose data are known (files.mjs) and stand-ins for the web
// and for OpenStreetMap (mock_map.mjs). The engine is the real one; the clean copies are read again from the disk.
import fs from 'fs';
import { createHash } from 'crypto';
import { BASE, launch, rpc, softShots, soon, watch } from './lib.mjs';
import { ASKED, make, MARE, TESI } from './files.mjs';
import { seen, start } from './mock_map.mjs';

let good = 0, bad = 0;
const ok = (v, what, more = '') => { if (v) good += 1; else bad += 1; console.log(`${v ? '  ok  ' : '  FAIL'} ${what}${v ? '' : ` ${more}`}`); };
const mock = await start();
const b = await launch(), ctx = await b.newContext({ viewport: { width: 1440, height: 950 }, locale: 'en-GB', timezoneId: 'Europe/Rome', permissions: ['clipboard-read', 'clipboard-write'] });
const p = await ctx.newPage(), wrong = [];
watch(p, wrong); softShots(p);
const t = (id) => p.getByTestId(id), text = async (id) => (await t(id).innerText()).replace(/\s+/g, ' ');
/** A bar slides to its place before the page follows: looked at until it says so. */
const says = (id, re) => soon(async () => (await t(id).count()) > 0 && re.test(await text(id)));
const files = await make(p), sha = (x) => createHash('sha256').update(x).digest('hex');
const as = (...names) => names.map((n) => ({ name: n, mimeType: 'application/octet-stream', buffer: files[n] }));
const state = () => rpc('inspect_state'), row = async (n) => (await state()).items.find((i) => i.name === n);
const calm = (n) => soon(async () => { const s = await state(); return s.busy === 0 && s.items.length >= n; }, 60000);
const pick = async (n) => { await p.locator(`[data-testid="sf-row"][data-name="${n}"] > button`).first().click(); };
let visits = 0;
const fresh = async () => { await rpc('inspect_remove', { ids: [] }); await p.goto(`${BASE}/?n=${(visits += 1)}#security`); await t('security-module').waitFor(); };
fs.mkdirSync('s43', { recursive: true });

try {
  /* ---- Metadata ---- */
  await fresh();
  ok(await t('sx-drop').isVisible(), 'an empty table says what to do');
  await p.screenshot({ path: 's43/table-empty.png' });
  await t('sx-drop-input').setInputFiles(as('mare.jpg'));
  await t('sx-metadata').waitFor({ timeout: 30000 });
  const when = await text('sk-when');
  ok(/19:42:08/.test(when) && /14 August 2026/.test(when) && /\+02:00, written in the file/.test(when), 'when it was taken, with its time zone', when);
  ok(/Changed.*15 Aug 2026.*09:10:00/.test(when) && /changes with every copy/i.test(when), 'the other dates, and what the date of the disk is worth', when);
  const device = await text('sk-device');
  ok(device.includes('Lumen One 5G') && device.includes(MARE.lens) && device.includes(MARE.software) && /1\/250 s/.test(device) && /f\/1\.8/.test(device), 'the device, its lens and how it was set', device);
  ok((await text('sk-author')).includes('Ada Rossi'), 'who made it');
  const where = await text('sk-where');
  ok(/44\.0663\d+, 12\.5794\d+/.test(where) && /4 m/.test(where) && /east, 78°/.test(where) && /Within 6/.test(where), 'the point, the altitude, the direction, the precision', where);
  ok(/Worked out, not in the file.*Rimini/.test(where), 'the nearest town is said apart from what is written', where);
  ok(seen.address === 0 && seen.tiles === 0, 'nobody was asked anything so far');
  const map = t('sx-map');
  await map.scrollIntoViewIfNeeded();
  await soon(async () => Number(await map.getAttribute('data-near')) >= 7);
  const near = Number(await map.getAttribute('data-near'));
  await map.focus(); await p.keyboard.press('+');
  ok(await soon(async () => Number(await map.getAttribute('data-near')) > near + 0.8), 'the map comes closer with the keyboard');
  const box = await map.boundingBox(), look = () => p.evaluate(() => { const c = document.querySelector('[data-testid="sx-map"] canvas:not(.sm-tiles)'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let s = 0; for (let i = 0; i < d.length; i += 97) s = (s * 31 + d[i]) >>> 0; return s; });
  const one = await look();
  await p.mouse.move(box.x + 120, box.y + 120); await p.mouse.down(); await p.mouse.move(box.x + 220, box.y + 170, { steps: 5 }); await p.mouse.up();
  ok(await soon(async () => (await look()) !== one), 'the map follows the hand');
  await p.screenshot({ path: 's43/table-metadata.png' });
  await t('sk-copy-point').click();
  ok(/^44\.0663\d+, 12\.5794\d+$/.test(await p.evaluate(() => navigator.clipboard.readText())), 'the coordinates are copied');
  await t('sk-ask-address').click();
  ok(await soon(async () => (await t('sk-address').count()) && (await text('sk-address')).includes('Via Inventata 12') && (await text('sk-address')).includes('OpenStreetMap')), 'the address comes when you ask for it, with its source');
  ok(seen.address === 1 && /^NEXUS\//.test(seen.agent), 'one question, and NEXUS says who it is', JSON.stringify(seen));
  await t('sk-streets').check({ force: true });
  ok(await soon(async () => seen.tiles > 3 && (await map.getAttribute('data-streets'))), 'the streets come when you switch them on');
  await t('sk-streets').uncheck({ force: true });
  await t('sx-all').click();
  const all = Number(/(\d+) field/.exec(await text('sx-everything'))?.[1]);
  ok(all >= 26, `every field is there (${all})`);
  await t('se-find').fill('LM1-004218');
  ok(await soon(async () => /1 of \d+ field/.test(await text('sx-everything')) && (await text('sx-everything')).includes('BodySerialNumber')), 'a field is found by what it says, with its real name');
  await t('se-find').fill('zzzz');
  ok(await soon(async () => /Nothing here has/.test(await text('sx-everything'))), 'and what is not there is said');

  /* ---- Clean ---- */
  await t('security-tab-clean').click();
  await t('xc-choose').waitFor();
  await t('xc-way-place').click();
  ok(await p.locator('[data-testid^="xc-sort-"][aria-checked="true"]').count() === 1, 'only the place is chosen');
  await t('xc-go').click();
  await t('xc-proof').waitFor({ timeout: 30000 });
  let r = await row('mare.jpg'), copy = fs.readFileSync(r.proof.path);
  ok(r.proof.left === 0 && r.proof.traces === 0 && r.proof.untouched && r.proof.same?.[1] === true, 'the copy was read again and compared', JSON.stringify(r.proof));
  ok(!copy.includes('GPS') && copy.includes('Lumen One 5G') && copy.includes('Ada Rossi'), 'the rest stays where it was');
  ok(/you did not choose/.test(await text('xc-proof')), 'and what stays is said');
  await p.screenshot({ path: 's43/table-clean.png' });
  await t('xc-again').click();
  await t('xc-way-all').click();
  await t('xc-neutral').check({ force: true });
  await t('xc-go').click();
  await soon(async () => /Photo/.test((await row('mare.jpg')).proof?.name ?? ''), 30000);
  r = await row('mare.jpg'); copy = fs.readFileSync(r.proof.path);
  ok(/^Photo( \(\d+\))?\.jpg$/.test(r.proof.name), 'the copy has a name that says nothing', r.proof.name);
  ok(['Lumen', 'Ada Rossi', 'LM1-004218', '2026:08', 'Sera al mare'].every((w) => !copy.includes(w)), 'none of the known words is anywhere in the copy');
  const scan = (x) => { const i = x.lastIndexOf(Buffer.from([0xFF, 0xDA])); return sha(x.subarray(i)); };
  ok(scan(copy) === scan(files['mare.jpg']), 'the picture itself is the same, byte for byte');
  await t('xc-again').click(); await t('xc-neutral').uncheck({ force: true });

  /* ---- a report: what it says about you stays out unless you want it in ---- */
  for (const [values, has] of [[false, false], [true, true]]) {
    await t('sr-open').click();
    if (values) await t('sr-values').check({ force: true });
    const before = new Set(fs.existsSync(reports()) ? fs.readdirSync(reports()) : []);
    await t('sr-html').click();
    await soon(() => fs.existsSync(reports()) && fs.readdirSync(reports()).some((f) => !before.has(f)));
    const f = fs.readdirSync(reports()).find((x) => !before.has(x)), html = f ? fs.readFileSync(`${reports()}/${f}`, 'utf8') : '';
    ok(html.includes('What it gives away') && html.includes('Ada Rossi') === has && html.includes('LM1-004218') === has, `a report ${has ? 'with' : 'without'} the values`);
  }
  function reports() { return `${r.proof.path.split(/[\\/]Clean[\\/]/)[0]}/Reports`; }

  /* ---- many files: broken, empty, unknown, the same one twice ---- */
  await fresh();
  const cut = files['mare.jpg'].subarray(0, 9000);
  await t('sx-drop-input').setInputFiles([...as('mare.jpg', 'tesina.docx', 'luna.png', 'disegno.jpg', 'appunti.txt'), { name: 'rotta.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(cut) }, { name: 'vuoto.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(0) }, { name: 'boh.xyz', mimeType: 'application/octet-stream', buffer: Buffer.from([1, 0, 2, 0, 3, 0, 255, 254]) }, { name: 'copia.jpg', mimeType: 'image/jpeg', buffer: files['mare.jpg'] }, { name: 'finto.pdf', mimeType: 'application/pdf', buffer: files['disegno.jpg'] }]);
  await calm(10);
  await t('sx-metadata-all').waitFor();
  ok((await state()).items.every((i) => i.look.state === 'done'), 'every file is read, the broken ones too', JSON.stringify((await state()).items.map((i) => [i.name, i.look.state])));
  ok((await text('sx-metadata-all')).includes('Lumen One 5G') && await t('sx-map-all').isVisible(), 'all of them beside each other, on one map');
  await p.screenshot({ path: 's43/table-all.png' });
  await pick('copia.jpg');
  ok(await soon(async () => /on the table twice/.test(await text('sx-metadata'))), 'the same file twice is noticed');
  await pick('finto.pdf');
  ok(await soon(async () => /The name ends in \.pdf, but this is a JPEG/.test(await text('sx-metadata'))), 'a name that lies is noticed');
  await pick('disegno.jpg');
  ok(await soon(async () => /Not available/.test(await text('sk-author')) && /Not available/.test(await text('sk-where'))), 'what is not in the file is “not available”, never made up');
  await pick('tesina.docx');
  await soon(async () => (await text('sk-author')).includes(TESI.author));
  ok([TESI.author, TESI.last, TESI.company].every((x) => true) && (await text('sk-author')).includes(TESI.last) && (await text('sk-author')).includes(TESI.company), 'author, last hand and company of a document', await text('sk-author'));
  await t('security-tab-clean').click();
  await t('sf-all').click();
  await t('xc-way-all').click();
  await t('xc-go').click();
  await calm(10);
  const s = await state();
  ok(s.items.filter((i) => i.proof).length >= 6 && s.items.filter((i) => i.proof).every((i) => i.proof.untouched && i.proof.left === 0), 'all that can be cleaned is cleaned and checked', JSON.stringify(s.items.map((i) => [i.name, i.clean?.state, i.proof?.left])));
  ok(s.items.filter((i) => i.clean?.state === 'failed').every((i) => i.clean.error.length > 12), 'and what cannot says why');
  ok(await soon(async () => /checked and clean/.test(await text('xc-many'))), 'the list says how it went');
  await p.screenshot({ path: 's43/table-clean-all.png' });

  /* ---- Extract ---- */
  await t('security-tab-take').click();
  await pick('tesina.docx');
  await t('xt-head').waitFor({ timeout: 20000 });
  ok(await says('xt', /quindici chilometri/), 'the words of a document');
  await t('xt-bits').click();
  await says('xt', /Email addresses/); const bits = await text('xt');
  ok(bits.includes('ada.rossi@example.org') && bits.includes('+39 0541 123456') && /1\.240,50/.test(bits), 'addresses, numbers and amounts in it', bits);
  await t('xt-tables').click();
  ok(await says('xt', /Anno Presenze 1950 1200000/), 'its table stays a table', await text('xt'));
  await t('xt-save').click(); await p.getByRole('menuitem', { name: /as CSV/ }).click();
  const taken = `${s.items.find((i) => i.proof).proof.path.split(/[\\/]Clean[\\/]/)[0]}/Extracted/tesina.csv`;
  ok(await soon(() => fs.existsSync(taken)) && fs.readFileSync(taken, 'utf8').includes('1980,16500000'), 'and is saved as one');
  await p.screenshot({ path: 's43/table-extract.png' });
  await t('sx-from-web').click();
  const visit = async (u) => { await t('wp-urls').fill(u); await t('wp-go').click(); await soon(async () => (await state()).visits.every((v) => !['waiting', 'working'].includes(v.job.state)), 25000); };
  await visit('http://127.0.0.1:4197/old');
  await t('wp-head').waitFor();
  ok(/Forno Rossi, pane dal 1962/.test(await text('wp-head')) && /301/.test(await text('wp-way')) && /rules of the site were read/.test(await text('wp-way')), 'a public page: its title, the way there, the rules of the site');
  ok(await says('wp', /WordPress 6\.8[\s\S]*Bakery/), 'what it says about itself');
  ok(/left out on purpose/.test(await text('sx-web')) && !(await text('sx-web')).includes('info@example.org'), 'addresses of people are left out');
  await t('wp-others').click();
  ok(await says('wp', /Google Tag Manager[\s\S]*follows visitors/), 'who else is called by it');
  ok((await p.title()) !== 'run', 'nothing of the page is run');
  await p.screenshot({ path: 's43/table-web.png' });
  const asked = seen.pages.length;
  await visit('http://127.0.0.1:4197/private/x');
  ok(await says('sx-web', /does not want programs/) && !seen.pages.slice(asked).includes('/private/x'), 'a page the site keeps closed is not even asked for');
  await visit('http://127.0.0.1:4197/members');
  ok(await says('sx-web', /asks for an account/i), 'behind a door NEXUS stops');
  for (const u of ['http://192.168.1.1/', 'http://localhost:4173/', 'file:///etc/passwd', 'http://169.254.169.254/latest/meta-data/']) {
    await visit(u);
    const v = (await state()).visits[0];
    ok(v.job.state === 'failed' && v.job.error.length > 20, `refused: ${u}`, JSON.stringify(v));
  }

  /* ---- AI check ---- */
  await t('security-tab-check').click();
  await pick('luna.png');
  await t('sv').first().waitFor({ timeout: 20000 });
  ok(/AI-associated indicators detected/.test(await text('sv')) && /asked for is still in the file/.test(await text('sv')) && (await text('sv')).includes(ASKED.slice(0, 40)), 'a picture that says itself how it was made', (await text('sv')).slice(0, 300));
  ok(/How often it is right/.test(await text('sv')) && /3,620 photos/.test(await text('sv')), 'with how often the check is right');
  await pick('mare.jpg');
  ok(await soon(async () => /Human-associated indicators detected|Inconclusive/.test(await t('sv').first().innerText())), 'a photo is not taken for one');
  await t('sx-from-paste').click();
  ok(await says('sv-honest', /never proves who made/), 'what it cannot do is said before anything is checked');
  await t('sp-text').fill('Certainly! Here is a revised version. As an AI language model, I cannot visit the beach. Let me know if you would like me to change it.');
  await t('sp-go').click();
  ok(await soon(async () => (await t('sv-answer').count()) && /AI-associated/.test(await text('sv-answer'))), 'words that a chat leaves behind are found');
  await t('sp-text').fill('Ieri siamo andati al mare.');
  await t('sp-go').click();
  ok(await soon(async () => (await t('sv-answer').count()) && /Inconclusive/.test(await text('sv-answer')) && /too few/.test(await text('sv'))), 'and a short text gives no answer', await text('sx-paste'));
  await p.screenshot({ path: 's43/table-check.png' });

  /* ---- it stays there, and it goes ---- */
  await p.reload();
  await t('sx-files').waitFor();
  ok(/10 files/.test(await text('sx-files')), 'after the page is loaded again the table is as it was');
  const paths = fs.readdirSync(staging()).length;
  await t('sf-more').click(); await p.getByRole('menuitem', { name: 'Take everything off' }).click();
  await t('sx-drop').waitFor();
  ok(paths > 0 && await soon(() => fs.readdirSync(staging()).length === 0), 'taken off the table, the copies NEXUS worked on are deleted', String(fs.readdirSync(staging())));
  /** Where the engine keeps the copies it works on: DATA is its folder (browser_e2e.sh says it). */
  function staging() { return `${process.env.DATA ?? r.proof.path.split(/[\\/]Converted[\\/]/)[0]}/Staging`; }
} catch (e) {
  bad += 1; console.log('  FAIL the test stopped:', String(e).split('\n').slice(0, 4).join(' ')); await p.screenshot({ path: 's43/table-broken.png' });
}
const noise = wrong.filter((w) => !/ERR_(ABORTED|TUNNEL|NAME|INTERNET|ADDRESS|CONNECTION)|accounts\.google|willReadFrequently|\[http 4\d\d\] .*(favicon)/.test(w));
ok(!noise.length, 'nothing wrong in the console', noise.slice(0, 4).join(' · '));
console.log(`${good} ok, ${bad} failed`);
await b.close(); mock.stop();
process.exit(bad ? 1 : 0);
