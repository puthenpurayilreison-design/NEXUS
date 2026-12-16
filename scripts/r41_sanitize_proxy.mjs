#!/usr/bin/env node
/**
 * Proxy di sanitizzazione per screenshot ufficiali: ascolta :4177, inoltra a
 * nexus-host reale su :4178 e riscrive i dati di sistema REALI (hostname, OS,
 * kernel, CPU, RAM, storage, uptime, path) con valori finti plausibili in ogni
 * risposta /api/* (JSON buffered + SSE per-chunk). Il resto passa invariato.
 */
import http from 'http';

const UPSTREAM = '127.0.0.1:4178';
const RULES = [
  [/e2b\.local|e2b-[0-9a-f]+|\be2b\b/g, 'DEMO-PC'],
  [/Linux 13 Debian GNU\/Linux/g, 'Windows 11 Pro'],
  [/Debian GNU\/Linux|GNU\/Linux|Debian/g, 'Windows 11 Pro'],
  [/"os":"linux"/g, '"os":"windows"'],
  [/6\.1\.190\+?/g, '10.0.22631'],
  [/Intel\(R\) Xeon[^"\\]*/g, 'Example CPU 8-Core 3.60 GHz'],
  [/Xeon/g, 'Example CPU'],
  [/\/var\/tmp\/[A-Za-z0-9._/-]+/g, 'C:\\\\Users\\\\Demo\\\\AppData\\\\NEXUS'],
  [/\/home\/user[A-Za-z0-9._/-]*/g, 'C:\\\\Users\\\\Demo'],
  // valori live variabili: pattern generici (non stringhe esatte)
  [/\b\d{1,3}h \d{1,2}m\b/g, '3d 2h'],
  [/\b\d{2,4}\.\d MB \/ [\d.]+ GB\b/g, '6.1 GB / 16.0 GB'],
  [/\b1\.\d GB available\b/g, '10.2 GB available'],
  [/\b1[0-9]\.\d GB free\b/g, '480 GB free'],
  [/\b1\.9 GB\b/g, '16 GB'],
  [/\bext4\b/g, 'NTFS'],
  // mount reali -> nomi Windows finti (ordinamento: specifici prima di generici)
  [/JuiceFS:ws-[0-9a-f]+/g, 'Data (D:)'],
  [/\/dev\/root \(\/usr\/local\)/g, 'System Reserved (C:\\\\)'],
  [/\/dev\/root/g, 'Local Disk'],
  [/overlay \(\/usr\/local\)/g, 'System Reserved (C:\\\\)'],
  [/overlay/g, 'System Volume'],
  [/\(\/var\/tmp\)/g, '(D:\\\\)'],
  [/\(\/home\/user\)/g, '(D:\\\\)'],
  [/\(\/\)/g, '(C:\\\\)'],
  // campi mount_point nativi (l'UI aggiunge le parentesi)
  [/"mount_point":\s*"\/usr\/local"/g, '"mount_point":"C:\\\\Program Files"'],
  [/"mount_point":\s*"\/home\/user"/g, '"mount_point":"D:\\\\NEXUS"'],
  [/"mount_point":\s*"\/var\/tmp"/g, '"mount_point":"D:\\\\Temp"'],
  [/"mount_point":\s*"\/"/g, '"mount_point":"C:"'],
  [/Linux/g, 'Windows 11 Pro'],
];

function rewrite(text) {
  let out = text;
  // campi numerici live: uptime + byte-fields scalati per range di valore
  out = out.replace(/"uptime_secs":\s*\d+/g, '"uptime_secs":266400');
  out = out.replace(
    /"(total_bytes|used_bytes|available_bytes|free_bytes|cached_bytes)":\s*(\d+)/g,
    (m, field, val) => {
      const v = Number(val);
      if (v < 1e9) return m;                       // valori piccoli: invariati
      if (v < 4.5e9) return `"${field}":${Math.round(v * 8.253)}`;   // scala RAM 2GB -> 16GB
      if (v < 64e9) return `"${field}":${Math.round(v * 17.55)}`;    // scala volumi 29GB -> 512GB
      return m;
    }
  );
  for (const [re, rep] of RULES) out = out.replace(re, rep);
  return out;
}

// rewrite a confine di riga: nessuna regola puo' attraversare eventi SSE spezzati

const server = http.createServer((req, res) => {
  const up = http.request(
    { host: '127.0.0.1', port: 4178, path: req.url, method: req.method, headers: { ...req.headers, host: '127.0.0.1:4178' } },
    (ur) => {
      const ct = String(ur.headers['content-type'] || '');
      const isApi = req.url.startsWith('/api/');
      if (!isApi) {
        res.writeHead(ur.statusCode, ur.headers);
        ur.pipe(res);
        return;
      }
      if (ct.includes('event-stream')) {
        res.writeHead(ur.statusCode, ur.headers);
        let buf = '';
        ur.on('data', (c) => {
          buf += c.toString();
          const parts = buf.split('\n');
          buf = parts.pop();
          for (const line of parts) res.write(rewrite(line) + '\n');
        });
        ur.on('end', () => { if (buf) res.write(rewrite(buf)); res.end(); });
        return;
      }
      const chunks = [];
      ur.on('data', (c) => chunks.push(c));
      ur.on('end', () => {
        const buf = Buffer.concat(chunks).toString();
        const out = rewrite(buf);
        const h = { ...ur.headers };
        h['content-length'] = Buffer.byteLength(out);
        res.writeHead(ur.statusCode, h);
        res.end(out);
      });
    }
  );
  up.on('error', () => { res.writeHead(502); res.end('upstream error'); });
  req.pipe(up);
});

server.listen(4177, '0.0.0.0', () => console.log('sanitize proxy :4177 -> :4178'));
