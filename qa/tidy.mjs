// The button that puts Home in order (modules/home/tidy.ts), without a browser: many made-up Homes, and for each of
// the four ways nothing may lie on anything, nothing outside, nothing lost, and always the same answer.
import './ts.mjs';
const src = '/home/claude/nexus/application/frontend/src/modules/home';
const { tidy } = await import(`${src}/tidy.ts`), { hits, COLS, move, settle, freePlace } = await import(`${src}/grid.ts`);
/** How much of the rectangle around everything is empty, from 0 to 1. */
const empty = (list) => { const end = Math.max(0, ...list.map((b) => b.y + b.h)); return end ? 1 - list.reduce((a, b) => a + b.w * b.h, 0) / (COLS * end) : 0; };
let good = 0, bad = 0; const ok = (v, t) => { if (v) good += 1; else { bad += 1; console.log('FAIL', t); } };
let seed = 7; const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
const one = (i) => {
  const least = 2 + rnd(3), widths = [...new Set([least, least + 1 + rnd(2), least + 2 + rnd(4), rnd(4) ? 6 : 12].filter((w) => w <= COLS))].sort((a, b) => a - b), high = 4 + rnd(20);
  return { id: `w${i}`, widths, like: widths[rnd(widths.length)], high: (w) => Math.max(4, high - Math.floor(w / 3)), give: rnd(12), weight: rnd(100), used: rnd(100), topic: rnd(5) };
};
let worst = 0, slow = 0, sum = 0, n = 0;
for (let k = 0; k < 220; k += 1) {
  const list = Array.from({ length: 1 + rnd(k % 11 === 0 ? 40 : 16) }, (_, i) => one(i));
  for (const way of ['best', 'used', 'small', 'topic']) {
    const t = performance.now(), out = tidy(list, way), ms = performance.now() - t; slow = Math.max(slow, ms);
    const name = `${way} ${list.length} (${k})`;
    ok(out.length === list.length && new Set(out.map((b) => b.id)).size === list.length, `${name}: nothing lost, nothing twice`);
    ok(out.every((b) => b.x >= 0 && b.y >= 0 && b.w > 0 && b.h > 0 && b.x + b.w <= COLS), `${name}: inside the page`);
    ok(!out.some((a) => out.some((b) => hits(a, b))), `${name}: nothing on anything`);
    ok(out.every((b) => { const p = list.find((v) => v.id === b.id); return p.widths.includes(b.w) && b.h >= Math.round(p.high(b.w)); }), `${name}: only widths it can have, and high enough`);
    ok(JSON.stringify(tidy([...list].reverse(), way)) === JSON.stringify(out), `${name}: the same answer in any order`);
    const e = empty(out); worst = Math.max(worst, e); if (list.length > 5) { sum += e; n += 1; }
  }
}
// What a person really has on Home: no hole at all.
const real = { art: [[4, 5, 6], 4, 22, 14, 84, 2], telemetry: [[6, 7, 8, 9, 12], 8, 22, 10, 88, 2], next: [[2, 3, 4, 5, 6], 4, 8, 6, 80, 0], ring: [[2, 3, 4], 2, 8, 3, 60, 0], list: [[3, 4, 5, 6], 4, 12, 8, 58, 0], downloads: [[4, 5, 6, 8, 12], 6, 7, 6, 56, 4], vault: [[4, 5, 6, 8], 6, 5, 5, 36, 3], dock: [[8, 10, 12], 12, 6, 2, 50, 3], recent: [[6, 8, 10, 12], 12, 9, 3, 44, 4], clock: [[2, 3, 4], 2, 8, 4, 66, 0], weather: [[2, 3, 4, 6], 4, 8, 6, 70, 0], todo: [[3, 4, 5, 6], 4, 12, 20, 62, 1], note: [[2, 3, 4, 5, 6], 3, 8, 20, 40, 1], cpu: [[2, 3, 4], 2, 8, 3, 48, 2], ram: [[2, 3, 4], 2, 8, 3, 46, 2] };
const piece = (id) => { const [widths, like, h, give, weight, topic] = real[id]; return { id, widths, like, high: () => h, give, weight, used: 0, topic }; };
for (const names of [['next', 'ring', 'list', 'art', 'telemetry', 'downloads', 'vault', 'dock', 'recent'], Object.keys(real), ['clock', 'weather', 'next', 'todo', 'note'], ['art', 'telemetry', 'dock']]) {
  const out = tidy(names.map(piece)); ok(empty(out) < 0.02, `${names.length} real ones: ${(empty(out) * 100).toFixed(1)}% empty`);
  ok(Math.min(...out.filter((b) => ['next', 'telemetry', 'art', 'weather', 'clock'].includes(b.id)).map((b) => b.y)) === 0, 'what matters most is at the top');
}
// The everyday page on other computers: the blocks of NEXUS are as high as what is in them, and with some heights a way left a hole (until 1.0.0.81).
for (const way of ['best', 'used', 'small', 'topic']) for (let t = 16; t < 30; t += 1) for (const d of [5, 7, 9]) for (const v of [4, 6, 8]) for (const q of [5, 7, 9]) {
  const P = (id, widths, like, high, give, weight, topic) => ({ id, widths, like, high: typeof high === 'number' ? () => high : high, give, weight, used: 0, topic }), out = tidy([P('art', [4], 4, 20, 16, 88, 1), P('telemetry', [6, 7, 8, 9, 10, 12], 8, (w) => (w < 8 ? t + 2 : t), 10, 86, 2), P('next', [2, 3, 4, 5, 6], 4, 8, 6, 80, 0), P('weather', [2, 3, 4, 5, 6], 4, 8, 6, 70, 0), P('clock', [2, 3, 4], 2, 8, 4, 62, 0), P('focus', [2, 3, 4], 2, 8, 4, 54, 0), P('downloads', [4, 5, 6, 8, 12], 6, d, 6, 57, 4), P('vault', [3, 4, 5, 6, 8, 12], 6, v, 5, 34, 3), P('quick', [6, 8, 10, 12], 12, (w) => (w < 8 ? q + 6 : w < 12 ? q + 4 : q), 2, 48, 3), P('recent', [4, 6, 8, 12], 12, 9, 3, 45, 4)], way);
  ok(empty(out) < 0.06, `everyday, ${way}, heights ${t} ${d} ${v} ${q}: ${(empty(out) * 100).toFixed(1)}% empty`);
}
ok(tidy([]).length === 0, 'an empty Home stays empty');
// The hand: whatever is moved where, nothing ends on anything else.
for (let k = 0; k < 400; k += 1) {
  let list = tidy(Array.from({ length: 3 + rnd(9) }, (_, i) => one(i)));
  for (let m = 0; m < 6; m += 1) { const b = list[rnd(list.length)]; list = move(list, b.id, { x: rnd(COLS), y: rnd(60), w: 2 + rnd(10), h: 4 + rnd(20) }); }
  ok(!list.some((a) => list.some((b) => hits(a, b))) && list.every((b) => b.x + b.w <= COLS && b.y >= 0), `moved about (${k})`);
  const grown = settle(list, Object.fromEntries(list.map((b) => [b.id, 4 + rnd(24)]))); ok(!grown.some((a) => grown.some((b) => hits(a, b))), `grown (${k})`);
  const p = { id: 'new', ...freePlace(list, 3, 8), w: 3, h: 8 }; ok(!list.some((b) => hits(b, p)) && p.x + 3 <= COLS, `a free place (${k})`);
}
console.log(`tidy: ${good} ok, ${bad} failed; empty ${((sum / n) * 100).toFixed(1)}% on average, at worst ${(worst * 100).toFixed(0)}%; the longest took ${slow.toFixed(0)} ms`); process.exit(bad ? 1 : 0);
