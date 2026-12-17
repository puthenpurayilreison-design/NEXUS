// node files_look.mjs <theme-mode> <w>x<h> <outprefix>
import { launch, setTheme, watch, BASE, rpc } from './lib.mjs';
const [tm, wh, out] = process.argv.slice(2); const [theme, mode] = tm.split('-'); const [w, h] = wh.split('x').map(Number);
await setTheme(theme, mode); const b = await launch(); const touch = w < 600;
const ctx = await b.newContext({ viewport: { width: w, height: h }, hasTouch: touch, isMobile: touch });
const p = await ctx.newPage(); const log = []; watch(p, log);
const over = async (tag) => { const r = await p.evaluate(() => { const m = document.querySelector('main'); return [m.scrollWidth - m.clientWidth, m.scrollHeight]; }); console.log(tag, JSON.stringify(r)); };
const shot = async (n) => { await p.screenshot({ path: `${out}-${n}.png` }); await over(n); };
await rpc('converter_clear_history'); await rpc('compressor_clear_history');
await p.goto(`${BASE}/#converter`); await p.waitForSelector('[data-testid="converter-dropzone"]'); await p.waitForTimeout(1500); await shot('c-empty');
await p.setInputFiles('[data-testid="converter-dropzone-input"]', ['cv/telefono.jpg', 'cv/duelingue.mkv', 'cv/brano.mp3', 'cv/chrome.pdf', 'cv/cartella.zip', 'cv/grande.bin']);
await p.waitForTimeout(1600); await shot('c-held');
await p.locator('[data-testid="converter-target-select"]').nth(1).click(); await p.waitForTimeout(500); await shot('c-sheet'); await p.keyboard.press('Escape');
await p.click('[data-testid="converter-start-btn"]'); await p.waitForTimeout(600); await shot('c-busy');
await p.waitForTimeout(9000); await shot('c-done');
await p.goto(`${BASE}/#compressor`); await p.waitForSelector('[data-testid="compressor-dropzone"]'); await p.waitForTimeout(2200); await shot('k-empty');
await p.setInputFiles('[data-testid="compressor-dropzone-input"]', ['cv/telefono.jpg', 'cv/foto12.jpg', 'cv/h264.mkv', 'cv/chrome.pdf', 'cv/brano.mp3'].filter((f) => f));
await p.waitForTimeout(1600); await shot('k-held');
await p.click('[data-testid="compressor-start-btn"]'); await p.waitForTimeout(9000); await shot('k-done');
const menu = p.locator('[data-testid="compression-job-card"]', { hasText: 'foto12' }).locator('[aria-haspopup="menu"]'); if (await menu.count()) { await menu.click(); await p.waitForTimeout(350); await shot('k-menu'); await p.getByRole('menuitem', { name: 'Compare with the original' }).click(); await p.waitForTimeout(1200); await shot('k-compare'); }
console.log(log.filter((l) => !/GL Driver|GPU stall/.test(l)).slice(0, 8).join('\n'));
await b.close();
