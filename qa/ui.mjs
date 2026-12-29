// Looks for mistakes of the interface on every page, theme and size, with made-up data.
//   node ui.mjs [sizes] [themes] [pages]     then: python3 ui_contrast.py
// Finds: things outside the edge, cut text, texts one over the other, buttons without a
// name, buttons too small, letters too small. ui_contrast.py reads the pictures and finds
// text and signs of buttons that are hard to read, and what is chosen but looks like the rest.
import fs from 'fs';
import { execFileSync } from 'child_process';
import { launch, setTheme, rpc, MODULES, BASE } from './lib.mjs';
import { mock, act } from './look.mjs';
import { look } from './see.mjs';
import { hold } from './demo_around.mjs';
const sizes = (process.argv[2] || '1440x900,1024x700,390x844').split(',').map((x) => x.split('x').map(Number));
const themes = (process.argv[3] || 'nexus-dark,nexus-light,glassmorphism-dark,glassmorphism-light,gold-dark,gold-light,classic-dark,classic-light').split(',');
const pages = process.argv[4] ? process.argv[4].split(',') : [...MODULES];
fs.rmSync('ui', { recursive: true, force: true }); fs.mkdirSync('ui');
/** Under a finger the buttons that wait for the mouse are always there: with TOUCH=1 they are looked at in a wide window too. */
const hand = (w) => !!process.env.TOUCH || w < 600;
const b = await launch(); const found = {}; const all = [];
await rpc('settings_reset');
/** Pages with more than one thing to see: each part is looked at, not only the first. */
const PDF = (id) => (p) => p.locator(`.pd-view:not([hidden]) [data-testid="${id}"]`);
const pdfTab = async (p, tab, input) => { await p.getByTestId(`pdf-tab-${tab}`).click(); await PDF(input)(p).setInputFiles('fixtures/form.pdf'); };
const VAULT = 'lampada-sul-molo-verde-9', entry = (title, d) => rpc('vault_upsert_item', { id: null, category: 'Website Logins', folder: 'General', favorite: title === 'GitHub', tags: [], data: { title, username: 'anna.conti', email: '', password: '', url: '', notes: '', custom_fields: {}, credential_type: '', ...d } });
/** A vault with made-up entries: a site with a code, two with the same password, an old one, a key. */
const openVault = async (p) => {
  const s = await rpc('vault_status');
  await (s.initialized ? rpc('vault_unlock', { master_password: VAULT }) : rpc('vault_initialize', { master_password: VAULT }));
  if (!(await rpc('vault_list_items')).length) for (const [t, d] of [['GitHub', { password: 'uP7#kd92LmQz!x4T', url: 'https://github.com', otp: 'JBSWY3DPEHPK3PXP' }], ['Discord', { password: 'estate2024', url: 'https://discord.com' }], ['Biblioteca comunale di Ravenna', { password: 'estate2024' }], ['Banca di Prova', { email: 'anna.conti@example.com', username: '', password: 'Lampada-molo-gelato-verde-treno3-nuvola', otp: 'GEZDGNBVGY3TQOJQ' }], ['Licenza', { username: '', password: 'AB12-CD34-EF56', credential_type: 'access_key' }]]) await entry(t, d);
  await p.reload(); await p.getByTestId('vault-item').first().waitFor();
};
const vaultGroup = async (p, n) => { const b = p.locator('.vt-back:visible'); if (await b.count()) await b.click(); await p.locator('.vt-work nav button', { hasText: n }).first().click(); };
/** An archive with folders, a locked one and one that is no archive. */
const archives = () => { const d = `${process.cwd()}/ui-folder/archives`; if (!fs.existsSync(d)) { fs.mkdirSync(`${d}/Vacanze a Rimini/Foto del mare`, { recursive: true }); const w = (n, k) => fs.writeFileSync(`${d}/Vacanze a Rimini/${n}`, 'x'.repeat(k)); w('lista della spesa.txt', 900); w('biglietti del treno.pdf', 84000); w('canzone.mp3', 3400000); for (const n of ['alba.jpg', 'alba dal molo.jpg', 'castello di sabbia.jpg', 'gelato.png', 'tramonto.mp4']) w(`Foto del mare/${n}`, 240000); execFileSync('zip', ['-qr', 'Vacanze a Rimini.zip', 'Vacanze a Rimini'], { cwd: d }); execFileSync('zip', ['-qrP', 'mare', 'Chiuso.zip', 'Vacanze a Rimini'], { cwd: d }); fs.writeFileSync(`${d}/Rotto.rar`, 'non e un archivio'); } return ['Vacanze a Rimini.zip', 'Chiuso.zip', 'Rotto.rar'].map((n) => `${d}/${n}`); };
/** A folder with made-up files of every kind, to be tidied. */
const messy = () => { const d = `${process.cwd()}/ui-folder/Downloads`; fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(`${d}/Pictures`, { recursive: true }); for (const [i, n] of ['IMG-20260512-WA0001.jpg', 'IMG-20260512-WA0002.jpg', 'Screenshot 2026-12-20 at 18.22.01.png', 'tramonto_sul_molo (1).JPG', 'Appunti di logistica.docx', 'Orario definitivo - copia.pdf', 'verifica_storia.pdf', 'Bilancio 2026.xlsx', 'Canzone preferita.mp3', 'Lezione registrata.mp4', 'Setup_7.2.1.exe', 'progetto.zip', 'modello supporto.stl', 'note', 'film.mkv.crdownload'].entries()) { fs.writeFileSync(`${d}/${n}`, 'x'.repeat(3000 * (i + 1))); fs.utimesSync(`${d}/${n}`, new Date(2026, i % 12, 4 + i), new Date(2026, i % 12, 4 + i)); } return d; };
const PASTE = (p, text) => p.evaluate((t) => { const d = new DataTransfer(); d.setData('text/plain', t); document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); }, text);
const AROUND = (p, detail) => p.evaluate((d) => window.dispatchEvent(new CustomEvent('nexus:around', { detail: d })), detail);
/** The computer goes off: told by the event, and by every answer to "what is going on". */
const POWER = async (p, power) => { p.nxPower = power; if (!p.nxPowerRoute) { p.nxPowerRoute = true; await p.route('**/api/rpc', async (r) => { if (r.request().postDataJSON()?.cmd !== 'activity') return r.fallback(); const a = await r.fetch().catch(() => null), j = await a?.json().catch(() => null); return j?.ok ? r.fulfill({ json: { ...j, data: { ...j.data, power: p.nxPower } } }).catch(() => {}) : r.abort().catch(() => {}); }); } await AROUND(p, { event: 'power', power }); };
/** Two tests of smoothness, the last on a screen that is not used fully. */
const SMOOTH = [[165, 82, 1, 96, 0.58, 38], [165, 165, 0, 141, 0.86, 22]].map(([hz, given, d, fps, kept, longest]) => ({ at: Date.now() - d * 864e5 - 36e5, hz, given, parts: ['scroll', 'glass', 'depth', 'pages'].map((id, i) => ({ id, fps: Math.min(hz, fps + (3 - i) * 20), kept: Math.min(1, kept + (3 - i) * 0.13), longest: longest - (3 - i) * 5 })), card: 'NVIDIA GeForce RTX 5050 Laptop GPU', byProcessor: false, battery: d === 1, theme: 'Glassmorphism', size: '1440 × 900, 125%' })).reverse();
const PARTS = {
  home: {
    // What opens over a page: in the glass theme one read the page through it.
    theme: async (p) => { await p.getByTestId('topbar-theme-picker-btn').click(); await p.getByTestId('topbar-theme-popover').waitFor(); },
    bell: async (p) => { await p.keyboard.press('Escape'); await p.waitForTimeout(400); await p.getByTestId('notification-center-btn').click(); await p.getByTestId('notification-panel').waitFor(); },
    find: async (p) => { await p.keyboard.press('Escape'); await p.waitForTimeout(400); await p.keyboard.press('Control+k'); await p.getByTestId('global-search-input').waitFor(); },
    link: async (p) => { await p.keyboard.press('Escape'); await p.waitForTimeout(400); await PASTE(p, 'https://www.example.org/guida/porto-di-ravenna.pdf'); await p.getByTestId('drop-choices').waitFor(); },
    given: async (p) => { await p.keyboard.press('Escape'); await p.waitForTimeout(400); let told = false; await p.route('**/api/rpc', async (r) => (!told && r.request().postDataJSON()?.cmd === 'given_take' ? (told = true, r).fulfill({ json: { ok: true, data: { things: [{ path: 'C:\\Users\\anna\\Pictures\\Vacanze', name: 'Vacanze', size: 512e6, folder: true, files: 214, more: false }] } } }) : r.fallback())); await AROUND(p, { event: 'given' }); await p.getByTestId('drop-choices').waitFor(); },
    off: async (p) => { await p.keyboard.press('Escape'); await p.waitForTimeout(400); await POWER(p, { then: 'off', phase: 'soon', left: 52000, span: 60000 }); await p.waitForTimeout(900); },
    menu: async (p) => { await POWER(p, { then: 'sleep', phase: 'working', left: null, span: 60000 }); await p.waitForTimeout(700); await p.getByTestId('when-done').click(); },
  },
  settings: {
    app: async (p) => p.getByTestId('settings-section-app').click(),
    copies: async (p) => { await p.getByTestId('settings-section-copies').click(); await p.getByTestId('copies-password').waitFor(); await p.getByTestId('copies-password').fill('Mare-Luna-7'); await p.getByTestId('copies-again').fill('Mare-Lina'); },
    copying: async (p) => { hold.at = 0.42; await p.getByTestId('copies-again').fill('Mare-Luna-7'); await p.getByTestId('copies-make').click(); await p.getByTestId('copies-making').waitFor(); await p.waitForTimeout(500); },
    copy: async (p) => { hold.at = null; await p.getByTestId('copies-made').waitFor(); await p.getByTestId('copies-open').nth(1).click(); await p.getByTestId('copies-word').fill('Mare-Luna-7'); await p.getByTestId('copies-look').click(); await p.getByTestId('copies-ready').waitFor(); },
    first: async (p) => { await p.keyboard.press('Escape'); await p.waitForTimeout(400); await p.getByTestId('settings-section-smooth').click(); await p.getByTestId('smooth-start').waitFor(); },
    credits: async (p) => { await p.getByTestId('settings-section-about').click(); await p.getByTestId('settings-open-credits-btn').click(); await p.getByTestId('about-credits-section').waitFor(); await p.waitForTimeout(600); },
    smooth: async (p) => { await p.evaluate((l) => localStorage.setItem('nexus.smooth.v1', JSON.stringify(l)), SMOOTH); await p.reload(); await p.getByTestId('settings-section-smooth').click(); await p.getByTestId('smooth-result').waitFor(); },
  },
  tempmail: {
    options: async (p) => { await p.getByTestId('tempmail-tab-providers').click(); await p.getByTestId('codes-copy').waitFor(); },
    phone: async (p) => { await p.getByTestId('tempmail-tab-inbox').click(); await p.getByTestId('tempmail-more').click(); await p.getByRole('menuitem', { name: 'Type it on the phone' }).click(); await p.locator('.as-code img').waitFor(); },
  },
  tempnumber: {
    wait: async (p) => { if (await p.getByTestId('tempnumber-waiting').count()) await p.getByRole('button', { name: 'Stop', exact: true }).click(); await p.getByTestId('tempnumber-wait-word').fill('Discord'); await p.getByTestId('tempnumber-wait-start').click(); await p.getByTestId('tempnumber-waiting').waitFor(); },
    found: async (p) => { await p.evaluate(() => window.dispatchEvent(new CustomEvent('nexus:tempnumber-event', { detail: { event: 'code_for_you', payload: { on: false, e164: '+15550100123', word: 'Discord', until_ms: Date.now() + 5e5, looked_ms: Date.now(), others: 3, error: null, found: { id: 'x1', code: '771204', sender: 'DSC***', body: 'Your Discord verification code is 771204. Do not share it.' } } } }))); await p.getByTestId('tempnumber-found').waitFor(); await p.waitForTimeout(700); },
  },
  count: {
    dates: async (p) => { await p.getByTestId('count-dates-menu').first().click(); await p.getByRole('menuitem', { name: 'Take dates in' }).click(); await p.getByTestId('count-dates-file').waitFor({ state: 'attached' }); },
    choose: async (p) => { await p.getByTestId('count-dates-file').setInputFiles('fixtures/classe.ics'); await p.getByTestId('count-dates-list').waitFor(); },
    out: async (p) => { await p.keyboard.press('Escape'); await p.waitForTimeout(400); await p.getByTestId('count-dates-menu').first().click(); await p.getByRole('menuitem', { name: 'All into a calendar file' }).click(); await p.getByTestId('count-calendar').waitFor(); },
    until: async (p) => { await p.keyboard.press('Escape'); await p.waitForTimeout(400); await p.getByTestId('count-add').click(); await p.getByTestId('count-title').fill('Allenamento'); await p.getByTestId('count-date').fill('2027-01-12'); await p.getByTestId('count-time').fill('18:00'); await p.getByTestId('count-repeat').selectOption('weekly'); await p.getByTestId('count-ends').fill('2027-06-01'); },
  },
  qr: {
    event: async (p) => { await p.getByTestId('qr-type-event').click(); await p.getByTestId('qr-event-title').fill('Festa di fine anno'); await p.getByTestId('qr-event-start').fill('2027-06-05T18:30'); await p.getByTestId('qr-event-place').fill('Lido di Classe'); await p.waitForTimeout(500); },
    message: async (p) => { await p.getByTestId('qr-type-sms').click(); await p.getByTestId('qr-by-whatsapp').click(); await p.getByTestId('qr-message-to').fill('+39 333 1234567'); await p.getByTestId('qr-message-text').fill('Ciao, vorrei prenotare per due.'); await p.waitForTimeout(500); },
    transfer: async (p) => { await p.getByTestId('qr-type-pay').click(); await p.getByTestId('qr-pay-name').fill('Associazione Vela'); await p.getByTestId('qr-pay-iban').fill('IT60X0542811101000000123456'); await p.getByTestId('qr-pay-amount').fill('12,50'); await p.getByTestId('qr-pay-reason').fill('Gita scolastica'); await p.waitForTimeout(500); },
    bars: async (p) => { await p.getByTestId('qr-type-barcode').click(); await p.getByTestId('qr-bar-kind').selectOption('ean13'); await p.getByTestId('qr-bar-value').fill('800123456789'); await p.waitForTimeout(500); },
    wrong: async (p) => { await p.getByTestId('qr-bar-value').fill('8001234567891'); await p.waitForTimeout(500); },
    many: async (p) => { await p.getByTestId('qr-tab-many').click(); await p.getByTestId('qr-many-text').fill(Array.from({ length: 30 }, (_, i) => `https://example.com/aula/${i + 1}; Aula ${i + 1}`).join('\n')); await p.waitForTimeout(900); },
    shelves: async (p) => { await p.getByTestId('qr-many-what-barcode').click(); await p.getByTestId('qr-many-count').click(); await p.getByTestId('qr-many-pattern').fill('{A..C}-{01..10}'); await p.getByTestId('qr-many-paper').selectOption('21'); await p.waitForTimeout(900); },
    pictures: async (p) => { await p.getByTestId('qr-many-png').click(); await p.waitForTimeout(500); },
    read: async (p) => { await p.getByTestId('qr-tab-scan').click(); await p.getByTestId('qr-scan-file-input').setInputFiles('fixtures/codes/ean.png'); await p.getByTestId('qr-scan-result').waitFor(); },
  },
  transfers: {
    many: async (p) => { await p.getByTestId('transfers-file').setInputFiles(['fixtures/photo.jpg', 'fixtures/ocr-page.png']); await p.getByTestId('transfers-lock').click({ force: true }); await p.getByTestId('transfers-password').fill('Mare-Luna-Forno-Vela7'); },
    ticket: async (p) => { await p.getByTestId('transfers-actions').nth(2).click(); await p.getByRole('menuitem', { name: 'Show QR' }).click(); await p.getByTestId('transfers-qr').waitFor(); },
    shut: async (p) => { await p.keyboard.press('Escape'); await p.waitForTimeout(400); await p.getByTestId('transfers-tab-near').click(); await p.waitForTimeout(500); if (await p.getByTestId('nearby-close').count()) await p.getByTestId('nearby-close').click(); await p.getByTestId('nearby-open').waitFor(); },
    near: async (p) => { await p.getByTestId('nearby-open').click(); await p.getByTestId('nearby-qr').waitFor(); await p.getByRole('button', { name: 'The phone does not open it' }).click(); },
  },
  compressor: {
    inside: async (p) => { await p.getByTestId('compressor-dropzone-input').setInputFiles(archives().slice(0, 1)); await p.getByTestId('unpack-inside').waitFor(); await p.waitForTimeout(400); await p.getByRole('checkbox', { name: 'Choose lista della spesa.txt' }).check(); },
    find: async (p) => { await p.getByTestId('unpack-find').fill('alba'); await p.waitForTimeout(200); },
    several: async (p) => { await p.getByTestId('compressor-file-input').or(p.locator('input[type=file]').first()).first().setInputFiles(archives().slice(1)); await p.getByTestId('unpack-word').waitFor(); await p.waitForTimeout(500); },
  },
  downloads: {
    new: async (p) => { await p.getByTestId('dl-new-btn').click(); await p.getByTestId('dl-modal-url-input').fill('https://example.com/corso/'); await p.getByTestId('dl-find').waitFor(); },
    page: async (p) => { await p.getByTestId('dl-find').click(); await p.getByTestId('dl-page').waitFor(); await p.locator('[data-testid="dl-page-list"] label').nth(3).click(); },
  },
  analyzer: {
    internet: async (p) => { await p.getByTestId('analyzer-tab-performance-lab').click(); await p.getByTestId('speed-internet').click(); await p.getByTestId('net-good').waitFor(); },
    health: async (p) => { await p.getByTestId('analyzer-tab-diagnostics').click(); await p.getByTestId('analyzer-vitals').waitFor(); },
    program: async (p) => { await p.getByTestId('analyzer-tab-live').click(); await p.locator('.pc-live-list button').first().click(); await p.getByTestId('program-sheet').waitFor(); await p.waitForTimeout(500); },
  },
  imgworkshop: {
    empty: async (p) => { await p.getByTestId('imgw-tab-poster').click(); await p.getByTestId('iw-layers').waitFor(); },
    erase: async (p) => p.getByTestId('imgw-tab-cut').click(),
    photo: async (p) => { await p.getByTestId('imgw-tab-photo').click(); await p.waitForTimeout(500); await p.getByTestId('photo-input').setInputFiles(['fixtures/ocr-page.png', 'fixtures/photo.jpg']); await p.locator('[data-testid="photo-thumb"]').nth(1).click(); await p.waitForTimeout(700); await p.getByTestId('photo-auto').click(); },
    filters: async (p) => { await p.getByTestId('photo-tab-filter').click(); await p.waitForTimeout(700); await p.getByTestId('photo-filter-dawn').click(); },
    crop: async (p) => { await p.getByTestId('photo-tab-crop').click(); await p.getByTestId('photo-ratio-4:5').click(); },
    save: async (p) => p.getByTestId('photo-tab-save').click(),
    poster: async (p) => { await p.getByTestId('imgw-tab-poster').click(); await p.waitForTimeout(500); await p.getByTestId('iw-templates-open').click(); await p.getByTestId('iw-template-sale').click(); await p.waitForTimeout(700); await p.getByTestId('iw-image-input').setInputFiles('fixtures/photo.jpg'); await p.getByText('Another photo').waitFor(); },
    templates: async (p) => { await p.getByTestId('iw-templates-open').click(); await p.waitForTimeout(1500); },
    many: async (p) => { await p.getByRole('dialog').getByRole('button', { name: 'Close' }).click(); await p.waitForTimeout(400); await p.getByTestId('imgw-tab-cut').click(); await p.getByTestId('imgw-bg-drop-input').setInputFiles(['fixtures/photo.jpg', 'fixtures/form.pdf', 'fixtures/ocr-page.png'].filter((f) => !f.endsWith('.pdf'))); await p.getByTestId('imgw-bg-many').waitFor(); },
  },
  cleaner: {
    tidy: async (p) => { await p.getByTestId('cleaner-tab-tidy').click(); await p.getByTestId('order-other').click(); await p.getByTestId('order-path').fill(messy()); await p.keyboard.press('Enter'); await p.mouse.move(4, 4); await p.getByTestId('order-group').first().waitFor(); },
    group: async (p) => { await p.locator('.od-folder').first().click(); await p.getByTestId('order-rules').click(); if (!(await p.getByTestId('order-rule-words').count())) { await p.getByTestId('order-rule-new').click(); await p.getByTestId('order-rule-words').fill('logistica, magazzino'); await p.getByTestId('order-rule-folder').fill('Scuola/Logistica'); } },
    rename: async (p) => { await p.getByTestId('cleaner-tab-rename').click(); await p.getByTestId('rename-list').waitFor(); await p.getByTestId('rename-ready-by').click(); await p.getByTestId('rename-find').fill('copia'); },
  },
  vault: {
    open: async (p) => { await openVault(p); await p.getByTestId('vault-item').filter({ hasText: 'GitHub' }).click(); },
    codes: async (p) => vaultGroup(p, '2FA codes'),
    check: async (p) => vaultGroup(p, 'Check-up'),
    edit: async (p) => { await p.getByTestId('vault-item').filter({ hasText: 'Discord' }).first().click(); await p.getByTestId('vault-edit-btn').click(); await p.getByTestId('vault-item-otp').fill('jbsw y3dp ehpk 3pxp'); await p.getByTestId('vault-otp-live').waitFor(); await p.getByTestId('vault-generate-pw-btn').click(); await p.getByTestId('vault-words').click(); },
    keys: async (p) => { await p.getByRole('dialog').getByRole('button', { name: 'Close' }).click(); await p.getByTestId('vault-more').click(); await p.getByRole('menuitem', { name: 'Bring 2FA keys' }).click(); await p.getByTestId('vault-keys-text').fill('otpauth://totp/Forum%20della%20scuola:anna?secret=MFRGGZDFMZTWQ2LK'); await p.getByTestId('vault-keys').getByRole('button', { name: 'Read' }).click(); await p.getByTestId('vault-keys-found').waitFor(); },
  },
  'images-pdf': {
    write: async (p) => p.getByTestId('pdf-tab-write').click(),
    form: async (p) => { await pdfTab(p, 'write', 'pdf-write-file-input'); await PDF('write-page')(p).waitFor(); await p.waitForTimeout(500); await p.locator('.pw-field').first().fill('Anna Conti'); await PDF('write-text')(p).click(); const g = await PDF('write-page')(p).boundingBox(); await p.mouse.click(g.x + g.width * 0.4, g.y + g.height * 0.04 + 60); await p.keyboard.type('Ravenna, 24/12/2026'); },
    pad: async (p) => { await p.keyboard.press('Escape'); await PDF('write-sign')(p).click(); await p.getByTestId('sign-pad').waitFor(); await p.getByRole('tab', { name: 'Write it' }).click(); await p.getByTestId('sign-name').fill('Anna Conti'); },
    numbers: async (p) => { await p.getByTestId('sign-pad').getByRole('button', { name: 'Close' }).click(); await p.waitForTimeout(400); await pdfTab(p, 'numbers', 'pdf-numbers-file-input'); await PDF('numbers-preview')(p).waitFor(); await PDF('numbers-words')(p).fill('Classe 1E, {date}'); },
    lock: async (p) => { await pdfTab(p, 'lock', 'pdf-lock-file-input'); await PDF('lock-password')(p).waitFor(); await PDF('lock-password')(p).fill('gatto verde'); await PDF('lock-copy')(p).click(); },
  },
  ai: { study: async (p) => p.getByTestId('ai-part-study').click(), new: async (p) => { await p.getByTestId('study-new-btn').click(); await p.getByTestId('study-text').fill('La logistica è l’insieme delle attività che organizzano il flusso delle merci.'); }, set: async (p) => { await p.getByRole('dialog').getByRole('button', { name: 'Close' }).click(); await p.getByTestId('study-open').first().click(); await p.getByTestId('study-row').first().locator('button').first().click(); }, question: async (p) => p.getByTestId('study-ask').click(), told: async (p) => p.getByTestId('study-unknown').click(), right: async (p) => { await p.getByTestId('study-next').click(); await p.waitForTimeout(400); await p.getByTestId('study-input').fill('una pedana di legno di ottocento per milleduecento'); await p.getByTestId('study-check').click(); }, flip: async (p) => { await p.getByTestId('study-back').click(); await p.getByTestId('study-ways').click(); await p.getByRole('menuitem', { name: 'As cards to turn over' }).click(); await p.getByTestId('study-flip-turn').click(); } },
  media: { more: async (p) => { await p.locator('.md-more').click(); await p.locator('.md-more-panel').waitFor(); } },
  live: { recorded: async (p) => p.getByTestId('live-view-recorded').click(), shut: async (p) => { await p.getByTestId('live-view-all').click(); await p.getByTestId('live-play-btn').first().click(); await p.locator('.lv-mid[data-bad]').waitFor(); }, dock: async (p) => { await p.evaluate(() => { location.hash = 'downloads'; }); await p.getByTestId('live-dock').hover(); } },
  security: { data: async (p) => p.locator('[data-testid="sf-row"][data-name="mare.jpg"] > button').first().click(), everything: async (p) => p.getByTestId('sx-all').click(), clean: async (p) => p.getByTestId('security-tab-clean').click(), take: async (p) => { await p.getByTestId('security-tab-take').click(); await p.waitForTimeout(400); await p.locator('[data-testid="sf-row"][data-name="tesina.docx"] > button').first().click(); }, web: async (p) => p.getByTestId('sx-from-web').click(), check: async (p) => { await p.getByTestId('security-tab-check').click(); await p.waitForTimeout(400); await p.locator('[data-testid="sf-row"][data-name="luna.png"] > button').first().click(); }, empty: async (p) => { await p.getByTestId('sf-more').click(); await p.getByRole('menuitem', { name: 'Take everything off' }).click(); }, hide: async (p) => p.getByTestId('security-tab-hide').click(), lock: async (p) => p.getByTestId('security-tab-lock').click() },
};
/** Until what comes in has come in (what moves for ever does not count). */
let shut = 0; const waits = new Set();
// The demo has made-up answers but no engine: these parts begin with a file that the engine reads. `looks.mjs` opens them with the real one.
const demo = await fetch(`${BASE}/api/health`).then((r) => r.json()).then((h) => h.build === 'demo').catch(() => false);
const ENGINE = new Set(['cleaner.tidy', 'compressor.inside', 'count.choose', 'images-pdf.form', 'imgworkshop.photo', 'qr.read', 'transfers.many', 'vault.open']);
const still = async (p) => { for (let k = 0; k < 20; k += 1) { await p.waitForTimeout(150); if (!await p.evaluate(() => document.getAnimations().some((a) => a.playState === 'running' && a.effect?.getTiming().iterations !== Infinity))) return; } };
for (const tm of themes) {
  const [t, m] = tm.split('-'); await setTheme(t, m, { motion_enabled: false, reduced_motion: true });
  for (const [w, h] of sizes) {
    const p = await (await b.newContext({ viewport: { width: w, height: h }, reducedMotion: 'reduce', hasTouch: hand(w), isMobile: hand(w) })).newPage();
    p.on('pageerror', (e) => { (found[`ERROR ${e.message.slice(0, 120)}`] ??= new Set()).add(tm); });
    p.on('console', (x) => { if (x.type() === 'error' && !/accounts.google|ERR_|Failed to load|WebGL|GL /.test(x.text())) (found[`LOG ${x.text().slice(0, 160)}`] ??= new Set()).add(tm); });
    await mock(p);
    await p.goto(`${BASE}/#home`);
    await p.getByTestId('topbar-theme-picker-btn').click();
    const menu = p.getByTestId('topbar-theme-popover');
    const bounds = await menu.boundingBox();
    if (!bounds || bounds.x < -1 || bounds.x + bounds.width > w + 1) throw Error(`Theme menu outside ${w}px (${tm})`);
    await p.getByTestId(`topbar-select-theme-${t}`).click();
    await menu.waitFor({state:'hidden'});
    for (const g of pages) {
      await p.goto(`${BASE}/?${g}#${g}`); await p.waitForTimeout(g === 'analyzer' ? 2500 : 900);
      if (act[g]) { await act[g](p); await p.waitForTimeout(400); }
      const see = async (g) => {
        const tall = await p.evaluate(() => { const x = document.querySelector('main'); return x.scrollHeight - x.clientHeight; });
        for (let k = 0; k <= (tall > 60 ? 1 : 0); k += 1) {
          if (k) { await p.evaluate(() => document.querySelector('main').scrollTo(0, 1e6)); await p.waitForTimeout(250); }
          const r = await p.evaluate(look); const f = `ui/${g}-${w}-${tm}-${k}.png`;
          await p.screenshot({ path: f }); all.push({ f, g, w, tm, texts: r.texts, picks: r.picks });
          for (const x of r.out) (found[`${g} ${x}`] ??= new Set()).add(`${w}/${tm}`);
        }
      };
      await see(g);
      // At the size between the two others the parts are laid out as in one of them.
      if (w !== 1024) for (const [name, go] of Object.entries(PARTS[g] ?? {})) {
        if (demo && ENGINE.has(`${g}.${name}`)) { waits.add(g); break; }
        // A part that does not open is told, and the other pages are looked at all the same.
        const no = await go(p).then(() => null, (e) => String(e.message).split('\n').filter((l) => /waiting for|Error|exceeded/.test(l)).slice(0, 2).join(' ').slice(0, 200) || String(e.message).slice(0, 200));
        if (no) { shut += 1; (found[`PART ${g}.${name} does not open: ${no}`] ??= new Set()).add(`${w}/${tm}`); break; }
        await p.waitForTimeout(600); await p.evaluate(() => document.querySelector('main').scrollTo(0, 0)); await still(p); await see(`${g}.${name}`);
      }
    }
    if (pages.includes('media') && w===1440) {
      await p.goto(`${BASE}/#media`);
      for (const [site,url] of [['youtube','https://www.youtube.com/watch?v=example'],['tiktok','https://www.tiktok.com/@example/video/12345']]) {
        const field=p.getByTestId('media-url-input'); await field.fill('');
        await field.focus(); await p.keyboard.insertText(url);
        await p.getByTestId(`platform-stage-${site}`).waitFor(); await p.waitForTimeout(1000);
        await p.screenshot({path:`ui/world-${site}-${w}-${tm}-0.png`});
      }
    }
    await p.context().close();
  }
}
await rpc('settings_reset'); await b.close();
fs.writeFileSync('ui/texts.json', JSON.stringify(all));
const total = themes.length * sizes.length;
for (const [k, v] of Object.entries(found).sort()) console.log(`${k}   [${v.size === total ? 'always' : v.size > 4 ? `${v.size} times, e.g. ${[...v][0]}` : [...v].join(' ')}]`);
console.log(`\n${Object.keys(found).length} things to look at, ${all.length} pictures`);
if (waits.size) console.log(`Not opened, the demo has no engine for them: parts of ${[...waits].join(', ')}`);
if (shut) process.exitCode = 1;
