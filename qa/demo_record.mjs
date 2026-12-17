// Writes demo_answers.json: what a fresh NEXUS answers to every page. ./nexus demo plays it back.
// Run it only when a page asks for something new:  ./nexus demo-record
import fs from 'fs';
import { launch, rpc, MODULES, BASE } from './lib.mjs';
import { mock } from './look.mjs';
import { fake } from './fakepc.mjs';
const seen = {};
const b = await launch(); const p = await (await b.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
await mock(p); await fake(p);
p.on('response', async (r) => {
  if (!r.url().endsWith('/api/rpc')) return;
  try { const q = r.request().postDataJSON(); const j = await r.json(); if (j.ok) seen[q.cmd] = j.data; } catch { /* the page went away */ }
});
for (const g of MODULES) { await p.goto(`${BASE}/?${g}#${g}`); await p.waitForTimeout(3500); }
for (const c of ['app_info', 'global_search', 'logs_recent', 'activity', 'settings_get']) seen[c] ??= await rpc(c, { query: 'pdf' }).catch(() => undefined);
await b.close();
// Nothing of this computer may stay: the repository is public.
for (const c of Object.keys(seen)) if (/^analyzer_/.test(c)) delete seen[c];
delete seen.dashboard_overview?.system;
for (const d of [seen.dashboard_overview?.downloads, seen.downloads_overview]) if (d) d.speed_history = [];
if (seen.cleaner_scan) seen.cleaner_scan.drives = [];
seen.logs_recent = [];
const text = JSON.stringify(seen, null, 1).replaceAll(process.env.DEMO_DATA || '\0', 'C:/NEXUS').replace(/"os": "linux"/g, '"os": "windows"');
if (/\/home\/|\/root|\/mnt\/|ubuntu|xeon/i.test(text.replace(/ffmpeg_version": "[^"]*/g, '').replace(/ytdlp_path": "[^"]*/g, ''))) { console.error('!! something of this computer is still inside'); process.exitCode = 1; }
fs.writeFileSync('demo_answers.json', text.replace(/(ffmpeg_version": ")[^"]*/g, '$16.1').replace(/(ytdlp_path": ")[^"]*/g, '$1C:/NEXUS/yt-dlp.exe'));
console.log(Object.keys(seen).sort().join(' '));
