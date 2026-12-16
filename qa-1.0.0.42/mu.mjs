// node mu.mjs <theme-mode> <w>x<h> <outprefix> <steps,...>
import { launch, setTheme, watch, BASE } from './lib.mjs';
import { mock, metas } from './mockmedia.mjs';
const [tm, wh, out, steps] = process.argv.slice(2); const [theme, mode] = tm.split('-'); const [w, h] = wh.split('x').map(Number);
await setTheme(theme, mode); const b = await launch(); const touch = w < 600;
const ctx = await b.newContext({ viewport: { width: w, height: h }, hasTouch: touch, isMobile: touch });
for (const s of steps.split(',')) {
  const p = await ctx.newPage(); const log = []; watch(p, log);
  const [name, arg] = s.split(':');
  await mock(p, { ...(name === 'fail' ? { fail: 'Network error: Sign in to confirm you’re not a bot.' } : {}), ...(name === 'reading' ? { delay: 60000 } : {}), ...(name === 'play' ? { rate: 60e6 } : {}) });
  await p.goto(`${BASE}/#media`); await p.waitForSelector('[data-testid="media-url-input"]'); await p.waitForTimeout(700);
  const paste = async (k) => { await p.fill('[data-testid="media-url-input"]', metas[k].source_url); await p.click('[data-testid="media-inspect-btn"]'); };
  if (name === 'chip') { await p.click(`[data-testid="platform-chip-${arg}"]`); await p.waitForTimeout(900); }
  if (name === 'reading' || name === 'fail') { await paste('yt'); await p.waitForTimeout(1600); }
  if (name === 'result') { await paste(arg); await p.waitForSelector('[data-testid="media-result"]'); await p.waitForTimeout(1300); }
  if (name === 'audio') { await paste('yt'); await p.waitForSelector('[data-testid="media-result"]'); await p.click('[data-testid="media-mode-audio"]'); await p.waitForTimeout(700); }
  if (name === 'busy') { await paste(arg ?? 'yt'); await p.waitForSelector('[data-testid="media-result"]'); await p.waitForTimeout(400); await p.click('[data-testid="media-download-btn"]'); await p.waitForTimeout(4200); }
  if (name === 'done') { await paste('tk'); await p.waitForSelector('[data-testid="media-result"]'); await p.waitForTimeout(400); await p.click('[data-testid="media-download-btn"]'); await p.waitForTimeout(5200); }
  if (name === 'library') { await p.click('[data-testid="media-tab-history"]'); await p.waitForTimeout(1300); }
  if (name === 'batch') { await p.click('[data-testid="media-tab-batch"]'); await p.fill('[data-testid="media-batch-input"]', 'Look at these https://www.youtube.com/watch?v=demo0000001 and https://www.tiktok.com/@demo/video/1234567, then https://vimeo.com/76979871 (good one) https://x.com/demo/status/1234567890'); await p.waitForTimeout(700); }
  if (name === 'engine') { await p.click('[data-testid="media-engine-ready-pill"]'); await p.waitForTimeout(700); }
  if (name === 'more') { await p.click('[data-testid="platform-chip-more"]'); await p.waitForTimeout(500); }
  const full = await p.evaluate(() => { const m = document.querySelector('main'); return [m.scrollWidth - m.clientWidth, m.scrollHeight]; });
  if (process.env.FULL) { await p.setViewportSize({ width: w, height: Math.min(3200, full[1] + 70) }); await p.waitForTimeout(500); }
  const file = `${out}-${s.replace(':', '-')}.png`; await p.screenshot({ path: file });
  console.log(s, JSON.stringify(full), log.filter((l) => !/GL Driver|GPU stall/.test(l)).slice(0, 5).join('\n')); await p.close();
}
await b.close();
