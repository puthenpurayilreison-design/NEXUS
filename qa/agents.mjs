// NEXUS Agents through the real host: a service with its own key, a team, GitHub, a whole run
// with a step sent back by the reviewer, the draft pull request only after Approve, a run that
// cannot pass ("needs you"), Stop, and the phone layout. Fake AI and GitHub run on loopback.
import assert from 'node:assert/strict';
import { launch, rpc, BASE } from './lib.mjs';
const b = await launch();
let n = 0;
let page = null;
const ok = (c, m) => {
  assert.ok(c, m);
  n++;
};
const FAKE = process.env.NEXUS_ADDY_URL;
const state = async () => (await fetch(FAKE + '/gh/_state')).json();
async function until(fn, ms = 30000, what = 'state') {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw Error(`Expected ${what} was not reached.`);
}
try {
  // A second try starts from the same empty state as the first.
  for (const r of await rpc('agents_runs')) await rpc('agents_run_delete', { id: r.id });
  for (const p of await rpc('agents_providers')) await rpc('agents_provider_delete', { id: p.id });
  await rpc('github_disconnect');
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await ctx.newPage(),
    t = (id) => p.getByTestId(id);
  page = p;
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(BASE + '/#agents');
  await t('agents-page').waitFor();

  // 1. A service: the wrong key is refused and nothing is kept.
  await t('agents-presets').waitFor();
  ok((await p.locator('.ag-preset').count()) >= 10, 'ready-made services, NVIDIA included');
  ok(await p.locator('.ag-preset[data-p="nvidia"]').isVisible(), 'NVIDIA card');
  await p.locator('.ag-preset[data-p="custom"]').click();
  const form = t('agents-add');
  await form.getByRole('textbox').nth(0).fill('Fake NVIDIA');
  await form.getByRole('textbox').nth(1).fill(FAKE + '/openai/v1');
  await t('agents-key').fill('wrong-key-123');
  await t('agents-add-save').click();
  await form.getByRole('alert').waitFor();
  ok(/did not accept the key/.test(await form.getByRole('alert').innerText()), 'wrong key explained');
  ok((await rpc('agents_providers')).length === 0, 'a refused service is not kept');
  await t('agents-key').fill('fixture-openai-key');
  await t('agents-add-save').click();
  await t('agents-catalog').waitFor();
  await p.locator('.ag-model').first().waitFor();
  ok((await p.locator('.ag-model').count()) === 3, 'model catalog from the service');
  ok((await t('agents-catalog').innerText()).includes('262.1k context'), 'context size shown');
  await p.locator('.ag-model', { hasText: 'nemotron-3-ultra' }).getByTestId('agents-pin').click();
  await p.locator('[data-testid="agents-pin"][aria-pressed="true"]').waitFor();
  ok((await rpc('agents_chat_models')).length === 1, 'model chosen for NEXUS AI');
  await p.keyboard.press('Escape');
  const providers = await rpc('agents_providers');
  ok(providers.length === 1 && providers[0].has_key && !JSON.stringify(providers).includes('fixture-openai-key'), 'key kept only in the keyring');
  ok(!(await p.content()).includes('fixture-openai-key'), 'key never written into the page');
  await assert.rejects(rpc('agents_provider_save', { preset: 'custom', base_url: 'http://example.com/v1', key: 'k-1' }), /https/);
  n++;

  // 2. Multibrain builds the team by itself; a custom team needs a reviewer.
  await p.locator('.nx-win-bar').getByText('Team', { exact: true }).click();
  await t('agents-auto-team').getByText('Planner', { exact: true }).waitFor();
  ok((await t('agents-auto-team').innerText()).includes('nemotron-3-ultra'), 'Multibrain picked from the chosen models');
  ok(await t('agents-multibrain').isChecked(), 'Multibrain is the default');
  await t('agents-multibrain').setChecked(false, { force: true });
  await t('agents-team').waitFor();
  for (let i = 0; i < 4; i++) await t(`agents-model-${i}`).fill(i === 3 ? 'moonshotai/kimi-k3.1-pro' : 'nvidia/nemotron-3-ultra');
  await t('agents-team-save').click();
  await p.getByText('Saved.').waitFor();
  ok((await rpc('agents_team_get')).members.length === 4, 'team saved');
  const team = await rpc('agents_team_get');
  await assert.rejects(rpc('agents_team_save', { team: { ...team, members: team.members.filter((m) => m.role !== 'reviewer') } }), /reviewer/);
  n++;
  await t('agents-multibrain').setChecked(true, { force: true });
  await t('agents-auto-team').getByText('Reviewer', { exact: true }).first().waitFor();
  ok((await t('agents-auto-team').innerText()).includes('kimi-k3.1-pro'), 'reviewer from another family');

  // 3. GitHub: connect, browse, an issue only after Create.
  await p.getByRole('radio', { name: 'GitHub' }).or(p.getByRole('tab', { name: 'GitHub' })).or(p.getByRole('button', { name: 'GitHub', exact: true })).first().click();
  await t('agents-gh-token').fill('bad_token_but_long_enough_123');
  await t('agents-gh-save').click();
  await p.getByText('did not accept the token').waitFor();
  n++;
  await t('agents-gh-token').fill('github_pat_fixture_0123456789abcdef');
  await t('agents-gh-save').click();
  await t('agents-gh-repos').waitFor();
  ok(!(await p.content()).includes('github_pat_fixture'), 'token never written into the page');
  await t('agents-gh-repos').getByText('hello').waitFor();
  ok((await t('agents-gh-repos').locator('li').count()) === 2, 'repositories listed');
  await t('agents-gh-repos').getByText('hello').click();
  await t('agents-gh-repo').getByText('README.md').waitFor();
  ok(await t('agents-gh-repo').getByText('Greeting is missing').isVisible(), 'open issues listed');
  await t('agents-gh-new-issue').click();
  await t('agents-issue-title').fill('Add a goodbye file');
  ok((await state()).issues.length === 1, 'nothing written while the sheet is open');
  await assert.rejects(rpc('github_issue_create', { repo: 'demo/hello', title: 'x' }), /Press Create/);
  n++;
  await t('agents-issue-create').click();
  await until(async () => (await state()).issues.length === 2, 8000, 'issue');
  ok((await state()).issues[0].title === 'Add a goodbye file', 'issue created after Create');
  await t('agents-gh-use').click();

  // 4. A whole run: plan, parallel steps, one step sent back, answer, pull request after Approve.
  await t('agents-goal').waitFor();
  ok((await t('agents-repo').inputValue()) === 'demo/hello', 'repository handed to the run');
  await t('agents-goal').fill('Explain the project and add a greeting file');
  await t('agents-start').click();
  await t('agents-live').waitFor();
  ok((await t('agents-cards').locator('.ag-agent').count()) >= 5, 'Multibrain built a whole team');
  await t('agents-multibrain-why').click();
  ok((await t('agents-multibrain-why').innerText()).includes('different family'), 'why each model got its role');
  await until(async () => (await t('agents-cards').locator('.ag-agent[data-s="working"]').count()) > 0, 10000, 'an agent working');
  n++;
  await until(async () => (await t('agents-live').getAttribute('data-status')) === 'done', 40000, 'run done');
  ok((await t('agents-status').innerText()).includes('Done'), 'done shown');
  ok((await t('agents-steps').locator('li[data-s="passed"]').count()) === 3, 'every step passed');
  ok((await t('agents-steps').innerText()).includes('try 2 of 3'), 'the step sent back is visible');
  ok((await t('agents-answer').innerText()).includes('hello.txt'), 'answer rendered');
  ok((await t('agents-answer').innerText()).includes('Checked'), 'answer checked by the reviewer');
  ok((await t('agents-answer').locator('[data-widget]').count()) > 0, 'widgets in the answer');
  const run = await rpc('agents_run_status', { id: (await rpc('agents_runs'))[0].id });
  ok(run.steps.find((s) => s.id === 's1').result.includes('greets'), 'the README reached the worker');
  ok((await state()).prs.length === 0 && (await state()).puts.length === 0, 'nothing on GitHub before Approve');
  await t('agents-pr').getByText('hello.txt').click();
  ok((await t('agents-diff').innerText()).includes('+hello world'), 'diff shows the checked file');
  await t('agents-approve').click();
  await t('agents-pr').getByText('Open on GitHub').waitFor();
  const gh = await state();
  ok(gh.prs.length === 1 && gh.prs[0].draft === true && gh.prs[0].base === 'main', 'draft pull request to main');
  ok(gh.puts.length === 1 && gh.puts[0].content === 'hello world\n' && gh.puts[0].branch.startsWith('nexus-agents/'), 'file on a new branch');
  ok(gh.refs[0].startsWith('refs/heads/nexus-agents/'), 'main branch untouched');

  // 5. A goal that cannot pass (custom team): never shown as done, the next step is blocked, nothing to approve.
  await p.locator('.nx-win-bar').getByText('Team', { exact: true }).click();
  await t('agents-multibrain').setChecked(false, { force: true });
  await p.locator('.nx-win-bar').getByText('Run', { exact: true }).click();
  await p.locator('.ag-new').click();
  await t('agents-repo').selectOption('');
  await t('agents-goal').fill('impossible: prove that 1 = 2');
  await t('agents-start').click();
  await until(async () => (await t('agents-live').getAttribute('data-status')) === 'needs_you', 40000, 'needs you');
  ok(await t('agents-needs-you').isVisible(), 'needs-you explanation');
  ok((await t('agents-steps').locator('li[data-s="failed"]').count()) === 1, 'failed step');
  ok((await t('agents-steps').locator('li[data-s="blocked"]').count()) === 1, 'dependent step blocked');
  ok((await t('agents-pr').count()) === 0, 'nothing to approve');
  await t('agents-steps').locator('li[data-s="failed"] .ag-step').click();
  ok((await t('agents-steps').innerText()).includes('no valid proof'), 'reviewer reasons shown');

  // 6. Stop works at once, even while a model is answering.
  await p.locator('.ag-new').click();
  await t('agents-goal').fill('slow: think about it for a long time');
  await t('agents-start').click();
  await t('agents-stop').click();
  await until(async () => (await t('agents-live').getAttribute('data-status')) === 'stopped', 6000, 'stopped');
  n++;
  ok((await rpc('agents_runs')).length === 3, 'runs kept in the list');

  // 7. NEXUS AI answers with a model of your services, streamed; a question goes to Multibrain in one tap.
  const chatModel = (await rpc('agents_chat_models'))[0];
  await p.goto(BASE + '/#ai');
  await t('ai-model-select').waitFor();
  await t('ai-model-select').selectOption(chatModel.id);
  await until(async () => (await t('ai-connection-badge').innerText()).includes('Online'), 8000, 'online badge');
  n++;
  const before = (await state()).chats || 0;
  await t('ai-composer-input').fill('Ciao');
  await t('ai-send-btn').click();
  await until(async () => (await t('ai-msg-assistant').last().innerText().catch(() => '')).includes('collegato con la tua chiave'), 20000, 'streamed answer');
  ok(((await state()).chats || 0) === before + 1, 'one call to the service');
  ok(!(await t('ai-msg-assistant').last().innerText()).includes('The person greets me'), 'thinking kept apart from the answer');
  await t('ai-composer-input').fill('Plan a small website for a bakery');
  await t('ai-agents').click();
  await t('agents-goal').waitFor();
  ok((await t('agents-goal').inputValue()) === 'Plan a small website for a bakery', 'question handed to Multibrain');

  // 8. Phone: everything fits.
  const phone = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const q = await phone.newPage();
  q.on('pageerror', (e) => errors.push(e.message));
  await q.goto(BASE + '/#agents');
  await q.getByTestId('agents-runs').waitFor();
  await q.getByTestId('agents-runs').locator('li button').first().click();
  await q.getByTestId('agents-live').waitFor();
  const over = await q.evaluate(() => {
    const m = document.querySelector('main');
    return m ? m.scrollWidth - m.clientWidth : 0;
  });
  ok(over <= 1, `no sideways scrolling on a phone (${over})`);
  await phone.close();

  assert.deepEqual(errors, []);
  console.log(`${n} ok, 0 failed`);
} catch (e) {
  console.log(`FAILED ${e.message}`);
  if (page) await page.screenshot({ path: '/tmp/agents-failed.png' }).catch(() => {});
  if (page) console.log((await page.locator('main').innerText().catch(() => '')).slice(0, 400));
  console.log(`${n} ok, 1 failed`);
  process.exitCode = 1;
} finally {
  await b.close();
}
