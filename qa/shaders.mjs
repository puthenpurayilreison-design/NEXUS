// A real graphics card has no answer for pow(x, y) when x is below zero: the point becomes "not a number" and
// disappears. The graphics made of software, used for the tests, forgives it, so nobody saw that the disc of the
// black hole was missing on every real PC. This reads all the shaders: a square is x * x, never pow(x, 2.0).
import fs from 'fs';
import path from 'path';
const root = path.join(import.meta.dirname, '..', 'application/frontend/src'); let bad = 0, read = 0;
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => {
  const f = path.join(d, e.name);
  if (e.isDirectory()) return walk(f);
  if (!/\.(ts|tsx|js)$/.test(e.name)) return undefined;
  const text = fs.readFileSync(f, 'utf8');
  if (!/gl_FragColor|void main\s*\(/.test(text)) return undefined;
  read += 1;
  text.split('\n').forEach((line, n) => {
    const code = line.replace(/\/\/.*$/, '');
    for (const m of code.matchAll(/(?<![.\w])pow\(/g)) {
      let i = m.index + 4, deep = 1, comma = -1;
      for (; i < code.length && deep; i += 1) { if (code[i] === '(') deep += 1; else if (code[i] === ')') deep -= 1; else if (code[i] === ',' && deep === 1 && comma < 0) comma = i; }
      if (/^\s*2\.0?\s*$/.test(code.slice(comma + 1, i - 1)) && !/^\s*(abs|clamp|max|length)\(/.test(code.slice(m.index + 4, comma))) { bad += 1; console.log(`FAIL ${path.relative(root, f)}:${n + 1} ${code.slice(m.index, i)}`); }
    }
  });
  return undefined;
});
walk(root); console.log(bad ? `${bad} squares written with pow` : `  ok ${read} files with shaders, no pow(x, 2.0)`); process.exit(bad ? 1 : 0);
