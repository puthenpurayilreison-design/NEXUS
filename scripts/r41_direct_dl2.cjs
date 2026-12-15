// r41 DIRECT-path download verification — media_history contract (as r38)
const URL_ = 'https://archive.org/download/Sintel/sintel-2048-stereo_512kb.mp4';
async function rpc(cmd, args) {
  const r = await fetch('http://127.0.0.1:4173/api/rpc', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cmd, args }) });
  return r.json();
}
let pass = 0, fail = 0;
const check = (n, c, e = '') => { if (c) { pass++; console.log('PASS', n, e); } else { fail++; console.log('FAIL', n, e); } };
(async () => {
  const insp = await rpc('media_inspect', { url: URL_ });
  const formats = insp?.data?.formats ?? [];
  const pick = formats.find(f => (f.filesize_bytes ?? 0) > 0) ?? formats.find(f => f.id === 'og-video');
  check('direct inspect + format', insp?.ok === true && !!pick, `pick=${pick?.id} size=${pick?.filesize_bytes}`);
  const start = await rpc('media_download', { source_url: URL_, format_id: pick.format_id ?? pick.id, extract_audio: false, audio_format: null, selected_collection_indices: null });
  check('media_download accepted', start?.ok === true, '');
  const histId = start?.data?.[0]?.id;
  check('job id returned', !!histId, `id=${histId}`);
  const timeline = [];
  let done = null;
  const t0 = Date.now();
  for (let i = 0; i < 500 && !done; i++) {
    await new Promise((r) => setTimeout(r, 400));
    const hist = await rpc('media_history', {});
    const entry = (hist.data || []).find((e) => e.id === histId);
    if (!entry) continue;
    if (entry.status === 'completed' || entry.status === 'failed') { done = entry; break; }
    timeline.push({ t: ((Date.now() - t0) / 1000).toFixed(1), pct: entry.progress_pct, bytes: entry.downloaded_bytes ?? 0 });
  }
  if (!done) { const h = await rpc('media_history', {}); done = (h.data || []).find((e) => e.id === histId) ?? null; }
  timeline.slice(0, 3).forEach(s => console.log(`  t=${s.t}s pct=${s.pct} bytes=${s.bytes}`));
  timeline.slice(-3).forEach(s => console.log(`  t=${s.t}s pct=${s.pct} bytes=${s.bytes}`));
  check('direct download completed', done?.status === 'completed', `status=${done?.status} bytes=${done?.downloaded_bytes}`);
  const pctVals = timeline.map(s => typeof s.pct === 'number' ? s.pct : parseFloat(s.pct)).filter(v => !isNaN(v));
  const monotonic = pctVals.every((v, i) => i === 0 || v >= pctVals[i - 1] - 0.001);
  check('progress monotonic from real bytes (zero-fake)', monotonic && pctVals.length >= 5, `samples=${pctVals.length} first=${pctVals[0]} last=${pctVals[pctVals.length-1]}`);
  console.log(`\nR41-DIRECT-DL2: ${pass} pass, ${fail} fail`);
  process.exit(fail === 0 ? 0 : 1);
})().catch(e => { console.log('CRASH', String(e).split('\n')[0]); process.exit(2); });
