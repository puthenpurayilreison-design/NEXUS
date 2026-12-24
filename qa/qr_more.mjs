// QR Studio, the newer kinds: events, messages, transfers, bar codes, many at once, and reading every kind of code.
// What NEXUS draws is read by another program (zxing-cpp); what it reads was drawn by that program.
import { launch, setTheme, watch, BASE, rpc } from './lib.mjs';
import { execFileSync } from 'child_process';
import fs from 'fs';
const OUT = 'cvout/qrmore'; fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });
let ok = 0, bad = 0; const check = (n, c, x = '') => { if (c) { ok += 1; console.log('  ok', n); } else { bad += 1; console.log('  FAILED', n, typeof x === 'string' ? x : JSON.stringify(x)); } };
/** All codes of a picture as another program reads them: [[format, text], …]. */
const other = (f) => JSON.parse(execFileSync('python3', ['-c', `import sys, json
from PIL import Image
import zxingcpp
im=Image.open(sys.argv[1]).convert('L')
print(json.dumps([[str(r.format).split('.')[-1].replace(' ','').replace('-',''), r.text, r.ec_level] for r in zxingcpp.read_barcodes(im)]))`, f]).toString());
await setTheme('nexus', 'dark');
for (const h of await rpc('qr_history', {})) await rpc('qr_delete_history', { id: h.id });
for (const c of (await rpc('count_list')).counts) await rpc('count_delete', { id: c.id });
const b = await launch(), ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true, locale: 'it-IT', timezoneId: 'Europe/Rome' }), p = await ctx.newPage(), log = []; watch(p, log);
const T = (id) => p.getByTestId(id).first();
const state = () => T('qr-validation-notes').innerText(), hint = () => p.locator('.qr-code p').last().innerText();
const works = () => p.waitForFunction(() => !document.querySelector('.qr-result[data-old]') && /it works/i.test(document.querySelector('[data-testid="qr-validation-notes"]')?.textContent ?? ''), null, { timeout: 8000 }).then(() => true, () => false);
/** Waits a moment for the change to be on its way, then for the code, then saves it. */
const save = async (f = 'png') => { await p.waitForTimeout(260); if (!(await works())) return null; const [d] = await Promise.all([p.waitForEvent('download', { timeout: 15000 }), T(`qr-export-${f}-btn`).click()]); const to = `${OUT}/${d.suggestedFilename()}`; await d.saveAs(to); return to; };
const read = async (f) => { await T('qr-tab-scan').click(); await p.waitForTimeout(150); await T('qr-scan-file-input').setInputFiles(f); await p.waitForFunction(() => document.querySelector('[data-testid="qr-scan-result"], .qr-nothing[data-tone=bad]'), null, { timeout: 15000 }); return p.locator('.qr-found').innerText(); };
await p.goto(`${BASE}/#qr`); await T('qr-type-event').waitFor();

console.log('an event');
await T('qr-type-event').click(); await T('qr-event-title').fill('Cena; da Anna, "tutti"'); await T('qr-event-start').fill('2027-06-05T20:30');
check('an end one hour later is proposed', (await T('qr-event-end').inputValue()) === '2027-06-05T21:30', await T('qr-event-end').inputValue());
await T('qr-event-place').fill('Via Roma 1, Ravenna'); let f = await save(), r = other(f)[0];
check('another reader finds the date', r[0] === 'QRCode' && /DTSTART:20270605T203000\r?\n/.test(r[1]) && /DTEND:20270605T213000/.test(r[1]) && r[1].includes('SUMMARY:Cena\\; da Anna\\, "tutti"') && r[1].includes('LOCATION:Via Roma 1\\, Ravenna'), r[1]);
let t = await read(f); check('NEXUS says it in words', /Cena; da Anna, "tutti"/.test(t) && /5 June 2027/.test(t) && /20:30/.test(t) && /Via Roma 1, Ravenna/.test(t), t);
await T('qr-tab-create').click(); check('what was written is still there', (await T('qr-event-title').inputValue()) === 'Cena; da Anna, "tutti"');
await T('qr-event-day').check(); await T('qr-event-start').fill('2027-08-10'); await T('qr-event-end').fill('2027-08-12'); f = await save(); r = other(f)[0]; check('whole days, the last one included', /DTSTART;VALUE=DATE:20270810/.test(r[1]) && /DTEND;VALUE=DATE:20270813/.test(r[1]), r[1]);
await T('qr-event-end').fill('2027-08-09'); await p.waitForTimeout(700); check('an end before the beginning is told', !/works/i.test(await state()) && /end|after|before/i.test(await hint()), await hint());

