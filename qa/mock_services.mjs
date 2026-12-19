// Loopback-only provider fixtures: exercise the real host, without accounts or external traffic.
import http from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
const files = new Map();
const fixtureKey = 'Basic ' + Buffer.from(':fixture-pixel-key').toString('base64');
const server = http.createServer(async (req, res) => {
  const send = (code, data) => {
    res.writeHead(code, { 'content-type': 'application/json' });
    res.end(data === undefined ? '' : JSON.stringify(data));
  };
  const path = new URL(req.url, 'http://localhost').pathname;
  if (path === '/ollama/api/chat') {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const prompt = JSON.parse(raw),
      input = JSON.parse(prompt.messages[1].content),
      original = input.text;
    const text = original.startsWith('Wrong number')
      ? 'Wrong number 24'
      : original.replace(/^It is important to note that |^È importante sottolineare che /, '');
    return send(200, {
      message: { content: JSON.stringify({ text, changes: [{ before: original, after: text, reason: 'Filler phrase' }] }) },
    });
  }
  if (path.startsWith('/openai/')) return openai(req, res, path, send);
  if (path.startsWith('/gh/')) return github(req, res, path, send);
  if (path === '/share/') {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<title>NEXUS</title>');
    return;
  }
  if (path === '/missing/') return send(404);
  if (path === '/litter' && req.method === 'POST') {
    let head = '',
      length = 0;
    for await (const chunk of req) {
      length += chunk.length;
      if (head.length < 2048) head += chunk.toString('latin1', 0, 2048 - head.length);
    }
    if (!length || !['fileupload', 'name="time"', 'name="fileToUpload"'].every((s) => head.includes(s))) return send(400);
    if (head.includes('offline.txt')) return send(503);
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end(head.includes('broken.txt') ? 'not a URL' : 'https://files.catbox.moe/test123.txt');
    return;
  }
  if (path.startsWith('/pixel/')) {
    if (req.headers.authorization !== fixtureKey) return send(401);
    if (path === '/pixel/user')
      return send(200, { username: 'Demo', can_upload: true, subscription: { file_size_limit: 5000000000 } });
    if (!path.startsWith('/pixel/file/')) return send(404);
    if (req.method === 'PUT') {
      const hash = createHash('sha256');
      let size = 0;
      try {
        for await (const chunk of req) {
          hash.update(chunk);
          size += chunk.length;
          if (path.includes('slow')) await new Promise((resolve) => setTimeout(resolve, 35));
        }
      } catch {
        return;
      }
      const id = randomUUID().replaceAll('-', '').slice(0, 8),
        info = { id, size, hash_sha256: hash.digest('hex'), delete_after_date: '0001-01-01T00:00:00Z' };
      files.set(id, info);
      return send(201, info);
    }
    const id = path.split('/').at(-1);
    if (req.method === 'DELETE') return files.delete(id) ? send(200, { success: true }) : send(404);
    return files.has(id) ? send(200, files.get(id)) : send(404);
  }
  if (path === '/health') return send(200, { ok: true });
  send(404);
});

