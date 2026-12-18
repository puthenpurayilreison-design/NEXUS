// Static receiver on touch and desktop devices, without requests to any real file service.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { launch } from './lib.mjs';
const html = await readFile(process.env.NEXUS_SHARE_HTML || new URL('../share/index.html', import.meta.url), 'utf8');
const browser = await launch();
let checks = 0;
const check = (c, why) => {
  assert.ok(c, why);
  checks++;
};
const direct = 'https://pixeldrain.com/api/file/abc123';
const encode = (s) => Buffer.from(s).toString('base64url');
const fragment = (opts = {}) =>
  new URLSearchParams({ u: encode(direct), n: 'Trip <b>video</b>.mp4', s: '315000000', k: 'video', h: 'ab'.repeat(32), ...opts });
try {
  for (const [device, ua] of [
    ['iPhone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile Safari/604.1'],
    ['Android', 'Mozilla/5.0 (Linux; Android 15) Mobile Chrome/128'],
    ['Windows', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/128'],
  ])
    for (const locale of ['it-IT', 'en-US']) {
      const it = locale === 'it-IT',
        touch = device !== 'Windows';
      const ctx = await browser.newContext({
        userAgent: ua,
        locale,
        viewport: touch ? { width: 390, height: 844 } : { width: 1440, height: 900 },
        hasTouch: touch,
        isMobile: touch,
      });
      const p = await ctx.newPage();
      const errors = [];
      p.on('pageerror', (e) => errors.push(e.message));
      await p.route('https://share.test/**', (r) => r.fulfill({ body: html, contentType: 'text/html' }));
      await p.route('https://pixeldrain.com/**', (r) => r.abort());
      let num = 0;
      const go = async (opts) => {
        await p.goto(`https://share.test/?case=${++num}#${fragment(opts)}`);
      };
      await go();
      const primary = p.locator('.primary:visible');
      check((await primary.count()) === 1, 'one primary');
      check((await primary.innerText()) === (touch ? (it ? 'Guarda' : 'Watch') : it ? 'Scarica' : 'Download'), 'device action');
      const bounds = await primary.boundingBox();
      check(bounds.height >= 56 && bounds.y + bounds.height <= p.viewportSize().height, 'visible before scrolling');
      check(
        (await p.locator('#name').innerText()) === 'Trip <b>video</b>.mp4' && !(await p.locator('#name b').count()),
        'name is text',
      );
      check(!/sha-256|pixeldrain|litterbox|mime/i.test(await p.locator('body').innerText()), 'technical details closed');
      if (device === 'iPhone') {
        check(
          (await p.locator('#vlc').getAttribute('href')) ===
            'vlc-x-callback://x-callback-url/download?url=' + encodeURIComponent(direct),
          'VLC downloads the file',
        );
        await p.locator('#secondary').click();
        check(await p.locator('#guide').isVisible(), 'save guide');
      }
      await go({ e: '2020-01-01T00:00:00Z' });
      check(!(await primary.count()) && /disponibile|available/.test(await p.locator('#message').innerText()), 'expired');
      for (const u of [
        'https://pixeldrain.com.evil.test/api/file/a',
        'https://files.catbox.moe@outside.test/f',
        'http://files.catbox.moe/f',
        'https://pixeldrain.com/user',
      ]) {
        await go({ u: encode(u) });
        check(!(await primary.count()) && /funziona|work/.test(await p.locator('#message').innerText()), 'bad destination');
      }
      await go({ u: 'not!base64' });
      check(!(await primary.count()), 'bad fragment');
      assert.deepEqual(errors, []);
      await ctx.close();
    }
  console.log(`${checks} ok, 0 failed`);
} finally {
  await browser.close();
}
