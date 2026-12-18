// Change the real host preference without contacting YouTube or SponsorBlock.
import assert from 'node:assert/strict';
import { launch, rpc, BASE } from './lib.mjs';
const b = await launch();
const old = await rpc('media_sponsor_get');
let n = 0;
const ok = (v, s) => {
  assert.ok(v, s);
  n++;
};
try {
  const p = await b.newPage();
  await p.goto(BASE + '/#settings');
  await p.getByTestId('settings-section-downloads').click();
  const mode = (s) => p.getByTestId('media-sponsor-' + s);
  await mode('off').click();
  const wait = async (pred) => {
    for (let i = 0; i < 40; i++) {
      if (pred((await rpc('media_sponsor_get')).choice)) return;
      await p.waitForTimeout(125);
    }
    throw Error('Preference was not saved');
  };
  await wait((c) => c.mode === 'off');
  await p.reload();
  await mode('mark').click();
  await wait((c) => c.mode === 'mark');
  ok(true, 'saved over reload');
  if (old.ffmpeg) {
    await mode('remove').click();
    await wait((c) => c.mode === 'remove');
    await mode('intro').locator('..').click();
    await wait((c) => c.categories.includes('intro'));
    ok(true, 'category persisted');
  } else ok(await mode('remove').isDisabled(), 'cannot remove without FFmpeg');
  await p.goto(BASE + '/#media');
  await p.locator('[data-testid="media-engine-ready-pill"],[data-testid="media-engine-missing-pill"]').click();
  const g = p.getByTestId('media-engine-gallery-dl');
  await g.waitFor();
  const engine = await rpc('media_engine_status');
  if (!engine.gallery_available && engine.gallery_installable)
    ok(await g.getByRole('button', { name: 'Install gallery-dl' }).isEnabled(), 'missing tool has installer');
  console.log(`${n} ok, 0 failed`);
} finally {
  await b.close();
  await rpc('media_sponsor_set', old.choice);
}
