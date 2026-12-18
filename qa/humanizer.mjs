// English/Italian edits go through the real local-model client. Only the chat history is staged.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { launch, rpc, BASE, setTheme } from './lib.mjs';
import { mock } from './look.mjs';
const browser = await launch();
let n = 0;
const ok = (c, s) => {
  assert.ok(c, s);
  n++;
};
try {
  await rpc('ai_save_config', {
    ...(await rpc('ai_get_config')),
    endpoint_url: process.env.NEXUS_ADDY_URL + '/ollama',
    selected_model: 'qwen3.5:9b',
  });
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  const p = await ctx.newPage(),
    t = (s) => p.getByTestId(s);
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await mock(p);
  await p.goto(BASE + '/#ai');
  await t('ai-conv-item').first().locator('button').first().click();
  await t('ai-msg-humanize').first().click();
  ok((await t('humanizer-text').inputValue()).length > 0, 'answer handed to editing sheet');
  const edit = async (text) => {
    await t('humanizer-text').fill(text);
    await t('humanizer-run').click();
    await t('humanizer-result').waitFor();
  };
  await edit('It is important to note that 12 people joined.');
  ok((await t('humanizer-result').innerText()) === '12 people joined.', 'English edit');
  await t('humanizer-changes').click();
  const removed = p.locator('.hu-result del');
  await removed.waitFor();
  ok(
    (await removed.innerText()) === 'It is important to note that 12 people joined.' &&
      (await p.locator('.hu-result ins').innerText()) === '12 people joined.',
    'literal before and after',
  );
  await t('humanizer-copy').click();
  ok((await p.evaluate(() => navigator.clipboard.readText())) === '12 people joined.', 'edited text copied');
  await p.getByRole('button', { name: 'Use in chat' }).click();
  ok((await t('ai-composer-input').inputValue()) === '12 people joined.', 'use without sending');
  await t('ai-humanize').click();
  await edit('È importante sottolineare che 15 persone sono arrivate.');
  ok((await t('humanizer-result').innerText()) === '15 persone sono arrivate.', 'Italian edit');
  await edit('Wrong number 12');
  ok(await t('humanizer-warning').isVisible(), 'changed fact flagged after retry');
  await p.getByRole('dialog', { name: 'Humanize', exact: true }).getByRole('button', { name: 'Close dialog' }).click();
  fs.mkdirSync('s43', { recursive: true });
  for (const [theme, mode] of [
    ['nexus', 'light'],
    ['glassmorphism', 'dark'],
    ['gold', 'dark'],
  ])
    for (const [width, height] of [
      [1440, 900],
      [390, 844],
    ]) {
      await setTheme(theme, mode);
      await p.setViewportSize({ width, height });
      await p.reload();
      await t('ai-humanize').click();
      await edit('È importante sottolineare che 15 persone sono arrivate.');
      await p.screenshot({ path: `s43/humanizer-${theme}-${width}.jpg`, quality: 80 });
      await p.getByRole('dialog', { name: 'Humanize', exact: true }).getByRole('button', { name: 'Close dialog' }).click();
    }
  assert.deepEqual(errors, []);
  console.log(`${n} ok, 0 failed`);
} finally {
  await browser.close();
}
