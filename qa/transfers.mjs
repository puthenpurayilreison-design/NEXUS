// Upload, byte progress, cancellation, expiry and deletion through the real host and local providers.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { launch, rpc, BASE } from './lib.mjs';
const b = await launch();
let n = 0;
const ok = (c, m) => {
  assert.ok(c, m);
  n++;
};
const status = async (id) => (await rpc('transfers_list')).find((r) => r.id === id);
async function until(fn, ms = 12000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 120));
  }
  throw Error('Expected transfer state was not reached.');
}
async function stage(name, body) {
  const res = await fetch(`${BASE}/api/upload?filename=${encodeURIComponent(name)}`, { method: 'POST', body });
  return (await res.json()).data.staged_path;
}
try {
  const settings = await rpc('settings_get');
  await rpc('settings_save', { ...settings, transfers_share_base: process.env.NEXUS_ADDY_URL + '/share/' });
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, permissions: ['clipboard-write', 'clipboard-read'] });
  const p = await ctx.newPage(),
    t = (id) => p.getByTestId(id);
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(BASE + '/#transfers');
  await t('transfers-list').waitFor();
  const small = Buffer.from('A small file for the test.');
  await t('transfers-file').setInputFiles({ name: 'Notes.txt', mimeType: 'text/plain', buffer: small });
  await t('transfers-send').click();
  await t('transfers-qr').waitFor();
  await t('transfers-copy').click();
  const row = (await rpc('transfers_list'))[0];
  ok(row.service === 'litterbox' && row.status === 'ready', 'automatic small file');
  ok(row.sha256 === createHash('sha256').update(small).digest('hex'), 'exact hash');
  ok(row.share.includes('#u='), 'share page available');
  ok((await p.evaluate(() => navigator.clipboard.readText())) === row.share, 'copied real link');
  await p.keyboard.press('Escape');
  const bigger = await stage('movie.mp4', Buffer.alloc(8192));
  await assert.rejects(rpc('transfers_send', { path: bigger }), /Pixeldrain key/);
  n++;
  await assert.rejects(rpc('transfers_set_key', { key: 'invalid' }));
  n++;
  await rpc('transfers_set_key', { key: 'fixture-pixel-key' });
  await rpc('settings_save', { ...settings, transfers_share_base: process.env.NEXUS_ADDY_URL + '/missing/' });
  const { id } = await rpc('transfers_send', { path: bigger });
  const pixel = await until(async () => {
    const r = await status(id);
    return r?.status === 'ready' && r;
  });
  ok(pixel.service === 'pixeldrain' && pixel.expires === null, 'service retention is not invented');
  ok(pixel.share === pixel.direct, 'unavailable Pages falls back to direct');
  await rpc('transfers_delete', { id });
  ok(!(await status(id)), 'remote file removed from history');
  const remote = await fetch(process.env.NEXUS_PIXELDRAIN_URL + '/file/' + pixel.direct.split('/').pop(), {
    headers: { authorization: 'Basic ' + Buffer.from(':fixture-pixel-key').toString('base64') },
  });
  ok(remote.status === 404, 'file removed on provider');
  const path = await stage('slow.mp4', Buffer.alloc(24 * 1024 * 1024));
  const slow = (await rpc('transfers_send', { path })).id;
  const measured = await until(async () => {
    const r = await status(slow);
    return r?.sent > 0 && r.sent < r.size && r.speed_bps && r;
  });
  ok(measured.speed_bps > 0 && measured.phase === 'uploading' && measured.total === measured.size, 'measured speed');
  await until(async () => {
    const r = await status(slow);
    return r.sent > measured.sent && r.sent < r.size;
  });
  ok(
    (await rpc('activity', { watch: [slow] })).items.some((i) => i.id === slow && i.module === 'transfers'),
    'island activity',
  );
  await rpc('transfers_cancel', { id: slow });
  await until(async () => (await status(slow)).status === 'cancelled');
  for (const name of ['offline.txt', 'broken.txt']) {
    const f = await stage(name, small);
    const { id } = await rpc('transfers_send', { path: f });
    await until(async () => (await status(id)).status === 'failed');
    n++;
  }
  ok((await rpc('transfers_delete', { id: row.id })).message.includes('stays online'), 'Litterbox deletion explained');
  await rpc('transfers_forget_key');
  assert.deepEqual(errors, []);
  console.log(`${n} ok, 0 failed`);
} finally {
  await b.close();
}