// ── An OpenAI-compatible service and GitHub, for NEXUS Agents ──
const body = async (req) => {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  return raw ? JSON.parse(raw) : {};
};
const gh = { issues: [{ number: 7, title: 'Greeting is missing', html_url: 'https://github.com/demo/hello/issues/7', labels: [{ name: 'good first issue' }] }], prs: [], puts: [], refs: [], calls: 0 };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** How many "- " lines follow DONE WHEN, so the review has one entry per criterion. */
const criteria = (text) => {
  const at = text.indexOf('DONE WHEN');
  if (at < 0) return 1;
  const lines = text.slice(at).split('\n').slice(1);
  let n = 0;
  for (const l of lines) {
    if (l.startsWith('- ')) n++;
    else break;
  }
  return Math.max(1, n);
};
async function openai(req, res, path, send) {
  if (req.headers.authorization !== 'Bearer fixture-openai-key') return send(401, { error: { message: 'Invalid key' } });
  if (path === '/openai/v1/models')
    return send(200, { data: [
      { id: 'nvidia/nemotron-3-ultra', owned_by: 'nvidia', context_length: 262144 },
      { id: 'moonshotai/kimi-k3.1-pro', owned_by: 'moonshotai', context_length: 131072 },
      { id: 'qwen/qwen3.5-coder', owned_by: 'qwen' },
    ] });
  if (path !== '/openai/v1/chat/completions') return send(404);
  const b = await body(req);
  gh.calls++;
  const system = b.messages[0].content, user = b.messages[1].content;
  const goal = (user.match(/GOAL:\n([^\n]*)/) || [])[1] || '';
  const say = (o) => send(200, { choices: [{ message: { role: 'assistant', content: typeof o === 'string' ? o : JSON.stringify(o) } }], usage: { prompt_tokens: 420, completion_tokens: 160 } });
  if (b.stream) {
    // NEXUS AI chat: an answer streamed as Server-Sent Events, word by word.
    gh.chats = (gh.chats || 0) + 1;
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    // Agent AI › Chat: slower, so the test sees the words arrive; "Scrivi tanto" goes on until Stop.
    const agentChat = system.includes('You are Agent AI chat');
    const long = agentChat && String(b.messages.filter((m) => m.role === 'user').at(-1)?.content).includes('Scrivi tanto');
    const words = long ? Array.from({ length: 200 }, (_, i) => `parola${i} `) : ['Ciao! ', 'Sono ', 'il ', 'servizio ', 'finto, ', 'collegato ', 'con ', 'la ', 'tua ', 'chiave.'];
    let closed = false;
    res.on('close', () => { closed = true; if (long) gh.streamStopped = (gh.streamStopped || 0) + 1; });
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: 'The person greets me.' } }] })}\n\n`);
    if (agentChat) res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: '<think>hidden reasoning</think>' } }] })}\n\n`);
    for (const w of words) {
      await wait(agentChat ? 150 : 60);
      if (closed) return;
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: w } }] })}\n\n`);
    }
    res.write(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 120, completion_tokens: 10 } })}\n\n`);
    res.end('data: [DONE]\n\n');
    return;
  }
  // Agent AI › Chat: a plain answer.
  if (system.includes('You are Agent AI chat')) return say('Ciao! Sono il servizio finto, collegato con la tua chiave.');
  // Agent AI › Agent: the builder makes a page; NEXUS and the reviewer send it back once each.
  const all = b.messages.map((m) => m.content).join('\n');
  const last = b.messages[b.messages.length - 1].content;
  if (system.includes('You are the NEXUS builder')) {
    gh.builds = (gh.builds || 0) + 1;
    await wait(120);
    // A long page: the first answer stops at the length limit, the rest comes after asking.
    if (all.includes('A long landing page')) {
      const page = '<!DOCTYPE html><html><head><title>Long</title><style>body{margin:0;font-family:-apple-system,sans-serif}section{padding:40px}button:focus-visible{outline:2px solid #0a84ff}</style></head><body>' + Array.from({ length: 6 }, (_, i) => `<section><h2>Part ${i + 1}</h2><p>Real words for part ${i + 1} of the long landing page, so the file is long enough.</p></section>`).join('') + '<footer><p>The end of the long page</p></footer></body></html>';
      if (last.includes('Your answer was cut off')) return say(page.slice(page.indexOf('<section><h2>Part 4')));
      gh.cuts = (gh.cuts || 0) + 1;
      return send(200, { choices: [{ message: { role: 'assistant', content: '```html\n' + page.slice(0, page.indexOf('<section><h2>Part 4')) }, finish_reason: 'length' }], usage: { prompt_tokens: 420, completion_tokens: 16000 } });
    }
    if (system.includes('motion designer')) {
      const random = last.includes('NEXUS checked the file') ? 'nexus.random(7)()' : 'Math.random()';
      return say('Here is the video.\n```html\n<!DOCTYPE html><html><head><title>Intro</title></head><body><canvas id="stage" width="640" height="360"></canvas><script>\nconst r = ' + random + ';\nwindow.NEXUS_SCENE = { width: 640, height: 360, fps: 30, duration: 2, draw(ctx, t) {\n  ctx.fillStyle = "#0a0f1e"; ctx.fillRect(0, 0, 640, 360);\n  const p = nexus.spring(nexus.progress(t, 0, 1));\n  ctx.globalAlpha = p; ctx.fillStyle = "#fff"; ctx.font = "700 72px -apple-system, sans-serif";\n  ctx.fillText(String(3 - Math.min(2, Math.floor(t * 1.5))), 290, 205); ctx.globalAlpha = 1;\n} };\n</script><p>An intro that counts down from three with a spring, on a dark blue background, for the test of NEXUS.</p></body></html>\n```');
    }
    const broken = all.includes('broken') && !last.includes('WHEN IT RAN');
    const cdn = !last.includes('NEXUS checked the file') && !last.includes('reviewer') && !last.includes('WHEN IT RAN') && !last.includes('THE CURRENT FILE');
    const focus = last.includes('reviewer') || last.includes('THE CURRENT FILE') || last.includes('WHEN IT RAN') ? 'button:focus-visible{outline:2px solid #0a84ff}' : '';
    const page = '<!DOCTYPE html><html><head><title>Habits</title>' + (cdn ? '<script src="https://cdn.example.com/react.js"></script>' : '') + '<style>body{margin:0;font-family:-apple-system,BlinkMacSystemFont,sans-serif}main{padding:32px}' + focus + '</style></head><body><main><h1>Habits</h1><button id="add">Add habit</button><ul id="list"></ul><p>Track what you do every day, keep your streak and see the week at a glance.</p></main><script>\n' + (broken ? 'document.getElementById("nope").textContent = "x";\n' : '') + 'document.getElementById("add").addEventListener("click", () => { const li = document.createElement("li"); li.textContent = "Read 10 pages"; document.getElementById("list").append(li); });\n</script></body></html>';
    return say('```html\n' + page + '\n```');
  }
  if (system.includes('NEXUS design reviewer')) {
    gh.reviews = (gh.reviews || 0) + 1;
    if (!user.includes('motion designer') && !/focus-visible/.test(user) && !user.includes('NEXUS_SCENE'))
      return say({ verdict: 'fix', problems: ['Keyboard focus is invisible: add a :focus-visible ring to the buttons.'], good: ['Clean layout'] });
    return say({ verdict: 'pass', problems: [], good: ['Clean layout', 'Works offline'] });
  }
  if (goal.includes('slow')) {
    // Never answers in time: only Stop ends this run.
    await wait(25000);
    return say({});
  }
  await wait(goal.includes('impossible') ? 40 : 260);
  if (system.includes('You are the planner')) {
    if (goal.includes('impossible'))
      return say({ steps: [{ id: 's1', title: 'Prove it', role: 'researcher', depends_on: [], instructions: 'Prove 1 = 2.', done_when: ['A valid proof'], files: [] }, { id: 's2', title: 'Write it up', role: 'researcher', depends_on: ['s1'], instructions: 'Summarise.', done_when: ['Summary'], files: [] }] });
    return say(`<think>planning</think>${JSON.stringify({ steps: [
      { id: 's1', title: 'Read the README', role: 'researcher', depends_on: [], instructions: 'Say what the project does.', done_when: ['States the purpose in one sentence'], files: ['README.md'] },
      { id: 's2', title: 'List the languages', role: 'researcher', depends_on: [], instructions: 'Name the languages used.', done_when: ['Names every language in the file list'], files: [] },
      { id: 's3', title: 'Add a greeting file', role: 'coder', depends_on: ['s1'], instructions: 'Create hello.txt with a greeting.', done_when: ['hello.txt says hello world'], files: [] },
    ] })}`);
  }
  if (system.includes('strict senior reviewer')) {
    const n = criteria(user);
    const fail = goal.includes('impossible') || (user.includes('STEP s3') && !/File hello\.txt:\n```\nhello world/.test(user));
    if (fail) return say({ verdict: 'fix', criteria: Array.from({ length: n }, () => ({ criterion: 'c', met: false, why: 'Not shown in the output.' })), problems: [goal.includes('impossible') ? '1 = 2 has no valid proof.' : 'hello.txt must say hello world.'] });
    return say({ verdict: 'pass', criteria: Array.from({ length: n }, () => ({ criterion: 'c', met: true, why: 'Shown in the output.' })), problems: [] });
  }
  if (system.includes('final answer'))
    return say({ answer: goal.includes('impossible') ? 'The proof did not pass the checks, so there is no answer.' : '## Done\n\nThe project greets people. I added **hello.txt**.\n\n```nexus-stat\n{"items": [{"value": 3, "label": "Steps passed"}]}\n```' });
  if (system.includes('software engineer'))
    return say({ result: 'Created hello.txt.', files: [{ path: 'hello.txt', content: user.includes('THE REVIEW FOUND') ? 'hello world\n' : 'hi\n' }], need_files: [] });
  if (user.includes('STEP s2')) return say({ result: 'Markdown only.', need_files: [] });
  return say({ result: user.includes('A tiny project that greets') ? 'A tiny project that greets people.' : 'Unknown: the README was not given.', need_files: [] });
}
async function github(req, res, path, send) {
  const p = path.slice(3);
  if (p === '/_state') return send(200, gh);
  // The next N tree saves answer 502 once each: NEXUS must try again by itself.
  if (p === '/_flaky') { gh.flaky = 1; return send(200, { ok: true }); }
  if (req.headers.authorization !== 'Bearer github_pat_fixture_0123456789abcdef') return send(401, { message: 'Bad credentials' });
  const R = '/repos/demo/hello';
  if (p === '/user') return send(200, { login: 'demo', name: 'Demo Person', avatar_url: '' });
  if (p === '/user/repos') return send(200, [
    { full_name: 'demo/hello', private: true, description: 'A tiny project that greets.', default_branch: 'main', pushed_at: '2026-12-01T10:00:00Z', language: 'Markdown', stargazers_count: 3, permissions: { push: true } },
    { full_name: 'demo/notes', private: false, description: null, default_branch: 'main', pushed_at: '2026-11-01T10:00:00Z', language: null, stargazers_count: 0, permissions: { push: false } },
  ]);
  if (p === R) return send(200, { full_name: 'demo/hello', default_branch: 'main', description: 'A tiny project that greets.' });
  if (p === R + '/branches') return send(200, [{ name: 'main' }, { name: 'dev' }]);
  if (p.startsWith(R + '/git/trees/')) return send(200, { tree: [{ path: 'README.md', type: 'blob', size: 40 }, { path: 'docs', type: 'tree' }, { path: 'docs/guide.md', type: 'blob', size: 12 }, { path: 'site/index.html', type: 'blob', size: 420 }] });
  if (p.startsWith(R + '/contents/site/index.html')) return send(200, { type: 'file', size: 420, sha: 'site-sha', content: Buffer.from('<!DOCTYPE html><html><head><title>Hello site</title></head><body><main><h1>Hello from the repository</h1><p>A small page that lives on GitHub and comes into the Agent to be changed and sent back as a pull request.</p></main></body></html>').toString('base64') });
  // One commit with every file (Git data API).
  if (p === R + '/git/commits/base123') return send(200, { sha: 'base123', tree: { sha: 'tree-base' } });
  if (p === R + '/git/trees' && req.method === 'POST') {
    if (gh.flaky > 0) { gh.flaky--; gh.failed = (gh.failed || 0) + 1; return send(502, { message: 'Server Error' }); }
    const b = await body(req);
    gh.trees = gh.trees || {};
    const sha = 'tree' + Object.keys(gh.trees).length;
    gh.trees[sha] = b.tree;
    return send(201, { sha });
  }
  if (p === R + '/git/commits' && req.method === 'POST') {
    const b = await body(req);
    gh.commits = gh.commits || {};
    const sha = 'commit' + Object.keys(gh.commits).length;
    gh.commits[sha] = b.tree;
    return send(201, { sha });
  }
  if (p === R + '/contents/README.md') return send(200, { type: 'file', size: 40, sha: 'readme-sha', content: Buffer.from('# Hello\nA tiny project that greets.\n').toString('base64') });
  if (p === R + '/contents/docs/guide.md') return send(200, { type: 'file', size: 12, sha: 'guide-sha', content: Buffer.from('Read me.\n').toString('base64') });
  if (p.startsWith(R + '/contents/')) return send(404, { message: 'Not Found' });
  if (p === R + '/git/ref/heads/main') return send(200, { object: { sha: 'base123' } });
  if (p === R + '/git/refs' && req.method === 'POST') {
    const b = await body(req);
    gh.refs.push(b.ref);
    // What a branch holds: every file of the commit it points to.
    for (const f of (gh.trees || {})[(gh.commits || {})[b.sha]] || []) gh.puts.push({ path: f.path, branch: b.ref.replace('refs/heads/', ''), content: f.content });
    gh.commitsMade = (gh.commitsMade || 0) + 1;
    return send(201, { ref: 'ok' });
  }
  if (p === R + '/pulls' && req.method === 'POST') {
    gh.prs.push(await body(req));
    return send(201, { html_url: `https://github.com/demo/hello/pull/${gh.prs.length}` });
  }
  if (p === R + '/issues') {
    if (req.method === 'POST') {
      const b = await body(req);
      const number = 8 + gh.issues.length;
      gh.issues.unshift({ number, title: b.title, body: b.body, html_url: `https://github.com/demo/hello/issues/${number}`, labels: [] });
      return send(201, { html_url: gh.issues[0].html_url });
    }
    return send(200, gh.issues);
  }
  return send(404, { message: 'Not Found' });
}

server.listen(Number(process.env.MOCK_PORT ?? 8897), '127.0.0.1');
