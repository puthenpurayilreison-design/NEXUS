// NEXUS AI widgets: an answer with every widget, one with broken JSON and one with a
// wrong shape. Every widget is drawn, the broken ones fall back to code blocks, the
// stat that matches a verified tool result is marked "checked", in light, dark and Gold,
// on a desktop and on a phone, with no page errors.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { launch, setTheme, BASE } from './lib.mjs';
import { mock } from './look.mjs';
import { full } from './demo_data.mjs';

const block = (lang, v) => '```' + lang + '\n' + (typeof v === 'string' ? v : JSON.stringify(v)) + '\n```';
const content = [
  'Ecco i risultati.',
  block('nexus-stat', { items: [{ label: 'Tensione', value: 20, unit: 'V' }, { label: 'Potenza', value: 40, unit: 'W' }, { label: 'Corrente', value: 2, unit: 'A', note: 'misurata' }] }),
  block('nexus-chart', { type: 'line', title: 'Velocità nel tempo', x: { label: 'Tempo', unit: 's', values: [0, 1, 2, 3, 4, 5] }, y: { label: 'Velocità', unit: 'm/s' }, series: [{ name: 'Auto', values: [0, 2, 4, 6, 8, 10] }, { name: 'Bici', values: [0, 1, 2, 2.5, 3, 3.2] }] }),
  block('nexus-chart', { type: 'bar', title: 'Consumi', x: { label: 'Mezzo', values: ['Auto', 'Camion', 'Bus'] }, y: { label: 'Consumo', unit: 'L/100 km' }, series: [{ name: 'Media', values: [6, 30, 25] }] }),
  block('nexus-steps', { title: 'Legge di Ohm', steps: [{ title: 'Dati', body: 'R = 10 Ω, I = 2 A' }, { title: 'Formula', body: 'Tensione dalla legge di Ohm', formula: 'V = R · I' }, { title: 'Calcolo', body: '10 · 2 = 20' }], result: 'V = 20 V' }),
  block('nexus-compare', { title: 'SSD o HDD', items: ['SSD', 'HDD'], rows: [{ label: 'Velocità', values: ['alta', 'bassa'] }, { label: 'Prezzo per TB', values: ['più alto', 'più basso'] }] }),
  block('nexus-formula', { name: 'Energia cinetica', formula: 'Eₖ = ½ · m · v²', symbols: [{ symbol: 'm', meaning: 'massa', unit: 'kg' }, { symbol: 'v', meaning: 'velocità', unit: 'm/s' }] }),
  block('nexus-timeline', { title: 'Storia del computer', events: [{ date: '1946', title: 'ENIAC' }, { date: '1971', title: 'Intel 4004', text: 'Il primo microprocessore' }, { date: '2007', title: 'iPhone' }] }),
  block('nexus-circuit', { kind: 'parallel', resistors: [100, 220, 330], source_v: 12 }),
  block('nexus-circuit', { kind: 'series', resistors: [1000, 4700] }),
  block('nexus-molecule', { name: 'Acqua', atoms: [{ id: 'o', el: 'O', x: 1, y: 0 }, { id: 'h1', el: 'H', x: 0, y: 0.8 }, { id: 'h2', el: 'H', x: 2, y: 0.8 }], bonds: [{ a: 'o', b: 'h1' }, { a: 'o', b: 'h2' }] }),
  block('nexus-chart', '{"type": "line", "x": {broken json'),
  block('nexus-stat', { items: [] }),
  'Fine.',
].join('\n\n');

const base = full.ai_get_conversation();
const conv = {
  ...base,
  messages: [
    base.messages[0],
    { ...base.messages[1], content, metadata: { ...base.messages[1].metadata, tools: [{ tool: 'ohm_law', title: 'Ohm', summary: 'V = 20 V, I = 2 A, R = 10 Ω, P = 40 W', duration_ms: 1, verified: true }] } },
  ],
};

const b = await launch();
let n = 0;
let failed = 0;
const ok = (v, s) => {
  try {
    assert.ok(v, s);
    n++;
  } catch {
    failed++;
    console.log('FAILED', s);
  }
};
fs.mkdirSync('s43', { recursive: true });
try {
  for (const [theme, mode] of [['nexus', 'light'], ['nexus', 'dark'], ['gold', 'dark']]) {
    await setTheme(theme, mode);
    for (const width of [1440, 390]) {
    // The phone is a real phone: iPhone size, touch and its browser name.
    const phone = width < 600;
    const ctx = await b.newContext(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' } : { viewport: { width: 1440, height: 900 } });
    const p = await ctx.newPage();
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    await mock(p, { ai_get_conversation: () => conv });
    await p.goto(BASE + '/#ai');
    if (phone) await p.getByTestId('ai-expand-history-btn').click();
    await p.getByTestId('ai-conv-item').first().locator('button').first().click();
      await p.getByTestId('ai-widget-molecule').waitFor({ timeout: 20000 });
      const tag = `${theme}-${mode}-${width}`;
      for (const k of ['stat', 'steps', 'compare', 'formula', 'timeline', 'molecule']) ok((await p.getByTestId(`ai-widget-${k}`).count()) === 1, `${tag}: ${k} drawn`);
      ok((await p.getByTestId('ai-widget-chart').count()) === 2, `${tag}: two valid charts drawn`);
      ok((await p.getByTestId('ai-widget-circuit').count()) === 2, `${tag}: two circuits drawn`);
      ok((await p.locator('[data-testid="ai-widget-chart"] .aw-bar').count()) === 3, `${tag}: three bars`);
      ok((await p.locator('.aw-checked').count()) >= 2, `${tag}: 20 V and 40 W marked checked`);
      ok((await p.getByTestId('ai-widget-stat').innerText()).includes('Corrente'), `${tag}: stat labels shown`);
      const page = await p.locator('main').innerText().catch(() => '');
      ok(page.includes('broken json'), `${tag}: broken JSON shown as code`);
      ok(page.includes('"items": []') || page.includes('"items":[]'), `${tag}: wrong shape shown as code`);
      // Table view of a chart
      await p.getByTestId('ai-widget-chart-table').first().dispatchEvent('click');
      ok((await p.locator('.aw-table table').count()) >= 2, `${tag}: chart values as a table`);
      // Nothing wider than the screen
      const wide = await p.evaluate(() => [...document.querySelectorAll('.aw')].filter((e) => e.scrollWidth > e.clientWidth + 1 || e.getBoundingClientRect().width > e.parentElement.getBoundingClientRect().width + 1).map((e) => `${e.dataset.widget} ${e.scrollWidth}/${e.clientWidth}/${Math.round(e.parentElement.getBoundingClientRect().width)}`));
      ok(wide.length === 0, `${tag}: no widget wider than its column (${wide.join('; ')})`);
      await p.waitForTimeout(600);
      await p.getByTestId('ai-widget-steps').scrollIntoViewIfNeeded();
      await p.screenshot({ path: `s43/ai-widgets-${tag}.jpg`, quality: 80, fullPage: false });
      ok(errors.length === 0, `${tag}: no page errors (${errors.slice(0, 2).join(' | ')})`);
      await ctx.close();
    }
  }
} catch (e) {
  failed++;
  console.log('FAILED', e.message);
} finally {
  await setTheme('nexus', 'light').catch(() => undefined);
  await b.close();
}
console.log(`${n} ok, ${failed} failed`);
process.exit(failed ? 1 : 0);
