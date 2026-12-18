// Full TempAlias lifecycle through the real RPC and a local addy.io provider.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { launch, BASE, rpc, setTheme } from './lib.mjs';
import { full } from './demo_data.mjs';
const b = await launch();
let checks = 0;
const ok = (condition, message) => {
  assert.ok(condition, message);
  ++checks;
};
try {
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] });
  const p = await ctx.newPage();
  const t = (id) => p.getByTestId(id);
  const errors = [],
    replies = [];
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  // Only disposable mail is stubbed at the browser. All alias calls go to Rust.
  await p.route('**/api/rpc', (r) => {
    const { cmd, args } = r.request().postDataJSON();
    return cmd.startsWith('tempmail_') && full[cmd] ? r.fulfill({ json: { ok: true, data: full[cmd](args) } }) : r.continue();
  });
  p.on('response', (r) => {
    if (r.url().endsWith('/api/rpc') && r.request().postDataJSON()?.cmd.startsWith('alias_')) replies.push(r.text());
  });
  await p.goto(`${BASE}/#temp-alias`);
  await t('tempmail-active-address').waitFor();
  await t('alias-tab-alias').click();
  await t('alias-key').fill('wrong');
  await t('alias-connect').click();
  await t('alias-error').waitFor();
  ok(/Invalid/.test(await t('alias-error').innerText()), 'invalid key');
  await t('alias-key').fill('fixture-addy-key');
  await t('alias-connect').click();
  await t('alias-list').waitFor();
  ok(!(await t('alias-key').count()), 'connection field cleared');
  await p.reload();
  await t('alias-new').waitFor();
  ok(await t('alias-list').isVisible(), 'last section remembered');
  async function create(note) {
    await t('alias-new').click();
    await t('alias-description').fill(note);
    await t('alias-save').click();
  }
  await create('Bookshop');
  await t('alias-list').getByText('Bookshop').waitFor();
  await create('Another');
  await t('alias-error').waitFor();
  ok(/limit/i.test(await t('alias-error').innerText()), 'plan limit');
  await p.getByRole('dialog').getByRole('button', { name: 'Close dialog' }).click();
  await p.getByRole('dialog').waitFor({ state: 'hidden' });
  const change = async (value) => {
    await t('alias-active').locator('..').click();
    await p.waitForFunction((v) => document.querySelector('.alias-address')?.dataset.active === String(v), value);
  };
  await change(false);
  await change(true);
  ok(await t('alias-active').isChecked(), 'forwarding restored');
  const menu = async (name) => {
    await t('alias-actions').click();
    await p.getByRole('menuitem', { name, exact: true }).click();
  };
  await menu('Copy');
  ok((await p.evaluate(() => navigator.clipboard.readText())).endsWith('@example.test'), 'real clipboard');
  await menu('Edit description');
  await t('alias-description').fill('Local bookshop');
  await t('alias-save').click();
  await t('alias-list').getByText('Local bookshop').waitFor();
  fs.mkdirSync('s43', { recursive: true });
  for (const [theme, mode] of [
    ['nexus', 'light'],
    ['glassmorphism', 'dark'],
    ['gold', 'dark'],
  ]) {
    await setTheme(theme, mode);
    for (const [width, height] of [
      [1440, 900],
      [390, 844],
    ]) {
      await p.setViewportSize({ width, height });
      await p.reload();
      await t('alias-list').getByText('Local bookshop').waitFor();
      ok(
        await p.evaluate(() => document.querySelector('main').scrollWidth <= document.querySelector('main').clientWidth + 1),
        'no horizontal overflow',
      );
      await p.screenshot({ path: `s43/tempalias-${theme}-${width}.jpg`, quality: 80 });
    }
  }
  await p.setViewportSize({ width: 1440, height: 900 });
  await menu('Delete');
  await p.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
  await t('alias-list').getByText('No aliases yet').waitFor();
  await p.goto(`${BASE}/#settings`);
  await t('settings-section-accounts').click();
  await t('alias-disconnect').click();
  await t('alias-connect').waitFor();
  ok(!(await rpc('alias_status')).connected, 'disconnect removes key');
  ok(!JSON.stringify(await Promise.all(replies)).match(/fixture-addy-key|must-not-return/), 'no secrets in RPC responses');
  ok(!JSON.stringify(await rpc('logs_recent')).includes('fixture-addy-key'), 'no key in logs');
  assert.deepEqual(errors, []);
  console.log(`${checks} ok, 0 failed`);
} finally {
  await b.close();
}
