// How an answer of NEXUS AI is read (utils/markdown.ts, utils/latex.ts) and drawn (components/AiMarkdown.tsx): numbered lists that go on counting,
// lists inside lists, tables, prices that are not formulas, formulas that are. First alone, also with thousands of texts made by chance (nothing may
// break, hang or get lost); then in the page, in light and dark, with a piece of code that is tried.
//   node ai_text.mjs [alone]        the second part on the demo
import { createRequire } from 'node:module'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { fileURLToPath, pathToFileURL } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url)), front = [here + '/../application/frontend', here + '/../../application/frontend'].find((d) => fs.existsSync(d + '/src/utils/markdown.ts'));
const need = createRequire(front + '/package.json'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aitext-')), file = path.join(dir, 't.mjs');
await need('esbuild').build({ stdin: { contents: "export * from './src/utils/markdown'; export * from './src/utils/latex';", resolveDir: front, loader: 'ts' }, bundle: true, format: 'esm', outfile: file, logLevel: 'error' });
const { blocksOf, inlineOf, plainOf, numbersOf, mathOf } = await import(pathToFileURL(file)); fs.rmSync(dir, { recursive: true });
let bad = 0, good = 0; const ok = (v, m, x = '') => { v ? good++ : bad++; console.log(v ? '  ok  ' : '  FAIL', m, v ? '' : typeof x === 'string' ? x : JSON.stringify(x)); };
/** The shape of a text in a few letters: ol3(a b) is a numbered list from 3 with two points. */
const brief = (bs) => bs.map((b) => ({ code: () => `code[${b.language}|${b.code.replace(/\n/g, '/')}${b.incomplete ? '…' : ''}]`, math: () => `math[${b.expr}]`, rule: () => 'rule', title: () => `h${b.level}[${b.text}]`, table: () => `table[${b.head.join('|')};${b.align.map((a) => a?.[0] ?? '-').join('')};${b.rows.map((r) => r.join('|')).join('/')}]`, quote: () => `quote(${brief(b.blocks)})`, list: () => `${b.ordered ? `ol${b.start}` : 'ul'}(${b.items.map((i) => `${i.done === null ? '' : i.done ? '[x]' : '[ ]'}${brief(i.blocks)}`).join('; ')})`, text: () => b.text.replace(/\n/g, '/') })[b.kind]()).join(' ');
const reads = (name, src, want) => { const got = brief(blocksOf(src)); ok(got === want, name, `\n         wanted ${want}\n         got    ${got}`); };
const T = '```';

reads('points with an empty line between them go on counting', '1. uno\n\n2. due\n\n3. tre', 'ol1(uno; due; tre)');
reads('and with a piece of code between them', `1. uno\n${T}sh\nls\n${T}\n2. due`, 'ol1(uno) code[sh|ls] ol2(due)');
reads('code that belongs to a point stays in it', `1. uno\n   ${T}sh\n   ls -l\n     x\n   ${T}\n2. due`, 'ol1(uno code[sh|ls -l/  x]; due)');
reads('points under a number, two spaces further', '1. uno\n  - a\n  - b\n2. due', 'ol1(uno ul(a; b); due)');
reads('three spaces, with empty lines', '1. uno\n\n   - a\n\n   - b\n\n2. due', 'ol1(uno ul(a; b); due)');
reads('four spaces and a third level', '- uno\n    - a\n        - x\n    - b\n- due', 'ul(uno ul(a ul(x); b); due)');
reads('points that are not moved do not lose the count', '1. uno\n- a\n- b\n2. due', 'ol1(uno) ul(a; b) ol2(due)');
reads('a tab is a level too', '- uno\n\t- a\n- due', 'ul(uno ul(a); due)');
reads('a second paragraph of a point', '1. uno\n\n   ancora uno\n\n2. due\n\nfine', 'ol1(uno ancora uno; due) fine');
reads('a list from ten', '10. dieci\n11. undici', 'ol10(dieci; undici)');
reads('things to tick off', '- [x] fatto\n- [ ] da fare', 'ul([x]fatto; [ ]da fare)');
reads('a year at the start of a line is not a list', 'È nato nel\n1946. Poi è partito', 'È nato nel/1946. Poi è partito');
reads('a list right under a text', 'Serve:\n- pane\n- latte', 'Serve: ul(pane; latte)');
reads('a language with a sign in its name', `${T}c#\nint x;\n${T}`, 'code[c#|int x;]'); reads('words after the language', `${T}js title="a.js"\nx\n${T}`, 'code[js|x]'); reads('code that is still being written', `${T}py\nprint(1`, 'code[py|print(1…]');
reads('a longer fence keeps the shorter one inside', `${T}\`\`md\n${T}js\nx\n${T}\n${T}\`\``, `code[md|${T}js/x/${T}]`); reads('fences of tildes', '~~~\na\n~~~', 'code[|a]');
reads('a table with its sides', '| A | B |\n|:--|--:|\n| 1 | 2 |\n| 3 | 4 |', 'table[A|B;lr;1|2/3|4]'); reads('a table without sides, with a bar inside', 'A | B\n---|:-:\na \\| b | `x|y`', 'table[A|B;-c;a | b|`x|y`]');
reads('titles', '# Uno\n### C# e altro\n## Due ##', 'h1[Uno] h3[C# e altro] h2[Due]'); reads('a rule is not a list', 'a\n\n---\n\n* * *\nb', 'a rule rule b');
reads('a list inside words of others', '> Dice:\n> - a\n> - b\n\nfine', 'quote(Dice: ul(a; b)) fine');
reads('formulas on their own line', '$$x^2$$\nciao\n\\[\n a+b\n\\]\nfine', 'math[x^2] ciao math[a+b] fine'); reads('a formula still being written', '$$\\frac{a}', 'math[\\frac{a}]');

const line = (s) => inlineOf(s).map(function say(x) { return x.t === 'text' ? x.s : x.t === 'br' ? '⏎' : x.t === 'link' ? `<${x.href ?? 'none'}: ${x.kids.map(say).join('')}>` : `${x.t}(${x.kids ? x.kids.map(say).join('') : x.s})`; }).join('');
const says = (name, src, want) => { const got = line(src); ok(got === want, name, `\n         wanted ${want}\n         got    ${got}`); };
says('a link with brackets in its address', '[Rust](https://it.wikipedia.org/wiki/Rust_(linguaggio)) ok', '<https://it.wikipedia.org/wiki/Rust_(linguaggio): Rust> ok');
says('an address in the text, without the dot after it', 'Vedi https://example.com/a?b=1. E (https://x.org/y) qui.', 'Vedi <https://example.com/a?b=1: https://example.com/a?b=1>. E (<https://x.org/y: https://x.org/y>) qui.');
says('no address that runs something', '[x](javascript:alert(1)) [y](file:///etc/passwd) [z](data:text/html,a)', '<none: x> <none: y> <none: z>');
says('prices are not formulas', 'Costa $5 e quello 10$, oppure $20.', 'Costa $5 e quello 10$, oppure $20.'); says('nor from … to …', 'da $5/$10 a $7', 'da $5/$10 a $7');
says('formulas in the text', 'vale $x^2$ e \\(a_1\\).', 'vale math(x^2) e math(a_1).'); says('a formula with a name in it', 'in $O(n log n)$ passi', 'in math(O(n log n)) passi');
says('bold, italic and both', '**a** *b* ***c*** __d__ _e_ ~~f~~', 'b(a) i(b) b(i(c)) b(d) i(e) del(f)'); says('a bold with an italic inside', '**a *b* c**', 'b(a i(b) c)');
says('names with _ and sums with * stay as they are', 'nome_di_file e 2 * 3 * 4', 'nome_di_file e 2 * 3 * 4'); says('signs that are only signs', '1\\. \\*no\\* \\$5', '1. *no* $5');
says('code with a sign inside', '`a*b*c` e ``x`y``', 'code(a*b*c) e code(x`y)'); says('the few tags AIs write', 'H<sub>2</sub>O<br>m<sup>2</sup> <script>x</script>', 'Hsub(2)O⏎msup(2) <script>x</script>');
ok(plainOf('**a** [b](https://x.y) `c`') === 'a b c', 'the words alone');

const column = (name, c, want) => { const got = numbersOf(c); ok(JSON.stringify(got) === JSON.stringify(want), name, `${JSON.stringify(got)}`); };
column('decimals with a comma', ['3,5 kg', '12 kg'], [3.5, 12]); column('thousands with a comma', ['1,234', '5,678'], [1234, 5678]); column('thousands with a dot, decimals with a comma', ['1.234,50 €', '99,00 €'], [1234.5, 99]); column('and the other way round', ['$1,234.50', '$99.00'], [1234.5, 99]);
column('two units are not one column', ['1 GB', '500 MB'], null); column('k and nothing', ['10k', '500'], [10000, 500]); column('per cent, bold', ['**12.5%**', '8%'], [12.5, 8]); column('below nought', ['−5', '3'], [-5, 3]); column('no numbers', ['a', '2'], null); column('dates', ['2026-12-01', '2026-12-02'], null);

const marks = (n) => (n.text !== undefined ? n.text : `${n.tag === 'mrow' || n.tag === 'math' ? '' : n.tag.replace('m', '')}(${(n.kids ?? []).map(marks).join(' ')})`), formula = (name, src, want) => { const got = marks(mathOf(src)); ok(got === want, name, `\n         wanted ${want}\n         got    ${got}`); };
formula('brackets that grow (they became "≤ft(")', '\\left( \\frac{a}{b} \\right)', '((( frac(a b) )))'); formula('⊆ and ← (they became "⊂eq" and "≤ftarrow")', 'A \\subseteq B \\leftarrow C', '((A ⊆ B ← C))');
formula('a half, without brackets', '\\frac12', '(frac(1 2))'); formula('roots', '\\sqrt{x} + \\sqrt[3]{y}', '((sqrt(x) + root(y 3)))'); formula('a sum with its limits', '\\sum_{i=1}^{n} i', '((underover(∑ (i = 1) n) i))');
formula('powers and indexes', 'E = mc^2, v_0^{2}, 90^\\circ', '((E = m sup(c 2) , subsup(v 0 2) , sup(90 °)))'); formula('words inside', 'v = \\frac{\\Delta s}{\\Delta t}\\ \\text{m/s}', '((v = frac((Δ s) (Δ t)) space() m/s))');
formula('a grid of numbers', '\\begin{pmatrix}1&2\\\\3&4\\end{pmatrix}', '((( table(tr(td(1) td(2)) tr(td(3) td(4))) )))'); formula('cases', '\\begin{cases} x & x>0 \\\\ -x & x<0 \\end{cases}', '(({ table(tr(td(x) td(x > 0)) tr(td(− x) td(x < 0)))))');
formula('two lines', 'a &= b \\\\ c &= d', '(table(tr(td(a) td(= b)) tr(td(c) td(= d))))'); formula('chemistry', '\\ce{2H2 + O2 -> 2H2O}', '((2 sub(H 2) space() + space() sub(O 2) space() → space() 2 sub(H 2) O))');
formula('a name nobody knows is not lost', '\\pippo{x} + 1', '((pippo x + 1))'); formula('a formula without its end', '\\frac{a}{\\sqrt{b', '(frac(a sqrt(b)))');

// Texts made by chance: every word must still be there, and no text may take long. The words are the letters x to z with a number, so that no sign makes them.
let seed = 7; const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
const bits = ['\n', '\n\n', '\n- ', '\n  - ', '\n1. ', '\n   2. ', '\n> ', '\n# ', `\n${T}\n`, `\n${T}js\n`, '\n| ', ' | ', '\n|---|---|\n', '**', '*', '_', '__', '~~', '`', '``', '$', '$$', '\\(', '\\)', '\\[', '\\]', '[', '](', ')', '(', '<br>', '<sub>', '</sub>', '\\', '\t', '    ', ' ', ' ', ' ', 'https://', '!', '[ ] ', '---', '\n---\n', '{', '}', '^', '&', ':-:', '’', '🙂', 'è'];
const allWords = (bs) => bs.map((b) => (b.kind === 'code' ? `${b.language} ${b.code}` : b.kind === 'math' ? b.expr : b.kind === 'table' ? [...b.head, ...b.rows.flat()].join(' ') : b.kind === 'list' ? b.items.map((i) => allWords(i.blocks)).join(' ') : b.kind === 'quote' ? allWords(b.blocks) : b.kind === 'rule' ? '' : b.text)).join(' ');
const spoken = (all) => all.map((x) => ('kids' in x ? `${x.href ?? ''} ${spoken(x.kids)}` : x.s ?? '')).join(' ');
let lost = [], slow = 0, broke = null, n = 0; const t0 = Date.now();
for (; n < 6000 && !broke; n += 1) {
  let s = ''; const words = []; for (let i = 0; i < 4 + rnd(40); i += 1) { if (rnd(3) === 0) { const w = `xyz${1000 + n * 50 + i}`; words.push(w); s += w; } else s += bits[rnd(bits.length)]; }
  const t = performance.now();
  try { const bs = blocksOf(s), all = allWords(bs), said = spoken(inlineOf(s)); for (const w of words) if (!all.includes(w)) lost.push(['blocks', w, s]); else if (!said.includes(w) && !new RegExp(`\\]\\(\\s*<?[^)]*${w}`).test(s)) lost.push(['line', w, s]); JSON.stringify(mathOf(s)); } catch (e) { broke = [e.message, s]; }
  slow = Math.max(slow, performance.now() - t);
}
ok(!broke, `${n} texts made by chance: none breaks it`, broke); ok(!lost.length, 'no word gets lost', `${lost.length}: ${JSON.stringify(lost[0])}`); ok(slow < 60, `none takes long (${slow.toFixed(0)} ms the slowest, ${Date.now() - t0} ms all)`);
const long = 'parola **ancora ' .repeat(4000), deep = '> '.repeat(4000) + 'x', roots = '\\sqrt'.repeat(20000), marksOnly = '*'.repeat(20000), t1 = performance.now();
for (const s of [long, deep, `${'- '.repeat(3000)}x`, marksOnly, '['.repeat(20000), '$x'.repeat(8000), `|${'a|'.repeat(5000)}\n|${'-|'.repeat(5000)}`]) { blocksOf(s).forEach((b) => b.kind === 'text' && inlineOf(b.text)); } mathOf(roots);
ok(performance.now() - t1 < 3000, 'nor a text without end', `${(performance.now() - t1).toFixed(0)} ms`);

if (process.argv[2] !== 'alone') {
  const { launch, setTheme, rpc, BASE, soon } = await import('./lib.mjs'); const { mock } = await import('./look.mjs'); const { full } = await import('./demo_data.mjs'); fs.mkdirSync('s43', { recursive: true });
  const answer = ['## Il moto uniforme', 'La velocità è $v = \\frac{\\Delta s}{\\Delta t}$: se la **distanza** è `120 km` e il tempo 2 ore, allora:', '$$v = \\frac{120\\ \\text{km}}{2\\ \\text{h}} = 60\\ \\text{km/h}$$', '1. Scrivi i dati', '', '2. Scegli la formula:', '   - se manca il tempo, $t = \\frac{s}{v}$', '   - se manca lo spazio, $s = v \\cdot t$', '     - e poi controlla le unità', '', '3. Prova con il computer:', '', `${T}js`, '// quanto ci mette', 'const s = 120, v = 60;', 'console.log("ore", s / v); return s / v;', T, '', '4. Controlla il risultato', '', '- [x] unità giuste', '- [ ] arrotondato', '', '| Mezzo | Consumo | Prezzo |', '|:--|--:|:-:|', '| Auto | 5,5 L | € 9 |', '| Camion | 30 L | € 50 |', '| Bus | 25 L | € 41 |', '', '> **Nota:** *mai* dividere per zero, vedi [qui](https://it.wikipedia.org/wiki/Zero_(numero)).', '', '$$x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a} \\qquad \\sum_{i=1}^{n} i = \\frac{n(n+1)}{2} \\qquad \\begin{cases} x + y = 3 \\\\ x - y = 1 \\end{cases} \\qquad \\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix}$$', '', '### Verified nothing', '- **Numero**: `77`', '', '### Verified Unit Conversion', '- **Result**: `120` km/h'].join('\n');
  const base = full.ai_get_conversation(), conv = { ...base, messages: [base.messages[0], { ...base.messages[1], content: answer, metadata: { ...base.messages[1].metadata, tools: [{ tool: 'units', title: 'Units', summary: '33.33 m/s = 120 km/h', duration_ms: 1, verified: true }] } }] };
  const b = await launch();
  for (const tm of ['nexus-dark', 'nexus-light', 'gold-dark', 'classic-light']) {
    const [t, m] = tm.split('-'); await setTheme(t, m, { reduced_motion: false }); const p = await (await b.newContext({ viewport: { width: 1280, height: 900 } })).newPage(), errs = []; p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (x) => { if (x.type() === 'error' && !/accounts.google|Failed to load|ERR_/.test(x.text())) errs.push(x.text().slice(0, 200)); });
    await mock(p, { ai_get_conversation: () => conv }); await p.goto(`${BASE}/#ai`); await p.getByTestId('ai-conv-item').first().locator('button').first().click(); const am = p.locator('.am').last(); await am.getByTestId('ai-code-block').waitFor({ timeout: 20000 });
    const seen = await am.evaluate((e) => ({ ols: [...e.querySelectorAll('ol')].map((o) => [o.start, o.children.length]), inner: e.querySelectorAll('ol ul ul li').length, frac: [...e.querySelectorAll('mfrac')].map((f) => { const [a, z] = [...f.children].map((x) => x.getBoundingClientRect()); return a.bottom <= z.top + 1 && a.height > 3; }), grid: e.querySelectorAll('mtable').length, link: e.querySelector('blockquote a')?.href, right: getComputedStyle(e.querySelectorAll('td')[1]).textAlign, wide: e.scrollWidth - e.clientWidth, checked: [...e.querySelectorAll('[data-testid="ai-verified-callout"]')].map((x) => x.innerText.replace(/\s+/g, ' ')), titles: [...e.querySelectorAll('h3, h4, h5')].map((x) => x.innerText) }));
    ok(JSON.stringify(seen.ols) === '[[1,3],[4,1]]', `${tm}: the count goes on after the code`, seen.ols); ok(seen.inner === 1, `${tm}: a point of the third level`); ok(seen.frac.length === 5 && seen.frac.every(Boolean), `${tm}: ${seen.frac.length} fractions, one thing over the other`, seen.frac); ok(seen.grid === 2 && seen.link === 'https://it.wikipedia.org/wiki/Zero_(numero)' && seen.right === 'right' && seen.wide <= 1, `${tm}: grids, link, columns`, seen);
    ok(seen.checked.length === 1 && /Unit Conversion/.test(seen.checked[0]) && seen.titles.some((x) => /Verified nothing/.test(x)), `${tm}: checked only what a tool really checked`, [seen.checked, seen.titles]);
    await p.screenshot({ path: `s43/ai-text-${tm}.jpg`, type: 'jpeg', quality: 86 }); await am.evaluate((e) => e.querySelector('table').scrollIntoView({ block: 'center' })); await p.waitForTimeout(300); await p.screenshot({ path: `s43/ai-text-${tm}-b.jpg`, type: 'jpeg', quality: 86 });
    if (tm === 'nexus-dark') {
      await am.getByTestId('ai-table-chart-toggle').click(); const w = await am.locator('.am-chart i').evaluateAll((all) => all.map((i) => i.style.getPropertyValue('--w'))); ok(w.length === 3 && Math.abs(parseFloat(w[0]) - 18.33) < 0.1 && w[1] === '100%', 'in the chart 5,5 is five and a half', w);
      const run = async () => { await am.getByTestId('ai-code-run-btn').click(); await p.getByTestId('ai-code-confirm-run-btn').click(); await p.getByTestId('ai-sandbox-console').waitFor(); }; await run();
      ok(await soon(async () => /ore 2\s*→ 2/.test(await p.getByTestId('ai-sandbox-console').innerText())), 'the code is tried and says what it does', await p.getByTestId('ai-sandbox-console').innerText()); await p.waitForTimeout(3400); ok(!/top/i.test(await p.getByTestId('ai-sandbox-console').innerText()), 'and when it has finished nobody says it was stopped', await p.getByTestId('ai-sandbox-console').innerText());
      ok(await p.evaluate(() => document.querySelectorAll('iframe[src^="/sandbox.html"]').length) === 0, 'and its page is closed');
    }
    ok(!errs.length, `${tm}: no errors`, errs[0]); await p.context().close();
  }
  // What NEXUS puts right stands in a box of its own, but only when NEXUS says that it did.
  for (const status of ['self_corrected', 'verified']) {
    const text = 'Fa 70.\n\n---\n\n### Controllato da NEXUS\n\n3,5 × 2 = **7**\n\n- e poi un punto', said = { ...conv, messages: [base.messages[0], { ...base.messages[1], content: text, metadata: { ...base.messages[1].metadata, tools: [], verification: { ...base.messages[1].metadata?.verification, status, evidence: [], confirmed_errors: [] } } }] };
    const p = await (await b.newContext({ viewport: { width: 1280, height: 900 } })).newPage(); await mock(p, { ai_get_conversation: () => said }); await p.goto(`${BASE}/#ai`); await p.getByTestId('ai-conv-item').first().locator('button').first().click(); const am = p.locator('.am').last(); await am.getByText('Controllato da NEXUS').waitFor({ timeout: 20000 });
    const got = await am.evaluate((e) => ({ box: e.querySelector('[data-testid="ai-verified-callout"]')?.innerText.replace(/\s+/g, ' ').trim(), rule: e.querySelectorAll('hr').length, first: e.firstElementChild.innerText }));
    ok(status === 'verified' ? !got.box && got.rule === 1 : got.box === 'Controllato da NEXUS 3,5 × 2 = 7 e poi un punto' && got.rule === 0 && got.first === 'Fa 70.', `${status}: ${status === 'verified' ? 'no box for words that only look like it' : 'the box holds what was put right'}`, got);
    if (status === 'self_corrected') await p.screenshot({ path: 's43/ai-text-corrected.jpg', type: 'jpeg', quality: 86 }); await p.context().close();
  }
  await b.close(); await rpc('settings_reset');
}
console.log(`\n${good} ok, ${bad} failed`); if (bad) process.exitCode = 1;
