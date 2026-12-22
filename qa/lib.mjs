import { createRequire } from 'module';
const require = createRequire('/opt/npm-tools/node_modules/');
export const { chromium } = require('playwright');
export const BASE = process.env.BASE || 'http://127.0.0.1:4173';
export const MODULES = ['home','ai','analyzer','count','media','transfers','converter','compressor','images-pdf','security','imgworkshop','vault','cleaner','settings','live','tempmail','tempnumber','qr','downloads'];
export async function rpc(cmd, args = {}) {
  const r = await fetch(BASE + '/api/rpc', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cmd, args }) });
  const j = await r.json();
  if (!j.ok) throw new Error(cmd + ': ' + JSON.stringify(j.error));
  return j.data;
}
export async function setTheme(theme_id, theme, extra = {}) {
  const s = await rpc('settings_get');
  return rpc('settings_save', { ...s, theme_id, theme, ...extra });
}
export async function launch(opts = {}) {
  return chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', ...(opts.args || [])] });
}
export function watch(page, sink) {
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') sink.push(`[${m.type()}] ${m.text().slice(0, 260)}`); });
  page.on('pageerror', (e) => sink.push(`[pageerror] ${String(e).slice(0, 300)}`));
  page.on('requestfailed', (r) => { if (!/favicon/.test(r.url())) sink.push(`[reqfail] ${r.url().slice(0, 140)} ${r.failure()?.errorText}`); });
  page.on('response', (r) => { if (r.status() >= 400) sink.push(`[http ${r.status()}] ${r.url().slice(0, 140)}`); });
}
// Pictures are only for looking at: a slow machine must not fail the test because of one.
export function softShots(page) {
  const shoot = page.screenshot.bind(page);
  page.screenshot = (o) => shoot(o).catch((e) => console.log(`     (no picture: ${String(e).split('\n')[0]})`));
}
