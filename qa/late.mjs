// The engine answers late, in another order, or not at all, and the page is asked for something else meanwhile: what is seen is always the
// last thing that was asked for. With ./nexus demo; the answers of the commands under test are made here, as slow as they have to be.
//   node late.mjs
import { launch, BASE, rpc, setTheme, soon } from './lib.mjs';
let good = 0, bad = 0; const ok = (v, m, x = '') => { v ? good++ : bad++; console.log(v ? '  ok  ' : '  FAIL', m, v ? '' : x); }, wait = (ms) => new Promise((r) => setTimeout(r, ms));
await setTheme('nexus', 'dark', { reduced_motion: true }); const b = await launch(), errs = [];
/** A page whose engine does as told: on[cmd](args) gives [ms, answer] or [ms, null, why not]. The rest comes from the demo. */
const open = async (hash, on) => {
  const c = await b.newContext({ viewport: { width: 1320, height: 860 } }), p = await c.newPage(), asked = []; p.on('pageerror', (e) => errs.push(`${hash}: ${e.message}`));
  await p.route('**/api/rpc', async (r) => { const q = r.request().postDataJSON() ?? {}; asked.push(q); if (!on[q.cmd]) return r.fallback(); const [ms, data, no] = on[q.cmd](q.args ?? {}); await wait(ms); return r.fulfill({ json: no ? { ok: false, error: { code: 'TEST', message: no } } : { ok: true, data } }).catch(() => undefined); });
  await p.goto(`${BASE}/#${hash}`); const of = (cmd) => asked.filter((q) => q.cmd === cmd).map((q) => q.args); return { p, c, of, t: (x) => p.getByTestId(x) };
};

