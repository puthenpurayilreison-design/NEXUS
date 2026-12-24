/** Archives taken apart in the Compressor, as somebody would: everything, a few files, with a password, several at once, damaged, cut
 *  into pieces, from a finished download, and the folder thrown away again. */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { BASE, launch, rpc, setTheme, soon, watch } from './lib.mjs';

let good = 0, bad = 0;
const ok = (name, yes, more = '') => { if (yes) good += 1; else bad += 1; console.log(`${yes ? 'ok  ' : 'FAIL'} ${name}${more ? ` (${more})` : ''}`); return yes; };
const DIR = fs.mkdtempSync('/tmp/nx-unpack-'), OUT = path.join(DIR, 'out'), at = (n) => path.join(DIR, n);
fs.mkdirSync(OUT);
const src = at('src/Gita al mare');
fs.mkdirSync(path.join(src, 'foto/alba'), { recursive: true });
const put = (n, b) => fs.writeFileSync(path.join(src, n), b);
put('lista.txt', 'sole\n'.repeat(3000)); put('foto/uno.jpg', fs.readFileSync('fixtures/photo.jpg')); put('foto/alba/due è.txt', 'mare');
for (let i = 0; i < 40; i += 1) put(`foto/n${String(i).padStart(2, '0')}.txt`, `numero ${i}`);
/* Python writes them, so that what is read here was not written by the same hand. */
const py = (code) => execFileSync('python3', ['-c', `import zipfile,tarfile,os,sys,random\nos.chdir(${JSON.stringify(DIR)})\n${code}`]);
py(`
def add(z,root,base):
    for r,d,f in os.walk(root):
        for n in sorted(f):
            p=os.path.join(r,n); z.write(p,os.path.relpath(p,base))
with zipfile.ZipFile('gita.zip','w',zipfile.ZIP_DEFLATED) as z: add(z,'src','src')
with zipfile.ZipFile('solo.zip','w') as z: z.write('src/Gita al mare/lista.txt','lista.txt')
with zipfile.ZipFile('sparsi.zip','w') as z:
    z.writestr('a.txt','a'); z.writestr('b/c.txt','c'); z.writestr('__MACOSX/._a.txt','x')
with tarfile.open('gita.tar.xz','w:xz') as t: t.add('src/Gita al mare','Gita al mare')
random.seed(7)
with zipfile.ZipFile('rotto.zip','w') as z:
    z.writestr('buono.txt','va bene'); z.writestr('cattivo.bin',random.randbytes(90000)); z.writestr('altro.txt','va bene')
b=bytearray(open('rotto.zip','rb').read()); b[5000]^=255; open('rotto.zip','wb').write(b)
with zipfile.ZipFile('trappola.zip','w') as z: z.writestr('../fuori.txt','no'); z.writestr('dentro.txt','si')
open('nota.rar','wb').write(b'questo non e un archivio')
`);
execFileSync('zip', ['-qrP', 'Mare 7', at('chiuso.zip'), 'lista.txt', 'foto/uno.jpg'], { cwd: src });
const tree = (d) => fs.readdirSync(d, { recursive: true }).map(String).filter((f) => fs.statSync(path.join(d, f)).isFile()).sort();
const same = (a, b) => JSON.stringify(tree(a)) === JSON.stringify(tree(b)) && tree(a).every((f) => fs.readFileSync(path.join(a, f)).equals(fs.readFileSync(path.join(b, f))));

await rpc('compressor_clear_history');
await setTheme('glassmorphism', 'dark', { conversion_output_dir: OUT, reduced_motion: false });
const b = await launch(), sink = [], ctx = await b.newContext({ viewport: { width: 1280, height: 860 } }), p = await ctx.newPage();
watch(p, sink);
const T = (id) => p.getByTestId(id), U = path.join(OUT, 'Unpacked');
const bring = async (...n) => { await p.goto(`${BASE}/#compressor`); /* what is done goes away by itself, also in this very moment */ await soon(async () => { if (!(await T('held-file').count())) return true; await p.getByRole('button', { name: 'Remove all' }).click({ timeout: 800 }).catch(() => undefined); return (await T('held-file').count()) === 0; }); await T('compressor-dropzone-input').setInputFiles(n.map(at)); };
const jobs = () => rpc('compressor_list'), over = async (n) => { let l = []; await soon(async () => { l = await jobs(); return l.length >= n && l.every((j) => !['queued', 'compressing'].includes(j.status)); }, 30000); return l; };
const go = () => T('compressor-start-btn'), says = async () => (await go().innerText()).trim();

