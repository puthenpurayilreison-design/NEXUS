// A line to measure: so many megabits down and up, however many share it, and so many milliseconds away. PORT, DOWN, UP, AWAY; GET /set?down=…&away=…&code=… changes it.
import http from 'http';
const v = { down: Number(process.env.DOWN ?? 160), up: Number(process.env.UP ?? 40), away: Number(process.env.AWAY ?? 14), code: 200, asked: 0 };
const free = { down: 0, up: 0 }, noise = Buffer.alloc(16384, 7);
/** Waits until these bytes have passed. */
const pass = (way, n) => { const t = performance.now(); free[way] = Math.max(free[way], t) + (n * 8) / (v[way] * 1000); return new Promise((r) => setTimeout(r, free[way] - t)); };
http.createServer(async (q, r) => {
  const u = new URL(q.url, 'http://x');
  if (u.pathname === '/set') { for (const [k, x] of u.searchParams) v[k] = Number(x); r.end(JSON.stringify(v)); return; }
  v.asked += 1; r.setHeader('cf-ray', '9f1a2b3c4d5e6f70-MXP'); r.setHeader('server-timing', 'cfRequestDuration;dur=1.0');
  if (v.code !== 200) { r.statusCode = v.code; r.end(); return; }
  if (u.pathname === '/__down') {
    let left = Number(u.searchParams.get('bytes')); r.setHeader('content-length', left);
    if (!left) { setTimeout(() => r.end(), v.away); return; }
    let gone = false; r.on('close', () => { gone = true; });
    while (left > 0 && !gone) { const n = Math.min(left, noise.length); await pass('down', n); if (!r.write(noise.subarray(0, n))) await new Promise((ok) => { r.once('drain', ok); r.once('close', ok); }); left -= n; }
    r.end(); return;
  }
  if (u.pathname === '/__up') { try { for await (const c of q) await pass('up', c.length); r.end('ok'); } catch { /* it stopped sending */ } return; }
  r.statusCode = 404; r.end();
}).listen(Number(process.env.PORT ?? 4193), '127.0.0.1');
