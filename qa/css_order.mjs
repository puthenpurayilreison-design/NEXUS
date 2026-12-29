// Rules for a narrow window that a later rule for every width takes back: the page is right in a large window and broken in a small one.
//   node css_order.mjs      (no browser: it only reads the style files)
import fs from 'fs'; import path from 'path'; import { createRequire } from 'module'; import { fileURLToPath } from 'url';
const HERE = path.dirname(fileURLToPath(import.meta.url)), FE = ['../application/frontend', '../../application/frontend'].map((d) => path.resolve(HERE, d)).find((d) => fs.existsSync(d)); // from qa/, or from its copy in .run/qa
const postcss = createRequire(FE + '/package.json')('postcss');
const dir = path.join(FE, 'src/styles'); let bad = 0, seen = 0, lost = 0;
for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.css'))) {
  const all = []; postcss.parse(fs.readFileSync(path.join(dir, f), 'utf8')).walkRules((r) => {
    // A remark or an empty line inside a list of selectors: the list has lost its rule and takes the next one's. So every icon of "All tools" stood away from the middle when motion was off.
    if (/\/\*|\n\s*\n/.test(r.raws.selector?.raw ?? r.selector)) { lost += 1; console.log(`  FAIL ${f}:${r.source.start.line} a list of selectors without its rule: ${r.selector.replace(/\s+/g, ' ').slice(0, 120)}`); }
    if (r.parent.type === 'atrule' && /keyframes/.test(r.parent.name)) return; const at = []; for (let x = r.parent; x && x.type !== 'root'; x = x.parent) if (x.type === 'atrule') at.push(`${x.name} ${x.params}`);
    for (const s of r.selectors) r.each((d) => { if (d.type === 'decl') all.push({ line: d.source.start.line, s: s.replace(/\s+/g, ' '), p: d.prop, v: d.value, imp: d.important, at: at.join(' | '), i: all.length }); });
  });
  for (const c of all.filter((x) => /(max|min)-(width|height)/.test(x.at) && !x.imp)) { seen += 1; const b = all.find((x) => x.i > c.i && x.s === c.s && x.p === c.p && !x.at && x.v !== c.v); if (b) { bad += 1; console.log(`  FAIL ${f}:${c.line} ${c.s} { ${c.p}: ${c.v} } is taken back at line ${b.line} by ${b.v}`); } }
}
console.log(`${seen} rules for a size of the window, ${bad} failed; ${lost} lists without a rule`); if (bad || lost) process.exitCode = 1;
// Two pieces of NEXUS with the same name: the style of the page that was opened later stays, and changes the other one for the rest of the day.
// So it was with the map of Security and the smoothness test, both called "sm". A page that adds to a piece of another says so here.
const main = [...fs.readFileSync(path.join(FE, 'src/main.tsx'), 'utf8').matchAll(/'\.\/(.*?\.css)'/g)].map((m) => path.resolve(FE, 'src', m[1])), files = [];
const go = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) go(p); else if (p.endsWith('.css') && !/^(index|fonts)\.css$/.test(e.name)) files.push(p); } }; go(path.join(FE, 'src'));
const owners = new Map(), ON_PURPOSE = new Set(['ai-work', 'lv-film', 'tr-pick', 'rw-group', 'vt-list', 'tr-progress', 'nx-modal', 'vt-cards', 'vt-maker', 'vt', 'vt-open', 'vt-gate', 'vt-strength']); let twice = 0;
for (const f of files) postcss.parse(fs.readFileSync(f, 'utf8')).walkRules((r) => { if (r.parent.type === 'atrule' && /keyframes/.test(r.parent.name)) return; for (const s of r.selectors) { const c = s.trim().match(/^\.([\w-]+)/)?.[1]; if (c) (owners.get(c) ?? owners.set(c, new Map()).get(c)).set(f, `${path.basename(f)}:${r.source.start.line}`); } });
for (const [c, at] of owners) if (at.size > 1 && !ON_PURPOSE.has(c) && [...at.keys()].some((f) => !main.includes(f))) { twice += 1; console.log(`  FAIL .${c} is the name of two things: ${[...at.values()].join(', ')}`); }
console.log(`${owners.size} names, ${twice} used twice`); if (twice) process.exitCode = 1;
// Windows sees one file where Linux sees two: "Templates.tsx" beside "templates.ts" compiled here and not there.
const names = new Map(); let same = 0; const all = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) { all(p); continue; } const bare = p.replace(/\.[^.]+$/, ''), k = bare.toLowerCase(), was = names.get(k); if (was && was !== bare) { same += 1; console.log(`  FAIL ${path.relative(FE, p)} and ${path.relative(FE, was)} differ only in the size of a letter`); } names.set(k, bare); } }; all(path.join(FE, 'src'));
if (same) process.exitCode = 1;
