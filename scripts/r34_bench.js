// r34 benchmark — identical inputs across versions. Env: BENCH_BASE, BENCH_TAG, BENCH_IN
const BASE = process.env.BENCH_BASE || 'http://127.0.0.1:4173';
const TAG = process.env.BENCH_TAG || 'run';
const IN = process.env.BENCH_IN || '/var/tmp/bench-r32-data/BenchInput';
const OUT = `/var/tmp/bench-${TAG}.json`;
const results = {};

async function rpc(cmd, args) {
  const t0 = Date.now();
  const r = await fetch(BASE + '/api/rpc', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cmd, args }),
  });
  const j = await r.json();
  return { ms: Date.now() - t0, ok: j.ok === true, data: j.data, error: j.error };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- 1. cleaner scan on synthetic tree ----
{
  const t0 = Date.now();
  const res = await rpc('cleaner_scan', {
    custom_roots: ['/var/tmp/bench-tree'],
    include_system_temp_and_caches: false,
    include_downloads_review: false,
    include_duplicates: true,
    min_large_file_mb: null,
  });
  results.cleaner_scan_ms = Date.now() - t0;
  results.cleaner_ok = res.ok;
  results.cleaner_scanned = res.data?.files_scanned ?? res.data?.summary?.files_scanned ?? null;
}

// ---- 2. converter batch: 12 PNG -> webp (poll the exact enqueued ids) ----
{
  const ids = [];
  const t0 = Date.now();
  for (let i = 0; i < 12; i++) {
    const r = await rpc('converter_enqueue', {
      source_path: `${IN}/bench-${String(i).padStart(2, '0')}.png`,
      target_format: 'webp',
      quality_preset: 'high',
      preserve_metadata: false,
      output_dir: null,
    });
    if (r.ok && r.data?.id) ids.push(r.data.id);
  }
  let done = 0, failed = 0;
  for (let i = 0; i < 480; i++) {
    await sleep(250);
    const list = await rpc('converter_list', {});
    const jobs = (list.data || []).filter((j) => ids.includes(j.id));
    done = jobs.filter((j) => j.status === 'completed').length;
    failed = jobs.filter((j) => j.status === 'failed').length;
    if (done + failed >= ids.length) break;
  }
  results.converter_batch_ms = Date.now() - t0;
  results.converter_completed = done;
  results.converter_failed = failed;
}

// ---- 3. compressor batch: 8 PNGs balanced (poll exact ids) ----
{
  const ids = [];
  const t0 = Date.now();
  const res = await rpc('compressor_batch_enqueue', {
    jobs: Array.from({ length: 8 }, (_, i) => ({
      source_path: `${IN}/bench-${String(i).padStart(2, '0')}.png`,
      display_name: `bench-${String(i).padStart(2, '0')}`,
      preset: 'balanced',
    })),
  });
  for (const j of res.data || []) ids.push(j.id);
  let done = 0, failed = 0;
  for (let i = 0; i < 480; i++) {
    await sleep(250);
    const list = await rpc('compressor_list', {});
    const jobs = (list.data || []).filter((j) => ids.includes(j.id));
    done = jobs.filter((j) => j.status === 'completed').length;
    failed = jobs.filter((j) => j.status === 'failed').length;
    if (done + failed >= ids.length) break;
  }
  results.compressor_batch_ms = Date.now() - t0;
  results.compressor_completed = done;
  results.compressor_failed = failed;
}

// ---- 4. analyzer snapshot: cold + warm ----
{
  const c = await rpc('analyzer_snapshot', {});
  results.analyzer_cold_ms = c.ms;
  results.analyzer_ok = c.ok;
  const w1 = await rpc('analyzer_snapshot', {});
  const w2 = await rpc('analyzer_snapshot', {});
  results.analyzer_warm_ms = Math.round((w1.ms + w2.ms) / 2);
}

// ---- 5. pdf ops on generated 3-page PDF (must be inside permitted roots) ----
{
  const insp = await rpc('pdf_inspect', { path: `${IN}/bench-3pages.pdf`, display_name: 'bench' });
  results.pdf_inspect_ms = insp.ms;
  results.pdf_inspect_ok = insp.ok;
  results.pdf_inspect_pages = insp.data?.page_count ?? insp.data?.pages ?? null;
  const t0 = Date.now();
  const comp = await rpc('pdf_compress_direct', {
    source_path: `${IN}/bench-3pages.pdf`,
    display_name: 'bench',
    preset: 'balanced',
  });
  results.pdf_compress_ms = Date.now() - t0;
  results.pdf_compress_ok = comp.ok;
}

import('fs').then((fs) => fs.writeFileSync(OUT, JSON.stringify(results, null, 2)));
console.log(TAG, JSON.stringify(results, null, 1));