{ // Temp Number: two countries, then two sources, the first one slower
  const land = (source_id, code, name) => ({ source_id, code, name, dial_code: '+1', flag: '', numbers_count: 3, listing_path: '' });
  const { p, c, t } = await open('tempnumber', { tempnumber_numbers: (a) => [a.country_code === 'US' ? 700 : 20, [{ source_id: a.source_id, e164: `+100${a.country_code}`, country_code: a.country_code, display: `number of ${a.country_code}`, ref_path: '', last_activity: '' }]], tempnumber_countries: (a) => [a.source_id === 'smstome' ? 20 : 700, [land(a.source_id, 'US', `States of ${a.source_id}`), land(a.source_id, 'GB', `Kingdom of ${a.source_id}`)]] });
  await t('tempnumber-tab-explorer').click(); await t('tempnumber-country-US').click(); await t('tempnumber-country-GB').click(); await wait(1000); const seen = await t('tempnumber-numbers-panel').innerText(); ok(/number of GB|100GB/.test(seen) && !/number of US|100US/.test(seen), 'Temp Number: the numbers of the country pressed last', seen.slice(0, 200));
  const pick = t('tempnumber-source-select'), all = await pick.locator('option').evaluateAll((l) => l.map((o) => o.value)), other = all.find((x) => x !== 'smstome');
  if (other) { await pick.selectOption(other); await wait(60); await pick.selectOption('smstome'); await wait(1000); const list = await t('tempnumber-country-grid').innerText(); ok(/States of smstome/.test(list) && !list.includes(`of ${other}`), 'and the countries of the source chosen last', list.slice(0, 160)); }
  await c.close();
}
const one = (await rpc('live_channels')).channels[0], chan = (id, playlist_id = 'p1') => ({ ...one, id, playlist_id, name: `channel ${id}`, favorite: false });
{ // NEXUS LIVE: a search, a list taken away, the guide, a page that does not come
  const on = { live_channels: (a) => [a.search === 'a' ? 900 : 20, { total: 1, channels: [chan(a.search ?? 'all')] }] }, { p, c, t, of } = await open('live', on), list = () => t('nexus-live-catalog').innerText();
  await t('live-channel-all').waitFor(); await t('live-search').fill('a'); await soon(() => of('live_channels').some((a) => a.search === 'a')); await t('live-search').fill('ab'); await t('live-channel-ab').waitFor(); await wait(1000); ok(/channel ab/.test(await list()), 'LIVE: the channels of the last search', await list());
  await t('live-search').fill(''); await t('live-channel-all').waitFor(); const guide = (id) => ({ channel_id: id, channel_name: '', tvg_id: '', now: { title: `on ${id}`, start: new Date(Date.now() - 6e5).toISOString(), stop: null }, next: null });
  on.live_channels = (a) => [20, { total: 2, channels: [1, 2].map((n) => chan(`${a.group ?? 'any'}-${n}`)) }]; on.live_epg_now = (a) => [10, { entries: a.channel_ids.map(guide) }];
  await t('live-filter-group').selectOption('Film'); await t('live-channel-Film-1').waitFor(); ok(await soon(async () => /on Film-1/.test(await list()) && /on Film-2/.test(await list()), 3000), 'what is on now, also when as many channels take the place of the others', await list());
  await t('live-filter-group').selectOption('Sport'); await t('live-channel-Sport-1').waitFor(); ok(await soon(async () => /on Sport-2/.test(await list()), 3000), 'and again'); await t('live-filter-group').selectOption('');
  let there = 2; const lists = (await rpc('live_playlists_list')).playlists; on.live_playlists_list = () => [5, { playlists: lists.slice(0, there) }]; on.live_playlist_remove = () => { there = 1; return [20, {}]; }; on.live_channels = () => [20, { total: 1, channels: [chan(there === 2 ? 'of-both' : 'of-one')] }];
  await t(`live-manage-${lists[1].id}`).click(); await t('live-manage-remove').click(); await p.getByRole('dialog').last().getByRole('button', { name: /remove/i }).click(); ok(await t('live-channel-of-one').waitFor({ timeout: 4000 }).then(() => true, () => false), 'a list that is removed takes its channels along', await list());
  on.live_channels = (a) => (a.offset ? [20, null, 'The disk does not answer.'] : [20, { total: 500, channels: Array.from({ length: 60 }, (_, i) => chan(`n${i}`)) }]); await t('live-search').fill('many'); await t('live-channel-n59').scrollIntoViewIfNeeded(); await t('live-again').waitFor(); await t('live-again').scrollIntoViewIfNeeded(); await wait(1500); const n = of('live_channels').filter((a) => a.offset).length;
  ok(n === 1, 'a page that does not come is asked for once, not over and over', `${n} times`); on.live_channels = (a) => [20, { total: 62, channels: [chan('late-1'), chan('late-2')].map((x) => ({ ...x, id: `${x.id}-${a.offset}` })) }]; await t('live-again').click(); ok(await soon(async () => /channel late-2/.test(await list())), 'and comes with "Try again"'); await c.close();
}
{ // Temp Mail: closed while it was still opening; one that does not open
  const on = { tempmail_get_message: () => [700, null, 'late'] }, { p, c, t } = await open('tempmail', on), rows = p.locator('[data-testid^="tempmail-msg-row-"]'); await rows.first().waitFor(); const detail = await rpc('tempmail_get_message', { message_id: (await rows.first().getAttribute('data-testid')).replace('tempmail-msg-row-', '') });
  on.tempmail_get_message = () => [700, detail]; await rows.first().click(); await wait(120); await p.locator('body').click({ position: { x: 5, y: 5 } }).catch(() => undefined); await p.keyboard.press('Escape'); await wait(1100); ok(await t('tempmail-message-detail').count() === 0, 'Temp Mail: a mail closed while it was opening stays closed');
  on.tempmail_get_message = () => [20, detail]; await rows.first().click(); await t('tempmail-message-detail').waitFor(); on.tempmail_get_message = () => [20, null, 'It is gone.']; await rows.nth(1).click(); ok(await soon(async () => (await p.locator('[data-testid^="tempmail-msg-row-"][aria-pressed="true"]').count()) === 0 && (await t('tempmail-message-detail').count()) === 0, 3000), 'one that does not open is not chosen beside another that is shown'); await c.close();
}
{ // Download Manager: "Back" while a page is read; links that are refused
  const on = { downloads_page: (a) => [700, { url: a.url, title: 'late page', stopped: null, files: [{ url: `${a.url}/a.zip`, name: 'a.zip', kind: 'Archives', size: null }] }], downloads_enqueue: (a) => (/bad/.test(a.url) ? [10, null, 'Refused.'] : [10, { id: a.url }]) }, { p, c, t, of } = await open('downloads', on);
  await t('dl-new-btn').click(); await t('dl-modal-url-input').fill('https://example.com/files'); await t('dl-find').click(); await p.getByRole('button', { name: 'Back', exact: true }).click(); await wait(1100); ok(await t('dl-modal-url-input').isVisible() && !/late page/.test(await p.getByRole('dialog').innerText()), 'Download Manager: "Back" is back, also when the page has been read');
  await t('dl-modal-url-input').fill('https://a.example/1.zip\nhttps://b.example/bad.zip\nhttps://c.example/3.zip'); await t('dl-modal-submit-btn').click(); await soon(() => of('downloads_enqueue').length === 3); ok(await soon(async () => (await t('dl-modal-url-input').inputValue()) === 'https://b.example/bad.zip', 3000), 'the link that was refused stays, to be put right', await t('dl-modal-url-input').inputValue().catch(() => 'closed')); await c.close();
}
{ // Study: "Simpler" is slow, and the next question is asked for
  const { p, c, t } = await open('ai', { study_explain: () => [900, { simple: 'words about the question before' }] }); await t('ai-part-study').click(); await t('study-begin').click(); await t('study-unknown').click(); await t('study-told').waitFor(); await t('study-explain').click(); await wait(80); await t('study-next').click(); await t('study-input').waitFor();
  ok(await soon(async () => t('study-input').isEnabled(), 400), 'Study: the next question can be answered at once'); await wait(1100); await t('study-unknown').click(); await t('study-told').waitFor(); ok(!/question before/.test(await t('study-told').innerText()), 'and is not explained with the words about the one before'); await c.close();
}
{ // System Cleaner: how far it is, told after the end
  const report = await rpc('cleaner_scan'), { c, t } = await open('cleaner', { cleaner_scan: () => [430, report], cleaner_scan_progress: () => [400, { scanning: true, bytes_walked: 1000, files_scanned: 5 }] }); await t('cleaner-start-btn').click(); await t('cleaner-live-progress').waitFor(); await wait(1600);
  ok(await t('cleaner-live-progress').count() === 0 && await t('cleaner-summary').count() === 1, 'System Cleaner: when it is over it is over, also if the last "how far" comes later'); await c.close();
}
ok(!errs.length, 'no errors on the way', errs[0]); await rpc('settings_reset'); await b.close(); console.log(`\n${good} ok, ${bad} failed`); process.exit(bad ? 1 : 0);
