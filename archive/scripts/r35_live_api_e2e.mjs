/**
 * r35 LIVE API E2E — pure fetch against the real backend (port 4173).
 * Verifies: playlist import, catalog, HLS proxy (manifest + rewrite + variant
 * + segment), honest stream classification, SSRF intact, logo proxy
 * (valid/broken/non-image + cache), channel diagnostics.
 */
const { execSync } = await import('node:child_process');

const BASE = 'http://localhost:4173';
const M3U = '/var/tmp/r35-live-data/live-e2e.m3u';

let pass = 0;
let fail = 0;
const results = [];

function check(name, cond, extra = '') {
  if (cond) {
    pass += 1;
    results.push(`PASS  ${name}${extra ? ' — ' + extra : ''}`);
  } else {
    fail += 1;
    results.push(`FAIL  ${name}${extra ? ' — ' + extra : ''}`);
  }
}

async function rpc(cmd, args = {}) {
  const res = await fetch(`${BASE}/api/rpc`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ cmd, args }),
  });
  return res.json();
}

async function main() {
  // 0. idempotency: drop any previous run of this suite
  const list = await rpc('live_playlists_list', {});
  const prev = list?.ok ? (list.data?.playlists ?? []) : [];
  for (const pl of prev) {
    if (pl.name === 'R35 E2E Suite') {
      await rpc('live_playlist_remove', { id: pl.id, confirm: true });
    }
  }

  // 1. import m3u from file
  const imp = await rpc('live_playlist_import_m3u', {
    name: 'R35 E2E Suite',
    file_path: M3U,
  });
  const imported = imp?.ok ? (imp.data?.report?.imported ?? imp.data?.imported ?? null) : null;
  const playlistId = imp?.ok ? (imp.data?.playlist_id ?? imp.data?.id ?? null) : null;
  check('m3u import ok', imp?.ok === true, `imported=${imported} id=${playlistId}`);

  // 2. catalog lists the 6 channels
  const cats = await rpc('live_channels', { limit: 50 });
  const channels = cats?.ok ? (cats.data?.channels ?? cats.data?.items ?? []) : [];
  check('catalog has 7 channels', channels.length === 7, `got ${channels.length}`);
  const byName = Object.fromEntries(channels.map((c) => [c.name, c]));
  const vp9 = byName['VP9 Opus Drive HLS'];
  const mux = byName['Mux Test HLS'];
  const apple = byName['Apple BipBop HLS'];
  const broken = byName['Broken Manifest HTML'];
  const unreachable = byName['Unreachable Host'];
  const notfound = byName['NotFound Stream'];
  const nologo = byName['No Logo Channel'];
  check('all named channels present', !!(vp9 && mux && apple && broken && unreachable && notfound && nologo));

  // 3. proxy mux master manifest
  let res = await fetch(`${BASE}/api/live/hls?url=${encodeURIComponent('https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8')}`);
  const body1 = await res.text();
  check('mux manifest 200', res.status === 200, `status=${res.status}`);
  check('mux manifest classified hls', (res.headers.get('x-nexus-stream-type') || '') === 'hls');
  check('mux manifest starts with #EXTM3U', body1.trimStart().startsWith('#EXTM3U'));
  check('mux manifest URIs rewritten to proxy', body1.includes('/api/live/hls?url='));
  check('no raw upstream variant URI remains', !/^\s*x36xhzz[-_]/m.test(body1));

  // 4. first rewritten variant loads
  const variantLine = body1.split('\n').find((l) => l.trim() && !l.startsWith('#') && l.includes('/api/live/hls?url='));
  check('variant URI line found', !!variantLine);
  let variantUrl = null;
  let segUrl = null;
  if (variantLine) {
    res = await fetch(`${BASE}${variantLine.trim()}`);
    const body2 = await res.text();
    check('variant manifest 200 + hls', res.status === 200 && (res.headers.get('x-nexus-stream-type') || '') === 'hls');
    segUrl = body2.split('\n').find((l) => l.trim() && !l.startsWith('#') && l.includes('/api/live/hls?url='));
    check('variant has rewritten segment URIs', !!segUrl);
  }

  // 5. segment fetch delivers real bytes
  if (segUrl) {
    res = await fetch(`${BASE}${segUrl.trim()}`);
    const buf = await res.arrayBuffer();
    check('segment 200 + real bytes', res.status === 200 && buf.byteLength > 50_000, `${buf.byteLength} bytes`);
  }

  // 5b. drive-hosted VP9 playlist proxied with all URIs rewritten
  res = await fetch(`${BASE}/api/live/hls?url=${encodeURIComponent('https://drive.google.com/uc?export=download&id=1-O9lKWNajjQm3N7hfqjbXLDBtTNVKauQ')}`);
  const bodyVp9 = await res.text();
  const vp9Seg = bodyVp9.split('\n').find((l) => l.trim() && !l.startsWith('#') && l.includes('/api/live/hls?url='));
  check('drive vp9 playlist 200 + hls + rewritten', res.status === 200 && (res.headers.get('x-nexus-stream-type') || '') === 'hls' && !!vp9Seg, vp9Seg ? vp9Seg.slice(0, 60) : 'no seg');
  check('drive vp9 EXT-X-MAP rewritten', bodyVp9.includes('#EXT-X-MAP:URI="/api/live/hls?url='));
  if (vp9Seg) {
    res = await fetch(`${BASE}${vp9Seg.trim()}`);
    const segBuf = await res.arrayBuffer();
    check('drive vp9 segment real bytes', res.status === 200 && segBuf.byteLength > 50_000, `${segBuf.byteLength} bytes`);
  }

  // 6. apple bipbop proxy
  res = await fetch(`${BASE}/api/live/hls?url=${encodeURIComponent('https://devstreaming-cdn.apple.com/videos/streaming/examples/img_bipbop_adv_example_fmp4/master.m3u8')}`);
  check('apple bipbop 200 + hls', res.status === 200 && (res.headers.get('x-nexus-stream-type') || '') === 'hls');
  await res.arrayBuffer();

  // 7. non-HLS 200 body honestly classified as direct
  res = await fetch(`${BASE}/api/live/hls?url=${encodeURIComponent('https://example.com/')}`);
  check('html 200 body classified direct (not fake hls)', (res.headers.get('x-nexus-stream-type') || '') === 'direct');
  await res.arrayBuffer();

  // 8. unreachable host → proxy error (classified, not fake success)
  res = await fetch(`${BASE}/api/live/hls?url=${encodeURIComponent('http://nexus-live-e2e-unreachable.invalid/stream.m3u8')}`);
  check('unreachable host → 4xx/5xx', res.status >= 400 && res.status < 600, `status=${res.status}`);

  // 9. upstream 404 propagated honestly
  res = await fetch(`${BASE}/api/live/hls?url=${encodeURIComponent('https://test-streams.mux.dev/definitely-missing-xyz-404/manifest.m3u8')}`);
  check('upstream 404 propagated', res.status === 404 && (res.headers.get('x-nexus-stream-type') || '') === 'upstream-error', `status=${res.status}`);
  await res.arrayBuffer();

  // 10. SSRF intact: private/loopback rejected
  res = await fetch(`${BASE}/api/live/hls?url=${encodeURIComponent('http://127.0.0.1:22/x.m3u8')}`);
  check('SSRF loopback blocked (400)', res.status === 400, `status=${res.status}`);

  // 11. logo proxy: valid https image + cache hit on repeat
  res = await fetch(`${BASE}/api/live/logo?url=${encodeURIComponent('https://www.google.com/favicon.ico')}`);
  const buf = await res.arrayBuffer();
  check('valid logo 200 image/*', res.status === 200 && (res.headers.get('content-type') || '').startsWith('image/') && buf.byteLength > 500, `${buf.byteLength} bytes`);
  res = await fetch(`${BASE}/api/live/logo?url=${encodeURIComponent('https://www.google.com/favicon.ico')}`);
  await res.arrayBuffer();
  check('logo cache hit on repeat', (res.headers.get('x-nexus-logo-cache') || '') === 'hit');

  // 11b. svg logo (magic sniff + wrong content-type tolerance)
  res = await fetch(`${BASE}/api/live/logo?url=${encodeURIComponent('https://github.githubassets.com/favicons/favicon.svg')}`);
  const svgBuf = await res.arrayBuffer();
  check('svg logo 200 sniffed', res.status === 200 && svgBuf.byteLength > 100, `${svgBuf.byteLength} bytes ct=${res.headers.get('content-type')}`);

  // 12. broken logo (404 upstream) → 404, no fake image
  res = await fetch(`${BASE}/api/live/logo?url=${encodeURIComponent('https://upload.wikimedia.org/wikipedia/commons/thumb/4/4a/Commons-logo_404test.png/240px-nope.png')}`);
  check('broken logo → 404', res.status === 404, `status=${res.status}`);

  // 13. non-image body rejected
  res = await fetch(`${BASE}/api/live/logo?url=${encodeURIComponent('http://example.com/this-is-html.png')}`);
  check('non-image logo → 404', res.status === 404, `status=${res.status}`);

  // 14. diagnostics: good channel = playable-candidate
  const d1 = await rpc('live_channel_diag', { id: mux?.id });
  const steps1 = d1?.data?.steps ?? [];
  const stepOk = (n) => steps1.find((s) => s.name === n)?.ok === true;
  check('diag mux: url_resolved+host_allowed+manifest ok', d1?.ok === true && stepOk('url_resolved') && stepOk('host_allowed') && stepOk('manifest_reachable'), d1?.data?.summary);
  check('diag mux: manifest valid', stepOk('manifest_valid'));
  check('diag mux: segments accessible', stepOk('segments_accessible'), d1?.data?.summary);
  check('diag mux: summary playable-candidate', d1?.data?.summary === 'playable-candidate');
  check('diag mux: logo metadata true', d1?.data?.logo_url_available === true);
  check('diag never echoes resolved URL', !JSON.stringify(d1?.data ?? {}).includes('test-streams.mux.dev/x36xhzz'));

  // 14b. diagnostics on drive vp9 channel: full chain
  const d0 = await rpc('live_channel_diag', { id: vp9?.id });
  check('diag vp9: playable-candidate', d0?.data?.summary === 'playable-candidate', d0?.data?.summary);

  // 15. diagnostics: unreachable + logo metadata false for missing logo
  const d2 = await rpc('live_channel_diag', { id: unreachable?.id });
  check('diag unreachable → summary unreachable', d2?.data?.summary === 'unreachable', d2?.data?.summary);
  const d3 = await rpc('live_channel_diag', { id: apple?.id });
  check('diag apple logo_url_available=false', d3?.data?.logo_url_available === false);

  console.log(results.join('\n'));
  console.log(`\nR35 LIVE API E2E: ${pass} passed, ${fail} failed`);
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error('E2E crashed:', e);
  process.exit(1);
});
