// Pages with made-up data. node look.mjs <theme-mode> <WxH> <out> [full|empty] pages...
import { launch, setTheme, BASE } from './lib.mjs';
import { full, iso } from './demo_data.mjs';
export { iso };
export async function mock(p, over = {}) { const m = { ...full, ...over }; await p.route('**/api/rpc', async (r) => { const b = r.request().postDataJSON(); const f = m[b.cmd]; if (!f) return r.continue(); await r.fulfill({ json: { ok: true, data: f(b.args ?? {}) } }); }); }
export const act = {
  tempalias: async p => { await p.getByTestId('alias-tab-alias').click(); await p.getByTestId('alias-list').waitFor(); },
  tempmail: async (p) => { await p.getByTestId('alias-tab-mail').click(); await p.locator('[data-testid="tempmail-msg-row-m1"]').click(); }, tempnumber: async (p) => { await p.locator('[data-testid="tempnumber-favorite-row-+15550100123"]').click(); },
};
if (process.argv[1].endsWith('look.mjs')) {
  const [tm, wh, out, kind, ...pages] = process.argv.slice(2); const [w, h] = wh.split('x').map(Number); const [a, m] = tm.split('-'); await setTheme(a, m);
  const b = await launch(); const ctx = await b.newContext({ viewport: { width: w, height: h }, hasTouch: w < 600, isMobile: w < 600 }); const p = await ctx.newPage(); const log = []; p.on('pageerror', (e) => log.push('PAGE ' + e.message)); p.on('console', (x) => { if (x.type() === 'error' && !/accounts.google|ERR_|Failed to load|WebGL|GL /.test(x.text())) log.push(x.text().slice(0, 300)); });
  if (kind === 'full') await mock(p);
  for (const g of pages) { await p.goto(`${BASE}/?${g}#${g}`); await p.waitForTimeout(1500); if (kind === 'full' && act[g]) { await act[g](p); await p.waitForTimeout(900); } const r = await p.evaluate(() => { const x = document.querySelector('main'); return [x.scrollWidth - x.clientWidth, x.scrollHeight, x.clientHeight]; }); console.log(g, 'overflow', r[0], 'height', r[1], '/', r[2]); await p.screenshot({ path: `s43/${out}-${g}.png` }); }
  console.log(log.join('\n')); await b.close();
}
