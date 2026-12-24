// A provider of television for the tests, on this computer (127.0.0.1:4195): a live HLS channel with two pictures of the same name as a
// real one, one that sends a raw MPEG-TS, one with MPEG-2 and AC-3, one that breaks off after a few seconds, one that is not there; an M3U
// list and a programme guide. The films are made by FFmpeg at the start.
import http from 'http'; import fs from 'fs'; import os from 'os'; import path from 'path'; import { execFileSync, spawn } from 'child_process';
export const TV = 'http://127.0.0.1:4195';
const type = { '.m3u8': 'application/vnd.apple.mpegurl', '.ts': 'video/mp2t', '.m3u': 'audio/x-mpegurl', '.xml': 'application/xml' };
export async function start() {
  const box = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-tv-')), at = (n) => path.join(box, n), kids = new Set();
  const ff = (...a) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...a]);
  // Sixty seconds that repeat: a wall clock would need a real broadcast.
  ff('-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=25:d=40', '-f', 'lavfi', '-i', 'sine=f=440:d=40', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-g', '25', '-c:a', 'aac', '-f', 'hls', '-hls_time', '1', '-hls_list_size', '0', '-hls_segment_filename', at('uno%03d.ts'), at('uno-all.m3u8'));
  ff('-f', 'lavfi', '-i', 'testsrc=s=640x360:r=25:d=40', '-f', 'lavfi', '-i', 'sine=f=600:d=40', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-g', '25', '-c:a', 'aac', '-f', 'mpegts', at('due.ts'));
  ff('-f', 'lavfi', '-i', 'smptebars=s=720x576:r=25:d=20', '-f', 'lavfi', '-i', 'sine=f=300:d=20', '-c:v', 'mpeg2video', '-b:v', '2M', '-c:a', 'ac3', '-f', 'mpegts', at('tre.ts'));
  const begun = Date.now(), asked = [];
  const iso = (min) => new Date(Date.now() + min * 60e3).toISOString().replace(/[-:]/g, '').replace('T', '').slice(0, 14) + ' +0000';
  const srv = http.createServer((q, r) => {
    const p = new URL(q.url, TV).pathname; asked.push(p);
    const say = (code, body, t) => { r.writeHead(code, { 'content-type': t ?? 'text/plain' }); r.end(body); };
    if (p === '/lista.m3u') return say(200, `#EXTM3U url-tvg="${TV}/guida.xml"\n#EXTINF:-1 tvg-id="uno.it" group-title="Generale" tvg-country="IT",Canale Uno\n${TV}/uno.m3u8\n#EXTINF:-1 tvg-id="due.it" group-title="Sport" tvg-country="IT",Canale Due\n${TV}/due\n#EXTINF:-1 group-title="Film" tvg-country="IT",Canale Tre\n${TV}/tre\n#EXTINF:-1 group-title="Film",Canale Rotto\n${TV}/rotto\n#EXTINF:-1 group-title="Film",Canale Spento\n${TV}/spento.m3u8\n`, type['.m3u']);
    if (p === '/guida.xml') return say(200, `<?xml version="1.0" encoding="UTF-8"?><tv><channel id="uno.it"><display-name>Canale Uno</display-name></channel><programme start="${iso(-20)}" stop="${iso(1.2)}" channel="uno.it"><title>Il giornale del mare</title></programme><programme start="${iso(1.2)}" stop="${iso(60)}" channel="uno.it"><title>La traversata</title></programme></tv>`, type['.xml']);
    if (p === '/uno.m3u8') { // a window of six seconds that moves on, forever
      const now = Math.floor((Date.now() - begun) / 1000) + 6; let t = `#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:1\n#EXT-X-MEDIA-SEQUENCE:${now - 6}\n`;
      for (let i = now - 6; i < now; i += 1) t += `${i % 40 === 0 ? '#EXT-X-DISCONTINUITY\n' : ''}#EXTINF:1.0,\nuno${String(i % 40).padStart(3, '0')}.ts\n`;
      return say(200, t, type['.m3u8']);
    }
    if (/^\/uno\d+\.ts$/.test(p)) return say(200, fs.readFileSync(at(p.slice(1))), type['.ts']);
    if (['/due', '/tre', '/rotto'].includes(p)) { // as fast as it is watched, as an aerial would
      r.writeHead(200, { 'content-type': 'video/mp2t' }); if (q.method === 'HEAD') return r.end();
      const kid = spawn('ffmpeg', ['-loglevel', 'error', '-re', '-stream_loop', '-1', '-i', at(p === '/tre' ? 'tre.ts' : 'due.ts'), ...(p === '/rotto' ? ['-t', '3'] : []), '-c', 'copy', '-f', 'mpegts', 'pipe:1'], { stdio: ['ignore', 'pipe', 'ignore'] });
      kids.add(kid); kid.stdout.pipe(r); const end = () => { kid.kill('SIGKILL'); kids.delete(kid); }; r.on('close', end); kid.on('exit', () => { r.end(); kids.delete(kid); });
      return undefined;
    }
    return say(404, 'not here');
  });
  await new Promise((ok, no) => { srv.once('error', no); srv.listen(4195, '127.0.0.1', ok); });
  return { asked, open: () => kids.size, stop: () => { kids.forEach((k) => k.kill('SIGKILL')); srv.closeAllConnections?.(); srv.close(); fs.rmSync(box, { recursive: true, force: true }); } };
}
if (process.argv[1]?.endsWith('mock_tv.mjs')) { await start(); console.log(`${TV}/lista.m3u`); }
