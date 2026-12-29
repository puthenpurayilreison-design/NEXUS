// What the build takes away from the styles. Every (condition, selector, property) of src/styles is looked for in the built page, both read by the
// same browser. "-webkit-x; x; -webkit-x" came out as "-webkit-x" alone, which Chrome does not know: for many versions no window that floats was
// frosted in the glass theme, and what was behind it could be read through it.
//   node built.mjs      (no demo needed: it reads the files of src/styles and web-bundle)
import fs from 'node:fs'; import path from 'node:path'; import { launch } from './lib.mjs';
const FE = ['../application/frontend', '../../application/frontend'].map((d) => path.resolve(import.meta.dirname, d)).find((d) => fs.existsSync(d));
const all = (dir) => fs.readdirSync(dir).filter((f) => f.endsWith('.css')).map((f) => [f, fs.readFileSync(path.join(dir, f), 'utf8')]);
const b = await launch(), p = await b.newPage(); await p.goto('about:blank');
/** Every declaration the browser understands, one line each: file, conditions, one selector, property, value. */
const read = (list) => p.evaluate((files) => {
  const out = [], st = document.head.appendChild(document.createElement('style'));
  const split = (s) => { const r = []; let deep = 0, q = '', c = ''; for (const ch of s) { if (q) { c += ch; if (ch === q) q = ''; } else if (ch === ',' && !deep) { r.push(c); c = ''; } else { if (ch === '"' || ch === "'") q = ch; if ('(['.includes(ch)) deep += 1; if (')]'.includes(ch)) deep -= 1; c += ch; } } return [...r, c]; };
  const walk = (f, rules, at) => { for (const r of rules) { if (r.selectorText !== undefined && r.style) { for (const s of split(r.selectorText)) for (const k of r.style) out.push([f, at, s.trim(), k, r.style.getPropertyValue(k)]); if (r.cssRules?.length) walk(f, r.cssRules, `${at}&${r.selectorText}`); } else if (r.cssRules && !(r instanceof CSSKeyframesRule)) walk(f, r.cssRules, r.conditionText === undefined ? at : `${at}|${r.conditionText}`); } };
  for (const [f, css] of files) { st.textContent = css; walk(f, st.sheet.cssRules, ''); } st.remove(); return out;
}, list);
// The build writes some things in another way that means the same.
const same = (s) => s.replace(/\s+/g, '').replace(/(width|height|aspect-ratio)<=([^)]+)/g, 'max-$1:$2').replace(/(width|height|aspect-ratio)>=([^)]+)/g, 'min-$1:$2').replace(/::?(before|after)/g, '::$1').replace(/:nth-(child|of-type)\(1\)/g, ':first-$1').replace(/:is\(([^(),]+)\)/g, '$1');
const src = await read(all(path.join(FE, 'src/styles'))), out = await read(all(path.join(FE, 'web-bundle/assets')));
const rules = new Set(out.map((x) => `${same(x[1])}¦${same(x[2])}`)), has = new Set(out.map((x) => `${same(x[1])}¦${same(x[2])}¦${x[3]}`)); let bad = 0, other = 0;
for (const [f, at, s, k, v] of src) { const r = `${same(at)}¦${same(s)}`; if (!rules.has(r)) other += 1; else if (!has.has(`${r}¦${k}`)) { bad += 1; console.log(`  FAIL ${f} ${s.slice(0, 110)} { ${k}: ${v.slice(0, 60)} } is not in the built page`); } }
console.log(`${src.length} declarations, ${bad} lost; ${other} in rules the build writes in another way`); if (other > src.length / 50) { bad += 1; console.log('  FAIL too many rules could not be compared'); }
await b.close(); console.log(`\n${src.length - bad} ok, ${bad} failed`); process.exitCode = bad ? 1 : 0;