/* ---- all of it ---- */
await bring('gita.zip');
ok('an archive is proposed to be unpacked', await soon(async () => (await T('compress-mode-unpack').getAttribute('aria-checked') ?? await T('compress-mode-unpack').getAttribute('aria-selected')) === 'true' && (await says()) === 'Unpack it'));
const row = () => T('held-file').first().innerText();
ok('what is in it is told before', await soon(async () => /ZIP, 43 files, .* when it is out/.test((await row()).replace(/\n/g, ' '))), (await row()).replace(/\n/g, ' '));
ok('it opens inside its only folder', await soon(async () => { const t = await T('unpack-inside').innerText(); return t.includes('lista.txt') && t.includes('foto'); }), await T('unpack-inside').innerText());
await go().click();
let l = await over(1);
ok('the folder keeps its name', l[0].status === 'completed' && l[0].output_path === path.join(U, 'Gita al mare'), l[0].output_path);
ok('and everything is the same, byte by byte', same(src, path.join(U, 'Gita al mare')));
ok('the row says how many', await soon(async () => /43 files, /.test(await T('compression-job-card').first().innerText())), (await T('compression-job-card').first().innerText()).replace(/\n/g, ' '));
ok('no half thing is left beside it', !fs.readdirSync(U).some((f) => f.startsWith('.nexus-')));

/* ---- a few of it ---- */
await bring('gita.zip');
await T('unpack-find').fill('due');
await p.getByRole('checkbox', { name: 'Choose due è.txt' }).check();
ok('one file found by its name and chosen', (await says()) === 'Take out 1 file');
await T('unpack-find').fill('');
await p.getByRole('button', { name: /^foto/ }).click();
await p.getByRole('checkbox', { name: 'Choose uno.jpg' }).check();
ok('its folder shows that something in it is chosen', await p.getByRole('checkbox', { name: 'Choose the folder alba' }).isChecked());
await go().click();
l = await over(2);
ok('two files come out with what sets them apart', l[0].status === 'completed' && JSON.stringify(tree(l[0].output_path)) === JSON.stringify(['alba/due è.txt', 'uno.jpg']), `${l[0].output_path}: ${tree(l[0].output_path)}`);
await bring('gita.tar.xz');
await soon(async () => (await T('unpack-inside').count()) > 0);
await p.getByRole('checkbox', { name: 'Choose the folder foto' }).check();
ok('a whole folder of a TAR.XZ', (await says()) === 'Take out 42 files');
await go().click();
l = await over(3);
ok('comes out as it is, with its name', l[0].output_path === path.join(U, 'foto') && same(path.join(src, 'foto'), l[0].output_path), `${l[0].error_msg} ${l[0].output_path}`);
await bring('solo.zip');
await soon(async () => (await says()) === 'Unpack it' && (await go().isEnabled()));
await go().click();
l = await over(4);
ok('one file alone needs no folder', l[0].output_path === path.join(U, 'lista.txt') && !l[0].folder);
await bring('sparsi.zip');
await soon(async () => go().isEnabled()); await go().click();
l = await over(5);
ok('loose files get the name of the archive, without what a Mac leaves', l[0].output_path === path.join(U, 'sparsi') && JSON.stringify(tree(l[0].output_path)) === '["a.txt","b/c.txt"]', JSON.stringify(tree(l[0].output_path)));

/* ---- locked ---- */
await bring('chiuso.zip');
ok('a locked one asks for its password', await soon(async () => (await T('unpack-word').count()) === 1) && await go().isDisabled());
await T('unpack-word').fill('Mare 8'); await T('unpack-open').click();
ok('a wrong one is told', await soon(async () => (await row()).includes('The password is wrong.')));
await T('unpack-word').fill('Mare 7'); await T('unpack-open').click();
ok('the right one opens it', await soon(async () => (await T('unpack-word').count()) === 0 && (await go().isEnabled())));
await go().click();
l = await over(6);
ok('and it comes out', l[0].status === 'completed' && fs.readFileSync(path.join(l[0].output_path, 'lista.txt')).equals(fs.readFileSync(path.join(src, 'lista.txt'))), l[0].error_msg);
const all = execFileSync('sh', ['-c', `grep -rl "Mare 7" ${process.env.DATA ?? '/tmp/secd/data'} --include=nexus.db* --include=*.log 2>/dev/null || true`]).toString().trim();
ok('its password is written nowhere', all === '', all);
await rpc('compressor_retry', { id: l[0].id });
l = await over(7);
ok('again, without the password, it says so', l[0].status === 'failed' && /protected with a password/.test(l[0].error_msg), l[0].error_msg);

