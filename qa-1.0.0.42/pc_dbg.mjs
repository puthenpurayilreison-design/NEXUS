import { launch, setTheme, watch, BASE } from './lib.mjs';
const b = await launch(); const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } }); const p = await ctx.newPage(); const T = (id) => p.locator(`[data-testid="${id}"]`).first();
await p.goto(`${BASE}/#analyzer`); await T('analyzer-cpu-panel').waitFor(); await p.waitForTimeout(2500);
let stuck = 0; const want = { cpu: /Xeon/, ram: /memory|DDR/, gpu: /No graphics/, storage: /drives/ };
for (let i = 0; i < 60; i += 1) { const id = ['ram', 'gpu', 'storage', 'cpu'][i % 4]; await T(`analyzer-${id}-panel`).click(); await p.waitForTimeout(450 + (i * 37) % 300); const h = await p.locator('#pc-part h3').first().innerText().catch(() => '(none)'); if (!want[id].test(h)) { stuck += 1; console.log(i, id, JSON.stringify(h), await p.locator('#pc-part > div').count()); } }
console.log('stuck', stuck); const r = await p.evaluate(async () => (await (await fetch('/api/rpc', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cmd: 'analyzer_snapshot', args: {} }) })).json()).data.top_processes.map((x) => [x.name, x.cpu_pct, x.count])); console.log(JSON.stringify(r)); await b.close();