console.log('messages');
await T('qr-type-sms').click(); await T('qr-message-to').fill('+39 333 123 4567'); await T('qr-message-text').fill('Ciao, vorrei prenotare per due'); f = await save(); r = other(f)[0]; check('a text message', r[1] === 'SMSTO:+393331234567:Ciao, vorrei prenotare per due', r[1]);
await T('qr-by-whatsapp').click(); f = await save(); r = other(f)[0]; check('WhatsApp', r[1] === 'https://wa.me/393331234567?text=Ciao%2C%20vorrei%20prenotare%20per%20due', r[1]);
await T('qr-message-to').fill('333 123 4567'); await p.waitForTimeout(700); check('WhatsApp without the country says what is missing', /\+39|country/i.test(await hint()), await hint());

console.log('a transfer');
await T('qr-type-pay').click(); await T('qr-pay-name').fill('Associazione Vela'); await T('qr-pay-iban').fill('it60x0542811101000000123457'); await p.waitForTimeout(700); check('a wrong IBAN is told', !/works/i.test(await state()) && /IBAN/.test(await hint()), await hint());
await T('qr-pay-iban').fill('it60x0542811101000000123456'); check('written in groups of four', (await T('qr-pay-iban').inputValue()) === 'IT60 X054 2811 1010 0000 0123 456', await T('qr-pay-iban').inputValue());
await T('qr-pay-amount').fill('1.250,50'); await T('qr-pay-reason').fill('Gita di classe'); f = await save(); r = other(f)[0]; const lines = r[1].split('\n');
check('as the European rules want it', lines[0] === 'BCD' && lines[3] === 'SCT' && lines[5] === 'Associazione Vela' && lines[6] === 'IT60X0542811101000000123456' && lines[7] === 'EUR1250.50' && lines.includes('Gita di classe') && r[2] === 'M', r);
t = await read(f); check('NEXUS reads it and warns', /Associazione Vela/.test(t) && /1,250\.50/.test(t) && /IT60 X054/.test(t) && /Compare the name and the IBAN/.test(t), t);

console.log('a place');
await T('qr-tab-create').click(); await T('qr-type-geo').click(); await T('qr-geo-lat').fill('https://www.google.com/maps/place/Ravenna/@44.4175,12.1994,14z/data=!3m1!4b1!4m6!3m5!8m2!3d44.4183598!4d12.2035294'); await p.waitForTimeout(200);
check('the link of a map fills both fields', (await T('qr-geo-lat').inputValue()) === '44.4183598' && (await T('qr-geo-lng').inputValue()) === '12.2035294', [await T('qr-geo-lat').inputValue(), await T('qr-geo-lng').inputValue()]);
await T('qr-geo-lat').fill('-33.8568, 151.2153'); await p.waitForTimeout(200); f = await save(); check('two numbers pasted together', other(f)[0][1] === 'geo:-33.856800,151.215300', other(f)[0][1]);

console.log('bar codes');
await T('qr-type-barcode').click();
for (const [kind, value, want] of [['ean13', '800123456789', ['EAN13', '8001234567897']], ['ean8', '7351353', ['EAN8', '73513537']], ['itf14', '1540014128876', ['ITF', '15400141288763']], ['code128', 'Scaffale A-01', ['Code128', 'Scaffale A-01']], ['gs1', '(01)08001234567897(17)270531(10)L-77', ['Code128', '']]]) {
  await T('qr-bar-kind').selectOption(kind); await T('qr-bar-value').fill(value); f = await save(); r = other(f)[0] ?? []; const text = (r[1] ?? '').replace(/\u001d/g, '');
  check(kind, r[0]?.startsWith(want[0].slice(0, 3)) && (kind === 'gs1' ? /01.?08001234567897/.test(text) && /270531/.test(text) && /L-77/.test(text) : text === want[1]), r);
}
await T('qr-bar-kind').selectOption('ean13'); await T('qr-bar-value').fill('8001234567891'); await p.waitForTimeout(700); check('a wrong last digit says which one is right', /should be 7/.test(await hint()) && await T('qr-export-png-btn').isDisabled(), await hint());
await T('qr-bar-value').fill('8001234567897'); f = await save('svg'); check('as a drawing', /<svg/.test(fs.readFileSync(f, 'utf8'))); f = await save('pdf'); execFileSync('pdftoppm', ['-r', '120', '-png', '-singlefile', f, `${OUT}/bars`]); check('on a page', other(`${OUT}/bars.png`)[0]?.[1] === '8001234567897', other(`${OUT}/bars.png`));

console.log('codes drawn by another program');
for (const [name, want] of [['ean', /EAN-13[\s\S]*8001234567897[\s\S]*Italy/], ['aztec', /Aztec[\s\S]*M1CONTI\/ANNA/], ['datamatrix', /Data Matrix[\s\S]*LOTTO 7731/], ['pdf417', /PDF417[\s\S]*BIGLIETTO 88213-A/], ['code39', /Code 39[\s\S]*NEXUS-39/]]) { t = await read(`fixtures/codes/${name}.png`); check(name, want.test(t), t); }

