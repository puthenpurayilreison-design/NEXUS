// Every kind of code, made and saved in the window, then read by OpenCV and by NEXUS.
import { launch, setTheme, watch, BASE, rpc } from './lib.mjs';
import { execFileSync } from 'child_process';
import fs from 'fs';
const OUT = 'cvout/qr'; fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });
let ok = 0, bad = 0; const check = (n, c, x = '') => { if (c) { ok++; console.log('  ok', n); } else { bad++; console.log('  FAILED', n, x); } };
const cvOld = (f) => execFileSync('python3', ['-c', `import sys\np=sys.argv[1]\ntry:\n  from PIL import Image\n  import zxingcpp\n  im=Image.open(p)\n  if im.mode in ('RGBA','LA','P'):\n    im=im.convert('RGBA'); bg=Image.new('RGBA', im.size, (255,255,255,255)); im=Image.alpha_composite(bg, im)\n  im=im.convert('RGB')\n  r=zxingcpp.read_barcodes(im)\n  print(r[0].text if r else '', end='')\nexcept ImportError:\n  import cv2\n  im=cv2.imread(p, cv2.IMREAD_UNCHANGED)\n  if im.ndim==3 and im.shape[2]==4:\n    import numpy as np\n    a=im[:,:,3:]/255.0; im=(im[:,:,:3]*a+255*(1-a)).astype(np.uint8)\n  d=cv2.QRCodeDetector(); t,_,_=d.detectAndDecode(im)\n  print(t,end='')`, f]).toString();
// Claude's fast zxing binary lives outside the repo; on machines without it the
// suite falls back to the OpenCV reader (cvOld) instead of crashing.
const zx = (f) => { try { return execFileSync('/home/claude/rxt/target/release/one', [f]).toString(); } catch { return cvOld(f); } };
const cv = (f) => zx(f);
for (const h of await rpc('qr_history', {})) await rpc('qr_delete_history', { id: h.id });
await setTheme('nexus', 'dark'); const b = await launch(); const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true }); const p = await ctx.newPage(); const log = []; watch(p, log);
const T = (id) => p.locator(`[data-testid="${id}"]`).first();
const state = () => T('qr-validation-notes').innerText();
const save = async (f) => { const [d] = await Promise.all([p.waitForEvent('download', { timeout: 15000 }), T(`qr-export-${f}-btn`).click()]); const path = `${OUT}/${d.suggestedFilename()}`; await d.saveAs(path); return path; };
await p.goto(`${BASE}/#qr`); await T('qr-preview-img').waitFor({ timeout: 10000 });
check('a first code is there and checked', /it works/i.test(await state()), await state());
await T('qr-url-input').fill('nexus.example/a?b=1&c=é'); await p.waitForTimeout(900);
let f = await save('png'); check('PNG has a readable name', /^QR nexus\.example a b=1&c=/.test(f.split('/').pop()), f); check('OpenCV reads the link', cv(f).startsWith('https://nexus.example/a?b=1&c='), cv(f));
await T('qr-url-input').fill('http://'); const left = await T('qr-preview-img').waitFor({ state: 'hidden', timeout: 6000 }).then(() => true, () => false); check('a broken link shows no code and no "it works"', left && !/works/i.test(await state()), await state()); check('saving is off', await T('qr-export-png-btn').isDisabled());
await T('qr-url-input').fill(''); await p.waitForTimeout(500); const hint = await p.locator('.qr-code p').last().innerText(); check('an empty field gives a hint, not an error', /Write a link/.test(hint), hint);
await T('qr-type-wifi').click(); await T('qr-wifi-ssid').fill('Casa; "mare"'); await T('qr-wifi-password').fill('a:b,c'); await p.waitForTimeout(800); f = await save('png'); check('Wi-Fi', cv(f) === String.raw`WIFI:T:WPA;S:Casa\; \"mare\";P:a\:b\,c;;`, JSON.stringify(cv(f)));
await T('qr-wifi-sec-nopass').click(); await p.waitForTimeout(700); f = await save('png'); check('open Wi-Fi without password', cv(f) === String.raw`WIFI:T:nopass;S:Casa\; \"mare\";;`, JSON.stringify(cv(f)));
await T('qr-type-geo').click(); await T('qr-geo-lat').fill('0'); await T('qr-geo-lng').fill('12,2035'); await p.waitForTimeout(800); check('zero and a decimal comma are places', /it works/i.test(await state()), await state()); f = await save('png'); check('place', cv(f) === 'geo:0.000000,12.203500', cv(f));
await T('qr-type-contact').click(); await T('qr-contact-name').fill('Anna Maria Conti'); await p.waitForTimeout(900); check('a contact is no strange link', !/Unexpected|Read it before/.test(await state()), await state()); f = await save('png'); check('contact', /N:Conti;Anna Maria;;;/.test(cv(f)), cv(f));
await T('qr-type-phone').click(); await T('qr-phone-input').fill('+39 0544-12 34'); await p.waitForTimeout(800); f = await save('png'); check('phone', cv(f) === 'tel:+3905441234', cv(f));
await T('qr-type-text').click(); await T('qr-text-input').fill('Nota: ciao'); await p.waitForTimeout(800); check('a note with a colon gives no warning', !/link|program/i.test(await state()), await state());
for (const [l, n] of [['classic', 'Classic'], ['modern', 'Soft'], ['branded', 'Dots'], ['gradient', 'Two colours']]) { await T(`qr-preset-${l}`).click(); await p.waitForTimeout(800); f = await save('png'); check(`look ${n}`, cv(f) === 'Nota: ciao', cv(f)); }
await T('qr-export-2048').click(); f = await save('png'); check('print size', Math.min(...execFileSync('identify', ['-format', '%w %h', f]).toString().split(' ').map(Number)) >= 1900, execFileSync('identify', ['-format', '%w %h', f]).toString());
f = await save('svg'); execFileSync('python3', ['-c', `import sys\ntry:\n import cairosvg; cairosvg.svg2png(url=sys.argv[1],write_to=sys.argv[2],output_width=900)\nexcept ImportError:\n import subprocess; subprocess.run(['rsvg-convert','-w','900',sys.argv[1],'-o',sys.argv[2]],check=True)`, f, `${OUT}/svg.png`]); check('SVG drawn by another program', cv(`${OUT}/svg.png`) === 'Nota: ciao', cv(`${OUT}/svg.png`));
f = await save('pdf'); execFileSync('pdftoppm', ['-r', '110', '-png', f, `${OUT}/pdf`]); const page = fs.readdirSync(OUT).find((x) => /^pdf-.*png$/.test(x)); check('PDF page at 2048 is whole', cv(`${OUT}/${page}`) === 'Nota: ciao', cv(`${OUT}/${page}`));
await p.locator('[data-testid="qr-logo-input"]').setInputFiles('cv/trasparente.png'); await p.waitForTimeout(1200); check('a logo', /works/i.test(await state()), await state()); f = await save('png'); check('OpenCV reads it with a logo', cv(f) === 'Nota: ciao', cv(f));
// list
await T('qr-tab-history').click(); await p.waitForTimeout(700); const rows = await p.locator('.dl-row').count(); check('each content once in the list', rows === 7, rows);
const texts = await p.locator('.dl-row .dl-text').allInnerTexts(); check('no password in the list', !texts.some((t) => /a:b|WIFI:/.test(t)), texts.join('|'));
await T('qr-history-search').fill('Conti'); await p.waitForTimeout(600); check('search', (await p.locator('.dl-row').count()) === 1);
await p.locator('.dl-row button', { hasText: 'Show' }).click(); await p.waitForTimeout(1000); check('show puts the content back into the form', (await T('qr-contact-name').inputValue()) === 'Anna Maria Conti');
// read
await T('qr-tab-scan').click(); await T('qr-scan-file-input').setInputFiles('cv/codice.png'); await T('qr-scan-result').waitFor(); let r = await T('qr-scan-result').innerText(); check('Wi-Fi is explained', /Casa al mare/.test(r) && /onda; "blu"/.test(r), r);
execFileSync('python3', ['-c', `from PIL import Image\nimport glob\na=Image.open('cv/codice.png').convert('RGB').resize((700,700))\nfs=sorted(glob.glob('${OUT}/QR Anna*.png'))\nb=Image.open(fs[0]).convert('RGB').resize((900,900))\nim=Image.new('RGB',(4000,3000),(190,180,170))\nim.paste(a,(300,400)); im.paste(b.rotate(12,expand=True,fillcolor=(190,180,170)),(2200,900)); im.save('${OUT}/foto.jpg',quality=80)`]);
await T('qr-scan-file-input').setInputFiles(`${OUT}/foto.jpg`); await T('qr-scan-multi-list').waitFor({ timeout: 15000 }); check('two codes in one photo of 12 megapixels', (await T('qr-scan-multi-list').locator('button').count()) === 2); await T('qr-scan-multi-list').locator('button').last().click(); await p.waitForTimeout(400);
await T('qr-scan-file-input').setInputFiles('cv/foto12.jpg'); await p.locator('.qr-nothing[data-tone=bad]').waitFor({ timeout: 20000 }).catch(() => {}); check('a photo without a code says so', /no readable code/i.test(await p.locator('.qr-found').innerText()), await p.locator('.qr-found').innerText());
// paste a large picture
await ctx.grantPermissions(['clipboard-read', 'clipboard-write']);
await p.evaluate(async () => { const c = document.createElement('canvas'); c.width = 1600; c.height = 1600; const g = c.getContext('2d'); const im = g.createImageData(1600, 1600); for (let i = 0; i < im.data.length; i += 4) { im.data[i] = 180 + Math.random() * 60; im.data[i + 1] = 180 + Math.random() * 60; im.data[i + 2] = 200; im.data[i + 3] = 255; } g.putImageData(im, 0, 0); window.__c = c; });
const big = fs.readFileSync('cv/codice.png').toString('base64');
await p.evaluate(async (b64) => { const i = new Image(); i.src = 'data:image/png;base64,' + b64; await i.decode(); const c = window.__c; c.getContext('2d').drawImage(i, 350, 350, 900, 900); const blob = await new Promise((r) => c.toBlob(r, 'image/png')); window.__n = blob.size; await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]); }, big);
await T('qr-paste-scan-btn').click(); await p.waitForTimeout(3500); r = await p.locator('.qr-found').innerText(); check(`paste a picture of ${Math.round((await p.evaluate(() => window.__n)) / 1024)} KB`, /Casa al mare/.test(r), r);
console.log(log.filter((l) => !/GL Driver|GPU stall|accounts.google/.test(l)).slice(0, 8).join('\n')); console.log(`${ok} ok, ${bad} failed`); await b.close();
