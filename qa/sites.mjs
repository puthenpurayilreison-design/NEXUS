// The real sites, with the real NEXUS: from one public, short video of each it takes the video and the sound, and looks inside of what was
// saved. It needs the internet, so it runs on GitHub (.github/workflows/sites.yml) and by hand. No account, no cookies, nothing worked around:
// a site that refuses this computer is said BLOCKED, which is not a pass. What was downloaded is thrown away with the computer.
//   BASE=http://127.0.0.1:4173 OUT=<folder> node sites.mjs
import { execFileSync } from 'node:child_process'; import fs from 'node:fs'; 
const BASE = process.env.BASE ?? 'http://127.0.0.1:4173';
const rpc = async (cmd, args = {}) => { const j = await (await fetch(`${BASE}/api/rpc`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cmd, args }) })).json(); if (!j.ok) throw new Error(j.error?.message ?? JSON.stringify(j.error)); return j.data; };
const OUT = process.env.OUT ?? '/tmp/nexus-sites'; fs.mkdirSync(OUT, { recursive: true });
// A video that is gone says nothing about its site: the next address is tried.
const SITES = [
  ['YouTube', 'https://www.youtube.com/watch?v=jNQXAC9IVRw'],
  ['TikTok', 'https://www.tiktok.com/@leenabhushan/video/6748451240264420610', 'https://www.tiktok.com/@patroxofficial/video/6742501081818877190'],
  ['Instagram', 'https://www.instagram.com/p/aye83DjauH/', 'https://www.instagram.com/reel/Chunk8-jurw/'],
  ['Facebook', 'https://www.facebook.com/cnn/videos/10155529876156509/', 'https://www.facebook.com/watch/?v=647537299265662', 'https://www.facebook.com/radiokicksfm/videos/3676516585958356/'],
  ['X', 'https://twitter.com/captainamerica/status/719944021058060289'],
  ['Vimeo', 'https://vimeo.com/76979871'],
  ['Internet Archive', 'https://archive.org/details/Popeye_forPresident'],
];
const nap = (ms) => new Promise((r) => setTimeout(r, ms));
const REFUSED = /sign.?in|log ?in|not a bot|confirm|private|403|429|forbidden|refus|rate|limit|cookies|blocked|region|country|not available|unavailable/i;
const streams = (f) => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name,width,height:format=duration', '-of', 'json', f]));
const settings = await rpc('settings_get'); await rpc('settings_save', { ...settings, media_dir: OUT, max_simultaneous_downloads: 1 });
console.log('engine', JSON.stringify(await rpc('media_install_engine').catch((e) => String(e))).slice(0, 200)); for (let i = 0; i < 60 && !(await rpc('media_engine_status')).ytdlp_version; i += 1) await nap(2000);
console.log('engine', (await rpc('media_engine_status')).ytdlp_version);
const get = async (ask, sound, long) => {
  const [job] = await rpc('media_download', { extract_audio: false, ...ask }); let e, high = 0, back = 0;
  for (let i = 0; i < 300; i += 1) { await nap(500); e = (await rpc('media_history')).find((x) => x.id === job.id); if (!e || !['queued', 'downloading'].includes(e.status)) break; if (e.phase === 'downloading') { if (e.progress_pct < high - 1) back += 1; high = Math.max(high, e.progress_pct ?? 0); } }
  if (e?.status !== 'completed') { if (e) await rpc('media_cancel', { id: job.id }).catch(() => {}); throw new Error(e?.error_msg || `still ${e?.status} after 150 seconds`); }
  const s = streams(e.output_path), has = (t) => s.streams.some((x) => x.codec_type === t), pic = s.streams.find((x) => x.codec_type === 'video');
  execFileSync('ffmpeg', ['-v', 'error', '-xerror', '-i', e.output_path, '-map', '0:a?', '-map', '0:V?', '-f', 'null', '-'], { stdio: ['ignore', 'ignore', 'pipe'] });
  if (sound ? !has('audio') : !has('video') || !(Number(s.format.duration) > 0.5)) throw new Error('WRONG FILE: ' + JSON.stringify(s));
  if (sound && Math.abs(Number(s.format.duration) - long) > 2.5) throw new Error(`WRONG FILE: a sound of ${s.format.duration} s, the video lasts ${long}`);
  if (sound && (/\.mp3$/.test(e.output_path) !== s.streams.some((x) => x.codec_name === 'mp3'))) throw new Error('WRONG FILE: the name says another format ' + JSON.stringify(s.streams));
  return `${sound ? s.streams.find((x) => x.codec_type === 'audio').codec_name : `${pic.width}x${pic.height} ${pic.codec_name}${has('audio') ? ' + sound' : ', no sound'}`}, ${Number(s.format.duration).toFixed(0)} s${back ? `, the progress went back ${back} times` : ''}`;
};
const said = []; let bad = 0;
const one = async (url) => {
  let text = '';
  try {
    const m = await rpc('media_inspect', { url }), films = m.formats.filter((f) => !f.is_audio_only && !f.is_image), small = films.filter((f) => /^res-/.test(f.id)).sort((a, b) => Number(a.id.slice(4)) - Number(b.id.slice(4)))[0] ?? films.at(-1), song = m.formats.find((f) => f.is_audio_only && /m4a|mp3/.test(f.id));
    if (!small) throw new Error(m.restriction_notice || 'no video offered, not available');
    const film = await get({ source_url: url, format_id: small.id }); text = `video ${film} (asked ${small.quality || small.id})`;
    if (!song && !/no sound/.test(film)) throw new Error('WRONG: the video has a sound and it is not offered');
    text += song ? `; sound ${await get({ source_url: url, format_id: song.id, extract_audio: true, audio_format: /mp3/.test(song.id) ? 'mp3' : 'm4a' }, true, Number(/, (\d+) s/.exec(film)[1]))}` : '; it has no sound, and none is offered';
    return ['VERIFIED', text];
  } catch (e) { const why = String(e.message ?? e).replace(/\s+/g, ' ').slice(0, 260); return [/WRONG/.test(why) || text ? 'FAILED' : REFUSED.test(why) ? 'BLOCKED' : 'FAILED', `${text} ${why}`]; }
};
for (const [name, ...urls] of SITES) {
  let got; for (const url of urls) { got = await one(url); if (got[0] === 'VERIFIED' || /WRONG/.test(got[1])) break; }
  if (got[0] === 'FAILED') bad += 1; said.push(`${got[0]} ${name}: ${got[1]}`); console.log(said.at(-1));
}
fs.writeFileSync(`${OUT}/said.txt`, said.join('\n')); console.log(`${said.filter((s) => s.startsWith('VERIFIED')).length} verified, ${said.filter((s) => s.startsWith('BLOCKED')).length} blocked, ${bad} failed`); process.exit(bad ? 1 : 0);