console.log('to the other tools');
await T('qr-tab-create').click(); await T('qr-type-url').click(); await T('qr-url-input').fill('https://example.com/festa'); await works(); await p.waitForTimeout(300); await T('qr-to-poster').click();
check('on a poster', await p.waitForFunction(() => location.hash === '#imgworkshop' && document.querySelector('.iw')?.dataset.part === 'poster', null, { timeout: 8000 }).then(() => true, () => false)); await p.waitForTimeout(1200);
await p.goto(`${BASE}/#qr`); await T('qr-type-event').waitFor();

console.log('many at once');
await T('qr-tab-many').click(); await T('qr-many-text').fill(['https://example.com/a; Aula 1', 'https://example.com/b; "Aula 2; piano terra"', '', 'Solo testo', ...Array.from({ length: 23 }, (_, i) => `https://example.com/n/${i}; N ${i}`)].join('\n')); await p.waitForTimeout(700);
check('it says how many and how many sheets', /26 labels, 2 sheets/.test(await T('qr-many-start').innerText()), await T('qr-many-start').innerText());
const finish = async () => { await Promise.all([p.waitForResponse((x) => x.url().endsWith('/api/rpc') && /qr_many_start/.test(x.request().postData() ?? '')), T('qr-many-start').click()]); for (let i = 0; i < 300; i += 1) { const now = await rpc('qr_many_state'); if (!now.running) { await p.waitForFunction(() => document.querySelector('[data-testid="qr-many-done"], .qr-many-wrong') && !document.querySelector('.qr-many-go'), null, { timeout: 5000 }); return now; } await p.waitForTimeout(150); } throw Error('it never ends'); };
let s = await finish(); execFileSync('pdftoppm', ['-r', '200', '-png', s.path, `${OUT}/foglio`]); let sheets = fs.readdirSync(OUT).filter((x) => /^foglio-.*png$/.test(x)).sort(); let all = sheets.flatMap((x) => other(`${OUT}/${x}`).map((y) => y[1]));
check('two sheets, 26 codes, all of them readable', s.made === 26 && sheets.length === 2 && new Set(all).size === 26 && all.includes('Solo testo') && all.includes('https://example.com/b'), { made: s.made, sheets: sheets.length, read: all.length });
const words = execFileSync('pdftotext', ['-layout', s.path, '-']).toString(); check('with their names', /Aula 2;[\s\S]*piano terra/.test(words) && /N 22/.test(words), words.slice(0, 200));
await T('qr-many-skip').fill('1'); await T('qr-many-skip').press('Enter'); await p.waitForTimeout(400); check('labels already used are left empty', (await p.locator('.qr-paper > span').first().getAttribute('data-there')) === null && await p.locator('.qr-paper > span[data-there]').count() === 23 && /2 sheets/.test(await T('qr-many-start').innerText())); await T('qr-many-skip').fill('0'); await T('qr-many-skip').press('Enter');
await T('qr-many-what-barcode').click(); await T('qr-many-count').click(); await T('qr-many-pattern').fill('{A..C}-{01..10}'); await p.waitForTimeout(600); check('counting up', /A-01 to C-10/.test(await p.locator('.qr-fields').innerText()) && /30 labels/.test(await T('qr-many-start').innerText()), await p.locator('.qr-fields').innerText());
await T('qr-many-pattern').fill('{A..'); await p.waitForTimeout(500); check('a broken pattern is told', await p.locator('.qr-fields small[data-tone=bad]').count() === 1, await p.locator('.qr-fields').innerText()); await T('qr-many-pattern').fill('{A..C}-{01..10}'); await p.waitForTimeout(500);
await T('qr-many-png').click(); s = await finish(); execFileSync('python3', ['-c', `import zipfile,sys; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])`, s.path, `${OUT}/zip`]); const pics = fs.readdirSync(`${OUT}/zip`); check('thirty pictures in one ZIP, by name', pics.length === 30 && pics.some((x) => /B-07/.test(x)) && other(`${OUT}/zip/${pics.find((x) => /B-07/.test(x))}`)[0]?.[1] === 'B-07', pics.slice(0, 5));
await T('qr-many-svg').click({ force: true }); s = await finish(); check('as drawings', execFileSync('python3', ['-c', `import zipfile,sys; print(sum(n.endswith('.svg') for n in zipfile.ZipFile(sys.argv[1]).namelist()))`, s.path]).toString().trim() === '30');
await T('qr-many-list').click(); await T('qr-many-bar').selectOption('ean13'); await T('qr-many-text').fill('800123456789; Biscotti\nabc; Sbagliato\n8001234567891; Cifra sbagliata\n4006381333931; Penna'); await T('qr-many-sheet').click(); await p.waitForTimeout(500); s = await finish(); t = await T('qr-many-done').innerText(); check('the lines that cannot be are told, the others are made', s.made === 2 && s.wrong_count === 2 && /2 lines/.test(t), [s, t]);
// A table as people keep it: names above the columns, in another order, with a column that does not matter.
fs.writeFileSync(`${OUT}/clienti.csv`, 'Id;Telefono;Nome;E-mail\n1;+39 333 111;Anna Conti;anna@example.com\n2;;"Rossi; Marco";marco@example.com\n'); await T('qr-many-file').setInputFiles(`${OUT}/clienti.csv`); await p.waitForFunction(() => /Anna/.test(document.querySelector('[data-testid=qr-many-text]')?.value ?? ''), null, { timeout: 8000 });
t = await T('qr-many-text').inputValue(); check('the columns of a table find their place by name', t === 'Anna Conti; +39 333 111; anna@example.com\n"Rossi; Marco"; ; marco@example.com' && await T('qr-many-what-contact').getAttribute('aria-selected') === 'true', t); await T('qr-many-what-text').click(); await p.waitForTimeout(200); check('and again when another kind is chosen', (await T('qr-many-text').inputValue()) === '; Anna Conti\n; "Rossi; Marco"'); await T('qr-many-what-contact').click(); await p.waitForTimeout(200);
await T('qr-many-png').click(); if (await T('qr-many-svg').getAttribute('aria-checked') === 'true') await T('qr-many-svg').click({ force: true }); s = await finish(); fs.rmSync(`${OUT}/zip`, { recursive: true }); execFileSync('python3', ['-c', `import zipfile,sys; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])`, s.path, `${OUT}/zip`]); r = fs.readdirSync(`${OUT}/zip`).map((x) => other(`${OUT}/zip/${x}`)[0]?.[1] ?? ''); check('two contacts', r.length === 2 && r.some((x) => /TEL[^\n]*:\+39 ?333 ?111/.test(x) && /Anna/.test(x)) && r.some((x) => /marco@example\.com/.test(x)), r);
// A long job, stopped; and seen again after another tool was open.
await T('qr-many-what-text').click(); await T('qr-many-count').click(); await T('qr-many-pattern').fill('https://example.com/lungo/{0001..3000}'); await p.waitForTimeout(700); await T('qr-many-start').click(); await p.locator('.qr-many-go').waitFor(); await p.goto(`${BASE}/#downloads`); await p.waitForTimeout(500); await p.goto(`${BASE}/#qr`); await T('qr-tab-many').waitFor();
check('the same view after another tool, still at work', await p.locator('.qr-many-go').waitFor({ timeout: 4000 }).then(() => true, () => false)); for (let i = 0; i < 80; i += 1) { s = await rpc('qr_many_state'); if (s.done > 1) break; await p.waitForTimeout(100); } check('a true count', s.running && s.done > 1 && s.done < 3000, s); await p.getByRole('button', { name: 'Stop' }).click(); await p.waitForFunction(() => !document.querySelector('.qr-many-go'), null, { timeout: 8000 }); s = await rpc('qr_many_state'); check('stopped, and nothing half-made left', !s.running && !s.path, s);

