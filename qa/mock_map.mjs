// Stand-ins for what NEXUS Security asks outside: OpenStreetMap (an address, pieces of map) and a small web site with rules.
import http from 'http';
import zlib from 'zlib';
export const seen = { address: 0, tiles: 0, agent: '', pages: [] };
const png = (() => { const w = 256, row = Buffer.alloc(1 + w * 3); for (let i = 0; i < w; i++) row.set([225, 232 - (i % 32 === 0 ? 40 : 0), 214], 1 + i * 3); const raw = zlib.deflateSync(Buffer.concat(Array(w).fill(row))); const part = (n, d) => { const b = Buffer.concat([Buffer.from(n), d]), l = Buffer.alloc(4), c = Buffer.alloc(4); l.writeUInt32BE(d.length); c.writeUInt32BE(zlib.crc32(b)); return Buffer.concat([l, b, c]); }; const h = Buffer.alloc(13); h.writeUInt32BE(w); h.writeUInt32BE(w, 4); h[8] = 8; h[9] = 2; return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), part('IHDR', h), part('IDAT', raw), part('IEND', Buffer.alloc(0))]); })();
export const SITE = `<!doctype html><html lang="it"><head><meta charset="utf-8"><title>Forno Rossi, pane dal 1962</title><meta name="description" content="Pane a lievitazione naturale, ogni mattina."><meta name="author" content="Forno Rossi"><meta name="generator" content="WordPress 6.8"><link rel="canonical" href="https://example.org/"><meta property="og:title" content="Forno Rossi"><meta property="og:type" content="website"><script src="https://www.googletagmanager.com/gtag/js?id=G-1"></script><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter"><script type="application/ld+json">{"@context":"https://schema.org","@type":"Bakery","name":"Forno Rossi"}</script></head><body><h1>Pane dal 1962</h1><p>Ogni mattina alle cinque accendiamo il forno.</p><a href="/pane.html">Il pane</a> <a href="https://it.wikipedia.org/wiki/Pane">Storia del pane</a><img src="/pane.jpg" alt="Pagnotta"><p>Scrivici a info@example.org o chiama 0544 123456.</p><img src=x onerror="document.title='run'"></body></html>`;
export async function start(map = 4196, site = 4197) {
  const a = http.createServer((q, r) => {
    const u = new URL(q.url, 'http://x');
    if (u.pathname === '/seen') { r.writeHead(200, { 'content-type': 'application/json' }); return r.end(JSON.stringify(seen)); }
    seen.agent = q.headers['user-agent'] ?? '';
    if (u.pathname === '/reverse') { seen.address += 1; r.writeHead(200, { 'content-type': 'application/json' }); return r.end(JSON.stringify({ display_name: 'Via Inventata 12, Rimini, Italia', address: { road: 'Via Inventata', house_number: '12', city: 'Rimini', state: 'Emilia-Romagna', country: 'Italia' } })); }
    seen.tiles += 1; r.writeHead(200, { 'content-type': 'image/png' }); return r.end(png);
  });
  const b = http.createServer((q, r) => {
    seen.pages.push(q.url);
    const say = (s, h, t = '') => { r.writeHead(s, { 'x-content-type-options': 'nosniff', ...h }); r.end(t); };
    if (q.url === '/robots.txt') return say(200, { 'content-type': 'text/plain' }, 'User-agent: *\nDisallow: /private/\n');
    if (q.url === '/old') return say(301, { location: '/' });
    if (q.url === '/members') return say(401, { 'www-authenticate': 'Basic' });
    if (q.url === '/') return say(200, { 'content-type': 'text/html; charset=utf-8', 'set-cookie': 'visit=1; Max-Age=3600; HttpOnly' }, SITE);
    if (q.url === '/slow') return setTimeout(() => say(200, { 'content-type': 'text/html' }, SITE), 9000);
    return say(404, { 'content-type': 'text/html' }, 'no');
  });
  await Promise.all([[a, map], [b, site]].map(([s, p]) => new Promise((ok) => s.listen(p, '127.0.0.1', ok))));
  return { stop: () => { a.close(); b.close(); } };
}
if (import.meta.url === `file://${process.argv[1]}`) await start();
