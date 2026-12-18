// Loopback-only provider fixtures: exercise the real host, without accounts or external traffic.
import http from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
const aliases = new Map();
const active = () => [...aliases.values()].filter((a) => a.active).length;
const limit = 1;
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
  if (req.headers.authorization === 'Bearer simulate-outage') return send(503);
  if (req.headers.authorization !== 'Bearer fixture-addy-key') return send(401);
  if (req.headers['x-requested-with'] !== 'XMLHttpRequest') return send(400);
  let text = '';
  for await (const chunk of req) text += chunk;
  let body;
  try {
    body = JSON.parse(text || '{}');
  } catch {
    return send(400);
  }
  const id = path.split('/').at(-1);
  if (path === '/account-details')
    return send(200, {
      data: {
        username: 'Demo',
        subscription: 'test',
        active_shared_domain_alias_count: active(),
        active_shared_domain_alias_limit: limit,
        bandwidth: 8700,
        bandwidth_limit: 950000,
        webhook_secret: 'must-not-return',
      },
    });
  if (path === '/domain-options')
    return send(200, { data: ['example.test'], defaultAliasDomain: 'example.test', defaultAliasFormat: 'uuid' });
  if (path === '/aliases' && req.method === 'GET')
    return send(200, { data: [...aliases.values()].reverse(), links: { next: null } });
  if (path === '/aliases' && req.method === 'POST') {
    if (active() >= limit) return send(403);
    if (body.domain !== 'example.test') return send(422);
    const id = randomUUID();
    const row = {
      id,
      email: `shop.${id.slice(0, 4)}@example.test`,
      description: body.description,
      active: true,
      emails_forwarded: 0,
      emails_blocked: 0,
      created_at: new Date().toISOString(),
    };
    aliases.set(id, row);
    return send(201, { data: row });
  }
  if (path === '/active-aliases' && req.method === 'POST' && aliases.has(body.id)) {
    aliases.get(body.id).active = true;
    return send(200, { data: aliases.get(body.id) });
  }
  if (aliases.has(id)) {
    if (path.startsWith('/active-aliases/') && req.method === 'DELETE') {
      aliases.get(id).active = false;
      return send(204);
    }
    if (path.startsWith('/aliases/') && req.method === 'DELETE') {
      aliases.delete(id);
      return send(204);
    }
    if (path.startsWith('/aliases/') && req.method === 'PATCH') {
      aliases.get(id).description = body.description;
      return send(200, { data: aliases.get(id) });
    }
  }
  send(404);
});
server.listen(Number(process.env.MOCK_PORT ?? 8897), '127.0.0.1');
