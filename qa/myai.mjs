// NEXUS AI › My AIs through the real host: a service with its own key (a wrong key is told
// plainly), models chosen from its list, an answer in NEXUS AI from that model, the key never
// back in the page, and Humanizer with one of your AIs, with Auto and with a missing model.
// The fake AI service and Ollama run on loopback.
import assert from 'node:assert/strict';
import { launch, rpc, BASE } from './lib.mjs';
const b = await launch();
let n = 0;
const ok = (c, m) => {
  assert.ok(c, m);
  n++;
};
const FAKE = process.env.NEXUS_ADDY_URL;
const stats = async () => (await fetch(FAKE + '/_stats')).json();
try {
  for (const s of await rpc('myai_list')) await rpc('myai_delete', { id: s.id });
  await rpc('ai_save_config', { ...(await rpc('ai_get_config')), endpoint_url: FAKE + '/ollama', routing_mode: 'auto', selected_model: '' });
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await ctx.newPage(),
    t = (id) => p.getByTestId(id);
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(BASE + '/#ai');
  ok(!(await p.locator('nav').getByText('Agent AI').count()), 'Agent AI is gone from the sidebar');
  await p.goto(BASE + '/#agents');
  await t('ai-composer-input').waitFor();
  ok(true, 'old Agent AI links open NEXUS AI');

  // 1. My AIs from the menu of NEXUS AI.
  await t('ai-more').click();
  await p.getByRole('menuitem', { name: 'My AIs' }).click();
  await t('myai-add').waitFor();
  await p.waitForFunction(() => document.querySelectorAll('[data-testid="myai-preset"] option').length >= 5);
  ok(true, 'ready-made services');
  await t('myai-preset').selectOption('custom');
  await t('myai-address').fill(FAKE + '/openai/v1');
  await t('myai-key').fill('wrong-key-12345');
  await t('myai-save').click();
  await t('myai-models').getByText('did not accept the key').waitFor();
  ok(true, 'a wrong key is told plainly');
  await t('myai-back').click();
  await t('myai-remove').click();
  await t('myai-remove-confirm').click();
  await p.waitForFunction(() => !document.querySelector('[data-testid="myai-service"]'));
  ok((await rpc('myai_list')).length === 0, 'removed with its key');

  // 2. The right key: choose a model.
  await t('myai-preset').selectOption('custom');
  await t('myai-address').fill(FAKE + '/openai/v1');
  await t('myai-key').fill('fixture-openai-key');
  await t('myai-save').click();
  await p.waitForFunction(() => document.querySelectorAll('[data-testid="myai-model"]').length === 3);
  ok(true, 'its models are listed');
  await t('myai-search').fill('kimi');
  ok((await t('myai-model').count()) === 1, 'search narrows the list');
  await t('myai-model').click();
  await p.waitForSelector('[data-testid="myai-model"][aria-pressed="true"]');
  const chosen = await rpc('myai_chosen');
  ok(chosen.length === 1 && chosen[0].model === 'moonshotai/kimi-k3.1-pro', 'chosen for NEXUS AI');
  ok(!JSON.stringify(await rpc('myai_list')).includes('fixture-openai-key'), 'the key never comes back');
  await t('ai-config-panel').getByRole('button', { name: 'Close dialog' }).click();
  await t('ai-config-panel').waitFor({ state: 'hidden' });

  // 3. It answers in NEXUS AI, word by word.
  const id = chosen[0].id;
  ok((await t('ai-model-select').locator(`option[value="${id}"]`).count()) === 1, 'in the model menu under My AIs');
  await t('ai-model-select').selectOption(id);
  await p.waitForFunction(() => document.querySelector('[data-testid="ai-connection-badge"]')?.getAttribute('data-on') === 'true');
  await t('ai-new-chat-btn').click();
  await t('ai-composer-input').fill('Ciao');
  await t('ai-send-btn').click();
  await p.getByText('collegato con la tua chiave.').last().waitFor({ timeout: 30000 });
  ok((await stats()).chats >= 1, 'answered by your service');

  // 3b. A model that its service took out of service: another chosen one answers.
  await rpc('myai_choose', { models: [{ provider: chosen[0].provider, model: 'nvidia/nemotron-3-ultra' }, { provider: chosen[0].provider, model: chosen[0].model }] });
  await p.evaluate(() => window.dispatchEvent(new Event('nexus-myai-changed')));
  const down = `api:${chosen[0].provider}:nvidia/nemotron-3-ultra`;
  await p.waitForSelector(`[data-testid="ai-model-select"] option[value="${down}"]`, { state: 'attached' });
  await t('ai-model-select').selectOption(down);
  await t('ai-new-chat-btn').click();
  const chatsBefore = (await stats()).chats;
  await t('ai-composer-input').fill('Ciao di nuovo');
  await t('ai-send-btn').click();
  // The words of the answer before can still be on screen while the old chat leaves:
  // wait for the service to have answered, not for the words.
  let answered = 0;
  for (let k = 0; k < 120 && answered < chatsBefore + 1; k += 1) {
    answered = (await stats()).chats;
    if (answered < chatsBefore + 1) await p.waitForTimeout(250);
  }
  await p.getByText('Ciao di nuovo').last().waitFor({ timeout: 30000 });
  await p.getByText('collegato con la tua chiave.').last().waitFor({ timeout: 30000 });
  ok(answered === chatsBefore + 1, 'a model out of service: the next chosen one answers', `${answered - chatsBefore} answers`);
  ok(!(await p.getByText('DEGRADED').count()), 'no raw error on screen');
  await t('ai-model-select').selectOption(id);

  // 4. Humanizer with your AI (the edit arrives in a code fence).
  const edit = async (text) => {
    await t('humanizer-text').fill(text);
    await t('humanizer-run').click();
  };
  await t('ai-humanize').click();
  await edit('It is important to note that 12 people joined.');
  await t('humanizer-result').waitFor();
  ok((await t('humanizer-result').innerText()) === '12 people joined.', 'Humanizer with one of your AIs');
  ok(/\d+%/.test(await t('humanizer-signals').innerText()), 'AI signals before and after');
  ok((await stats()).humanized >= 1, 'edited by your service');
  await p.getByRole('dialog', { name: 'Humanize', exact: true }).getByRole('button', { name: 'Close dialog' }).click();

  // 5. With Auto, the first model installed in Ollama edits (not the online one chosen before).
  await t('ai-model-select').selectOption('auto');
  await p.waitForFunction(() => document.querySelector('[data-testid="ai-model-select"]')?.value === 'auto');
  const before = (await stats()).humanized;
  await t('ai-humanize').click();
  await edit('It is important to note that 15 people came.');
  await p.getByTestId('humanizer-result').getByText('15 people came.').waitFor();
  ok((await stats()).humanized === before, 'Auto uses the model on this computer');
  await p.getByRole('dialog', { name: 'Humanize', exact: true }).getByRole('button', { name: 'Close dialog' }).click();

  // 6. A model that is not there: a real reason and the way to settings.
  await rpc('ai_save_config', { ...(await rpc('ai_get_config')), routing_mode: 'manual', selected_model: 'missing:1b' });
  await t('ai-humanize').click();
  await edit('It is important to note that 3 cats slept.');
  await p.getByText('is not installed in Ollama').waitFor();
  ok(await t('humanizer-settings').isVisible(), 'missing model told, settings one tap away');
  ok(errors.length === 0, 'no page errors: ' + errors.join(' | '));
  console.log(`${n} ok, 0 failed`);
} finally {
  for (const s of await rpc('myai_list').catch(() => [])) await rpc('myai_delete', { id: s.id }).catch(() => {});
  await b.close();
}
