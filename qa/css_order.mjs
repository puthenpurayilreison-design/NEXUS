// Rules for a narrow window that a later rule for every width takes back: the page is right in a large window and broken in a small one.
//   node css_order.mjs      (no browser: it only reads the style files)
import fs from 'fs'; import path from 'path'; import { createRequire } from 'module'; import { fileURLToPath } from 'url';
const FE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../application/frontend'); const postcss = createRequire(FE + '/package.json')('postcss');
const dir = path.join(FE, 'src/styles'); let bad = 0, seen = 0;
for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.css'))) {
  const all = []; postcss.parse(fs.readFileSync(path.join(dir, f), 'utf8')).walkRules((r) => {
    if (r.parent.type === 'atrule' && /keyframes/.test(r.parent.name)) return; const at = []; for (let x = r.parent; x && x.type !== 'root'; x = x.parent) if (x.type === 'atrule') at.push(`${x.name} ${x.params}`);
    for (const s of r.selectors) r.each((d) => { if (d.type === 'decl') all.push({ line: d.source.start.line, s: s.replace(/\s+/g, ' '), p: d.prop, v: d.value, imp: d.important, at: at.join(' | '), i: all.length }); });
  });
  for (const c of all.filter((x) => /(max|min)-(width|height)/.test(x.at) && !x.imp)) { seen += 1; const b = all.find((x) => x.i > c.i && x.s === c.s && x.p === c.p && !x.at && x.v !== c.v); if (b) { bad += 1; console.log(`  FAIL ${f}:${c.line} ${c.s} { ${c.p}: ${c.v} } is taken back at line ${b.line} by ${b.v}`); } }
}
console.log(`${seen} rules for a size of the window, ${bad} failed`); process.exit(bad ? 1 : 0);
