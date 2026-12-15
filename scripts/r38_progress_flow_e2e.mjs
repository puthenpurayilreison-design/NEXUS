/**
 * r38 PROGRESS FLOW E2E — verifies the --progress root-cause fix through the
 * REAL backend: an yt-dlp-path download (HLS m3u8 via mux test stream) must
 * emit real byte samples into media_history (monotonic increase), then
 * complete. This is the exact scenario the user reported as stuck "Starting…".
 */
const BASE = 'http://localhost:4173';
// r40 fixture note: BBB 10min (701MB) no longer fits the sandbox — the egress
// proxy cuts long transfers at ≈557MB (verified: 3 runs died at the same byte
// count, different times). Sintel trailer (52s, ≈60MB at the backend's pulled
// quality) still yields a full sampled byte timeline and a real completion.
// r41: YouTube is bot-gated from this sandbox since r40 ("Sign in to confirm
// you're not a bot") — an external, documented blocker (never bypassed, r35).
// R38_URL env overrides the fixture; default remains the r40 Sintel trailer.
const URL_ = process.env.R38_URL || 'https://www.youtube.com/watch?v=eRsGyueVLvQ';

let pass = 0, fail = 0;
const results = [];
const check = (name, cond, extra = '') => {
  if (cond) { pass++; results.push(`PASS  ${name}${extra ? ' — ' + extra : ''}`); }
  else { fail++; results.push(`FAIL  ${name}${extra ? ' — ' + extra : ''}`); }
};

async function rpc(cmd, args = {}) {
  const res = await fetch(`${BASE}/api/rpc`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ cmd, args }),
  });
  return res.json();
}

async function main() {
  // 1. inspect the HLS stream through yt-dlp
  const insp = await rpc('media_inspect', { url: URL_ });
  const formats = insp?.data?.formats ?? [];
  check('inspect ok (yt-dlp path reachable)', insp?.ok === true && formats.length > 0, `formats=${formats.length}`);

  // pick the app's 240p tier (yt-dlp path) exactly like the UI's quality card.
  // r40: prefer the SMALLEST video tier — sandbox egress cuts long high-rate
  // connections mid-transfer, so the fixture must fit the connection window.
  const seen = formats.map((f) => f.id).join(',');
  const pick = formats.find((f) => f.id === 'res-240')
    ?? formats.find((f) => f.id === 'res-360')
    ?? formats.find((f) => f.id === 'res-480')
    ?? formats.find((f) => f.id?.startsWith('res-') && f.requires_ytdlp)
    ?? null;
  check('a yt-dlp format identified', !!pick && pick.requires_ytdlp === true, `${pick ? pick.id : 'none'} [${seen}]`);

  if (!pick) { console.log(results.join('\n')); process.exit(1); }

  // 2. start the download exactly like the UI does
  const start = await rpc('media_download', {
    source_url: URL_, format_id: pick.format_id,
    extract_audio: false, audio_format: null, selected_collection_indices: null,
  });
  check('media_download accepted', start?.ok === true, '');
  const histId = start?.data?.[0]?.id;

  // 3. sample media_history every ~700ms: collect the byte/pct timeline
  const timeline = [];
  let done = null;
  const t0 = Date.now();
  for (let i = 0; i < 240; i++) {
    await new Promise((r) => setTimeout(r, 200));
    const hist = await rpc('media_history', {});
    const entry = (hist.data || []).find((e) => e.id === histId);
    if (!entry) continue;
    if (entry.status === 'completed' || entry.status === 'failed') { done = entry; break; }
    timeline.push({
      t: ((Date.now() - t0) / 1000).toFixed(1),
      pct: entry.progress_pct,
      bytes: entry.downloaded_bytes ?? 0,
      total: entry.total_bytes ?? null,
      phase: entry.phase ?? '',
      speed: entry.speed_text ?? '',
    });
  }
  if (!done) {
    const hist = await rpc('media_history', {});
    done = (hist.data || []).find((e) => e.id === histId) ?? null;
  }

  console.log('TIMELINE (sampled):');
  timeline.slice(0, 14).forEach((s) =>
    console.log(`  t=${s.t}s  pct=${String(s.pct).padStart(6)}  bytes=${String(s.bytes).padStart(9)}  phase=${s.phase}  ${s.speed}`)
  );
  if (timeline.length > 14) console.log(`  … +${timeline.length - 14} more samples`);

  // 4. THE fix verification: real samples with monotonic bytes/pct
  const withData = timeline.filter((s) => (s.bytes ?? 0) > 0 || (s.pct ?? 0) > 0);
  check('progress samples REACH the history (no more eternal Starting…)', withData.length >= 3, `${withData.length}/${timeline.length} samples with data`);
  let monotonic = true;
  for (let i = 1; i < timeline.length; i++) {
    const prev = timeline[i - 1], cur = timeline[i];
    if ((cur.bytes ?? 0) + 1 < (prev.bytes ?? 0) || (cur.pct ?? 0) + 0.01 < (prev.pct ?? 0)) {
      monotonic = false;
      console.log(`VIOLATION at sample ${i}: t=${prev.t}s bytes=${prev.bytes} pct=${prev.pct} total=${prev.total} -> t=${cur.t}s bytes=${cur.bytes} pct=${cur.pct} total=${cur.total}`);
    }
  }
  check('bytes/pct monotonic (never goes back)', monotonic);
  check('download completed', done?.status === 'completed', done?.output_path ? 'file committed' : '');
  const finalPct = done?.progress_pct ?? 0;
  check('100% only at completion', done?.status !== 'completed' || finalPct === 100, `final=${finalPct}`);

  console.log(results.join('\n'));
  console.log(`\nR38 PROGRESS FLOW E2E: ${pass} passed, ${fail} failed`);
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((e) => { console.error('E2E crashed:', e); process.exit(1); });