console.log('your list');
await T('qr-tab-history').click(); await p.waitForTimeout(500); t = await p.locator('.qr-list').innerText(); check('the new kinds are in it, in words', /Cena; da Anna/.test(t) && /Associazione Vela/.test(t) && /8001234567897/.test(t) && !/BEGIN:VEVENT|BCD/.test(t), t.slice(0, 900));
for (const [find, id, want] of [['Associazione', 'qr-pay-iban', 'IT60 X054 2811 1010 0000 0123 456'], ['Cena', 'qr-event-title', 'Cena; da Anna, "tutti"'], ['Scaffale', 'qr-bar-value', 'Scaffale A-01'], ['wa.me', 'qr-message-text', 'Ciao, vorrei prenotare per due']]) { await T('qr-tab-history').click(); await T('qr-history-search').fill(find); await p.waitForTimeout(500); await p.locator('.dl-row button', { hasText: 'Show' }).first().click(); await p.waitForTimeout(500); check(`"${find}" goes back into its form`, (await T(id).count()) && (await T(id).inputValue()) === want, (await T(id).count()) ? await T(id).inputValue() : 'not there'); }
console.log(log.filter((l) => !/GL Driver|GPU stall|accounts.google/.test(l)).slice(0, 8).join('\n')); console.log(`${ok} ok, ${bad} failed`); await b.close(); process.exit(bad ? 1 : 0);
