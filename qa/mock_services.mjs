// Loopback-only provider fixtures: exercise the real host, without accounts or external traffic.
import http from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
const files = new Map(), stored = new Map();
let shaken = 0;
const fixtureKey = 'Basic ' + Buffer.from(':fixture-pixel-key').toString('base64');
const server = http.createServer(async (req, res) => {
  const send = (code, data) => {
    res.writeHead(code, { 'content-type': 'application/json' });
    res.end(data === undefined ? '' : JSON.stringify(data));
  };
  const path = new URL(req.url, 'http://localhost').pathname;
  if (path === '/ollama/api/tags') return send(200, { models: [{ name: 'nomic-embed-text' }, { name: 'qwen3.5:9b' }] });
  if (path === '/ollama/api/chat') {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const prompt = JSON.parse(raw);
    if (prompt.messages[0].content.includes('type designer')) {
      // Poster Studio's typography studio: a neon style, as a model would answer.
      gh.styles = (gh.styles || 0) + 1;
      return send(200, { message: { content: JSON.stringify({ font: 'Monoton', weight: 400, case: 'upper', letter_spacing: 0.1, fill: { type: 'solid', colors: ['#fff0fb'] }, effect: 'neon', effect_color: '#ff2d95', background: { type: 'linear', colors: ['#0b0520', '#1d0b3a'] }, why: 'Thin tubes of light on a night sky.' }) } });
    }
    const input = JSON.parse(prompt.messages[1].content),
      original = input.text;
    const text = original.startsWith('Wrong number')
      ? 'Wrong number 24'
      : original.replace(/^It is important to note that |^È importante sottolineare che /, '');
    if (prompt.model !== 'qwen3.5:9b') return send(404, { error: 'model not found' });
    return send(200, {
      message: { content: JSON.stringify({ text, changes: [{ before: original, after: text, reason: 'Filler phrase' }] }) },
    });
  }
  if (path.startsWith('/openai/')) return openai(req, res, path, send);
  // The page on the web, and what it says it understands (share/index.html).
  if (path === '/share/') {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<title>NEXUS</title><meta name="nexus-receiver" content="2" />');
    return;
  }
  // What was sent to Litterbox, to be looked at.
  if (path.startsWith('/stored/')) {
    const f = stored.get(path.slice(8));
    if (!f) return send(404);
    res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': f.data.length, 'x-sent-as': encodeURIComponent(f.name) });
    res.end(f.data);
    return;
  }
  if (path === '/missing/') return send(404);
  if (path === '/litter' && req.method === 'POST') {
    const parts = [];
    let length = 0;
    for await (const chunk of req) {
      parts.push(chunk);
      length += chunk.length;
      // A line that breaks in the middle, twice, and then holds.
      if (length > 20000 && parts[0].includes('traballa') && (shaken += 1) <= 2) return req.socket.destroy();
    }
    const body = Buffer.concat(parts), head = body.toString('latin1', 0, 2048);
    if (!length || !['fileupload', 'name="time"', 'name="fileToUpload"'].every((s) => head.includes(s))) return send(400);
    if (head.includes('offline.txt')) return send(503);
    const at = body.indexOf('\r\n\r\n', body.indexOf('name="fileToUpload"')) + 4, name = Buffer.from(/name="fileToUpload"; filename="([^"]*)"/.exec(head)?.[1] ?? 'file', 'latin1').toString('utf8');
    const id = `${randomUUID().slice(0, 6)}.${name.split('.').pop()}`;
    stored.set(id, { name, data: body.subarray(at, body.lastIndexOf('\r\n--')) });
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end(head.includes('broken.txt') ? 'not a URL' : `https://litter.catbox.moe/${id}`);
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
  if (path === '/_stats') return send(200, gh);
  send(404);
});

// ── An OpenAI-compatible service and GitHub, for NEXUS Agents ──
const body = async (req) => {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  return raw ? JSON.parse(raw) : {};
};
const gh = { calls: 0 };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** How many "- " lines follow DONE WHEN, so the review has one entry per criterion. */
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
  if (b.model === 'nvidia/nemotron-3-ultra')
    // As NVIDIA answers for a model it has taken out of service.
    return send(400, { status: 400, title: 'Bad Request', detail: "Function id '948fe171': DEGRADED function cannot be invoked" });
  if (b.stream) {
    // NEXUS AI chat with one of your AIs: an answer streamed as Server-Sent Events, word by word.
    gh.chats = (gh.chats || 0) + 1;
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: 'The person greets me.' } }] })}\n\n`);
    for (const w of ['Ciao! ', 'Sono ', 'il ', 'servizio ', 'finto, ', 'collegato ', 'con ', 'la ', 'tua ', 'chiave.']) {
      await wait(60);
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: w } }] })}\n\n`);
    }
    res.write(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 120, completion_tokens: 10 } })}\n\n`);
    res.end('data: [DONE]\n\n');
    return;
  }
  // Humanizer with one of your AIs: the edit comes back in a code fence, as many models send it.
  const original = JSON.parse(b.messages[1].content).text;
  gh.humanized = (gh.humanized || 0) + 1;
  const text = original.replace(/^It is important to note that /, '');
  return send(200, { choices: [{ message: { role: 'assistant', content: '```json\n' + JSON.stringify({ text, changes: [] }) + '\n```' } }] });
}

server.listen(Number(process.env.MOCK_PORT ?? 8897), '127.0.0.1');