/* ---- wrong ones, and several ---- */
await bring('rotto.zip', 'trappola.zip', 'nota.rar', 'solo.zip');
ok('several at once: each tells its own', await soon(async () => { const t = await T('held-file').allInnerTexts(); return /3 files/.test(t[0]) && /outside its own folder/.test(t[1]) && /ZIP, 1 file/.test(t[3]); }), (await T('held-file').allInnerTexts()).map((x) => x.replace(/\n/g, ' ')).join(' | '));
ok('what is no archive is told, too', /damaged|not an archive|cannot open|NEXUS needs/i.test(await T('held-file').nth(2).innerText()), (await T('held-file').nth(2).innerText()).replace(/\n/g, ' '));
ok('only the good ones are counted', (await says()) === 'Unpack 2 archives');
await go().click();
l = await over(9);
const broken = l.find((j) => j.source_name === 'rotto.zip');
ok('a damaged file does not take the others with it', broken.status === 'completed' && JSON.stringify(tree(broken.output_path)) === '["altro.txt","buono.txt"]' && /Damaged and left out: cattivo.bin/.test(broken.error_msg), broken.error_msg);
ok('and the page says it', await soon(async () => (await T('compressor-jobs-list').innerText()).includes('Damaged and left out: cattivo.bin')));
ok('the same name again gets a number', l.some((j) => j.output_path === path.join(U, 'lista (2).txt')));
ok('nothing was written outside', !fs.existsSync(path.join(OUT, 'fuori.txt')) && !fs.existsSync(path.join(U, 'fuori.txt')));
ok('the bad ones wait on the bench', await soon(async () => (await T('held-file').count()) === 2));

/* ---- throw it away again ---- */
await p.reload(); const card = p.locator('[data-testid="compression-job-card"]', { hasText: 'Gita al mare' }).first(); await card.waitFor();
await card.getByRole('button', { name: /^More for/ }).click();
await p.getByRole('menuitem', { name: 'Delete the folder' }).click();
await p.getByRole('dialog').getByRole('button', { name: 'Delete the folder' }).click();
ok('a folder goes to the recycle bin', await soon(async () => !fs.existsSync(path.join(U, 'Gita al mare'))));
ok('the archive is where it was', fs.existsSync(at('gita.zip')));

/* ---- from a finished download, without a copy of it ---- */
const web = http.createServer((q, r) => { const f = fs.readFileSync(at('gita.zip')); r.writeHead(200, { 'content-type': 'application/zip', 'content-length': f.length }); r.end(f); }).listen(0, '127.0.0.1');
await new Promise((k) => web.once('listening', k));
const d = await rpc('downloads_enqueue', { url: `http://127.0.0.1:${web.address().port}/scaricata.zip` });
await soon(async () => (await rpc('downloads_overview')).items.find((x) => x.id === d.id)?.status === 'completed', 20000);
await p.goto(`${BASE}/#downloads`);
await T('dl-unpack').first().click();
ok('a finished download offers it, and brings it here', await soon(async () => (await p.evaluate(() => document.querySelector('main')?.dataset.tool)) === 'compressor' && /ZIP, 43 files/.test((await T('held-file').first().innerText().catch(() => '')).replace(/\n/g, ' '))));
await go().click();
l = await over(9);
ok('it is opened where it lies', await soon(async () => /^scaricata/.test((await jobs())[0].source_name) && (await jobs())[0].status === 'completed', 15000), JSON.stringify((await jobs())[0]?.status));
ok('and the download is still there', fs.existsSync((await rpc('downloads_overview')).items.find((x) => x.id === d.id).final_path));
await rpc('downloads_delete', { id: d.id, delete_file: true }).catch(() => {});

/* ---- the drop dialog ---- */
await p.goto(`${BASE}/#home`);
await p.evaluate(async (bytes) => { const t = new DataTransfer(); t.items.add(new File([Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))], 'sparsi.zip', { type: 'application/zip' })); window.dispatchEvent(new DragEvent('drop', { dataTransfer: t, bubbles: true, cancelable: true })); }, fs.readFileSync(at('sparsi.zip')).toString('base64'));
ok('let go anywhere, unpacking is the first thing proposed', (await p.getByTestId('drop-choices').getByRole('button').nth(1).innerText()).includes('Unpack it'), (await p.getByTestId('drop-choices').innerText()).replace(/\n/g, ' ').slice(0, 120));

const errors = sink.filter((x) => !/403|ERR_BLOCKED|ERR_TUNNEL|ERR_ABORTED/.test(x));
ok('no error in the page', !errors.length, errors.slice(0, 3).join(' | '));
await b.close(); web.close();
fs.rmSync(DIR, { recursive: true, force: true });
console.log(`\n${good} ok, ${bad} failed`);
process.exit(bad ? 1 : 0);
