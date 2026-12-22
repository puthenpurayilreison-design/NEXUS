// A stand-in for TMDB with invented films, for tests: search, details, pictures, and the ways it can fail.
import http from 'http';
import zlib from 'zlib';
const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b) => { let c = ~0; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; };
const chunk = (t, d) => { const o = Buffer.alloc(12 + d.length); o.writeUInt32BE(d.length); o.write(t, 4); d.copy(o, 8); o.writeUInt32BE(crc(o.subarray(4, 8 + d.length)), 8 + d.length); return o; };
/** A picture from a colour for each point. */
export function png(w, h, at) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set(at(x / w, y / h).map((v) => Math.max(0, Math.min(255, v | 0))), y * (w * 3 + 1) + 1 + x * 3);
  const head = Buffer.alloc(13); head.writeUInt32BE(w); head.writeUInt32BE(h, 4); head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const scene = (x, y) => { const d = Math.hypot(x - 0.68, (y - 0.42) * 0.8), s = Math.exp(-d * 7) * 230, hill = y > 0.66 + 0.07 * Math.sin(x * 9) ? 0.35 : 1; return [(60 + s + y * 90) * hill, (38 + s * 0.72 + y * 30) * hill, (92 + s * 0.4 - y * 40) * hill]; };
const FILMS = [
  { id: 11, title: 'The Last Lighthouse', original_title: 'The Last Lighthouse', release_date: `${new Date().getFullYear() + 1}-05-14`, overview: 'A keeper finds a light that answers.', poster_path: '/poster11.png', backdrop_path: '/back11.png' },
  { id: 12, title: 'The Last Lighthouse', original_title: 'Il Faro', release_date: '1974-03-02', overview: 'The first film with this name.', poster_path: null, backdrop_path: null },
  { id: 13, title: 'Lighthouse Untitled', original_title: 'Lighthouse Untitled', release_date: '', overview: '', poster_path: '/broken.png', backdrop_path: null },
];
export const KEY = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
export const seen = { calls: 0, keys: new Set() };
export function start(port = 4199) {
  const server = http.createServer((q, r) => {
    const u = new URL(q.url, 'http://x');
    const send = (s, d) => { r.writeHead(s, { 'content-type': 'application/json', ...(s === 429 ? { 'retry-after': '7' } : {}) }); r.end(JSON.stringify(d)); };
    if (u.pathname.startsWith('/img/')) {
      if (u.pathname.includes('broken')) return r.writeHead(404).end();
      r.writeHead(200, { 'content-type': 'image/png' });
      return r.end(u.pathname.includes('poster') ? png(300, 450, scene) : png(960, 540, scene));
    }
    seen.calls++;
    const key = u.searchParams.get('api_key') ?? (q.headers.authorization ?? '').replace('Bearer ', '');
    seen.keys.add(key);
    if (key !== KEY) return send(401, {});
    const path = u.pathname.replace('/3', '');
    if (path === '/configuration') return send(200, {});
    if (path === '/movie/upcoming') return send(200, { results: FILMS });
    if (path === '/search/movie') {
      const w = u.searchParams.get('query').toLowerCase();
      if (w === 'too many') return send(429, {});
      if (w === 'broken') return r.writeHead(200).end('<html>');
      const f = FILMS.filter((x) => x.title.toLowerCase().includes(w));
      return send(200, { results: f, total_results: f.length });
    }
    const f = FILMS.find((x) => path === `/movie/${x.id}`);
    return f ? send(200, { ...f, runtime: 118, credits: { crew: [{ job: 'Director', name: 'Ada Marsh' }], cast: [{ name: 'Leo Winter' }, { name: 'Nora Fen' }] } }) : send(404, {});
  });
  return new Promise((ok) => server.listen(port, '127.0.0.1', () => ok(server)));
}
if (process.argv[1]?.endsWith('mock_tmdb.mjs')) await start(), console.log('TMDB stand-in on 4199');
