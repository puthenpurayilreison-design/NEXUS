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
  ok((await rpc('agents_chat_models')).length === 1, 'model chosen for Agent AI chat');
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
  // 2b. Every job can be given to a model by hand; Automatic gives it back.
  const kimi = await t('agents-job-builder').locator('option').evaluateAll((o) => o.map((x) => x.value).find((v) => v.includes('kimi')));
  ok(!!kimi, 'the models of the team can be chosen');
  await t('agents-job-builder').selectOption(kimi);
  await p.getByText('Chosen by you').first().waitFor();
  let auto2 = await rpc('agents_auto_team');
  ok(auto2.agent[0].model === 'moonshotai/kimi-k3.1-pro' && auto2.pins.builder === kimi, 'the Agent builder is the chosen model');
  ok(await t('agents-job-reviewer2').isEnabled(), 'a job that is off can be given a model');
  await t('agents-job-check_coder').selectOption(kimi);
  await until(async () => (await rpc('agents_auto_team')).slots.includes('check_coder'), 5000, 'pinned job');
  auto2 = await rpc('agents_auto_team');
  const i2 = auto2.slots.indexOf('check_coder');
  ok(auto2.team.members[i2].model === 'moonshotai/kimi-k3.1-pro' && auto2.team.double_check, 'a job in the team, given by hand');
  await assert.rejects(rpc('agents_team_pin', { slot: 'boss', model: kimi }), /does not exist/);
  await assert.rejects(rpc('agents_team_pin', { slot: 'coder', model: 'api:nope:x' }), /one of your AI services/);
  n += 2;
  await t('agents-jobs-reset').click();
  await until(async () => Object.keys((await rpc('agents_auto_team')).pins).length === 0, 8000, 'all automatic');
  ok(await until(async () => (await p.getByText('Chosen by you', { exact: true }).count()) === 0, 5000, 'page all automatic'), 'all automatic again');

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
  ok((await t('agents-flow').locator('li[data-s="passed"]').count()) === 3, 'the steps at a glance');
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
  await t('agentai-tab-workflow').click();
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
  // While it works: who is on what, with a clock; another model can be given to any agent.
  await t('agents-now').waitFor();
  ok(await until(async () => /Planner/.test(await t('agents-now').innerText()), 5000, 'planner in Now'), 'Now says who works');
  const cards = await t('agents-cards').locator('.ag-agent').count();
  ok(cards >= 4 && (await p.locator('[data-testid^="agents-swap-"]').count()) === cards, 'Change model on every card');
  ok((await rpc('agents_runs')).some((r) => r.status === 'planning'), 'in the list from the first moment');
  await t('agents-stop').click();
  await until(async () => (await t('agents-live').getAttribute('data-status')) === 'stopped', 6000, 'stopped');
  n++;
  ok((await rpc('agents_runs')).length === 3, 'runs kept in the list');

  // 7. NEXUS AI uses only the model on this computer; a question goes to Nexus Workflow in one tap.
  const chatModel = (await rpc('agents_chat_models'))[0];
  await p.goto(BASE + '/#ai');
  await t('ai-composer-input').waitFor();
  ok((await p.locator('[data-testid="ai-model-select"] option[value^="api:"]').count()) === 0, 'no online model in NEXUS AI');
  ok(!(await t('ai-connection-badge').innerText()).includes('Online'), 'NEXUS AI is not online');
  ok((await t('ai-config-tab-providers').count()) === 0, 'no online help in NEXUS AI');
  await t('ai-composer-input').fill('Plan a small website for a bakery');
  await t('ai-agents').click();
  await t('agents-goal').waitFor();
  ok((await t('agents-goal').inputValue()) === 'Plan a small website for a bakery', 'question handed to Nexus Workflow');

  // 8. Agent AI › Chat: a model of your services answers; the answer goes on to the Agent.
  await t('agentai-tab-chat').click();
  await t('agentai-model').waitFor();
  ok((await t('agentai-model').inputValue()) === chatModel.id, 'chat model chosen');
  const calls = (await state()).calls;
  await t('agentai-input').fill('Ciao');
  await t('agentai-send').click();
  // Word by word: part of the answer shows while the rest is still coming.
  await t('agentai-writing').waitFor({ timeout: 10000 });
  ok(await until(async () => {
    const w = await t('agentai-writing').innerText().catch(() => '');
    return w.includes('Ciao!') && !w.includes('chiave.');
  }, 5000, 'a part of the answer'), 'the words appear while they are written');
  await until(async () => (await t('agentai-answer').last().innerText().catch(() => '')).includes('collegato con la tua chiave'), 15000, 'chat answer');
  const answer = await t('agentai-answer').last().innerText();
  ok(!answer.includes('hidden reasoning') && !answer.includes('greets me'), 'the reasoning stays hidden');
  ok((await state()).calls === calls + 1, 'one call to the service');
  // Stop keeps what was written and closes the request to the service.
  await t('agentai-input').fill('Scrivi tanto');
  await t('agentai-send').click();
  await until(async () => (await t('agentai-writing').innerText().catch(() => '')).includes('parola3'), 10000, 'long answer started');
  await p.getByRole('button', { name: 'Stop', exact: true }).click();
  await until(async () => (await t('agentai-answer').last().innerText().catch(() => '')).includes('(stopped)'), 5000, 'stopped answer kept');
  ok(await until(async () => (await state()).streamStopped >= 1, 5000, 'request closed'), 'Stop also stops the service');
  ok((await t('agentai-chats').locator('li button').count()) >= 1, 'chat kept in the list');

  // 9. Agent AI › Agent: an app built, sent back by NEXUS (outside script) and by the reviewer, then shown.
  await t('agentai-tab-agent').click();
  await t('agentai-kind-app').click();
  await t('agentai-prompt').fill('A habit tracker with streaks');
  await t('agentai-build').click();
  await t('agentai-live').waitFor();
  await t('agentai-result').waitFor({ timeout: 30000 });
  await assert.rejects(rpc('agents_build_status', { id: 'nope' }), /not here/);
  n++;
  ok((await state()).builds >= 3, 'builder sent back twice');
  ok((await state()).reviews >= 2, 'reviewer checked it again');
  await p.locator('.aa-preview[data-loaded="true"]').waitFor({ timeout: 15000 });
  const frame = p.frameLocator('[data-testid="agentai-preview"]');
  // The stage is its own process: on a slow machine the first click can land while the
  // panel still moves in, so it is tried again until the app answers.
  ok(await until(async () => {
    await frame.getByRole('button', { name: 'Add habit' }).click({ timeout: 5000 }).catch(() => {});
    return frame.getByText('Read 10 pages').first().isVisible().catch(() => false);
  }, 20000, 'the app answers'), 'the built app works in the stage');
  ok(await p.evaluate(() => {
    const f = document.querySelector('[data-testid="agentai-preview"]');
    try { return !f.contentWindow.document; } catch { return true; }
  }), 'the stage cannot reach NEXUS');
  await t('agentai-save').click();
  await p.getByRole('button', { name: 'Show', exact: true }).waitFor();
  ok(true, 'saved as HTML');

  // 9b. Agent → GitHub: one commit, a pull request, only after the button; a 502 is tried again.
  const prsBefore = (await state()).prs.length;
  await t('agentai-gh').click();
  await t('agentai-gh-repo').waitFor();
  ok((await t('agentai-gh-repo').locator('option').count()) === 1, 'only repositories it can write to');
  ok((await t('agentai-gh-path').inputValue()) === 'agent-ai/a-habit-tracker-with-streaks/index.html', 'a clean folder name');
  ok((await state()).prs.length === prsBefore, 'nothing sent before the button');
  await fetch(FAKE + '/gh/_flaky');
  await t('agentai-gh-approve').click();
  await t('agentai-gh-done').waitFor({ timeout: 20000 });
  let g = await state();
  ok(g.prs.length === prsBefore + 1 && g.prs.at(-1).title === 'Agent AI: A habit tracker with streaks' && g.prs.at(-1).base === 'main', 'pull request opened');
  const sent = g.puts.filter((f) => f.branch === g.prs.at(-1).head);
  ok(sent.length === 2 && sent.some((f) => f.path.endsWith('/index.html') && f.content.includes('Add habit')) && sent.some((f) => f.path.endsWith('/README.md')), 'page and README in one commit');
  ok(g.failed >= 1, 'a 502 from GitHub was tried again');
  await p.keyboard.press('Escape');

  // 9c. Open from GitHub, change it, send it back to the same file.
  await p.locator('.ag-new').click();
  await t('agentai-gh-import').click();
  await t('agentai-gh-files').getByText('site/index.html').click();
  await t('agentai-result').waitFor();
  await p.locator('.aa-preview[data-loaded="true"]').waitFor({ timeout: 15000 });
  ok(await p.frameLocator('[data-testid="agentai-preview"]').getByText('Hello from the repository').isVisible(), 'the file from GitHub runs here');
  await t('agentai-gh').click();
  ok((await t('agentai-gh-path').inputValue()) === 'site/index.html', 'it goes back to the same file');
  await t('agentai-gh-approve').click();
  await t('agentai-gh-done').waitFor({ timeout: 20000 });
  g = await state();
  const back = g.puts.filter((f) => f.branch === g.prs.at(-1).head);
  ok(back.length === 1 && back[0].path === 'site/index.html', 'only that file is updated, no README');
  await p.keyboard.press('Escape');

  // 9d. A page longer than the model's limit: NEXUS asks for the rest and joins it.
  await p.locator('.ag-new').click();
  await t('agentai-kind-site').click();
  await t('agentai-prompt').fill('A long landing page in six parts');
  await t('agentai-build').click();
  await t('agentai-result').waitFor({ timeout: 30000 });
  await p.locator('.aa-preview[data-loaded="true"]').waitFor({ timeout: 15000 });
  ok((await state()).cuts >= 1, 'the first answer was cut');
  ok(await p.frameLocator('[data-testid="agentai-preview"]').getByText('The end of the long page').count() === 1, 'the whole page, joined');

  // 10. An error that shows only when it runs is sent back on its own and fixed.
  await p.locator('.ag-new').click();
  await t('agentai-prompt').fill('A broken counter app');
  const before = (await state()).builds;
  await t('agentai-build').click();
  await t('agentai-run-errors').waitFor({ timeout: 30000 });
  ok((await t('agentai-run-errors').innerText()).includes('nope') || (await t('agentai-run-errors').innerText()).includes('null'), 'runtime error caught');
  await t('agentai-live').waitFor({ timeout: 10000 });
  await t('agentai-result').waitFor({ timeout: 30000 });
  await p.waitForTimeout(3000);
  ok((await t('agentai-run-errors').count()) === 0, 'fixed version runs without errors');
  ok((await state()).builds >= before + 4, 'the fix went back to the builder');

  // 11. A 2D video: the scene contract is checked, it plays, and it becomes an MP4.
  await p.locator('.ag-new').click();
  await t('agentai-kind-video').click();
  await t('agentai-prompt').fill('A countdown intro 3, 2, 1');
  await t('agentai-seconds').selectOption('5');
  await t('agentai-build').click();
  await t('agentai-result').waitFor({ timeout: 30000 });
  await t('agentai-player').waitFor({ timeout: 10000 });
  ok((await t('agentai-player').innerText()).includes('640×360'), 'scene read from the video');
  const ready = await rpc('agents_video_ready');
  if (ready.ffmpeg) {
    await t('agentai-mp4').click();
    await t('agentai-video').waitFor({ timeout: 60000 });
    ok((await t('agentai-video').innerText()).includes('60 frames'), 'MP4 with every frame');
  } else console.log('(FFmpeg is not here: MP4 not tried)');
  await assert.rejects(rpc('agents_video_frames', { id: 'nope', start: 0, frames: [] }), /not here/);
  n++;

  // 8. Phone: everything fits.
  const phone = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const q = await phone.newPage();
  q.on('pageerror', (e) => errors.push(e.message));
  await q.goto(BASE + '/#agents');
  await q.getByTestId('agentai-tab-workflow').click();
  await q.getByTestId('agents-runs').waitFor();
  await q.getByTestId('agents-runs').locator('li button').first().click();
  await q.getByTestId('agents-live').waitFor();
  const over = await q.evaluate(() => {
    const m = document.querySelector('main');
    return m ? m.scrollWidth - m.clientWidth : 0;
  });
  ok(over <= 1, `no sideways scrolling on a phone (${over})`);
  await phone.close();

  // The broken app of step 10 fails on purpose inside the isolated stage; nothing else may.
  const real = errors.filter((e) => e !== "Cannot set properties of null (setting 'textContent')");
  if (real.length) console.log('PAGE ERRORS', JSON.stringify(real));
  assert.deepEqual(real, []);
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
