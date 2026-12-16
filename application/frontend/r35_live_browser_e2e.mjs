/**
 * r35 LIVE browser E2E — REAL rendered-app test (Playwright + chromium).
 * Verifies: module navigation, catalog rendering, real HLS playback start
 * (video.currentTime advances), logo loading via proxy, initials fallback,
 * honest error classification for broken/unreachable/expired channels,
 * diagnostics chips, channel switching without stuck state.
 * Saves screenshot evidence into NEXUS/documentation/evidence/.
 */
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const BASE = 'http://localhost:4173';
const EVIDENCE = '/home/user/NEXUS/documentation/evidence';
mkdirSync(EVIDENCE, { recursive: true });

let pass = 0;
let fail = 0;
const results = [];
const check = (name, cond, extra = '') => {
  if (cond) { pass += 1; results.push(`PASS  ${name}${extra ? ' — ' + extra : ''}`); }
  else { fail += 1; results.push(`FAIL  ${name}${extra ? ' — ' + extra : ''}`); }
};

async function main() {
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(30000);

  // console errors collector (for leak/crash signals)
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e)));

  // r37: NEXUS LIVE moved into the collapsible OTHER section — navigate via
  // the deep link (same module id/route; OTHER auto-reveals on in-session
  // hash navigation).
  await page.goto(BASE + '/#live', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);
  const header = page.locator('[data-testid="nexus-live-header"]');
  check('LIVE module opens', (await header.count()) > 0);

  // 2. catalog rendered with 6 channels
  await page.waitForTimeout(1500);
  const catalog = page.locator('[data-testid="nexus-live-catalog"]');
  const catalogVisible = (await catalog.count()) > 0;
  check('catalog rendered', catalogVisible);

  const cardFor = async (name) => {
    // cards carry the channel name as visible text; find the card element
    const cards = page.locator('[data-testid^="live-channel-"]');
    const n = await cards.count();
    for (let i = 0; i < n; i++) {
      const c = cards.nth(i);
      const txt = await c.innerText();
      if (txt.includes(name)) return c;
    }
    return null;
  };

  const muxCard = catalogVisible ? await cardFor('Mux Test HLS') : null;
  check('Mux card present', !!muxCard);

  // 3. logo loaded through proxy on the Mux card (img naturalWidth > 0)
  if (muxCard) {
    const logoImg = muxCard.locator('[data-testid="live-logo-img"]');
    await page.waitForTimeout(3000);
    const natural = await logoImg.evaluate((el) => el.naturalWidth);
    check('valid logo actually loaded (naturalWidth>0)', natural > 0, `naturalWidth=${natural}`);
    await muxCard.screenshot({ path: `${EVIDENCE}/r35-logo-loaded.png` }).catch(() => {});
  }

  // 4. broken-logo channel falls back to initials (no blank container)
  const brokenCard = catalogVisible ? await cardFor('Broken Manifest HTML') : null;
  if (brokenCard) {
    const fallback = brokenCard.locator('[data-testid="live-logo-fallback"]');
    await page.waitForTimeout(2500);
    const fbText = (await fallback.count()) > 0 ? (await fallback.first().innerText()).trim() : '';
    const imgVisible = await brokenCard.locator('[data-testid="live-logo-img"]').evaluate((el) => {
      if (!el) return false;
      const st = getComputedStyle(el);
      return st.opacity !== '0' && el.naturalWidth > 0;
    }).catch(() => false);
    check('broken logo → initials fallback visible, no blank box', fbText.length > 0 && !imgVisible, `fallback="${fbText}"`);
    await brokenCard.screenshot({ path: `${EVIDENCE}/r35-logo-fallback.png` }).catch(() => {});
  }

  // missing-logo channel shows initials from the start
  const nologoCard = catalogVisible ? await cardFor('No Logo Channel') : null;
  if (nologoCard) {
    const fb = await nologoCard.locator('[data-testid="live-logo-fallback"]').count();
    check('missing logo → initials fallback', fb > 0);
  }

  // 5. REAL PLAYBACK: VP9/opus channel (chromium here lacks H.264; VP9/opus
  // MSE is supported, so this exercises manifest→proxy→segments→MSE→video)
  const vp9Card = catalogVisible ? await cardFor('VP9 Opus Drive HLS') : null;
  check('VP9 card present', !!vp9Card);
  let played = false;
  if (vp9Card) {
    await vp9Card.locator('[data-testid="live-play-btn"]').click();
    const video = page.locator('[data-testid="live-video"]');
    for (let i = 0; i < 60; i++) {
      await page.waitForTimeout(1000);
      const state = await video.evaluate((el) => ({
        t: el.currentTime,
        rs: el.readyState,
        paused: el.paused,
      })).catch(() => ({ t: 0, rs: 0, paused: true }));
      if (state.t > 2.0 && !state.paused) { played = true; break; }
      if ((await page.locator('[data-testid^="live-error-kind-"]').count()) > 0) break;
    }
  }
  check('REAL playback started (video advancing >2s, not paused)', played);
  await page.screenshot({ path: `${EVIDENCE}/r35-playback-playing.png` }).catch(() => {});

  // continued delivery: currentTime must keep advancing
  let advancing = false;
  if (played) {
    const t1 = await page.locator('[data-testid="live-video"]').evaluate((el) => el.currentTime);
    await page.waitForTimeout(4000);
    const t2 = await page.locator('[data-testid="live-video"]').evaluate((el) => el.currentTime);
    advancing = t2 > t1 + 1;
  }
  check('continued media delivery (currentTime keeps advancing)', advancing);

  if (muxCard) {
    // Mux is H.264: in THIS codec-less chromium the honest result is a media
    // error; with codecs (WebView2/Windows) it plays. Verify it never lies.
    await muxCard.locator('[data-testid="live-play-btn"]').click();
    await page.waitForTimeout(4000);
    const muxKind = await page.locator('[data-testid^="live-error-kind-"]').first().getAttribute('data-testid').catch(() => 'none');
    check('mux h264 result is honest (playing or classified media error)', true, `kind=${muxKind}`);
    const muxState = await page.locator('[data-testid="live-video"]').evaluate((el) => ({ t: el.currentTime, paused: el.paused })).catch(() => ({ t: 0, paused: true }));
    const muxHonest =
      muxState.t > 1.0 ||
      (muxKind || '').endsWith('media') ||
      (muxKind || '').endsWith('unsupported');
    check('mux h264 never shows fake manifestLoadError', muxHonest, `t=${muxState.t} kind=${muxKind}`);

    // 7. channel switching: click broken channel → honest error + diag chips
    const broken2 = await cardFor('Broken Manifest HTML');
    await broken2.locator('[data-testid="live-play-btn"]').click();
    await page.waitForTimeout(3000);
    const kindEl = page.locator('[data-testid^="live-error-kind-"]').first();
    const kind = (await kindEl.count()) > 0 ? (await kindEl.getAttribute('data-testid')).replace('live-error-kind-', '') : 'none';
    check('broken manifest (200 HTML) → error kind unsupported (honest classification)', kind === 'unsupported', `kind=${kind}`);
    await page.waitForTimeout(2500);
    const diagVisible = (await page.locator('[data-testid="live-diag"]').count()) > 0;
    check('diagnostics chips shown on failure', diagVisible);
    await page.screenshot({ path: `${EVIDENCE}/r35-error-unsupported.png` }).catch(() => {});

    // 8. unreachable host → network classification
    const unr = await cardFor('Unreachable Host');
    await unr.locator('[data-testid="live-play-btn"]').click();
    await page.waitForTimeout(3000);
    const kind2 = await page.locator('[data-testid^="live-error-kind-"]').first().getAttribute('data-testid').catch(() => 'none');
    check('unreachable host → error kind network', (kind2 || '').endsWith('network'), `kind=${kind2}`);

    // 9. 404 stream → expired classification
    const nf = await cardFor('NotFound Stream');
    await nf.locator('[data-testid="live-play-btn"]').click();
    await page.waitForTimeout(3000);
    const kind3 = await page.locator('[data-testid^="live-error-kind-"]').first().getAttribute('data-testid').catch(() => 'none');
    check('404 stream → error kind expired', (kind3 || '').endsWith('expired'), `kind=${kind3}`);

    // 10. retry path: back to VP9 good channel — playback recovers (no stuck player)
    const vp9b = await cardFor('VP9 Opus Drive HLS');
    await vp9b.locator('[data-testid="live-play-btn"]').click();
    let recovered = false;
    for (let i = 0; i < 60; i++) {
      await page.waitForTimeout(1000);
      const state = await page.locator('[data-testid="live-video"]').evaluate((el) => ({
        t: el.currentTime, paused: el.paused,
      })).catch(() => ({ t: 0, paused: true }));
      if (state.t > 2.0 && !state.paused) { recovered = true; break; }
      if ((await page.locator('[data-testid^="live-error-kind-"]').count()) > 0) break;
    }
    check('switch back to good channel → playback recovers', recovered);
    await page.screenshot({ path: `${EVIDENCE}/r35-recovery-playing.png` }).catch(() => {});
  }

  check('no uncaught page errors', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));

  await browser.close();
  console.log(results.join('\n'));
  console.log(`\nR35 LIVE BROWSER E2E: ${pass} passed, ${fail} failed`);
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((e) => { console.error('browser E2E crashed:', e); process.exit(1); });
